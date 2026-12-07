/**
 * pull — copy one author's scripts from a database (the shared one) into another (a local
 * PGlite), so the editor, the server and the CLI can be tried against real scripts without
 * touching the shared database. The command is pull.admin.ts; this file is the copy itself,
 * over two drizzle handles, so the tests can run it between two in-memory PGlites.
 *
 * What is copied:
 *   - every row of every script of the author: shared, published or private, working saves
 *     and versions alike. The history is needed: a renamed script is still found by its old
 *     name through its older rows (ScriptStore.resolveFileIdByName), and records and
 *     `@author/name:1.2` references point at versions.
 *   - the scripts of other authors that these name as `@other/name`, with their history,
 *     and the ones those name in turn.
 *   - the author's account, with a LOCAL password (never the shared password hash), so you
 *     can sign in to the local editor as that author.
 *   - with `records`: the records the author keeps or owns.
 *
 * Pulling again adds what is new and refreshes what changed. Rows that exist only in the
 * target are your local work and stay; when such a row is newer than the shared latest of
 * its script, it is the latest locally and the report lists it. `reset` removes them, so the
 * target matches the source again. A local row that holds the same version number as a
 * shared one gives way to the shared one.
 */

import { resolve } from 'node:path';

import bcrypt from 'bcryptjs';
import { and, eq, getTableColumns, getTableName, inArray, or, sql, type Table } from 'drizzle-orm';

import { parseAuthoredComponentRef } from '@archiyou/core/src/runner/componentRefs';

import type { Db } from '../db/client';
import { records, scriptVersions, users, type ScriptVersionRow } from '../db/schema';

//// TYPES ////

export interface PullOptions
{
    /** Remove the target's local-only rows of the pulled scripts first. */
    reset?: boolean;
    /** Also copy the records the author keeps or owns. Default true. */
    records?: boolean;
    /** The password of the local account. Default 'test1234'. */
    password?: string;
}

export interface PulledScript
{
    fileId: string;
    author: string;
    /** The name of the latest row. */
    name: string;
    /** The latest row, as it is in the source. */
    latest: ScriptVersionRow;
    rows: number;
}

export interface PullReport
{
    author: string;
    scripts: Array<PulledScript>;
    /** Rows written to the target. */
    rows: number;
    /** `@other/name` references this pull followed into other authors. */
    dependencies: Array<string>;
    /** `@other/name` references with no script of that name in the source. */
    missing: Array<string>;
    /** Local-only rows that are newer than the shared latest of their script (or that
     *  belong to a script only the target has): the version you see locally. */
    localNewer: Array<{ name: string; fileId: string; updated: Date }>;
    /** Local rows removed: by `reset`, or because the source holds their version. */
    removed: number;
    /** Records copied; null when the source has no records table (not migrated yet). */
    records: number | null;
    account: 'created' | 'updated';
}

//// PULL ////

const CHUNK = 100;

/** Copy `author`'s scripts (and what they need) from `source` into `target`. */
export async function pullAuthor(source: Db, target: Db, author: string, options: PullOptions = {}): Promise<PullReport>
{
    const handle = author.trim().toLowerCase();
    const account = (await source.select().from(users).where(eq(users.username, handle)))[0];
    if (!account)
    {
        throw new Error(`No account '${handle}' in the source database`);
    }

    const own = await source.select().from(scriptVersions).where(eq(scriptVersions.author, handle));
    const followed = await followReferences(source, own, new Set([handle]));
    const rows = [...own, ...followed.rows];

    const ids = new Set(rows.map(r => r.id));
    const fileIds = [...new Set(rows.map(r => r.fileId))];
    const versions = new Set(rows.filter(r => r.version !== null).map(r => `${r.fileId}|${r.version}`));

    const result = await target.transaction(async (tx) =>
    {
        // Local rows of these scripts (and the author's local-only scripts)
        const local = await selectChunked(fileIds, part => tx.select().from(scriptVersions)
            .where(or(inArray(scriptVersions.fileId, part), eq(scriptVersions.author, handle))));
        const localOnly = uniqueBy([...local], r => r.id).filter(r => !ids.has(r.id));

        const dropped = localOnly.filter(r => options.reset
            || (r.version !== null && versions.has(`${r.fileId}|${r.version}`)));
        await deleteChunked(dropped.map(r => r.id), part => tx.delete(scriptVersions).where(inArray(scriptVersions.id, part)));

        // Source rows replace their copies: rows are mostly immutable, but publishing,
        // sharing and thumbnails change a row in place
        await deleteChunked([...ids], part => tx.delete(scriptVersions).where(inArray(scriptVersions.id, part)));
        await chunks(rows, CHUNK).reduce((p, part) => p.then(() => tx.insert(scriptVersions).values(part)), Promise.resolve());

        const kept = localOnly.filter(r => !dropped.includes(r));
        const latestBySource = latestPerFile(rows);
        const localNewer = [...latestPerFile(kept).values()]
            .filter(r => !latestBySource.has(r.fileId) || r.updated > latestBySource.get(r.fileId)!.updated)
            .map(r => ({ name: r.name ?? '(unnamed)', fileId: r.fileId, updated: r.updated }))
            .sort((a, b) => a.name.localeCompare(b.name));

        const accountState = await upsertAccount(tx as unknown as Db, account, options.password ?? 'test1234');
        const recordCount = options.records === false ? 0
            : await hasTable(source, 'records') ? await copyRecords(source, tx as unknown as Db, handle) : null;

        return { localNewer, removed: dropped.length, account: accountState, records: recordCount };
    });

    const latest = latestPerFile(rows);
    const scripts = [...latest.values()]
        .map(r => ({
            fileId: r.fileId, author: r.author ?? '', name: r.name ?? '(unnamed)', latest: r,
            rows: rows.filter(x => x.fileId === r.fileId).length,
        }))
        .sort((a, b) => a.author.localeCompare(b.author) || a.name.localeCompare(b.name));

    return {
        author: handle,
        scripts,
        rows: rows.length,
        dependencies: followed.followed,
        missing: followed.missing,
        ...result,
    };
}

/** The target as a directory, refusing anything that is not a local PGlite. */
export function targetDir(target: string): string
{
    if (/^postgres(ql)?:\/\//i.test(target))
    {
        throw new Error(`The target must be a local PGlite directory, not a PostgreSQL server (${target.replace(/:[^:@/]*@/, ':***@')})`);
    }
    if (target === 'memory://')
    {
        throw new Error('The target must be a directory: memory:// is gone when the pull ends');
    }
    return resolve(target.replace(/^pglite:\/\//i, ''));
}

//// REFERENCES ////

/** The `@author/name` references in a piece of code, other than to `self`. */
export function authoredReferences(code: string): Array<{ author: string; name: string }>
{
    return [...(code ?? '').matchAll(/\$component\(\s*(['"`])([^'"`]+)\1/g)]
        .map(m => parseAuthoredComponentRef(m[2]))
        .filter((r): r is NonNullable<typeof r> => !!r)
        .map(r => ({ author: r.author, name: r.name }));
}

/** Follow `@other/name` references from the latest code of `rows` into other authors,
 *  recursively. A reference names a script as it is called on ANY of its rows, so a
 *  renamed script is found too (as ScriptStore.resolveFileIdByName does). */
async function followReferences(source: Db, rows: Array<ScriptVersionRow>, seenAuthors: Set<string>,
    seen: Set<string> = new Set(), fileIds: Set<string> = new Set(rows.map(r => r.fileId))):
    Promise<{ rows: Array<ScriptVersionRow>; followed: Array<string>; missing: Array<string> }>
{
    const refs = uniqueBy([...latestPerFile(rows).values()].flatMap(r => authoredReferences(r.code)),
        r => `${r.author}/${r.name}`)
        .filter(r => !seenAuthors.has(r.author))
        .filter(r => !seen.has(`${r.author}/${r.name}`));
    if (!refs.length)
    {
        return { rows: [], followed: [], missing: [] };
    }
    refs.forEach(r => seen.add(`${r.author}/${r.name}`));

    const found = await Promise.all(refs.map(async (r) =>
    {
        const named = await source.selectDistinct({ fileId: scriptVersions.fileId }).from(scriptVersions)
            .where(and(eq(scriptVersions.author, r.author), sql`lower(${scriptVersions.name}) = ${r.name}`));
        const ids = named.map(n => n.fileId).filter(id => !fileIds.has(id));
        ids.forEach(id => fileIds.add(id));
        const rows = ids.length ? await source.select().from(scriptVersions).where(inArray(scriptVersions.fileId, ids)) : [];
        return { ref: `@${r.author}/${r.name}`, known: named.length > 0, rows };
    }));

    const fresh = found.flatMap(f => f.rows);
    const deeper = await followReferences(source, fresh, seenAuthors, seen, fileIds);
    return {
        rows: [...fresh, ...deeper.rows],
        followed: [...found.filter(f => f.known).map(f => f.ref), ...deeper.followed],
        missing: [...found.filter(f => !f.known).map(f => f.ref), ...deeper.missing],
    };
}

//// SCHEMA ////

/** Does `db` have this table (in the public schema)? */
export async function hasTable(db: Db, table: string): Promise<boolean>
{
    const res = await db.execute(sql`select to_regclass(${'public.' + table}) is not null as ok`) as unknown as { rows: Array<{ ok: boolean }> };
    return !!res.rows[0]?.ok;
}

/** The columns this checkout reads from `table` that `db` lacks: a source behind on a
 *  migration that touched them would fail the copy halfway. A source that is ahead, or
 *  behind on other tables, is fine. */
export async function missingColumns(db: Db, table: Table): Promise<Array<string>>
{
    const name = getTableName(table);
    const res = await db.execute(sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${name}`) as unknown as { rows: Array<{ column_name: string }> };
    const have = new Set(res.rows.map(r => r.column_name));
    return Object.values(getTableColumns(table)).map(c => c.name).filter(c => !have.has(c)).map(c => `${name}.${c}`);
}

//// ACCOUNT AND RECORDS ////

/** The author's account in the target, as in the source but with a local password. An
 *  existing local account keeps its password and email. */
async function upsertAccount(target: Db, account: typeof users.$inferSelect, password: string): Promise<'created' | 'updated'>
{
    const same = { name: account.name, emailVerifiedAt: account.emailVerifiedAt, modules: account.modules, isAdmin: account.isAdmin };
    const existing = (await target.select().from(users).where(eq(users.username, account.username)))[0];
    if (existing)
    {
        await target.update(users).set(same).where(eq(users.id, existing.id));
        return 'updated';
    }
    const emailTaken = (await target.select({ id: users.id }).from(users).where(eq(users.email, account.email))).length > 0;
    await target.insert(users).values({
        ...same,
        id: account.id,
        username: account.username,
        email: emailTaken ? `${account.username}@localhost` : account.email,
        passwordHash: await bcrypt.hash(password, 10),
        createdAt: account.createdAt,
    });
    return 'created';
}

/** The records `author` keeps or owns, replacing their local copies. */
async function copyRecords(source: Db, target: Db, author: string): Promise<number>
{
    const rows = await source.select().from(records).where(or(eq(records.keeper, author), eq(records.owner, author)));
    await deleteChunked(rows.map(r => r.id), part => target.delete(records).where(inArray(records.id, part)));
    await chunks(rows, CHUNK).reduce((p, part) => p.then(() => target.insert(records).values(part)), Promise.resolve());
    // seq is serial: rows came with theirs, so move the sequence past them
    await target.execute(sql`select setval(pg_get_serial_sequence('records', 'seq'), greatest((select max(seq) from records), 1))`);
    return rows.length;
}

//// HELPERS ////

/** The newest row per fileId (by `updated`). */
export function latestPerFile(rows: Array<ScriptVersionRow>): Map<string, ScriptVersionRow>
{
    return rows.reduce((acc, r) =>
    {
        const best = acc.get(r.fileId);
        if (!best || r.updated > best.updated)
        {
            acc.set(r.fileId, r);
        }
        return acc;
    }, new Map<string, ScriptVersionRow>());
}

function chunks<T>(items: Array<T>, size: number): Array<Array<T>>
{
    return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

function uniqueBy<T>(items: Array<T>, key: (item: T) => string): Array<T>
{
    return [...new Map(items.map(i => [key(i), i])).values()];
}

/** One query per chunk of keys, one after the other (a transaction is one connection).
 *  No keys still asks once, for a query that also matches on other columns. */
async function selectChunked<T, R>(keys: Array<T>, query: (part: Array<T>) => Promise<Array<R>>): Promise<Array<R>>
{
    const parts = keys.length ? chunks(keys, CHUNK) : [[]];
    return parts.reduce<Promise<Array<R>>>((p, part) => p.then(async acc => [...acc, ...await query(part)]), Promise.resolve([]));
}

async function deleteChunked<T>(keys: Array<T>, query: (part: Array<T>) => Promise<unknown>): Promise<void>
{
    await chunks(keys, CHUNK).reduce((p, part) => p.then(() => query(part)).then(() => undefined), Promise.resolve());
}
