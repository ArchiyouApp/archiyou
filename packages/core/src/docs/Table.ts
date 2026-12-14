/**
 *  docs/Table.ts — a table on a page.
 *
 *      docs.create('plan').page('main')
 *          .table('frame list', { title: 'Parts' })                       // clean: the default
 *          .table('frame prices', { style: 'grid', caption: 'Excl. VAT', columns: { price: { width: '25mm' } } })
 *
 *  How it looks comes from three places, each over the one before: the preset (`style`: clean,
 *  grid or plain), the Calc table's own style (Table.style(): its columns' label, align, bold,
 *  colour, badge and under, its title and caption, which a part list sets), and the options given
 *  here (TableContainerOptions).
 */

import type { OutputTranslator } from '../i18n/output';
import { Container } from './Container'
import type { ContainerData, ContainerContent, TableContainerOptions, PageSVGContext, DocTableText, DocTableColumn, DocTableBorders } from './types'
import type { DataRows, ComputedFooterRow, TableStyle } from '../calc/types'
import { convertTextHeightUnitsToFontPoints, convertValueFromToUnit, pointsToMm, escapeXml, SVG_TEXT_FONT_FAMILY } from './utils'
import { Color } from '@archiyou/meshup'
import { isLengthUnit, formatFromUnit } from '../units/UnitConverter'
import { formatNumber } from '../calc/numfmt'
import type { UnitSystem } from '../units/UnitConverter'
import type { ModelUnits } from '../modeler/types'
import { DOC_UNIT_SYSTEM_DEFAULT } from '../constants'
import { withContentNeeds } from '../modules/sdkTypes'

/** The smallest text a table gets to fit its room, in mm (about 6.5 pt) */
const TABLE_MIN_TEXT_MM = 1.6;

const INK = '#1d1d1f';
const MUTED = '#86868b';
const HAIR = '#d2d2d7';

type Align = 'left' | 'center' | 'right';

/** What a preset starts from */
interface Preset
{
    borders: Required<Omit<DocTableBorders, 'color' | 'horizontalColor' | 'verticalColor'>> & { innerColor: string, outerColor: string };
    header: { fill: string | null, color: string, uppercase: boolean, size: number, bold: boolean };
    numbersRight: boolean;
    rowHeight: number;
}

const PRESETS: Record<'clean' | 'grid' | 'plain', Preset> = {
    clean: {
        borders: { horizontal: true, vertical: false, outer: true, width: 0.1, outerWidth: 0.35, innerColor: HAIR, outerColor: INK },
        header: { fill: null, color: MUTED, uppercase: true, size: 0.8, bold: true },
        numbersRight: true, rowHeight: 2.4,
    },
    grid: {
        borders: { horizontal: true, vertical: true, outer: true, width: 0.1, outerWidth: 0.1, innerColor: '#000000', outerColor: '#000000' },
        header: { fill: '#eeeeee', color: '#000000', uppercase: false, size: 1, bold: true },
        numbersRight: false, rowHeight: 1.6,
    },
    plain: {
        borders: { horizontal: false, vertical: false, outer: false, width: 0.1, outerWidth: 0.1, innerColor: HAIR, outerColor: INK },
        header: { fill: null, color: INK, uppercase: false, size: 1, bold: true },
        numbersRight: true, rowHeight: 1.6,
    },
};

/** A column as it is drawn */
interface DrawnColumn
{
    key: string;
    label: string;
    align: Align;
    color: string;
    bold: boolean;
    unit?: ModelUnits;
    badge: boolean;
    under?: string;
    width?: number | string;
    format?: string;
    small?: boolean;
    wrap?: boolean | 'words';
    /** Drawn grey: the column another is written over, in its own column when compact */
    muted?: boolean;
}

/** The height of a compact row, as a factor of the text: one line with a little room */
const COMPACT_ROW_HEIGHT = 1.75;

//// MAIN CLASS ////

export class Table extends Container
{
    DEFAULT_FONT_SIZE = 7; // in points
    /** The last warning that it does not fit its room (see _metrics) */
    _warnedHigh:string|null = null;
    DEFAULT_FONT_COLOR = INK;

    DEFAULT_TABLE_PIVOT_POSITION = [0,1]; // top left is most widely used as default
    DEFAULT_TABLE_POSITION = [0,1]; // top left
    DEFAULT_TABLE_WIDTH = '100mm';
    DEFAULT_TABLE_HEIGHT = 'auto'; // as high as its rows

    _data:DataRows; // DataRows: Array of column-values { [ {col1: val1, col2: val2 }, {...} ] }
    /** The name of a table the document's pipeline makes: its rows are read when the document is made */
    _ref:string|null = null;
    _options:TableContainerOptions = {}
    /** The totals the Calc table computes (Table.footer()) */
    _footerRows:Array<ComputedFooterRow> = [];
    /** The run's translator, set by Document._localize(): its rows are translated once they are there */
    _translator:OutputTranslator|undefined;
    _translated = false;
    /** The Calc table's own style */
    _tableStyle:TableStyle|null = null;

    constructor(data:DataRows, options:TableContainerOptions)
    {
        super();
        this._type = 'table';
        this._data = data;
        this.setOptions(options);
    }

    /** with Text Container width/height is less important than position and size - reflect this in setting to null by default */
    // WARNING: some functions here use reference to page or doc, Container needs to be linked already
    _setDefaults(): void  // overloading the function on Container
    {
        this.width(this.DEFAULT_TABLE_WIDTH);
        this.height(this.DEFAULT_TABLE_HEIGHT);
        this.pivot(this.DEFAULT_TABLE_PIVOT_POSITION);
        this.position(this.DEFAULT_TABLE_POSITION);
    }

    /** Set options. Footer rows given as a list are the table's totals (raw-data callers) */
    setOptions(options:TableContainerOptions = {})
    {
        this._options = { ...(options ?? {}) };
        if(Array.isArray(options?.footer)){ this._footerRows = options.footer; }
    }

    /** The Calc table this one shows: its footers and its own style */
    fromCalcTable(table:any):this
    {
        this._data = table.toDataRows();
        this._footerRows = table.computeFooterRows?.() ?? [];
        this._tableStyle = table.style?.() ?? null;
        return this;
    }

    //// OUTPUT: SVG ////

    /** The rows of a table the document's pipeline made (see _ref), once: what the pipeline
     *  returned by that name, else the Calc table by that name */
    _resolve():void
    {
        this._resolveRows();
        this._localizeRows();
    }

    /** Its text cells, footer labels and headers in the user's language, by what they say (a
     *  group name 'Foundation', a header 'what'): see OutputTranslator.text(). Numbers stay. */
    _localizeRows():void
    {
        const t = this._translator;
        if(!t || this._translated || !this._data){ return; }
        this._translated = true;
        const cell = (v:any) => (typeof v === 'string') ? t.text(v) : v;
        this._data = (this._data as Array<Record<string, any>>).map(row =>
            Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cell(v)])));
        this._footerRows = this._footerRows.map(f => ({ ...f, values: Object.fromEntries(Object.entries(f.values ?? {}).map(([k, v]) => [k, cell(v)])) }));
    }

    _resolveRows():void
    {
        if(this._data || !this._ref){ return; }
        const doc = this._page?._doc;
        const calc = doc?._docs?._archiyou?.calc;
        const returned = doc?._pipelineVar?.(this._ref) ?? { found: false };
        const table = returned.found ? returned.value
                        : calc?.tables?.().includes(this._ref) ? calc.db.table(this._ref) : undefined;
        if(table && typeof table.toDataRows === 'function'){ this.fromCalcTable(table); return; }
        if(Array.isArray(table)){ this._data = table; return; }
        const failed = doc?._pipelineError;
        // a pipeline that failed for content the run was not given asks for it (see View)
        throw withContentNeeds(new Error(failed
            ? `Table: no table '${this._ref}' for document "${doc?._name}": its pipeline failed: ${failed.name}: ${failed.message}`
            : `Table: no table '${this._ref}' for document "${doc?._name}": not in Calc, and its pipeline does not return it. Return it, like \`return { ${this._ref}: products.orderTable() }\``), failed);
    }

    /** How high its parts are, in mm: what both drawing it and sizing it to its rows need.
     *  @param compact one line a row (see TableContainerOptions.compact); default as it is drawn */
    _metrics(compact:boolean = this._isCompact(), wMm:number = this._widthMm(), fit:boolean = true)
    {
        const rows = (this._data ?? []) as Array<Record<string, any>>;
        const o = this._options;
        const preset = PRESETS[o.style ?? 'clean'] ?? PRESETS.clean;
        const setMm = pointsToMm(convertTextHeightUnitsToFontPoints(o.font?.size ?? o.fontsize ?? this.DEFAULT_FONT_SIZE));
        const headerOption = (typeof o.header === 'object') ? o.header : {};
        const setHeaderMm = headerOption.size !== undefined ? pointsToMm(headerOption.size) : setMm * preset.header.size;
        const columns = rows.length ? this._columns(rows, preset) : [];
        const footer = (o.footer === false) ? [] : this._footerRows;
        const anyUnder = !compact && columns.some(c => c.under);

        // the cells at a size: the given one, or smaller (`scale`) so every column fits
        const at = (scale:number) =>
        {
            const sizeMm = setMm * scale;
            const headerMm = setHeaderMm * scale;
            const rowH = sizeMm * (o.rowHeight ?? (compact ? Math.min(preset.rowHeight, COMPACT_ROW_HEIGHT)
                                        : anyUnder ? Math.max(preset.rowHeight, 3.6) : preset.rowHeight));
            const layout = this._layout(rows, columns, footer, { compact, wMm, sizeMm, headerMm, padMm: (o.padding ?? setMm * 0.7) * scale, preset, rowH });
            return { scale, sizeMm, headerMm, rowH, ...layout };
        };
        // Too narrow for its text: the text gets smaller, as much as it takes, never cut off. What
        // the columns need grows with the size, except the widths given; those alone too wide, it stays.
        const given = at(1);
        const scalable = given.need - given.givenMm;
        const wide = (given.need > wMm + 1e-6 && scalable > 0 && wMm > given.givenMm)
            ? at((wMm - given.givenMm) / scalable * (1 - 1e-9))
            : given;

        // the whole of it at those cells: the header, the title and the caption around the rows
        const whole = (cells: ReturnType<typeof at>) =>
        {
            const { sizeMm, headerMm, rowH } = cells;
            const headH = (o.header !== false) ? Math.max(headerMm * 2.2, sizeMm * preset.header.size * 2.2) : 0;
            // the title and the caption keep their size: they are not in the columns
            const title = textOf(o.title ?? this._tableStyle?.title);
            const titleMm = title ? (title.size !== undefined ? pointsToMm(title.size) : setMm * 1.3) : 0;
            const caption = textOf(o.caption ?? this._tableStyle?.caption);
            const captionMm = caption ? (caption.size !== undefined ? pointsToMm(caption.size) : setMm * 0.8) : 0;
            const top0 = title ? titleMm * 1.9 : 0;
            const end = top0 + headH + cells.rowHs.reduce((a, b) => a + b, 0) + footer.length * rowH;
            return { preset, columns, headH, title, titleMm, caption, captionMm, footer, top0, end, compact, ...cells,
                height: end + (caption ? captionMm * 2.4 : 0.5) };
        };
        const drawn = whole(wide);
        if(!fit){ return drawn; }

        // Too high for its room, even with a line a row: the text gets smaller still, to the
        // smallest that reads (TABLE_MIN_TEXT_MM). Still too high: it says so.
        const room = this._roomMm();
        if(!(drawn.height > room + 1e-6)){ return drawn; }
        const floor = Math.min(wide.scale, TABLE_MIN_TEXT_MM / setMm);
        const tries = Array.from({ length: 24 }, (_v, k) => wide.scale * Math.pow(0.95, k + 1)).filter(s => s > floor).concat([floor]);
        // tried from the biggest down, and only until one fits
        const fits = tries.reduce((found: ReturnType<typeof whole> | null, s) => found ?? [whole(at(s))].find(t => t.height <= room + 1e-6) ?? null, null);
        if(fits){ return fits; }
        // even the smallest does not fit: smaller text would only be harder to read, so it stays
        const smallest = whole(at(floor));
        const say = `Table "${this.name}": ${Math.round(drawn.height)} mm high (${Math.round(smallest.height)} mm at its smallest text) in ${Math.round(room)} mm of room`;
        if(this._warnedHigh !== say)
        {
            this._warnedHigh = say;
            console.warn(`${say}. Give it more room, or fewer rows`);
        }
        return drawn;
    }

    /** Its width in mm, as placed on its page */
    _widthMm():number
    {
        const page:any = this._page;
        if(!page?._width){ return 0; }
        const pageW = convertValueFromToUnit(page._width, page._units, 'mm');
        const contentW = pageW - 2 * pageW * (page._padding?.[0] ?? 0);
        return (this._width ?? 0) * (this._widthRelativeTo === 'page' ? pageW : contentW);
    }

    /** Which columns are drawn and how wide, and how high each row is (a wrapped cell makes it higher) */
    _layout(rows:Array<Record<string, any>>, columns:Array<DrawnColumn>, footer:Array<ComputedFooterRow>,
        m:{ compact:boolean, wMm:number, sizeMm:number, headerMm:number, padMm:number, preset:Preset, rowH:number })
    {
        const o = this._options;
        const { compact, sizeMm, wMm } = m;
        const subMm = sizeMm * 0.82;
        const PAD = m.padMm;
        const charW = 0.6;
        const headerOption = (typeof o.header === 'object') ? o.header : {};
        const uppercase = headerOption.uppercase ?? m.preset.header.uppercase;

        // compact: a column written under another gets a column of its own, right after it, grey and small
        const shown = compact
            ? columns.filter(c => !columns.some(other => other.under === c.key)).flatMap(c =>
            {
                const under = c.under ? columns.find(u => u.key === c.under) : undefined;
                return under ? [{ ...c, under: undefined }, { ...under, muted: true, small: true }] : [c];
            })
            : columns.filter(c => !columns.some(other => other.under === c.key));
        const textMm = (c:DrawnColumn) => c.small ? subMm : sizeMm;
        const cellText = (c: DrawnColumn, v: any) => this._cellText(c.unit, v, c.format);
        const headText = (c: DrawnColumn) => uppercase ? c.label.toUpperCase() : c.label;
        // A wrapped column puts its pieces (between commas, or its words) on as many lines as it
        // needs. Not with another column written under it: that cell has its two lines already
        const wraps = (c: DrawnColumn) => !!c.wrap && !c.under;
        const lineMm = (c: DrawnColumn) => textMm(c) * 1.3;
        const charMm = (c: DrawnColumn) => charW * textMm(c) * (c.bold ? 1.08 : 1);
        const piecesOf = (c: DrawnColumn, value: string) => (c.wrap === 'words') ? value.split(/\s+/) : value.split(/(?<=,)\s*/);
        // the lines of a wrapped cell: its pieces, as many on a line as fit
        const linesOf = (c: DrawnColumn, value: string, colW: number): Array<string> =>
        {
            if(!wraps(c)){ return [value]; }
            const max = Math.max(4, Math.floor((colW - 2 * PAD) / charMm(c) + 1e-6));
            return piecesOf(c, value).reduce((lines: Array<string>, piece) =>
            {
                const last = lines[lines.length - 1];
                return (last !== undefined && (last + ' ' + piece).length <= max) ? [...lines.slice(0, -1), last + ' ' + piece] : [...lines, piece];
            }, []);
        };
        // a wrapped column asks for no more than its widest piece
        const widest = (c: DrawnColumn, v: string) => wraps(c) ? Math.max(...piecesOf(c, v).map(t => t.length)) : v.length;

        const natural = shown.map(c => c.badge ? sizeMm * (compact ? 2 : 2.8) : PAD * 2 + charW * Math.max(
            headText(c).length * m.headerMm,
            ...rows.map(r => widest(c, cellText(c, r[c.key])) * textMm(c) * (c.bold ? 1.08 : 1)),
            ...footer.map(f => cellText(c, f.values?.[c.key]).length * sizeMm * 1.08),
            ...(c.under ? rows.map(r => cellText(c, r[c.under!]).length * subMm) : [])));
        const given = shown.map(c => widthMm(c.width, wMm));
        const givenMm = shown.reduce((s, _c, i) => s + (given[i] ?? 0), 0);
        const fixed = shown.reduce((s, c, i) => s + (given[i] ?? (c.badge ? natural[i]! : 0)), 0);
        const flex = shown.reduce((s, c, i) => s + (given[i] === undefined && !c.badge ? natural[i]! : 0), 0);
        // the rest share what is left by their content; when it is too little, a column that fits in
        // its share keeps what it needs (a count, a size) and the wider ones share the rest
        const room = Math.max(0, wMm - fixed);
        const free = shown.map((c, i) => i).filter(i => given[i] === undefined && !shown[i]!.badge);
        // a grey column (a part's product) is the first to give way
        const weight = (i: number) => shown[i]!.muted ? 0.6 : 1;
        const share = (open: Array<number>, left: number): Map<number, number> =>
        {
            const unit = left / Math.max(1e-9, open.reduce((t, i) => t + weight(i), 0));
            const small = open.filter(i => natural[i]! <= unit * weight(i));
            if(!small.length){ return new Map(open.map(i => [i, unit * weight(i)])); }
            const rest = share(open.filter(i => !small.includes(i)), left - small.reduce((t, i) => t + natural[i]!, 0));
            return new Map([...small.map(i => [i, natural[i]!] as [number, number]), ...rest]);
        };
        const fair = flex > room ? share(free, room) : null;

        // Room to spare: it goes where it makes the table lowest. Every column starts at what it
        // needs; then, step by step, a wrapped column widens to where it puts another piece on a
        // line of one of its cells, the one that saves the most height for its width. What is
        // left after that goes to all by their content.
        const wrapped = fair ? [] : free.filter(i => wraps(shown[i]!));
        // How a cell wraps depends only on how many characters go on a line: everything below works
        // in that whole number, its line counts kept per column and count, so trying a width is cheap
        const charsAt = (c: DrawnColumn, w: number) => Math.max(4, Math.floor((w - 2 * PAD) / charMm(c) + 1e-6));
        const widthAt = (c: DrawnColumn, chars: number) => PAD * 2 + charMm(c) * chars;
        const pieceLengths = new Map(wrapped.map(i => [i, rows.map(r => piecesOf(shown[i]!, cellText(shown[i]!, r[shown[i]!.key])).map(t => t.length))] as [number, Array<Array<number>>]));
        const counted = new Map<string, Array<number>>();
        const linesAt = (i: number, chars: number): Array<number> =>
        {
            const key = `${i}|${chars}`;
            const known = counted.get(key);
            if(known){ return known; }
            // as linesOf: a piece joins the line before it (with a space) while that stays within `chars`
            const counts = pieceLengths.get(i)!.map(lengths => lengths.reduce((acc, len, k) =>
                (k > 0 && acc.line + 1 + len <= chars) ? { n: acc.n, line: acc.line + 1 + len } : { n: acc.n + 1, line: len }, { n: 0, line: 0 }).n);
            counted.set(key, counts);
            return counts;
        };
        const rowsHeight = (chars: Map<number, number>) => rows.reduce((sum, _r, ri) => sum + Math.max(m.rowH, ...wrapped.map(i =>
        {
            const n = linesAt(i, chars.get(i)!)[ri]!;
            return n > 1 ? m.rowH + (n - 1) * lineMm(shown[i]!) : 0;
        })), 0);
        // the counts at which a run of a cell's pieces just fits on one line
        const stops = new Map(wrapped.map(i => [i, [...new Set(pieceLengths.get(i)!.flatMap(lengths =>
            lengths.flatMap((_l, a) => lengths.slice(a).map((_q, k) => lengths.slice(a, a + k + 1).reduce((t, l) => t + l, 0) + k))))].sort((a, b) => a - b)] as [number, Array<number>]));
        const STOPS_TRIED = 12;
        const grow = (chars: Map<number, number>, left: number): Map<number, number> =>
        {
            const now = rowsHeight(chars);
            const best = wrapped.flatMap(i =>
            {
                const c = shown[i]!, from = Math.max(natural[i]!, widthAt(c, chars.get(i)!));
                return stops.get(i)!.filter(n => n > chars.get(i)! && widthAt(c, n) - from <= left + 1e-6).slice(0, STOPS_TRIED).map(n =>
                {
                    const next = new Map(chars).set(i, n);
                    return { next, cost: widthAt(c, n) - from, gain: now - rowsHeight(next) };
                });
            }).filter(t => t.gain > 1e-6).sort((a, b) => b.gain / b.cost - a.gain / a.cost)[0];
            return best ? grow(best.next, left - best.cost) : chars;
        };
        // a wrapped column starts at the characters its narrowest width holds, and grows by whole ones
        const start = new Map(wrapped.map(i => [i, charsAt(shown[i]!, natural[i]!)]));
        const ended = wrapped.length ? grow(start, room - flex) : start;
        const grown = natural.map((n, i) => ended.has(i) ? Math.max(n!, widthAt(shown[i]!, ended.get(i)!)) : n!);
        const grownFlex = free.reduce((s, i) => s + grown[i]!, 0);
        const colWs = shown.map((c, i) => given[i] ?? (c.badge ? natural[i]!
            : fair ? fair.get(i)! : room * grown[i]! / (grownFlex || 1)));
        const colXs = colWs.map((_, i) => colWs.slice(0, i).reduce((a, b) => a + b, 0));
        const width = colWs.reduce((a, b) => a + b, 0);

        const cellLines = rows.map(r => shown.map((c, i) => linesOf(c, cellText(c, r[c.key]), colWs[i]!)));
        const rowHs = cellLines.map(cells => Math.max(m.rowH, ...cells.map((lines, i) => lines.length > 1
            ? m.rowH + (lines.length - 1) * lineMm(shown[i]!) : 0)));
        // what the columns need, for the size of the text: the widths given, and what the others need
        // for their text; a description (wrapped between its words) on its line, as a list may not be
        const oneLineMm = (c: DrawnColumn) => PAD * 2 + charMm(c) * Math.max(0, ...rows.map(r => cellText(c, r[c.key]).length));
        const need = fixed + free.reduce((s, i) => s + ((shown[i]!.wrap === 'words' && wraps(shown[i]!)) ? Math.max(natural[i]!, oneLineMm(shown[i]!)) : natural[i]!), 0);
        return { shown, colWs, colXs, width, rowHs, cellLines, subMm, PAD, charW, textMm, lineMm, need, givenMm };
    }

    /** One line a row: when asked, or ('auto') when the table would not fit as it is */
    _isCompact():boolean
    {
        const c = this._options?.compact;
        if(c === true || c === false){ return c; }
        if(!(this._data ?? []).length){ return false; }
        return this._metrics(false, this._widthMm(), false).height > this._roomMm() + 1e-6;
    }

    /** The height the table has, in mm: its own, or with height 'auto' what is left between where it
     *  is placed and what is under (and over) it: the next container in its columns (the title
     *  block), else the edge of the page's content area */
    _roomMm():number
    {
        const page:any = this._page;
        if(!page?._height || !page?._width){ return Infinity; }
        const pageH = convertValueFromToUnit(page._height, page._units, 'mm');
        const pageW = convertValueFromToUnit(page._width, page._units, 'mm');
        const contentH = pageH - 2 * pageH * (page._padding?.[1] ?? 0);
        const contentW = pageW - 2 * pageW * (page._padding?.[0] ?? 0);
        if(!this._heightAuto)
        {
            const base = (this._heightRelativeTo === 'page') ? pageH : contentH;
            return (this._height ?? 0) * base || Infinity;
        }
        // as Container.toSVG places them, in mm from the top left of the content area (y down)
        const boxOf = (c:any) =>
        {
            const w = (c._width ?? 0) * (c._widthRelativeTo === 'page' ? pageW : contentW);
            const h = (c._height ?? 0) * (c._heightRelativeTo === 'page' ? pageH : contentH);
            const ax = (c._position?.[0] ?? 0) * contentW, ay = (1 - (c._position?.[1] ?? 1)) * contentH;
            const x0 = ax - (c._pivot?.[0] ?? 0) * w, y0 = ay - (1 - (c._pivot?.[1] ?? 1)) * h;
            return { x0, x1: x0 + w, y0, y1: y0 + h, ay };
        };
        const me = boxOf(this);
        // (a container still to be placed below or beside another is not in the way yet: Page._layout)
        const others = (page._containers ?? []).filter((c:any) => c !== this && !c._heightAuto && !c._widthAuto && !c._flowPending)
            .map(boxOf).filter(b => b.x1 > me.x0 + 1e-6 && b.x0 < me.x1 - 1e-6);
        const below = Math.min(contentH, ...others.filter(b => b.y0 >= me.ay - 1e-6).map(b => b.y0)) - me.ay;
        const above = me.ay - Math.max(0, ...others.filter(b => b.y1 <= me.ay + 1e-6).map(b => b.y1));
        const pivot = this._pivot?.[1] ?? 1;
        return Math.min(pivot > 0 ? below / pivot : Infinity, pivot < 1 ? above / (1 - pivot) : Infinity);
    }

    /** height('auto'), the default: as high as its rows, title and caption */
    _autoSizeMm(wMm:number, hMm:number):[number, number]
    {
        if(!this._heightAuto){ return [wMm, hMm]; }
        this._resolve();
        return [wMm, this._metrics(this._isCompact(), wMm).height];
    }

    async _toSVGContent(_ctx: PageSVGContext, wMm: number, _hMm: number): Promise<string>
    {
        this._resolve();
        const rows = (this._data ?? []) as Array<Record<string, any>>;
        if (!Array.isArray(rows) || rows.length === 0) { return ''; }

        const o = this._options;
        const presetName = o.style ?? 'clean';
        const m = this._metrics(this._isCompact(), wMm);
        const { preset, sizeMm, rowH, headH, footer, title, titleMm, caption, captionMm, top0, end, compact } = m;
        const fmt = (n: number) => +n.toFixed(3);
        const font = SVG_TEXT_FONT_FAMILY;

        // text
        const color = colorOf(o.font?.color ?? o.fontcolor) ?? this.DEFAULT_FONT_COLOR;
        const PAD = m.PAD;

        // header, footer, lines
        const headerOption = (typeof o.header === 'object') ? o.header : {};
        const showHeader = o.header !== false;
        const header = {
            fill: headerOption.fill ?? preset.header.fill,
            color: colorOf(headerOption.color) ?? preset.header.color,
            uppercase: headerOption.uppercase ?? preset.header.uppercase,
            sizeMm: m.headerMm,
            bold: headerOption.bold ?? preset.header.bold,
        };
        const borders = resolveBorders(o.borders, preset);

        // columns: which, in what order, how wide (see _layout)
        const { shown, colWs, colXs, width, rowHs, cellLines, subMm, charW, textMm, lineMm } = m;
        const cellText = (c: DrawnColumn, v: any) => this._cellText(c.unit, v, c.format);
        const headText = (c: DrawnColumn) => header.uppercase ? c.label.toUpperCase() : c.label;

        const out: Array<string> = [];
        const hLine = (y: number, w: number, stroke: string) =>
            out.push(`<line x1="0" y1="${fmt(y)}" x2="${fmt(width)}" y2="${fmt(y)}" stroke="${stroke}" stroke-width="${w}"/>`);
        const text = (x: number, y: number, value: string, t: { size: number, color: string, bold?: boolean, align?: Align, cls: string }) =>
            out.push(`<text class="${t.cls}" x="${fmt(x)}" y="${fmt(y)}" font-family="${font}" font-size="${fmt(t.size)}" fill="${escapeXml(t.color)}"`
                + `${t.bold ? ' font-weight="bold"' : ''}${t.align === 'right' ? ' text-anchor="end"' : t.align === 'center' ? ' text-anchor="middle"' : ''}>${escapeXml(value)}</text>`);
        // a text no wider than `room` (mm): cut off with '…' where it would run into the next column.
        // Only with widths given too narrow: otherwise the text got smaller until it fits (_metrics).
        const fit = (value: string, room: number, size: number, bold?: boolean) =>
        {
            const max = Math.floor(room / (charW * size * (bold ? 1.08 : 1)) + 1e-6);
            return (value.length <= max || max < 2) ? value : value.slice(0, Math.max(1, max - 1)).trimEnd() + '…';
        };
        const anchorX = (i: number, align: Align) => align === 'right' ? colXs[i]! + colWs[i]! - PAD : align === 'center' ? colXs[i]! + colWs[i]! / 2 : colXs[i]! + PAD;
        const baseline = (top: number, h: number, size: number) => top + h / 2 + size * 0.35;

        // title
        if(title)
        {
            const x = title.align === 'right' ? width : title.align === 'center' ? width / 2 : 0;
            text(x, titleMm, title.text, { size: titleMm, color: colorOf(title.color) ?? color, bold: title.bold ?? true, align: title.align, cls: 'table-title' });
        }

        // header
        if(showHeader)
        {
            if(header.fill){ out.push(`<rect x="0" y="${fmt(top0)}" width="${fmt(width)}" height="${fmt(headH)}" fill="${escapeXml(header.fill)}"/>`); }
            shown.forEach((c, i) => text(anchorX(i, c.align), baseline(top0, headH, header.sizeMm), headText(c),
                { size: header.sizeMm, color: header.color, bold: header.bold, align: c.align, cls: 'head' }));
        }
        const bodyTop = top0 + headH;

        // body
        const rowTops = rowHs.map((_, ri) => bodyTop + rowHs.slice(0, ri).reduce((a, b) => a + b, 0));
        rows.forEach((row, ri) =>
        {
            const top = rowTops[ri]!, h = rowHs[ri]!;
            if(o.zebra && ri % 2 === 1){ out.push(`<rect x="0" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(h)}" fill="${escapeXml(o.zebra)}"/>`); }
            shown.forEach((c, i) =>
            {
                const value = cellText(c, row[c.key]);
                const size = textMm(c), colour = c.muted ? MUTED : c.color, cls = c.muted ? 'cell under' : 'cell';
                if(c.badge)
                {
                    if(!value){ return; }
                    const cx = colXs[i]! + colWs[i]! / 2, cy = top + h / 2, letter = sizeMm * (compact ? 0.7 : 0.92);
                    out.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(sizeMm * (compact ? 0.68 : 0.95))}" fill="${escapeXml(c.color)}"/>`);
                    text(cx, cy + letter * 0.35, value, { size: letter, color: '#ffffff', bold: true, align: 'center', cls: 'cell badge' });
                    return;
                }
                if(c.under)
                {
                    // the value, and under it the other column, smaller and grey
                    const mid = top + (h - rowH) / 2;
                    text(anchorX(i, c.align), mid + rowH * 0.44, fit(value, colWs[i]! - 2 * PAD, sizeMm, c.bold), { size: sizeMm, color: c.color, bold: c.bold, align: c.align, cls: 'cell' });
                    text(anchorX(i, c.align), mid + rowH * 0.44 + subMm * 1.35, fit(cellText(c, row[c.under]), colWs[i]! - 2 * PAD, subMm), { size: subMm, color: MUTED, align: c.align, cls: 'cell under' });
                    return;
                }
                const lines = cellLines[ri]![i]!;
                if(lines.length > 1)
                {
                    // a list on more lines, as a block in the middle of the row
                    const first = top + (h - lines.length * lineMm(c)) / 2 + lineMm(c) / 2 + size * 0.35;
                    lines.forEach((line, k) => text(anchorX(i, c.align), first + k * lineMm(c), line, { size, color: colour, bold: c.bold, align: c.align, cls }));
                    return;
                }
                text(anchorX(i, c.align), baseline(top, h, size), fit(value, colWs[i]! - 2 * PAD, size, c.bold), { size, color: colour, bold: c.bold, align: c.align, cls });
            });
        });

        // footers: the totals, bold
        const bodyEnd = bodyTop + rowHs.reduce((a, b) => a + b, 0);
        footer.forEach((f, fi) =>
        {
            const top = bodyEnd + fi * rowH;
            if(f.fill){ out.push(`<rect x="0" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(rowH)}" fill="${escapeXml(f.fill)}"/>`); }
            shown.forEach((c, i) => c.badge ? null : text(anchorX(i, c.align), baseline(top, rowH, sizeMm), cellText(c, f.values?.[c.key]),
                { size: sizeMm, color: c.color, bold: f.bold !== false, align: c.align, cls: 'cell footer' }));
        });

        // lines: between the rows, under the header, above the totals, between the columns, around
        const rowLines = rowTops.slice(1);
        if(borders.horizontal){ rowLines.forEach(y => hLine(y, borders.width, borders.horizontalColor)); }
        footer.forEach((f, fi) =>
        {
            const y = bodyEnd + fi * rowH;
            if(fi === 0 || f.line || borders.horizontal){ hLine(y, (fi === 0 || f.line) ? borders.outerWidth : borders.width, (fi === 0 || f.line) ? borders.outerColor : borders.horizontalColor); }
        });
        if(showHeader && (borders.outer || borders.horizontal)){ hLine(bodyTop, presetName === 'clean' ? borders.outerWidth * 0.45 : borders.outerWidth, borders.outerColor); }
        if(borders.vertical)
        {
            colXs.slice(1).forEach(x => out.push(`<line x1="${fmt(x)}" y1="${fmt(top0)}" x2="${fmt(x)}" y2="${fmt(end)}" stroke="${borders.verticalColor}" stroke-width="${borders.width}"/>`));
        }
        if(borders.outer)
        {
            hLine(top0, borders.outerWidth, borders.outerColor);
            hLine(end, borders.outerWidth, borders.outerColor);
            if(borders.vertical)
            {
                [0, width].forEach(x => out.push(`<line x1="${fmt(x)}" y1="${fmt(top0)}" x2="${fmt(x)}" y2="${fmt(end)}" stroke="${borders.outerColor}" stroke-width="${borders.outerWidth}"/>`));
            }
        }

        // caption
        if(caption)
        {
            const capMm = captionMm;
            const align = caption.align ?? 'right';
            const x = align === 'right' ? width : align === 'center' ? width / 2 : 0;
            text(x, end + capMm * 1.9, caption.text, { size: capMm, color: colorOf(caption.color) ?? MUTED, bold: caption.bold, align, cls: 'table-caption' });
        }

        return `<g class="table table-${presetName}">${out.join('')}</g>`;
    }

    /** The columns as drawn: from the rows, picked and ordered by `columns` when it is a list;
     *  their look from the Calc table's style, then from `columns` */
    _columns(rows:Array<Record<string, any>>, preset:Preset):Array<DrawnColumn>
    {
        const o = this._options;
        const keys = Object.keys(rows[0] ?? {});
        const picked = Array.isArray(o.columns) ? o.columns.filter(c => keys.includes(c)) : keys;
        const own = (Array.isArray(o.columns) ? {} : (o.columns ?? {})) as Record<string, DocTableColumn>;
        const calc = this._tableStyle?.columns ?? {};
        const color = colorOf(o.font?.color ?? o.fontcolor) ?? this.DEFAULT_FONT_COLOR;
        const numeric = (key:string) => rows.every(r => r[key] === '' || r[key] === null || r[key] === undefined || typeof r[key] === 'number');
        // a column written under another is drawn there, also when the list did not pick it
        const under = (key:string) => own[key]?.under ?? calc[key]?.under;
        return [...new Set([...picked, ...picked.map(under).filter((k): k is string => !!k && keys.includes(k))])].map(key =>
        {
            const c = { ...(calc[key] ?? {}), ...(own[key] ?? {}) } as DocTableColumn & { format?: string };
            const unit = (own[key]?.unit ?? o.units?.[key]) as ModelUnits | undefined;
            return {
                key,
                label: this._translator ? this._translator.text(c.label ?? this._headerText(key, unit)) : (c.label ?? this._headerText(key, unit)),
                align: c.align ?? (preset.numbersRight && numeric(key) ? 'right' : 'left'),
                color: colorOf(c.color) ?? color,
                bold: c.bold ?? false,
                unit,
                badge: c.badge === true,
                under: under(key) && keys.includes(under(key)!) ? under(key) : undefined,
                width: c.width,
                format: c.format,
                small: c.small === true,
                wrap: (c.wrap === 'words') ? 'words' : c.wrap === true,
            };
        });
    }

    /** A cell as text. A number in a column with a unit is written the imperial way when the
     *  document is imperial; metric keeps it as it is, in the unit its header names. */
    _cellText(unit:ModelUnits|undefined, val:any, format?:string):string
    {
        if(isLengthUnit(unit) && typeof val === 'number' && this._unitSystem() === 'imperial')
        {
            return formatFromUnit(val, unit, 'imperial');
        }
        // a number format of the column, as the workbook has it ('#,##0.00')
        return (format ? formatNumber(val, format, this._tableStyle?.locale) : null) ?? String(val ?? '');
    }

    /** A column header. A metric length column names its unit, which its cells leave out:
     *  'length (mm)'. Imperial values carry their own marks. */
    _headerText(col:string, unit?:ModelUnits):string
    {
        return (isLengthUnit(unit) && this._unitSystem() === 'metric') ? `${col} (${unit})` : col;
    }

    _unitSystem():UnitSystem
    {
        return this._page?._doc?.resolveUnitSystem() ?? DOC_UNIT_SYSTEM_DEFAULT;
    }

    //// OUTPUT: DATA ////

    async toData():Promise<ContainerData> // TODO
    {
        this._resolve();
        return {
            ...this._toContainerData(),
            content: {
                data: this._data,
                footer: this._footerRows,
                settings: { ...this._options, ...(this._tableStyle ? { tableStyle: this._tableStyle } : {}) },
            } as ContainerContent,
        }
    }
}

//// HELPERS ////

/** A colour as hex, or undefined when none was given */
function colorOf(color?:string|null):string|undefined
{
    return color ? new Color(color).toHex() : undefined;
}

/** A title or caption as text with its look */
function textOf(t?:string|DocTableText|null):DocTableText|null
{
    if(!t){ return null; }
    return typeof t === 'string' ? { text: t } : (t.text ? t : null);
}

/** A column's width in mm: '20mm', '2cm', or a part of the table's width (0.2); undefined: by its content */
function widthMm(width:number|string|undefined, tableMm:number):number|undefined
{
    if(width === undefined || width === null || width === 'auto'){ return undefined; }
    if(typeof width === 'number'){ return width <= 1 ? width * tableMm : width; }
    const m = String(width).trim().match(/^([\d.]+)\s*(mm|cm|in)?$/);
    if(!m){ return undefined; }
    const value = Number(m[1]);
    return m[2] === 'cm' ? value * 10 : m[2] === 'in' ? value * 25.4 : value;
}

/** The lines of a table: the preset's, with what was asked over them */
function resolveBorders(option:TableContainerOptions['borders'], preset:Preset)
{
    const p = preset.borders;
    const asked:DocTableBorders = option === undefined ? {}
        : option === true || option === 'all' ? { horizontal: true, vertical: true, outer: true }
        : option === false ? { horizontal: false, vertical: false, outer: false }
        : option === 'horizontal' ? { horizontal: true, vertical: false }
        : option === 'vertical' ? { horizontal: false, vertical: true }
        : option;
    const color = colorOf(asked.color);
    return {
        horizontal: asked.horizontal ?? p.horizontal,
        vertical: asked.vertical ?? p.vertical,
        outer: asked.outer ?? p.outer,
        width: asked.width ?? p.width,
        outerWidth: asked.outerWidth ?? p.outerWidth,
        horizontalColor: colorOf(asked.horizontalColor) ?? color ?? p.innerColor,
        verticalColor: colorOf(asked.verticalColor) ?? color ?? p.innerColor,
        outerColor: color ?? p.outerColor,
    };
}
