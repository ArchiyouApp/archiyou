/**
 * i18n/output.ts — what a run shows, in the user's language.
 *
 * The locale is the user's: the configurator visitor's language, the editor user's, or a
 * `locale` in a server-side request (RunnerScriptExecutionRequest.locale). A script never sets
 * it. It decides the language of the words make and the documents show, and the number format
 * of their tables; never the currency (that is the prices') and never a name a script or a
 * formula reads (column names, ids and values stay as they are; a header shows its label).
 *
 * Where a word comes from, the first that has it:
 *   1. the script's own translations, made when it was published (published.translations):
 *      a document's text by its container (`doc.<document>.<page>.<container>.<text|title|caption>`,
 *      used while the text is still the one published: published.texts), a table's text cell
 *      or a group name by its text (`text.<the text>`); numbers in them are {0} {1} ...;
 *   2. the make database's tab `translation`, rows of a display kind (word, product_type,
 *      product_short, material_name, operation_name) with a column per language ('english', 'dutch', ...);
 *   3. the text as written.
 * Without a locale (a CLI run, a request without one) everything shows as written.
 */

import { baseLocale } from './locales'

/** The kinds of the `translation` tab that are shown, not ids (its other rows rename the
 *  Dutch ids of before 2026-12, see make/db/vocabulary.ts) */
export const DISPLAY_KINDS = ['word', 'product_type', 'product_short', 'material_name', 'operation_name'] as const
export type DisplayKind = typeof DISPLAY_KINDS[number]

/** The column of the `translation` tab per language: its English name, or the code itself */
const LANGUAGE_COLUMNS: Record<string, string> = {
    en: 'english', nl: 'dutch', de: 'german', fr: 'french', es: 'spanish', it: 'italian', pt: 'portuguese',
    pl: 'polish', da: 'danish', sv: 'swedish', no: 'norwegian', fi: 'finnish', zh: 'chinese', ja: 'japanese',
    hi: 'hindi', ar: 'arabic', ru: 'russian', tr: 'turkish',
}

/** The region a language's numbers are written in when the locale names none */
const NUMBER_REGIONS: Record<string, string> = {
    nl: 'nl-NL', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pt: 'pt-PT', pl: 'pl-PL', da: 'da-DK',
    sv: 'sv-SE', no: 'nb-NO', fi: 'fi-FI', en: 'en-US', zh: 'zh-CN', ja: 'ja-JP', hi: 'hi-IN', ar: 'ar',
    ru: 'ru-RU', tr: 'tr-TR',
}

/** A number in a text, as it is written: 5000, 6,050, 1.000,50. A minus stays text: in a date
 *  (7-12-2026) or a range (5-10) it is not a sign */
const NUMBER = /\d+(?:[.,]\d+)*/g

/** A text with its numbers as {0} {1} ..., so 'URHOUSE 5000x6050' and 'URHOUSE 4000x5000' are
 *  one text: how the texts are published (published.texts) and translated */
export function textPattern(text: string): { pattern: string, numbers: Array<string> }
{
    const numbers: Array<string> = []
    const pattern = text.trim().replace(NUMBER, (n) => `{${numbers.push(n) - 1}}`)
    return { pattern, numbers }
}

/** The key of a script's own text that goes by what it says (a table's text cell, a group name) */
export function textKey(text: string): { key: string, numbers: Array<string> }
{
    const { pattern, numbers } = textPattern(text)
    return { key: `text.${pattern}`, numbers }
}

/** A translated pattern with the numbers of the text put back in */
function fill(pattern: string, numbers: Array<string>): string
{
    return pattern.replace(/\{(\d+)\}/g, (m, i) => numbers[Number(i)] ?? m)
}

export class OutputTranslator
{
    private readonly _language: string | null
    private readonly _numberLocale: string | undefined
    private readonly _script: Record<string, string>
    private readonly _sources: Record<string, string>
    private _makeDb: Map<string, string> | null = null
    private _makeDbSource: unknown = null

    /** @param locale - the user's ('nl', 'nl-BE'); null or '' for none
     *  @param script - the script's own translations for that locale (published.translations)
     *  @param sources - what they were made from: the published texts by key (published.texts) */
    constructor(locale?: string | null, script: Record<string, string> = {}, sources: Record<string, string> = {})
    {
        const language = baseLocale(locale ?? '') || null
        this._language = language
        const region = (locale ?? '').includes('-') ? locale! : (language ? NUMBER_REGIONS[language] : undefined)
        this._numberLocale = language ? region : undefined
        this._script = script ?? {}
        this._sources = sources ?? {}
    }

    /** No locale: everything as written */
    static none(): OutputTranslator
    {
        return new OutputTranslator(null)
    }

    /** The user's language ('nl'), or null */
    language(): string | null
    {
        return this._language
    }

    /** How the user writes numbers ('nl-NL'), for a table's style; undefined for no locale */
    numberLocale(): string | undefined
    {
        return this._numberLocale
    }

    /** Take the words of the make database's `translation` tab (its rows, as MakeDb.table()
     *  gives them). Again with the same rows does nothing. */
    useMakeDb(rows: Array<Record<string, unknown>> | null | undefined): this
    {
        if (rows === this._makeDbSource) { return this }
        this._makeDbSource = rows
        this._makeDb = new Map()
        const column = this._language ? (LANGUAGE_COLUMNS[this._language] ?? this._language) : null
        if (!column || !Array.isArray(rows)) { return this }
        rows.forEach(row =>
        {
            const kind = String(row?.['kind'] ?? '').trim()
            const english = String(row?.['english'] ?? '').trim()
            const translated = String(row?.[column] ?? row?.[this._language!] ?? '').trim()
            if ((DISPLAY_KINDS as ReadonlyArray<string>).includes(kind) && english && translated)
            {
                this._makeDb!.set(`${kind}|${english.toLowerCase()}`, translated)
            }
        })
        return this
    }

    /** One of make's own words or a name from the make database, in the user's language:
     *  'Subtotal', 'installation'; a product type, material or operation by its kind. Keeps the
     *  case of a word that starts with a capital. */
    word(english: string, kind: DisplayKind = 'word'): string
    {
        if (!this._language || !english) { return english }
        const found = this._makeDb?.get(`${kind}|${english.trim().toLowerCase()}`)
        if (!found) { return english }
        const capital = english[0] !== english[0]!.toLowerCase()
        return capital ? found[0]!.toUpperCase() + found.slice(1) : found
    }

    /** A text of a document by its container (`doc.<document>.<page>.<container>.<field>`), in the
     *  user's language: the translation made when it was published, while the text is still the
     *  one published (apart from its numbers); else as written */
    doc(key: string, text: string): string
    {
        if (!this._language || !text || typeof text !== 'string') { return text }
        const translated = this._script[key]
        if (!translated) { return text }
        const { pattern, numbers } = textPattern(text)
        const source = this._sources[key]
        if (source !== undefined && source !== pattern) { return text } // changed since it was published
        return fill(translated, numbers)
    }

    /** A text of the script that goes by what it says (a table's text cell, a group name), in the
     *  user's language: its own translation, else make's word for it, else as written */
    text(text: string): string
    {
        if (!this._language || !text) { return text }
        const { key, numbers } = textKey(text)
        const own = this._script[key]
        if (own) { return fill(own, numbers) }
        return this.word(text)
    }
}
