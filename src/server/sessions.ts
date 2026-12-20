import { err, ok, run } from 'awaitly';
import type { AsyncResult, Result, UnexpectedError } from 'awaitly';
import { and, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { authorise } from './api-keys.ts';
import type { ApiKey, ApiKeys } from './api-keys.ts';
import type { Database } from './database.ts';
import type { LinkRequest, Scope } from './schemas.ts';
import { createSecret, hashSecret } from './secrets.ts';
import { embedTokens } from './tables.ts';

export const LINK_TTL_MS = 2 * 60 * 1000;

export const SESSION_TTL_MS = 15 * 60 * 1000;

/** However often it is renewed, so a stolen token can't be kept alive. */
export const SESSION_MAX_MS = 60 * 60 * 1000;

/** What one embed may do, fixed when the agency's server asks for the link. */
export type EmbedSession = { readonly apiKeyId: string; readonly agencyId: string; readonly origin: string; readonly scope: Scope };

/** When a session ends, and whether that can still be put off. */
export type Lifetime = { readonly expiresAt: number; readonly renewable: boolean };

type SessionExpired = { type: 'SESSION_EXPIRED' };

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
  readonly redeem: (linkToken: string) => AsyncResult<{ session: EmbedSession; sessionToken: string; lifetime: Lifetime }, { type: 'LINK_EXPIRED' }>;
  readonly authenticate: (sessionToken: string) => AsyncResult<EmbedSession, SessionExpired>;
  /** Gives a live session its full time again, up to its limit. */
  readonly renew: (sessionToken: string) => AsyncResult<Lifetime, SessionExpired>;
  /** Uses the session up. False when it had already ended, so only one of two saves goes ahead. */
  readonly finish: (sessionToken: string) => Promise<boolean>;
  /** Whether this session has already saved, so a second click can be told so. */
  readonly hasSaved: (sessionToken: string) => Promise<boolean>;
};

const checkOrigin = ({ agency }: ApiKey, origin: string): Result<string, OriginNotAllowed> =>
  agency.origins.includes(origin) ? ok(origin) : err({ type: 'ORIGIN_NOT_ALLOWED' });

const liveToken = (kind: 'link' | 'session' | 'saved', token: string) =>
  and(eq(embedTokens.tokenHash, hashSecret(token)), eq(embedTokens.kind, kind), gt(embedTokens.expiresAt, Date.now()));

export const createSessions = (db: Database, apiKeys: ApiKeys): Sessions => {
  const issue = async (kind: 'link' | 'session', session: EmbedSession): Promise<string> => {
    const token = createSecret();
    const now = Date.now();

    const expiry = kind === 'link' ? { expiresAt: now + LINK_TTL_MS } : { expiresAt: now + SESSION_TTL_MS, renewableUntil: now + SESSION_MAX_MS };

    // Skips rows another request is clearing, so the two never wait for each other.
    const expired = db.select({ tokenHash: embedTokens.tokenHash }).from(embedTokens).where(lte(embedTokens.expiresAt, now)).for('update', { skipLocked: true });

    await db.delete(embedTokens).where(inArray(embedTokens.tokenHash, expired));
    await db.insert(embedTokens).values({ ...session, ...expiry, kind, tokenHash: hashSecret(token) });

    return token;
  };

  // Revoking a key also ends what it started.
  const ifKeyActive = async ([session]: ReadonlyArray<EmbedSession>): Promise<EmbedSession | undefined> =>
    session !== undefined && (await apiKeys.isActive(session.apiKeyId)) ? session : undefined;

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

    redeem: async (linkToken) => {
      // One statement reads and deletes, so two requests can't both win.
      const session = await ifKeyActive(await db.delete(embedTokens).where(liveToken('link', linkToken)).returning(SESSION_COLUMNS));

      return session === undefined
        ? err({ type: 'LINK_EXPIRED' })
        : ok({ session, sessionToken: await issue('session', session), lifetime: { expiresAt: Date.now() + SESSION_TTL_MS, renewable: true } });
    },

    authenticate: async (sessionToken) => {
      const session = await ifKeyActive(await db.select(SESSION_COLUMNS).from(embedTokens).where(liveToken('session', sessionToken)));

      return session === undefined ? err({ type: 'SESSION_EXPIRED' }) : ok(session);
    },

    renew: async (sessionToken) => {
      const { expiresAt, renewableUntil } = embedTokens;

      const [renewed] = await db
        .update(embedTokens)
        .set({ expiresAt: sql`greatest(${expiresAt}, least(${Date.now() + SESSION_TTL_MS}::bigint, coalesce(${renewableUntil}, ${expiresAt})))` })
        .where(liveToken('session', sessionToken))
        .returning({ expiresAt, renewableUntil });

      return renewed === undefined
        ? err({ type: 'SESSION_EXPIRED' })
        : ok({ expiresAt: renewed.expiresAt, renewable: renewed.expiresAt < (renewed.renewableUntil ?? 0) });
    },

    finish: async (sessionToken) => {
      const finished = await db.update(embedTokens).set({ kind: 'saved' }).where(liveToken('session', sessionToken)).returning({ kind: embedTokens.kind });

      return finished.length === 1;
    },

    hasSaved: async (sessionToken) => (await ifKeyActive(await db.select(SESSION_COLUMNS).from(embedTokens).where(liveToken('saved', sessionToken)))) !== undefined,
  };
};
