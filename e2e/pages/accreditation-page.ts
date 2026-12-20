import type { FrameLocator, Page } from '@playwright/test';

/** The accreditation form in an agency's iframe. */
export class AccreditationPage {
  readonly embed: FrameLocator;

  constructor(page: Page) {
    this.embed = page.frameLocator('iframe');
  }

  async submitAgency(): Promise<void> {
    await this.embed.getByLabel('Agency name').fill('Acme Ltd');
    await this.embed.getByLabel('Licence number').fill('TA123456');
    await this.embed.getByLabel('Manager name').fill('Alex Roe');
    await this.embed.getByLabel('Manager email').fill('alex@acme.example');
    await this.embed.getByRole('button', { name: 'Submit for review' }).click();
  }
}
