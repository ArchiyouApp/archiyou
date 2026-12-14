/** A part in many sizes (insulation between uneven studs, studs under a gable) is one line of the
 *  part list: one letter, its sizes listed (with a count where more pieces have one), the pieces counted. */
import { describe, it, expect } from 'vitest'
import { collapseSingles, sizesText, type ListPart } from '../../../../src/make/parts/collapse'

const part = (name: string, size: number[], pieces = 1, product = 'woodfiber-flex-240'): ListPart =>
    ({ keys: {}, product, size, names: Array(pieces).fill(name), shapes: Array.from({ length: pieces }, () => ({})) })

describe('a part list collapses', () =>
{
    it('a part in more than 4 sizes, all of it into one line where the first was', () =>
    {
        const studs = part('stud', [38, 235, 2586], 6, 'sls-38x235')
        const insulation = [300, 400, 500, 543, 562].map(w => part('insulation', [235, w, 2586]))
        const out = collapseSingles([studs, ...insulation, part('lining', [12, 2700, 3000], 1, 'plasterboard')], p => p.names[0]!)
        expect(out.map(p => [p.names[0], p.shapes.length])).toEqual([['stud', 6], ['insulation', 5], ['lining', 1]])
        expect(out[1]!.sizes).toHaveLength(5)
        expect(sizesText(out[1]!.sizes!)).toBe('235×300×2586, 235×400×2586, 235×500×2586, 235×543×2586, 235×562×2586')
        expect(sizesText(out[1]!.sizes!, 2)).toBe('235×300×2586, 235×400×2586, …')
    })

    it('a size of more pieces on that line too, with its count', () =>
    {
        // five sizes, one of them of two pieces (the studs under a gable): one line of six pieces
        const gable = [part('stud', [38, 235, 2104], 2), ...[2509, 2564, 2985, 3040].map(l => part('stud', [38, 235, l]))]
        const out = collapseSingles(gable, p => p.names[0]!)
        expect(out.map(p => p.shapes.length)).toEqual([6])
        expect(sizesText(out[0]!.sizes!)).toBe('2× 38×235×2104, 38×235×2509, 38×235×2564, 38×235×2985, 38×235×3040')
    })

    it('not 4 or fewer, nor when told not to', () =>
    {
        const four = [300, 400, 500, 543].map(w => part('insulation', [235, w, 2586], 2))
        expect(collapseSingles(four, p => p.names[0]!)).toHaveLength(4)
        const single = [300, 400, 500, 543, 562].map(w => part('insulation', [235, w, 2586]))
        expect(collapseSingles(single, p => p.names[0]!, false)).toHaveLength(5)
        expect(collapseSingles(single, p => p.names[0]!, 2)).toHaveLength(1)
    })
})
