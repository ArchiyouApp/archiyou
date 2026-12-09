/**
 *  chart/spec.ts
 *      What a chart shows, before it is drawn: a spec from the rows of a table (a Calc table or
 *      rows of your own), a check of a spec with a helpful error, and its words, to translate them.
 */

import type { ChartSpec, ChartOptions, ChartType } from '../types'
import type { DataRows } from '../../calc/types'

export const CHART_TYPES:Array<ChartType> = ['line', 'bar', 'scatter', 'pie'];

const isNumber = (v:unknown) => typeof v === 'number' && Number.isFinite(v);
const toNumber = (v:unknown):number|null => isNumber(v) ? v as number
    : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) ? Number(v) : null;

/** Is it a spec ({ type: 'line', ... }), not a table name or rows? */
export function isChartSpec(input:unknown):input is ChartSpec
{
    return !!input && typeof input === 'object' && !Array.isArray(input) && typeof (input as any).type === 'string';
}

/** Rows as records: rows of values get their column number as key */
function records(rows:DataRows):Array<Record<string, any>>
{
    return (rows as Array<any>).map(r => Array.isArray(r) ? Object.fromEntries(r.map((v, i) => [String(i), v])) : (r ?? {}));
}

/** A spec from the rows of a table: which columns, by the options (x, y, label) or by what they hold */
export function chartFromRows(rows:DataRows, o:ChartOptions = {}):ChartSpec
{
    const data = records(rows ?? []);
    const columns = [...new Set(data.flatMap(r => Object.keys(r)))];
    const numeric = (c:string) => data.some(r => isNumber(r[c])) && data.every(r => r[c] === null || r[c] === undefined || r[c] === '' || toNumber(r[c]) !== null);
    const type = o.type ?? 'bar';
    if(!CHART_TYPES.includes(type)){ throw new Error(`Chart: unknown type '${type}'. Use one of: ${CHART_TYPES.join(', ')}`); }
    const missing = [o.x, o.label, ...[o.y ?? []].flat()].filter(c => c && !columns.includes(c));
    if(missing.length){ throw new Error(`Chart: no column ${missing.map(c => `'${c}'`).join(', ')} in the table. Its columns: ${columns.join(', ')}`); }

    if(type === 'scatter')
    {
        const nums = columns.filter(numeric);
        const x = o.x ?? nums[0];
        const y = [o.y ?? []].flat()[0] ?? nums.find(c => c !== x);
        const label = o.label ?? columns.find(c => !numeric(c));
        if(!x || !y){ throw new Error(`Chart: a scatter needs two columns with numbers (x and y). Its columns: ${columns.join(', ')}`); }
        return {
            type, xUnit: o.xUnit ?? x, yUnit: o.yUnit ?? y, threshold: o.threshold,
            points: data.map(r => ({ x: toNumber(r[x]), y: toNumber(r[y]), ...(label ? { name: String(r[label] ?? ''), label: String(r[label] ?? '') } : {}) }))
                        .filter(q => q.x !== null && q.y !== null) as any,
        };
    }

    const x = o.x ?? columns.find(c => !numeric(c)) ?? columns[0];
    const ys = o.y ? [o.y].flat() : columns.filter(c => c !== x && numeric(c));
    if(!ys.length){ throw new Error(`Chart: no column with numbers to show. Its columns: ${columns.join(', ')}`); }
    const series = ys.map(c => ({ name: c, values: data.map(r => toNumber(r[c])) }));

    switch(type)
    {
        case 'line':
            return { type, x: data.map(r => toNumber(r[x]) ?? String(r[x] ?? '')), series, unit: o.unit, xUnit: o.xUnit };
        case 'bar':
            return { type, categories: data.map(r => String(r[x] ?? '')), series, unit: o.unit, stacked: o.stacked, horizontal: o.horizontal };
        case 'pie':
            return { type, slices: data.map(r => ({ name: String(r[x] ?? ''), value: toNumber(r[ys[0]]) ?? 0 })), unit: o.unit };
    }
}

/** The options that are part of a spec: what they say goes over it */
export function withOptions(spec:ChartSpec, o:ChartOptions = {}):ChartSpec
{
    const keys = ['unit', 'xUnit', 'yUnit', 'stacked', 'horizontal', 'threshold'] as const;
    return { ...spec, ...Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]])) } as ChartSpec;
}

/** Throws when a spec misses what its type needs */
export function checkChartSpec(spec:ChartSpec):ChartSpec
{
    const need = (ok:boolean, what:string) => { if(!ok){ throw new Error(`Chart: a ${spec.type} chart needs ${what}`); } };
    switch(spec?.type)
    {
        case 'line':
            need(Array.isArray(spec.x), `x: [...] (numbers or names)`);
            need(Array.isArray(spec.series), `series: [{ name, values: [...] }]`);
            spec.series.forEach(r => need(Array.isArray(r.values) && r.values.length === spec.x.length, `as many values in series '${r.name}' as x has (${spec.x.length})`));
            return spec;
        case 'bar':
            need(Array.isArray(spec.categories), `categories: ['A', 'B']`);
            need(Array.isArray(spec.series), `series: [{ name, values: [...] }]`);
            spec.series.forEach(r => need(Array.isArray(r.values) && r.values.length === spec.categories.length, `as many values in series '${r.name}' as there are categories (${spec.categories.length})`));
            return spec;
        case 'scatter':
            need(Array.isArray(spec.points), `points: [{ x, y, name }]`);
            return spec;
        case 'pie':
            need(Array.isArray(spec.slices), `slices: [{ name, value }]`);
            return spec;
        default:
            throw new Error(`Chart: unknown type '${(spec as any)?.type}'. Use one of: ${CHART_TYPES.join(', ')}`);
    }
}

/** Its words: names of series, categories, slices, points, legend items, the threshold, units */
export function chartTexts(spec:ChartSpec|null|undefined):Array<string>
{
    if(!spec){ return []; }
    const units = [(spec as any).unit, (spec as any).xUnit, (spec as any).yUnit];
    const own = (() =>
    {
        switch(spec.type)
        {
            case 'line': return [...spec.series.map(r => r.name), ...spec.x.filter(x => typeof x === 'string'), ...(spec.xLabels ?? []).map(l => l.text)];
            case 'bar': return [...spec.series.map(r => r.name), ...spec.categories];
            case 'scatter': return [...spec.points.flatMap(q => [q.name, q.label]), ...(spec.legend ?? []).map(l => l.name), spec.threshold?.name];
            case 'pie': return spec.slices.map(x => x.name);
        }
    })();
    return [...new Set([...own, ...units].filter((s):s is string => typeof s === 'string' && s !== ''))];
}

/** The same spec with its words through `t` (a translator's text()) */
export function localizeChart(spec:ChartSpec, t:(s:string) => string):ChartSpec
{
    const w = (s:any) => typeof s === 'string' && s !== '' ? t(s) : s;
    const units = { ...('unit' in spec ? { unit: w(spec.unit) } : {}), ...('xUnit' in spec ? { xUnit: w(spec.xUnit) } : {}), ...('yUnit' in spec ? { yUnit: w(spec.yUnit) } : {}) };
    switch(spec.type)
    {
        case 'line':
            return { ...spec, ...units, series: spec.series.map(r => ({ ...r, name: w(r.name) })), x: spec.x.map(w), xLabels: spec.xLabels?.map(l => ({ ...l, text: w(l.text) })) };
        case 'bar':
            return { ...spec, ...units, series: spec.series.map(r => ({ ...r, name: w(r.name) })), categories: spec.categories.map(w) };
        case 'scatter':
            return { ...spec, ...units, points: spec.points.map(q => ({ ...q, name: w(q.name), label: w(q.label) })), legend: spec.legend?.map(l => ({ ...l, name: w(l.name) })),
                     threshold: spec.threshold && { ...spec.threshold, name: w(spec.threshold.name) } };
        case 'pie':
            return { ...spec, ...units, slices: spec.slices.map(x => ({ ...x, name: w(x.name) })) };
    }
}
