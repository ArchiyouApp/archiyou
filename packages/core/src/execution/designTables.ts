/**
 *  designTables.ts
 *      Make the design tables a script asks for ($pipeline().tabulate()): one run of the pipeline
 *      per combination of the inputs, the first row of the table each time. Who runs is the
 *      caller's: the command line (`archiyou tabulate`), a server when a script is published.
 *
 *      const tables = await makeDesignTables(script, request => runner.execute({ script, ...request }));
 *
 *      See DesignTable.ts for what a table is and how it is read.
 */

import type { PipelineArgData, PipelineDesignData } from './types'
import { designGrid, type DesignAxis, type DesignFixed, type DesignRow, type DesignTableData, type DesignValue } from './DesignTable'

/** What one run is asked: the inputs of a point of the grid, and the outputs to give */
export interface DesignRunRequest
{
    params: Record<string, any>
    pipelineArgs: Record<string, Record<string, number | string | boolean>>
    env: Record<string, number | string | boolean>
    outputs: Array<string>
}

/** What a run gives back, as far as it is read here: a result of Runner.execute() */
export interface DesignRunResult
{
    status?: string
    errors?: Array<any>
    warnings?: Array<any>
    outputs?: Array<{ path?: any, output?: any }>
    meta?: { pipelineArgs?: Record<string, Array<PipelineArgData>>, designs?: Record<string, Array<PipelineDesignData>> }
}

export type DesignRun = (request: DesignRunRequest) => Promise<DesignRunResult>

export interface MakeDesignTablesOptions
{
    /** The script's params, by name: for which input is a param and what it is when not given */
    params?: Record<string, { default?: any, _default?: any, units?: string, label?: string } | any>
    /** The environment to work the tables out in, besides the inputs that vary */
    env?: Record<string, number | string | boolean>
    /** Stored with each table */
    made?: DesignTableData['made']
    /** Called after each run */
    onPoint?: (done: number, of: number, table: string) => void
}

const failure = (r: DesignRunResult): string | null =>
    (r?.status && r.status !== 'success') ? String(r.errors?.[0]?.message ?? r.errors?.[0] ?? r.status) : null

const plainValue = (v: unknown): v is DesignValue =>
    v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))

/** The first row of a table in the outputs of a run, its plain values only; or null */
export function readDesignRow(outputs: DesignRunResult['outputs'], table: string): Record<string, DesignValue> | null
{
    const found = (outputs ?? []).find(o =>
    {
        const path = typeof o.path === 'string' ? o.path : (o.path?.requestedPath ?? o.path?.resolvedPath ?? '');
        return o.path?.entityName === table || String(path).split('/').includes(table);
    });
    const rows = found?.output;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || typeof row !== 'object') { return null; }
    return Object.fromEntries(Object.entries(row).filter(([, v]) => plainValue(v))) as Record<string, DesignValue>;
}

/** What kind of input a name is: an argument of the pipeline, a name of the environment, else a param */
function axisOf(name: string, values: Array<number | string | boolean>, args: Array<PipelineArgData>, params: MakeDesignTablesOptions['params']): DesignAxis
{
    const arg = args.find(a => a.name === name);
    if (arg)
    {
        return { name, kind: 'arg', values, ...(arg.units ? { units: arg.units } : {}), ...(arg.label ? { label: arg.label } : {}),
                 ...(arg.from ? { from: arg.from } : {}), ...(arg.default !== undefined ? { default: arg.default } : {}) };
    }
    const param = params?.[name];
    const preset = param?.default ?? param?._default;
    if (!param && name.includes('.')) { return { name, kind: 'env', values }; }
    return { name, kind: 'param', values, ...(param?.units ? { units: param.units } : {}), ...(param?.label ? { label: param.label } : {}),
             ...(plainValue(preset) && preset !== null ? { default: preset } : {}) };
}

/** What the runs of a table went by besides its axes: the params and arguments of the first, every
 *  name of the environment any of them read */
function fixedOf(wentBy: Array<NonNullable<PipelineDesignData['inputs']>>, axes: Array<DesignAxis>): DesignFixed | null
{
    const first = wentBy[0];
    if (!first) { return null; }
    const not = (kind: DesignAxis['kind']) => ([name]: [string, unknown]) => !axes.some(a => a.kind === kind && a.name === name);
    // an argument that takes its value from a name of the environment that is an axis varies with it
    const args = Object.entries(first.args).filter(not('arg')).filter(([, a]) => !(a.from && axes.some(x => x.kind === 'env' && x.name === a.from)));
    const all = wentBy.some(w => w.envAll);
    const envGiven = wentBy.find(w => w.envGiven)?.envGiven ?? {};
    const params = Object.entries(first.params).filter(not('param'));
    const given = params.filter(([name, value]) => first.paramDefaults && name in first.paramDefaults && first.paramDefaults[name] !== value);
    return {
        params: Object.fromEntries(params),
        ...(given.length ? { paramDefaults: Object.fromEntries(given.map(([name]) => [name, first.paramDefaults![name]])) } : {}),
        args: Object.fromEntries(args),
        env: Object.fromEntries(wentBy.flatMap(w => Object.entries(w.env)).filter(not('env'))),
        ...(all ? { envAll: true, envGiven: Object.fromEntries(Object.entries(envGiven).filter(not('env'))) } : {}),
    };
}

/**
 *  The design tables of a script: runs it once to learn what its pipelines ask for, then once
 *  per combination of the inputs of each table, one after the other. A run that fails leaves a
 *  row without values and says why; the others stand.
 */
export async function makeDesignTables(run: DesignRun, options: MakeDesignTablesOptions = {}): Promise<Array<DesignTableData>>
{
    const base = { params: {}, pipelineArgs: {}, env: { ...(options.env ?? {}) } };
    const first = await run({ ...base, outputs: ['default/tables/*/json'] });
    const wrong = failure(first);
    if (wrong) { throw new Error(`makeDesignTables(): the script fails: ${wrong}`); }
    const asked = Object.entries(first.meta?.designs ?? {}).flatMap(([pipeline, list]) => list.map(design => ({ pipeline, design })));
    const total = asked.reduce((n, { design }) => n + Object.values(design.over).reduce((m, v) => m * v.length, 1), 0);
    let done = 0;

    return asked.reduce<Promise<Array<DesignTableData>>>(async (before, { pipeline, design }) =>
    {
        const tables = await before;
        const axes = Object.entries(design.over).map(([name, values]) =>
            axisOf(name, values, first.meta?.pipelineArgs?.[pipeline] ?? [], { ...(options.params ?? {}), ...(design.params ?? {}) }));
        // what the runs went by besides the axes, as they say it themselves (meta.designs[..].inputs)
        const wentBy: Array<NonNullable<PipelineDesignData['inputs']>> = [];
        const rows = await designGrid(axes).reduce<Promise<Array<DesignRow>>>(async (soFar, at) =>
        {
            const made = await soFar;
            const of = (kind: DesignAxis['kind']) => Object.fromEntries(axes.map((a, i) => [a, at[i]] as const).filter(([a]) => a.kind === kind).map(([a, v]) => [a.name, v]));
            let row: DesignRow;
            try
            {
                const result = await run({ params: of('param'), pipelineArgs: { [pipeline]: of('arg') }, env: { ...base.env, ...of('env') },
                                           outputs: [`${pipeline}/tables/${design.table}/json`] });
                const error = failure(result);
                const values = error ? null : readDesignRow(result.outputs, design.table);
                const inputs = result.meta?.designs?.[pipeline]?.find(d => d.table === design.table)?.inputs;
                if (inputs) { wentBy.push(inputs); }
                // a pipeline that stops is a warning of the run, not its failure: it is why there is no table
                const stopped = (result.warnings ?? []).map(String).find(w => w.startsWith(`Pipeline '${pipeline}' failed: `))?.replace(`Pipeline '${pipeline}' failed: `, '');
                row = { at, values, ...((error || !values) ? { error: error ?? stopped ?? `the pipeline made no table '${design.table}'` } : {}) };
            }
            catch (e)
            {
                row = { at, values: null, error: (e as Error)?.message ?? String(e) };
            }
            options.onPoint?.(++done, total, design.table);
            return [...made, row];
        }, Promise.resolve([]));
        const fixed = fixedOf(wentBy, axes);
        return [...tables, { name: design.table, pipeline, axes, rows, ...(design.worst ? { worst: design.worst } : {}),
                             ...(fixed ? { fixed } : {}), ...(options.made ? { made: options.made } : {}) }];
    }, Promise.resolve([]));
}
