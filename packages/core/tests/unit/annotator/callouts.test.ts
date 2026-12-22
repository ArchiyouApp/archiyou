import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { Callout } from '../../../src/annotator/AnnotatorCallout'
import { layoutAnnotations, calloutPass, crossesBox, convexHull, exitDistance, clusterAlong, spanStart } from '../../../src/annotator/layout'
import type { Placeable, Placement, LayoutContext, LayoutPass, CalloutSide } from '../../../src/annotator/layout'
import { annotationLayer, annotationPlacements } from '../../../src/annotator/annotationLayer'
import type { ArchiyouModules } from '../../../src/types'
import type { CalloutData } from '../../../src/annotator/types'

/** A square model of 200 around the origin, in a y-down space */
const SQUARE = [{ x: -100, y: -100 }, { x: 100, y: -100 }, { x: 100, y: 100 }, { x: -100, y: 100 }]
const SPACING = { gap: 20, pad: 4, shoulder: 10 }

const item = (id:string, x:number, y:number, side:CalloutSide = 'auto', width = 60, height = 14) => ({ id, x, y, side, width, height })

/** Callouts placed by the shared layout, as a list */
function place(layout:'radial'|'columns', items:Array<ReturnType<typeof item>>, outline = SQUARE,
    context:Partial<LayoutContext> = {}):Array<Placement>
{
    const placeables:Array<Placeable> = items.map(i => ({
        id: i.id, anchor: { x: i.x, y: i.y }, width: i.width, height: i.height,
        freedom: { kind: 'outside', layout, side: i.side, ...SPACING },
    }));
    return [...layoutAnnotations(placeables, { outline, ...context }).values()];
}

const overlap = (a:Placement, b:Placement) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const insideSquare = (p:Placement) =>
    p.x < 100 && p.x + p.width > -100 && p.y < 100 && p.y + p.height > -100

describe('layout geometry', () =>
{
    it('finds the convex hull of a point cloud', () =>
    {
        const hull = convexHull([...SQUARE, { x: 0, y: 0 }, { x: 50, y: -20 }])
        expect(hull).toHaveLength(4)
    })

    it('measures how far a ray travels to leave the hull', () =>
    {
        const hull = convexHull(SQUARE)
        expect(exitDistance(hull, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(100)
        expect(exitDistance(hull, { x: 50, y: 0 }, { x: -1, y: 0 })).toBeCloseTo(150)
    })

    it('merges things along a line that would overlap, centred on what they want', () =>
    {
        const spans = [0, 5, 100].map(w => ({ members: [w], want: [w], size: 10 }))
        const merged = clusterAlong(spans, 2)
        expect(merged).toHaveLength(2)
        expect(merged[0]!.members).toEqual([0, 5])
        expect(merged[0]!.size).toBe(22)
        expect(spanStart(merged[0]!)).toBeCloseTo(2.5 - 11)
    })
})

describe('layoutAnnotations', () =>
{
    it('runs its passes in order, each seeing what the ones before it placed', () =>
    {
        const seen:Array<number> = []
        const pass = (n:number):LayoutPass => ({
            kind: 'outside',
            place(items, _context, placed)
            {
                seen.push(placed.length)
                return items.map(i => ({ id: `${i.id}-${n}`, x: 0, y: 0, width: 1, height: 1, side: 'right', leader: [] }))
            },
        })
        const placeable:Placeable = { id: 'a', anchor: { x: 0, y: 0 }, width: 1, height: 1,
                                      freedom: { kind: 'outside', layout: 'radial', ...SPACING } }
        const placed = layoutAnnotations([placeable], { outline: SQUARE }, [pass(1), pass(2)])

        expect(seen).toEqual([0, 1])
        expect([...placed.keys()]).toEqual(['a-1', 'a-2'])
    })

    it('places nothing when nothing takes part', () =>
    {
        expect(layoutAnnotations([], { outline: SQUARE }).size).toBe(0)
    })
})

describe('callout pass', () =>
{
    it('radial: puts each text outside the model, on the anchor\'s side', () =>
    {
        const placed = place('radial', [item('r', 50, 0), item('l', -50, 10), item('t', 0, -60)])
        const by = (id:string) => placed.find(p => p.id === id)!

        placed.forEach(p => expect(insideSquare(p)).toBe(false))
        expect(by('r').x).toBeGreaterThanOrEqual(100 + SPACING.gap - 1e-6)
        expect(by('l').x + by('l').width).toBeLessThanOrEqual(-100)
        expect(by('t').y + by('t').height).toBeLessThanOrEqual(-100)
        // a straight leader from the anchor to the text
        placed.forEach(p => expect(p.leader).toHaveLength(2))
    })

    it('radial: texts that would land on each other are pushed apart', () =>
    {
        const placed = place('radial', [item('a', 60, 0), item('b', 60, 4), item('c', 60, 8)])
        placed.forEach((a, i) => placed.slice(i + 1).forEach(b => expect(overlap(a, b)).toBe(false)))
    })

    it('columns: one column each side, in the order of the anchors, without crossing leaders', () =>
    {
        const placed = place('columns', [item('a', 40, 60), item('b', 30, -80), item('c', 70, 0), item('d', -40, 20), item('e', -60, -30)])

        const right = placed.filter(p => p.side === 'right')
        const left = placed.filter(p => p.side === 'left')
        expect(right.map(p => p.id).sort()).toEqual(['a', 'b', 'c'])
        expect(left.map(p => p.id).sort()).toEqual(['d', 'e'])

        // a column reads in the same order as its anchors, top to bottom: so no leaders cross
        const order = (list:Array<Placement>) => [...list].sort((p, q) => p.y - q.y).map(p => p.id)
        const anchorOrder = (list:Array<Placement>) =>
            [...list].sort((p, q) => p.leader[0]!.y - q.leader[0]!.y).map(p => p.id)
        expect(order(right)).toEqual(anchorOrder(right))
        expect(order(left)).toEqual(anchorOrder(left))

        // all texts in a column start at the same x, outside the model
        right.forEach(p => expect(p.x).toBeCloseTo(100 + SPACING.gap))
        left.forEach(p => expect(p.x + p.width).toBeCloseTo(-100 - SPACING.gap))

        // anchor, elbow, text: the last stretch is level
        placed.forEach(p =>
        {
            expect(p.leader).toHaveLength(3)
            expect(p.leader[1]!.y).toBeCloseTo(p.leader[2]!.y)
        })
        placed.forEach((a, i) => placed.slice(i + 1).forEach(b => expect(overlap(a, b)).toBe(false)))
    })

    it('columns: a crowded column stays inside its bounds and its texts apart', () =>
    {
        const items = Array.from({ length: 8 }).map((_, i) => item(`n${i}`, 50, 80 + i))
        const placed = place('columns', items, SQUARE, { bounds: { minX: -400, minY: -150, maxX: 400, maxY: 150 } })

        placed.forEach(p => expect(p.y + p.height).toBeLessThanOrEqual(150 + 1e-6))
        placed.forEach((a, i) => placed.slice(i + 1).forEach(b => expect(overlap(a, b)).toBe(false)))
    })

    it('columns: a text keeps its side until its anchor is well past the middle', () =>
    {
        const memory = { sides: new Map<string, 'left'|'right'>(), hysteresis: 20 }
        const run = (x:number) => place('columns', [item('a', x, 0)], SQUARE, { memory })[0]!.side

        expect(run(10)).toBe('right')
        expect(run(-10)).toBe('right')   // within the hysteresis
        expect(run(-30)).toBe('left')
        expect(run(10)).toBe('left')
    })

    it('honours a side the script asks for', () =>
    {
        expect(place('columns', [item('a', 60, 0, 'left')])[0]!.side).toBe('left')
        expect(place('radial', [item('a', 60, 0, 'left')])[0]!.side).toBe('left')
    })

    it('keeps clear of what an earlier pass placed', () =>
    {
        // a pass before the callouts that puts a row of dimensions right of the model
        const row:Placement = { id: 'row', x: 100, y: -100, width: 30, height: 200, side: 'right', leader: [] }
        const rows:LayoutPass = { kind: 'outside', place: (_items, _context, placed) => placed.length ? [] : [row] }
        const placeable:Placeable = { id: 'a', anchor: { x: 60, y: 0 }, width: 60, height: 14,
                                      freedom: { kind: 'outside', layout: 'columns', ...SPACING } }
        const placed = layoutAnnotations([placeable], { outline: SQUARE }, [rows, calloutPass])

        expect(placed.get('a')!.x).toBeGreaterThanOrEqual(130 + SPACING.gap - 1e-6)
    })
})

describe('callout pass: leaders and texts', () =>
{
    /** A label that stays on its anchor (line: false), as the viewer hands it over */
    const label = (id:string, x:number, y:number, width = 80, height = 14):Placeable => ({
        id, anchor: { x, y }, width, height, freedom: { kind: 'orbit', radius: 0, angle: 90, fixed: false, pad: 4 },
    })
    const callout = (id:string, x:number, y:number, width = 60, height = 14, side:CalloutSide = 'auto'):Placeable => ({
        id, anchor: { x, y }, width, height, freedom: { kind: 'outside', layout: 'radial', side, ...SPACING },
    })
    const through = (p:Placement, box:Placement) => crossesBox(p.leader[0]!, p.leader[1]!, box)

    it('swings a callout around its anchor when its leader would run through a label', () =>
    {
        // straight up from the anchor is where the text goes, and where the label is
        const alone = layoutAnnotations([callout('c', 0, -20)], { outline: SQUARE }).get('c')!
        const placed = layoutAnnotations([label('l', 0, -60), callout('c', 0, -20)], { outline: SQUARE })
        const [l, c] = [placed.get('l')!, placed.get('c')!]

        expect(through(alone, l)).toBe(true)
        expect(through(c, l)).toBe(false)
        expect(overlap(c, l)).toBe(false)
        expect(insideSquare(c)).toBe(false)
    })

    it('leaves a callout where it is when its leader is clear', () =>
    {
        const alone = layoutAnnotations([callout('c', 0, -20)], { outline: SQUARE }).get('c')!
        const placed = layoutAnnotations([label('l', 0, 60), callout('c', 0, -20)], { outline: SQUARE }).get('c')!
        expect(placed).toEqual(alone)
    })

    it('keeps a leader off the text of another callout', () =>
    {
        // too wide to go beside the model: both go below it, one under the other
        const bounds = { minX: -160, minY: -300, maxX: 160, maxY: 300 }
        const placed = layoutAnnotations([callout('a', 0, 60, 120, 30), callout('b', 10, 30, 200, 30)], { outline: SQUARE, bounds })
        const [a, b] = [placed.get('a')!, placed.get('b')!]

        expect(through(a, b) || through(b, a)).toBe(false)
        expect(overlap(a, b)).toBe(false)
    })

    it('keeps the side the script asks for while it swings', () =>
    {
        const placed = layoutAnnotations([label('l', 50, 0, 40), callout('c', 0, 0, 60, 14, 'right')], { outline: SQUARE })
        expect(placed.get('c')!.side).toBe('right')
    })

    it('moves nothing for a label that lies on the anchor itself', () =>
    {
        const alone = layoutAnnotations([callout('c', 50, 0)], { outline: SQUARE }).get('c')!
        const placed = layoutAnnotations([label('l', 50, 0, 40), callout('c', 50, 0)], { outline: SQUARE }).get('c')!
        expect(placed.leader).toEqual(alone.leader)
    })

    it('stays where it swung to between frames, and goes back once the label is gone', () =>
    {
        const memory:LayoutContext['memory'] = { sides: new Map(), hysteresis: 0 }
        const run = (items:Array<Placeable>) => layoutAnnotations(items, { outline: SQUARE, memory }).get('c')!
        const blocked = [label('l', 0, -60), callout('c', 0, -20)]

        const first = run(blocked)
        expect(run(blocked)).toEqual(first)
        expect(memory.swings!.get('c')).toBeGreaterThan(0)

        const alone = layoutAnnotations([callout('c', 0, -20)], { outline: SQUARE }).get('c')!
        run([callout('c', 0, -20)])
        expect(run([callout('c', 0, -20)])).toEqual(alone)
    })
})

describe('Callouts', () =>
{
    let modeler: Modeler
    let annotator: Annotator

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()

        annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
    })

    beforeEach(() =>
    {
        modeler.reset()
        annotator.reset()
    })

    it('shape.callout(text) creates one Callout annotation', () =>
    {
        const c = (modeler.box(10, 10, 10) as any).callout('Zinc gutter')

        expect(c).toBeInstanceOf(Callout)
        expect(annotator.getAnnotations().length).toBe(1)
        expect(Callout.isCallout(annotator.getAnnotations()[0])).toBe(true)
    })

    it('points at the surface of a solid, not at its middle', () =>
    {
        const box = modeler.box(10, 10, 10) as any
        const c = box.callout('side') as Callout
        const centre = box.bbox().center()
        const [mn, mx] = [box.bbox().min(), box.bbox().max()]
        const onSurface = ['x', 'y', 'z'].some(a =>
            Math.abs(c.position[a] - mn[a]) < 1e-6 || Math.abs(c.position[a] - mx[a]) < 1e-6)

        expect(onSurface).toBe(true)
        expect(c.position.distance(centre)).toBeGreaterThan(1)
        expect(c.resolvedTarget()).toBe('dot')
    })

    it('ends in an arrowhead on an edge', () =>
    {
        const edge = (modeler.box(10, 10, 10) as any).edges().first()
        const c = edge.callout('edge') as Callout
        expect(c.resolvedTarget()).toBe('arrow')
    })

    it('takes an explicit point with `at`', () =>
    {
        const c = (modeler.box(10, 10, 10) as any).callout('here', { at: [1, 2, 3] }) as Callout
        expect(c.position.toArray()).toEqual([1, 2, 3])
    })

    it('wraps its text after maxWidth characters', () =>
    {
        const c = (modeler.box(10, 10, 10) as any).callout('Zinc gutter on brackets every 600', { maxWidth: 12 }) as Callout
        expect(c.lines().length).toBeGreaterThan(1)
        c.lines().forEach(l => expect(l.length).toBeLessThanOrEqual(12))
    })

    it('serializes to CalloutData for the viewer', () =>
    {
        (modeler.box(10, 10, 10) as any).callout('Part A', { side: 'left', class: 'roof' })
        const d = annotator.getAnnotationsData()[0] as CalloutData

        expect(d.type).toBe('callout')
        expect(d.value).toBe('Part A')
        expect(d.position).toHaveLength(3)
        expect(d.target).toBe('dot')
        expect(d.side).toBe('left')
        expect(d.layout).toBe('radial')
        expect(d.class).toBe('roof')
    })

    it('annotator.callouts() sets the layout of the viewer and the page', () =>
    {
        annotator.callouts({ layout: 'columns' })
        expect(annotator.CALLOUT_VIEWER_LAYOUT).toBe('columns')
        expect(annotator.CALLOUT_LAYOUT).toBe('columns')
        annotator.callouts({ viewer: 'radial' })
        expect(annotator.CALLOUT_VIEWER_LAYOUT).toBe('radial')
        annotator.CALLOUT_LAYOUT = 'columns'
    })

    it('draws into a drawing beside the model, with its text and a leader', () =>
    {
        const box = modeler.box(100, 100, 100) as any
        box.callout('Top', { at: [0, 0, 50] })
        box.callout('Side', { at: [50, 0, 0] })

        const outline = [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }]
        const layer = annotationLayer(annotator.getAnnotations(), { unitsPerMm: 1, layout: { outline, calloutLayout: 'columns' } })

        expect(layer.elements).toHaveLength(2)
        const svg = layer.elements.join('')
        expect(svg).toContain('>Top<')
        expect(svg).toContain('>Side<')
        expect(svg).toContain('callout-leader')
        // the frame holds the texts, which are outside the model
        expect(layer.box!.maxX).toBeGreaterThan(50 + 8)
    })

    it('draws a hidden anchor dashed, with an open dot', () =>
    {
        const c = (modeler.box(10, 10, 10) as any).callout('behind') as Callout
        c.hidden = true
        const svg = c.toSVG({ unitsPerMm: 1 })
        expect(svg).toContain('stroke-dasharray')
        expect(svg).toContain('fill:white')
    })

    it('is carried into an isometry, and knows when the model hides its anchor', () =>
    {
        const box = modeler.box(100, 100, 100) as any
        box.callout('front', { at: [-50, 0, 0] })   // faces the default iso camera (-1,-1,1)
        box.callout('back', { at: [50, 0, 0] })     // behind the box from there

        const iso = box.iso()
        const projected = iso.annotations.filter((a:any) => Callout.isCallout(a)) as Array<Callout>
        const by = (v:string) => projected.find(c => c.value === v)!

        expect(projected).toHaveLength(2)
        expect(by('front').hidden).toBe(false)
        expect(by('back').hidden).toBe(true)
    })

    it('keeps clear of the rows of dimension lines on a page', () =>
    {
        const box = modeler.box(1000, 1000, 100) as any
        const dims = [
            annotator.dimensionLine([500, -500, 0], [500, 500, 0], { offset: 50, offsetVec: [1, 0, 0] }),
            annotator.dimensionLine([500, -500, 0], [500, 0, 0], { offset: 20, offsetVec: [1, 0, 0] }),
        ]
        const callout = box.callout('Side', { at: [400, 0, 0], side: 'right' }) as Callout

        const outline = [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 500 }, { x: -500, y: 500 }]
        const placed = annotationPlacements([...dims, callout], outline,
            { unitsPerMm: 10, dimSpacingMm: 7, calloutLayout: 'columns' })

        // two rows right of the drawing, 7mm (70 units) apart, the first 70 out
        const offsets = dims.map(d => placed.get(d)!.offset!)
        const lineX = dims.map((d, i) => d._atOffset(offsets[i], () => d._calculatePoint('start').x))
        expect(lineX.map(x => Math.round(x))).toEqual([640, 570])
        // the callout's column starts past the outer row and its value text, not at the drawing
        expect(placed.get(callout)!.x).toBeGreaterThan(640)
    })
})
