/**
 *  `archiyou components <file.js> --makedb <snapshot.json>`: the variants of a component script as
 *  rows of its product sheet's components tab.
 *
 *  A component script names its variants as presets: what makes each variant (its layers), with
 *  the component's id in the sheet (the option `component`, else the preset's name), a label and
 *  what it is a variant of. The reference size is the script's defaults:
 *
 *      $PARAMS.preset('esb', { DEPTH: 235, SHEATHING: 'esb15' },
 *          { component: 'timber_frame_wall_esb', label: 'Timber frame wall 235, wood fiber, ESB', variantOf: 'timber_frame_wall' })
 *
 *  Per preset the script runs with the make database (a snapshot of the sheet, archiyou makedb);
 *  its shapes are taken off as products (make.estimate(all()).componentRows()) and its Rc is taken from the
 *  layers (materials.rc(), ISO 6946). The table says what each component holds; --write puts them
 *  in the tab components of the sheet the snapshot was made from (or --sheet), each replacing its
 *  rows there, a new variant after its family, with where it came from (source). Writing needs the
 *  service account (GOOGLE_SERVICE_ACCOUNT, google.ts).
 *
 *  The script is a local .js file (source: its name and a hash of its code), or a script of the
 *  library as the server's admin command writes it (source: author/name@version, source id the
 *  version's id):
 *
 *      pnpm admin:components export archiyou/timberwall:0.31 --out ./components     (apps/server)
 *      archiyou components ./components/timberwall@0.31.json --makedb makedb-2026-11-24.1.json --write
 */

import { createHash } from 'node:crypto';
import { basename, dirname, extname } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

import { type Args, columns, fail, out, quiet, round, userPath } from './common';
import { engine, makeDbContent, moduleDirs, scriptFile, linkComponents } from './run';
import { serviceAccount, sheetId } from './google';
import { writeComponents, type GeneratedComponent } from './sheetComponents';

const USAGE = 'archiyou components <file.js|script.json> --makedb <snapshot.json> [--sheet <url>] [--preset name]... [--write] [--json]';

/** What the script is given after its own code, to hand its component rows back */
const TAIL = `
__components_estimate = make.estimate(all());
__components_rows = __components_estimate.componentRows();
__components_check = __components_estimate.check();
__components_rc = (() => { try { return materials.rc(all()); } catch (e) { return { error: String(e.message ?? e) }; } })();
`;

export async function components(args: Args): Promise<number>
{
    const file = scriptFile(args, USAGE);
    if (!file) { return 1; }
    const snapshotFile = args.values.makedb?.[0] ? userPath(args.values.makedb[0]) : null;
    if (!snapshotFile || !existsSync(snapshotFile)) { fail(`usage: ${USAGE} (make a snapshot with archiyou makedb --sheet <url>)`); return 1; }
    const verbose = args.bools.has('verbose');
    const content = makeDbContent(snapshotFile);
    const snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8'));
    // the sheet to write to: the one the snapshot was made from, unless said otherwise
    const id = args.values.sheet?.[0] ? sheetId(args.values.sheet[0]) : String(snapshot.source?.sheet ?? '');

    const { runner, catalog } = await engine(verbose, moduleDirs(args));
    linkComponents(runner, [dirname(file), ...(args.values.components ?? []).map(userPath)]);
    // a .js file, or a script of the library as `pnpm admin:components export` writes it: its code,
    // params and presets, and which version it is
    const stored = extname(file) === '.json' ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (stored && typeof stored.code !== 'string') { fail(`${file}: not a script (no code)`); return 1; }
    const name = stored?.name ?? basename(file, extname(file));
    const own: string = stored?.code ?? readFileSync(file, 'utf8');
    const code = own + TAIL;
    // from the library: author, name and version; a local file has no version: its name and a hash of its code
    const source = stored
        // (an export of before 2026-12 says `bron`)
        ? { source: stored.source?.source ?? stored.source?.bron ?? `${stored.author}/${stored.name}@${stored.version ?? 'unversioned'}`, sourceId: stored.source?.id ?? stored.id }
        : { source: `file ${basename(file)} #${createHash('sha256').update(own).digest('hex').slice(0, 8)}` };
    const execute = async (params: Record<string, any>) =>
    {
        const script = stored ? { ...stored, code } : { name, code };
        const res: any = await quiet(verbose, () => runner.execute({ script, params, modules: catalog, content, outputs: [], messages: ['user', 'warn'] }));
        return { res, scope: runner.getScope('default') as any };
    };

    // the presets the script declares, run once at its defaults to find them
    const first = await execute({});
    if (first.res.status !== 'success') { fail(`the script fails: ${first.res.errors?.[0]?.message ?? first.res.status}`); return 1; }
    const params = first.scope._paramManager;
    const declared = Object.keys(params.getDefinedPresets());
    const wanted = args.values.preset ?? declared;
    const unknown = wanted.filter((p: string) => !declared.includes(p));
    if (unknown.length) { fail(`no preset ${unknown.join(', ')} in the script; it has: ${declared.join(', ') || 'none'}`); return 1; }
    if (!wanted.length) { fail('the script declares no presets: name its variants with $PARAMS.preset(id, values, { label, variantOf })'); return 1; }

    const made: Array<GeneratedComponent> = [];
    for (const preset of wanted)
    {
        const values = params.presetValues(preset);
        const options = params.presetOptions(preset);
        const { res, scope } = await execute(values);
        if (res.status !== 'success') { fail(`preset ${preset} fails: ${res.errors?.[0]?.message ?? res.status}`); return 1; }
        const rc = scope.__components_rc;
        made.push({
            id: options.component ?? preset,
            label: options.label ?? preset,
            variantOf: options.variantOf ?? null,
            values,
            script: name,
            source,
            rows: scope.__components_rows,
            rc: rc?.error ? null : rc,
            rcError: rc?.error ?? null,
            warnings: [...(res.warnings ?? []).map((w: any) => (typeof w === 'string' ? w : w.message)), ...(scope.__components_check ?? []).map((i: any) => `${i.where}: ${i.message}`)].filter(Boolean),
        });
    }

    if (args.bools.has('json')) { out(JSON.stringify(made, null, 1)); }
    else
    {
        out(`${made.length} component(s) from ${name}, priced by make database ${snapshot.version} (${snapshot.source?.title ?? id})`);
        const rows = [['component', 'variant of', 'Rc', 'depth', 'per m2', 'lines', 'label']];
        made.forEach(b =>
        {
            const size = Number(values(b).WIDTH) * Number(values(b).HEIGHT) / 1e6 || 1;
            const depth = b.rc ? b.rc.layers.reduce((s: number, l: any) => s + l.thickness, 0) * 1000 : NaN;
            rows.push([b.id, b.variantOf ?? '', b.rc ? round(b.rc.rc, 2) : '-', isNaN(depth) ? '-' : round(depth, 1), round(b.rows.totals.total / size, 2), String(b.rows.lines.length), b.label]);
        });
        columns(rows).forEach(l => out(l));
        made.filter(b => b.rcError).forEach(b => out(`${b.id}: no Rc: ${b.rcError}`));
        made.forEach(b => b.rows.noRecipe.length && out(`${b.id}: no recipe for ${b.rows.noRecipe.join(', ')}`));
        made.forEach(b => (b.warnings ?? []).filter((w: string) => w.startsWith('make.') || w.includes('.product(')).forEach((w: string) => out(`${b.id}: ${w}`)));
    }

    if (args.bools.has('write'))
    {
        if (!serviceAccount()) { fail('--write needs a service account (GOOGLE_SERVICE_ACCOUNT) with edit rights on the sheet'); return 1; }
        if (!id) { fail('--write: the snapshot names no sheet; give it with --sheet <url>'); return 1; }
        const written = await writeComponents(id, made);
        written.forEach(w => out(`written ${w.id}: components!A${w.from}:A${w.to}`));
    }
    return 0;
}

const values = (b: GeneratedComponent): Record<string, any> => b.values ?? {};
