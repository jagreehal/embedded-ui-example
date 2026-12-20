/** What `pnpm dev` keeps between runs: the database, and the secrets a real deployment would get from a secret manager. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { createApiKeys } from './server/api-keys.ts';
import { openLocalDatabase } from './server/local-database.ts';
import { PERMISSIONS } from './server/schemas.ts';
import { createSecret } from './server/secrets.ts';

const secretsSchema = z.object({ encryptionKey: z.string(), websiteApiKey: z.string(), adminApiKey: z.string() });

type LocalData = { readonly db: Awaited<ReturnType<typeof openLocalDatabase>>; readonly secrets: z.infer<typeof secretsSchema> };

export const openLocalData = async (directory: string, hostUrl: string): Promise<LocalData> => {
  const secretsPath = `${directory}/secrets.json`;
  mkdirSync(directory, { recursive: true });

  const db = await openLocalDatabase(`${directory}/postgres`);
  const apiKeys = createApiKeys(db);

  await apiKeys.saveAgency({ id: 'acme', origins: [hostUrl] });

  if (existsSync(secretsPath)) {
    return { db, secrets: secretsSchema.parse(JSON.parse(readFileSync(secretsPath, 'utf8'))) };
  }

  // The website only opens forms, so its key can do nothing else.
  const website = await apiKeys.create('acme', { name: 'Website', permissions: ['traveller.write', 'accreditation.write'] });
  const admin = await apiKeys.create('acme', { name: 'Admin', permissions: PERMISSIONS });
  const secrets = { encryptionKey: createSecret(), websiteApiKey: website.apiKey, adminApiKey: admin.apiKey };

  writeFileSync(secretsPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });

  return { db, secrets };
};
