/**
 * db/schema.ts — a single table that IS the core `ScriptData` model.
 *
 * One row per saved script version (Script.id), grouped into files by fileId
 * (Script.fileId) and owned by `author` (the user's handle). Columns mirror
 * ScriptData one-to-one; the complex fields (tags/params/presets/published/
 * shared) are JSON, and their TS types are pulled straight from the core
 * ScriptData/ScriptShared types via `.$type<…>()` so the DB model can't drift
 * from ScriptSchema without a compile error here (and in ScriptStore).
 *
 * `published` null ⇒ the version is not published. `shared` null ⇒ not shared;
 * a non-null object carries the sharing metadata. `version` is a nullable
 * top-level semver — a working script has none; it's set on publish/share, and
 * a given (fileId, version) is unique.
 *
 * PostgreSQL (see db/client.ts — a server over the wire, or PGlite in-process).
 * Two type choices are load-bearing and should not be "tidied up":
 *
 *   - **`jsonb` everywhere EXCEPT `params` and `presets`, which are plain `json`.**
 *     jsonb normalizes, which includes reordering object keys. `params` is a record
 *     keyed by parameter name and the editor renders it in insertion order, so jsonb
 *     would silently reshuffle every configurator's parameter UI on the next save.
 *   - **`timestamptz` for every timestamp.** Drizzle's `mode: 'date'` still hands the
 *     stores a `Date`, so `.toISOString()` / `.getTime()` in rowToData are unchanged,
 *     and psql shows a real date instead of an epoch integer.
 */

import { sql } from 'drizzle-orm';
import { pgTable, text, boolean, integer, serial, timestamp, date, json, jsonb, customType, index, uniqueIndex, primaryKey } from 'drizzle-orm/pg-core';

import type { ScriptData, ScriptShared } from '@archiyou/core/src/execution/types';
import type { RecordVisibility } from '@archiyou/core/src/ScriptSchema';
import type { SnapshotStatus } from '@archiyou/core/src/make/parts/component';
import type { AnchorPlace } from '@archiyou/core/src/modeler/anchors';
import type { ContributionKind, ContributionSource, ContributionStatus, DeliveryFile, DeliveryOffer, SignalSample, SignalSeverity, SignalSource, SignalType, UserSettings } from '@archiyou/types';

/**
 * Accounts. Kept minimal — the script model stays in the single script_versions
 * table below. `username` is the lowercase handle used as a script `author`, so
 * ownership on scripts joins to it. The .env test user is seeded into this table
 * on boot (see UserService.seedTestUser).
 */
export const users = pgTable('users', {
  id: text('id').primaryKey(),               // uuid
  username: text('username').notNull(),      // author handle (lowercase, unique)
  email: text('email').notNull(),            // unique
  passwordHash: text('password_hash').notNull(),
  name: text('name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  /** When the address was confirmed via an emailed link; null ⇒ unverified.
   *  Unverified accounts can use the editor but cannot publish or share (see
   *  requireVerified in routes/scripts.ts). Accounts that predate verification
   *  were backfilled as verified before this table moved to Postgres. */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true, mode: 'date' }),
  /** Ids of the script modules this account may use (see modules/README.md).
   *  Deliberately read from here on every request rather than carried in the JWT:
   *  session tokens live for days and have no revocation list, so a claim would
   *  make a grant or a revoke take up to a week to take effect. A column makes
   *  both immediate, at the cost of one indexed lookup. */
  modules: jsonb('modules').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** Operator account: may reach /admin (routes/admin.ts), whose only power today is
   *  marking a published version `validated` — i.e. clearing it to run server-side,
   *  unsandboxed, for anonymous callers. Granted only with `pnpm admin:users`.
   *
   *  Read from here on every request for the same reason as `modules` above, and it
   *  matters more here: a stale admin claim in a week-long token is a far worse thing
   *  to be unable to revoke than a stale module grant. */
  isAdmin: boolean('is_admin').notNull().default(false),
  /** The person's settings (language, units, theme), the same the editor keeps in the
   *  browser; read with the account, changed with PATCH /auth/me/settings. */
  settings: jsonb('settings').$type<UserSettings>().notNull().default(sql`'{}'::jsonb`),
}, (t) => [
  uniqueIndex('users_username_unique').on(t.username),
  uniqueIndex('users_email_unique').on(t.email),
]);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

export const scriptVersions = pgTable('script_versions', {
  // ── ScriptData fields (types tracked from core to prevent drift) ──
  id: text('id').primaryKey(),                 // Script.id (version id)
  fileId: text('file_id').notNull(),           // Script.fileId (groups versions)
  author: text('author'),                      // owner handle (lowercase)
  name: text('name'),
  title: text('title'),                        // what people see ('UR Tiny'), beside the name
  description: text('description'),
  details: text('details'),
  // nullable top-level semver; unique per (fileId, version). Null for working scripts.
  version: text('version'),
  tags: jsonb('tags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  code: text('code').notNull(),
  // `json`, not `jsonb`: key order is the parameter order the editor renders. See the
  // file header.
  params: json('params').$type<ScriptData['params']>(),
  presets: json('presets').$type<ScriptData['presets']>(),
  // The manifest: what is the same for every run (pipelines, tables, preset options, ...), of
  // this row's code (core's execution/manifest.ts). Null: not known, a run has to tell.
  // `json` for the order of its presets.
  meta: json('meta').$type<ScriptData['meta']>(),
  // JSON blob; null ⇒ this version is not published.
  published: jsonb('published').$type<ScriptData['published']>(),
  // JSON blob; null ⇒ this version is not shared. Otherwise the ScriptShared metadata.
  shared: jsonb('shared').$type<ScriptShared>(),
  // Public URL of the generated thumbnail (a PNG the viewer rendered), or null. Just a URL:
  // the bytes are files on disk (see services/ThumbnailStore.ts), so this column stays ~60
  // bytes and can ride along in the library list responses that already carry every
  // script's `code`. Saves inherit it from the file's previous row (ScriptStore).
  thumbnail: text('thumbnail'),
  created: timestamp('created', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updated: timestamp('updated', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
}, (t) => [
  index('sv_by_file').on(t.fileId),
  index('sv_by_author').on(t.author, t.updated),
  // Partial indexes: only rows that are actually shared (resp. published) — they power
  // the "shared scripts" list and the admin configurator list, which spans every author
  // and so cannot lean on sv_by_author.
  //
  // The indexed columns are (author, updated), NOT the JSON blob itself. Indexing the
  // blob is what SQLite did, and Postgres will not have it: a btree entry is capped at
  // about 2.7 KB, so publishing a configurator with a normal amount of metadata would
  // fail the INSERT outright. The `WHERE` clause is what these lists actually filter on
  // anyway. Unqualified column refs: a predicate cannot name its own table.
  index('sv_by_shared').on(t.author, t.updated).where(sql`shared IS NOT NULL`),
  index('sv_by_published').on(t.author, t.updated).where(sql`published IS NOT NULL`),
  // One stored script per concrete version (NULL versions are distinct in Postgres too,
  // so every working copy is still allowed).
  uniqueIndex('sv_file_version').on(t.fileId, t.version),
]);

export type ScriptVersionRow = typeof scriptVersions.$inferSelect;
export type NewScriptVersionRow = typeof scriptVersions.$inferInsert;

/**
 * Visitor feedback, sent from the "Give feedback" button on a configurator
 * (<configurator-attribution>). Anyone may post — visitors are usually anonymous —
 * so `username` is only set when the sender happened to be signed in. The script
 * columns are a denormalized snapshot of what was on screen (not a foreign key):
 * feedback must outlive the version it was about. Read and moderated on /admin.
 */
export const feedback = pgTable('feedback', {
  id: text('id').primaryKey(),                  // uuid
  message: text('message').notNull(),
  // What the visitor was looking at. All nullable: the preview in the editor may
  // show a script that was never saved.
  scriptId: text('script_id'),
  fileId: text('file_id'),
  scriptAuthor: text('script_author'),
  scriptName: text('script_name'),
  scriptVersion: text('script_version'),
  /** The page address, params included, so the configuration can be reproduced. */
  url: text('url'),
  /** Handle of the sender when signed in, else null. */
  username: text('username'),
  starred: boolean('starred').notNull().default(false),
  created: timestamp('created', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
}, (t) => [
  index('feedback_by_created').on(t.created),
]);

export type FeedbackRow = typeof feedback.$inferSelect;
export type NewFeedbackRow = typeof feedback.$inferInsert;

/**
 * Links: `/go/<key>` on the app's own domain, reserved before the thing it points at exists
 * (routes/links.ts). The editor reserves one for a Google Sheet copy, hands it to the script at
 * once, and sets the target when Drive has made the copy; until then the link shows a waiting
 * page. `owner` is the handle of the user who reserved it.
 */
export const links = pgTable('links', {
  key: text('key').primaryKey(),                // 10 characters of base58
  owner: text('owner').notNull(),
  kind: text('kind').notNull(),                 // 'google-sheet-copy'
  /** For the waiting page. */
  title: text('title'),
  /** Where the link goes once ready. */
  target: text('target'),
  status: text('status').notNull(),             // 'pending' | 'ready' | 'failed'
  /** Why it failed, as the editor said it. */
  message: text('message'),
  created: timestamp('created', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updated: timestamp('updated', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
}, (t) => [
  index('links_by_owner').on(t.owner),
]);

export type LinkRow = typeof links.$inferSelect;

// ── Projects (plans/PROJECTS.md) ─────────────────────────────────────────────────────────
//
// A professional's projects: clients, projects, immutable configuration snapshots, the
// deliveries sent to clients, and the activity on them. Every row carries `professional`
// (the username handle of whoever runs the project — not necessarily the author of the
// scripts in it) and every query filters on it. No foreign keys, like the tables above:
// the store keeps the references consistent.

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** A professional's clients, deduped on email (NULL emails are all distinct). */
export const clients = pgTable('clients', {
  id: text('id').primaryKey(),
  professional: text('professional').notNull(),
  email: text('email'),                         // lowercased
  name: text('name'),
  company: text('company'),
  phone: text('phone'),
  address: text('address'),
  note: text('note'),
  // false: kept for its project only, left out of the client list to choose from
  listed: boolean('listed').notNull().default(true),
  created: at('created').notNull().defaultNow(),
  updated: at('updated').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('clients_by_email').on(t.professional, t.email),
  index('clients_by_updated').on(t.professional, t.updated),
]);

export type ClientRow = typeof clients.$inferSelect;

/** `status`: request → active | lost, active → won | lost, won | lost → active. */
export const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  professional: text('professional').notNull(),
  number: integer('number').notNull(),          // per professional, shown as P-001
  title: text('title').notNull(),
  clientId: text('client_id'),
  status: text('status').notNull(),
  note: text('note'),
  archivedAt: at('archived_at'),
  /** The client's latest action (an order, an open, a response): with `seen_at` the
   *  "unread" dot on the project. */
  clientActivityAt: at('client_activity_at'),
  seenAt: at('seen_at'),
  created: at('created').notNull().defaultNow(),
  updated: at('updated').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('projects_by_number').on(t.professional, t.number),
  index('projects_by_status').on(t.professional, t.status, t.updated),
]);

export type ProjectRow = typeof projects.$inferSelect;

/**
 * Immutable snapshots of a script and its parameter values (rev 1..n per project). A
 * snapshot rather than a reference: working-copy rows of script_versions are rewritten by
 * autosave, and files can be deleted. `script` is `json`, not `jsonb`, for the reason in
 * the file header — it carries `params`, whose key order is the parameter order.
 */
export const configurations = pgTable('configurations', {
  id: text('id').primaryKey(),
  professional: text('professional').notNull(),
  projectId: text('project_id').notNull(),
  rev: integer('rev').notNull(),
  label: text('label'),
  script: json('script').$type<ScriptData>().notNull(),
  values: jsonb('values').$type<Record<string, unknown>>().notNull(),
  unitSystem: text('unit_system'),
  lang: text('lang'),
  thumbnail: text('thumbnail'),
  origin: text('origin').notNull(),             // order | added | adjust
  fulfillment: text('fulfillment'),             // the ordered product fulfillment
  sourceVersionId: text('source_version_id'),
  sourceDeliveryId: text('source_delivery_id'),
  message: text('message'),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('configurations_by_rev').on(t.projectId, t.rev),
]);

export type ConfigurationRow = typeof configurations.$inferSelect;

/** What a professional sent a client: one configuration's frozen files, a message, an
 *  optional offer and a link (`token`). Immutable once sent, apart from revoking it, the
 *  counters and the client's one response. Links do not expire. */
export const deliveries = pgTable('deliveries', {
  id: text('id').primaryKey(),
  professional: text('professional').notNull(),
  projectId: text('project_id').notNull(),
  configurationId: text('configuration_id').notNull(),
  number: integer('number').notNull(),          // per project
  title: text('title').notNull(),
  message: text('message'),
  offer: jsonb('offer').$type<DeliveryOffer>(),
  recipientEmail: text('recipient_email'),
  recipientName: text('recipient_name'),
  files: jsonb('files').$type<DeliveryFile[]>().notNull().default(sql`'[]'::jsonb`),
  bytes: integer('bytes').notNull().default(0),
  token: text('token'),                         // set on send
  status: text('status').notNull(),             // draft | sent | revoked
  allowAdjust: boolean('allow_adjust').notNull().default(false),
  sentAt: at('sent_at'),
  firstOpenedAt: at('first_opened_at'),
  openCount: integer('open_count').notNull().default(0),
  downloadCount: integer('download_count').notNull().default(0),
  response: text('response'),                   // accepted | declined | changes
  responseNote: text('response_note'),
  responseAt: at('response_at'),
  created: at('created').notNull().defaultNow(),
  updated: at('updated').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('deliveries_by_token').on(t.token),
  uniqueIndex('deliveries_by_number').on(t.projectId, t.number),
  index('deliveries_by_sent').on(t.professional, t.sentAt),
]);

export type DeliveryRow = typeof deliveries.$inferSelect;

/** A project's dossier: files the professional keeps with it (plans/PROJECTS.md). The
 *  bytes are on disk (services/ProjectFileStore.ts), under the row's id; `name` is the
 *  name it was uploaded with, for showing and downloading. */
export const projectFiles = pgTable('project_files', {
  id: text('id').primaryKey(),
  professional: text('professional').notNull(),
  projectId: text('project_id').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull(),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  index('project_files_by_project').on(t.projectId, t.created),
  index('project_files_by_professional').on(t.professional),
]);

export type ProjectFileRow = typeof projectFiles.$inferSelect;

/** Activity: a project's, and a configurator's (`scriptVersionId`: orders, adjustments,
 *  fulfillments handed over). `professional` is whose it is, the author for a configurator.
 *  A configurator event without a project (an emailed or unlocked fulfillment, a download)
 *  has no `projectId`. Client and visitor events carry `visitor`, a daily-salted hash for
 *  counting unique ones — never an IP. Purged after config.events.retentionDays. */
export const events = pgTable('events', {
  id: text('id').primaryKey(),
  professional: text('professional').notNull(),
  projectId: text('project_id'),
  scriptVersionId: text('script_version_id'),
  deliveryId: text('delivery_id'),
  configurationId: text('configuration_id'),
  type: text('type').notNull(),
  actor: text('actor').notNull(),               // professional | client | visitor
  meta: jsonb('meta').$type<Record<string, unknown>>(),
  visitor: text('visitor'),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  index('events_by_project').on(t.projectId, t.created),
  index('events_by_script_version').on(t.scriptVersionId, t.created),
  index('events_by_created').on(t.created),
]);

export type EventRow = typeof events.$inferSelect;

/**
 * Signals (apps/server/src/signals): what went wrong, counted rather than logged. One row per
 * problem (`fingerprint`: type, script, message, line) per UTC day, with how often it happened,
 * the signed-in users it happened to (at most 20 a day) and one occurrence's details to make it
 * again. A burst of a thousand identical errors is one row. Read by the admin's Signals section
 * and the daily report; never by authors. No IP addresses. Purged after
 * config.signals.retentionDays.
 */
export const signals = pgTable('signals', {
  fingerprint: text('fingerprint').notNull(),
  day: date('day', { mode: 'string' }).notNull(),           // 'YYYY-MM-DD', UTC
  type: text('type').$type<SignalType>().notNull(),
  source: text('source').$type<SignalSource>().notNull(),
  severity: text('severity').$type<SignalSeverity>().notNull(),
  script: text('script'),
  message: text('message'),
  count: integer('count').notNull().default(0),
  users: jsonb('users').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  sample: jsonb('sample').$type<SignalSample>().notNull().default(sql`'{}'::jsonb`),
  firstSeen: at('first_seen').notNull().defaultNow(),
  lastSeen: at('last_seen').notNull().defaultNow(),
  /** When the team was emailed about this problem (on this day's row). */
  alertedAt: at('alerted_at'),
}, (t) => [
  primaryKey({ columns: [t.fingerprint, t.day] }),
  index('signals_by_day').on(t.day),
]);

export type SignalRow = typeof signals.$inferSelect;

/**
 * Records (services/RecordStore): what a signed-in visitor of a configurator published
 * through a `record` fulfillment — their param values and the tables the run made of them.
 * A dataset is all records under one (`keeper`, `dataset`): the keeper is the script's author.
 * Within it there is one current record per `owner` and `key` (a component, for example): the
 * one with the highest `rev`. Nothing is overwritten: publishing again adds a revision, and
 * withdrawing adds one that says `withdrawn`. `visibility` (core's RECORD_VISIBILITIES) is the
 * owner's choice of who reads it. `seq` orders all records, so a dataset's revision is its
 * highest `seq`. Read by runs through $records() (GET /datasets/:keeper/:dataset).
 */
export const records = pgTable('records', {
  id: text('id').primaryKey(),
  seq: serial('seq').notNull(),
  keeper: text('keeper').notNull(),
  dataset: text('dataset').notNull(),
  owner: text('owner').notNull(),
  key: text('key').notNull().default(''),
  rev: integer('rev').notNull(),
  scriptFileId: text('script_file_id').notNull(),
  scriptVersionId: text('script_version_id').notNull(),
  /** The script's semver when the record was made ('1.2.0'). */
  scriptVersion: text('script_version'),
  fulfillment: text('fulfillment').notNull(),
  visibility: text('visibility').$type<RecordVisibility>().notNull(),
  withdrawn: boolean('withdrawn').notNull().default(false),
  /** The param values the owner entered. */
  values: jsonb('values').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  /** The tables of the run, by name: rows as the script made them. */
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  validUntil: at('valid_until'),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('records_revision').on(t.keeper, t.dataset, t.owner, t.key, t.rev),
  index('records_by_dataset').on(t.keeper, t.dataset, t.seq),
  index('records_by_owner').on(t.owner, t.created),
]);

export type RecordRow = typeof records.$inferSelect;

/**
 * Preset snapshots (services/PresetSnapshotStore): what a script version gave at each of its
 * presets, by one run of each on the server after it was published or shared
 * (services/PresetSnapshots). One row per (`version_id`, `preset`); `preset` '' is the script
 * at its defaults. No rows: not made (yet). A component (make.component()) has its parts
 * (core's PartsData), the measures of the element they make and its unit; other scripts have
 * those null. `make_db` is the make database the products were found in: prices are always
 * reckoned with the run's own. Read by runs through $component('@author/name').preset(p)
 * .parts() and .summary() (GET /snapshots/:user/:scriptAndVersion).
 */
export const scriptPresetSnapshots = pgTable('script_preset_snapshots', {
  id: text('id').primaryKey(),
  author: text('author').notNull(),
  fileId: text('file_id').notNull(),
  versionId: text('version_id').notNull(),
  /** The script's semver ('1.2.0') */
  version: text('version'),
  /** The script's name */
  script: text('script').notNull(),
  preset: text('preset').notNull().default(''),
  /** 'made', 'failed' (its run gave `error`) or 'skipped' (not run; `error` says why) */
  status: text('status').$type<SnapshotStatus>().notNull().default('made'),
  error: text('error'),
  /** The component id ('timber_frame_wall_esb'); null: the script is no component */
  component: text('component'),
  label: text('label').notNull().default(''),
  variantOf: text('variant_of').notNull().default(''),
  unit: text('unit'),
  measures: jsonb('measures').$type<Record<string, number>>(),
  parts: jsonb('parts').$type<Record<string, unknown>>(),
  summary: jsonb('summary').$type<Record<string, unknown>>(),
  /** The box of the model: [minX, minY, minZ, maxX, maxY, maxZ], in the script's units */
  bbox: jsonb('bbox').$type<number[]>(),
  /** The values of its metrics, by name */
  metrics: jsonb('metrics').$type<Record<string, string | number>>(),
  /** Where its anchors are ($anchor()), by name: { at, axis, turn, default }, in the script's units */
  anchors: jsonb('anchors').$type<Record<string, AnchorPlace>>(),
  makeDb: text('make_db'),
  /** Mark of the code that ran (core's designCodeMark()); null for rows of before it was kept */
  code: text('code'),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('sps_version_preset').on(t.versionId, t.preset),
  index('sps_by_author').on(t.author, t.script),
  index('sps_by_component').on(t.component),
]);

export type PresetSnapshotRow = typeof scriptPresetSnapshots.$inferSelect;

/** Bytes. node-postgres hands back a Buffer, PGlite a Uint8Array. */
const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

/**
 * The picture on a published version's social card (services/CardPictures.ts): the model as the
 * author's browser drew it, about 100 KB of PNG. In the database, where thumbnails are files,
 * because a version can be published from a machine that shares this database but not the disk
 * of the server that answers the link. A table of its own, so no script list carries the bytes.
 */
export const cardPictures = pgTable('card_pictures', {
  versionId: text('version_id').primaryKey(),
  author: text('author').notNull(),
  fileId: text('file_id').notNull(),
  png: bytea('png').notNull(),
  /** Of the bytes: what a drawn card is cached by. */
  hash: text('hash').notNull(),
  updated: at('updated').notNull().defaultNow(),
}, (t) => [
  index('card_pictures_by_file').on(t.author, t.fileId),
]);

// ── Connected apps (plans/AI_CONNECT.md) ─────────────────────────────────────────────────
//
// An AI client (or later the CLI, or an API key) acts for a user through a GRANT: that user's
// approval of one client for one resource, with scopes. The OAuth routes (routes/oauth.ts)
// write these tables, the MCP route reads them on every call. Codes and tokens are kept as
// SHA-256 hashes only: a copy of the database signs nobody in.

/** A client as the consent page names it: read from its metadata document (`cimd`, the id is
 *  that document's URL) or registered by itself (`dcr`). Neither is proof of who it is; the
 *  redirect URIs are what an approval is bound to. */
export const oauthClients = pgTable('oauth_clients', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),                 // 'cimd' | 'dcr'
  name: text('name'),
  /** The client's own page, when it gave one. */
  uri: text('uri'),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  created: at('created').notNull().defaultNow(),
  /** When the metadata document was last read (cimd), or the registration made (dcr). */
  fetched: at('fetched').notNull().defaultNow(),
  lastUsed: at('last_used'),
});

export type OAuthClientRow = typeof oauthClients.$inferSelect;

/** One user's approval of one client. Revoking it ends every token made from it at once. */
export const oauthGrants = pgTable('oauth_grants', {
  id: text('id').primaryKey(),                  // uuid
  username: text('username').notNull(),         // the handle, as on scripts
  clientId: text('client_id').notNull(),
  /** As the user saw it when approving, so the list still names a client that is gone. */
  clientName: text('client_name'),
  /** What the tokens are for: the MCP endpoint's URL. */
  resource: text('resource').notNull(),
  scopes: jsonb('scopes').$type<string[]>().notNull(),
  created: at('created').notNull().defaultNow(),
  lastUsed: at('last_used'),
  revoked: at('revoked'),
}, (t) => [
  index('oauth_grants_by_user').on(t.username),
  index('oauth_grants_by_client').on(t.clientId),
]);

export type OAuthGrantRow = typeof oauthGrants.$inferSelect;

/** Authorization codes: one use, a minute to live, bound to the PKCE challenge and the
 *  redirect URI of the request that made them. */
export const oauthCodes = pgTable('oauth_codes', {
  hash: text('hash').primaryKey(),
  grantId: text('grant_id').notNull(),
  clientId: text('client_id').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  challenge: text('challenge').notNull(),       // PKCE S256
  expires: at('expires').notNull(),
  used: at('used'),
});

/** Access and refresh tokens. A refresh token is replaced on use; `replaced` says when, and
 *  one presented after that revokes its grant (services in oauth/OAuthStore.ts). */
export const oauthTokens = pgTable('oauth_tokens', {
  hash: text('hash').primaryKey(),
  grantId: text('grant_id').notNull(),
  kind: text('kind').notNull(),                 // 'access' | 'refresh'
  created: at('created').notNull().defaultNow(),
  expires: at('expires').notNull(),
  replaced: at('replaced'),
}, (t) => [
  index('oauth_tokens_by_grant').on(t.grantId),
  index('oauth_tokens_by_expiry').on(t.expires),
]);

// ── Community (plans/COMMUNITY.md) ───────────────────────────────────────────────────────

/**
 * Contributions (services/ContributionStore): what people add to an open design — a build
 * (photos, a line, a rating) or talk (a question or a remark, and the replies to it). Trust
 * first: a contribution shows at once (`status` 'shown'); the design's author, the operator
 * or the maker who sent it can hide it, and anyone can report it. Most makers have no
 * account, so `username` is only set when the sender was signed in; `email` is an address
 * to hear about an answer, never served. The script columns are a snapshot, like feedback's:
 * `script_file_id` ties a contribution to its design across versions and renames.
 * `values` are the params the maker built it with (from the QR code on the plans).
 * `edit_token` is the hash of the token the sender got back, which lets them add photos
 * for a while and hide what they sent.
 */
export const contributions = pgTable('contributions', {
  id: text('id').primaryKey(),
  kind: text('kind').$type<ContributionKind>().notNull(),
  /** The thread a reply belongs to (talk only, one level deep). */
  parentId: text('parent_id'),
  scriptAuthor: text('script_author').notNull(),
  scriptName: text('script_name').notNull(),
  scriptFileId: text('script_file_id').notNull(),
  scriptVersion: text('script_version'),
  values: jsonb('values').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  text: text('text').notNull().default(''),
  rating: integer('rating'),
  displayName: text('display_name'),
  username: text('username'),
  email: text('email'),
  status: text('status').$type<ContributionStatus>().notNull().default('shown'),
  /** Who hid it, while hidden: 'author' | 'operator' | 'sender'. */
  hiddenBy: text('hidden_by'),
  source: text('source').$type<ContributionSource>().notNull(),
  /** The fediverse object it came from (M5). */
  remoteUri: text('remote_uri'),
  reports: integer('reports').notNull().default(0),
  lastReported: at('last_reported'),
  editToken: text('edit_token'),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  index('contributions_by_design').on(t.scriptFileId, t.status, t.created),
  index('contributions_by_author').on(t.scriptAuthor, t.created),
  index('contributions_by_parent').on(t.parentId),
  index('contributions_by_reports').on(t.reports, t.lastReported),
  uniqueIndex('contributions_by_remote').on(t.remoteUri),
]);

export type ContributionRow = typeof contributions.$inferSelect;

/** A build's photos (services/ContributionPhotoStore keeps the bytes): re-encoded JPEGs,
 *  in the order they were added. */
export const contributionPhotos = pgTable('contribution_photos', {
  id: text('id').primaryKey(),
  contributionId: text('contribution_id').notNull(),
  position: integer('position').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  bytes: integer('bytes').notNull(),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  index('contribution_photos_by_contribution').on(t.contributionId, t.position),
]);

export type ContributionPhotoRow = typeof contributionPhotos.$inferSelect;

/**
 * Who does not want the community's mail (services/EmailOptouts). `recipient` is 'user:<handle>'
 * for an author (so a changed address keeps the choice) or 'email:<address>' for a maker
 * without an account; `scope` 'all' or a design's script file id.
 */
export const emailOptouts = pgTable('email_optouts', {
  recipient: text('recipient').notNull(),
  scope: text('scope').notNull(),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.recipient, t.scope] }),
]);

// ── The fediverse (plans/COMMUNITY.md, M5; services/federation) ──────────────────────────

/**
 * Fedify's key-value store (services/federation/DbKvStore): cached remote documents and
 * keys, the activities already handled. `key` is the JSON of Fedify's key parts; a row past
 * `expires` reads as absent and is swept later.
 */
export const apKv = pgTable('ap_kv', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  expires: at('expires'),
}, (t) => [
  index('ap_kv_by_expires').on(t.expires),
]);

/** The community actor's key pairs (JWK): RSA for HTTP signatures, Ed25519 for object
 *  proofs. Made the first time the actor is asked for; never served but the public halves. */
export const apKeys = pgTable('ap_keys', {
  identifier: text('identifier').notNull(),
  algorithm: text('algorithm').notNull(),
  privateKey: jsonb('private_key').notNull(),
  publicKey: jsonb('public_key').notNull(),
  created: at('created').notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.identifier, t.algorithm] }),
]);

/** Who follows the community actor: their actor id, and where to deliver to them. */
export const apFollowers = pgTable('ap_followers', {
  actorId: text('actor_id').primaryKey(),
  inbox: text('inbox').notNull(),
  sharedInbox: text('shared_inbox'),
  /** The id of their Follow, to match an Undo against. */
  followId: text('follow_id'),
  created: at('created').notNull().defaultNow(),
});

/**
 * The community actor's posts: one Note per version of an open design that appeared on
 * /community. A reply to a post becomes talk (or a build) on that design. A later version's
 * post answers the design's first post (`first_post_id`), so they read as one thread.
 */
export const apPosts = pgTable('ap_posts', {
  id: text('id').primaryKey(),
  scriptFileId: text('script_file_id').notNull(),
  scriptAuthor: text('script_author').notNull(),
  scriptName: text('script_name').notNull(),
  version: text('version').notNull(),
  firstPostId: text('first_post_id'),
  published: at('published').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('ap_posts_by_version').on(t.scriptFileId, t.version),
  index('ap_posts_by_published').on(t.published),
]);

export type ApPostRow = typeof apPosts.$inferSelect;
