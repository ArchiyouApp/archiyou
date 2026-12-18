/**
 * pull — a local copy of one author's scripts, to try things without the shared database.
 *
 * Copies every script of the author (default `archiyou`) from the shared database into a
 * PGlite of this checkout, with their history, the other authors' scripts they name as
 * `@other/name`, the author's account (with a local password) and the records the author
 * keeps or owns. It also writes each script as <name>.json (code, params and presets, as
 * `archiyou run` and --components take it) and <name>.js (the code), in
 * apps/server/data/local-scripts/<author>/, rewritten on every pull. What is copied, and what happens to local work: pull.ts.
 *
 * Then `pnpm dev:local` (repo root) runs the editor, server and worker on that copy; sign in
 * as the author with the local password. Nothing is ever written to the source.
 *
 * Usage (repo root, or apps/server as `pnpm admin:pull`):
 *   pnpm local:pull                      # archiyou
 *   pnpm local:pull <author>
 *   pnpm local:pull --reset              # drop local-only rows: the copy matches the source again
 *   pnpm local:pull --no-records --no-js
 *   pnpm local:pull --from <postgres://…> --to <dir> --js <dir> --password <local password>
 *
 * The local password is --password, else the dev test user's (SERVER_TEST_USER_PASSWORD),
 * else test1234. A pull again keeps the password the local account already has.
 *
 * The source is --from, else SERVER_DATABASE_URL in the root .env (the shared database,
 * through the tunnel). When the tunnel is down and `pnpm db tunnel` saved its server and user
 * (apps/server/data/.db-remote.json), it is opened for the pull with key authentication;
 * otherwise run `pnpm db:tunnel` in another terminal first.
 *
 * Exit codes:
 *   0  pulled
 *   1  failed: the source could not be read, or the copy failed (the target is unchanged)
 *   2  usage error, or the target is in use by `pnpm dev:local`
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, relative, resolve } from 'node:path';

import { parse as parseEnv } from 'dotenv';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import type { Db } from '../db/client';
import * as schema from '../db/schema';
import { missingColumns, pullAuthor, targetDir, type PullReport } from './pull';
import { LOCAL_DB_DIR, LOCAL_SCRIPTS_DIR, ROOT, SERVER_DIR, inUseBy } from './local';
import { scriptVersions, users, type ScriptVersionRow } from '../db/schema';

//// PATHS ////

const MIGRATIONS = resolve(SERVER_DIR, 'src/db/migrations');
const HINTS_FILE = resolve(SERVER_DIR, 'data/.db-remote.json');

//// ARGS ////

const argv = process.argv.slice(2);
const VALUED = new Set(['--from', '--to', '--js', '--password']);
const FLAGS = new Set(['--reset', '--no-records', '--no-js', '--help']);

function usage(problem?: string): never
{
    if (problem)
    {
        console.error(`\n✗ ${problem}`);
    }
    console.error(`
Usage:
  pnpm local:pull [author]             every script of author (default archiyou) into a local PGlite
    --reset                            drop local-only rows first
    --no-records                       leave the records out
    --no-js                            do not write the scripts as .json/.js files
    --from <postgres://…>              the source (default: SERVER_DATABASE_URL of the root .env)
    --to <dir>                         the local PGlite (default apps/server/data/pglite-local)
    --js <dir>                         where those files go (default apps/server/data/local-scripts)
    --password <password>              the local account's password (default: SERVER_TEST_USER_PASSWORD, else test1234)

Then: pnpm dev:local
`);
    process.exit(2);
}

const value = (flag: string): string | undefined =>
{
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
};

/** Arguments that are neither a flag nor a flag's value. */
const positional = argv.filter((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1] ?? ''));
const unknown = argv.filter(a => a.startsWith('--') && !VALUED.has(a) && !FLAGS.has(a));

//// SOURCE AND TARGET ////

const ENV_FILE = resolve(ROOT, '.env');
const dotenv: Record<string, string> = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE)) : {};

/** --from, else the root .env's SERVER_DATABASE_URL (read from the file: a shell that points
 *  SERVER_DATABASE_URL at a PGlite must not make that PGlite the source), else the env. */
function sourceUrl(): string
{
    return value('--from') ?? dotenv.SERVER_DATABASE_URL ?? process.env.SERVER_DATABASE_URL ?? '';
}

/** The local account's password: --password, else the dev test user's (as config.testUser). */
const localPassword = (): string =>
    value('--password') ?? process.env.SERVER_TEST_USER_PASSWORD ?? dotenv.SERVER_TEST_USER_PASSWORD ?? 'test1234';

//// TUNNEL ////

function isListening(host: string, port: number, timeoutMs = 500): Promise<boolean>
{
    return new Promise((done) =>
    {
        const socket = connect({ host, port });
        const finish = (ok: boolean) =>
        {
            socket.destroy();
            done(ok);
        };
        socket.setTimeout(timeoutMs, () => finish(false));
        socket.once('connect', () => finish(true));
        socket.once('error', () => finish(false));
    });
}

/** Wait for `port` to accept connections, up to `seconds`. */
async function waitFor(host: string, port: number, seconds: number): Promise<boolean>
{
    const tries = Array.from({ length: seconds * 4 });
    return tries.reduce<Promise<boolean>>((p) => p.then(async (ok) =>
    {
        if (ok)
        {
            return true;
        }
        await new Promise(r => setTimeout(r, 250));
        return isListening(host, port);
    }), isListening(host, port));
}

/** A local source with nothing listening: open the tunnel `pnpm db tunnel` would, with the
 *  server and user it saved, for this pull only. Key authentication only (BatchMode): a
 *  password prompt is `pnpm db:tunnel`'s job. Returns the ssh process, or null when the
 *  source is not local, already reachable, or there is nothing saved to open it with. */
async function openTunnel(url: string): Promise<ChildProcess | null>
{
    const u = new URL(url);
    const port = Number(u.port || 5432);
    if (!['localhost', '127.0.0.1', '::1'].includes(u.hostname) || await isListening(u.hostname, port))
    {
        return null;
    }
    const hints = existsSync(HINTS_FILE) ? JSON.parse(readFileSync(HINTS_FILE, 'utf8')) as { host?: string; user?: string } : {};
    if (!hints.host)
    {
        throw new Error(`Nothing listens on ${u.hostname}:${port}. Open the tunnel in another terminal: pnpm db:tunnel`);
    }
    const target = hints.user ? `${hints.user}@${hints.host}` : hints.host;
    console.log(`🔌 Opening a tunnel to ${hints.host} on ${port} for this pull`);
    const child = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-N',
        '-L', `127.0.0.1:${port}:127.0.0.1:5432`, target], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (!await waitFor('127.0.0.1', port, 20))
    {
        child.kill();
        throw new Error('The tunnel did not come up (key authentication only). Open it in another terminal: pnpm db:tunnel');
    }
    return child;
}

//// FILES ////

/** The script as the CLI runs it from a .json file (as `admin:components export` writes it):
 *  its code with the params and presets made in the editor, which a bare .js file lacks. */
function stored(row: ScriptVersionRow): Record<string, unknown>
{
    const day = row.updated.toISOString().slice(0, 10);
    return Object.fromEntries(Object.entries({
        id: row.id, fileId: row.fileId, author: row.author, name: row.name, title: row.title, description: row.description,
        version: row.version, tags: row.tags, code: row.code, params: row.params ?? {}, presets: row.presets ?? {},
        created: row.created.toISOString(), updated: row.updated.toISOString(),
        source: { source: `${row.author}/${row.name}@${row.version ?? `unversioned, ${day}`}`, id: row.id },
    }).filter(([, v]) => v !== null && v !== undefined));
}

/** The latest row of every pulled script as <dir>/<author>/<name>.json (to run: `archiyou run`
 *  and --components take it with its params) and <name>.js (the code, to read). Scripts can
 *  share a name: the most recently saved one gets the plain file name, as `$component('./name')`
 *  finds the script whose latest row carries the name; the others get their file id too. */
function writeScripts(report: PullReport, dir: string): { files: Array<string>; doubles: number }
{
    const safe = (s: string) => s.replace(/[^\w.-]+/g, '_');
    // The folders are generated: what a script no longer is (renamed, deleted) goes
    [...new Set(report.scripts.map(s => join(dir, safe(s.author))))].forEach(d => rmSync(d, { recursive: true, force: true }));
    const newestFirst = [...report.scripts].sort((a, b) => b.latest.updated.getTime() - a.latest.updated.getTime());
    const taken = new Set<string>();
    const files = newestFirst.map((s) =>
    {
        const plain = join(dir, safe(s.author), safe(s.name));
        const base = taken.has(plain) ? `${plain}~${s.fileId.slice(0, 8)}` : plain;
        taken.add(plain);
        mkdirSync(dirname(base), { recursive: true });
        writeFileSync(`${base}.json`, JSON.stringify(stored(s.latest), null, 1));
        writeFileSync(`${base}.js`, s.latest.code);
        return `${base}.json`;
    });
    return { files, doubles: files.filter(f => f.includes('~')).length };
}

//// MAIN ////

async function main(): Promise<void>
{
    if (argv.includes('--help'))
    {
        usage();
    }
    if (unknown.length)
    {
        usage(`unknown option ${unknown.join(', ')}`);
    }
    if (positional.length > 1)
    {
        usage(`one author at a time (got ${positional.join(', ')})`);
    }
    const author = positional[0] ?? 'archiyou';

    const from = sourceUrl();
    if (!/^postgres(ql)?:\/\//i.test(from))
    {
        usage(`the source must be a PostgreSQL server; got '${from || '(nothing)'}'. Give --from, or set SERVER_DATABASE_URL in the root .env`);
    }

    let dir: string;
    try
    {
        dir = targetDir(value('--to') ?? LOCAL_DB_DIR);
    }
    catch (err)
    {
        usage((err as Error).message);
    }
    const pid = inUseBy(dir);
    if (pid)
    {
        usage(`${relative(ROOT, dir)} is in use by pnpm dev:local (pid ${pid}). Stop it first: PGlite takes one process at a time`);
    }

    const tunnel = await openTunnel(from);
    const pool = new pg.Pool({ connectionString: from, max: 4 });
    mkdirSync(dir, { recursive: true });
    const lite = new PGlite(dir);
    const source = drizzleNodePg(pool, { schema }) as unknown as Db;
    const target = drizzlePglite(lite, { schema }) as unknown as Db;

    try
    {
        await checkSchema(source);
        await migratePglite(target as never, { migrationsFolder: MIGRATIONS });

        console.log(`⬇️  ${author}: ${new URL(from).host} → ${relative(ROOT, dir)}`);
        const report = await pullAuthor(source, target, author, {
            reset: argv.includes('--reset'),
            records: !argv.includes('--no-records'),
            password: localPassword(),
        });
        const written = argv.includes('--no-js') ? { files: [], doubles: 0 } : writeScripts(report, value('--js') ? resolve(value('--js')!) : LOCAL_SCRIPTS_DIR);
        print(report, written);
    }
    finally
    {
        await pool.end();
        await lite.close();
        tunnel?.kill();
    }
}

/** The source must have every column the pull reads; records may be missing altogether. */
async function checkSchema(source: Db): Promise<void>
{
    const missing = (await Promise.all([scriptVersions, users].map(t => missingColumns(source, t)))).flat();
    if (missing.length)
    {
        throw new Error(`The source lacks ${missing.join(', ')}: it is behind this checkout. Pull from a database that is up to date.`);
    }
}

function print(report: PullReport, { files, doubles }: { files: Array<string>; doubles: number }): void
{
    const byAuthor = report.scripts.reduce<Record<string, number>>((acc, s) => ({ ...acc, [s.author]: (acc[s.author] ?? 0) + 1 }), {});
    const counts = Object.entries(byAuthor).map(([a, n]) => `${n} of ${a}`).join(', ');
    const recordsNote = report.records === null ? 'no records (the source has no records table yet)' : `${report.records} records`;
    console.log(`✅ ${report.scripts.length} scripts (${counts}), ${report.rows} rows, ${recordsNote}`);
    console.log(`   account ${report.author}: ${report.account}${report.account === 'created' ? ' with the local password' : ', local password kept'}`);
    if (report.dependencies.length)
    {
        console.log(`   followed: ${report.dependencies.join(', ')}`);
    }
    if (report.missing.length)
    {
        console.warn(`⚠️  named but not in the source: ${report.missing.join(', ')}`);
    }
    if (report.removed)
    {
        console.log(`   removed ${report.removed} local row(s)`);
    }
    if (report.localNewer.length)
    {
        console.log(`   local changes kept (newer than the shared version; --reset drops them):`);
        report.localNewer.forEach(l => console.log(`     ${l.name}  ${l.updated.toISOString()}`));
    }
    if (files.length)
    {
        const named = doubles ? ` (${doubles} share a name with a newer script: <name>~<file id>)` : '';
        console.log(`   files: ${relative(ROOT, dirname(dirname(files[0])))}/<author>/<name>.json (to run, with its params) and .js (the code)${named}`);
    }
    console.log(`\nNext: pnpm dev:local, and sign in as ${report.author} with the local password.`);
}

main().catch((err) =>
{
    console.error(`\n✗ ${(err as Error).message}`);
    process.exit(1);
});
