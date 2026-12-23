/**
 * services/PresetSnapshots.ts — run a script version once at its defaults and once per preset,
 * and keep what each gave (PresetSnapshotStore): the box of its model, its metrics, where its anchors are and, of a
 * component (make.component()), its parts. Its manifest comes from the first of these runs.
 *
 * After a version is published or shared (services/Publishing.ts), when it may run here
 * (serverRunAllowed()). Never in the way of the publish: it runs after it. What goes wrong is
 * kept with the preset: a run that failed is `failed` with its error, a preset the server did
 * not run is `skipped` with why. `pnpm admin:components parts` makes them again for a version,
 * in its own process.
 */

import type { FastifyInstance } from 'fastify';

import { currentManifest, makeManifest } from '@archiyou/core/src/execution/manifest';
import { designCodeMark } from '@archiyou/core/src/execution/DesignTable';
import type { ScriptData } from '@archiyou/core/src/execution/types';
import type { RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import { SNAPSHOT_OUTPUTS, presetSnapshotCode, readPresetSnapshot } from '@archiyou/core/src/make/parts/component';

import { serverRunAllowed, serverRunRequest } from '../execution/serverRun';
import { presetSnapshotStore, type PresetSnapshotInput, type SnapshotVersion } from './PresetSnapshotStore';
import { scriptStore } from './ScriptStore';

/** How a run is done: on the worker (the server), or in process (the admin command) */
export type RunPreset = (script: ScriptData, preset: string | undefined, params: Record<string, unknown>) => Promise<RunnerScriptExecutionResult>;

/** Presets of one version that are run; more than these are `skipped` */
export const MAX_PRESETS = 60;
const MAX_ERROR_LENGTH = 1000;

interface PresetToRun { name: string, values: Record<string, unknown>, options: Record<string, unknown> }

/** The presets of a script: those stored with it, then those only its code declares, as
 *  $component().preset() takes them */
function presetsOf(script: ScriptData, declared: Record<string, { values: Record<string, unknown>, options: Record<string, unknown> }>): Array<PresetToRun>
{
  const stored = Object.entries(script.presets ?? {}).map(([name, params]) => ({
    name,
    values: Object.fromEntries(Object.entries(params).map(([param, data]) => [param, (data as { _value?: unknown })._value]).filter(([, value]) => value !== undefined)),
    options: declared[name]?.options ?? {},
  }));
  const coded = Object.entries(declared).filter(([name]) => !script.presets?.[name]).map(([name, preset]) => ({ name, ...preset }));
  return [...stored, ...coded];
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const about = (preset: PresetToRun): Pick<PresetSnapshotInput, 'preset' | 'label' | 'variantOf'> =>
  ({ preset: preset.name, label: text(preset.options.label), variantOf: text(preset.options.variantOf) });

/** What a run gave, as a snapshot */
function snapshotOf(result: RunnerScriptExecutionResult): Omit<PresetSnapshotInput, 'preset'>
{
  const given = result.status === 'error' ? null : readPresetSnapshot(result.outputs as never);
  if (!given) throw new Error((result.errors ?? []).map((e) => e.message).filter(Boolean).join('; ') || 'the run gave no result');
  const { component, metrics } = given;
  const anchors = result.meta?.anchorsAt ?? {};
  return {
    status: 'made', data: component,
    bbox: (result.meta?.bbox as number[] | undefined) ?? null,
    metrics: Object.keys(metrics).length ? metrics : null,
    anchors: Object.keys(anchors).length ? anchors : null,
  };
}

/** Run a version at its defaults and at each preset; `result` is the first run's, null when it failed */
export async function makePresetSnapshots(script: ScriptData, run: RunPreset): Promise<{ snapshots: Array<PresetSnapshotInput>, result: RunnerScriptExecutionResult | null }>
{
  const code = presetSnapshotCode(script.code ?? '');
  const once = async (preset: PresetToRun): Promise<{ snapshot: PresetSnapshotInput, result: RunnerScriptExecutionResult | null }> =>
  {
    try
    {
      const result = await run({ ...script, code }, preset.name || undefined, preset.values);
      return { snapshot: { ...about(preset), ...snapshotOf(result) }, result };
    }
    catch (e)
    {
      return { snapshot: { ...about(preset), status: 'failed', error: (e as Error).message.slice(0, MAX_ERROR_LENGTH) }, result: null };
    }
  };
  const first = await once({ name: '', values: {}, options: {} });
  // what the code declares, as this run said it; when it failed, as the editor's last run did
  const presets = presetsOf(script, first.result?.meta?.presets ?? currentManifest(script)?.presets ?? {});
  const each = await presets.slice(0, MAX_PRESETS).reduce<Promise<Array<PresetSnapshotInput>>>(
    async (done, preset) => [...await done, (await once(preset)).snapshot], Promise.resolve([]));
  const rest = presets.slice(MAX_PRESETS).map((preset) => ({ ...about(preset), status: 'skipped' as const, error: `only the first ${MAX_PRESETS} presets of a script are run` }));
  return { snapshots: [first.snapshot, ...each, ...rest], result: first.result };
}

const versionOf = (script: ScriptData): SnapshotVersion => ({
  author: script.author!, fileId: script.fileId!, versionId: script.id!, version: script.version ?? null, script: script.name!,
  code: designCodeMark(script.code ?? ''),
});

/** Make and keep the snapshots of a version, and its manifest from the same runs */
export async function publishPresetSnapshots(script: ScriptData, run: RunPreset): Promise<Array<PresetSnapshotInput>>
{
  const { snapshots, result } = await makePresetSnapshots(script, run);
  const manifest = makeManifest(result?.meta, script.code, 'server');
  if (manifest) await scriptStore.setVersionManifest(script.author!, script.id!, manifest);
  await presetSnapshotStore.replace(versionOf(script), snapshots);
  return snapshots;
}

/** Keep that a version was not run, and why: every preset known without a run. What was made
 *  before of the same code stays. */
async function skipPresetSnapshots(script: ScriptData, why: string): Promise<void>
{
  if (await presetSnapshotStore.hasMade(script.id!, designCodeMark(script.code ?? ''))) return;
  const presets = [{ name: '', values: {}, options: {} }, ...presetsOf(script, currentManifest(script)?.presets ?? {})];
  await presetSnapshotStore.replace(versionOf(script), presets.map((preset) => ({ ...about(preset), status: 'skipped', error: why })));
}

/** What is being made: a test awaits it with settleSnapshotJobs() */
const jobs = new Set<Promise<void>>();

export async function settleSnapshotJobs(): Promise<void>
{
  await Promise.all([...jobs]);
}

/** After a publish or share: make the version's snapshots on the worker, when it may run here */
export function queuePresetSnapshots(fastify: FastifyInstance, script: ScriptData): void
{
  const ref = `${script.author}/${script.name}:${script.version}`;
  const manager = fastify.executionManager;
  const why = !serverRunAllowed(script) ? 'scripts of this author do not run on the server'
    : !manager ? 'the server had no worker to run it' : null;
  const run: RunPreset = async (s, preset, params) =>
  {
    const request = await serverRunRequest(s, ref, { params, preset, outputs: SNAPSHOT_OUTPUTS, cache: false });
    const response = await manager!.execute(request) as { success?: boolean, error?: string, data?: RunnerScriptExecutionResult } | null;
    // a failed run comes with data too, without its errors: the reason is in `error`
    if (!response?.success || !response.data) throw new Error(response?.error || 'the worker gave no result');
    return response.data;
  };
  const work = why ? skipPresetSnapshots(script, why).then(() => `not run: ${why}`)
    : publishPresetSnapshots(script, run).then((made) =>
    {
      const failed = made.filter((s) => s.status === 'failed');
      return `${made.length} preset(s)${failed.length ? `, failed: ${failed.map((s) => `'${s.preset}' (${s.error?.trim().slice(0, 200)})`).join(', ')}` : ''}`;
    });
  const job = work
    .then((said) => { fastify.log.info(`snapshots: ${ref}: ${said}`); })
    .catch((error) => { fastify.log.warn(`snapshots: ${ref}: ${(error as Error).message}`); })
    .finally(() => { jobs.delete(job); });
  jobs.add(job);
}
