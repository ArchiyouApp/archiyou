/**
 * components — a script of the library: its versions, a version as a file, and what it gives
 * per preset (its snapshots, a component's parts among them).
 *
 * `export` writes a version as a file (its code, params and presets, and which version it is), for
 * `archiyou components <script.json> --makedb <snapshot>`, which shows what it publishes per preset.
 *
 * `parts` makes the snapshots of a version again, one per preset (what a publish or share does on
 * the worker, services/PresetSnapshots.ts), here in this process with the
 * make database snapshots of this server: for a version published before there were snapshots, or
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
  const { publishPresetSnapshots } = await import('../services/PresetSnapshots');
  const { closeDb } = await import('../db/client');
  const { SNAPSHOT_OUTPUTS } = await import('@archiyou/core/src/make/parts/component');
  const say = console.log.bind(console); // a run has a console of its own, which stays
  const runner = await new Runner().load();
  const made = await publishPresetSnapshots(data, async (script, preset, params) =>
  {
    const { content, problems } = makeDbStore.resolve(scanContentNeeds(script.code ?? ''));
    const result = await runner.execute({ script, params, preset, content, outputs: SNAPSHOT_OUTPUTS } as never);
    // as on the worker: a make database that is not there matters only to a run that stopped for it
    if (result.needs && problems.length) throw new Error(problems.join('; '));
    return result;
  });
  say(`${author}/${name}@${chosen.version ?? 'unversioned'}: ${made.length} preset(s)`);
  made.forEach((s) => say(`  ${(s.preset || '(defaults)').padEnd(24)} ${s.status.padEnd(8)} ${s.data?.component ?? '-'}${s.error ? `  ${s.error.trim().split('\n').find((l) => l.includes('error:')) ?? s.error.trim()}` : ''}`));
  await closeDb();
  process.exit(made.some((s) => s.status === 'failed') ? 1 : 0);
}
const day = new Date(chosen.updated).toISOString().slice(0, 10);
const source = `${author}/${name}@${chosen.version ?? `unversioned, ${day}`}`;
const file = path.join(out, `${name}@${chosen.version ?? day}.json`);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(file, JSON.stringify({ ...data, source: { source, id: chosen.id } }, null, 1));
console.log(`written ${file} (${source})`);
process.exit(0);
