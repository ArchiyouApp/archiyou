import type { BaseAnnotation } from './AnnotatorBaseAnnotation'
import type { DimensionLine } from './AnnotatorDimensionLine'
import type { Label } from './AnnotatorLabel'
import type { Callout } from './AnnotatorCallout'
import type { MainAxis } from '../modeler/types'
import { type Static } from 'typebox'
import { DimensionOptionsSchema, LabelOptionsSchema, CalloutOptionsSchema } from './schemas'
import type { CalloutLayout, CalloutSide } from './layout'

export type DimensionOptions = Static<typeof DimensionOptionsSchema>
export type LabelOptions = Static<typeof LabelOptionsSchema>
export type CalloutOptions = Static<typeof CalloutOptionsSchema>

/** Bring all annotations in one type */
export type AnnotationType = 'base'|'dimensionLine' | 'label' | 'callout'
export type Annotation = BaseAnnotation|DimensionLine|Label|Callout
export type AnnotationData = DimensionLineData | LabelData | CalloutData
export type AnnotationAutoDimStrategy = 'part' | 'levels' | 'circles' | 'view'

/** A side of a flat drawing */
export type ViewSide = 'bottom' | 'top' | 'left' | 'right'

/** How autoDim('view') dimensions a drawing, like an elevation */
export interface ViewDimensionOptions extends NonNullable<DimensionOptions>
{
    /** Where the overall sizes go: the width at the bottom or top, the height left or right.
     *  Default ['bottom', 'left'] */
    sides?:Array<ViewSide>
    /** Also the diameters of circles, like the holes in a plate. Default true */
    diameters?:boolean
    /** Also where the outline jumps, like the head of a bolt or the thickness of an angle. Default false */
    steps?:boolean
    /** Sizes along x and y that are given already, in another view: not again as a step */
    given?:{ x:Array<number>, y:Array<number> }
}

/** Exporting Label instances as data (HTML/CSS overlay annotation) */
export interface LabelData
{
    _id?:string,
    _type?:AnnotationType
    type?:'label'
    position:[number,number,number] // anchor point (shape center) in model coords
    value:string
    class?:string // extra CSS class for viewer styling
    shape?:LabelShape // the box the text sits in
    target?:LabelTarget // what marks the anchor end of the leader
    labelOnly?:boolean // just the label — no leader, no marker. Undefined means "the renderer decides"
    line?:boolean // draw a leader line from anchor to the label box
    length?:number // leader length: screen px in the viewer, page mm on paper
    offset?:number // DEPRECATED: `length`, viewer-side only
    angle?:number // leader angle in degrees (0 = +x, 90 = up on screen)
    circle?:boolean // DEPRECATED: `target: 'circle'`
    arrow?:boolean // DEPRECATED: `target: 'arrow'`
    param?:string // name param bound to this label
}

/** The box a label's text sits in. `circle` is a circled letter — what a manual numbers its
 *  parts with — and the default; `rect` is a plain rectangle with square corners. */
export type LabelShape = 'circle' | 'rect'

/** What marks the end of a label's leader, where it touches the thing being labelled. */
export type LabelTarget = 'circle' | 'arrow' | 'none'

/** What marks the anchor end of a callout's leader. 'auto' is a dot on a face and an
 *  arrowhead on an edge, the way a drawing points at a surface or at a line. */
export type CalloutTarget = 'auto' | 'dot' | 'arrow' | 'none'

/** Exporting Callout instances as data (the viewer draws them as an HTML/SVG overlay) */
export interface CalloutData
{
    type:'callout'
    position:[number,number,number] // anchor, on the surface of what it points at, in model coords
    value:string
    target:'dot'|'arrow'|'none' // resolved: what the anchor end shows
    side:CalloutSide
    layout:CalloutLayout // how the viewer places the callouts: they all share one layout
    maxWidth:number|null // characters per line, null for no wrapping
    class?:string // extra CSS class for viewer styling
}

/** Exporting DimensionLine instances as data */
export interface DimensionLineData
{
    _id?:string, // internal id
    _type?:AnnotationType
    start:[number,number,number] // start point of line (ie the arrow)
    end:[number,number,number]
    targetStart:[number,number,number]
    targetEnd:[number,number,number]
    targetDir:[number,number,number]
    dir:[number,number,number]
    value:number
    static?:boolean // if value can be calculated from distance between start-end or is static (for example after projection)
    units?:string
    offsetVec?:[number,number,number]
    offsetLength?:number
    offset?:Array<number|number|number> // offset vector with length in model units
    interactive:boolean
    round?:boolean 
    roundDecimals?:number
    param:string // name param binded to this dimension line
    paramRemapSrc?:string // source of the optional remap function of param(name, remap): re-created in the viewer
    paramRemapVars?:Record<string, any>|null // values from the script the remap uses (param(name, remap, vars)): its variables in the viewer
    _labelPosition?:Array<number|number|number> // for internal use
    showUnits?:boolean
    prefix?:string // written before the value ('Ø')
}


export interface DimensionLevel
{
    axis:MainAxis // axis of dimension cut line. Horizontal cut is axis y, vertical is x
    at: number // coordinate on given axis, relative or absolute
    coordType?: 'relative' | 'absolute' // auto determine
    align?: 'min'|'auto'|'max'|false|true // align dimension lines to Shape/Collection. Use false to disable.
    minDistance?: number // skip when distance is less then minDistance
    offset?:number
    showLine?:boolean // show DEBUG line
    dashed?:boolean // measure to dashed lines too (grid lines, hidden lines); overrides the settings' own
}

/** @deprecated give the levels to autoDim() as { x | y | z } instead: autoDim({ y: 219 }, { x: 0.25 }) */
export interface DimensionLevelSettings
{
    levels: Array<DimensionLevel>
    /** Measure to dashed lines too: grid lines, lines dashed by their layer, and the hidden lines
     *  of a drawing. Default false: the dimensions run between the solid line-work only. */
    dashed?: boolean
}

/** A level of autoDim(): the cut line at x, y or z (give one), dimensioning what it crosses
 *  along the other axis. `{ y: 219 }` is the line y = 219: it measures along x. A number from
 *  0 to 1 is a fraction of the shapes' size on that axis, any other a coordinate. */
export interface DimensionLevelLine
{
    x?:number
    y?:number
    z?:number
    /** How far outside the shapes the dimension line goes */
    offset?:number
    /** Skip distances shorter than this */
    minDistance?:number
    /** Align the dimension lines to the shapes: 'min', 'max', 'auto', or false for none */
    align?:'min'|'auto'|'max'|false|true
    /** Draw the cut line (red), to see where it goes */
    showLine?:boolean
    /** Measure to dashed lines too (grid lines, hidden lines); for all levels, give
     *  { dashed: true } as an argument of its own */
    dashed?:boolean
}
