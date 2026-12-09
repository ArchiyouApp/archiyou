/**
 *  chart/draw.ts
 *      A chart as SVG in mm, from its spec (types.ts, ChartSpec): no DOM, no library. What
 *      Chart._toSVGContent() puts in its box of w x h mm, so the app and the PDF show the same.
 *
 *      line     values over x, with dashed and bold series, extra grid lines, gaps where a value is null
 *      bar      a bar per category per series: side by side, stacked (negative downwards), horizontal
 *      scatter  points with labels, a threshold line
 *      pie      parts of a whole, at most a few: the smallest are joined as 'other'
 *
 *      Colours in a fixed order (by series, never by rank), a legend from two series on that wraps
 *      to the width, nice axis ticks, one y axis, thin marks with rounded data ends, a white seam
 *      between stacked parts, text in text colours (never a series colour), a <title> per mark.
 */

import type { ChartSpec, ChartLineSpec, ChartBarSpec, ChartScatterSpec, ChartPieSpec, ChartSeries } from '../types'
import { escapeXml, pointsToMm, SVG_TEXT_FONT_FAMILY } from '../utils'

/** The documents' categorical palette, in order */
export const CHART_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

const INK = '#1d1d1f';
const MUTED = '#6e6e73';
const GRID = '#e6e6e6';
const AXIS = '#9a9a9a';
const SURFACE = '#ffffff';
const OTHER = '#9a9a9a';
const LIMIT = '#ec4647';

/** Text size (mm): ticks, legend, labels; the title a bit larger */
const TEXT = pointsToMm(7);
const TITLE = TEXT * 1.3;
/** The widths of Outfit's characters (the documents' font), per 1000 of the size: printable ASCII
 *  from ' ', and a few more. Others count as an average letter. From the font the PDF embeds. */
const OUTFIT_ASCII = [200,262,426,641,584,658,669,242,299,299,491,547,276,461,290,401,655,355,541,540,599,545,562,522,548,562,271,269,547,547,547,506,737,702,622,683,740,590,566,772,712,267,494,672,550,842,717,794,604,820,628,556,619,690,696,982,698,672,589,341,401,341,451,481,293,580,580,487,580,534,403,575,551,234,242,511,232,861,551,563,580,580,425,430,378,517,510,754,509,518,451,326,282,326,547];
const OUTFIT_MORE:Record<string, number> = {"°":392,"€":720,"²":340,"³":338,"·":146,"–":553,"−":547,"×":547,"é":534,"ë":534,"ü":517,"ö":563,"á":580};
const OUTFIT_OTHER = 550;
const LINE = 0.5;
const DASH = '1.2 0.8';
const BAR_RADIUS = 0.6;

export interface ChartDrawOptions
{
    title?: string
    caption?: string
    colors?: Array<string>
    /** Decimals of the values in hover texts and the pie's legend */
    decimals?: number
    /** How numbers are written: 'nl-NL'. Default 'en-US' */
    locale?: string
    /** The name of the joined slices of a pie */
    other?: string
}

type Num = (x:number, decimals?:number) => string;
interface Box { x:number, y:number, w:number, h:number }
interface LegendItem { name:string, color:string, dashed?:boolean }

const fmt = (n:number) => +n.toFixed(3);
const isNum = (v:unknown):v is number => typeof v === 'number' && Number.isFinite(v);
/** How wide a text is, in mm */
export const textWidth = (s:string, size:number = TEXT) =>
    [...String(s)].reduce((w, c) => w + (OUTFIT_ASCII[c.charCodeAt(0) - 32] ?? OUTFIT_MORE[c] ?? OUTFIT_OTHER), 0) / 1000 * size;
const sum = (xs:Array<number>) => xs.reduce((a, b) => a + b, 0);

//// NUMBERS AND TICKS ////

/** A number in the locale with d decimals; what rounds to zero has no sign */
export function formatChartNumber(x:number, d:number = 0, locale:string = 'en-US'):string
{
    const r = +x.toFixed(d);
    return new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d }).format(r === 0 ? 0 : r);
}

/** Round ticks from lo to hi: steps of 1, 2, 2.5 or 5 times a power of ten, about `count` of them */
export function niceTicks(lo:number, hi:number, count:number = 5):Array<number>
{
    const span = (hi - lo) || Math.abs(hi) || 1;
    const base = 10 ** Math.floor(Math.log10(span / count));
    const step = base * ([1, 2, 2.5, 5, 10].find(m => span / (base * m) <= count) ?? 10);
    const first = Math.floor(lo / step + 1e-9);
    const last = Math.max(first + 1, Math.ceil(hi / step - 1e-9));
    return Array.from({ length: last - first + 1 }, (_, k) => +((first + k) * step).toFixed(10));
}

/** As many decimals as the step between the ticks needs */
const tickDecimals = (ticks:Array<number>) =>
{
    const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1;
    return [0, 1, 2, 3].find(d => Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-9) ?? 3;
};

//// SVG PIECES ////

function text(x:number, y:number, s:string, o:{ color?:string, size?:number, anchor?:'start'|'middle'|'end', bold?:boolean } = {}):string
{
    const anchor = o.anchor && o.anchor !== 'start' ? ` text-anchor="${o.anchor}"` : '';
    return `<text x="${fmt(x)}" y="${fmt(y)}" font-family="${SVG_TEXT_FONT_FAMILY}" font-size="${fmt(o.size ?? TEXT)}" fill="${o.color ?? MUTED}"`
        + `${anchor}${o.bold ? ' font-weight="bold"' : ''}>${escapeXml(s)}</text>`;
}

function line(x1:number, y1:number, x2:number, y2:number, color:string, width:number = 0.15, dash?:string):string
{
    return `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${color}" stroke-width="${fmt(width)}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}

/** A bar in screen coordinates, round at its data end (the side away from zero) */
function bar(x:number, y:number, w:number, h:number, end:'top'|'bottom'|'left'|'right'|null, color:string, title:string, seam:boolean):string
{
    const r = end ? Math.min(BAR_RADIUS, w / 2, h / 2) : 0;
    const [x1, y1] = [x + w, y + h];
    const d = !end ? `M${fmt(x)},${fmt(y)}H${fmt(x1)}V${fmt(y1)}H${fmt(x)}Z` : {
        top:    `M${fmt(x)},${fmt(y1)}V${fmt(y + r)}Q${fmt(x)},${fmt(y)} ${fmt(x + r)},${fmt(y)}H${fmt(x1 - r)}Q${fmt(x1)},${fmt(y)} ${fmt(x1)},${fmt(y + r)}V${fmt(y1)}Z`,
        bottom: `M${fmt(x)},${fmt(y)}V${fmt(y1 - r)}Q${fmt(x)},${fmt(y1)} ${fmt(x + r)},${fmt(y1)}H${fmt(x1 - r)}Q${fmt(x1)},${fmt(y1)} ${fmt(x1)},${fmt(y1 - r)}V${fmt(y)}Z`,
        right:  `M${fmt(x)},${fmt(y)}H${fmt(x1 - r)}Q${fmt(x1)},${fmt(y)} ${fmt(x1)},${fmt(y + r)}V${fmt(y1 - r)}Q${fmt(x1)},${fmt(y1)} ${fmt(x1 - r)},${fmt(y1)}H${fmt(x)}Z`,
        left:   `M${fmt(x1)},${fmt(y)}H${fmt(x + r)}Q${fmt(x)},${fmt(y)} ${fmt(x)},${fmt(y + r)}V${fmt(y1 - r)}Q${fmt(x)},${fmt(y1)} ${fmt(x + r)},${fmt(y1)}H${fmt(x1)}Z`,
    }[end];
    return `<path class="chart-bar" d="${d}" fill="${color}"${seam ? ` stroke="${SURFACE}" stroke-width="0.25"` : ''}><title>${escapeXml(title)}</title></path>`;
}

/** Where each legend item goes: left to right, on a new row when the width is used up */
function legendLayout(items:Array<LegendItem>, w:number):Array<{ item:LegendItem, x:number, row:number, w:number }>
{
    return items.reduce((placed, item) =>
    {
        const iw = (item.dashed ? 5 : 3.6) + textWidth(item.name) + 4;
        const last = placed[placed.length - 1];
        const x = last ? last.x + last.w : 0;
        const row = last?.row ?? 0;
        const wrap = x > 0 && x + iw > w;
        return [...placed, { item, x: wrap ? 0 : x, row: wrap ? row + 1 : row, w: iw }];
    }, [] as Array<{ item:LegendItem, x:number, row:number, w:number }>);
}

const LEGEND_ROW = TEXT + 1.6;

function legend(items:Array<LegendItem>, w:number, top:number):string
{
    return legendLayout(items, w).map(({ item, x, row }) =>
    {
        const y = top + TEXT + row * LEGEND_ROW;
        const mark = item.dashed
            ? line(x, y - TEXT * 0.35, x + 4, y - TEXT * 0.35, item.color, LINE, DASH)
            : `<rect x="${fmt(x)}" y="${fmt(y - TEXT * 0.8)}" width="2.6" height="2.6" rx="0.5" fill="${item.color}"/>`;
        return `<g class="chart-legend">${mark}${text(x + (item.dashed ? 5 : 3.6), y, item.name, { color: INK })}</g>`;
    }).join('');
}

/** Words on lines no wider than w */
function wrapLines(s:string, w:number, size:number):Array<string>
{
    return s.split(/\s+/).filter(Boolean).reduce((lines, word) =>
    {
        const last = lines[lines.length - 1];
        return (last !== undefined && textWidth(last + ' ' + word, size) <= w)
            ? [...lines.slice(0, -1), last + ' ' + word]
            : [...lines, word];
    }, [] as Array<string>);
}

/** Every k-th label, so they do not overlap in a width of w */
function thinned<T extends { text:string }>(labels:Array<T>, w:number):Array<T>
{
    const widest = Math.max(0, ...labels.map(l => textWidth(l.text))) + 2;
    const k = Math.max(1, Math.ceil(labels.length * widest / Math.max(w, 1)));
    return labels.filter((_, i) => i % k === 0);
}

//// THE PLOT AREA ////

/** The scales of a plot area: data to mm */
class Plot
{
    constructor(public left:number, public top:number, public right:number, public bottom:number,
                public x0:number, public x1:number, public y0:number, public y1:number) {}
    X(x:number):number { return this.left + (x - this.x0) / ((this.x1 - this.x0) || 1) * (this.right - this.left); }
    Y(y:number):number { return this.bottom - (y - this.y0) / ((this.y1 - this.y0) || 1) * (this.bottom - this.top); }
}

/** Horizontal grid lines with their values left of the plot, the unit above them */
function yAxis(p:Plot, ticks:Array<number>, labels:Array<string>, unit:string|undefined, x0:number):string
{
    return ticks.map((v, i) =>
    {
        const y = p.Y(v);
        return line(p.left, y, p.right, y, v === 0 ? AXIS : GRID, v === 0 ? 0.25 : 0.15)
            + text(p.left - 1.5, y + TEXT * 0.35, labels[i], { anchor: 'end' });
    }).join('') + (unit ? text(x0, p.top - TEXT * 0.9, unit) : '');
}

/** Vertical grid lines (optional) with labels under the plot, the unit at the end */
function xAxis(p:Plot, labels:Array<{ x:number, text:string }>, unit:string|undefined, grid:boolean):string
{
    return labels.map(l => (grid ? line(p.X(l.x), p.top, p.X(l.x), p.bottom, l.x === 0 ? AXIS : GRID, l.x === 0 ? 0.25 : 0.15) : '')
            + text(p.X(l.x), p.bottom + TEXT + 1.2, l.text, { anchor: 'middle' })).join('')
        + (unit ? text(p.right, p.bottom + 2 * TEXT + 2, unit, { anchor: 'end' }) : '');
}

const X_AXIS_HEIGHT = TEXT + 2.5;
const X_UNIT_HEIGHT = TEXT + 1;
const UNIT_HEIGHT = TEXT + 2;

/** Ticks with their labels for values from lo to hi */
function valueTicks(lo:number, hi:number, n:Num):{ ticks:Array<number>, labels:Array<string> }
{
    const ticks = niceTicks(lo, hi);
    const d = tickDecimals(ticks);
    return { ticks, labels: ticks.map(v => n(v, d)) };
}

//// THE TYPES ////

function lineBody(s:ChartLineSpec, b:Box, n:Num):string
{
    const named = s.x.some(x => typeof x === 'string');
    const xs = s.x.map((x, i) => named ? i : Number(x));
    const all = s.series.flatMap(r => r.values).filter(isNum);
    if(!all.length || !xs.length){ return ''; }

    const y = valueTicks(Math.min(...all), Math.max(...all), n);
    const left = b.x + Math.max(6, ...y.labels.map(l => textWidth(l))) + 2;
    const p = new Plot(left, b.y + (s.unit ? UNIT_HEIGHT : TEXT * 0.5), b.x + b.w - 2, b.y + b.h - X_AXIS_HEIGHT - (s.xUnit ? X_UNIT_HEIGHT : 0),
                        xs[0], xs[xs.length - 1], y.ticks[0], y.ticks[y.ticks.length - 1]);

    const xLabels = s.xLabels
        ?? (named ? thinned(s.x.map((x, i) => ({ x: i, text: String(x) })), p.right - p.left)
            : (() =>
            {
                const t = valueTicks(p.x0, p.x1, n);
                return t.ticks.map((x, i) => ({ x, text: t.labels[i] })).filter(l => l.x >= Math.min(p.x0, p.x1) - 1e-9 && l.x <= Math.max(p.x0, p.x1) + 1e-9);
            })());
    const grid = !s.xLabels && !named;

    const series = s.series.map(r =>
    {
        const d = r.values.map((v, i) => isNum(v) ? `${i > 0 && isNum(r.values[i - 1]) ? 'L' : 'M'}${fmt(p.X(xs[i]))},${fmt(p.Y(v))}` : '').join('');
        return `<path class="chart-line" d="${d}" fill="none" stroke="${r.color}" stroke-width="${fmt(r.bold ? LINE * 1.4 : LINE)}" stroke-linejoin="round" stroke-linecap="round"`
            + `${r.dashed ? ` stroke-dasharray="${DASH}"` : ''}><title>${escapeXml(r.name)}</title></path>`;
    });

    return yAxis(p, y.ticks, y.labels, s.unit, b.x)
        + (s.xGrid ?? []).map(x => line(p.X(x), p.top, p.X(x), p.bottom, GRID)).join('')
        + xAxis(p, xLabels, s.xUnit, grid)
        + series.join('');
}

/** The bars of one category: per series where it starts and ends, in which slot, and whether its end is the data end */
function barSegments(s:ChartBarSpec, i:number):Array<{ series:ChartSeries, from:number, to:number, slot:number, end:boolean }>
{
    const values = s.series.map(r => r.values[i]);
    if(!s.stacked)
    {
        return s.series.map((r, k) => ({ series: r, from: 0, to: values[k], slot: k, end: true })).filter(g => isNum(g.to) && g.to !== 0) as any;
    }
    return s.series.reduce((acc, r, k) =>
    {
        const v = values[k];
        if(!isNum(v) || v === 0){ return acc; }
        const from = v > 0 ? acc.up : acc.down;
        const later = values.slice(k + 1).some(w => isNum(w) && Math.sign(w) === Math.sign(v));
        return {
            up: v > 0 ? acc.up + v : acc.up,
            down: v < 0 ? acc.down + v : acc.down,
            parts: [...acc.parts, { series: r, from, to: from + v, slot: 0, end: !later }],
        };
    }, { up: 0, down: 0, parts: [] as Array<{ series:ChartSeries, from:number, to:number, slot:number, end:boolean }> }).parts;
}

function barBody(s:ChartBarSpec, b:Box, n:Num, d:number):string
{
    const segments = s.categories.map((_, i) => barSegments(s, i));
    const ends = segments.flatMap(g => g.map(x => x.to));
    if(!s.categories.length){ return ''; }
    const v = valueTicks(Math.min(0, ...ends), Math.max(0, ...ends), n);
    const slots = s.stacked ? 1 : Math.max(1, s.series.length);
    const tip = (r:ChartSeries, c:string, value:number) => `${r.name}, ${c}: ${n(value, d)}${s.unit ? ' ' + s.unit : ''}`;

    if(s.horizontal)
    {
        const left = b.x + Math.max(20, Math.min(0.4 * b.w, Math.max(...s.categories.map(c => textWidth(c))) + 3));
        const p = new Plot(left, b.y + TEXT * 0.5, b.x + b.w - 3, b.y + b.h - X_AXIS_HEIGHT - (s.unit ? X_UNIT_HEIGHT : 0),
                            v.ticks[0], v.ticks[v.ticks.length - 1], 0, 1);
        const band = (p.bottom - p.top) / s.categories.length;
        const thick = Math.min(6, s.stacked ? band * 0.64 : band * 0.8 / slots);
        const pad = (band - thick * slots) / 2;
        return xAxis(p, v.ticks.map((x, i) => ({ x, text: v.labels[i] })), s.unit, true)
            + s.categories.map((c, i) =>
            {
                const y0 = p.top + i * band;
                return text(p.left - 1.5, y0 + band / 2 + TEXT * 0.35, c, { anchor: 'end', color: INK })
                    + segments[i].map(g =>
                    {
                        const [a, z] = [p.X(g.from), p.X(g.to)];
                        return bar(Math.min(a, z), y0 + pad + g.slot * thick + (s.stacked ? 0 : 0.15), Math.abs(z - a), thick - (s.stacked ? 0 : 0.3),
                                   g.end ? (g.to > g.from ? 'right' : 'left') : null, g.series.color, tip(g.series, c, g.to - g.from), !!s.stacked);
                    }).join('');
            }).join('');
    }

    const left = b.x + Math.max(6, ...v.labels.map(l => textWidth(l))) + 2;
    const p = new Plot(left, b.y + (s.unit ? UNIT_HEIGHT : TEXT * 0.5), b.x + b.w - 2, b.y + b.h - X_AXIS_HEIGHT,
                        0, s.categories.length, v.ticks[0], v.ticks[v.ticks.length - 1]);
    const band = (p.right - p.left) / s.categories.length;
    const thick = Math.min(12, s.stacked ? band * 0.64 : band * 0.8 / slots);
    const pad = (band - thick * slots) / 2;
    return yAxis(p, v.ticks, v.labels, s.unit, b.x)
        + xAxis(p, thinned(s.categories.map((c, i) => ({ x: i + 0.5, text: c })), p.right - p.left), undefined, false)
        + s.categories.map((c, i) => segments[i].map(g =>
        {
            const [a, z] = [p.Y(g.from), p.Y(g.to)];
            return bar(p.left + i * band + pad + g.slot * thick + (s.stacked ? 0 : 0.15), Math.min(a, z), thick - (s.stacked ? 0 : 0.3), Math.abs(z - a),
                       g.end ? (g.to > g.from ? 'top' : 'bottom') : null, g.series.color, tip(g.series, c, g.to - g.from), !!s.stacked);
        }).join('')).join('');
}

/** Where a point's label sits (its baseline): beside the point, off the threshold line when it would cross it */
function labelBaseline(y:number, lineY:number|null):number
{
    const base = y + TEXT * 0.35;
    const [top, bottom] = [base - TEXT * 0.75 - 0.3, base + TEXT * 0.25 + 0.3];
    if(lineY === null || lineY < top || lineY > bottom){ return base; }
    return (y <= lineY) ? lineY - TEXT * 0.25 - 0.3 : lineY + TEXT * 0.75 + 0.3;
}

function scatterBody(s:ChartScatterSpec, b:Box, n:Num):string
{
    const pts = s.points.filter(q => isNum(q.x) && isNum(q.y));
    if(!pts.length){ return ''; }
    const ys = [...pts.map(q => q.y), ...(s.threshold ? [s.threshold.y] : [])];
    const tx = valueTicks(Math.min(...pts.map(q => q.x)), Math.max(...pts.map(q => q.x)), n);
    const ty = valueTicks(Math.min(...ys), Math.max(...ys), n);
    const labelRoom = Math.min(30, Math.max(0, ...pts.map(q => q.label ? textWidth(q.label) + 3 : 0)));
    const left = b.x + Math.max(6, ...ty.labels.map(l => textWidth(l))) + 2;
    const p = new Plot(left, b.y + (s.yUnit ? UNIT_HEIGHT : TEXT * 0.5), b.x + b.w - Math.max(3, labelRoom), b.y + b.h - X_AXIS_HEIGHT - (s.xUnit ? X_UNIT_HEIGHT : 0),
                        tx.ticks[0], tx.ticks[tx.ticks.length - 1], ty.ticks[0], ty.ticks[ty.ticks.length - 1]);
    const threshold = s.threshold
        ? line(p.left, p.Y(s.threshold.y), p.right, p.Y(s.threshold.y), LIMIT, 0.3, DASH)
            + (s.threshold.name ? text(p.right, p.Y(s.threshold.y) - 1, s.threshold.name, { anchor: 'end', color: INK }) : '')
        : '';
    const points = pts.map(q =>
        `<circle class="chart-point" cx="${fmt(p.X(q.x))}" cy="${fmt(p.Y(q.y))}" r="1.2" fill="${q.color}" stroke="${SURFACE}" stroke-width="0.4">`
        + `<title>${escapeXml([q.name ?? q.label, `${n(q.x, tickDecimals(tx.ticks))}${s.xUnit ? ' ' + s.xUnit : ''}`, `${n(q.y, tickDecimals(ty.ticks))}${s.yUnit ? ' ' + s.yUnit : ''}`].filter(Boolean).join(', '))}</title></circle>`
        + (q.label ? text(p.X(q.x) + 2.4, labelBaseline(p.Y(q.y), s.threshold ? p.Y(s.threshold.y) : null), q.label, { color: INK }) : ''));
    return yAxis(p, ty.ticks, ty.labels, s.yUnit, b.x)
        + xAxis(p, tx.ticks.map((x, i) => ({ x, text: tx.labels[i] })), s.xUnit, true)
        + threshold + points.join('');
}

/** The slices a pie shows: the positive ones, at most `max`, the smallest joined as 'other' */
export function pieSlices(s:ChartPieSpec, other:string = 'other'):Array<{ name:string, value:number, color:string }>
{
    const slices = s.slices.filter(x => isNum(x.value) && x.value > 0) as Array<{ name:string, value:number, color:string }>;
    const max = Math.max(1, s.max ?? 5);
    if(slices.length <= max){ return slices; }
    const kept = new Set([...slices].sort((a, b) => b.value - a.value).slice(0, max - 1));
    const rest = slices.filter(x => !kept.has(x));
    return [...slices.filter(x => kept.has(x)), { name: other, value: sum(rest.map(x => x.value)), color: OTHER }];
}

const PIE_ROW = TEXT * 2;

function pieBody(s:ChartPieSpec, b:Box, n:Num, d:number, other:string):string
{
    const slices = pieSlices(s, other);
    const total = sum(slices.map(x => x.value));
    if(!slices.length || total <= 0){ return ''; }
    const r = Math.max(2, Math.min(b.h - 2, b.w * 0.45) / 2);
    const [cx, cy] = [b.x + r + 1, b.y + r + 1];
    const at = (fraction:number):[number, number] => [cx + r * Math.sin(2 * Math.PI * fraction), cy - r * Math.cos(2 * Math.PI * fraction)];
    const starts = slices.reduce((acc, x) => [...acc, acc[acc.length - 1] + x.value / total], [0]);
    const pct = (x:number) => `${n(100 * x / total, 0)}%`;
    const value = (x:number) => `${n(x, d)}${s.unit ? ' ' + s.unit : ''}`;

    const wedges = slices.map((x, i) =>
    {
        const tip = `<title>${escapeXml(`${x.name}: ${value(x.value)} (${pct(x.value)})`)}</title>`;
        if(slices.length === 1)
        {
            return `<circle class="chart-slice" cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="${x.color}">${tip}</circle>`;
        }
        const [[x0, y0], [x1, y1]] = [at(starts[i]), at(starts[i + 1])];
        const large = x.value / total > 0.5 ? 1 : 0;
        return `<path class="chart-slice" d="M${fmt(cx)},${fmt(cy)}L${fmt(x0)},${fmt(y0)}A${fmt(r)},${fmt(r)} 0 ${large} 1 ${fmt(x1)},${fmt(y1)}Z" fill="${x.color}" stroke="${SURFACE}" stroke-width="0.4" stroke-linejoin="round">${tip}</path>`;
    });

    // the legend beside it: a block, the name, the value and its share
    const lx = cx + r + 6;
    const nameW = Math.max(...slices.map(x => textWidth(x.name)));
    const valueW = Math.max(...slices.map(x => textWidth(value(x.value))));
    const rows = slices.map((x, i) =>
    {
        const y = b.y + 1 + TEXT + i * PIE_ROW;
        return `<g class="chart-legend"><rect x="${fmt(lx)}" y="${fmt(y - TEXT * 0.8)}" width="2.6" height="2.6" rx="0.5" fill="${x.color}"/>`
            + text(lx + 3.6, y, x.name, { color: INK })
            + text(lx + 3.6 + nameW + 3 + valueW, y, value(x.value), { anchor: 'end' })
            + text(lx + 3.6 + nameW + 3 + valueW + 3 + textWidth('100%'), y, pct(x.value), { anchor: 'end' }) + '</g>';
    });
    return wedges.join('') + rows.join('');
}

//// THE CHART ////

/** Series and slices without a colour get the palette's, in order; points the first */
export function withColors(spec:ChartSpec, colors:Array<string> = CHART_COLORS):ChartSpec
{
    const c = (i:number) => colors[i % colors.length];
    switch(spec.type)
    {
        case 'line':
        case 'bar':
            return { ...spec, series: spec.series.map((r, i) => ({ ...r, color: r.color ?? c(i) })) } as ChartSpec;
        case 'scatter':
            return { ...spec, points: spec.points.map(q => ({ ...q, color: q.color ?? c(0) })) };
        case 'pie':
            return { ...spec, slices: spec.slices.map((x, i) => ({ ...x, color: x.color ?? c(i) })) };
    }
}

function legendItems(spec:ChartSpec):Array<LegendItem>
{
    switch(spec.type)
    {
        case 'line':
        case 'bar':
            return spec.series.length > 1 ? spec.series.map(r => ({ name: r.name, color: r.color, dashed: spec.type === 'line' && r.dashed })) : [];
        case 'scatter':
            return spec.legend ?? [];
        case 'pie':
            return [];
    }
}

/** The title and legend above the chart, the caption below: their heights in mm */
function frame(spec:ChartSpec, w:number, o:ChartDrawOptions)
{
    const items = legendItems(spec);
    const rows = items.length ? Math.max(...legendLayout(items, w).map(l => l.row)) + 1 : 0;
    const titleH = o.title ? TITLE * 1.8 : 0;
    const legendH = rows ? rows * LEGEND_ROW + 1.4 : 0;
    const captionLines = o.caption ? wrapLines(o.caption, w, TEXT) : [];
    return { items, titleH, legendH, head: titleH + legendH, captionLines, foot: captionLines.length ? captionLines.length * TEXT * 1.35 + 2 : 0 };
}

/** The height a chart needs at width w (height 'auto') */
export function chartHeight(spec:ChartSpec, w:number, o:ChartDrawOptions = {}):number
{
    const f = frame(spec, w, o);
    const body = (() =>
    {
        switch(spec.type)
        {
            case 'bar':
                if(spec.horizontal)
                {
                    const slots = spec.stacked ? 1 : Math.max(1, spec.series.length);
                    return TEXT * 0.5 + spec.categories.length * (3.2 * slots + 2) + X_AXIS_HEIGHT + (spec.unit ? X_UNIT_HEIGHT : 0);
                }
                return Math.min(Math.max(w * 0.4, 40), 100);
            case 'pie':
                return Math.max(Math.min(w * 0.35, 60), pieSlices(spec, o.other).length * PIE_ROW) + 2;
            default:
                return Math.min(Math.max(w * 0.4, 40), 100);
        }
    })();
    return f.head + body + f.foot;
}

/** The SVG elements of a chart in a box of w x h mm, origin top left */
export function drawChart(spec:ChartSpec, w:number, h:number, o:ChartDrawOptions = {}):string
{
    const s = withColors(spec, o.colors?.length ? o.colors : CHART_COLORS);
    const f = frame(s, w, o);
    const n:Num = (x, d = 0) => formatChartNumber(x, d, o.locale);
    const d = o.decimals ?? 0;
    const body:Box = { x: 0, y: f.head, w, h: Math.max(10, h - f.head - f.foot) };

    const content = (() =>
    {
        switch(s.type)
        {
            case 'line': return lineBody(s, body, n);
            case 'bar': return barBody(s, body, n, d);
            case 'scatter': return scatterBody(s, body, n);
            case 'pie': return pieBody(s, body, n, d, o.other ?? 'other');
        }
    })();

    const title = o.title ? text(0, TITLE, o.title, { size: TITLE, color: INK, bold: true }) : '';
    const caption = f.captionLines.map((l, i) => text(0, h - f.foot + 1 + TEXT + i * TEXT * 1.35, l)).join('');
    return `<g class="chart chart-${s.type}">${title}${f.items.length ? legend(f.items, w, f.titleH) : ''}${content}${caption}</g>`;
}
