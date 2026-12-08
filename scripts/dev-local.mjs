/**
 * dev-local — `pnpm dev` on the local copy that `pnpm local:pull` made, instead of the
 * database in the root .env (the shared one).
 *
 * The editor, server and worker start as with `pnpm dev`; only SERVER_DATABASE_URL differs:
 * the PGlite at apps/server/data/pglite-local. The server's .env loading never overrides a
 * variable that is already set, so this one wins. Sign in as the pulled author (default
 * archiyou) with the local password (SERVER_TEST_USER_PASSWORD, else test1234).
 *
 * A PGlite directory takes one process at a time, so while this runs it writes its pid into
 * that directory, and `pnpm local:pull` refuses to touch the copy until it stops.
 *
 * Usage (repo root):
 *   pnpm local:pull        # first, and whenever you want the latest scripts
 *   pnpm local:save <file.js>...   # a script of the repo as the next version in the copy
 *   pnpm dev:local
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB_DIR = resolve(ROOT, 'apps/server/data/pglite-local');
const IN_USE = join(DB_DIR, '.dev-local.pid');

if (!existsSync(join(DB_DIR, 'PG_VERSION')))
{
    console.error('✗ No local copy yet. Make it first: pnpm local:pull');
    process.exit(2);
}

const other = existsSync(IN_USE) ? Number(readFileSync(IN_USE, 'utf8').trim()) : NaN;
const alive = (pid) =>
{
    try
    {
        process.kill(pid, 0);
        return true;
    }
    catch
    {
        return false;
    }
};
if (Number.isFinite(other) && other !== process.pid && alive(other))
{
    console.error(`✗ The local copy is in use by another pnpm dev:local (pid ${other})`);
    process.exit(2);
}

writeFileSync(IN_USE, `${process.pid}\n`);
const release = () => rmSync(IN_USE, { force: true });

console.log(`[dev-local] 🗄️  Database: PGlite at ${DB_DIR} — the local copy (pnpm dev:local; pnpm dev uses the root .env)`);
const child = spawn('pnpm', ['dev'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, SERVER_DATABASE_URL: `pglite://${DB_DIR}` },
});

['SIGINT', 'SIGTERM'].forEach(signal => process.on(signal, () => child.kill(signal)));
child.on('exit', (code, signal) =>
{
    release();
    process.exit(code ?? (signal ? 1 : 0));
});
