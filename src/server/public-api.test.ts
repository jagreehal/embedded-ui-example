import { expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from './app.ts';
import { openDatabase } from './database.ts';
import { createSecret, createVault } from './secrets.ts';

const app = createApp({ db: openDatabase(':memory:'), vault: createVault(createSecret()), indexHtml: '', publicUrl: 'https://embed.example', log: () => {} });

const documentSchema = z.looseObject({ paths: z.record(z.string(), z.record(z.string(), z.looseObject({}))) });

const readDocument = async () => documentSchema.parse(await (await app.request('/v1/openapi.json')).json());

// When a change is meant: pnpm test -u, then review the diff as your agencies would.
it('matches the published contract', async () => {
  await expect(`${JSON.stringify(await readDocument(), null, 2)}\n`).toMatchFileSnapshot('../../openapi.json');
});

it('serves docs that may call only this service', async () => {
  const response = await app.request('/docs');
  const policy = response.headers.get('content-security-policy') ?? '';
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? 'none';
  const html = await response.text();
  const scripts = [...html.matchAll(/<script[^>]*>/g)].map(([tag]) => tag);

  expect(policy).toContain("connect-src 'self'");
  expect(scripts.length).toBeGreaterThan(0);
  // The browser blocks a script without the nonce.
  expect(scripts.every((tag) => tag.includes(`nonce="${nonce}"`))).toBe(true);
});

it('refuses every documented operation without an API key', async () => {
  const { paths } = await readDocument();
  const operations = Object.entries(paths).flatMap(([path, methods]) => Object.keys(methods).map((method) => ({ path, method: method.toUpperCase() })));

  const statuses = await Promise.all(
    operations.map(async ({ path, method }) => (await app.request(path, { method, headers: { 'content-type': 'application/json' } })).status),
  );

  expect(statuses).toEqual([401, 401, 401, 401]);
});
