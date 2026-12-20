import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openLocalData } from './local-data.ts';
import { createTravellers } from './server/travellers.ts';
import { createVault } from './server/secrets.ts';

let directory = '';

beforeEach(() => {
  directory = mkdtempSync(`${tmpdir()}/embed-`);
});

afterEach(() => {
  rmSync(directory, { recursive: true });
});

it('keeps saved travellers and the same secrets after a restart', async () => {
  const before = await openLocalData(directory, 'https://acme.example');
  await createTravellers(before.db, createVault(before.secrets.encryptionKey)).save('acme', 'sam', { fullName: 'Sam Lee', passportNumber: '123456789', expiryDate: '2035-06-30' });

  await before.db.$client.close();

  const after = await openLocalData(directory, 'https://acme.example');

  expect(after.secrets).toEqual(before.secrets);
  expect((await createTravellers(after.db, createVault(after.secrets.encryptionKey)).get('acme', 'sam')).ok).toBe(true);
});
