/**
 * @archiyou/core — public entry.
 *
 * The geometry kernel and the ergonomic ways to run it:
 *   - `Runner`       — run scripts on the current thread.
 *   - `RunnerWorker` — run scripts in a Web Worker (recommended for apps).
 *   - `getOutput`    — pull a single output (e.g. a GLB) out of a result.
 *
 * ```ts
 * import { RunnerWorker } from '@archiyou/core';
 * const worker = await new RunnerWorker().init();
 * const glb = await worker.execute('box(100,100,100)', { outputs: ['default/model/glb'] });
 * ```
 */

// Runner (main thread)
export { Runner } from './runner/Runner';
export { ScriptExitSignal, isScriptExitSignal, SCRIPT_EXIT_WARNING } from './runner/ScriptExit';

// RunnerWorker (Web Worker) + helpers
export { RunnerWorker, ArchiyouCoreLoadError } from './runner/worker/RunnerWorker';
export type { RunOptions, RunnerWorkerOptions } from './runner/worker/RunnerWorker';
export { getOutput, unwrapOutput } from './runner/worker/output';
export type { OutputData } from './runner/worker/output';

// Parameter sweeps: the GLBs of a run per frame merged into one animated GLB
export { mergeParamFrameGlbs } from './GLTFBuilder';
export type { ParamFramesData, ParamFramesReport } from './animator/frames';

// Scripts
export { Script } from './Script';

// Script modules — the extension point for separately-distributed, gated
// capabilities. Inert unless a run is given a module catalog. See modules/README.md.
export { ModuleRegistry, RESERVED_SCOPE_NAMES } from './modules/ModuleRegistry';
export type { ModuleRegistryOptions } from './modules/ModuleRegistry';
export { ModuleLoadError, loadClientModule } from './modules/loadClientModule';
export { ServerModuleCallError } from './modules/serverModuleStub';
export { ModuleUnavailableError } from './modules/unavailableStub';
// The module contract itself, so a consumer can name what it passes in a catalog. Authored in
// packages/module-sdk and mirrored as ./modules/sdkTypes (see buildscripts/sync-sdk-types.ts):
// that package is internal to the monorepo and unpublished, so this is the only public home.
export type {
  AyModuleRuntime,
  AyModuleCompletion,
  AyModuleManifest,
  AyModuleCatalogEntry,
  AyArchiyou,
  AyModule,
  AyModuleWarmContext,
  AyModuleFactory,
  AyServerModuleMethod,
  AyServerModule,
  AyModuleRunReport,
  AyGoogleSheetCopy,
  AyGoogleSheetCopyResult,
} from './modules/sdkTypes';
export { ARCHIYOU_CORE_VERSION } from './constants';
// The Google Sheets a script's code names, for an app to fetch before the run (request.content)
export { scanContentNeeds, makeDbNeeds } from './modules/contentNeeds';
export { isMeshSolid } from './modeler/typeguards';
// Named places a part is put by, and place()
export { Anchor } from './modeler/anchors';
export type { AnchorInfo, AnchorOptions, PlaceOptions, PlaceTarget } from './modeler/anchors';
// How a shape hangs together: shape.topology()
export { Topology, TopologyVertex, TopologyEdge, TopologyFace, TopologySet, TopologyGraph, TopologyDistances, TopologyLoads } from './modeler/topology/Topology';
export type { TopologyIssue, TopologyMotion, TopologyPath } from './modeler/topology/Topology';
export type { TopologyOptions } from './modeler/topology/read';

// The make database: a versioned snapshot of the product sheet (make/db/snapshot.ts). The server
// keeps them, the CLI makes them; both check them with the same schema.
export { MakeDb, validateSnapshot, snapshotFromTables, nextVersion, compareVersions, MAKE_DB_FORMAT, MAKE_DB_TABLES, toEnglishSnapshot, english, toEnglish } from './make/db';
export type { MakeDbSnapshot, MakeDbIssue, MakeDbTableName } from './make/db';
// What a component script publishes per preset (make.componentData()), and how a run hands it over:
// the server's publishing job and `archiyou components` run a script with componentDataCode()
export { componentDataCode, readComponentData, presetSnapshotCode, readPresetSnapshot, COMPONENT_DATA_OUTPUT, COMPONENT_DATA_TABLE, SNAPSHOT_OUTPUTS } from './make/parts/component';
export type { ComponentData, ComponentMeasures, ComponentSummary, ComponentUnit, PublishedPreset, SnapshotStatus } from './make/parts/component';

// Key public types
export type {
  RunnerScriptExecutionRequest,
  RunnerScriptExecutionResult,
} from './runner/types';
export type {
  ScriptData,
  ScriptOutputData,
  ScriptOutputDataWrapper,
  ScriptOutputFormat,
  PipelineArgData,
  PipelineArgPrimitive,
  EnvKey,
  EnvPrimitive,
  EnvValue,
} from './execution/types';
// The environment of a run ($env): what scripts know about the site and the building
export { Env, ENV_KEYS, envKey } from './execution/Env';
// What is known of a script without running it (Script.meta)
export { currentManifest, makeManifest, readManifest, sameManifest } from './execution/manifest';
export type { ScriptManifest } from './execution/manifest';
export { DesignTable, designTableError, designGrid, designCodeMark } from './execution/DesignTable';
export type { DesignTableData, DesignAxis, DesignRow, DesignLookup, DesignValue } from './execution/DesignTable';
export { makeDesignTables, readDesignRow } from './execution/designTables';
export type { DesignRun, DesignRunRequest, DesignRunResult, MakeDesignTablesOptions } from './execution/designTables';
// The arguments of a pipeline ($pipeline().arg()) in a few words, for a summary of a run
export { describePipelineArg } from './execution/PipelineArgs';
export type { ModelMode } from './modeler/types';
export type { ConsoleMessage, ConsoleMessageType } from './console/types';

export { Importer } from './importer/Importer';
export type { AssetImportOptions, AssetPayload, ImportContext } from './importer/Importer';
