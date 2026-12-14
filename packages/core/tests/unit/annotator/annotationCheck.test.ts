/** The check of a drawing's annotations, and what the layout does so that it finds nothing.
 *
 *  After the layout every annotation says what it draws (svgParts: texts, lines, leaders) and
 *  conflictsOf() finds what still lies on each other: a text on a text, a line or a leader
 *  through a text. A view warns about it once. Three things keep it from finding anything in
 *  an ordinary drawing:
 *   - a dimension drawn twice on the same spot with the same value is drawn once;
 *   - the value of a dimension inside the drawing moves along its line, past an end or beside
 *     it on a leader when a text or a line of another is in the way;
 *   - a part letter (a label without a leader) moves inside its part.
 *  Found by the timberwall elevations: the wall below is the same kind of drawing, small.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { annotationLayer, annotationPlacements } from '../../../src/annotator/annotationLayer'
import { conflictsOf, describeConflict, segmentsOfSVG } from '../../../src/annotator/layout'
import type { Drawn, Rect, XY } from '../../../src/annotator/layout'
import { View } from '../../../src/docs/View'
import type { ArchiyouModules } from '../../../src/types'

const text = (x:number, y:number, width = 20, height = 10):Rect => ({ x, y, width, height })
const drawn = (id:string, parts:Partial<Drawn>):Drawn => ({ id, name: id, texts: [], lines: [], leaders: [], ...parts })

describe('conflictsOf', () =>
{
    it('finds a text on a text once', () =>
    {
        const found = conflictsOf([drawn('a', { texts: [text(0, 0)] }), drawn('b', { texts: [text(10, 5)] })], 0)
        expect(found).toHaveLength(1)
        expect(found[0]!.kind).toBe('text')
        expect(describeConflict(found[0]!)).toBe('a on b')
    })

    it('lets texts touch within the tolerance', () =>
    {
        expect(conflictsOf([drawn('a', { texts: [text(0, 0)] }), drawn('b', { texts: [text(19.9, 0)] })], 0.2)).toEqual([])
        expect(conflictsOf([drawn('a', { texts: [text(0, 0)] }), drawn('b', { texts: [text(19, 0)] })], 0.2)).toHaveLength(1)
    })

    it('finds the line of one through the text of another, not through its own', () =>
    {
        const a = drawn('a', { texts: [text(40, -5)], lines: [[{ x: 0, y: 0 }, { x: 100, y: 0 }]] })   // its value on its line
        const b = drawn('b', { texts: [text(70, -5)] })
        const found = conflictsOf([a, b], 0)
        expect(found.map(c => [c.kind, c.a.id, c.b.id])).toEqual([['line', 'a', 'b']])
        expect(describeConflict(found[0]!)).toBe('the line of a through b')
    })

    it('finds a leader through a text', () =>
    {
        const a = drawn('a', { texts: [text(0, 0)], leaders: [[{ x: 50, y: -20 }, { x: 50, y: 40 }]] })
        const b = drawn('b', { texts: [text(40, 10)] })
        expect(conflictsOf([a, b], 0).map(c => describeConflict(c))).toEqual(['the leader of a through b'])
    })

    it('finds nothing in a drawing where nothing touches', () =>
    {
        const all = Array.from({ length: 50 }, (_, n) => drawn(`d${n}`, {
            texts: [text(n * 30, 0)], lines: [[{ x: n * 30, y: 20 }, { x: n * 30 + 20, y: 20 }]],
        }))
        expect(conflictsOf(all, 0)).toEqual([])
    })
})

describe('segmentsOfSVG: the lines of the drawing itself', () =>
{
    const p = (x:number, y:number) => ({ x, y })

    it('reads lines, polylines, rects and paths, and leaves the annotations out', () =>
    {
        const segments = segmentsOfSVG([
            '<path d="M0 0 L10 0 L10 10 Z" class="line visible"/>',
            '<line x1="0" y1="20" x2="5" y2="25"/>',
            '<polyline points="0,30 10,30 10,40"/>',
            '<g><rect x="50" y="50" width="10" height="5"/></g>',
            '<line class="annotation line leader" x1="0" y1="0" x2="99" y2="99"/>',
        ])
        expect(segments).toEqual([
            [p(0, 0), p(10, 0)], [p(10, 0), p(10, 10)], [p(10, 10), p(0, 0)],
            [p(0, 20), p(5, 25)],
            [p(0, 30), p(10, 30)], [p(10, 30), p(10, 40)],
            [p(50, 50), p(60, 50)], [p(60, 50), p(60, 55)], [p(60, 55), p(50, 55)], [p(50, 55), p(50, 50)],
        ])
    })

    it('follows relative, horizontal and vertical steps, and takes a curve by its ends', () =>
    {
        expect(segmentsOfSVG(['<path d="m10 10 l5 0 h5 v-10 H0 C1 1 2 2 3 3 a1 1 0 0 1 2 2"/>'])).toEqual([
            [p(10, 10), p(15, 10)], [p(15, 10), p(20, 10)], [p(20, 10), p(20, 0)], [p(20, 0), p(0, 0)],
            [p(0, 0), p(3, 3)], [p(3, 3), p(5, 5)],
        ])
    })
})

describe('the check on paper (mesh kernel)', () =>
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

    beforeEach(() => { modeler.reset(); annotator.reset() })

    /** A wall of 400 x 300 seen from the front, in the drawing's plane (y up); svg y is down */
    const OUTLINE:Array<XY> = [{ x: 0, y: -300 }, { x: 400, y: -300 }, { x: 400, y: 0 }, { x: 0, y: 0 }]
    const layer = (annotations:Array<any>) =>
        annotationLayer(annotations, { unitsPerMm: 1, layout: { outline: OUTLINE }, check: true })
    const dimension = (from:[number, number], to:[number, number]) =>
        annotator.dimensionLine([from[0], from[1], 0], [to[0], to[1], 0], { offset: 0 } as any)

    it('draws a dimension drawn twice on the same spot once', () =>
    {
        // as two levels of autoDim through the same studs measure the same gap
        const twins = [dimension([50, 100], [150, 100]), dimension([50, 100], [150, 100])]
        const other = dimension([200, 100], [300, 100])
        const drawn = layer([...twins, other])
        expect(drawn.elements).toHaveLength(2)
        expect(drawn.conflicts).toEqual([])
    })

    it('moves the value of a short dimension off a long one through its middle', () =>
    {
        // a short horizontal dimension, the long vertical one across it: a chain of the wall
        const long = dimension([100, 20], [100, 280])
        const short = dimension([90, 200], [110, 200])
        const before = layer([long]).conflicts
        expect(before).toEqual([])

        const drawn = layer([long, short])
        expect(drawn.conflicts).toEqual([])
        const placed = annotationPlacements([long, short], OUTLINE, { unitsPerMm: 1 }).get(short)
        // slid along its own line, still on it, its text clear of the long one at x 100
        expect(placed!.leader).toEqual([])
        expect(placed!.at!.y).toBeCloseTo(-200)
        const value = placed!.drawn!.texts[0]!
        expect(value.x > 100 || value.x + value.width < 100).toBe(true)
        expect(value.x).toBeGreaterThanOrEqual(90)
        expect(value.x + value.width).toBeLessThanOrEqual(110)
        // and its box is there too, for the labels and callouts placed after it
        expect({ x: placed!.x, y: placed!.y, width: placed!.width, height: placed!.height }).toEqual(value)
    })

    it('puts the value off its line on a leader when the line is too short to slide it', () =>
    {
        // the same, drawn smaller on the page: its value no longer fits beside the long line
        const long = dimension([100, 20], [100, 280])
        const short = dimension([96, 200], [104, 200])
        const draw = { unitsPerMm: 1 }
        expect(annotationLayer([long, short], { ...draw, layout: { outline: OUTLINE }, check: true }).conflicts).toEqual([])
        const placed = annotationPlacements([long, short], OUTLINE, draw).get(short)!
        // past an end or beside it, on a leader from its line
        expect(placed.leader).toHaveLength(2)
        expect(placed.leader[0]!.y).toBeCloseTo(-200)
        expect(placed.leader[0]!.x).toBeGreaterThanOrEqual(96)
        expect(placed.leader[0]!.x).toBeLessThanOrEqual(104)
    })

    it('keeps the value of a dimension in the drawing where it is when nothing is in the way', () =>
    {
        const alone = dimension([50, 100], [250, 100])
        const placed = annotationPlacements([alone], OUTLINE, { unitsPerMm: 1 }).get(alone)
        expect(placed?.leader ?? []).toEqual([])
        expect(placed?.at).toBeUndefined()
    })

    it('keeps the value of a dimension off a line of the drawing across it, not off one along it', () =>
    {
        const value = (drawing:Array<[XY, XY]>) =>
        {
            const d = dimension([50, 100], [250, 100])
            const layer = annotationLayer([d], { unitsPerMm: 1, layout: { outline: OUTLINE, drawing }, check: true })
            expect(layer.conflicts).toEqual([])
            return layer.elements.join('').match(/<text[^>]*\sx="([-\d.]+)"/)![1]
        }
        const home = Number(value([]))
        expect(home).toBeCloseTo(150)
        // a stud edge across the middle of its line: the value slides off it, still on its line
        const across = Number(value([[{ x: 150, y: -300 }, { x: 150, y: 0 }]]))
        expect(Math.abs(across - 150)).toBeGreaterThan(2)
        // the edge it measures, under its line: covered wherever it is, so it stays
        expect(Number(value([[{ x: 0, y: -100 }, { x: 400, y: -100 }]]))).toBeCloseTo(150)
        annotator.reset()
    })

    it('puts a value right beside its line, without a leader, off the other edge of a part it runs on', () =>
    {
        // a sill under the line of a dimension, its other edge a little lower: the value hides
        // it on the line, wherever along it, and steps off it beside its line
        const d = dimension([50, 100], [250, 100])
        const sill:Array<[XY, XY]> = [[{ x: 50, y: -100 }, { x: 250, y: -100 }], [{ x: 50, y: -99 }, { x: 250, y: -99 }]]
        const layer = annotationLayer([d], { unitsPerMm: 1, layout: { outline: OUTLINE, drawing: sill }, check: true })
        expect(layer.conflicts).toEqual([])
        const placed = annotationPlacements([d], OUTLINE, { unitsPerMm: 1 }, sill).get(d)!
        expect(placed.leader).toEqual([])
        expect(placed.at!.x).toBeCloseTo(150)
        expect(placed.at!.y).toBeLessThan(-100)          // above it, clear of the sill
        const text = placed.drawn!.texts[0]!
        expect(text.y + text.height).toBeLessThanOrEqual(-100)
        annotator.reset()
    })

    it('moves a part letter inside its part off a dimension line', () =>
    {
        // a stud of 40 x 300 with its letter in the middle, and a dimension line through there
        const stud = modeler.rect(40, 300).moveTo(120, 150, 0) as any
        stud.label('E', { labelOnly: true, circle: true })
        const letter = annotator.getAnnotations().find((a:any) => a.value === 'E')!
        const across = dimension([20, 150], [220, 150])

        const drawn = layer([across, letter])
        expect(drawn.conflicts).toEqual([])
        const placed = annotationPlacements([across, letter], OUTLINE, { unitsPerMm: 1 }).get(letter)!
        const middle = { x: placed.x + placed.width / 2, y: placed.y + placed.height / 2 }
        // still on the stud, only further up or down it
        expect(middle.x).toBeCloseTo(120)
        expect(middle.y).not.toBeCloseTo(-150)
        expect(middle.y - placed.height / 2).toBeGreaterThanOrEqual(-300)
        expect(middle.y + placed.height / 2).toBeLessThanOrEqual(0)
    })

    it('reports what it cannot clear', () =>
    {
        // two letters on one small part: there is no room for both
        const tiny = modeler.rect(12, 12).moveTo(100, 100, 0) as any
        tiny.label('A', { labelOnly: true, circle: true })
        tiny.label('B', { labelOnly: true, circle: true })
        const found = layer(annotator.getAnnotations()).conflicts!
        expect(found).toHaveLength(1)
        expect(describeConflict(found[0]!)).toMatch(/^label "[AB]" on label "[AB]"$/)
    })
})

describe('a view warns about what still lies on each other', () =>
{
    it('once, naming at most eight', () =>
    {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const view = Object.assign(Object.create(View.prototype), { name: 'front', _warnedConflicts: new Set() }) as View
        const conflicts = Array.from({ length: 10 }, (_, n) =>
            ({ kind: 'text' as const, a: drawn(`a${n}`, {}), b: drawn(`b${n}`, {}) }))
        view._warnConflicts(conflicts)
        view._warnConflicts(conflicts)
        view._warnConflicts([])
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0]![0]).toContain('View "front": 10 annotations still lie on each other')
        expect(warn.mock.calls[0]![0]).toContain('a7 on b7, and 2 more')
        warn.mockRestore()
    })
})
