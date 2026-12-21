import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { Label } from '../../../src/annotator/AnnotatorLabel'
import { layoutAnnotations, labelPass, outwardAngle, overlaps } from '../../../src/annotator/layout'
import type { Placeable, Placement } from '../../../src/annotator/layout'
import { annotationPlacements } from '../../../src/annotator/annotationLayer'
import type { ArchiyouModules } from '../../../src/types'

/** A square model of 200 around the origin, in a y-down space */
const SQUARE = [{ x: -100, y: -100 }, { x: 100, y: -100 }, { x: 100, y: 100 }, { x: -100, y: 100 }]

const label = (id:string, x:number, y:number, angle:number|'outward' = 'outward', radius = 30, fixed = false):Placeable => ({
    id, anchor: { x, y }, width: 20, height: 10,
    freedom: { kind: 'orbit', radius, angle, fixed, pad: 2 },
})

/** The angle a placed label's leader points in, degrees with 90 up */
const angleOf = (p:Placement) =>
{
    const [from, to] = p.leader
    return Math.atan2(from!.y - to!.y, to!.x - from!.x) * 180 / Math.PI
}

describe('label pass', () =>
{
    it('points a label the way it wants when nothing is in the way', () =>
    {
        const placed = layoutAnnotations([label('up', 80, 0, 90), label('left', 0, 0, 180)], { outline: SQUARE })
        expect(angleOf(placed.get('up')!)).toBeCloseTo(90)
        expect(angleOf(placed.get('left')!)).toBeCloseTo(180)
    })

    it('hangs an outward label away from the middle of the drawing', () =>
    {
        const placed = layoutAnnotations([label('right', 80, 0), label('top', 0, -80), label('mid', 0, 0)], { outline: SQUARE })
        expect(angleOf(placed.get('right')!)).toBeCloseTo(0)
        expect(angleOf(placed.get('top')!)).toBeCloseTo(90)
        expect(angleOf(placed.get('mid')!)).toBeCloseTo(90)      // the middle itself: straight up
        expect(outwardAngle({ x: -1, y: 1 }, { x: 0, y: 0 })).toBeCloseTo(-135)
    })

    it('turns a label as little as it can to keep its text off the others', () =>
    {
        // two anchors close together on the same side want the same spot
        const placed = layoutAnnotations([label('a', 80, 0), label('b', 80, 4)], { outline: SQUARE })
        const [a, b] = [placed.get('a')!, placed.get('b')!]
        expect(overlaps(a, b)).toBe(false)
        expect(angleOf(a)).toBeCloseTo(0)
        expect(Math.abs(angleOf(b))).toBeLessThan(90)            // still out of the model, just turned
    })

    it('keeps a label\'s own angle, and the labels that can turn keep off it', () =>
    {
        const placed = layoutAnnotations([label('free', 80, 0), label('fixed', 80, 4, 0, 30, true)], { outline: SQUARE })
        expect(angleOf(placed.get('fixed')!)).toBeCloseTo(0)
        expect(overlaps(placed.get('free')!, placed.get('fixed')!)).toBe(false)
    })

    it('leaves a label without a leader on its anchor, in the way of the ones that turn', () =>
    {
        const placed = layoutAnnotations([label('free', 50, 0), label('on', 80, 0, 'outward', 0)], { outline: SQUARE })
        const on = placed.get('on')!
        expect(on.leader).toEqual([])
        expect(on.x + on.width / 2).toBeCloseTo(80)
        expect(overlaps(placed.get('free')!, on)).toBe(false)
    })

    it('keeps clear of what an earlier pass placed', () =>
    {
        const wall:Placement = { id: 'row', x: 100, y: -20, width: 40, height: 40, leader: [] }
        const [placed] = labelPass.place([label('a', 80, 0)], { outline: SQUARE }, [wall])
        expect(overlaps(placed!, wall)).toBe(false)
    })

    it('keeps its text off the lines of the drawing, on paper', () =>
    {
        // a line straight up through the spot it wants: it turns off it
        const drawing:Array<[any, any]> = [[{ x: 80, y: -60 }, { x: 80, y: -10 }]]
        const placed = layoutAnnotations([label('a', 80, 0, 90)], { outline: SQUARE, drawing })
        expect(Math.abs(angleOf(placed.get('a')!) - 90)).toBeGreaterThan(0)
        expect(placed.get('a')!.leader[1]!.x).not.toBeCloseTo(80)
    })

    it('keeps its leader off the text of a label placed before it', () =>
    {
        // a label just above, clear of where the second one's text wants to go, but its leader would run up through it
        const placed = layoutAnnotations([label('a', 80, -15, 0, 0), label('b', 80, 0, 90)], { outline: SQUARE })
        const [from, to] = placed.get('b')!.leader
        const a = placed.get('a')!
        const crosses = [0, 0.25, 0.5, 0.75, 1].some(t =>
        {
            const x = from!.x + (to!.x - from!.x) * t, y = from!.y + (to!.y - from!.y) * t
            return x > a.x && x < a.x + a.width && y > a.y && y < a.y + a.height
        })
        expect(crosses).toBe(false)
    })

    it('takes a longer leader where nothing at its own length is clear', () =>
    {
        // a ring of lines all round it at its leader's length, and nothing further out
        const ring = Array.from({ length: 24 }, (_, k) => k * Math.PI / 12)
            .map(t => [{ x: 30 * Math.cos(t), y: 30 * Math.sin(t) }, { x: 30 * Math.cos(t + Math.PI / 12), y: 30 * Math.sin(t + Math.PI / 12) }] as [any, any])
        const spokes = Array.from({ length: 24 }, (_, k) => k * Math.PI / 12)
            .map(t => [{ x: 22 * Math.cos(t), y: 22 * Math.sin(t) }, { x: 38 * Math.cos(t), y: 38 * Math.sin(t) }] as [any, any])
        const placed = layoutAnnotations([label('a', 0, 0, 90)], { outline: SQUARE, drawing: [...ring, ...spokes] })
        const [from, to] = placed.get('a')!.leader
        expect(Math.hypot(to!.x - from!.x, to!.y - from!.y)).toBeCloseTo(45)
    })

    it('keeps its text inside the bounds', () =>
    {
        const bounds = { minX: -150, minY: -150, maxX: 105, maxY: 150 }
        const placed = layoutAnnotations([label('a', 80, 0)], { outline: SQUARE, bounds })
        const a = placed.get('a')!
        expect(a.x + a.width).toBeLessThanOrEqual(105)
    })
})

/** The viewer lays out its overlays every frame: dimension values where their lines put them,
 *  labels turning clear of them, callouts around it all (model-viewer _updateAnnotationOverlays) */
describe('Layout in the viewer', () =>
{
    const value = (id:string, x:number, y:number):Placeable => label(id, x, y, 90, 0)
    const callout = (id:string, x:number, y:number):Placeable => ({
        id, anchor: { x, y }, width: 60, height: 14,
        freedom: { kind: 'outside', layout: 'radial', gap: 20, pad: 4, shoulder: 8 },
    })
    const memory = () => ({ sides: new Map(), hysteresis: 0, turns: new Map<string, number>() })

    it('turns a label off a dimension value, which stays on its line', () =>
    {
        // the label wants straight up, where the value of a dimension line is
        const placed = layoutAnnotations([value('dim', 0, -30), label('l', 0, 0, 90)], { outline: [] })
        expect(placed.get('dim')!.leader).toEqual([])
        expect(placed.get('dim')!.x + 10).toBeCloseTo(0)
        expect(overlaps(placed.get('l')!, placed.get('dim')!)).toBe(false)
        expect(angleOf(placed.get('l')!)).not.toBeCloseTo(90)
    })

    it('stays turned the way it was when the other way fits as well, and turns back once it can', () =>
    {
        const blocked = [value('dim', 30, 0), label('l', 0, 0, 0)]
        const turns = memory()

        // as far up as down fits as well: the first frame takes up
        const up = angleOf(layoutAnnotations(blocked, { outline: [], memory: turns }).get('l')!)
        const turned = turns.turns.get('l')!
        expect(up).toBeGreaterThan(0)
        expect(up).toBeCloseTo(turned * 15)

        // remembered down, it stays down
        turns.turns.set('l', -turned)
        expect(angleOf(layoutAnnotations(blocked, { outline: [], memory: turns }).get('l')!)).toBeCloseTo(-up)

        // nothing in the way any more: back where it wants to be
        expect(angleOf(layoutAnnotations([label('l', 0, 0, 0)], { outline: [], memory: turns }).get('l')!)).toBeCloseTo(0)
        expect(turns.turns.get('l')).toBe(0)
    })

    it('keeps a label off what a callout points at', () =>
    {
        // the label wants straight up, where the callout's anchor is
        const placed = layoutAnnotations([label('l', 0, 0, 90), callout('c', 0, -30)], { outline: SQUARE })
        const l = placed.get('l')!
        expect(0 >= l.x && 0 <= l.x + l.width && -30 >= l.y && -30 <= l.y + l.height).toBe(false)
    })

    it('keeps the callouts clear of the labels and values', () =>
    {
        const placed = layoutAnnotations([
            value('dim', 0, 110), label('l', 100, 0, 0, 40), callout('c', 100, 0),
        ], { outline: SQUARE })
        expect(overlaps(placed.get('c')!, placed.get('l')!)).toBe(false)
        expect(overlaps(placed.get('c')!, placed.get('dim')!)).toBe(false)
    })
})

describe('Labels in a drawing', () =>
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

    const make = (x:number, y:number, text:string, options:any = {}) =>
    {
        return annotator.label([x, y, 0], text, { labelOnly: false, ...options }) as Label
    }

    it('takes its anchor as [x, y, z], and so does a callout', () =>
    {
        expect(make(10, 20, 'A').position.toArray()).toEqual([10, 20, 0])
        expect(annotator.callout([0, 0, 1000], 'Ridge').position.toArray()).toEqual([0, 0, 1000])
    })

    it('hands the viewer only an angle the script asked for, so the viewer may turn the rest', () =>
    {
        expect(make(0, 0, 'free').toData().angle).toBeUndefined()
        expect(make(0, 0, 'set', { angle: 45 }).toData().angle).toBe(45)
    })

    it('leaves the angle to the layout unless the script names one', () =>
    {
        expect(make(0, 0, 'A')._angleAuto).toBe(true)
        expect(make(0, 0, 'A', { angle: 30 })._angleAuto).toBe(false)
        expect(make(0, 0, 'A').toPlaceable({ unitsPerMm: 1 })!.freedom).toMatchObject({ kind: 'orbit', angle: 90, fixed: false })
        expect(make(0, 0, 'A', { angle: 30 }).toPlaceable({ unitsPerMm: 1 })!.freedom).toMatchObject({ angle: 30, fixed: true })
    })

    it('takes an angle that may turn as where it would rather be', () =>
    {
        const a = make(0, 0, 'A', { angle: -90, turn: true })
        expect(a.toPlaceable({ unitsPerMm: 1 })!.freedom).toMatchObject({ kind: 'orbit', angle: -90, fixed: false })
    })

    it('draws its text where the layout put it', () =>
    {
        // y up in the model: an anchor at the right edge of the drawing hangs a manual's label right
        const a = make(80, 0, 'A')
        a._outward = true
        const placed = annotationPlacements([a], SQUARE, { unitsPerMm: 1 })
        const at = placed.get(a)!.leader[1]!
        expect(at.x).toBeCloseTo(80 + annotator.LABEL_LEADER_LENGTH_MM)
        expect(at.y).toBeCloseTo(0)

        const svg = a.toSVG({ unitsPerMm: 1, placement: placed.get(a) })
        expect(svg).toContain(`x2="${+at.x.toFixed(4)}"`)
    })

    it('turns the labels of parts side by side apart', () =>
    {
        const labels = [make(-1, 0, 'A'), make(1, 0, 'B'), make(0, 1, 'C')]
        const placed = annotationPlacements(labels, SQUARE, { unitsPerMm: 1 })
        const boxes = labels.map(l => placed.get(l)!)
        boxes.forEach((p, i) => boxes.slice(i + 1).forEach(q => expect(overlaps(p, q)).toBe(false)))
    })
})

describe('layoutAnnotations — a callout with no room beside the model', () =>
{
    it('goes above or below the model rather than back over it', () =>
    {
        // the model from x 0 to 400, the view only 450 wide: a 200 wide text right of it does not fit
        const outline = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }]
        // side 'auto', as the viewer passes it
        const wide = (id:string, x:number, y:number):Placeable => ({
            id, anchor: { x, y }, width: 200, height: 30,
            freedom: { kind: 'outside', layout: 'radial', side: 'auto', gap: 20, pad: 4, shoulder: 8 },
        } as Placeable)
        const placed = layoutAnnotations([wide('high', 380, 60), wide('low', 380, 260)],
            { outline, bounds: { minX: 0, minY: -400, maxX: 450, maxY: 700 } })
        const high = placed.get('high')!, low = placed.get('low')!
        expect(high.y + high.height).toBeLessThanOrEqual(0)
        expect(low.y).toBeGreaterThanOrEqual(300)
    })

    it('stacks the texts above and below the model, never back into it', () =>
    {
        const outline = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }]
        const wide = (id:string, y:number):Placeable => ({
            id, anchor: { x: 380, y }, width: 200, height: 30,
            freedom: { kind: 'outside', layout: 'radial', side: 'auto', gap: 20, pad: 4, shoulder: 8 },
        } as Placeable)
        const placed = layoutAnnotations([wide('a', 200), wide('b', 230), wide('c', 260)],
            { outline, bounds: { minX: 0, minY: -400, maxX: 450, maxY: 900 } })
        const all = ['a', 'b', 'c'].map(id => placed.get(id)!)
        all.forEach(p => expect(p.y >= 300 || p.y + p.height <= 0).toBe(true))
        all.forEach((p, i) => all.slice(i + 1).forEach(q => expect(overlaps(p, q)).toBe(false)))
        // shared out: not all three on one side
        expect(all.some(p => p.y >= 300) && all.some(p => p.y + p.height <= 0)).toBe(true)
    })

    it('clears a sloping outline over the whole width of the text', () =>
    {
        // the bottom slopes from y 300 at the left to 200 at the right; the anchor low on the high side
        const outline = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 200 }, { x: 0, y: 300 }]
        const placed = layoutAnnotations([{
            id: 'c', anchor: { x: 380, y: 180 }, width: 200, height: 30,
            freedom: { kind: 'outside', layout: 'radial', side: 'auto', gap: 20, pad: 4, shoulder: 8 },
        } as Placeable], { outline, bounds: { minX: 0, minY: -400, maxX: 450, maxY: 900 } })
        const c = placed.get('c')!
        // its left end is at x 280, where the outline comes down to y 230
        expect(c.y).toBeGreaterThanOrEqual(230)
    })

    it('stays beside the model when it fits there', () =>
    {
        const outline = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }]
        const placed = layoutAnnotations([{
            id: 'c', anchor: { x: 380, y: 150 }, width: 200, height: 30,
            freedom: { kind: 'outside', layout: 'radial', gap: 20, pad: 4, shoulder: 8 },
        } as Placeable], { outline, bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 700 } })
        expect(placed.get('c')!.x).toBeGreaterThanOrEqual(400)
    })
})

