/**
 *  `archiyou tabulate <file.js|script.json>`: make the design tables a script asks for
 *  (`$pipeline(name).tabulate(table, { over })`): one run of the pipeline per combination of the
 *  inputs, the first row of the table each time. As the server would make them when the script is
 *  published.
 *
 *  It writes them next to the script as `<name>.design.json`, where `archiyou run` finds them for
 *  a script that uses this one as a component: `$component('./name').pipeline(p).lookup(table)`
 *  then reads the table instead of running the pipeline.
 *
 *      archiyou tabulate ./frame.js                    →  ./frame.design.json
 *      archiyou tabulate ./frame.js --out tables.json --env site.country=NL
 */

import { basename, dirname, extname, join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

import { type Args, columns, envValues, fail, out, paramValues, quiet, round, userPath } from './common';
import { engine, moduleDirs, scriptFile, linkComponents } from './run';

const USAGE = 'archiyou tabulate <file.js|script.json> [--out file.json] [-p NAME=value]... [--env name=value]... [--json]';

/** Where the design tables of a script file are kept */
export function designFile(scriptPath: string): string
{
    return join(dirname(scriptPath), `${basename(scriptPath, extname(scriptPath))}.design.json`);
}

export async function tabulate(args: Args): Promise<number>
{
    const file = scriptFile(args, USAGE);
    if (!file) { return 1; }
    const verbose = args.bools.has('verbose');
    const { runner, core, catalog } = await engine(verbose, moduleDirs(args));
    linkComponents(runner, [dirname(file), ...(args.values.components ?? []).map(userPath)]);
    const stored = extname(file) === '.json' ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (stored && typeof stored.code !== 'string') { fail(`${file}: not a script (no code)`); return 1; }
    const name = stored?.name ?? basename(file, extname(file));
    const script = stored ?? { name, code: readFileSync(file, 'utf8') };
    // the params given hold for every run; an input of a table goes over them
    const fixed = paramValues(args.values.param);
    const started = performance.now();
    let last = 0;

    let tables: Array<any>;
    try
    {
        tables = await core.makeDesignTables(
            (request: any) => quiet(verbose, () => runner.execute({ script, modules: catalog, messages: ['user'], cache: false, ...request, params: { ...fixed, ...request.params } })),
            {
                params: stored?.params,
                env: args.values.env ? envValues(args.values.env) : undefined,
                made: { at: new Date().toISOString(), script: name, ...(stored?.version ? { version: String(stored.version) } : {}), code: core.designCodeMark(script.code) },
                onPoint: (done: number, of: number, table: string) =>
                {
                    // on stderr, so that --json stays clean: a table of a real calculation takes minutes
                    if (performance.now() - last > 2000 || done === of) { process.stderr.write(`  ${table}: ${done} of ${of} runs\n`); last = performance.now(); }
                },
            });
    }
    catch (e)
    {
        fail((e as Error).message);
        return 1;
    }
    if (!tables.length)
    {
        fail(`${basename(file)} asks for no tables: say which with $pipeline(name).tabulate(table, { over: { NAME: [values] } })`);
        return 1;
    }
    if (args.bools.has('json')) { out(JSON.stringify(tables, null, 1)); return 0; }

    const outFile = args.values.out?.[0] ? userPath(args.values.out[0]) : designFile(file);
    writeFileSync(outFile, JSON.stringify(tables, null, 1));
    tables.forEach(t =>
    {
        const failed = t.rows.filter((r: any) => !r.values);
        out(`${t.pipeline}/${t.name}  ${t.rows.length} runs over ${t.axes.map((a: any) => `${a.name} (${a.kind}, ${a.values.length})`).join(' x ')}`
            + `${failed.length ? `, ${failed.length} without a result` : ''}`);
        const cols: Array<string> = [...new Set<string>(t.rows.flatMap((r: any) => Object.keys(r.values ?? {})))]
            .filter(c => t.rows.some((r: any) => String(r.values?.[c] ?? '').length <= 24)).slice(0, 8);
        const cell = (v: any) => (typeof v === 'number' ? String(round(v, 2)) : String(v ?? ''));
        columns([[...t.axes.map((a: any) => a.name), ...cols],
            ...t.rows.map((r: any) => [...r.at.map(cell), ...(r.values ? cols.map(c => cell(r.values[c])) : [`(none: ${String(r.error ?? '').slice(0, 70)})`])])])
            .forEach(l => out(l));
    });
    out(`${round((performance.now() - started) / 1000, 1)}s  → ${outFile}`);
    return tables.some(t => t.rows.every((r: any) => !r.values)) ? 1 : 0;
}
