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
import { block, blocksHeight, growColumns, linesOf, measureCell, textWidth, LINE_HEIGHT, type Block, type Level } from './tableLayout'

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
/** Small text, as a factor of the table's: sizes, and a column written under another */
const SMALL = 0.82;
/** A table stays at two lines a row while its text is at least this part of what one line a row allows */
const COMPACT_GAIN = 0.75;

/** The cells of a table measured, in ems of its text: the same for every size of it */
interface Measured
{
    shown: Array<DrawnColumn>;
    /** The text of each cell: one block, or two with another column under it */
    blocks: Array<Array<Array<Block>>>;
    levels: Array<Array<Array<Level> | null>>;
    /** The width each column needs, with its padding */
    natural: Array<number>;
    pad: number;
    /** The height of a row, and what of it is not text */
    row: number;
    rowPad: number;
    header: number;
}

//// MAIN CLASS ////

export class Table extends Container
{
    DEFAULT_FONT_SIZE = 7; // in points
    /** The last warning that it does not fit its room (see _metrics) */
    _warnedHigh:string|null = null;
    _keptFor:{ of:Array<unknown>, values:Map<string, unknown> }|null = null;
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

    /** Its title or caption in the user's language, by what it says, as its cells */
    _localizeText(t:DocTableText|null):DocTableText|null
    {
        return (t && this._translator) ? { ...t, text: this._translator.text(t.text) } : t;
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
     *
     *  The text has the size it was given when every column then has the width it needs (its longest
     *  piece: see DocTableColumn.wrap) and the table fits its room in height; else it is smaller, as
     *  much as it takes, and never cut off. A cell first goes on more lines.
     *  @param compact one line a row (see TableContainerOptions.compact); default as it is drawn
     *  @param warn say it when even the smallest text does not fit */
    _metrics(compact:boolean = this._isCompact(), wMm:number = this._widthMm(), warn:boolean = true)
    {
        const room = this._roomMm();
        const m = this._kept(`metrics|${compact}|${wMm}|${room}`, () => this._fitted(compact, wMm, room));
        if(warn && m.tooHigh && this._warnedHigh !== m.tooHigh)
        {
            this._warnedHigh = m.tooHigh;
            console.warn(`${m.tooHigh}. Give it more room, or fewer rows`);
        }
        return m;
    }

    /** What was worked out for the rows and the look it has now: a page asks several times */
    _kept<T>(key:string, make:() => T):T
    {
        const of = [this._data, this._footerRows, this._options, this._tableStyle, this._translator, this._unitSystem()];
        if(!this._keptFor || of.some((v, i) => v !== this._keptFor!.of[i])){ this._keptFor = { of, values: new Map() }; }
        const { values } = this._keptFor;
        if(!values.has(key)){ values.set(key, make()); }
        return values.get(key) as T;
    }

    _fitted(compact:boolean, wMm:number, room:number)
    {
        const o = this._options;
        const preset = PRESETS[o.style ?? 'clean'] ?? PRESETS.clean;
        const setMm = pointsToMm(convertTextHeightUnitsToFontPoints(o.font?.size ?? o.fontsize ?? this.DEFAULT_FONT_SIZE));
        const footer = (o.footer === false) ? [] : this._footerRows;
        const cells = this._kept(`cells|${compact}`, () => this._measure(compact, setMm, preset, footer));
        const given = cells.shown.map(c => widthMm(c.width, wMm));
        const givenMm = given.reduce<number>((s, w) => s + (w ?? 0), 0);

        // the title and the caption keep their size: they are not in the columns
        const title = this._localizeText(textOf(o.title ?? this._tableStyle?.title));
        const titleMm = title ? (title.size !== undefined ? pointsToMm(title.size) : setMm * 1.3) : 0;
        const caption = this._localizeText(textOf(o.caption ?? this._tableStyle?.caption));
        const captionMm = caption ? (caption.size !== undefined ? pointsToMm(caption.size) : setMm * 0.8) : 0;
        const top0 = title ? titleMm * 1.9 : 0;

        const at = (scale:number) =>
        {
            const sizeMm = setMm * scale;
            const headerMm = cells.header * sizeMm;
            const rowH = cells.row * sizeMm;
            const headH = (o.header !== false) ? Math.max(headerMm * 2.2, sizeMm * preset.header.size * 2.2) : 0;
            const layout = this._layout(cells, given, wMm, sizeMm);
            const end = top0 + headH + layout.rowHs.reduce((a, b) => a + b, 0) + footer.length * rowH;
            return { scale, sizeMm, headerMm, rowH, headH, preset, title, titleMm, caption, captionMm, footer, top0, end, compact, shown: cells.shown,
                ...layout, height: end + (caption ? captionMm * 2.4 : 0.5), tooHigh: null as string|null };
        };

        // Too narrow for what the columns need: the text gets smaller. What they need grows with the
        // size, except the widths given; those alone too wide, it stays.
        const neededMm = cells.natural.reduce((s, w, i) => s + (given[i] === undefined ? w : 0), 0) * setMm;
        const widest = (wMm > givenMm && neededMm > wMm - givenMm) ? (wMm - givenMm) / neededMm * (1 - 1e-9) : 1;
        const wide = at(widest);
        if(!(wide.height > room + 1e-6)){ return wide; }

        // Too high for its room: the text gets smaller still, to the smallest that reads
        // (TABLE_MIN_TEXT_MM). Does even that not fit, then smaller text would only be harder to
        // read: it stays as it was, and says it.
        const floor = Math.min(widest, TABLE_MIN_TEXT_MM / setMm);
        const smallest = at(floor);
        if(smallest.height > room + 1e-6)
        {
            return { ...wide, tooHigh: `Table "${this.name}": ${Math.round(wide.height)} mm high (${Math.round(smallest.height)} mm at its smallest text) in ${Math.round(room)} mm of room` };
        }
        // the biggest that fits, between one that does and one that does not
        const between = (fits:ReturnType<typeof at>, tooBig:number, tries:number):ReturnType<typeof at> =>
        {
            if(tries === 0 || tooBig - fits.scale < 0.01){ return fits; }
            const mid = at((fits.scale + tooBig) / 2);
            return (mid.height <= room + 1e-6) ? between(mid, tooBig, tries - 1) : between(fits, mid.scale, tries - 1);
        };
        return between(smallest, widest, 7);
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

    /** Which columns are drawn, and how much room the text of each cell asks */
    _measure(compact:boolean, setMm:number, preset:Preset, footer:Array<ComputedFooterRow>):Measured
    {
        const o = this._options;
        const rows = (this._data ?? []) as Array<Record<string, any>>;
        const columns = rows.length ? this._columns(rows, preset) : [];
        const headerOption = (typeof o.header === 'object') ? o.header : {};
        const header = headerOption.size !== undefined ? pointsToMm(headerOption.size) / setMm : preset.header.size;
        const uppercase = headerOption.uppercase ?? preset.header.uppercase;
        const pad = (o.padding ?? setMm * 0.7) / setMm;

        // compact: a column written under another gets a column of its own, right after it, grey and small
        const top = columns.filter(c => !columns.some(other => other.under === c.key));
        const lower = new Map(columns.filter(c => c.under).map(c => [c.key, columns.find(u => u.key === c.under)!]));
        const shown = compact
            ? top.flatMap(c => lower.has(c.key) ? [{ ...c, under: undefined }, { ...lower.get(c.key)!, muted: true, small: true }] : [c])
            : top;
        const blocks = rows.map(row => shown.map(c =>
        {
            const own = block(this._cellText(c.unit, row[c.key], c.format), { size: c.small && !c.under ? SMALL : 1, bold: c.bold, wrap: c.wrap });
            const u = c.under ? lower.get(c.key)! : null;
            return u ? [own, block(this._cellText(u.unit, row[u.key], u.format), { size: SMALL, wrap: u.wrap })] : [own];
        }));
        const levels = blocks.map(cells => cells.map((cell, i) => shown[i]!.badge ? null : measureCell(cell)));
        const natural = shown.map((c, i) => c.badge ? (compact ? 2 : 2.8) : pad * 2 + Math.max(
            textWidth(uppercase ? c.label.toUpperCase() : c.label, true) * header,
            ...levels.map(cells => cells[i]![0]!.width),
            ...footer.map(f => textWidth(this._cellText(c.unit, f.values?.[c.key], c.format), true))));

        const under = shown.some(c => c.under);
        const row = o.rowHeight ?? (compact ? Math.min(preset.rowHeight, COMPACT_ROW_HEIGHT) : under ? Math.max(preset.rowHeight, 3.6) : preset.rowHeight);
        // the room over and under the text of a row of one line (two with a column under it)
        const rowPad = Math.max(0, row - LINE_HEIGHT * (under ? 1 + SMALL : 1));
        return { shown, blocks, levels, natural, pad, row, rowPad, header };
    }

    /** How wide the columns are and how high each row is, in mm, with text of a size */
    _layout(cells:Measured, given:Array<number|undefined>, wMm:number, sizeMm:number)
    {
        const { shown, blocks, levels, natural, pad, row, rowPad } = cells;
        const free = shown.map((_c, i) => i).filter(i => given[i] === undefined && !shown[i]!.badge);
        const needed = shown.map((_c, i) => given[i] ?? natural[i]! * sizeMm);
        const spare = wMm - needed.reduce((s, w) => s + w, 0);

        // Room to spare goes where it makes the table lowest (growColumns()), what is left after
        // that to all columns by their width. Less than none (the widths given leave too little):
        // the others share what there is, and cut their text off.
        const grown = (spare <= 0) ? needed : growColumns(levels, needed.map(w => w / sizeMm - 2 * pad), shown.map((_c, i) => !free.includes(i)), spare / sizeMm, row - rowPad)
            .map((w, i) => free.includes(i) ? (w + 2 * pad) * sizeMm : needed[i]!);
        const freeMm = free.reduce((s, i) => s + grown[i]!, 0);
        const room = Math.max(0, wMm - (grown.reduce((s, w) => s + w, 0) - freeMm));
        const colWs = grown.map((w, i) => free.includes(i) ? w * room / (freeMm || 1) : w);
        const colXs = colWs.map((_, i) => colWs.slice(0, i).reduce((a, b) => a + b, 0));

        const inner = colWs.map(w => w / sizeMm - 2 * pad);
        const rowHs = blocks.map(rowCells => Math.max(row, rowPad + Math.max(0, ...rowCells.map((cell, i) => shown[i]!.badge ? 0 : blocksHeight(cell, inner[i]!)))) * sizeMm);
        return { colWs, colXs, inner, width: colWs.reduce((a, b) => a + b, 0), rowHs, blocks, padMm: pad * sizeMm };
    }

    /** One line a row: when asked, or ('auto') when the table at two lines does not fit its room,
     *  or only with text much smaller than one line a row allows */
    _isCompact():boolean
    {
        const c = this._options?.compact;
        if(c === true || c === false){ return c; }
        if(!(this._data ?? []).length){ return false; }
        const two = this._metrics(false, this._widthMm(), false);
        if(two.tooHigh){ return true; }
        return two.scale < COMPACT_GAIN && two.scale < COMPACT_GAIN * this._metrics(true, this._widthMm(), false).scale;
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
        const PAD = m.padMm;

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
        const { shown, colWs, colXs, width, rowHs, blocks, inner } = m;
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
            if(textWidth(value, bold) * size <= room + 1e-6){ return value; }
            const left = room / size - textWidth('…', bold);
            const keep = Array.from(value).reduce((acc, ch) =>
            {
                const w = acc.w + textWidth(ch, bold);
                return { w, text: (w <= left) ? acc.text + ch : acc.text };
            }, { w: 0, text: '' }).text;
            return (keep || value.slice(0, 1)).trimEnd() + '…';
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
                if(c.badge)
                {
                    if(!value){ return; }
                    const cx = colXs[i]! + colWs[i]! / 2, cy = top + h / 2, letter = sizeMm * (compact ? 0.7 : 0.92);
                    out.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(sizeMm * (compact ? 0.68 : 0.95))}" fill="${escapeXml(c.color)}"/>`);
                    text(cx, cy + letter * 0.35, value, { size: letter, color: '#ffffff', bold: true, align: 'center', cls: 'cell badge' });
                    return;
                }
                // the lines of its text, and under them those of the column written under it, smaller
                // and grey: together in the middle of the row
                const cell = blocks[ri]![i]!;
                const lines = cell.flatMap((b, k) => linesOf(b, inner[i]!).map(line => ({ line, size: b.size * sizeMm, lower: k > 0 })));
                const textH = lines.reduce((s, l) => s + l.size * LINE_HEIGHT, 0);
                lines.forEach((l, k) =>
                {
                    const before = lines.slice(0, k).reduce((s, b) => s + b.size * LINE_HEIGHT, 0);
                    const y = top + (h - textH) / 2 + before + l.size * (LINE_HEIGHT / 2 + 0.35);
                    const grey = l.lower || c.muted, bold = c.bold && !l.lower;
                    text(anchorX(i, c.align), y, fit(l.line, colWs[i]! - 2 * PAD, l.size, bold),
                        { size: l.size, color: grey ? MUTED : c.color, bold, align: c.align, cls: grey ? 'cell under' : 'cell' });
                });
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
        const calc = this._tableStyle?.columns ?? {};
        // a column the Calc table hides (its values only there for formulas) is drawn when listed only
        const picked = Array.isArray(o.columns) ? o.columns.filter(c => keys.includes(c)) : keys.filter(k => !calc[k]?.hidden);
        const own = (Array.isArray(o.columns) ? {} : (o.columns ?? {})) as Record<string, DocTableColumn>;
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
