import type { FrameLocator, Locator, Page } from '@playwright/test';

type Passport = { readonly fullName: string; readonly passportNumber: string; readonly expiryDate: string };

/** The agency's page, with the passport form in its iframe. */
export class PassportPage {
  readonly hostStatus: Locator;

  readonly embed: FrameLocator;

  readonly passportNumber: Locator;

  readonly #page: Page;

  readonly #path: string;

  constructor(page: Page, travellerId: string) {
    this.#page = page;
    this.#path = `/travellers/${travellerId}`;
    this.hostStatus = page.getByRole('status');
    this.embed = page.frameLocator('iframe[title="Passport details"]');
    this.passportNumber = this.embed.getByLabel('Passport number');
  }

  async open(site = ''): Promise<void> {
    await this.#page.goto(`${site}${this.#path}`);
  }

  /** Makes the server refuse the open form's token, as it does once the session ends. A reopened form has its own. */
  async expireSession(): Promise<void> {
    const url = '**/v1/embed/traveller';
    const token = await this.embed.locator('meta[name="embed-token"]').getAttribute('content');

    await this.#page.route(url, async (route) =>
      route.request().headers()['authorization'] === `Bearer ${token}` ? route.fulfill({ status: 401, json: { code: 'SESSION_EXPIRED' } }) : route.continue(),
    );
  }

  async save({ fullName, passportNumber, expiryDate }: Passport): Promise<void> {
    await this.embed.getByLabel('Full name').fill(fullName);
    await this.passportNumber.fill(passportNumber);
    await this.embed.getByLabel('Expiry date').fill(expiryDate);
    await this.embed.getByRole('button', { name: 'Save passport details' }).click();
  }
}
