import { readFileSync } from 'node:fs';
import { err, ok } from 'awaitly';
import type { Result } from 'awaitly';
import { Scalar } from '@scalar/hono-api-reference';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { requestId } from 'hono/request-id';
import { z } from 'zod';
import { createApiKeys } from './api-keys.ts';
import type { Database } from './database.ts';
import { createAccreditation } from './accreditation.ts';
import { alreadySavedPage, donePage, failurePage, formPage } from './pages.ts';
import { createTravellers } from './travellers.ts';
import { describeError, describeIssues, describeRequest, sendProblem } from './problems.ts';
import type { Issue, Log } from './problems.ts';
import { createPublicApi } from './public-api.ts';
import { accreditationSchema, passportSchema } from './schemas.ts';
import { createSecret } from './secrets.ts';
import type { Vault } from './secrets.ts';
import { createSessions } from './sessions.ts';
import type { EmbedSession } from './sessions.ts';

type Deps = {
  readonly db: Database;
  readonly vault: Vault;
  /** Where browsers reach this service. Configured, never read from the Host header. */
  readonly publicUrl: string;
  readonly log: Log;
};

const EMBED_CSS = readFileSync(new URL('embed.css', import.meta.url), 'utf8');

/** The page's whole policy: no scripts, our own styles, forms sent only to us, framed only by the site the link was made for. */
const pagePolicy = (frameAncestors: string, nonce: string): string =>
  ["default-src 'none'", `style-src 'self' 'nonce-${nonce}'`, "base-uri 'none'", "form-action 'self'", 'sandbox allow-forms', `frame-ancestors ${frameAncestors}`].join('; ');

/** Scalar needs inline styles, but it may only call this service: a key typed into it goes nowhere else. */
const docsPolicy = (nonce: string): string =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

/** What a form sends: text, and the session's token. */
const formSchema = z.object({ token: z.string() }).catchall(z.string());

type Fields = Readonly<Record<string, string>>;

/** What to save once the session is used up, or what to correct. */
type Save = (db: Database) => Promise<void>;

const prepare = <Schema extends z.ZodType>(schema: Schema, fields: Fields, save: (details: z.infer<Schema>, db: Database) => Promise<void>): Result<Save, { type: 'VALIDATION_FAILED'; issues: ReadonlyArray<Issue> }> => {
  const parsed = schema.safeParse(fields);

  return parsed.success
    ? ok(async (db) => save(parsed.data, db))
    : err({ type: 'VALIDATION_FAILED', issues: describeIssues(parsed.error) });
};

type Page = { readonly origin: string; readonly status?: 200 | 400 | 409 | 401 | 410 | 413 | 500; readonly render: (nonce: string) => ReturnType<typeof donePage> };

const sendPage = (c: Context, { origin, status = 200, render }: Page) => {
  const nonce = createSecret();
  c.header('Content-Security-Policy', pagePolicy(origin, nonce));

  return c.html(render(nonce), status);
};

/** People see these addresses, so they answer with a page and not a problem document. */
const isEmbed = (c: Context): boolean => c.req.path === '/embed' || c.req.path.startsWith('/embed/');

// Holds nothing private, and who framed it may be unknown.
const sendFailure = (c: Context, reason: Parameters<typeof failurePage>[0], status: 401 | 410 | 413 | 500) =>
  sendPage(c, { origin: '*', status, render: () => failurePage(reason) });

export const createApp = ({ db, vault, publicUrl, log }: Deps): Hono => {
  const apiKeys = createApiKeys(db);
  const sessions = createSessions(db, apiKeys);
  const travellers = createTravellers(db, vault);
  const accreditation = createAccreditation(db, vault);

  const limitBody = bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => (isEmbed(c) ? sendFailure(c, 'PAYLOAD_TOO_LARGE', 413) : sendProblem(c, 'PAYLOAD_TOO_LARGE')),
  });

  const refuseSession = (c: Context) => {
    log({ event: 'security.denied', code: 'SESSION_EXPIRED', ...describeRequest(c) });

    return sendFailure(c, 'SESSION_EXPIRED', 401);
  };

  // Whose record it is always comes from the session, never from the form.
  const prepareSave = ({ agencyId, scope }: EmbedSession, fields: Fields) =>
    scope.view === 'traveller'
      ? prepare(passportSchema, fields, async (details, transaction) => {
          await createTravellers(transaction, vault).save(agencyId, scope.travellerId, details);
        })
      : prepare(accreditationSchema, fields, async (details, transaction) => {
          // Already submitted, perhaps from another tab, is where this person wanted to be.
          await createAccreditation(transaction, vault).submit(agencyId, details);
        });

  const app = new Hono();

  app.onError((error, c) => {
    // The only expected one: the JSON parser's. Its message quotes the body, so ours is fixed.
    if (error instanceof HTTPException && error.status === 400) {
      return sendProblem(c, 'MALFORMED_JSON');
    }

    log({ event: 'request.failed', code: 'INTERNAL_ERROR', ...describeRequest(c), error: describeError(error) });

    return isEmbed(c) ? sendFailure(c, 'INTERNAL_ERROR', 500) : sendProblem(c, 'INTERNAL_ERROR');
  });

  app.notFound((c) => sendProblem(c, 'NOT_FOUND'));

  app.use(requestId());

  app.use(async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');

    if (publicUrl.startsWith('https:')) {
      c.header('Strict-Transport-Security', 'max-age=31536000');
    }
  });

  app.use('/v1/*', limitBody, async (c, next) => {
    c.header('Cache-Control', 'no-store');

    if (['POST', 'PUT'].includes(c.req.method) && !/^application\/json\b/i.test(c.req.header('content-type') ?? '')) {
      return sendProblem(c, 'UNSUPPORTED_MEDIA_TYPE');
    }

    return next();
  });

  app.route('/', createPublicApi({ apiKeys, sessions, travellers, publicUrl, log }));

  app.get(
        '/docs',
        Scalar((c) => {
          const nonce = createSecret();
          c.header('Content-Security-Policy', docsPolicy(nonce));

          return {
            nonce,
            pageTitle: 'Embedded UI API',
            url: '/v1/openapi.json',
            // Pinned: without a version the CDN serves whatever was released last.
            cdn: 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.88.2/dist/browser/standalone.js',
            telemetry: false,
            agent: { disabled: true },
            mcp: { disabled: true },
            hideClientButton: true,
            showDeveloperTools: 'never',
          };
        }),
      );

  app.get('/embed.css', (c) => {
    c.header('Cache-Control', 'public, max-age=300');
    c.header('Cross-Origin-Resource-Policy', 'cross-origin');

    return c.body(EMBED_CSS, 200, { 'Content-Type': 'text/css; charset=utf-8' });
  });

  // The iframe's requests: open the one-time link, then send the form or ask for more time.
  app.use('/embed/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    // An agency's page that is cross-origin isolated refuses a frame without these.
    c.header('Cross-Origin-Embedder-Policy', 'require-corp');
    c.header('Cross-Origin-Resource-Policy', 'cross-origin');

    return next();
  });

  app.use('/embed/*', limitBody);

  // What a browser asks for when it restores an old tab.
  app.get('/embed', (c) => sendFailure(c, 'LINK_EXPIRED', 410));

  app.get('/embed/:token', async (c) => {
    const redeemed = await sessions.redeem(c.req.param('token'));

    if (!redeemed.ok) {
      return sendFailure(c, 'LINK_EXPIRED', 410);
    }

    const { session, sessionToken: token, lifetime } = redeemed.value;
    const { agencyId, origin, scope } = session;
    const { view } = scope;

    if (view === 'accreditation') {
      const inReview = (await accreditation.status(agencyId)) === 'in_review';

      return sendPage(c, { origin, render: (nonce) => (inReview ? donePage(view) : formPage({ view, token, lifetime, nonce })) });
    }

    const traveller = await travellers.get(agencyId, scope.travellerId);
    const onFile = traveller.ok ? traveller.value : undefined;

    return sendPage(c, { origin, render: (nonce) => formPage({ view, token, lifetime, nonce, onFile }) });
  });

  const whyEnded = async (token: string) => ({ type: (await sessions.hasSaved(token)) ? ('ALREADY_SAVED' as const) : ('SESSION_EXPIRED' as const) });

  type SentForm = { readonly token: string; readonly fields: Fields; readonly session: EmbedSession };

  const readForm = async (c: Context): Promise<Result<SentForm, { type: 'SESSION_EXPIRED' } | { type: 'ALREADY_SAVED' }>> => {
    const form = formSchema.safeParse(await c.req.parseBody());

    if (!form.success) {
      return err({ type: 'SESSION_EXPIRED' });
    }

    const { token, ...fields } = form.data;
    const session = await sessions.authenticate(token);

    if (!session.ok) {
      return err(await whyEnded(token));
    }

    return ok({ token, fields, session: session.value });
  };

  const refuseForm = (c: Context, { type }: { type: 'SESSION_EXPIRED' | 'ALREADY_SAVED' }) => {
    return type === 'SESSION_EXPIRED' ? refuseSession(c) : sendPage(c, { origin: '*', status: 409, render: alreadySavedPage });
  };

  /** Sends the form back with what was typed and its full time again: someone is there. */
  const sendBack = async (c: Context, { token, fields, session }: SentForm, issues: ReadonlyArray<Issue>) => {
    const renewed = await sessions.renew(token);

    if (!renewed.ok) {
      return refuseSession(c);
    }

    const { origin, scope } = session;
    const toCorrect = issues.length > 0;

    return sendPage(c, {
      origin,
      status: toCorrect ? 400 : 200,
      render: (nonce) => formPage({ view: scope.view, token, lifetime: renewed.value, nonce, sent: fields, issues, renewed: !toCorrect }),
    });
  };

  app.post('/embed/renew', async (c) => {
    const form = await readForm(c);

    return form.ok ? sendBack(c, form.value, []) : refuseForm(c, form.error);
  });

  app.post('/embed', async (c) => {
    const form = await readForm(c);

    if (!form.ok) {
      return refuseForm(c, form.error);
    }

    const { token, fields, session } = form.value;
    const { agencyId, apiKeyId, origin, scope } = session;
    const save = prepareSave(session, fields);

    if (!save.ok) {
      return sendBack(c, form.value, save.error.issues);
    }

    // Together, so a save that fails leaves the session usable.
    const saved = await db.transaction(async (transaction) => {
      if (!(await createSessions(transaction, createApiKeys(transaction)).finish(token))) {
        return false;
      }

      await save.value(transaction);

      return true;
    });

    if (!saved) {
      return refuseForm(c, await whyEnded(token));
    }

    const change = scope.view === 'traveller' ? ({ action: 'traveller.saved', target: scope.travellerId } as const) : ({ action: 'accreditation.submitted', target: agencyId } as const);
    log({ event: 'audit', ...change, requestId: c.get('requestId'), agencyId, apiKeyId });

    return sendPage(c, { origin, render: () => donePage(scope.view) });
  });

  return app;
};
