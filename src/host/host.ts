/**
 * A pretend agency's website. It only uses what a real agency would: the API key on its server,
 * the one-time URL, and embed.js in the page.
 * shortcut: it has no login, so anyone can open any traveller; a real agency must check who is asking first.
 */
import { Hono } from 'hono';
import { html, raw } from 'hono/html';
import { z } from 'zod';
import type { LinkRequest } from '../server/schemas.ts';

type Config = { readonly apiKey: string; readonly embedUrl: string; readonly hostUrl: string };

const linkSchema = z.object({ url: z.url() });

const MOUNT = `
  const container = document.querySelector('#embed');
  const status = document.querySelector('[role=status]');
  const messages = {
    'traveller.saved': 'Acme: passport details received',
    'accreditation.submitted': 'Acme: agency details received',
  };
  let form;
  const open = (url) => {
    form = EmbeddedUI.mount(container, { url, title: container.dataset.title, onEvent });
  };
  // A link works once, so an ended session needs a new one from our own server.
  const reopen = async () => {
    const response = await fetch(location.pathname + '/link', { method: 'POST' });
    if (!response.ok) throw new Error('No new link: ' + response.status);
    const { url } = await response.json();
    form.unmount();
    open(url);
    status.textContent = 'Acme: your session ended, please enter your details again';
  };
  const onEvent = ({ type }) => {
    if (type === 'session.expired') {
      reopen().catch(() => { status.textContent = 'Acme: reload this page to continue'; });
      return;
    }
    status.textContent = messages[type] ?? '';
  };
  open(container.dataset.url);
`;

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

  const page = (title: string, url: string) => html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} | Acme</title>
        <style>
          body { max-width: 40rem; margin: 2rem auto; padding: 0 1rem; font-family: Georgia, serif; }
          iframe { width: 100%; border: 1px solid #ccc; border-radius: 8px; }
        </style>
      </head>
      <body>
        <a href="/">Acme</a>
        <h1>${title}</h1>
        <p role="status"></p>
        <div id="embed" data-url="${url}" data-title="${title}"></div>
        <script src="${embedUrl}/embed.js"></script>
        <script>
          ${raw(MOUNT)}
        </script>
      </body>
    </html>`;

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
    .get('/accreditation', async (c) => c.html(page('Agency accreditation', await requestLink({ view: 'accreditation' }))))
    // For a page whose session ended. A real agency checks its visitor's login again here.
    .post('/travellers/:travellerId/link', async (c) => c.json({ url: await requestLink({ view: 'traveller', travellerId: c.req.param('travellerId') }) }))
    .post('/accreditation/link', async (c) => c.json({ url: await requestLink({ view: 'accreditation' }) }));
};
