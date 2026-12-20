import type { FrameLocator, Locator, Page } from '@playwright/test';

type Passport = { readonly fullName: string; readonly passportNumber: string; readonly expiryDate: string };

/** The passport form in an agency's iframe. */
export class PassportPage {
  readonly embed: FrameLocator;

  readonly passportNumber: Locator;

  readonly moreTime: Locator;

  readonly #page: Page;

  readonly #path: string;

  constructor(page: Page, travellerId: string) {
    this.#page = page;
    this.#path = `/travellers/${travellerId}`;
    this.embed = page.frameLocator('iframe');
    this.passportNumber = this.embed.getByLabel('Passport number');
    this.moreTime = this.embed.getByRole('button', { name: 'Give me more time' });
  }

  async open(site = ''): Promise<void> {
    await this.#page.goto(`${site}${this.#path}`);
  }

  async enter({ fullName, passportNumber, expiryDate }: Passport): Promise<void> {
    await this.embed.getByLabel('Full name').fill(fullName);
    await this.passportNumber.fill(passportNumber);
    await this.embed.getByLabel('Expiry date').fill(expiryDate);
  }

  async save(passport: Passport): Promise<void> {
    await this.enter(passport);
    await this.embed.getByRole('button', { name: 'Save passport details' }).click();
  }

  /** Moves the page's own clock, which is a CSS animation, to this many minutes after it opened. */
  async skipTo(minutes: number): Promise<void> {
    await this.embed.locator('html').evaluate((_, time) => {
      for (const animation of document.getAnimations()) {
        animation.currentTime = time;
      }
    }, minutes * 60_000);
  }
}
