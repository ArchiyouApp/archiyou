/**
 * local — what `pnpm local:pull`, `pnpm local:save` and `pnpm dev:local` (scripts/dev-local.mjs)
 * share about the local copy of the database: where it is, whether a dev server holds it, and
 * how a script file becomes a new version in it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ScriptData } from '@archiyou/core/src/execution/types';

export const SERVER_DIR = fileURLToPath(new URL('../../', import.meta.url));
export const ROOT = resolve(SERVER_DIR, '../..');

/** The local copy; scripts/dev-local.mjs names the same directory. */
export const LOCAL_DB_DIR = resolve(SERVER_DIR, 'data/pglite-local');
export const LOCAL_SCRIPTS_DIR = resolve(SERVER_DIR, 'data/local-scripts');
/** Written by `pnpm dev:local` while it runs: a PGlite directory takes one process only. */
export const IN_USE_FILE = '.dev-local.pid';

function isAlive(pid: number): boolean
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
}

/** The pid of the `pnpm dev:local` that holds `dir`, or null. */
export function inUseBy(dir: string): number | null
{
    const file = join(dir, IN_USE_FILE);
    const pid = existsSync(file) ? Number(readFileSync(file, 'utf8').trim()) : NaN;
    return Number.isFinite(pid) && isAlive(pid) ? pid : null;
}

/** The names `$PARAMS.define()` / `defineObject()` give in `code`, upper case. */
export function definedParams(code: string): Set<string>
{
    return new Set([...code.matchAll(/\$PARAMS\.define(?:Object)?\(\s*(['"`])([^'"`]+)\1/g)].map(m => m[2].toUpperCase()));
}

/** A file's code as the next version of `latest` (or a new script): the file is the script.
 *  Params: what the code defines comes from the code, so the stored copy goes; params made in
 *  the editor go too, unless `keepParams`, which keeps those the code does not define.
 *  Presets, tags, description and details carry over. */
export function localVersion(name: string, code: string, latest: ScriptData | undefined, keepParams = false):
    { payload: Record<string, unknown>; dropped: Array<string> }
{
    const defined = definedParams(code);
    const stored = Object.entries((latest?.params ?? {}) as Record<string, { _definedProgrammatically?: boolean }>);
    const kept = stored.filter(([n, p]) => keepParams && !p?._definedProgrammatically && !defined.has(n.toUpperCase()));
    const payload: Record<string, unknown> = {
        name,
        code,
        tags: latest?.tags ?? [],
        params: Object.fromEntries(kept),
        presets: latest?.presets ?? {},
        // omitted when unset, never null: Script.fromData() rejects an explicit null
        ...(latest?.description ? { description: latest.description } : {}),
        ...(latest?.details ? { details: latest.details } : {}),
    };
    // Editor-made params the code does not define: they are gone from this version
    const dropped = stored
        .filter(([n, p]) => !p?._definedProgrammatically && !defined.has(n.toUpperCase()) && !kept.some(([k]) => k === n))
        .map(([n]) => n);
    return { payload, dropped };
}
