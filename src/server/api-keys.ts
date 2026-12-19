import { randomUUID } from 'node:crypto';
import { err, ok } from 'awaitly';
import type { Result } from 'awaitly';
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
  readonly saveAgency: (agency: Agency) => void;
  /** For the operator, to give an agency its first key. */
  readonly create: (agencyId: string, request: ApiKeyRequest) => NewApiKey;
  /** For an agency, to make more: always its own, and never with more power than the key asking. */
  readonly createFrom: (parent: ApiKey, request: ApiKeyRequest) => Result<NewApiKey, { type: 'PERMISSION_NOT_HELD' }>;
  readonly authenticate: (apiKey: string) => Result<ApiKey, { type: 'UNKNOWN_API_KEY' }>;
  readonly isActive: (id: string) => boolean;
  readonly revoke: (agencyId: string, id: string) => Result<string, { type: 'API_KEY_NOT_FOUND' }>;
};

export const authorise = (key: ApiKey, permission: Permission): Result<ApiKey, { type: 'MISSING_PERMISSION' }> =>
  key.permissions.includes(permission) ? ok(key) : err({ type: 'MISSING_PERMISSION' });

export const createApiKeys = (db: Database): ApiKeys => {
  const create: ApiKeys['create'] = (agencyId, { name, permissions }) => {
    const apiKey = createSecret();
    const id = randomUUID();
    db.insert(apiKeys).values({ id, agencyId, name, permissions, keyHash: hashSecret(apiKey) }).run();

    return { id, apiKey };
  };

  return {
    saveAgency: ({ id, origins }) => {
      db.insert(agencies).values({ id, origins }).onConflictDoUpdate({ target: agencies.id, set: { origins } }).run();
    },

    create,

    createFrom: (parent, request) =>
      request.permissions.every((permission) => parent.permissions.includes(permission))
        ? ok(create(parent.agency.id, request))
        : err({ type: 'PERMISSION_NOT_HELD' }),

    authenticate: (apiKey) => {
      const key = db
        .select({ id: apiKeys.id, permissions: apiKeys.permissions, agency: agencies })
        .from(apiKeys)
        .innerJoin(agencies, eq(agencies.id, apiKeys.agencyId))
        .where(and(eq(apiKeys.keyHash, hashSecret(apiKey)), eq(apiKeys.enabled, true)))
        .get();

      return key === undefined ? err({ type: 'UNKNOWN_API_KEY' }) : ok(key);
    },

    isActive: (id) =>
      db
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.id, id), eq(apiKeys.enabled, true)))
        .get() !== undefined,

    revoke: (agencyId, id) => {
      const { changes } = db
        .update(apiKeys)
        .set({ enabled: false })
        .where(and(eq(apiKeys.id, id), eq(apiKeys.agencyId, agencyId)))
        .run();

      return changes === 0 ? err({ type: 'API_KEY_NOT_FOUND' }) : ok(id);
    },
  };
};
