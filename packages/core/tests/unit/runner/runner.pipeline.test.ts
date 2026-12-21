/**
 *  Pipelines: named steps after the model whose output is kept apart from it (see
 *  execution/Pipeline.ts). Selected by the first segment of an output path.
 */

import { describe, it, expect, beforeAll } from 'vitest'

import type { RunnerScriptExecutionResult } from '../../../src/runner/types'
import { Runner } from '../../../src/runner/Runner'
import { Script } from '../../../src/Script'

let runner: Runner

beforeAll(async () =>
{
    runner = await new Runner().load()
}, 60_000)

const run = (code: string, outputs: Array<string>, kernel: 'mesh'|'brep' = 'mesh'): Promise<RunnerScriptExecutionResult> =>
    runner.execute({ script: { code }, outputs, kernel } as any)

const output = (result: RunnerScriptExecutionResult, path: string) =>
    result.outputs?.find(o => o.path.requestedPath === path || o.path.resolvedPath === path)?.output

/** Names of the LAYER records in a DXF string */
const dxfLayers = (dxf: string): Array<string> =>
{
    const lines = dxf.split(/\r?\n/).map(l => l.trim())
    return lines
        .map((l, i) => (l === 'LAYER' && lines[i + 1] === '5') ? lines.slice(i, i + 12) : null)
        .filter(Boolean)
        .map(rec => rec![rec!.indexOf('2') + 1])
        .filter(Boolean)
}

const DRAWINGS = `
    b = box(100, 50, 30);
    $pipeline('drawings', function()
    {
        iso = b.iso();
        front = b.elevation('front');
        return { iso, front };
    });
`

describe('Runner pipelines', () =>
{
    it('lists pipelines and keeps their output out of the model', async () =>
    {
        const result = await run(DRAWINGS, ['default/model/glb', 'drawings/model/glb'])

        expect(result.status).toBe('success')
        expect(result.meta?.pipelines).toEqual(['drawings'])
        expect(output(result, 'default/model/glb')).toBeTruthy()
        expect(output(result, 'drawings/model/glb')).toBeTruthy()

        const layerNames = JSON.stringify(result.state?.scenegraph ?? {})
        expect(layerNames).not.toContain('"iso"')
        expect(runner.getScope('default').modeler.all().length).toBe(1) // only the box
    })

    it('exports the returned shapes as DXF, one layer per key', async () =>
    {
        const result = await run(DRAWINGS + `r = rect(10, 10);`, ['default/model/dxf', 'drawings/model/dxf'])

        const drawings = output(result, 'drawings/model/dxf') as string
        expect(typeof drawings).toBe('string')
        expect(dxfLayers(drawings)).toEqual(expect.arrayContaining(['iso', 'front']))

        const model = output(result, 'default/model/dxf') as string
        expect(dxfLayers(model)).not.toContain('iso')
        expect(dxfLayers(model)).not.toContain('front')
    })

    it('outputs the shapes it made when it returns nothing', async () =>
    {
        const result = await run(`
            b = box(100);
            $pipeline('plan', function(){ outline = b.elevation('top'); });
        `, ['default/model/glb', 'plan/model/dxf'])

        expect(output(result, 'plan/model/dxf')).toBeTruthy()
        expect(result.meta?.numShapes).toBe(1)
    })

    it('keeps the variables it makes to itself, but reads those of the script', async () =>
    {
        const result = await run(`
            size = 100;
            b = box(size);
            $pipeline('a', function(){ iso = b.iso(); seen = size; return { iso } });
            $pipeline('b', function(){ iso = b.iso([1, 1, 1]); return { iso } });
        `, ['a/model/glb', 'b/model/glb'])

        expect(result.status).toBe('success')
        const scope = runner.getScope('default')
        expect(scope.iso).toBeUndefined()
        expect(scope.seen).toBeUndefined()

        const [a, b] = ['a', 'b'].map(n => runner.getPipelineByName(n, scope)!)
        expect(a.vars().seen).toBe(100)
        expect(a.vars().iso).toBeTruthy()
        expect(b.vars().iso).toBeTruthy()
        expect(a.vars().iso).not.toBe(b.vars().iso)
    })

    it('runs a pipeline once for all its outputs and its documents', async () =>
    {
        const result = await run(`
            runs = { count: 0 }; // an object: assigning count itself would stay in the pipeline
            b = box(100);
            $pipeline('drawings', function(){ runs.count++; return { iso: b.iso() } });
            docs.create('spec').pipeline('drawings').page('p').view('iso').shapes('iso');
        `, ['drawings/model/glb', 'drawings/model/dxf', 'default/docs/*/svg'])

        expect(result.status).toBe('success')
        expect(runner.getScope('default').runs.count).toBe(1)
        expect(result.outputs?.some(o => o.path.category === 'docs')).toBe(true)
    })

    it('starts every run without the pipelines of the previous one', async () =>
    {
        await run(`$pipeline('old', function(){ return { b: box(10) } })`, ['default/model/glb'])
        const result = await run(`box(10)`, ['default/model/glb', 'old/model/glb'])

        expect(result.meta?.pipelines).toEqual([])
        expect(output(result, 'old/model/glb')).toBeUndefined()
        expect(result.warnings?.join(' ')).toContain(`no pipeline 'old'`)
    })

    it('reports a failing pipeline without failing the run or the other pipelines', async () =>
    {
        const result = await run(`
            b = box(100);
            $pipeline('broken', function(){ throw new Error('boom') });
            $pipeline('fine', function(){ return { iso: b.iso() } });
        `, ['default/model/glb', 'broken/model/glb', 'fine/model/glb'])

        expect(result.status).toBe('success')
        expect(output(result, 'default/model/glb')).toBeTruthy()
        expect(output(result, 'broken/model/glb')).toBeUndefined()
        expect(output(result, 'fine/model/glb')).toBeTruthy()
        expect(result.warnings?.join(' ')).toContain('boom')
    })

    it('awaits an async pipeline', async () =>
    {
        const result = await run(`
            b = box(100);
            $pipeline('later', async function()
            {
                await 0;
                return { iso: b.iso() };
            });
        `, ['later/model/dxf'])

        expect(output(result, 'later/model/dxf')).toBeTruthy()
    })

    it('gives a pipeline the documents bound to it', async () =>
    {
        const result = await run(`
            b = box(100);
            $pipeline('drawings', function(){ return { iso: b.iso() } });
            docs.create('spec').pipeline('drawings').page('p').view('iso').shapes('iso');
            docs.create('other').page('p').text('hello');
        `, ['drawings/docs/*/svg', 'default/docs/*/svg'])

        const docsOf = (pipeline: string) => result.outputs!
            .filter(o => o.path.pipeline === pipeline && o.path.category === 'docs')
            .map(o => o.path.entityName)
        expect(docsOf('drawings')).toEqual(['spec'])
        expect(docsOf('default').sort()).toEqual(['other', 'spec'])
    })

    it('exports the dimensions of the drawing, not those of the model', async () =>
    {
        const result = await run(`
            plate = rect(200, 100);
            plate.dim();
            $pipeline('plain', function(){ return { outline: rect(50, 20).moveX(500) } });
            $pipeline('dimensioned', function(){ r = rect(50, 20).moveX(500); r.dim(); return { r } });
        `, ['plain/model/dxf', 'dimensioned/model/dxf'])

        expect(output(result, 'plain/model/dxf') as string).not.toContain('DIMENSION')
        expect(output(result, 'dimensioned/model/dxf') as string).toContain('DIMENSION')
    })

    it('draws the dimensions of the drawing in SVG when asked', async () =>
    {
        const result = await run(`
            plate = rect(200, 100);
            plate.dim();
            $pipeline('plain', function(){ return { outline: rect(50, 20).moveX(500) } });
            $pipeline('dimensioned', function(){ r = rect(50, 20).moveX(500); r.dim(); return { r } });
        `, ['plain/model/svg?annotations=true', 'dimensioned/model/svg?annotations=true', 'dimensioned/model/svg'])

        expect(output(result, 'plain/model/svg?annotations=true') as string).not.toContain('dimensionline')
        expect(output(result, 'dimensioned/model/svg?annotations=true') as string).toContain('id="dimensions"')
        // Without the option the scene is drawn as it always was
        expect(output(result, 'dimensioned/model/svg') as string).not.toContain('dimensionline')
    })

    it('turns a document pipeline function into a pipeline named after the document', async () =>
    {
        const result = await run(`
            b = box(100);
            docPipeline = function(){ return { iso: b.iso() } };
            docs.create('spec').pipeline(docPipeline).page('p').view('iso').shapes('iso');
            docs.create('copy').pipeline(docPipeline).page('p').view('iso').shapes('iso');
        `, ['spec/model/dxf', 'default/docs/*/svg'])

        expect(result.meta?.pipelines).toEqual(['spec'])
        expect(output(result, 'spec/model/dxf')).toBeTruthy()
        expect(result.outputs!.filter(o => o.path.category === 'docs')).toHaveLength(2)
    })

    it('gives the tables it returns as outputs by the names it returns them under', async () =>
    {
        const result = await run(`
            $pipeline('offer', function()
            {
                const made = () => calc.table('same name', [{ item: 'wall', price: 10 }], null, { replace: true });
                return { offer: made(), budget: made().footer({ item: 'Total', price: 'sum' }) };
            });
        `, ['offer/tables/*/json', 'offer/tables/offer/html'])

        expect(result.status).toBe('success')
        const tables = result.outputs!.filter(o => o.path.category === 'tables' && o.path.format === 'json')
        // each by its key; the name both were made under is no output of its own
        expect(tables.map(o => o.path.entityName).sort()).toEqual(['budget', 'offer'])
        expect(tables.find(o => o.path.entityName === 'budget')!.footer).toHaveLength(1)
        expect(tables.find(o => o.path.entityName === 'offer')!.footer).toHaveLength(0)
        const page = result.outputs!.find(o => o.path.format === 'html')?.output as string
        expect(page).toContain('<title>offer</title>')
    })

    it('does not run pipelines whose outputs and documents are not asked for', async () =>
    {
        await run(`
            runs = { count: 0 };
            b = box(100);
            $pipeline('drawings', function(){ runs.count++; return { iso: b.iso() } });
            docs.create('spec').pipeline(function(){ runs.count++; return { iso: b.iso() } }).page('p').view('iso').shapes('iso');
        `, ['default/model/glb', 'default/tables/*/json'])

        expect(runner.getScope('default').runs.count).toBe(0)
    })

    it('still draws an old document pipeline that only assigns variables', async () =>
    {
        const result = await run(`
            b = box(100);
            function docPipeline(){ iso = b.iso(); }
            docs.create('spec').pipeline(docPipeline).page('p').view('iso').shapes('iso');
        `, ['default/docs/*/svg'])

        expect(result.status).toBe('success')
        const svg = result.outputs!.find(o => o.path.category === 'docs')?.output as string
        expect(svg).toContain('<svg')
        expect(svg).not.toContain('was not found')
        expect(runner.getScope('default').iso).toBeUndefined()
    })

    it('shows a table the document pipeline makes, found when the document is made', async () =>
    {
        const result = await run(`
            docs.create('order').pipeline(function()
            {
                calc.table('kept', [['beam', 4]], ['part', 'qty']);
                return { returned: calc.table('lines', [['sheet', 7]], ['part', 'qty']).footer({ part: 'Total', qty: 'sum' }) };
            })
            .page('p').table('returned').table('kept');
        `, ['default/docs/*/svg'])

        expect(result.status).toBe('success')
        const svg = result.outputs!.find(o => o.path.category === 'docs')?.output as string
        expect(svg).toContain('>sheet<')
        expect(svg).toContain('>Total<')
        expect(svg).toContain('>beam<')
    })

    it('says which table a document pipeline did not make', async () =>
    {
        const result = await run(`
            docs.create('order').pipeline(function(){ return {} }).page('p').table('missing');
        `, ['default/docs/*/svg'])

        expect(JSON.stringify(result)).toMatch(/no table 'missing' for document \\"order\\": not in Calc, and its pipeline does not return it/)
    })

    it("gives a component's pipeline with $component().pipeline()", async () =>
    {
        runner.linkComponentScripts([Script.fromData({
            name: 'panel',
            code: `
                p = box(300, 20, 600);
                $pipeline('cut', function(){ return { outline: p.elevation('front') } });
                docs.create('cutsheet').pipeline('cut').page('p').view('outline').shapes('outline');
                docs.create('other').page('p').text('not the pipeline');
            `,
        })!])

        const result = await run(`
            model = $component('./panel').model();
            cut = $component('./panel').pipeline('cut').model();
            cutDocs = $component('./panel').pipeline('cut').docs();
        `, ['default/model/glb'])

        expect(result.status, result.errors?.[0]?.message).toBe('success')
        const scope = runner.getScope('default')
        expect(scope.model.length).toBe(1)
        expect(scope.cut.length).toBeGreaterThan(0)
        expect(scope.cut.toArray().every((s: any) => s.type !== 'Solid')).toBe(true) // the drawing, not the box
        expect(scope.cutDocs.map((d: any) => d._name)).toEqual(['cutsheet'])

        const missing = await run(`$component('./panel').pipeline('nope').model();`, ['default/model/glb'])
        expect(missing.status).toBe('error')
        expect(missing.errors?.[0]?.message).toContain(`no pipeline 'nope'`)
    })

    it('shows copies of what a pipeline made in the model with show(), its own output whole', async () =>
    {
        const result = await run(`
            b = box(100, 50, 30);
            $pipeline('drawings', function()
            {
                r = rect(50, 20).moveX(500);
                r.dim();
                return { iso: b.iso(), r, b };
            }).show();
            $pipeline('other', function(){ return { count: rect(10, 10).moveX(-500), all: all() } }).show();
        `, ['default/model/dxf', 'drawings/model/dxf'])

        expect(result.status).toBe('success')
        const scene = runner.getScope('default').modeler.scene()
        const layer = scene.find('drawings (pipeline)')
        expect(layer).toBeTruthy()
        expect(layer!.find('iso')).toBeTruthy()
        expect(layer!.find('r')?.shapes().length).toBe(1)
        expect(layer!.find('b')).toBeFalsy()                        // the model's box is not copied
        expect(scene.find('other (pipeline)')!.find('all')).toBeFalsy()  // nor what another one showed
        expect(output(result, 'default/model/dxf') as string).toContain('DIMENSION')
        expect(output(result, 'drawings/model/dxf') as string).toContain('DIMENSION')
        expect(JSON.stringify(result.state?.scenegraph ?? {})).toContain('drawings (pipeline)')
    })

    it('shows nothing of a pipeline without show()', async () =>
    {
        await run(DRAWINGS, ['default/model/glb'])
        expect(runner.getScope('default').modeler.scene().find('drawings (pipeline)')).toBeFalsy()
    })

    it('works on the brep kernel', async () =>
    {
        const result = await run(DRAWINGS, ['default/model/glb', 'drawings/model/dxf'], 'brep')

        // brep shapes are converted on export, so the DXF has no scene layers (see DXFExporter layerNodeOf)
        expect(result.status).toBe('success')
        expect(output(result, 'drawings/model/dxf')).toBeTruthy()
        expect(runner.getScope('default').modeler.all().length).toBe(1)
    }, 60_000)
})

describe('Runner pipelines: their data as a whole', () =>
{
    const data = (result: RunnerScriptExecutionResult, format: string) =>
        result.outputs?.find(o => o.path.category === 'data' && o.path.format === format)?.output

    it("gives the dataset a pipeline returns as '<pipeline>/data/json'", async () =>
    {
        const result = await run(`
            $pipeline('report', () => ({ faces: calc.table('faces', [{ face: 'south', area: 26 }]), data: { house: { floorArea: 49 }, faces: 1 } }));
        `, ['report/data/json'])

        expect(result.status).toBe('success')
        expect(data(result, 'json')).toEqual({ house: { floorArea: 49 }, faces: 1 })
    })

    it('gives all its tables by name when it returns no dataset', async () =>
    {
        const result = await run(`
            $pipeline('report', () => ({ faces: calc.table('faces', [{ face: 'south', area: 26 }]), months: calc.table('months', [{ month: 1, heat: 120 }]) }));
        `, ['report/data/json'])

        expect(result.status).toBe('success')
        expect(data(result, 'json')).toEqual({ faces: [{ face: 'south', area: 26 }], months: [{ month: 1, heat: 120 }] })
    })

    it("puts all its tables in one workbook, a sheet each, as '<pipeline>/data/xlsx'", async () =>
    {
        const result = await run(`
            $pipeline('report', () => ({ faces: calc.table('faces', [{ face: 'south', area: 26 }]), months: calc.table('months', [{ month: 1, heat: 120 }]) }));
        `, ['report/data/xlsx'])

        expect(result.status).toBe('success')
        const bytes = new Uint8Array(data(result, 'xlsx') as ArrayBuffer)
        expect(bytes[0]).toBe(0x50)   // a zip: PK
        expect(bytes[1]).toBe(0x4b)
        // the sheet names are in the workbook's xml, stored uncompressed or not: look for the parts list
        const { unzipSync, strFromU8 } = await import('fflate')
        const files = unzipSync(bytes)
        const workbook = strFromU8(files['xl/workbook.xml']!)
        expect(workbook).toContain('name="faces"')
        expect(workbook).toContain('name="months"')
    })

    it('says so when a pipeline without tables is asked for a workbook', async () =>
    {
        const result = await run(`$pipeline('report', () => ({ data: { a: 1 } }));`, ['report/data/xlsx'])

        expect(data(result, 'xlsx')).toBeUndefined()
        expect(result.warnings?.join(' ')).toContain('made no tables')
    })
})

describe('Runner pipelines: from a script module', () =>
{
    it('adds a pipeline to the scope of the script that declared the module, its documents find it', async () =>
    {
        const scope = () => runner.getScope('default')
        await run(`b = box(100);`, ['default/model/glb'])
        // the hook every scope's engine reference has, as a module gets it (ay.pipeline)
        expect(typeof scope()._archiyou.pipeline).toBe('function')

        const result = await run(`
            _archiyou.pipeline('module-report', () => ({ rows: calc.table('rows', [{ a: 1 }]) }));
            docs.create('module-report').pipeline('module-report').page('p').table('rows');
        `, ['module-report/tables/rows/json', 'module-report/docs/module-report/pdf'])

        expect(result.status).toBe('success')
        expect(runner.getPipelineNames(scope())).toContain('module-report')
        expect(result.outputs?.find(o => o.path.category === 'tables')?.output).toEqual([{ a: 1 }])
        expect(result.outputs?.find(o => o.path.category === 'docs' && o.path.format === 'pdf')?.output).toBeTruthy()
    }, 60_000)
})

describe('Runner pipelines: an image a document takes from its pipeline', () =>
{
    it('draws the SVG the pipeline returns under the name the image gives', async () =>
    {
        const result = await run(`
            $pipeline('report', () => ({ map: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><rect x="0" y="0" width="40" height="20" fill="#7ad151"/></svg>', width: 40, height: 20 } }));
            docs.create('report').pipeline('report').page('p').image('map');
        `, ['report/docs/report/svg'])

        expect(result.status).toBe('success')
        const svg = result.outputs?.find(o => o.path.category === 'docs' && o.path.format === 'svg')?.output as string
        expect(svg).toContain('#7ad151')
    }, 60_000)
})
