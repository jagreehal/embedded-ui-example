import { err, ok } from 'awaitly';
import type { Result } from 'awaitly';
import { and, eq } from 'drizzle-orm';
import type { Database } from './database.ts';
import type { PassportDetails } from './schemas.ts';
import type { Vault } from './secrets.ts';
import { travellers } from './tables.ts';

/** What anyone may read back. The full passport number never leaves the service. */
export type TravellerSummary = { readonly fullName: string; readonly passportNumberEnding: string };

export type Travellers = {
  readonly get: (agencyId: string, travellerId: string) => Result<TravellerSummary, { type: 'TRAVELLER_NOT_FOUND' }>;
  readonly save: (agencyId: string, travellerId: string, details: PassportDetails) => TravellerSummary;
};

export const createTravellers = (db: Database, vault: Vault): Travellers => ({
  get: (agencyId, travellerId) => {
    const traveller = db
      .select({ fullName: travellers.fullName, passportNumberEnding: travellers.passportNumberEnding })
      .from(travellers)
      .where(and(eq(travellers.agencyId, agencyId), eq(travellers.travellerId, travellerId)))
      .get();

    return traveller === undefined ? err({ type: 'TRAVELLER_NOT_FOUND' }) : ok(traveller);
  },

  save: (agencyId, travellerId, details) => {
    const summary = { fullName: details.fullName, passportNumberEnding: details.passportNumber.slice(-4) };
    const saved = { ...summary, sealedDetails: vault.seal(JSON.stringify(details), JSON.stringify(['traveller', agencyId, travellerId])) };
    db.insert(travellers)
      .values({ agencyId, travellerId, ...saved })
      .onConflictDoUpdate({ target: [travellers.agencyId, travellers.travellerId], set: saved })
      .run();

    return summary;
  },
});
