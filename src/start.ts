/** Runs the embed service for real, behind a proxy that adds HTTPS. `main.ts` is the demo. */
import { serve } from '@hono/node-server';
import { readConfig } from './config.ts';
import { createApp } from './server/app.ts';
import { openDatabase } from './server/database.ts';
import { createVault } from './server/secrets.ts';

const { PUBLIC_URL, ENCRYPTION_KEY, DATABASE_PATH, HOST, PORT } = readConfig(process.env);

const app = createApp({
  db: openDatabase(DATABASE_PATH),
  vault: createVault(ENCRYPTION_KEY),
  publicUrl: PUBLIC_URL,
  log: (entry) => {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  },
});

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST });

// Finishes the requests it has, then exits.
process.once('SIGTERM', () => {
  server.close();
});
