/**
 * A text area wraps where Outfit, the font of documents, ends a line: by the widths of its
 * characters, not by an average, so a narrow text is not broken early and a wide one not late.
 */
import { describe, expect, it } from 'vitest'

import { outfitTextWidthEm } from '../../../src/docs/outfitMetrics'
import { wrapTextLines, wrapTextToTspans } from '../../../src/docs/utils'
import { TextArea, TEXTAREA_MIN_FIT } from '../../../src/docs/TextArea'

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

    it('breaks Chinese and Japanese between characters, not before closing punctuation', () =>
    {
        const measure = (t: string) => outfitTextWidthEm(t) // 1 mm a character, a full em each
        expect(outfitTextWidthEm('家')).toBe(1)
        expect(wrapTextLines('你的生态家园', 4, measure)).toEqual(['你的生态', '家园'])
        // the full stop stays with the character before it, the opening bracket with the one after
        expect(wrapTextLines('一緒に作る。「家」', 3, measure)).toEqual(['一緒に', '作る。', '「家」'])
        // Latin words among them stay whole
        expect(wrapTextLines('URBUILD の家', 5, (t) => [...t].length)).toEqual(['URBUILD', 'の家'])
    })

    it('breaks a word wider than its line only when asked', () =>
    {
        const measure = (t: string) => [...t].length
        expect(wrapTextLines('Fundamentkonstruktion ok', 10, measure)).toEqual(['Fundamentkonstruktion', 'ok'])
        expect(wrapTextLines('Fundamentkonstruktion ok', 10, measure, true)).toEqual(['Fundamentk', 'onstruktio', 'n ok'])
    })

    it('keeps empty lines between paragraphs', () =>
    {
        expect(wrapTextLines('a\n\nb', 10, (t) => t.length)).toEqual(['a', '', 'b'])
    })
})

describe('text areas fitted to their box', () =>
{
    const size = 10 // mm
    const width = (t: string, bold = false) => outfitTextWidthEm(t, bold) * size

    it('leaves a text that fits as it is', () =>
    {
        const fitted = new TextArea('Your eco home', { size: '10mm' })._fitText('Your eco home', size, width('Your eco home') + 1, size * 1.2)
        expect(fitted.fontSizeMm).toBe(size)
        expect(fitted.lines).toEqual(['Your eco home'])
    })

    it('sets a text smaller until it fits, words whole', () =>
    {
        const text = 'TU HOGAR ECOLÓGICO'
        const fitted = new TextArea(text, {})._fitText(text, size, width(text) * 0.8, size * 1.2)
        expect(fitted.lines).toEqual([text])
        expect(fitted.fontSizeMm).toBeLessThanOrEqual(size * 0.8)
        expect(fitted.fontSizeMm).toBeGreaterThan(size * 0.75)
    })

    it('takes more lines when the box is high enough', () =>
    {
        const text = 'small works, large ones too'
        const fitted = new TextArea(text, {})._fitText(text, size, width('large ones too') + 1, size * 3)
        expect(fitted.fontSizeMm).toBe(size)
        expect(fitted.lines.length).toBe(2)
    })

    it('breaks words last, and no smaller than its least size', () =>
    {
        const text = 'Fundamentkonstruktion'
        const narrow = new TextArea(text, {})._fitText(text, size, width(text) * 0.3, size * 10)
        expect(narrow.lines.length).toBeGreaterThan(1)
        const tiny = new TextArea(text, {})._fitText(text, size, 1, 1)
        expect(tiny.fontSizeMm).toBeCloseTo(size * TEXTAREA_MIN_FIT)
    })

    it('does not fit a text with fit: false', () =>
    {
        const text = 'TU HOGAR ECOLÓGICO'
        expect(new TextArea(text, { fit: false })._fitText(text, size, 10, 10).fontSizeMm).toBe(size)
    })
})
