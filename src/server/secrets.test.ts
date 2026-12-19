import { expect, it } from 'vitest';
import { createSecret, createVault } from './secrets.ts';

it('opens what it sealed', () => {
  const vault = createVault(createSecret());

  expect(vault.open(vault.seal('12345678'))).toBe('12345678');
});

it('refuses a value sealed with another key', () => {
  const sealed = createVault(createSecret()).seal('12345678');

  expect(() => createVault(createSecret()).open(sealed)).toThrow('authenticate');
});
