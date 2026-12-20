import type { Hono } from 'hono';
import type { readConfig } from './config.ts';
import { createApp } from './server/app.ts';
import { openDatabase } from './server/database.ts';
import { createVault } from './server/secrets.ts';

/** The embed service as it runs for real. Its log is one JSON object a line. */
export const createService = ({ DATABASE_URL, ENCRYPTION_KEY, PUBLIC_URL }: ReturnType<typeof readConfig>): Hono =>
  createApp({
    db: openDatabase(DATABASE_URL),
    vault: createVault(ENCRYPTION_KEY),
    publicUrl: PUBLIC_URL,
    log: (entry) => {
      process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
    },
  });
