/**
 * A text area wraps where Outfit, the font of documents, ends a line: by the widths of its
 * characters, not by an average, so a narrow text is not broken early and a wide one not late.
 */
import { describe, expect, it } from 'vitest'

import { outfitTextWidthEm } from '../../../src/docs/outfitMetrics'
import { wrapTextToTspans } from '../../../src/docs/utils'

const lines = (svg: string) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map(m => m[1])

describe('text areas wrapped by the widths of Outfit', () =>
{
    it('knows narrow characters from wide ones, and bold from regular', () =>
    {
        expect(outfitTextWidthEm('iiii')).toBeLessThan(outfitTextWidthEm('MMMM') / 2)
        expect(outfitTextWidthEm('Foundations', true)).toBeGreaterThan(outfitTextWidthEm('Foundations'))
        expect(outfitTextWidthEm('ëé–')).toBeGreaterThan(0)
    })

    it('fits a line as wide as its text, and breaks one that is not', () =>
    {
        const size = 3.35 // mm, a 9.5pt heading
        const measure = (t: string) => outfitTextWidthEm(t, true) * size
        const text = 'Wall corner, horizontal'
        const width = measure(text)
        expect(lines(wrapTextToTspans(text, width + 0.1, measure, size * 1.2, '0'))).toEqual([text])
        expect(lines(wrapTextToTspans(text, width - 0.1, measure, size * 1.2, '0'))).toEqual(['Wall corner,', 'horizontal'])
    })

    it('still wraps by a width per character when given one', () =>
    {
        expect(lines(wrapTextToTspans('aa bb cc', 6, 1, 1, '0'))).toEqual(['aa bb', 'cc'])
    })
})
