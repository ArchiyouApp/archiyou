/** A metric's value in the reader's language (src/i18n/numbers.ts) */
import { describe, expect, it } from 'vitest'

import { formatLocaleNumber, formatMetricValue } from '../../../src/i18n/numbers'

describe('formatMetricValue: numbers in a language', () =>
{
    it('groups the thousands the way the language does', () =>
    {
        expect(formatMetricValue(1123120, 'nl')).toBe('1.123.120')
        expect(formatMetricValue(1123120, 'de')).toBe('1.123.120')
        expect(formatMetricValue(1123120, 'pt')).toBe('1.123.120')
        expect(formatMetricValue(1123120, 'en')).toBe('1,123,120')
        expect(formatMetricValue(1123120, 'en-US')).toBe('1,123,120')
        expect(formatMetricValue(1123120, 'ja')).toBe('1,123,120')
        expect(formatMetricValue(1123120, 'zh')).toBe('1,123,120')
        expect(formatMetricValue(1123120, 'hi')).toBe('11,23,120') // lakh and crore
    })

    // Their separator is a (narrow) no-break space or an apostrophe, which differs between
    // versions of the runtime's locale data: what matters is the groups
    it('groups with a space in French and Russian, an apostrophe in Swiss German', () =>
    {
        expect(formatMetricValue(1123120, 'fr')).toMatch(/^1[\s  ]123[\s  ]120$/)
        expect(formatMetricValue(1123120, 'ru')).toMatch(/^1[\s  ]123[\s  ]120$/)
        expect(formatMetricValue(1123120, 'de-CH')).toMatch(/^1['’]123['’]120$/)
    })

    it('leaves four digits ungrouped where the language does (Spanish)', () =>
    {
        expect(formatMetricValue(1500, 'es')).toBe('1500')
        expect(formatMetricValue(11500, 'es')).toBe('11.500')
        expect(formatMetricValue(1500, 'nl')).toBe('1.500')
    })

    it('writes the decimal sign of the language, and at most two decimals', () =>
    {
        expect(formatMetricValue(112320.5, 'nl')).toBe('112.320,5')
        expect(formatMetricValue(1234.567, 'nl')).toBe('1.234,57')
        expect(formatMetricValue(1234.567, 'en')).toBe('1,234.57')
        expect(formatMetricValue(1234.567, 'de')).toBe('1.234,57')
        expect(formatMetricValue(12.5, 'fr')).toBe('12,5')
        expect(formatMetricValue(42, 'nl')).toBe('42') // no decimals it does not have
    })

    it('keeps three significant digits under 1, so a small value is not 0', () =>
    {
        expect(formatMetricValue(0.0123456, 'nl')).toBe('0,0123')
        expect(formatMetricValue(0.0123456, 'en')).toBe('0.0123')
        expect(formatMetricValue(0.5, 'nl')).toBe('0,5')
        expect(formatMetricValue(-0.001234, 'en')).toBe('-0.00123')
    })

    it('writes negative numbers, zero and -0', () =>
    {
        expect(formatMetricValue(-1500.5, 'nl')).toBe('-1.500,5')
        expect(formatMetricValue(-1500.5, 'en')).toBe('-1,500.5')
        expect(formatMetricValue(0, 'nl')).toBe('0')
        expect(formatMetricValue(-0, 'nl')).toBe('0')
    })

    it('writes the digits of a language that has its own (Arabic in Egypt)', () =>
    {
        expect(formatMetricValue(1123120, 'ar-EG')).toBe('١٬١٢٣٬١٢٠')
    })

    it('writes NaN and Infinity as they are', () =>
    {
        expect(formatMetricValue(NaN, 'nl')).toBe('NaN')
        expect(formatMetricValue(Infinity, 'nl')).toBe('Infinity')
        expect(formatMetricValue(-Infinity, 'en')).toBe('-Infinity')
    })
})

describe('formatMetricValue: strings', () =>
{
    it('formats a string that is a bare whole number', () =>
    {
        expect(formatMetricValue('1123120', 'nl')).toBe('1.123.120')
        expect(formatMetricValue('1123120', 'en')).toBe('1,123,120')
        expect(formatMetricValue(' 1500 ', 'nl')).toBe('1.500')
        expect(formatMetricValue('-1500', 'de')).toBe('-1.500')
        expect(formatMetricValue('0', 'nl')).toBe('0')
    })

    // "1.500" is 1.5 to JavaScript and 1500 to a Dutch author; "12.50" has its two decimals on purpose
    it('leaves a string with decimals as it was written: which number it is, is not clear', () =>
    {
        ['1.500', '12.50', '112320.5', '0.25', '1,5'].forEach(text => expect(formatMetricValue(text, 'nl')).toBe(text))
    })

    it('leaves any other text as it was written', () =>
    {
        ['A4', '12-14', '007', '€ 100', '3 m', 'Ja', '', '1e6', '0x10', '.5', '5.', '+5', '1 500']
            .forEach(text => expect(formatMetricValue(text, 'nl')).toBe(text))
    })

    it('leaves a long digit string (a code, an id) as it is: a number would round it', () =>
    {
        expect(formatMetricValue('1234567890123456789', 'nl')).toBe('1234567890123456789')
        expect(formatMetricValue('123456789012345', 'nl')).toBe('123.456.789.012.345') // 15 digits still are a number
    })
})

describe('formatMetricValue: other values', () =>
{
    it('writes null and undefined as nothing', () =>
    {
        expect(formatMetricValue(null, 'nl')).toBe('')
        expect(formatMetricValue(undefined, 'nl')).toBe('')
    })

    it('writes a list value by value', () =>
    {
        expect(formatMetricValue([1500, '2500', 'A4'], 'nl')).toBe('1.500, 2.500, A4')
        expect(formatMetricValue([1500, 2500.25], 'en')).toBe('1,500, 2,500.25')
        expect(formatMetricValue([], 'nl')).toBe('')
    })

    it('writes booleans and objects as text', () =>
    {
        expect(formatMetricValue(true, 'nl')).toBe('true')
        expect(formatMetricValue({}, 'nl')).toBe('[object Object]')
    })
})

describe('formatMetricValue: the locale', () =>
{
    it('takes a language with or without a region', () =>
    {
        expect(formatMetricValue(1123120, 'nl-NL')).toBe('1.123.120')
        expect(formatMetricValue(1123120, 'nl-BE')).toBe('1.123.120')
        expect(formatMetricValue(1234.5, 'en-GB')).toBe('1,234.5')
    })

    it('writes the runtime\'s way for no locale, an unknown one or a malformed one, and never throws', () =>
    {
        const runtime = formatLocaleNumber(1123120.5)
        expect(runtime).toBe(new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(1123120.5))
        expect(formatMetricValue(1123120.5, null)).toBe(runtime)
        expect(formatMetricValue(1123120.5, '')).toBe(runtime)
        expect(formatMetricValue(1123120.5, 'not a locale!')).toBe(runtime)
        expect(formatMetricValue(1123120.5, 'xx')).toBe(runtime)
    })

    it('switches language between calls (a formatter per locale, not one for all)', () =>
    {
        expect(formatMetricValue(1500.5, 'nl')).toBe('1.500,5')
        expect(formatMetricValue(1500.5, 'en')).toBe('1,500.5')
        expect(formatMetricValue(1500.5, 'nl')).toBe('1.500,5')
    })
})
