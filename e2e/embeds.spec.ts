import { expect, test } from './fixtures.ts';

const PASSPORT = { fullName: 'Sam Lee', passportNumber: '123 456 789', expiryDate: '2035-06-30' };

test('a traveller saves passport details and the agency page hears about it', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('status')).toHaveText('Your passport details are saved.');
  await expect(passportPage.hostStatus).toHaveText('Acme: passport details received');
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
});

test('an expired session reopens the form, which can then be saved', async ({ passportPage }) => {
  await passportPage.open();
  await passportPage.expireSession();
  await passportPage.save(PASSPORT);

  await expect(passportPage.hostStatus).toHaveText('Acme: your session ended, please enter your details again');
  await expect(passportPage.passportNumber).toHaveValue('');

  await passportPage.save(PASSPORT);

  await expect(passportPage.hostStatus).toHaveText('Acme: passport details received');
});

test('an expired session asks for a reload when there is no new link', async ({ page, passportPage }) => {
  await page.route('**/travellers/*/link', async (route) => route.fulfill({ status: 500 }));
  await passportPage.open();
  await passportPage.expireSession();
  await passportPage.save(PASSPORT);

  await expect(passportPage.embed.getByRole('alert')).toHaveText('Your session has expired. Please reopen this form.');
  await expect(passportPage.hostStatus).toHaveText('Acme: reload this page to continue');
});

// The same server under a name that isn't registered: to a browser, another site.
test('the browser refuses to show the form on an unregistered site', async ({ page, baseURL, passportPage }) => {
  const refusal = page.waitForEvent('console', (message) => message.text().includes('frame-ancestors'));

  await passportPage.open(baseURL?.replace('127.0.0.1', 'localhost'));
  await refusal;

  await expect(passportPage.passportNumber).toBeHidden();
});

test('an agency submitted for review still shows as in review when reopened', async ({ accreditationPage }) => {
  await accreditationPage.open();
  await accreditationPage.submitAgency();
  await expect(accreditationPage.embed.getByRole('status')).toBeVisible();

  await accreditationPage.open();

  await expect(accreditationPage.embed.getByRole('status')).toHaveText('Your agency details are being reviewed.');
});
