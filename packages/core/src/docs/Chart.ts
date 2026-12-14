/**
 *  Chart.ts
 *      A chart on a page: line, bar, scatter or pie, drawn as SVG in mm (chart/draw.ts), so the
 *      app and the PDF show the same. From a spec, or from the rows of a table: a Calc table by
 *      name (also one the document's pipeline makes) or rows of your own.
 *
 *          doc.chart({ type: 'bar', categories: ['A', 'B'], series: [{ name: 'heating', values: [604, 130] }], unit: 'kWh' })
 *          doc.chart('energy', { type: 'line', x: 'month', y: ['heating', 'cooling'], unit: 'kWh' })
 */

import type { ContainerData, ContainerContent, PageSVGContext, ChartSpec, ChartOptions } from './types'
import type { DataRows } from '../calc/types'
import type { OutputTranslator } from '../i18n/output'
import { Container } from './Container'
import { drawChart, chartHeight } from './chart/draw'
import { chartFromRows, checkChartSpec, localizeChart, withOptions } from './chart/spec'
import { withContentNeeds } from '../modules/sdkTypes'

export class Chart extends Container
{
    DEFAULT_CHART_PIVOT_POSITION = [0,1]; // top left, like a table
    DEFAULT_CHART_POSITION = [0,1];
    DEFAULT_CHART_WIDTH = 1.0; // the width of the page's content area
    DEFAULT_CHART_HEIGHT = 'auto' as const; // from its width (chart/draw.ts, chartHeight)

    _spec:ChartSpec|null = null;
    _rows:DataRows|null = null;
    /** The name of a table the document's pipeline makes: its rows are read when the document is made */
    _ref:string|null = null;
    _options:ChartOptions = {};
    /** The run's translator, set by Document._localize() */
    _translator:OutputTranslator|undefined;
    /** What is drawn: the spec with its words in the user's language (and the translator it used) */
    _resolved:ChartSpec|null = null;
    _resolvedWith:OutputTranslator|undefined;

    constructor(input:ChartSpec|DataRows|null, options:ChartOptions = {})
    {
        super();
        this._type = 'chart';
        this._options = { ...(options ?? {}) };
        if(Array.isArray(input)){ this._rows = input; }
        else if(input){ this._spec = checkChartSpec(withOptions(input, this._options)); }
    }

    _setDefaults():void
    {
        this.width(this.DEFAULT_CHART_WIDTH);
        this.height(this.DEFAULT_CHART_HEIGHT);
        this.pivot(this.DEFAULT_CHART_PIVOT_POSITION);
        this.position(this.DEFAULT_CHART_POSITION);
    }

    /** The rows of a Calc table */
    fromCalcTable(table:any):this
    {
        this._rows = table.toDataRows();
        return this;
    }

    /** The spec it draws, once: from its rows (a table the pipeline made is looked up now), in the user's language */
    _resolve():ChartSpec
    {
        const t = this._translator;
        if(this._resolved && this._resolvedWith === t){ return this._resolved; }
        this._resolveRows();
        const spec = this._spec ?? checkChartSpec(chartFromRows(this._rows ?? [], this._options));
        this._resolved = t ? localizeChart(spec, s => t.text(s)) : spec;
        this._resolvedWith = t;
        return this._resolved;
    }

    _resolveRows():void
    {
        if(this._spec || this._rows || !this._ref){ return; }
        const doc = this._page?._doc;
        const calc = doc?._docs?._archiyou?.calc;
        const returned = doc?._pipelineVar?.(this._ref) ?? { found: false };
        const table = returned.found ? returned.value
                        : calc?.tables?.().includes(this._ref) ? calc.db.table(this._ref) : undefined;
        if(table && typeof table.toDataRows === 'function'){ this.fromCalcTable(table); return; }
        if(Array.isArray(table)){ this._rows = table; return; }
        const failed = doc?._pipelineError;
        // a pipeline that failed for content the run was not given asks for it (see View)
        throw withContentNeeds(new Error(failed
            ? `Chart: no table '${this._ref}' for document "${doc?._name}": its pipeline failed: ${failed.name}: ${failed.message}`
            : `Chart: no table '${this._ref}' for document "${doc?._name}": not in Calc, and its pipeline does not return it. Return it, like \`return { ${this._ref}: products.orderTable() }\``), failed);
    }

    /** How it is drawn: title, caption, colours, decimals, and numbers in the user's language */
    _drawOptions()
    {
        const t = this._translator;
        const o = this._options;
        const word = (s?:string) => (s && t) ? t.text(s) : s;
        return { title: word(o.title), caption: word(o.caption), colors: o.colors, decimals: o.decimals, locale: t?.numberLocale(), other: word('other') };
    }

    /** height('auto'), the default: from its width, or from the rows of horizontal bars */
    _autoSizeMm(wMm:number, hMm:number):[number, number]
    {
        if(!this._heightAuto){ return [wMm, hMm]; }
        return [wMm, chartHeight(this._resolve(), wMm, this._drawOptions())];
    }

    async _toSVGContent(_ctx:PageSVGContext, wMm:number, hMm:number):Promise<string>
    {
        return drawChart(this._resolve(), wMm, hMm, this._drawOptions());
    }

    //// OUTPUT: DATA ////

    async toData():Promise<ContainerData>
    {
        return {
            ...this._toContainerData(),
            content: {
                data: this._resolve(),
                settings: this._options,
            } as ContainerContent,
        }
    }
}
