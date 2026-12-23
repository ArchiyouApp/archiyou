import type { AyModuleCatalogEntry, AyContentItem, AyContentKind, AyContentNeeds } from "../modules/sdkTypes";

import type { ArchiyouModules } from "../types";
import type { Modeler } from "../modeler/Modeler";
import type { EnvPrimitive, PipelineArgPrimitive, ScriptOutputData } from '../execution/types';
import type { Docs } from "../docs/Docs";
import type { Calc } from "../calc/Calc";


import type { ConsoleMessage, ConsoleMessageType } from "../console/types";

import type { Script } from "../Script";
import type { ScriptData, ScriptMeta, ScriptParamData,
    ScriptStatementResult } from "../execution/types";

import type { ModelMode, ModelUnits } from "../modeler/types"; // mesh or brep
import type { ArchiyouStateData } from "../types";


/** Basic information of Runner scope */
export interface RunnerActiveScope
{
    name: string
    context?: string
}

/** Result of a Script execution in the Runner
 *   - contains basic information: status, duration, original request
 *   - state data like scenegraph, annotation, managed params that needs to be resolved in viewer
 */
export interface RunnerScriptExecutionResult
{
    created: Date,
    status:'success'|'error',
    duration: number
    request: RunnerScriptExecutionRequest,

    statements?: Array<ScriptStatementResult>
    errors?: Array<ScriptStatementResult>, // seperate the error statements (for backward compat)
    warnings?: Array<string>, // warnings that occured related to request or execution
    messages?: Array<ConsoleMessage>, // based on settings in request you find the relevant messages

    state: ArchiyouStateData // contains state data like annotations, scenegraph etc
    meta?: ScriptMeta, // meta information on the script execution
    
    // All outputs in flat array with request path and data
    outputs?: Array<ScriptOutputData>

    /** Components only: the param definitions the component ended up with (stored + defined
     *  in code with $PARAMS.define). Its scope is gone after execution, so this is the only
     *  place they survive - see RunnerComponentImporter.info() */
    params?: Array<ScriptParamData>

    /** What the run needed and did not have, when it stopped on a module's
     *  ContentNeededError. The app fetches it (see request.content) and runs again. */
    needs?: AyContentNeeds

    /** The content the run read, as the modules report it — never the bytes. How
     *  the app got each item says whether one of the user's keys was involved. */
    used?: Array<RunnerContentUse>
}

/** One item of content a run read: AyContentItem without its bytes. */
export interface RunnerContentUse
{
    kind: AyContentKind
    id: string
    title?: string
    via: 'public' | 'key'
    keyName?: string
    /** The version of the content it read (AyContentItem.version): a cached result of the run
     *  holds for that version only. */
    version?: string
}

/** Basic structure and state of scope */
export interface RunnerScriptScope extends ProxyConstructor
{
    _scope:string // name of scope
    _main:boolean // is this the main scope
    _archiyou:ArchiyouModules // reference to modules
    [key:string]: any // dynamic scope properties (modeler, doc, calc, console, etc.)
    // for scope globals like docs, calc etc
    modeler:Modeler
    docs:Docs
    calc:Calc
}


/** Request results from executing a script */
export interface RunnerScriptExecutionRequest
{
    kernel?: ModelMode // which kernel to use for execution - this can be switched in script but initial kernel is set here;
    script:Script|ScriptData // script to execute
    component?:string // name of component if any
    params?:Record<string,any> // param values
    /** false: $component() may not run a component, only read what is known of it (parts(),
     *  summary(), presets(), lookup()): for a list or dashboard over many components. What is not
     *  known is null where a call can give that, else an error. Default true. */
    componentRuns?:boolean
    /** Values for the arguments of the script's pipelines ($pipeline().arg()), by pipeline name:
     *  { struct: { HOUSE_HEIGHT: 10000 } }. An argument left out has its default. */
    pipelineArgs?:Record<string, Record<string, PipelineArgPrimitive>>
    /** The environment of the run ($env): what its scripts know about the site and the building,
     *  by name: { 'site.country': 'NL', 'building.height': 9000 }. Components get it too. */
    env?:Record<string, EnvPrimitive>
    /** Scene paths of shapes the viewer reports as selected (click-selection).
     *  Single-element today (single-select). Read by Interactor.beginRun so
     *  shape.selected()/shape.onClick() can react. Identity is the scene path
     *  (SmartSceneNode.path()), not the shape UUID. */
    selection?:Array<string>
    preset?:string // TODO: preset - overrides param values
    variantId?:string // hash of param values for identifying unique requests - is filled in on submission
    mode?: 'main'|'component'
    /** Display unit system (metric/imperial) — how dimension text, readouts and mass are
     *  formatted for this run, documents excepted (see docUnitSystem). Unset follows the
     *  system of the model's units(). The editor sends the file-bar override, the
     *  configurator the end-user's choice. Presentation only; geometry stays in the
     *  script's model unit. */
    unitSystem?: 'metric'|'imperial'
    /** Display unit system for documents only: the editor's document tool shows a metric
     *  model's documents in imperial and vice versa. Unset, documents follow the system of the
     *  model's units() — not `unitSystem`, which is the display override for everything else.
     *  Presentation only. */
    docUnitSystem?: 'metric'|'imperial'
    /** The user's locale ('nl', 'nl-BE'): the configurator visitor's language, the editor user's.
     *  The language of the words make and the documents show and the number format of their
     *  tables (see i18n/output.ts); never the currency, never a name the script reads. A script
     *  cannot set it. Unset: everything as written. */
    locale?: string
    /** The script's own texts in that locale (keys `doc.*`, `text.*`), when they do not come with
     *  the script: by default they are its `published.translations` for the locale, made from its
     *  `published.texts`. */
    translations?: Record<string, string>
    /** The unit the script's numbers are in (modeler.units()), for a script authored in
     *  inches: `rect(48, 96)` is then a 4 by 8 foot sheet. Not a conversion — geometry keeps
     *  the numbers the script wrote; dimensions, doc scales and exports read them in this
     *  unit. Unlike `unitSystem`, which only decides how values are displayed. A script's own
     *  units() call still wins. Default: the modeler's own (mm). */
    modelUnits?: ModelUnits

    /** Execute the script statement-by-statement instead of as one block. A single
     *  failing statement then halts the run but keeps the model built so far (partial
     *  output), and per-statement timings are returned in result.statements. Opt-in:
     *  the editor sets it (user-toggleable), the server leaves it unset. */
    perStatement?: boolean

    /** Base URL of the Archiyou asset proxy (`${assetProxyUrl}/proxy?url=…`) used
     *  by `$import(...)` to fetch remote assets past browser CORS. The app fills it
     *  from SERVER_API_BASE_URL; empty string → root-relative `/proxy`. */
    assetProxyUrl?: string

    /** ABSOLUTE origin of the app serving the editor/configurator, e.g.
     *  'https://next.archiyou.com'. Only needed where the run has no origin of its
     *  own: a browser resolves a root-relative asset path ('/img/logo.png' — the
     *  default titleblock logo) against location.origin, but a node-side run has no
     *  location at all, and would otherwise drop the image. The server fills it from
     *  FRONTEND_URL. Ignored in the browser, where the real origin wins. */
    appBaseUrl?: string

    /** Local scripts the runner can resolve as components when the parent
     *  script references them via $component('./name'). Sent as ScriptData
     *  (structured-clone-safe over the worker boundary) — the worker shim
     *  hydrates these into Script instances and calls
     *  runner.linkComponentScripts(...) before execute. */
    componentScripts?: Array<ScriptData>;

    /** Optional script modules available to this run, as served by `GET /modules`
     *  (see modules/README.md). Each entry carries `entitled`, so the LOCKED ones
     *  must be included too: a script referencing a module the user lacks then
     *  fails with "not available on your account" instead of the
     *  "undefined is not a function" it would get if the name were simply absent.
     *  Plain data, so it survives the structured clone to the worker. */
    modules?: Array<AyModuleCatalogEntry>

    /** Base URL of the Archiyou backend for module bundle fetches and
     *  server-module calls. Filled by the app from SERVER_API_BASE_URL like
     *  assetProxyUrl; empty string → root-relative. */
    moduleApiUrl?: string

    /** Bearer token of the signed-in user. Module bundles and server-module calls
     *  are entitlement-gated, and this request otherwise carries no identity at
     *  all. Only ever set by the app for the user's own run — it is not read from
     *  or written to a script. */
    authToken?: string

    /** The published script this run is of, as `user/scriptAndVersion` — a configurator.
     *  Gated module bundles are then served on the script author's entitlement, since the
     *  visitor may be signed out (see ModuleRegistryOptions.publishedScript). */
    publishedScript?: string

    /** Content the app fetched for this run, keyed by contentKey(kind, id) — what
     *  modules read synchronously (cloudcalc's sheets). Handed to modules through
     *  warm(), never to the script. Bytes only: how they were fetched (anonymously,
     *  or with one of the user's keys) is a name at most, never a credential. */
    content?: Record<string, AyContentItem>

    /** Base URL of the Archiyou backend used to resolve `$component('./name')`
     *  when nothing was linked in via componentScripts — the case for a published
     *  configurator, where the visitor has no copy of the author's workspace.
     *  The name is then looked up in the SHARED library of the script's own
     *  author: `${componentLibraryUrl}/scripts/shared/${author}/${name}`.
     *  Filled by the app from SERVER_API_BASE_URL; empty string → root-relative.
     *  Linked scripts always win, so the editor keeps resolving locally (and
     *  offline) against the author's unsaved working copies. */
    componentLibraryUrl?: string

    // What to calculate and output
    outputs?: Array<string> // requested output paths
    cache?:boolean // enable caching. Default is true
    messages?:Array<ConsoleMessageType>; // output messages of given types
    forceFileResponse?:boolean // if true, force response as file download (either single file or multiple files in zip)

    _onDone?: ((result:RunnerScriptExecutionResult) => any) // internal callback
}   


//// COMPONENTS ////


/** Results of component execution 
 *  This is a flattened version of RunnerScriptExecutionResult for direct use in execution scope
 *  Any output is in internal format
 *   - models -> Obj (which contains Shapes)
 *   - metrics -> Record<string,Metric>
 *   - tables -> CalcTable (or CalcDb?)
 *   - docs -> Doc
 *   
*/
export type ImportComponentOutput = any // TODO: Obj|Record<string,Metric>|Calc|Doc|null
export interface ImportComponentResultPipeline {
    model?: any, // TODO. Used to be Obj
    metrics?: any, // Record<string,Metric>|null,
    tables?: any, // CalcDb|null,
    docs?: any // Doc|null
}
/** Result with multiple pipelines */
export type ImportComponentResultPipelines = Record<string, ImportComponentResultPipeline>
/** Combined type: direct output, per pipeline or multiple pipelines */
export type ImportComponentResult = ImportComponentOutput|ImportComponentResultPipeline|ImportComponentResultPipelines