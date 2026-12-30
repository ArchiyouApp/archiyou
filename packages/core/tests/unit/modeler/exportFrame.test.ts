/** Which plane a drawing is in. Held against comparing every shape with all others. */
import { describe, expect, it } from 'vitest'

import { detectExportFrame, planeTolerance } from '../../../src/modeler/utils'
import { random } from '../../fixtures/topology'

/** Something with a box from one point to another */
const shape = (min:Array<number>, max:Array<number>) => ({ bbox: () => ({ min: () => min, max: () => max }) })
const floor = (z:number) => shape([0, 0, z], [10, 5, z])
const wall = (y:number) => shape([0, y, 0], [10, y, 5])

describe('detectExportFrame()', () =>
{
    it('takes the plane that most shapes are in, a plan when two have as many', () =>
    {
        const at = (shapes:Array<any>, plane?:any) => { const frame = detectExportFrame(shapes, plane)!; return [frame.name, Math.abs(frame.offset)] }
        expect(at([floor(3), floor(7), floor(7), wall(2)])).toEqual(['XY', 7])
        expect(at([floor(3), wall(2), wall(2), wall(4)])).toEqual(['XZ', 2])
        expect(at([floor(3), wall(2)])).toEqual(['XY', 3])
        expect(at([floor(3), floor(3), wall(2)], 'xz')).toEqual(['XZ', 2])
        // the first of those with as many
        expect(at([floor(9), floor(1), floor(4)])).toEqual(['XY', 9])
        expect(detectExportFrame([shape([0, 0, 0], [1, 1, 1])], 'xy')!.offset).toBe(0)
    })

    it('finds the same as comparing all with all, for heights that are nearly the same', () =>
    {
        Array.from({ length: 200 }, (_, seed) =>
        {
            const next = random(seed + 1), size = 1e3, tol = planeTolerance([{ min: { x: 0, y: 0, z: 0 }, max: { x: size, y: size, z: 1 } }])
            const heights = Array.from({ length: 1 + Math.floor(next() * 40) }, () => Math.floor(next() * 3) / 4 + Math.floor(next() * 9) * tol / 2)
            const counts = heights.map(a => heights.filter(b => Math.abs(a - b) <= tol).length)
            const frame = detectExportFrame(heights.map(z => shape([0, 0, z], [size, size, z])), 'xy')!
            expect(counts[heights.indexOf(frame.offset)]).toBe(Math.max(...counts))
        })
    })
})
