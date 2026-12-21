/** Convert AY scene to a database with tables/dataframes and basic analytics and IO */

import { ArchiyouModules } from '../types';
import { Table, cellText } from './Table';

export class Db
{
    // SETTINGS
    DEBUG = false;
    UNNAMED_TABLE = 'Table'

    _archiyou:ArchiyouModules; // bind to Archiyou modules to d data of Shapes and Scene
    _tables:Object = {}; // { name : Table }
    
    shapes:Table; // all Shapes in the current model (see _archiyou)
    objects:Table; // all Obj containing Shapes in the Scene ( through _archiyou)

    /** @param tables - Tables of another Db to hold (see only()), instead of making the standard ones */
    constructor(archiyou:ArchiyouModules, tables?:Record<string, Table>)
    {
        this._archiyou = archiyou;

        if(tables)
        {
            this._tables = tables;
            return;
        }

        this.init(); // try to init immediately. Maybe there are not Shapes in Archiyou instance. When there are use init()
    }

    init()
    {
        this.setupTables();
    }

    isInitiated():boolean
    {
        return Object.keys(this._tables).length > 0;
    }

    /** reset  */
    reset()
    {
        // reset tables
        this._tables = {};
        // get new data from Brep
        this.setupTables();
    }

    /** Generate standard tables  */
    setupTables()
    {
        // add reference to the parent database in every Table instance
        Table.prototype._db = this;
    
        let shapesDataRows = this.generateShapesData();
        
        if(shapesDataRows.length > 0)
        {
            this.shapes = new Table(shapesDataRows);
            this.shapes.save("shapes");
        }

        // TODO: AFTER REFACTOR - generateObjsData not yet implemented
        // let objDataRows = this.generateObjsData();
        // if(objDataRows.length > 0)
        // {
        //     this.objects = new Table(objDataRows);
        //     this.objects.save("objects");
        // }
        
    }

    saveTable(table:Table, name?:string)
    {
        name = name || (table.name() as string) || (this.UNNAMED_TABLE + '_' + Object.keys(this._tables).length);
        this._tables[name] = table;
    }

    /** Rename table and update its references in Db */
    renameTable(table:Table, newName:string)
    {
        const oldName = table.name() as string;
        table._name = newName;
        this._tables[newName] = table;
        delete this._tables[oldName];
    }

    /** Get names of tables */
    tables():Array<string>
    {
        return Object.keys(this._tables);
    }

    table(name:string):Table
    {
        return this._tables[name];
    }

    /** A Db with only these of its tables (the same Table instances): what a component's
     *  pipeline made, handed to the script that uses the component */
    only(names:Array<string>):Db
    {
        return new Db(this._archiyou, Object.fromEntries(this.tables()
            .filter(name => names.includes(name))
            .map(name => [name, (this._tables as Record<string, Table>)[name]])));
    }

    generateShapesData():Array<Object> // TODO: make output Object an Interface?
    {
        if(!this._archiyou.modeler)
        {
            console.error(`Db::generateShapesData: Cannot get Shapes without an instance of Modeler. Please supply it in constructor!`);
            return [];
        }
        let shapesData = this._archiyou.modeler.allShapes().toArray().map((shape: any) => shape.toTableData());
        return shapesData;
    }

    /*
    // TODO: AFTER REFACTOR
    generateObjsData():Array<Object> // TODO: make output Object an Interface?
    {
        if(!this._archiyou.modeler)
        {
            console.error(`Db::generateObjsData: Cannot get Objs without an instance of Modeler. Please supply it in constructor!`);
            return [];
        }
        return this._archiyou.modeler.allObjs().map(obj => obj.toData());
    }
    */

    //// OUTPUTS ////

    /** Output tables as raw data */
    toTableData(only?:string|Array<string>):Record<string, Object>
    {
        only = Array.isArray(only) 
                ? only 
                : typeof only === 'string' ? [only] : null;

        return Object.keys(this._tables).reduce((data, tableName) => {
            if (!only || only.includes(tableName))
            {
                // a cell with data of its own (a list, a record's tables) leaves as text
                const rows = this._tables[tableName].toData() as Array<Record<string, any>>;
                data[tableName] = rows.some(row => Object.values(row ?? {}).some(v => v && typeof v === 'object'))
                    ? rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cellText(v)])))
                    : rows;
            }
            return data;
        }, {} as Record<string, Object>);
    }

    /** Output tables as Excel file buffers  */
    async toTableExcel(only?:string|Array<string>):Promise<Record<string, ArrayBuffer>>
    {
        only = Array.isArray(only) 
                ? only 
                : typeof only === 'string' ? [only] : null;

        const tableNames = this.tables();
        const tableBufferByName: Record<string, ArrayBuffer> = {};

        for(let t = 0; t < tableNames.length; t++)
        {
            const table = this._tables[tableNames[t]];
            if (!only || only.includes(tableNames[t]))
            {
                tableBufferByName[tableNames[t]] = await table.toExcel();
            }
        }

        return tableBufferByName;
    }

    /**
     * The tables (all, or `only` these) in one workbook, a sheet per table, for data exports: the
     * values as toTableData() gives them under a header row, without the formulas, footers and
     * styles of a table's own workbook (toTableExcel()). A table that carries a ready-made workbook
     * (Table.xlsx()) has its rows here too. Sheet names are the table names as Excel takes them
     * (31 characters, none of []:*?/\), made unique.
     */
    async toDataWorkbook(only?:string|Array<string>):Promise<ArrayBuffer|null>
    {
        const data = this.toTableData(only) as Record<string, Array<Record<string, any>>>;
        const names = Object.keys(data);
        if(names.length === 0){ return null; }

        const sheetName = (name:string) => (String(name || 'table').replace(/[\[\]:*?\/\\]/g, ' ').trim() || 'table').slice(0, 31);
        const unique = names.reduce((taken, name) =>
        {
            const base = sheetName(name);
            const free = (n:number):string => { const c = (n === 1) ? base : `${base.slice(0, 31 - String(n).length - 1)} ${n}`; return taken.includes(c) ? free(n + 1) : c; };
            return [...taken, free(1)];
        }, [] as Array<string>);

        const sheets = names.map(name =>
        {
            const table = this._tables[name];
            const rows = data[name] ?? [];
            const columns = table?.columns?.()?.length ? table.columns() : [...new Set(rows.flatMap(r => Object.keys(r ?? {})))];
            const header = columns.map(c => ({ value: table?.headerOf?.(c) ?? c, fontWeight: 'bold' }));
            const cell = (v:any) => (v === null || v === undefined || v === '') ? { value: null } : { value: cellText(v) };
            return [header, ...rows.map(row => columns.map(c => cell(row?.[c])))];
        });

        const writeXlsxFile = (await import('write-excel-file/universal')).default;
        const blob = await writeXlsxFile(sheets as any, { sheets: unique } as any);
        return blob.arrayBuffer();
    }

    /** The tables (all, or `only` these) as flat HTML pages, by name. See Table.toHtml(). */
    toTableHtml(only?:string|Array<string>):Record<string, string>
    {
        const names = Array.isArray(only) ? only : typeof only === 'string' ? [only] : null;
        return Object.fromEntries(this.tables()
            .filter(name => !names || names.includes(name))
            .map(name => [name, (this._tables as Record<string, Table>)[name]!.toHtml(name)]));
    }

    //// DEBUG OUTPUT METHODS ////

    generateTestShapesData(amount:number=50):Array<Object> // TODO: make output Object an Interface?
    {
        
        return Array.from(Array(amount).keys()).map(i => this.generateTestShape());
    }

    generateTestShape():Object
    {
        return {
            ocId : Math.round(Math.random()*999999999),
            objId : Math.round(Math.random()*999999999),
            // typing
            isCollection: (Math.random() > 0.5) ? true : false,
            type : this.randomShapeType(),
            // geometry properties
            isValid: (Math.random() > 0.5) ? true : false,
            bbox : null, 
            bboxWidth : Math.round(Math.random()*100),
            bboxDepth : Math.round(Math.random()*100),
            bboxHeight : Math.round(Math.random()*100),
            center: [0,0,0], // Vector as data
            numVertices : Math.round(Math.random()*10),
            numEdges :  Math.round(Math.random()*10),
            numWires :  Math.round(Math.random()*10),
            numFaces :  Math.round(Math.random()*10),
            numShells :  Math.round(Math.random()*10),
            numSolids :  Math.round(Math.random()*10),
            length :  Math.round(Math.random()*10),
            surface : Math.round(Math.random()*10),
            area :  Math.round(Math.random()*100),
            volume :  Math.round(Math.random()*1000),
        }
    }

    generateTestObjsData(amount:number=50):Array<Object> // TODO: make output Object an Interface?
    {
        
        return Array.from(Array(amount).keys()).map(i => this.generateTestObj());
    }

    generateTestObj():Object
    {
        return {
            id : Math.random()*999999999,
            name : (Math.random()*999999999).toString(),
            isLayer: (Math.random() > 0.5) ? true : false,
            visible : (Math.random() > 0.5) ? true : false,
            style : {},
            color: null,
            parentId: null,
            childrenIds: [],
            shapeIds : [],
        }
    }

    randomShapeType()
    {
        const SHAPE_TYPES = ['Vertex', 'Edge', 'Wire', 'Face', 'Shell', 'Solid'];
        let index = Math.round((Math.random()*SHAPE_TYPES.length-1));
        return SHAPE_TYPES[index]
    }
}