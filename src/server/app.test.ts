import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiKeys } from './api-keys.ts';
import type { NewApiKey } from './api-keys.ts';
import { createApp } from './app.ts';
import { openDatabase } from './database.ts';
import type { LogEntry } from './problems.ts';
import { PERMISSIONS } from './schemas.ts';
import type { ApiKeyRequest, AccreditationDetails, LinkRequest, PassportDetails, Permission } from './schemas.ts';
import { createSecret, createVault } from './secrets.ts';
import { LINK_TTL_MS, SESSION_TTL_MS } from './sessions.ts';
import { accreditations, travellers } from './tables.ts';

const PUBLIC_URL = 'https://embed.example';
const PASSPORT = { fullName: 'Sam Lee', passportNumber: '123 456 789', expiryDate: '2035-06-30' };
const ACCREDITATION = { agencyName: 'Acme Ltd', licenceNumber: 'TA123456', managerName: 'Alex Roe', managerEmail: 'alex@acme.example' };

type Tenant = { readonly origin: string; readonly apiKey: string };

type Body = LinkRequest | ApiKeyRequest | Partial<PassportDetails & AccreditationDetails & { travellerId: string }>;

const setUp = () => {
  const db = openDatabase(':memory:');
  const apiKeys = createApiKeys(db);
  const logged: Array<LogEntry> = [];

  const app = createApp({
    log: (entry) => {
      logged.push(entry);
    },
    db,
    vault: createVault(createSecret()),
    indexHtml: '<html><head></head><body></body></html>',
    publicUrl: PUBLIC_URL,
  });

  const addTenant = (id: string): Tenant => {
    const origin = `https://${id}.example`;

    apiKeys.saveAgency({ id, origins: [origin] });

    return { origin, apiKey: apiKeys.create(id, { name: 'Admin', permissions: PERMISSIONS }).apiKey };
  };

  const acme = addTenant('acme');
  const globex = addTenant('globex');

  const read = async (path: string, token: string) => app.request(path, { headers: { authorization: `Bearer ${token}` } });

  const send = async (route: `${'POST' | 'PUT'} ${string}`, token: string, body: Body) => {
    const [method = '', path = ''] = route.split(' ');

    return app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  };

  const createLink = async (agency: Tenant, scope: LinkRequest['scope']): Promise<string> => {
    const response = await send('POST /v1/embed-links', agency.apiKey, { origin: agency.origin, scope });
    const { url }: { url: string } = await response.json();

    return url.replace(PUBLIC_URL, '');
  };

  const openSession = async (agency: Tenant, scope: LinkRequest['scope']): Promise<string> => {
    const page = await (await app.request(await createLink(agency, scope))).text();

    return /name="embed-token" content="([^"]+)"/.exec(page)?.[1] ?? '';
  };

  const createKey = async (parent: Tenant, permissions: ReadonlyArray<Permission>): Promise<NewApiKey> => {
    const response = await send('POST /v1/api-keys', parent.apiKey, { name: 'Test', permissions });

    const created: NewApiKey = await response.json();

    return created;
  };

  const revokeKey = async (agency: Tenant, id: string) =>
    app.request(`/v1/api-keys/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${agency.apiKey}` } });

  return { app, db, logged, acme, globex, read, send, createLink, openSession, createKey, revokeKey };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('asking for a link', () => {
  it('refuses an unknown API key', async () => {
    const { acme, send } = setUp();

    const response = await send('POST /v1/embed-links', 'wrong', { origin: acme.origin, scope: { view: 'accreditation' } });

    expect(response.status).toBe(401);
  });

  it("refuses a site that isn't one of the agency's", async () => {
    const { acme, globex, send } = setUp();

    const response = await send('POST /v1/embed-links', acme.apiKey, { origin: globex.origin, scope: { view: 'accreditation' } });

    expect(response.status).toBe(403);
  });
});

describe('opening a link', () => {
  it('works for only one of two simultaneous requests', async () => {
    const { acme, app, createLink } = setUp();
    const link = await createLink(acme, { view: 'accreditation' });

    const responses = await Promise.all([app.request(link), app.request(link)]);

    expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 410]);
  });

  it('stops working when the link expires', async () => {
    const { acme, app, createLink } = setUp();
    const link = await createLink(acme, { view: 'accreditation' });

    vi.advanceTimersByTime(LINK_TTL_MS);

    expect((await app.request(link)).status).toBe(410);
  });

  it('lets only the site it was made for frame the page', async () => {
    const { acme, app, createLink } = setUp();

    const page = await app.request(await createLink(acme, { view: 'accreditation' }));

    expect(page.headers.get('content-security-policy')).toMatch(/frame-ancestors https:\/\/acme\.example$/);
  });

  it('keeps the page, and the token in it, out of caches', async () => {
    const { acme, app, createLink } = setUp();

    const page = await app.request(await createLink(acme, { view: 'accreditation' }));

    expect(page.headers.get('cache-control')).toBe('no-store');
  });
});

describe('a session', () => {
  it('stops working when it expires', async () => {
    const { acme, read, openSession } = setUp();
    const token = await openSession(acme, { view: 'accreditation' });

    vi.advanceTimersByTime(SESSION_TTL_MS);

    expect((await read('/v1/embed/accreditation', token)).status).toBe(401);
  });

  it.each([
    { scope: { view: 'accreditation' } as const, route: 'PUT /v1/embed/traveller' as const, body: PASSPORT },
    { scope: { view: 'traveller', travellerId: 'sam' } as const, route: 'POST /v1/embed/accreditation' as const, body: ACCREDITATION },
  ])('for $scope.view is refused at $route', async ({ scope, route, body }) => {
    const { acme, send, openSession } = setUp();

    const response = await send(route, await openSession(acme, scope), body);

    expect(response.status).toBe(403);
  });
});

describe('saving passport details', () => {
  it('changes only the traveller the link was made for', async () => {
    const { acme, globex, read, send, openSession } = setUp();

    await send('PUT /v1/embed/traveller', await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);

    const statuses = await Promise.all([
      read('/v1/travellers/sam', acme.apiKey),
      read('/v1/travellers/alex', acme.apiKey),
      read('/v1/travellers/sam', globex.apiKey),
    ]);

    expect(statuses.map(({ status }) => status)).toEqual([200, 404, 404]);
  });

  it('refuses a passport that has expired', async () => {
    const { acme, send, openSession } = setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    const response = await send('PUT /v1/embed/traveller', token, { ...PASSPORT, expiryDate: '2020-01-01' });

    expect(response.status).toBe(400);
  });

  it('refuses a body that names another traveller', async () => {
    const { acme, send, openSession } = setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    const response = await send('PUT /v1/embed/traveller', token, { ...PASSPORT, travellerId: 'alex' });

    expect(response.status).toBe(400);
  });

  it('reads back only the end of the passport number', async () => {
    const { acme, read, send, openSession } = setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });
    await send('PUT /v1/embed/traveller', token, PASSPORT);

    const response = await read('/v1/embed/traveller', token);

    expect(await response.json()).toEqual({ fullName: 'Sam Lee', passportNumberEnding: '6789' });
  });

  it('names each bad field without repeating what was typed', async () => {
    const { acme, send, openSession } = setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    const response = await send('PUT /v1/embed/traveller', token, { ...PASSPORT, passportNumber: '1234' });

    expect(await response.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: 'passportNumber', message: 'Enter the 6 to 9 letters and digits of the passport number' }] },
    });
  });
});

describe('submitting an agency for review', () => {
  it('is refused the second time', async () => {
    const { acme, send, openSession } = setUp();
    const token = await openSession(acme, { view: 'accreditation' });
    await send('POST /v1/embed/accreditation', token, ACCREDITATION);

    expect((await send('POST /v1/embed/accreditation', token, ACCREDITATION)).status).toBe(409);
  });
});

describe('an API key', () => {
  it('with only traveller.read reads a traveller', async () => {
    const { acme, read, send, openSession, createKey } = setUp();
    await send('PUT /v1/embed/traveller', await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);

    const readOnly = await createKey(acme, ['traveller.read']);

    expect((await read('/v1/travellers/sam', readOnly.apiKey)).status).toBe(200);
  });

  it.each([
    { held: 'traveller.read', scope: { view: 'traveller', travellerId: 'sam' } },
    { held: 'accreditation.write', scope: { view: 'traveller', travellerId: 'sam' } },
    { held: 'traveller.write', scope: { view: 'accreditation' } },
  ] as const)('with only $held is refused a $scope.view link', async ({ held, scope }) => {
    const { acme, send, createKey } = setUp();
    const { apiKey } = await createKey(acme, [held]);

    expect((await send('POST /v1/embed-links', apiKey, { origin: acme.origin, scope })).status).toBe(403);
  });

  it('without traveller.read is refused a traveller', async () => {
    const { acme, read, createKey } = setUp();
    const { apiKey } = await createKey(acme, ['traveller.write']);

    expect((await read('/v1/travellers/sam', apiKey)).status).toBe(403);
  });

  it('without api-keys.write is refused another key', async () => {
    const { acme, send, createKey } = setUp();
    const { apiKey } = await createKey(acme, ['traveller.read']);

    expect((await send('POST /v1/api-keys', apiKey, { name: 'Test', permissions: ['traveller.read'] })).status).toBe(403);
  });

  it("is refused a new key with a permission it doesn't hold", async () => {
    const { acme, send, createKey } = setUp();
    const { apiKey } = await createKey(acme, ['api-keys.write']);

    expect((await send('POST /v1/api-keys', apiKey, { name: 'Test', permissions: ['traveller.read'] })).status).toBe(403);
  });

  it('stops working when revoked', async () => {
    const { acme, read, createKey, revokeKey } = setUp();
    const { id, apiKey } = await createKey(acme, ['traveller.read']);

    await revokeKey(acme, id);

    expect((await read('/v1/travellers/sam', apiKey)).status).toBe(401);
  });

  it('takes the sessions it started with it when revoked', async () => {
    const { acme, read, openSession, createKey, revokeKey } = setUp();
    const { id, apiKey } = await createKey(acme, ['accreditation.write']);
    const token = await openSession({ ...acme, apiKey }, { view: 'accreditation' });

    await revokeKey(acme, id);

    expect((await read('/v1/embed/accreditation', token)).status).toBe(401);
  });

  it('is not found when another agency tries to revoke it', async () => {
    const { acme, globex, createKey, revokeKey } = setUp();
    const { id } = await createKey(acme, ['traveller.read']);

    expect((await revokeKey(globex, id)).status).toBe(404);
  });
});

describe('the database', () => {
  it('holds no full passport or manager details in the clear', async () => {
    const { acme, db, send, openSession } = setUp();
    await send('PUT /v1/embed/traveller', await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);
    await send('POST /v1/embed/accreditation', await openSession(acme, { view: 'accreditation' }), ACCREDITATION);

    const stored = JSON.stringify([db.select().from(travellers).all(), db.select().from(accreditations).all()]);

    expect(stored).toContain('Sam Lee');
    expect(stored).not.toMatch(/123456789|2035-06-30|Alex Roe|alex@acme/);
  });
});

describe('a failed request', () => {
  const json = { 'content-type': 'application/json' };

  it.each([
    { name: 'a body that is not JSON', path: '/v1/api-keys', init: { method: 'POST', headers: json, body: '{' }, status: 400, code: 'MALFORMED_JSON' },
    { name: 'no API key', path: '/v1/travellers/sam', init: {}, status: 401, code: 'UNKNOWN_API_KEY' },
    { name: 'an unknown address', path: '/v1/nothing', init: {}, status: 404, code: 'NOT_FOUND' },
    { name: 'a body over the limit', path: '/v1/api-keys', init: { method: 'POST', headers: json, body: 'x'.repeat(17 * 1024) }, status: 413, code: 'PAYLOAD_TOO_LARGE' },
    { name: 'a body of another type', path: '/v1/api-keys', init: { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }, status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
  ])('with $name answers in the one problem format', async ({ path, init, status, code }) => {
    const { app, acme } = setUp();
    const headers = new Headers(init.headers);

    if (status !== 401) {
      headers.set('authorization', `Bearer ${acme.apiKey}`);
    }

    const response = await app.request(path, { ...init, headers });

    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(await response.json()).toMatchObject({ status, code, requestId: response.headers.get('x-request-id') });
  });

  it('that was refused leaves a record without the credential', async () => {
    const { logged, read } = setUp();

    const response = await read('/v1/travellers/sam', 'guessed-key');

    expect(logged).toEqual([
      { event: 'security.denied', code: 'UNKNOWN_API_KEY', requestId: response.headers.get('x-request-id'), method: 'GET', path: '/v1/travellers/sam' },
    ]);
  });

  it('that crashed keeps the cause, and the traveller, out of the answer and the log', async () => {
    const { acme, db, logged, send, openSession } = setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });
    db.run(sql`DROP TABLE travellers`);

    const response = await send('PUT /v1/embed/traveller', token, PASSPORT);

    expect(response.status).toBe(500);
    expect(logged).toMatchObject([{ event: 'request.failed', requestId: response.headers.get('x-request-id') }]);
    expect(JSON.stringify([await response.json(), logged])).not.toMatch(/Sam Lee|no such table/);
  });
});
