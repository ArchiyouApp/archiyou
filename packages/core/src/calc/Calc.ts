/**
 *  Calc.ts
 *      Generate data tables and do basic data analytics 
 */

 import { ArchiyouModules } from '../types';
 
 import { Db } from './Db'
 import { Table } from './Table'
 import type { Metric, MetricName, MetricOptions, TableLocation, DataRows } from './types' 
 import { isDataRows, isTableStyle } from './typeguards'
 import { ContentNeededError, contentKey, type AyContentItem } from '../modules/sdkTypes'
 import { recordsPath } from '../modules/contentNeeds'

 /** A dataset as a run is given it (content kind 'records'): the server's DatasetData. */
 interface RecordsContent
 {
    revision:number
    records:Array<{
        owner:string, key:string, rev:number, version:string|null, visibility:string, created:string,
        values:Record<string, unknown>, data:Record<string, unknown>,
    }>
 }

 /** A record's table as rows of plain objects; anything else reads as no rows. */
 function rowsOf(table:unknown):Array<Record<string, unknown>>
 {
    return Array.isArray(table) ? table.filter((row) => row && typeof row === 'object' && !Array.isArray(row)) : [];
 }

 /** A record's tables by name, as rows. Printed (in a table cell) as their names: the rows stay
  *  out of the grid. The names are a toString that is not enumerable, so it does not travel. */
 function recordTables(data:Record<string, unknown>|null|undefined):Record<string, Array<Record<string, unknown>>>
 {
    const tables = Object.fromEntries(Object.entries(data ?? {}).map(([name, table]) => [name, rowsOf(table)]));
    Object.defineProperty(tables, 'toString', { value: () => Object.keys(tables).join(', '), enumerable: false });
    return tables;
 }

 /** The values a table cell can hold: text, numbers and booleans. A list or object param
  *  becomes its JSON text, so the row stays flat. */
 function scalars(values:Record<string, unknown>):Record<string, string|number|boolean|null>
 {
    return Object.fromEntries(Object.entries(values ?? {}).map(([name, v]) =>
        [name, (v === null || ['string', 'number', 'boolean'].includes(typeof v)) ? v as string|number|boolean|null : JSON.stringify(v)]));
 }


 declare var WorkerGlobalScope: any; // avoid TS errors with possible unknown variable

 export class Calc
 {
    //// SETTINGS ////
    
    //// END SETTINGS ////
    _archiyou:ArchiyouModules
    db:Db // the virtual database with table in there
    dbData:Object // raw outputted data 
    _metrics:{[key:string]:Metric} = {};

    constructor()
    {
        // use setArchiyou to init
    }
    
    setArchiyou(ay:ArchiyouModules)
    {
        this._archiyou = ay;
        this.init();
    }

    /** We need to know when we can load the Shapes */
    init()
    {
        this.db = new Db(this._archiyou);
    }

    reset()
    {
        this?.db?.reset();
        this._metrics = {};
    }

    /** Get names of tables */
    tables():Array<string>
    {
        return this?.db?.tables();
    }

    /** Get table instances */
    getTables(only:Array<string>):Array<Table>
    {
        const tables = (this?.db?._tables) ? Object.values(this?.db?._tables) : [];
        return (only.includes('*'))
            ? tables : tables.filter(t => only.includes(t.name));
    }

    getTableNames():Array<string>
    {
        return this.tables();
    }

    //// CREATION API ////

    /** Make a table of data, shown in the Data tool and exported with the model; or get
     *  an existing table by its name.
     *
     *  @param name Name of the table
     *  @param data The rows: a list of objects with one key per column, or a list of values
     *  @param columns Which columns to keep, in this order
     *
     *  @example
     *  legs = [1, 2, 3, 4].map(i => box(60, 60, 720).moveX(i * 300))
     *  calc.table('parts', legs.map((leg, i) => ({ name: `leg ${i + 1}`, volume: Math.round(leg.volume()) })))
     */
    table(name:string, data?:DataRows, columns?:Array<string>, options:{ replace?:boolean } = {}):Calc|Table
    {

        if(!name){ throw new Error(`Calc::table: Please supply a table name`); }

        // get table
        if(name && !data && !columns)
        {
            if(!this.tables().includes(name))
            { 
                throw new Error(`Calc::table(${name}): Table name "${name}" doest not exist! Use tables() to get available tables`); 
            }
            else {
                return this.db.table(name);
            }
        }

        // a view asked for again (make.parts().products()) replaces its table: options.replace
        if(this.tables().includes(name) && !options.replace){ throw new Error(`Calc::table: Table name "${name}" already exists! Please use an unique name`); }
        if(!isDataRows(data)){ throw new Error(`Calc::table: Please supply data in format [{ col1: val1, col2: val2}] or [val1,val2] and supply column names as third parameter!`); }
        
        const newTable = new Table(data);
        // rows read from a spreadsheet (like the cloudcalc module's) carry the sheet's look on the array
        const style = (data as any).style;
        if(isTableStyle(style)){ newTable.style(style); }
        if(Array.isArray(columns))
        {
            newTable.setColumns(columns)
        }
        // its formulas now have their columns: worked out, and a mistake in one stops here
        newTable._name = name;
        newTable._recompute();
        this.db.saveTable(newTable, name);

        return newTable;
    }

    /**
     *  @internal: what $records(path) gives (see Runner). The records of a dataset as a Table, one
     *  row per record: `owner`, `key`, `created`, `version`, `visibility`, the param values each in
     *  a column, and `tables`: the tables the record holds, by name, as rows.
     *  The path '<keeper>/<dataset>[/<owner>[/<key>]]' narrows it to one owner (and key).
     */
    _records(path:string):Table
    {
        const at = recordsPath(path);
        if(!at){ throw new Error(`$records('${path}'): give '<author>/<dataset>', '<author>/<dataset>/<owner>' or '<author>/<dataset>/<owner>/<key>', for example 'archiyou/builders/vera'`); }
        const { id, owner, key } = at;

        const content = (this._archiyou?.runner as any)?.getActiveExecRequest?.()?.content as Record<string, AyContentItem>|undefined;
        const item = content?.[contentKey('records', id)];
        if(!item)
        {
            throw new ContentNeededError(
                `$records('${path}'): the dataset was not given to this run. The editor and the server fetch it before a run.`,
                { content: [{ kind: 'records', id, reason: 'records' }] });
        }

        // parsed once per dataset revision, however often the script asks
        const cacheKey = `${id}|${item.version}`;
        if(!this._datasets.has(cacheKey)){ this._datasets.set(cacheKey, JSON.parse(new TextDecoder().decode(item.bytes)) as RecordsContent); }
        const same = (a:unknown, b:string) => String(a ?? '').trim().toLowerCase() === b;
        const records = (this._datasets.get(cacheKey)!.records ?? [])
            .filter((r) => (owner === null || same(r.owner, owner)) && (key === null || same(r.key, key)));

        const rows = records.map((r) => ({
            owner: r.owner, key: r.key, created: r.created, version: r.version ?? '', visibility: r.visibility,
            ...scalars(r.values),
            tables: recordTables(r.data),
        }));
        return new Table(rows as DataRows);
    }

    /** The datasets this run parsed, by id and revision. */
    private _datasets = new Map<string, RecordsContent>();

    //// IO ////

    /** Output raw data */
    toTableData(only:Array<string>=null):Record<string, Object>
    {   
        return this?.db?.toTableData(only); 
    }

    toMetricsData(only:Array<string>|string=null):Record<string, Metric>
    {
        const metrics = this.getMetrics(only);
        return metrics.reduce((acc, metric) => {
            acc[metric.name] = metric;
            return acc;
        }, {} as Record<string, Metric>);
    }

    //// METRIC BOARD ////

    /** Get internal metric objects */
    metrics():Record<string,Metric>
    {
        return this._metrics;
    }   
    
    /** Get internal metric objects with filtering
     * @param only - metric names to filter by (one name or an array), or '*' to get all metrics
      */
    getMetrics(only?:Array<string>|string):Array<Metric>
    {
        // One name as an array: on a string includes() would match substrings ('BALANCE' in 'BALANCE PER HOUSE')
        const names = (typeof only === 'string') ? [only] : only;
        if(!names || names.length === 0 || names.includes('*')) return Object.values(this._metrics); // all
        return Object.values(this._metrics).filter(m => names.includes(m.name));
    }

    /** Show a key number of the design, like its weight or price, in the Metrics tool and
     *  on a published configurator.
     *
     *  @param name Label of the number
     *  @param data The value
     *  @param options How to show it, like `{ unit: 'kg', icon: 'weight' }`
     *
     *  @example
     *  top = box(1200, 700, 30)
     *  calc.metric('Top volume', Math.round(top.volume() / 1e6), { unit: 'dm3' })
     */
    metric(name:MetricName, data:string|number, options:MetricOptions):Metric // TODO: Metric setting typing
    {
        // some decent checking
        if (!name){ throw new Error(`Calc::metric: Please name your metric! metric('name of your metric', ...)`)}
        if (data === null || data === undefined){ throw new Error(`Calc::metric: Please supply some data reference. Either an real value or table name or location as string!`)};
    
        // make metric data structure
        const metric = {  
                name: name,
                label: options?.label || name,
                type: 'text', // only text is implemented now
                data: data,
                options: options
        } as Metric

        this._metrics[name] = metric;
        
        return metric;

    } 

    /** Convert metrics to own table */
    metricsToTable():Table
    {
        return this.table('metrics', 
            Object.values(this._metrics).map(m => { return [m?.label || m.name, m.data] }),
            ['name', 'value']
        ) as Table
    }

    getMetricNames():Array<string>
    {
        return Object.keys(this._metrics);
    }

    //// UTILS ////

    /** Get raw data by simple table lookup with location and return TableLocation object 
     *  We can expect values like:
     *       tableName
     *       otherTable.columnname => all values in column
     *       otherTable[1] => all values in row
    */
    _resolveTableLocation(tableLocation:string):TableLocation
    {
        if (!this.db)
        {
            throw new Error(`Calc::_resolveTableLocation: No database instance found!`);
        }

        // basic error checking
        if(typeof tableLocation !== 'string'){ throw new Error(`Calc::_resolveTableLocation: Please supply a string such as 'tablename', 'tablename.columname' or 'tablename[1]!`)}
        
        // table
        if(!tableLocation.includes('.')) 
        {
            let table = this.db.table(tableLocation)
            if (!table){ throw new Error(`Calc::_resolveTableLocation: No such table '${tableLocation}'!`) };
            return { location: tableLocation, table: table, data: table.toDataRows() }; // TODO: is this output good? Array<Object>
        }
        // column 
        const COLUMN_RE = /(?<table>[^\.]+).(?<columnName>[.]+)/;
        let m = tableLocation.match(COLUMN_RE);
        if(m)
        {
            let columnName = m?.groups.columnName;
            let table = this.db.table(m?.groups.table);
            if (!table){ throw new Error(`Calc::_resolveTableLocation: No such table '${tableLocation}'!`) };
            return {    location : tableLocation, 
                        table: table, 
                        column: columnName,
                        data: table.toDataColumn(columnName) 
                    }
        }

        // row
        const ROW_RE = /(?<table>[^\[]+)\[(?<index>[\d]+)\]/
        let rm = tableLocation.match(ROW_RE);
        if (!rm){ throw new Error(`Calc::_resolveTableLocation: Could not find column or row!`) };
        let table = this.db.table(m.groups.table);
        if (!table){ throw new Error(`Calc::_resolveTableLocation: No such table '${tableLocation}'!`) };
        let rowIndex = parseInt(m.groups.index);
        return { 
                    location: tableLocation,
                    table: table,
                    row: rowIndex,
                    data: table.toDataRows[rowIndex]
        }
    }
    

 }