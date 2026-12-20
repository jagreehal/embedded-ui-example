import { describe, expect, it } from 'vitest';
import { createApiKeys } from './api-keys.ts';
import { openDatabase } from './database.ts';
import { registerAgency } from './register-agency.ts';

describe('registering an agency', () => {
  it('gives a new one a key that knows its sites', () => {
    const db = openDatabase(':memory:');

    const { apiKey = '' } = registerAgency(db, { id: 'acme', sites: ['https://www.acme.example', 'https://acme.co.uk:8443/'] });

    expect(createApiKeys(db).authenticate(apiKey)).toMatchObject({ value: { agency: { origins: ['https://www.acme.example', 'https://acme.co.uk:8443'] } } });
  });

  it('replaces the sites of a known one and makes no other key', () => {
    const db = openDatabase(':memory:');
    registerAgency(db, { id: 'acme', sites: ['https://old.example'] });

    expect(registerAgency(db, { id: 'acme', sites: ['https://new.example'] })).toEqual({ origins: ['https://new.example'] });
  });

  it.each(['http://acme.example', 'https://*.acme.example', 'https://acme.example/forms', 'https://acme.example; script-src *', 'acme.example', '*'])('refuses %s', (site) => {
    expect(() => registerAgency(openDatabase(':memory:'), { id: 'acme', sites: [site] })).toThrow('is not a site like');
  });
});
