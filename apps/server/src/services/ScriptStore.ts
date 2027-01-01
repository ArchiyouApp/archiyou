/**
 * ScriptStore — the single `script_versions` table (rows ARE ScriptData).
 *
 * Ownership is by `author` (the user's handle from the JWT). Each save appends
 * a new row (Script.id = version) sharing the file's fileId; a file's "latest" is
 * the newest `updated` per fileId, but a LIBRARY's latest is its newest released
 * version (see compareLibraryRows — saves inherit `shared`, so a shared file also
 * keeps an unversioned working copy in the library, reachable as `:dev`).
 * `shared` is the ScriptShared metadata object (or null) carried on ScriptData,
 * toggled via its own endpoint. `version` resets to null on every save (a concrete
 * semver is assigned only when publishing/sharing, and is unique per file).
 */

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

import { eq, and, desc, inArray, isNotNull, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import semver from 'semver';

import { Script } from '@archiyou/core/src/Script';
import { currentManifest, sameManifest, type ScriptManifest } from '@archiyou/core/src/execution/manifest';
import type { ScriptData, ScriptShared } from '@archiyou/core/src/execution/types';
import type { ScriptPublishedFulfillmentData } from '@archiyou/core/src/ScriptSchema';
import { uuid4 } from '@archiyou/core/src/utils';

import { configuratorUrl } from '../routes/scriptUrl';
import { db } from '../db/client';
import { scriptVersions, type ScriptVersionRow, type NewScriptVersionRow } from '../db/schema';

/** What picks a library version: libraryRows() reads these, not the code. */
type LibraryRowHead = Pick<ScriptVersionRow, 'id' | 'version' | 'updated'>;

export class ScriptStoreError extends Error {
  constructor(public readonly code: 'invalid' | 'not_found' | 'conflict', message: string) {
    super(message);
  }
}

/** One published configurator (file) with its published versions, newest first. */
export interface PublishedConfigurator {
  fileId: string;
  author: string;
  /** The name of the newest version. */
  name: string;
  /** ISO time of the most recently updated version. */
  updated: string;
  versions: ScriptData[];
}

export interface VersionMeta {
  id: string;
  version: string | null; // the concrete semver (set on share/publish), else null
  name: string | null;
  lines: number; // line count of the code, so a history list needs no code
  created: number; // epoch ms
  updated: number;
}

/**
 * The constraint a PostgreSQL unique-constraint violation (SQLSTATE 23505) hit:
 * `script_versions_pkey` for a row id that exists, `sv_file_version` for a taken
 * (fileId, version). '' when the driver did not name it, null for any other error.
 *
 * Read off `cause` as well as the error itself: Drizzle 0.45 wraps driver errors in a
 * DrizzleQueryError whose own `code` is not the SQLSTATE. Miss that and a duplicate
 * (fileId, version) — the ordinary "you already published 1.2.0" — stops being a 400
 * and becomes a 500.
 */
export function uniqueViolation(e: unknown): string | null {
  const hit = [e, (e as { cause?: unknown } | null)?.cause]
    .find((err) => (err as { code?: unknown } | null)?.code === '23505') as { constraint?: string } | undefined;
  return hit ? hit.constraint ?? '' : null;
}

/** `published` without the state only the server writes, whatever the caller sent:
 *  `validated` forced off, and no `translations`. Translations are made by the server's
 *  translation job and belong to the published version they were made for; a copy sent
 *  back with a save is out of date the moment the job runs again. */
function withoutServerState(published: ScriptData['published'], stored?: ScriptData['published']): ScriptData['published']
{
  if (!published) return null;
  const { translations: _translations, ...rest } = published;
  return { ...rest, validated: false, fulfillments: withAccessSecrets(published.fulfillments, stored?.fulfillments) };
}

type Fulfillment = ScriptPublishedFulfillmentData;

/** A fulfillment's access code as stored: `scrypt$<salt>$<hash>`. Codes are compared
 *  trimmed and case-insensitive, so "Tafel-24" and "tafel-24 " both open it. */
export function hashAccessCode(code: string): string
{
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(normalizeCode(code), salt, 32).toString('hex')}`;
}

export function accessCodeMatches(code: string, stored: string | null | undefined): boolean
{
  const [scheme, salt, hash] = (stored ?? '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const given = scryptSync(normalizeCode(code), salt, expected.length);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function normalizeCode(code: string): string
{
  return code.trim().toLowerCase();
}

/**
 * Fulfillments as stored: a new access `code` hashed into `codeHash` and never kept as
 * typed; no new code keeps the hash the caller sent back or, failing that, the stored one
 * of the fulfillment with the same name (an in-place edit from a page that never saw it).
 * A hash or a user list is only kept while the access asks for it.
 */
function withAccessSecrets(fulfillments: Fulfillment[] | undefined, stored: Fulfillment[] | undefined): Fulfillment[] | undefined
{
  return fulfillments?.map(({ code, codeHash, users, ...f }) =>
  {
    const kept = codeHash ?? stored?.find((s) => s.name === f.name)?.codeHash;
    const hash = code?.trim() ? hashAccessCode(code) : kept;
    return {
      ...f,
      ...(f.access === 'code' && hash ? { codeHash: hash } : {}),
      ...(f.access === 'users' ? { users: (users ?? []).map((u) => u.trim().toLowerCase()).filter(Boolean) } : {}),
    };
  });
}

/** A script as anyone but its author may see it: the fulfillments' access secrets (the
 *  code's hash, who the listed users are) left out. Every library route answers with this. */
export function publicScript(script: ScriptData): ScriptData
{
  if (!script.published?.fulfillments) return script;
  return {
    ...script,
    published: {
      ...script.published,
      fulfillments: script.published.fulfillments.map(({ codeHash: _hash, users: _users, code: _code, ...f }) => f),
    },
  };
}

type ParamRecord = NonNullable<ScriptData['params']>;

/** Params without their run-time `_value`: the value the author's editor happened to
 *  hold. A configurator opens on `_value ?? default`, so publishing it would make the
 *  author's last slider positions the configurator's starting point. Presets keep
 *  theirs — there `_value` IS the preset. */
function withoutRuntimeValues(params: ParamRecord | undefined): ParamRecord | undefined {
  if (!params) return params;
  return Object.fromEntries(
    Object.entries(params).map(([name, { _value, ...param }]) => [name, param]),
  ) as ParamRecord;
}

export class ScriptStore {
  /** Autosaves within this window of the latest row's `created` overwrite that row
   *  instead of appending one (see saveVersion). Public so tests can set it to 0. */
  coalesceMs = 10 * 60 * 1000;

  /** Validate + normalize an incoming payload via the core Script model. */
  private normalize(data: unknown): ScriptData {
    const script = Script.fromData(data as Record<string, unknown>);
    if (!script) throw new ScriptStoreError('invalid', 'Script payload failed validation');
    return script.toData();
  }

  /** The row's `published` metadata with `url` re-derived from the CURRENT
   *  FRONTEND_URL. The stored value is stamped at publish time, so a row published
   *  against a different environment (or before FRONTEND_URL was set) keeps handing
   *  out a dead `http://localhost:5173/…` link. Author/name/version are stable for a
   *  published version, so re-deriving is always safe.
   *
   *  `validated` is normalized to an explicit boolean here (rows predating the feature
   *  have no such key). Callers gate server-side execution on it — see routes/execute.ts
   *  — so `undefined` vs `false` must never be a distinction they have to make. */
  private publishedWithCurrentUrl(row: ScriptVersionRow): ScriptData['published'] {
    const published = (row.published ?? null) as ScriptData['published'];
    if (!published) return published;
    const validated = published.validated === true;
    if (!row.author || !row.name || !row.version) return { ...published, validated };
    return { ...published, validated, url: configuratorUrl(row.author, row.name, row.version) };
  }

  /** Turn a DB row into the ScriptData wire shape (ISO dates like Script.toData). */
  private rowToData(row: ScriptVersionRow): ScriptData {
    return {
      id: row.id,
      fileId: row.fileId,
      author: row.author ?? undefined,
      name: row.name ?? undefined,
      title: row.title ?? undefined,
      description: row.description ?? undefined,
      details: row.details ?? undefined,
      version: row.version ?? null,
      tags: row.tags ?? [],
      code: row.code,
      params: (row.params ?? {}) as ScriptData['params'],
      presets: (row.presets ?? {}) as ScriptData['presets'],
      meta: row.meta ?? null,
      published: this.publishedWithCurrentUrl(row),
      shared: (row.shared ?? null) as ScriptData['shared'],
      thumbnail: row.thumbnail ?? null,
      created: row.created.toISOString(),
      updated: row.updated.toISOString(),
    };
  }

  /** A row for a list of many scripts: without its manifest, which only who opens or runs one needs */
  private rowToListed(row: ScriptVersionRow): ScriptData {
    return { ...this.rowToData(row), meta: null };
  }

  private toRow(
    data: ScriptData,
    author: string,
    opts: { id: string; fileId: string; version: string | null; shared: ScriptShared | null; thumbnail: string | null; now: Date },
  ): NewScriptVersionRow {
    return {
      id: opts.id,
      fileId: opts.fileId,
      author,
      name: data.name ?? null,
      title: data.title || null,
      description: data.description ?? null,
      details: data.details ?? null,
      version: opts.version, // reset-on-save: set by caller (null on ordinary saves)
      tags: (data.tags ?? []) as string[],
      code: data.code,
      params: (data.params ?? null) as ScriptData['params'],
      presets: (data.presets ?? null) as ScriptData['presets'],
      // one of older code says nothing about this row
      meta: currentManifest(data) as ScriptData['meta'],
      // `validated` is admin-only state and is forced off here, on the one funnel every
      // INSERT goes through (save/share/publish) — so a client cannot publish itself into
      // server-side execution. That is also the right semantics: an insert is a new
      // (fileId, version) carrying new `code`, which nobody has reviewed yet. Only
      // setValidated() turns it on; updatePublishedVersion() carries an existing one
      // forward, because editing metadata leaves `code` untouched. `translations` are
      // dropped for the same reason: only setTranslations() writes them.
      published: withoutServerState(data.published),
      shared: opts.shared,
      // Server-authoritative, like `shared`: a client's `thumbnail` is ignored on every
      // insert. Only setThumbnail()/setFileThumbnail() write a URL (after the file exists),
      // and saveVersion() carries the file's current one forward.
      thumbnail: opts.thumbnail,
      created: opts.now,
      updated: opts.now,
    };
  }

  /** All rows for one file owned by `author`, newest first. */
  private async fileRows(author: string, fileId: string): Promise<ScriptVersionRow[]> {
    return db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, author)))
      .orderBy(desc(scriptVersions.updated));
  }

  private async latestRow(author: string, fileId: string): Promise<ScriptVersionRow> {
    // Deliberately NOT fileRows(): this is the ownership gate on every write path and
    // only ever reads rows[0]. Over a network that difference is a whole file's `code`
    // columns on every save.
    const rows = await db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, author)))
      .orderBy(desc(scriptVersions.updated))
      .limit(1);
    if (rows.length === 0) throw new ScriptStoreError('not_found', `Script ${fileId} not found`);
    return rows[0];
  }

  /** The distinct script names this author has ever used, lowercased — the skip
   *  list for `pnpm admin:import-cadscripts`. Names live on each version row, so
   *  this deliberately spans the whole history and not just the latest rows. */
  async listNamesForAuthor(author: string): Promise<Set<string>> {
    const rows = await db
      .selectDistinct({ name: scriptVersions.name })
      .from(scriptVersions)
      .where(eq(scriptVersions.author, author.toLowerCase()));
    return new Set(rows.map((r) => (r.name ?? '').toLowerCase()).filter(Boolean));
  }

  /** All of a user's scripts, latest version each, as ScriptData[].
   *
   *  DISTINCT ON does the per-file reduction in the database. This used to load EVERY
   *  version row — `code` included — and dedupe in JS, which for the largest author here
   *  is ~14 MB over the wire to return well under one. Invisible against an embedded
   *  file; not against a server. */
  async listForUser(author: string): Promise<ScriptData[]> {
    const rows = await db
      .selectDistinctOn([scriptVersions.fileId])
      .from(scriptVersions)
      .where(eq(scriptVersions.author, author))
      // DISTINCT ON needs its expression to lead the ORDER BY; `updated` within the group
      // is what picks the latest row of each file. The list order is restored below.
      .orderBy(scriptVersions.fileId, desc(scriptVersions.updated));
    return rows
      .sort((a, b) => b.updated.getTime() - a.updated.getTime())
      .map((r) => this.rowToData(r));
  }

  //// PUBLISHED + SHARED LIBRARY ////
  // The DB is the single source of truth for the library too: a row belongs to
  // the "published" (resp. "shared") library when that metadata column is
  // non-null. All public (not owner-scoped) — they power /scripts/published/*
  // and /scripts/shared/* + the core LibraryConnector. One generalized impl
  // backs both; pass the column (scriptVersions.published | .shared).

  /** Rank library rows "latest first": released rows (a concrete `version`) always
   *  beat unversioned ones, highest semver first; unversioned rows (the working
   *  copies that inherit `shared` on every save — they power `:dev`) sort last by
   *  newest `updated`. Without the version-first rule the newest working copy
   *  would masquerade as the library's latest release. */
  private compareLibraryRows(a: Pick<ScriptVersionRow, 'version' | 'updated'>, b: Pick<ScriptVersionRow, 'version' | 'updated'>): number {
    const av = a.version ? semver.coerce(a.version) : null;
    const bv = b.version ? semver.coerce(b.version) : null;
    if (av && bv) {
      const cmp = semver.rcompare(av, bv);
      if (cmp !== 0) return cmp;
    } else if (av) return -1;
    else if (bv) return 1;
    return b.updated.getTime() - a.updated.getTime();
  }

  /** Reduce library rows to one per fileId — the latest per `compareLibraryRows`
   *  (i.e. the newest released version, not the unversioned working copy). */
  private latestReleasePerFile<R extends Pick<ScriptVersionRow, 'fileId' | 'version' | 'updated'>>(rows: R[]): R[] {
    const byFile = new Map<string, R>();
    for (const r of rows) {
      const cur = byFile.get(r.fileId);
      if (!cur || this.compareLibraryRows(r, cur) < 0) byFile.set(r.fileId, r);
    }
    return [...byFile.values()].sort((a, b) => b.updated.getTime() - a.updated.getTime());
  }

  /** All rows in a library (col non-null), optionally by author, latest per file. */
  private async libraryList(col: AnyColumn, author?: string): Promise<ScriptData[]> {
    const cond = author
      ? and(eq(scriptVersions.author, author.toLowerCase()), isNotNull(col))
      : isNotNull(col);
    return (await this.latestRowsWhere(cond)).map((r) => this.rowToListed(r));
  }

  /**
   * The latest release per file among the rows matching `cond`, newest first. Picked from
   * the small columns, then only those rows are read whole: a library holds every
   * released version with its code (hundreds of versions for a few dozen files), and the
   * list needs one per file.
   */
  private async latestRowsWhere(cond: SQL | undefined): Promise<ScriptVersionRow[]> {
    const heads = await db
      .select({ id: scriptVersions.id, fileId: scriptVersions.fileId, version: scriptVersions.version, updated: scriptVersions.updated })
      .from(scriptVersions)
      .where(cond);
    const picked = this.latestReleasePerFile(heads).map((h) => h.id);
    if (picked.length === 0) return [];
    const rows = await db.select().from(scriptVersions).where(inArray(scriptVersions.id, picked));
    return rows.sort((a, b) => b.updated.getTime() - a.updated.getTime());
  }

  /** The fileId an author/name refers to — rename-aware.
   *
   *  Scripts are referenced by name (`$component('./wall')`, library URLs), but a name
   *  lives on each version row, so renaming a file leaves its older versions under the
   *  old name. Resolution order:
   *    1. a file whose LATEST row carries the name (the name as it is today);
   *    2. otherwise the file that most recently carried it — a renamed script, so old
   *       references keep resolving to that same file.
   *  With `col`, only files that have rows in that library count. Case-insensitive,
   *  like library URLs. */
  async resolveFileIdByName(author: string, name: string, col?: AnyColumn): Promise<string | null> {
    const a = author.toLowerCase();
    const named = await db
      .select({ fileId: scriptVersions.fileId })
      .from(scriptVersions)
      .where(and(eq(scriptVersions.author, a), sql`lower(${scriptVersions.name}) = ${name.toLowerCase()}`))
      .orderBy(desc(scriptVersions.updated));

    const files = [...new Set(named.map((r) => r.fileId))]; // most recently named first
    if (files.length === 0) return null;

    // With a library column, keep only the files that have a row in that library.
    // One query over all the candidates rather than one per candidate inside a
    // filter — the same answer, but a fixed number of round trips.
    const inLibrary = !col
      ? null
      : new Set(
          (await db
            .selectDistinct({ fileId: scriptVersions.fileId })
            .from(scriptVersions)
            .where(and(eq(scriptVersions.author, a), inArray(scriptVersions.fileId, files), isNotNull(col)))
          ).map((r) => r.fileId),
        );
    const candidates = inLibrary ? files.filter((fileId) => inLibrary.has(fileId)) : files;
    if (candidates.length === 0) return null;

    // Only each file's current name: not fileRows(), which reads every version's `code`
    // (a file with a thousand autosaves is tens of MB per configurator load)
    const heads = await Promise.all(candidates.map(async (fileId) => (await db
      .select({ name: scriptVersions.name })
      .from(scriptVersions)
      .where(and(eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, a)))
      .orderBy(desc(scriptVersions.updated))
      .limit(1))[0]));
    const current = heads.findIndex((r) => r?.name?.toLowerCase() === name.toLowerCase());
    return current === -1 ? candidates[0] : candidates[current];
  }

  /** All rows in a library for an author/name (any version), newest first: only what picks
   *  one (id, version, updated), never the code; libraryRow() loads the one picked.
   *  Rename-aware (see resolveFileIdByName): an old name yields the rows of the file
   *  that carried it, including the versions saved under its new name. */
  private async libraryRows(col: AnyColumn, author: string, name: string): Promise<LibraryRowHead[]> {
    const a = author.toLowerCase();
    const fileId = await this.resolveFileIdByName(a, name, col);
    if (!fileId) return [];
    return db
      .select({ id: scriptVersions.id, version: scriptVersions.version, updated: scriptVersions.updated })
      .from(scriptVersions)
      .where(and(eq(scriptVersions.author, a), eq(scriptVersions.fileId, fileId), isNotNull(col)))
      .orderBy(desc(scriptVersions.updated));
  }

  /** The whole row of the version libraryRows() picked. */
  private async libraryRow(id: string): Promise<ScriptVersionRow | null> {
    const [row] = await db.select().from(scriptVersions).where(eq(scriptVersions.id, id)).limit(1);
    return row ?? null;
  }

  /** Version strings for a library author/name, latest (semver) first. */
  private async libraryVersions(col: AnyColumn, author: string, name: string): Promise<string[]> {
    return (await this.libraryRows(col, author, name))
      .map((r) => r.version)
      .filter((v): v is string => !!v)
      .sort((a, b) => semver.rcompare(semver.coerce(a) ?? '0.0.0', semver.coerce(b) ?? '0.0.0'));
  }

  /** A specific library script by author/name(/version). No version ⇒ latest. */
  private async libraryGet(col: AnyColumn, author: string, name: string, version?: string): Promise<ScriptData | null> {
    const rows = await this.libraryRows(col, author, name);
    if (rows.length === 0) return null;

    // Matched as semver, so `0.4` finds a stored `0.4.0`: in JS over the small heads
    let picked: LibraryRowHead | undefined;
    if (version) {
      const want = semver.coerce(version);
      picked = rows.find((r) => r.version && want && semver.eq(semver.coerce(r.version) ?? '0.0.0', want));
    } else {
      // Latest: the newest released version; only an entirely unreleased file falls
      // back to its newest working copy (see compareLibraryRows).
      picked = [...rows].sort((a, b) => this.compareLibraryRows(a, b))[0];
    }
    const row = picked && await this.libraryRow(picked.id);
    return row ? this.rowToData(row) : null;
  }

  // Published library
  /** Every published file, unlisted ones and their code included: for the server's own use.
   *  What a visitor or user gets is listPublishedFor(). */
  listPublished(): Promise<ScriptData[]> { return this.libraryList(scriptVersions.published); }
  listPublishedByAuthor(author: string): Promise<ScriptData[]> { return this.libraryList(scriptVersions.published, author); }

  /**
   * The published files `username` (null = a visitor) may see in a list, one version each:
   * the public ones, their own, and those of scripts shared with them by name (sharing a
   * script shares its configurators too, public or not). An unlisted configurator opens for
   * anyone who has its link, but no list gives that link away.
   *
   * The code comes along only for the user's own. Of someone else's file the newest version
   * they may see is listed, so an unlisted update does not hide the public version before it.
   */
  async listPublishedFor(username: string | null, author?: string): Promise<ScriptData[]>
  {
    const me = username?.toLowerCase() ?? null;
    const sharedFiles = me ? await this.fileIdsSharedWith(me) : [];
    const visible = or(
      // Released versions only: a working copy keeps the metadata of the release before it, so
      // an old one can still say public after the author made the configurator unlisted
      and(isNotNull(scriptVersions.version), sql`(${scriptVersions.published}->>'public')::boolean IS TRUE`),
      ...(me ? [eq(scriptVersions.author, me)] : []),
      ...(sharedFiles.length ? [inArray(scriptVersions.fileId, sharedFiles)] : []),
    );
    const rows = await this.latestRowsWhere(and(
      isNotNull(scriptVersions.published),
      visible,
      ...(author ? [eq(scriptVersions.author, author.toLowerCase())] : []),
    ));
    return rows.map((r) => (r.author === me ? this.rowToListed(r) : { ...this.rowToListed(r), code: '' }));
  }

  /** The files whose latest share names `username` (lowercase); reads no code. */
  private async fileIdsSharedWith(username: string): Promise<string[]>
  {
    const heads = await db
      .select({ fileId: scriptVersions.fileId, version: scriptVersions.version, updated: scriptVersions.updated, shared: scriptVersions.shared })
      .from(scriptVersions)
      .where(isNotNull(scriptVersions.shared));
    return this.latestReleasePerFile(heads)
      .filter((h) => (h.shared as ScriptShared | null)?.onlyUsers?.some((id) => id.toLowerCase() === username))
      .map((h) => h.fileId);
  }
  getPublishedVersions(author: string, name: string): Promise<string[]> { return this.libraryVersions(scriptVersions.published, author, name); }
  getPublished(author: string, name: string, version?: string): Promise<ScriptData | null> { return this.libraryGet(scriptVersions.published, author, name, version); }

  /** Every published version owned by `author` (NOT deduped per file — powers the
   *  "manage configurators" list), newest semver first (tiebreak newest updated). */
  async listPublishedVersionsForAuthor(author: string): Promise<ScriptData[]> {
    const rows = await db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.author, author.toLowerCase()), isNotNull(scriptVersions.published)));
    return rows
      .map((r) => this.rowToListed(r))
      .sort((a, b) => this.compareNewestVersionFirst(a, b));
  }

  /** Newest semver first, tiebreak newest `updated`. */
  private compareNewestVersionFirst(a: ScriptData, b: ScriptData): number {
    const av = semver.coerce(a.version ?? '') ?? '0.0.0';
    const bv = semver.coerce(b.version ?? '') ?? '0.0.0';
    const cmp = semver.rcompare(av, bv);
    if (cmp !== 0) return cmp;
    return (Date.parse(b.updated ?? '') || 0) - (Date.parse(a.updated ?? '') || 0);
  }

  /** Every published configurator across ALL authors, one entry per file with its versions
   *  — the admin configurator list (routes/admin.ts). The only list here that is not
   *  author-scoped.
   *
   *  Files are ordered by their most recently updated version, newest first, and paged as
   *  files (not versions). Each file's versions are newest semver first, as in
   *  listPublishedVersionsForAuthor(). Rows without a version are left out: they predate
   *  versioned publishing.
   *
   *  The filters apply per version, so a file shows only its matching versions.
   *  `validated` filtering is done in SQL against the JSON blob so the LIMIT is applied by
   *  the database. `IS NOT TRUE` rather than `= false` is what also catches rows predating
   *  the feature, where the key is simply absent and `->>` yields NULL. `q` matches the
   *  script name or the author handle. */
  async listPublishedConfigurators(opts: {
    author?: string;
    validated?: boolean;
    q?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ total: number; configurators: PublishedConfigurator[] }> {
    const filters = [isNotNull(scriptVersions.published), isNotNull(scriptVersions.version)];
    if (opts.author) filters.push(eq(scriptVersions.author, opts.author.toLowerCase()));
    if (opts.validated === true) {
      filters.push(sql`(${scriptVersions.published}->>'validated')::boolean IS TRUE`);
    } else if (opts.validated === false) {
      filters.push(sql`(${scriptVersions.published}->>'validated')::boolean IS NOT TRUE`);
    }
    if (opts.q) {
      const like = `%${opts.q.toLowerCase()}%`;
      filters.push(sql`(lower(${scriptVersions.name}) LIKE ${like} OR lower(${scriptVersions.author}) LIKE ${like})`);
    }
    const where = and(...filters);

    // .mapWith(Number): Postgres counts are bigint, which the driver hands back as a
    // string. `total` is a number on the wire and must stay one.
    const totalRows = await db
      .select({ n: sql<number>`count(distinct ${scriptVersions.fileId})`.mapWith(Number) })
      .from(scriptVersions)
      .where(where);
    const total = totalRows[0]?.n ?? 0;

    const latest = sql`max(${scriptVersions.updated})`;
    const page = (await db
      .select({ fileId: scriptVersions.fileId })
      .from(scriptVersions)
      .where(where)
      .groupBy(scriptVersions.fileId)
      .orderBy(desc(latest), scriptVersions.fileId)
      .limit(opts.limit ?? 50)
      .offset(opts.offset ?? 0)
    ).map((r) => r.fileId);
    if (page.length === 0) return { total, configurators: [] };

    const byFile = new Map<string, ScriptData[]>(page.map((fileId) => [fileId, []]));
    (await db
      .select()
      .from(scriptVersions)
      .where(and(where, inArray(scriptVersions.fileId, page)))
    ).forEach((r) => byFile.get(r.fileId)?.push(this.rowToListed(r)));

    const configurators = page.map((fileId) => {
      const versions = (byFile.get(fileId) ?? []).sort((a, b) => this.compareNewestVersionFirst(a, b));
      // ISO strings of one format sort as the times they name
      const updated = versions.reduce((max, v) => ((v.updated ?? '') > max ? v.updated as string : max), '');
      return { fileId, author: versions[0]?.author ?? '', name: versions[0]?.name ?? '', updated, versions };
    });
    return { total, configurators };
  }

  /** Update the `published` metadata of a single already-published version IN PLACE
   *  (the version + code snapshot are unchanged — editing a configurator must not
   *  create a new version). Ownership-checked by row id + author.
   *
   *  The stored `validated` is carried forward and the caller's value ignored. This is
   *  the one write path that must NOT reset it (unlike toRow(), which forces it off on
   *  every insert): `code` is untouched here, so an admin's review still stands, and the
   *  owner editing their own title must not knock their configurator off server-side
   *  execution — nor be able to grant it. The stored `translations` are carried forward
   *  the same way: the route queues a translation job, which rewrites them when the
   *  edit changed the text (setTranslations). */
  async updatePublishedVersion(author: string, versionId: string, published: ScriptData['published']): Promise<ScriptData> {
    const [row] = await db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())))
      .limit(1);
    if (!row) throw new ScriptStoreError('not_found', `Version ${versionId} not found`);
    const stored = (row.published ?? null) as ScriptData['published'];
    const next = published
      ? { ...withoutServerState(published, stored), validated: stored?.validated === true, ...(stored?.translations ? { translations: stored.translations } : {}) }
      : null;
    const now = new Date();
    await db.update(scriptVersions)
      .set({ published: next, updated: now })
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())));
    return this.rowToData({ ...row, published: next as ScriptVersionRow['published'], updated: now });
  }

  /** Turn server-side execution on or off for one published version. ADMIN ONLY —
   *  deliberately not author-scoped, unlike every other mutator here, because the whole
   *  point is that the owner cannot vouch for their own code (routes/admin.ts holds the
   *  requireAdmin gate).
   *
   *  Like stampThumbnail() this does NOT touch `updated`: validating is not a content edit
   *  and must not reshuffle the "newest first" ordering of any list. */
  async setValidated(versionId: string, validated: boolean): Promise<ScriptData> {
    const [row] = await db.select().from(scriptVersions).where(eq(scriptVersions.id, versionId)).limit(1);
    if (!row) throw new ScriptStoreError('not_found', `Version ${versionId} not found`);
    const stored = (row.published ?? null) as ScriptData['published'];
    if (!stored) throw new ScriptStoreError('invalid', `Version ${versionId} is not published`);
    const next = { ...stored, validated };
    await db.update(scriptVersions)
      .set({ published: next })
      .where(eq(scriptVersions.id, versionId));
    return this.rowToData({ ...row, published: next as ScriptVersionRow['published'] });
  }

  /** Store the translations of one published version (ownership-checked). The translation
   *  job is the only caller: every other write path drops what a client sends.
   *
   *  Like setValidated() this does NOT touch `updated`: new translations are not a
   *  content edit and must not reshuffle the "newest first" ordering of any list. */
  async setTranslations(author: string, versionId: string, translations: NonNullable<ScriptData['published']>['translations']): Promise<void>
  {
    const [row] = await db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())))
      .limit(1);
    if (!row) throw new ScriptStoreError('not_found', `Version ${versionId} not found`);
    const stored = (row.published ?? null) as ScriptData['published'];
    if (!stored) throw new ScriptStoreError('invalid', `Version ${versionId} is not published`);
    await db.update(scriptVersions)
      .set({ published: { ...stored, translations } as ScriptVersionRow['published'] })
      .where(eq(scriptVersions.id, versionId));
  }

  /** One version by id from ANY author, or null. The admin review screen
   *  (routes/admin.ts) is the only caller: every other read here is deliberately
   *  scoped to its owner, so this stays separate rather than making `author`
   *  optional on findVersionById and inviting an accidental unscoped read. */
  async findAnyVersionById(versionId: string): Promise<ScriptData | null> {
    const [row] = await db.select().from(scriptVersions).where(eq(scriptVersions.id, versionId)).limit(1);
    return row ? this.rowToData(row) : null;
  }

  /** One version by id, or null. Unlike getVersion() this needs no fileId and never
   *  throws — the translation job looks up a row that may have been deleted or
   *  un-published while it was running. */
  async findVersionById(author: string, versionId: string): Promise<ScriptData | null> {
    const [row] = await db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())))
      .limit(1);
    return row ? this.rowToData(row) : null;
  }

  /**
   * An existing translation set for the SAME source strings in the SAME source language,
   * from any published version of this file.
   *
   * This is what stops a version bump whose copy did not change from re-paying for ten
   * languages — the common case, since most republishes change geometry, not wording.
   * Matching on `sourceLocale` too matters: correcting a mis-detected source language
   * must produce a fresh translation, not silently reuse the wrong one.
   */
  async findTranslationsByHash(
    author: string,
    fileId: string,
    sourceHash: string,
    sourceLocale?: string,
  ): Promise<NonNullable<ScriptData['published']>['translations'] | null> {
    const rows = await db
      .select({ published: scriptVersions.published })
      .from(scriptVersions)
      .where(and(
        eq(scriptVersions.fileId, fileId),
        eq(scriptVersions.author, author.toLowerCase()),
        isNotNull(scriptVersions.published),
      ));

    for (const row of rows) {
      const translations = (row.published as ScriptData['published'])?.translations;
      if (!translations) continue;
      if (translations.sourceHash !== sourceHash) continue;
      if (sourceLocale && translations.sourceLocale !== sourceLocale) continue;
      if (Object.keys(translations.locales ?? {}).length === 0) continue;
      return translations;
    }
    return null;
  }

  /** Un-publish a single version: clear its `published` metadata (the version row
   *  and any working/shared state are kept). Ownership-checked by row id + author. */
  async unpublishVersion(author: string, versionId: string): Promise<void> {
    const [row] = await db
      .select({ id: scriptVersions.id })
      .from(scriptVersions)
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())))
      .limit(1);
    if (!row) throw new ScriptStoreError('not_found', `Version ${versionId} not found`);
    await db.update(scriptVersions)
      .set({ published: null })
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())));
  }

  // Shared library
  listShared(): Promise<ScriptData[]> { return this.libraryList(scriptVersions.shared); }
  listSharedByAuthor(author: string): Promise<ScriptData[]> { return this.libraryList(scriptVersions.shared, author); }
  getSharedVersions(author: string, name: string): Promise<string[]> { return this.libraryVersions(scriptVersions.shared, author, name); }

  /** One shared script by author/name. No version ⇒ latest; "dev" ⇒ the latest
   *  row (incl. the unversioned working copy) but only when its shared metadata
   *  has `dev` enabled. Enforces nothing about onlyUsers — callers must gate. */
  async getShared(author: string, name: string, version?: string): Promise<ScriptData | null> {
    if (version === 'dev') {
      const [newest] = await this.libraryRows(scriptVersions.shared, author, name); // newest first
      const row = newest && await this.libraryRow(newest.id);
      return row && (row.shared as ScriptShared | null)?.dev ? this.rowToData(row) : null;
    }
    return this.libraryGet(scriptVersions.shared, author, name, version);
  }

  /** All shared files (latest released version each) whose shared metadata carries the row. */
  private async sharedLatestPerFile(): Promise<ScriptVersionRow[]> {
    return this.latestRowsWhere(isNotNull(scriptVersions.shared));
  }

  /** Community-shared scripts: shared with no `onlyUsers` restriction. */
  async listSharedPublic(): Promise<ScriptData[]> {
    return (await this.sharedLatestPerFile())
      .filter((r) => {
        const only = (r.shared as ScriptShared | null)?.onlyUsers;
        return !only || only.length === 0;
      })
      .map((r) => this.rowToListed(r));
  }

  /** Scripts shared specifically with `username` (present in `onlyUsers`). */
  async listSharedWithUser(username: string): Promise<ScriptData[]> {
    const u = username.toLowerCase();
    return (await this.sharedLatestPerFile())
      .filter((r) => {
        const only = (r.shared as ScriptShared | null)?.onlyUsers;
        return !!only && only.some((id) => id.toLowerCase() === u);
      })
      .map((r) => this.rowToListed(r));
  }

  /** Whether `username` (null = anonymous) may read a shared script. Public
   *  shares (no onlyUsers) are open; restricted shares allow only the author or
   *  a listed user. */
  canAccessShared(script: ScriptData, username: string | null): boolean {
    const only = script.shared?.onlyUsers;
    if (!only || only.length === 0) return true;
    if (!username) return false;
    const u = username.toLowerCase();
    return script.author?.toLowerCase() === u || only.some((id) => id.toLowerCase() === u);
  }

  async getFile(author: string, fileId: string): Promise<ScriptData> {
    return this.rowToData(await this.latestRow(author, fileId));
  }

  /** Latest version of the author's own file that has — or used to have — `name`.
   *  Lets a `$component('./oldname')` survive a rename. */
  async getFileByName(author: string, name: string): Promise<ScriptData> {
    const fileId = await this.resolveFileIdByName(author, name);
    if (!fileId) throw new ScriptStoreError('not_found', `No script named "${name}"`);
    return this.getFile(author, fileId);
  }

  async listVersions(author: string, fileId: string): Promise<VersionMeta[]> {
    const rows = await this.fileRows(author, fileId);
    if (rows.length === 0) throw new ScriptStoreError('not_found', `Script ${fileId} not found`);
    return rows.map((r) => ({
      id: r.id,
      version: r.version ?? null,
      name: r.name ?? null,
      lines: r.code.split('\n').length,
      created: r.created.getTime(),
      updated: r.updated.getTime(),
    }));
  }

  async getVersion(author: string, fileId: string, versionId: string): Promise<ScriptData> {
    const [row] = await db
      .select()
      .from(scriptVersions)
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, author)))
      .limit(1);
    if (!row) throw new ScriptStoreError('not_found', `Version ${versionId} not found`);
    return this.rowToData(row);
  }

  /** The file's current shared metadata (from its latest row), or null. */
  private async currentShared(author: string, fileId: string): Promise<ScriptShared | null> {
    const [row] = await db
      .select({ shared: scriptVersions.shared })
      .from(scriptVersions)
      .where(and(eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, author)))
      .orderBy(desc(scriptVersions.updated))
      .limit(1);
    return row?.shared ?? null;
  }

  /** Insert a row, translating a unique-constraint hit into an error: a row id that exists
   *  into 'conflict' (the file was created before), a taken (fileId, version) into 'invalid'. */
  private async insertRow(row: NewScriptVersionRow): Promise<void> {
    try {
      await db.insert(scriptVersions).values(row);
    } catch (e) {
      const constraint = uniqueViolation(e);
      // A row id that exists means the file was created before: the caller should save a
      // version of it (PUT) instead. The other unique index is (file_id, version).
      if (constraint === 'script_versions_pkey') {
        throw new ScriptStoreError('conflict', `Script ${row.fileId} already exists: save a new version of it instead`);
      }
      if (constraint !== null) {
        throw new ScriptStoreError('invalid', `Version "${row.version}" already exists for this file`);
      }
      throw e;
    }
  }

  /** Create a new file (first version). `author` is server-authoritative. */
  async create(author: string, payload: unknown): Promise<ScriptData> {
    const data = this.normalize(payload);
    const fileId = data.fileId ?? uuid4();
    const id = data.id ?? uuid4();
    const now = new Date();
    // reset-on-save: a fresh file/version starts unversioned (null).
    const row = this.toRow(data, author, { id, fileId, version: null, shared: null, thumbnail: null, now });
    await this.insertRow(row);
    return this.rowToData({ ...row, created: now, updated: now } as ScriptVersionRow);
  }

  /** Save the file's working copy (ownership-checked).
   *
   *  The editor autosaves after every pause in typing, so appending each save would bury
   *  the history under near-identical rows. Instead a save overwrites the latest row when
   *  that row is still a fresh working copy:
   *    - unversioned: a shared or published version is never touched (working copies do
   *      carry `shared`/`published`, inherited from the file);
   *    - created less than `coalesceMs` ago, measured from `created`, so continuous work
   *      still splits into rows;
   *    - under the same name: a rename appends, because resolveFileIdByName needs the old
   *      row to keep resolving `$component('./oldname')`.
   *  `checkpoint` always appends: a restore is its own row. The merged row keeps its id,
   *  `created`, `shared` and thumbnail. A save that changes nothing writes nothing.
   *
   *  `base` is the row the saved copy was made from: its id and when it was last written
   *  (`updated`, as a merge keeps the id). When the latest row is another one, or the same one
   *  written since (a save from another tab, browser or script), the save is refused as a
   *  conflict instead of putting the older copy on top, or merging it into the newer row and
   *  losing that one. A save equal to the latest row is no conflict. Without `base` there is
   *  no such check (scripts, older editors). */
  async saveVersion(author: string, fileId: string, payload: unknown,
    opts: { checkpoint?: boolean; base?: { id: string; updated?: string | number }; requireBase?: boolean } = {}): Promise<ScriptData> {
    const latest = await this.latestRow(author, fileId); // ownership gate (throws not_found)
    const data = this.normalize(payload);
    if (opts.base && !this.isBase(latest, opts.base) && !this.sameContent(latest, data)) {
      throw new ScriptStoreError('conflict', `The file has a newer version (${latest.id}) than the one this save was made from (${opts.base.id})`);
    }
    // A change that does not say what it was made from cannot be checked against the latest
    // version: refused, so the editor asks instead of putting it on top (`requireBase`, the route)
    if (opts.requireBase && !opts.base && !this.sameContent(latest, data)) {
      throw new ScriptStoreError('conflict', `A save of ${fileId} without the version it was made from: the latest is ${latest.id}`);
    }
    const now = new Date();
    const shared = latest.shared ?? null; // versions inherit the file's shared state
    // …and its preview: the working copy's thumbnail is stamped on whatever row is latest
    // (setFileThumbnail), and a save must not lose it — the picture is of the same file,
    // at worst one edit stale until the editor's next run replaces it.
    const thumbnail = latest.thumbnail ?? null;

    // Nothing changed (the editor re-saves on load, and after a run that leaves the code
    // alone): no row, not even a merged one — the history only moves with the content.
    // A manifest is not content: a newer one goes on the row that is there.
    if (!opts.checkpoint && this.sameContent(latest, data)) return this.rowToData(await this.withManifest(latest, currentManifest(data)));
    // the same code without its manifest (an older editor, a script): the one there still holds
    if (!currentManifest(data) && latest.code === data.code) data.meta = latest.meta ?? null;

    const merge = !opts.checkpoint
      && latest.version == null
      && now.getTime() - latest.created.getTime() < this.coalesceMs
      && latest.name === (data.name ?? null);
    if (merge) {
      const { created: _created, ...content } = this.toRow(data, author, { id: latest.id, fileId, version: null, shared, thumbnail, now });
      await db.update(scriptVersions).set(content).where(eq(scriptVersions.id, latest.id));
      return this.rowToData({ ...content, created: latest.created } as ScriptVersionRow);
    }

    // reset-on-save: each new version resets the version to null.
    const row = this.toRow(data, author, { id: uuid4(), fileId, version: null, shared, thumbnail, now });
    await this.insertRow(row);
    return this.rowToData({ ...row, created: now, updated: now } as ScriptVersionRow);
  }

  /** Whether a row is still the one a save was made from (see saveVersion). */
  private isBase(row: ScriptVersionRow, base: { id: string; updated?: string | number }): boolean {
    if (row.id !== base.id) return false;
    if (base.updated === undefined || base.updated === '') return true;
    const ms = typeof base.updated === 'number' ? base.updated : (/^\d+$/.test(base.updated) ? Number(base.updated) : Date.parse(base.updated));
    return row.updated.getTime() === ms;
  }

  /** Whether a payload carries exactly the content a row already holds. */
  private sameContent(row: ScriptVersionRow, data: ScriptData): boolean {
    const json = (v: unknown) => JSON.stringify(v ?? null);
    return row.code === data.code
      && row.name === (data.name ?? null)
      && row.title === (data.title || null)
      && row.description === (data.description ?? null)
      && row.details === (data.details ?? null)
      && json(row.tags ?? []) === json(data.tags ?? [])
      && json(row.params) === json(data.params ?? null)
      && json(row.presets) === json(data.presets ?? null)
      && json(row.published) === json(withoutServerState(data.published));
  }

  /** Share a file: append a new row carrying a concrete semver + the ScriptShared
   *  metadata (both read from the payload). Ownership-checked; the unique
   *  (fileId, version) index rejects re-sharing an already-shared version. */
  async share(author: string, fileId: string, payload: unknown): Promise<ScriptData> {
    await this.latestRow(author, fileId); // ownership gate (throws not_found)
    const data = this.normalize(payload);
    if (!data.version) throw new ScriptStoreError('invalid', 'Share requires a version');
    if (!data.shared) throw new ScriptStoreError('invalid', 'Share requires shared metadata');
    const id = uuid4();
    const now = new Date();
    const row = this.toRow(data, author, { id, fileId, version: data.version, shared: data.shared, thumbnail: null, now });
    await this.insertRow(row);
    return this.rowToData({ ...row, created: now, updated: now } as ScriptVersionRow);
  }

  /** Publish a file: append a new row carrying a concrete semver + the published
   *  metadata (both read from the payload). Ownership-checked; the unique
   *  (fileId, version) index rejects re-publishing an already-used version.
   *  The file's current shared state is preserved on the new row, and params are
   *  stored without their editor `_value`, so the configurator opens on the defaults. */
  async publish(author: string, fileId: string, payload: unknown): Promise<ScriptData> {
    await this.latestRow(author, fileId); // ownership gate (throws not_found)
    const normalized = this.normalize(payload);
    if (!normalized.version) throw new ScriptStoreError('invalid', 'Publish requires a version');
    if (!normalized.published) throw new ScriptStoreError('invalid', 'Publish requires published metadata');
    const data: ScriptData = {
      ...normalized,
      params: withoutRuntimeValues(normalized.params),
      published: { ...normalized.published, params: withoutRuntimeValues(normalized.published.params) },
    };
    const id = uuid4();
    const now = new Date();
    const shared = await this.currentShared(author, fileId); // preserve the file's shared state
    const row = this.toRow(data, author, { id, fileId, version: data.version, shared, thumbnail: null, now });
    await this.insertRow(row);
    return this.rowToData({ ...row, created: now, updated: now } as ScriptVersionRow);
  }

  /**
   * Stamp a version's thumbnail URL (ownership-checked). Separate from publish()/share()
   * because the URL embeds the version id, which those generate internally, and because a
   * picture must never be able to fail a publish. The route inserts first, writes the file,
   * then calls this; a failure to write simply leaves the column null and the publish
   * itself is already committed.
   *
   * Deliberately does NOT touch `updated`: stamping a thumbnail is not a content edit and
   * must not reshuffle "newest first" list ordering.
   */
  async setThumbnail(author: string, versionId: string, thumbnail: string | null): Promise<void> {
    await db.update(scriptVersions)
      .set({ thumbnail })
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase())));
  }

  /** Stamp the WORKING copy's thumbnail: the file's latest row, whichever that is by now
   *  (ownership-checked through latestRow). The editor regenerates this in the background
   *  after a run and cannot know the latest row id — saves append rows it never hears
   *  back from — so it addresses the file. saveVersion() carries the URL forward. */
  async setFileThumbnail(author: string, fileId: string, thumbnail: string | null): Promise<ScriptData> {
    const latest = await this.latestRow(author, fileId);
    await this.setThumbnail(author, latest.id, thumbnail);
    return this.rowToData({ ...latest, thumbnail });
  }

  /** Keep a manifest on a row when it is of the row's code and says something new. `updated`
   *  stays, as for a thumbnail: it is no edit, and saves are checked against it (isBase). */
  private async withManifest(row: ScriptVersionRow, manifest: ScriptManifest | null): Promise<ScriptVersionRow> {
    if (!manifest || !currentManifest({ code: row.code, meta: manifest }) || sameManifest(manifest, currentManifest(row as Pick<ScriptData, 'code' | 'meta'>))) return row;
    const meta = manifest as ScriptData['meta'];
    await db.update(scriptVersions).set({ meta }).where(eq(scriptVersions.id, row.id));
    return { ...row, meta: meta ?? null };
  }

  /** Keep the manifest a run made of the file's working copy (ownership-checked). False when the
   *  latest row has other code by now: the save of that code brings its own. */
  async setFileManifest(author: string, fileId: string, manifest: ScriptManifest): Promise<boolean> {
    const latest = await this.latestRow(author, fileId);
    if (!currentManifest({ code: latest.code, meta: manifest })) return false;
    await this.withManifest(latest, manifest);
    return true;
  }

  /** Keep the manifest a run on the server made of a version (services/PresetSnapshots) */
  async setVersionManifest(author: string, versionId: string, manifest: ScriptManifest): Promise<void> {
    const [row] = await db.select().from(scriptVersions)
      .where(and(eq(scriptVersions.id, versionId), eq(scriptVersions.author, author.toLowerCase()))).limit(1);
    if (row) await this.withManifest(row, manifest);
  }

  /** Set/clear sharing metadata on all versions of a file (ownership-checked). */
  async setShared(author: string, fileId: string, shared: ScriptShared | null): Promise<void> {
    await this.latestRow(author, fileId); // ownership gate
    await db.update(scriptVersions)
      .set({ shared })
      .where(and(eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, author)));
  }

  /** Delete a file and all its versions (ownership-checked). */
  async deleteFile(author: string, fileId: string): Promise<void> {
    await this.latestRow(author, fileId); // ownership gate
    await db.delete(scriptVersions).where(and(eq(scriptVersions.fileId, fileId), eq(scriptVersions.author, author)));
  }
}

export const scriptStore = new ScriptStore();
