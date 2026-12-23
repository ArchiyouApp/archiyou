/**
 * services/Publishing.ts — putting a version in front of other people: publishing it as a
 * configurator, sharing it as a script, and editing what a published version says.
 *
 * One place for what has to happen around the write, because two callers do it: the editor
 * through routes/scripts.ts, and an AI client through the MCP tools (mcp/tools). Either way
 * the version gets its public address, its texts are queued for translation, and it is
 * run once per preset for its snapshots. Nothing that follows the write can fail it: the row is committed first.
 */

import type { FastifyInstance } from 'fastify';

import type { ScriptData } from '@archiyou/core/src/execution/types';
import { collectComponentDependencies } from '@archiyou/core/src/runner/componentRefs';
import type { CCLicence } from '@archiyou/core/src/ScriptSchema';

import { configuratorUrl } from '../routes/scriptUrl';
import { translationQueue } from '../translation/TranslationQueue';

import { queuePresetSnapshots } from './PresetSnapshots';
import { scriptStore, ScriptStoreError } from './ScriptStore';

/**
 * Publish a file as a configurator: a new version with a concrete semver and published
 * metadata. `body` is the full ScriptData, with `version` and `published` set.
 */
export async function publishFile(fastify: FastifyInstance, author: string, fileId: string, body: ScriptData): Promise<ScriptData>
{
  // Stamp the public configurator URL (built from FRONTEND_URL) so the client
  // can show where the configurator is served — works in dev + prod.
  if (body?.published && body.version && body.name)
  {
    body.published.url = configuratorUrl(author, body.name, body.version);
  }
  const stored = await scriptStore.publish(author, fileId, body);
  // Fire-and-forget: the row is already committed, so translation can never fail the
  // publish. The author is not told this is happening and never waits for it — the
  // translations simply appear on the configurator a little later.
  void translationQueue.enqueue({ author, versionId: stored.id as string, fileId }).catch(() => undefined);
  // And run once per preset for its snapshots, the same way (services/PresetSnapshots)
  queuePresetSnapshots(fastify, stored);
  return stored;
}

/**
 * Share a file: a new version with a concrete semver and shared metadata. `body` is the
 * full ScriptData, with `version` and `shared` set.
 */
export async function shareFile(fastify: FastifyInstance, author: string, fileId: string, body: unknown): Promise<ScriptData>
{
  const stored = await scriptStore.share(author, fileId, body);
  // Run once per preset for its snapshots, after the share (services/PresetSnapshots)
  queuePresetSnapshots(fastify, stored);
  return stored;
}

/**
 * Edit a published configurator in place: only this version's `published` metadata, the
 * version and its code stay. `body` is the ScriptData whose `published` is applied.
 */
export async function updatePublished(author: string, versionId: string, body: ScriptData): Promise<ScriptData>
{
  const published = body?.published;
  if (!published) throw new ScriptStoreError('invalid', 'Published metadata is required');
  if (body.name && body.version)
  {
    published.url = configuratorUrl(author, body.name, body.version);
  }
  const stored = await scriptStore.updatePublishedVersion(author, versionId, published);
  // An in-place edit changes the title/description/fulfillments, so the stored
  // translations are now about text that no longer exists — re-translate. The job
  // re-checks the source hash before writing, so a stale result is discarded.
  void translationQueue.enqueue({ author, versionId, fileId: stored.fileId as string }).catch(() => undefined);
  return stored;
}

//// Versions ////

/** Parse "X.Y…" → [major, minor]; [0, 0] when unparseable. */
function majorMinor(version: string | null | undefined): [number, number]
{
  const m = /^(\d+)\.(\d+)/.exec((version ?? '').trim());
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
}

/**
 * The lowest "X.Y" above every version a file already used, as the editor's publish dialog
 * proposes it. A version is unique per file across publishing and sharing, so `used` is all
 * of them.
 */
export function nextFreeVersion(used: ReadonlyArray<string | null | undefined>): string
{
  const taken = used.filter((v): v is string => !!v);
  if (taken.length === 0) return '0.1';
  const [major, minor] = taken.map(majorMinor)
    .reduce((hi, v) => (v[0] > hi[0] || (v[0] === hi[0] && v[1] > hi[1]) ? v : hi), [0, 0] as [number, number]);
  return `${major}.${minor + 1}`;
}

/** The version to give a file's next release: the one asked for when it is above every one
 *  the file used (as the editor's dialog insists), else the next free one. */
export async function releaseVersion(author: string, fileId: string, asked?: string): Promise<string>
{
  const used = (await scriptStore.listVersions(author, fileId)).map((v) => v.version);
  const next = nextFreeVersion(used);
  if (asked === undefined) return next;
  if (!/^\d+\.\d+/.test(asked.trim())) throw new ScriptStoreError('invalid', `"${asked}" is not a version like 0.1 or 1.2`);
  const [major, minor] = majorMinor(asked);
  const [nextMajor, nextMinor] = majorMinor(next);
  if (used.some(Boolean) && (major < nextMajor || (major === nextMajor && minor < nextMinor)))
  {
    throw new ScriptStoreError('invalid', `Version ${asked.trim()} is not above the versions this script already has; the next free one is ${next}`);
  }
  return asked.trim();
}

//// Components ////

/** What happened to one component a script depends on. */
export interface ComponentShare
{
  name: string;
  action: 'shared' | 'already-shared' | 'not-found';
  version?: string;
}

/**
 * Share every component a script depends on, so visitors of its configurator can read them:
 * a published version carries only its own code, and `$component()` references are read from
 * the author's shared library (the editor does the same before it publishes, see its
 * component-sharing service). The whole tree is walked; a component already shared with the
 * same code, to everyone, is left as it is.
 */
export async function shareComponentsOf(fastify: FastifyInstance, author: string, root: ScriptData, licence?: CCLicence): Promise<ComponentShare[]>
{
  const workspace = await scriptStore.listForUser(author);
  const { found, missing } = collectComponentDependencies(root, workspace.filter((s) => s.fileId !== root.fileId));
  const shared = await found.reduce<Promise<ComponentShare[]>>(async (done, component) =>
  {
    const results = await done;
    const name = component.name ?? '(unnamed)';
    const latest = component.name ? await scriptStore.getShared(author, component.name) : null;
    if (latest && latest.code === component.code && !latest.shared?.onlyUsers?.length)
    {
      return [...results, { name, action: 'already-shared' as const, version: latest.version ?? undefined }];
    }
    const version = await releaseVersion(author, component.fileId as string);
    const stored = await shareFile(fastify, author, component.fileId as string, {
      ...component,
      version,
      shared: { created: new Date().toISOString(), ...(licence ? { licence } : {}) },
    });
    return [...results, { name, action: 'shared' as const, version: stored.version ?? version }];
  }, Promise.resolve([]));
  return [...missing.map((name) => ({ name, action: 'not-found' as const })), ...shared];
}
