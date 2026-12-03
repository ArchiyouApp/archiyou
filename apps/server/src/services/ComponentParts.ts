/**
 * services/ComponentParts.ts — make what a component script publishes: run it once to learn its
 * presets, then once per preset, each run handing over its parts (core's make.componentData(),
 * see packages/core/src/make/parts/component.ts), and keep them (ComponentStore).
 *
 * After a version is published or shared (routes/scripts.ts), when its code says it is a
 * component (make.component()) and it may run here (serverRunAllowed()). Never in the way of the
 * publish: it runs after it, and what goes wrong is logged. `pnpm admin:components parts` makes
 * them again for a version, in its own process.
 */

import type { FastifyInstance } from 'fastify';

import type { ScriptData } from '@archiyou/core/src/execution/types';
import type { RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import { COMPONENT_DATA_OUTPUT, componentDataCode, readComponentData, type ComponentData } from '@archiyou/core/src/make/parts/component';

import { serverRunAllowed, serverRunRequest } from '../execution/serverRun';
import { componentStore } from './ComponentStore';

/** How a run is done: on the worker (the server), or in process (the admin command) */
export type RunComponent = (script: ScriptData, preset: string | undefined, params: Record<string, unknown>) => Promise<RunnerScriptExecutionResult>;

/** Whether a script says it is a component */
export const isComponentScript = (script: Pick<ScriptData, 'code'>): boolean => /\bmake\.component\(/.test(script.code ?? '');

/** The data of each preset of a component script (or of the script itself when it has none):
 *  only those that are a component */
export async function makeComponentParts(script: ScriptData, run: RunComponent): Promise<Array<ComponentData>>
{
  const withData: ScriptData = { ...script, code: componentDataCode(script.code ?? '') };
  const once = async (preset: string | undefined, params: Record<string, unknown>): Promise<ComponentData> =>
  {
    const result = await run(withData, preset, params);
    const data = readComponentData(result?.outputs as never);
    if (!data)
    {
      const errors = (result?.errors ?? []).map((e) => e.message).join('; ');
      throw new Error(`${script.author}/${script.name}${preset ? ` (preset ${preset})` : ''} gave no component data${errors ? `: ${errors}` : ''}`);
    }
    return data;
  };
  const first = await once(undefined, {});
  const presets = Object.entries(first.presets ?? {});
  if (!presets.length) return first.component ? [first] : [];
  const each = (await presets.reduce<Promise<Array<ComponentData>>>(async (acc, [name, { values }]) =>
    [...await acc, await once(name, values as Record<string, unknown>)], Promise.resolve([]))).filter((d) => d.component);
  // the script as none of its presets, when it is a component none of them is
  return first.component && !each.some((d) => d.component === first.component) ? [first, ...each] : each;
}

/** Make and keep the parts of a version */
export async function publishComponentParts(script: ScriptData, run: RunComponent): Promise<number>
{
  const data = await makeComponentParts(script, run);
  const rows = await componentStore.replace({
    author: script.author!, fileId: script.fileId!, versionId: script.id!, version: script.version ?? null, script: script.name!,
  }, data);
  return rows.length;
}

/** What is being made: a test awaits it with settleComponentJobs() */
const jobs = new Set<Promise<void>>();

export async function settleComponentJobs(): Promise<void>
{
  await Promise.all([...jobs]);
}

/** After a publish or share: make the version's parts on the worker, when it is a component and may run here */
export function queueComponentParts(fastify: FastifyInstance, script: ScriptData): void
{
  if (!isComponentScript(script)) return;
  const manager = fastify.executionManager;
  if (!manager)
  {
    fastify.log.info(`components: ${script.author}/${script.name}@${script.version}: no worker (Redis), its parts are not made`);
    return;
  }
  if (!serverRunAllowed(script))
  {
    fastify.log.info(`components: ${script.author}/${script.name}@${script.version} may not run on the server (SERVER_EXECUTION_AUTHORS), its parts are not made`);
    return;
  }
  const ref = `${script.author}/${script.name}:${script.version}`;
  const run: RunComponent = async (s, preset, params) =>
  {
    const request = await serverRunRequest(s, ref, { params, preset, outputs: [COMPONENT_DATA_OUTPUT], cache: false });
    const response = await manager.execute(request) as { success?: boolean, error?: string, data?: RunnerScriptExecutionResult } | null;
    if (!response?.data) throw new Error(response?.error ?? 'no result');
    return response.data;
  };
  const job = publishComponentParts(script, run)
    .then((count) => { fastify.log.info(`components: ${ref}: ${count} preset(s) published`); })
    .catch((error) => { fastify.log.warn(`components: ${ref}: ${(error as Error).message}`); })
    .finally(() => { jobs.delete(job); });
  jobs.add(job);
}
