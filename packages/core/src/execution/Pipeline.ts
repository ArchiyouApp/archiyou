/**
 *  Pipeline.ts
 *      A named step that runs after the model: drawings of it, a cutting plan, an offer.
 *      Its output is kept apart from the model, so a script can have several of them and
 *      the user picks which one to see or export.
 *
 *      $pipeline('drawings', function()
 *      {
 *          iso = all().iso();
 *          front = all().elevation('front').autoDim();
 *          return { iso, front }; // the output: layers 'iso' and 'front'
 *      });
 *
 *      doc.create('spec').pipeline('drawings')   // or .pipeline(fn): a pipeline named 'spec'
 *          .page('p').view('iso').shapes('iso');
 *
 *      Outputs: drawings/model/dxf, drawings/model/glb, drawings/docs/spec/pdf (see ScriptOutputManager)
 *
 *     NOTES:
 *          - RUNS: only when one of its outputs is requested (or a document bound to it is
 *                  exported), at most once per execution, after the default outputs are made.
 *          - SCOPE: the function is written in the main script, so it reads the model, its
 *                  variables and helper functions like any other code there. What it makes stays
 *                  with the pipeline:
 *                      - variables it assigns (and the ones it returns) go to an overlay on the
 *                        main scope (vars()), so two pipelines can both have an 'iso'
 *                      - shapes it makes go to a capture (Modeler.beginCapture), not the model
 *                      - annotations it makes go with its output, not the model's
 *                  It can still change shapes of the model in place (model.move()): copy first.
 *          - RETURN: `return { name: shape, ... }` makes the output scene, one layer per key.
 *                  Without a return the shapes it made are the output.
 *          - SYNC/ASYNC: the function can be async; the Runner awaits it before exporting.
 *          - ARGS: .arg(name, type, options) declares a value the pipeline needs and the model does
 *                  not. The pipeline reads it as $NAME; it is in the overlay, so only there. Given by
 *                  $component().pipeline(name, values) or request.pipelineArgs (see PipelineArgs.ts).
 */

import type { SceneNode } from '@archiyou/meshup'

import { collectAnnotations } from '../annotator/annotationLayer'
import { isKernelShapeOrCollection } from '../modeler/typeguards'
import { definePipelineArg, resolvePipelineArgs } from './PipelineArgs'
import type { Env } from './Env'
import type { PipelineArgData, PipelineArgOptions, PipelineArgType, PipelineArgValue, PipelineDesignData } from './types'

/** What one run of a pipeline left */
export interface PipelineRun
{
    returned: Record<string, any> | null // what the function returned, as { name: value }
    output: SceneNode | null // the scene its model outputs export
    annotations: Array<any> // the annotations its model outputs export
    created: { docs: Array<string>, tables: Array<string>, metrics: Array<string> } // entities it made
    error: Error | null
}

/** The state before a run, to compare with and restore afterwards */
interface PipelineRunStart
{
    overlay: Record<string, any> | null
    capturing: boolean
    annotations: Array<any>
    docs: Array<string>
    tables: Array<string>
    metrics: Array<string>
}

/** A pipeline, as `$pipeline(name, fn)` gives it: a named step that runs after the model and
 *  makes an output from it (drawings, a cutting plan), kept apart from the model.
 *
 *  It runs when its output is asked for: pick it in the chip next to the run button (the
 *  viewer then shows only its output, *Model* goes back), export it with *Export to…*, give
 *  it to a document with `doc.pipeline('name')`, or from the command line with
 *  `archiyou run script.js --pipeline name:dxf,svg`. While writing it, `.show()` puts what it
 *  makes in the model too.
 *
 *  What it needs to know and the model does not (the height of the house a frame stands in) it
 *  declares with `.arg()`, and whoever asks for the pipeline gives it.
 *
 *  @example
 *  $pipeline('drawings', function()
 *  {
 *      return { iso: all().iso(), front: all().elevation('front') };
 *  }).show();
 */
export class Pipeline
{
    /** Its name: what documents and outputs refer to it by */
    name: string
    _function: (mainScope?: any) => any
    /** Registered by a document (doc.pipeline(fn)) and named after it */
    _auto = false
    /** Called when the function throws. Set by the Runner; else the error goes to the scope console
     *  @internal */
    onError: ((e: Error) => void) | null = null
    /** Also put what it makes in the model (see show()) */
    _show = false
    /** The values this run gives for its arguments. Set by the Runner, from the request
     *  @internal */
    givenArgs: () => Record<string, unknown> = () => ({})
    /** The environment of this run ($env), for arguments that name it (`from`). Set by the Runner
     *  @internal */
    env: () => Env | null = () => null
    /** Whether the script has a param with this name. Set by the Runner
     *  @internal */
    isParam: (name: string) => boolean = () => false

    private _args: Array<PipelineArgData> = [];

    private _designs: Array<PipelineDesignData> = [];
    /** The most runs one table may take */
    static MAX_TABULATE_RUNS = 400;
    private _argValues: Array<PipelineArgValue> | null = null; // once it started
    private _vars: Record<string, any> = {}
    private _run: PipelineRun | null = null
    private _pending: Promise<this> | null = null

    constructor(name: string, fn?: (mainScope?: any) => any)
    {
        this.name = name;
        if (fn) { this.do(fn) }
    }

    /** Set the function of the pipeline */
    do(fn: (mainScope?: any) => any): this
    {
        if (typeof fn !== 'function')
        {
            throw new Error(`$pipeline('${this.name}', fn): Please give a function, like $pipeline('${this.name}', function(){ ...; return { iso } })`);
        }
        this._function = fn;
        return this;
    }

    /** Show what the pipeline makes in the model too, to check it while writing it. It runs
     *  after the script, like for an export, and copies of the shapes it made go into a
     *  layer named after it ('techdraw (pipeline)'), its dimensions with them. Shapes of the
     *  model it returns are already there. For checking only: the model's exports get them too,
     *  so take it out when the pipeline is done. Its own outputs stay as they are.
     *  @returns The pipeline.
     *
     *  @example
     *  $pipeline('techdraw', function()
     *  {
     *      return { front: all().elevation('front').autoDim() };
     *  }).show();
     */
    show(): this
    {
        this._show = true;
        return this;
    }

    //// ARGUMENTS ////

    /** Declare an argument: a value the pipeline needs and the model does not, like the height of
     *  the house for a calculation of the frame in it. The pipeline reads it as `$NAME`, like a
     *  param; outside the pipeline it has no value. What changes the shape is a param
     *  (`$PARAMS.define()`), what only changes the output of this pipeline an argument.
     *
     *  It is a number, a boolean, a text or one of options. Whoever asks for the pipeline gives the
     *  values: `$component('./frame').pipeline('struct', { HOUSE_HEIGHT: 10000 })`, or
     *  `--arg struct.HOUSE_HEIGHT=10000` on the command line. What is not given has its default; an
     *  argument without a default has to be given, or the pipeline stops and says so.
     *
     *  With `from` it names what it is in the environment (`$env`): what the script on top said
     *  about the site and the building reaches it without being handed down by name. What the
     *  pipeline is given still goes first.
     *
     *  @param name     Its name, like 'HOUSE_HEIGHT'. Not that of a param of the script.
     *  @param type     'number', 'boolean', 'text' or 'options'
     *  @param options  default, label, units, description, options, min, max, step, from. A
     *                  number has no range unless you give min or max. `from` is a name of the
     *                  environment, like 'building.height'.
     *  @returns The pipeline.
     *
     *  @example
     *  $pipeline('struct', function()
     *  {
     *      print(`Wind on a house of ${$HOUSE_HEIGHT} mm, ${$TERRAIN}`);
     *  })
     *  .arg('HOUSE_HEIGHT', 'number', { units: 'mm', label: 'Ground to ridge', from: 'building.height' })
     *  .arg('TERRAIN', 'options', { options: ['unbuilt', 'built'], default: 'unbuilt' });
     */
    arg(name: string, type: PipelineArgType, options: PipelineArgOptions = {}): this
    {
        const arg = definePipelineArg(this.name, name, type, options);
        if (this._args.some(a => a.name === arg.name))
        {
            throw new Error(`$pipeline('${this.name}').arg('${arg.name}'): This pipeline already has an argument ${arg.name}`);
        }
        this._checkNotParam(arg);
        this._args = [...this._args, arg];
        return this;
    }

    /** Its arguments with the values of this run. `given` is false for a value nobody gave: it is
     *  the default, so a report can say that it was assumed. `source` says where a value is from:
     *  'given' to the pipeline, 'env' for the environment, 'default'.
     *
     *  @example
     *  struct = $pipeline('struct', function()
     *  {
     *      struct.args().forEach(a => print(`${a.label}: ${a.value} ${a.units}${a.given ? '' : ' (assumed)'}`));
     *  })
     *  .arg('HOUSE_HEIGHT', 'number', { default: 10000, units: 'mm', label: 'Ground to ridge' });
     */
    args(): Array<PipelineArgValue>
    {
        return this._argValues ?? resolvePipelineArgs(this.name, this._args, this.givenArgs(), this.env());
    }

    /** Its arguments as declared, without values
     *  @internal */
    argDefinitions(): Array<PipelineArgData>
    {
        return this._args;
    }

    /** Have one of its tables worked out over a range of inputs, once, so that who uses this
     *  script as a component can look the result up instead of running the pipeline: the beam a
     *  frame needs per span and height of the house.
     *
     *  The first row of the table is the result. An input is an argument of this pipeline, a
     *  param of the script, or a name of the environment (`'site.windArea'`). Nothing runs here:
     *  the table is made when the script is published, or with `archiyou tabulate` on the command
     *  line, with one run per combination of the values. Read it with
     *  `$component(..).pipeline(name).lookup(table)`.
     *
     *  @param table    Name of a table the pipeline makes (`calc.table(name, …)`)
     *  @param options  `over`: per input the values to work it out for, numbers going up.
     *                  `worst`: the column that says which of two results is the worse, the
     *                  larger unless `{ column, order: 'min' }`: between two values of an input
     *                  a lookup takes the worse of the results around it.
     *  @returns The pipeline.
     *
     *  @example
     *  $pipeline('struct', function()
     *  {
     *      calc.table('frame', [{ beam: '70x270', used: 90 }]);
     *  })
     *  .arg('HOUSE_HEIGHT', 'number', { units: 'mm', from: 'building.height' })
     *  .tabulate('frame', { over: { SPAN: [4000, 5000, 6000], HOUSE_HEIGHT: [6000, 9000, 12000] }, worst: 'used' });
     */
    tabulate(table: string, options: { over: Record<string, Array<number | string | boolean>>, worst?: string | { column: string, order?: 'max' | 'min' } }): this
    {
        const at = `$pipeline('${this.name}').tabulate(${typeof table === 'string' ? `'${table}'` : String(table)})`;
        if (typeof table !== 'string' || !table.trim()) { throw new Error(`${at}: Please give the name of a table the pipeline makes`); }
        if (this._designs.some(d => d.table === table)) { throw new Error(`${at}: This pipeline already has that table worked out`); }
        const over = options?.over;
        if (!over || typeof over !== 'object' || Array.isArray(over) || Object.keys(over).length === 0)
        {
            throw new Error(`${at}: Please say over which inputs, like { over: { SPAN: [4000, 5000, 6000] } }`);
        }
        const plain = (v: unknown) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
        const axes = Object.entries(over).map(([name, values]) =>
        {
            if (!Array.isArray(values) || values.length === 0 || !values.every(plain))
            {
                throw new Error(`${at}: ${name} should be a list of numbers, texts or true/false, like [4000, 5000, 6000]`);
            }
            const sorted = values.every(v => typeof v === 'number') ? [...values].sort((a, b) => (a as number) - (b as number)) : [...values];
            if (new Set(sorted).size !== sorted.length) { throw new Error(`${at}: ${name} has the same value twice`); }
            return [name, sorted] as const;
        });
        const runs = axes.reduce((n, [, values]) => n * values.length, 1);
        if (runs > Pipeline.MAX_TABULATE_RUNS)
        {
            throw new Error(`${at}: ${axes.map(([, v]) => v.length).join(' x ')} = ${runs} runs is more than the ${Pipeline.MAX_TABULATE_RUNS} a table may take. Give fewer values or fewer inputs`);
        }
        const worst = typeof options.worst === 'string' ? { column: options.worst, order: 'max' as const }
            : options.worst ? { column: options.worst.column, order: options.worst.order ?? 'max' } : undefined;
        if (worst && (typeof worst.column !== 'string' || !worst.column)) { throw new Error(`${at}: worst should name a column of the table, like 'used'`); }
        this._designs = [...this._designs, { table, over: Object.fromEntries(axes), ...(worst ? { worst } : {}) }];
        return this;
    }

    /** The tables it asks to be worked out, as declared
     *  @internal */
    designDefinitions(): Array<PipelineDesignData>
    {
        return this._designs;
    }

    private _checkNotParam(arg: PipelineArgData): void
    {
        if (this.isParam(arg.name))
        {
            throw new Error(`$pipeline('${this.name}').arg('${arg.name}'): The script has a param ${arg.name}, so $${arg.name} would mean two things. Give the argument another name`);
        }
    }

    //// RESULTS ////

    /** Has it run (successfully or not) */
    get done(): boolean
    {
        return this._run !== null;
    }

    /** What the last run left, or null when it did not run yet */
    result(): PipelineRun | null
    {
        return this._run;
    }

    error(): Error | null
    {
        return this._run?.error ?? null;
    }

    /** The scene its model outputs export */
    output(): SceneNode | null
    {
        return this._run?.output ?? null;
    }

    /** The variables it assigned and returned, and its arguments ($NAME) */
    vars(): Record<string, any>
    {
        return this._vars;
    }

    //// RUN ////

    /** Run the function once (later calls give the same run), awaiting it when it is async.
     *  @param scope the main execution scope
     *  @param modules the Archiyou modules of that scope (modeler, annotator, docs, calc, console)
     *  @internal */
    async run(scope: Record<string, any>, modules: Record<string, any>): Promise<this>
    {
        if (this._run) { return this }
        if (this._pending) { return this._pending }

        this._pending = (async () =>
        {
            const start = this._begin(scope, modules);
            let value: any = null;
            let error: Error | null = null;
            try
            {
                value = await this._call(scope);
            }
            catch (e)
            {
                error = e as Error;
            }
            this._finish(scope, modules, start, value, error);
            return this;
        })();

        return this._pending;
    }

    /** Run the function once without awaiting, for code that needs the result right away
     *  (documents outside a Runner, component internals). An async function is not awaited:
     *  what it returns later still reaches vars(), but its shapes are not captured.
     *  @internal */
    runSync(scope: Record<string, any>, modules: Record<string, any>): this
    {
        if (this._run || this._pending) { return this }

        const start = this._begin(scope, modules);
        let value: any = null;
        let error: Error | null = null;
        try
        {
            value = this._call(scope);
        }
        catch (e)
        {
            error = e as Error;
        }

        if (typeof value?.then === 'function')
        {
            console.warn(`Pipeline::runSync(): Pipeline '${this.name}' is async, but its results are needed right away. Request one of its outputs instead (like '${this.name}/model/glb').`);
            value.then((v: any) => Object.assign(this._vars, this._returnedOf(v) ?? {}), () => {});
            value = null;
        }

        this._finish(scope, modules, start, value, error);
        return this;
    }

    /** Call the function, its arguments as $NAME in the overlay (see _begin()) */
    private _call(scope: Record<string, any>): any
    {
        this._args.forEach(a => this._checkNotParam(a)); // the param can be defined after the pipeline
        this._argValues = this.args();
        Object.assign(this._vars, Object.fromEntries(this._argValues.map(a => [`$${a.name}`, a.value])));
        return this._function.call(scope, scope);
    }

    private _begin(scope: Record<string, any>, modules: Record<string, any>): PipelineRunStart
    {
        const start = {
            overlay: scope._overlay ?? null,
            capturing: typeof modules?.modeler?.beginCapture === 'function',
            annotations: [...(modules?.annotator?.getAnnotations?.() ?? [])],
            docs: modules?.docs?.docs?.() ?? [],
            tables: modules?.calc?.getTableNames?.() ?? [],
            metrics: modules?.calc?.getMetricNames?.() ?? [],
        };

        if (start.capturing) { modules.modeler.beginCapture(this.name) }
        scope._overlay = this._vars; // variable writes go to this pipeline (see Runner.createScope)
        return start;
    }

    private _finish(scope: Record<string, any>, modules: Record<string, any>, start: PipelineRunStart, value: any, error: Error | null): void
    {
        scope._overlay = start.overlay;
        const capture = start.capturing ? modules.modeler.endCapture() : null;

        const returned = error ? null : this._returnedOf(value);
        Object.assign(this._vars, returned ?? {});

        // The annotations it made go with its output: take them out of the model's
        const annotator = modules?.annotator;
        const before = new Set(start.annotations);
        const made = (annotator?.getAnnotations?.() ?? []).filter((a: any) => !before.has(a));
        if (made.length > 0) { annotator?.setAnnotations?.(start.annotations) }

        const fromReturned = Object.values(returned ?? {})
            .filter(v => isKernelShapeOrCollection(v))
            .flatMap(v => collectAnnotations(v));

        const createdOf = (now: Array<string>, then: Array<string>) => now.filter(n => !then.includes(n));

        // A table it returns is its output by the name it returns it under ({ offer: house.offer() }
        // gives <pipeline>/tables/offer/*), as a document's .table('offer') finds it; the name it
        // was made under is not an output of its own then
        const db = modules?.calc?.db;
        const returnedTables = Object.entries(returned ?? {}).filter(([, v]) => isCalcTable(v));
        returnedTables.forEach(([key, table]) => db?.saveTable?.(table, key));
        const aliased = new Set(returnedTables.map(([, table]) => table));
        const tables = createdOf(modules?.calc?.getTableNames?.() ?? [], start.tables)
            .filter(n => returnedTables.some(([key]) => key === n) || !aliased.has(db?.table?.(n)));

        this._run = {
            returned,
            output: modules?.modeler?.pipelineScene?.(this.name, capture, returned) ?? capture,
            annotations: [...new Set([...made, ...fromReturned])],
            created: {
                docs: createdOf(modules?.docs?.docs?.() ?? [], start.docs),
                tables,
                metrics: createdOf(modules?.calc?.getMetricNames?.() ?? [], start.metrics),
            },
            error,
        };

        if (error)
        {
            const message = `Pipeline '${this.name}' failed: ${error?.name ?? 'Error'}: ${error?.message ?? error}`;
            console.error(`Pipeline::run(): ${message}`);
            this.onError ? this.onError(error) : modules?.console?.error?.(message);
        }
    }

    /** What the function returned as { name: value }: an object as is, a single shape under
     *  the pipeline name, anything else nothing */
    private _returnedOf(value: any): Record<string, any> | null
    {
        if (isKernelShapeOrCollection(value)) { return { [this.name]: value } }
        if (value && typeof value === 'object' && !Array.isArray(value)) { return value }
        return null;
    }
}

/** A calc Table (not a document's): rows, footers and an HTML page */
function isCalcTable(v: any): boolean
{
    return !!v && typeof v === 'object' && typeof v.toData === 'function' && typeof v.computeFooterRows === 'function' && typeof v.toHtml === 'function';
}
