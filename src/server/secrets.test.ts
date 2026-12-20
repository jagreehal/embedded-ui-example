import { expect, it } from 'vitest';
import { createSecret, createVault } from './secrets.ts';

it('opens what it sealed', () => {
  const vault = createVault(createSecret());

  expect(vault.open(vault.seal('12345678', 'sam'), 'sam')).toBe('12345678');
});

it('refuses a value sealed with another key', () => {
  const sealed = createVault(createSecret()).seal('12345678', 'sam');

  expect(() => createVault(createSecret()).open(sealed, 'sam')).toThrow('authenticate');
});

it("refuses a value moved to another person's record", () => {
  const vault = createVault(createSecret());
  const sealed = vault.seal('12345678', 'sam');

  expect(() => vault.open(sealed, 'alex')).toThrow('authenticate');
});
