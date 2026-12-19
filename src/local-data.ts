/** What `pnpm dev` keeps between runs: the database, and the secrets a real deployment would get from a secret manager. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { createApiKeys } from './server/api-keys.ts';
import { openDatabase } from './server/database.ts';
import type { Database } from './server/database.ts';
import { PERMISSIONS } from './server/schemas.ts';
import { createSecret } from './server/secrets.ts';

const secretsSchema = z.object({ encryptionKey: z.string(), websiteApiKey: z.string(), adminApiKey: z.string() });

type LocalData = { readonly db: Database; readonly secrets: z.infer<typeof secretsSchema> };

export const openLocalData = (directory: string, hostUrl: string): LocalData => {
  const secretsPath = `${directory}/secrets.json`;
  mkdirSync(directory, { recursive: true });

  const db = openDatabase(`${directory}/embed.db`);
  const apiKeys = createApiKeys(db);
  apiKeys.saveAgency({ id: 'acme', origins: [hostUrl] });

  if (existsSync(secretsPath)) {
    return { db, secrets: secretsSchema.parse(JSON.parse(readFileSync(secretsPath, 'utf8'))) };
  }

  const secrets = {
    encryptionKey: createSecret(),
    // The website only opens forms, so its key can do nothing else.
    websiteApiKey: apiKeys.create('acme', { name: 'Website', permissions: ['traveller.write', 'accreditation.write'] }).apiKey,
    adminApiKey: apiKeys.create('acme', { name: 'Admin', permissions: PERMISSIONS }).apiKey,
  };

  writeFileSync(secretsPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });

  return { db, secrets };
};
