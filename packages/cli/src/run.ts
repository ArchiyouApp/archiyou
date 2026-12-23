/**
 *  Everything that runs a script on the kernel: `run`, `sweep` and `eval`, and the checks and
 *  pictures around a run: the views sheet, photos with the model drawn over them, the clash
 *  check, the inventory check, and photos with numbered markers (`mark`).
 *
 *  One Runner per process, reused for every run like the editor does.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

import { Resvg } from '@resvg/resvg-js';

import { type Args, DATA, columns, envValues, fail, out, paramValues, pipelineArgValues, quiet, round, userPath } from './common';
import { suggestNames } from './lookup';
import { type PublishSpec, apiBase, appBase, parsePublish, publishRecord, recordFulfillment, recordsContent, recordTablePaths, tablesOf } from './records';

//// TYPES ////

type Vec3 = [number, number, number];
interface Box { min: Vec3; max: Vec3 }

interface Part
{
    path: string;   // scene path without 'Scene/', e.g. frame/frontLegL
    name: string;   // last path segment
    type: string;   // Mesh, Curve, ...
    box: Box;
    volume: number;
    shape: any;
}

interface ParamDef { name: string; type: string; value: any; default: any; min?: number; max?: number; options?: Array<any> }
interface Clash { a: string; b: string; volume: number }
interface CheckResult { rules: number; mismatches: Array<string> }
interface OverlayResult { photo: string; modelRatio: number; photoRatio: number }

interface Inventory
{
    count?: Record<string, number>;
    axis?: Record<string, 'x' | 'y' | 'z'>;
    floor?: Array<string>;
    notFloor?: Array<string>;
    relations?: Array<[string, string, string]>;
}

type ViewSpec = { label: string; cam: Vec3; ortho: boolean };
/** `--pipeline drawings:dxf,svg`: a pipeline of the script and the model formats to write */
type PipelineSpec = { name: string; formats: Array<string> };
type OverlaySpec = { photo: string; view: ViewSpec; rect: [number, number, number, number] };

interface RunOptions
{
    file: string;
    code: string;
    /** A .json file: the script as the server keeps it (code, params, presets) */
    stored?: Record<string, any>;
    params: Record<string, any>;
    kernel: 'mesh' | 'brep';
    /** The user's locale for the run ('nl'): make's tables and the documents in that language */
    locale?: string;
    views: Array<ViewSpec>;
    refs: Array<string>;
    overlays: Array<OverlaySpec>;
    clash: boolean;
    /** Write every document the script makes as <name>.pdf in outDir */
    docs?: boolean;
    inventory?: Inventory;
    expect?: Vec3;           // the size asked for: a mismatch line when the model is off
    pipelines: Array<PipelineSpec>;   // pipelines whose output is written to outDir
    pipelineArgs?: Record<string, Record<string, any>>; // values for the arguments of its pipelines, by pipeline
    env?: Record<string, any>;                   // the environment of the run ($env), by name
    outDir: string | null;   // null: write no files (sweep, eval)
    modules: Array<string>;  // directories with script modules, for $module()
    makedb?: string;         // a snapshot of the make database (makedb-<version>.json), for make.db()
    components?: Array<string>; // folders whose .js files are the components $component('./name') finds
    api?: string;            // the Archiyou server: the datasets of $records(), and --publish
    app?: string;            // where the app is served: root-relative images (the default logo) resolve against it
    publish?: PublishSpec;   // publish the run as a record through this record fulfillment
    verbose: boolean;
}

interface RunResult
{
    ok: boolean;
    file: string;
    kernel: string;
    seconds: number;
    units: string;
    error?: { line?: number; message: string; excerpt: Array<string> };
    size?: Vec3;
    min?: Vec3;
    params: Array<ParamDef>;
    pipelines: Array<string>;   // the script's pipelines ($pipeline, doc.pipeline)
    pipelineArgs?: Record<string, Array<any>>;   // the arguments of those that take any, as declared
    parts: Array<Part>;
    unnamed: number;
    messages: Array<string>;
    warnings: Array<string>;
    metrics: Record<string, { value: any; unit?: string }>;
    files: Record<string, string>;
    clashes?: Array<Clash>;
    check?: CheckResult;
    /** --publish: the record the server made of the run */
    published?: { dataset: string; owner: string; key: string; rev: number; visibility: string; tables: Array<string> };
    overlays?: Array<OverlayResult>;
    expect?: { size: Vec3; ok: boolean };
}

//// SETTINGS ////

const DEFAULT_VIEWS = 'iso,front,right,top';
/** Named views as camera directions: from the model to the camera, z up. One way to say a view
 *  for the skill, the labels and core */
const NAMED_VIEWS: Record<string, Vec3> = {
    front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1], iso: [-1, -1, 1],
};
/** `--views around`: eight directions at 45° steps from the front, 30° up, to match a photo */
const AROUND: Array<Vec3> = [0, 45, 90, 135, 180, 225, 270, 315].map(deg =>
{
    const a = deg * Math.PI / 180;
    return [Math.round(Math.sin(a) * 100) / 100 || 0, Math.round(-Math.cos(a) * 100) / 100 || 0, 0.58] as Vec3;
});
const TILE = 600;             // px per sheet tile
const LABEL_H = 30;
const SHEET_COLUMNS = 3;
const MAX_PART_ROWS = 40;     // above this the part table groups by layer (--parts lists all)
const CLASH_FRACTION = 1e-3;  // a shared volume above 0.1 % of the smaller part is a clash
const OVERLAY_COLOR = '#e6007e';
const OVERLAY_FILE_PX = 1600;   // the longest side of the full-size overlay files
const EXPECT_TOLERANCE = 0.01;  // --expect: 1 % per axis
const MAX_CORNERS = 128;        // sweep --corners: every min/max combination, up to this many
const MARK_COLOR = '#e6007e';
/** --pipeline without formats */
const DEFAULT_PIPELINE_FORMATS = ['dxf'];
/** Core warnings about its own setup, not about the script */
const INTERNAL_WARNING = /^Runner::|ShapeCollection::getGroup\(\)/;
/** Shapes with a volume: meshes, and brep solids */
const SOLIDS = new Set(['Mesh', 'Solid']);

//// RUNNER ////

let runner: any = null;
let core: any = null;
/** The script modules this process can load, as the server's catalog would list them */
let catalog: Array<any> = [];

async function loadRunner(verbose: boolean, moduleDirs: Array<string>): Promise<any>
{
    if (!runner)
    {
        core = await quiet(verbose, () => import('@archiyou/core'));
        runner = await quiet(verbose, () => new core.Runner().load());
        const modules = localModules(moduleDirs);
        catalog = modules.map(m => m.entry);
        runner.modules.setOptions({
            loadClient: (entry: any, opts: any) => loadLocalModule(core, modules.find(m => m.entry.id === entry.id)!, opts.factoryContext),
        });
    }
    return runner;
}

/** The engine for another command: the runner, core, and the modules it can load */
export async function engine(verbose: boolean, dirs: Array<string>): Promise<{ runner: any; core: any; catalog: Array<any> }>
{
    const r = await loadRunner(verbose, dirs);
    return { runner: r, core, catalog };
}

//// COMPONENTS ////

/** The scripts of the folders as $component('./name') and $component('name') find them, by their
 *  file name: a .js file is the code, a .json file a script as the server keeps it (code, params,
 *  presets), which wins. The script's own folder first, then the folders given with --components. */
export function linkComponents(r: any, folders: Array<string>): Array<string>
{
    const scripts = new Map<string, any>();
    folders.filter(existsSync).forEach(folder => readdirSync(folder).filter(f => f.endsWith('.js')).forEach(f =>
    {
        scripts.set(basename(f, '.js').toLowerCase(), core.Script.fromData({ name: basename(f, '.js'), code: readFileSync(join(folder, f), 'utf8') }));
    }));
    folders.filter(existsSync).forEach(folder => readdirSync(folder).filter(f => f.endsWith('.json')).forEach(f =>
    {
        const data = JSON.parse(readFileSync(join(folder, f), 'utf8'));
        if (typeof data?.code === 'string') { scripts.set(basename(f, '.json').toLowerCase(), core.Script.fromData({ name: basename(f, '.json'), ...data })); }
    }));
    r.linkComponentScripts([...scripts.values()].filter(Boolean));
    // the design tables made for a component (archiyou tabulate), next to it as <name>.design.json
    folders.filter(existsSync).forEach(folder => readdirSync(folder).filter(f => f.endsWith('.design.json')).forEach(f =>
    {
        const name = basename(f, '.design.json');
        try { r.setDesignTables?.(name, JSON.parse(readFileSync(join(folder, f), 'utf8'))); }
        catch (e) { process.stderr.write(`warn: ${join(folder, f)} is not read: ${(e as Error).message}\n`); }
    }));
    return [...scripts.keys()];
}

//// MAKE DATABASE ////

/** A snapshot of the make database as the run's content: under its own version and as the latest */
export function makeDbContent(file: string | undefined): Record<string, any>
{
    if (!file) { return {}; }
    if (!existsSync(file)) { throw new Error(`--makedb: no such file ${file}`); }
    const bytes = readFileSync(file);
    const version = String(JSON.parse(bytes.toString('utf8'))?.version ?? '');
    const item = (id: string) => ({ kind: 'make-db', id, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), version, via: 'public' });
    return { 'make-db:latest': item('latest'), ...(version ? { [`make-db:${version}`]: item(version) } : {}) };
}

//// GOOGLE SHEETS ////

const sheets = new Map<string, Promise<any>>();

/** Public Google Sheets by id, keyed as request.content wants them, fetched once per process
 *  (a sweep runs the script many times): the xlsx export, anonymously, as the server's worker
 *  does. A sheet that is not public, or that Google does not give, is left out: the run then
 *  says what it misses. */
async function publicSheets(ids: Array<string>): Promise<Record<string, any>>
{
    const fetchOne = async (id: string) =>
    {
        try
        {
            const res = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/export?format=xlsx`, { signal: AbortSignal.timeout(30_000) });
            if (!res.ok || !(res.headers.get('content-type') ?? '').includes('spreadsheetml')) return null;   // a sign-in page is not a sheet
            const bytes = await res.arrayBuffer();
            const version = createHash('sha256').update(new Uint8Array(bytes)).digest('hex').slice(0, 16);
            return { kind: 'google-sheet', id, bytes, version, via: 'public' };
        }
        catch { return null; }
    };
    const items = await Promise.all(ids.map(id =>
    {
        if (!sheets.has(id)) { sheets.set(id, fetchOne(id)); }
        return sheets.get(id)!;
    }));
    return Object.fromEntries(items.filter(Boolean).map(item => [`google-sheet:${item.id}`, item]));
}

//// MODULES ////

/** A script module on disk: its manifest as a catalog entry, and its built bundle */
interface LocalModule { entry: any; bundle: string | null }

/** --modules, else the modules checkout next to the engine when run from this repo */
export function moduleDirs(args: Args): Array<string>
{
    const given = (args.values.modules ?? []).map(userPath);
    const missing = given.find(dir => !existsSync(dir));
    if (missing) { throw new Error(`--modules: no such directory ${missing}`); }
    return given.length ? given : (DATA.modules && existsSync(DATA.modules) ? [DATA.modules] : []);
}

/** The client modules in these directories: each is a module (it has a manifest.json) or holds
 *  modules. A server module runs in the Archiyou backend, so it is left out here */
function localModules(dirs: Array<string>): Array<LocalModule>
{
    return dirs
        .flatMap(dir => existsSync(join(dir, 'manifest.json'))
            ? [dir]
            : readdirSync(dir, { withFileTypes: true })
                .filter(d => d.isDirectory() && existsSync(join(dir, d.name, 'manifest.json')))
                .map(d => join(dir, d.name)))
        .map(dir => ({ dir, manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) }))
        .filter(m => m.manifest.runtime === 'client')
        .map(({ dir, manifest }) => ({
            // A module on your own disk is yours to run, as a public one is on the server
            entry: { ...manifest, entitled: true },
            // Where the server looks for it too (ModuleHost)
            bundle: [join(dir, 'bundle.js'), join(dir, 'dist', 'bundle.js')].find(path => existsSync(path)) ?? null,
        }));
}

/** Load a module the way the editor does (core's loadClientModule), with the bundle read from
 *  disk instead of fetched from the server */
function loadLocalModule(core: any, module: LocalModule, factoryContext: any): Promise<any>
{
    if (!module.bundle)
    {
        return Promise.reject(new core.ModuleLoadError(module.entry.id, 'is not built: no bundle.js or dist/bundle.js in its directory'));
    }
    const bundle = module.bundle;
    return core.loadClientModule(module.entry, {
        moduleApiUrl: '',
        fetchImpl: async () => new Response(readFileSync(bundle, 'utf8')),
        importImpl: (source: string) => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`),
        factoryContext,
    });
}

/** Run a script once and gather everything the summary, checks and pictures need */
async function runOnce(o: RunOptions): Promise<RunResult>
{
    const r = await loadRunner(o.verbose, o.modules);
    const name = basename(o.file, extname(o.file));
    linkComponents(r, [...(o.components ?? []), dirname(o.file)].reverse());
    const started = performance.now();
    // --publish: the record fulfillment and its tables, asked of the run with the rest
    const record = o.publish ? recordFulfillment(o.stored, o.publish.fulfillment) : null;
    const tables = record ? recordTablePaths(record) : [];
    const execute = (content: Record<string, any>) => quiet(o.verbose, () => r.execute({
        kernel: o.kernel,
        ...(o.locale ? { locale: o.locale } : {}),
        // as the server's worker does (ExecutionWorker: appBaseUrl from FRONTEND_URL)
        ...(o.app ? { appBaseUrl: o.app } : {}),
        script: o.stored ? { ...o.stored, name: o.stored.name ?? name, code: o.code } : { name, code: o.code },
        params: o.params,
        ...(o.pipelineArgs ? { pipelineArgs: o.pipelineArgs } : {}),
        ...(o.env ? { env: o.env } : {}),
        modules: catalog,
        content,
        outputs: o.outDir
            ? ['default/model/glb', 'default/metrics/*/json', ...o.pipelines.flatMap(p => p.formats.map(f => pipelinePath(p.name, f))), ...tables,
                ...(o.docs ? ['default/docs/*/pdf', 'default/docs/*/svg'] : [])]
            : ['default/metrics/*/json', ...tables],
        messages: ['user', 'warn'],
    }));
    // The public Google Sheets the script reads, as the server does: those its code names before
    // the run, and when it still stops for one (named some other way), that one and the run again
    // and the datasets of $records(), from the server given with --api
    const ids = (needs: Array<any>, kind: string) => needs.filter((n: any) => n.kind === kind).map((n: any) => n.id as string);
    const named = core.scanContentNeeds(o.code);
    let content = { ...await publicSheets(ids(named, 'google-sheet')), ...await recordsContent(o.api, ids(named, 'records')), ...makeDbContent(o.makedb) };
    let res: any = await execute(content);
    const missing = (res.needs?.content ?? []).filter((n: any) => !content[`${n.kind}:${n.id}`]);
    if (missing.length)
    {
        const more = { ...await publicSheets(ids(missing, 'google-sheet')), ...await recordsContent(o.api, ids(missing, 'records')) };
        if (Object.keys(more).length)
        {
            content = { ...content, ...more };
            res = await execute(content);
        }
    }
    const base = { file: o.file, kernel: o.kernel, seconds: (performance.now() - started) / 1000, params: [], pipelines: [], parts: [], unnamed: 0, messages: [], warnings: [], metrics: {}, files: {} };

    if (res.status !== 'success')
    {
        const e = res.errors?.[0] ?? {};
        // a dataset the run still misses: say where it would come from
        const dataset = (res.needs?.content ?? []).find((n: any) => n.kind === 'records' && !content[`records:${n.id}`]);
        if (dataset)
        {
            const why = o.api ? `the server ${o.api} did not give it` : 'give the server it is on with --api <url> (or ARCHIYOU_API)';
            return { ...base, ok: false, units: 'mm', error: { message: `$records('${dataset.id}'): ${why}`, excerpt: [] } };
        }
        return { ...base, ok: false, units: 'mm', error: { line: e.lineStart, message: errorMessage(e.message), excerpt: excerpt(o.code, e.lineStart) } };
    }

    const scope = r.getScope('default');
    const modeler = scope.modeler;
    const parts = collectParts(modeler);
    const box = unionBox(parts.map(p => p.box));
    const messages: Array<any> = res.messages ?? [];
    const outputs: Array<any> = res.outputs ?? [];
    const result: RunResult = {
        ...base,
        ok: true,
        units: modeler.units?.() ?? res.meta?.units ?? 'mm',
        size: box ? sub(box.max, box.min) : undefined,
        min: box?.min,
        params: paramDefs(scope),
        pipelines: res.meta?.pipelines ?? [],
        pipelineArgs: res.meta?.pipelineArgs,
        parts,
        unnamed: parts.filter(p => /^(Mesh|Curve|Polygon|Vertex|Shape)(\[\d+\]|:\w+)$/.test(p.name)).length,
        messages: messages.filter(m => m.type === 'user').map(m => String(m.message)),
        warnings: [...new Set([
            ...messages.filter(m => m.type === 'warn' && !INTERNAL_WARNING.test(String(m.message))).map(m => String(m.message)),
            ...(res.warnings ?? []).filter((w: string) => /pipeline/i.test(w)),   // a pipeline that failed or is not there
        ])],
        metrics: Object.fromEntries(outputs
            .filter(op => /^default\/metrics\/.+\/json$/.test(op.path?.resolvedPath ?? ''))
            .flatMap(op => Object.values(op.output ?? {}) as Array<any>)
            .map(m => [m.label ?? m.name, { value: m.data, unit: m.options?.unit }])),
    };

    if (record && o.publish)
    {
        const values = Object.fromEntries(result.params.map(p => [p.name, p.value]));
        const data = tablesOf(outputs);
        const missing = tables.map(path => path.split('/')[2]).filter(name => !name.includes('*') && !(name in data));
        if (missing.length) { throw new Error(`--publish: the run made no table ${missing.map(n => `'${n}'`).join(', ')}, which the fulfillment "${record.name}" keeps`); }
        const made = await publishRecord(o.api, o.stored as Record<string, any>, record, o.publish.visibility, values, data);
        const dataset = String(record.dataset?.trim() || o.stored?.name || name).trim().toLowerCase().replace(/\s+/g, '_');
        result.published = { dataset: `${String(o.stored?.author ?? '').toLowerCase()}/${dataset}`, owner: made.owner, key: made.key, rev: made.rev, visibility: made.visibility, tables: Object.keys(data) };
    }

    if (o.outDir)
    {
        mkdirSync(o.outDir, { recursive: true });
        const glb = outputs.find(op => op.path?.resolvedPath === 'default/model/glb')?.output;
        if (glb)
        {
            result.files.model = join(o.outDir, 'model.glb');
            writeFileSync(result.files.model, glb);
        }
        // Each asked pipeline format as <pipeline>.<format>; one that made nothing gets a line
        o.pipelines.flatMap(p => p.formats.map(f => ({ name: p.name, format: f }))).forEach(({ name, format }) =>
        {
            const output = outputs.find(op => op.path?.requestedPath === pipelinePath(name, format))?.output;
            if (!output)
            {
                if (result.pipelines.includes(name)) { result.warnings.push(`pipeline '${name}' made no ${format} (nothing ${format === 'dxf' || format === 'svg' ? '2D' : 'to export'} in what it returns?)`); }
                return;
            }
            const file = join(o.outDir as string, `${name}.${format}`);
            const bytes = (format === 'json' && typeof output === 'object' && !(output instanceof ArrayBuffer) && !ArrayBuffer.isView(output))
                ? JSON.stringify(output, null, 2) : output;
            writeFileSync(file, typeof bytes === 'string' ? bytes : Buffer.from(bytes as ArrayBuffer));
            result.files[`${name}.${format}`] = file;
        });
        // --docs: each document as <name>.pdf and <name>.svg
        outputs.filter(op => op.path?.category === 'docs' && ['pdf', 'svg'].includes(op.path?.format) && op.output).forEach(op =>
        {
            const doc = String(op.path.entityName ?? 'document');
            const format = op.path.format as string;
            const file = join(o.outDir as string, `${doc.replace(/[^\w.-]+/g, '-')}.${format}`);
            writeFileSync(file, typeof op.output === 'string' ? op.output : Buffer.from(op.output));
            result.files[`${doc}.${format}`] = file;
        });
        if (o.docs && !outputs.some(op => op.path?.category === 'docs'))
        {
            result.warnings.push('--docs: the script makes no document (docs.create(...))');
        }
        if (o.views.length > 0 || o.refs.length > 0 || o.overlays.length > 0)
        {
            const sheet = await quiet(o.verbose, () => viewsSheet(modeler, o));
            result.files.views = join(o.outDir, 'views.png');
            writeFileSync(result.files.views, sheet.png);
            result.overlays = sheet.overlays.map(ov => ov.measure);
            // the sheet's tiles are small: each overlay also full size, to read the lines
            sheet.overlays.forEach((ov, i) =>
            {
                const file = join(o.outDir as string, `overlay-${i + 1}-${basename(ov.measure.photo, extname(ov.measure.photo))}.png`);
                writeFileSync(file, ov.full);
                result.files[`overlay${i + 1}`] = file;
            });
        }
    }
    if (o.clash) { result.clashes = await quiet(o.verbose, () => findClashes(parts, box)); }
    if (o.inventory) { result.check = checkInventory(parts, o.inventory, box); }
    if (o.expect && result.size)
    {
        const size = result.size;
        result.expect = { size: o.expect, ok: o.expect.every((v, i) => Math.abs(size[i] - v) <= Math.max(EXPECT_TOLERANCE * Math.abs(v), 0.5)) };
    }
    return result;
}

/** The output path of a pipeline in a format: json and xlsx are its data as a whole (its dataset, or its
 *  tables; a workbook with a sheet per table), the others its model. DXF, SVG and GLB carry its dimensions */
function pipelinePath(name: string, format: string): string
{
    if (PIPELINE_DATA_FORMATS.includes(format)) { return `${name}/data/${format}`; }
    return `${name}/model/${format}${['dxf', 'svg', 'glb'].includes(format) ? '?annotations=true' : ''}`;
}

/** --pipeline formats that are a pipeline's data rather than its model */
const PIPELINE_DATA_FORMATS = ['json', 'xlsx'];

/** `drawings` or `drawings:dxf,svg` */
function parsePipeline(spec: string): PipelineSpec
{
    const [name, formats] = spec.split(':');
    if (!name || name === 'default' || /[/?*]/.test(name)) { throw new Error(`--pipeline takes a pipeline name and formats, as in drawings:dxf,svg, got "${spec}"`); }
    return { name, formats: formats ? formats.split(',').map(f => f.trim().toLowerCase()).filter(Boolean) : DEFAULT_PIPELINE_FORMATS };
}

/** Core formats an error as a block with the message, line and context; keep the message */
function errorMessage(raw: string | undefined): string
{
    const text = String(raw ?? 'unknown error');
    return text.match(/- error: '([\s\S]*?)'\s*\n/)?.[1] ?? text.trim().split('\n').find(l => l.trim()) ?? text;
}

function excerpt(code: string, line: number | undefined): Array<string>
{
    if (!line) { return []; }
    const lines = code.split('\n');
    return lines
        .map((text, i) => ({ text, n: i + 1 }))
        .filter(l => Math.abs(l.n - line) <= 2)
        .map(l => `${l.n === line ? '>' : ' '} ${String(l.n).padStart(4)} | ${l.text}`);
}

function collectParts(modeler: any): Array<Part>
{
    return modeler.scene().descendants()
        .filter((n: any) => !n.isLayer())
        .flatMap((n: any) =>
        {
            const shapes = n.shapes().toArray().filter((s: any) => s.style?.visible !== false);
            const path = decodeURIComponent(n.path()).replace(/^Scene\//, '');
            const name = path.split('/').pop() as string;
            return shapes
                .map((s: any, i: number) => ({ s, i, box: shapeBox(s) }))
                .filter(x => x.box)
                .map(x => ({
                    path: shapes.length > 1 ? `${path}[${x.i}]` : path,
                    name,
                    type: String(x.s.type ?? x.s.constructor?.name ?? 'Shape').replace(/^_/, ''),
                    box: x.box as Box,
                    volume: SOLIDS.has(x.s.type) ? Math.abs(x.s.volume() ?? 0) : 0,
                    shape: x.s,
                }));
        });
}

function shapeBox(s: any): Box | null
{
    const b = s.bbox?.();
    if (!b) { return null; }
    const min = b.min(), max = b.max();
    return { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] };
}

function unionBox(boxes: Array<Box>): Box | null
{
    if (boxes.length === 0) { return null; }
    return boxes.reduce((u, b) => ({
        min: u.min.map((v, i) => Math.min(v, b.min[i])) as Vec3,
        max: u.max.map((v, i) => Math.max(v, b.max[i])) as Vec3,
    }));
}

function sub(a: Vec3, b: Vec3): Vec3
{
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function paramDefs(scope: any): Array<ParamDef>
{
    return (scope._paramManager?.getParams?.() ?? []).map((p: any) => ({
        name: p.name,
        type: p.type,
        value: (p.type === 'geometry') ? geometrySummary(scope, p) : p._value ?? p.default,
        default: (p.type === 'geometry' && p.default) ? '(a file)' : p.default,
        min: p.schema?.minimum,
        max: p.schema?.maximum,
        options: p.schema?.enum,
    }));
}

/** A geometry param's value is a whole file: say what was read instead ('svg 12 KB'), or how
 *  large the value is when the script did not read it */
function geometrySummary(scope: any, p: any): string
{
    const value = p._value ?? p.default;
    if (typeof value !== 'string' || value === '') { return ''; }
    const info = scope._paramManager?._geometry?.[p.name]?.build?.info;
    if (!info) { return `(${Math.ceil(value.length / 1000)} KB, not read)`; }
    if (info.empty) { return `(refused: ${info.errors[0] ?? 'empty'})`; }
    return `${info.format} ${Math.ceil(info.bytes / 1000)} KB, ${info.shapes} shape(s)`;
}

//// CLASHES ////

/** Pairs of solids that share volume. Bboxes first, then the boolean intersection; parts that
 *  only touch measure about zero, so laths against each other are fine */
function findClashes(parts: Array<Part>, model: Box | null): Array<Clash>
{
    const eps = model ? Math.max(...sub(model.max, model.min)) * 1e-6 : 1e-6;
    const meshes = parts.filter(p => SOLIDS.has(p.type));
    return meshes.flatMap((p, i) => meshes.slice(i + 1)
        .filter(q => [0, 1, 2].every(k => p.box.min[k] < q.box.max[k] - eps && q.box.min[k] < p.box.max[k] - eps))
        .map(q => ({ a: p.path, b: q.path, volume: sharedVolume(p.shape, q.shape), limit: CLASH_FRACTION * Math.min(p.volume, q.volume) }))
        .filter(c => c.volume < 0 || c.volume > c.limit)
        .map(c => ({ a: c.a, b: c.b, volume: c.volume })));
}

/** -1 when the boolean fails */
function sharedVolume(a: any, b: any): number
{
    try
    {
        // A mesh solid by its class: its type is 'Solid', as a brep solid's is. brep's kernel is
        // asked itself: it throws when it fails, where _intersection() says there is nothing
        if (!core.isMeshSolid(a)) { return Math.abs(a._kCommon(a._kShape, b._kShape)?.volume() ?? 0); }

        // intersection() adds its result to the scene: tmp() takes it out. Not _intersection():
        // that REPLACES the solid by the shared volume, and every later check would see that.
        const shared = a.intersection(b);
        const volume = Math.abs(shared?.volume?.() ?? 0);
        shared?.tmp?.();
        return volume;
    }
    catch
    {
        return -1;
    }
}

//// INVENTORY CHECK ////

const RELATIONS: Record<string, (a: Box, b: Box, tol: number) => boolean> = {
    behind: (a, b, t) => a.min[1] >= b.max[1] - t,     // y grows to the back
    inFront: (a, b, t) => a.max[1] <= b.min[1] + t,
    above: (a, b, t) => a.min[2] >= b.max[2] - t,
    below: (a, b, t) => a.max[2] <= b.min[2] + t,
    leftOf: (a, b, t) => a.max[0] <= b.min[0] + t,
    rightOf: (a, b, t) => a.min[0] >= b.max[0] - t,
    touches: (a, b, t) => [0, 1, 2].every(k => a.min[k] <= b.max[k] + t && b.min[k] <= a.max[k] + t),
};

/** Bounding boxes first; for two solids then their real distance, so a tilted board that only
 *  shares a bbox with a lath does not count. Falls back to the boxes when a kernel cannot measure */
function touching(a: Part, b: Part, tol: number): boolean
{
    if (!RELATIONS.touches(a.box, b.box, tol)) { return false; }
    if (!SOLIDS.has(a.type) || !SOLIDS.has(b.type)) { return true; }
    try
    {
        if (a.shape.hits?.(b.shape)) { return true; }
        const d = a.shape.distance?.(b.shape);
        return typeof d === 'number' ? d <= tol : true;
    }
    catch
    {
        return true;
    }
}

/** * and ? wildcards, | between alternatives: "frontLeg*|rearPost*" */
function globRe(glob: string): RegExp
{
    const escape = (s: string) => s.replace(/[.+^${}()[\]\\]/g, '\\$&');
    const one = (g: string) => g.split('*').map(s => s.split('?').map(escape).join('.')).join('.*');
    return new RegExp('^(' + glob.split('|').map(one).join('|') + ')$', 'i');
}

/** The model against the parts read from the photos: counts, long axes, floor contact and
 *  relations, all from bounding boxes. Axis convention: x width, y depth (front at y = 0),
 *  z up, floor at z = 0 */
function checkInventory(parts: Array<Part>, inv: Inventory, model: Box | null): CheckResult
{
    const tol = model ? Math.max(...sub(model.max, model.min)) * 1e-3 : 0.5;
    const matching = (glob: string) => parts.filter(p => globRe(glob).test(p.name) || globRe(glob).test(p.path));
    const longAxis = (b: Box) => { const d = sub(b.max, b.min); return 'xyz'[d.indexOf(Math.max(...d))]; };
    const onFloor = (p: Part) => Math.abs(p.box.min[2]) <= tol;
    const none = (glob: string) => [`no part matches "${glob}"`];

    const rules: Array<() => Array<string>> = [
        ...Object.entries(inv.count ?? {}).map(([glob, n]) => () =>
        {
            const found = matching(glob).length;
            return found === n ? [] : [`${glob}: ${found}, expected ${n}`];
        }),
        ...Object.entries(inv.axis ?? {}).map(([glob, axis]) => () =>
        {
            const ps = matching(glob);
            return ps.length === 0 ? none(glob) : ps.filter(p => longAxis(p.box) !== axis).map(p => `${p.path} runs along ${longAxis(p.box)}, expected ${axis}`);
        }),
        ...(inv.floor ?? []).map(glob => () =>
        {
            const ps = matching(glob);
            return ps.length === 0 ? none(glob) : ps.filter(p => !onFloor(p)).map(p => `${p.path} does not reach the floor (lowest point z ${round(p.box.min[2], 1)})`);
        }),
        ...(inv.notFloor ?? []).map(glob => () =>
        {
            const ps = matching(glob);
            return ps.length === 0 ? none(glob) : ps.filter(onFloor).map(p => `${p.path} touches the floor`);
        }),
        ...(inv.relations ?? []).map(([ga, rel, gb]) => () =>
        {
            const test = RELATIONS[rel];
            if (!test) { return [`unknown relation "${rel}" (use ${Object.keys(RELATIONS).join(', ')})`]; }
            const as = matching(ga), bs = matching(gb);
            if (as.length === 0) { return none(ga); }
            if (bs.length === 0) { return none(gb); }
            const holds = (pa: Part, pb: Part) => rel === 'touches' ? touching(pa, pb, tol) : test(pa.box, pb.box, tol);
            const fails = rel === 'touches' ? 'does not touch' : `is not ${rel}`;
            return as.flatMap(a => bs.filter(b => b !== a && !holds(a, b)).map(b => `${a.path} ${fails} ${b.path}`));
        }),
    ];
    return { rules: rules.length, mismatches: rules.flatMap(rule => rule()) };
}

//// PICTURES ////

function esc(s: string): string
{
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderPng(svg: string, fit: { mode: 'width' | 'height' | 'zoom'; value: number }): Buffer
{
    return new Resvg(svg, {
        fitTo: fit,
        background: '#ffffff',
        font: { fontFiles: [DATA.font, DATA.symbols], loadSystemFonts: false, defaultFontFamily: 'Plus Jakarta Sans' },
    }).render().asPng();
}

/** Pixel size and data URI of a photo; resvg decodes PNG, JPEG and GIF */
function readPhoto(path: string): { width: number; height: number; href: string }
{
    const buf = readFileSync(path);
    const isPng = buf.subarray(0, 4).toString('hex') === '89504e47';
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    const isGif = buf.subarray(0, 3).toString() === 'GIF';
    if (!isPng && !isJpeg && !isGif)
    {
        const kind = buf.subarray(8, 12).toString() === 'WEBP' ? 'WebP' : 'this format';
        throw new Error(`${basename(path)}: ${kind} is not supported, convert it to PNG or JPEG`);
    }
    const size = isPng ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
        : isGif ? { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
        : jpegSize(buf, 2);
    const mime = isPng ? 'image/png' : isGif ? 'image/gif' : 'image/jpeg';
    return { ...size, href: `data:${mime};base64,${buf.toString('base64')}` };
}

/** Walk the JPEG segments to the frame header (SOF0-15, not DHT/JPG/DAC) */
function jpegSize(buf: Buffer, at: number): { width: number; height: number }
{
    if (at + 9 > buf.length || buf[at] !== 0xff) { throw new Error('could not read the JPEG size'); }
    const marker = buf[at + 1];
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    return isFrame
        ? { width: buf.readUInt16BE(at + 7), height: buf.readUInt16BE(at + 5) }
        : jpegSize(buf, at + 2 + buf.readUInt16BE(at + 2));
}

/** A rectangle or point given as fractions of the photo (all values <= 1) or in pixels */
function toPixels(values: Array<number>, width: number, height: number): Array<number>
{
    const fractions = values.every(v => v >= 0 && v <= 1);
    return fractions ? values.map((v, i) => v * (i % 2 === 0 ? width : height)) : values;
}

/** `iso,front,cam:-1,-0.3,0.25` → view specs; the commas inside cam: are its coordinates.
 *  `around` is the eight AROUND directions */
function parseViews(spec: string): Array<ViewSpec>
{
    if (spec === 'none') { return []; }
    const tokens = spec.split(',').map(t => t.trim()).filter(Boolean)
        .flatMap(t => t === 'around' ? AROUND.map(c => `cam:${c[0]},${c[1]},${c[2]}`).join(',').split(',') : [t]);
    return tokens.reduce((acc, t, i) =>
    {
        if (acc.skip > 0) { return { ...acc, skip: acc.skip - 1 }; }
        if (t.startsWith('cam:'))
        {
            const cam = [t.slice(4), tokens[i + 1], tokens[i + 2]].map(Number) as Vec3;
            if (cam.some(v => !Number.isFinite(v))) { throw new Error(`cam: takes three numbers, as in cam:-1,-0.3,0.25`); }
            return { views: [...acc.views, { label: `cam ${cam.join(',')}`, cam, ortho: false }], skip: 2 };
        }
        if (!NAMED_VIEWS[t]) { throw new Error(`unknown view "${t}" (use ${Object.keys(NAMED_VIEWS).join(', ')}, around or cam:x,y,z)`); }
        return { views: [...acc.views, { label: t, cam: NAMED_VIEWS[t], ortho: t !== 'iso' }], skip: 0 };
    }, { views: [] as Array<ViewSpec>, skip: 0 }).views;
}

/** photo.jpg@cam:-1,0,0@x0,y0,x1,y1 (or a named view in the middle) */
function parseOverlay(spec: string): OverlaySpec
{
    const [photo, view, rect] = spec.split('@');
    const nums = (rect ?? '').split(',').map(Number);
    if (!photo || !view || nums.length !== 4 || nums.some(v => !Number.isFinite(v)))
    {
        throw new Error(`--overlay takes photo@view@x0,y0,x1,y1 (the object's rectangle in the photo, as fractions or pixels), got "${spec}"`);
    }
    return { photo: userPath(photo), view: parseViews(view)[0], rect: nums as [number, number, number, number] };
}

function projection(modeler: any, v: ViewSpec): { svg: string; extents: [number, number, number, number] } | null
{
    const svg: string | null = modeler.toProjectionSVG({ cam: v.cam });
    if (!svg) { return null; }
    const extents = (svg.match(/data-extents="([^"]+)"/)?.[1] ?? svg.match(/viewBox="([^"]+)"/)?.[1] ?? '0 0 1 1').split(/\s+/).map(Number);
    return { svg, extents: extents as [number, number, number, number] };
}

/** Core's projection styles its lines for a browser (non-scaling stroke); resvg ignores that,
 *  so stroke width and dashes are set in model units for the size they are drawn at */
function restyle(svg: string, unit: number, color: string, hidden: boolean): string
{
    const styled = svg
        .replace(/vector-effect:\s*non-scaling-stroke;?/g, '')
        .replace(/stroke-width:\s*[\d.]+/g, `stroke-width:${1.4 * unit}`)
        .replace(/stroke-dasharray:\s*[\d.]+[ ,]+[\d.]+/g, `stroke-dasharray:${5 * unit} ${3.5 * unit}`)
        .replace(/svg\{color:#[0-9a-fA-F]+\}/, `svg{color:${color}}`)
        .replace(/@media \(prefers-color-scheme:dark\)\{[^}]*\}\}/, '');
    // a hidden line can carry more classes than `line hidden` (its shape's, see core's Styler)
    return hidden ? styled : styled.replace(/<path[^>]*class="[^"]*\bhidden\b[^"]*"[^>]*\/>/g, '');
}

type Tile = { label: string; href: string; w?: number; h?: number };

function viewBox(svg: string): Array<number>
{
    return (svg.match(/viewBox="([^"]+)"/)?.[1] ?? '0 0 1 1').split(/\s+/).map(Number);
}

/** A view filling its tile, or at `zoom` px per model unit (the shared scale of the
 *  orthographic views, so their sizes compare) */
function viewTile(v: ViewSpec, p: ReturnType<typeof projection>, zoom?: number): Tile
{
    if (!p) { return { label: `${v.label}: no 3D geometry`, href: '' }; }
    const vb = viewBox(p.svg);
    const size = TILE - 8;
    const pxPerUnit = zoom ?? size / Math.max(vb[2], vb[3]);
    const svg = restyle(p.svg, 1 / pxPerUnit, '#1a1a1a', true);
    const png = renderPng(svg, { mode: 'zoom', value: pxPerUnit } as any);
    // the size only means something in an orthographic view
    const label = v.ortho ? `${v.label}   ${round(p.extents[2])} x ${round(p.extents[3])}${zoom ? '   same scale' : ''}`
        : v.label === 'iso' ? `iso (cam ${v.cam.join(',')})` : v.label;
    return { label, href: `data:image/png;base64,${png.toString('base64')}`, w: vb[2] * pxPerUnit, h: vb[3] * pxPerUnit };
}

/** iso and camera views fill their tiles; the orthographic ones share the largest scale that
 *  fits them all */
function viewTiles(modeler: any, views: Array<ViewSpec>): Array<Tile>
{
    const projections = views.map(v => projection(modeler, v));
    const ortho = (v: ViewSpec) => v.ortho;
    const zoom = Math.min(...projections
        .filter((p, i) => p && ortho(views[i]))
        .map(p => { const vb = viewBox(p!.svg); return (TILE - 8) / Math.max(vb[2], vb[3]); }));
    return views.map((v, i) => viewTile(v, projections[i], ortho(v) && Number.isFinite(zoom) ? zoom : undefined));
}

/** The photo with the model's visible lines over it, fitted into the object's rectangle in the
 *  photo on its height: a difference in width means the proportions differ */
function overlayTile(modeler: any, o: OverlaySpec): { tile: Tile; full: Buffer; measure: OverlayResult }
{
    const photo = readPhoto(o.photo);
    const p = projection(modeler, o.view);
    if (!p) { throw new Error('no 3D geometry to draw over the photo'); }
    const [x0, y0, x1, y1] = toPixels(o.rect, photo.width, photo.height);
    const [ex, ey, ew, eh] = p.extents;
    const scale = (y1 - y0) / eh;
    const drawW = ew * scale, drawH = eh * scale;
    const x = (x0 + x1) / 2 - drawW / 2, y = y1 - drawH;

    /** The photo with the lines over it; `px` is one output pixel in photo pixels */
    const compose = (px: number) =>
    {
        const lines = restyle(p.svg, 1.4 * px / scale, OVERLAY_COLOR, false)
            .replace(/^<svg[^>]*>/, `<svg x="${x}" y="${y}" width="${drawW}" height="${drawH}" viewBox="${ex} ${ey} ${ew} ${eh}" overflow="visible" preserveAspectRatio="none">`);
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${photo.width}" height="${photo.height}" viewBox="0 0 ${photo.width} ${photo.height}">`
            + `<image width="${photo.width}" height="${photo.height}" href="${photo.href}"/>`
            + `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="none" stroke="#00a0e0" stroke-width="${px}" stroke-dasharray="${4 * px} ${3 * px}"/>`
            + lines + '</svg>';
    };
    const longest = Math.max(photo.width, photo.height);
    const fit = (size: number) => (photo.width >= photo.height ? { mode: 'width' as const, value: size } : { mode: 'height' as const, value: size });
    const fileSize = Math.min(OVERLAY_FILE_PX, longest);
    const png = renderPng(compose(longest / (TILE - 8)), fit(TILE - 8));
    const full = renderPng(compose(longest / fileSize), fit(fileSize));
    const measure = { photo: basename(o.photo), modelRatio: ew / eh, photoRatio: (x1 - x0) / (y1 - y0) };
    return { tile: { label: `overlay ${basename(o.photo)} ${o.view.label}`, href: `data:image/png;base64,${png.toString('base64')}` }, full, measure };
}

function sheet(tiles: Array<Tile>): Buffer
{
    const cols = Math.min(SHEET_COLUMNS, tiles.length);
    const rows = Math.ceil(tiles.length / cols);
    const W = cols * TILE, H = rows * (TILE + LABEL_H);
    const cells = tiles.map((t, i) =>
    {
        const x = (i % cols) * TILE, y = Math.floor(i / cols) * (TILE + LABEL_H);
        const size = TILE - 8;
        const [w, h] = (t.w && t.h) ? [t.w, t.h] : [size, size];   // own size (shared scale), else fit
        const image = t.href ? `<image x="${4 + (size - w) / 2}" y="${LABEL_H + (size - h) / 2}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" href="${t.href}"/>` : '';
        return `<g transform="translate(${x},${y})"><rect x="1" y="1" width="${TILE - 2}" height="${TILE + LABEL_H - 2}" fill="none" stroke="#d0d0d0"/>`
            + `<text x="10" y="21" font-family="Plus Jakarta Sans" font-size="15" fill="#222222">${esc(t.label)}</text>${image}</g>`;
    });
    return renderPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${cells.join('')}</svg>`, { mode: 'width', value: W });
}

/** One labelled sheet: the reference photos, the overlays, then the views */
function viewsSheet(modeler: any, o: RunOptions): { png: Buffer; overlays: Array<{ full: Buffer; measure: OverlayResult }> }
{
    const refs = o.refs.map(path => ({ label: `photo ${basename(path)}`, href: readPhoto(path).href }));
    const overlays = o.overlays.map(spec => overlayTile(modeler, spec));
    const views = viewTiles(modeler, o.views);
    return { png: sheet([...refs, ...overlays.map(ov => ov.tile), ...views]), overlays };
}

//// TEXT OUTPUT ////

function fmt(n: number): string
{
    const a = Math.abs(n);
    return round(n, a < 10 ? 2 : a < 100 ? 1 : 0);
}

function fmtSize(v: Vec3 | undefined): string
{
    return v ? v.map(fmt).join(' x ') : '-';
}

function fmtValue(v: any): string
{
    return typeof v === 'string' ? v : JSON.stringify(v);
}

function printRun(r: RunResult, allParts: boolean): void
{
    if (!r.ok)
    {
        out(`ERROR  ${basename(r.file)}  ${r.error?.line ? `line ${r.error.line}: ` : ''}${r.error?.message}`);
        r.error?.excerpt.forEach(l => out(l));
        const missing = r.error?.message.match(/(\w+) is not a function/)?.[1];
        const suggestions = missing ? suggestNames(missing) : [];
        if (suggestions.length > 0) { out(`did you mean ${suggestions.join(', ')}? (archiyou api ${suggestions[0]})`); }
        return;
    }
    out(`OK  ${basename(r.file)}  ${r.kernel}  ${round(r.seconds, 2)}s  units ${r.units}`);
    out(`size ${fmtSize(r.size)}   min ${r.min ? r.min.map(fmt).join(', ') : '-'}   parts ${r.parts.length}`);
    if (r.params.length > 0) { out(`params ${r.params.map(p => `${p.name}=${fmtValue(p.value)}`).join(' ')}`); }
    if (r.pipelines.length > 0) { out(`pipelines ${r.pipelines.join(', ')}   (--pipeline <name>:dxf,svg writes their output)`); }
    Object.entries(r.pipelineArgs ?? {}).forEach(([name, args]) =>
        out(`pipeline ${name} takes ${args.map(core.describePipelineArg).join(', ')}   (--arg ${name}.NAME=value)`));

    const grouped = !allParts && r.parts.length > MAX_PART_ROWS;
    const rows = grouped
        ? Object.entries(r.parts.reduce((g, p) =>
        {
            const key = p.path.includes('/') ? p.path.split('/')[0] + '/' : p.path;
            (g[key] ??= []).push(p);
            return g;
        }, {} as Record<string, Array<Part>>)).map(([key, ps]) =>
        {
            const box = unionBox(ps.map(p => p.box)) as Box;
            return [key, ps.length > 1 ? `${ps.length} parts` : ps[0].type, fmtSize(sub(box.max, box.min)), fmt(ps.reduce((v, p) => v + p.volume, 0))];
        })
        : r.parts.map(p => [p.path, p.type, fmtSize(sub(p.box.max, p.box.min)), p.volume ? fmt(p.volume) : '-']);
    columns([['part', 'type', 'size', 'volume'], ...rows]).forEach(l => out(l));
    if (grouped) { out(`(${r.parts.length} parts grouped by layer; --parts lists each)`); }
    if (r.unnamed > 0) { out(`${r.unnamed} unnamed parts: name them with .name() so reports and checks can refer to them`); }

    r.messages.forEach(m => out(`print: ${m}`));
    r.warnings.slice(0, 5).forEach(w => out(`warn: ${w.split('\n')[0].trim()}`));
    if (r.warnings.length > 5) { out(`warn: ... ${r.warnings.length - 5} more (--json for all)`); }
    Object.entries(r.metrics).forEach(([name, m]) => out(`metric ${name}: ${fmtValue(m.value)}${m.unit ? ' ' + m.unit : ''}`));
    printChecks(r);
    if (Object.keys(r.files).length > 0) { out(`files ${Object.values(r.files).join('  ')}`); }
    if (r.published) { out(`published ${r.published.dataset}: ${r.published.owner}${r.published.key ? ` / ${r.published.key}` : ''}, revision ${r.published.rev}, ${r.published.visibility}${r.published.tables.length ? `, tables ${r.published.tables.join(', ')}` : ''}`); }
}

function printChecks(r: RunResult): void
{
    if (r.expect)
    {
        const diff = r.expect.size.map((v, i) => `${'xyz'[i]} ${r.size![i] - v >= 0 ? '+' : ''}${fmt(r.size![i] - v)}`).join(', ');
        out(r.expect.ok ? `expect ok (${fmtSize(r.expect.size)})` : `expect: size ${fmtSize(r.size)}, expected ${fmtSize(r.expect.size)} (${diff})`);
    }
    if (r.clashes)
    {
        out(`clashes ${r.clashes.length}`);
        r.clashes.forEach(c => out(`  ${c.a} x ${c.b}  ${c.volume < 0 ? 'boolean failed' : fmt(c.volume) + ' ' + r.units + '3'}`));
    }
    if (r.check)
    {
        out(r.check.mismatches.length === 0 ? `check ok (${r.check.rules} rules)` : `check ${r.check.mismatches.length} mismatches (${r.check.rules} rules)`);
        r.check.mismatches.forEach(m => out(`  ${m}`));
    }
    (r.overlays ?? []).forEach(ov =>
    {
        const diff = (ov.modelRatio / ov.photoRatio - 1) * 100;
        out(`overlay ${ov.photo}: width/height model ${round(ov.modelRatio, 2)}, photo ${round(ov.photoRatio, 2)} (${diff >= 0 ? '+' : ''}${round(diff)} %)`);
    });
}

/** The result without the live shapes, for --json */
function plain(r: RunResult): any
{
    return { ...r, parts: r.parts.map(({ shape, ...p }) => p) };
}

//// COMMANDS ////

function readInventory(path: string | undefined): Inventory | undefined
{
    return path ? JSON.parse(readFileSync(userPath(path), 'utf8')) : undefined;
}

/** `200x120x20` → [200, 120, 20] */
function parseSize(spec: string | undefined): Vec3 | undefined
{
    if (!spec) { return undefined; }
    const v = spec.split(/[x,]/).map(Number);
    if (v.length !== 3 || v.some(n => !Number.isFinite(n))) { throw new Error(`--expect takes WxDxH, as in 200x120x20, got "${spec}"`); }
    return v as Vec3;
}

function optionsFrom(args: Args, file: string, outDir: string | null): RunOptions
{
    const kernel = (args.values.kernel?.[0] ?? 'mesh') as 'mesh' | 'brep';
    if (kernel !== 'mesh' && kernel !== 'brep') { throw new Error(`--kernel is mesh or brep, got "${kernel}"`); }
    return {
        file,
        // a .json file is a script as the server keeps it (pnpm admin:components export): its code with its params
        ...(extname(file) === '.json'
            ? (() => { const stored = JSON.parse(readFileSync(file, 'utf8')); return { code: String(stored.code ?? ''), stored }; })()
            : { code: readFileSync(file, 'utf8') }),
        params: paramValues(args.values.param),
        kernel,
        locale: args.values.locale?.[0],
        views: parseViews(args.values.views?.[0] ?? DEFAULT_VIEWS),
        refs: (args.values.ref ?? []).map(userPath),
        overlays: (args.values.overlay ?? []).map(parseOverlay),
        clash: args.bools.has('clash'),
        docs: args.bools.has('docs'),
        inventory: readInventory(args.values.check?.[0]),
        expect: parseSize(args.values.expect?.[0]),
        pipelines: (args.values.pipeline ?? []).map(parsePipeline),
        pipelineArgs: args.values.arg ? pipelineArgValues(args.values.arg) : undefined,
        env: args.values.env ? envValues(args.values.env) : undefined,
        outDir,
        modules: moduleDirs(args),
        makedb: args.values.makedb?.[0] ? userPath(args.values.makedb[0]) : undefined,
        api: apiBase(args),
        app: appBase(args),
        publish: parsePublish(args.values.publish?.[0]),
        components: (args.values.components ?? []).map(userPath),
        verbose: args.bools.has('verbose'),
    };
}

export function scriptFile(args: Args, usage: string): string | null
{
    const file = args.positional[0];
    if (!file) { fail(`usage: ${usage}`); return null; }
    const path = userPath(file);
    if (!existsSync(path)) { fail(`no such file: ${path}`); return null; }
    return path;
}

/** `run <file.js>`: exit 1 when the script fails */
export async function run(args: Args): Promise<number>
{
    const file = scriptFile(args, 'archiyou run <file.js> [-p NAME=value]... [--views iso,front,cam:x,y,z] [--ref photo]... [--overlay photo@view@x0,y0,x1,y1]... [--pipeline name:dxf,svg]... [--arg pipeline.NAME=value]... [--env name=value]... [--clash] [--check inventory.json]');
    if (!file) { return 1; }
    const outDir = userPath(args.values.out?.[0] ?? join(tmpdir(), 'archiyou', basename(file, extname(file))));
    const result = await runOnce(optionsFrom(args, file, outDir));
    if (args.bools.has('json')) { out(JSON.stringify(plain(result), null, 2)); }
    else { printRun(result, args.bools.has('parts')); }
    return result.ok ? 0 : 1;
}

interface SweepRow { param: string; value: any; result: RunResult }

/** The defaults, then each parameter at its extremes: numbers at minimum and maximum,
 *  booleans flipped, options each. `corners`: every combination of the numbers' extremes and
 *  both booleans instead, where parameters that are fine one at a time break together */
async function sweepRuns(base: RunOptions, corners: boolean = false): Promise<Array<SweepRow>>
{
    const defaults = await runOnce(base);
    const extremes = (p: ParamDef): Array<any> => p.type === 'boolean' ? (corners ? [false, true] : [!p.value])
        : Array.isArray(p.options) ? (corners ? [] : p.options.filter(v => v !== p.value).slice(0, 6))
        : (Number.isFinite(p.min) && Number.isFinite(p.max)) ? [p.min, p.max]
        : [];
    const axes = defaults.params.map(p => ({ name: p.name, values: extremes(p) })).filter(a => a.values.length > 0);
    const variants: Array<{ param: string; value: any; params: Record<string, any> }> = corners
        ? axes.reduce((combos, axis) => combos.flatMap(c => axis.values.map(v => ({ ...c, [axis.name]: v }))), [{}] as Array<Record<string, any>>)
            .map(combo => ({ param: 'corner', value: Object.entries(combo).map(([k, v]) => `${k}=${fmtValue(v)}`).join(' '), params: combo }))
        : axes.flatMap(a => a.values.map(value => ({ param: a.name, value, params: { [a.name]: value } })));
    if (variants.length > MAX_CORNERS)
    {
        throw new Error(`--corners would make ${variants.length} runs (more than ${MAX_CORNERS}); fix some parameters with -p, or sweep without --corners`);
    }
    const rows = await variants.reduce(async (acc, v) =>
    {
        const done = await acc;
        const result = await runOnce({ ...base, params: { ...base.params, ...v.params } });
        return [...done, { param: v.param, value: v.value, result }];
    }, Promise.resolve([] as Array<SweepRow>));
    return [{ param: '(defaults)', value: '', result: defaults }, ...rows];
}

function sweepClean(rows: Array<SweepRow>): boolean
{
    return rows.every(r => r.result.ok && (r.result.clashes ?? []).length === 0 && (r.result.check?.mismatches ?? []).length === 0);
}

//// ANIMATE ////

/** `animate <file.js>`: the model as a GLB with one of its animations, the first parameter
 *  sweep unless --animation names one. A sweep is run once per frame with that frame's values
 *  and the frames merged into one clip (core's mergeParamFrameGlbs); any other animation is
 *  baked as `default/model/glb?animations=<name>` bakes it */
export async function animate(args: Args): Promise<number>
{
    const file = scriptFile(args, 'archiyou animate <file.js> [--animation name] [--out file.glb] [-p NAME=value]...');
    if (!file) { return 1; }
    const o = optionsFrom(args, file, null);
    const r = await loadRunner(o.verbose, o.modules);
    const name = basename(file, extname(file));
    const started = performance.now();
    const exec = (params: Record<string, any>, path: string): Promise<any> => quiet(o.verbose, () => r.execute({
        kernel: o.kernel, script: o.stored ? { ...o.stored, name: o.stored.name ?? name, code: o.code } : { name, code: o.code }, params, modules: catalog, outputs: [path], messages: ['user', 'warn'],
    }));
    const glbOf = (res: any): Uint8Array =>
    {
        const output = (res.outputs ?? []).find((x: any) => x.path?.format === 'glb')?.output;
        if (!output) { throw new Error('the run made no GLB'); }
        return (output instanceof Uint8Array) ? output : new Uint8Array(output.data ?? output);
    };
    const failed = (res: any, what: string): boolean =>
    {
        if (res.status === 'success') { return false; }
        const e = res.errors?.[0] ?? {};
        fail(`${what} failed${e.lineStart ? ` at line ${e.lineStart}` : ''}: ${errorMessage(e.message)}`);
        return true;
    };

    const first = await exec(o.params, 'default/model/glb');
    if (failed(first, basename(file))) { return 1; }
    const declared: Array<any> = first.state?.animations ?? [];
    const wanted = args.values.animation?.[0];
    const animation = wanted ? declared.find(a => a.name === wanted) : (declared.find(a => a.params) ?? declared[0]);
    if (!animation)
    {
        fail(wanted
            ? `no animation "${wanted}" in ${basename(file)}; it declares: ${declared.map(a => a.name).join(', ') || '(none)'}`
            : `${basename(file)} declares no animation: add one with animator.create('name') or animator.preset('flyin')`);
        return 1;
    }
    const outFile = userPath(args.values.out?.[0] ?? join(tmpdir(), 'archiyou', `${name}.${animation.name}.glb`));
    mkdirSync(dirname(outFile), { recursive: true });
    const mb = (bytes: Uint8Array) => `${round(bytes.byteLength / 1e6, 2)} MB`;

    if (!animation.params)
    {
        const res = await exec(o.params, `default/model/glb?animations=${encodeURIComponent(animation.name)}`);
        if (failed(res, animation.name)) { return 1; }
        // the model is made without an animation that cannot be: say why, instead of a GLB without it
        const notMade = (res.messages ?? []).map((m: any) => String(m.message ?? ''))
            .find((m: string) => m.startsWith(`Animator: could not make animation "${animation.name}"`));
        if (notMade) { fail(notMade.replace(/^Animator: /, '')); return 1; }
        const glb = glbOf(res);
        writeFileSync(outFile, glb);
        out(`${animation.name}  ${mb(glb)}  ${round((performance.now() - started) / 1000, 1)}s  → ${outFile}`);
        return 0;
    }

    // a parameter sweep: a run per frame, its parameters set to that frame's values
    const known = new Set(paramDefs(r.getScope('default')).map(p => p.name));
    const unknown = animation.params.names.filter((n: string) => !known.has(n));
    if (unknown.length)
    {
        fail(`${animation.name} sweeps ${unknown.join(', ')}, which ${basename(file)} does not define: $PARAMS.define('${unknown[0]}', 'number', { ... })`);
        return 1;
    }
    const values: Array<Record<string, any>> = animation.params.values;
    const frames = await values.reduce(async (acc, v, i) =>
    {
        const done = await acc;
        const res = await exec({ ...o.params, ...v }, 'default/model/glb');
        if (res.status !== 'success') { throw new Error(`frame ${i + 1} (${Object.entries(v).map(([k, x]) => `${k}=${fmtValue(x)}`).join(' ')}) failed: ${errorMessage(res.errors?.[0]?.message)}`); }
        return [...done, glbOf(res)];
    }, Promise.resolve([] as Array<Uint8Array>));

    const core: any = await import('@archiyou/core');
    const { glb, report } = await core.mergeParamFrameGlbs(frames, {
        name: animation.name, title: animation.title, duration: animation.duration ?? 2, loop: animation.loop, values,
    });
    writeFileSync(outFile, glb);
    out(`${animation.name}  ${values.length} frames of ${animation.params.names.join(', ')}  `
        + `${report.morphed} morphed, ${report.moved} moved, ${report.flipbook} as a flipbook, ${report.unchanged} unchanged  `
        + `${mb(glb)}  ${round((performance.now() - started) / 1000, 1)}s`);
    if (!report.animated) { out('nothing changes over the frames: the GLB has no clip'); }
    out(`→ ${outFile}`);
    return 0;
}

/** `sweep <file.js>`: exit 1 unless every run builds without clashes or check mismatches */
export async function sweep(args: Args): Promise<number>
{
    const file = scriptFile(args, 'archiyou sweep <file.js> [--corners] [--clash] [--check inventory.json] [-p NAME=value]...');
    if (!file) { return 1; }
    const started = performance.now();
    const rows = await sweepRuns({ ...optionsFrom(args, file, null), views: [], refs: [], overlays: [] }, args.bools.has('corners'));
    const clean = sweepClean(rows);
    if (args.bools.has('json'))
    {
        out(JSON.stringify(rows.map(r => ({ param: r.param, value: r.value, result: plain(r.result) })), null, 2));
        return clean ? 0 : 1;
    }
    out(`sweep ${basename(file)}  ${rows.length} runs  ${round((performance.now() - started) / 1000, 1)}s`);
    const table = rows.map(r => [
        r.param,
        fmtValue(r.value),
        r.result.ok ? 'OK' : `ERROR${r.result.error?.line ? ' line ' + r.result.error.line : ''}`,
        r.result.ok ? fmtSize(r.result.size) : (r.result.error?.message ?? '').slice(0, 60),
        r.result.clashes ? String(r.result.clashes.length) : '-',
        r.result.check ? String(r.result.check.mismatches.length) : '-',
        r.result.messages.join('; '),
    ]);
    columns([['param', 'value', 'result', 'size', 'clashes', 'check', 'print'], ...table]).forEach(l => out(l));
    // The defaults' problems once; for a variant only what is new there
    const issues = (r: RunResult) => [...(r.clashes ?? []).map(c => `clash ${c.a} x ${c.b}`), ...(r.check?.mismatches ?? []).map(m => `check ${m}`)];
    const atDefaults = new Set(issues(rows[0].result));
    rows.forEach((r, i) =>
    {
        const list = i === 0 ? issues(r.result) : issues(r.result).filter(x => !atDefaults.has(x));
        if (list.length === 0) { return; }
        out(i === 0 ? 'defaults:' : `${r.param}=${fmtValue(r.value)} (besides the defaults'):`);
        list.forEach(x => out(`  ${x}`));
    });
    out(clean ? 'sweep clean' : 'sweep NOT clean');
    return clean ? 0 : 1;
}

interface EvalItem
{
    id: string;
    prompt: string;
    size: Vec3;
    tolerance?: number;
    volume?: number;
    volumeTolerance?: number;   // a hole is a small share of the volume: often tighter than the size
    minParams?: number;
    images?: Array<string>;
    sweepClean?: boolean;
    inventory?: string;
}

/** `eval <dir>`: score an agent's solutions (<dir>/<id>.js) against the eval set */
export async function evaluate(args: Args): Promise<number>
{
    const dir = args.positional[0];
    const evalsFile = args.values.evals?.[0] ? userPath(args.values.evals[0]) : DATA.evals;
    if (!dir || !evalsFile || !existsSync(evalsFile))
    {
        fail('usage: archiyou eval <dir> [--evals evals.json]   (the solutions are <dir>/<id>.js)');
        return 1;
    }
    const items: Array<EvalItem> = JSON.parse(readFileSync(evalsFile, 'utf8')).items;
    const verbose = args.bools.has('verbose');
    const within = (actual: number, expected: number, tol: number) => Math.abs(actual - expected) <= tol * Math.abs(expected);
    const mark = (ok: boolean | undefined) => ok === undefined ? '-' : ok ? 'yes' : 'NO';

    const scored = await items.reduce(async (acc, item) =>
    {
        const done = await acc;
        const file = join(userPath(dir), `${item.id}.js`);
        if (!existsSync(file)) { return [...done, { id: item.id, missing: true } as any]; }
        const base: RunOptions = {
            file, code: readFileSync(file, 'utf8'), params: {}, kernel: 'mesh', views: [], refs: [], overlays: [],
            clash: Boolean(item.sweepClean),
            inventory: item.inventory ? JSON.parse(readFileSync(resolve(dirname(evalsFile), item.inventory), 'utf8')) : undefined,
            pipelines: [], outDir: null, modules: moduleDirs(args), verbose,
        };
        const rows = item.sweepClean ? await sweepRuns(base) : [{ param: '(defaults)', value: '', result: await runOnce(base) }];
        const r = rows[0].result;
        const tol = item.tolerance ?? 0.05;
        return [...done, {
            id: item.id,
            builds: r.ok,
            size: r.ok ? r.size!.every((v, i) => within(v, item.size[i], tol)) : false,
            actual: r.ok ? fmtSize(r.size) : (r.error?.message ?? '').slice(0, 40),
            volume: item.volume === undefined ? undefined : r.ok && within(r.parts.reduce((v, p) => v + p.volume, 0), item.volume, item.volumeTolerance ?? tol),
            params: item.minParams === undefined ? undefined : r.params.length >= item.minParams,
            sweep: item.sweepClean ? sweepClean(rows) : undefined,
            check: base.inventory ? (r.check?.mismatches.length === 0) : undefined,
        }];
    }, Promise.resolve([] as Array<any>));

    const table = scored.map(s => s.missing
        ? [s.id, 'missing', '', '', '', '', '', '']
        : [s.id, mark(s.builds), mark(s.size), s.actual, mark(s.volume), mark(s.params), mark(s.sweep), mark(s.check)]);
    columns([['id', 'builds', 'size', 'actual', 'volume', 'params', 'sweep', 'check'], ...table]).forEach(l => out(l));
    const total = (key: string) =>
    {
        const scoredFor = scored.filter(s => !s.missing && s[key] !== undefined);
        return `${key} ${scoredFor.filter(s => s[key]).length}/${scoredFor.length}`;
    };
    out(`total ${items.length}: ${['builds', 'size', 'volume', 'params', 'sweep', 'check'].map(total).join('  ')}  missing ${scored.filter(s => s.missing).length}`);
    return 0;
}

interface Mark { n?: number; at: [number, number]; label: string }

/** `mark <photo> <marks.json>`: the photo with numbered markers and a legend, for the user to
 *  check what the agent counted */
export async function markPhoto(args: Args): Promise<number>
{
    const [photoArg, marksArg] = args.positional;
    if (!photoArg || !marksArg)
    {
        fail('usage: archiyou mark <photo> <marks.json> [--out dir]   marks: [{ "at": [x, y], "label": "..." }], x/y as fractions or pixels');
        return 1;
    }
    const photo = readPhoto(userPath(photoArg));
    const json = JSON.parse(readFileSync(userPath(marksArg), 'utf8'));
    const marks: Array<Mark> = Array.isArray(json) ? json : json.marks;
    const r = Math.max(photo.width, photo.height) * 0.018;
    const legendW = Math.round(Math.max(photo.width, photo.height) * 0.42);
    const lineH = r * 2.4;
    const H = Math.max(photo.height, Math.round((marks.length + 2) * lineH));
    const W = photo.width + legendW;
    const numbered = marks.map((m, i) => ({ ...m, n: m.n ?? i + 1, px: toPixels(m.at, photo.width, photo.height) }));
    const markers = numbered.map(m =>
        `<circle cx="${m.px[0]}" cy="${m.px[1]}" r="${r}" fill="${MARK_COLOR}" fill-opacity="0.85" stroke="#ffffff" stroke-width="${r * 0.15}"/>`
        + `<text x="${m.px[0]}" y="${m.px[1] + r * 0.38}" font-size="${r * 1.1}" text-anchor="middle" font-family="Plus Jakarta Sans" fill="#ffffff">${m.n}</text>`).join('');
    const legend = numbered.map((m, i) =>
        `<text x="${photo.width + r}" y="${(i + 1.5) * lineH}" font-size="${r * 1.15}" font-family="Plus Jakarta Sans" fill="#222222">${m.n}  ${esc(m.label)}</text>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/>`
        + `<image width="${photo.width}" height="${photo.height}" href="${photo.href}"/>${markers}${legend}</svg>`;
    const outDir = userPath(args.values.out?.[0] ?? join(tmpdir(), 'archiyou', 'marks'));
    mkdirSync(outDir, { recursive: true });
    const file = join(outDir, `${basename(photoArg, extname(photoArg))}.marked.png`);
    writeFileSync(file, renderPng(svg, { mode: 'width', value: Math.min(W, 1600) }));
    out(`${numbered.length} marks  files ${file}`);
    return 0;
}
