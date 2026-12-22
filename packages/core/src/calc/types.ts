
export type DataRowColumnValue = {[key:string]:any} // DataRow in column-value format
export type DataRowValues = Array<any> // DataRow with values only
export type DataRowsColumnValue = Array<DataRowColumnValue> // Array of DataRow as column-value
export type DataRowsValues = Array<DataRowValues> // Array of DataRow as values only
export type DataRows = DataRowsColumnValue | DataRowsValues

//// TABLE FOOTERS ////

export type FooterAggKeyword = 'sum' | 'average' | 'avg' | 'mean';
export type FooterAggFn      = (values:Array<any>, rows:DataRowsColumnValue) => any;
/** A footer cell that is a value the formulas read (vars()): shown in the table, and where it
 *  can be changed (a field on the HTML page, the cell the workbook's formulas refer to):
 *  { quantity: { var: 'surcharges.overhead', format: '0.##' }, unit: '%' } */
export interface FooterVarSpec
{
    var:string;
    /** Its number format, else the column's */
    format?:string;
}
/** Per-column footer spec: an aggregation keyword, a custom function, a literal label string,
 *  a formula ('=...') or a value of vars() ({ var: 'vat' }) */
export type FooterColumnSpec = FooterAggKeyword | string | FooterAggFn | FooterVarSpec;
export type FooterSpec       = Record<string, FooterColumnSpec>;

export interface FooterOptions
{
    groupBy?: string | Array<string>;  // produce one subtotal row per unique group value(s)
    line?: boolean;                    // draw a separating line above the block (default true)
    bold?: boolean;                    // render footer text bold (default true)
    fill?: string;                     // optional cell background color
}

/** A concrete, rendered footer row produced by Table.computeFooterRows() */
export interface ComputedFooterRow
{
    values: DataRowColumnValue;        // column -> rendered value (missing cols render blank)
    line?: boolean;                    // draw a separating line above this row
    bold?: boolean;
    fill?: string;
}

//// TABLE STYLE ////

/** The look of one cell, as a spreadsheet has it (see Table.style()) */
export interface CellStyle
{
    fill?: string;                     // background colour, '#rrggbb'
    color?: string;                    // text colour, '#rrggbb'
    bold?: boolean;
    italic?: boolean;
    align?: 'left'|'center'|'right';
    format?: string;                   // Excel number format, like '#,##0.00' or '0%'
}

/** The look of a column: the style of most of its cells, and its width */
export interface ColumnStyle extends CellStyle
{
    width?: number;                    // in px
    label?: string;                    // its header, when not its name ('' for none)
    badge?: boolean;                   // its values in a filled circle: the letters of a part list, as on the drawings
    under?: string;                    // a column written under this one, smaller and grey: { part: { under: 'product' } }
    small?: boolean;                   // its text smaller: sizes in a part list
    wrap?: boolean | 'words';          // on more lines where it does not fit: true after its commas (a list of sizes), 'words' between words
    hidden?: boolean;                  // in the data and the formulas, not shown (HTML page, documents; the workbook puts it last)
}

/** The look of a table: header, columns and the cells that differ from their column */
export interface TableStyle
{
    header?: CellStyle;
    columns?: Record<string, ColumnStyle>;
    cells?: Array<Record<string, CellStyle>|null>; // per data row: only the overrides of the column style
    locale?: string;                   // shows formatted numbers with this locale's separators, like 'nl-NL' (default: the viewer's)
    title?: string;                    // shown above it (a document's table, the HTML page)
    caption?: string;                  // shown under it: '7 parts, 16 pieces'
    vars?: Record<string, { label?: string, hidden?: boolean }>; // the values the formulas read (vars()), as the HTML page names them: { 'margins.labor': { label: 'Margin on labour (%)' } }; hidden: not on the page
    texts?: { values?: string };       // words of the HTML page: the heading over the values (default 'Values')
}

export type MetricName = 'cost_material' | 'cost_labor' | 'production_time' | 'price_est' | 'price' | 'weight' | 'volume' | 'size' | 'r-value' | 'carbon' // TODO: more

/** Metric is a element that outputs data in some way */
export interface Metric {
    name: MetricName // standardized name of Metric
    label: string // Label to be LACE VIEW SVshown to user
    type:'text'|'bar'|'line'|'radar' // TODO: more
    data: number|string|Array<number|string> // raw data (either value, array<value> or array<object>)
    options: TextMetricOptions // some options per type of Metric
    _component:string; // name of component that created this Metric
}

export interface MetricOptionsBase
{
    label: string
}

/** Options for TextMetric */
export interface TextMetricOptions extends MetricOptionsBase {
    label:string
    icon: string // materialdesign icon name
    color: any // TODO: typing
    pre: string // string before value
    unit: string // string after value
}

export type MetricOptions = TextMetricOptions // TODO more

/** Get data from table location  */
export interface TableLocation
{
    location: string // raw table location
    table: any // TMP DISABLED: Table, // for easy access to meta data like column names later
    column?: string // name of column
    row?:number // index of row
    data: any|Array<any>, // any data - format to be defined more clear
}

export interface CalcData
{
    tables: Object // { tablename: [{col, val}] }
    metrics: Object // { name : Metric, name2: Metric }
}

//// ALTERNATIVES ////

/** Options of Table.addAlternatives() */
export interface AlternativesOptions
{
    /** The name of each alternative. Default: its value in `column`, else 'Alternative 1', ... */
    labels?:Array<string>;
    /** The alternative in the table, by number (from 0) or label. Default the first */
    chosen?:number|string;
    /** The column that shows the choice. Default the first column */
    column?:string;
    /** A column whose difference to the chosen each alternative shows ('price (EUR)') */
    compare?:string;
    /** A row already in the table to give alternatives: by number (from 0) or its value in
     *  `column`. It is the first alternative, the rows given the others */
    row?:number|string;
}

/** The alternatives of a row as they leave the run (JSON, the data panel) */
export interface TableAlternatives
{
    /** Its place in the rows */
    row:number;
    labels:Array<string>;
    chosen:number;
    column:string;
    compare?:string;
    /** Each alternative's values, worked out */
    rows:DataRowsColumnValue;
}

//// OPTIONS ////

/** An option of a table (Table.option()): named choices, each setting values the formulas read */
export interface TableOption
{
    /** The values it sets: vars() under this name ('phases' → phases.onsite, ...) */
    name:string;
    label:string;
    /** Each choice by label: the values it sets */
    choices:Record<string, Record<string, any>>;
    chosen:string;
}

