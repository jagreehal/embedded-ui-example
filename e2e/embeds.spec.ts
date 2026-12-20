import { expect, test } from './fixtures.ts';

const PASSPORT = { fullName: 'Sam Lee', passportNumber: '123 456 789', expiryDate: '2035-06-30' };

test('a traveller saves passport details', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

test('a returning traveller sees only the end of the saved passport number', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.save(PASSPORT);
  await expect(passportPage.embed.getByRole('status')).toBeVisible();

  await passportPage.open();

  await expect(passportPage.embed.getByText('On file: Sam Lee, passport ending 6789.')).toBeVisible();
});

test('a traveller sees which field to correct', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.save({ ...PASSPORT, passportNumber: '12' });

  await expect(passportPage.passportNumber).toHaveAccessibleDescription('Enter the 6 to 9 letters and digits of the passport number');
  await expect(passportPage.embed.getByLabel('Full name')).toHaveValue(PASSPORT.fullName);

  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

test('reloading the page opens a fresh form', async ({ page, passportPage }) => {
  await passportPage.open();
  await page.reload();
  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

test('a traveller is warned before the end and can ask for more time', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.enter(PASSPORT);
  await passportPage.skipTo(12);
  await expect(passportPage.moreTime).toBeHidden();

  await passportPage.skipTo(14);
  await passportPage.moreTime.click();

  await expect(passportPage.embed.getByRole('status')).toHaveText('You have more time. You will need to type the passport number again.');
  await expect(passportPage.embed.getByLabel('Full name')).toHaveValue(PASSPORT.fullName);
  await expect(passportPage.passportNumber).toHaveValue('');

  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

test('the form gives way to an ended message when time runs out', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.enter(PASSPORT);

  await passportPage.skipTo(15);

  await expect(passportPage.embed.getByRole('alert')).toHaveText('Your time ran out and nothing was saved. Reload the page you came from to start again.');
  await expect(passportPage.passportNumber).toBeHidden();
  await expect(passportPage.embed.getByRole('button')).toHaveCount(0);
});

test('pressing Enter saves, and does not ask for more time', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.enter(PASSPORT);

  await passportPage.passportNumber.press('Enter');

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

test('clicking Save twice still ends in saved', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.enter(PASSPORT);

  await passportPage.embed.getByRole('button', { name: 'Save passport details' }).dblclick();

  await expect(passportPage.embed.getByRole('status')).toHaveText(/saved/);
});

for (const origin of ['http://agency.example', 'http://forms.agency.co.uk:8443', 'http://xn--bcher-kva.example', 'http://localhost:5999', 'http://127.0.0.1:5998']) {
  test(`a form works on ${origin}`, async ({ agencyAt, passportPage }) => {
    const agency = await agencyAt({ origin });
    await agency.open({ view: 'traveller', travellerId: 'sam' });

    // The styles came through the page's policy too.
    await expect(passportPage.embed.getByRole('button', { name: 'Save passport details' })).toHaveCSS('background-color', 'rgb(31, 79, 216)');

    await passportPage.save(PASSPORT);

    await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
  });
}

test('a form works on an HTTPS site', async ({ agencyAt, passportPage, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit blocks an HTTP frame in an HTTPS page, even from localhost. A real service has HTTPS.');
  const agency = await agencyAt({ origin: 'https://agency.example' });
  await agency.open({ view: 'traveller', travellerId: 'sam' });
  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

test('a form works on a cross-origin isolated site with a strict policy of its own', async ({ agencyAt, passportPage, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox shows the form, but Playwright cannot reach into a frame on such a page.');

  const agency = await agencyAt({
    origin: 'http://127.0.0.1:5997',
    headers: {
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-src http://localhost:4110",
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-opener-policy': 'same-origin',
    },
  });

  await agency.open({ view: 'traveller', travellerId: 'sam' });
  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
});

// The same server under a name that isn't registered: to a browser, another site.
test('the browser refuses to show the form on an unregistered site', async ({ page, baseURL, passportPage }) => {
  const refused = page.waitForEvent('requestfailed', (request) => request.url().includes('/embed/'));

  await passportPage.open(baseURL?.replace('127.0.0.1', 'localhost'));

  // The service answered, and the browser threw the answer away.
  expect((await (await refused).response())?.status()).toBe(200);
});

test('an agency submitted for review still shows as in review when reopened', async ({ agencyAt, accreditationPage }) => {
  const agency = await agencyAt({ origin: 'http://agency.example' });
  await agency.open({ view: 'accreditation' });
  await accreditationPage.submitAgency();
  await expect(accreditationPage.embed.getByRole('status')).toBeVisible();

  await agency.open({ view: 'accreditation' });

  await expect(accreditationPage.embed.getByRole('status')).toHaveText('Your agency details are being reviewed.');
});
