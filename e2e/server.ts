/** The demo, plus a way for tests to add an agency: the demo's database can be open in one process only. */
import { randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { db } from '../src/main.ts';
import { createApiKeys } from '../src/server/api-keys.ts';
import { PERMISSIONS } from '../src/server/schemas.ts';

const apiKeys = createApiKeys(db);

const app = new Hono().post('/agencies', async (c) => {
  const id = randomUUID();
  await apiKeys.saveAgency({ id, origins: [await c.req.text()] });

  return c.json(await apiKeys.create(id, { name: 'Test', permissions: PERMISSIONS }));
});

serve({ fetch: app.fetch, port: 4310, hostname: '127.0.0.1' });
