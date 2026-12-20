import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiKeys } from './api-keys.ts';
import type { NewApiKey } from './api-keys.ts';
import { createApp } from './app.ts';
import { openLocalDatabase } from './local-database.ts';
import type { AuditEntry, LogEntry } from './problems.ts';
import { PERMISSIONS } from './schemas.ts';
import type { ApiKeyRequest, AccreditationDetails, LinkRequest, PassportDetails, Permission } from './schemas.ts';
import { createSecret, createVault } from './secrets.ts';
import { LINK_TTL_MS, SESSION_MAX_MS, SESSION_TTL_MS } from './sessions.ts';
import { accreditations, travellers } from './tables.ts';

const PUBLIC_URL = 'https://embed.example';
const PASSPORT = { fullName: 'Sam Lee', passportNumber: '123 456 789', expiryDate: '2035-06-30' };
const ACCREDITATION = { agencyName: 'Acme Ltd', licenceNumber: 'TA123456', managerName: 'Alex Roe', managerEmail: 'alex@acme.example' };

type Tenant = { readonly origin: string; readonly apiKey: string };

type FormFields = Partial<PassportDetails & AccreditationDetails & { travellerId: string }>;

const db = await openLocalDatabase();

const setUp = async () => {
  await db.execute(sql`TRUNCATE agencies CASCADE`);

  const apiKeys = createApiKeys(db);
  const logged: Array<LogEntry | AuditEntry> = [];

  const app = createApp({
    log: (entry) => {
      logged.push(entry);
    },
    db,
    vault: createVault(createSecret()),
    publicUrl: PUBLIC_URL,
  });

  const addTenant = async (id: string): Promise<Tenant> => {
    const origin = `https://${id}.example`;

    await apiKeys.saveAgency({ id, origins: [origin] });

    const { apiKey } = await apiKeys.create(id, { name: 'Admin', permissions: PERMISSIONS });

    return { origin, apiKey };
  };

  const acme = await addTenant('acme');
  const globex = await addTenant('globex');

  const read = async (path: string, token: string) => app.request(path, { headers: { authorization: `Bearer ${token}` } });

  const send = async (path: string, apiKey: string, body: LinkRequest | ApiKeyRequest) =>
    app.request(path, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  /** Sends the form as a browser does. */
  const submit = async (token: string, fields: FormFields) => app.request('/embed', { method: 'POST', body: new URLSearchParams({ token, ...fields }) });

  const renew = async (token: string, fields: FormFields = {}) => app.request('/embed/renew', { method: 'POST', body: new URLSearchParams({ token, ...fields }) });

  const createLink = async (agency: Tenant, scope: LinkRequest['scope']): Promise<string> => {
    const response = await send('/v1/embed-links', agency.apiKey, { origin: agency.origin, scope });
    const { url }: { url: string } = await response.json();

    return url.replace(PUBLIC_URL, '');
  };

  const openSession = async (agency: Tenant, scope: LinkRequest['scope']): Promise<string> => {
    const page = await (await app.request(await createLink(agency, scope))).text();

    return /name="token" value="([^"]+)"/.exec(page)?.[1] ?? '';
  };

  const createKey = async (parent: Tenant, permissions: ReadonlyArray<Permission>): Promise<NewApiKey> => {
    const response = await send('/v1/api-keys', parent.apiKey, { name: 'Test', permissions });

    const created: NewApiKey = await response.json();

    return created;
  };

  const revokeKey = async (agency: Tenant, id: string) =>
    app.request(`/v1/api-keys/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${agency.apiKey}` } });

  return { app, logged, acme, globex, read, send, submit, renew, createLink, openSession, createKey, revokeKey };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('asking for a link', () => {
  it('refuses an unknown API key', async () => {
    const { acme, send } = await setUp();

    const response = await send('/v1/embed-links', 'wrong', { origin: acme.origin, scope: { view: 'accreditation' } });

    expect(response.status).toBe(401);
  });

  it("refuses a site that isn't one of the agency's", async () => {
    const { acme, globex, send } = await setUp();

    const response = await send('/v1/embed-links', acme.apiKey, { origin: globex.origin, scope: { view: 'accreditation' } });

    expect(response.status).toBe(403);
  });
});

describe('opening a link', () => {
  it('works for only one of two simultaneous requests', async () => {
    const { acme, app, createLink } = await setUp();
    const link = await createLink(acme, { view: 'accreditation' });

    const responses = await Promise.all([app.request(link), app.request(link)]);

    expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 410]);
  });

  it('stops working when the link expires', async () => {
    const { acme, app, createLink } = await setUp();
    const link = await createLink(acme, { view: 'accreditation' });

    vi.advanceTimersByTime(LINK_TTL_MS);

    expect((await app.request(link)).status).toBe(410);
  });

  it('lets only the site it was made for frame the page', async () => {
    const { acme, app, createLink } = await setUp();

    const page = await app.request(await createLink(acme, { view: 'accreditation' }));

    expect(page.headers.get('content-security-policy')).toMatch(/frame-ancestors https:\/\/acme\.example$/);
  });

  it('keeps the page, and the token in it, out of caches', async () => {
    const { acme, app, createLink } = await setUp();

    const page = await app.request(await createLink(acme, { view: 'accreditation' }));

    expect(page.headers.get('cache-control')).toBe('no-store');
  });
});

describe('the page in the iframe', () => {
  it('may run no script and send its form nowhere else', async () => {
    const { acme, app, createLink } = await setUp();

    const policy = (await app.request(await createLink(acme, { view: 'accreditation' }))).headers.get('content-security-policy');

    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain('sandbox allow-forms;');
    expect(policy).not.toContain('script');
  });

  it('keeps its policy and stays out of caches when sent back for correction', async () => {
    const { acme, submit, openSession } = await setUp();

    const { headers } = await submit(await openSession(acme, { view: 'accreditation' }), {});

    expect(headers.get('content-security-policy')).toMatch(/frame-ancestors https:\/\/acme\.example$/);
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('shows what was typed as text, never as markup', async () => {
    const { acme, submit, openSession } = await setUp();

    const response = await submit(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), { fullName: '"><b>Sam</b>' });

    expect(await response.text()).not.toContain('<b>');
  });
});

describe('a page a person sees', () => {
  it.each([
    { name: 'a used link', path: '/embed/unknown', init: {}, status: 410 },
    { name: 'a restored tab', path: '/embed', init: {}, status: 410 },
    { name: 'far too much text', path: '/embed', init: { method: 'POST', body: new URLSearchParams({ token: 'x'.repeat(17 * 1024) }) }, status: 413 },
    { name: 'a file instead of text', path: '/embed', init: { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }, status: 401 },
  ])('for $name is a page, not a problem document', async ({ path, init, status }) => {
    const { app } = await setUp();

    const response = await app.request(path, init);

    expect(response.status).toBe(status);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('can be framed by a cross-origin isolated site, styles included', async () => {
    const { acme, app, createLink } = await setUp();

    const page = await app.request(await createLink(acme, { view: 'accreditation' }));
    const styles = await app.request('/embed.css');

    expect(page.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect([page, styles].map(({ headers }) => headers.get('cross-origin-resource-policy'))).toEqual(['cross-origin', 'cross-origin']);
  });

  it('tells browsers to use only HTTPS', async () => {
    const { app } = await setUp();

    expect((await app.request('/embed')).headers.get('strict-transport-security')).toBe('max-age=31536000');
  });
});

describe('a session', () => {
  it('stops working when it expires', async () => {
    const { acme, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'accreditation' });

    vi.advanceTimersByTime(SESSION_TTL_MS);

    expect((await submit(token, ACCREDITATION)).status).toBe(401);
  });

  it('saves once, even when the form is sent twice at the same moment', async () => {
    const { acme, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    const responses = await Promise.all([submit(token, PASSPORT), submit(token, PASSPORT)]);

    expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 409]);
  });

  it('tells someone who sends the form again that the first save stands', async () => {
    const { acme, read, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });
    await submit(token, PASSPORT);

    const again = await submit(token, { ...PASSPORT, fullName: 'Someone Else' });

    expect(await again.text()).toContain('Your details were already saved.');
    expect(await (await read('/v1/travellers/sam', acme.apiKey)).json()).toMatchObject({ fullName: 'Sam Lee' });
  });

  it('gets its full time again when renewed', async () => {
    const { acme, submit, renew, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    vi.advanceTimersByTime(SESSION_TTL_MS - 1);
    await renew(token);
    vi.advanceTimersByTime(SESSION_TTL_MS - 1);

    expect((await submit(token, PASSPORT)).status).toBe(200);
  });

  it('comes back from a renewal with what was typed, but not the passport number', async () => {
    const { acme, renew, openSession } = await setUp();

    const page = await (await renew(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), { ...PASSPORT, passportNumber: '98765' })).text();

    expect(page).toContain('value="Sam Lee"');
    expect(page).toContain('You will need to type the passport number again.');
    expect(page).not.toContain('98765');
  });

  it('cannot be renewed past its limit, and says so', async () => {
    const { acme, submit, renew, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });
    const step = SESSION_TTL_MS - 60_000;
    let last = '';

    for (let elapsed = step; elapsed < SESSION_MAX_MS; elapsed += step) {
      vi.advanceTimersByTime(step);
      last = await (await renew(token)).text();
    }

    expect(last).not.toContain('Give me more time');

    vi.advanceTimersByTime(step);

    expect((await renew(token)).status).toBe(401);
    expect((await submit(token, PASSPORT)).status).toBe(401);
  });

  it('cannot be renewed once it has ended', async () => {
    const { acme, renew, openSession } = await setUp();
    const token = await openSession(acme, { view: 'accreditation' });

    vi.advanceTimersByTime(SESSION_TTL_MS);

    expect((await renew(token)).status).toBe(401);
  });

  it("cannot be renewed with a link's token", async () => {
    const { acme, renew, createLink } = await setUp();
    const link = await createLink(acme, { view: 'accreditation' });

    expect((await renew(link.replace('/embed/', ''))).status).toBe(401);
  });

  it('still works after a form that has to be corrected', async () => {
    const { acme, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });
    await submit(token, { ...PASSPORT, passportNumber: '12' });

    expect((await submit(token, PASSPORT)).status).toBe(200);
  });

  it('is refused when the form has no token, and the refusal is logged', async () => {
    const { app, logged } = await setUp();

    const response = await app.request('/embed', { method: 'POST', body: new URLSearchParams(PASSPORT) });

    expect(response.status).toBe(401);
    expect(logged).toMatchObject([{ event: 'security.denied', code: 'SESSION_EXPIRED', path: '/embed' }]);
  });

  it('for accreditation cannot save a traveller', async () => {
    const { acme, submit, openSession } = await setUp();

    const response = await submit(await openSession(acme, { view: 'accreditation' }), PASSPORT);

    expect(response.status).toBe(400);
  });
});

describe('saving passport details', () => {
  it('changes only the traveller the link was made for', async () => {
    const { acme, globex, read, submit, openSession } = await setUp();

    await submit(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);

    const statuses = await Promise.all([
      read('/v1/travellers/sam', acme.apiKey),
      read('/v1/travellers/alex', acme.apiKey),
      read('/v1/travellers/sam', globex.apiKey),
    ]);

    expect(statuses.map(({ status }) => status)).toEqual([200, 404, 404]);
  });

  it('refuses a passport that has expired', async () => {
    const { acme, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    expect((await submit(token, { ...PASSPORT, expiryDate: '2020-01-01' })).status).toBe(400);
  });

  it('refuses a form that names another traveller', async () => {
    const { acme, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    expect((await submit(token, { ...PASSPORT, travellerId: 'alex' })).status).toBe(400);
  });

  it('shows only the end of the passport number when the form is opened again', async () => {
    const { acme, app, submit, createLink, openSession } = await setUp();
    await submit(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);

    const page = await (await app.request(await createLink(acme, { view: 'traveller', travellerId: 'sam' }))).text();

    expect(page).toContain('On file: Sam Lee, passport ending 6789.');
    expect(page).not.toContain('123456789');
  });

  it('names a bad field and keeps the rest, but not the passport number', async () => {
    const { acme, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });

    const page = await (await submit(token, { ...PASSPORT, passportNumber: '98765' })).text();

    expect(page).toContain('Enter the 6 to 9 letters and digits of the passport number');
    expect(page).toContain('value="Sam Lee"');
    expect(page).not.toContain('98765');
  });
});

describe('submitting an agency for review', () => {
  it('keeps the first of two submissions', async () => {
    const { acme, submit, openSession } = await setUp();
    const [first, second] = [await openSession(acme, { view: 'accreditation' }), await openSession(acme, { view: 'accreditation' })];
    await submit(first, ACCREDITATION);
    const kept = await db.select().from(accreditations);

    expect((await submit(second, { ...ACCREDITATION, agencyName: 'Other Ltd' })).status).toBe(200);
    expect(await db.select().from(accreditations)).toEqual(kept);
  });
});

describe('an API key', () => {
  it('with only traveller.read reads a traveller', async () => {
    const { acme, read, submit, openSession, createKey } = await setUp();
    await submit(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);

    const readOnly = await createKey(acme, ['traveller.read']);

    expect((await read('/v1/travellers/sam', readOnly.apiKey)).status).toBe(200);
  });

  it.each([
    { held: 'traveller.read', scope: { view: 'traveller', travellerId: 'sam' } },
    { held: 'accreditation.write', scope: { view: 'traveller', travellerId: 'sam' } },
    { held: 'traveller.write', scope: { view: 'accreditation' } },
  ] as const)('with only $held is refused a $scope.view link', async ({ held, scope }) => {
    const { acme, send, createKey } = await setUp();
    const { apiKey } = await createKey(acme, [held]);

    expect((await send('/v1/embed-links', apiKey, { origin: acme.origin, scope })).status).toBe(403);
  });

  it('without traveller.read is refused a traveller', async () => {
    const { acme, read, createKey } = await setUp();
    const { apiKey } = await createKey(acme, ['traveller.write']);

    expect((await read('/v1/travellers/sam', apiKey)).status).toBe(403);
  });

  it('without api-keys.write is refused another key', async () => {
    const { acme, send, createKey } = await setUp();
    const { apiKey } = await createKey(acme, ['traveller.read']);

    expect((await send('/v1/api-keys', apiKey, { name: 'Test', permissions: ['traveller.read'] })).status).toBe(403);
  });

  it("is refused a new key with a permission it doesn't hold", async () => {
    const { acme, send, createKey } = await setUp();
    const { apiKey } = await createKey(acme, ['api-keys.write']);

    expect((await send('/v1/api-keys', apiKey, { name: 'Test', permissions: ['traveller.read'] })).status).toBe(403);
  });

  it('stops working when revoked', async () => {
    const { acme, read, createKey, revokeKey } = await setUp();
    const { id, apiKey } = await createKey(acme, ['traveller.read']);

    await revokeKey(acme, id);

    expect((await read('/v1/travellers/sam', apiKey)).status).toBe(401);
  });

  it('takes the sessions it started with it when revoked', async () => {
    const { acme, submit, openSession, createKey, revokeKey } = await setUp();
    const { id, apiKey } = await createKey(acme, ['accreditation.write']);
    const token = await openSession({ ...acme, apiKey }, { view: 'accreditation' });

    await revokeKey(acme, id);

    expect((await submit(token, ACCREDITATION)).status).toBe(401);
  });

  it('is not found when another agency tries to revoke it', async () => {
    const { acme, globex, createKey, revokeKey } = await setUp();
    const { id } = await createKey(acme, ['traveller.read']);

    expect((await revokeKey(globex, id)).status).toBe(404);
  });
});

describe('the database', () => {
  it('holds no full passport or manager details in the clear', async () => {
    const { acme, submit, openSession } = await setUp();
    await submit(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);
    await submit(await openSession(acme, { view: 'accreditation' }), ACCREDITATION);

    const stored = JSON.stringify([await db.select().from(travellers), await db.select().from(accreditations)]);

    expect(stored).toContain('Sam Lee');
    expect(stored).not.toMatch(/123456789|2035-06-30|Alex Roe|alex@acme/);
  });
});

describe('the audit log', () => {
  it('says who changed what, without the details', async () => {
    const { acme, logged, submit, openSession, createKey, revokeKey } = await setUp();
    await submit(await openSession(acme, { view: 'traveller', travellerId: 'sam' }), PASSPORT);
    await submit(await openSession(acme, { view: 'accreditation' }), ACCREDITATION);
    const { id, apiKey } = await createKey(acme, ['traveller.read']);
    await revokeKey(acme, id);

    expect(logged).toMatchObject([
      { action: 'traveller.saved', agencyId: 'acme', target: 'sam' },
      { action: 'accreditation.submitted', agencyId: 'acme', target: 'acme' },
      { action: 'api-key.created', agencyId: 'acme', target: id },
      { action: 'api-key.revoked', agencyId: 'acme', target: id },
    ]);
    expect(JSON.stringify(logged)).not.toMatch(/Sam Lee|6789|Alex Roe/);
    expect(JSON.stringify(logged)).not.toContain(apiKey);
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
    const { app, acme } = await setUp();
    const headers = new Headers(init.headers);

    if (status !== 401) {
      headers.set('authorization', `Bearer ${acme.apiKey}`);
    }

    const response = await app.request(path, { ...init, headers });

    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(await response.json()).toMatchObject({ status, code, requestId: response.headers.get('x-request-id') });
  });

  it('that was refused leaves a record without the credential', async () => {
    const { logged, read } = await setUp();

    const response = await read('/v1/travellers/sam', 'guessed-key');

    expect(logged).toEqual([
      { event: 'security.denied', code: 'UNKNOWN_API_KEY', requestId: response.headers.get('x-request-id'), method: 'GET', path: '/v1/travellers/sam' },
    ]);
  });

  it('that crashed keeps the cause, and the traveller, out of the answer and the log', async () => {
    const { acme, logged, submit, openSession } = await setUp();
    const token = await openSession(acme, { view: 'traveller', travellerId: 'sam' });
    await db.execute(sql`ALTER TABLE travellers RENAME TO hidden`);

    const response = await submit(token, PASSPORT);

    expect(response.status).toBe(500);
    expect(logged).toMatchObject([{ event: 'request.failed', requestId: response.headers.get('x-request-id') }]);
    expect(JSON.stringify([await response.text(), logged])).not.toMatch(/Sam Lee|does not exist|hidden/);

    await db.execute(sql`ALTER TABLE hidden RENAME TO travellers`);

    expect((await submit(token, PASSPORT)).status).toBe(200);
  });
});
