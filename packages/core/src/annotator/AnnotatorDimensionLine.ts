
/** DimensionLine Class 
 * 
 *  NOTES:
 *      - Dimension lines will be rendered in different contexts (3D GLTF viewer, html/SVG, PDF) 
 *          so we need enough data to alter representation in every context, while at the same time 
 *          minimizing repeating calculations
 *      - offset length can be set by user in world coordinates
 * 
*/

import type  { MainAxis, ModelUnits, AnyShape, AnyShapeCollection, AnyShapeOrCollection } from '../modeler/types'

/**
 * TODO: Types from both kernels. Now only meshup. 
 */
import type { Vector, Point, PointLike, Curve } from '@archiyou/meshup'
import type { ArchiyouModules } from '../types'
import type { DimensionLineData, DimensionOptions, AnnotationType } from './types'
import { BaseAnnotation } from './AnnotatorBaseAnnotation'
import { commonPlaneNormal } from '../modeler/utils'
import type { Vec3 } from '../modeler/utils'

import { isPointLike, isKernelShapeCollection } from '../modeler/typeguards'

import { validate, optional } from '../decorators'
import { detachFunction } from '../execution/CodeParser'
import { PointLikeSchema } from '../modeler/schemas'
import { DimensionOptionsSchema } from './schemas'
import { Type } from 'typebox'

import { roundTo } from '../utils' // utils
import { MM_PER_UNIT, toMM, formatLength } from '../units/UnitConverter'
import type { AnnotationFormat } from './annotationLayer'
import type { AnnotationDrawContext } from './AnnotatorBaseAnnotation'
import type { Placeable, Placement, RowLine, ValueMetrics, Bounds, XY, DrawnLine, Drawn } from './layout'
import { turnedBoxBounds, reachOf, unionOf } from './layout'
import { DOC_DEFAULT_SVG_FONT_FAMILY, DOC_DIMENSION_LINES_TEXT_HEIGHT, DOC_DIMENSION_LINES_ARROW_SIZE,
    DOC_DIMENSION_LINES_LINE_WIDTH } from '../constants'
import { svgXY, svgLine, svgLeader, svgArrow, svgTextLabel, svgTextLabelSize } from './svgPrimitives'
import { isMeshSolid } from '../modeler/typeguards';

/*  Fallbacks for the label proportions, used only when a DimensionLine cannot reach an
    Annotator (a line built outside the app, a unit test). The real settings live on the
    Annotator — see its SETTINGS block — so a script can change them. */
const LABEL_DEFAULTS = {
    DIMENSION_SMALL_LINE_FACTOR: 2,
    DIMENSION_LEADER_LENGTH_FACTOR: 1.5,
    DIMENSION_TEXT_CHAR_WIDTH_FACTOR: 0.6,
    DIMENSION_TEXT_PADDING_FACTOR: 0.5,
    DIMENSION_TEXT_HEIGHT_FACTOR: 1.2,
    DIMENSION_TEXT_BACKGROUND_COLOR: 'white' as string|null,
    DIMENSION_TEXT_BACKGROUND_OPACITY: 0.7,
}

/** What a dimension line is drawn with: the drawing's scale or size, the plane it is drawn in,
 *  how values are written, and where the layout of its view put its value */
type DimensionSVGOptions = AnnotationDrawContext & {
    projector?:{ point:(p:any) => { x:number, y:number, z:number }, normal?:{ x:number, y:number, z:number } },
    format?:AnnotationFormat,
    placement?:Placement,
}

export class DimensionLine extends BaseAnnotation
{
    //// SETTINGS
    DIMENSION_OFFSET_DEFAULT = 10; // in model units
    DIMENSION_ROUND_DEFAULT = true;

    // NOTE: line start and end is calculated when exporting toData()
    _initialized:boolean = false;
    targetStart:Point; // point on Shape
    targetEnd:Point; // point on Shape
    targetShape:AnyShape = null; // the (sub)shape (mostly an Curve) the dimension line is directly generated from
    linkedTo:any = null; // the main parent Shape or ShapeCollection this dimension is linked to
    _linkedCenterCache:[number, number, number]|null = null; // see _linkedCenter()
    _planeNormalCache:[number, number, number]|null = null; // see _planeNormal()
    _planeNormalFixed:[number, number, number]|null = null; // set when the plane is known up front (a projection)
    // value:number; // the value of the dimension line, from BaseAnnotation
    static:boolean = false;
    units:ModelUnits = null;
    offsetVec:Vector; // Normalized Vector offset from Shape 
    offsetLength:number; // distance of DimensionLine to target Shape along offsetVec in world units: most of the time this is calculated based on view context

    ortho:boolean|MainAxis = false;
    _orthoAxis:MainAxis; // parallel to which axis it the ortho dimension line
    round:boolean = this.DIMENSION_ROUND_DEFAULT; 
    roundDecimals:number = 0;    
    textSize:number;

    interactive:boolean = false;
    showUnits:boolean = false;
    prefix:string = ''; // written before the value: 'Ø' for a diameter
    _param:string = null; // name of bound parameter
    _paramRemapSrc:string = null; // source of the optional remap function of param(name, remap)
    _paramRemapVars:Record<string, any> = null; // values from the script the remap uses: param(name, remap, vars)
    _hasCustomOffsetVec:boolean = false;
    _offsetComponents:[number, number, number] | null = null;

    /** @param modules - archiyou modules; needed up front because init() already resolves
     *   kernel classes (setOptions → this.classes) before the caller can setArchiyou() */
    constructor(start:PointLike=null, end:PointLike=null, options?:DimensionOptions, modules?:ArchiyouModules)
    {
        super('dimensionLine');

        if(modules){ this.setArchiyou(modules); }

        if(start && end)
        {
            this.init(start,end, options)
        }
        // Without start and end: init() or fromEdge() follows

    }

    /** Check if a given object is a DimensionLine  */
    static isDimensionLine(o:any):boolean
    {
        return (typeof o === 'object') && o?._type == 'DimensionLine'
    }

    /** (Re)init dimension line */
    @validate(PointLikeSchema, PointLikeSchema, optional(DimensionOptionsSchema))
    init(start:PointLike, end:PointLike, options?:DimensionOptions):this
    {
        if(!start && !end){ throw new Error(`DimensionLine::init(): Please supply start and end Point!`); }

        this.targetStart = this._toPoint(start);
        this.targetEnd = this._toPoint(end);

        this._initialized = true;
        this.setOptions(options)

        this._calculateAutoOffsetLength();
        this._calculateOffsetVec(); // don't override from options
        this.value = this._getDynamicValue();

        return this;
    }

    /** Normalize any PointLike target to a real Point.
     *  autoDim() hands us Vertices (Shapes, not Points) — the dimension math below needs
     *  Point methods (equals/copy/setComponent), which a Vertex does not have. */
    _toPoint(p:PointLike):Point
    {
        return (typeof (p as any)?.toPoint === 'function')
                    ? (p as any).toPoint() as Point
                    : new this.classes.Point(p as any) as Point;
    }

    /** Generate a dimension line from this Edge */
    fromEdge(edge:Curve, options?:DimensionOptions):this
    {
        if(!this.classes.Shape.isShape(edge)){ throw new Error(`DimensionLine::init(): Please supply an Edge Shape`); }
        
        // TODO: AFTER REFACTOR generalize modeling API's
        if(!['Edge','Curve'].includes(edge.type as string))
        { 
            throw new Error(`DimensionLine::init(): Please supply a Edge. Other Shapes are not yet supported!`); 
        }
        
        this.targetShape = edge;
        this.linkedTo = this._getParentShape(edge); // set main Shape
        this._linkedCenterCache = null; // a new link means a new centre to offset away from
        this._planeNormalCache = null;
        this.linkedTo.addAnnotations(this); // make two-sided link
        // init() validates options against an object schema — never pass undefined
        return this.init(edge.start().toPoint(), edge.end().toPoint(), options ?? {})
    }

    /** Centralized dimension creation for any Shape or SmartShape.
     *  Single source of truth — brep Shape.dim() and SmartShape.dim() both route here.
     *  Switches on shape.type:
     *    - 'Edge' (brep)                  → single dimension line if open; a closed Edge
     *                                       (circle/ellipse) routes to autoDim / bbox dims
     *    - 'Curve' (mesh)                 → single line if open; bbox dims if isCuboid;
     *                                       otherwise route to Annotator.autoDim()
     *    - 'Wire' / 'Face' (brep)         → part dimensions via autoDim when closed and flat on
     *                                       XY; otherwise one dimension per visible edge
     *    - 'Mesh' (mesh)                  → bbox dims if isCuboid; otherwise autoDim
     *    - 'Solid' / 'Shell'              → bounding-box dimensions
     *    - 'Vertex'                       → error
     */
    fromShape(shape:AnyShape, options?:DimensionOptions):DimensionLine|Array<DimensionLine>
    {
        const ann = this._archiyou.annotator;
        // a mesh-kernel solid by its class: its type is 'Solid', as a brep solid's is
        const t = isMeshSolid(shape) ? 'Mesh' : (shape as any).type as string;

        // Normalize options: init() validates against an object schema, so never
        // pass undefined; default units from the model (mirrors old Edge.dimension).
        const opts: DimensionOptions = { ...(options ?? {}) };
        if (opts.units == null && this._archiyou?.modeler?.units)
        {
            opts.units = this._archiyou.modeler.units();
        }

        switch (t)
        {
            case 'Edge':
            {
                /*  BREP's 1D shape. A CLOSED Edge (circle, ellipse) has no distinct start and
                    end: dimensioning it as a single line built a zero-length Line and threw
                    ("Start and End point are the same"). Route it the way the mesh kernel
                    routes a closed Curve. */
                if (DimensionLine.isClosedProfile(shape))
                {
                    return DimensionLine.isFlatOnXY(shape)
                                ? this._dispatchAutoDim(shape as AnyShape, opts)
                                : this._dimensionBoxFromShape(shape as AnyShape);
                }
                return this.fromEdge(shape as Curve, opts);
            }

            case 'Curve':
            {
                // Mesh-kernel Curve: an open single line still dimensions as one
                // edge; a closed cuboid (rectangle) gets axis-aligned bbox dims;
                // anything more complex routes to the Annotator's autoDim().
                const curve = shape as any;
                const isClosed = typeof curve.isClosed === 'function' && curve.isClosed();
                if (!isClosed)
                {
                    return this.fromEdge(shape as Curve, opts);
                }
                if (typeof curve.isCuboid === 'function' && curve.isCuboid())
                {
                    return this._dimensionBoxFromShape(shape as AnyShape);
                }
                return this._dispatchAutoDim(shape as AnyShape, opts);
            }

            case 'Wire':
            case 'Face':
            {
                /*  BREP's closed 2D profiles follow the same rule as the mesh kernel's
                    Curve/Polygon: a closed profile lying flat on XY gets real PART dimensions.
                    For a plain rectangle those collapse to the two bbox dims — it used to come
                    back with one dimension line per edge, so four for a rectangle, two of them
                    duplicate values. Open or tilted profiles keep the per-edge behaviour: that
                    is all autoDimPart() can handle. */
                if (DimensionLine.isClosedProfile(shape) && DimensionLine.isFlatOnXY(shape))
                {
                    return this._dispatchAutoDim(shape as AnyShape, opts);
                }

                // Skip closed edges: a circle inside the profile is a loop, not a length.
                const edges = new this.classes.ShapeCollection((shape as any).edges().onlyVisible())
                                    .toArray()
                                    .filter(e => !DimensionLine.isClosedProfile(e)) as Array<Curve>;
                if (edges.length === 0) return this;
                this.fromEdge(edges[0], opts);
                const rest = edges.slice(1).map(e => ann.dimensionLine().fromEdge(e, opts));
                return [this, ...rest];
            }

            case 'Vertex':
                throw new Error(`DimensionLine::fromShape(): cannot dimension a single Vertex`);

            case 'Polygon':
            {
                // Mesh-kernel Polygon: a plain rectangle gets axis-aligned bbox dims,
                // anything more complex (L-shapes, holes, angled edges) routes to autoDim().
                const polygon = shape as any;
                if (polygon.hasHoles?.() !== true && polygon.toCurve?.()?.isCuboid?.())
                {
                    return this._dimensionBoxFromShape(shape as AnyShape);
                }
                return this._dispatchAutoDim(shape as AnyShape, opts);
            }

            case 'Mesh':
            {
                // Mesh-kernel Mesh: 3 bbox dims if cuboid (2 if flat); otherwise
                // route to autoDim().
                const mesh = shape as any;
                if (typeof mesh.isCuboid === 'function' && mesh.isCuboid())
                {
                    return this._dimensionBoxFromShape(shape as AnyShape);
                }
                return this._dispatchAutoDim(shape as AnyShape, opts);
            }

            case 'Solid':
            case 'Shell':
            default:
            {
                return this._dimensionBoxFromShape(shape as AnyShape);
            }
        }
    }

    /** Is this a closed profile (a loop rather than a strip)?
     *  A Face always is; a Wire answers closed(), a meshup Curve isClosed(), and a BREP Edge
     *  is closed when it is a circle/ellipse — its start and end vertex coincide.
     *
     *  Static because the Annotator needs the same test when skipping edges it cannot turn
     *  into a single dimension line (see autoDimPart, level 3). */
    static isClosedProfile(shape:any):boolean
    {
        const s = shape as any;
        if(typeof s?.closed === 'function'){ return s.closed() === true }        // BREP Wire
        if(typeof s?.isClosed === 'function'){ return s.isClosed() === true }    // meshup Curve
        if(s?.type === 'Face'){ return true }
        return s?.start?.()?.equals?.(s?.end?.()) === true;                      // BREP Edge
    }

    /** Does this Shape lie flat on the XY plane? That is what Annotator.autoDimPart() needs —
     *  it dimensions in X and Y and throws for anything tilted (use layflat() first). */
    static isFlatOnXY(shape:any):boolean
    {
        const s = shape as any;
        if(typeof s?.is2DXY === 'function'){ return s.is2DXY() === true }        // BREP
        return s?.is2D?.() === true && s?.bbox?.()?.is2D() === true;             // meshup
    }

    /** Run Annotator.dimensionBox(shape) and return the new lines, dropping the
     *  empty placeholder this fromShape() created. */
    _dimensionBoxFromShape(shape:AnyShape):Array<DimensionLine>
    {
        const ann = this._archiyou.annotator;
        ann._drop(this);
        const before = ann.getAnnotations().length;
        ann.dimensionBox(shape);
        return ann.getAnnotations().slice(before) as Array<DimensionLine>;
    }

    /** Wrap the shape in a ShapeCollection and forward to Annotator.autoDim().
     *  Drops the empty placeholder this fromShape() created. */
    _dispatchAutoDim(shape:AnyShape, opts:DimensionOptions):Array<DimensionLine>
    {
        const ann = this._archiyou.annotator;
        ann._drop(this);
        const before = ann.getAnnotations().length;
        const collection = new this.classes.ShapeCollection(shape);
        ann.autoDim(collection as AnyShapeCollection, opts);
        return ann.getAnnotations().slice(before) as Array<DimensionLine>;
    }

    /** Link this Annotation to given Shape or ShapeCollection 
     *  This helps with more advanced dimensioning and retrieving Dimension when exporting Shapes */
    link(to:AnyShapeOrCollection):this
    {
        this.linkedTo = (this.classes.Shape.isShape(to)) 
                            ? this._getParentShape(to)
                            : (isKernelShapeCollection(to) ? to : null); // Make sure we always got the top Shape. A collection() is meshup's on both kernels

        if(!this.linkedTo)
        {
            console.warn(`AnnotatorDimensionLine::link(): No valid Shape or ShapeCollection to link to. Skipped!`)
            return this;
        }

        this.linkedTo.addAnnotations(this);
        this._linkedCenterCache = null;
        this._planeNormalCache = null; // a flat Shape to link to has a plane of its own

        // recalculate for offset based on main shape
        this._calculateAutoOffsetLength(); 
        this._calculateOffsetVec(true);
        return this;
    }

    /** Recurse parents to find main parent Shape of given shape */
    _getParentShape(s:AnyShapeOrCollection):AnyShapeOrCollection|null
    {
        if(!s || (typeof s !== 'object'))
        { 
            console.warn(`AnnotatorDimensionLine::_getParentShape(): Could not find a parent Shape. Did you supply a Shape to start recursion?`);
            return null;
        }
        return ((s as any)._parent) ? this._getParentShape((s as any)._parent) : s;
    }


    _getDynamicValue():number
    {
        return roundTo(
                (!this.ortho) ? this.targetDir().length() : this.dir().length(), 
                3);
    }

    type():AnnotationType
    {
        return 'dimensionLine';
    }

    /** Vector from target start to end, not normalized */
    targetDir():Vector
    {
        return this.targetEnd.toVector().subtracted(this.targetStart)
    }

    /** Vector from dimension line start to end */
    dir():Vector
    {
        return (!this.ortho) 
            ? this.targetDir()
            : this._calculatePoint('end').toVector().subtract(this._calculatePoint('start'))
    }

    /** Middle Point of this DimensionLine */
    targetMiddle():Point
    {
        return this.classes.Curve.Line(this.targetStart, this.targetEnd).middle()
    }

    /** Offset Vector of length offsetLength from target points to Dimension line */
    offset():Vector
    {
        const offsetComponents = this._getEffectiveOffsetComponents();

        return this._scaledOffset(offsetComponents, this.offsetLength)
    }

    /** Update when linked Shape is updated */
    update()
    {
        if(!this.static){ this.value = this._getDynamicValue() }
        this.updatePosition();
    }

    /** Update position after linked Shape has moved 
     *  !!!! IMPORTANT !!!! Improve this method
    */
    updatePosition()
    {
        // TODO: AFTER REFACTOR FIX
        if(this.targetShape && (this.targetShape.type === 'Curve' || (this.targetShape as any).type === 'Edge'))
        {
            const linkedEdge = (this.targetShape as Curve);
            this.targetStart = linkedEdge.start().toPoint();
            this.targetEnd = linkedEdge.end().toPoint();
            this._calculateOffsetVec(true); // force overwrite
            this._calculateAutoOffsetLength(); 
        }
    }

    /** Calculate the direction for offsetting from target  
     *  How to offset depends on dimension line type: normal, ortho
    */
    _calculateOffsetVec(overwrite:boolean=false, planeNormal?:{ x:number, y:number, z:number }|null):Vector
    {
        // Don't overwrite if already set
        if(this.offsetVec && !overwrite)
        {
            return this.offsetVec;
        }

        const normal = this._planeNormal(planeNormal);

        // A dimension running along the view direction projects to a point and has no
        // perpendicular in the drawing. Offset along an axis of the plane instead, so it is at
        // least visible: the old code did this for a z-parallel line in a plan, hardcoded to x.
        if(this.targetDir().isParallel(normal))
        {
            const inPlane = this._componentsLength(this._crossComponents(normal, [0, 0, 1])) > 1e-9
                                ? this._normalizeComponents(this._crossComponents(normal, [0, 0, 1]))
                                : [1, 0, 0] as [number, number, number];
            this.offsetVec = new this.classes.Vector(inPlane[0], inPlane[1], inPlane[2]);
            return this.offsetVec;
        }
        else 
        {
            // Determine offset from a 2D/3D Shape: So the Shape can have an outside
            const targetDir = this.targetDir().toArray() as [number, number, number];
            let newOffsetComponents = this._crossComponents(targetDir, normal);

            if(this._componentsLength(newOffsetComponents) === 0)
            {
                newOffsetComponents = this._crossComponents(targetDir, [0, 1, 0]);
            }

            // Basic: newwOffsetVec points away from center
            newOffsetComponents = this._awayFromLinked(newOffsetComponents);
            newOffsetComponents = this._normalizeComponents(newOffsetComponents);

            // If ortho the offset vector is parallel to one of the 3 axis (or reversed)
            // What axis to use can be set by user
            // We first determine what axis the Shape occupy (1D/2D/3D) 
            // If no axis given by user we pick the one that has the biggest measurement
            if(this.ortho) // true, or 'x'  or 'y' 
            {
                const dimLineHasAxes = this.targetEdge().bbox().hasAxes();
                const shapeBiggestAxis = this.targetEdge().bbox().maxSizeAxis();

                this._orthoAxis = (typeof this.ortho !== 'string') 
                                            ? shapeBiggestAxis // autopick biggest axis
                                            : dimLineHasAxes.includes(this.ortho) 
                                                ? this.ortho
                                                : shapeBiggestAxis;
                // Of the other two axes, the one the in-plane perpendicular leans to most: the
                // first one that is not the measured axis could point straight out of the plane
                const measuredIndex = ['x','y','z'].indexOf(this._orthoAxis);
                const axisIndex = [0, 1, 2]
                                    .filter(i => i !== measuredIndex)
                                    .reduce((best, i) => Math.abs(newOffsetComponents[i]) > Math.abs(newOffsetComponents[best]) ? i : best);
                const axisValue = newOffsetComponents[axisIndex] >= 0 ? 1 : -1;

                newOffsetComponents = [0, 0, 0];
                newOffsetComponents[axisIndex] = axisValue;
                
            }

            this._offsetComponents = [...newOffsetComponents] as [number, number, number];
            this.offsetVec = new this.classes.Vector(
                this._offsetComponents[0],
                this._offsetComponents[1],
                this._offsetComponents[2],
            );

            return this.offsetVec
        }        
    }

    _crossVectors(a:Vector, b:Vector):Vector
    {
        return new this.classes.Vector(
            a.y * b.z - a.z * b.y,
            a.z * b.x - a.x * b.z,
            a.x * b.y - a.y * b.x,
        );
    }

    _normalizeVector(v:Vector):Vector
    {
        const length = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);

        if(length === 0)
        {
            return new this.classes.Vector(0,0,0);
        }

        return new this.classes.Vector(v.x / length, v.y / length, v.z / length);
    }

    _crossComponents(a:[number, number, number], b:[number, number, number]):[number, number, number]
    {
        return [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ];
    }

    _componentsLength(components:[number, number, number]):number
    {
        return Math.sqrt(
            components[0] * components[0]
            + components[1] * components[1]
            + components[2] * components[2],
        );
    }

    _normalizeComponents(components:[number, number, number]):[number, number, number]
    {
        const length = this._componentsLength(components);

        if(length === 0)
        {
            return [0, 0, 0];
        }

        return [
            components[0] / length,
            components[1] / length,
            components[2] / length,
        ];
    }

    _scaleComponents(components:[number, number, number], factor:number):[number, number, number]
    {
        return [
            components[0] * factor,
            components[1] * factor,
            components[2] * factor,
        ];
    }

    _addComponents(a:[number, number, number], b:[number, number, number]):[number, number, number]
    {
        return [
            a[0] + b[0],
            a[1] + b[1],
            a[2] + b[2],
        ];
    }

    _distanceBetween(a:[number, number, number], b:[number, number, number]):number
    {
        const dx = a[0] - b[0];
        const dy = a[1] - b[1];
        const dz = a[2] - b[2];

        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    /** The normal of the plane this dimension offsets INSIDE.
     *
     *  A dimension stands off perpendicular to itself, and "perpendicular" only means
     *  something once you say in which plane. In order:
     *
     *  1. `override`: the DRAWING's plane, which an exporter knows exactly (see Projector).
     *  2. The plane of what is measured: the Shape the dimension was made from, or the first
     *     of its parents that is flat — so an edge of a face stands off inside that face,
     *     whichever way the face is turned. A straight edge has no plane of its own.
     *  3. The model's plane, when ALL of it lies in one: a wall elevation drawn on XZ.
     *  4. XY. This used to take the plane most of the model's shapes share, which in a 3D
     *     model is whatever its reference lines happen to be drawn in — a few vertical lines
     *     sent every dimension up the Z axis, off the faces they measure.
     */
    _planeNormal(override?:{ x:number, y:number, z:number }|null):[number, number, number]
    {
        if(override){ return [override.x, override.y, override.z] }
        if(this._planeNormalFixed){ return this._planeNormalFixed }
        if(this._planeNormalCache){ return this._planeNormalCache }

        const shapesOf = (s:any):Array<any> => isKernelShapeCollection(s) ? (s as any).toArray() : [s];
        const measured = this._ancestry(this.targetShape).concat(this.linkedTo ? [this.linkedTo] : []);
        const normal = measured.reduce((found:Vec3|null, s) => found ?? commonPlaneNormal(shapesOf(s)), null)
                        ?? commonPlaneNormal(this._archiyou?.modeler?.all?.()?.toArray?.() ?? []);

        this._planeNormalCache = normal ? [normal.x, normal.y, normal.z] : [0, 0, 1];
        return this._planeNormalCache;
    }

    /** The Shape itself followed by its parents, innermost first */
    _ancestry(shape:any):Array<any>
    {
        return shape ? [shape, ...this._ancestry(shape._parent)] : [];
    }

    /** Unit vector perpendicular to the dimension line, inside `planeNormal`'s plane, or null
     *  when the two are parallel — a dimension running along the view direction, which has no
     *  perpendicular in the drawing at all. */
    _perpendicularInPlane(planeNormal:[number, number, number]):[number, number, number]|null
    {
        const dir:[number, number, number] = [
            this.targetEnd.x - this.targetStart.x,
            this.targetEnd.y - this.targetStart.y,
            this.targetEnd.z - this.targetStart.z,
        ];
        const perp = this._crossComponents(dir, planeNormal);
        const length = this._componentsLength(perp);
        return (length < 1e-9) ? null : this._normalizeComponents(perp);
    }

    /** Flip `components` to point AWAY from the shape this dimension is linked to, so the
     *  line stands outside the thing it measures rather than through it. */
    _awayFromLinked(components:[number, number, number]):[number, number, number]
    {
        const insidePoint = this._linkedCenter();
        const targetMiddle = this._targetMiddleComponents();
        const d1 = this._distanceBetween(this._addComponents(targetMiddle, components), insidePoint);
        const d2 = this._distanceBetween(this._addComponents(targetMiddle, this._scaleComponents(components, -1)), insidePoint);
        return (d1 < d2) ? this._scaleComponents(components, -1) : components;
    }

    _getEffectiveOffsetComponents(planeNormal?:{ x:number, y:number, z:number }|null):[number, number, number]
    {
        if(this._hasCustomOffsetVec && this.offsetVec)
        {
            return [this.offsetVec.x, this.offsetVec.y, this.offsetVec.z];
        }

        this._calculateOffsetVec(true, planeNormal);

        if(!this._offsetComponents)
        {
            return [0, 0, 0];
        }

        return [...this._offsetComponents] as [number, number, number];
    }

    /** The offset for a dimension that LIES IN the drawing plane: straight perpendicular to
     *  itself, pointing outward. Null when it does not lie in that plane (a dimension across a
     *  3D model, which the general path handles) or when it is `ortho`, which offsets along an
     *  axis rather than perpendicular. */
    _getPlanarOffsetComponents(planeNormal?:{ x:number, y:number, z:number }|null):[number, number, number] | null
    {
        if(this.ortho)
        {
            return null;
        }

        const normal = this._planeNormal(planeNormal);
        const targetDir = [
            this.targetEnd.x - this.targetStart.x,
            this.targetEnd.y - this.targetStart.y,
            this.targetEnd.z - this.targetStart.z,
        ] as [number, number, number];

        const length = this._componentsLength(targetDir);
        if(length === 0)
        {
            return null;
        }

        // Out of the drawing plane: this dimension is not a planar one, whatever plane it is
        // in. Measured on the unit direction so the test does not scale with the model.
        const outOfPlane = Math.abs(
            (targetDir[0] * normal[0] + targetDir[1] * normal[1] + targetDir[2] * normal[2]) / length);
        if(outOfPlane > 1e-9)
        {
            return null;
        }

        const perpendicular = this._perpendicularInPlane(normal);
        return perpendicular ? this._awayFromLinked(perpendicular) : null;
    }

    _resolveOffsetComponents(planeNormal?:{ x:number, y:number, z:number }|null):[number, number, number]
    {
        // An offset the author set outranks every rule below it. Checked here rather than only
        // in _getEffectiveOffsetComponents(), which the planar path used to skip straight past:
        // a custom offsetVec was quietly ignored for any dimension lying in the drawing plane,
        // which is most of them.
        if(this._hasCustomOffsetVec && this.offsetVec)
        {
            return [this.offsetVec.x, this.offsetVec.y, this.offsetVec.z];
        }
        return this._getPlanarOffsetComponents(planeNormal) ?? this._getEffectiveOffsetComponents(planeNormal);
    }

    _scaledOffset(components:[number, number, number], distance:number):Vector
    {
        return new this.classes.Vector(
            components[0] * distance,
            components[1] * distance,
            components[2] * distance,
        );
    }

    /** Calculate a offset length */
    _calculateAutoOffsetLength():number
    {
        const l = this.DIMENSION_OFFSET_DEFAULT;
        if(this.offsetLength === undefined || this.offsetLength === null){ this.offsetLength = l; }
        return this.offsetLength;
    }

    /** The start and end point of DimensionLine in original coordinate system  
     *  Where the points are depends on type of dimension line. Normal or othogonal
    */
    /** Centre of the Shape/collection this dimension is linked to, for deciding which side of
     *  the measured edge to offset to. Cached: the centre comes from a bounding box, and on a
     *  collection that is a pass over every Shape in it — this is called for both ends of
     *  every dimension, on every draw. Invalidated by link() and by an explicit offset. */
    _linkedCenter():[number, number, number]
    {
        if(this._linkedCenterCache){ return this._linkedCenterCache }

        // A Shape or collection always has a centre; without one (no link yet) the world
        // origin decides the side, as before. The old `is2D() || is3D()` guard answered the
        // same question, but on a collection both walk every Shape's bounding box.
        const center = (typeof (this.linkedTo as any)?.center === 'function')
                            ? (this.linkedTo as any).center()
                            : new this.classes.Point(0,0,0);

        this._linkedCenterCache = center.toArray() as [number, number, number];
        return this._linkedCenterCache;
    }

    /** Midpoint of the measured edge, as plain components. */
    _targetMiddleComponents():[number, number, number]
    {
        return [
            (this.targetStart.x + this.targetEnd.x) / 2,
            (this.targetStart.y + this.targetEnd.y) / 2,
            (this.targetStart.z + this.targetEnd.z) / 2,
        ];
    }

    /** One end of the dimension LINE — the target point, stepped off by the offset.
     *
     *  @param planeNormal the drawing's plane, when the caller is an exporter that knows it.
     *      See _planeNormal(): without one this falls back to the model's own 2D plane.
     *
     *  There used to be a copy of the planar case inlined here, gated on both ends sharing a
     *  z and on the line being diagonal, computing the same perpendicular in XY that
     *  _getPlanarOffsetComponents() computes below. Two implementations of one rule is one too
     *  many when the rule is about to learn a second plane.
     */
    _calculatePoint(at:'start'|'end', planeNormal?:{ x:number, y:number, z:number }|null):Point
    {   
        if(!this.offsetLength) { this._calculateAutoOffsetLength(); }

        const sourcePoint = (at === 'start') ? this.targetStart : this.targetEnd;
        const offsetComponents = this._resolveOffsetComponents(planeNormal);
        const curPoint = sourcePoint.copy(); // Make sure we use copies!
        const offsetPoint = this._offsetPoint(curPoint, offsetComponents, this.offsetLength);

        // simple offset parallel to dimension line
        if(!this.ortho)
        {
            return offsetPoint;
        }
        else if(this.ortho)
        {
            // Offset from the point that has the biggest coordinate component parallel to offset vector
            const offsetAxis = this._largestAxis(offsetComponents)

            const offsetMainComponent = this._componentAt(offsetComponents, offsetAxis)
            
            const pointsOrdered = [this.targetStart.copy(), this.targetEnd.copy()].sort((a,b) => b[offsetAxis] - a[offsetAxis]); // order DESC
            if( offsetMainComponent < 0 ){ pointsOrdered.reverse(); }
            
            const offsetFromPoint = pointsOrdered[0];
            const offsettedPoint = this._offsetPoint(offsetFromPoint, offsetComponents, this.offsetLength);

            return (offsetFromPoint.equals(curPoint)) 
                        ? offsettedPoint  // curPoint is the point from which to offset
                        : curPoint.setComponent(offsetAxis, offsettedPoint[offsetAxis])
        }
    }

    _offsetPoint(p:Point, components:[number, number, number], distance:number):Point
    {
        return new this.classes.Point(
            p.x + components[0] * distance,
            p.y + components[1] * distance,
            p.z + components[2] * distance,
        );
    }

    _largestAxis(components:[number, number, number]):MainAxis
    {
        const [x, y, z] = components.map(c => Math.abs(c));

        if(x >= y && x >= z) { return 'x'; }
        if(y >= z) { return 'y'; }
        return 'z';
    }

    _componentAt(components:[number, number, number], axis:MainAxis):number
    {
        return (axis === 'x') ? components[0] : (axis === 'y') ? components[1] : components[2];
    }

    
    /** Direction of this dimension in SVG space, in degrees, as `rotate()` measures it
     *  (counter-clockwise from +x in a y-DOWN coordinate system). Drives the arrowheads.
     *
     *  It said "mirror y" but mirrored across the plane with normal [1,0,0], which negates
     *  X — the same direction turned by 180°, so every arrowhead in an exported drawing
     *  pointed the wrong way. Computed here rather than through the kernel Vector classes:
     *  their angleXY() disagree (meshup measures counter-clockwise in (-180,180], brep
     *  clockwise in [0,360)), so the shared code has to do its own trigonometry to behave the
     *  same in both.
     *
     *  It is the direction of the line as it is drawn, not of the points it measures: an ortho
     *  line between two points on a slope is level or plumb, and a drawing on XZ turns it.
     *
     *  @param start the drawn start in SVG space (y down); without it that in the model's plane
     *  @param end the drawn end
     */
    getSVGRotation(start?:Array<number>, end?:Array<number>):number
    {
        const drawn = (at:'start'|'end'):Array<number> =>
        {
            const p = this._calculatePoint(at);
            return [p.x, -p.y]; // SVG's y axis points down
        };
        const [x1, y1] = start ?? drawn('start');
        const [x2, y2] = end ?? drawn('end');
        return Math.atan2(y2! - y1!, x2! - x1!) * 180 / Math.PI;
    }

    //// OPERATIONS ////

    /** Move this dimension line along with the drawing it is linked to */
    translate(dx:number, dy:number=0, dz:number=0):this
    {
        const Point = this.classes.Point;
        this.targetStart = new Point(this.targetStart.x + dx, this.targetStart.y + dy, this.targetStart.z + dz);
        this.targetEnd = new Point(this.targetEnd.x + dx, this.targetEnd.y + dy, this.targetEnd.z + dz);
        this._linkedCenterCache = null;
        return this;
    }

    /** This dimension line as drawn in a projection (isometry, elevation), with its value
     *  frozen: the line keeps measuring the real 3D length, while what it spans on paper is
     *  foreshortened. The drawn line and its offset are mapped through the projection, so a
     *  dimension on a face lies in the plane of that face in the drawing.
     *
     *  @param projection a projection result: a collection answering toScreen() (meshup)
     *  @returns the new dimension line, registered and linked to the projection, or null when
     *      this one cannot be drawn there (it runs along the view direction)
     */
    projected(projection:AnyShapeCollection):DimensionLine|null
    {
        const toScreen = (p:Point):Point|null => (projection as any)?.toScreen?.(p) ?? null;
        const annotator = this._archiyou?.annotator;
        if(!annotator){ return null }

        // Where the line is drawn in 3D, and its feet: the line minus the offset. For a plain
        // dimension the feet are the target points, for an ortho one the line's own ends.
        const offset = this._scaleComponents(this._resolveOffsetComponents(), this.offsetLength ?? 0);
        const lineStart = this._calculatePoint('start');
        const lineEnd = this._calculatePoint('end');
        const footStart = this._offsetPoint(lineStart, offset, -1);
        const footEnd = this._offsetPoint(lineEnd, offset, -1);

        const [start, end, drawnStart] = [footStart, footEnd, lineStart].map(toScreen);
        if(!start || !end || !drawnStart){ return null }
        if(Math.hypot(end.x - start.x, end.y - start.y) < 1e-9){ return null } // seen end-on

        // The offset as drawn. Pointing at the viewer it is gone: then the line finds its own
        const drawnOffset:[number, number, number] = [drawnStart.x - start.x, drawnStart.y - start.y, 0];
        const drawnOffsetLength = this._componentsLength(drawnOffset);
        const offsetVec = (drawnOffsetLength > 1e-9) ? this._normalizeComponents(drawnOffset) : null;

        const dim = annotator.dimensionLine(start, end, {
                        offset: offsetVec ? drawnOffsetLength : this.offsetLength,
                        ...(offsetVec ? { offsetVec } : {}),
                        ...(this.units ? { units: this.units } : {}),
                        showUnits: this.showUnits,
                        roundDecimals: this.roundDecimals,
                        prefix: this.prefix,
                    }) as DimensionLine;
        dim.round = this.round;
        dim.textSize = this.textSize;
        dim._planeNormalFixed = [0, 0, 1]; // a projection is drawn on XY
        dim.setValue(this.value);
        dim.link(projection);
        if(offsetVec){ dim.setOffsetVec(new this.classes.Vector(...offsetVec)) } // link() recalculates it
        return dim;
    }

    /** Set static value  */
    setValue(v:number|string):this
    {
        this.value = (typeof v === 'number') ? v : Number(v);
        this.static = true; // set this flag so we know if we need to update it in update()

        return this;
    }

    setOptions(o:DimensionOptions):this
    {
        this.ortho = o?.ortho ?? false;
        const optionsOffsetVec = (isPointLike(o?.offsetVec)) ? new this.classes.Vector(o.offsetVec) : null; // Transform any PointLikes of user into a Vector
        this._hasCustomOffsetVec = !!optionsOffsetVec;
        this.offsetVec = optionsOffsetVec || this.offsetVec || this._calculateOffsetVec();
        this._offsetComponents = this.offsetVec ? [this.offsetVec.x, this.offsetVec.y, this.offsetVec.z] : this._offsetComponents;
        this.offsetLength = o?.offset // Can also be 0, only if undefined/null we do something
        this.offsetLength = (this.offsetLength === undefined || o?.offset === null) ? this._calculateAutoOffsetLength() : this.offsetLength;

        // Given no unit, a dimension measures in the one the model is built in
        this.units = o?.units || this.units || this._archiyou?.modeler?.units?.() || null;
        this.showUnits = o?.showUnits ?? this.showUnits;
        this.roundDecimals = o?.roundDecimals ?? this.roundDecimals;
        this.prefix = o?.prefix ?? this.prefix;
        // TODO: more: color, linethickness etc.
        return this;
    }

    @validate(PointLikeSchema)
    setOffsetVec(v:PointLike):this
    {
        this._hasCustomOffsetVec = true;
        this.offsetVec = v as Vector; // auto converted
        this._offsetComponents = [this.offsetVec.x, this.offsetVec.y, this.offsetVec.z];
        return this;
    }

    /** Bind a script parameter to this dimension line, making the value text
     *  editable in the viewer overlay. The bound parameter is exported in
     *  toData() so the overlay can route edits back to the param-menu.
     *
     *  @param paramName name of the script parameter ($PARAMS.define(...)) to write to
     *  @param remap optional function mapping the edited dimension value to the
     *      parameter value: `(value, currentParamValue) => newParamValue`.
     *      Without it the typed value is written to the parameter as-is, which is
     *      only right when the parameter is in model units. Use it whenever the
     *      parameter is scaled or derived - a model in mm with a parameter in cm
     *      is `.param('DEPTH', (v) => v/10)`.
     *
     *  @param vars optional values from the script the remap uses, like `{ SCALE }`: plain data
     *      (numbers, text, lists, plain objects), available in the remap by name.
     *
     *  NOTE: the remap function is serialized to source here and re-created in the viewer
     *      (the main thread, where the script scope no longer exists): a variable of the
     *      script around it is not there. Pass the ones it uses in `vars`; any other name that
     *      is not a JavaScript built-in (Math, JSON, …) is an error at bind time.
     */
    @validate(Type.String())
    bindParam(paramName:string, remap?:(value:number, current?:any) => any, vars?:Record<string, any>):this
    {
        this._param = paramName;
        this.interactive = true;
        const detached = (remap === undefined || remap === null)
                                ? null
                                : this._detachRemap(remap, paramName, vars);
        this._paramRemapSrc = detached?.src ?? null;
        this._paramRemapVars = detached?.vars ?? null;
        return this;
    }

    /** alias for bindParam */
    param(paramName:string, remap?:(value:number, current?:any) => any, vars?:Record<string, any>):this
    {
        return this.bindParam(paramName, remap, vars);
    }

    /** Serialize a remap function to source, checking up front that it survives the trip.
     *  The viewer rebuilds the function from this string in the main thread: a closure over
     *  a script variable is a ReferenceError there, thrown on an edit long after the
     *  .param() call that caused it. detachFunction() finds those names in the source, so
     *  this fails while the script runs, where the author can see it. The remap is then run
     *  once, rebuilt as the viewer does, only to warn about one that returns nothing usable. */
    _detachRemap(remap:any, paramName:string, vars?:Record<string, any>):{ src:string, vars:Record<string, any>|null }
    {
        if(typeof remap !== 'function')
        {
            throw new Error(`DimensionLine::param(): remap of param "${paramName}" must be a function, like (v) => v/10. Received: ${typeof remap}`);
        }

        let detached: { src:string, vars:Record<string, any>|null };
        try
        {
            detached = detachFunction(remap, vars, `DimensionLine::param('${paramName}')`,
                names => `.param('${paramName}', remap, { ${names.join(', ')} })`);
        }
        catch(e)
        {
            this._archiyou?.console?.error((e as Error).message);
            throw e;
        }

        try
        {
            // Rebuild in an empty scope with only the passed values - exactly what the viewer does
            const names = Object.keys(detached.vars ?? {});
            const rebuilt = (new Function(...names, `return (${detached.src})`))(...names.map(n => detached.vars![n])) as (v:number, c?:any) => any;
            const probe = (typeof this.value === 'number') ? this.value : 1;
            const out = rebuilt(probe, undefined);

            // A remap may legitimately return a string (a text param), just not nothing
            if(out === undefined || out === null || (typeof out === 'number' && !isFinite(out)))
            {
                this._archiyou?.console?.warn(
                    `DimensionLine::param(): remap of param "${paramName}" returned ${String(out)} for value ${probe}. ` +
                    `Edits with a value the remap cannot map are dropped.`);
            }
        }
        catch(e)
        {
            // The function's own doing on a probe value: not fatal
            this._archiyou?.console?.warn(
                `DimensionLine::param(): remap of param "${paramName}" threw on value ${this.value}: ${(e as Error).message}`);
        }

        return detached;
    }

    /** Generic Shape method (every Annotation class should have this!) */
    toShape(): Curve 
    {
        return this.toEdge();
    }

    /** Make a Line Edge out this DimensionLine */
    toEdge(): Curve
    {
        return this.classes.Curve.Line(this._calculatePoint('start'), this._calculatePoint('end')) as Curve;
    }

    targetEdge(): Curve
    {
        return this.classes.Curve.Line(this.targetStart, this.targetEnd) as Curve;
    }

    //// RELATIONS WITH OTHER DIMENSION LINES ////

    /* Generate an id to compare with other dimension lines */
    sameId(flags:Record<string,boolean>={}):string|null
    {
        /* 
            TODO: DimensionLines that are parallel to each other based on positioning is not taken into account!
                For now we see dimensionlines with same offset and length as same. This is a problem!
        */

        const DEFAULT_FLAGS = {
                compareOffsetAbs : true,
                compareOffsetLength : false ,
                compareValue: true,
                compareWithShape: true,
                compareProjYAxis: true, // y coord of projection of offset Vector from position
            }

        flags = { ...DEFAULT_FLAGS, ...flags }

        let ov = this.offsetVec.copy().round();

        if(flags.compareOffsetAbs) ov = ov.abs();
        
        const l = (flags.compareOffsetLength) ? this.offsetLength : 1;
        const v = (flags.compareValue) ? Math.round((typeof this.value === 'string') ? parseFloat(this.value) : this.value ) : ''; // round to full units by default
        const sId = (flags.compareWithShape) ? (this.linkedTo?.hashcode?.() || this.linkedTo?._hashcode?.() || this.uuid) : '';
        const y = (flags.compareProjYAxis) ? Math.round(this._projYAxis()) : ''

        return `${ov}-${l}-${this.prefix}${v}-${sId}-${y}`;
    }

    isSame(other:DimensionLine, flags:Record<string,boolean>={}):boolean
    {
       if(!DimensionLine.isDimensionLine(other)){ return false; }

       const id1 = this.sameId(flags);
       const id2 = other.sameId(flags);

       return id1 === id2;
    }

    /** To distinguish between Dimension Lines we can calculate the y coord of the offset projected from the position  */
    _projYAxis():number
    {
        const offsetComponents = this._resolveOffsetComponents();
        const absOffset = offsetComponents.map(c => Math.abs(c)) as [number, number, number];
        const offsetAngle = Math.atan2(absOffset[1], absOffset[0]) * 180 / Math.PI;
        const targetMiddle = this.targetMiddle();

        return (Math.round(offsetAngle) === 90)
            ? 0 // exception
            : (Math.round(offsetAngle) === 0)
                ? Math.abs(targetMiddle.y)
                : (Math.round(offsetComponents[0]) === 0)
                    ? 0 
                    : Math.round(Math.abs(targetMiddle.y) - (absOffset[1] * Math.abs(targetMiddle.x) / absOffset[0]))
    }

    //// EXPORT ////

    /** Output to data (to be send from Webworker to main app) */
    toData():DimensionLineData
    {
        const offsetComponents = this._resolveOffsetComponents();

        const d = {
            type: 'dimensionLine',
            targetStart: this.targetStart.toArray(), // raw target start
            targetEnd: this.targetEnd.toArray(), // raw target end
            targetDir: this.targetDir().toArray(),
            start: this._calculatePoint('start').toArray(), // start of real line (i.e. the arrow!)
            end: this._calculatePoint('end').toArray(),
            dir: this.dir().toArray(),
            value: this.value,
            static: this.static,
            units: this.units,
            offsetVec: offsetComponents,
            offsetLength: this.offsetLength,
            offset: [
                offsetComponents[0] * this.offsetLength,
                offsetComponents[1] * this.offsetLength,
                offsetComponents[2] * this.offsetLength,
            ],
            interactive: this.interactive,
            round: this.round,
            roundDecimals: this.roundDecimals,
            param: this._param,
            paramRemapSrc: this._paramRemapSrc,
            paramRemapVars: this._paramRemapVars ? structuredClone(this._paramRemapVars) : null,
            showUnits: this.showUnits,
            prefix: this.prefix,
        } as unknown as DimensionLineData

        return d;
    }

    //// LAYOUT ////

    /** Run `fn` with this line at another offset, and put it back after. Undefined: as it is. */
    _atOffset<T>(offset:number|undefined, fn:() => T):T
    {
        if(offset === undefined){ return fn() }
        const own = this.offsetLength;
        this.offsetLength = offset;
        try { return fn() }
        finally { this.offsetLength = own }
    }

    /** This line as a row of dimensions sees it: where it is at an offset, and which way it
     *  stands off. Where the drawing draws it (see _svgPlaced): in the drawing's plane when it
     *  has a projector, else in the model's; y flipped for the layout. */
    _rowLine(to?:DimensionSVGOptions['projector']):RowLine
    {
        const c = this._resolveOffsetComponents(to?.normal); // first: it settles an offset still unset
        const flat = (p:{ x:number, y:number, z?:number }):XY =>
        {
            const v = to ? to.point(p) : p;
            return { x: v.x, y: -v.y };
        };
        // a direction projects as the difference of two points
        const [o, tip] = [flat({ x: 0, y: 0, z: 0 }), flat({ x: c[0], y: c[1], z: c[2] })];
        return {
            line: (offset?:number) => this._atOffset(offset, () => ({
                start: flat(this._calculatePoint('start', to?.normal)),
                end: flat(this._calculatePoint('end', to?.normal)),
            })),
            direction: { x: tip.x - o.x, y: tip.y - o.y },
            offset: this.offsetLength,
        };
    }

    /** This line's value text on the page, at an offset of its own, for a row laying out values */
    _valueMetrics(unitsPerMm:number, format?:AnnotationFormat, offset?:number):ValueMetrics
    {
        return this._atOffset(offset, () =>
        {
            const m = this._labelMetrics(unitsPerMm, format);
            return { width: m.width, fontSize: m.fontSize, small: m.small,
                     leaderFactor: this._setting('DIMENSION_LEADER_LENGTH_FACTOR') };
        });
    }

    /** This line for the layout of its view: stacked in a row along the drawing, its value laid
     *  out with the others in that row. Only on a page, where rows have a spacing in mm; the
     *  values only in the model's own plane (no projector), where the rows are worked out. */
    override toPlaceable(options?:AnnotationDrawContext):Placeable|null
    {
        const perMm = options?.unitsPerMm;
        if(!perMm){ return null }

        const row = this._rowLine(options?.projector as DimensionSVGOptions['projector']);
        const { start, end } = row.line();
        const fontSize = this._pageFontSize(perMm);
        return {
            id: this.uuid,
            anchor: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
            width: Math.hypot(end.x - start.x, end.y - start.y),
            height: fontSize,
            freedom: {
                kind: 'row', ...row,
                spacingMm: options?.dimSpacingMm ?? 0,
                unitsPerMm: perMm,
                fontSize,
                value: options?.projector ? null : (offset?:number) => this._valueMetrics(perMm, options?.format, offset),
                drawn: (offset?:number, placement?:Placement) =>
                    this._atOffset(offset, () => this._drawnLine({ ...options, placement } as DimensionSVGOptions)),
            },
        };
    }

    /** What it draws, for a layout: its line, the box of its value and where the leader to the
     *  value starts. y down. */
    _drawnLine(options?:DimensionSVGOptions):DrawnLine
    {
        const { lineStartArr, lineEndArr, labelAt, leaderFrom, dimText, fontSize, rotation } = this._svgPlaced(options);
        const xy = (p:Array<number>) => ({ x: p[0]!, y: p[1]! });
        const b = this._valueBounds(labelAt, dimText, fontSize, rotation);
        return {
            line: [xy(lineStartArr), xy(lineEndArr)],
            text: { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY },
            from: leaderFrom ? xy(leaderFrom) : null,
        };
    }

    /** What it draws, for the check of a drawing (layout/check): its value, its line and the
     *  leader to its value */
    override svgParts(options?:DimensionSVGOptions):Drawn
    {
        const d = this._drawnLine(options);
        const { dimText } = this._svgPlaced(options);
        const middle = { x: d.text.x + d.text.width / 2, y: d.text.y + d.text.height / 2 };
        return { id: this.uuid, name: `dimension ${dimText}`, texts: [d.text], lines: [d.line],
                 leaders: d.from ? [[d.from, middle]] : [] };
    }

    /** The same for every dimension drawn on the same spot with the same value: a drawing draws
     *  one of them. Its line's ends, either way round, to a hundredth of its text's height. */
    override drawnKey(options?:DimensionSVGOptions):string
    {
        const { lineStartArr, lineEndArr, dimText, fontSize } = this._svgPlaced(options);
        const grain = fontSize / 100 || 1e-6;
        const end = (p:Array<number>) => `${Math.round(p[0]! / grain)},${Math.round(p[1]! / grain)}`;
        return [end(lineStartArr), end(lineEndArr)].sort().join(' ') + ` ${dimText}`;
    }

    /** The box its value text takes, turned along the line */
    _valueBounds(labelAt:Array<number>, dimText:string, fontSize:number, rotation:number):Bounds
    {
        const { width, height } = svgTextLabelSize(dimText, fontSize, {
            charWidthFactor: this._setting('DIMENSION_TEXT_CHAR_WIDTH_FACTOR'),
            paddingFactor: this._setting('DIMENSION_TEXT_PADDING_FACTOR'),
            heightFactor: this._setting('DIMENSION_TEXT_HEIGHT_FACTOR'),
        });
        return turnedBoxBounds({ x: labelAt[0]!, y: labelAt[1]! }, width, height, this._labelAngle(rotation));
    }

    /** Generate SVG for this dimension line
     *     if 3D the Dimension Line is projected to XY plane
     *     NOTE: we need to transform from Archiyou coordinate system to the SVG one (flip y)
     */
    toSVG(options?:DimensionSVGOptions):string
    {
        const { lineStartArr, lineEndArr, labelAt, leaderFrom, dimText, fontSize, strokeW, arrowScale, rotation } = this._svgPlaced(options);

        return `<g class="dimensionline">
                ${this._makeSvgLinePath(lineStartArr,lineEndArr,strokeW)}
                ${this._makeSvgArrow(lineStartArr, false, strokeW, arrowScale, rotation)}
                ${this._makeSvgArrow(lineEndArr, true, strokeW, arrowScale, rotation)}
                ${leaderFrom ? this._makeSvgLabelLeader(leaderFrom, labelAt, strokeW) : ''}
                ${this._makeSvgTextLabel(labelAt, dimText, fontSize, rotation)}
            </g>
        `
    }

    /** Everything it draws: the line with an arrowhead at either end, and its value, turned
     *  along the line, on the line or at the end of a leader */
    override svgExtent(options?:DimensionSVGOptions):Bounds|null
    {
        const { lineStartArr, lineEndArr, labelAt, leaderFrom, dimText, fontSize, strokeW, arrowScale, rotation } = this._svgPlaced(options);
        const xy = (p:Array<number>) => ({ x: p[0]!, y: p[1]! });
        // the arrow glyph reaches 5 of its units round its tip (svgArrow)
        const line = reachOf([lineStartArr, lineEndArr, ...(leaderFrom ? [leaderFrom] : [])].map(xy),
                             5 * arrowScale + strokeW / 2);
        return unionOf(line, this._valueBounds(labelAt, dimText, fontSize, rotation));
    }

    /** Where its parts go in SVG space, and how big they are on the page */
    _svgPlaced(options?:DimensionSVGOptions)
    {
        /*  Size the line weight, arrowheads and value text for the page.

            `unitsPerMm` — how many model units make one millimeter ON THE PAGE — is the exact
            way: a document view knows the scale it fits its drawing at, so the sizes below
            land at the millimeters set on the Annotator (DIMENSION_TEXT_SIZE_MM and friends)
            whatever the model measures. Callers without a page (a standalone toSVG(), an
            editor preview) pass `drawingSize` instead, which gets the same result for a
            drawing fitted to a ~200mm-wide view: view scale is page/drawing and these are
            drawing/N, so the two cancel. Fixed model units - the 0.5/1/1 this started with -
            are the one thing that cannot work: right for a 200mm part, invisible on a 1.5m
            elevation, where 1-unit text lands at ~0.08mm on paper. */
        const ann = this._archiyou?.annotator;
        const perMm = options?.unitsPerMm;
        const drawing = options?.drawingSize;

        const strokeW = perMm ? (ann?.DIMENSION_LINE_WIDTH_MM ?? DOC_DIMENSION_LINES_LINE_WIDTH) * perMm
                      : drawing ? drawing / 800 : 0.5;
        const fontSize = this._pageFontSize(perMm, drawing);
        // The arrow glyph is drawn 10 units wide (see _makeSvgArrow), so a 5mm arrowhead is
        // half a millimeter of scale per glyph unit.
        const arrowScale = perMm ? ((ann?.DIMENSION_ARROW_SIZE_MM ?? DOC_DIMENSION_LINES_ARROW_SIZE) * perMm) / 10
                      : drawing ? drawing / 667 : 1;

        /*  Into the drawing's plane, then into SVG's. `projector` is given when the drawing is
            taken from somewhere other than XY (an elevation modelled on XZ): a dimension has
            to turn with the geometry it measures, or it lands flat on the floor beside it. It
            also carries that plane's normal, which is what the offset stands off INSIDE — the
            two have to agree, or the line turns into the drawing and then steps out of it. */
        const to = options?.projector;

        const lineStart = this._calculatePoint('start', to?.normal);
        const lineEnd = this._calculatePoint('end', to?.normal);
        const lineMid = lineStart.copy()
                            .move(lineEnd.toVector()
                            .subtract(lineStart)
                            .scale(0.5));

        const flat = (p:any):[number,number,number] =>
        {
            const v = to ? to.point(p) : p;
            return [v.x, -v.y, 0]; // SVG's y axis points down
        };

        const lineStartArr = flat(lineStart);
        const lineEndArr = flat(lineEnd);
        const lineMidArr = flat(lineMid);

        // Convert the raw value (in this.units, the model unit) into the active
        // display system with an auto-picked unit + fractional inches. Always
        // labelled so the value is unambiguous when metric/imperial is toggled.
        const dimText = this._formatValueText(options?.format);

        /*  A dimension shorter than its own value text has nowhere to put it: written at the
            middle it spills over both arrowheads and, with a backing box, hides the very
            distance it measures. So it steps aside — a short leader perpendicular to the
            line, with the value at the end of it, which is what a draughtsman does with a
            run of narrow dimensions. */
        const lineLength = Math.hypot(lineEndArr[0] - lineStartArr[0], lineEndArr[1] - lineStartArr[1]);
        const isSmall = lineLength < fontSize * this._setting('DIMENSION_SMALL_LINE_FACTOR');

        /*  Where the drawing put it, when it laid out a row of short dimensions together (see
            layout/dimensions): the leader then runs from where it was told, the middle of the
            line or the end the value was moved past, to the middle of the value. Without a
            projector only: the drawing worked that out in the model's own plane. Placed y down,
            so flipped back into that plane. */
        const leader = options?.placement?.leader;
        const slid = options?.placement?.at;
        const placed = (leader?.length === 2 && !to)
            ? { from: { x: leader[0]!.x, y: -leader[0]!.y }, at: { x: leader[1]!.x, y: -leader[1]!.y } }
            // moved along its own line, out of the way of something (layout/values): no leader
            : (slid && !to) ? { from: null, at: { x: slid.x, y: -slid.y } }
            : null;
        const labelAt = placed ? flat(placed.at)
            : isSmall ? this._offsetLabelPoint(lineMidArr, lineStartArr, lineEndArr, fontSize) : lineMidArr;
        const leaderFrom = placed ? (placed.from ? flat(placed.from) : null) : isSmall ? lineMidArr : null;

        const rotation = this.getSVGRotation(lineStartArr, lineEndArr);

        return { lineStartArr, lineEndArr, labelAt, leaderFrom, dimText, fontSize, strokeW, arrowScale, rotation };
    }

    /** The height of the value text in drawing units: its millimeters on the page when the scale
     *  is known, or a part of the drawing's size when it is not (see toSVG). */
    _pageFontSize(unitsPerMm?:number, drawingSize?:number):number
    {
        const ann = this._archiyou?.annotator;
        return unitsPerMm ? (ann?.DIMENSION_TEXT_SIZE_MM ?? DOC_DIMENSION_LINES_TEXT_HEIGHT) * unitsPerMm
             : drawingSize ? drawingSize / 80 : 1;
    }

    /** The value text as it is written on a page, its box (along and across the line) and
     *  whether it is too long to sit on the line itself. */
    _labelMetrics(unitsPerMm?:number, format?:AnnotationFormat):{ text:string, fontSize:number, width:number, height:number, small:boolean }
    {
        const fontSize = this._pageFontSize(unitsPerMm);
        const text = this._formatValueText(format);
        const { width, height } = svgTextLabelSize(text, fontSize, {
            charWidthFactor: this._setting('DIMENSION_TEXT_CHAR_WIDTH_FACTOR'),
            paddingFactor: this._setting('DIMENSION_TEXT_PADDING_FACTOR'),
            heightFactor: this._setting('DIMENSION_TEXT_HEIGHT_FACTOR'),
        });
        const start = this._calculatePoint('start');
        const end = this._calculatePoint('end');
        const small = Math.hypot(end.x - start.x, end.y - start.y) < fontSize * this._setting('DIMENSION_SMALL_LINE_FACTOR');
        return { text, fontSize, width, height, small };
    }

    /** x/y of a PointLike, whatever shape it arrives in.
     *
     *  The SVG writers below are fed plain `[x,y,z]` arrays by toSVG() (it flips y on the
     *  array). @validate only VALIDATES — unlike the old @checkInput it does not convert its
     *  arguments — so reading `.x` off one silently produced `x1="undefined"`, i.e. dimension
     *  lines that were emitted but could never be drawn. */
    _svgXY(p:PointLike):{ x:number, y:number }
    {
        return svgXY(p);
    }

    /** Where the value goes when it does not fit on the line: off to the side, on a leader.
     *
     *  Perpendicular to the dimension, on the side the dimension was already offset to — so
     *  it moves further AWAY from the shape being measured, never back over it. */
    _offsetLabelPoint(mid:Array<number>, start:Array<number>, end:Array<number>, fontSize:number):Array<number>
    {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const length = Math.hypot(dx, dy) || 1;

        let px = -dy / length;
        let py = dx / length;

        // SVG's y axis points down, so the offset vector flips with it
        const o = this._offsetComponents ?? [this.offsetVec?.x ?? 0, this.offsetVec?.y ?? 0, 0];
        if(px * (o[0] ?? 0) + py * -(o[1] ?? 0) < 0){ px = -px; py = -py }

        const distance = fontSize * this._setting('DIMENSION_LEADER_LENGTH_FACTOR');
        return [mid[0] + px*distance, mid[1] + py*distance, 0];
    }

    /** The leader from a too-short dimension line out to its value. */
    _makeSvgLabelLeader(from:Array<number>, to:Array<number>, strokeWidth:number=0.5):string
    {
        return svgLeader(from, to, strokeWidth);
    }

    /** Generate a line segment in SVG (with SVG coords) */
    @validate(PointLikeSchema, PointLikeSchema)
    _makeSvgLinePath(start:PointLike, end:PointLike, strokeWidth:number=0.5)
    {  
       return svgLine(start, end, strokeWidth);
    }

    /** Place SVG arrow on position and rotation. Tip of the arrow is pivot */
    // NOTE: Arrow itself is already in SVG space (so y-axis is pointing downwards)
    @validate(PointLikeSchema, Type.Optional(Type.Boolean({ default: false })))
    _makeSvgArrow(at:PointLike, flip?:boolean, strokeWidth:number=0.5, arrowScale:number=1, along:number=this.getSVGRotation())
    {
       // The glyph points along the dimension line; `flip` turns it round for the far end.
       const rotation = (flip) ? along - 90 + 180: along - 90;
       return svgArrow(at, rotation, strokeWidth, arrowScale, flip === true);
    }

    /** An annotation setting, from the Annotator when one is reachable. */
    _setting<K extends keyof typeof LABEL_DEFAULTS>(name:K):typeof LABEL_DEFAULTS[K]
    {
        const value = (this._archiyou?.annotator as any)?.[name];
        return (value === undefined) ? LABEL_DEFAULTS[name] : value;
    }

    /** The label's rotation in SVG space, in degrees.
     *
     *  A dimension reads ALONG the line it measures — that is what makes a drawing legible
     *  when it is full of them. Normalized into [-90,90) so the text is never upside down,
     *  which also makes a vertical dimension read bottom-to-top rather than top-to-bottom,
     *  as ISO drafting has it. */
    _labelAngle(rotation:number=this.getSVGRotation()):number
    {
        let a = rotation;
        while(a >= 90){ a -= 180 }
        while(a < -90){ a += 180 }
        return a;
    }

    @validate(PointLikeSchema, Type.String())
    _makeSvgTextLabel(at:PointLike, text:string, fontSize:number=1, rotation?:number): string
    {
        /*  A backing box, so the value stays readable where the dimension line, the geometry
            or another dimension runs under it. */
        return svgTextLabel(at, text, fontSize, {
            angle: this._labelAngle(rotation),
            cssClass: 'dimension-label',
            background: this._setting('DIMENSION_TEXT_BACKGROUND_COLOR'),
            backgroundOpacity: this._setting('DIMENSION_TEXT_BACKGROUND_OPACITY'),
            charWidthFactor: this._setting('DIMENSION_TEXT_CHAR_WIDTH_FACTOR'),
            paddingFactor: this._setting('DIMENSION_TEXT_PADDING_FACTOR'),
            heightFactor: this._setting('DIMENSION_TEXT_HEIGHT_FACTOR'),
            fontFamily: DOC_DEFAULT_SVG_FONT_FAMILY,
        });
    }

    // NOTE: do very little styling here to be able to easily style with CSS. Only stroke-width is good to set (default is 1, 0.5 sets it apart from Shapes)

    /** Formatted value text — shared by toSVG() and toDXF().
     *  Uses the active unit system (metric/imperial) when available, else falls
     *  back to the rounded raw value with optional unit suffix.
     *
     *  @param format the unit system of what the dimension is drawn in (a document), which
     *      wins over the run's own (modeler.unitSystem()).
     */
    _formatValueText(format?:AnnotationFormat):string
    {
        const v = (typeof this.value === 'string') ? parseFloat(this.value) : this.value;
        const system = format?.unitSystem ?? this._archiyou?.modeler?.unitSystem?.();
        // Only fromShape() fills in the model unit; a line made any other way measures in it all the same
        const src = this.units ?? this._archiyou?.modeler?.units?.();
        if (system && src && (src as string) in MM_PER_UNIT && typeof v === 'number')
        {
            /*  A metric drawing writes bare numbers — the unit is stated once, in the title
                block — so units are off unless the script asks (`dim({ showUnits: true })`).
                Imperial keeps its marks whatever that says: 6'-3" is how the number is
                WRITTEN, not a unit appended to it, and dropping them leaves 6 3. */
            const withUnit = (system === 'imperial') ? true : this.showUnits;

            /*  Auto-picking the "best" unit only makes sense when that unit is PRINTED:
                1200mm reads well as "1.2 m", and as plain "1.2" it means nothing at all on a
                drawing whose every other number is in millimeters. So with the unit hidden
                the value stays in one unit — a document's mm (format.unit), which its title
                block names, else the model's own — and 1200 is written 1200. */
            return this.prefix + formatLength(toMM(v, src), system, {
                withUnit,
                notation: format?.notation,
                unit: withUnit ? undefined : (format?.unit ?? src),
                /*  `roundDecimals` was dead here — this branch runs whenever a unit system is
                    known, which is always, so `dim({ roundDecimals: 2 })` silently did
                    nothing. It applies to the bare model-unit value; with the unit printed the
                    formatter keeps its own decimals for the unit it picked, or "1.2 m" would
                    round to "1 m". */
                metricDecimals: withUnit ? undefined : this.roundDecimals,
            });
        }
        let text = ((this.round) ? roundTo(v, this.roundDecimals) : this.value).toString();
        if (this.showUnits) text += this.units;
        return this.prefix + text;
    }

    /** Write this dimension into a DXF document.
     *
     *  Delegates the DXF encoding (DIMENSION entity + baked *D block) to the DXFDocument,
     *  which also sizes and places the text for the drawing's scale; this method only supplies
     *  the geometry and the value text. See DXFExporter.DXFDocument.addDimension().
     *
     *  `to` maps model coordinates into the drawing's plane (DXFExporter's Projector) — a
     *  dimension on a wall elevation modelled on XZ has to travel to XY with the wall, or it
     *  lands flat on the floor. Without one the points are taken as they are, which is right
     *  for a drawing already on XY.
     */
    toDXF(doc:any /* DXFDocument */, layer:string='dimensions',
        to?:{ point:(p:any) => {x:number, y:number, z:number}, normal?:{x:number, y:number, z:number} }):this
    {
        const flat = (p:any) => { const v = to ? to.point(p) : p; return { x: v.x, y: v.y, z: 0 }; };

        doc.addDimension(
            flat(this.targetStart), // extension origin 1
            flat(this.targetEnd),   // extension origin 2
            flat(this._calculatePoint('start', to?.normal)), // dim-line endpoint 1
            flat(this._calculatePoint('end', to?.normal)),   // dim-line endpoint 2
            this._formatValueText(),
            layer,
        );
        return this;
    }
}
