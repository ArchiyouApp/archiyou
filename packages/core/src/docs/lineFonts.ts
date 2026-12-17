/**
 * lineFonts.ts — fonts for the lines of scripts Outfit, the font of documents, has not got:
 * Arabic, Japanese and Chinese.
 *
 * A line with one of their characters is set in that font as a whole (its spaces, digits and
 * Latin too), so the PDF can shape and order it as one: jsPDF joins Arabic letters and writes
 * right-to-left text in the order it is read (PDFExporter.ts). The fonts are too large to always
 * carry (assets/line-fonts, made by scripts/make-line-fonts.py): whoever makes documents gives
 * a loader for their files (setLineFontLoader: the server reads them from disk, the editor
 * fetches them), and a document loads only the ones its text needs (useLineFontsFor).
 */

/** A font a document's lines of a script are set in */
export interface LineFont
{
    family:string
    /** The characters it is for: a line with one is set in it */
    test:RegExp
    /** The TTF, its bytes in base64 */
    normal:string
    bold?:string
    /** How wide its characters are on average, in em (times the text size): what a text area
     *  wraps a line of them by when it has no measureEm */
    widthEm?:number
    /** How wide a line is in it, in em: what a text area wraps by (see loadLineFont) */
    measureEm?:(text:string, bold:boolean) => number
}

/** A font a document can get for a script: which text needs it, and its files */
export interface LineFontSource
{
    family:string
    /** Whether a document with this text needs it */
    needs:(text:string) => boolean
    /** The characters of a line set in it */
    test:RegExp
    files:{ normal:string, bold:string }
    /** How wide its characters are on average, in em: what a line is wrapped by before the font
     *  is there (a little more than Amiri's 0.36 for Arabic: a line rather too short than cut) */
    widthEm:number
}

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/u;
const KANA = /[぀-ヿㇰ-ㇿｦ-ﾟ]/u;
const CJK = /[⺀-〿぀-ヿ㄀-ㇿ㈀-䶿一-鿿豈-﫿︰-﹏＀-｠\u{20000}-\u{3FFFD}]/u;

/** The fonts documents can get. Japanese and Chinese share their Han characters but draw them
 *  differently: a document with kana is Japanese, one with Han characters and no kana Chinese. */
export const LINE_FONT_SOURCES:Array<LineFontSource> = [
    { family: 'Amiri', needs: (t) => ARABIC.test(t), test: ARABIC,
      files: { normal: 'Amiri-Regular.ttf', bold: 'Amiri-Bold.ttf' }, widthEm: 0.4 },
    { family: 'NotoSansJP', needs: (t) => KANA.test(t), test: CJK,
      files: { normal: 'NotoSansJP-Regular.ttf', bold: 'NotoSansJP-Bold.ttf' }, widthEm: 1 },
    { family: 'NotoSansSC', needs: (t) => CJK.test(t) && !KANA.test(t), test: CJK,
      files: { normal: 'NotoSansSC-Regular.ttf', bold: 'NotoSansSC-Bold.ttf' }, widthEm: 1 },
];

/** Gets the bytes of a file of assets/line-fonts by its name */
export type LineFontLoader = (file:string) => Promise<ArrayBuffer|Uint8Array>;

let loader:LineFontLoader|null = null;
const loaded = new Map<string, Promise<LineFont|null>>(); // by family: loaded once
let active:Array<LineFont> = []; // the fonts of the document being made
const added:Array<LineFont> = []; // fonts given as they are (addLineFont)

/** How to get the files of the fonts for other scripts; without, documents go without them */
export function setLineFontLoader(fn:LineFontLoader|null):void
{
    loader = fn;
    loaded.clear();
}

/**
 * Make the fonts a document's text needs the ones its lines are set in, loading those not loaded
 * yet. Returns them. A font that cannot be loaded is left out (its lines stay in Outfit, which
 * has not got their characters), with a warning.
 */
export async function useLineFontsFor(text:string):Promise<Array<LineFont>>
{
    const sources = LINE_FONT_SOURCES.filter(s => s.needs(text));
    const fonts = await Promise.all(sources.map(s => loadSource(s)));
    active = fonts.filter((f): f is LineFont => !!f);
    return [...active];
}

function loadSource(source:LineFontSource):Promise<LineFont|null>
{
    if (!loader) { return Promise.resolve(null); }
    if (!loaded.has(source.family))
    {
        const get = loader;
        loaded.set(source.family, (async () =>
        {
            const [normal, bold] = await Promise.all([get(source.files.normal), get(source.files.bold)]);
            return measureLineFont({ family: source.family, test: source.test, normal: toBase64(normal), bold: toBase64(bold), widthEm: source.widthEm });
        })().catch((e) =>
        {
            console.warn(`lineFonts: could not load the font ${source.family}: ${e?.message ?? e}. Its text is left out of PDFs`);
            loaded.delete(source.family); // tried again next time
            return null;
        }));
    }
    return loaded.get(source.family)!;
}

/** Add a font for the lines of a script as it is, or replace the one of that family */
export function addLineFont(font:LineFont):void
{
    removeLineFont(font.family);
    added.push(font);
}

export function removeLineFont(family:string):void
{
    const i = added.findIndex(f => f.family === family);
    if (i >= 0) { added.splice(i, 1); }
}

/** The fonts lines are set in now: those of the document being made, and those added */
export function lineFonts():Array<LineFont>
{
    return [...added, ...active];
}

/** The font a line of text is set in when not Outfit's, if any */
export function lineFontOf(text:string):LineFont|undefined
{
    return lineFonts().find(f => f.test.test(text));
}

/** What a line of text is measured by when not Outfit: the font it is set in, or before that
 *  is there the average width of the script's characters */
export function lineMeasureOf(text:string):Pick<LineFont, 'test'|'widthEm'|'measureEm'>|undefined
{
    return lineFontOf(text) ?? LINE_FONT_SOURCES.find(s => s.test.test(text));
}

/**
 * Add a font for the lines of a script with a measure of its own: the widths of its glyphs as the
 * PDF writes them (jsPDF's, after it has joined Arabic letters), so a text area wraps its lines
 * where they end.
 */
export async function loadLineFont(font:LineFont):Promise<LineFont>
{
    const measured = await measureLineFont(font);
    addLineFont(measured);
    return measured;
}

async function measureLineFont(font:LineFont):Promise<LineFont>
{
    const { jsPDF } = await import('jspdf');
    const pdf:any = new jsPDF({ unit: 'pt' });
    pdf.addFileToVFS('line.ttf', font.normal);
    pdf.addFileToVFS('lineBold.ttf', font.bold ?? font.normal);
    pdf.addFont('line.ttf', 'Line', 'normal');
    pdf.addFont('lineBold.ttf', 'Line', 'bold');
    return { ...font, measureEm: (text:string, bold:boolean) =>
    {
        pdf.setFont('Line', bold ? 'bold' : 'normal');
        const shaped = (typeof pdf.processArabic === 'function') ? pdf.processArabic(text) : text;
        return pdf.getStringUnitWidth(shaped);
    }};
}

function toBase64(bytes:ArrayBuffer|Uint8Array):string
{
    const u8 = (bytes instanceof Uint8Array) ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined') { return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64'); }
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) { s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); }
    return btoa(s);
}

/** The text of documents' SVG, its tags left out: what decides the fonts they need */
export function svgText(svgs:Array<string>):string
{
    return svgs.map(s => s.replace(/<[^>]*>/g, ' ')).join(' ');
}
