/**
 * save — put script files into the local copy (`pnpm local:pull`) as new versions, to try them
 * in the local editor: a script of the repo that is newer than the shared one, say.
 *
 * Each file becomes the next version of the author's script of the same name (the file name
 * without .js), or a new script when there is none. The file is the script: params come from
 * its code (editor-made ones go, unless --keep-params keeps those the code does not define);
 * presets, tags and description carry over. Only the local copy is written, never the shared
 * database; the next `pnpm local:pull` keeps these versions and lists them.
 *
 * While `pnpm dev:local` runs it holds the copy, so the versions go through that server's API
 * (signed in as the author with the local password); otherwise straight into the copy. Reload
 * the script in an open editor tab afterwards: its next save would otherwise put its old code
 * back on top.
 *
 * Usage (repo root):
 *   pnpm local:save packages/core/tests/cadscripts/scripts/timberwall.js packages/core/tests/cadscripts/scripts/ur_house_sketch.js
 *   pnpm local:save <file.js> --name <script name>        # one file, another name
 *   pnpm local:save <file.js>... --author <handle> --keep-params --password <local password>
 *
 * Exit codes: 0 saved, 1 failed, 2 usage error or no local copy yet.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';

import { parse as parseEnv } from 'dotenv';

import type { ScriptData } from '@archiyou/core/src/execution/types';

import { LOCAL_DB_DIR, ROOT, inUseBy, localVersion } from './local';

//// ARGS ////

const argv = process.argv.slice(2);
const VALUED = new Set(['--author', '--name', '--password']);
const FLAGS = new Set(['--keep-params', '--help']);

const value = (flag: string): string | undefined =>
{
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
};
/** File paths are the caller's: pnpm runs this in apps/server and says where it was called in INIT_CWD */
const here = (file: string) => resolve(process.env.INIT_CWD ?? process.cwd(), file);
const files = argv.filter((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1] ?? '')).map(here);
const unknown = argv.filter(a => a.startsWith('--') && !VALUED.has(a) && !FLAGS.has(a));

function usage(problem?: string): never
{
    if (problem)
    {
        console.error(`\n✗ ${problem}`);
    }
    console.error(`
Usage:
  pnpm local:save <file.js>...          each file as the next version of the script of its name
    --author <handle>                   whose script (default archiyou)
    --name <name>                       another script name (one file only)
    --keep-params                       keep editor-made params the code does not define
    --password <password>               the local password (when pnpm dev:local runs)
`);
    process.exit(2);
}

const dotenv: Record<string, string> = existsSync(resolve(ROOT, '.env')) ? parseEnv(readFileSync(resolve(ROOT, '.env'))) : {};

//// STORES ////

/** Where the versions go: the copy itself, or the local server that holds it. */
interface LocalStore
{
    where: string;
    /** The latest version of each script of the author, newest first. */
    list(): Promise<Array<ScriptData>>;
    /** A new version of `fileId`, or a new script. */
    save(fileId: string | null, payload: Record<string, unknown>): Promise<ScriptData>;
    close(): Promise<void>;
}

/** Straight into the PGlite. The server's db module opens SERVER_DATABASE_URL on import,
 *  so it is pointed at the copy first. */
async function directStore(author: string): Promise<LocalStore>
{
    process.env.SERVER_DATABASE_URL = `pglite://${LOCAL_DB_DIR}`;
    const { ScriptStore } = await import('../services/ScriptStore');
    const { closeDb } = await import('../db/client');
    const store = new ScriptStore();
    return {
        where: relative(ROOT, LOCAL_DB_DIR),
        list: () => store.listForUser(author),
        // `checkpoint`: a row of its own, never merged into a recent editor save
        save: (fileId, payload) => fileId ? store.saveVersion(author, fileId, payload, { checkpoint: true }) : store.create(author, payload),
        close: () => closeDb(),
    };
}

/** Through the API of the running `pnpm dev:local`. */
async function apiStore(author: string, password: string): Promise<LocalStore>
{
    const base = `http://localhost:${process.env.SERVER_PORT ?? dotenv.SERVER_PORT ?? 4100}`;
    const call = async (method: string, path: string, body?: unknown) =>
    {
        const res = await fetch(`${base}${path}`, {
            method,
            headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await res.text();
        if (!res.ok)
        {
            throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
        }
        return text ? JSON.parse(text) : null;
    };
    let token = '';
    const login = await call('POST', '/auth/login', { email: author, password });
    token = login?.token ?? login?.accessToken ?? '';
    if (!token)
    {
        throw new Error('Signing in to the local server gave no token');
    }
    return {
        where: `${base} (pnpm dev:local)`,
        list: () => call('GET', `/scripts/${author}`),
        save: (fileId, payload) => fileId ? call('PUT', `/scripts/${author}/${fileId}?checkpoint=1`, payload) : call('POST', `/scripts/${author}`, payload),
        close: async () => undefined,
    };
}

//// MAIN ////

async function main(): Promise<void>
{
    if (argv.includes('--help') || !files.length)
    {
        usage();
    }
    if (unknown.length)
    {
        usage(`unknown option ${unknown.join(', ')}`);
    }
    if (value('--name') && files.length > 1)
    {
        usage('--name takes one file');
    }
    const missing = files.filter(f => !existsSync(f));
    if (missing.length)
    {
        usage(`no such file: ${missing.join(', ')}`);
    }
    if (!existsSync(join(LOCAL_DB_DIR, 'PG_VERSION')))
    {
        usage('no local copy yet. Make it first: pnpm local:pull');
    }

    const author = (value('--author') ?? 'archiyou').toLowerCase();
    const password = value('--password') ?? process.env.SERVER_TEST_USER_PASSWORD ?? dotenv.SERVER_TEST_USER_PASSWORD ?? 'test1234';
    const store = inUseBy(LOCAL_DB_DIR) ? await apiStore(author, password) : await directStore(author);
    console.log(`💾 into the local copy: ${store.where}`);

    try
    {
        const scripts = await store.list();
        await files.reduce((p, file) => p.then(async () =>
        {
            const name = (value('--name') ?? basename(file, extname(file))).toLowerCase();
            // The newest script of that name, as $component('./name') finds it
            const latest = scripts.find(s => (s.name ?? '').toLowerCase() === name);
            const { payload, dropped } = localVersion(name, readFileSync(file, 'utf8'), latest, argv.includes('--keep-params'));
            const saved = await store.save(latest?.fileId ?? null, payload);
            const note = dropped.length ? `; editor params left out: ${dropped.join(', ')}` : '';
            console.log(`   ${latest ? 'new version of' : 'new script'} ${author}/${name} (${saved.id})${note}`);
        }), Promise.resolve());
        console.log('\nReload these scripts in an open editor tab before you save there.');
    }
    finally
    {
        await store.close();
    }
}

main().catch((err) =>
{
    console.error(`\n✗ ${(err as Error).message}`);
    process.exit(1);
});
