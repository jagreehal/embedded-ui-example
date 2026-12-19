import { err, ok, run } from 'awaitly';
import type { AsyncResult, Result, UnexpectedError } from 'awaitly';
import { and, eq, gt, lte } from 'drizzle-orm';
import { authorise } from './api-keys.ts';
import type { ApiKey, ApiKeys } from './api-keys.ts';
import type { Database } from './database.ts';
import type { LinkRequest, Scope } from './schemas.ts';
import { createSecret, hashSecret } from './secrets.ts';
import { embedTokens } from './tables.ts';

export const LINK_TTL_MS = 2 * 60 * 1000;

export const SESSION_TTL_MS = 15 * 60 * 1000;

/** What one embed may do, fixed when the agency's server asks for the link. */
export type EmbedSession = { readonly apiKeyId: string; readonly agencyId: string; readonly origin: string; readonly scope: Scope };

type MissingPermission = { type: 'MISSING_PERMISSION' };

type OriginNotAllowed = { type: 'ORIGIN_NOT_ALLOWED' };

const SESSION_COLUMNS = {
  apiKeyId: embedTokens.apiKeyId,
  agencyId: embedTokens.agencyId,
  origin: embedTokens.origin,
  scope: embedTokens.scope,
};

export type Sessions = {
  readonly createLink: (apiKey: ApiKey, request: LinkRequest) => AsyncResult<string, MissingPermission | OriginNotAllowed | UnexpectedError>;
  /** Swaps a one-time link for a session. The second caller gets nothing. */
  readonly redeem: (linkToken: string) => Result<{ session: EmbedSession; sessionToken: string }, { type: 'LINK_EXPIRED' }>;
  readonly authenticate: (sessionToken: string) => Result<EmbedSession, { type: 'SESSION_EXPIRED' }>;
};

const checkOrigin = ({ agency }: ApiKey, origin: string): Result<string, OriginNotAllowed> =>
  agency.origins.includes(origin) ? ok(origin) : err({ type: 'ORIGIN_NOT_ALLOWED' });

const liveToken = (kind: 'link' | 'session', token: string) =>
  and(eq(embedTokens.tokenHash, hashSecret(token)), eq(embedTokens.kind, kind), gt(embedTokens.expiresAt, Date.now()));

export const createSessions = (db: Database, apiKeys: ApiKeys): Sessions => {
  const issue = (kind: 'link' | 'session', session: EmbedSession): string => {
    const token = createSecret();
    const expiresAt = Date.now() + (kind === 'link' ? LINK_TTL_MS : SESSION_TTL_MS);
    db.delete(embedTokens).where(lte(embedTokens.expiresAt, Date.now())).run();
    db.insert(embedTokens)
      .values({ ...session, kind, expiresAt, tokenHash: hashSecret(token) })
      .run();

    return token;
  };

  // Revoking a key also ends what it started.
  const ifKeyActive = (session: EmbedSession | undefined): EmbedSession | undefined =>
    session !== undefined && apiKeys.isActive(session.apiKeyId) ? session : undefined;

  return {
    createLink: async (apiKey, { origin, scope }) =>
      run(
        { authorise, checkOrigin },
        async (steps) => {
          const key = await steps.authorise(apiKey, `${scope.view}.write`);
          const allowed = await steps.checkOrigin(key, origin);

          return issue('link', { apiKeyId: key.id, agencyId: key.agency.id, origin: allowed, scope });
        },
        { workflowName: 'create-embed-link' },
      ),

    redeem: (linkToken) => {
      // One statement reads and deletes, so two requests can't both win.
      const session = ifKeyActive(db.delete(embedTokens).where(liveToken('link', linkToken)).returning(SESSION_COLUMNS).get());

      return session === undefined ? err({ type: 'LINK_EXPIRED' }) : ok({ session, sessionToken: issue('session', session) });
    },

    authenticate: (sessionToken) => {
      const session = ifKeyActive(db.select(SESSION_COLUMNS).from(embedTokens).where(liveToken('session', sessionToken)).get());

      return session === undefined ? err({ type: 'SESSION_EXPIRED' }) : ok(session);
    },
  };
};
