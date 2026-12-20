import { randomUUID } from 'node:crypto';
import { err, ok } from 'awaitly';
import type { AsyncResult, Result } from 'awaitly';
import { and, eq } from 'drizzle-orm';
import type { Database } from './database.ts';
import type { ApiKeyRequest, Permission } from './schemas.ts';
import { createSecret, hashSecret } from './secrets.ts';
import { apiKeys, agencies } from './tables.ts';

export type Agency = typeof agencies.$inferSelect;

export type ApiKey = { readonly id: string; readonly permissions: ReadonlyArray<Permission>; readonly agency: Agency };

/** The secret is returned here and never again: only its hash is kept. */
export type NewApiKey = { readonly id: string; readonly apiKey: string };

export type ApiKeys = {
  /** For the operator, to add an agency or change the sites it may use. */
  readonly saveAgency: (agency: Agency) => Promise<void>;
  /** For the operator, to give an agency its first key. */
  readonly create: (agencyId: string, request: ApiKeyRequest) => Promise<NewApiKey>;
  /** For an agency, to make more: always its own, and never with more power than the key asking. */
  readonly createFrom: (parent: ApiKey, request: ApiKeyRequest) => AsyncResult<NewApiKey, { type: 'PERMISSION_NOT_HELD' }>;
  readonly authenticate: (apiKey: string) => AsyncResult<ApiKey, { type: 'UNKNOWN_API_KEY' }>;
  readonly isActive: (id: string) => Promise<boolean>;
  readonly revoke: (agencyId: string, id: string) => AsyncResult<string, { type: 'API_KEY_NOT_FOUND' }>;
};

export const authorise = (key: ApiKey, permission: Permission): Result<ApiKey, { type: 'MISSING_PERMISSION' }> =>
  key.permissions.includes(permission) ? ok(key) : err({ type: 'MISSING_PERMISSION' });

export const createApiKeys = (db: Database): ApiKeys => {
  const create: ApiKeys['create'] = async (agencyId, { name, permissions }) => {
    const apiKey = createSecret();
    const id = randomUUID();
    await db.insert(apiKeys).values({ id, agencyId, name, permissions, keyHash: hashSecret(apiKey) });

    return { id, apiKey };
  };

  return {
    saveAgency: async ({ id, origins }) => {
      await db.insert(agencies).values({ id, origins }).onConflictDoUpdate({ target: agencies.id, set: { origins } });
    },

    create,

    createFrom: async (parent, request) =>
      request.permissions.every((permission) => parent.permissions.includes(permission))
        ? ok(await create(parent.agency.id, request))
        : err({ type: 'PERMISSION_NOT_HELD' }),

    authenticate: async (apiKey) => {
      const [key] = await db
        .select({ id: apiKeys.id, permissions: apiKeys.permissions, agency: agencies })
        .from(apiKeys)
        .innerJoin(agencies, eq(agencies.id, apiKeys.agencyId))
        .where(and(eq(apiKeys.keyHash, hashSecret(apiKey)), eq(apiKeys.enabled, true)));

      return key === undefined ? err({ type: 'UNKNOWN_API_KEY' }) : ok(key);
    },

    isActive: async (id) => (await db.$count(apiKeys, and(eq(apiKeys.id, id), eq(apiKeys.enabled, true)))) === 1,

    revoke: async (agencyId, id) => {
      const revoked = await db
        .update(apiKeys)
        .set({ enabled: false })
        .where(and(eq(apiKeys.id, id), eq(apiKeys.agencyId, agencyId)))
        .returning({ id: apiKeys.id });

      return revoked.length === 0 ? err({ type: 'API_KEY_NOT_FOUND' }) : ok(id);
    },
  };
};
