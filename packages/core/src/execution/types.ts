import type { ModelUnits } from "../modeler/types";
import type { AnchorInfo, AnchorPlace } from "../modeler/anchors";
import type { ExportScopeOptions } from "../exporters/exportScope";
import type { ComputedFooterRow, TableStyle, TableAlternatives, TableOption } from "../calc/types";
import { type Static } from 'typebox';

import { ScriptParamSchema } from './schemas';

//// SCRIPT ////

// The Script-level schema/types now live in packages/core/src/ScriptSchema.ts.
// Re-exported here so existing `execution/types` consumers keep working.
export type { ScriptData, ScriptPublishedData, ScriptPublishedFulfillmentData, ScriptSharedData as ScriptShared } from '../ScriptSchema'

export type ScriptOutputCategory = 'model'|'metrics'|'tables'|'docs'|'data'
export type ScriptOutputFormatInternal = 'internal'; // basics

export type ScriptOutputFormatModel = 'buffer'|'gltf'|'glb'|'step'|'stl'|'svg'|'dae'|'obj'|'dxf'|'amf'|'fcstd'|'ifc'|'scad'; // TODO:brep,dxf. Script modules add their own (see MODULE_FORMAT_RE)
export type ScriptOutputFormatMetric = 'json'|'xlsx';
export type ScriptOutputFormatTable = 'json'|'xlsx'|'html';
export type ScriptOutputFormatDoc = 'json'|'pdf'|'svg'|'svg-pages';
// A pipeline's data as a whole: its dataset (or all its tables) as JSON, or all its tables in one workbook
export type ScriptOutputFormatData = 'json'|'xlsx';
export type ScriptOutputFormat = ScriptOutputFormatInternal|ScriptOutputFormatModel
                                |ScriptOutputFormatMetric|ScriptOutputFormatTable|
                                ScriptOutputFormatDoc|ScriptOutputFormatData

export type ModelFormat = 'buffer'|'glb'|'svg'


/** The Script seperated into statements */
export interface ScriptStatement
{
    code:string; // the real code
    startIndex?: number;
    endIndex?: number;
    lineStart?:number; // the line the statement starts (it can actually span multiple lines)
    lineEnd?:number;
    columnStartIndex?:number;
    columnEndIndex?:number;
}

export interface ScriptStatementResult extends ScriptStatement
{
    status: 'error'|'success'
    message?: string,
    duration?: number
    durationPerc?:number // share of total statement time; set by Runner in per-statement mode
    /** Serial ids (see Shape `_sid`) of the shapes that entered the scene during this statement:
     *  an inclusive range, absent when it added none. Set by Runner in per-statement mode, so the
     *  app can go from a shape in the scenegraph (`SceneNodeData.sid`) to the statement that made it. */
    sidFirst?:number
    sidLast?:number
}

//// PIPELINE ARGUMENTS ////

/** What an argument of a pipeline can be, see PipelineArgs.ts */
export type PipelineArgType = 'number'|'boolean'|'text'|'options'
export type PipelineArgPrimitive = number|string|boolean

/** Options of `$pipeline(…).arg(name, type, options)` */
export interface PipelineArgOptions
{
    /** Its value when none is given. Without a default it has to be given */
    default?: PipelineArgPrimitive
    /** What it is, in a few words */
    label?: string
    description?: string
    /** The unit of a number, like 'mm' or 'kN/m²' */
    units?: string
    /** The values it can have, for type 'options' */
    options?: Array<string|number>
    /** Smallest number */
    min?: number
    /** Largest number */
    max?: number
    /** The number is a multiple of this */
    step?: number
    /** A name of the environment ($env) to take its value from when nobody gave one, like
     *  'building.height'. A length is brought to the argument's units */
    from?: string
}

/** An argument a pipeline declares */
export interface PipelineArgData
{
    name: string // uppercase, the pipeline reads it as $NAME
    type: PipelineArgType
    schema: Record<string, any> // JSON Schema of its value
    label?: string
    description?: string
    units?: string
    default?: PipelineArgPrimitive // none: it has to be given
    from?: string // the name of the environment it takes its value from when it is not given
}

/** A table of a pipeline to work out over a range of inputs ($pipeline().tabulate()) */
export interface PipelineDesignData
{
    table: string // the table of the pipeline whose first row is the result
    over: Record<string, Array<number | string | boolean>> // per input the values to work it out for
    worst?: { column: string, order: 'max' | 'min' } // which of two results counts as the worse
    params?: Record<string, { default?: any, units?: string, label?: string }> // the inputs that are params of the script (in a result's meta)
    inputs?: PipelineDesignInputs // what this run went by (in a result's meta)
}

/** Everything a run of a pipeline went by, as far as the runner can see it: a table worked out
 *  ahead holds only where these are the same */
export interface PipelineDesignInputs
{
    params: Record<string, number | string | boolean | null> // every param of the script with its value
    paramDefaults?: Record<string, number | string | boolean | null> // and what each is when nobody gives it
    args: Record<string, { value: number | string | boolean, from?: string, default?: number | string | boolean, units?: string }> // every argument of the pipeline
    env: Record<string, number | string | boolean | null> // every name of the environment the run read
    envAll?: boolean // it listed the environment or handed it to a component: any name counts
    envGiven?: Record<string, number | string | boolean> // then: what the environment was given
}

/** An argument with its value in this run */
export interface PipelineArgValue extends PipelineArgData
{
    value: PipelineArgPrimitive
    given: boolean // false: nobody gave it, it is assumed (its default, or what the environment assumes)
    /** Where the value is from: given to the pipeline, the environment ($env), or a default */
    source: 'given'|'env'|'default'
}

//// ENVIRONMENT ////

/** A value of the environment ($env), see Env.ts */
export type EnvPrimitive = number|string|boolean

/** A name of the environment with a meaning of its own */
export interface EnvKey
{
    name: string // like 'building.height'
    type: 'number'|'text'|'boolean'
    label: string
    description?: string
    units?: string
    default?: EnvPrimitive // what to assume when nobody gave it
    min?: number
    max?: number
}

/** A name of the environment with its value in this run */
export interface EnvValue
{
    name: string
    type: 'number'|'text'|'boolean'
    label: string
    description?: string
    units?: string
    value?: EnvPrimitive // none: not given, and nothing to assume
    given: boolean // false: nobody gave it
}

/** After execution of the script (on client or server) we fill in some metadata */
export interface ScriptMeta
{
    // Information after execution of script
    units: ModelUnits, // units of the script
    pipelines: Array<string>, // pipelines that are part of the script
    pipelineArgs?: Record<string, Array<PipelineArgData>>, // the arguments of the pipelines that take any ($pipeline().arg())
    designs?: Record<string, Array<PipelineDesignData>>, // the tables pipelines ask to be worked out over a range ($pipeline().tabulate())
    metrics: Array<string>, // metric names that are part of the script
    tables: Array<string>, // table names that are part of the script
    docs: Array<string>, // names of docs that are part of the script
    animations?: Array<string>, // names of the animations the script declared (animator)
    params?: Array<string>, // names of all its params, also those defined in code
    presets?: Record<string, { values: Record<string, any>, options: Record<string, any> }>, // the presets its code declares ($PARAMS.preset())
    component?: { id: string | null, unit: string } | null, // what make.component() said; null: it is no component
    anchors?: Record<string, AnchorInfo>, // the places it is put by ($anchor()), and what each has
    numShapes?: number
    anchorsAt?: Record<string, AnchorPlace>, // where those are in this run
    bbox?: Array<number|number|number|number|number|number>, // bbox of scene [minX, minY, minZ, maxX, maxY, maxZ]
}

/** Data only representation of ScriptOutputPath class */
export interface ScriptOutputPathData
{
    requestedPath: string;
    resolvedPath: string;
    pipeline: string | null;
    category: ScriptOutputCategory | null;
    entityName: string | null;
    format: ScriptOutputFormat | null;
    formatOptions: Record<string, any>;
}

/** Data output of a script based on given path */
export interface ScriptOutputData
{
    path:ScriptOutputPathData
    output: string|ArrayBuffer|Record<string,any>|Array<any>|ScriptOutputDataWrapper // raw data or wrapped data with metadata
    footer?: Array<ComputedFooterRow> // optional computed table footer rows (aggregations), kept separate from output rows
    style?: TableStyle // optional table look (header, columns, cells), see Table.style()
    alternatives?: Array<TableAlternatives> // rows of a table that have alternatives, see Table.addAlternatives()
    options?: Array<TableOption> // a table's options (named choices setting its values), see Table.option()
}


/** Wraps different output data with information 
 *  When we apply an encoding (like base64) we apply extra data to the wrapper
*/
export interface ScriptOutputDataWrapper
{
    type?: string // original type (string, ArrayBuffer etc)
    encoding?: 'base64'  // any special encoding
    //binary?:boolean // if true, data is binary format
    //mime?: string // mime type of data
    data: any|string|ArrayBuffer // internal, string (and base64) and ArrayBuffer for binary data
    length?: number // length of data in bytes
}

export interface ExecutionRequestOutputFormatGLTFOptions extends ExportScopeOptions
{
    // gltf basics
    edges?: boolean // include edge geometry with GLTF extension
    /** Animations to bake in: `?animations=flyin,turntable`, `=declared`, `=*`, or true for the
     *  exploded and layout views. See ModelerSceneExportGLTFOptions.animations. */
    animations?: boolean | string | Array<string>
    
    /* archiyou extra data: 
        this can be handly to serve all data within one GLTF file 
        when flag is true, data is included in GLTF extras field
    */
    annotations?: boolean // include annotations (dimensions etc) in output
    /** Bake an instructable in: `default/model/glb?instruct=assembly`. See Instruct. */
    instruct?: string | boolean
    instructCameras?: boolean
    docs?: boolean, // include data raw doc data
    tables?: boolean, // include data tables
    metrics?: boolean, // include metrics data
    scenegraph?: boolean // include scenegraph data (for now included in docs, but can be separate)
    
    // NOTE: for all outputs the user can use export paths. 
    // For example 'default/docs/*.svg' for all docs in svg format
    // the only drawback: you get the non-file, verbose result data
}

export interface ScriptImportStatement
{
    code: string,
    userName: string
    name: string,
    versionTag: string,
    paramValues?: {[key:string]:string|number},
    statement: ScriptStatement, // reference to original statement
}


//// PARAMS ////

export type ScriptParamData = Static<typeof ScriptParamSchema>

export const ScriptParamType =
{
    number  : 'number',
    boolean : 'boolean',
    text    : 'text',
    options : 'options',
    list    : 'list',
    object  : 'object',
    /** A slider with two handles: [from, to] or the three parts [a, b, c] between them */
    numberRanges : 'number-ranges',
    /** A file as the value (base64): SVG, DXF, GeoJSON, STL, ... The script gets its geometry */
    geometry : 'geometry',
    /** A search box with suggestions from a web service; the value is what was picked
     *  ({ id, label }). With `load`, the script gets the geometry of the data for that id */
    search : 'search',
} as const
export type ScriptParamType = typeof ScriptParamType[keyof typeof ScriptParamType]

/** What a 'number-ranges' param gives the script:
 *      'range' → [from, to], the stretch between the two handles
 *      'split' → [a, b, c], the parts start→handle 1→handle 2→end, adding up to maximum - minimum */
export type NumberRangesMode = 'range' | 'split'


//// PARAM MANAGEMENT ////

/** Options accepted by the ergonomic $PARAMS.define(name, type, options) form.
 *  Use JSON-Schema keywords directly; friendly aliases (options/listItemType) are
 *  mapped into the JSON Schema. */
export interface ScriptParamDefineOptions
{
    // top-level param fields
    label?: string
    group?: string
    description?: string
    units?: string
    order?: number
    visible?: boolean
    enabled?: boolean
    default?: any
    // friendly schema aliases
    options?: Array<any>  // → schema.enum
    listItemType?: 'string'|'number'|'boolean' // → schema.items.type
    min?: number  // → schema.minimum
    max?: number  // → schema.maximum
    step?: number // → schema.multipleOf
    /** Name of a $PARAMS.defineObject() type (or an inline object schema / props map).
     *  For 'list' it becomes schema.items; for 'object' it becomes the schema itself. */
    of?: string|Record<string, any>
    /** Property of an object entry to use as its label in the UI. Falls back to `name`. */
    labelProp?: string
    /** 'number-ranges': 'range' ([from, to], default) or 'split' ([a, b, c]) */
    mode?: NumberRangesMode
    /** 'number-ranges': smallest range (range) or smallest part (split) */
    minSpan?: number
    /** 'number-ranges': a label per handle (range) or per part (split) */
    labels?: Array<string>
    /** 'geometry': allowed file formats, e.g. ['svg', 'dxf'] (default: all) */
    formats?: Array<string>
    /** 'geometry': 2 takes drawings only (no solids), 3 warns on a flat model */
    dims?: 2 | 3
    /** 'geometry': largest file in bytes (default 1 MB) */
    maxBytes?: number
    /** 'geometry': most points after reading the file (default 200 000) */
    maxVertices?: number
    /** 'geometry': most shapes after reading the file (default 5000) */
    maxFeatures?: number
    /** 'geometry': scale into this box [w, h] or [w, h, d] in model units, keeping proportions */
    fit?: Array<number>
    /** 'geometry': turn an SVG's y-down into y-up (default true) */
    flipY?: boolean
    /** 'geometry': move the middle of the geometry to the origin (default true) */
    center?: boolean
    /** 'geometry': closed curves become faces, with the curves inside them as holes (default false) */
    faces?: boolean
    /** 'geometry', GeoJSON and CityJSON: override the CRS the file names, e.g. 'EPSG:28992' */
    crs?: string
    /** 'geometry', GeoJSON and CityJSON: 'plot' (default), 'center', a point in the file's coordinates, or the
     *  name of another geometry param to share its origin */
    origin?: 'plot' | 'center' | Array<number> | string
    /** 'geometry', GeoJSON: extrude polygons by their height (true), or name the height property */
    extrude?: boolean | string
    /** 'geometry', CityJSON: the level of detail (e.g. 2.2; default the highest of each object) */
    lod?: number | string
    /** 'geometry', CityJSON: one shape per surface kind (roof, wall, ground), coloured */
    surfaces?: boolean
    /** 'geometry', GeoJSON and CityJSON: keep only what has one of these roles, ids, types or groups */
    select?: Array<string>
    /** 'search': where the suggestions come from. A URL with {q} for what was typed, or an
     *  object saying where in the answer the suggestions and their fields are, see SearchSuggest */
    suggest?: string | SearchSuggest
    /** 'search': the URL of the data for a picked suggestion, with {id}. Loaded before the run;
     *  $NAME is then its geometry, read as a 'geometry' param reads a file (formats, lod, ...) */
    load?: string
    // JSON-Schema keywords (pass-through)
    minimum?: number
    maximum?: number
    multipleOf?: number
    minLength?: number
    maxLength?: number
    enum?: Array<any>
    items?: Record<string, any>
    properties?: Record<string, any>
    [key: string]: any
}

/** One property of an object type declared with $PARAMS.defineObject().
 *  Accepts three spellings:
 *      - a bare type:      'number' | 'text' | 'boolean' | 'string' | 'integer'
 *      - an array:         ['left','right'] → an enum of allowed values
 *      - a full defintion: { type:'number', min:0, max:5000, step:10, default:100, units:'mm' }
 */
export type ScriptObjectPropDef = string | Array<string|number> | Record<string, any>

/** Options for $PARAMS.defineObject() */
export interface ScriptObjectDefineOptions
{
    /** Human name for the type. Defaults to the registered name. */
    title?: string
    /** Property used as an entry's label in the UI. Falls back to `name`, then '<Title> <n>'. */
    labelProp?: string
    /** Opt-in ONLY. Defaulting either of these makes schema evolution destructive: add one
     *  property next week and every list the user already edited fails validation, which
     *  silently replaces it with the script's default. */
    required?: Array<string>
    additionalProperties?: boolean
}

/** Where a 'search' param gets its suggestions: a GET to `url` with {q} replaced by what was
 *  typed. The answer is JSON; the fields below are paths into it (dots for nesting) */
export interface SearchSuggest
{
    /** With {q}, e.g. 'https://vergunningvrij.org/api/suggest?q={q}' */
    url: string
    /** The list of suggestions in the answer, e.g. 'suggestions' or 'response.docs'
     *  (default: the answer itself when it is a list, else its first list) */
    items?: string
    /** Of a suggestion: its id, which `load` gets as {id} (default 'id') */
    id?: string
    /** Of a suggestion: what the user sees (default 'label') */
    label?: string
    /** Of a suggestion: a second, smaller line (e.g. 'context') */
    detail?: string
    /** Of a suggestion: a field that must be true to pick it (e.g. 'plot'). One that is not
     *  picked fills the box with its label, to type on from (a street, a postcode) */
    pick?: string
    /** Fewest characters typed before asking (default 2) */
    minChars?: number
}

/** The value of a 'search' param: what was picked. {} when nothing is */
export interface SearchValue
{
    id?: string
    label?: string
}

export type ParamOperation = 'new'|'updated'|'deleted'
export type ParamBehaviourTarget = 'visible' | 'enable' | 'value' | 'values' | 'start' | 'end' | 'options'

/** A param behaviour function as authored in the script.
 *  Receives a snapshot map of current param VALUES ({ NAME: value }) and returns
 *  the value to apply to the behaviour's target attribute (e.g. a boolean for
 *  'enable'/'visible', an array for 'options', a value for 'value'). */
export type ParamBehaviourFn = (params: Record<string, any>) => any

/** Behaviours declared this run, ready to ship to the app via the dedicated
 *  managedBehaviours channel. Function bodies are serialized to source strings
 *  (structured-clone- and GLB-JSON-safe) and re-hydrated + evaluated app-side.
 *  Shape: paramName → target → fn source string. */
export type ManagedBehavioursData = Record<string, Partial<Record<ParamBehaviourTarget, string>>>

/** Options of $PARAMS.NAME.set() and push() */
export interface ParamSetOptions
{
    /** Re-run the script when the value changed (default true). Code before the set() used the
     *  old value, so model and menu disagree until the next run. Pass false when the script
     *  builds the model from the value it sets. */
    rerun?: boolean
}

/** A value the script wrote with set() or push() this run, for the app to keep */
export interface ManagedValueData
{
    value: any
    rerun: boolean
}

/** Values written this run, sent to the app through their own channel: a value is not a
 *  definition, so applying one never sets _definedProgrammatically. Shape: paramName → value. */
export type ManagedValuesData = Record<string, ManagedValueData>
export type PublishLicense = 'unknown' | 'copyright' | 'trademarked' | 'CC BY' | 'CC BY-SA' | 'CC BY-ND' | 'CC BY-NC' | 'CC BY-NC-SA' | 'CC BY-NC-ND' | 'CC0'


//// SCRIPT EXECUTION RESULTS ////

export interface SceneGraphNode {
    name: string,
    type: string,
    nodes: Array<SceneGraphNode>,
    details?: SceneGraphNodeDetails,
}

export interface SceneGraphNodeDetails {
    visible?: boolean,
    color?: number,
    subType?: string, 
    numVertices?:number,
    numEdges?:number,
    numWires?:number,
}
