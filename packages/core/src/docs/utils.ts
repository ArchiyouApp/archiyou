import type { DocUnitsWithPerc, DocPathStyle, ContainerAlignment } from './types'
import { isDocUnitsWithPerc } from './typeguards'
import { isNumeric } from '../utils'
import { MM_PER_UNIT } from '../units/UnitConverter'
import { DOC_DEFAULT_SVG_FONT_FAMILY, DOC_TEXT_HEIGHT_TO_FONT_SIZE_FACTOR } from '../constants'
import { WIDE_CHAR } from './outfitMetrics'

// ─── SVG rendering constants ────────────────────────────────────────────────

export const SVG_TEXT_FONT_FAMILY = DOC_DEFAULT_SVG_FONT_FAMILY;

/** Points (typographic, 1/72 inch) per inch */
export const PNT_PER_INCH = 72;

/** Millimeters in one point */
export const MM_PER_PNT = MM_PER_UNIT.inch / PNT_PER_INCH;

/** Millimeters in one of each paper unit. The model units come from UnitConverter,
 *  points are paper-only so they are added here. */
const MM_PER_DOC_UNIT:Record<Exclude<DocUnitsWithPerc,'%'>, number> = {
    mm: MM_PER_UNIT.mm,
    cm: MM_PER_UNIT.cm,
    inch: MM_PER_UNIT.inch,
    pnt: MM_PER_PNT,
}

/** Convert a value between units of measure */
export function convertValueFromToUnit(v:number, from:DocUnitsWithPerc, to:DocUnitsWithPerc, relativeToNum?:number):number
{
    // convert incoming string if numeric
    if (typeof v === 'string' && isNumeric(v))
    {
        v = parseFloat(v);
    }

    if( typeof v !== 'number'){ console.warn(`utils::convertValueFromToUnit(): Please supply a number!`); return null; }
    
    if((from === '%' || to === '%') && !relativeToNum ){ console.warn(`utils::convertValueFromToUnit(): Converting from/to % is not supported without a number to which we relate to! Returned original`); return v; } 
    if(!isDocUnitsWithPerc(from) || !isDocUnitsWithPerc(to)){ console.warn(`utils::convertValueFromToUnit(): Please supply valid from/to units ('mm', 'cm', 'inch'). Got "${from}"=>"${to}". Returned original`); return v; } 

    if(from === to){ return v; }
    // A percentage relates to a number in the other unit, so it only scales
    if(to === '%'){ return v/relativeToNum*100 }
    if(from === '%'){ return v/100*relativeToNum }

    return v * MM_PER_DOC_UNIT[from] / MM_PER_DOC_UNIT[to];
}

export function pointsToMm(p:number):number
{
    return p*MM_PER_PNT;
}

export function mmToPoints(m:number):number
{
    return m/MM_PER_PNT
}

/** Convert a size value with optional units to font points.
 *  Accepts plain numbers (treated as points), or strings like '7mm', '0.5cm', '0.3inch', '10pnt'.
 */
export function convertSizeUnitsToFontPoints(size: number|string): number
{
    if (typeof size === 'number') { return size; }

    const match = size.match(/^([\d.]+)\s*(mm|cm|inch|pnt)?$/);
    if (!match) { console.warn(`convertSizeUnitsToFontPoints: cannot parse "${size}", returning 0`); return 0; }

    const val = parseFloat(match[1]);
    const unit = match[2] ?? 'pnt';

    if (unit === 'pnt') { return val; }
    if (unit === 'mm')  { return mmToPoints(val); }
    if (unit === 'cm')  { return mmToPoints(val * 10); }
    if (unit === 'inch'){ return val * 72; }

    return val;
}

/**
 * Convert a requested physical text height to a typographic font-size in points.
 *
 * Plain numbers and explicit point sizes remain untouched because they already
 * describe typographic sizes. Physical units like mm/cm/inch are calibrated so
 * the visible glyph height on page better matches the requested height.
 */
export function convertTextHeightUnitsToFontPoints(size: number|string): number
{
    if (typeof size === 'number')
    {
        return size;
    }

    const match = size.match(/^([\d.]+)\s*(mm|cm|inch|pnt)?$/);
    if (!match)
    {
        console.warn(`convertTextHeightUnitsToFontPoints: cannot parse "${size}", returning 0`);
        return 0;
    }

    const unit = match[2] ?? 'pnt';
    const fontSizePt = convertSizeUnitsToFontPoints(size);

    if (unit === 'mm' || unit === 'cm' || unit === 'inch')
    {
        return fontSizePt * DOC_TEXT_HEIGHT_TO_FONT_SIZE_FACTOR;
    }

    return fontSizePt;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string
{
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) { binary += String.fromCharCode(bytes[i]); }
    return btoa(binary);
}

// ─── SVG utility functions (used by toSVG() on each doc class) ──────────────

/** Escape special XML characters. */
export function escapeXml(s: string): string
{
    if (!s) { return ''; }
    return s
        .replace(/&/g,  '&amp;')
        .replace(/</g,  '&lt;')
        .replace(/>/g,  '&gt;')
        .replace(/"/g,  '&quot;')
        .replace(/'/g,  '&apos;');
}

/** Serialize a DocPathStyle to SVG presentation attribute string. */
export function pathStyleToSVGAttrs(style?: DocPathStyle): string
{
    if (!style) { return ''; }

    const attrs: string[] = [];
    const fmt = (n: number) => +n.toFixed(4);

    if (style.strokeColor)   { attrs.push(`stroke="${escapeXml(style.strokeColor)}"`); }
    else                     { attrs.push(`stroke="none"`); }

    if (style.fillColor)     { attrs.push(`fill="${escapeXml(style.fillColor)}"`); }
    else                     { attrs.push(`fill="none"`); }

    if (style.lineWidth != null)
    {
        attrs.push(`stroke-width="${fmt(pointsToMm(style.lineWidth))}mm"`);
    }

    if (style.strokeOpacity != null) { attrs.push(`stroke-opacity="${style.strokeOpacity}"`); }
    if (style.fillOpacity   != null) { attrs.push(`fill-opacity="${style.fillOpacity}"`);     }

    if (style.lineCap)  { attrs.push(`stroke-linecap="${style.lineCap}"`);  }
    if (style.lineJoin) { attrs.push(`stroke-linejoin="${style.lineJoin}"`); }

    if (style.lineDashPattern && style.lineDashPattern.length > 0)
    {
        attrs.push(`stroke-dasharray="${style.lineDashPattern.map(n => fmt(pointsToMm(n))).join(' ')}"`);
    }

    return attrs.join(' ');
}

/** Strip XML declaration (<?xml ... ?>) from a string. */
export function stripXMLDeclaration(s: string): string
{
    return s.replace(/<\?xml[^?]*\?>\s*/i, '').trim();
}

/**
 * Strip outer <svg ...>...</svg> tags from an SVG string, keeping inner content.
 * Also removes any <?xml?> declarations.
 */
export function stripOuterSVGTags(svg: string): string
{
    return stripXMLDeclaration(svg)
        .replace(/^[\s\S]*?<svg[^>]*>/i,  '')
        .replace(/<\/svg>\s*$/i,           '')
        .trim();
}

/**
 * Give the ids in an SVG a prefix, and what refers to them with it: url(#id), href="#id" and the
 * #id selectors of its own <style>. References to ids it has not got are left alone.
 *
 * Ids count for the whole file an SVG ends up in, and programs number them from 1: two drawings
 * from the same program both have a 'clip_1', and the second is then cut off by the clip path of
 * the first.
 */
export function prefixSVGIds(svg: string, prefix: string): string
{
    const ids = new Set([...svg.matchAll(/\sid\s*=\s*(["'])(.*?)\1/g)].map(m => m[2]));
    if(ids.size === 0){ return svg }

    const prefixed = (id:string) => ids.has(id) ? `${prefix}${id}` : id;

    return svg
        .replace(/(\sid\s*=\s*)(["'])(.*?)\2/g, (_, attr, quote, id) => `${attr}${quote}${prefixed(id)}${quote}`)
        .replace(/(\s(?:xlink:)?href\s*=\s*)(["'])#(.*?)\2/g, (_, attr, quote, id) => `${attr}${quote}#${prefixed(id)}${quote}`)
        .replace(/(url\(\s*(?:["']|&quot;|&apos;)?#)([^"'()&\s]+)/g, (_, start, id) => `${start}${prefixed(id)}`)
        // only in selectors (before a '{'): in a declaration a '#abc' is a color
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, style =>
            style.replace(/#([\w-]+)(?=[^{};]*\{)/g, (_, id) => `#${prefixed(id)}`));
}

/**
 * Width/height of an image, read from its own data — or undefined when it cannot tell.
 *
 *  SVG: the viewBox of the outer <svg> tag, else its width/height attributes.
 *  PNG: the IHDR chunk. JPEG: the first start-of-frame marker. Only the ratio is used
 *  (to size an image container from one side), so units do not matter.
 */
export function imageAspectRatio(data:string, format:'jpg'|'png'|'svg'):number|undefined
{
    if(typeof data !== 'string' || !data){ return undefined }

    const ratio = (w:number, h:number) => (w > 0 && h > 0 && isFinite(w/h)) ? w/h : undefined;

    if(format === 'svg')
    {
        const svgTag = stripXMLDeclaration(data).match(/<svg\b[^>]*>/i)?.[0] ?? '';
        const viewBox = svgTag.match(/viewBox\s*=\s*["']([^"']+)["']/i)?.[1]
                            ?.trim().split(/[\s,]+/).map(parseFloat);
        if(viewBox?.length === 4){ return ratio(viewBox[2], viewBox[3]) }

        const attr = (name:string) => parseFloat(svgTag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1] ?? '');
        return ratio(attr('width'), attr('height'));
    }

    // Raster: data is a base64 data-URI (or bare base64)
    let bytes:Uint8Array;
    try
    {
        const bin = atob(data.replace(/^data:[^,]*,/, ''));
        bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    }
    catch(e){ return undefined }

    const u16 = (i:number) => (bytes[i] << 8) | bytes[i+1];
    const u32 = (i:number) => ((bytes[i] << 24) >>> 0) + (bytes[i+1] << 16) + (bytes[i+2] << 8) + bytes[i+3];

    // PNG: 8 byte signature, then IHDR with width and height as big-endian uint32
    if(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes.length >= 24)
    {
        return ratio(u32(16), u32(20));
    }

    // JPEG: walk the segments up to a start-of-frame (SOF0-15, except DHT/JPG/DAC)
    if(bytes[0] === 0xFF && bytes[1] === 0xD8)
    {
        let i = 2;
        while(i + 9 < bytes.length && bytes[i] === 0xFF)
        {
            const marker = bytes[i+1];
            if(marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker))
            {
                return ratio(u16(i+7), u16(i+5)); // height comes first
            }
            i += 2 + u16(i+2);
        }
    }

    return undefined;
}

/** Not at the start of a line (closing punctuation, small kana, the long vowel mark), nor at the end
 *  (opening brackets and quotes): the rules of Chinese and Japanese, as wide as they need to be here */
const NO_LINE_START = new Set([...'、。，．,.!?！？：；:;)）]］}｝〕〉》」』】〙〗〟’”ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々〻…‥'])
const NO_LINE_END = new Set([...'([（［｛〔〈《「『【〘〖〝‘“'])

/** A paragraph in the pieces a line may break between: words, and each character of Chinese,
 *  Japanese or Korean, with whether a space goes before them */
function lineBreakPieces(paragraph:string):Array<{ text:string, space:boolean }>
{
    const pieces:Array<{ text:string, space:boolean }> = [];
    let space = false;
    let open = false; // the last piece takes more characters
    for (const c of paragraph)
    {
        if (/\s/.test(c)) { space = pieces.length > 0; open = false; continue; }
        const last = pieces[pieces.length - 1];
        const wide = WIDE_CHAR.test(c);
        // a character that may not start a line stays with the one before, one that may not end it
        // with the one after
        const keep = last && !space && (NO_LINE_START.has(c) || NO_LINE_END.has([...last.text].pop()!));
        if (keep || (open && !wide)) { last.text += c; }
        else { pieces.push({ text: c, space }); }
        open = !wide || (keep && open);
        space = false;
    }
    return pieces;
}

/**
 * Wrap a text into lines no wider than a width, as measured: at spaces, and between the characters
 * of Chinese, Japanese or Korean. A word wider than the width stays whole on its own line, or with
 * breakWords is broken between its characters. A line break in the text starts a new paragraph;
 * an empty one is an empty line.
 */
export function wrapTextLines(
    text: string,
    maxWidthMm: number,
    measure: (text: string) => number,
    breakWords = false,
): Array<string>
{
    const lines:Array<string> = [];
    for (const paragraph of text.split('\n'))
    {
        let line = '';
        for (const piece of lineBreakPieces(paragraph))
        {
            const longer = line + (line && piece.space ? ' ' : '') + piece.text;
            if (!line || measure(longer) <= maxWidthMm) { line = longer; }
            else { lines.push(line); line = piece.text; }
            // a word too wide on its own: its characters over as many lines as they take
            while (breakWords && [...line].length > 1 && measure(line) > maxWidthMm)
            {
                const chars = [...line];
                let n = 1;
                while (n < chars.length - 1 && measure(chars.slice(0, n + 1).join('')) <= maxWidthMm) { n++; }
                lines.push(chars.slice(0, n).join(''));
                line = chars.slice(n).join('');
            }
        }
        lines.push(line);
    }
    return lines;
}

/** Lines as SVG <tspan> elements, each below the one before */
export function linesToTspans(lines:Array<string>, lineHeightMm:number, xBase:string):string
{
    const fmt = (n: number) => +n.toFixed(4);
    return lines.map((line, i) =>
        `<tspan x="${xBase}" dy="${i === 0 ? '0' : fmt(lineHeightMm)}">${line.trim() ? escapeXml(line.trim()) : ' '}</tspan>`).join('');
}

/**
 * Word-wrap text into SVG <tspan> elements (see wrapTextLines), by what a text measures or by a
 * width per character.
 */
export function wrapTextToTspans(
    text: string,
    maxWidthMm: number,
    charWidthMm: number | ((text: string) => number), // a width per character, or what a text measures (mm)
    lineHeightMm: number,
    xBase: string,
): string
{
    // a width per character: a space after each word, as it always counted
    const measure = (typeof charWidthMm === 'function') ? charWidthMm
        : (t: string) => (t.split(/\s+/).filter(Boolean).reduce((n, w) => n + [...w].length + 1, 0)) * charWidthMm;
    return linesToTspans(wrapTextLines(text, maxWidthMm, measure), lineHeightMm, xBase);
}

/**
 * Map ContainerAlignment + fit mode to SVG preserveAspectRatio value.
 * Default: xMidYMid meet (center/center, maintain aspect ratio).
 */
export function getPreserveAspectRatio(contentAlign?: ContainerAlignment, fit?: string): string
{
    if (!contentAlign) { return 'xMidYMid meet'; }

    const [h, v]    = contentAlign;
    const resolvedFit = fit ?? 'contain';
    const meetSlice = resolvedFit === 'cover' ? 'slice' : 'meet';

    const hMap: Record<string, string> = { left: 'Min', center: 'Mid', right: 'Max' };
    const vMap: Record<string, string> = { top: 'Min', center: 'Mid', bottom: 'Max' };

    const xPart = `x${hMap[h] ?? 'Min'}`;
    const yPart = `Y${vMap[v] ?? 'Min'}`;

    if (resolvedFit === 'fill') { return 'none'; }

    return `${xPart}${yPart} ${meetSlice}`;
}