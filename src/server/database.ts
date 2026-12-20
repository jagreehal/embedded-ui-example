import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';

export type Database = PgDatabase<PgQueryResultHKT>;

export const MIGRATIONS = { migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) };

const connect = (url: string) => {
  const address = new URL(url);

  // The driver already checks certificates for `require`, but warns on every start that a later version won't.
  if (address.searchParams.get('sslmode') === 'require') {
    address.searchParams.set('sslmode', 'verify-full');
  }

  // Few and short-lived: every copy of the service has a pool of its own.
  const pool = new Pool({ connectionString: address.href, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10_000 });

  // A server may close an idle connection. The pool replaces it; without a listener the process would stop.
  pool.on('error', () => {});

  return drizzle(pool);
};

/** A Postgres server. Its tables are brought up to date by `pnpm migrate`, once for all copies of the service. */
export const openDatabase = (url: string): Database => connect(url);

export const migrateDatabase = async (url: string): Promise<void> => {
  const db = connect(url);

  await migrate(db, MIGRATIONS);
  await db.$client.end();
};
