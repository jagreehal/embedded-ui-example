/** `pnpm agency acme https://www.acme.example https://app.acme.example`: adds an agency, or replaces its list of sites. */
import { z } from 'zod';
import { openDatabase } from './server/database.ts';
import { registerAgency } from './server/register-agency.ts';

const [id = '', ...sites] = process.argv.slice(2);
const path = process.env['DATABASE_PATH'] ?? 'data/embed.db';

try {
  const { origins, apiKey } = registerAgency(openDatabase(path), { id, sites });

  process.stdout.write(`In ${path}, ${id} can show its forms on:\n${origins.map((origin) => `  ${origin}\n`).join('')}`);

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
