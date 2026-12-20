/** `pnpm agency acme https://www.acme.example https://app.acme.example`: adds an agency, or replaces its list of sites. */
import { z } from 'zod';
import { openDatabase } from './server/database.ts';
import { openLocalDatabase } from './server/local-database.ts';
import { registerAgency } from './server/register-agency.ts';

const [id = '', ...sites] = process.argv.slice(2);
const url = process.env['DATABASE_URL'];

try {
  const { origins, apiKey } = await registerAgency(url === undefined ? await openLocalDatabase('data/postgres') : openDatabase(url), { id, sites });

  process.stdout.write(`${url === undefined ? 'In the demo, ' : ''}${id} can show its forms on:\n${origins.map((origin) => `  ${origin}\n`).join('')}`);

  if (apiKey !== undefined) {
    process.stdout.write(`Its admin key, shown only now: ${apiKey}\n`);
  }
} catch (error) {
  if (!(error instanceof z.ZodError)) {
    throw error;
  }

  process.stderr.write(`${error.issues.map(({ message }) => message).join('\n')}\nUse: pnpm agency <name> <site> [<site>...]\n`);
  process.exitCode = 1;
}
