import { describe, it, expect } from 'vitest'

import { layoutAnnotations, overlaps } from '../../../src/annotator/layout'
import type { Placeable, Placement, XY } from '../../../src/annotator/layout'

/** A dimension's value in the viewer, on its line from start to end, in the middle of it */
const value = (id:string, start:XY, end:XY, width = 30, height = 12):Placeable => ({
    id, anchor: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, width, height,
    freedom: { kind: 'along', start, end, pad: 2 },
})

const middleOf = (p:Placement):XY => ({ x: p.x + p.width / 2, y: p.y + p.height / 2 })

/** How far a point is off the line through start and end */
const offLine = (p:XY, start:XY, end:XY) =>
{
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    return Math.abs((end.x - start.x) * (start.y - p.y) - (start.x - p.x) * (end.y - start.y)) / length
}

describe('value pass (viewer)', () =>
{
    it('leaves a value where its dimension puts it when nothing is in the way', () =>
    {
        const v = layoutAnnotations([value('a', { x: 0, y: 0 }, { x: 200, y: 0 })], { outline: [] }).get('a')!
        expect(middleOf(v)).toEqual({ x: 100, y: 0 })
        expect(v.leader).toEqual([])
    })

    it('slides the value of a crossing line along it, still on it, off the other', () =>
    {
        const across = [{ x: 100, y: -100 }, { x: 100, y: 100 }] as const   // crosses the long one at its middle
        const placed = layoutAnnotations([
            value('long', { x: 0, y: 0 }, { x: 200, y: 0 }),
            value('cross', across[0], across[1]),
        ], { outline: [] })
        const [long, cross] = [placed.get('long')!, placed.get('cross')!]

        expect(middleOf(long)).toEqual({ x: 100, y: 0 })                   // the longer line first: it stays
        expect(overlaps(long, cross)).toBe(false)
        expect(cross.leader).toEqual([])
        expect(offLine(middleOf(cross), across[0], across[1])).toBeCloseTo(0)
    })

    it('puts the value of a short line off it on a leader when sliding does not clear it', () =>
    {
        // two short lines side by side, both too short to slide their values apart
        const placed = layoutAnnotations([
            value('a', { x: 0, y: 0 }, { x: 20, y: 0 }),
            value('b', { x: 22, y: 0 }, { x: 40, y: 0 }),
        ], { outline: [] })
        const [a, b] = [placed.get('a')!, placed.get('b')!]

        expect(overlaps(a, b)).toBe(false)
        const moved = [a, b].filter(p => p.leader.length)
        expect(moved).toHaveLength(1)
        expect(moved[0]!.leader[1]).toEqual(middleOf(moved[0]!))
    })

    it('goes before the labels: a label turns off a value', () =>
    {
        const placed = layoutAnnotations([
            value('v', { x: -100, y: -30 }, { x: 100, y: -30 }),
            { id: 'l', anchor: { x: 0, y: 0 }, width: 20, height: 12, freedom: { kind: 'orbit', radius: 30, angle: 90, fixed: false, pad: 2 } },
        ], { outline: [] })
        expect(middleOf(placed.get('v')!)).toEqual({ x: 0, y: -30 })
        expect(overlaps(placed.get('l')!, placed.get('v')!)).toBe(false)
    })
})
