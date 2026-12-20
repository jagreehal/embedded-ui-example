import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { Permission, Scope } from './schemas.ts';

/** The tenants. Every other table points at one. */
export const agencies = sqliteTable('agencies', {
  id: text('id').primaryKey(),
  /** The sites allowed to frame this agency's embeds. */
  origins: text('origins', { mode: 'json' }).$type<ReadonlyArray<string>>().notNull(),
});

const agencyId = () =>
  text('agency_id')
    .notNull()
    .references(() => agencies.id);

export const apiKeys = sqliteTable('api_keys', {
  id: text('id').primaryKey(),
  keyHash: text('key_hash').notNull().unique(),
  agencyId: agencyId(),
  name: text('name').notNull(),
  permissions: text('permissions', { mode: 'json' }).$type<ReadonlyArray<Permission>>().notNull(),
  /** Revoking turns a key off and keeps the row, so there is a record of it. */
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
});

/** One-time links, the sessions they become, and, until they run out, the sessions that have saved. */
export const embedTokens = sqliteTable(
  'embed_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    kind: text('kind', { enum: ['link', 'session', 'saved'] }).notNull(),
    apiKeyId: text('api_key_id')
      .notNull()
      .references(() => apiKeys.id),
    agencyId: agencyId(),
    origin: text('origin').notNull(),
    scope: text('scope', { mode: 'json' }).$type<Scope>().notNull(),
    expiresAt: integer('expires_at').notNull(),
    /** The latest a session can be renewed to. A link can't be renewed. */
    renewableUntil: integer('renewable_until'),
  },
  (table) => [index('embed_tokens_expires_at').on(table.expiresAt)],
);

export const travellers = sqliteTable(
  'travellers',
  {
    agencyId: agencyId(),
    travellerId: text('traveller_id').notNull(),
    fullName: text('full_name').notNull(),
    passportNumberEnding: text('passport_number_ending').notNull(),
    /** The full passport details, encrypted. */
    sealedDetails: text('sealed_details').notNull(),
  },
  (table) => [primaryKey({ columns: [table.agencyId, table.travellerId] })],
);

export const accreditations = sqliteTable('accreditations', {
  agencyId: agencyId().primaryKey(),
  /** Everything submitted, encrypted. */
  sealedDetails: text('sealed_details').notNull(),
});
