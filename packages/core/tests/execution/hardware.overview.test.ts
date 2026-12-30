/**
 *  An overview of the hardware components (tests/hardware), for review: `OVERVIEW=1`.
 *  - two isometries of the default preset, from the front and from the back, as SVG
 *  - how long its model takes on the mesh and the brep kernel, per level of detail
 *  Writes tests/outputs/hardware/<script>.<kernel>.<side>.svg and hardware.overview.json.
 *  `CADSCRIPT=wood_screw` does one script; its line in the json is replaced, the others stay.
 *  `TIMES=0` draws the isometries only and leaves the json as it is.
 *  `ANCHORS=1` draws the anchors on them, as <script>.<kernel>.<side>.anchors.svg: a blue dot where an
 *  anchor is (with a ring: the default one) and a red arrow along its axis. The marks are lines of the
 *  model, projected as the model is, but never hidden by it.
 *  The places and directions go to hardware.anchors.json.
 */
import fs from 'node:fs'
import { describe, it, afterAll } from 'vitest'

import { Runner } from '../../src/runner/Runner'
import { scriptsIn } from './workspace'

const KERNELS = ['mesh', 'brep'] as const
const DETAILS = ['low', 'medium', 'high']
const REPEATS = Number(process.env.REPEATS ?? 3)
const ISO_DETAIL = process.env.ISO_DETAIL ?? 'high'
const TIMES = process.env.TIMES !== '0'
const ANCHORS = !!process.env.ANCHORS
const OUT = './tests/outputs/hardware'
const RESULTS = `${OUT}/hardware.overview.json`
const SCRIPTS = process.env.OVERVIEW ? scriptsIn(['./tests/hardware'], process.env.CADSCRIPT) : []

// what is drawn over an isometry with ANCHORS=1. Anchors on one place share a label, a hole is only its number
const MARKS = `
    anchors = collection()._modeler._anchorSet;
    named = (anchor) => anchors
        .filter(({ at }) => at.every((v, i) => Math.abs(v - anchor.at[i]) < 0.01))
        .map(({ name }) => name.replace(/^hole/, ''));
    marked = (drawing) =>
    {
        size = Math.max(drawing.bbox().width(), drawing.bbox().depth());
        marks = anchors.flatMap((anchor) =>
        {
            const { at, axis } = anchor;
            from = drawing.toScreen(at);
            dots = (anchor.default ? [0.007, 0.014] : [0.007])
                .map(radius => circle(size * radius, [from.x, from.y, 0]).addClass('anchor'));
            names = named(anchor);
            if (names[0] === anchor.name.replace(/^hole/, ''))
            {
                dots[0].label(names.join(' / '), { labelOnly: false, target: 'none', length: 4, shape: 'rect', color: 'blue', stroke: false, fill: 'none' });
            }
            if (!axis) { return dots; }
            to = drawing.toScreen(at.map((v, i) => v + axis[i] * size * 0.15));
            along = [to.x - from.x, to.y - from.y].map(v => v / Math.hypot(to.x - from.x, to.y - from.y) * size * 0.03);
            barbs = [1, -1].map(side => [to.x - along[0] - side * along[1] * 0.45, to.y - along[1] + side * along[0] * 0.45, 0]);
            return [
                line([from.x, from.y, 0], [to.x, to.y, 0]).addClass('axis'),
                polyline(barbs[0], [to.x, to.y, 0], barbs[1]).addClass('axis'),
                ...dots,
            ];
        });
        marks.forEach(mark => drawing.add(mark));
        return drawing;
    };`
const MARK_STYLE = `.style({ anchor: { color: '#0000ff', weight: 0.5 }, axis: { color: '#ff0000', weight: 0.5 } })`

// the visible model from two sides: the front (-y) left, and the back (+y) right
const ISOS = `
$pipeline('overview', () =>
{
    shapes = all().onlyVisible();${ANCHORS ? MARKS : 'marked = drawing => drawing;'}
    return {
        front: marked(shapes.iso([-1, -1, 1], { dims: false, featureAngle: 25 })),
        back: marked(shapes.iso([1, 1, 1], { dims: false, featureAngle: 25 })),
    };
});
['front', 'back'].forEach(side => docs.create(side).pipeline('overview')
    .page(side).size('A5').orientation('portrait').padding('0.5cm')
    .view(side).shapes(side).pivot('center').position(0.5, 0.5).width(1).height(1)${ANCHORS ? MARK_STYLE : ''});`

interface Row { name: string; lines: number; presets: number; params: Array<string>; ms: Record<string, Record<string, number>>; kb: Record<string, Record<string, number>>; errors: Array<string> }
const rows: Array<Row> = []
const places: Record<string, any> = {} // the anchors of every script, by name

describe.skipIf(!SCRIPTS.length).each(SCRIPTS)('$name', ({ name, code }) =>
{
    it('overview', async () =>
    {
        const row: Row = { name, lines: code.split('\n').length, presets: 0, params: [], ms: {}, kb: {}, errors: [] }
        if (TIMES) { rows.push(row) }
        for (const kernel of KERNELS)
        {
            const runner = await new Runner().load()
            const run = (params: Record<string, any>, output: string, script = code) =>
                runner.execute({ kernel, script: { name, code: script, params: {} }, params, outputs: [output] } as any) as Promise<any>
            await run({}, 'default/model/glb') // the first run is slower: not measured
            row.ms[kernel] = {}
            row.kb[kernel] = {}
            for (const DETAIL of TIMES ? DETAILS : [])
            {
                const times: Array<number> = []
                for (let i = 0; i < REPEATS; i++)
                {
                    const start = performance.now()
                    const result = await run({ DETAIL }, 'default/model/glb')
                    times.push(performance.now() - start)
                    if (result.errors?.length) { row.errors.push(`${kernel} ${DETAIL}: ${result.errors[0].message}`) }
                    row.kb[kernel]![DETAIL] = (result.outputs?.[0]?.output?.byteLength ?? 0) / 1024
                    if (kernel === 'mesh' && DETAIL === 'medium' && i === 0)
                    {
                        row.presets = Object.keys(result.state.managedPresets ?? {}).length
                        row.params = result.state.managedParams.new.map((p: any) => p.name)
                    }
                }
                row.ms[kernel]![DETAIL] = Math.min(...times)
            }
            {
                for (const side of ['front', 'back'])
                {
                    const result = await run({ DETAIL: ISO_DETAIL }, `default/docs/${side}/svg`, code + ISOS)
                    if (result.errors?.length) { row.errors.push(`iso ${side}: ${result.errors[0].message}`) }
                    places[name] = result.meta?.anchorsAt
                    const svg = result.outputs?.[0]?.output
                    fs.writeFileSync(`${OUT}/${name}.${kernel}.${side}${ANCHORS ? '.anchors' : ''}.svg`, typeof svg === 'string' ? svg : JSON.stringify(svg))
                }
            }
        }
    }, 1_800_000)
})

afterAll(() =>
{
    if (ANCHORS && SCRIPTS.length)
    {
        const file = `${OUT}/hardware.anchors.json`
        const before = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
        fs.writeFileSync(file, JSON.stringify({ ...before, ...places }, null, 1))
    }
    if (!rows.length) { return }
    const kept = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, 'utf8')).filter((r: Row) => !rows.some(n => n.name === r.name)) : []
    fs.writeFileSync(RESULTS, JSON.stringify([...kept, ...rows].sort((a, b) => a.name < b.name ? -1 : 1), null, 1))
})
