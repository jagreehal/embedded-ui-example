import { expect, it } from 'vitest';
import { readConfig } from './config.ts';
import { createSecret } from './server/secrets.ts';

const env = { PUBLIC_URL: 'https://forms.example', ENCRYPTION_KEY: createSecret(), DATABASE_URL: 'postgres://localhost/embed' };

it('accepts a complete configuration', () => {
  expect(readConfig(env)).toMatchObject({ PUBLIC_URL: 'https://forms.example', PORT: 8080 });
});

it.each([
  { name: 'PUBLIC_URL', value: 'http://forms.example' },
  { name: 'PUBLIC_URL', value: 'https://forms.example/' },
  { name: 'ENCRYPTION_KEY', value: 'too-short-secret' },
  { name: 'DATABASE_URL', value: 'embed.db' },
])('refuses $name set to "$value" without repeating it', ({ name, value }) => {
  let message = '';

  try {
    readConfig({ ...env, [name]: value });
  } catch (error) {
    message = String(error);
  }

  expect(message).toContain(name);
  expect(message).not.toContain('too-short-secret');
});
