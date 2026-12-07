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
import { convertTextHeightUnitsToFontPoints, pointsToMm, escapeXml, SVG_TEXT_FONT_FAMILY } from './utils'
import { Color } from '@archiyou/meshup'
import { isLengthUnit, formatFromUnit } from '../units/UnitConverter'
import { formatNumber } from '../calc/numfmt'
import type { UnitSystem } from '../units/UnitConverter'
import type { ModelUnits } from '../modeler/types'
import { DOC_UNIT_SYSTEM_DEFAULT } from '../constants'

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
}

//// MAIN CLASS ////

export class Table extends Container
{
    DEFAULT_FONT_SIZE = 7; // in points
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
        throw new Error(failed
            ? `Table: no table '${this._ref}' for document "${doc?._name}": its pipeline failed: ${failed.name}: ${failed.message}`
            : `Table: no table '${this._ref}' for document "${doc?._name}": not in Calc, and its pipeline does not return it. Return it, like \`return { ${this._ref}: products.orderTable() }\``);
    }

    /** How high its parts are, in mm: what both drawing it and sizing it to its rows need */
    _metrics()
    {
        const rows = (this._data ?? []) as Array<Record<string, any>>;
        const o = this._options;
        const preset = PRESETS[o.style ?? 'clean'] ?? PRESETS.clean;
        const sizeMm = pointsToMm(convertTextHeightUnitsToFontPoints(o.font?.size ?? o.fontsize ?? this.DEFAULT_FONT_SIZE));
        const headerOption = (typeof o.header === 'object') ? o.header : {};
        const headerMm = headerOption.size !== undefined ? pointsToMm(headerOption.size) : sizeMm * preset.header.size;
        const columns = rows.length ? this._columns(rows, preset) : [];
        const anyUnder = columns.some(c => c.under);
        const rowH = sizeMm * (o.rowHeight ?? (anyUnder ? Math.max(preset.rowHeight, 3.6) : preset.rowHeight));
        const headH = (o.header !== false) ? Math.max(headerMm * 2.2, sizeMm * preset.header.size * 2.2) : 0;
        const title = textOf(o.title ?? this._tableStyle?.title);
        const titleMm = title ? (title.size !== undefined ? pointsToMm(title.size) : sizeMm * 1.3) : 0;
        const caption = textOf(o.caption ?? this._tableStyle?.caption);
        const captionMm = caption ? (caption.size !== undefined ? pointsToMm(caption.size) : sizeMm * 0.8) : 0;
        const footer = (o.footer === false) ? [] : this._footerRows;
        const top0 = title ? titleMm * 1.9 : 0;
        const end = top0 + headH + (rows.length + footer.length) * rowH;
        return { preset, sizeMm, headerMm, columns, rowH, headH, title, titleMm, caption, captionMm, footer, top0, end,
            height: end + (caption ? captionMm * 2.4 : 0.5) };
    }

    /** height('auto'), the default: as high as its rows, title and caption */
    _autoSizeMm(wMm:number, hMm:number):[number, number]
    {
        if(!this._heightAuto){ return [wMm, hMm]; }
        this._resolve();
        return [wMm, this._metrics().height];
    }

    async _toSVGContent(_ctx: PageSVGContext, wMm: number, _hMm: number): Promise<string>
    {
        this._resolve();
        const rows = (this._data ?? []) as Array<Record<string, any>>;
        if (!Array.isArray(rows) || rows.length === 0) { return ''; }

        const o = this._options;
        const presetName = o.style ?? 'clean';
        const m = this._metrics();
        const { preset, sizeMm, rowH, headH, footer, title, titleMm, caption, captionMm, top0, end } = m;
        const fmt = (n: number) => +n.toFixed(3);
        const font = SVG_TEXT_FONT_FAMILY;

        // text
        const color = colorOf(o.font?.color ?? o.fontcolor) ?? this.DEFAULT_FONT_COLOR;
        const PAD = o.padding ?? sizeMm * 0.7;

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

        // columns: which, in what order, and how
        const columns = m.columns;
        const shown = columns.filter(c => !columns.some(other => other.under === c.key));
        const subMm = sizeMm * 0.82;

        // widths: given (mm, or a part of the table), a badge one row high, the rest by content
        const charW = 0.6;
        const cellText = (c: DrawnColumn, v: any) => this._cellText(c.unit, v, c.format);
        const headText = (c: DrawnColumn) => header.uppercase ? c.label.toUpperCase() : c.label;
        const natural = shown.map(c => c.badge ? sizeMm * 2.8 : PAD * 2 + charW * Math.max(
            headText(c).length * header.sizeMm,
            ...rows.map(r => cellText(c, r[c.key]).length * sizeMm * (c.bold ? 1.08 : 1)),
            ...footer.map(f => cellText(c, f.values?.[c.key]).length * sizeMm * 1.08),
            ...(c.under ? rows.map(r => cellText(c, r[c.under!]).length * subMm) : [])));
        const given = shown.map(c => widthMm(c.width, wMm));
        const fixed = shown.reduce((s, c, i) => s + (given[i] ?? (c.badge ? natural[i]! : 0)), 0);
        const flex = shown.reduce((s, c, i) => s + (given[i] === undefined && !c.badge ? natural[i]! : 0), 0);
        const colWs = shown.map((c, i) => given[i] ?? (c.badge ? natural[i]! : Math.max(0, wMm - fixed) * natural[i]! / (flex || 1)));
        const colXs = colWs.map((_, i) => colWs.slice(0, i).reduce((a, b) => a + b, 0));
        const width = colWs.reduce((a, b) => a + b, 0);

        const out: Array<string> = [];
        const hLine = (y: number, w: number, stroke: string) =>
            out.push(`<line x1="0" y1="${fmt(y)}" x2="${fmt(width)}" y2="${fmt(y)}" stroke="${stroke}" stroke-width="${w}"/>`);
        const text = (x: number, y: number, value: string, t: { size: number, color: string, bold?: boolean, align?: Align, cls: string }) =>
            out.push(`<text class="${t.cls}" x="${fmt(x)}" y="${fmt(y)}" font-family="${font}" font-size="${fmt(t.size)}" fill="${escapeXml(t.color)}"`
                + `${t.bold ? ' font-weight="bold"' : ''}${t.align === 'right' ? ' text-anchor="end"' : t.align === 'center' ? ' text-anchor="middle"' : ''}>${escapeXml(value)}</text>`);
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
        rows.forEach((row, ri) =>
        {
            const top = bodyTop + ri * rowH;
            if(o.zebra && ri % 2 === 1){ out.push(`<rect x="0" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(rowH)}" fill="${escapeXml(o.zebra)}"/>`); }
            shown.forEach((c, i) =>
            {
                const value = cellText(c, row[c.key]);
                if(c.badge)
                {
                    if(!value){ return; }
                    const cx = colXs[i]! + colWs[i]! / 2, cy = top + rowH / 2, letter = sizeMm * 0.92;
                    out.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(sizeMm * 0.95)}" fill="${escapeXml(c.color)}"/>`);
                    text(cx, cy + letter * 0.35, value, { size: letter, color: '#ffffff', bold: true, align: 'center', cls: 'cell badge' });
                    return;
                }
                if(c.under)
                {
                    // the value, and under it the other column, smaller and grey
                    text(anchorX(i, c.align), top + rowH * 0.44, value, { size: sizeMm, color: c.color, bold: c.bold, align: c.align, cls: 'cell' });
                    text(anchorX(i, c.align), top + rowH * 0.44 + subMm * 1.35, cellText(c, row[c.under]), { size: subMm, color: MUTED, align: c.align, cls: 'cell under' });
                    return;
                }
                text(anchorX(i, c.align), baseline(top, rowH, sizeMm), value, { size: sizeMm, color: c.color, bold: c.bold, align: c.align, cls: 'cell' });
            });
        });

        // footers: the totals, bold
        const bodyEnd = bodyTop + rows.length * rowH;
        footer.forEach((f, fi) =>
        {
            const top = bodyEnd + fi * rowH;
            if(f.fill){ out.push(`<rect x="0" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(rowH)}" fill="${escapeXml(f.fill)}"/>`); }
            shown.forEach((c, i) => c.badge ? null : text(anchorX(i, c.align), baseline(top, rowH, sizeMm), cellText(c, f.values?.[c.key]),
                { size: sizeMm, color: c.color, bold: f.bold !== false, align: c.align, cls: 'cell footer' }));
        });

        // lines: between the rows, under the header, above the totals, between the columns, around
        const rowLines = rows.map((_, ri) => bodyTop + ri * rowH).slice(1);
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
