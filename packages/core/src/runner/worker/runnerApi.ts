/**
 * runnerApi.ts
 *
 * What a worker that owns a {@link Runner} offers over Comlink. Apart from the worker
 * entries, so the plain one (runner.worker.ts) and a sandboxed one (which talks over a
 * MessagePort it is handed, see plans/SAFE_EXEC.md §4) expose the very same thing.
 *
 * Keep {@link ArchiyouCoreApi} in sync with the `wrap<ArchiyouCoreApi>` call in
 * RunnerWorker.ts.
 */

import * as Comlink from 'comlink';

import { Runner } from '../Runner';
import { Script } from '../../Script';
import { mergeParamFrameGlbs } from '../../GLTFBuilder';
import type { ParamFramesData, ParamFramesReport } from '../../animator/frames';
import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult } from '../types';
import { installBridgeFetch, type RunnerBridge } from '../bridge';

/** Comlink API exposed by a runner worker — keep in sync with RunnerWorker.ts. */
export interface ArchiyouCoreApi
{
  /** Create the Runner and load its WASM kernel. With a bridge the worker is hermetic:
   *  from here on it asks the bridge for everything that is not one of its own files
   *  (see ../bridge.ts). */
  init(bridge?: RunnerBridge): Promise<void>;
  /** Execute a fully-formed request and return the raw result. */
  execute(request: RunnerScriptExecutionRequest): Promise<RunnerScriptExecutionResult | undefined>;
  /** Merge the GLBs of a parameter sweep's frames into one clip (GLTFBuilder.addParamFrames). */
  mergeParamFrames(frames: Array<ArrayBuffer>, data: ParamFramesData & { values?: Array<Record<string, any>> }): Promise<{ glb: ArrayBuffer, report: ParamFramesReport }>;
}

/** The API over a Runner of its own, made on init(). */
export function createRunnerApi(): ArchiyouCoreApi
{
  let runner: Runner | null = null;
  let bridged = false;

  return {
    async init(bridge?: RunnerBridge): Promise<void>
    {
      try
      {
        const t = performance.now();
        if (bridge && !bridged)
        {
          const origin = (globalThis as any).location?.origin;
          installBridgeFetch(bridge, { isLocal: (url) => url.origin === origin });
          bridged = true;
        }
        runner = new Runner();
        await runner.load();
        console.info(`Archiyou runner ready in ${Math.round(performance.now() - t)} ms`);
      }
      catch (err)
      {
        console.error('runner.worker: init failed:', err);
        throw err;
      }
    },

    async execute(request: RunnerScriptExecutionRequest): Promise<RunnerScriptExecutionResult>
    {
      if (!runner) throw new Error('runner.worker: Runner not initialized — call init() first');

      // Hydrate any local component scripts the main thread sent along and link
      // them on the Runner so $component('./name') can resolve them. Sent as
      // ScriptData because it is structured-clone-safe across the worker boundary.
      if (Array.isArray(request.componentScripts))
      {
        const hydrated = request.componentScripts
          .map(d => Script.fromData(d))
          .filter((s): s is Script => s !== null);
        runner.linkComponentScripts(hydrated);
      }

      return runner.execute(request); // return the raw result for maximum flexibility
    },

    async mergeParamFrames(frames: Array<ArrayBuffer>, data): Promise<{ glb: ArrayBuffer, report: ParamFramesReport }>
    {
      // gltf-transform only: no kernel, so it needs no init()
      const { glb: bytes, report } = await mergeParamFrameGlbs(frames, data);
      const glb = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return Comlink.transfer({ glb, report }, [glb]);
    },
  };
}
