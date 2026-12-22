/**
 *  tableHtml.ts
 *      A Table as an HTML page: one page of its rows, readable on a phone and in print, with the
 *      look its style gives it (number formats in its locale, column and cell styles, title and
 *      caption). A table that works things out (formulas) gets a page that keeps working them out:
 *      every number that is not worked out is a field, and so is every value the formulas read
 *      besides the rows; change one and what depends on it follows. Without script it shows the
 *      values as they were worked out.
 *
 *      The page is self-contained (no outside files), so it can be served sandboxed.
 */

import type { Table } from './Table';
import type { CellStyle, ColumnStyle, ComputedFooterRow, DataRowColumnValue } from './types';
import { cellText, isFooterVar } from './Table';
import { StyleClasses, validLocale } from './style';
import { formatNumber, numberFormatSpec, applyNumberSpec, PLAIN_NUMBER_SPEC, type NumberSpec } from './numfmt';
import { parseFormula, isFormulaText, formulaToJs, type Formula } from './formula';

/** Text for HTML: & < > " escaped */
function escape(v:any):string
{
    return String(v === null || v === undefined ? '' : cellText(v))
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A language tag fit for <html lang>: the locale's, else 'en' */
function langOf(locale?:string):string
{
    return (locale && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(locale)) ? locale : 'en';
}

/** Nested values by their paths: { a: { b: 1 } } → { 'a.b': 1 } */
function flatten(values:Record<string, any>, prefix = ''):Record<string, any>
{
    return Object.entries(values).reduce((all, [k, v]) => (v && typeof v === 'object' && !Array.isArray(v))
        ? { ...all, ...flatten(v, `${prefix}${k}.`) } : { ...all, [`${prefix}${k}`]: v }, {} as Record<string, any>);
}

/** What a page needs to know of a table to show it */
interface PageContext
{
    table:Table;
    locale:string|undefined;
    /** The columns shown as columns: not those written under another */
    cols:Array<string>;
    /** A column written under a shown one, by the shown one */
    under:Map<string, string>;
    /** Columns holding numbers (their headers align as they do) */
    numeric:Set<string>;
    specs:Record<string, NumberSpec>;
    classes:StyleClasses;
}

function contextOf(table:Table):PageContext
{
    const style = table.style() ?? {};
    const all = table.columns();
    const columnStyle = (c:string):ColumnStyle => style.columns?.[c] ?? {};
    const under = new Map(all.filter(c => columnStyle(c).under && all.includes(columnStyle(c).under!))
        .map(c => [c, columnStyle(c).under!] as [string, string]));
    const hidden = new Set(under.values());
    const rows = table.toData() as Array<DataRowColumnValue>;
    const numeric = new Set(all.filter(c =>
    {
        const values = rows.map(r => r[c]).filter(v => v !== null && v !== undefined && v !== '');
        return values.length > 0 && values.filter(v => typeof v === 'number').length >= values.length / 2;
    }));
    const specs = Object.fromEntries(all.flatMap(c =>
    {
        const spec = numberFormatSpec(columnStyle(c).format);
        return spec ? [[c, spec]] : [];
    })) as Record<string, NumberSpec>;
    return { table, locale: validLocale(style.locale), cols: all.filter(c => !hidden.has(c) && !columnStyle(c).hidden), under, numeric, specs, classes: new StyleClasses() };
}

/** A value as the page shows it: a number by its format (else at most 2 decimals) in the locale */
function shown(ctx:PageContext, v:any, format?:string):string
{
    if(typeof v !== 'number'){ return escape(v); }
    if(!Number.isFinite(v)){ return String(v); }
    return escape(formatNumber(v, format ?? '', ctx.locale) ?? applyNumberSpec(v, PLAIN_NUMBER_SPEC, ctx.locale));
}

/** The inside of a cell: its value with the look of its column (badge, small, pieces that wrap
 *  after their commas) and the column written under it */
function cellInner(ctx:PageContext, row:DataRowColumnValue, column:string, style:CellStyle):string
{
    const look = ctx.table.style()?.columns?.[column] ?? {};
    const text = shown(ctx, row[column], style.format);
    const own = look.badge && text !== '' ? `<span class="badge">${text}</span>`
        : look.wrap === true && typeof row[column] === 'string' ? text.split(/(?<=,)\s*/).map(p => `<span class="piece">${p}</span>`).join(' ')
        : text;
    const lower = ctx.under.get(column);
    const below = lower !== undefined ? `<div class="under">${shown(ctx, row[lower], ctx.table.style()?.columns?.[lower]?.format)}</div>` : '';
    return (look.small ? `<span class="small">${own}</span>` : own) + below;
}

/** The class attribute of a cell: its style's class and the page's own classes */
function classAttr(...names:Array<string>):string
{
    const list = names.filter(Boolean).join(' ');
    return list ? ` class="${list}"` : '';
}

/** The header row: each column's label, with the header style, aligned as its column */
function headRow(ctx:PageContext):string
{
    const style = ctx.table.style() ?? {};
    return `<tr>${ctx.cols.map(c =>
    {
        const col = style.columns?.[c] ?? {};
        const align = col.align ?? (ctx.numeric.has(c) ? 'right' : undefined);
        return `<th${classAttr(ctx.classes.get({ ...(style.header ?? {}), width: col.width, ...(align ? { align } : {}) }))}>${escape(ctx.table.headerOf(c))}</th>`;
    }).join('')}</tr>`;
}

/** The look of a footer cell: its column's number format and alignment, the footer's fill */
function footerStyle(ctx:PageContext, column:string, f:ComputedFooterRow):CellStyle
{
    const { fill, color, bold, italic, width, label, badge, under, small, wrap, ...look } = ctx.table.style()?.columns?.[column] ?? {};
    return { ...look, ...(f.fill ? { fill: f.fill } : {}) };
}

function footerClass(f:ComputedFooterRow):string
{
    return [f.line ? 'line' : '', f.bold !== false ? 'b' : ''].filter(Boolean).join(' ');
}

const BASE_CSS = [
    'body{font-family:system-ui,sans-serif;margin:16px;color:#1d1d1f;background:#fff}',
    'h1{font-size:22px;margin:0 0 12px}h2{font-size:16px;margin-top:24px}',
    'table{border-collapse:collapse;width:100%;font-size:14px}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}',
    'th{background:#f3f3f3;font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td.f{background:#fafafa}',
    'tfoot tr.b td{font-weight:600}tfoot tr.line td{border-top:2px solid #1d1d1f}',
    '.piece{white-space:nowrap}.small{font-size:.85em}.under{font-size:.8em;color:#6e6e73}',
    '.badge{display:inline-block;min-width:1.6em;height:1.6em;line-height:1.6em;border-radius:.8em;background:#1d1d1f;color:#fff;text-align:center;font-weight:600;font-size:.85em}',
    '.caption{color:#6e6e73;font-size:13px;margin-top:8px}.wrap{overflow-x:auto}',
    'input{font:inherit;width:7em;text-align:right;border:1px solid #ccc;border-radius:4px;padding:2px 4px;background:#fffbe6}',
    'table.values{width:auto}',
    '.options{display:flex;flex-wrap:wrap;gap:8px 24px;margin:0 0 12px}.options label{font-weight:600}.options select{font:inherit;margin-left:6px}.option{margin:0 0 8px}',
    '@media print{body{margin:0}.wrap{overflow:visible}tr{break-inside:avoid}input,select{border:0;background:none;padding:0;appearance:none}td.f{background:none}}',
].join('\n');

/** The page around a table: title, the table, its caption and what comes after it */
function frame(ctx:PageContext, title:string, table:string, after = '', script = '', before = ''):string
{
    const style = ctx.table.style() ?? {};
    const caption = style.caption ? `<p class="caption">${escape(style.caption)}</p>` : '';
    return [
        '<!doctype html>',
        `<html lang="${langOf(style.locale)}"><head><meta charset="utf-8">`,
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escape(title)}</title>`,
        `<style>${BASE_CSS}\n${ctx.classes.css()}</style></head><body>`,
        `<h1>${escape(title)}</h1>`,
        before,
        `<div class="wrap">${table}</div>`,
        caption,
        after,
        script ? `<script>${script}</script>` : '',
        '</body></html>',
    ].filter(Boolean).join('\n');
}

/** A table as a page without script: its values as they were worked out */
export function staticTableHtml(table:Table, title?:string):string
{
    const ctx = contextOf(table);
    const rows = table.toData() as Array<DataRowColumnValue>;
    const body = rows.map((row, r) => `<tr>${ctx.cols.map(c =>
    {
        const style = table.cellStyle(r, c);
        const numeric = typeof row[c] === 'number';
        return `<td${classAttr(numeric ? 'n' : '', ctx.classes.get(style, numeric))}>${cellInner(ctx, row, c, style)}</td>`;
    }).join('')}</tr>`).join('\n');
    const foot = table._footers.flatMap(({ spec, options }) => table._footerBlock(spec, options).map(f => `<tr${classAttr(footerClass(f))}>${ctx.cols.map(c =>
    {
        const own = spec[c];
        const style = { ...footerStyle(ctx, c, f), ...(isFooterVar(own) && own.format ? { format: own.format } : {}) };
        const numeric = typeof f.values[c] === 'number';
        return `<td${classAttr(numeric ? 'n' : '', ctx.classes.get(style, numeric))}>${shown(ctx, f.values[c], style.format)}</td>`;
    }).join('')}</tr>`)).join('\n');
    const html = `<table><thead>${headRow(ctx)}</thead><tbody>\n${body}\n</tbody>${foot ? `<tfoot>\n${foot}\n</tfoot>` : ''}</table>`;
    const options = table.options().map(o => `<p class="option">${escape(o.label)}: <strong>${escape(o.chosen)}</strong></p>`).join('');
    return frame(ctx, table.style()?.title ?? title ?? table.name() as string, html, '', '', options);
}

/** A table that works things out as a page that keeps doing so (see the top of this file) */
export function interactiveTableHtml(table:Table, title?:string):string
{
    const ctx = contextOf(table);
    const style = table.style() ?? {};
    const rows = table.toData() as Array<DataRowColumnValue>;
    const fns:Array<string> = [];
    const fn = (f:Formula) => { fns.push(formulaToJs(f)); return fns.length - 1 };

    /*  The rows of the page: the table's, and after a row with alternatives the alternatives not
        chosen, hidden. Each is a row of its own in the page's data, worked out like the others;
        only those shown count in the totals. Picking another alternative shows its row instead. */
    const entries = rows.flatMap((row, i) =>
    {
        const alt = table._alternativesOf(row);
        const own = { row, at: i, on: true, group: alt ? -1 : undefined as number|undefined, alt };
        return [own, ...(alt?.rows ?? []).filter(r => r !== row).map(r => ({ row: r, at: i, on: false, group: -1, alt }))];
    });
    const groupOf = new Map<NonNullable<ReturnType<Table['_alternativesOf']>>, number>();
    entries.filter(e => e.alt).forEach(e =>
    {
        if(!groupOf.has(e.alt!)){ groupOf.set(e.alt!, groupOf.size) }
        e.group = groupOf.get(e.alt!);
    });
    // in the page's data the table's rows come first, in their order; the hidden alternatives after them
    const order = [...entries.filter(e => e.on), ...entries.filter(e => !e.on)];
    const indexOf = new Map(order.map((e, r) => [e, r]));
    const groups = [...groupOf.keys()].map(alt => ({
        rows: alt.rows.map(r => indexOf.get(entries.find(e => e.row === r)!)!),
        labels: alt.labels,
        chosen: alt.chosen,
        compare: alt.compare ?? null,
        column: alt.column ?? ctx.cols[0],
    }));

    // per row, per column: the formula it is worked out with (its index), or none
    const rowFns = order.map(e => Object.fromEntries(ctx.cols.flatMap(c =>
    {
        const f = table._formulaOf(e.row, c);
        return f ? [[c, fn(f)]] : [];
    })));
    const input = (attrs:string, v:number, c?:string) =>
        `<input type="text" inputmode="decimal" ${attrs} value="${escape(applyNumberSpec(v, (c && ctx.specs[c]) || PLAIN_NUMBER_SPEC, ctx.locale))}">`;
    // the choice: a select of the alternatives, after the cell's own text when that is no label
    const choice = (e:typeof entries[number], inner:string) =>
    {
        const alt = e.alt!;
        const value = e.row[alt.column ?? ''];
        const chosen = alt.rows.indexOf(e.row);
        const select = `<select data-g="${e.group}" aria-label="${escape(value ?? '')}">${alt.labels.map((label, i) =>
            `<option value="${i}"${i === chosen ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select>`;
        return alt.labels.includes(String(value ?? '')) ? select : `${inner} ${select}`;
    };
    const body = entries.map(e =>
    {
        const r = indexOf.get(e)!;
        return `<tr${e.alt ? ` data-row="${r}"` : ''}${e.on ? '' : ' hidden'}>${ctx.cols.map(c =>
        {
            const cell = table.cellStyle(e.at, c);
            const v = e.row[c];
            const at = `data-r="${r}" data-c="${escape(c)}"`;
            if(c in rowFns[r]!){ return `<td${classAttr('n f', ctx.classes.get(cell, true))} ${at}>${shown(ctx, v, cell.format)}</td>` }
            if(typeof v === 'number' && Number.isFinite(v)){ return `<td${classAttr('n', ctx.classes.get(cell, true))}>${input(at, v, c)}</td>` }
            const inner = cellInner(ctx, e.row, c, cell);
            return `<td${classAttr(ctx.classes.get(cell, false))}>${e.alt && c === (e.alt.column ?? ctx.cols[0]) ? choice(e, inner) : inner}</td>`;
        }).join('')}</tr>`;
    }).join('\n');

    // the footers: totals and formulas are worked out on the page too (not per group)
    const footFns:Array<{ at:number, c:string, fn:number }> = [];
    const varSpecs:Record<string, NumberSpec> = {};
    let at = 0;
    const foot = table._footers.flatMap(({ spec, options }) => table._footerBlock(spec, options).map(f =>
    {
        const row = at++;
        return `<tr${classAttr(footerClass(f))}>${ctx.cols.map(c =>
        {
            const own = spec[c];
            const look = { ...footerStyle(ctx, c, f), ...(isFooterVar(own) && own.format ? { format: own.format } : {}) };
            const numeric = typeof f.values[c] === 'number';
            // a value the formulas read, shown here: its field
            if(isFooterVar(own) && options.groupBy === undefined && typeof f.values[c] === 'number')
            {
                const spec = numberFormatSpec(look.format) ?? PLAIN_NUMBER_SPEC;
                varSpecs[own.var] = spec;
                return `<td${classAttr('n', ctx.classes.get(look, true))}><input type="text" inputmode="decimal" data-v="${escape(own.var)}" value="${escape(applyNumberSpec(f.values[c], spec, ctx.locale))}"></td>`;
            }
            const live = options.groupBy === undefined && (own === 'sum' || isFormulaText(own));
            if(!live){ return `<td${classAttr(numeric ? 'n' : '', ctx.classes.get(look, numeric))}>${shown(ctx, f.values[c], look.format)}</td>` }
            footFns.push({ at: row, c, fn: fn(parseFormula(own === 'sum' ? `sum(${JSON.stringify(c)})` : own as string)) });
            return `<td${classAttr('n f', ctx.classes.get(look, true))} data-fr="${row}" data-c="${escape(c)}">${shown(ctx, f.values[c], look.format)}</td>`;
        }).join('')}</tr>`;
    })).join('\n');

    const used = [...table.usedVars().entries()];
    // under the table the values not in it (a footer's field) and not hidden by the style
    const listed = used.filter(([k]) => !table._footerVars().has(k) && !style.vars?.[k]?.hidden);
    const values = listed.length
        ? `<h2>${escape(style.texts?.values ?? 'Values')}</h2><div class="wrap"><table class="values"><tbody>${listed.map(([k, v]) =>
            `<tr><td>${escape(style.vars?.[k]?.label ?? k)}</td><td class="n">${typeof v === 'number'
                ? input(`data-v="${escape(k)}"`, v) : escape(v)}</td></tr>`).join('')}</tbody></table></div>`
        : '';

    // the options: a select each over the table, its choice setting the values they hold
    const opts = table.options();
    const optionHtml = opts.length ? `<div class="options">${opts.map((o, i) => `<label>${escape(o.label)} <select data-o="${i}">${Object.keys(o.choices).map(label =>
        `<option${label === o.chosen ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select></label>`).join('')}</div>` : '';
    const optionData = opts.map(o => ({ name: o.name, label: o.label, chosen: o.chosen,
        choices: Object.entries(o.choices).map(([label, values]) => [label, Object.entries(flatten(values)).map(([k, v]) => [`${o.name}.${k}`, v])]) }));

    // the data the page works with; '<' written <, as it sits in a <script>
    const data = JSON.stringify({ cols: ctx.cols, all: table.columns(), rows: order.map(e => table.columns().map(c => e.row[c] ?? null)),
        on: order.map(e => e.on), groups, rowFns, footFns, options: optionData, varSpecs,
        vars: Object.fromEntries(used), specs: ctx.specs, plain: PLAIN_NUMBER_SPEC, locale: ctx.locale ?? null }).replace(/</g, '\\u003c');
    const script = `(()=>{const D=${data};const F=[${fns.join(',')}];
const fmt=(${applyNumberSpec.toString()});
const dec=(1.5).toLocaleString(D.locale||undefined).replace(/\\d/g,'')||'.';
const num=v=>{if(typeof v!=='string')return v;let s=v.replace(/[\\s\\u00a0\\u202f']/g,'');if(s==='')return v;
if(s.includes(dec))s=s.split(dec===','?'.':',').join('').replace(dec,'.');else if((s.match(/[.,]/g)||[]).length===1)s=s.replace(',','.');else s=s.replace(/[.,]/g,'');
return isNaN(+s)?v:+s};
const show=(v,c)=>typeof v!=='number'?(v??''):!isFinite(v)?String(v):fmt(v,D.specs[c]||D.plain,D.locale||undefined);
const ci=c=>D.all.indexOf(c);
function run(){const done={};
const cell=(r,c)=>{const i=D.rowFns[r][c];if(i===undefined)return num(D.rows[r][ci(c)]);const k=r+':'+c;if(k in done)return done[k];done[k]=NaN;
return done[k]=F[i](p=>ci(p[0])>=0?cell(r,p[0]):num(D.vars[p.join('.')]),s)};
const s=c=>D.rows.reduce((t,_,r)=>{if(!D.on[r])return t;const v=+cell(r,c);return t+(isNaN(v)?0:v)},0);
document.querySelectorAll('td[data-r]').forEach(td=>{td.textContent=show(cell(+td.dataset.r,td.dataset.c),td.dataset.c)});
D.footFns.forEach(f=>{const td=document.querySelector('td[data-fr="'+f.at+'"][data-c="'+CSS.escape(f.c)+'"]');
if(td)td.textContent=show(F[f.fn](p=>ci(p[0])>=0?s(p[0]):num(D.vars[p.join('.')]),s),f.c)});
D.groups.forEach((g,gi)=>{const at=g.rows[g.chosen];document.querySelectorAll('select[data-g="'+gi+'"]').forEach(sel=>{sel.value=String(g.chosen);
[...sel.options].forEach((o,i)=>{let t=g.labels[i];if(g.compare&&i!==g.chosen){const d=(+cell(g.rows[i],g.compare))-(+cell(at,g.compare));
if(isFinite(d)&&Math.abs(d)>=0.005)t+=' ('+(d>0?'+ ':'− ')+show(Math.abs(d),g.compare)+')'}o.textContent=t})})});
if(window.parent!==window)window.parent.postMessage({type:'archiyou-table-choices',title:document.title,height:document.documentElement.scrollHeight,
choices:[...D.options.map(o=>({row:o.label,label:o.chosen})),...D.groups.map(g=>({row:String(D.rows[g.rows[g.chosen]][ci(g.column)]??''),label:g.labels[g.chosen]}))],
totals:D.footFns.map(f=>{const td=document.querySelector('td[data-fr="'+f.at+'"][data-c="'+CSS.escape(f.c)+'"]');
const row=td&&td.parentElement?[...td.parentElement.children].map(x=>x.textContent.trim()).filter(Boolean):[];return{label:row.slice(0,-1).join(' '),value:td?td.textContent:''}})},'*')}
document.addEventListener('input',e=>{const t=e.target;if(!(t instanceof HTMLInputElement))return;
if(t.dataset.v!==undefined)D.vars[t.dataset.v]=t.value;else if(t.dataset.r!==undefined)D.rows[+t.dataset.r][ci(t.dataset.c)]=t.value;run()});
document.addEventListener('change',e=>{const t=e.target;if(t instanceof HTMLSelectElement&&t.dataset.o!==undefined){const o=D.options[+t.dataset.o];
o.chosen=t.value;const c=o.choices.find(x=>x[0]===t.value);if(c)c[1].forEach(([k,v])=>{D.vars[k]=v});run();return}
if(t instanceof HTMLSelectElement&&t.dataset.g!==undefined){const g=D.groups[+t.dataset.g];
g.chosen=+t.value;g.rows.forEach((r,i)=>{D.on[r]=i===g.chosen;const tr=document.querySelector('tr[data-row="'+r+'"]');if(tr)tr.hidden=i!==g.chosen});run();return}
if(!(t instanceof HTMLInputElement))return;const v=num(t.value);
if(typeof v==='number')t.value=t.dataset.v!==undefined?fmt(v,D.varSpecs[t.dataset.v]||D.plain,D.locale||undefined):show(v,t.dataset.c)});run();})();`;

    const html = `<table><thead>${headRow(ctx)}</thead><tbody>\n${body}\n</tbody>${foot ? `<tfoot>\n${foot}\n</tfoot>` : ''}</table>`;
    return frame(ctx, style.title ?? title ?? table.name() as string, html, values, script, optionHtml);
}
