/**
 * symbolFont.ts — Greek, Cyrillic and engineering symbols in a PDF.
 *
 * Documents are set in Outfit, which has Latin only: no φ, γ, ψ, μ, Δ, ≤ or √. A browser
 * showing the SVG falls back to another font for those by itself; jsPDF does not, and
 * printed them as nothing or as a wrong glyph. So before a page goes to svg2pdf, every run
 * of such characters is put in a tspan of its own in InterSymbols, a subset of Inter that
 * has them (assets/fonts/InterSymbols.js). The run keeps the text's size, weight and fill;
 * svg2pdf measures each piece in its own font, so anchored and centred text stays in place.
 */

import { InterSymbolsChars } from '../../assets/fonts/InterSymbolsChars'
import { lineFontOf } from './lineFonts'

export const SYMBOL_FONT_FAMILY = 'InterSymbols'

const SYMBOLS = new Set(Array.from(InterSymbolsChars as string))

/** True when Outfit lacks the character and InterSymbols has it. */
export function isSymbolChar(ch:string):boolean
{
    return SYMBOLS.has(ch)
}

/** The text cut into runs: [text, isSymbol]. */
export function symbolRuns(text:string):Array<[string, boolean]>
{
    const runs:Array<[string, boolean]> = []
    for(const ch of Array.from(text))
    {
        const sym = SYMBOLS.has(ch)
        const last = runs[runs.length - 1]
        if(last && last[1] === sym){ last[0] += ch }
        else { runs.push([ch, sym]) }
    }
    return runs
}

/**
 * Put every run of symbol characters inside the SVG's text elements into a tspan set in
 * InterSymbols. Changes the element in place; returns how many runs it moved.
 */
export function routeSymbolGlyphs(root:Element):number
{
    const doc = root.ownerDocument
    const ns = root.namespaceURI || 'http://www.w3.org/2000/svg'
    const textNodes:Text[] = []
    const walk = (node:Node, inText:boolean) =>
    {
        for(const child of Array.from(node.childNodes))
        {
            if(child.nodeType === 3)
            {
                if(inText && child.textContent && (lineFontOf(child.textContent) || Array.from(child.textContent).some(ch => SYMBOLS.has(ch)))){ textNodes.push(child as Text) }
            }
            else if(child.nodeType === 1)
            {
                const name = (child as Element).localName
                walk(child, inText || name === 'text')
            }
        }
    }
    walk(root, root.localName === 'text')

    let moved = 0
    for(const node of textNodes)
    {
        const parent = node.parentNode!
        // a line in a script of its own: in its font as a whole
        const lineFont = lineFontOf(node.textContent!)
        if(lineFont)
        {
            let span = parent as Element
            if(parent.childNodes.length > 1)
            {
                span = doc.createElementNS(ns, 'tspan')
                parent.insertBefore(span, node)
                span.appendChild(node)
            }
            setFontFamily(span, lineFont.family)
            moved++
            continue
        }
        // a tspan of this text alone (a line of a text area): its runs become tspans beside it, the
        // first in its place and position. Nested in it, svg2pdf would move the text after a first
        // run by the line's dy and x once more (a tspan's first child takes its parent's position).
        if((parent as Element).localName === 'tspan' && parent.childNodes.length === 1)
        {
            moved += splitTspan(parent as Element, symbolRuns(node.textContent!))
            continue
        }
        for(const [run, sym] of symbolRuns(node.textContent!))
        {
            if(sym)
            {
                const tspan = doc.createElementNS(ns, 'tspan')
                tspan.setAttribute('font-family', SYMBOL_FONT_FAMILY)
                // a style beats a stylesheet rule on the text that might reach the tspan
                tspan.setAttribute('style', `font-family:${SYMBOL_FONT_FAMILY}`)
                tspan.textContent = run
                parent.insertBefore(tspan, node)
                moved++
            }
            else
            {
                parent.insertBefore(doc.createTextNode(run), node)
            }
        }
        parent.removeChild(node)
    }
    return moved
}

/** The positions of a tspan: only the first of the tspans it is split into keeps them */
const POSITION_ATTRIBUTES = ['x', 'y', 'dx', 'dy', 'rotate', 'id']

/** A tspan in tspans beside each other, one a run; returns how many are in the symbol font */
function splitTspan(tspan:Element, runs:Array<[string, boolean]>):number
{
    const plain = tspan.cloneNode(false) as Element // as it was, for the others
    let after:Element = tspan
    let moved = 0
    runs.forEach(([run, sym], i) =>
    {
        const span = (i === 0) ? tspan : plain.cloneNode(false) as Element
        if(i > 0)
        {
            POSITION_ATTRIBUTES.forEach(a => span.removeAttribute(a))
            after.parentNode!.insertBefore(span, after.nextSibling)
        }
        span.textContent = run
        if(sym)
        {
            setFontFamily(span, SYMBOL_FONT_FAMILY)
            moved++
        }
        after = span
    })
    return moved
}

/** Set an element in a font: by attribute, and by style, which beats a stylesheet rule on the text
 *  that might reach it */
function setFontFamily(el:Element, family:string):void
{
    el.setAttribute('font-family', family)
    const style = (el.getAttribute('style') ?? '').replace(/(^|;)\s*font-family\s*:[^;]*/g, '').trim().replace(/;?$/, ';').replace(/^;$/, '')
    el.setAttribute('style', `${style}font-family:${family}`)
}
