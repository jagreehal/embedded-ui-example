/** The API agencies' servers call, and the OpenAPI document that describes it. Both come from the routes below. */
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { match } from 'awaitly';
import type { Context } from 'hono';
import { defineMiddleware } from 'hono/handler';
import { authorise } from './api-keys.ts';
import type { ApiKey, ApiKeys } from './api-keys.ts';
import { bearerToken } from './bearer-token.ts';
import { createFail, sendValidationProblem } from './problems.ts';
import type { Log } from './problems.ts';
import { apiKeyRequestSchema, linkRequestSchema } from './schemas.ts';
import type { Sessions } from './sessions.ts';
import type { Travellers } from './travellers.ts';

type Deps = {
  readonly apiKeys: ApiKeys;
  readonly sessions: Sessions;
  readonly travellers: Travellers;
  readonly publicUrl: string;
  readonly log: Log;
};

type Env = { Variables: { apiKey: ApiKey; requestId: string } };

const problemSchema = z
  .object({
    title: z.string(),
    status: z.int(),
    detail: z.string().openapi({ description: 'For people. It may change, so do not parse it.' }),
    code: z.string().openapi({ description: 'Stable: branch on this. New codes may appear; treat an unknown one by its status.' }),
    requestId: z.string().openapi({ description: 'Quote it to support.' }),
    details: z
      .object({ issues: z.array(z.object({ path: z.string(), message: z.string() })) })
      .optional()
      .openapi({ description: 'On VALIDATION_FAILED: each field to fix.' }),
  })
  .openapi('Problem');

const problem = (description: string) => ({ description, content: { 'application/problem+json': { schema: problemSchema } } });

const json = <Schema extends z.ZodType>(description: string, schema: Schema) => ({ description, content: { 'application/json': { schema } } });

const COMMON_PROBLEMS = {
  401: problem('UNKNOWN_API_KEY'),
  500: problem('INTERNAL_ERROR'),
};

const BODY_PROBLEMS = {
  400: problem('VALIDATION_FAILED or MALFORMED_JSON'),
  413: problem('PAYLOAD_TOO_LARGE'),
  415: problem('UNSUPPORTED_MEDIA_TYPE'),
};

export const createPublicApi = ({ apiKeys, sessions, travellers, publicUrl, log }: Deps): OpenAPIHono<Env> => {
  const fail = createFail(log);

  const authenticated = defineMiddleware(async (c: Context<Env>, next) => {
    const key = await apiKeys.authenticate(bearerToken(c));

    if (!key.ok) {
      return fail(c, key.error);
    }

    c.set('apiKey', key.value);

    return next();
  });

  const shared = { middleware: authenticated, security: [{ apiKey: [] }] };

  const app = new OpenAPIHono<Env>({
    defaultHook: (result, c) => (result.success ? undefined : sendValidationProblem(c, result.error)),
  });

  app.openAPIRegistry.registerComponent('securitySchemes', 'apiKey', { type: 'http', scheme: 'bearer' });

  app.openapi(
    createRoute({
      ...shared,
      method: 'post',
      path: '/v1/embed-links',
      operationId: 'createEmbedLink',
      summary: 'Make a one-time link to a form',
      description:
        'Use the link as the src of an iframe. It works once, within 2 minutes. Check who your visitor is first: the form edits whichever traveller you name. Needs traveller.write or accreditation.write, to match the view.',
      request: { body: { required: true, content: { 'application/json': { schema: linkRequestSchema } } } },
      responses: {
        201: json('The link', z.object({ url: z.url() }).openapi('Link')),
        403: problem('MISSING_PERMISSION or ORIGIN_NOT_ALLOWED'),
        ...BODY_PROBLEMS,
        ...COMMON_PROBLEMS,
      },
    }),
    async (c) =>
      match(await sessions.createLink(c.var.apiKey, c.req.valid('json')), {
        ok: (token) => c.json({ url: `${publicUrl}/embed/${token}` }, 201),
        MISSING_PERMISSION: (error) => fail(c, error),
        ORIGIN_NOT_ALLOWED: (error) => fail(c, error),
        UnexpectedError: (error) => {
          throw error;
        },
      }),
  );

  app.openapi(
    createRoute({
      ...shared,
      method: 'get',
      path: '/v1/travellers/{travellerId}',
      operationId: 'getTraveller',
      summary: "Read what is on file for a traveller",
      description: 'Needs traveller.read. The full passport number is never returned.',
      request: { params: z.object({ travellerId: z.string().openapi({ example: 'sam' }) }) },
      responses: {
        200: json('The traveller', z.object({ fullName: z.string(), passportNumberEnding: z.string().openapi({ example: '6789' }) }).openapi('Traveller')),
        403: problem('MISSING_PERMISSION'),
        404: problem('TRAVELLER_NOT_FOUND'),
        ...COMMON_PROBLEMS,
      },
    }),
    async (c) => {
      const key = authorise(c.var.apiKey, 'traveller.read');

      if (!key.ok) {
        return fail(c, key.error);
      }

      const traveller = await travellers.get(key.value.agency.id, c.req.valid('param').travellerId);

      return traveller.ok ? c.json(traveller.value, 200) : fail(c, traveller.error);
    },
  );

  app.openapi(
    createRoute({
      ...shared,
      method: 'post',
      path: '/v1/api-keys',
      operationId: 'createApiKey',
      summary: 'Make an API key',
      description: 'Needs api-keys.write. A key can only pass on permissions it holds. The new key is shown once.',
      request: { body: { required: true, content: { 'application/json': { schema: apiKeyRequestSchema } } } },
      responses: {
        201: json('The new key', z.object({ id: z.string(), apiKey: z.string() }).openapi('NewApiKey')),
        403: problem('MISSING_PERMISSION or PERMISSION_NOT_HELD'),
        ...BODY_PROBLEMS,
        ...COMMON_PROBLEMS,
      },
    }),
    async (c) => {
      const parent = authorise(c.var.apiKey, 'api-keys.write');

      if (!parent.ok) {
        return fail(c, parent.error);
      }

      const created = await apiKeys.createFrom(parent.value, c.req.valid('json'));

      if (!created.ok) {
        return fail(c, created.error);
      }

      const { id, agency } = parent.value;
      log({ event: 'audit', action: 'api-key.created', requestId: c.get('requestId'), agencyId: agency.id, apiKeyId: id, target: created.value.id });

      return c.json(created.value, 201);
    },
  );

  app.openapi(
    createRoute({
      ...shared,
      method: 'delete',
      path: '/v1/api-keys/{id}',
      operationId: 'revokeApiKey',
      summary: 'Revoke an API key',
      description: 'Needs api-keys.write. Also ends every session the key started, but not the keys made from it.',
      request: { params: z.object({ id: z.string() }) },
      responses: {
        204: { description: 'Revoked' },
        403: problem('MISSING_PERMISSION'),
        404: problem('API_KEY_NOT_FOUND'),
        ...COMMON_PROBLEMS,
      },
    }),
    async (c) => {
      const key = authorise(c.var.apiKey, 'api-keys.write');

      if (!key.ok) {
        return fail(c, key.error);
      }

      const revoked = await apiKeys.revoke(key.value.agency.id, c.req.valid('param').id);

      if (!revoked.ok) {
        return fail(c, revoked.error);
      }

      const { id, agency } = key.value;
      log({ event: 'audit', action: 'api-key.revoked', requestId: c.get('requestId'), agencyId: agency.id, apiKeyId: id, target: revoked.value });

      return c.body(null, 204);
    },
  );

  app.doc31('/v1/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Embedded UI API', version: '1.0.0', description: 'Put secure traveller and accreditation forms in your own site.' },
    servers: [{ url: publicUrl }],
  });

  return app;
};
