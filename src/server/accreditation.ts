import { err, ok } from 'awaitly';
import type { Result } from 'awaitly';
import { eq } from 'drizzle-orm';
import type { Database } from './database.ts';
import type { AccreditationDetails } from './schemas.ts';
import type { Vault } from './secrets.ts';
import { accreditations } from './tables.ts';

export type AccreditationStatus = 'not_started' | 'in_review';

export type Accreditation = {
  readonly status: (agencyId: string) => AccreditationStatus;
  readonly submit: (agencyId: string, details: AccreditationDetails) => Result<AccreditationStatus, { type: 'ACCREDITATION_ALREADY_SUBMITTED' }>;
};

/** shortcut: nothing reviews a submission; a real provider would, and its webhook would move the status on. */
export const createAccreditation = (db: Database, vault: Vault): Accreditation => ({
  status: (agencyId) =>
    db.select({ agencyId: accreditations.agencyId }).from(accreditations).where(eq(accreditations.agencyId, agencyId)).get() === undefined
      ? 'not_started'
      : 'in_review',

  submit: (agencyId, details) => {
    // The primary key decides who was first.
    const { changes } = db
      .insert(accreditations)
      .values({ agencyId, sealedDetails: vault.seal(JSON.stringify(details), JSON.stringify(['accreditation', agencyId])) })
      .onConflictDoNothing()
      .run();

    return changes === 0 ? err({ type: 'ACCREDITATION_ALREADY_SUBMITTED' }) : ok('in_review');
  },
});
