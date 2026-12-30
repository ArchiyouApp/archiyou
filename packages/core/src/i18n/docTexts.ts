/**
 * i18n/docTexts.ts — the texts a script's documents show, to translate when it is published.
 *
 * Read from the documents' own data after a run (Docs.toData(), the `json` docs output): every
 * container on every page with its text, title and caption, and the rows of its tables. Nothing
 * is recorded during runs. The editor reads them on publish from a run without a locale (so they
 * are the source) and sends them as `published.texts`; the translation job translates them with
 * the other copy (extract.ts), and a run with a locale shows them translated (i18n/output.ts).
 *
 *   doc.<document>.<page>.<container>.text|title|caption   a container's text, by where it is
 *   text.<the text>                                        a table's text cell, header, title or caption,
 *                                                          or a view's caption, by what it says
 *
 * Numbers become placeholders ({0} {1} ...), so 'URHOUSE 5080x6050 - costs per group' is one
 * text for every size. A value without a letter ('—', '0,00') has nothing to translate.
 */

import type { DocData } from '../docs/types'
import { docTextKey, type DocTextField } from './keys'
import { textPattern } from './output'
import { chartTexts } from '../docs/chart/spec'

/** At most this many texts from tables: a long part list is mostly names, and the texts of a
 *  version should stay a small set to translate */
const MAX_TABLE_TEXTS = 400

const hasLetter = (v: unknown): v is string => typeof v === 'string' && /\p{Letter}/u.test(v)

type DocsInput = DocData | Array<DocData | Record<string, DocData>> | Record<string, DocData> | null | undefined

/** The documents in what a run's docs outputs hand over: one document (a single one is not
 *  keyed by name), several by name, or a list of either */
function documentsOf(input: DocsInput): Array<DocData>
{
    if (!input || typeof input !== 'object') { return [] }
    if (Array.isArray(input)) { return input.flatMap(documentsOf) }
    if (Array.isArray((input as DocData).pages) && typeof (input as DocData).name === 'string') { return [input as DocData] }
    return Object.values(input as Record<string, DocData>).flatMap(documentsOf)
}

/** The texts of these documents (Docs.toData(), the docs json outputs), by key; the value is the
 *  text with its numbers as placeholders */
export function documentTexts(docs: DocsInput): Record<string, string>
{
    const texts: Record<string, string> = {}
    const tableTexts = new Set<string>()
    const put = (key: string, value: unknown) =>
    {
        if (hasLetter(value)) { texts[key] = textPattern(value).pattern }
    }
    const putCell = (value: unknown) =>
    {
        if (!hasLetter(value) || tableTexts.size >= MAX_TABLE_TEXTS) { return }
        const { pattern } = textPattern(value)
        tableTexts.add(pattern)
        texts[`text.${pattern}`] = pattern
    }
    // a title or caption names what it is over: never left out for the many cells of a long list
    const putSaid = (value: unknown) =>
    {
        if (hasLetter(value)) { const { pattern } = textPattern(value); texts[`text.${pattern}`] = pattern }
    }

    documentsOf(docs).forEach(doc => (doc?.pages ?? []).forEach(page =>
        (page?.containers ?? []).forEach((c: any) =>
        {
            if (c.untranslated || c.word) { return } // a value, or the documents' own word (make database)
            const key = (field: DocTextField) => docTextKey(doc.name, page.name, c.name, field)
            if ((c.type === 'text' || c.type === 'textarea') && typeof c.content?.data === 'string') { put(key('text'), c.content.data) }
            if (typeof c.title === 'string') { put(key('title'), c.title) }
            if (typeof c.caption === 'string') { put(key('caption'), c.caption) }
            if (c.type === 'table')
            {
                const rows = (Array.isArray(c.content?.data) ? c.content.data : []) as Array<Record<string, unknown>>
                const columns = c.content?.settings?.tableStyle?.columns ?? {}
                Object.keys(rows[0] ?? {}).forEach(column => putCell(columns[column]?.label ?? column))
                rows.forEach(row => Object.values(row ?? {}).forEach(putCell))
                ;(c.content?.footer ?? []).forEach((f: any) => Object.values(f?.values ?? {}).forEach(putCell))
                // its title and caption ({ title: 'Parts' }, or those of the table it shows), by what they say
                const settings = c.content?.settings ?? {}
                const said = (t: unknown) => (typeof t === 'string') ? t : (t as { text?: unknown } | null)?.text
                ;[settings.title ?? settings.tableStyle?.title, settings.caption ?? settings.tableStyle?.caption].map(said).forEach(putSaid)
            }
            // a view's own caption ('Top view'), without the scale the view adds to it
            if (c.type === 'view') { putSaid(c.viewCaption) }
            if (c.type === 'chart')
            {
                const settings = c.content?.settings ?? {}
                ;[...chartTexts(c.content?.data), settings.title, settings.caption].forEach(putCell)
            }
            if (c.type === 'chart')
            {
                const settings = c.content?.settings ?? {}
                ;[...chartTexts(c.content?.data), settings.title, settings.caption].forEach(putCell)
            }
        })))
    return texts
}
