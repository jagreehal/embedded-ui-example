import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { createApiKeys } from './api-keys.ts';
import type { Database } from './database.ts';
import { PERMISSIONS } from './schemas.ts';
import { agencies } from './tables.ts';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A site as a browser names it. HTTPS only, except on this machine: anyone on the way could change a plain HTTP page. */
const siteSchema = z.string().transform((site, context) => {
  const url = URL.canParse(site) ? new URL(site) : undefined;
  const safe = url?.protocol === 'https:' || (url?.protocol === 'http:' && LOOPBACK.has(url.hostname));

  if (url === undefined || !safe || url.hostname.includes('*') || url.href !== `${url.origin}/`) {
    context.addIssue({ code: 'custom', message: `${site} is not a site like https://www.acme.example` });

    return z.NEVER;
  }

  return url.origin;
});

const agencySchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,50}$/, 'Name the agency with lower-case letters, digits and hyphens'),
  sites: z.array(siteSchema).min(1, 'Name at least one site'),
});

type Registered = {
  readonly origins: ReadonlyArray<string>;
  /** Only for a new agency, and only this once. */
  readonly apiKey?: string;
};

/** Adds an agency, or replaces the list of sites of one that exists. */
export const registerAgency = async (db: Database, agency: z.input<typeof agencySchema>): Promise<Registered> => {
  const { id, sites: origins } = agencySchema.parse(agency);
  const apiKeys = createApiKeys(db);
  const isNew = (await db.$count(agencies, eq(agencies.id, id))) === 0;

  await apiKeys.saveAgency({ id, origins });

  if (!isNew) {
    return { origins };
  }

  const { apiKey } = await apiKeys.create(id, { name: 'Admin', permissions: PERMISSIONS });

  return { origins, apiKey };
};
