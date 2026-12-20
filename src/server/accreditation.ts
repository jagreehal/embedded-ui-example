import { err, ok } from 'awaitly';
import type { AsyncResult } from 'awaitly';
import { eq } from 'drizzle-orm';
import type { Database } from './database.ts';
import type { AccreditationDetails } from './schemas.ts';
import type { Vault } from './secrets.ts';
import { accreditations } from './tables.ts';

export type AccreditationStatus = 'not_started' | 'in_review';

export type Accreditation = {
  readonly status: (agencyId: string) => Promise<AccreditationStatus>;
  readonly submit: (agencyId: string, details: AccreditationDetails) => AsyncResult<AccreditationStatus, { type: 'ACCREDITATION_ALREADY_SUBMITTED' }>;
};

/** shortcut: nothing reviews a submission; a real provider would, and its webhook would move the status on. */
export const createAccreditation = (db: Database, vault: Vault): Accreditation => ({
  status: async (agencyId) => ((await db.$count(accreditations, eq(accreditations.agencyId, agencyId))) === 0 ? 'not_started' : 'in_review'),

  submit: async (agencyId, details) => {
    // The primary key decides who was first.
    const submitted = await db
      .insert(accreditations)
      .values({ agencyId, sealedDetails: vault.seal(JSON.stringify(details), JSON.stringify(['accreditation', agencyId])) })
      .onConflictDoNothing()
      .returning({ agencyId: accreditations.agencyId });

    return submitted.length === 0 ? err({ type: 'ACCREDITATION_ALREADY_SUBMITTED' }) : ok('in_review');
  },
});
