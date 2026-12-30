
import type { StylerRule } from './styler/Styler'
import type { ModelUnits } from '../modeler/types';
import type { PublishLicense } from '../execution/types';

import { Container } from './Container';
import { View } from './View';

import type { DataRows, ComputedFooterRow } from '../calc/types';

export type DocUnits = 'mm'|'cm'|'inch'|'pnt' 
export type DocUnitsWithPerc = DocUnits | '%' // Percent of page (side is dependent of measure)
export type PercentageString = string // 100%, 5% etc.
export type ValueWithUnitsString = number|string // string with number and DocUnitsWithPerc
/** 'auto' sizes a container to what it holds — see Container.width()/height(). Only a view
 *  can answer that today: it knows its drawing and the scale it is drawn at. */
export type WidthHeightInput = number|PercentageString|ValueWithUnitsString|'auto';
export type ContainerTableInput = string | DataRows

export interface DocSettings {
    /** BASE url of the Archiyou asset proxy — `${proxy}/proxy?url=…`, matching
     *  RunnerScriptExecutionRequest.assetProxyUrl. '' means root-relative. Leave it
     *  unset and Docs falls back to the running request's own assetProxyUrl. */
    proxy: string
    /** ABSOLUTE origin to resolve root-relative image paths against when there is no
     *  browser origin (a node-side render). Matches
     *  RunnerScriptExecutionRequest.appBaseUrl, which Docs falls back to. */
    baseUrl?: string
}

export interface DocData {
    name:string
    units:DocUnits
    pages:Array<PageData>
    modelUnits:ModelUnits
}


/** Context passed down from Page.toSVG() into each Container.toSVG() call. */
export interface PageSVGContext
{
    pageWidthMm:  number
    pageHeightMm: number
    hPaddingMm:   number  // absolute mm, resolved from relative padding
    vPaddingMm:   number
    nextClipId:   () => string
    cache?:       Record<string, any>
}

/** A single page rendered as a standalone SVG string, used as the intermediate
 *  step for PDF export (one PDF page per DocSVGPage). */
export interface DocSVGPage
{
    name:string
    widthMm:number
    heightMm:number
    orientation:PageOrientation
    svg:string // standalone <svg> for just this page
}

//// DOC:PAGE ////

/** ISO (A0-A7), US (Letter, Legal, Tabloid), ANSI (ANSI_A-ANSI_E) and architectural (ARCH_A-ARCH_E1) */
export type PageSize = 'A0'|'A1'|'A2'|'A3'|'A4'|'A5'|'A6'|'A7'
    |'Letter'|'Legal'|'Tabloid'
    |'ANSI_A'|'ANSI_B'|'ANSI_C'|'ANSI_D'|'ANSI_E'
    |'ARCH_A'|'ARCH_B'|'ARCH_C'|'ARCH_D'|'ARCH_E'|'ARCH_E1';
export type PageOrientation = 'landscape'|'portrait';
export type PageSide = 'width'|'height'
export type AnyPageContainer = Container|View

export interface PageData {
    _entity:'page'
    name:string
    size:PageSize
    width:number // in units given in docUnits
    height:number // in units given in docUnits
    orientation:PageOrientation
    padding:Array<number|number> // horizontal (left and right), vertical (top and bottom) relative to Page width/height
    containers:Array<ContainerData>
    variables?:{[key:string]:any}
    docUnits:DocUnits, // gets taken from parent doc
}   

//// DOC:PAGE:CONTAINER ////

export type ContainerType = 'view'|'image'|'text'|'textarea'|'table'|'graphic'|'chart'|'qr'
export type ContainerHAlignment = 'left'|'center'|'right'
export type ContainerVAlignment = 'top' | 'center' | 'bottom'
export type ContainerAlignment = [ContainerHAlignment,ContainerVAlignment] // like [left,top]
export type ContainerSide = 'width'|'height'
/** @deprecated scale and zoom are separate concerns now — see Container.scale()/zoom().
 *  Kept only because the brep types still declare their own copy. */
export type ZoomRelativeTo = 'container'|'world'
/** A drawing scale, as a script writes it.
 *   - 'fit'    fill the container, whatever ratio that comes to (the default, and what a
 *              view has always done)
 *   - 'auto'   the largest STANDARD scale that fits (1:50, 1:100, … — see scale.ts)
 *   - number   an exact ratio: 1/100 is 1:100, 2 is 2:1
 *   - number[] candidates; the largest that fits is used
 *   - string   as written: '1:100', '1/100', or the imperial '1/4"=1\''
 */
export type ScaleInput = 'fit'|'auto'|number|Array<number|string>|string;
export type ContainerSizeRelativeTo = 'page' | 'page-content-area'; // page-content area is page without the padding on both sides

export type ContainerPositionCoordRel = number // [0-1]
export type ContainerPositionCoordAbs = number|string // >=1 or 10mm

export type ContainerPositionRel= Array<number|number> // This is relative coords [ [0,1],[0,1]] from left bottom
export type ContainerPositionAbs = Array<string|string> // '10mm', '20mm'
export type ContainerPositionLike = ContainerPositionRel|ContainerAlignment|ContainerPositionAbs

export type ContainerData = { // Combine all Container types for convenience
    _entity:string
    name:string
    parent?:string // Name of parent - NOT USED YET
    type:ContainerType
    width:number // relative to (see: widthRelativeTo)
    widthRelativeTo:ContainerSizeRelativeTo
    widthAbs?:number // in doc units (added on place)
    height:number // relative to (see: widthRelativeTo)
    heightRelativeTo:ContainerSizeRelativeTo
    heightAbs?:number // in doc units (added on place)
    position:ContainerPositionRel// relative to page-content-area
    pivot:ContainerPositionRel
    border?:boolean // border around container
    borderStyle?:DocPathStyle // style to draw border
    frame?:any // advanced shapes as border
    index?:number

    contentAlign:ContainerAlignment // alignment of content inside container
    content:any; // TODO: raw content
    /** What the script asked for: 'fit' [default] | 'auto' | a ratio | a list | '1:100' */
    scale?:ScaleInput,
    /** Zoom on top of the scale (1 = none) */
    zoom?:number,
    /** What the drawing came out at, once resolved against the room it had. */
    resolvedScale?:{ ratio:number, label:string, unitsPerMm:number, fitted:boolean, fits:boolean }|null,
    /** A view's own caption (View.caption()) as written, without its scale: what it is translated from */
    viewCaption?:string|null,
    docUnits:DocUnits,
    modelUnits:ModelUnits,
    
    caption?:string
    title?:string
    /** A value, not words (the title block's parameters): never translated */
    untranslated?:boolean
    /** One of the documents' own words (the title block's labels): translated by the make
     *  database's tab `translation`, not per script */
    word?:boolean

    _domElem?:HTMLDivElement, // added on placement
}

export interface Frame {
    color:string // TODO
    thickness:number
    shape:'rect'|'circle'
}

export interface ContainerContent 
{
    source?:string, // source url (used for quick access if possible)
    format?:'jpg'|'svg'|'png';
    data:any; // main data - can be base64
    footer?:Array<ComputedFooterRow>; // optional computed footer rows (tables)
    settings:{[key:string]:any}
}


//// DOC:PAGE:CONTAINER:IMAGE ////

export type ImageOptionsFit = 'fill'|'contain'|'cover' // taken from CSS, see https://www.w3schools.com/css/css3_object-fit.asp
// fill is unproportianlly, contain is fit inside with margin, cover is fill proportianally

export function isImageOptionsFit(o:any): o is ImageOptionsFit
{
    return ['fill','contain','cover'].includes(o);
}

export interface ImageOptions 
{
    fit?: ImageOptionsFit
    align?: ContainerAlignment // for example ['left', 'top]  
    opacity?: number // [0-100]
    brightness?:number // [0-100]
    contrast?:number // [0-100]
    saturation?:number
    grayscale?:number // [0-100]
}

//// DOC:PAGE:CONTAINER:TABLE ////

// NOTE: uses DataRows for input from Calc

/** A text above or below a table: its title or caption */
export interface DocTableText
{
    text: string
    /** In points. Default: a title 1.3 x the table's text, a caption 0.8 x */
    size?: number
    color?: string
    bold?: boolean
    align?: 'left' | 'center' | 'right'
}

/** The header of a table */
export interface DocTableHeader
{
    /** Background ('#eeeeee' in grid) */
    fill?: string
    /** Default grey (clean), black (grid, plain) */
    color?: string
    /** In capitals. Default true in clean */
    uppercase?: boolean
    /** In points. Default 0.8 x the text (clean), the text (grid, plain) */
    size?: number
    bold?: boolean
}

/** The lines of a table */
export interface DocTableBorders
{
    /** Between the rows */
    horizontal?: boolean
    /** Between the columns */
    vertical?: boolean
    /** Around it: above and below, and with vertical lines its sides too */
    outer?: boolean
    /** Of every line */
    color?: string
    /** Of the lines between rows, before color */
    horizontalColor?: string
    /** Of the lines between columns, before color */
    verticalColor?: string
    /** Of the lines inside, in mm. Default 0.1 */
    width?: number
    /** Of the outside lines and the one under the header, in mm. Default 0.35 (clean), 0.1 (grid) */
    outerWidth?: number
}

/** One column of a table */
export interface DocTableColumn
{
    /** Its header. Default its name; '' for none */
    label?: string
    /** '20mm', or a part of the table's width (0.2). Default: as its content needs */
    width?: number | string
    /** Default: numbers to the right (clean, plain), the rest to the left */
    align?: 'left' | 'center' | 'right'
    color?: string
    bold?: boolean
    /** The unit of its lengths ('mm'): written in the document's unit system */
    unit?: ModelUnits
    /** Its values in a filled circle: the letters of a part list, as on the drawings */
    badge?: boolean
    /** A column written under this one, smaller and grey: { part: { under: 'product' } } */
    under?: string
    /** How its numbers are written, as a spreadsheet's number format: '#,##0.00', '0.0' */
    format?: string
    /** Its text smaller (sizes in a part list) */
    small?: boolean
    /** On more lines where it does not fit: true breaks it after its commas (a list of sizes),
     *  'words' between its words (a description) */
    wrap?: boolean | 'words'
}

/** How a table looks on a page: `.table(name, options)`. A Calc table's own style (Table.style():
 *  its columns, title and caption) is read first; these go over it. */
export interface TableContainerOptions
{
    /** A preset that the options below change: 'clean' (default; rules between the rows, a quiet
     *  header in capitals, numbers to the right), 'grid' (every cell boxed, a grey header) or
     *  'plain' (no lines) */
    style?: 'clean' | 'grid' | 'plain'
    /** Above the table */
    title?: string | DocTableText
    /** Below the table: '7 parts, 16 pieces' */
    caption?: string | DocTableText
    /** Which columns, in what order (['label', 'part', 'qty']), or how each looks */
    columns?: Array<string> | Record<string, DocTableColumn>
    /** false hides the header */
    header?: boolean | DocTableHeader
    /** false hides the totals the table computes; rows give footers of your own */
    footer?: boolean | Array<ComputedFooterRow>
    font?: { size?: number, color?: string }
    /** true or 'all': every line; 'horizontal' or 'vertical'; false: none; or each line */
    borders?: boolean | 'horizontal' | 'vertical' | 'all' | DocTableBorders
    /** The height of a row, as a factor of the text. Default 2.4 (clean), 1.6 (grid, plain) */
    rowHeight?: number
    /** Room left and right in a cell, in mm. Default 0.7 x the text */
    padding?: number
    /** Every other row this colour ('#f5f5f7'). Default none */
    zebra?: string | false
    /** One line a row: a smaller badge, a column written under another (a part's product) after it
     *  on the same line. 'auto' (default): only when the table would not fit otherwise (in its
     *  height, or with height 'auto' between its place and the edge of the page) */
    compact?: boolean | 'auto'
    /** Old: the text size in points, or with units like '3mm'; font.size */
    fontsize?: number | string
    /** Old: the text colour; font.color */
    fontcolor?: string
    /** Old: the unit of each column with lengths, { length: 'mm' }; columns: { length: { unit } } */
    units?: Record<string, ModelUnits>
}

//// DOCS:PAGE:CONTAINER:CHART ////

export type ChartType = 'line'|'bar'|'scatter'|'pie'

/** A row of values in a line or bar chart. Without a colour it takes the next one of the palette. */
export interface ChartSeries
{
    name: string
    values: Array<number|null>
    color?: string
    /** Line: dashed (a limit, a reference) */
    dashed?: boolean
    /** Line: thicker (the one that matters) */
    bold?: boolean
}

/** Values over x: numbers (hours, days) or names (months) */
export interface ChartLineSpec
{
    type: 'line'
    x: Array<number|string>
    series: Array<ChartSeries>
    /** Of the values: '°C' */
    unit?: string
    xUnit?: string
    /** Labels on the x axis instead of ticks: [{ x: 0, text: 'Mon' }] */
    xLabels?: Array<{ x: number, text: string }>
    /** Extra vertical grid lines at these x (day boundaries) */
    xGrid?: Array<number>
}

/** A bar per category per series: side by side, stacked, or horizontal */
export interface ChartBarSpec
{
    type: 'bar'
    categories: Array<string>
    series: Array<ChartSeries>
    unit?: string
    /** One bar per category, the series on top of each other (negative ones downwards) */
    stacked?: boolean
    /** Bars from left to right, the categories under each other (long names, a balance) */
    horizontal?: boolean
}

export interface ChartPoint
{
    x: number
    y: number
    /** On hover */
    name?: string
    /** Next to the point */
    label?: string
    color?: string
}

/** Points with a name, and a threshold line */
export interface ChartScatterSpec
{
    type: 'scatter'
    points: Array<ChartPoint>
    xUnit?: string
    yUnit?: string
    /** A horizontal line: a limit */
    threshold?: { y: number, name?: string }
    /** What the colours of the points mean */
    legend?: Array<{ name: string, color: string }>
}

/** Parts of a whole */
export interface ChartPieSpec
{
    type: 'pie'
    slices: Array<{ name: string, value: number, color?: string }>
    unit?: string
    /** At most this many slices; the smallest are joined as 'other'. Default 5 */
    max?: number
}

export type ChartSpec = ChartLineSpec|ChartBarSpec|ChartScatterSpec|ChartPieSpec

/** A chart: a spec, the name of a Calc table, or rows of your own */
export type ContainerChartInput = ChartSpec|string|DataRows

/** How a chart looks, and which columns it shows when it is made from a table: `.chart(input, options)` */
export interface ChartOptions
{
    /** From a table: 'line', 'bar' (default), 'scatter' or 'pie' */
    type?: ChartType
    /** From a table: the column along x (line), with the categories (bar) or with the names of the
     *  slices (pie); default the first column with text. Scatter: the column with x values */
    x?: string
    /** From a table: the columns with the values, each a series. Default every column with numbers */
    y?: string|Array<string>
    /** From a table, scatter: the column with the points' labels */
    label?: string
    unit?: string
    xUnit?: string
    yUnit?: string
    stacked?: boolean
    horizontal?: boolean
    threshold?: { y: number, name?: string }
    /** Above the chart */
    title?: string
    /** Below the chart */
    caption?: string
    /** The palette, in order (default: the documents' eight colours) */
    colors?: Array<string>
    /** Decimals of the values in hover texts and the pie's legend. Default 0 */
    decimals?: number
    width?: WidthHeightInput
    /** Default 'auto': from the width, or from the rows of horizontal bars */
    height?: WidthHeightInput
}

//// DOCS:PAGE:CONTAINER:TEXT ////

export type TextAreaAlign = 'left'|'right'|'center'|'fill';
export type TextBaseline = 'alphabetic'|'ideographic'|'bottom'|'top'|'middle'|'hanging'

// see: https://raw.githack.com/MrRio/jsPDF/master/docs/jsPDF.html#text
export interface TextOptions
{
    size?:number|string // saved in 'points' (like in Word) - units are also allowed but converted in options
    color?:string // always converted to hex
    width?:number // TODO: needed?
    height?:number // TODO: needed?
    bold?:boolean
    /** textarea(): the distance between lines, times the text size (default 1.4) */
    lineHeight?:number
    underline?:boolean // TODO implement in renderer
    strike?:boolean // TODO implement in renderer   
    oblique?:boolean // TODO implement in renderer
    align?:TextAreaAlign // Not used. Use: Cotnainer.contentAlign
    baseline?:TextBaseline
    angle?:number // in degrees
    // NOTE: some of these parameters are plugged directly into jsPDF.text()
}

//// DOCS:PAGE:CONTAINER:GRAPHIC

export type DocGraphicType = 'rect'|'circle'|'ellipse'|'line'|'hline'|'vline'|'triangle' // Later: poly?

// Default simple input
export interface DocGraphicInputBase
{
    type?:DocGraphicType
    units?:DocUnitsWithPerc // default in mm
    style?:DocPathStyle
    data?:any // TODO later: things to put inside graphic, like label number
}

export interface DocGraphicInputRect extends DocGraphicInputBase
{
    // if size => size=width=height
    width:number
    height:number
    round?:number
}

export interface DocGraphicInputCircle extends DocGraphicInputBase
{
    // if size => size = radius
    radius:number
}

export interface DocGraphicInputLine extends DocGraphicInputBase
{
    // if size => size = length
    start:[number,number]
    end:[number,number]
}

export interface DocGraphicInputOrthoLine extends DocGraphicInputBase
{
    length:number|string // number in default units or with units
    thickness:number|string
    color:string
}


//// DOCS:PAGE:CONTAINER:VIEW ////

/** Options for a document view: `view('elevation', { scale: 1/100, caption: true, bar: true })` */
export interface ViewOptions
{
    /** 'fit' [default] | 'auto' | 1/100 | [1/100,1/200] | '1:100' | '1/4"=1\'' */
    scale?:ScaleInput
    /** Zoom on top of the scale (2 = twice as big as the scale says) */
    zoom?:number
    /** A caption INSIDE the view, in a band at the bottom. true uses the view's name and,
     *  when a scale was asked for, its label ("Elevation — 1:100"). */
    caption?:boolean|string|CaptionOptions
    /** A graduated scale bar in the same band. */
    bar?:boolean|BarOptions
    /** Line weight in millimeters ON THE PAGE. Default 0.25mm. */
    lineWeight?:number
    /** The dimension lines along each side in rows this far apart on the page, the first this
     *  far from the drawing: 7 (mm, the default: annotator.DIMENSION_ROW_SPACING_MM), '8mm',
     *  or false to leave them at their offsets in the model */
    dimSpacing?:number|string|false
    /** How the callouts of this view are placed: in a column left and right of the drawing
     *  ('columns', default: annotator.CALLOUT_LAYOUT) or radially around it ('radial') */
    callouts?:'columns'|'radial'
    /** What to do when a requested scale does not fit the container:
     *   - 'clip' [default] honour the scale and show what fits (with a warning)
     *   - 'fit'  fall back to fitting the drawing */
    overflow?:'clip'|'fit'
    /** Extra CSS for the drawing, selector → declarations — see View.css(). */
    css?:Record<string,string>
    /** How classes are drawn in this view, on top of the styler's rules — see View.style(). */
    style?:Record<string,StylerRule>
}

export interface CaptionOptions
{
    /** Default: the view's name */
    text?:string
    /** Append the scale label. Default: true when the view has a requested scale. */
    scale?:boolean
    /** Default '{name} — {scale}' */
    format?:string
    align?:ContainerHAlignment
    /** Text height in millimeters on the page. Default 3. */
    size?:number
    color?:string
}

/** A graduated scale bar — the drawing's scale said in geometry rather than in words, so it
 *  survives being photocopied or rescaled. */
export interface BarOptions
{
    /** Length in MODEL units, or 'auto' [default] for a round number about a third of the
     *  view's width. */
    length?:number|'auto'
    /** Number of segments. Default 4. */
    divisions?:number
    /** Bar height in millimeters on the page. Default 1.5. */
    height?:number
    align?:ContainerHAlignment
    /** 'alternating' [default] fills every other segment; 'ticks' draws a line with ticks. */
    style?:'alternating'|'ticks'
    /** Label the ends. Default true. */
    labels?:boolean
    /** Unit for the labels. Default 'auto' (picked from the length). */
    units?:'auto'|ModelUnits
}


export interface toSVGOptions
{
    all?:boolean // also invisible
    only2D?:boolean // only export 2D shapes
    annotations?:boolean
    fills?:boolean // Generate fills in SVG
    outlines?:boolean // Calculate the Shape outlines (Slow!)
}

export interface SVGtoPDFtransform
{
    svgUnits:string
    scale: number // SVG to PDF units scale
    translateX: number // first SVG transform to center
    translateY: number
    containerTranslateX: number // offset for container position including pivot
    containerTranslateY: number
    boundBy:'width'|'height' // content is bound by width or height
    contentOffsetX: number // Offset to align content
    contentOffsetY: number
    
}

export interface toDXFOptions 
{
    all?:boolean // also invisible
    annotations?:boolean // add annotations
    // TODO: more
}

//// DOCS:PAGE:CONTAINER:TEXTAREA ////

export interface TextAreaOptions
{
    size?:number|string // saved in 'point' (like in Word) - units are also allowed but converted in options
    color?:string // always converted to hex
    align?:TextAreaAlign
    bold?:boolean
    /** The distance between lines, times the text size (default 1.4) */
    lineHeight?:number
    /** Set the text smaller when it does not fit its box (default true), down to 60% of its size */
    fit?:boolean
}

/** A text in the author's own words per language: { en: 'Foundations', nl: 'Funderingen' }.
 *  The first is the source, translated on publish into the languages it does not have. */
export type LocaleTexts = Record<string, string>;

//// DOCS:BLOCKS

/** Important data of created ContainerBlock */
export interface ContainerBlock
{
    width:number // relative to page/content-area
    height:number // relative
    x:number // relative
    y:number // relative
    pivot:[number,number]
    bbox?:[number,number,number,number] // left,right,bottom,top (in rel coords, original left bottom)
}

export interface TitleBlockInput
{
    title ?: string
    description ?: string // a line under the title; left out when not given
    designer ?: string
    logoUrl ?: string // default: archiyou logo
    designLicense ?: PublishLicense // license of the design
    manualLicense ?: PublishLicense // license of the manual
    qr ?: boolean // the code to share a build, for a published open design (default false)
}

/** How `Document.instructable()` lays an instructable's steps onto pages. */
export interface InstructableOptions
{
    /** Step cells across the page. Default 2. */
    columns?:number
    /** Step cells down the page. Default 2 — so four steps a page on A4 landscape. */
    rows?:number
    /** Gap between cells, as a fraction of the content area. Default 0.03. */
    gutter?:number
    /** Draw the step number. Default true. */
    numbering?:boolean
    /** Text height of the step number. Default '7mm'. */
    numberSize?:string|number
    /** Text height of the step title. Default '4.5mm'. */
    titleSize?:string|number
    /** Text height of the note / tools line. Default '3mm'. */
    noteSize?:string|number
    /** Lines reserved for the note under each drawing. Default 2; 0 leaves none. */
    noteLines?:number
    /** Draw a border around each step cell. Default false. */
    border?:boolean
    /** Colour of the parts a step is NOT about, so the subject reads against them.
     *  Default '#b0b0b0'. Null draws context the same as the subject. */
    contextColor?:string|null
    /** Colour of the part a step IS about. Default null — the drawing's own black. */
    subjectColor?:string|null
    /** Hidden-line strategy for the step drawings. Default 'clip', which is the one that
     *  keeps per-part identity and so makes contextColor possible at all. */
    strategy?:'raycast'|'exact'|'clip'|'painter'
    /** Base name for the pages this creates. Default the instructable's own name. */
    pageName?:string
}

export interface LabelBlockOptions
{
    x?:string|number
    y?:string|number
    width?:string|number // 10mm, 5%, 0.5
    pivot?:[number,number]
    textSize?:string|number
    secondaryTextSize?:string|number
    labelSize?:string|number
    numTextLines?:number // number of lines of text
    margin?:number|string // between label/text and outer block
    line?:boolean
    vars?:Array<string> // variable names for the texts, to set them later with set(name, value)
    /** The labels are the documents' own words (the title block's 'designer', 'metrics'): in the
     *  user's language from the make database's tab `translation`, not translated per script */
    wordLabels?:boolean
}


/** Configurator on how to draw shapes on documents (HTML or PDF) 
 *  These settings correspond to the style functions of jsPDF (with some exceptions!)
*/
export interface DocPathStyle {
    // see: https://pdfkit.org/docs/vector.html
    lineWidth?:number // in pnts
    // NOTE: butt=miter, bevel=square etc. see: https://artskydj.github.io/jsPDF/docs/jspdf.js.html#line4237
    lineCap?:'butt'|'round'|'bevel'
    lineJoin?:'butt'|'round'|'bevel'
    lineDashPattern?:Array<number|number> // size, space
    strokeColor?:string // 'red', '#FF0000'
    strokeOpacity?:number // [0.0-1.0] - NOTE: on jsPDF this is (set)drawColor 
    fillColor?:string
    fillOpacity?:number
    dash?: Array<number>
}

export interface PDFLinePath 
{
    path: string // the d of SVG paths in PDF coords: M 10 10 L 200 200 ...
    style: DocPathStyle
}
