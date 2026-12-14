import { uuid4 } from '../utils' // utils

import type { ArchiyouModules } from '../types'
import type { Bbox } from '@archiyou/meshup'
import type { AnyShape } from '../modeler/types'
import type { AnnotationType } from './types'
import type { Placeable, Placement, Bounds, Drawn } from './layout'

/** What an annotation is told about the drawing it is drawn into */
export interface AnnotationDrawContext
{
    /** The drawing's largest side, when there is no page scale */
    drawingSize?:number
    /** Model units per page millimeter, when the drawing has a known scale */
    unitsPerMm?:number
    /** Into the drawing's plane, for a drawing taken from another plane */
    projector?:{ point:(p:{ x:number, y:number, z:number }) => { x:number, y:number } }
    /** How the view places its callouts */
    calloutLayout?:'radial'|'columns'
    /** Room between rows of dimension lines on the page (mm); 0 or unset leaves them be */
    dimSpacingMm?:number
    /** How values are written */
    format?:{ unitSystem?:any, notation?:any, unit?:any }
}

export class BaseAnnotation
{
    uuid:string;
    value:string|number;
    _type:AnnotationType;
    protected _archiyou: ArchiyouModules;

    constructor(type?:AnnotationType)
    {
        this.uuid = uuid4();
        this._type = type;
    }

    setArchiyou(modules: ArchiyouModules): this
    {
        this._archiyou = modules;
        return this;
    }

    get classes()
    {
        return this._archiyou.modeler.classes;
    }

    static isAnnotation(obj:any):boolean
    {
        return (typeof obj === 'object') && obj.hasOwnProperty('uuid') && obj.hasOwnProperty('_type');
    }

    /** Type of Annotation, reimplemented in extended classes */
    type():AnnotationType
    {
        return this._type;
    }

    update()
    {
        // override
    }

    sameId():string|null
    {
        // override
        return null;
    }

    //// OPERATIONS ////

    inBbox(bbox:Bbox):boolean
    {
        return bbox.contains(this.toShape())
    }

    //// LAYOUT ////

    /** This annotation as the layout of its view sees it, when it takes part in one: where it
     *  points, how big its text is and how it may move, in the drawing's units (y down). Null
     *  for an annotation that places itself. See layout/layoutAnnotations. */
    toPlaceable(_options?:AnnotationDrawContext):Placeable|null
    {
        return null;
    }

    /** Everything this annotation draws into a drawing, its text included, in the drawing's
     *  SVG space (y down): what the drawing's frame has to hold. Asked with the same options as
     *  toSVG(), so the two agree. Null: its shape says it all (toShape). */
    svgExtent(_options?:AnnotationDrawContext & { placement?:Placement }):Bounds|null
    {
        return null;
    }

    /** What this annotation draws, for the check of a drawing (layout/check): the boxes of its
     *  texts, its lines and its leaders, in the drawing's SVG space. Asked with the same options
     *  as toSVG(). Null: nothing a text could lie on, or nothing to say. */
    svgParts(_options?:AnnotationDrawContext & { placement?:Placement }):Drawn|null
    {
        return null;
    }

    /** The same for annotations drawn on the same spot the same way, which a drawing draws once
     *  (two openings at one height both dimensioned across). Null: never the same as another. */
    drawnKey(_options?:AnnotationDrawContext):string|null
    {
        return null;
    }

    //// EXPORTS ////

    toSVG():string|null
    {
        return null; // override by child class
    }


    toShape():AnyShape|null
    {
        return null; // override by child class
    }

    toData():any
    {
        // overwritten
    }


}