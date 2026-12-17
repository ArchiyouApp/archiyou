import { Container } from './Container'
import type { ContainerContent, TextAreaAlign, TextAreaOptions, PageSVGContext } from './types'
import { isTextAreaAlign } from './typeguards'
import { convertSizeUnitsToFontPoints, convertTextHeightUnitsToFontPoints, pointsToMm, escapeXml, wrapTextLines, linesToTspans, SVG_TEXT_FONT_FAMILY } from './utils'
import { outfitTextWidthEm } from './outfitMetrics'
import { lineMeasureOf } from './lineFonts'
import { Color } from '@archiyou/meshup'



/** Hebrew, Arabic and the scripts like them, written from right to left */
const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** The smallest a text is set to fit its box, of its size */
export const TEXTAREA_MIN_FIT = 0.6;
/** The steps it is set smaller by */
const TEXTAREA_FIT_STEP = 0.025;
/** The height a line takes, times the text size: from the top of the box, where Outfit's ascent
 *  starts, to its baseline 1 em below (descenders go 0.26 em further) */
const TEXTAREA_LINE_EM = 1.0;

/** The width of a text in em: in Outfit, or for a line in a font of its own (an Arabic one, say)
 *  as that font measures it, or its characters of that script by the font's average width */
function textWidthEm(text:string, bold:boolean):number
{
    const font = lineMeasureOf(text);
    if (font?.measureEm) { return font.measureEm(text, bold); }
    if (!font?.widthEm) { return outfitTextWidthEm(text, bold); }
    const chars = [...text];
    const own = chars.filter(c => font.test.test(c) || /\s/.test(c)).length;
    return own * font.widthEm + outfitTextWidthEm(chars.filter(c => !(font.test.test(c) || /\s/.test(c))).join(''), bold);
}

export class TextArea extends Container
{
    DEFAULT_SIZE = '7mm'; // font size converted to points
    DEFAULT_COLOR = 'black'; // converted to hex
    DEFAULT_ALIGN:TextAreaAlign = 'left';
    DEFAULT_TEXTAREA_PIVOT_POSITION = [0,1]; // top left is most widely used as default
    DEFAULT_TEXTAREA_POSITION = [0,1]; // top left
    DEFAULT_TEXTAREA_WIDTH = '100mm'; 
    DEFAULT_TEXTAREA_HEIGHT = '60%';

    _text:string;
    _options:TextAreaOptions = {}

    constructor(text:string, options:TextAreaOptions)
    {
        super();
        this._type = 'textarea';
        this._text = text;
        this.setOptions(options);
    }

    // WARNING: some functions here use reference to page or doc, Container needs to be linked already
    _setDefaults(): void  // overloading the function on Container
    {
        this.width(this.DEFAULT_TEXTAREA_WIDTH);
        this.height(this.DEFAULT_TEXTAREA_HEIGHT);
        this.pivot(this.DEFAULT_TEXTAREA_PIVOT_POSITION);
        this.position(this.DEFAULT_TEXTAREA_POSITION);
    }

    /** Set the text of this TextArea: what Document.set() calls on a textarea named with var() */
    setContent(v:any):this
    {
        this._text = (typeof v === 'string') ? v : (v?.toString() ?? '');
        return this;
    }

    /** Set options and defaults */
    setOptions(options:TextAreaOptions = {})
    {
        this._setSize( (options?.size) ? options.size : this.DEFAULT_SIZE);
        this._setColor((options?.color) ? options.color : this.DEFAULT_COLOR);
        if(options?.align){ this._setAlignment(options.align); } // else left, or right for a right-to-left text
        if(options?.bold){ this._options.bold = true; }
        if(typeof options?.lineHeight === 'number' && options.lineHeight > 0){ this._options.lineHeight = options.lineHeight; }
        if(options?.fit === false){ this._options.fit = false; }
    }
    
    /** Set size of text in traditional 'points'. Real doc units (mm,cm,inch) are converted to points */
    _setSize(size:number|string)
    {
        this._options.size = convertTextHeightUnitsToFontPoints(size);
    }

    _setColor(color:string)
    {
        this._options.color = new Color(color).toHex();
    }

    /** Set alignment */
    _setAlignment(align:TextAreaAlign)
    {
        if(isTextAreaAlign(align))
        {
            this._options.align = align;
        }
        else {
            throw new Error(`DocPageContainerTextArea::_setAlignment: Invalid alignment '${align}. Use 'left','right','center' or 'fill'`);
        }
    }

    //// OUTPUT: SVG ////

    async _toSVGContent(_ctx: PageSVGContext, wMm: number, hMm: number): Promise<string>
    {
        const text = this._text;
        if (!text) { return ''; }

        const fmt = (n: number) => +n.toFixed(4);

        const fontSizePt    = convertSizeUnitsToFontPoints(this._options.size ?? 10);
        const fill          = this._options.color ?? 'black';

        // a text in a script written from right to left starts at the right, unless set otherwise
        const align      = this._options.align ?? (RTL_CHAR.test(text) ? 'right' : this.DEFAULT_ALIGN);
        const textAnchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
        const xBase      = align === 'center' ? String(fmt(wMm / 2)) : align === 'right' ? String(fmt(wMm)) : '0';

        const { fontSizeMm, lineHeightMm, lines } = this._fitText(text, pointsToMm(fontSizePt), wMm, hMm);
        const tspans = linesToTspans(lines, lineHeightMm, xBase);

        const attrs = [
            `font-family="${SVG_TEXT_FONT_FAMILY}"`,
            `font-size="${fmt(fontSizeMm)}"`,
            `font-weight="${this._options.bold ? 'bold' : 'normal'}"`,
            `fill="${escapeXml(fill)}"`,
            `text-anchor="${textAnchor}"`,
            // Both attributes on purpose — see Text.ts: browsers read dominant-baseline,
            // svg2pdf (PDF export) reads alignment-baseline.
            `dominant-baseline="text-before-edge"`,
            `alignment-baseline="text-top"`,
        ].join(' ');

        return `<text ${attrs}>${tspans}</text>`;
    }

    /** The text wrapped in its box, at its size: or smaller when it does not fit (but not smaller than
     *  TEXTAREA_MIN_FIT), its words broken last. Wrapped where Outfit, the font of documents, ends a
     *  line. Set smaller or still too large, the page says so. */
    _fitText(text:string, sizeMm:number, wMm:number, hMm:number):{ fontSizeMm:number, lineHeightMm:number, lines:Array<string> }
    {
        const bold = !!this._options.bold;
        const lineHeight = this._options.lineHeight ?? 1.4;
        const SLACK_MM = 0.05; // rounding, not running over
        const at = (scale:number, breakWords:boolean) =>
        {
            const fontSizeMm = sizeMm * scale;
            const measure = (t: string) => textWidthEm(t, bold) * fontSizeMm;
            const lines = wrapTextLines(text, wMm, measure, breakWords);
            const height = (lines.length - 1) * fontSizeMm * lineHeight + fontSizeMm * TEXTAREA_LINE_EM;
            const fits = height <= hMm + SLACK_MM && lines.every(l => measure(l) <= wMm + SLACK_MM);
            return { fontSizeMm, lineHeightMm: fontSizeMm * lineHeight, lines, fits, scale };
        };
        const full = at(1, false);
        if (full.fits || this._options.fit === false || !(wMm > 0 && hMm > 0)) { return full; }

        const scales = Array.from({ length: Math.round((1 - TEXTAREA_MIN_FIT) / TEXTAREA_FIT_STEP) }, (_, i) => 1 - (i + 1) * TEXTAREA_FIT_STEP);
        const fitted = scales.map(s => at(s, false)).find(t => t.fits)
            ?? [1, ...scales].map(s => at(s, true)).find(t => t.fits);
        const start = text.replace(/\s+/g, ' ').trim();
        const named = `textarea "${this.name}" ("${start.length > 40 ? start.slice(0, 40) + '…' : start}")`;
        this._warnOnce(fitted
            ? `${named} is set at ${Math.round(fitted.scale * 100)}% of its size to fit its box`
            : `${named} does not fit its box, even at ${Math.round(TEXTAREA_MIN_FIT * 100)}% of its size: make the box larger or the text shorter`);
        return fitted ?? at(TEXTAREA_MIN_FIT, true);
    }

    /** A warning about this text area, given once for its page (a page is drawn for every output) */
    _warnOnce(message:string):void
    {
        const page = this._page;
        const msg = page ? `Page "${page.name}": ${message}` : message;
        if (page?._warned?.has(msg)) { return; }
        page?._warned?.add(msg);
        // the script's console shows it to the author (and echoes it here); without one, here
        const scriptConsole = page?._doc?._docs?._archiyou?.console;
        if (typeof scriptConsole?.warn === 'function') { scriptConsole.warn(msg); }
        else { console.warn(msg); }
    }

    //// OUTPUT: DATA ////

    async toData():Promise<any> // TODO
    {
        return {
            ...this._toContainerData(),
            caption: null, // caption does not make sense for text area
            title: null,
            content: { 
                data: this._text, 
                settings: this._options 
            } as ContainerContent,
        }
    }

}
