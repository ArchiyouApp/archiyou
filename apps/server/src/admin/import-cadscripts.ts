/**
 * import-cadscripts — seed the DB with the designs and components in core's tests.
 *
 * The plain .js files in packages/core/tests/designs and tests/components are the same
 * scripts the editor stores as rows: the code itself, params declared inline
 * via $PARAMS.define(). This imports them as working (unversioned, unpublished,
 * unshared) scripts owned by `archiyou`:
 *
 *   name        = the filename without .js
 *   description = the second header comment line (`// <description>`), if any
 *
 * Idempotent: a script whose name already exists for the owner is skipped, so
 * re-running never duplicates or overwrites anything.
 *
 * Usage (from apps/server):
 *   pnpm admin:import-cadscripts [--dry] [--owner <handle>] [--dir <path>]
 */

import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeDb } from '../db/client';
import { scriptStore } from '../services/ScriptStore';
import { userService } from '../services/UserService';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DEFAULT_DIRS = ['designs', 'components'].map((dir) => resolve(HERE, '../../../../packages/core/tests', dir));

//// ARGS ////

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};
const DRY = argv.includes('--dry');
const OWNER = (flag('owner') ?? 'archiyou').toLowerCase();
const ONE_DIR = flag('dir');
const DIRS = ONE_DIR ? [resolve(ONE_DIR)] : DEFAULT_DIRS;

//// HELPERS ////

/** The `// <description>` on the second line of the header, if the file has one. */
function descriptionFromCode(code: string): string | undefined {
  const lines = code.split('\n', 3);
  const second = lines[1]?.trim();
  if (!second?.startsWith('//')) return undefined;
  const text = second.replace(/^\/\/\s?/, '').trim();
  return text || undefined;
}

//// RUN ////

const owner = await userService.findByUsername(OWNER);
if (!owner) {
  console.error(`No user "${OWNER}" — refusing to import scripts for a non-existent owner.`);
  process.exit(1);
}

// Names already taken by this owner (lowercased), so we can skip them.
const taken = await scriptStore.listNamesForAuthor(OWNER);
const files = DIRS.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.js')).sort().map((f) => resolve(dir, f)));

console.log(`Importing ${files.length} cadscripts from ${DIRS.join(' and ')} as "${OWNER}"${DRY ? ' (dry run)' : ''}\n`);

let imported = 0;
let skipped = 0;

for (const file of files) {
  const name = basename(file, '.js');
  if (taken.has(name.toLowerCase())) {
    console.log(`  ⏭  ${name} — already exists, skipped`);
    skipped++;
    continue;
  }

  const code = readFileSync(file, 'utf8');
  const description = descriptionFromCode(code);

  if (DRY) {
    console.log(`  +  ${name} — would import (${code.length} chars)${description ? ` — "${description}"` : ''}`);
  } else {
    const saved = await scriptStore.create(OWNER, { name, description, code, tags: [], params: {}, presets: {} });
    console.log(`  ✅ ${name} — imported (fileId ${saved.fileId})`);
  }
  taken.add(name.toLowerCase());
  imported++;
}

console.log(`\n${DRY ? 'Would import' : 'Imported'} ${imported}, skipped ${skipped}.`);

// Without this the pg pool keeps the process alive until its idle timeout.
await closeDb();
