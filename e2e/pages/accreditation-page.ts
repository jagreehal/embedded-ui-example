import type { FrameLocator, Page } from '@playwright/test';

/** The agency's page, with the agency verification form in its iframe. */
export class AccreditationPage {
  readonly embed: FrameLocator;

  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
    this.embed = page.frameLocator('iframe[title="Agency accreditation"]');
  }

  async open(): Promise<void> {
    await this.#page.goto('/accreditation');
  }

  async submitAgency(): Promise<void> {
    await this.embed.getByLabel('Agency name').fill('Acme Ltd');
    await this.embed.getByLabel('Licence number').fill('TA123456');
    await this.embed.getByLabel('Manager name').fill('Alex Roe');
    await this.embed.getByLabel('Manager email').fill('alex@acme.example');
    await this.embed.getByRole('button', { name: 'Submit for review' }).click();
  }
}
