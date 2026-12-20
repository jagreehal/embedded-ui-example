import { test as base } from '@playwright/test';
import { z } from 'zod';
import type { LinkRequest } from '../src/server/schemas.ts';
import { AccreditationPage } from './pages/accreditation-page.ts';
import { PassportPage } from './pages/passport-page.ts';

const EMBED_URL = 'http://localhost:4110';

const agencySchema = z.object({ apiKey: z.string() });

const linkSchema = z.object({ url: z.string() });

type Agency = {
  /** Opens a page of this agency's site, with a new link in its iframe. */
  readonly open: (scope: LinkRequest['scope']) => Promise<void>;
};

type Site = { readonly origin: string; readonly headers?: Readonly<Record<string, string>> };

type Fixtures = {
  readonly passportPage: PassportPage;
  readonly accreditationPage: AccreditationPage;
  /** A new agency whose site is at this address. The browser gets its page from the test, so any domain will do. */
  readonly agencyAt: (site: Site) => Promise<Agency>;
};

export const test = base.extend<Fixtures>({
  // A traveller of its own for each test, since they share a database.
  passportPage: async ({ page }, provide, { testId }) => {
    await provide(new PassportPage(page, testId));
  },
  accreditationPage: async ({ page }, provide) => {
    await provide(new AccreditationPage(page));
  },
  agencyAt: async ({ page }, provide) => {
    await provide(async ({ origin, headers = {} }) => {
      const added = await fetch('http://127.0.0.1:4310/agencies', { method: 'POST', body: origin });
      const { apiKey } = agencySchema.parse(await added.json());

      return {
        open: async (scope) => {
          const response = await fetch(`${EMBED_URL}/v1/embed-links`, {
            method: 'POST',
            headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify({ origin, scope } satisfies LinkRequest),
          });

          const { url } = linkSchema.parse(await response.json());

          await page.route(`${origin}/form`, async (route) => {
            await route.fulfill({
              headers: { 'content-type': 'text/html', ...headers },
              body: `<!doctype html><title>Agency</title><iframe src="${url}" title="Form" sandbox="allow-forms" style="width:100%;height:44rem"></iframe>`,
            });
          });

          await page.goto(`${origin}/form`);
        },
      };
    });
  },
});

export { expect } from '@playwright/test';
