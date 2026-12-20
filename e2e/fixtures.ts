import { randomUUID } from 'node:crypto';
import { test as base } from '@playwright/test';
import { z } from 'zod';
import { createApiKeys } from '../src/server/api-keys.ts';
import { openDatabase } from '../src/server/database.ts';
import { PERMISSIONS } from '../src/server/schemas.ts';
import type { LinkRequest } from '../src/server/schemas.ts';
import { AccreditationPage } from './pages/accreditation-page.ts';
import { PassportPage } from './pages/passport-page.ts';

const EMBED_URL = 'http://localhost:4110';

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
  readonly agencyAt: (site: Site) => Agency;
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
    await provide(({ origin, headers = {} }) => {
      const apiKeys = createApiKeys(openDatabase('data/e2e/embed.db'));
      const id = randomUUID();
      apiKeys.saveAgency({ id, origins: [origin] });
      const { apiKey } = apiKeys.create(id, { name: 'Test', permissions: PERMISSIONS });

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
