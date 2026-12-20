/**
 * A pretend agency's website. It only uses what a real agency would: the API key on its server,
 * the one-time URL, and an iframe in the page.
 * shortcut: it has no login, so anyone can open any traveller; a real agency must check who is asking first.
 */
import { Hono } from 'hono';
import { html } from 'hono/html';
import { z } from 'zod';
import type { LinkRequest } from '../server/schemas.ts';

type Config = { readonly apiKey: string; readonly embedUrl: string; readonly hostUrl: string };

const linkSchema = z.object({ url: z.url() });

const page = (title: string, url: string) => html`<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${title} | Acme</title>
      <style>
        body { max-width: 40rem; margin: 2rem auto; padding: 0 1rem; font-family: Georgia, serif; }
        iframe { width: 100%; height: 44rem; border: 1px solid #ccc; border-radius: 8px; }
      </style>
    </head>
    <body>
      <a href="/">Acme</a>
      <h1>${title}</h1>
      <p><strong>This is a demo. Use made-up details:</strong> anyone can open these forms and see what is on file.</p>
      <iframe src="${url}" title="${title}" sandbox="allow-forms"></iframe>
    </body>
  </html>`;

export const createHost = ({ apiKey, embedUrl, hostUrl }: Config): Hono => {
  const requestLink = async (scope: LinkRequest['scope']): Promise<string> => {
    const response = await fetch(`${embedUrl}/v1/embed-links`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ origin: hostUrl, scope } satisfies LinkRequest),
    });

    if (!response.ok) {
      throw new Error(`The embed service answered ${response.status}`);
    }

    return linkSchema.parse(await response.json()).url;
  };

  return new Hono()
    .use(async (c, next) => {
      await next();
      // Each page holds a one-time URL, so a cached copy would be useless.
      c.header('Cache-Control', 'no-store');
    })
    .get('/', (c) =>
      c.html(html`<!doctype html>
        <html lang="en">
          <title>Acme</title>
          <h1>Acme</h1>
          <ul>
            <li><a href="/travellers/sam">Sam's passport details</a></li>
            <li><a href="/accreditation">Get accredited</a></li>
          </ul>
        </html>`),
    )
    .get('/travellers/:travellerId', async (c) => c.html(page('Passport details', await requestLink({ view: 'traveller', travellerId: c.req.param('travellerId') }))))
    .get('/accreditation', async (c) => c.html(page('Agency accreditation', await requestLink({ view: 'accreditation' }))));
};
