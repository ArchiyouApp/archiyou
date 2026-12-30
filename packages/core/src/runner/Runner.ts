/**
 *  Archiyou Runner.ts
 * 
 *  Easily execute Archiyou scripts in different contexts. 
 *  Currently support execution in main thread, and workers (use RunnerWorker) 
 * 
 *  WARNING: a Runner maintains seperate states (for example seperate for component) but execution is not sandboxed. 
 *   
 *  For requesting results we use output paths in RunnerExecutionRequest.outputs:
 *  
 *  For example: 
*/
 //      - default/models/glb: get the default model in GLB format with default options
 //      - default/models/dxf?2d: get the default model in DXF format with 2D options
 //      - default/docs/*/pdf // get all documents in PDF format
 //      - sketch/tables/*/*  // execute sketch pipeline and get all tables in all formats
 //      - [WIP] */*/*/* // execute all pipelines, all entities and all formats (for example for cache purposes)
 //


import type { ArchiyouModules, ArchiyouStateData } from '../types'; // general types

import { ScriptOutputData,
    ExecutionRequestOutputFormatGLTFOptions } from '../execution/types'; // types for execution outputs and formats

// Runner
import type { RunnerActiveScope,
    RunnerScriptExecutionRequest,
    RunnerScriptExecutionResult,
    RunnerScriptScope,
    RunnerContentUse } from './types'; // Runner types


import { RunnerComponentImporter } from './RunnerComponentImporter'; // helper for importing components in scope
import { ScriptExitSignal, isScriptExitSignal, SCRIPT_EXIT_WARNING } from './ScriptExit';
import { extractTopLevelComponentCalls, extractFirstArg, parseAuthoredComponentRef, parseVersionedLocalComponentRef, DEV_COMPONENT_VERSION, MAX_COMPONENT_DEPTH, type ComponentCall } from './componentRefs'; // $component() reference parsing (shared with the editor)
import { Importer as AssetImporter } from '../importer/Importer'; // $import: fetch+parse remote assets
import type { AssetPayload } from '../importer/Importer';


// Execution
import { Script } from '../Script'; // Script class for handling script data and params
import { ScriptParam, searchLoadUrl, toSearchValue } from '../execution/ScriptParam'; 
import { ScriptOutputManager } from '../execution/ScriptOutputManager'; 
import type { ScriptOutputFormat, ScriptOutputFormatModel, ScriptStatement, ScriptStatementResult, ScriptParamData, ScriptData, ScriptMeta, PipelineDesignInputs } from '../execution/types'; // Script output format types
import { designTableError, type DesignTableData } from '../execution/DesignTable';
import { CodeParser } from '../execution/CodeParser'; // helper for parsing code into ScriptStatements and pipelines
import { ScriptSyntaxError, findSyntaxError } from '../execution/syntaxError'; // where a syntax error is, and what is wrong
import { Pipeline } from '../execution/Pipeline'; // Pipeline class
import { Env } from '../execution/Env'; // the environment of a run ($env)
import { ScriptOutputPath } from '../execution/ScriptOutputPath';
import { isModuleOutputFormat } from '../execution/typeguards';

import { roundTo, hash, toRad, toDeg } from '../utils';
import { OutputTranslator } from '../i18n/output';
import { baseLocale } from '../i18n/locales';
import type { ConsoleMessageType } from '../console/types';
import type { DocData } from '../docs/types';
import { Db } from '../calc/Db';

// Archiyou modules
import { Console, NATIVE_CONSOLE } from '../console/Console';
import { Modeler, loadIFCModule } from '../modeler/Modeler';
import type { ModelMode } from '../modeler/types';
import { isAnyShape } from '../modeler/types';
import { Annotator } from '../annotator/Annotator';
import { Interactor } from '../interaction/Interactor';
import { Calc } from '../calc/Calc';
import { Docs } from '../docs/Docs';
import { MaterialManager } from '../materials/MaterialManager';
import { ModuleRegistry } from '../modules/ModuleRegistry'; // optional, entitlement-gated script modules
import { contentNeedsOf } from '../modules/sdkTypes';

// Settings
import { MODELER_METHODS_INTO_GLOBAL, SCRIPT_OUTPUT_GLTF_OPTIONS_DEFAULT, outputsNeedRecipes } from '../constants'; 
import { scopeOptionsOf } from '../exporters/exportScope';
import { Animator } from '../animator/Animator';
import { Styler } from '../docs/styler/Styler';
import { ParamManager } from '../execution/ParamManager';
import { loadBinPackerModule, loadPack3dModule, type Make } from '../make/Make';
import type { PublishedPreset } from '../make/parts/component';
import type { Handle } from '../interaction/Handle';
import type { ShapeCollection } from '@archiyou/meshup';
import type { Table } from '../calc/Table';
import * as meshup from '@archiyou/meshup';
import { anchorPlaces, anchorsInfo, type Anchor, type AnchorOptions } from '../modeler/anchors';

/**
 * What a script can use besides the modeling functions (`box()`, `sketch()`, …, see
 * MODELER_METHODS_INTO_GLOBAL): the modules, the `$` functions and the helpers.
 *
 * Documentation only. The Runner builds the real scope in _addModulesToScopeState(),
 * _addLoggingToScopeState() and _addMetaMethodsToScopeState(); this interface is what
 * the editor's API reference (scripts/generate-api.ts) reads to describe them. Keep
 * the two in step when adding a global.
 */
export interface ScriptGlobals
{
    //// MODULES ////

    /** Drawings and documents: pages with views of the model, text, tables and images.
     *
     *  @example
     *  b = box(100, 60, 40)
     *  doc.create('drawing')
     *     .page('front')
     *     .view('front')
     *     .text('A box')
     */
    doc: Docs;
    /** Same as `doc` */
    docs: Docs;
    /** Tables and metrics: numbers and lists that come out of the model, shown in the
     *  Data and Metrics tools and available to configurators.
     *
     *  @example
     *  b = box(100, 60, 40)
     *  calc.metric('Volume', Math.round(b.volume()), { unit: 'mm3' })
     */
    calc: Calc;
    /** Ready-made building parts: walls, floors, frames and part lists. */
    make: Make;
    /** How drawings look: line weights, colours, dashes and fills by class, in millimeters on
     *  paper. A drawing writes what a line is (`cut`, `hidden`, `outline`) and what its shape
     *  is (`addClass('wall')`, a material) as classes; these rules draw them.
     *
     *  @example
     *  stud = box(38, 184, 2400).addClass('timber')
     *  styler.set('cut', { weight: 0.5 })
     *  styler.set('cut.timber', { fill: '#e8d9b5' })
     *  styler.set('hidden', { visible: false })
     */
    styler: Styler;
    /** Materials to assign to shapes, with their colour, weight and carbon. */
    materials: MaterialManager;
    /** The parameters of the script. `$PARAMS.define()` adds one; every parameter is
     *  also available as its own global, like `$WIDTH`.
     *
     *  @example
     *  $PARAMS.define('WIDTH', 'number', { default: 100, minimum: 50, maximum: 200 })
     *  box($WIDTH, 50, 20)
     */
    $PARAMS: ParamManager;
    /** The environment: what scripts know about where the model stands and what it is part of,
     *  like the country and the height of the building. The script on top gives it once and
     *  every component under it reads it. A known name has a value to assume when nobody gave one.
     *
     *  @example
     *  $env.set({ 'site.country': 'NL', 'building.height': 9000 })
     *  print($env.get('building.depth'))     // 12000, assumed: $env.given('building.depth') is false
     */
    $env: Env;

    //// $ FUNCTIONS ////

    /** Use another script as a component. Returns an importer: set its parameters with
     *  `.params()` and get the shapes with `.get()`. Without a name it lists the scripts
     *  you can use.
     *
     *  @param name The script: `'./name'` for one of your own, `'@author/name:version'` for a published one
     *  @param params Parameter values for the component, same as `.params()`
     */
    $component(name?: string, params?: Record<string, any>): RunnerComponentImporter;
    /** Add a pipeline: a named step that runs after the model, like making the drawings of it.
     *  What it returns is its output, kept apart from the model: `return { iso, front }` gives
     *  the layers 'iso' and 'front'. It reads the model and your variables; the variables and
     *  shapes it makes stay with it.
     *
     *  It runs when its output is asked for:
     *  - in the editor: pick it in the chip next to the run button, and the viewer shows only
     *    its output (*Model* goes back); *Export to…* then exports it, as DXF for instance
     *  - while you write it: `.show()` puts what it makes in the model too
     *  - in a document: `doc.pipeline('name')`, then `.view('iso').shapes('iso')`
     *  - from the command line: `archiyou run script.js --pipeline name:dxf,svg`
     *
     *  What it needs and the model does not, it declares with `.arg()`, see Pipeline.arg().
     *
     *  Change a shape of the model only on a copy (`b.copy().move(100)`): the pipeline would
     *  move the model's own shape.
     *
     *  @param name Name of the pipeline, referred to by docs and outputs ('drawings/model/dxf')
     *  @param fn The function to run. Return the shapes to output: `return { iso, front }`
     *
     *  @example
     *  $pipeline('drawings', function()
     *  {
     *      iso = all().iso();
     *      front = all().elevation('front').autoDim();
     *      return { iso, front };
     *  })
     *  docs.create('spec').pipeline('drawings').page('main').view('iso').shapes('iso')
     */
    $pipeline(name: string, fn: (mainScope?: any) => any): Pipeline;
    /** Declare a script module (an optional extension installed on the server) and get it.
     *  A standard module (cloudcalc) needs no declaration: use its global directly.
     *
     *  @param name Name of the module, e.g. `'cloudcalc'`
     */
    $module(name: string): any;
    /** Make a handle: a point in the viewer that users drag to change a parameter.
     *  Place it with `.start(target)` or `.at(target)`. */
    $handle(): Handle;
    /** Name a place this script's model is put by when another script uses it as a component:
     *  `$component('screw').model().place(beam.select('F||top'))`.
     *
     *  An anchor is a point with up to two directions. Its `axis` is the way it points, out of the
     *  part at what it is put on, as the normal of a face does: the entry of a screw points into
     *  the wood. Its `turn` is a second direction, for what is not round: a bracket has one, a
     *  screw does not. The first anchor is the one place() goes by, unless another says `default`.
     *
     *  Taken from a shape it follows the params. It is where the shape is now: name anchors after
     *  the model is in its place. To name a place on one shape or collection: `beam.anchor(...)`.
     *
     *  @param name    Any name but the words of align() (left, top, center, ...)
     *  @param what    A point, or a shape: its face says the axis too
     *  @param where   Of a shape: the place on it, as in align() ('top', 'bottomleft')
     *  @param options `axis` and `turn` as 'x', '-z', 'down' or a vector; `default`
     *
     *  @example
     *  shaft = cylinder(3, 80)
     *  $anchor('entry', shaft, 'top', { axis: '-z' })
     *  $anchor('tip', shaft, 'bottom', { axis: '-z' })
     */
    $anchor(name: string, what?: any, where?: string | Array<number> | AnchorOptions, options?: AnchorOptions): Anchor;
    /** Import a file from the web (SVG, GeoJSON, DXF, STL, OBJ, glTF, AMF, 3MF) as shapes.
     *  The address must be written out as text, not computed.
     *
     *  @param url Web address of the file
     *  @param opts Import options, such as scaling and centring
     */
    $import(url: string, opts?: Record<string, any>): ShapeCollection;
    /** Read records: what signed-in visitors of a configurator published with its "Publish"
     *  button (a fulfillment of the type Record), as a Table with one row per record.
     *
     *  Each row has who published it (`owner`), what it is about (`key`), when (`created`), with
     *  which script version (`version`), who may read it (`visibility`), the param values they
     *  set in a column each, and `tables`: the tables the script made of them, by name, as rows.
     *
     *  The path narrows it: `'<author>/<dataset>'` gives every record you may read,
     *  `'<author>/<dataset>/<owner>'` that owner's, and `'<author>/<dataset>/<owner>/<key>'`
     *  their record for one key. Write the path out as text: it is fetched before the run.
     *
     *      builders = $records('archiyou/builders')            // every builder who published, one row each
     *      vera = $records('archiyou/builders/vera')           // only Vera's
     *      print(vera.toData()[0].tables.settings)             // her table 'settings', as rows
     *      house.by('group').offer(make.pricing(vera))         // her prices over the make database's
     *
     *  @param path `'archiyou/builders'`, `'archiyou/builders/vera'`
     */
    $records(path: string): Table;

    //// HELPERS ////

    /** Print values to the console, like `console.log()`. Objects are printed as data.
     *
     *  @example
     *  b = box(100, 60, 40)
     *  print('volume', b.volume())
     */
    print(...values: any[]): void;
    /** Log a message to the console at info level */
    log(...values: any[]): void;
    /** Stop the script here, for instance to look at the model built so far.
     *  The shapes made before it are still shown.
     *
     *  @param message Shown with the warning in the console
     */
    exit(message?: string): never;
}

/** How many component execution results the Runner memoises before evicting the
 *  least-recently-used one. Every entry pins that run's Shapes in memory, so this is a
 *  ceiling on growth over a long editor session rather than a performance knob. A process
 *  that serves many runs keeps fewer: see Runner.maxComponentResults. */
const MAX_COMPONENT_RESULT_CACHE = 64;
/** Runs of one execute() that may end in loading what the run asked for and running again */
const MAX_RUNS_TO_LOAD = 4;

/** JSON with object keys sorted at every level, so two param objects that differ only in
 *  key order hash the same. Plain JSON.stringify would make { w:1, h:2 } and { h:2, w:1 }
 *  two separate cache entries - and a script that builds params dynamically hits that. */
function stableStringify(v:any):string
{
    if(v === null || typeof v !== 'object'){ return JSON.stringify(v) ?? 'null'; }
    if(Array.isArray(v)){ return `[${v.map(stableStringify).join(',')}]`; }
    const keys = Object.keys(v).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

export class Runner
{
    private _modeler:Modeler;
    private _config: Record<string,any> = {} // environment variables for worker
    private _localScopes: Record<string, any> = {}; // TODO: more specific typing for Proxy
    private _activeScope: RunnerActiveScope; // scope in given context (local or worker) and name
    private _activeExecRequest: RunnerScriptExecutionRequest;
    /** src/modeler/Recipe.ts, loaded the first time a run requests a format that reads recipes */
    private _recipe: typeof import('../modeler/Recipe') | null = null;

    /** Persistent Interactor instance — survives across runs so the internal HandleRegistry
     *  can track which handles have been emitted to the viewer. Re-linked each run. */
    private _interactor: Interactor = new Interactor();

    private _linkedComponentScripts: Array<Script> = [];
    private _componentScripts: Record<string, Script> = {}; // prefetched component scripts by name=url=path
    /** Where to look up a component that nothing linked in — the shared library. Set per
     *  run from the request (componentLibraryUrl, and the script's author for bare names).
     *  Without an author only `@author/name` references can use it. */
    private _componentLibrary: { url: string; author?: string; authToken?: string; fileId?: string } | null = null;
    /** In-flight/settled shared-library lookups by local component name. A script that
     *  uses the same component four times (and the double prefetch on execute) must not
     *  cause four fetches — and a miss must be remembered as a miss. */
    private _sharedComponentFetches: Record<string, Promise<Script|null>> = {};
    /** What authored components published per preset ($component('@a/n').preset(p).parts()), by
     *  the reference the script gives: fetched when a run asks for it (_loadMissedPublishedParts()),
     *  for the version it is */
    private _publishedParts: Record<string, Array<PublishedPreset>|null> = {};
    /** The components of this run whose published data it asked for and was not in hand yet */
    private _missedPublishedParts: Set<string> = new Set();
    /** Every reference to a component in this run's script and in its components */
    private _componentRefs: Set<string> = new Set();
    private _designTables: Record<string, Array<DesignTableData>> = {}; // per component, see setDesignTables()
    /** Which version each of those is of ('archiyou/timberwall:0.31'): fetched again when it changes */
    private _publishedPartsOf: Record<string, string> = {};
    /** Same memo for the rename fallback (_getRenamedComponentScript), keyed by old name.
     *  Holds the server's ScriptData rather than a Script: linked scripts are re-linked
     *  every run, so the matching working copy is looked up again each time. Cleared per run:
     *  it resolves own scripts to their latest stored version, which changes between runs. */
    private _renamedComponentFetches: Record<string, Promise<ScriptData|null>> = {};
    /** Other authors' components readable from the shared library (`@author/name`), for
     *  $component().list(). Fetched before a run that lists them, see _prefetchComponentScripts. */
    private _sharedComponentNames: Array<string> = [];
    /** The chain of components currently being executed, innermost last, by reference.
     *  A component already on it would recurse forever, so it is refused with the chain
     *  in the message. Also caps how deep nesting may go. Unwound in the finally of
     *  _executeComponentScript, so a throwing component cannot leave it dirty. */
    private _componentExecStack: Array<string> = [];
    /** Makes every component activation's scope name unique. Two activations of the SAME
     *  reference can be live at once (a cycle, before the guard above trips), and they
     *  would otherwise share -- and then delete -- one entry in _localScopes. */
    private _componentScopeSeq = 0;
    /** Memoised component EXECUTION results, keyed by _componentResultCacheKey(): a component
     *  used twenty times in a facade would otherwise run its script twenty times. Insertion
     *  ordered and capped, so it doubles as an LRU (see addComponentResultToCache).
     *
     *  Deliberately NOT cleared per run - the key includes the component's own code, so an
     *  edit in the editor invalidates by itself, and a configurator changing one param keeps
     *  the hits for every component that param does not reach. Bypass per call with
     *  $component(..).noCache(), or wipe it with clearComponentResultCache(). */
    private _componentResults: Map<string, RunnerScriptExecutionResult> = new Map();
    /** How many of them to keep. Garbage collection goes through all that is kept, time and
     *  again during a run, so more than a run or two needs makes every run slower. */
    maxComponentResults:number = MAX_COMPONENT_RESULT_CACHE;
    /** Whether a run came before: see _freeKernelMemory() */
    private _hasExecuted:boolean = false;
    private _importAssets: Record<string, AssetPayload> = {}; // prefetched $import() assets by url (raw bytes)
    /** The data of 'search' params (what `load` gives for a picked id), by URL. Kept between
     *  runs like _importAssets, so picking an address again or changing another param loads
     *  nothing; insertion ordered and capped (SEARCH_DATA_MAX), the oldest dropped first */
    private _searchData: Map<string, AssetPayload> = new Map();
    static SEARCH_DATA_MAX = 32;
    /** Optional script modules (see src/modules/). Persistent like _interactor:
     *  it caches loaded module instances so editor re-runs don't re-fetch a
     *  bundle. Empty and inert unless the request carries a module catalog. */
    private _moduleRegistry: ModuleRegistry = new ModuleRegistry();


    //// SETTINGS ////
    LOGGING_DEBUG: boolean = false; // directly log into local console, not that of Archiyo

    //// DEFAULTS ////
    
    DEFAULT_OUTPUTS = ['default/model/glb'];

    /** Loading Archiyou library with WASM module */
    async load():Promise<this>  
    {
        this._modeler = new Modeler('mesh'); // mesh is default
        await this._modeler.load(); // load WASM module in Modeler (and all dependencies)
        return this;
    }

    /** If Modeler primary kernel is loaded */
    loaded():boolean
    {
        return this?._modeler?.loaded() || false;
    }

    //// EXECUTION SCOPES ////

   /** Set Execution Scope 
     *  Depending on the execution context we set up a scope in which the script will run 
     *  
     *  NOTES: big errors like 'var Module=typeof Module!='undefined'?Module:{}....' are ofter thrown when any problem arrises
     * 
     * */
    createScope(name:string='default'):this
    {
        // Capture the scope we are nesting inside before buildLocalExecScopeState() swaps
        // globalThis.console for the new scope's Console.
        const parentScope = (name !== 'default') ? this._localScopes[this._activeScope?.name] : undefined;

        const state = this.buildLocalExecScopeState();
        state._scope = name; // set name of the scope inside scope
        state._main = (name === 'default'); // is this the main scope

        // Fallback only: _addModulesToScopeState() already points this at the scope's own
        // Console. Kept so a scope built without that step still has a usable console.
        state.console ??= console;

        state._archiyou.console.setParent(parentScope?._archiyou?.console);

        state._pipelines = new Map(); // pipelines of this scope, see pipeline()
        // A module adds its pipelines to the scope of the script that declared it (sdkTypes AyArchiyou.pipeline)
        state._archiyou.pipeline = (name:string, fn:(mainScope?:any) => any) => this.pipeline(name, fn, state as RunnerScriptScope);
        // While a pipeline runs, the variables it assigns go here instead of on the scope, and are
        // read from here first. Set by Pipeline.run(); see the proxy below
        state._overlay = null;

        /*
                Proxy is used to isolate scope changes
                and allow settings variables without var/let/const

                Some important notes about the Proxy handler:
                 - Inline functions can behave counter intuitive 
                     when using (parent) variables earlier in the script
                    The values of these variables are 'locked in' at the time of function creation.
                    This is called lexical closure. This results in pipelines that have 
                    'previous' parameters/results
                    
                    ==> Avoid inline functions that use variables from outside the function scope!
                    So for pipelines and re-usable functions, always use explicit arguments instead.
                    Pipeline::do() warns when a pipeline function doesn't take mainScope.

                    pipelineFunc = (mainScope) => { mainScope.someShapeVar.move() ... }
                    otherFunc = (arg1, arg2) => { arg1.doSomething() ... }

                    Arrow functions are preferred to normal functions, because they keep the 'this' reference
                        to the Proxy scope object

        */

        /*  The Proxy MUST wrap `state` itself, never a copy of it.

            This used to be `new Proxy({ ...BASIC_SCOPE, ...state }, ...)`, which made the
            scope a shallow *snapshot* of the state taken at build time. Everything assigned
            to the scope afterwards — most importantly `scope.$PARAMS` and `scope._paramManager`
            in _executionStartRunInScope(), plus every variable the user's script declares —
            landed only on that copy. Meanwhile the in-scope helpers built by
            buildLocalExecScopeState() ($import, $module, print, …) close over `state`, so
            they could never see any of it: `state.$PARAMS` was permanently undefined.

            That was silent rather than loud: anything reading $PARAMS through a closure — the
            optimizer module does, via getActiveScope() — saw an empty param set and reported
            "nothing to optimize" on a script that plainly had params. Sharing one object means
            a closure over `state` and a read through the scope always agree.
        */
        // Indexed as a loose bag inside the traps: a scope holds whatever the user's script
        // declares, and Proxy keys are `string | symbol`. `scope` stays RunnerScriptScope-typed
        // below — this cast only widens the target for the trap bodies.
        const scope = new Proxy(state as Record<string|symbol, any>,
        {
            has: () => true, // Allows access to any variable (avoids ReferenceError) - this enabled users to omit var/let/const
            // Retrieves values from scope - or from the overlay of the pipeline that is running
            get: (target, key) => (target._overlay && typeof key === 'string' && key in target._overlay)
                                    ? target._overlay[key]
                                    : target[key],
            set: (target, key, value) =>
            {
                // Auto-name shapes/collections after the variable they are assigned to.
                // e.g. `myTopBox = box(10,10,10)` behaves like `.name('myTopBox')`.
                // Only names when still unnamed, so explicit .name(...) and earlier
                // names always win. Skip internal scope fields (_scope, _archiyou, …).
                if (typeof key === 'string' && !key.startsWith('_'))
                {
                    try {
                        if (isAnyShape(value) && (!(value as any).name() || (value as any)._nameInherited === true))
                        {
                            // Unnamed shapes are named after their variable; so are
                            // fresh copies, which inherit the source's name — e.g.
                            // `rafterRight = rafterLeft.copy()` becomes 'rafterRight'.
                            // (name() clears _nameInherited, so explicit names and
                            // plain re-assignment `second = first` keep the first name.)
                            (value as any).name(key);
                        }
                        else if ((value as any)?.isShapeCollection?.() === true && (value as any)._name === 'collection')
                        {
                            (value as any).name(key);
                        }
                        else if ((value as any)?.isPartManager === true && (value as any).name() === null)
                        {
                            // parts are grouped by the names of the part managers they came through
                            // (make.parts(southWall, northWall)): `southWall = make.parts(...)`
                            (value as any).name(key);
                        }
                    } catch { /* never let naming break assignment */ }
                }

                // A running pipeline keeps the variables it assigns to itself (see Pipeline.ts)
                if (target._overlay && typeof key === 'string' && !key.startsWith('_'))
                {
                    target._overlay[key] = value;
                    return true;
                }

                // Plain rebinding. NEVER Object.assign onto the value already under `key`:
                // re-assigning a variable to a shape of a DIFFERENT class (the common
                // `beam = beam.extrude(10)`, Polygon → Mesh) would then smear the new
                // shape's own fields onto the old instance and keep the old prototype —
                // leaving an object that reports type 'Mesh' but still runs Polygon's
                // methods, which fails much later with a confusing error.
                target[key] = value;
                return true;
            }
        });
        //scope._archiyou.scope = scope; // Set a property directly within the Proxy
        // TODO: can't we use the scope._archiyou.getScope() method for this instead of setting it directly in the Proxy? This would be cleaner, but we need to make sure the reference is correct and available in all modules (for example in pipelines)
        this._localScopes[name] = scope; 
        this._activeScope = { name: name };
        

        return this;
    }
    
    /** Build start Archiyou state for a execution scope
     *  Each scope uses its own instances of Archiyou modules 
     */
    buildLocalExecScopeState():RunnerScriptScope
    {
        const scopeState = {} as RunnerScriptScope; 

        // Archiyou base modules like brep, doc, calc, make etc
        Object.assign(scopeState, { _archiyou: this.initLocalArchiyou()});

        // Add basic globals (like Math)
        this._addGlobalsToScopeState(scopeState);

        // Add Archiyou modules as globals in execution scope state object
        this._addModulesToScopeState(scopeState);
        // Modeling basics into state
        this._addModelingMethodsToScopeState(scopeState)
        // Special scope methods, for example importing components
        this._addMetaMethodsToScopeState(scopeState);


        return scopeState;
    }

    /** Initiate all Archiyou modules and return a state object
     *  that is plugged into a local execution scope
     */
    initLocalArchiyou():ArchiyouModules
    {
        // create all Archiyou modules
        const scopeModeler = new Modeler();
        if (this._modeler?.loaded()) scopeModeler.inheritKernels(this._modeler);

        const archiyou = {
            console: new Console((this.LOGGING_DEBUG) ? console : this), // put Archiyou console in debug mode if needed
            modeler: scopeModeler,
            annotator: new Annotator(),
            interactor: this._interactor, // reuse persistent instance so HandleRegistry survives runs
            calc: new Calc(),
            // No explicit settings: Docs.getAssetProxyUrl() reads the asset proxy off the
            // request being executed (set below via setArchiyou → runner back-reference).
            docs: new Docs(),
            materials: new MaterialManager(),
            runner: this,
            // Shared across scopes, not rebuilt per run: it caches loaded module
            // instances, which may hold expensive resources. Per-run cleanup is
            // the module's own reset(), called from linkToArchiyou().
            modules: this._moduleRegistry,
            // The mesh kernel's namespace (Mesh, Curve, …), for modules that build or query
            // meshes themselves, e.g. energy's ray casts.
            meshup,
        } as ArchiyouModules

        archiyou.modeler.setArchiyou(archiyou);
        archiyou.docs.setArchiyou(archiyou);
        archiyou.calc.setArchiyou(archiyou);
        archiyou.materials.setArchiyou(archiyou);
        archiyou?.annotator?.setArchiyou(archiyou); // doesnt have it yet
        archiyou?.interactor?.setArchiyou(archiyou); // re-link fresh modules to persistent interactor

        return archiyou;
    }

    /** Our scopes are very limited. We need to make sure basic globals are availble */
    _addGlobalsToScopeState(state:Record<string,any>):Record<string,any>
    {
        // Add basic globals to the state
        Object.assign(state,
            {
                Math: Math,
                JSON: JSON, // for debugging
                Array: Array,
                Object: Object,
                Set: Set,
                Map: Map,
                // Primitive constructors/parsers: scripts need these to convert values,
                // most commonly an options param (always a string) used as a number
                Number: Number,
                String: String,
                Boolean: Boolean,
                parseInt: parseInt,
                parseFloat: parseFloat,
                isNaN: isNaN,
                isFinite: isFinite,
                // Numbers too: a name that is not in the scope is undefined, not an error
                Infinity: Infinity,
                NaN: NaN,
                // Errors, so a script can throw something meaningful
                Error: Error,
                roundTo: roundTo,
                toRad: toRad,
                toDeg: toDeg,
            }
        );

        return state;
    }

    /** Add Archiyou modules as globals in execution scope state object */
    _addModulesToScopeState(state:Record<string,any>):Record<string,any>
    {
        if(!state._archiyou)
        { 
            throw new Error(`Runner:: _addModulesToScopeState(): Archiyou modules not found in state object`); 
        }

        Object.assign(state,
        {
            console: state._archiyou.console,
            modeler: state._archiyou.modeler,
            docs: state._archiyou.docs,
            doc: state._archiyou.docs, // alias - backwards compatibility
            calc: state._archiyou.calc,
            annotator: state._archiyou.annotator, // dimension/label settings live here (DIMENSION_TEXT_SIZE_MM, ...)
            materials: state._archiyou.materials,
            make: state._archiyou.modeler.make, // Make lives on Modeler, not directly on ArchiyouModules
            interactor: state._archiyou.interactor,
        });

        /*  The animator is made on first use. A getter rather than a value: the script runs
            `with (scope)` through the scope Proxy, which reads `state.animator` only when the
            script names it — so a script that never animates creates nothing and runs nothing
            for it. Assigning to `animator` in a script just replaces the global, as for any
            other name. */
        Object.defineProperty(state, 'animator', {
            configurable: true,
            enumerable: false,
            get: () => (state._archiyou.animator ??= new Animator(state._archiyou)),
            set: (value) => Object.defineProperty(state, 'animator', { value, writable: true, configurable: true, enumerable: true }),
        });

        // The rules drawings are drawn by, made on first use like the animator: a script that never
        // names `styler` draws by the default rules (see docs/styler/Styler.ts)
        Object.defineProperty(state, 'styler', {
            configurable: true,
            enumerable: false,
            get: () => (state._archiyou.styler ??= new Styler()),
            set: (value) => Object.defineProperty(state, 'styler', { value, writable: true, configurable: true, enumerable: true }),
        });

        // Optional, separately-distributed script modules (see src/modules/).
        // Resolved earlier by _prepareModules() during execute(), because loading
        // a bundle is async and this is not. Nothing is added when the run has no
        // entitled modules, which is the case for every default build.
        this._addScriptModulesToScopeState(state);

        // setup logging
        this._addLoggingToScopeState(state);

        return state; // update remains the same
    }

    /** Bind resolved script modules into the scope and hand each the engine
     *  back-reference, the same way initLocalArchiyou() wires the built-ins. */
    _addScriptModulesToScopeState(state:Record<string,any>):Record<string,any>
    {
        const globals = this._moduleRegistry.globals();
        const names = Object.keys(globals);
        if(names.length === 0) return state;

        Object.assign(state, globals);
        // The read side of recipes, for modules that declare `recipes` (see _syncRecipeRecording)
        if(this._recipe) state._archiyou.recipes = this._recipe.recipeApi;
        this._moduleRegistry.linkToArchiyou(state._archiyou);

        return state;
    }

    _addLoggingToScopeState(state:Record<string,any>):Record<string,any>
    {
        // Overwrite global console methods with Archiyou console
        // That console still has a reference for global console for debugging

        globalThis.console = state.console;

        // like console.log(): any value, any number of arguments - Objects are printed
        // as data ({ width: 10, height: 100 }), not as '[object Object]'
        state.print = (...messages:Array<any>) => state.console.user(...messages);
        state.log = (...messages:Array<any>) => state.console.info(...messages);

        // exit(): stop the run here on purpose (debugging). Thrown as a signal the
        // Runner recognises: the model built so far is still collected, only a
        // warning is logged - see ScriptExit.ts
        state.exit = (message?:string) =>
        {
            state.console.warn(message ? `${SCRIPT_EXIT_WARNING}: ${message}` : SCRIPT_EXIT_WARNING);
            throw new ScriptExitSignal(message);
        }
        
        return state;
    }

    /** Make general modeling methods from Modeler available in scope state object  */
    _addModelingMethodsToScopeState(state:Record<string,any>):Record<string,any>
    {
        // TODO: can we do TS typing of state that knows what we add here?
        

        // Some shortcuts to important methods on Modeler
        // TODO: could we do this inside Modeler, registering them for inclusion here?
        MODELER_METHODS_INTO_GLOBAL.forEach(methodName => 
        {
            const method = state.modeler[methodName];
            if (!method){ console.warn(`Runner::_addModelingMethodsToScopeState: Could not find "${methodName}" in Modeler class. Check config: MODELER_METHODS_INTO_GLOBAL`);}
            else {
                // avoid overwriting
                if (!state[methodName])
                {
                    state[methodName] = method.bind(state.modeler);
                }
                state[methodName.toLowerCase()] = method.bind(state.modeler);
            }
        })

        return state;
    }

    /** Add specific meta methods */
    _addMetaMethodsToScopeState(state:Record<string,any>)
    {
        // Import component
        state.$component = (name?:string, params?: Record<string, any>) =>
        {
            const componentImporter = new RunnerComponentImporter(this, this.getActiveScope(), name);
            // No name: show what can be used, so $component() alone is a lookup
            if (!name) componentImporter.list();
            if (params && typeof params === 'object') componentImporter.params(params);
            // Don't execute yet, wait for componentImporter.get()
            return componentImporter;
        }

        // Pipelines are registered on the scope (see pipeline())
        state.$pipeline = (name:string, func: (mainScope?:any) => any) => this.pipeline(name, func, this.getActiveScope());

        // Declare a script module (see modules/README.md). Returns the module, so
        // both forms work:
        //
        //     $module('fem')                        // declare; use the global
        //     fem = $module('fem')                  // declare and alias
        //
        // A STANDARD module (manifest `standard`, e.g. cloudcalc) needs none of
        // this: the registry's pre-scan declares it for a run that uses it.
        //
        // Synchronous, like $import: the module was resolved by _prepareModules()
        // before the run. Throws HERE if it is unavailable, which is the point —
        // the script stops at its declaration rather than partway through
        // building a model it cannot finish.
        //
        // NOTE: deliberately not folded into $import(), which means "fetch a
        // remote asset by URL". One name for two unrelated jobs would make every
        // failure ambiguous: a bad URL and a missing module would report alike.
        state.$module = (name:string) =>
        {
            if(typeof name !== 'string' || !name.trim())
            {
                throw new Error(`$module(): needs a module name, e.g. $module('cloudcalc')`);
            }
            return this._moduleRegistry.resolve(name.trim());
        };

        // Records of a dataset, read by path (see Calc._records). The dataset was fetched before
        // the run: the content scan finds every $records('…') written out in the code.
        state.$records = (path:string) => state._archiyou.calc._records(path);

        // Shortcut to create a new interaction Handle.
        // Use .start(target) for initial placement, .at(target) for every-run push.
        state.$handle = () => state._archiyou.interactor.addHandle();

        // The places the model is put by when the script is a component. Of one shape: shape.anchor()
        state.$anchor = (...args:Parameters<Modeler['anchor']>) => state.modeler.anchor(...args);

        // Import a remote asset (SVG/GeoJSON/DXF/STL/OBJ/glTF/AMF/3MF) as a ShapeCollection.
        // The bytes were pre-fetched by _prefetchImportAssets(), so this is synchronous
        // (no await needed). Auto-centers, auto-scales and adds to the scene by default.
        // The data of 'search' params, loaded before the run (see _prefetchSearchData). ParamManager reads it
        state._searchData = (url:string) => this._searchData.get(url);

        state.$import = (url:string, opts:Record<string,any> = {}) =>
        {
            const payload = this._importAssets[url];
            if(!payload)
            {
                const msg = `$import('${url}'): asset not pre-loaded. $import needs a plain ` +
                            `string-literal URL (dynamic/computed URLs are not supported).`;
                state._archiyou.console.error(msg);
                throw new Error(msg);
            }
            return AssetImporter.build(payload, opts, {
                modeler: state._archiyou.modeler,
                console: state._archiyou.console,
            });
        };

    }

    //// PIPELINES ////

    /** Add a pipeline to a scope (see Pipeline.ts). Each scope has its own, so every run
     *  starts without any and a component's pipelines stay its own.
     *
     *  A second pipeline with the same name replaces the first. A document's pipeline
     *  (`auto`, from doc.pipeline(fn)) is named after the document and gives way: it gets
     *  another name when the name is taken. One function given to several documents is one
     *  pipeline, so it runs once. */
    pipeline(name:string, fn:(mainScope?:any) => any, scope:RunnerScriptScope = this.getActiveScope(), auto:boolean = false):Pipeline
    {
        const registry = scope._pipelines as Map<string, Pipeline>;
        if(auto)
        {
            const same = [...registry.values()].find(p => p._auto && p._function === fn);
            if(same){ return same }
        }

        const cleanName = auto ? String(name).replace(/[\/?*]/g, '_') : name;
        if(typeof cleanName !== 'string' || !cleanName.trim() || cleanName === 'default' || /[\/?*]/.test(cleanName))
        {
            throw new Error(`$pipeline('${name}'): Please give the pipeline a name without / ? or *, and not 'default' (that is the model itself)`);
        }

        const freeName = (n:number):string =>
        {
            const candidate = (n === 1) ? cleanName : `${cleanName}-${n}`;
            return registry.has(candidate) ? freeName(n + 1) : candidate;
        }

        const existing = registry.get(cleanName);
        if(existing && auto)
        {
            return this._registerPipeline(registry, new Pipeline(freeName(2), fn), scope, auto);
        }
        if(existing?._auto)
        {
            // The document keeps its pipeline under another name
            registry.delete(cleanName);
            existing.name = freeName(2);
            registry.set(existing.name, existing);
        }
        else if(existing)
        {
            console.warn(`$pipeline('${cleanName}'): There is already a pipeline with this name. The new one replaces it.`);
        }
        return this._registerPipeline(registry, new Pipeline(cleanName, fn), scope, auto);
    }

    _registerPipeline(registry:Map<string, Pipeline>, pipeline:Pipeline, scope:RunnerScriptScope, auto:boolean):Pipeline
    {
        pipeline._auto = auto;
        // the request of the run that makes the pipeline: a component's has its own
        const request = this.getActiveExecRequest();
        pipeline.givenArgs = () => request?.pipelineArgs?.[pipeline.name] ?? {};
        pipeline.env = () => (scope?._env as Env|undefined) ?? null;
        pipeline.isParam = (name) => !!(scope?._paramManager as ParamManager|undefined)?.getParamController(name);
        pipeline.onError = (e) => scope?._archiyou?.console?.error?.(`Pipeline '${pipeline.name}' failed: ${this._describeThrown(e)}`);
        registry.set(pipeline.name, pipeline);
        return pipeline;
    }

    getPipelines(scope:RunnerScriptScope = this.getActiveScope()):Array<Pipeline>
    {
        return Array.from((scope?._pipelines as Map<string, Pipeline>)?.values() ?? []);
    }

    getPipelineNames(scope:RunnerScriptScope = this.getActiveScope()):Array<string>
    {
        return this.getPipelines(scope).map(p => p.name);
    }

    getPipelineByName(name:string, scope:RunnerScriptScope = this.getActiveScope()):Pipeline|undefined
    {
        return (scope?._pipelines as Map<string, Pipeline>)?.get(name);
    }

    //// MANAGING EXECUTION SCOPES 
    
    /** Select a scope */
    scope(name:string):this
    {
        if(!this._localScopes[name]){ throw new Error(`Runner:: scope(): Scope '${name}' does not exist`)}
        this._activeScope = { name: name };

        return this;
    }

    getActiveScope():RunnerScriptScope
    {
        if(!this._activeScope) { throw new Error(`Runner:: scope(): No active scope found`)}
        return this._localScopes[this._activeScope.name];
    }

    /** The request currently being executed (params, script, outputs), or undefined
     *  outside a run. Read by modules that report on the run itself — the document
     *  titleblock summarises the script's params and version from it. */
    getActiveExecRequest():RunnerScriptExecutionRequest|undefined
    {
        return this._activeExecRequest;
    }

    getScope(name:string):RunnerScriptScope
    {
        if(!this._localScopes[name]){ throw new Error(`Runner:: scope(): Scope '${name}' does not exist`)}
        return this._localScopes[name];
    }

    /** Delete a scope and return to `restoreTo`.
     *
     *  `restoreTo` matters for NESTED components. Without it this always returned to
     *  'default', so once an inner component's scope was deleted, the OUTER component was
     *  still running while the Runner reported the main scope as active. Everything that
     *  resolves the active scope lazily then looked in the wrong place: `$component()`
     *  (Runner._addMetaMethodsToScopeState) grafted the outer component's next sub-component
     *  onto the main scene, and Docs.executePipelines()/View.resolveShapeNameToSVG() ran the
     *  outer component's doc pipelines against the main scope.
     *
     *  It stays a parameter rather than a scope STACK on purpose: scopes are not always
     *  deleted in the order they were created (see runner.scope-identity.test.ts, which
     *  creates iso-a + iso-b and deletes them in that same order), so a stack would restore
     *  the wrong scope. Callers that nest say so; everyone else keeps the old behaviour. */
    deleteLocalScope(name:string, restoreTo:string='default'):this
    {
        if(!this._localScopes[name]){ throw new Error(`Runner:: scope(): Scope '${name}' does not exist`)}
        delete this._localScopes[name];
        // The scope we return to must still exist - fall back to default if it was itself deleted.
        const target = this._localScopes[restoreTo] ? restoreTo : 'default';
        this._activeScope = { name: target, context: 'local' };

        // Hand the global console back to the scope we return to. Without this the deleted
        // scope's Console stays installed globally and every later run stacks another one on top.
        globalThis.console = this._localScopes[target]?._archiyou?.console ?? NATIVE_CONSOLE;

        // ...and the script modules: the deleted scope pointed them at its own modeler and docs
        const back = this._localScopes[target]?._archiyou;
        if(back) this._moduleRegistry?.relinkToArchiyou(back);

        return this;
    }


    //// REQUESTS AND EXECUTION ////

    /** Start execution of entire code or script with params in fresh, active scope 
     *  @request - string with code or object with script and params
     *  @result - return the result of the execution
    */
    /** Load the kernel a run asks for, on the Runner's own Modeler.
     *
     *  Scope Modelers pick the loaded kernel objects up through inheritKernels(), so this is
     *  the single place the (async, potentially 10MB) load happens — once per Runner, not once
     *  per run. Selecting brep keeps mesh loaded too: it owns the scene, the styles and the
     *  exporters both kernels share. */
    private async _ensureKernel(kernel?: ModelMode): Promise<void>
    {
        const wanted: ModelMode = kernel ?? 'mesh';
        if (!this._modeler) { return }
        if (this._modeler.mode() === wanted && this._modeler.loaded()) { return }

        this._modeler.mode(wanted);
        await this._modeler.load();

        // Scopes built BEFORE this load inherited only what was loaded then, so hand the
        // newly loaded kernel to the Modelers that already exist. inheritKernels() only fills
        // gaps, so this is safe to repeat.
        Object.values(this._localScopes).forEach((scope: any) =>
            scope?._archiyou?.modeler?.inheritKernels(this._modeler));
    }

    public async execute(request: string|RunnerScriptExecutionRequest):Promise<RunnerScriptExecutionResult>
    {
        // First let go of the shapes of the runs before
        await this._freeKernelMemory();

        const { missing } = await this._prefetchComponentScripts(request);

        // Pre-fetch remote assets referenced by $import('url') so the in-scope
        // $import() can resolve them synchronously (no await in user scripts).
        await this._prefetchImportAssets(request);

        // The same for the data of 'search' params, for the id that was picked
        await this._prefetchSearchData(request);

        // Same reasoning for script modules: a gated bundle is fetched here so
        // that building the scope stays synchronous.
        await this._prepareModules(request);

        const componentNames = Object.values(this._componentScripts).map(s => s._component);
        if(componentNames.length > 0) console.info(`Components: ${componentNames.join(', ')}`);

        if (missing.length > 0)
        {
            const names = missing.map(n => `'${n}'`).join(', ');
            const errorMessage = `Component not found: ${names}. Make sure the script exists in your workspace, or use $component().list() to see the available components.`;
            return {
                created: new Date(),
                status: 'error',
                duration: 0,
                request: request as RunnerScriptExecutionRequest,
                errors: [{ status: 'error', message: errorMessage } as any],
                state: { sceneGraph: null, annotations: [], managedParams: null, managedPresets: null },
            } as RunnerScriptExecutionResult;
        }

        // Normalize a bare code string into a request so we can inspect flags below.
        if(typeof request === 'string')
        {
            request = { script: { code: request } } as RunnerScriptExecutionRequest;
        }

        // Make sure the kernel this run asks for is actually loaded. Has to happen here:
        // loading is async and the per-scope setup (_executionStartRunInScope) is not.
        await this._ensureKernel(request.kernel);

        // Record how shapes are made only when something reads it: FreeCAD and friends, or a
        // script module that declares `recipes`
        await this._syncRecipeRecording(request);

        // The IFC classifier loads on demand; explainIFC() is synchronous, so load it up front when used
        await this._loadIFCWhenUsed(request);

        // The packers load on demand too: make.pack() is synchronous for scripts
        await this._loadBinPackerWhenUsed(request);
        await this._loadPack3dWhenUsed(request);

        // Per-statement mode: split the script and execute statement-by-statement so a
        // single failure halts with a partial model instead of losing the whole run, and
        // each statement is timed. Opt-in via request.perStatement (editor on, server off).
        const run = () => (request as RunnerScriptExecutionRequest).perStatement
            ? this.executeInScriptStatements(request as RunnerScriptExecutionRequest)
            : this._execute(request, true, true);
        const result = await this._runUntilLoaded(run, request);

        return this._withoutContentBytes(result);
    }

    /** Give the kernels a chance to free the shapes that nothing uses any more.
     *
     *  A shape lives in the memory of its kernel (WebAssembly) and is freed by a callback of
     *  JavaScript's garbage collector (FinalizationRegistry). Those callbacks wait for a turn of the
     *  event loop. Runs that follow each other with nothing but `await` in between (a sweep, the
     *  frames of an animation, a table, tests) never give one: the kernel's memory then only
     *  grows, and that makes the garbage collector start hundreds of times a run, for nothing.
     *  One turn frees most of it, after three little is left. */
    private async _freeKernelMemory():Promise<void>
    {
        if (!this._hasExecuted){ this._hasExecuted = true; return; }
        await Array(3).fill(0).reduce(
            (before:Promise<void>) => before.then(() => new Promise<void>(done => setTimeout(done, 0))),
            Promise.resolve());
    }

    /** Run, and run once more with what the run asked for and was not loaded before it: the data of
     *  a search param defined in code for the first time (so not in script.params yet), and what
     *  its components published. A second run gets further than the first, so it can ask again. */
    private async _runUntilLoaded(run:() => Promise<RunnerScriptExecutionResult>, request:RunnerScriptExecutionRequest, tries:number = MAX_RUNS_TO_LOAD):Promise<RunnerScriptExecutionResult>
    {
        const result = await run();
        const loaded = [await this._loadMissedSearchData(request), await this._loadMissedPublishedParts()].some(Boolean);
        return (loaded && tries > 1) ? await this._runUntilLoaded(run, request, tries - 1) : result;
    }

    /** The result echoes its request, which may carry the run's content (whole workbooks).
     *  The caller has those bytes already, so leave them out instead of sending them back
     *  across the worker boundary. */
    private _withoutContentBytes(result:RunnerScriptExecutionResult):RunnerScriptExecutionResult
    {
        if(!result?.request?.content) return result;
        const { content, ...request } = result.request;
        return { ...result, request: request as RunnerScriptExecutionRequest };
    }

    /** Switch shape recipe recording on for runs that request a recipe format or load a script module
     *  that reads recipes (manifest `recipes`: saw cuts and drillings), off for all others.
     *  Recording stays on through the export at the end of the run, which is what reads it. Runs after
     *  _prepareModules(), which decides the modules. */
    private async _syncRecipeRecording(request: RunnerScriptExecutionRequest): Promise<void>
    {
        const wanted = outputsNeedRecipes(request.outputs) || this._moduleRegistry.needsRecipes();
        if (!wanted && !this._recipe) return;
        this._recipe ??= await import('../modeler/Recipe');
        if (wanted)
        {
            this._recipe.installRecipeRecorder();   // meshup
            if (this._modeler?.mode() === 'brep') this._recipe.installRecipeRecorder({ brep: this._modeler.kernel() });
        }
        this._recipe.setRecipeRecording(wanted);
    }

    /** Load the IFC module before a run whose script, or any of its components, calls explainIFC():
     *  that script-facing call is synchronous and cannot wait for a dynamic import. Components are
     *  already prefetched at this point. */
    private async _loadIFCWhenUsed(request: RunnerScriptExecutionRequest): Promise<void>
    {
        const codes = [request.script?.code, ...Object.values(this._componentScripts).map(s => (s as any)?.code)];
        if (codes.some(code => typeof code === 'string' && /\bexplainIFC\s*\(/.test(code))) await loadIFCModule();
    }

    /** Load the 2D sheet packer before a run whose script, or any of its components, calls pack(), pack2d() or boarding():
     *  those calls are synchronous for scripts and cannot wait for a dynamic import. A call that the scan cannot see (a
     *  computed name) gets a clear error from make.pack2d() instead. A script that never mentions them loads nothing. */
    private async _loadBinPackerWhenUsed(request: RunnerScriptExecutionRequest): Promise<void>
    {
        const codes = [request.script?.code, ...Object.values(this._componentScripts).map(s => (s as any)?.code)]
        if (codes.some(code => typeof code === 'string' && /\b(pack|pack2d|boarding)\s*\(/.test(code))) await loadBinPackerModule()
    }

    /** Load the 3D load planner (pack3d) before a run whose script, or any of its components, calls pack3d(), pack() a packed() layout or the layout name 'packed':
     *  make.pack3d() is synchronous for scripts and cannot wait for a dynamic import. make.pack() decides between 2D and 3D
     *  by the shapes it gets, which the scan cannot know, so it loads both packers. A call that the scan cannot see (a
     *  computed name) gets a clear error from make.pack3d() instead. A script that never mentions them loads nothing.
     *  The fly-in starts from the packed layout, so naming 'flyin' in the script, or asking an output for it
     *  (`?animations=flyin` or `=*`), loads the planner too. */
    private async _loadPack3dWhenUsed(request: RunnerScriptExecutionRequest): Promise<void>
    {
        const codes = [request.script?.code, ...Object.values(this._componentScripts).map(s => (s as any)?.code)]
        const named = codes.some(code => typeof code === 'string' && /\b(pack|pack3d|packed)\s*\(|['"](packed|flyin)['"]/.test(code))
        const flyinAsked = (request.outputs ?? []).some(path => /[?&]animations=([^&]*,)?(flyin|\*|%2A)(,|&|$)/i.test(String(path)))
        if (named || flyinAsked) await loadPack3dModule()
    }

    private _finalizeExecutionDuration(result: RunnerScriptExecutionResult | null | undefined, executeStartTime: number): void
    {
        if(!result || typeof result !== 'object' || typeof result.status !== 'string')
        {
            return;
        }

        result.duration = Math.round(performance.now() - executeStartTime);
    }

    /** Execute (entire or partial) request on local execution scope or on managed worker */
    private async _execute(request: string|RunnerScriptExecutionRequest, startRun:boolean=true, result:boolean=true):Promise<RunnerScriptExecutionResult>
    {
        // Convert code to request if needed
        if(typeof request === 'string')
        {
            request = { script: { code: request } } as RunnerScriptExecutionRequest;    
        }

        // If no params are defined, use default params
        if(!request.params)
        {
            console.warn(`Runner::_execute(): No params defined in request, using default param values from script`);
            const script = Script.fromData(request.script);
            request.params = script?.getDefaultParamValues() ?? {};
        }

        // If no outputs are defined, use default outputs
        if(!request.outputs || request.outputs.length === 0)
        {
            request.outputs = this.DEFAULT_OUTPUTS;
        }

        // Check request structure (including params defs and values)
        this._activeExecRequest = this._checkRequestAndAddDefaults(request);

        return await this._executeLocal(this._activeExecRequest, startRun, result);
    }

    /** Main entrypoint for per-statement execution.
     *  Splits the script into top-level statements and executes them one-by-one in a single
     *  shared scope. On failure it halts at the offending statement but still collects the
     *  outputs built up to that point (a partial model), and it records per-statement timings
     *  in result.statements. Reached from execute() when request.perStatement is set, and
     *  directly by executeUrl().
    */
    async executeInScriptStatements(request: RunnerScriptExecutionRequest):Promise<RunnerScriptExecutionResult>
    {
        // Normalize like _execute(): fill param + output defaults so this works standalone.
        if(!request.params)
        {
            const script = Script.fromData(request.script);
            request.params = script?.getDefaultParamValues() ?? {};
        }
        if(!request.outputs || request.outputs.length === 0)
        {
            request.outputs = this.DEFAULT_OUTPUTS;
        }

        this._activeExecRequest = this._checkRequestAndAddDefaults(request);

        return await this._executeLocalInScriptStatements(this._activeExecRequest);
    }

    /** Check execution request */
    _checkRequestAndAddDefaults(request:RunnerScriptExecutionRequest):RunnerScriptExecutionRequest
    {
        // check params defs and inputs
        // DONT VALIDATE
        // this._checkRequestParams(request);

        return {
            ...request
        }
    }

    /** Check params in RunnerScriptExecutionRequest
     *  We need to make sure that param values are there and consistent with param definitions 
     *  - if param values (request.params) are not set, we use default values from script.params definitions
     *  - param values (request.params) are put in defs (request.script.params) 
     *  
     *  TODO: Use ScriptParam.validateValue() to validate incoming values
     * 
     * */
    _checkRequestParams(request:RunnerScriptExecutionRequest):RunnerScriptExecutionRequest
    {
        // No param definitions in script
        if(!request.script.params)
        {
            request.params = {}; // no param values in request
            return request;
        }
        
        // Do some sanity checks on script param definition
        if(typeof request.script.params !== 'object')
        {
            console.error(`Runner::_checkRequestParams(): Script params should be an object, but got: ${JSON.stringify(request.script.params)}`);
            request.script.params = {}; // reset to empty object
        }

        // Params from script definition and values from request
        const params:any[] = (request.script.params && typeof request.script.params === 'object' && Object.keys(request.script.params).length > 0) 
            ? Object.values(request.script.params) : [];

        // Make sure we got name in param obj definition too
        params.forEach((pd,i) => 
        {
            const name = Object.keys(request.script.params)[i];
            pd.name = name;
            if(!name){ console.error(`Runner::_checkRequestParams(): Param definition without name found: ${JSON.stringify(pd)}`); }	
        });

        const paramValues = (request.params && typeof request.params === 'object' && Object.keys(request.params)) ? request.params : {};
        params.forEach(pd =>
        {
            const hasExplicitValue = Object.prototype.hasOwnProperty.call(paramValues, pd.name);
            pd._value = hasExplicitValue ? paramValues[pd.name] : pd.default;
        });
        // NOTE: in paramManager incoming values are validated and set to default if not valid
        
        // Make sure we have param values too (default if not set)
        request.params = params.reduce( (agg,p) => { agg[p.name] = p._value ?? p.default; return agg }, {}); 

        return request;
    }

    /** Execute a piece of code or script (and params) in local execution context 
     *  @param {RunnerScriptExecutionRequest} [request] - string with code or object with script and params
     *  @param {boolean} [startRun] - if true a reset is made of the state to prepare for fresh run
     *  @param {boolean} [output] - if true, the Archiyou state is returned as RunnerScriptExecutionResult
     * 
     *  @returns - RunnerScriptExecutionResult or error string or null if no output 
     * 
     *  NOTE: this = execution context (not Runner)
    */
    async _executeLocal(request: RunnerScriptExecutionRequest, startRun:boolean=true, output:boolean=true):Promise<RunnerScriptExecutionResult|null>
    {
        // First check that the kernels are loaded
        if(!this.loaded())
        { 
            console.warn(`Runner::_executeLocal(): kernel WASM not loaded yet. The request is executed once it is!`);

            return new Promise((resolve, reject) => {
                const checkLoaded = () => {
                    if (this.loaded())
                    {
                        resolve(this._executeLocal(request, startRun, output)); // Resolve the promise when loaded() is true
                    } 
                    else 
                    {
                        setTimeout(checkLoaded, 100); // Check again after the interval
                    }
                };
                checkLoaded();
            });
        }

        // Create a fresh scope if this is a new execute run
        if(startRun)
        {
            this.createScope('default'); // resets all scope variables
        }

        this._activeExecRequest = request;
        const executeStartTime = performance.now()

        // In older apps AyncFunction is not available because await/async are replaced on buildtime
        // This is pretty OK, instead that in the dynamic function underneath the awaits are not replaced
        // Resulting in error: 'await is only valid in async function'
        // We use a fix that detects type of inner execution function
        const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;

        const scope = this.getActiveScope();
        let code = request.script.code;

        const startRunFunc = (startRun) ? this._executionStartRunInScope : () => {};
        const outputFunc = (output) 
                            ? this.getScopeResults.bind(this)
                            : async () => null;

        const exec = async () =>
        {
            try 
            {
                const asyncFunc = new AsyncFunction(  
                'request',
                'scope', 
                'startRunFunc',
                'outputFunc',
                    `
                    startRunFunc.call(scope, scope, request);
                    
                    with (scope)
                    {
                        'use strict'; 
                        ${code}; 
                    }
                    
                    asyncOutput = outputFunc.constructor.name === 'AsyncFunction'; 
                    return (asyncOutput) 
                                ? Promise.resolve(outputFunc(scope, request))
                                : outputFunc(scope, request);
                    `
                );
                return await asyncFunc.call(scope, this._activeExecRequest, scope, startRunFunc, outputFunc);
            }
            catch(e)
            {
                // exit() is not a failure: collect whatever was modeled before it
                // and return that as a normal (successful) result.
                if(isScriptExitSignal(e))
                {
                    console.warn(`Runner::_executeLocal(): ${SCRIPT_EXIT_WARNING}`);
                    return await outputFunc(scope, this._activeExecRequest);
                }
                return this._handleExecutionError(scope, this._activeExecRequest, code, e);
            }
        }

        const result = await exec();
        
        this._finalizeExecutionDuration(result, executeStartTime);

        return result;
    }

    /** Describe whatever was thrown.
     *
     *  Not everything that reaches here is an Error: a WASM module can throw a raw
     *  exception POINTER (a number), and kernel bindings sometimes throw plain strings.Those
     *  have no `.message`, which is how a real geometry failure used to surface to the user as
     *  the famously unhelpful "ERROR: undefined". */
    _describeThrown(e:any):string
    {
        if (e instanceof Error && e.message){ return e.message }
        if (typeof e === 'string' && e){ return e }

        if (typeof e === 'number')
        {
            // A bare number: a trap inside a WebAssembly kernel, with no text of its own
            return `geometry kernel error (${e})`;
        }

        if (e && typeof e === 'object')
        {
            const m = (e as any).message ?? (e as any).error ?? (e as any).text;
            if (m){ return String(m) }
            try { return JSON.stringify(e) } catch { /* circular */ }
        }

        return String(e);
    }

    _handleExecutionError(scope: RunnerScriptScope, request:RunnerScriptExecutionRequest,code:string, e:Error):RunnerScriptExecutionResult
    {
        // it stopped for what a component published, and starts again with it: no error to report
        if(this.hasMissedPublishedParts())
        {
            return { status: 'error', errors: [{ status: 'error', code: '', message: this._describeThrown(e) }], messages: [], request } as unknown as RunnerScriptExecutionResult;
        }

        // NOTE: code can be just a small part of the request.script.code
        // A syntax error has no stack to read a line from: it is found by parsing the code again.
        // Any other error: get its context by parsing the stack trace
        const syntax = this._syntaxErrorOf(e, code);
        const extracted:{ line:number, lineEnd?:number, column?:number, context:string }|null = syntax
            ? { line: syntax.line, lineEnd: syntax.lineEnd, context: this._codeContext(code, [syntax.line, syntax.lineEnd], 3, 3) }
            : this._extractScriptContextFromErrorStack(e, code);
        // (no column for a syntax error: the parser's is on the line where it gave up, which can be a later one)
        const lineInfo = !extracted ? ''
            : `\n- line: ${extracted.line}${extracted.column !== undefined ? `, column: ${extracted.column}` : ''}`;
        const description = syntax ? syntax.message : this._describeThrown(e);
        const errorMessage = `
**** EXECUTION ERROR ****
- error: '${description}' ${lineInfo}
- context: 
${extracted?.context ?? ''}
${description === '***** CODE ****\nUnexpected end of input' ? code : ''}
**** END ERROR ****`; 

        // Also add to local console
        console.error(errorMessage);

            // Mirror execution failures into the Archiyou console buffer so UI
            // consoles that render result.messages also receive thrown errors.
            scope?._archiyou?.console?.error(errorMessage);

        return {
            status: 'error',
            errors: [{ status: 'error', 
                        message: errorMessage, 
                        code: code, 
                        lineStart: extracted?.line,
                        lineEnd: extracted?.lineEnd ?? extracted?.line, // the same, but for a syntax error that starts on an earlier line
                    } as ScriptStatementResult],
            // get all messages out too, this could help debugging
            messages: scope._archiyou.console.getBufferedMessages(['user', 'exec','warn', 'error']),
            request: request, // original request in response for debugging
            // A module stopped the run for content it lacked: say what, so the app can fetch it and run again
            needs: contentNeedsOf(e) ?? undefined,
        } as RunnerScriptExecutionResult
    }

    /** The syntax error in the code, when that is what was thrown: by the code parser, or by
     *  the JavaScript engine when it compiled the script. The engine says what it tripped over
     *  but not where (and for a bracket left open it names the '}' of our own wrapper), so the
     *  code is parsed again for it. An error with a place in its stack happened while running
     *  (JSON.parse() in a script) and is not one of these. */
    _syntaxErrorOf(e:any, code:string):ScriptSyntaxError|null
    {
        if(e instanceof ScriptSyntaxError){ return e; }

        const fromCompiling = e?.name === 'SyntaxError' && !/<anonymous>:\d+:\d+/.test(e?.stack ?? '');
        // the wrapper is a function: a script may return at its top level
        return fromCompiling ? findSyntaxError(code, { allowReturnOutsideFunction: true }) : null;
    }

    /** The lines of the code around the marked ones (from 1), with a line-number gutter and a
     *  '>' on each marked line. Marked lines far apart are shown as separate parts. */
    _codeContext(code:string, marked:Array<number>, before:number, after:number):string
    {
        const shown = code.split('\n')
            .map((text, i) => ({ text, n: i + 1 }))
            .filter(l => marked.some(m => l.n >= m - before && l.n <= m + after));
        const gutterWidth = String(shown[shown.length - 1]?.n ?? 1).length;

        return shown
            .map((l, i) => `${(i > 0 && l.n > shown[i - 1].n + 1) ? '  ...\n' : ''}${marked.includes(l.n) ? '>' : ' '} ${String(l.n).padStart(gutterWidth)} | ${l.text}`)
            .join('\n');
    }

    _extractScriptContextFromErrorStack(e:Error, code:string): { line: number; column: number; context: string } | null
    {
        /* Within eval we get something like:
         
            TypeError: roundTo is not a function
            at eval (eval at <anonymous> (file:///app/lib/archiyou-core/src/Runner.ts:1:13312), <anonymous>:216:14)
            at exec (/app/lib/archiyou-core/src/Runner.ts:834:21)
            at Runner._executeLocal (/app/lib/archiyou-core/src/Runner.ts:854:30)
            ...

            <anonymous>:216:14 contains line and column number of error. Extract that from the code.

            CORRECT_LINES_FOR_EVAL_WRAP accounts for the AsyncFunction wrapper lines generated by V8:
              - AsyncFunction header:  "async function anonymous(param1,param2\n,param3,param4\n) {\n" = 3 lines
                plus one "\n" separating the opening from the body start.
              - Body preamble: 6 lines (startRunFunc call, blank, with block, 'use strict', blank before code).
              Total = ~11 lines, making the first user code line appear at eval line ~12.
              The offset converts eval_line → 0-indexed array position in the user code lines array.
              If errors appear off by N lines, adjust this constant by N.
              Calibrated value: user code line 1 is at eval line 9 in V8,
              so CORRECT = -9 ensures arrayIndex = evalLine - 9 (0-indexed).
        */
        const CONTEXT_LINES_BEFORE = 3;
        const CONTEXT_LINES_AFTER = 6; // enough to show a multi-line call (e.g. make.wall(...)) without cutting off
        // Offset from raw V8 eval line number to 0-indexed position in the user's code array.
        // Calibrated by runner.test.ts error-line tests: user line 1 = eval line 9.
        const CORRECT_LINES_FOR_EVAL_WRAP = -9;

        const matches = e?.stack?.match(/<anonymous>:(\d+):(\d+)/);
        if(matches && matches.length === 3)
        {
            const evalLine = parseInt(matches[1]);
            const arrayIndex = evalLine + CORRECT_LINES_FOR_EVAL_WRAP; // 0-indexed position in user code
            const scriptLine = arrayIndex + 1;                          // 1-indexed line number to report
            const column = parseInt(matches[2]);

            if(arrayIndex < 0 || column < 0) {
                console.error(`Runner::_extractScriptContextFromErrorStack(): Computed invalid position from stack trace (evalLine=${evalLine}, arrayIndex=${arrayIndex}, column=${column}). Adjust CORRECT_LINES_FOR_EVAL_WRAP.`);
                return null;
            }

            // The code around the error with a line-number gutter and a marker on the error
            // line, and CONTEXT_LINES_AFTER full lines *after* it, so a multi-line statement
            // is not cut short.
            // NOTE: no column caret — the V8 column is measured in the wrapped eval
            // source (the AsyncFunction wrapper shifts columns), so it does not line up
            // with the user's source columns. The `>` line marker is the reliable pointer.
            const context = this._codeContext(code, [scriptLine], CONTEXT_LINES_BEFORE, CONTEXT_LINES_AFTER);

            return { line: scriptLine, column, context };
        }
        else {
            console.error(`Runner::_extractScriptContextFromErrorStack(): Failed to extract line and column from stack trace: ****'${e.stack}'****`);
            return null;
        }
    }


    /** Execute a request statement-by-statement in one shared scope.
     *
     *  Unlike the whole-script path, each statement is compiled and run on its own so we can:
     *   - time each statement (result.statements),
     *   - halt at the first failure while keeping the model built so far (partial output).
     *
     *  IMPORTANT: statements do NOT go through _execute() — that re-normalizes the request and
     *  emits several console lines per call, which the buffered Archiyou Console would multiply
     *  by the statement count. Setup (startRun) happens once up front and output collection
     *  (getScopeResults) once after the loop.
    */
    async _executeLocalInScriptStatements(request: RunnerScriptExecutionRequest):Promise<RunnerScriptExecutionResult>
    {
        // Wait for the kernel like _executeLocal does — re-enter once loaded.
        if(!this.loaded())
        {
            console.warn(`Runner::_executeLocalInScriptStatements(): WASM kernel not loaded yet. The request is executed once it is!`);
            return new Promise((resolve) => {
                const checkLoaded = () => {
                    if(this.loaded()){ resolve(this._executeLocalInScriptStatements(request)); }
                    else { setTimeout(checkLoaded, 100); }
                };
                checkLoaded();
            });
        }

        await this._prefetchComponentScripts(request); // idempotent; needed when called via executeUrl()
        await this._prefetchImportAssets(request);      // idempotent; $import() assets for the direct path
        await this._prepareModules(request);            // idempotent; script modules for the direct path
        await this._loadBinPackerWhenUsed(request);     // idempotent; the packers for the direct path
        await this._loadPack3dWhenUsed(request);

        const executeStartTime = performance.now();

        // Fresh scope + one-time run setup (params, module resets) — mirrors startRun in _executeLocal.
        this.createScope('default');
        const scope = this.getActiveScope();
        this._executionStartRunInScope.call(scope, scope, request);

        // Split into statements. A syntax error surfaces here as a single whole-script error.
        let statements:Array<ScriptStatement>;
        try {
            const codeParser = new CodeParser(request.script.code, {}, null);
            statements = codeParser.getStatementsWithoutImports(); // sync — $import/$load path is dead
        }
        catch(e)
        {
            return this._handleExecutionError(scope, request, request.script.code, e as Error);
        }

        const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
        const statementResults:Array<ScriptStatementResult> = [];
        let failed:ScriptStatementResult | null = null;
        let failedError:unknown = null;

        for(let s = 0; s < statements.length; s++)
        {
            const stmt = statements[s];
            const stmtStartTime = performance.now();
            const sidBefore = scope._archiyou.modeler.lastSid(); // shapes this statement adds come after
            try
            {
                // Keep sub-millisecond precision: fast geometry ops round to 0ms, which would
                // make every durationPerc zero. Display code rounds when it renders.
                await this._runStatementInScope(scope, stmt.code, AsyncFunction);
                statementResults.push({ ...stmt, ...this._statementSids(scope, sidBefore), status: 'success', duration: performance.now() - stmtStartTime });
            }
            catch(e)
            {
                const duration = performance.now() - stmtStartTime;

                // it starts again with what its components published: no partial result to collect
                if(this.hasMissedPublishedParts()){ return this._handleExecutionError(scope, request, stmt.code, e as Error); }

                // exit() halts the loop like an error does, but the run stays successful:
                // the statement itself counts as executed and no error is attached.
                if(isScriptExitSignal(e))
                {
                    statementResults.push({ ...stmt, ...this._statementSids(scope, sidBefore), status: 'success', duration });
                    console.warn(`Runner::_executeLocalInScriptStatements(): ${SCRIPT_EXIT_WARNING} at line ${stmt.lineStart}`);
                    break;
                }

                const message = this._formatStatementError(stmt, request, e as Error);
                failed = { ...stmt, ...this._statementSids(scope, sidBefore), status: 'error', message, duration };
                failedError = e;
                statementResults.push(failed);
                // Mirror into the Archiyou console buffer so UI consoles surface it.
                scope?._archiyou?.console?.error(message);
                console.error(`Runner::_executeLocalInScriptStatements(): ERROR at line ${stmt.lineStart}: ${message}`);
                break; // halt, keep the partial model
            }
        }

        // Collect outputs ONCE from whatever was built (partial on failure). getScopeResults sets
        // status:'success'/errors:[] — we override below when a statement failed.
        let result:RunnerScriptExecutionResult;
        try {
            result = await this.getScopeResults(scope, request);
        }
        catch(e)
        {
            // Output collection itself failed on a half-built scope — report that instead.
            return this._handleExecutionError(scope, request, request.script.code, e as Error);
        }

        // Attach per-statement profiling (durationPerc relative to summed statement time).
        const totalStatementTime = statementResults.reduce((sum, r) => sum + (r.duration ?? 0), 0);
        result.statements = statementResults.map(r => ({
            ...r,
            durationPerc: totalStatementTime > 0 ? Math.round(((r.duration ?? 0) / totalStatementTime) * 100) : 0,
        }));

        // A failed statement makes the whole run an error, keeping the partial model in result.state.
        if(failed)
        {
            result.status = 'error';
            result.errors = [failed];
            result.needs = contentNeedsOf(failedError) ?? undefined;
        }

        this._finalizeExecutionDuration(result, executeStartTime);

        return result;
    }

    /** Compile and run a single statement's code inside the shared scope.
     *  Lean by design: no per-statement setup or output collection (done once by the caller),
     *  so only the compile + call cost is paid per statement. Mirrors the whole-script wrapper
     *  shape (`with(scope){ 'use strict'; … }`) so scope semantics are identical.
    */
    async _runStatementInScope(scope:RunnerScriptScope, code:string, AsyncFunction:any):Promise<any>
    {
        const fn = new AsyncFunction('scope', `with (scope) { 'use strict'; ${code} }`);
        return await fn.call(scope, scope);
    }

    /** The serial ids of the shapes that entered the scene since `sidBefore`, as the
     *  sidFirst/sidLast range of a statement result. Serial ids count up per run, so the shapes
     *  a statement added are exactly the ones numbered after the count before it ran. */
    _statementSids(scope:RunnerScriptScope, sidBefore:number):Pick<ScriptStatementResult, 'sidFirst'|'sidLast'>
    {
        const sidAfter = scope._archiyou.modeler.lastSid();
        return (sidAfter > sidBefore) ? { sidFirst: sidBefore + 1, sidLast: sidAfter } : {};
    }

    /** Build an error message for a failing statement, anchored to its original source line.
     *  Statement mode knows each statement's line range from acorn, so we don't need the
     *  V8-eval-offset calibration that _extractScriptContextFromErrorStack() relies on.
    */
    _formatStatementError(stmt:ScriptStatement, request:RunnerScriptExecutionRequest, e:Error):string
    {
        const CONTEXT_LINES_BEFORE = 3;
        const CONTEXT_LINES_AFTER = 3;
        const line = stmt.lineStart ?? 1;                 // 1-indexed
        const lineEnd = Math.max(line, stmt.lineEnd ?? line);
        const statementLines = Array.from({ length: lineEnd - line + 1 }, (_, i) => line + i);
        const context = this._codeContext(request.script.code ?? '', statementLines, CONTEXT_LINES_BEFORE, CONTEXT_LINES_AFTER);

        return `
**** EXECUTION ERROR ****
- error: '${e.message}'
- line: ${line}
- context:
${context}
**** END ERROR ****`;
    }



    /** Setup for every execution run inside execution scope
     *  IMPORTANT: 'this' is the execution scope
    */
    _executionStartRunInScope(scope:RunnerScriptScope, request: RunnerScriptExecutionRequest):void
    {
        // Setup ParamManager - it still uses Array of Param defintions with _value
        const paramDefsWithValues = [...Object.values(request.script.params || {})] as Array<ScriptParam|ScriptParamData>; // param names are uppercase
        const paramValues = request.params || {};
        // script.params holds param DEFINITIONS; values go in request.params. A value put there
        // by mistake otherwise fails below as "Cannot create property '_value' on number"
        const notDefinition = paramDefsWithValues.find(pd => typeof pd !== 'object' || pd === null || typeof pd.name !== 'string');
        if (notDefinition !== undefined)
        {
            throw new Error(`Runner: script.params holds param definitions ({ name, type, ... }), got ${JSON.stringify(notDefinition)}. Param values go in request.params.`);
        }
        paramDefsWithValues.forEach(pd =>
        {
            const n = Object.keys(paramValues).find( p => p.toLowerCase() === pd.name.toLowerCase())
            pd._value = (n !== undefined) ? paramValues[n] : pd.default;
        });

        // NOTE: ParamManager sets values in scope 
        scope._paramManager = new ParamManager(paramDefsWithValues).setParent(scope);
        // for params the script only declares in code ($PARAMS.define) and that have no stored definition
        scope._paramManager._requestValues = paramValues;
        scope.$PARAMS = scope._paramManager;
        // the environment of this run: the site and the building, as given with the request
        scope._env = new Env(request.env);
        scope.$env = scope._env;
        // the script's own name ('timberwall'), as a component run and as the main script: make.component() defaults to it
        scope._scriptName = String(request.script?.name ?? '').trim();
        // the preset the run was asked to be ($component(...).preset(name)): $PARAMS.activePreset() gives it
        scope._paramManager._requestedPreset = (request as any).preset ?? null;
        
        // Reset some modules
        scope._archiyou.modeler.reset(); // reset before we begin
        // Select the kernel for this run. The actual (async) kernel load already happened in
        // execute() -> _ensureKernel(); the scope Modeler inherited the loaded kernels, so this
        // only has to point it at the right one. Whole-run only: no switching mid-script.
        scope._archiyou.modeler.mode(request.kernel ?? 'mesh');
        // Apply the display unit-system preference (presentation only). Geometry
        // stays in the script's model unit (mm unless $modeler.units() is set);
        // dimension lines / doc SVG convert to metric/imperial for display.
        if (request.unitSystem) { scope._archiyou.modeler.unitSystem(request.unitSystem); }
        // The unit the script is authored in; its own units() call, run after this, still wins
        if (request.modelUnits) { scope._archiyou.modeler.units(request.modelUnits); }
        scope._archiyou.docs.reset(); // TODO: check after rename doc => docs
        scope._archiyou.animator = undefined; // made again on first use (see _addModulesToScopeState)
        scope._archiyou.styler = undefined; // the same
        // Documents can show in another system than the run (set after reset(), which clears it)
        if (request.docUnitSystem) { scope._archiyou.docs._runUnitSystem = request.docUnitSystem; }
        // The user's locale: what make and the documents show, in their language (i18n/output.ts)
        // and the script's own translations for it, with the texts they were made from (published.texts)
        const published = (request.script as any)?.published;
        scope._archiyou.translator = new OutputTranslator(request.locale,
            request.translations ?? published?.translations?.locales?.[baseLocale(request.locale)] ?? {},
            published?.texts ?? {});
        scope._archiyou.calc.reset();
        scope._archiyou.annotator?.reset(); // doesnt have it
        // beginRun registers the script identity so getManagedHandlesData() can detect
        // script switches and produce delete/add ops accordingly. Also passes param names
        // so the Interactor can validate paramsFn key references at first definition time.
        const scriptKey = request?.script?.id ?? request?.script?.fileId ?? 'default';
        const knownParamNames = Object.keys(request?.script?.params ?? {});
        scope._archiyou.interactor?.beginRun(scriptKey, knownParamNames, request?.selection ?? [], scope._paramManager);
        // scope._archiyou.gizmos = []; // TODO AFTER REFACTOR
    }

    //// EXECUTION COMPONENT SCRIPTS ////

    /** Link a array of Scripts that can be called as components
     *  Mostly used in in browser editor context
     *  We take it that this reference is updated
     */
    linkComponentScripts(scripts:Array<Script> = [])
    {
        this._linkedComponentScripts = scripts.filter(s => Script.isScript(s));
        if(scripts.length !== this._linkedComponentScripts.length)
        {
            console.warn(`Runner::linkComponentScripts(): Some scripts in the provided array are not valid Script objects and will be ignored!`);    
        }
    }

    /** The components a script can use: first the author's own (linked workspace) scripts
     *  as `@author/name:dev` (their latest version), then the shared ones as `@author/name`,
     *  own shares included. Each group sorted. Own scripts are listed by bare name when the
     *  author is unknown (anonymous, tests). Used by $component().list(). */
    listComponentGroups():{ own:Array<string>; shared:Array<string> }
    {
        const me = this._ownComponentAuthor();
        const sorted = (names:Array<string>) => Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));

        const own = sorted(this._linkedComponentScripts
            .filter(s => s.name)
            .map(s => (s.author ?? me) ? `@${s.author ?? me}/${s.name}:${DEV_COMPONENT_VERSION}` : s.name as string));
        const shared = sorted(this._sharedComponentNames);
        return { own, shared };
    }

    /** listComponentGroups(), own first, as one list. */
    listComponentNames():Array<string>
    {
        const { own, shared } = this.listComponentGroups();
        return [...own, ...shared];
    }

    /** The author whose workspace `@author/name:dev` resolves locally for: the author of the
     *  running script, else of the linked scripts. Undefined when nobody is known. */
    _ownComponentAuthor():string|undefined
    {
        return this._componentLibrary?.author?.toLowerCase()
            ?? this._linkedComponentScripts.find(s => s.author)?.author;
    }

    /** The linked script of a workspace name ('wall', './wall', 'wall:dev'). The editor's
     *  workspace can hold scripts of several accounts (the browser keeps another account's
     *  scripts after a switch), and those are older copies more often than not: the run's own
     *  author's script comes first, then one without an author, then anyone's. */
    _linkedComponentScript(name:string):Script|undefined
    {
        const me = this._ownComponentAuthor();
        const named = this._linkedComponentScripts.filter(s => s.name === name);
        return named.find(s => me && s.author?.toLowerCase() === me)
            ?? named.find(s => !s.author)
            ?? named[0];
    }

    /** Fill _sharedComponentNames from the shared library: community shares plus, with a
     *  token, those shared with the user. Never throws; without a library it stays empty. */
    async _fetchSharedComponentNames():Promise<void>
    {
        const lib = this._componentLibrary;
        if(!lib){ this._sharedComponentNames = []; return; }

        const get = async (path:string, headers:Record<string,string> = {}):Promise<Array<ScriptData>> =>
        {
            try
            {
                const res = await fetch(`${lib.url}${path}`, { headers });
                if(!res.ok) return [];
                const body = await res.json();
                const data = body?.data ?? body;
                return Array.isArray(data) ? data : [];
            }
            catch(e)
            {
                console.error(`Runner::_fetchSharedComponentNames(): Failed to fetch '${path}': ${(e as Error)?.message ?? e}`);
                return [];
            }
        };

        const lists = await Promise.all([
            get('/scripts/shared'),
            lib.authToken ? get('/scripts/shared/with-me', { Authorization: `Bearer ${lib.authToken}` }) : Promise.resolve([]),
        ]);
        this._sharedComponentNames = lists.flat()
            .filter(d => d?.author && d?.name)
            .map(d => `@${String(d.author).toLowerCase()}/${String(d.name).toLowerCase()}`);
    }

    /** Execute a component script in a seperate scope
     *  This is always done in local context 
     *   because executing components comes from within execution scope and context
     *   IMPORTANT: 
     *      - We want to avoid writing in a script: await $component('name').get(..)
     *          which will be ugly and prone to errors
     *      - So a sync function is used to execute component scripts
     *      - This also means that we need to pre-fetch all component scripts before executing them
     */
    _executeComponentScript(request:RunnerScriptExecutionRequest): RunnerScriptExecutionResult
    {
        // Refuse a component that is already executing further up the chain. Without this a
        // cycle (a uses b, b uses a) recurses until the JS stack blows, which surfaces as an
        // unrelated-looking RangeError. The static walk in _prefetchComponentScripts cannot
        // catch every case either - $component(someVariable) is only known at call time - so
        // this runtime guard is the authoritative one.
        const chain = [...this._componentExecStack, request.component];
        if(this._componentExecStack.includes(request.component))
        {
            throw new Error(`$component(): circular component reference: ${chain.join(' -> ')}. A component cannot use itself, directly or indirectly.`);
        }
        if(this._componentExecStack.length >= MAX_COMPONENT_DEPTH)
        {
            throw new Error(`$component(): components nested deeper than ${MAX_COMPONENT_DEPTH} levels: ${chain.join(' -> ')}. Try to flatten your component tree.`);
        }

        // Everything below has to be unwound even when the component throws, or the parent
        // keeps running against the component's scope and request.
        const parentScopeName = this._activeScope?.name ?? 'default';
        const parentRequest = this._activeExecRequest;
        // Unique per activation: the same reference can legitimately appear twice on the way
        // down, and two scopes under one name would delete each other.
        const scopeName = `component:'${request.component}'#${++this._componentScopeSeq}`;

        this._componentExecStack.push(request.component);
        this.createScope(scopeName); // automatically becomes current scope

        try
        {
            return this._executeLocalComponent(request, true, true); // start run and output
        }
        finally
        {
            this.deleteLocalScope(scopeName, parentScopeName); // hand the parent scope back
            this._activeExecRequest = parentRequest; // ...and the parent's request (doc titleblock reads it)
            this._componentExecStack.pop();
        }
    }

     /** For executing component scripts we need to have synchronous execution function
     *  Because we don't want to write await $component('name').get() in the code
     *  This is possible only if we use sync methods in the code
     *  In this case that's no problem because we need the existing internal instances 
     *      from Component scope for model, metrics, docs, tables
     *  
     *  NOTE: This is run in the local scope, so 'this' is the execution scope
     */
     _executeLocalComponent(request: RunnerScriptExecutionRequest, startRun:boolean=true, output:boolean=true):RunnerScriptExecutionResult|null
     {
         if(!this.loaded())
         { 
             throw new Error(`Runner::_executeLocalComponent(): Modeler kernel not loaded yet`);
         }

         this._activeExecRequest = request;
         const executeStartTime = performance.now()
 
         const scope = this.getActiveScope();
         const code = request.script.code
         
         const startRunFunc = (startRun) ? this._executionStartRunInScope : () => {};
         const outputFunc = (output) 
                             ? this.getScopeResultsComponent.bind(this) // <== this is a special sync function only used for Components
                             : () => null; // output or return null
      
         const exec = () =>
         {
             try 
             {
                 return (new Function(  
                         'request',
                         'scope', 
                         'startRunFunc',
                         'outputFunc',
                             // function body
                             `
                             startRunFunc.call(scope, scope, request); // first is this, the rest args
                             // To deal with replaced async functions in old JS enviroments
 
                             // run code in scope
                             with (scope)
                             {
                                 'use strict'; 
                                 ${code};
                             }
                             // export results
                             return outputFunc(scope, request);
             
                             `
                     ))(this._activeExecRequest, scope, startRunFunc, outputFunc) as RunnerScriptExecutionResult;    
             }
             catch(e)
             {
                // Any error while executing code is caught here
                return this._handleExecutionError(scope, this._activeExecRequest, code, e);
             }
         }
 
         const result = exec();
         
         this._finalizeExecutionDuration(result, executeStartTime);
 
         return result;
     }

    /* Prefetch component scripts from request script code
     *
     *  Walks the WHOLE component tree, not just the top level: a component may use
     *  components of its own, and because $component() executes synchronously every one of
     *  them has to be in the cache before the script runs.
     *
     *  @param level    - current depth; only level 0 captures the shared-library fallback
     *  @param visited  - references already walked on this call. Terminates cycles and stops
     *                    a diamond (a->b, a->c, b->d, c->d) resolving d twice. Deliberately
     *                    per-call, never an instance field: the editor re-runs on every
     *                    keystroke and a component's code changes between runs.
     */
    async _prefetchComponentScripts(request:string|Script|RunnerScriptExecutionRequest, level:number=0, visited:Set<string>=new Set()):Promise<{ scripts: Record<string,Script>; missing: string[] }>
    {

        /* $component(<<script>>) can have multiple ways to reference a script

            - $component('<<code>>'). ie. $component('myComponent = box(10,20,30);')
            - $component('<<local file path>>'). ie. './components/myComponent.js'
            - $component('<<local file name>>'). ie. 'mylocalcomponent' (if linked in with linkComponentScripts())
            - $component('<<library path>>'). ie. 'archiyou/mycomponent:1.0.0'

            - $component('<<external library path>>'). ie. 'https://lib.cadcompany.com/ourcompany/componentscript:1.0.0'
            - $component('<<url>>'). ie. 'https://github.com/archiyouApp/archiyou-core/examples/cadscripts/myComponent.js'
            
            We first support the first 3 because they are pretty safe. 
            The others need some warning (of save execution mechanism): since you are executing untrusted external code            

            See Runner._prepareComponentScript(name) for actual fetching logic

        */
        let scriptCode = (typeof request === 'string')
                            ? request
                            : (Script.isScript(request))
                                ? request.code
                                : request?.script?.code;

        // Capture the fallback library for this run. Only a top-level execution request
        // carries it; the recursive calls below pass a Script, which must keep resolving
        // against the SAME author (a component's own components live in that author's
        // workspace too, not in the visitor's).
        // NOTE: _sharedComponentFetches is deliberately NOT cleared here. execute() prefetches
        // twice (see the executeUrl() path), and a configurator re-runs on every param change —
        // all of which would otherwise refetch the same unchanged components over the network.
        if(level === 0)
        {
            this._componentLibrary = this._getComponentLibraryFromRequest(request);
            this._componentRefs = visited;
            this._missedPublishedParts = new Set();
            // Latest script versions (own stored ones, others' ':dev' copies) change between runs
            this._renamedComponentFetches = {};
            Object.keys(this._sharedComponentFetches)
                .filter(key => key.endsWith(`:${DEV_COMPONENT_VERSION}`))
                .forEach(key => delete this._sharedComponentFetches[key]);
        }

        if(!scriptCode)
        {
            console.warn(`Runner::_prefetchComponentScripts(): No script code found in request to prefetch component scripts from!`);
            return { scripts: this._componentScripts, missing: [] };
        }

        // remove escape characters for quotes to avoid issues in regex matching
        scriptCode = scriptCode.replaceAll(/\\([''`])/g, '$1');

        // NOTE: for (recursive) components defined inline ($component(<<<code>>>))
        // This matches only top level $component calls - recurse for the rest
        const componentMatches = this._extractTopLevelComponentCalls(scriptCode);

        if(componentMatches.length === 0)
        {
            return { scripts: this._componentScripts, missing: [] }; // no components to fetch
        }

        // Fetch all top-level component scripts
        const preparedComponentScripts: Array<Script> = [];
        const missing: string[] = [];
        let listsShared = false;

        for(let i = 0; i < componentMatches.length; i++)
        {
            const match = componentMatches[i];
            const name = match.content;

            // $component() without a name only lists the available components (.list()),
            // which includes the shared library: fetch that list now, the listing is sync
            if(!name.trim())
            {
                if(level === 0 && !listsShared){ listsShared = true; await this._fetchSharedComponentNames(); }
                continue;
            }

            // Already walked on this pass? Then it is cached (or already reported missing)
            // and recursing again would loop forever on a cycle. Keyed exactly like
            // addComponentScriptToCache() so the two always agree on identity.
            const visitKey = name.replaceAll(/\\/g,'');
            if(visited.has(visitKey)){ continue; }
            visited.add(visitKey);

            // Fetch component script
            const componentScript = await this._prepareComponentScript(name);
            if(!componentScript)
            {
                console.error(`Runner::_prefetchComponentScripts(): Can't resolve component '${name}'.`);
                missing.push(name);
                continue; // nothing to cache or recurse into
            }

            preparedComponentScripts.push(componentScript);

            // Add component to cache (_componentScripts)
            this.addComponentScriptToCache(name, componentScript);
        };

        // Now walk into what those components reference themselves.
        // IMPORTANT: this loop is awaited. It used to be `forEach(async cs => await ...)`,
        // which discards the promises — so execute() carried on before the nested components
        // were cached and $component() at depth >= 2 hit an empty cache. Sequential rather
        // than Promise.all: shared-library lookups are already memoised by
        // _sharedComponentFetches, and it keeps the log readable.
        if(level < MAX_COMPONENT_DEPTH)
        {
            for(const cs of preparedComponentScripts)
            {
                const nested = await this._prefetchComponentScripts(cs, level + 1, visited);
                // Merge nested misses upward, or execute()'s pre-flight check only ever sees
                // the top level and a missing sub-component surfaces mid-run instead.
                missing.push(...nested.missing);
            }
        }
        else {
            console.error(`Runner::_prefetchComponentScript: Quit recursion after level ${MAX_COMPONENT_DEPTH}. Try to flatten your component tree.`)
        }

        return { scripts: this._componentScripts, missing: Array.from(new Set(missing)) }; // return all fetched component scripts
    }

    //// SCRIPT MODULES ////

    /** Public accessor, so apps and tests can inspect or configure the registry
     *  without reaching into a private field. */
    get modules():ModuleRegistry { return this._moduleRegistry; }

    /** Resolve the script modules this run may use.
     *
     *  Same two-phase trick as _prefetchImportAssets(): the async work (fetching a
     *  gated bundle, and any module's own init()) happens out here, so the scope —
     *  which is built synchronously — can just read the result. Never throws;
     *  a module that cannot be resolved becomes a stub that explains itself when
     *  the script touches it. */
    async _prepareModules(request:string|Script|RunnerScriptExecutionRequest):Promise<void>
    {
        const code = (typeof request === 'string')
                        ? request
                        : (Script.isScript(request))
                            ? request.code
                            : request?.script?.code;

        const catalog = (typeof request === 'object' && request !== null && 'modules' in request)
                            ? (request as RunnerScriptExecutionRequest).modules
                            : undefined;

        if(!code || !catalog?.length) return;

        // Components run on this run's modules (their scopes get the same globals), so a module a
        // component declares is loaded with the script's own. They are prefetched by now.
        const componentCode = Object.values(this._componentScripts)
            .map(s => (s as any)?.code)
            .filter((c): c is string => typeof c === 'string');

        const req = request as RunnerScriptExecutionRequest;
        this._moduleRegistry.setOptions({
            moduleApiUrl: req.moduleApiUrl ?? '',
            authToken: req.authToken,
            publishedScript: req.publishedScript,
        });

        const allCode = [code, ...componentCode].join('\n');
        await this._moduleRegistry.prepare(allCode, catalog);

        // Then let each module pull in whatever the script should be able to
        // reach synchronously. Separate from prepare() because a warm-up needs
        // to know the run — chiefly its asset proxy, which is the only way a
        // browser worker can fetch a third-party host at all. This is the last
        // async moment before the scope is built.
        // The content the app fetched for this run goes the same way: a module reads it
        // synchronously during the script, so it has to be in hand before the script starts.
        await this._moduleRegistry.warmModules({ assetProxyUrl: req.assetProxyUrl, content: req.content, code: allCode });
    }

    //// $import ASSETS ////

    /** Extract the string-literal URLs of every `$import('url'[, {...}])` in the code.
     *  Deduplicated. Only static string literals are pre-fetchable (like $component);
     *  a dynamic `$import(someVar)` is reported at call time as a cache miss. */
    _extractImportUrls(code:string):Array<string>
    {
        const urls = new Set<string>();
        const re = /\$import\s*\(\s*(['"`])([^'"`]+)\1/g;
        let m:RegExpExecArray | null;
        while((m = re.exec(code)) !== null)
        {
            const url = m[2].trim();
            if(url) urls.add(url);
        }
        return Array.from(urls);
    }

    /** Fetch (through the asset proxy) every $import() URL in the script and cache the
     *  raw payload by URL. Runs before execution so the in-scope $import() is synchronous.
     *  Already-cached URLs are skipped so editor re-runs don't re-fetch. */
    async _prefetchImportAssets(request:string|Script|RunnerScriptExecutionRequest):Promise<void>
    {
        const code = (typeof request === 'string')
                        ? request
                        : (Script.isScript(request))
                            ? request.code
                            : request?.script?.code;
        if(!code) return;

        const proxyUrl = (typeof request === 'object' && request !== null && 'assetProxyUrl' in request)
                            ? (request as RunnerScriptExecutionRequest).assetProxyUrl
                            : undefined;

        // A fetch that failed is tried again next run: the host may have been down for a moment
        const urls = this._extractImportUrls(code).filter(u => !this._importAssets[u] || this._importAssets[u].error);
        if(urls.length === 0) return;

        await Promise.all(urls.map(async (url) =>
        {
            this._importAssets[url] = await AssetImporter.fetch(url, { proxyUrl });
        }));
    }

    /** Load the data of every 'search' param with a picked value, before the run: the stored
     *  definition says where (`load`), the request's values say for which id. Already loaded
     *  URLs are skipped; a failed one is tried again */
    async _prefetchSearchData(request:string|Script|RunnerScriptExecutionRequest):Promise<void>
    {
        if (typeof request !== 'object' || request === null || Script.isScript(request)) return;
        const values = request.params ?? {};
        const params = Object.values((request.script as any)?.params ?? {}) as Array<ScriptParamData>;
        const urls = params
            .filter(p => (p?.type as string) === 'search')
            .map(p =>
            {
                const name = Object.keys(values).find(k => k.toUpperCase() === String(p.name).toUpperCase());
                return searchLoadUrl(p.schema as Record<string, any>, toSearchValue((name !== undefined) ? values[name] : (p._value ?? p.default)));
            })
            .filter((url): url is string => !!url);
        await this._fetchSearchData(urls, request);
    }

    /** After a run: the search data its params asked for and did not find. Loads it and says
     *  whether there was any, so execute() runs once more */
    async _loadMissedSearchData(request:string|RunnerScriptExecutionRequest):Promise<boolean>
    {
        const missed = [...(this.getActiveScope()?._paramManager?._missedSearchUrls ?? [])] as Array<string>;
        const urls = missed.filter(url => !this._searchData.get(url));
        if (urls.length === 0) return false;
        await this._fetchSearchData(urls, request);
        return true;
    }

    async _fetchSearchData(urls:Array<string>, request:string|Script|RunnerScriptExecutionRequest):Promise<void>
    {
        const todo = [...new Set(urls)].filter(url => !this._searchData.get(url) || this._searchData.get(url)?.error);
        if (todo.length === 0) return;

        const proxyUrl = (typeof request === 'object' && request !== null && 'assetProxyUrl' in request)
                            ? (request as RunnerScriptExecutionRequest).assetProxyUrl
                            : undefined;
        // without a proxy and outside a browser (the CLI) the data is fetched as it is
        const direct = !proxyUrl && typeof (globalThis as any).location === 'undefined';

        await Promise.all(todo.map(async (url) =>
        {
            const payload = await AssetImporter.fetch(url, { proxyUrl, direct });
            this._searchData.delete(url);
            this._searchData.set(url, payload);
        }));
        while (this._searchData.size > Runner.SEARCH_DATA_MAX)
        {
            this._searchData.delete(this._searchData.keys().next().value as string);
        }
    }

    /** Manage component script cache */
    addComponentScriptToCache(name: string, script: Script):string
    {
        // Use hash for stability, especially for name = inline code (with \n and whitespaces)
        const cleanName = name.replaceAll(/\\/g,''); // remove all escape chars
        const nameHash = hash(cleanName)
        script._component = cleanName;
        this._componentScripts[nameHash] = script;
        return nameHash;
    }

    
    /** Fetch/Prepare component script from: 
     *    
     *    - single code string 'myComponentBox = box();'
     *    - library path: '/archiyou/wall'
     *    - external library url: 'https://lib.cadcompany.com/teamx/someComponent:1.0.0'
     *    - local file path: './myComponent.js'
     *    - local file name: './myLocalComponent
     * 
     *  NOT YET: 
     *      - external file url
     * */
    async _prepareComponentScript(path?:string):Promise<Script|null>
    {
        if(!path && typeof path !== 'string'){ throw new Error(`$component('${path}')::_prefetchComponentScript(): Cannot fetch. Component name not set!`);}

        // '@author/name[:version]': the shared library, the same for own scripts as for
        // anyone else's. ':dev' is the latest script version instead.
        const authored = parseAuthoredComponentRef(path);
        if(authored)
        {
            if(authored.version === DEV_COMPONENT_VERSION)
            {
                return await this._getDevComponentScript(authored.name, authored.author);
            }
            return await this._getSharedComponentScript(authored.name, authored.author, authored.version);
        }

        // 'wall:dev' / './wall:0.6': a versioned own script, like '@me/wall:dev' / '@me/wall:0.6'
        const versioned = parseVersionedLocalComponentRef(path);
        if(versioned)
        {
            const me = this._ownComponentAuthor();
            if(versioned.version === DEV_COMPONENT_VERSION)
            {
                // A workspace name, like './wall': the linked script of that name, whoever the
                // workspace says wrote it (it can hold scripts of several accounts)
                const linked = this._linkedComponentScript(versioned.name);
                if(linked) return linked;
                return me
                    ? await this._getDevComponentScript(versioned.name, me)
                    : await this._resolveLocalComponentScript(versioned.name);
            }
            return await this._getSharedComponentScript(versioned.name, me, versioned.version);
        }

        // Local file path like './myComponent.ts' (in node) for local scripting and debug
        if(path.includes('.js'))
        {
            if(!this.inNode())
            {
                throw new Error(`$component('${path}')::_prepareComponentScript(): Cannot fetch component script from local file in the browser!`);    
            }

            // Load dynamically to avoid issues in browser
            const FS_PROMISES_LIB = 'fs/promises'; // avoid problems with older build systems preparsing import ScriptStatement
            const fs = await import(FS_PROMISES_LIB); // use promises version of fs
            const pathLib = await import('path');

            // NOTE: absolute paths are recommended - otherwise we take the working directory as root
            // There is no way to get the main script from here
            if(path[0] === '.')
            {
                path = pathLib.resolve(process.cwd(), path);
                console.warn(`$component('${path}')::_prepareComponentScript(): Resolved relative path using current working to: '${path}'`);
            }

            try {
                // Scripts are modules (not JSON)
                const data:ScriptData = (await import(path))?.default;

                if(!data){ throw new Error(`$component('${path}')::_prepareComponentScript(): Cannot read component script from file '${path}'. File is empty!`);}

                const componentScript = Script.fromData(data);
                if(!componentScript)
                {
                    throw new Error(`$component('${path}')::_prepareComponentScript(): Invalid script data in file '${path}'`);
                }
                return componentScript;
            }
            catch(e)
            { 
                throw new Error(`$component('${path}')::_prepareComponentScript(): Cannot read component script from file '${path}'. File not found`);
            }
            
        }
        else if(path.startsWith('./'))
        {
            // Local component reference like './mybox' — resolved against the
            // set of Scripts handed to runner.linkComponentScripts(). Names are
            // already lowercased by Script.fromData(), so compare lowercased.
            const localName = path.slice(2).toLowerCase();
            const resolved = await this._resolveLocalComponentScript(localName);
            if (resolved) return resolved;

            console.warn(`$component('${path}')::_prepareComponentScript(): No linked component matched local name '${localName}'.`);
            return null;
        }
        // path in format like 'archiyou/testcomponent:0.5' or 'archiyou/testcomponent' (default library)
        // or externally: 'pubv2.archiyou.com/archiyou/myscript:1.0'
        else if(Script.isPath(path))
        {
            return await this.getScriptFromUrl(path); // get library instance
        }
        else if(Script.isProbablyCode(path))
        {
            const componentScript = Script.fromData({ code: path });
            if(!componentScript)
            {
                throw new Error(`Runner::_prepareComponentScript(): Cannot create inline component from provided code`);
            }
            componentScript._inline = true; // mark as inline
            return componentScript;
        }
        else if(!path.includes('/') && !path.includes('.') && !path.includes('://'))
        {
            // Bare script name like 'timberwall' — resolve against linked component scripts
            return await this._resolveLocalComponentScript(path.toLowerCase()); // same as './name'
        }
        else {
            return null;
        }
    }

    /** '@author/name:dev': the latest script version, not a shared one.
     *    - own script: the workspace copy (possibly unsaved), else the latest stored version;
     *    - another author's: their latest working copy, if they shared it with dev access.
     *  When neither is readable (a visitor of a published configurator, or no dev access)
     *  the latest shared version is used, with a warning. */
    async _getDevComponentScript(name:string, author:string):Promise<Script|null>
    {
        const me = this._ownComponentAuthor();
        if(!me || author === me)
        {
            // When the own author is unknown, only a linked script that does not say it
            // belongs to someone else counts
            const linked = this._linkedComponentScripts.find(s => s.name === name && (!s.author || s.author === author));
            if(linked) return linked;

            const stored = await this._getRenamedComponentScript(name);
            if(stored) return stored;
        }

        const dev = await this._getSharedComponentScript(name, author, DEV_COMPONENT_VERSION);
        if(dev) return dev;

        const shared = await this._getSharedComponentScript(name, author);
        if(shared)
        {
            console.warn(`$component('@${author}/${name}:dev'): The latest script version is not readable. Using shared version ${shared.version ?? 'latest'} instead.`);
        }
        return shared;
    }

    /** Resolve a workspace-local component name ('./wall' or bare 'wall'), in order:
     *    1. a linked script with that name (the editor's workspace);
     *    2. a linked script that USED to have that name — it was renamed, and the
     *       referencing script still uses the old one (see _getRenamedComponentScript);
     *    3. the author's shared library (a published configurator) — which is itself
     *       rename-aware server-side. */
    async _resolveLocalComponentScript(localName:string):Promise<Script|null>
    {
        const linked = this._linkedComponentScript(localName);
        if (linked)
        {
            return linked;
        }

        const renamed = await this._getRenamedComponentScript(localName);
        if (renamed) return renamed;

        const shared = await this._getSharedComponentScript(localName);
        if (shared && this._linkedComponentScripts.length > 0)
        {
            // In the editor an own script should never come from the shared library: that is
            // a released version, not the latest code. Only reached without a (valid) login.
            console.warn(`$component('./${localName}')::_resolveLocalComponentScript(): Not in your workspace. Using shared version ${shared.version ?? 'latest'}, which may be older than your latest code.`);
        }
        return shared;
    }

    //// COMPONENTS FROM THE AUTHOR'S SHARED LIBRARY ////

    /** The shared-library fallback for this run, or null when the request cannot describe
     *  one. Needs both halves: where the backend is (componentLibraryUrl, possibly '' for
     *  a root-relative same-origin call) and whose workspace to look in (the script's
     *  author). A Script/string request carries neither, so those never get a fallback. */
    _getComponentLibraryFromRequest(request:string|Script|RunnerScriptExecutionRequest):{ url:string; author?:string; authToken?:string; fileId?:string }|null
    {
        if(typeof request !== 'object' || request === null || Script.isScript(request)) return null;

        const req = request as RunnerScriptExecutionRequest;
        const url = req.componentLibraryUrl;
        if(typeof url !== 'string') return null; // not '!url' — '' is a valid (same-origin) base

        // No author (a new or not yet synced script): bare names have no library to fall back
        // to, but '@author/name' still does
        const author = (req.script as any)?.author;
        return {
            url,
            author: (typeof author === 'string' && author) ? author.toLowerCase() : undefined,
            authToken: req.authToken,
            fileId: (req.script as any)?.fileId,
        };
    }

    /** Rename fallback for linked (workspace) components.
     *
     *  A script references its components by name, so renaming a component breaks every
     *  script that still uses the old name. Name history lives server-side (each version
     *  row keeps the name it was saved under), so ask the author's own store which file
     *  carried `localName` and take the linked script with that same fileId — the latest
     *  (possibly unsaved) working copy. If that file is not linked, the stored latest
     *  version is used instead.
     *
     *  Owner-only route, so it needs the run's authToken and linked scripts (i.e. the
     *  author working in the editor). Returns null (never throws) on any failure. */
    async _getRenamedComponentScript(localName:string):Promise<Script|null>
    {
        const lib = this._componentLibrary;
        if(!lib?.author || !lib.authToken || this._linkedComponentScripts.length === 0) return null;

        const cacheKey = `${lib.author}/${localName}`;
        const url = `${lib.url}/scripts/${encodeURIComponent(lib.author)}/by-name/${encodeURIComponent(localName)}`;

        this._renamedComponentFetches[cacheKey] ??= (async ():Promise<ScriptData|null> =>
        {
            try
            {
                const res = await fetch(url, { headers: { Authorization: `Bearer ${lib.authToken}` } });
                if(!res.ok) return null; // 404: no script ever had this name
                const body = await res.json();
                const data = body?.data ?? body; // owner routes return ScriptData raw
                return data?.fileId ? data : null;
            }
            catch(e)
            {
                console.error(`$component('./${localName}')::_getRenamedComponentScript(): Failed to fetch '${url}': ${(e as Error)?.message ?? e}`);
                return null;
            }
        })();

        const data = await this._renamedComponentFetches[cacheKey];
        // The running script itself used to have this name: never import it into itself.
        if(!data || data.fileId === lib.fileId) return null;

        const script = this._linkedComponentScripts.find(s => s.fileId === data.fileId) ?? Script.fromData(data);
        if(!script) return null;

        // Not renamed, just not linked: the latest stored version of the own script
        if(script.name === localName)
        {
            return script;
        }

        console.warn(`$component('./${localName}')::_getRenamedComponentScript(): '${localName}' was renamed to '${script.name}'. Using its latest version — update the reference to $component('./${script.name}').`);
        return script;
    }

    /** Fetch a component the author shared, by its local name — how a published
     *  configurator resolves $component('./timberwall') for a visitor who has no copy of
     *  the author's workspace. Publishing shares the referenced components automatically
     *  (see the editor's component-sharing service), which grants read access WITHOUT
     *  making them configurators of their own.
     *
     *  Resolves to the LATEST shared version, so re-sharing a component updates every
     *  configurator that uses it. Returns null (never throws) on any failure — an
     *  unresolvable component is reported by the caller as a missing component. */
    async _getSharedComponentScript(localName:string, author?:string, version?:string):Promise<Script|null>
    {
        const lib = this._componentLibrary;
        author ??= lib?.author;
        if(!lib || !author) return null;

        const nameAndVersion = version ? `${localName}:${version}` : localName;
        const cacheKey = `${author}/${nameAndVersion}`;
        if(this._sharedComponentFetches[cacheKey]) return this._sharedComponentFetches[cacheKey];

        const url = `${lib.url}/scripts/shared/${encodeURIComponent(author)}/${encodeURIComponent(localName)}${version ? `:${encodeURIComponent(version)}` : ''}`;

        const fetching = (async ():Promise<Script|null> =>
        {
            try
            {
                // A token lets a share restricted to this user (onlyUsers) through
                const res = await fetch(url, lib.authToken ? { headers: { Authorization: `Bearer ${lib.authToken}` } } : undefined);
                if(!res.ok)
                {
                    // 404 = never shared; 403 = shared but restricted with onlyUsers.
                    console.error(`$component('./${localName}')::_getSharedComponentScript(): '${author}/${nameAndVersion}' is not readable (HTTP ${res.status}). The author must share it for this configurator to work.`);
                    return null;
                }
                const body = await res.json();
                const data = body?.data ?? body; // library GETs wrap in { success, data }
                const script = Script.fromData(data);
                if(!script)
                {
                    console.error(`$component('./${localName}')::_getSharedComponentScript(): Invalid script data returned by '${url}'.`);
                    return null;
                }
                console.info(`$component('./${localName}'): using shared '${author}/${script.name}:${script.version ?? 'latest'}'`);
                return script;
            }
            catch(e)
            {
                console.error(`$component('./${localName}')::_getSharedComponentScript(): Failed to fetch '${url}': ${(e as Error)?.message ?? e}`);
                return null;
            }
        })();

        this._sharedComponentFetches[cacheKey] = fetching;
        return fetching;
    }

    /** The version of an authored component ('@author/name[:version]') this run has, that can have
     *  published something: 'author/name:1.2.0'. Null for others: a local or linked script and
     *  ':dev' published nothing, nor did a script that is no component by its manifest. */
    _publishedVersionOf(ref:string):{ author:string, name:string, version:string, key:string }|null
    {
        const authored = parseAuthoredComponentRef(ref);
        const script = this.getComponentScriptFromCache(ref);
        if(!authored || authored.version === DEV_COMPONENT_VERSION || !this._componentLibrary || !script?.version){ return null; }
        if(script.manifest()?.component === null){ return null; }
        const name = script.name ?? authored.name;
        return { author: authored.author, name, version: script.version, key: `${authored.author}/${name}:${script.version}` };
    }

    /** Asked by $component(...).parts() and summary(): whether what the component published still
     *  has to be fetched. A run cannot wait, so it stops there and starts again with it
     *  (_loadMissedPublishedParts()). */
    missesPublishedParts(ref:string):boolean
    {
        const key = ref.replaceAll(/\\/g,'');
        const version = this._publishedVersionOf(key);
        if(!version || this._publishedPartsOf[key] === version.key){ return false; }
        this._missedPublishedParts.add(key);
        return true;
    }

    /** Whether this run asked for published data it did not have: it starts again, so what it
     *  gives now is not kept or reported */
    hasMissedPublishedParts():boolean
    {
        return this._missedPublishedParts.size > 0;
    }

    /** After a run: fetch the published data it missed, true when it has to run again. That of all
     *  its components at once, so it starts again only once. Kept by version: a next run has it. */
    private async _loadMissedPublishedParts():Promise<boolean>
    {
        if(!this.hasMissedPublishedParts()){ return false; }
        const refs = [...new Set([...this._missedPublishedParts, ...this._componentRefs])];
        this._missedPublishedParts = new Set();
        await Promise.all(refs.map(ref => this._fetchPublishedParts(ref)));
        return true;
    }

    /** Fetch what an authored component published per preset, for the version of it this run has
     *  (GET /snapshots/...) */
    async _fetchPublishedParts(ref:string):Promise<void>
    {
        const version = this._publishedVersionOf(ref);
        const lib = this._componentLibrary;
        if(!version || !lib || this._publishedPartsOf[ref] === version.key){ return; }
        const { key } = version;
        this._publishedPartsOf[ref] = key;
        this._publishedParts[ref] = await (async () =>
        {
            try
            {
                const url = `${lib.url}/snapshots/${encodeURIComponent(version.author)}/${encodeURIComponent(version.name)}:${encodeURIComponent(version.version)}`;
                const res = await fetch(url, lib.authToken ? { headers: { Authorization: `Bearer ${lib.authToken}` } } : undefined);
                if(!res.ok){ return null; }
                const body = await res.json();
                return Array.isArray(body?.data) ? body.data : null;
            }
            catch(e)
            {
                console.warn(`$component('${ref}'): could not fetch its published parts (${key}): ${(e as Error)?.message ?? e}`);
                return null;
            }
        })();
    }

    /** Give the design tables of a component (see execution/DesignTable.ts), so that
     *  `$component(ref).pipeline(p).lookup(table)` reads them instead of running it. By the name
     *  the component is asked for: 'frame' for './frame', '@author/name:1.0.0' for a library one. */
    setDesignTables(ref:string, tables:Array<DesignTableData>|null):this
    {
        const key = Runner._designKey(ref);
        if(tables === null){ delete this._designTables[key]; return this; }
        const wrong = tables.map(designTableError).find(Boolean);
        if(wrong){ throw new Error(`Runner::setDesignTables('${ref}'): ${wrong}`); }
        this._designTables[key] = tables;
        return this;
    }

    /** The design tables given for a component, or null */
    getDesignTables(ref:string):Array<DesignTableData>|null
    {
        return this._designTables[Runner._designKey(ref)] ?? null;
    }

    static _designKey(ref:string):string
    {
        return String(ref ?? '').trim().replaceAll(/\\/g, '').replace(/^\.\//, '').replace(/\.(js|json)$/i, '').toLowerCase();
    }

    /** What an authored component published per preset (see _fetchPublishedParts()), or null */
    getPublishedParts(ref:string):Array<PublishedPreset>|null
    {
        return this._publishedParts[ref.replaceAll(/\\/g,'')] ?? null;
    }

    /** Get component from cache in componentScripts 
     *  Cache needs to be filled by this._prefetchComponentScripts()
    */
    getComponentScriptFromCache(name:string):Script|null
    {
        const cleanName = name.replaceAll(/\\/g,''); // remove all escape chars
        const nameHash = hash(cleanName);
        if(!this._componentScripts[nameHash])
        {
            console.warn(`Runner::getComponentScriptFromCache(): Component script '${name}' [hash=${nameHash}] not found in cache. `);

            return null;
        }
        return this._componentScripts[nameHash];
    }

    //// COMPONENT EXECUTION RESULT CACHE ////

    /* $component() is executed synchronously, once per call site, in a throwaway scope. Two
       identical calls therefore ran the same script twice - which for a wall repeated across
       a facade is the dominant cost of the whole run. The cache below memoises the raw
       RunnerScriptExecutionResult so the second call only has to re-import the outputs.

       Correctness rests on the key: it must cover EVERYTHING the component's outputs can
       depend on, because nothing else invalidates it. See _componentResultCacheKey().

       What it cannot see is a component that is not a pure function of its inputs (reading a
       $import()ed asset that changed under it, or a module with its own state). Those call
       $component(..).noCache(). */

    /** Cache identity for one component activation.
     *
     *  - component  the reference/label. Not cosmetic: toComponentGraph() prefixes every
     *               scene node name with it, so two labels are two different trees.
     *  - code       the component's own source, so an edit in the editor misses by itself
     *               (the prefetch overwrites _componentScripts with the new code each run).
     *  - params     what the caller passed in. Key-order-insensitive, see stableStringify.
     *  - pipelineArgs  another house around the same frame is another calculation.
     *  - env        and so is another site or building.
     *  - outputs    a request for fewer outputs must not be served the fuller result, and
     *               vice versa. Sorted: order carries no meaning. (Only the parts table is
     *               shared across outputs, see _componentDataKey().)
     *  - kernel/units  the same code models differently under brep and mesh.
     *  - modelUnits  the same numbers are other lengths in inches than in millimeters, and
     *               every dimension and doc scale follows them.
     *  - docUnitSystem  the documents' system for the run; their text follows it.
     *  - locale     the words and number formats of its tables follow the user's language.
     *  - content    which version of each sheet or make database it was given.
     *
     *  A document otherwise follows the model's units(), which the component's code sets.
     */
    _componentResultCacheKey(script:Script, request:RunnerScriptExecutionRequest):string
    {
        return hash(stableStringify({
            component: request.component ?? '',
            code: script?.code ?? '',
            params: request.params ?? {},
            pipelineArgs: request.pipelineArgs ?? {},
            env: request.env ?? {},
            outputs: [...(request.outputs ?? [])].sort(),
            kernel: request.kernel ?? '',
            unitSystem: request.unitSystem ?? '',
            modelUnits: request.modelUnits ?? '',
            docUnitSystem: request.docUnitSystem ?? '',
            locale: request.locale ?? '',
            // a new snapshot of a sheet or the make database is other input
            content: Object.entries(request.content ?? {}).map(([key, item]: [string, any]) => `${key}@${item?.version ?? ''}`).sort(),
        }));
    }

    /** Memoised result for a key, or null. A hit is refreshed to the most-recent end so the
     *  eviction in addComponentResultToCache() drops what is genuinely least used. */
    getComponentResultFromCache(key:string):RunnerScriptExecutionResult|null
    {
        const hit = this._componentResults.get(key);
        if(!hit){ return null; }
        this._componentResults.delete(key);
        this._componentResults.set(key, hit);
        return hit;
    }

    /** Memoise a component result. Errors are never cached: a component that threw must get
     *  another chance next run, otherwise a transient failure sticks for the session. */
    addComponentResultToCache(key:string, result:RunnerScriptExecutionResult):void
    {
        if(!result || result.status === 'error'){ return; }

        this._componentResults.delete(key); // re-insert at the recent end
        this._componentResults.set(key, result);

        while(this._componentResults.size > this.maxComponentResults)
        {
            const oldest = this._componentResults.keys().next().value as string;
            this._componentResults.delete(oldest);
        }
    }

    /** Drop one memoised result, or the whole cache when no key is given. */
    clearComponentResultCache(key?:string):this
    {
        if(key === undefined)
        {
            this._componentResults.clear();
            this._componentDataCells.clear();
        }
        else {
            this._componentResults.delete(key);
        }
        return this;
    }

    /** The parts table of a component activation, by _componentDataKey(): the JSON cell a run
     *  with componentDataCodeQuiet() made along with its documents, so parts() of the same
     *  activation does not run the component again. Capped like the results. */
    private _componentDataCells: Map<string, string> = new Map();

    /** Identity of a component activation whatever outputs are asked of it: the parts table is
     *  made at the end of the main code, before any pipeline, so it is the same for every set of
     *  outputs. The preset is in it as well: make.componentData() names it. */
    _componentDataKey(script:Script, request:RunnerScriptExecutionRequest):string
    {
        return hash(`${this._componentResultCacheKey(script, { ...request, outputs: [] })}|${request.preset ?? ''}`);
    }

    getComponentDataFromCache(key:string):string|null
    {
        const cell = this._componentDataCells.get(key);
        if(cell === undefined){ return null; }
        this._componentDataCells.delete(key);
        this._componentDataCells.set(key, cell);
        return cell;
    }

    addComponentDataToCache(key:string, cell:string):void
    {
        this._componentDataCells.delete(key);
        this._componentDataCells.set(key, cell);
        while(this._componentDataCells.size > Math.max(this.maxComponentResults, 1))
        {
            this._componentDataCells.delete(this._componentDataCells.keys().next().value as string);
        }
    }

    /** Number of memoised component results. For tests and debugging. */
    get componentResultCacheSize():number { return this._componentResults.size; }

    /** Build the ArchiyouStateData payload for a finished execution scope.
     *  Delegates to Modeler.toArchiyouState so Modeler.toGLB embeds the
     *  identical state in GLB extras. */
    private _buildArchiyouState(scope: RunnerScriptScope): ArchiyouStateData
    {
        const annotations = scope._archiyou?.annotator?.getAnnotationsData?.() ?? [];
        // Only emit managed-handle ops and interactive-shape paths for the main scope
        // to avoid contaminating the registry / leaking component-scope interactions.
        const managedHandles = scope._main
            ? (scope._archiyou?.interactor?.getManagedHandlesData?.() ?? [])
            : [];
        const interactiveShapes = scope._main
            ? (scope._archiyou?.interactor?.interactivePaths?.() ?? [])
            : [];
        // Params/presets the script defined this run (main scope only) — merged
        // into the param menu by the app. Code is the source of truth.
        const managedParams = scope._main
            ? (scope._paramManager?.getManagedParams?.() ?? undefined)
            : undefined;
        const managedPresets = scope._main
            ? (scope._paramManager?.getDefinedPresets?.() ?? undefined)
            : undefined;
        // Dynamic param behaviours (enableIf/visibleIf/...) — separate channel from
        // managedParams so decorating a UI-authored param never flips it programmatic.
        const managedBehaviours = scope._main
            ? (scope._paramManager?.getManagedBehaviours?.() ?? undefined)
            : undefined;
        // Values written with $PARAMS.NAME.set()/push(): again their own channel, since a
        // value is not a definition
        const managedValues = scope._main
            ? (scope._paramManager?.getManagedValues?.() ?? undefined)
            : undefined;

        const state = scope.modeler?.toArchiyouState?.(annotations, managedHandles, interactiveShapes)
            ?? { scenegraph: undefined, annotations, managedHandles, interactiveShapes };
        state.managedParams = managedParams;
        state.managedPresets = managedPresets;
        state.managedBehaviours = managedBehaviours;
        state.managedValues = managedValues;

        /*  Instructables, resolved. Only the main scope: a component's manual is its own
            business and would otherwise be merged into the host's step list. Wrapped so one
            bad instructable cannot fail a run that is otherwise fine — resolving touches the
            scene, and a manual is never the reason someone pressed run. */
        if (scope._main)
        {
            try
            {
                const instructs = scope._archiyou?.docs?._instructs ?? [];
                if (instructs.length) { state.instruct = instructs.map((i: any) => i.toData()) }
            }
            catch (e)
            {
                console.warn(`Runner::_buildArchiyouState(): could not resolve an instructable: ${e}`);
            }

            // declarations only, nothing resolved; and only when the script used the animator
            const animator = scope._archiyou?.animator;
            if (animator?.names().length) { state.animations = animator.info() }
        }

        return state;
    }

    //// EXECUTION UTILS ////

    /** Execute from URL of Archiyou library */
    async executeUrl(url:string, params?:Record<string,ScriptParamData>, outputs?:Array<string>):Promise<RunnerScriptExecutionResult>
    {
        const script = await this.getScriptFromUrl(url);
        if(!script){ throw new Error(`Runner::executeUrl(): Script not found at URL '${url}'`);}


        const request:RunnerScriptExecutionRequest = {
            kernel: 'mesh',
            script: script,
            params: params || Object.values(script.params).reduce((agg, p) => { agg[p.name] = p.default; return agg; }, {}), // use default param values if not provided
            outputs: outputs || this.DEFAULT_OUTPUTS, // default output
        };
        
        const r = await this.executeInScriptStatements(request); // execute script in active scope
        return r;
    }

    getDefaultComponentLibraryUrl():string
    {
        return process.env.COMPONENT_LIBRARY_URL || 'http://localhost:4000';
    }

    /** Get a script directly from URL
     * We need to parse the url to get the library address and that of the script */
    async getScriptFromUrl(url:string):Promise<Script>
    {
        const libUrl = this._getLibUrlFromScriptUrl(url);

        if(!libUrl){ throw new Error(`Runner::getScriptFromUrl(): Cannot extract library URL from script URL '${url}'`); }

        const _LibraryConnector = (globalThis as any).LibraryConnector; // TODO: LibraryConnector not yet implemented
        const library = new _LibraryConnector(libUrl);
        await library.connect();
        return await library.getScriptFromUrl(url); // get script from library
    }

    _getLibUrlFromScriptUrl(url:string):string|null
    {
        const match = url.match(/^(.*\/)([^\/]+)$/);
        return match ? match[1] : null;
    }

    _getScriptPathFromScriptUrl(url:string):string|null
    {
        const match = url.match(/^(.*\/)([^\/]+)$/);
        return match ? match[2] : null;
    }

    //// RESULTS ////

    /** `withBbox` false: no meta.bbox. A component's run is measured after its pipelines, so its
     *  scene holds all the lines of its drawings too: for the working drawings of a detailed
     *  house that was 15,000 curve measurements (0.6 s of 5.4) for a bbox nobody reads. */
    _addMetaToResult(scope:RunnerScriptScope, request:RunnerScriptExecutionRequest, result:RunnerScriptExecutionResult, withBbox:boolean = true):RunnerScriptExecutionResult
    {
        const shapes = scope.modeler.all();
        const bbox = (withBbox && shapes.length) ? shapes.bbox() : undefined;
        const bboxArr = bbox ? bbox.min().toArray().concat(bbox.max().toArray()) : undefined;

        // Add meta info to result
        result.meta = {
            units: scope.modeler.units(),
            docs : scope.docs.docs(), // available doc names
            // read off the module, not the scope: `scope.animator` would make one
            animations: scope._archiyou?.animator?.names() ?? [], // declared animation names
            pipelines: this.getPipelineNames(scope),  // names of defined pipelines
            ...this._pipelineArgsMeta(scope),
            ...this._designsMeta(scope),
            tables: scope.calc.getTableNames(), // names of available tables
            metrics : scope.calc.getMetricNames(),
            ...this._declaredMeta(scope),
            anchorsAt: anchorPlaces(scope.modeler?._anchorSet ?? []),
            bbox : bboxArr, 
            numShapes: shapes.length,
        } as ScriptMeta;

        return result;
    }

    /** meta.params, presets and component: what the script says it is, for its manifest
     *  (execution/manifest.ts) */
    _declaredMeta(scope:RunnerScriptScope):Pick<ScriptMeta, 'params'|'presets'|'component'|'anchors'>
    {
        const manager = (scope as any)._paramManager;
        const presets = Object.fromEntries(Object.keys(manager?.getDefinedPresets?.() ?? {})
            .map(name => [name, { values: manager.presetValues(name) ?? {}, options: { ...manager.presetOptions(name) } }]));
        return {
            params: (manager?.getParams?.() ?? []).map((p:any) => p.name).filter(Boolean),
            presets,
            component: scope.make?.declaredComponent?.(Object.values(presets).some(p => !!p.options.component)) ?? null,
            anchors: anchorsInfo(scope.modeler?._anchorSet ?? []),
        };
    }

    /** meta.designs: the tables pipelines ask to be worked out over a range (Pipeline.tabulate()) */
    _designsMeta(scope:RunnerScriptScope):Pick<ScriptMeta, 'designs'>
    {
        const withDesigns = this.getPipelines(scope).filter(p => p.designDefinitions().length > 0);
        if(!withDesigns.length){ return {}; }
        // which of the inputs are params of the script, and what they are when nothing gives them:
        // a param defined in code is only known while the script runs
        const defined:Array<any> = ((scope as any)._paramManager?.getParams?.() ?? []).map((p:any) => p.toData?.() ?? p);
        const paramsOf = (names:Array<string>) => Object.fromEntries(names
            .map(name => defined.find(p => p?.name === name)).filter(Boolean)
            .map(p => [p.name, { ...(p.default !== undefined ? { default: p.default } : {}), ...(p.units ? { units: p.units } : {}), ...(p.label ? { label: p.label } : {}) }]));
        return { designs: Object.fromEntries(withDesigns.map(p => [p.name, p.designDefinitions().map(d => ({ ...d, params: paramsOf(Object.keys(d.over)) }))])) };
    }

    /** meta.designs[..].inputs: everything this run went by, for who works a table out from it
     *  (makeDesignTables()): a lookup may only answer where these are the same */
    _addDesignInputs(scope:RunnerScriptScope, result:RunnerScriptExecutionResult):void
    {
        const designs = result.meta?.designs;
        if(!designs){ return; }
        const plain = (v:any) => (v === null || ['number', 'string', 'boolean'].includes(typeof v)) ? v : JSON.stringify(v ?? null);
        const defined:Array<any> = ((scope as any)._paramManager?.getParams?.() ?? []).map((p:any) => p.toData?.() ?? p);
        const params = Object.fromEntries(defined.filter(p => p?.name)
            .map(p => [p.name, plain((scope as any)['$' + p.name] ?? p._value ?? p.default ?? null)]));
        const env = (scope as any)._env as Env|undefined;
        const read = env?.wasRead() ?? { names: {}, all: false };
        this.getPipelines(scope).filter(p => designs[p.name]).forEach(p =>
        {
            let args:PipelineDesignInputs['args'] = {};
            // an argument nobody gave and without a default: the run said so itself
            try
            {
                args = Object.fromEntries(p.args().map(a => [a.name, { value: a.value, ...(a.from ? { from: a.from } : {}),
                    ...(a.default !== undefined ? { default: a.default } : {}), ...(a.units ? { units: a.units } : {}) }]));
            }
            catch(e){ /* no inputs for this pipeline */ }
            const paramDefaults = Object.fromEntries(defined.filter(p => p?.name).map(p => [p.name, plain(p.default ?? null)]));
            const inputs:PipelineDesignInputs = { params, paramDefaults, args, env: read.names, ...(read.all ? { envAll: true, envGiven: env!.values() } : {}) };
            designs[p.name] = designs[p.name]!.map(d => ({ ...d, inputs }));
        });
    }

    /** meta.pipelineArgs: the arguments of the pipelines that take any */
    _pipelineArgsMeta(scope:RunnerScriptScope):Pick<ScriptMeta, 'pipelineArgs'>
    {
        const withArgs = this.getPipelines(scope).filter(p => p.argDefinitions().length > 0);
        return withArgs.length
            ? { pipelineArgs: Object.fromEntries(withArgs.map(p => [p.name, p.argDefinitions()])) }
            : {};
    }

    /** Get results out of local execution scope  
     *  This function is bound to the scope - so 'this' is the execution scope
    */
    async getScopeResults(scope:RunnerScriptScope, request:RunnerScriptExecutionRequest):Promise<RunnerScriptExecutionResult>
    {
        const result = {} as RunnerScriptExecutionResult;

        // Basic data
        result.created = new Date();
        result.status = 'success'; // if this method is run, this means no errors were thrown
        result.request = request; // Keep the original request
        result.errors = []; // no errors by definition
        // TODO: more duration to Runner
        //result.duration = scope.modeler._duration; // duration of the last operation

        // Pipelines the script shows in the model (Pipeline.show()): before the state and the
        // outputs read the scene
        if(scope._main) await this._showPipelines(scope);

        // Archiyou state data: scenegraph (path-keyed) + annotations.
        // The viewer and scene-navigator reconcile against this on every run.
        result.state = this._buildArchiyouState(scope);

        // Meta
        this._addMetaToResult(scope, request, result);
        
        // Outputs (needs to be after meta, because we need that info)
        if(request.outputs)
        {
            // NOTE: we supply result instead of result.meta, because warnings can be added
            result.outputs = await this.getScopeResultOutputs(scope, request, result);
        }
        else {
            throw new Error(`Runner::getScopeResults(): No outputs requested`);
        }
        // after the outputs: what a pipeline read it read while it ran for them
        if(scope._main) this._addDesignInputs(scope, result);

        // What the modules read and offer. Main scope only: a pipeline's sub-scope is the
        // same run, and its modules' reports are the run's.
        if(scope._main) this._addModuleReportToResult(request, result);

        // Output console messages
        const DEFAULT_OUTPUT_MESSAGES = ['user'] as Array<ConsoleMessageType>
        const messagesToOutput = (Array.isArray(request.messages)) 
                                    ? request.messages 
                                    : DEFAULT_OUTPUT_MESSAGES; // default messages to output
        // add buffered messages of given types
        result.messages = scope.console.getBufferedMessages(messagesToOutput);

        return result;
    }


    /** result.used from the modules' reports (AyModule.report).
     *  `used` is described from the content the run was handed, without the bytes —
     *  a key the run was not handed is a module's mistake, and is left out. */
    _addModuleReportToResult(request:RunnerScriptExecutionRequest, result:RunnerScriptExecutionResult):void
    {
        const { used } = this._moduleRegistry.report();
        const described = used.flatMap((key) =>
        {
            const item = request.content?.[key];
            if(!item) return [];
            const use:RunnerContentUse = { kind: item.kind, id: item.id, via: item.via };
            if(item.title) use.title = item.title;
            if(item.keyName) use.keyName = item.keyName;
            if(item.version) use.version = item.version;
            return [use];
        });
        if(described.length) result.used = described;
    }

    /** Get results from local execution scope based on 
     *  request.outputs paths
     *  We gather result by pipeline, because we can have multiple pipelines in the request that need to be run
     * 
     *  @scope - execution scope to get results from
     *  @request - execution request with outputs
     * 
     *  @returns - Array of ScriptOutputData with path and output data { path: ScriptOutputPath, output: any }
     * 
     *  NOTE: There is a recursive aspect here, because in the default pipeline (main scope) we run pipelines first 
     *      in a seperate scope and get its results. Here this function is used too.
    */
    async getScopeResultOutputs(scope:RunnerScriptScope,
            request:RunnerScriptExecutionRequest,
            result:RunnerScriptExecutionResult):Promise<Array<ScriptOutputData>>
    {
        // Arguments for a pipeline the script does not have would otherwise be silently dropped
        Object.keys(request.pipelineArgs ?? {})
            .filter(name => !this.getPipelineByName(name, scope))
            .forEach(name => (result.warnings ??= []).push(`Arguments given for pipeline '${name}', but there is no such pipeline in this script. Its pipelines: ${this.getPipelineNames(scope).join(', ') || '(none)'}`));

        // The pipeline names come from the requested paths: a pipeline's wildcards ('drawings/docs/*/svg')
        // can only be resolved after it ran. 'default' comes first, so what pipelines make can never
        // end up in the model's outputs.
        const pipelineNames = new ScriptOutputManager().loadRequest(request, undefined, false).getRequestedPipelines();

        const outputs = await pipelineNames.reduce(
            async (acc, name) => [...await acc, ...await this._exportPipeline(scope, request, name, result)],
            Promise.resolve([] as Array<ScriptOutputData>));

        // A pipeline that ran for a document (or .show()) and failed: without a word the document
        // is just empty. One asked for by its own path has its warning already
        this._failedPipelines(scope)
            .filter(warning => !(result.warnings ?? []).includes(warning))
            .forEach(warning => (result.warnings ??= []).push(warning));

        return outputs;
    }

    /** A line for each pipeline that ran and failed */
    _failedPipelines(scope:RunnerScriptScope):Array<string>
    {
        return this.getPipelines(scope)
            .filter(p => p.error())
            .map(p => `Pipeline '${p.name}' failed: ${this._describeThrown(p.error())}`);
    }

    /** Run the pipelines the script shows (Pipeline.show()) and put copies of what they made in
     *  the model, with their dimensions. All run first, so one does not see another's copies.
     *  A failing one is reported by its run (onError) and shows nothing. */
    async _showPipelines(scope:RunnerScriptScope):Promise<void>
    {
        const shown = this.getPipelines(scope).filter(p => p._show);
        await shown.reduce(async (prev, p) => { await prev; await p.run(scope, scope._archiyou); }, Promise.resolve());

        const annotator = scope._archiyou?.annotator;
        shown
            .map(p => ({ pipeline: p, run: p.result() }))
            .filter(({ run }) => run && !run.error && run.output)
            .forEach(({ pipeline, run }) =>
            {
                scope.modeler.showPipelineScene(pipeline.name, run.output);
                if(run.annotations.length && annotator){ annotator.setAnnotations([...annotator.getAnnotations(), ...run.annotations]) }
                scope._archiyou?.console?.info?.(`Pipeline '${pipeline.name}' is shown in the model (.show()): take it out when the pipeline is done`);
            });
    }

    /** Export the requested outputs of one pipeline. A named one runs first (once), and its
     *  outputs are what it has: its own scene, its documents, the tables and metrics it made */
    async _exportPipeline(scope:RunnerScriptScope, request:RunnerScriptExecutionRequest, name:string, result:RunnerScriptExecutionResult):Promise<Array<ScriptOutputData>>
    {
        if(name === 'default')
        {
            return [
                ...await this._exportPipelineModels(scope, request, name, result),
                ...await this._exportPipelineMetrics(scope, request, name, result),
                ...await this._exportPipelineTables(scope, request, name, result),
                ...await this._exportPipelineDocs(scope, request, name, result),
                ...await this._exportPipelineData(scope, request, name, result),
            ];
        }

        result.warnings ??= [];
        const pipeline = this.getPipelineByName(name, scope);
        if(!pipeline)
        {
            const warning = `There is no pipeline '${name}' in this script. Its pipelines: ${this.getPipelineNames(scope).join(', ') || '(none)'}`;
            console.warn(`Runner::_exportPipeline(): ${warning}`);
            result.warnings.push(warning);
            return [];
        }

        await pipeline.run(scope, scope._archiyou);
        const run = pipeline.result();
        if(run.error)
        {
            result.warnings.push(`Pipeline '${name}' failed: ${this._describeThrown(run.error)}`);
            return [];
        }

        // Only this pipeline's paths. step and buffer come from the kernel's own scene, not
        // the pipeline's: those are for the model only
        const legacyFormat = (path:string) => /^[^/]+\/model\/(step|buffer)(\?|$)/.test(path);
        const paths = new ScriptOutputManager().loadRequest(request, undefined, false).getRequestedPathsOfPipeline(name);
        paths.filter(legacyFormat).forEach(path => result.warnings.push(`'${path}': this format is only made for the model ('default/model/...')`));

        const pipelineRequest = { ...request, outputs: paths.filter(path => !legacyFormat(path)) };
        const pipelineResult = { ...result, meta: this._pipelineMeta(scope, pipeline, result.meta) } as RunnerScriptExecutionResult;

        const models = run.output
            ? await scope.modeler.withScene(run.output, () => this._exportPipelineModels(scope, pipelineRequest, name, pipelineResult), run.annotations)
            : [];

        return [
            ...models,
            ...await this._exportPipelineMetrics(scope, pipelineRequest, name, pipelineResult),
            ...await this._exportPipelineTables(scope, pipelineRequest, name, pipelineResult),
            ...await this._exportPipelineDocs(scope, pipelineRequest, name, pipelineResult),
            ...await this._exportPipelineData(scope, pipelineRequest, name, pipelineResult, pipeline),
        ];
    }

    /** What a pipeline has to output: the documents bound to it or made in it, the tables and
     *  metrics it made */
    _pipelineMeta(scope:RunnerScriptScope, pipeline:Pipeline, meta?:ScriptMeta):ScriptMeta
    {
        const created = pipeline.result()?.created ?? { docs: [], tables: [], metrics: [] };
        const boundDocs = (scope.docs as Docs)?._pipelineDocs?.(pipeline.name) ?? [];
        return {
            ...(meta ?? {}),
            docs: [...new Set([...boundDocs, ...created.docs])],
            tables: created.tables,
            metrics: created.metrics,
            pipelines: [],
        } as ScriptMeta;
    }

    /**
     * Get results out of local execution scope synchronously for Components
     * For special cases like importing components we want to avoid async methods  */
    getScopeResultsComponent(scope:any, request:RunnerScriptExecutionRequest):RunnerScriptExecutionResult
    {
        const result = {} as RunnerScriptExecutionResult;

        this._addMetaToResult(scope, request, result, false); // a component's meta has no bbox: see there

        // Param definitions, for RunnerComponentImporter.info()
        result.params = (scope._paramManager?.getParams?.() ?? []).map((p:any) => p.toData?.() ?? p);
        // The presets its code declares ($PARAMS.preset()), for RunnerComponentImporter.preset()
        (result as any).presets = scope._paramManager?.getDefinedPresets?.() ?? {};

        // Outputs
        if(request.outputs)
        {
            result.outputs = this.getScopeResultOutputsInternal(scope, request, result);
            // a document's pipeline that failed: RunnerComponentImporter says so in the script that uses it
            const failed = this._failedPipelines(scope);
            if(failed.length){ result.warnings = [...(result.warnings ?? []), ...failed]; }
        }
        return result;
    }

        
    /** Export models from given scope, pipeline and using output paths in request.outputs and place in ExecutionResult tree */
    async _exportPipelineModels(scope:RunnerScriptScope, request:RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult):Promise<Array<ScriptOutputData>>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request, result);
        const outputPaths = outputManager.getOutputsByPipelineCategory(pipeline, 'model') as Array<ScriptOutputPath>;

        if (outputPaths.length === 0)
        {
            console.warn(`Runner::_exportPipelineModels(): No output paths found for pipeline '${pipeline}'`);
            return [];
        }

        const outputs = [] as Array<ScriptOutputData>;

        for(let m = 0; m < outputPaths.length; m++)
        {
            const outputPath = outputPaths[m] as ScriptOutputPath;
            const startNumOutputs = outputs.length;

            const outputPathData = outputPath.toData();
            let outp:any;
        
            switch(outputPath.format as ScriptOutputFormatModel)
            {
                // NOTE: No internal here, use _exportPipelineModelsInternal()
                case 'buffer':
                    outp = scope.brep.scene.toMeshShapeBuffer();
                    if(outp)
                    {
                        outputs.push({ 
                            path: outputPathData,
                            output: outp,
                        } as ScriptOutputData);
                    }
                    break;

                case 'gltf':
                case 'glb':
                    
                    const gltfOutputOptions = { 
                        ...SCRIPT_OUTPUT_GLTF_OPTIONS_DEFAULT,
                        ...outputPath?.formatOptions as ExecutionRequestOutputFormatGLTFOptions
                    };
                    
                    const outpfn = (outputPath.format === 'gltf') ? scope.modeler.toGLTF : scope.modeler.toGLB;
                    outp = await outpfn.call(scope.modeler, gltfOutputOptions); 

                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        });
                    }
                    break;

                case 'svg': // 2D SVG export (via the new Modeler pipeline)
                {
                    // `thumbnail`/`view`/`cam` opt into the 3D hidden-line projection, which
                    // does not need the script to have authored any 2D geometry. Without them
                    // this is byte-identical to the pre-projection behaviour, so every existing
                    // 'default/model/svg' path keeps working exactly as before.
                    const svgOpts = (outputPath?.formatOptions ?? {}) as any;
                    outp = svgOpts.thumbnail
                            ? (scope.modeler.toThumbnailSVG(svgOpts)?.svg ?? null)
                         : (svgOpts.view || svgOpts.cam)
                            ? scope.modeler.toProjectionSVG(svgOpts)
                            // `annotations` draws the dimension lines too, as for dxf and glb
                            : scope.modeler.toSVG({ ...scopeOptionsOf(svgOpts), ...(svgOpts.annotations ? { annotations: true } : {}) });
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp // force 2D
                        } as ScriptOutputData);
                    }
                    break;
                }

                case 'dxf': // 2D DXF export (via the new Modeler pipeline)
                    outp = scope.modeler.toDXF(outputPath?.formatOptions as any);
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;

                case 'step':
                    outp = scope.modeler.toSTEP(outputPath?.formatOptions);
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        });
                    }
                    break;

                case 'ifc': // IFC4 building model, classified automatically, see IFC4Exporter.ts
                {
                    const script = request.script as any;
                    outp = await scope.modeler.toIFC({
                        ...(outputPath?.formatOptions as any ?? {}),
                        name: script?.name,
                        version: script?.version,
                    });
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;
                }

                case 'scad': // OpenSCAD: recipes become CSG, the rest polyhedra, see SCADExporter.ts
                {
                    const script = request.script as any;
                    outp = await scope.modeler.toSCAD({
                        ...(outputPath?.formatOptions as any ?? {}),
                        name: script?.name,
                        version: script?.version,
                        params: scope._paramManager?.getParams?.() ?? [],
                    });
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;
                }

                case 'fcstd': // FreeCAD document: recipes become parametric features, see FCStdExporter.ts
                {
                    const script = request.script as any;
                    outp = await scope.modeler.toFCStd({
                        ...(outputPath?.formatOptions as any ?? {}),
                        params: scope._paramManager?.getParams?.() ?? [],
                        meta: { script: script?.name, version: script?.version, variant: request.variantId },
                    });
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;
                }

                case 'amf': // AMF document of all scene meshes (via the new Modeler pipeline)
                    outp = scope.modeler.toAMF(outputPath?.formatOptions);
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;

                case 'stl': // binary STL of all scene meshes (via the new Modeler pipeline)
                    outp = scope.modeler.toSTL(outputPath?.formatOptions);
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        });
                    }
                    break;

                case 'dae': // COLLADA of the whole scene graph (via the new Modeler pipeline)
                    outp = await scope.modeler.toDAE(outputPath?.formatOptions as any);
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;

                case 'obj': // Wavefront OBJ of all scene meshes (via the new Modeler pipeline)
                    outp = scope.modeler.toOBJ(outputPath?.formatOptions);
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                    break;

                default:
                {
                    // A format a script module builds (its manifest `outputs`).
                    // Output paths let any plain format token through, so this is also where a format
                    // nobody builds is reported.
                    const format = outputPath.format as string;
                    if(!isModuleOutputFormat(format))
                    {
                        // 'internal' and the like: nothing to export here
                        console.error(`Runner::_exportPipelineModels(): Skipped unknown model format '${format}' in requested output '${outputPath.resolvedPath}'`);
                        break;
                    }
                    const { module, entry } = this._moduleRegistry.outputProvider(format, request.modules);
                    if(!module || typeof module.output !== 'function')
                    {
                        throw new Error(entry
                            ? `Output '${outputPath.resolvedPath}': the '${format}' format is built by the '${entry.id}' module. Add $module('${entry.id}') to the script.`
                            : `Output '${outputPath.resolvedPath}': unknown model format '${format}'.`);
                    }
                    const script = request.script as any;
                    outp = await module.output(format, {
                        modeler: scope.modeler,
                        options: { ...(outputPath.formatOptions ?? {}) },
                        script: { name: script?.name, version: script?.version },
                    });
                    if(outp)
                    {
                        outputs.push({
                            path: outputPathData,
                            output: outp
                        } as ScriptOutputData);
                    }
                }
            }

            // Check if any output was added
            if(startNumOutputs + 1 !== outputs.length)
            {
                console.warn(`Runner::_exportPipelineModels(): No output generated for model at '${outputPath.resolvedPath}' to format '${outputPath.format}'`);
            }
        }

        return outputs;
    }


    async _exportPipelineMetrics(scope:any, request:RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult):Promise<Array<ScriptOutputData>>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request, result);
        const outputPathsMetrics = outputManager.getOutputsByPipelineCategory(pipeline, 'metrics') as Array<ScriptOutputPath>;

        // real results
        const outputs = [] as Array<ScriptOutputData>;

        // Check if we need anything to export for current request and pipeline
        if(outputPathsMetrics.length === 0)
        { 
            return []; // no metrics to export
        } 

        for (let m = 0; m < outputPathsMetrics.length; m++)
        {
            const outputPathMetric = outputPathsMetrics[m];


            // Now do export
            switch (outputPathMetric.format)
            {
                    case 'json':
                        outputs.push({
                            path: outputPathMetric.toData(),
                            output: scope.calc.toMetricsData([outputPathMetric.entityName]) // by name: '*' or the one metric
                        });
                        break;
                    // TODO: more
                    default:
                        throw new Error(`Runner::_getScopeRunnerScriptExecutionResult(): Unknown metric export format '${outputPathMetric.format}'`);
            }
        }
        return outputs;
    }


    /** A pipeline's data as a whole ('<pipeline>/data/json', '<pipeline>/data/xlsx'): as JSON the
     *  `data` object the pipeline returned, or else all its tables by name; as a workbook all its
     *  tables, a sheet each. Its tables are the ones it made (the script's own for 'default'). */
    async _exportPipelineData(scope: any, request: RunnerScriptExecutionRequest, pipeline: string, result:RunnerScriptExecutionResult, own?:Pipeline): Promise<Array<ScriptOutputData>>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request, result);
        const paths = outputManager.getOutputsByPipelineCategory(pipeline, 'data') as Array<ScriptOutputPath>;
        if(paths.length === 0){ return []; }

        const tables = (result?.meta?.tables ?? []) as Array<string>;
        const returned = own?.result()?.returned?.data;
        const dataset = (returned && typeof returned === 'object' && !Array.isArray(returned)) ? returned : null;
        const db = scope.calc?.db as Db;

        const outputs: Array<ScriptOutputData> = [];
        for (const path of paths)
        {
            switch(path.format)
            {
                case 'json':
                    outputs.push({ path: path.toData(), output: dataset ?? (tables.length ? db.toTableData(tables) : {}) } as ScriptOutputData);
                    break;
                case 'xlsx':
                    if(tables.length === 0)
                    {
                        result.warnings ??= [];
                        result.warnings.push(`'${path.requestedPath}': pipeline '${pipeline}' made no tables to put in a workbook`);
                        break;
                    }
                    outputs.push({ path: path.toData(), output: await db.toDataWorkbook(tables) } as ScriptOutputData);
                    break;
                default:
                    throw new Error(`Runner::_exportPipelineData(): Unknown data export format '${path.format}'`);
            }
        }
        return outputs;
    }

    async _exportPipelineTables(scope: any, request: RunnerScriptExecutionRequest, pipeline: string, result:RunnerScriptExecutionResult): Promise<Array<ScriptOutputData>>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request, result);
        // All table output paths for this pipeline
        const outputPathsTables = outputManager.getOutputsByPipelineCategory(pipeline, 'tables') as Array<ScriptOutputPath>;

        // real table outputs
        const outputs = [] as Array<ScriptOutputData>;

        // Check if we need anything to export for current request and pipeline
        if(outputPathsTables.length === 0)
        { 
            return [];
        } 
        
        for (let t = 0; t < outputPathsTables.length; t++)
        {
            const outputPathTable = outputPathsTables[t];
            
            // Now do export
            switch (outputPathTable.format)
            {
                case 'json':
                    const tableData = scope.calc.toTableData(outputPathTable.entityName); // table data by name
                    // computed footer rows (aggregations) for this table, kept separate from the data rows
                    const footerRows = scope.calc?.db?.table(outputPathTable.entityName)?.computeFooterRows?.() ?? [];
                    const tableStyle = scope.calc?.db?.table(outputPathTable.entityName)?.style?.() ?? undefined;
                    // rows with alternatives: the row in the table is the chosen one, the others besides
                    const tableAlternatives = scope.calc?.db?.table(outputPathTable.entityName)?.alternatives?.() ?? [];
                    outputs.push({
                        path: outputPathTable.toData(),
                        output: (typeof tableData === 'object') ? Object.values(tableData)[0] : null, // force only one table without name key
                        footer: footerRows,
                        ...(tableStyle ? { style: tableStyle } : {}),
                        ...(tableAlternatives.length ? { alternatives: tableAlternatives } : {}),
                        ...((scope.calc?.db?.table(outputPathTable.entityName)?.options?.() ?? []).length ? { options: scope.calc.db.table(outputPathTable.entityName).options() } : {}),
                    } as ScriptOutputData);
                    break;
                case 'xlsx':
                    const xlsxBuffer = await (scope.calc.db as Db).toTableExcel(outputPathTable.entityName);
                    outputs.push({
                        path: outputPathTable.toData(),
                        output: (typeof xlsxBuffer === 'object') ? Object.values(xlsxBuffer)[0] : null
                    } as ScriptOutputData);
                    break;
                case 'html':
                    const htmlPages = (scope.calc.db as Db).toTableHtml(outputPathTable.entityName ?? undefined);
                    outputs.push({
                        path: outputPathTable.toData(),
                        output: Object.values(htmlPages)[0] ?? null
                    } as ScriptOutputData);
                    break;
                default:
                    throw new Error(`Runner::_getScopeRunnerScriptExecutionResult(): Unknown table export format '${outputPathTable.format}'`);
            }
        };

        return outputs;
    }


    async _exportPipelineDocs(scope: any, request: RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult): Promise<Array<ScriptOutputData>>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request, result);
        // All table output paths for this pipeline
        const outputPathsDocs = outputManager.getOutputsByPipelineCategory(pipeline, 'docs') as Array<ScriptOutputPath>;
        // real doc outputs
        const outputs = [] as Array<ScriptOutputData>;

        // Check if we need anything to export for current pipeline and tables
        if(outputPathsDocs.length === 0)
        {
            return []; // no docs to export
        }

        // Run the pipelines of these documents (only these: a pipeline can change the model),
        // awaiting async ones, before the (synchronous) document code needs what they return
        await (scope.docs as Docs)?._runPipelines?.(outputPathsDocs.map(o => o.entityName));

        // Now generate the docs
        for(let d = 0; d < outputPathsDocs.length; d++)
        {
            const outputPathDoc = outputPathsDocs[d];

            // Now do export
            switch (outputPathDoc.format)
            {
                case 'json':
                    const docOutputsByName = await (scope.doc as Docs).toData(outputPathDoc.entityName) as Record<string, DocData> // by name. TODO: remove name key?
                    const docOutput = Object.values(docOutputsByName)[0]; // single doc name return single result object

                    outputs.push({
                        path: outputPathDoc.toData(),
                        output: docOutput 
                    });
                    break;
                case 'pdf':
                    const pdfBuffer = await (scope.doc as Docs).toPDF(outputPathDoc.entityName) as ArrayBuffer // single doc name return single result buffer

                    outputs.push({
                        path: outputPathDoc.toData(),
                        output: pdfBuffer as ArrayBuffer
                    });
                    break;
                case 'svg':
                    const svgResult = await (scope.doc as Docs).toSVG(outputPathDoc.entityName);
                    if (typeof svgResult === 'string')
                    {
                        // Single doc returned as a plain string; retrieve the real name from scope
                        const docName = outputPathDoc.entityName ?? (scope.doc as Docs).docs()[0] ?? 'document';
                        outputs.push({
                            path: { ...outputPathDoc.toData(), entityName: docName },
                            output: svgResult,
                        });
                    }
                    else
                    {
                        Object.entries(svgResult).forEach(([docName, svgStr]) =>
                        {
                            outputs.push({
                                path: { ...outputPathDoc.toData(), entityName: docName },
                                output: svgStr,
                            });
                        });
                    }
                    break;
                case 'svg-pages':
                    // Per-page standalone SVGs, used by the app (document-viewer) to
                    // build PDFs on the main thread where a DOM is available.
                    const svgPagesResult = await (scope.doc as Docs).toSVGPages(outputPathDoc.entityName);
                    if (Array.isArray(svgPagesResult))
                    {
                        // Single doc returned as a plain array; retrieve the real name from scope
                        const docName = outputPathDoc.entityName ?? (scope.doc as Docs).docs()[0] ?? 'document';
                        outputs.push({
                            path: { ...outputPathDoc.toData(), entityName: docName },
                            output: svgPagesResult,
                        });
                    }
                    else
                    {
                        Object.entries(svgPagesResult).forEach(([docName, pages]) =>
                        {
                            outputs.push({
                                path: { ...outputPathDoc.toData(), entityName: docName },
                                output: pages,
                            });
                        });
                    }
                    break;
                default:
                        throw new Error(`Runner::_getScopeRunnerScriptExecutionResult(): Unknown doc export format '${outputPathDoc.format}'`);
            }
        };

        return outputs;
    }

  
    //// INTERNAL DATA OUTPUTS FOR USE WITH COMPONENTS ////

    /** Get internal outputs synchronously per pipeline
     *  Iterate from outputs and run pipelines where needed
    */
    getScopeResultOutputsInternal(scope:any, request:RunnerScriptExecutionRequest, result:RunnerScriptExecutionResult):Array<ScriptOutputData>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request,result,false); // IMPORTANT: don't resolve because we don't have entity names
        const pipelines = outputManager.getPipelines();

        const outputs = [] as Array<ScriptOutputData>;

        for(let i = 0; i < pipelines.length; i++)
        {
            const pipeline = pipelines[i];
            
            // The default pipeline (the component's model) already ran. Another one runs now,
            // synchronously ($component() does not await), and its outputs are what it has:
            // its own scene, the documents bound to it or made in it, the metrics and tables it made
            if(pipeline !== 'default')
            {
                const own = this._runPipelineInternal(scope, pipeline);

                outputs.push(...this._exportPipelineModelsInternal(scope, request, pipeline, result, own.output));
                outputs.push(...this._exportPipelineMetricsInternal(scope, request, pipeline, result, own.metrics));
                outputs.push(...this._exportPipelineTablesInternal(scope,request, pipeline, result, own.tables));
                outputs.push(...this._exportPipelineDocsInternal(scope, request, pipeline, result, own.docs));
                continue;
            }

            // Gather raw results from pipeline
            outputs.push(...this._exportPipelineModelsInternal(scope, request, pipeline, result));
            outputs.push(...this._exportPipelineMetricsInternal(scope, request, pipeline, result));
            outputs.push(...this._exportPipelineTablesInternal(scope,request, pipeline, result));
            outputs.push(...this._exportPipelineDocsInternal(scope, request, pipeline, result));
        };

        return outputs;
    }

    /** Run a pipeline of a component synchronously (see Pipeline.runSync()). Throws when
     *  there is no such pipeline or it failed, like any other error of a component */
    _runPipelineInternal(scope:any, name:string):{ output:any, docs:Array<string>, metrics:Array<string>, tables:Array<string> }
    {
        const pipeline = this.getPipelineByName(name, scope);
        if(!pipeline)
        {
            throw new Error(`There is no pipeline '${name}' in this component. Its pipelines: ${this.getPipelineNames(scope).join(', ') || '(none)'}`);
        }

        const run = pipeline.runSync(scope, scope._archiyou).result();
        if(run.error)
        {
            throw new Error(`Pipeline '${name}' of this component failed: ${this._describeThrown(run.error)}`);
        }

        const meta = this._pipelineMeta(scope, pipeline);
        return { output: run.output, docs: meta.docs, metrics: meta.metrics, tables: meta.tables };
    }

    /** Get internal Obj/Shape model data from local execution scope
     *  @param root the scene to export: the model, or the output of a pipeline */
    _exportPipelineModelsInternal(scope:any, request:RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult, root?:any):Array<ScriptOutputData>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request,result, false);
        const outputPaths = outputManager.getOutputsByPipelineEntityFormats(pipeline, 'model', ['internal']); // get the models to export for current pipeline

        const outputs = [] as Array<ScriptOutputData>;

        for(let i = 0; i < outputPaths.length; i++)
        {
            const outputPath = outputPaths[i];

            outputs.push({
                path: outputPath.toData(),
                // Export the component's scene as a plain tree of SceneNodeData.
                // Shapes still carry their _modeler from the component scope;
                // RunnerComponentImporter rebinds them when reconstructing the
                // tree under the parent scope's modeler.
                // Its anchors go with it, for place() there.
                output: { ...(root ?? scope.modeler.scene()).toComponentGraph(request.component), anchors: scope.modeler._anchorSet }
            })
        }

        return outputs;
    }

    /** Get internal Metric data from local execution scope and set in result tree */
    _exportPipelineMetricsInternal(scope:any, request:RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult, only?:Array<string>):Array<ScriptOutputData>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request,result, false);
        const outputPathsForMetrics = outputManager.getOutputsByPipelineEntityFormats(pipeline, 'metrics', ['internal']); // get the metrics to export for current pipeline
        
        const outputs = [] as Array<ScriptOutputData>;

        // We result all metrics per pipeline (no per-metric export here)
        
        // only: the metrics a pipeline made (none is none, not all)
        const metrics = (only && only.length === 0) ? [] : scope.calc.getMetrics(only);
        if(typeof metrics === 'object' && Object.keys(metrics).length > 0 )
        {
            outputPathsForMetrics.forEach((outputPath) => 
            {
                outputs.push({
                    path: outputPath.toData(),
                    output: metrics,
                });
            });
        }

        return outputs;
    }

    /** Get internal Table data from local execution scope and set in result tree: the scope's
     *  Db, so the script that uses the component reads its tables like its own:
     *
     *      tables = $component('./wall').get('default/tables');
     *      tables.table('products').toArray();
     *
     *  @param only - the tables a pipeline made (none is none, not all) */
    _exportPipelineTablesInternal(scope:any, request:RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult, only?:Array<string>):Array<ScriptOutputData>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request,result, false);
        const outputPathsForTables = outputManager.getOutputsByPipelineEntityFormats(pipeline, 'tables', ['internal']); // get the tables to export for current pipeline
        const db = scope.calc?.db as Db | undefined;
        if(!db){ return []; }

        const tables = only ? db.only(only) : db;
        return outputPathsForTables.map((outputPath) => ({
            path: outputPath.toData(),
            output: tables,
        }));
    }

 
    /** Get internal Doc data from local execution scope and set in result tree 
     *  Because of the Doc module is tied to the execution scope, we export raw data here (Doc.toData())
    */
    _exportPipelineDocsInternal(scope:RunnerScriptScope, request:RunnerScriptExecutionRequest, pipeline:string, result:RunnerScriptExecutionResult, only?:Array<string>):Array<ScriptOutputData>
    {
        const outputManager = new ScriptOutputManager().loadRequest(request,result, false);
        const outputPathsForDocs = outputManager.getOutputsByPipelineEntityFormats(pipeline, 'docs', ['internal']); // get the docs to export for current pipeline
        
        const outputs = [] as Array<ScriptOutputData>;

        const docNames = scope.docs.docs().filter(name => !only || only.includes(name));

        if(docNames.length > 0)
        {
            outputPathsForDocs.forEach((outputPath) => 
            {
                // TODO: keep track of Component in docs
                
                outputs.push({
                    path: outputPath.toData(),
                    /* Before we can export internal doc data, 
                        We need to make sure all references from execution scope are removed
                        This applies to shapes mostly, which are turned into SVG's
                        NOTE: doc.toData() is not possible because it's async
                    */
                    output: (scope.docs as Docs).toInternalData(only), 
                });     
            });
        }

        return outputs;
    }

    //// UTILS ////

    inNode():boolean
    {
        return (typeof process !== 'undefined' && process.versions?.node) ? true : false;
    }

    /**
     * Convert a string value to its native type if possible.
     * - 'true'/'false' (case-insensitive) => boolean
     * - Numeric strings => number
     * - Otherwise, return as string
     */
    _convertStringValue(value: string): string | number | boolean {
        if (typeof value !== 'string') return value;
        const lower = value.toLowerCase();
        if (lower === 'true') return true;
        if (lower === 'false') return false;
        if (!isNaN(Number(value)) && value.trim() !== '') return Number(value);
        return value;
    }

    /**
    * Returns the longest substring that is both a suffix of str1 and a prefix of str2.
    */
    _stringOverlap(str1: string, str2: string): string 
    {
        let longest = '';
        for (let i = 0; i < str1.length; i++) {
            for (let j = i + 1; j <= str1.length; j++) {
                const substr = str1.slice(i, j);
                if (substr.length > longest.length && str2.includes(substr)) {
                    longest = substr;
                }
            }
        }
        return longest;
    }

    /** Thin delegates to runner/componentRefs.ts — the editor needs the same parsing
     *  without constructing a Runner (which would load the kernel), so the
     *  implementation lives there. Kept as methods because existing call sites and
     *  tests use them. */
    _extractTopLevelComponentCalls(code: string): Array<ComponentCall>
    {
        return extractTopLevelComponentCalls(code);
    }

    _extractFirstArg(argsText: string): string
    {
        return extractFirstArg(argsText);
    }

}
