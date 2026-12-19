import { Scalar } from '@scalar/hono-api-reference';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { defineMiddleware } from 'hono/handler';
import { html } from 'hono/html';
import { HTTPException } from 'hono/http-exception';
import { requestId } from 'hono/request-id';
import { validator } from 'hono/validator';
import type { z } from 'zod';
import { createApiKeys } from './api-keys.ts';
import { bearerToken } from './bearer-token.ts';
import type { Database } from './database.ts';
import { createAccreditation } from './accreditation.ts';
import { createTravellers } from './travellers.ts';
import { createFail, describeError, describeRequest, sendProblem, sendValidationProblem } from './problems.ts';
import type { Log } from './problems.ts';
import { createPublicApi } from './public-api.ts';
import { accreditationSchema, passportSchema } from './schemas.ts';
import { createSecret } from './secrets.ts';
import type { Vault } from './secrets.ts';
import { createSessions } from './sessions.ts';
import type { EmbedSession } from './sessions.ts';

type Deps = {
  readonly db: Database;
  readonly vault: Vault;
  /** The built UI page. */
  readonly indexHtml: string;
  /** Where browsers reach this service. Configured, never read from the Host header. */
  readonly publicUrl: string;
  readonly log: Log;
};

const jsonBody = <Schema extends z.ZodType>(schema: Schema) =>
  validator('json', (body, c) => {
    const parsed = schema.safeParse(body);

    return parsed.success ? parsed.data : sendValidationProblem(c, parsed.error);
  });

/** The page's whole policy: our own scripts, styles and API, framed only by the site the link was made for. */
const pagePolicy = (frameAncestors: string): string =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');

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

const renderPage = async (indexHtml: string, { origin, scope }: EmbedSession, sessionToken: string): Promise<string> => {
  const meta = await html`<meta name="embed-view" content="${scope.view}" /><meta name="embed-origin" content="${origin}" /><meta name="embed-token" content="${sessionToken}" />`;

  return indexHtml.replace('</head>', () => `${meta}</head>`);
};

const LINK_EXPIRED_PAGE = '<!doctype html><html lang="en"><title>Link expired</title><p role="alert">This link has expired. Please reopen the form from the site you came from.</p></html>';

// oxlint-disable-next-line typescript/explicit-module-boundary-types -- the typed client is inferred from these routes; writing the type out would repeat them all
export const createApp = ({ db, vault, indexHtml, publicUrl, log }: Deps) => {
  const apiKeys = createApiKeys(db);
  const sessions = createSessions(db, apiKeys);
  const travellers = createTravellers(db, vault);
  const accreditation = createAccreditation(db, vault);

  const fail = createFail(log);

  // Who and what always come from the session, never from the request.
  const travellerSession = defineMiddleware(async (c: Context<{ Variables: { agencyId: string; travellerId: string } }>, next) => {
    const session = sessions.authenticate(bearerToken(c));

    if (!session.ok) {
      return fail(c, session.error);
    }

    const { agencyId, scope } = session.value;

    if (scope.view !== 'traveller') {
      return fail(c, { type: 'WRONG_VIEW' });
    }

    c.set('agencyId', agencyId);
    c.set('travellerId', scope.travellerId);

    return next();
  });

  const accreditationSession = defineMiddleware(async (c: Context<{ Variables: { agencyId: string } }>, next) => {
    const session = sessions.authenticate(bearerToken(c));

    if (!session.ok) {
      return fail(c, session.error);
    }

    if (session.value.scope.view !== 'accreditation') {
      return fail(c, { type: 'WRONG_VIEW' });
    }

    c.set('agencyId', session.value.agencyId);

    return next();
  });

  return (
    new Hono()
      .onError((error, c) => {
        // The only expected one: the JSON parser's. Its message quotes the body, so ours is fixed.
        if (error instanceof HTTPException && error.status === 400) {
          return sendProblem(c, 'MALFORMED_JSON');
        }

        log({ event: 'request.failed', code: 'INTERNAL_ERROR', ...describeRequest(c), error: describeError(error) });

        return sendProblem(c, 'INTERNAL_ERROR');
      })
      .notFound((c) => sendProblem(c, 'NOT_FOUND'))
      .use(requestId())
      .use(async (c, next) => {
        await next();
        c.header('X-Content-Type-Options', 'nosniff');
        c.header('Referrer-Policy', 'no-referrer');
      })
      .use('/v1/*', bodyLimit({ maxSize: 16 * 1024, onError: (c) => sendProblem(c, 'PAYLOAD_TOO_LARGE') }), async (c, next) => {
        c.header('Cache-Control', 'no-store');

        if (['POST', 'PUT'].includes(c.req.method) && !/^application\/json\b/i.test(c.req.header('content-type') ?? '')) {
          return sendProblem(c, 'UNSUPPORTED_MEDIA_TYPE');
        }

        return next();
      })

      .route('/', createPublicApi({ apiKeys, sessions, travellers, publicUrl, log }))

      .get(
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
      )

      // For the iframe: the one-time link, then the API its page calls.
      .get('/embed/:token', async (c) => {
        c.header('Cache-Control', 'no-store');
        const redeemed = sessions.redeem(c.req.param('token'));

        if (!redeemed.ok) {
          // Holds nothing private, and who framed it is unknown.
          c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors *");

          return c.html(LINK_EXPIRED_PAGE, 410);
        }

        const { session, sessionToken } = redeemed.value;
        c.header('Content-Security-Policy', pagePolicy(session.origin));

        return c.html(await renderPage(indexHtml, session, sessionToken));
      })
      .get('/v1/embed/traveller', travellerSession, (c) => {
        const traveller = travellers.get(c.var.agencyId, c.var.travellerId);

        return traveller.ok ? c.json(traveller.value, 200) : fail(c, traveller.error);
      })
      .put('/v1/embed/traveller', travellerSession, jsonBody(passportSchema), (c) => c.json(travellers.save(c.var.agencyId, c.var.travellerId, c.req.valid('json')), 200))
      .get('/v1/embed/accreditation', accreditationSession, (c) => c.json({ status: accreditation.status(c.var.agencyId) }, 200))
      .post('/v1/embed/accreditation', accreditationSession, jsonBody(accreditationSchema), (c) => {
        const submitted = accreditation.submit(c.var.agencyId, c.req.valid('json'));

        return submitted.ok ? c.json({ status: submitted.value }, 201) : fail(c, submitted.error);
      })
  );
};

export type App = ReturnType<typeof createApp>;
