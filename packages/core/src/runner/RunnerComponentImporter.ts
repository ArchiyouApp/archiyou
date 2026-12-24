
/**
 *   RunnerComponentImporter.ts
 * 
 *   Exists in script execution scope
 *   And gathers all information needed to execute a component script 
 *   and return specific results
 * 
 *   Executing component script and getting result (async/sync)
 *      Script execution is async, but we want to avoid using 
 *      "await $component(...).get(...)" which is not user friendly
 *      
 *      Because internal data (the model Obj/Shapes, table data and doc instances)
 *      are by definition always directly available in the scope    
 *      We can avoid async by using the sync execution method "Runner._executeLocalSync"
 *      RunnerComponentImporter.get() => Runner._executeComponentScript => Runner._executeLocalSync
 * 
 *   How components work with RunnerComponentImporter class
 *   
 *   1. Runner preprocesses any $component(<<script>>, <<params>>) statements: loads them and caches in Runner._componentScripts
 *       This is needed because we need to wait until async fetching of scripts is done 
 *         before we can synchronous execute script, get results out and use them in main script scope
 * 
 *      argument <<script>> can point to a script in various ways:
 *      - $component("{{scriptname}}:{{version}}") 
 *         => Gets script from (local user) workspace
 *      - $component("{{author}}/{{scriptname}}:{{version}}") or $component("{{author}}/{{scriptname}}")
 *         => Gets script from default library (probably https://lib.archiyou.com)
 *      - $component("https://lib.notarchiyou.com/myorg/myscript")
 *          => Get script from external archiyou library
 *      - $component("./scripts/test.js") 
 *          => Get script from local path: relative or absolute (need for .js extension)( possibly later .ts)
 *      - $component(script:ScriptData)
 *          => Directly use script data 
 * 
 *   2. Main Execution: The main script is executed within its scope. 
 *         $component(..) refer to the RunnerComponentImporter constructor
 *         So every $component(...) statement creates and returns an RunnerComponentImporter instance
 *          This component importer instance has access to Runner instance and main execution scope 
 * 
 *   3. Executing the component script with params and getting results
 *       $component(<<script>>) just loads the script and creates the component importer instance
 *       Execution takes two steps (like all scripts):
 *          a. plug in param values: $component("test").params({ size: 100 })
 *          b. execute with request for outputs:
 *              - .pipeline(<<pipeline>>) - if only single pipeline, select it. default = "default"
 *              - .model() - get the model (ShapeCollection) for single pipeline (mostly default)
 *                  $component("test").params({ size: 100 }).model() ==> get model from (default or single) pipeline
 *              - .docs(<<name>>) - get all Documents (Array<Document>) or a specific one by name
 *                  $component("test").docs('spec') ==> Document "spec" from (default or single) pipeline
 *              - .get(<<output(s)>>)
 *                  get anything out (various pipelines, various entities) using output paths. 
 *                  Results by output path. So you can use destructing assignment:
 *                   const { "default/model" : mainModel, "cnc/model" : cncModel, "cnc/tables/parts" : cncPartsTable } = $component("test").get(["default/model", "cnc/model", "cnc/tables"]);
 * 
 *              - .all(): Get all outputs of pipeline (set with .pipeline() or "default")
 *                          returns { model, docs, tables, metrics }
 *
 *   4. Using component results
 *          Any results that $component(...).model()/get() etc returns are internal entities
 *          either ShapeCollection, Doc, Table, Metric that can be read and merged with others
 * 
 *          Use a wall component:
 *              myWall = $component("wall").params({ size: 100 }).model();
 *              // now use it as any other ShapeCollection
 *              myWall.align(otherMainWall, 'leftfront', 'rightfront'); 
 * 
 *          Merge a document of component:
 *          
 *           myWallDoc = $component("wall").params({ size: 100 }).docs("spec") // or .docs() for all documents
 *           // main document
 *           doc('mainDoc')
 *              .page('cover page')
 *              .title('MyProject')
 *              .merge(myWallDoc) // add all pages of myWallDoc to current Doc
 *              ..
 *      
 *      NOTE: 
 *          - no entity names, just entire instances: 
 *               - no "default/docs/somespecial" => just return Doc module instance
 *               - tables => Db instance
 *               these instances have inspection/selection functionality
 *          
 *   5. Caching: identical activations execute ONCE
 *
 *      Executing a component means running a whole script, so a wall repeated across a facade
 *      would model itself once per repeat. The Runner therefore memoises the raw execution
 *      result (Runner._componentResults) keyed on everything the outputs can depend on: the
 *      component's own code, the params, the requested outputs, the kernel and the units.
 *      See Runner._componentResultCacheKey().
 *
 *          wallA = $component('./wall').params({ w: 100 }).model(); // executes
 *          wallB = $component('./wall').params({ w: 100 }).model(); // memoised
 *          wallC = $component('./wall').params({ w: 200 }).model(); // different key: executes
 *
 *      The memo is NOT cleared between runs — the key contains the code, so editing the
 *      component invalidates by itself, and a configurator moving one param keeps the hits for
 *      every component that param does not reach.
 *
 *      Each caller still gets its OWN shapes: a memoised model tree is re-created with clones
 *      (see _copyComponentShape), because a Shape can only live in one SceneNode and the
 *      caller is free to move/mutate what it receives.
 *
 *      CAVEAT: the other categories (docs, tables, metrics) are handed out as the SAME module
 *      instances on every hit — they are not cloned. Reading and merging them is fine; a
 *      caller that mutates one in place should use noCache().
 *
 *      noCache() bypasses AND resets the memo, for a component that is not a pure function of
 *      its params (it reads a $import()ed asset that changed, or a stateful script module):
 *
 *          $component('./wall').noCache().params({ w: 100 }).model();
 * 
 */

import type { Runner } from './Runner'
import { Script } from '../Script';
import { ContentNeededError } from '../modules/sdkTypes';
import { ScriptOutputManager } from '../execution/ScriptOutputManager';
import { ScriptOutputPath } from '../execution/ScriptOutputPath';
import { isScriptOutputCategory } from '../execution/typeguards';
import { describePipelineArg, isPipelineArgPrimitive } from '../execution/PipelineArgs';
import type { EnvPrimitive, PipelineArgPrimitive } from '../execution/types';
import { Env, envKey, convertEnvLength } from '../execution/Env';
import { DesignTable, designCodeMark, type DesignAxis } from '../execution/DesignTable';
import { SCRIPT_OUTPUT_CATEGORIES } from '../constants';

import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult, RunnerScriptScope } from './types';
import { ScriptData, ScriptParamData } from '../execution/types';
import { ImportComponentResult, ImportComponentResultPipelines } from './types';
import { SceneNode } from '@archiyou/meshup';
import type { ComponentGraphNode } from '@archiyou/meshup';
import { isHelper, setGroups } from '../modeler/helper';
import { dropAnchors, setAnchors, type AnchorInfo, type AnchorSet } from '../modeler/anchors';
import type { Document } from '../docs/Document';
import { COMPONENT_DATA_TABLE, componentDataCode, componentDataCodeQuiet, type ComponentData, type ComponentSummary, type PublishedPreset } from '../make/parts/component';


/** What `$component()` returns: another script, used as a part of this one. Set its
 *  parameters, then take its model (or its drawings, tables, …):
 *
 *  ```js
 *  leg = $component('./table-leg').params({ HEIGHT: 720 }).model()
 *  ```
 *
 *  Nothing runs until `.model()`, `.get()`, `.docs()` or `.all()` asks for a result. */
export class RunnerComponentImporter
{
    //// SETTINGS ////
    DEFAULT_OUTPUTS = ['default/model/internal']; 

    ////  END SETTINGS ////
    
    _runner:Runner;
    _scope:RunnerScriptScope; // main scope to import into
    ref:string; // reference. Can be url, or inline code
    label:string; // nice label
    _params:Record<string,any> = {}; // overridden by .params({...}); kept as {} so callers like $component('./x').model() never pass undefined
    _preset:string|null = null; // see preset()
    _pipeline:string = 'default'; // if single pipeline
    _pipelineArgs:Record<string, Record<string, PipelineArgPrimitive>> = {}; // pipeline name => values for its arguments
    _env:Record<string, EnvPrimitive|null> = {}; // over the environment of the script that asks for it, see env()
    options:Record<string,any>; // TODO
    script?:ScriptData; // script to execute - will be fetched from library or from disk
    _requestedOutputs:Array<string> = [];  // requested outputs
    _entityFilters:Record<string,string> = {}; // '{pipeline}/docs' => name of the specific doc requested in get()
    _useCache:boolean = true; // see noCache()
    _listed:boolean = false; // component names already printed, see list()
    _fromCache:boolean = false; // whether the last execution was served from the cache (inspection/tests)

    
    constructor(runner:Runner, scope:RunnerScriptScope,  ref?:string)
    {
        this._runner = runner; // tied to runner
        this._scope = scope; // main scope to import into
        this.ref = ref ?? ''; // name of the component ('archiyou/testcomponent:0.5'). Empty for $component().list()
        this.label = this.generateName();
    }

    /** Set the component's parameters, by name. Parameters left out keep their default.
     *
     *  @param params Values by parameter name, like `{ WIDTH: 800, HEIGHT: 720 }`
     */
    params(params?: Record<string, any>): this
    {
        if(typeof params !== 'object')
        {
            throw new Error(`$component("${this.label}")::params(): Invalid params object. Please supply something like { param1: val1, param2: val2 }`);
        }
        this._params = params || {};
        return this;
    }

    /** Run the component as one of its presets: the values the preset gives, the others at their
     *  defaults. Values given with params() go over the preset's, in either order.
     *
     *      wall = $component('timberwall').preset('esb').model()
     *      long = $component('timberwall').preset('esb').params({ WIDTH: 4200 }).model()
     *
     *  The presets are the script's stored ones, else those its code declares ($PARAMS.preset()):
     *  those come from its manifest, or without one the component runs once at its defaults first
     *  (cached, like any activation).
     *
     *  @param name Name of the preset
     */
    preset(name: string): this
    {
        if(typeof name !== 'string' || !name.trim())
        {
            throw new Error(`$component("${this.label}")::preset(): Please supply the name of one of the component's presets.`);
        }
        this._preset = name.trim();
        return this;
    }

    /** The names of the component's presets, in the order the script has them: to run each.
     *
     *      $component('ur_house_sketch').presets()   // ['Schuurtje', 'Cabin', ...]
     *      prices = $component('ur_house_sketch').presets().map(name => ...)
     *
     *  The presets stored with the script are read, or those its code declares
     *  ($PARAMS.preset()) from its manifest, and nothing runs. Only a script without either (not
     *  run since its code changed) runs once at its defaults to learn them (cached, like any
     *  activation). */
    presets(): Array<string>
    {
        const script = this._getComponentScript();
        if(!script)
        {
            throw new Error(`$component("${this.label}")::presets(): Cannot find the component script. Make sure it is loaded and available.`);
        }
        const stored = Object.keys(script.presets ?? {});
        return (stored.length > 0) ? stored : Object.keys(this._declaredPresets(script));
    }

    /** The presets the component's code declares ($PARAMS.preset()), by name, as values by param
     *  name: from its manifest, else it runs once at its defaults, whatever params() and preset() say */
    _declaredPresets(script:Script):Record<string, any>
    {
        const manifest = script.manifest();
        if(manifest){ return Object.fromEntries(Object.entries(manifest.presets).map(([name, p]) => [name, p.values])); }
        const [preset, params] = [this._preset, this._params];
        this._preset = null; this._params = {};
        try { return (this._executeRaw(script, this.DEFAULT_OUTPUTS) as any)?.presets ?? {}; }
        finally { this._preset = preset; this._params = params; }
    }

    /** The values of the preset asked for with preset(), by param name; {} without one */
    _presetValues(script:Script):Record<string,any>
    {
        if(!this._preset){ return {}; }
        const valuesOf = (rec:Record<string, any>) => Object.fromEntries(Object.entries(rec ?? {}).map(([k, p]) => [k, (p as any)?._value ?? p]));
        const stored = script.presets?.[this._preset];
        if(stored){ return valuesOf(stored); }
        const declared = this._declaredPresets(script);
        if(!declared[this._preset])
        {
            const names = [...new Set([...Object.keys(script.presets ?? {}), ...Object.keys(declared)])];
            throw new Error(`$component("${this.label}")::preset(): no preset "${this._preset}"; it has: ${names.join(', ') || 'none'}`);
        }
        return valuesOf(declared[this._preset]);
    }

    /** Take the results of one of the component's pipelines instead of the default one.
     *
     *      sheets = $component('./frame').pipeline('struct', { HOUSE_HEIGHT: 10000 }).docs()
     *
     *  @param p     Name of the pipeline (see `$pipeline()`)
     *  @param args  Values for the arguments the pipeline declares (see `Pipeline.arg()`), by
     *               name. Each a number, a text or true/false. What is left out has its default.
     */
    pipeline(p:string, args?:Record<string, PipelineArgPrimitive>): this
    {
        if(typeof p !== 'string')
        {
            throw new Error(`$component("${this.label}")::pipeline(): Invalid pipeline string. Please supply a valid pipeline string.`);
        }
        if(args !== undefined){ this._pipelineArgs = { ...this._pipelineArgs, [p]: this._checkPipelineArgs(p, args) }; }
        this._pipeline = p;
        return this;
    }

    /** Give this component another environment than the script that asks for it has: its values
     *  go over those of `$env`, for this component and the components under it. `null` takes a
     *  value away, so the component assumes what is known for that name.
     *
     *      shed = $component('./frame').env({ 'building.height': 3000 }).pipeline('struct').docs()
     *
     *  @param values  values by name of the environment, each a number, a text or true/false
     */
    env(values:Record<string, EnvPrimitive|null>): this
    {
        if(!values || typeof values !== 'object' || Array.isArray(values))
        {
            throw new Error(`$component("${this.label}")::env(): Please give the values by name, like { 'building.height': 9000 }`);
        }
        try { new Env(values); }
        catch(e){ throw new Error(`$component("${this.label}")::env(): ${(e as Error).message.replace(/^\$env\.set\(\): /, '')}`); }
        this._env = { ...this._env, ...values };
        return this;
    }

    /** The environment the component runs in: that of the script asking for it as it is now, and
     *  over it what env() gave */
    _componentEnv():Record<string, EnvPrimitive>
    {
        const parent = ((this._scope as any)?._env ?? (this._runner as any).getActiveScope?.()?._env) as Env|undefined;
        return new Env({ ...(parent?.handDown() ?? this._runner.getActiveExecRequest()?.env ?? {}), ...this._env }).values();
    }

    /** Refuse what cannot be an argument before the component runs. undefined above all: it would
     *  drop out of the cache key and give the result of the default */
    _checkPipelineArgs(p:string, args:Record<string, PipelineArgPrimitive>):Record<string, PipelineArgPrimitive>
    {
        const at = `$component("${this.label}")::pipeline('${p}')`;
        if(!args || typeof args !== 'object' || Array.isArray(args))
        {
            throw new Error(`${at}: Please give the arguments by name, like { HOUSE_HEIGHT: 10000 }`);
        }
        if(p === 'default')
        {
            throw new Error(`${at}: The model itself takes no arguments. Set its parameters with params()`);
        }
        const wrong = Object.entries(args).filter(([, value]) => !isPipelineArgPrimitive(value)).map(([name]) => name);
        if(wrong.length > 0)
        {
            throw new Error(`${at}: ${wrong.join(', ')} should be a number, a text or true/false. Give a list or an object as separate arguments`);
        }
        return { ...args };
    }

    /** Bypass AND reset the component execution result cache for this call.
     *
     *  By default an identical component activation (same code, params, outputs, kernel) is
     *  executed once and memoised on the Runner - so a wall repeated across a facade models
     *  once. Reach for noCache() when the component is not a pure function of its params and
     *  that memo would be wrong: it reads a $import()ed asset that changes under it, or a
     *  script module that carries state between calls.
     *
     *      $component('./wall').noCache().params({ w: 100 }).model();
     *
     *  It also DROPS whatever was already memoised under this call's key, so the next
     *  ordinary $component() re-executes rather than serving the result we just bypassed.
     *  Order in the chain does not matter - the cache is only consulted at execution time. */
    noCache(): this
    {
        this._useCache = false;
        return this;
    }

    /** 
     *  Get outputs from component script execution
     *   This will enable the user to get specific outputs from the component:
     *      - any pipeline
     *      - any category: model, docss, tables, metrics 
     *  
     *  @param p - path or array of paths to requested outputs (like 'default/model', 'cnc/model'),
     *      or several paths as separate arguments: get('default/model', 'default/docs/spec')
     * 
     *  Components only work with internal data, so we always get 'internal' format
     *  
     *  Paths are {pipeline}/{category}[/{entity}][/internal]. The format can be left out:
     *      'default/model', 'default/docs', 'default/docs/*', 'default/docs/spec', 'cnc/tables'
     *
     *  Some simplications:
     *      - no other formats than 'internal'
     *      - we export internal categories like 'model', 'tables', 'metrics' directly as module instances
     *      - docs are an Array<Document>, or a single Document when named: 'default/docs/spec'
     *      - if only one output path given (for example 'default/model') return that directly
     *
     *  See RunnerComponentImporter.model() and docs() for easy ways of getting model and docs
     *
     * */
    get(p:string|Array<string>, ...more:Array<string>): ImportComponentResult
    {
        if (typeof p === 'string') p = [p]; // convert to array if string
        if (more.length > 0 && Array.isArray(p)) p = [...p, ...more]; // get('default/model', 'default/docs/spec')
        if (!Array.isArray(p) || p.some(path => typeof path !== 'string'))
        {
            throw new Error(`$component("${this.label}")::get(): Invalid output path(s). Please supply a string, strings or an array of strings like "default/model" or "default/docs/spec"`);
        }

        this._entityFilters = {};

        const outputPaths = p.map((path) =>
        {
            // Parse ourselves: ScriptOutputPath requires a format and would read 'default/docs/spec' as format "spec"
            const segments = path.split('?')[0].split('/').map(s => s.trim());
            // Drop the optional format: 'default/model/internal', 'default/docs/internal', 'default/docs/spec/internal'
            if(segments.length === 4 || (segments.length === 3 && (segments[2] === 'internal' || segments[1] === 'model')))
            {
                const format = segments.pop();
                if(format !== 'internal' && format !== '*')
                {
                    throw new Error(`$component("${this.label}")::get(): Invalid format "${format}" in output path "${path}". Components only give internal outputs, so leave the format out: like "default/docs/spec"`);
                }
            }
            const [pipeline, category, entity] = segments;

            if(!pipeline || !isScriptOutputCategory(category) || segments.length > 3)
            {
                throw new Error(`$component("${this.label}")::get(): Invalid output path "${path}". Use {pipeline}/{category}[/{entity}], like "default/model", "default/docs/*" or "default/docs/spec". Categories: ${SCRIPT_OUTPUT_CATEGORIES.join(', ')}`);
            }

            // The internal export always contains all entities of a category, a specific one is picked after execution
            if(entity && entity !== '*')
            {
                if(category !== 'docs')
                {
                    throw new Error(`$component("${this.label}")::get(): Selecting a specific entity ("${path}") is only supported for docs. Use "${pipeline}/${category}/*" instead.`);
                }
                this._entityFilters[`${pipeline}/${category}`] = entity;
            }

            return new ScriptOutputPath(`${pipeline}/${category}/internal`).internalize().resolvedPath;
        });

        this._requestedOutputs = outputPaths;

        return this._getAndExecute();
    }

    /** Run the component and get its shapes, to place in this model like any other shape.
     *
     *  Each of its top layers is a group. What is hidden stays behind, except helper(): the
     *  hole a bolt needs comes along hidden, moves with it, and is there to subtract.
     *
     *      bolt = $component('bolt').model().place(beam.select('F||top'));
     *      beam.subtract(bolt.hole);     // the layer 'hole' of its script
     *      bolt.body.color('grey');
     */
    model(): ImportComponentResult
    {
        return this.get(`${this._pipeline}/model/internal`);
    }

    /** Shortcut method for getting the documents of single pipeline
     *  @param name - name of a specific document. Without it all documents are returned
     *
     *      compDocs = $component('wall').docs(); // Array<Document>
     *      specDoc = $component('wall').docs('spec'); // Document
     *      docs.create('main').page('cover').merge(compDocs);
     */
    docs(name?:string): Document|Array<Document>
    {
        if(name !== undefined && typeof name !== 'string')
        {
            throw new Error(`$component("${this.label}")::docs(): Invalid document name. Please supply a string or nothing to get all documents.`);
        }

        return this.get(`${this._pipeline}/docs/${name ?? '*'}`) as Document|Array<Document>;
    }

    /**
     *  The component's parts, as the table every component publishes (see make.parts()): what it
     *  is made of and the work it takes, for the element it was made at. Scale them to what you
     *  need with scaleToArea(), scaleToLength(), scaleToVolume() or times(), and price them, group
     *  them, add them to a house:
     *
     *      wall = $component('@archiyou/timberwall').preset('esb').parts()
     *      wall.products(); wall.weight(); wall.info().measures       // the element it was made at
     *      walls = wall.scaleToArea(42.5, { length: 16 })             // in proportion
     *      doors = $component('door').parts().times(3)                // whole elements
     *
     *  A shape that stands for a component (shape.component($component(...))) brings its parts to
     *  make.parts(), scaled to the shape.
     *
     *  An authored component ('@author/name[:version]') was run once per preset when its version
     *  was published or shared: its parts are read, nothing runs. Otherwise (a script of yours,
     *  ':dev', other params()) the component runs. info().source says which it was.
     *
     *  @param options  `run: false`: never run the component, null when its parts are not known
     */
    parts(options:{ run?:boolean } = {}): any
    {
        const make = (this._scope as any)?.make ?? (this._runner as any).getActiveScope?.()?.make;
        if(!make?.componentParts){ throw new Error(`$component("${this.label}")::parts(): needs the make module`); }
        const found = this._componentData('parts', options);
        if(!found){ return null; }
        // a script of yours has nothing published: that it ran is no news
        const note = found.why && this._isAuthored() ? `$component('${this.ref}') ${found.why}: they were made by running it` : undefined;
        return make.componentParts(found.data, found.source, note);
    }

    /**
     *  The numbers of the component as it is made, without its parts: its weight (kg), hours, Rc,
     *  GWP and price (excl. and incl. surcharges and VAT, by the defaults of the make database it
     *  was made with), its unit and the measures of the element. Read or run as parts() is, and
     *  `source` says which.
     *
     *      wall = $component('@archiyou/timberwall').preset('esb').summary()
     *      wall.rc                                  // 4.7
     *      wall.subtotal / wall.measures.area       // price per m2
     *
     *  For prices by your own rates or make database, price the parts: parts().prices().
     *
     *  @param options  `run: false`: never run the component, null when its numbers are not known
     */
    summary(options:{ run?:boolean } = {}): ComponentSummary|null
    {
        const found = this._componentData('summary', options);
        if(!found){ return null; }
        const { component, preset, label, unit, measures, makeDb, summary } = found.data;
        return { component, preset, label, unit, measures: { ...measures }, makeDb, ...summary, source: found.source, ...(found.why ? { why: found.why } : {}) };
    }

    /** Whether this names a version in the library ('@author/name[:version]'), which can have
     *  something published */
    _isAuthored():boolean
    {
        return this.ref.trim().startsWith('@') && !this.ref.includes(':dev');
    }

    /** Stop the run: it starts again with what its components published (Runner._loadMissedPublishedParts()) */
    _stopForPublished():never
    {
        throw new Error(`$component("${this.label}"): what it published is fetched, and the run starts again`);
    }

    /** Whether the run allows running components (request.componentRuns) */
    _mayRun():boolean
    {
        return this._runner.getActiveExecRequest()?.componentRuns !== false;
    }

    /** The component's data at its preset: what its version published, else by running it, with
     *  `why` it ran. Null when it would have to run and may not. */
    _componentData(asked:string, options:{ run?:boolean }): { data:ComponentData, source:'published'|'run', why?:string }|null
    {
        const preset = this._preset ?? '';
        // with other params it runs anyway: nothing to fetch
        if(!Object.keys(this._params).length && this._runner.missesPublishedParts(this.ref)){ this._stopForPublished(); }
        const published = this._runner.getPublishedParts(this.ref);
        const row = published?.find(r => (r.preset ?? '') === preset);
        const why = this._notPublished(published, row);
        if(row && !why)
        {
            return { source: 'published', data: { format: 1, component: row.component, preset: row.preset || null, label: row.label ?? '', variantOf: row.variantOf ?? '',
                unit: row.unit!, measures: row.measures!, makeDb: row.makeDb!, parts: row.parts!, summary: row.summary!, presets: {} } };
        }
        if(options.run === false || !this._mayRun()){ return null; }
        // run it, with what makes it hand over its parts
        const script = this._getComponentScript();
        if(!script){ throw new Error(`$component("${this.label}")::${asked}(): Cannot find the component script. Make sure it is loaded and available.`); }
        // made already, by the run for its documents (see _executeRaw())
        let cell = this._useCache ? this._runner.getComponentDataFromCache(this._runner._componentDataKey(script, this._componentRequest(script, []))) : null;
        if(cell === null)
        {
            const withData = Script.fromData({ ...script.toData(), code: componentDataCode(script.code ?? '') }) as Script;
            cell = this._componentDataCell(this._executeRaw(withData, [`default/tables/internal`], script));
        }
        if(typeof cell !== 'string'){ throw new Error(`$component("${this.label}")::${asked}(): the component handed over no parts`); }
        return { source: 'run', data: JSON.parse(cell) as ComponentData, why: why! };
    }

    /** Why what its version published does not answer for this component, in words; null: it does */
    _notPublished(published:Array<PublishedPreset>|null, row?:PublishedPreset):string|null
    {
        if(Object.keys(this._params).length){ return 'was given other params than its preset'; }
        if(!published?.length){ return 'has no published parts'; }
        const preset = `preset '${this._preset ?? '(none)'}'`;
        if(!row){ return `published no parts for ${preset}`; }
        if(row.status === 'failed'){ return `failed at ${preset} when it was published (${(row.error ?? '').trim().split('\n').find(l => l.includes('error:')) ?? row.error ?? 'no reason given'})`; }
        if(row.status === 'skipped'){ return `was not run when it was published (${row.error ?? 'no reason given'})`; }
        return (row.parts && row.summary && row.measures) ? null : `is no component at ${preset} (make.component())`;
    }

    /**
     *  Look up what one of the component's pipelines gives for these params, arguments and this
     *  environment, in the table it had worked out (`$pipeline().tabulate()`), without running it.
     *
     *      frame = $component('./frame', { SPAN: 4882 }).pipeline('struct').lookup('frame')
     *      frame.values.beam   // '70x270'
     *      frame.from          // 'exact', 'neighbour' (the worst of the results around it) or 'run'
     *
     *  Where the table has no answer (an input outside it, no table at all) the pipeline runs and
     *  its table's first row is the result, `from: 'run'` with `why` it ran. With `{ run: false }`
     *  that gives null instead.
     *
     *  @param table    Name of the table, as the pipeline tabulates it
     *  @param options  `run: false`: never run the component, null when the table has no answer
     */
    lookup(table:string, options:{ run?:boolean } = {}): { values:Record<string, any>, from:'exact'|'neighbour'|'run', at?:Record<string, any>, why?:string }|null
    {
        const at = `$component("${this.label}")::lookup()`;
        if(typeof table !== 'string' || !table){ throw new Error(`${at}: Please give the name of the table, like lookup('frame')`); }
        const pipeline = this._pipeline ?? 'default';
        const data = this._runner.getDesignTables(this.ref)?.find(t => t.name === table && t.pipeline === pipeline);
        let why = data ? null : `no table '${table}' of pipeline '${pipeline}' was worked out for this component`;
        if(data)
        {
            const designTable = new DesignTable(data);
            const inputs = this._lookupInputs(designTable, pipeline);
            // made from other code: the script changed since
            const code = this._getComponentScript()?.code;
            const stale = !!data.made?.code && typeof code === 'string' && designCodeMark(code) !== data.made.code;
            // the table is of one value of everything that is no axis: another value, another calculation
            why = stale ? 'the script changed since the table was made' : this._lookupDiffers(designTable, pipeline);
            const found = why ? null : designTable.lookup(inputs);
            if(found){ return { values: found.values, from: found.from, at: found.at }; }
            why = why ?? designTable.why(inputs);
        }
        if(options.run === false || !this._mayRun()){ return null; }
        // the real thing: run the pipeline and take the first row of its table
        const db:any = this.get(`${pipeline}/tables`);
        const row = db?.table?.(table)?.toData?.()?.[0];
        if(!row){ throw new Error(`${at}: pipeline '${pipeline}' of the component made no table '${table}'`); }
        return { values: row, from: 'run', ...(why ? { why } : {}) };
    }

    /** What this component is asked with that the table was not made with, in words; or null */
    _lookupDiffers(table:DesignTable, pipeline:string):string|null
    {
        const env = new Env(this._componentEnv());
        const script = this._getComponentScript();
        const preset = (this._preset && script) ? this._presetValues(script) : {};
        const given = this._pipelineArgs[pipeline] ?? {};
        const plain = (v:any) => (v === undefined || v === null || ['number', 'string', 'boolean'].includes(typeof v)) ? v : JSON.stringify(v);
        const unknown = Object.keys(given).find(name => !table.axes.some(a => a.name === name) && table.fixed && !(name in table.fixed.args));
        if(unknown){ return `${unknown} is no argument the table knows`; }
        return table.differs({
            // a param nobody gave is at its default: as it was for the table, unless that gave it another value
            param: (name) => plain(this._params[name] ?? preset[name] ?? table.fixed?.paramDefaults?.[name]),
            arg: (name, as) => plain(this._argValue({ name, ...as }, given, env)),
            env: (name) => env.get(name) ?? null,
            envGiven: () => env.values(),
        });
    }

    /** The value an argument has for this component: given, else from the environment, else its default */
    _argValue(arg:{ name:string, from?:string, default?:any, units?:string }, given:Record<string, any>, env:Env):any
    {
        if(given[arg.name] !== undefined){ return given[arg.name]; }
        const fromEnv = (v:any) => (typeof v === 'number' ? convertEnvLength(v, envKey(arg.from!)?.units, arg.units) : v);
        if(arg.from && env.given(arg.from)){ return fromEnv(env.get(arg.from)); }
        return arg.default ?? (arg.from ? fromEnv(env.get(arg.from)) : undefined);
    }

    /** The inputs of a design table as this component is asked for: its params, the arguments
     *  given to the pipeline and the environment, each with what it is when nothing gave it */
    _lookupInputs(table:DesignTable, pipeline:string):Record<string, number|string|boolean>
    {
        const env = new Env(this._componentEnv());
        const script = this._getComponentScript();
        const preset = (this._preset && script) ? this._presetValues(script) : {};
        const given = this._pipelineArgs[pipeline] ?? {};
        const value = (axis:DesignAxis):any =>
        {
            if(axis.kind === 'env'){ return env.get(axis.name); }
            if(axis.kind === 'param')
            {
                const param:any = script?.params?.[axis.name];
                return this._params[axis.name] ?? preset[axis.name] ?? param?.default ?? param?._default ?? axis.default;
            }
            return this._argValue(axis, given, env);
        };
        return Object.fromEntries(table.axes.map(a => [a.name, value(a)]).filter(([, v]) => v !== undefined && v !== null));
    }

    /** Shortcut method for getting everything of single/default pipeline */
    all(): ImportComponentResult
    {
        return this.get([
            `${this._pipeline}/model/internal`,
            `${this._pipeline}/tables/*/internal`,
            `${this._pipeline}/docs/*/internal`,
            `${this._pipeline}/metrics/*/internal`,
        ]);
        // TODO: flatten results to { model, tables, docs, metrics }
    }

    /** The places its model is put by ($anchor() in its script), and what each has: an axis, a turn,
     *  and which one place() goes by when none is named. Where they are follows from the params:
     *  `model().anchors()`.
     *
     *      $component('screw').anchors()   // { entry: { axis: true, turn: false, default: true }, tip: ... }
     *
     *  Read from its manifest; without one the component runs. */
    anchors(): Record<string, AnchorInfo>
    {
        const script = this._getComponentScript();
        if(!script){ throw new Error(`$component("${this.label}")::anchors(): Cannot find component script in Runner.componentScripts cache. Make sure the component is loaded and available.`); }
        const known = script.manifest()?.anchors;
        if(known){ return known; }
        const outputs = [new ScriptOutputPath(`${this._pipeline}/model/internal`).internalize().resolvedPath];
        return this._executeRaw(script, outputs).meta?.anchors ?? {};
    }

    /** Print information on the component to the console: its script info, param
     *  definitions (with the values this importer would run with) and outputs.
     *  Chainable, so it can sit anywhere in a $component() statement:
     *
     *      $component('./timberwall').info();
     *      wall = $component('./timberwall', { WIDTH: 3000 }).info().model();
     *
     *  Read from the script and its manifest. Only a component without one (not run since its
     *  code changed), or with params the script does not have stored, is executed for its model:
     *  params defined in code ($PARAMS.define) only exist while it runs. That result is memoised
     *  like any other activation. */
    info(): this
    {
        const script = this._getComponentScript();
        if(!script)
        {
            throw new Error(`$component("${this.label}")::info(): Cannot find component script in Runner.componentScripts cache. Make sure the component is loaded and available.`);
        }

        const manifest = script.manifest();
        const known = !!manifest && manifest.params.every(name => !!script.params?.[name.toUpperCase()]);
        const outputs = [new ScriptOutputPath(`${this._pipeline}/model/internal`).internalize().resolvedPath];
        const r:Partial<RunnerScriptExecutionResult> = known ? {} : this._executeRaw(script, outputs);

        const params = (r.params ?? Object.values(script.params ?? {}).map(p => p.toData()))
            .slice()
            .sort((a, b) =>
                Number((b.group ?? '').toLowerCase() === 'main') - Number((a.group ?? '').toLowerCase() === 'main') || // 'main' group first
                (a.group ?? '').localeCompare(b.group ?? '') ||
                (a.order ?? 0) - (b.order ?? 0));

        const lines:Array<string> = [];
        const title = [script.name, script.version && `v${script.version}`, script.author && `by ${script.author}`].filter(Boolean).join(' ');
        lines.push(`$component("${this.label}")${title ? ` - ${title}` : ''}`);
        if(script.description){ lines.push(`  ${script.description}`); }

        lines.push(`  params (${params.length}):`);
        if(params.length === 0){ lines.push('    (none)'); }

        let group:string|undefined;
        params.forEach(p =>
        {
            if((p.group ?? '') !== (group ?? ''))
            {
                group = p.group;
                lines.push(`    [${group ?? ''}]`);
            }
            const given = Object.keys(this._params).find(k => k.toUpperCase() === p.name.toUpperCase());
            const value = (given !== undefined)
                ? `= ${this._fmt(this._params[given])} (default: ${this._fmt(p.default)})`
                : `= ${this._fmt(p.default)} (default)`;
            const extra = [
                this._paramBounds(p),
                p.units,
                p.label && p.label.toUpperCase() !== p.name.toUpperCase() ? `"${p.label}"` : undefined,
                p.description,
            ].filter(Boolean).join(', ');
            lines.push(`    ${p.name} (${p.type}) ${value}${extra ? `  ${extra}` : ''}`);
        });

        // Params given that the component does not define are silently ignored when running
        const unknown = Object.keys(this._params).filter(k => !params.some(p => p.name.toUpperCase() === k.toUpperCase()));
        if(unknown.length > 0)
        {
            lines.push(`  WARNING: given params not defined by component (ignored): ${unknown.join(', ')}`);
        }

        const meta = r.meta ?? manifest;
        if(meta)
        {
            if(meta.pipelines?.length){ lines.push(`  pipelines: ${meta.pipelines.join(', ')}`); }
            Object.entries(meta.pipelineArgs ?? {}).forEach(([name, args]) =>
            {
                lines.push(`  arguments of pipeline '${name}':`, ...args.map(a => `    ${describePipelineArg(a)}${a.label ? `  "${a.label}"` : ''}`));
            });
            if(meta.tables?.length){ lines.push(`  tables: ${meta.tables.join(', ')}`); }
            if(meta.docs?.length){ lines.push(`  docs: ${meta.docs.join(', ')}`); }
            if(meta.metrics?.length){ lines.push(`  metrics: ${meta.metrics.join(', ')}`); }
            const anchors = Object.entries(meta.anchors ?? {}).map(([name, a]) =>
                `${name} (${[a.axis ? 'axis' : 'point', a.turn && 'turn', a.default && 'default'].filter(Boolean).join(', ')})`);
            if(anchors.length){ lines.push(`  anchors, for place(): ${anchors.join(', ')}`); }
        }

        const msg = lines.join('\n');
        if(typeof this._scope?.console?.user === 'function'){ this._scope.console.user(msg); }
        else { console.info(msg); }

        return this;
    }

    /** Print and return the components available to $component('@author/name'): your own
     *  scripts first, as `:dev` (their latest version), then everything shared (latest
     *  shared version; add `:version` to pin one). $component() without a name prints
     *  them too.
     *
     *      $component();
     *      names = $component().list();
     *
     *  Printed once per importer, so $component().list() does not print twice. */
    list(): Array<string>
    {
        const { own, shared } = this._runner.listComponentGroups();
        const names = [...own, ...shared];
        if(this._listed){ return names; }
        this._listed = true;

        const lines = [(names.length > 0)
            ? `$component(): ${names.length} available component(s):`
            : `$component(): no components available. Add scripts to your workspace to use them as components.`];
        if(own.length > 0){ lines.push('  your scripts (latest version):', ...own.map(n => `    ${n}`)); }
        if(shared.length > 0){ lines.push('  shared (latest shared version, or add :version):', ...shared.map(n => `    ${n}`)); }
        const msg = lines.join('\n');
        if(typeof this._scope?.console?.user === 'function'){ this._scope.console.user(msg); }
        else { console.info(msg); }
        return names;
    }

    /** Short description of the value boundaries of a param, like "2000..8000 step 1" */
    _paramBounds(p:ScriptParamData):string|undefined
    {
        const s = (p.schema ?? {}) as Record<string, any>;
        if(Array.isArray(s.enum)){ return `options: ${s.enum.map(v => this._fmt(v)).join(' | ')}`; }
        const range = (s.minimum !== undefined || s.maximum !== undefined)
            ? `${s.minimum ?? ''}..${s.maximum ?? ''}`
            : undefined;
        const step = (s.multipleOf !== undefined) ? `step ${s.multipleOf}` : undefined;
        return [range, step].filter(Boolean).join(' ') || undefined;
    }

    _fmt(v:any):string
    {
        if(v === undefined){ return 'undefined'; }
        if(typeof v === 'string'){ return `"${v}"`; }
        try { return JSON.stringify(v); } catch { return String(v); }
    }

   
    /** Really get the script and execute in seperate component scope */
    _getAndExecute():ImportComponentResult
    {
        if(!this._runner){ throw new Error('ImportComponentController::_execute(): Runner not set!');}
        
        const script = this._getComponentScript();
    
        if(!script)
        {
            throw new Error(`$component("${this.label}")::_getAndExecute(): Cannot find component script in Runner.componentScripts cache. Make sure the component is loaded and available.`);
        }
        return this._executeComponentScript(script); // execute script in seperate component scope
    }

    /** Execute component script with params and requested outputs
     *  @param script - Script to execute
     *  @returns ImportComponentResult - result of the execution
     */
    _executeComponentScript(script:Script):ImportComponentResult
    {
        const requestedOutputs = (this._requestedOutputs.length === 0) ? this.DEFAULT_OUTPUTS : this._requestedOutputs;
        const r = this._executeRaw(script, requestedOutputs);

        //// TODO: 
        // Continue gathering results
        /* Check how we can flatten the result:
            - check how many pipelines
            - if single output
            - if multiple outputs
        */
        // A component without docs exports no docs output at all: requested docs still get an (empty) result
        const docsOutputs = (r.outputs ?? []).filter(o => o.path?.category === 'docs').map(o => o.path.pipeline);
        const missingDocs = requestedOutputs
            .map(p => new ScriptOutputPath(p).internalize())
            .filter(p => p.category === 'docs' && !docsOutputs.includes(p.pipeline))
            .map(p => ({ path: p.toData(), output: [] }));

        const outputManager = new ScriptOutputManager().fromResult({ ...r, outputs: [...(r.outputs ?? []), ...missingDocs] } as RunnerScriptExecutionResult); // tie outputs to path objects too

        // First make total tree, then apply shortcuts (if any)
        let result = {} as ImportComponentResult; 
        
        outputManager.getPipelines().forEach(pl => 
        {
            outputManager.getOutputsByPipeline(pl)
            .forEach( outPathObj =>
            {
                if(!result[pl]){ result[pl] = {} as ImportComponentResultPipelines };
                const pipelineResult = result[pl]; // reference
                // All outputs are grouped together (no specific entities like 'docs/report')
                // Make data directly available (flatten path and _output structure)
                pipelineResult[outPathObj.category] = outPathObj._output;

                // Docs are exported as Array<Document>. A doc without docs exports nothing
                if(outPathObj.category === 'docs')
                {
                    // Named after the component, so pages merged from it say where they came from
                    ((outPathObj._output ?? []) as Array<Document>).forEach(d => { d._component = script.name ?? this.label; });
                    pipelineResult['docs'] = this._selectDoc(pl, (outPathObj._output ?? []) as Array<Document>);
                }

                // Special import for model category - recreate SceneNode tree in main scope
                if(outPathObj.category === 'model' && outPathObj._output)
                {
                    const recreatedNode = this._recreateComponentObjTree(outPathObj._output as ComponentGraphNode, undefined, true, this._useCache);
                    // result is SmartShapeCollection of all (visible) shapes in the recreated subtree
                    const col = recreatedNode.shapes();
                    // Attach the root node so that .name() on the collection renames the scene node
                    col._layer = recreatedNode;
                    // the places it is put by: $anchor() in its script
                    const { anchors } = outPathObj._output as { anchors?: AnchorSet };
                    if(anchors?.length){ setAnchors(col, anchors); }
                    this._groupByLayers(col, recreatedNode);
                    pipelineResult['model'] = col;
                }
            });
        });

        // Flatten result if possible
        if(outputManager.getPipelines().length === 1)
        {
            const singlePipeline = outputManager.getPipelines()[0];
            result = result[singlePipeline];   
            // only one result
            if(outputManager.getOutputsByPipeline(singlePipeline).length === 1)
            {
                const singleOutput = outputManager.getOutputsByPipeline(singlePipeline)[0];
                result = result[singleOutput.category];
            }
        }
        
        return result;

    }

    /** Pick the document requested by name for this pipeline in get(), or return all.
     *  Never mutates the (possibly memoised) docs array */
    _selectDoc(pipeline:string, docs:Array<Document>):Document|Array<Document>
    {
        const name = this._entityFilters[`${pipeline}/docs`];
        if(name === undefined){ return docs; }

        const doc = docs.find(d => d._name === name);
        if(!doc)
        {
            throw new Error(`$component("${this.label}"): No document "${name}" in pipeline "${pipeline}". Available: ${docs.map(d => `"${d._name}"`).join(', ') || '(none)'}`);
        }
        return doc;
    }

    /** The request to run the component with: the run-wide settings of whoever calls it, its
     *  params and preset, and the outputs asked. The preset's values are those of `own`, the
     *  component's script as it is: not of a wrapped one (see parts()), which would run it once
     *  more to learn them */
    _componentRequest(script:Script, outputs:Array<string>, own:Script = script):RunnerScriptExecutionRequest
    {
        // Inherit the run-wide settings from whoever is calling us — the main script, or the
        // enclosing component when this one is nested. Without kernel, _executionStartRunInScope
        // falls back to 'mesh' and every component in a brep run silently modelled in mesh.
        const parentRequest = this._runner.getActiveExecRequest();

        const request:RunnerScriptExecutionRequest = {
            kernel: parentRequest?.kernel ?? 'mesh',
            unitSystem: parentRequest?.unitSystem,
            docUnitSystem: parentRequest?.docUnitSystem,
            locale: parentRequest?.locale, // its own translations come with its script
            modelUnits: parentRequest?.modelUnits,
            // the content the run was given (sheets, the make database): a component reads it as its parent does
            content: parentRequest?.content,
            script: script,
            component: this.label, // scope identifier
            // a preset's values, and over them the params given (see preset())
            params: this._preset ? { ...this._presetValues(own), ...this._params } : this._params,
            // the run is that preset, whatever params go over it ($PARAMS.activePreset())
            ...(this._preset ? { preset: this._preset } : {}),
            ...(Object.keys(this._pipelineArgs).length ? { pipelineArgs: this._pipelineArgs } : {}),
            env: this._componentEnv(),
            outputs: outputs,
        };

        return this._runner._checkRequestAndAddDefaults(request); // check request and add defaults if needed
    }

    /** Execute (or get memoised) raw Runner result of the component for the given outputs.
     *  No side effects in the calling scope: the component's scene tree is only recreated
     *  by _executeComponentScript() */
    _executeRaw(script:Script, outputs:Array<string>, own:Script = script):RunnerScriptExecutionResult
    {
        // A run for documents, by a script that also asks the component's parts(): the same run
        // makes the parts table, so parts() need not run the component once more. Its code ends
        // with componentDataCodeQuiet(), and it is asked the tables output as well.
        const parentCode = this._runner.getActiveExecRequest()?.script?.code ?? '';
        const withData = this._useCache && outputs.some(o => o.split('/')[1] === 'docs')
            && !script.code?.includes(COMPONENT_DATA_TABLE) && parentCode.includes('.parts(');
        const tablesOutput = `default/tables/internal`;
        const addedTables = withData && !outputs.some(o => o.startsWith('default/tables'));
        if(withData)
        {
            script = Script.fromData({ ...script.toData(), code: componentDataCodeQuiet(script.code ?? '') }) as Script;
            if(addedTables){ outputs = [...outputs, tablesOutput]; }
        }

        const request = this._componentRequest(script, outputs, own);

        // Identity of this activation. Built AFTER _checkRequestAndAddDefaults, so the
        // defaults it fills in (outputs above all) are part of the key rather than a
        // difference the cache cannot see.
        const cacheKey = this._runner._componentResultCacheKey(script, request);

        // noCache() resets as well as bypasses: drop the stale memo now, so a later ordinary
        // $component() re-executes instead of serving exactly what we were asked to skip.
        if(!this._useCache){ this._runner.clearComponentResultCache(cacheKey); }

        let r = this._useCache ? this._runner.getComponentResultFromCache(cacheKey) : null;
        this._fromCache = !!r;

        if(!r)
        {
            if(!this._mayRun()){ throw new Error(`$component("${this.label}"): this would run the component, and this run may only read what is known of its components (componentRuns: false)`); }
            r = this._runner._executeComponentScript(request);
            // also when the component's own code caught it: what it made without is not kept
            if(this._runner.hasMissedPublishedParts()){ this._stopForPublished(); }

            // Check for errors. Before caching: a component that threw gets another chance.
            if(r.status === 'error')
            {
                // it stopped for content the run was not given: the parent's run asks for it too
                if(r.needs?.content?.length)
                {
                    throw new ContentNeededError(`$component("${this.label}"): ${(r.errors?.[0] as any)?.message ?? 'needs content'}`, r.needs);
                }
                const msgs = (r.errors ?? []).map(e => (e && typeof e === 'object' && 'message' in e) ? (e as any).message : String(e)).join('; ');
                throw new Error(`$component("${this.label}")::_executeComponentScript(): Error executing component script: ${msgs}`);
            }

            if(this._useCache){ this._runner.addComponentResultToCache(cacheKey, r); }
        }

        // Also for a memoised result: it is as incomplete as the first time
        (r.warnings ?? []).forEach(warning => this._scope?.console?.warn?.(`$component("${this.label}"): ${warning}`));

        if(withData)
        {
            const cell = this._componentDataCell(r);
            if(cell !== null){ this._runner.addComponentDataToCache(this._runner._componentDataKey(own, this._componentRequest(own, [])), cell); }
            // the caller gets what it asked for, not the tables it did not
            if(addedTables){ r = { ...r, outputs: (r.outputs ?? []).filter(o => !(o.path?.category === 'tables' && o.path?.pipeline === 'default')) }; }
        }

        return r;
    }

    /** The parts table's JSON cell in a run's outputs, or null */
    _componentDataCell(r:RunnerScriptExecutionResult):string|null
    {
        const tables = (r.outputs ?? []).find(o => o.path?.category === 'tables')?.output as any;
        const cell = tables?.table?.(COMPONENT_DATA_TABLE)?.toData?.()?.[0]?.data;
        return (typeof cell === 'string') ? cell : null;
    }

     /** Get component script from Runners cache (in Runner.componentScripts) */
    _getComponentScript():Script|null
    {
        return this._runner.getComponentScriptFromCache(this.ref);
    }

    /** Recreate a component's scene subtree under the parent scope's modeler.
     *
     *  Walks the ComponentGraphNode tree produced by SceneNode.toComponentGraph(),
     *  creating fresh SceneNodes and re-binding each shape's `_modeler` to
     *  the main scope's modeler so subsequent ops (export, layouter, etc.)
     *  resolve against the correct kernel. */
    _recreateComponentObjTree(tree: ComponentGraphNode, parentNode?: SceneNode, onlyVisible: boolean = true, copyShapes: boolean = false): SceneNode
    {
        if (onlyVisible && tree.style?.visible === false)
        {
            // Of what is hidden only helpers come along (the hole a bolt needs)
            const helpers = this._onlyHelpers(tree);
            if (!helpers){ return parentNode ?? new SceneNode(tree.name); }
            tree = helpers;
            onlyVisible = false;
        }

        const mainModeler = this._scope._archiyou.modeler;
        const newNode = new SceneNode(tree.name);

        if (tree.style && Object.keys(tree.style).length > 0)
        {
            newNode.setStyle(tree.style);
        }

        // Attach BEFORE setShape() below: adoption resolves the sid provider through the
        // scene root, which this node only reaches once it is in the caller's tree.
        if (parentNode)
        {
            parentNode.addChild(newNode);
        }
        else
        {
            // Land in the caller's active layer (set with layer('..')), like any shape it makes
            (mainModeler.activeLayer() ?? mainModeler.scene()).addChild(newNode);
        }

        if (tree.shape)
        {
            // Re-parenting MOVES a shape: it gets the main scope's modeler and a new node, and
            // the caller is free to mutate it afterwards. That is fine for a one-shot result,
            // but a memoised tree has to survive for the next hit - and a Shape can only be in
            // one SceneNode - so hand out a clone whenever the result is (or just became)
            // cached. Uncached calls keep the cheaper move.
            const shape = (copyShapes ? this._copyComponentShape(tree.shape) : tree.shape) as any;
            shape._modeler = mainModeler;
            shape._node = null;
            // The component ran in its own scope, with its own Modeler and so its own sid
            // sequence. Those numbers mean nothing here: drop them so the caller's scene
            // renumbers the shape on adoption, keeping the old one only as provenance. Without
            // this a moved (uncached) shape would keep a component-scope sid while a copied
            // (cached) one got a caller sid — the cache would be observable.
            if (shape._sid) { shape._sidFrom = shape._sid; shape._sid = 0; }
            // those of the parts it is made of itself are its own affair: it names again what it hands on
            dropAnchors(shape);
            newNode.setShape(shape);
        }

        tree.children.forEach(childData =>
        {
            this._recreateComponentObjTree(childData, newNode, onlyVisible, copyShapes);
        });

        return newNode;
    }

    /** The part of a tree with helper shapes, or null when it has none */
    _onlyHelpers(tree: ComponentGraphNode): ComponentGraphNode|null
    {
        const children = tree.children.map(child => this._onlyHelpers(child)).filter(child => child !== null);
        const shape = isHelper(tree.shape) ? tree.shape : null;
        return (shape || children.length) ? { ...tree, shape, children } : null;
    }

    /** Each top layer of the component is a group of its model: bolt.body, bolt.hole */
    _groupByLayers(col: any, root: SceneNode): void
    {
        // toComponentGraph() put the component's name before those of its layers
        const prefix = `${root.name}_`;
        const groups = root.children().filter(node => node.isLayer()).map(node => ({
            name: node.name.startsWith(prefix) ? node.name.slice(prefix.length) : node.name,
            shapes: node.shapes().toArray(),
        }));
        setGroups(col, groups);
        col._layerGroups = new Set(groups.map(group => group.name));
    }

    /** Clone one shape out of a cached component tree.
     *
     *  Not simply `_copy()`: that is each kernel's PURE clone and the two carry different
     *  amounts of metadata with it - meshup drops name/material/product/modeler, brep keeps those but
     *  does not carry `style`, which is where `.color()` on a shape lands. Restoring both
     *  halves here keeps a cached component visually and nominally identical to an uncached
     *  one, instead of leaking the difference into the scene. */
    _copyComponentShape(shape: any): any
    {
        if (typeof shape?._copy !== 'function')
        {
            console.warn(`$component("${this.label}")::_copyComponentShape(): Shape has no _copy(); reusing the original. The memoised component tree may be mutated through it.`);
            return shape;
        }

        const copy = shape._copy();

        copy._inheritSid?.(shape);
        copy._name = shape._name;
        copy._nameInherited = shape._nameInherited;
        copy._material = shape._material;
        copy._product = shape._product; // what it is as a part (shape.product()): a cached wall's studs stay studs
        if (shape._fastening) { copy._fastening = shape._fastening; } // a screw of make.fasten(): counted by make.parts()
        copy._scene = shape._node?.root?.() ?? shape._scene;

        if (shape.style && typeof copy.style?.merge === 'function')
        {
            copy.style.merge(shape.style.explicitData());
        }

        return copy;
    }

    //// UTILS ////

    /** Either directly name, or is a code a label with snippet */
    generateName()
    {
        return (Script.isProbablyCode(this.ref)) 
                    ? `<<inline code>>:${this.ref.trim().replace(/\s+/g, ' ').substring(0,20)}...`
                    : this.ref;
    }

}

