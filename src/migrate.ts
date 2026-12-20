/** `pnpm migrate`: brings the tables at DATABASE_URL up to date. Run it before each new version starts. */
import { z } from 'zod';
import { migrateDatabase } from './server/database.ts';

await migrateDatabase(z.string('Set DATABASE_URL').parse(process.env['DATABASE_URL']));
