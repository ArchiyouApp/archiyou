/**
 *  Table.ts
 *     A table object holds data and enables easy adding, modifiying of data
 * 
*/

import type { JSONSchema7 } from 'json-schema';
import { Type, type TSchema } from 'typebox'
import { Check, Errors } from 'typebox/value'

import { Db } from './Db';
import { STANDARD_SCHEMAS } from './schemas';
import type { DataRowColumnValue, DataRows, DataRowsColumnValue,
    FooterSpec, FooterOptions, FooterColumnSpec, FooterAggKeyword, ComputedFooterRow,
    TableStyle, CellStyle, AlternativesOptions, TableAlternatives, FooterVarSpec, TableOption } from './types'
import { isDataRowsValues, isDataRowsColumnValue, isTableStyle } from './typeguards';
import { cellStyleOf } from './style';
import { formatNumber } from './numfmt';
import { staticTableHtml, interactiveTableHtml } from './tableHtml';
import { parseFormula, evaluateFormula, isFormulaText, unescapeFormulaText, formulaToExcel, type Formula } from './formula';

import writeXlsxFile from 'write-excel-file/universal' // see: https://www.npmjs.com/package/write-excel-file

/** A cell as it leaves the run (print, HTML, Excel, JSON, the data panel): a list or plain
 *  object becomes text, its own toString when it has one (a record's tables: their names),
 *  else its JSON. Other values stay as they are. */
export function cellText(v:any):any
{
    if(!v || typeof v !== 'object'){ return v; }
    if(Object.prototype.hasOwnProperty.call(v, 'toString')){ return String(v); }
    try { return JSON.stringify(v); } catch { return String(v); }
}

/** A footer cell that is a value of vars(): { var: 'vat' } */
export function isFooterVar(v:any):v is FooterVarSpec
{
    return !!v && typeof v === 'object' && !Array.isArray(v) && typeof v.var === 'string';
}

/** The formulas of single cells ('=area * pricem2' in a row), by row: they move with their row */
const cellFormulas = new WeakMap<object, Record<string, Formula>>();

/** The alternatives of a row (see Table.addAlternatives()), by each of its rows: the row in the
 *  table is always the chosen one, so it moves with its row when the rows are sorted */
interface RowAlternatives
{
    labels:Array<string>;
    rows:DataRowsColumnValue;
    chosen:number;
    /** The column that shows the choice (the page's select) */
    column?:string;
    /** The column whose difference each alternative shows: what it costs more or less */
    compare?:string;
}
const rowAlternatives = new WeakMap<object, RowAlternatives>();


/** A sheet's name as Excel takes it: at most 31 characters, none of []:*?/\ */
function excelSheetName(name:string):string
{
    return (String(name || 'table').replace(/[\[\]:*?\/\\]/g, ' ').trim() || 'table').slice(0, 31);
}

/** A value at a path in nested values: ['margins', 'labor'] */
function atPath(values:any, path:Array<string>):{ found:boolean, value?:any }
{
    return path.reduce((at:{ found:boolean, value?:any }, key) =>
        (at.found && at.value !== null && typeof at.value === 'object' && Object.prototype.hasOwnProperty.call(at.value, key))
            ? { found: true, value: at.value[key] } : { found: false }, { found: true, value: values });
}

export class Table
{
    //// SETTINGS ////
    DEFAULT_COL_NAME = 'col';
    //// END SETTINGS

    _name:string;
    _db:Db; // reference to database parent
    _dataRows: DataRowsColumnValue; // raw data fallback: [{ col1: v1, col2: v2}, { col1: v3, col2: v4 }]}
    _schema:TSchema; // optional row schema (TypeBox) that every row is validated against
    _idColumn:string; // name of the column used as identity/default group key (see id())
    _component:string; // component name if this table came from a component
    _footers:Array<{ spec:FooterSpec, options:FooterOptions }> = []; // footer aggregation blocks, kept separate from row data
    _xlsx:ArrayBuffer = null; // a ready-made workbook that replaces the generated one in toExcel() — see xlsx()
    _html:string = null; // a ready-made page that replaces the generated one in toHtml() — see html()
    _style:TableStyle = null; // the look of header, columns and cells, like a spreadsheet has it — see style()
    _formulas:Record<string, Formula> = {}; // a formula per column, for every row: see formula()
    _vars:Record<string, any> = {}; // values the formulas read besides the row: see vars()
    _options:Array<TableOption> = []; // named choices that set vars(): see option()

    KNOWN_AGG_KEYWORDS:Array<FooterAggKeyword> = ['sum','average','avg','mean'];

    /** Make Table from rows with Objects or values */
    constructor(data:DataRows, columns:Array<string>=null)
    {
        if(Array.isArray(data) && data.length === 0)
        {
            // An empty table is legitimate: rows come later with addRow(), or the
            // table only carries a file (see xlsx()). The typeguards below would
            // read data[0] and throw.
            this._dataRows = [];
        }
        else if(isDataRowsValues(data)) 
        {
            // only rows with values [[r1v1,r1v2],[r2v1,r2v2]], make up column names
            // Set the columns later with setColumns()
            this._dataRows = data.map((row,rowIndex) => row.reduce((acc,val,valIndex) => 
            {
                // accumulator is the new row
                acc[`${this.DEFAULT_COL_NAME}${valIndex}`] = val;
                return acc
            }, {}))
        }
        else if(isDataRowsColumnValue(data))
        {
            this._dataRows = data;
        }
        else {
            // Left without rows, the table would fail later in some unrelated method
            throw new Error(`Table: Can't create table. Unknown data format. Please supply [{ col1:v1, col2:v2 }, ...] or [[r1v1,r1v2],...] with strings, numbers, booleans (or lists and plain objects) as values`);
        }
        // the formulas in the cells; worked out now where they can be (the columns may still get their names)
        this._takeFormulas(this._dataRows);
        this._recompute(false);
    }
    
    /** Pretty-print the table (header, rows and any footers) as an aligned grid to the console. */
    print():this
    {
        console.log(this._asciiTable());
        return this;
    }

    /** Render the table as an aligned unicode-box grid string (used by print()). */
    _asciiTable():string
    {
        const cols = this.columns();
        if(cols.length === 0){ return `${this._name ? this._name + ': ' : ''}(empty table)`; }

        // numbers as the column's format writes them ('#,##0.00'), the rest as text
        const fmt = (v:any, c?:string) => (v === null || v === undefined) ? ''
            : (formatNumber(v, this._style?.columns?.[c]?.format, this._style?.locale) ?? String(cellText(v)));
        const bodyRows = this._dataRows.map(row => cols.map(c => fmt(row[c], c)));
        const footerRows = this.computeFooterRows().map(f => cols.map(c => fmt(f.values[c], c)));

        // column widths: widest of header and all body/footer cells
        const widths = cols.map((c, i) =>
            Math.max(c.length, ...bodyRows.map(r => r[i].length), ...footerRows.map(r => r[i].length)));

        // right-align a column when every data cell in it is numeric, else left-align
        const rightAlign = cols.map(c => this._dataRows.length > 0 && this._dataRows.every(row => this._isNumeric(row[c])));

        const pad  = (s:string, i:number) => rightAlign[i] ? s.padStart(widths[i]) : s.padEnd(widths[i]);
        const line = (cells:Array<string>) => `│ ${cells.map((s,i) => pad(s,i)).join(' │ ')} │`;
        const rule = (l:string, m:string, r:string) => l + widths.map(w => '─'.repeat(w + 2)).join(m) + r;

        const out:Array<string> = [];
        if(this._name){ out.push(this._name); }
        out.push(rule('┌','┬','┐'));
        out.push(line(cols));
        out.push(rule('├','┼','┤'));
        bodyRows.forEach(r => out.push(line(r)));
        if(footerRows.length)
        {
            out.push(rule('├','┼','┤'));
            footerRows.forEach(r => out.push(line(r)));
        }
        out.push(rule('└','┴','┘'));
        return out.join('\n');
    }

    /** Get/set name */
    name(newName?:string):string|Table
    {
        if(!newName)
        { 
            return this._name;
        }
        this._db.renameTable(this, newName);
        return this;
    }

    /** Set the row schema for this table.
     *  Pass the name of a standard schema (e.g. schema('parts')) or a raw JSON Schema
     *  object. Every row is validated against it; existing rows are checked immediately.
     */
    schema(schema?:string|JSONSchema7):this
    {
        if(typeof schema === 'string')
        {
            const std = STANDARD_SCHEMAS[schema];
            if(!std)
            {
                throw new Error(`Table::schema(): Unknown standard schema '${schema}'. Known schemas: ${Object.keys(STANDARD_SCHEMAS).join(', ')}`);
            }
            this._schema = std;
        }
        else if(schema && typeof schema === 'object')
        {
            this._schema = Type.Unsafe(schema);
        }
        else {
            throw new Error(`Table::schema(schema): Please supply a standard schema name (e.g. 'parts') or a JSON Schema object`);
        }

        this.validate(); // check current rows against the new schema
        return this;
    }

    /** Validate every row against this table's schema. Throws on the first failing rows. */
    validate():this
    {
        if(!this._schema){ return this; }

        const failures:Array<string> = [];
        this._dataRows.forEach((row, i) =>
        {
            if(!Check(this._schema, row))
            {
                failures.push(`row ${i}: ${this._schemaErrors(row).join('; ')}`);
            }
        });

        if(failures.length)
        {
            throw new Error(`Table::validate(): ${failures.length} row(s) failed schema validation: ${failures.join(' | ')}`);
        }
        return this;
    }

    /** Validate a single row against the schema (no-op when no schema). Throws on failure. */
    _validateRow(row:DataRowColumnValue):void
    {
        if(!this._schema){ return; }
        if(!Check(this._schema, row))
        {
            throw new Error(`Table::validate(): row failed schema validation: ${this._schemaErrors(row).join('; ')}`);
        }
    }

    /** Human-readable validation messages for a row against the current schema */
    _schemaErrors(row:DataRowColumnValue):Array<string>
    {
        // @ts-ignore TS2589: TypeBox Errors can trigger excessively deep type instantiation
        return Errors(this._schema, row).map(e => e.message);
    }

    /** Save this Table in the database*/
    save(name?:string):Table
    {
        if(!this._db)
        {
            console.error(`Table::save: Table cannot register to the database. None given!`);
        }
        else {
            this._db.saveTable(this, name || this._name);
            this._name = name;
        }

        return this;
    }

    //// BASIC PROPERTIES ////

    firstRow():DataRowColumnValue
    {
        return this._dataRows[0] || {}
    }

    /** Get size of table in rows and columns */
    shape():Array<number> // [rows,columns]
    {
        return [this._dataRows.length, this._dataRows[0] ? Object.keys(this._dataRows[0]).length : 0];
    }
    
    size():Array<number>
    {
        return this.shape();
    }

    numRows():number
    {
        return this.shape()[0];
    }

    numColumns():number
    {
        return this.shape()[1];
    }

    /** Set name of columns */
    setColumns(names:Array<string>):Table
    {
        if(!Array.isArray(names))
        {
            throw new Error(`Table::setColumns(columns): Please names of columns in an Array!`)    
        }

        const oldNames = this.columns();
        const renamedTo = (k:string) => names[oldNames.indexOf(k)] || k;
        this._dataRows = this._dataRows.map( row => {
            const newRow = {};
            for (const [colName,val] of Object.entries(row))
            {
                const i = Object.keys(row).indexOf(colName);
                newRow[names[i] || colName] = val;
            } 
            // its formulas go with it, under the new names
            const own = cellFormulas.get(row);
            if(own){ cellFormulas.set(newRow, Object.fromEntries(Object.entries(own).map(([k, f]) => [renamedTo(k), f]))) }
            return newRow;
        })
        this._formulas = Object.fromEntries(Object.entries(this._formulas).map(([k, f]) => [renamedTo(k), f]));
        if(this._style)
        {
            // the style is keyed by column name too: rename by the table's column positions
            const renamed = (k:string) => names[oldNames.indexOf(k)] || k;
            const rename = (rec:Record<string, any>) => rec && Object.fromEntries(Object.entries(rec).map(([k, v]) => [renamed(k), v]));
            this._style = { ...this._style, columns: rename(this._style.columns), cells: this._style.cells?.map(rename) };
        }
        return this._recompute(false);
    }

    /** Get column names */
    columns():Array<string>
    {
        return this._dataRows.reduce( (agg, row) => 
        {
            Object.keys(row).forEach( (col) => 
            {
                if(!agg.includes(col))
                {
                    agg.push(col);
                }
            });
            return agg
        },
            []
        ) as Array<string>
    }


    /** Return index labels. By default serial integers */
    index():Array<string|number>
    {
        return Array.from(Array(this._dataRows.length).keys());
    }

    //// SIMPLE OPS ////

    /** Add a row, either as an array of values (zipped to the columns) or a column-value object */
    addRow(row:Array<string|number> | DataRowColumnValue):this
    {
        if(Array.isArray(row))
        {
            const newRow = this._zip(this.columns(), row);
            this._takeFormulas([newRow]);
            this._validateRow(newRow);
            this._dataRows.push(newRow)
        }
        else if(typeof row === 'object'){
            const fullRow = { ...this._zip(this.columns(), []), ...(row as Object) };
            this._takeFormulas([fullRow]);
            this._validateRow(fullRow);
            this._dataRows.push(fullRow); // can directly push the key:value pair
        }

        return this._recompute();
    }

    //// ALTERNATIVES ////

    /**
     *  Add a row that has alternatives: the first (or `chosen`) is the row of the table, and
     *  what it works out and adds up; the others can be picked instead where the table ends up:
     *  a choice on its HTML page (with what each costs more or less, given `compare`), a sheet
     *  'alternatives' in the workbook, a list in its data. Each row is given as to addRow(),
     *  formulas ('=...') too.
     *
     *      offer.addAlternatives([
     *          { group: 'Facade', description: 'Larch', material: 4200, installation: 2900 },
     *          { group: 'Facade', description: 'Thermowood', material: 3100, installation: 2900 },
     *      ], { labels: ['Larch', 'Thermowood'], column: 'group', compare: 'price (EUR)' })
     *
     *  With `row` a row already in the table gets them: it is the first alternative, the rows
     *  given the others:
     *
     *      offer.addAlternatives([{ group: 'Foundation', description: 'Concrete slab', ... }],
     *          { row: 'Foundation', labels: ['Ground screws', 'Concrete slab'], column: 'group' })
     */
    addAlternatives(rows:Array<DataRowColumnValue>, options:AlternativesOptions = {}):this
    {
        if(!Array.isArray(rows) || rows.length === 0 || rows.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
        {
            throw new Error(`Table::addAlternatives(rows): give the alternatives as rows by column, like [{ item: 'Larch', price: 10 }, { item: 'Thermowood', price: 8 }]`);
        }
        const full = rows.map(row => ({ ...this._zip(this.columns(), []), ...row }));
        this._takeFormulas(full);
        full.forEach(row => this._validateRow(row));
        if(options.row !== undefined)
        {
            const column = options.column ?? this.columns()[0]!;
            const at = typeof options.row === 'number' ? options.row : this._dataRows.findIndex(r => r[column] === options.row);
            if(!(at >= 0 && at < this._dataRows.length))
            {
                throw new Error(`Table::addAlternatives(): no row ${JSON.stringify(options.row)}${typeof options.row === 'string' ? ` in column '${column}'` : ''} to give alternatives`);
            }
            if(rowAlternatives.has(this._dataRows[at]!))
            {
                throw new Error(`Table::addAlternatives(): row ${JSON.stringify(options.row)} has alternatives already`);
            }
            this._setAlternatives(at, [this._dataRows[at]!, ...full], options);
            return this._recompute();
        }
        this._dataRows.push(full[0]!);
        this._setAlternatives(this._dataRows.length - 1, full, options);
        return this._recompute();
    }

    /** The rows that have alternatives: where they are, their labels, the chosen one and each
     *  alternative's values */
    alternatives():Array<TableAlternatives>
    {
        return this._dataRows.flatMap((row, i) =>
        {
            const alt = rowAlternatives.get(row);
            return alt ? [{ row: i, labels: [...alt.labels], chosen: alt.chosen, column: alt.column ?? this.columns()[0]!,
                ...(alt.compare ? { compare: alt.compare } : {}), rows: alt.rows }] : [];
        });
    }

    /**
     *  Pick another alternative of a row: the row by its number (from 0) or by its value in
     *  the choice's column or one of its labels; the alternative by its number or label.
     *
     *      offer.choose('Facade', 'Thermowood')
     */
    choose(row:number|string, alternative:number|string):this
    {
        const at = typeof row === 'number' ? row : this._dataRows.findIndex(r =>
        {
            const alt = rowAlternatives.get(r);
            return alt && (r[alt.column ?? this.columns()[0]!] === row || alt.labels.includes(row));
        });
        const alt = at >= 0 ? rowAlternatives.get(this._dataRows[at]) : undefined;
        if(!alt)
        {
            const rows = this.alternatives().map(a => `${a.row} (${a.labels.join(' / ')})`);
            throw new Error(`Table::choose(): no row with alternatives at ${JSON.stringify(row)}. ${rows.length ? `Rows with alternatives: ${rows.join(', ')}` : 'No row has alternatives: see addAlternatives()'}`);
        }
        const index = typeof alternative === 'number' ? alternative : alt.labels.indexOf(alternative);
        if(!(index >= 0 && index < alt.rows.length))
        {
            throw new Error(`Table::choose(): no alternative ${JSON.stringify(alternative)}. There are: ${alt.labels.join(', ')}`);
        }
        alt.chosen = index;
        this._dataRows[at] = alt.rows[index]!;
        return this._recompute();
    }

    /** Give the row at `index` its alternatives: `rows` (the row there is replaced by the chosen) */
    _setAlternatives(index:number, rows:DataRowsColumnValue, options:AlternativesOptions = {}):void
    {
        const column = options.column ?? this.columns()[0]!;
        if(options.column !== undefined && !this.columns().includes(options.column))
        {
            throw new Error(`Table::addAlternatives(): no column '${options.column}' to show the choice in. Columns: ${this.columns().join(', ')}`);
        }
        if(options.compare !== undefined && !this.columns().includes(options.compare))
        {
            throw new Error(`Table::addAlternatives(): no column '${options.compare}' to compare. Columns: ${this.columns().join(', ')}`);
        }
        if(options.labels !== undefined && (!Array.isArray(options.labels) || options.labels.length !== rows.length))
        {
            throw new Error(`Table::addAlternatives(): give a label for each of the ${rows.length} alternatives, got ${JSON.stringify(options.labels)}`);
        }
        const labels = rows.map((row, i) => String(options.labels?.[i] ?? (typeof row[column] === 'string' && row[column] !== '' ? row[column] : `Alternative ${i + 1}`)));
        const chosen = typeof options.chosen === 'string' ? labels.indexOf(options.chosen) : (options.chosen ?? 0);
        if(!(chosen >= 0 && chosen < rows.length))
        {
            throw new Error(`Table::addAlternatives(): no alternative ${JSON.stringify(options.chosen)} to choose. There are: ${labels.join(', ')}`);
        }
        const alt:RowAlternatives = { labels, rows, chosen, column, ...(options.compare ? { compare: options.compare } : {}) };
        rows.forEach(row => rowAlternatives.set(row, alt));
        this._dataRows[index] = rows[chosen]!;
    }

    /** The alternatives of a row in the table, if it has any */
    _alternativesOf(row:DataRowColumnValue):RowAlternatives|undefined
    {
        return rowAlternatives.get(row);
    }

    //// OPTIONS ////

    /**
     *  An option of the table: named choices, each setting values the formulas read (vars()
     *  under the option's name). Where the table ends up the choice can be changed: a select
     *  over its HTML page, the values sheet of its workbook. With a label as the second
     *  argument it picks that choice; with the name alone it gives the chosen one.
     *
     *      offer.option('phases', {
     *          label: 'Build scenario',
     *          choices: { 'Full service': { onsite: 1, assembly: 1 }, 'DIY': { onsite: 0, assembly: 0 } },
     *          chosen: 'Full service',
     *      })                                           // formulas read phases.onsite, phases.assembly
     *      offer.option('phases', 'DIY')
     *      offer.option('phases')                       // 'DIY'
     */
    option(name:string):string|null;
    option(name:string, choice:string):this;
    option(name:string, spec:{ label?:string, choices:Record<string, Record<string, any>>, chosen?:string }):this;
    option(name:string, spec?:string|{ label?:string, choices:Record<string, Record<string, any>>, chosen?:string }):string|null|this
    {
        const own = this._options.find(o => o.name === name);
        if(spec === undefined){ return own?.chosen ?? null }
        if(typeof spec === 'string')
        {
            if(!own){ throw new Error(`Table::option('${name}'): no such option. ${this._options.length ? `Options: ${this._options.map(o => o.name).join(', ')}` : 'Give its choices first: option(name, { choices })'}`) }
            if(!(spec in own.choices)){ throw new Error(`Table::option('${name}'): no choice '${spec}'. There are: ${Object.keys(own.choices).join(', ')}`) }
            own.chosen = spec;
            return this.vars({ [name]: { ...(this._vars[name] ?? {}), ...own.choices[spec] } });
        }
        const choices = spec?.choices;
        if(!name || typeof name !== 'string' || !choices || typeof choices !== 'object' || !Object.keys(choices).length
            || Object.values(choices).some(c => !c || typeof c !== 'object' || Array.isArray(c)))
        {
            throw new Error(`Table::option(name, { choices }): give the choices by label, each the values it sets, like { 'Full service': { onsite: 1 }, 'DIY': { onsite: 0 } }`);
        }
        const chosen = spec.chosen ?? Object.keys(choices)[0]!;
        if(!(chosen in choices)){ throw new Error(`Table::option('${name}'): no choice '${chosen}' to choose. There are: ${Object.keys(choices).join(', ')}`) }
        const option:TableOption = { name, label: spec.label ?? name, choices, chosen };
        this._options = [...this._options.filter(o => o.name !== name), option];
        return this.vars({ [name]: { ...(this._vars[name] ?? {}), ...choices[chosen] } });
    }

    /** The options of the table (see option()) */
    options():Array<TableOption>
    {
        return this._options.map(o => ({ ...o, choices: { ...o.choices } }));
    }

    /** The values the footers show in their cells ({ var: ... }), by path: where they can be changed */
    _footerVars():Set<string>
    {
        return new Set(this._footers.filter(({ options }) => options.groupBy === undefined)
            .flatMap(({ spec }) => Object.values(spec).filter(isFooterVar).map(v => v.var)));
    }

    //// FOOTERS ////

    /** Declare a footer block: per-column aggregations rendered as summary row(s) below the table.
     *  The spec maps column name to an aggregation keyword ('sum'|'average'|...), a custom
     *  function (values, rows) => value, or a literal label string.
     *  With options.groupBy the footer expands into one subtotal row per unique group value(s).
     *  Multiple footer() calls stack. Footers are stored separately from the row data.
     */
    footer(spec:FooterSpec, options:FooterOptions = {}):this
    {
        if(!spec || typeof spec !== 'object')
        {
            throw new Error(`Table::footer(spec, options): Please supply a footer spec like { length: 'sum', subpart: 'Total' }`);
        }
        // a formula in it is read now, so a mistake stops at the call that has it
        Object.values(spec).filter(isFormulaText).forEach(v => parseFormula(v as string));
        Object.entries(spec).filter(([, v]) => v && typeof v === 'object' && !isFooterVar(v)).forEach(([c]) =>
        {
            throw new Error(`Table::footer(): '${c}' is no footer cell. A cell is 'sum', a label, a formula ('=...'), a function, or a value the formulas read: { var: 'vat' }`);
        });
        this._footers.push({ spec, options });
        return this;
    }

    /** Remove all declared footer blocks */
    clearFooters():this
    {
        this._footers = [];
        return this;
    }

    /** Expand all declared footer blocks into concrete rendered rows */
    computeFooterRows():Array<ComputedFooterRow>
    {
        return this._footers.flatMap(({ spec, options }) => this._footerBlock(spec, options));
    }

    /** The rows of one footer block: one, or one per group */
    _footerBlock(spec:FooterSpec, options:FooterOptions):Array<ComputedFooterRow>
    {
        const result:Array<ComputedFooterRow> = [];
        {
            const line = options.line !== false; // default true
            const bold = options.bold !== false; // default true
            const fill = options.fill;

            const groupByCols = (options.groupBy === undefined) ? []
                : (Array.isArray(options.groupBy) ? options.groupBy : [options.groupBy]);

            if(groupByCols.length === 0)
            {
                // single summary row over the whole table
                result.push({ values: this._computeFooterValues(spec, this._dataRows), line, bold, fill });
            }
            else
            {
                // one subtotal row per unique combination of groupBy column value(s), in first-seen order
                const groupKey = (row:DataRowColumnValue) => groupByCols.map(c => row[c]).join(' ');
                const seen = new Set<string>();
                const groupOrder:Array<string> = [];
                this._dataRows.forEach(row =>
                {
                    const k = groupKey(row);
                    if(!seen.has(k)){ seen.add(k); groupOrder.push(k); }
                });

                groupOrder.forEach((k, i) =>
                {
                    const groupRows = this._dataRows.filter(row => groupKey(row) === k);
                    const values = this._computeFooterValues(spec, groupRows);
                    // fill in the groupBy column(s) with this group's value(s)
                    groupByCols.forEach(c => { values[c] = groupRows[0]?.[c] ?? ''; });
                    result.push({ values, line: line && i === 0, bold, fill }); // only first row of block carries the line
                });
            }
        }

        return result;
    }

    /** Resolve every column in a footer spec over the given rows into a single values object */
    _computeFooterValues(spec:FooterSpec, rows:DataRowsColumnValue):DataRowColumnValue
    {
        const values:DataRowColumnValue = {};
        // start blank for all known columns so missing cells render empty
        this.columns().forEach(col => { values[col] = ''; });

        for (const [col, colSpec] of Object.entries(spec))
        {
            values[col] = this._resolveFooterCell(colSpec, rows.map(r => r[col]), rows);
        }
        return values;
    }

    /** Resolve a single footer cell spec into a value */
    _resolveFooterCell(colSpec:FooterColumnSpec, values:Array<any>, rows:DataRowsColumnValue):any
    {
        if(typeof colSpec === 'function')
        {
            return colSpec(values, rows);
        }
        if(isFooterVar(colSpec))
        {
            return this._var(colSpec.var.split('.'), { source: colSpec.var } as Formula);
        }
        if(typeof colSpec === 'string' && this.KNOWN_AGG_KEYWORDS.includes(colSpec as FooterAggKeyword))
        {
            return this._aggregate(colSpec as FooterAggKeyword, values);
        }
        if(isFormulaText(colSpec))
        {
            // in a footer a column stands for its total over the rows under it: '=price * vat / 100'
            const f = parseFormula(colSpec);
            return evaluateFormula(f, {
                get: path => this.columns().includes(path[0]!)
                    ? this._aggregate('sum', rows.map(r => r[path[0]!]))
                    : this._var(path, f),
                column: name => rows.map(r => r[name]),
            });
        }
        if(typeof colSpec === 'string'){ return unescapeFormulaText(colSpec) }
        // any other string is a literal label
        return colSpec;
    }

    /** Built-in numeric aggregations. Single switch is the extension point for min/max/count etc. */
    _aggregate(keyword:FooterAggKeyword, values:Array<any>):number
    {
        const nums = values.filter(v => this._isNumeric(v)).map(v => parseFloat(v));
        switch(keyword)
        {
            case 'sum':
                return nums.reduce((s,v) => s + v, 0);
            case 'average':
            case 'avg':
            case 'mean':
                return nums.length ? nums.reduce((s,v) => s + v, 0) / nums.length : 0;
            default:
                return NaN;
        }
    }

    //// SLICING AND DICING ////

    // TODO filtering, joins, merges, etc

    /** Get/set the id column: the column used as row identity and default group key */
    id():string;
    id(columnName:string):this;
    id(columnName?:string):string|this
    {
        if(columnName === undefined)
        {
            return this._idColumn;
        }
        if(!this._checkColumn(columnName))
        {
            throw new Error(`Table::id(columnName): No column '${columnName}'. Columns: ${this.columns().join(', ')}`);
        }
        this._idColumn = columnName;
        return this;
    }

    /** Sort rows in place. `by` is a column name or a compare fn(row1,row2); order 'asc'|'desc'. */
    sort(by:string|((a:DataRowColumnValue, b:DataRowColumnValue) => number), order:'asc'|'desc'='asc'):this
    {
        const dir = (order === 'desc') ? -1 : 1;

        if(typeof by !== 'function' && !this._checkColumn(by))
        {
            throw new Error(`Table::sort(by): No column '${by}'. Columns: ${this.columns().join(', ')}`);
        }
        const compare = (typeof by === 'function') ? by : (a:DataRowColumnValue, b:DataRowColumnValue) =>
        {
            const va = a[by];
            const vb = b[by];
            return (this._isNumeric(va) && this._isNumeric(vb))
                ? parseFloat(va) - parseFloat(vb)
                : String(va ?? '').localeCompare(String(vb ?? ''));
        };

        // sort the row positions, so the cell styles move along with their rows
        const positions = this._dataRows.map((_, i) => i).sort((a, b) => compare(this._dataRows[a], this._dataRows[b]) * dir);
        this._dataRows = positions.map(i => this._dataRows[i]);
        if(this._style?.cells)
        {
            this._style = { ...this._style, cells: positions.map(i => this._style.cells[i] ?? null) };
        }
        return this;
    }

    /** Group rows by a column (defaults to the id column). Within each group numeric columns
     *  are summed and string columns collapsed to their unique values, comma-joined. */
    group(by?:string):this
    {
        const col = by ?? this._idColumn;
        if(!col)
        {
            throw new Error(`Table::group(by): No column given and no id() column set`);
        }
        if(!this._checkColumn(col))
        {
            throw new Error(`Table::group(by): No column '${col}'. Columns: ${this.columns().join(', ')}`);
        }

        const cols = this.columns();
        // bucket rows by group value, keeping first-seen order (as computeFooterRows does)
        const groups = new Map<any, DataRowsColumnValue>();
        const order:Array<any> = [];
        this._dataRows.forEach(row =>
        {
            const k = row[col];
            if(!groups.has(k)){ groups.set(k, []); order.push(k); }
            groups.get(k).push(row);
        });

        this._dataRows = order.map(k =>
        {
            const groupRows = groups.get(k);
            const out:DataRowColumnValue = {};
            cols.forEach(c =>
            {
                if(c === col){ out[c] = k; return; } // the group key stays as-is
                const values = groupRows.map(r => r[c]);
                if(values.every(v => this._isNumeric(v)))
                {
                    out[c] = values.reduce((s,v) => s + parseFloat(v), 0); // sum numbers
                }
                else {
                    // unique non-empty values, comma-joined
                    out[c] = [...new Set(values.filter(v => v != null && v !== ''))].join(', ');
                }
            });
            return out;
        });
        if(this._style?.cells)
        {
            // grouped rows are new rows: only the column styles still apply
            this._style = { ...this._style, cells: undefined };
        }
        // and they hold totals: a formula over them would not give the total of what it gave per row
        this._formulas = {};
        return this;
    }

    /** Append the rows of another Table to this one (validated against this table's schema). */
    append(other:Table):this
    {
        other.toDataRows().forEach(row =>
        {
            const copy = { ...row };
            const own = cellFormulas.get(row) ?? {};
            // the other table's column formulas hold for its rows: they come along as the rows' own
            const theirs = { ...Object.fromEntries(Object.entries(other._formulas).filter(([k]) => !(k in own))), ...own };
            if(Object.keys(theirs).length){ cellFormulas.set(copy, theirs) }
            this._validateRow(copy);
            this._dataRows.push(copy);
        });
        this._vars = { ...other._vars, ...this._vars };
        return this._recompute();
    }

    //// FORMULAS ////

    /**
     *  Get or set the formula of a column: every row works it out from its own cells, as a
     *  spreadsheet's calculated column. A cell can hold its own: '=area * pricem2' in a row.
     *
     *  A formula is a small expression: column names, numbers, 'text', + - * / %, comparisons,
     *  && || !, `a ? b : c`, and if(), round(), min(), max(), abs(), sum(column), col('odd name').
     *  It also reads the values given with vars(), and the make settings (`vat`, `rate`,
     *  `margins.labor`) when nothing else has that name. The Excel and HTML outputs keep the
     *  formulas: change a value there and what depends on it follows.
     *
     *  @param column the column to work out (it is added when the table has none by that name)
     *  @param formula '=area * pricem2' (the '=' may be left out); null takes it away, values stay
     *
     *  @example
     *  offer = calc.table('offer', [{ item: 'walls', area: 100, pricem2: 50 }, { item: 'roof', area: 80, pricem2: 65 }])
     *  offer.formula('price', '=area * pricem2')
     *  offer.formula('discount', '=area < 90 ? 0 : price * 0.05')
     *  offer.vars({ vat: 21 }).formula('total', '=round((price - discount) * (1 + vat / 100), 2)')
     *  offer.footer({ item: 'Total', price: 'sum', total: 'sum' })
     */
    formula(column:string):string|undefined;
    formula(column:string, formula:string|null):this;
    formula(column:string, formula?:string|null):string|undefined|this
    {
        if(formula === undefined){ return this._formulas[column] ? `=${this._formulas[column].source}` : undefined }
        if(formula === null)
        {
            delete this._formulas[column];
            return this;
        }
        this._formulas[column] = parseFormula(formula);
        if(!this.columns().includes(column)){ this._dataRows.forEach(row => { row[column] = null }) }
        return this._recompute();
    }

    /** The formulas of the columns, by column: { price: '=area * pricem2' } */
    formulas():Record<string, string>
    {
        return Object.fromEntries(Object.entries(this._formulas).map(([k, f]) => [k, `=${f.source}`]));
    }

    /** The formula of one cell, its own or its column's ('=area * pricem2'), if it has one */
    cellFormula(rowIndex:number, column:string):string|undefined
    {
        const f = this._formulaOf(this._dataRows[rowIndex], column);
        return f ? `=${f.source}` : undefined;
    }

    /**
     *  Get or set values the formulas read besides the cells of their row: { vat: 21 }.
     *  Nested values are read by their path: { margins: { labor: 10 } } as `margins.labor`.
     *  Given again, they are laid over the ones before.
     */
    vars():Record<string, any>;
    vars(values:Record<string, any>):this;
    vars(values?:Record<string, any>):Record<string, any>|this
    {
        if(values === undefined){ return this._vars }
        if(!values || typeof values !== 'object' || Array.isArray(values))
        {
            throw new Error(`Table::vars(values): give the values by name, like { vat: 21, margins: { labor: 10 } }`);
        }
        this._vars = { ...this._vars, ...values };
        return this._recompute();
    }

    /** Does the table work anything out: a column formula, a cell's own, or a footer's */
    hasFormulas():boolean
    {
        return Object.keys(this._formulas).length > 0
            || this._dataRows.some(row => cellFormulas.has(row) || rowAlternatives.has(row))
            || this._footers.some(({ spec }) => Object.values(spec).some(isFormulaText));
    }

    /** Every value the formulas read that is not a cell: name path → value (for the outputs
     *  that keep the formulas, so they can be changed there) */
    usedVars():Map<string, any>
    {
        const formulas = [
            ...Object.values(this._formulas),
            ...this._dataRows.flatMap(row => (rowAlternatives.get(row)?.rows ?? [row]).flatMap(r => Object.values(cellFormulas.get(r) ?? {}))),
            ...this._footers.flatMap(({ spec }) => Object.values(spec).filter(isFormulaText).map(v => parseFormula(v as string))),
        ];
        const cols = this.columns();
        const used = new Map<string, any>();
        formulas.forEach(f => f.names.filter(p => !cols.includes(p[0]!)).forEach(p => used.set(p.join('.'), this._var(p, f))));
        return used;
    }

    /** The formula a cell is worked out with: its own, else its column's */
    _formulaOf(row:DataRowColumnValue, column:string):Formula|undefined
    {
        return (row && cellFormulas.get(row)?.[column]) ?? this._formulas[column];
    }

    /** Move the formulas out of these rows' cells: they are kept by row, the cell gets the value */
    _takeFormulas(rows:DataRowsColumnValue):void
    {
        rows.forEach(row =>
        {
            Object.entries(row).forEach(([col, v]) =>
            {
                if(isFormulaText(v))
                {
                    cellFormulas.set(row, { ...(cellFormulas.get(row) ?? {}), [col]: parseFormula(v) });
                    row[col] = null;
                }
                else if(typeof v === 'string' && v.startsWith('\\=')){ row[col] = unescapeFormulaText(v) }
            });
        });
    }

    /** A value a formula reads that is not a cell: from vars(), else from the make settings */
    _var(path:Array<string>, f:Formula):any
    {
        const own = atPath(this._vars, path);
        if(own.found){ return own.value }
        const settings = (() =>
        {
            try { return (this._db as any)?._archiyou?.modeler?.make?.settings?.() }
            catch { return undefined }
        })();
        const fromMake = settings ? atPath(settings, path) : { found: false };
        if(fromMake.found){ return fromMake.value }
        throw new Error(`formula '=${f.source}': no column or value named '${path.join('.')}'. Columns: ${this.columns().join(', ')}${Object.keys(this._vars).length ? `; values: ${Object.keys(this._vars).join(', ')}` : ''}`);
    }

    /** Work out every cell that has a formula, in the order they need each other.
     *  @param strict - throw on a formula that cannot be worked out; not while the table is made,
     *      as its columns may only get their names after (calc.table(name, rows, columns)) */
    _recompute(strict = true):this
    {
        const rows = this._dataRows;
        // the alternatives not chosen are worked out too, with the table's rows for its columns
        const others = rows.flatMap(row => (rowAlternatives.get(row)?.rows ?? []).filter(r => r !== row));
        if(!Object.keys(this._formulas).length && ![...rows, ...others].some(row => cellFormulas.has(row))){ return this }
        const cols = new Set(this.columns());
        const done = new Map<object, Set<string>>();
        const busy = new Set<string>();

        const cell = (row:DataRowColumnValue, col:string):any =>
        {
            const f = this._formulaOf(row, col);
            if(!f || done.get(row)?.has(col)){ return row[col] }
            const at = `${rows.indexOf(row)}:${col}`;
            if(busy.has(at)){ throw new Error(`formula '=${f.source}' in '${col}' needs its own value, through ${[...busy].map(b => b.split(':')[1]).join(' → ')}`) }
            busy.add(at);
            try
            {
                row[col] = evaluateFormula(f, {
                    get: path => cols.has(path[0]!)
                        ? (path.length > 1 ? atPath(cell(row, path[0]!), path.slice(1)).value : cell(row, path[0]!))
                        : this._var(path, f),
                    column: name => rows.map(r => cell(r, name)),
                });
            }
            finally { busy.delete(at) }
            done.set(row, (done.get(row) ?? new Set()).add(col));
            return row[col];
        };

        rows.forEach((row, i) => [...cols].forEach(col =>
        {
            try { cell(row, col) }
            catch(e:any)
            {
                if(strict){ throw new Error(`Table${this._name ? ` '${this._name}'` : ''}, row ${i + 1}, column '${col}': ${e?.message ?? e}`) }
            }
        }));
        others.forEach(row => [...cols].forEach(col =>
        {
            try { cell(row, col) }
            catch(e:any)
            {
                if(strict){ throw new Error(`Table${this._name ? ` '${this._name}'` : ''}, alternative '${rowAlternatives.get(row)!.labels[rowAlternatives.get(row)!.rows.indexOf(row)]}', column '${col}': ${e?.message ?? e}`) }
            }
        }));
        return this;
    }

    //// STYLE ////

    /** Get or set the look of the table: header, column and cell fills, fonts, alignment,
     *  number formats and column widths. The Data tool shows it, and the xlsx export carries it.
     *  `locale` sets the separators of formatted numbers ('nl-NL': 1.000,50), like the sheet shows them.
     *  Tables from a spreadsheet (like the cloudcalc module's) get the sheet's style this way.
     *  Pass {} to clear it.
     *
     *  @example
     *  calc.table('parts', [{ part: 'leg', price: 12.5 }, { part: 'top', price: 80 }])
     *      .style({ header: { fill: '#1f4e78', color: '#ffffff', bold: true },
     *               columns: { price: { format: '"€ "#,##0.00', align: 'right', width: 100 } }, locale: 'nl-NL' })
     */
    style():TableStyle|null;
    style(style:TableStyle):this;
    style(style?:TableStyle):TableStyle|null|this
    {
        if(style === undefined){ return this._style; }
        if(!isTableStyle(style))
        {
            throw new Error(`Table::style(style): Please supply a style like { header: { bold: true }, columns: { price: { format: '#,##0.00' } } }`);
        }
        this._style = (Object.keys(style).length === 0) ? null : style;
        return this;
    }

    /** The style of one body cell: its column style with the cell's own overrides on top */
    cellStyle(rowIndex:number, column:string):CellStyle
    {
        return cellStyleOf(this._style, rowIndex, column);
    }

    //// OUTPUT ////

    /** Output raw data in rows 
     * in format { [col1: row1val, col2: row1val2], [col1: row2val, ..] ... }
    * */
    toData():DataRows
    {
        return this._dataRows
    }

    /**
     * Attach a ready-made .xlsx to this table. toExcel() — and with it the
     * `<pipeline>/tables/<name>/xlsx` output — then delivers these bytes instead
     * of a workbook generated from the rows.
     *
     * This is how a module hands the script a spreadsheet it produced (the
     * cloudcalc module's `wb.xlsx(name)`, for instance) without
     * the output machinery having to know about it. Accepts the bytes, or a
     * base64 string as they arrive over a JSON hop.
     */
    xlsx(data:ArrayBuffer|Uint8Array|string):this
    {
        if(typeof data === 'string')
        {
            this._xlsx = base64ToArrayBuffer(data);
        }
        else if(data instanceof Uint8Array)
        {
            this._xlsx = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        }
        else if(data instanceof ArrayBuffer)
        {
            this._xlsx = data;
        }
        else {
            throw new Error(`Table::xlsx(): expected an ArrayBuffer, Uint8Array or base64 string, got ${typeof data}`);
        }
        return this;
    }

    /**
     * Attach a ready-made HTML page to this table. toHtml() — and with it the
     * `<pipeline>/tables/<name>/html` output — then delivers this page instead
     * of one generated from the rows: a page laid out for a client, say, whose
     * rows are its lines.
     */
    html(page:string):this
    {
        if(typeof page !== 'string')
        {
            throw new Error(`Table::html(): expected the page as a string, got ${typeof page}`);
        }
        this._html = page;
        return this;
    }

    /** The header a column shows: its label (style columns.<name>.label), else its name. The
     *  name stays what formulas, scripts and data read; the label is for the reader (another
     *  language, a shorter word). */
    headerOf(column:string):string
    {
        return this._style?.columns?.[column]?.label ?? column;
    }

    /** This Table as an HTML page: one table of its rows, readable on a phone and in print, with
     *  the look of its style (number formats in its locale, column and cell styles, its title and
     *  caption). A table that works things out (formulas) gets a page that keeps doing so, its
     *  numbers fields (see tableHtml.ts); else the page has no script. A page attached with html()
     *  is returned as-is.
     *  @param title - The page's title when the style has none. Default: the table's name. */
    toHtml(title?:string):string
    {
        if(this._html !== null){ return this._html; }
        return (this.hasFormulas() || this._options.length) ? interactiveTableHtml(this, title) : staticTableHtml(this, title);
    }

    /** Export this Table to Excel format in ArrayBuffer
     * We use write-excel-file (https://www.npmjs.com/package/write-excel-file)
     *  And use automatic value type detection.
     *  A workbook attached with xlsx() is returned as-is.
    */
    async toExcel():Promise<ArrayBuffer>
    {
        if(this._xlsx){ return this._xlsx; }

        // a hidden column (style) goes last: its values are there for the formulas
        const cols = [...this.columns().filter(c => !this._style?.columns?.[c]?.hidden), ...this.columns().filter(c => this._style?.columns?.[c]?.hidden)];
        // header row: bold unless the style says otherwise
        const headerRow = cols.map( colName => ({ value: this.headerOf(colName), ...excelCellProps({ bold: true, ...(this._style?.header ?? {}) }) }) );

        /*  The formulas stay formulas: a cell of the row is its cell ('B2'), a column's total is
            its range, and a value the formulas read besides the rows is a cell on a sheet of its
            own ('values'), where it can be changed. */
        const letter = (i:number):string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
        const last = this._dataRows.length + 1;
        const range = (name:string) => { const L = letter(cols.indexOf(name)); return `${L}$2:${L}$${last}` };
        // a value a footer shows in its cell ({ var }) is that cell, where it is changed; the other
        // values the formulas read are on a sheet of their own, under the options
        const blocks = this._footers.map(({ spec, options }) => ({ spec, options, rows: this._footerBlock(spec, options) }));
        const boundAt = new Map<string, string>();
        blocks.reduce((at, { spec, options, rows }) =>
        {
            if(options.groupBy === undefined){ Object.entries(spec).forEach(([c, v]) => { if(isFooterVar(v)){ boundAt.set(v.var, `$${letter(cols.indexOf(c))}$${at}`) } }) }
            return at + rows.length;
        }, last + 1);
        const used = (this.hasFormulas() || this._options.length) ? [...this.usedVars().entries()].filter(([k]) => !boundAt.has(k)) : [];
        const valuesSheet = 'values';
        const optionRows = this._options.length + (this._options.length ? 1 : 0);
        const varRef = (path:Array<string>) => boundAt.get(path.join('.')) ?? `${valuesSheet}!$B$${used.findIndex(([k]) => k === path.join('.')) + 2 + optionRows}`;
        const rowRefs = (r:number) => ({
            ref: (path:Array<string>) => cols.includes(path[0]!) ? `${letter(cols.indexOf(path[0]!))}${r}` : varRef(path),
            range,
        });
        const footRefs = { ref: (path:Array<string>) => cols.includes(path[0]!) ? `SUM(${range(path[0]!)})` : varRef(path), range };

        // an empty cell has no type, and write-excel-file takes a number format on typed cells only
        const valueCell = (value:any, props:Record<string, any>) =>
            (value === null || value === undefined || value === '') ? (({ format, ...rest }) => ({ value: null, ...rest }))(props) : { value, ...props };
        const dataRows = this._dataRows.map( (row, rowIndex) =>
            cols.map( colName =>
            {
                const f = this._formulaOf(row, colName);
                return f
                    ? { type: 'Formula', value: formulaToExcel(f, rowRefs(rowIndex + 2)), ...excelCellProps(this.cellStyle(rowIndex, colName)) }
                    : valueCell(cellText(row[colName]), excelCellProps(this.cellStyle(rowIndex, colName))); // no type, automatic detection
            })
        );

        // the footers under them: totals as SUM(), formulas as formulas, the rest as values
        const footerRows = blocks.flatMap(({ spec, options, rows }) => rows.map(f =>
            cols.map(c =>
            {
                const own = spec[c];
                const style = excelCellProps({ ...(this._style?.columns?.[c] ?? {}), ...(isFooterVar(own) && own.format ? { format: own.format } : {}), bold: f.bold });
                const grouped = options.groupBy !== undefined;
                if(!grouped && own === 'sum'){ return { type: 'Formula', value: `SUM(${range(c)})`, ...style } }
                if(!grouped && isFormulaText(own)){ return { type: 'Formula', value: formulaToExcel(parseFormula(own), footRefs), ...style } }
                return valueCell(cellText(f.values[c] === '' ? null : f.values[c]), style);
            })));

        // column widths in Excel character units (about 7px each)
        const columns = this._style?.columns
            ? cols.map(c => this._style.columns[c]?.width ? { width: Math.round(this._style.columns[c].width / 7) } : {})
            : undefined;

        const sheet = [headerRow, ...dataRows, ...footerRows];
        const mainSheet = excelSheetName(this._name);
        const sheets:Array<{ name:string, rows:Array<any>, columns?:Array<any> }> = [{ name: mainSheet, rows: sheet, ...(columns ? { columns } : {}) }];

        /*  Every alternative of a row, on a sheet of its own: the row it is of, its name, whether
            it is the one in the table, and its cells, formulas as formulas (its own row's cells,
            the table's totals on the first sheet) */
        const alternatives = this.alternatives();
        if(alternatives.length)
        {
            const first = 3; // its cells after the row, the alternative and whether it is chosen
            const quoted = `'${mainSheet.replace(/'/g, "''")}'`;
            let at = 1;
            const altRows = alternatives.flatMap(a => a.rows.map((row, i) =>
            {
                at++;
                const refs = {
                    ref: (path:Array<string>) => cols.includes(path[0]!) ? `${letter(first + cols.indexOf(path[0]!))}${at}` : varRef(path),
                    range: (name:string) => `${quoted}!${range(name)}`,
                };
                const of = this._dataRows[a.row]![a.column];
                return [
                    { value: cellText(of) ?? null }, { value: a.labels[i] }, { value: i === a.chosen ? '✓' : null },
                    ...cols.map(c =>
                    {
                        const f = this._formulaOf(row, c);
                        const props = excelCellProps(this.cellStyle(a.row, c));
                        return f ? { type: 'Formula', value: formulaToExcel(f, refs), ...props } : valueCell(cellText(row[c]), props);
                    }),
                ];
            }));
            sheets.push({ name: 'alternatives', rows: [
                [this.headerOf(alternatives[0]!.column), 'alternative', 'chosen', ...cols.map(c => this.headerOf(c))].map(v => ({ value: v, fontWeight: 'bold' })),
                ...altRows,
            ], columns: [{ width: 18 }, { width: 18 }, { width: 8 }, ...(columns ?? cols.map(() => ({})))] });
        }
        if(used.length || this._options.length)
        {
            sheets.push({ name: valuesSheet, rows: [
                // the options: the chosen one, and the others to pick from (their values set below)
                ...(this._options.length ? [
                    ...this._options.map(o => [{ value: o.label, fontWeight: 'bold' }, { value: o.chosen }, { value: Object.keys(o.choices).join(' / ') }]),
                    [{ value: null }],
                ] : []),
                [{ value: 'value', fontWeight: 'bold' }, { value: 'amount', fontWeight: 'bold' }],
                ...used.map(([k, v]) => [{ value: this._style?.vars?.[k]?.label ?? k }, { value: cellText(v) }]),
            ], columns: [{ width: 24 }, { width: 14 }, { width: 40 }] });
        }
        // see options: https://gitlab.com/catamphetamine/write-excel-file
        const blob = sheets.length > 1
            ? await writeXlsxFile(sheets.map(sh => sh.rows) as any, { sheets: sheets.map(sh => sh.name), columns: sheets.map(sh => sh.columns ?? []) } as any)
            : await writeXlsxFile(sheet as any, columns ? { columns } : {});
        return blob.arrayBuffer();
    }

    /** Output to Row objects */
    toDataRows():DataRowsColumnValue // TODO: TS typing
    {
        return this._dataRows;
    }

    /** Output to raw Array of values of this column */
    toDataColumn(columnName:string):Array<number|string>
    {
        return this._dataRows.map(row => row[columnName]); 
    }

    //// UTILS ////

    _protectNullUndefined(value:any)
    {
        if(value == null){
            return NaN;
        }
        if(value == undefined)
        {
            return NaN;
        }
        return value;
    }

    _zip(keys:Array<string>,values:Array<any>)
    {
        let obj = {};
        
        keys.forEach( (key, index) =>
        {
            obj[key] = values[index] ?? null
        });

        return obj;
    }

    _checkColumn(name:string)
    {
        return this.columns().includes(name);
    }

    _checkColumns(names:Array<string>)
    {
        return names.filter( name => this._checkColumn(name));
    }

    /** Remap keys of Object to new */
    _remapObject(obj:Object, map:Object)
    {
        let newObj = {}
        for (const [key,value] of Object.entries(obj))
        {
            newObj[map[key]] = value;
        }

        return newObj;
    }

    /** We need to convert some values into their real type */
    _makeRealValue(value:string)
    {
        // null
        if(value == 'null'){ return null; };
        // booleans
        if(value == 'false'){ return false;}
        if(value == 'true'){ return true; }
        // numbers
        if (this._isNumeric(value))
        {
            return parseFloat(value);
        }
        return value;

    }

    _isNumeric(value:string)
    {
        if(typeof value == 'number'){
            return true;
        }
        else {
            return !isNaN(value as any) && !isNaN(parseFloat(value)); // avoid TS errors
        }

    }

    _checkObject(obj:Object,columns:Array<string>)
    {
        for (let i = 0; i < columns.length; i++)
        {
            if(!Object.keys(obj).includes(columns[i]))
            {
                return false;
            }
        }
        return true;
    }

    _range(startIndex:number, endIndex:number):Array<number>
    {
        return Array.from({length: (endIndex - startIndex)}, (v, k) => k + startIndex);
    }
}

/** A CellStyle as write-excel-file cell properties */
function excelCellProps(style:CellStyle):Record<string, any>
{
    const props:Record<string, any> = {};
    if(style.fill){ props.backgroundColor = style.fill; }
    if(style.color){ props.textColor = style.color; }
    if(style.bold){ props.fontWeight = 'bold'; }
    if(style.italic){ props.fontStyle = 'italic'; }
    if(style.align){ props.align = style.align; }
    if(style.format){ props.format = style.format; }
    return props;
}

/** Decode base64 into an ArrayBuffer, in the browser (atob) and in Node (Buffer). */
function base64ToArrayBuffer(b64:string):ArrayBuffer
{
    if(typeof atob === 'function')
    {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for(let i = 0; i < bin.length; i++){ out[i] = bin.charCodeAt(i); }
        return out.buffer;
    }
    const buf = Buffer.from(b64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}
