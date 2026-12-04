/**
 *  `archiyou components <file.js> --makedb <snapshot.json>`: what a component script publishes per
 *  preset, as the server makes it when a version is published or shared (make.componentData()):
 *  per preset its component id, unit, the element its parts make, their weight, hours, Rc and price.
 *
 *  A component script says what it is (make.component(id, { unit })) and names its variants as
 *  presets, each with its component id and label:
 *
 *      $PARAMS.preset('esb', { DEPTH: 235, SHEATHING: 'esb15' },
 *          { component: 'timber_frame_wall_esb', label: 'Timber frame wall 235, wood fiber, ESB', variantOf: 'timber_frame_wall' })
 *
 *  --json gives everything, the parts included. The script is a local .js file, or a script of the
 *  library as the server's admin command writes it:
 *
 *      pnpm admin:components export archiyou/timberwall:0.31 --out ./components     (apps/server)
 *      archiyou components ./components/timberwall@0.31.json --makedb makedb-2026-12-01.3.json
 */

import { basename, dirname, extname } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

import type { ComponentData } from '@archiyou/core/src/make/parts/component';

import { type Args, columns, fail, out, quiet, round, userPath } from './common';
import { engine, makeDbContent, moduleDirs, scriptFile, linkComponents } from './run';

const USAGE = 'archiyou components <file.js|script.json> --makedb <snapshot.json> [--preset name]... [--json]';

const UNIT_KEY: Record<string, keyof ComponentData['measures']> = { pcs: 'pcs', m: 'length', m2: 'area', m3: 'volume' };

export async function components(args: Args): Promise<number>
{
    const file = scriptFile(args, USAGE);
    if (!file) { return 1; }
    const snapshotFile = args.values.makedb?.[0] ? userPath(args.values.makedb[0]) : null;
    if (!snapshotFile || !existsSync(snapshotFile)) { fail(`usage: ${USAGE} (make a snapshot with archiyou makedb --sheet <url>)`); return 1; }
    const verbose = args.bools.has('verbose');
    const content = makeDbContent(snapshotFile);
    const snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8'));

    const { runner, core, catalog } = await engine(verbose, moduleDirs(args));
    const { componentDataCode, readComponentData, COMPONENT_DATA_OUTPUT } = core;
    linkComponents(runner, [dirname(file), ...(args.values.components ?? []).map(userPath)]);
    // a .js file, or a script of the library as `pnpm admin:components export` writes it
    const stored = extname(file) === '.json' ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (stored && typeof stored.code !== 'string') { fail(`${file}: not a script (no code)`); return 1; }
    const name = stored?.name ?? basename(file, extname(file));
    const code = componentDataCode(stored?.code ?? readFileSync(file, 'utf8'));
    const execute = async (params: Record<string, any>, preset?: string): Promise<ComponentData | string> =>
    {
        const script = stored ? { ...stored, code } : { name, code };
        const res: any = await quiet(verbose, () => runner.execute({ script, params, preset, modules: catalog, content, outputs: [COMPONENT_DATA_OUTPUT], messages: ['user', 'warn'] }));
        if (res.status !== 'success') { return res.errors?.[0]?.message ?? res.status; }
        return (readComponentData(res.outputs) as ComponentData | null) ?? 'the run handed over no component data';
    };

    // once to learn its presets, then once per preset
    const first = await execute({});
    if (typeof first === 'string') { fail(`the script fails: ${first}`); return 1; }
    const declared = Object.keys(first.presets);
    const wanted: Array<string> = args.values.preset ?? declared;
    const unknown = wanted.filter(p => !declared.includes(p));
    if (unknown.length) { fail(`no preset ${unknown.join(', ')} in the script; it has: ${declared.join(', ') || 'none'}`); return 1; }

    const made: Array<ComponentData> = [];
    if (!wanted.length || (first.component && !wanted.some(p => first.presets[p]?.options?.component === first.component)))
    {
        if (first.component) { made.push(first); }
    }
    for (const preset of wanted)
    {
        const data = await execute(first.presets[preset]!.values, preset);
        if (typeof data === 'string') { fail(`preset ${preset} fails: ${data}`); return 1; }
        if (data.component) { made.push(data); }
    }
    if (!made.length) { fail('the script is no component: say what it is with make.component(id, { unit })'); return 1; }

    if (args.bools.has('json')) { out(JSON.stringify(made, null, 1)); return 0; }
    out(`${made.length} component(s) from ${name}, with make database ${snapshot.version} (${snapshot.source?.title ?? ''})`);
    const rows = [['component', 'preset', 'unit', 'size', 'parts', 'kg', 'hours', 'Rc', `per unit (${made[0]!.summary.currency}, excl. surcharges and VAT)`, 'label']];
    made.forEach(d =>
    {
        const size = d.measures[UNIT_KEY[d.unit] ?? 'pcs'] || 1;
        rows.push([d.component ?? '', d.preset ?? '-', d.unit, String(round(size, 2)), String(d.parts.rows.length), String(round(d.summary.weight, 1)),
            String(round(d.summary.hours, 2)), d.summary.rc === null ? '-' : String(round(d.summary.rc, 2)), String(round(d.summary.subtotal / size, 2)), d.label]);
    });
    columns(rows).forEach(l => out(l));
    return 0;
}
