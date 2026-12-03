/**
 * components — a component script of the library as a file, to publish its variants to the
 * product sheet from where the Google key is.
 *
 * A component's variants (its presets: timber_frame_wall, timber_frame_wall_esb, ...) become rows of the sheet's
 * components tab with the CLI: `archiyou components <script.json> --makedb <snapshot> --write`.
 * The server keeps no Google key (plans/PROTECTED_CONTENT.md §12.4), so it only hands out the
 * script: its code, params and presets, and which version it is, so every row in the sheet says
 * what made it (source: 'archiyou/timberwall@0.31', source id: the version's id).
 *
 * Exit codes:
 *   0  written, or the listing printed
 *   1  no such script or version
 *   2  usage error
 *
 * `parts` makes the parts a version of a component script publishes per preset again (what a
 * publish or share does on the worker, services/ComponentParts.ts), here in this process with the
 * make database snapshots of this server: for a version published before there were parts, or
 * when the server could not run it then. It reads and writes the database SERVER_DATABASE_URL names.
 *
 * Usage (from apps/server):
 *   pnpm admin:components parts archiyou/timberwall[:0.31]
 *   pnpm admin:components versions archiyou/timberwall
 *   pnpm admin:components export archiyou/timberwall[:0.31] [--out <dir>]
 *     without a version: the latest saved one (its source then says it has none, with its date)
 */

import '../env';

import fs from 'node:fs';
import path from 'node:path';

import { scriptStore } from '../services/ScriptStore';

const args = process.argv.slice(2);
const [command, ref] = args;
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args[outAt + 1] : '.';

const USAGE = 'usage: pnpm admin:components versions <author>/<name> | export <author>/<name>[:<version>] [--out <dir>] | parts <author>/<name>[:<version>]';
const match = ref?.match(/^@?([^/\s]+)\/([^:\s]+)(?::(.+))?$/);
if (!['versions', 'export', 'parts'].includes(command ?? '') || !match || (outAt >= 0 && !out))
{
  console.error(USAGE);
  process.exit(2);
}
const [, author, name, version] = match as unknown as [string, string, string, string | undefined];

const fileId = await scriptStore.resolveFileIdByName(author, name);
if (!fileId)
{
  console.error(`no script ${author}/${name}`);
  process.exit(1);
}
const versions = await scriptStore.listVersions(author, fileId); // newest first

if (command === 'versions')
{
  versions.forEach(v => console.log(`${(v.version ?? '-').padEnd(10)} ${new Date(v.updated).toISOString().slice(0, 16).replace('T', ' ')}  ${String(v.lines).padStart(5)} lines  ${v.id}`));
  process.exit(0);
}

const chosen = version ? versions.find(v => v.version === version) : versions[0];
if (!chosen)
{
  console.error(`${author}/${name} has no version ${version}; it has: ${[...new Set(versions.map(v => v.version).filter(Boolean))].join(', ') || 'none'}`);
  process.exit(1);
}
const data = await scriptStore.getVersion(author, fileId, chosen.id);

if (command === 'parts')
{
  const { Runner } = await import('@archiyou/core/src/runner/Runner');
  const { scanContentNeeds } = await import('@archiyou/core/src/modules/contentNeeds');
  const { makeDbStore } = await import('../services/MakeDbStore');
  const { publishComponentParts } = await import('../services/ComponentParts');
  const { closeDb } = await import('../db/client');
  const { COMPONENT_DATA_OUTPUT } = await import('@archiyou/core/src/make/parts/component');
  const runner = await new Runner().load();
  const count = await publishComponentParts(data, async (script, preset, params) =>
  {
    const { content, problems } = makeDbStore.resolve(scanContentNeeds(script.code ?? ''));
    if (problems.length) throw new Error(problems.join('; '));
    return await runner.execute({ script, params, preset, content, outputs: [COMPONENT_DATA_OUTPUT] } as never);
  });
  console.log(`${author}/${name}@${chosen.version ?? 'unversioned'}: ${count} preset(s) published`);
  await closeDb();
  process.exit(0);
}
const day = new Date(chosen.updated).toISOString().slice(0, 10);
const source = `${author}/${name}@${chosen.version ?? `unversioned, ${day}`}`;
const file = path.join(out, `${name}@${chosen.version ?? day}.json`);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(file, JSON.stringify({ ...data, source: { source, id: chosen.id } }, null, 1));
console.log(`written ${file} (${source})`);
process.exit(0);
