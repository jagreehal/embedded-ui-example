import { describe, expect, it } from 'vitest';
import { createApiKeys } from './api-keys.ts';
import { openLocalDatabase } from './local-database.ts';
import { registerAgency } from './register-agency.ts';

describe('registering an agency', () => {
  it('gives a new one a key that knows its sites', async () => {
    const db = await openLocalDatabase();

    const { apiKey = '' } = await registerAgency(db, { id: 'acme', sites: ['https://www.acme.example', 'https://acme.co.uk:8443/'] });

    expect(await createApiKeys(db).authenticate(apiKey)).toMatchObject({ value: { agency: { origins: ['https://www.acme.example', 'https://acme.co.uk:8443'] } } });
  });

  it('replaces the sites of a known one and makes no other key', async () => {
    const db = await openLocalDatabase();
    await registerAgency(db, { id: 'acme', sites: ['https://old.example'] });

    expect(await registerAgency(db, { id: 'acme', sites: ['https://new.example'] })).toEqual({ origins: ['https://new.example'] });
  });

  it.each(['http://acme.example', 'https://*.acme.example', 'https://acme.example/forms', 'https://acme.example; script-src *', 'acme.example', '*'])('refuses %s', async (site) => {
    await expect(registerAgency(await openLocalDatabase(), { id: 'acme', sites: [site] })).rejects.toThrow('is not a site like');
  });
});
