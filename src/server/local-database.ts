import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { MIGRATIONS } from './database.ts';

/** Postgres inside this process, for the demo and the tests: a folder, or memory without one. One process at a time. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types -- a Database that can also be closed
export const openLocalDatabase = async (folder?: string) => {
  const db = drizzle(new PGlite(folder));

  await migrate(db, MIGRATIONS);

  return db;
};
