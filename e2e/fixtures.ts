import { test as base } from '@playwright/test';
import { PassportPage } from './pages/passport-page.ts';
import { AccreditationPage } from './pages/accreditation-page.ts';

type Fixtures = { readonly passportPage: PassportPage; readonly accreditationPage: AccreditationPage };

export const test = base.extend<Fixtures>({
  // A traveller of its own for each test, since they share a database.
  passportPage: async ({ page }, provide, { testId }) => {
    await provide(new PassportPage(page, testId));
  },
  accreditationPage: async ({ page }, provide) => {
    await provide(new AccreditationPage(page));
  },
});

export { expect } from '@playwright/test';
