/** 
 * 
 *  Edge.ts - a trimmed curve that represents a border of a Face
 *  an Edge can be created as:
 *      - Line
 *      - Spline
 *      - BSpline
 *      - Arc
 *      - Ellipse
 *      - Circle 
 */

import { Color } from '@archiyou/meshup'
import { SHAPE_DEFAULT_STYLE } from '@archiyou/meshup'
// import { DxfBlock, point3d } from '@tarikjabiri/dxf'

// types
import type { ThickenDirection, PointLike, Cursor,
        AnyShape, AnyShapeOrCollection,
        LinearShape, LinearShapeTail, PointLikeSequence,
        DimensionOptions } from '.' // see types
// constants
import { EDGE_DEFAULT_START, EDGE_DEFAULT_END, EDGE_DEFAULT_CIRCLE_RADIUS, EDGE_DEFAULT_OFFSET, EDGE_DEFAULT_THICKEN,
    EDGE_DEFAULT_POPULATE_NUM, EDGE_DEFAULT_EXTEND_AMOUNT, EDGE_DEFAULT_EXTEND_DIRECTION, EDGE_DEFAULT_ALIGNTO_FROM,
    EDGE_DEFAULT_ALIGNTO_TO, EDGE_DEFAULT_SEGMENTS_ANGLE, EDGE_DEFAULT_SEGMENTS_ANGLE_SVG, EDGE_DEFAULT_SEGMENTS_SIZE,
    WIRE_LOFTED_SOLID
} from '.'

import { Vector, Point, Shape, Vertex, Wire, Face, Shell, Solid,
    ShapeCollection, VertexCollection } from '.'
import type { DimensionLine } from '../../annotator/AnnotatorDimensionLine'

import { isPointLike } from '.' // typeguards

// utils
import { toRad, roundToTolerance } from '.'
import { isKShape, trsfScale, triples } from './kernel'
import { fromMM } from '../../units/UnitConverter'
// decorators


// this can disable TS errors when subclasses are not initialized yet
type IWire = Wire
type IFace = Face
type IShell = Shell
type IDimensionLine = DimensionLine



// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { sceneAdd, sceneCarry } from '@archiyou/meshup'
import { checkInput, flatSceneUpdate } from './decorators'
import { hostUnits, hostAnnotator } from './host'

export class Edge extends Shape
{
    /*
        Inherited from Shape:
        _k
        _brep
        _obj
        _parent
        _kShape
        _kId
    */

    //// SETTINGS ////
    TO_SVG_DASH_SIZE_DEFAULT = 5
    TO_SVG_LINE_WIDTH_DEFAULT = 0.25; 
    TO_SVG_LINE_COLOR_DEFAULT = 'black'
    TO_SVG_OPACTIY_DEFAULT = 1;

    /** Creates a simple Line Edge, use new Edge().makeCicle etc for others */
    constructor(start?:PointLike, end?:PointLike) // NOTE: decorators cannot be applied to constructors
    {   
        super(); // Shape constructor

        if (start && end)
        {
            this.makeLine(start,end);
        }

        // NOTE: We can always create default Edges with new Edge() and then alter them with makeCircle, makeArc etc
    }

    //// CREATION METHODS ////

    /** Take a kernel edge as this Edge.
     *  NOTE: `round` is kept for older callers: the kernel needs no rounding pass */
    _fromKEdge(kEdge:any, round:boolean=true):this
    {
        if (isKShape(kEdge) && kEdge.shapeType() === 'Edge')
        {
            this._kShape = kEdge;
            this._kId = this._hashcode();

            return this;
        }
        else {
            throw new Error('Edge::_fromKEdge: Could not make an Edge, no valid kernel edge given! Check for nulls, the right shape type or empty Edge!')
        }
    }

    _ocGeom():any
    {
        return this._kShape;
    }

    /** Convert Edge to one Vector */
    toVector():Vector
    {
        return this.center().toVector();
    }

    _toWire():IWire
    {
        return new Wire().fromEdges([this]);
    }

    /** Convert to Wire and add to Scene */
    @sceneAdd
    toWire():IWire
    {
        return this._toWire()
    }

    //// CURSOR ////

    getCursor():Cursor
    {
        return { point: this.end().toPoint(), direction: this.directionAt(this.end()) }
    }

    //// CREATION METHODS ////
    
    @checkInput([ ['PointLike',EDGE_DEFAULT_START], ['PointLike',EDGE_DEFAULT_END ] ], ['Vertex', 'Vertex'])
    makeLine(start:PointLike, end:PointLike):Edge
    {
        start = Point.fromPointLike(start).toVertex() as Vertex; // auto converted
        end = Point.fromPointLike(end).toVertex() as Vertex; // auto converted

        if (start.equals(end))
        {
            throw new Error(`Edge::makeLine: Start and End point are the same! Please provide different start and end points to create a valid Line Edge!`);
        }

        this._fromKEdge(this._k.makeLine(this._xyz(start), this._xyz(end)));
        
        return this;
    }

    
    /** Create a Circle Edge with given radius (default:50) and center (default: [0,0,0]) */
    @checkInput([ [Number, EDGE_DEFAULT_CIRCLE_RADIUS], ['PointLike', [0,0,0]] ], ['auto', 'Point' ])
    makeCircle(radius?:number, center?:PointLike):Edge
    {
        center = center as Point; // auto converted
        this._fromKEdge(this._k.makeCircle(radius, center.toArray(), [0,0,1], 0, 360));
        
        return this;
    }

    /** Make Spline that goes through Vectors provided in list of points (PointLike) */
    @checkInput('PointLikeSequence', 'VertexCollection')
    makeSpline(points:PointLikeSequence, ...args):Edge
    {
        // TODO AFTER REFACTOR - decorators autoconvert
        let vertices = points as VertexCollection; // auto converted

        if (vertices.length < 3)
        {
            console.error('Edge::makeSpline: Please supply at least 3 points to create valid Spline!')
            return null;
        }

        // the cubic spline that goes through every point
        const flatPoints = vertices.toArray().flatMap( v => this._xyz(v as Vertex));
        this._fromKEdge(this._k.makeSpline(flatPoints, false));

        return this;
        
    }

    /** Make Arc line
     *  @param type threepoint or tangent
     */
    @checkInput(['PointLike', 'PointLike', 'PointLike', [String,'threepoint']], ['Point','Point','Point',String])
    makeArc(start:PointLike, mid:PointLike, end:PointLike, type?:string):Edge
    {   
        start = new Point(start).toVertex() as Vertex; // auto converted from PointLike
        mid = new Point(mid).toVertex() as Vertex;
        end = new Point(end).toVertex() as Vertex;

        // check if mid is on the line (start,end) - meaning we don't have an arc but a straight line
        if ( new Edge(start, end).intersects(mid))
        {
            console.warn('Edge::makeArc: created a straight Edge instead!');
            this._fromKEdge(new Edge(start, end)._kShape);
        }
        else 
        { 
            type = (type != "threepoint" && type != "tangent" ) ? 'threepoint' : type; // check inputs

            // threepoint: mid is a point on the arc. tangent: mid is the direction the arc leaves start in
            const through = (type == 'threepoint')
                                ? this._xyz(mid)
                                : this._arcMidFromTangent(this._xyz(start), this._xyz(mid), this._xyz(end));

            this._fromKEdge(this._k.makeArc(this._xyz(start), through, this._xyz(end)));
        }

        return this;
    }

    /** The exact (not rounded) coordinates of a Vertex or Point */
    _xyz(p:Vertex|Point|Vector):Array<number>
    {
        return [p.x, p.y, p.z];
    }

    /** The point halfway the arc that leaves `start` in direction `tangent` and arrives at `end` */
    _arcMidFromTangent(start:Array<number>, tangent:Array<number>, end:Array<number>):Array<number>
    {
        const s = new Vector(start);
        const t = new Vector(tangent).normalized();
        const chord = new Vector(end).subtracted(s);
        // the part of the chord square to the tangent points from start to the centre
        const toCenter = chord.subtracted(t.scaled(chord.dot(t)));

        if(toCenter.length() < this._k.SHAPE_TOLERANCE)
        {
            throw new Error(`Edge::makeArc: The tangent points straight at (or away from) the end point: that is no arc!`);
        }

        const u = toCenter.normalized();
        const radius = chord.dot(chord) / (2 * chord.dot(u));
        const center = s.added(u.scaled(radius));
        const fromCenter = new Vector(end).subtracted(center);
        // angle from start to end around the centre, turning the way the tangent goes
        const sweep = (Math.atan2(fromCenter.dot(t), fromCenter.dot(u.reversed())) + 2*Math.PI) % (2*Math.PI);

        return center
                .added(u.reversed().scaled(radius * Math.cos(sweep/2)))
                .added(t.scaled(radius * Math.sin(sweep/2)))
                .toArray();
    }

    /** Make Bezier curve from given points. One control point for Quadratic. Two for Cubic */
    @checkInput('PointLikeSequence', 'VertexCollection')
    makeBezier(points:PointLikeSequence, ...args):Edge // NOTE: handles (start,controlpoint,end) too
    {
        const bezierPoints = points as VertexCollection;
        const flatPoints = bezierPoints.toArray().flatMap( v => this._xyz(v as Vertex));

        return this._fromKEdge(this._k.makeBezier(flatPoints, []));
    }

    /** Make weighted Bezier Curve by supplying (control)points and weights */
    @checkInput(['PointLikeSequence', 'Array'], ['VertexCollection', 'auto'])
    makeWeightedBezier(points:PointLikeSequence, weights:Array<number>):Edge
    {
        const bezierPoints = points as VertexCollection; // auto converted
        if (weights.length != bezierPoints.length)
        {
            throw new Error(`makeWeightedBezier::Please supply a weight for each control point!`);
        }

        const flatPoints = bezierPoints.toArray().flatMap( v => this._xyz(v as Vertex));

        return this._fromKEdge(this._k.makeBezier(flatPoints, weights));
    }
    
    //// COMPUTED PROPERTIES ////

    /** Get first Vertex of Edge (in the Edge's own direction) */
    start():Vertex
    {
        return this._firstVertex();
    }

    /** Get last Vertex of Edge (in the Edge's own direction) */
    end():Vertex
    {
        return this._lastVertex();
    } 

    _firstVertex():Vertex
    {
        return new Vertex(Array.from(this._kShape.start()) as PointLike);
    }

    _lastVertex():Vertex
    {
        return new Vertex(Array.from(this._kShape.end()) as PointLike);
    }

    /** Get Edge Type: Line, Circle, Arc, Ellipse, BSplineCurve or OtherCurve
     *  IMPORTANT: Because it generates a lot of confusion we make the distinction Circle/Arc here:
     *  an Arc is an open part of a circle
    */
    edgeType():string
    {
        const GEOM_TYPE_TO_EDGE_TYPE = {
            'LINE' : 'Line',
            'CIRCLE' : 'Circle',
            'ELLIPSE' : 'Ellipse',
            'BSPLINE' : 'BSplineCurve',
        }
        
        const edgeType = GEOM_TYPE_TO_EDGE_TYPE[this._kShape.geomType()] || 'OtherCurve';

        return (edgeType === 'Circle' && !this._kShape.closed()) ? 'Arc' : edgeType;
    }

    is2DXY(): boolean 
    {
        return this.start().z <= this._k.SHAPE_TOLERANCE && this.end().z <= this._k.SHAPE_TOLERANCE
    }

    /** TODO: Make this more robust? */
    isCircular():boolean
    {
        return ['Circle', 'Ellipse'].includes(this.edgeType())
    }

    /** Whether the Edge ends where it starts (a full circle), as meshup Curve.isClosed() */
    isClosed():boolean
    {
        return this._kShape?.closed() === true;
    }

    /** Whether the Edge lies in one plane: a line or a circle always does */
    isPlanar():boolean
    {
        return ['Line', 'Circle', 'Arc', 'Ellipse'].includes(this.edgeType()) || this.toWire().planar();
    }

    /** Whether the Edge is a straight line */
    isStraight():boolean
    {
        return this.edgeType() === 'Line';
    }

    /** Get length of Edge */
    length():number 
    {
        if (this.isEmpty())
        { 
            console.error(`Edge::length: Could not get length of empty Edge. Check if the Edge is properly created!`);
            return null 
        };

        return roundToTolerance(this._kShape.length());
    }

    /** Calculate the center of this Edge and return a Point */
    center():Point
    {
        return new Point(Array.from(this._kShape.center()) as PointLike).round(); // also round it to avoid very small numbers
    }

    /** Return middle of Edge */
    middle():Point
    {
        return this.pointAt(0.5);
    }

    /** Calculate the normal of the straight line Edge 
     *  Force that normal always faces flipTo (otherwise the side is determined by direction)
    */
    @checkInput([['PointLike', null]], ['Point'])
    normal(orientTo?:PointLike, ...args):Vector
    {
        if(this.edgeType() != 'Line')
        {
            console.error(`Edge::normal: This method only works for Line Edges: You provided a ${this.edgeType()}!`);
        }
        // NOTE: in 3D the normal of a Edge is underdetermined - We use the one orientated on XY plane
        const d = this.direction();
        const workplaneNormal = (!d.normalized().equals([0,0,1])) ? new Vector(0,0,1) : new Vector(0,1,0);
        let n = workplaneNormal.crossed(d).normalize();

        if(!orientTo)
        {
            return n;
        }
        else {
            // orientate towards given Point
            const v1 = this.center().toVector().added(n).toVertex();
            const v2 = this.center().toVector().subtracted(n).toVertex();
            return v1.distance(orientTo) < v2.distance(orientTo) ? n : n.reverse();
        }
        
    }

    /** Calculate workplane normal if 2D (not a 1D Line) */
    workPlaneNormal():Vector 
    {
        if(this.edgeType() == 'Line')
        {
            console.warn(`Edge::workPlaneNormal: 1D Edge has no clear workplane! Returned null!`);
            return null;
        }

        let mid = new Vector(this.pointAt(0.5))
        let v1 = mid.subtracted(this.start())
        let v2 = new Vector(this.end()).subtracted(mid);

        return v2.crossed(v1).normalize();
    }

    /** Reverse Edge in place */
    reverse():Edge
    {
        this._fromKEdge(this._kShape.reversed());

        return this;
    }

    /** Create a new Edge by reversing current one */
    reversed():Edge
    {
        return (this.copy() as Edge).reverse();
    }

    /** Get direction Vector of Line Edge from start to end */
    direction(normalize:boolean=false):Vector
    {
        if (this.edgeType() != 'Line')
        {
            console.warn(`Edge::direction: Edge is of type "${this.edgeType()}" which does not have one direction! Used directionAt in middle`);
            return this.directionAt(this.middle())
        }

        let directionVec = this.end().toVector().subtracted(this.start().toVector());
        if (normalize){
            directionVec.normalize();
        }

        return directionVec;
    }

    /** Alias for direction. Always returns normalized Vector */
    dir():Vector
    {
        return this.direction(true)
    }

    /** The tangent direction of a straight (Line) Edge, as a normalised Vector.
     *
     *  A Line has one tangent along its whole length, so it needs no point to be asked at.
     *  Any other edge type has a different tangent at every point of it, so there is no single
     *  answer to give: `tangent()` warns and returns null, and `tangentAt(point)` is the method
     *  to use. Mirrors meshup's `Curve.tangent()`.
     *
     *  NOTE: this used to carry `@checkInput('PointLike', 'Point')` while taking no arguments
     *  at all, so every call — on a Line as much as on a Circle — threw an INPUT ERROR for the
     *  missing argument 0. Nothing could have been calling it.
     */
    tangent():Vector|null
    {
        if(this.edgeType() !== 'Line')
        {
            console.warn(`Edge::tangent(): a ${this.edgeType()} Edge has a different tangent at every point of it. Use tangentAt(point) instead.`);
            return null;
        }

        const dir = this.direction();
        if(dir.length() === 0)
        {
            console.warn('Edge::tangent(): this Edge has zero length, so it has no tangent direction.');
            return null;
        }
        return dir.normalize();
    }

    /** Get direction = tangent at certain point on the Edge */
    @checkInput('PointLike', 'Point')
    directionAt(point:PointLike, ...args):Vector
    {
        let at = point as Point; // auto converted
        
        // straight line: direction is always the same
        if(this.edgeType() == 'Line')
        {
            return this.direction();
        }

        // the unit tangent at the place on the Edge nearest the point
        const [, , , tx, ty, tz] = Array.from(this._kShape.curveAt(this.getParamAt(at)));
        
        return this._roundedVector(tx, ty, tz);
    }

    /** A Vector rounded to tolerance, without negative zeros */
    _roundedVector(x:number, y:number, z:number):Vector
    {
        return new Vector(roundToTolerance(x) + 0, roundToTolerance(y) + 0, roundToTolerance(z) + 0);
    }

    /** Get direction Vector at start Vertex */
    directionAtStart():Vector
    {
        return this.directionAt(this.start());
    }

    /** Get direction Vector at end Vertex */
    directionAtEnd():Vector
    {
        return this.directionAt(this.end());
    }

    /** Get direction Vector at percentage of length */
    @checkInput(Number, 'auto')
    directionAtPerc(perc):Vector
    {
        perc = (perc < 0) ? 0 : (perc > 1) ? 1.0 : perc;
        let pointAtPerc = this.pointAt(perc);
        return this.directionAt(pointAtPerc);
    }

    /** Get tangent Vector (=direction) at certain point on the Edge */
    @checkInput('PointLike', 'Point')
    tangentAt(point:PointLike, ...args):Vector
    {
        return this.directionAt(point).normalize();
    }

    /** Close a non-Line Edge to create a Wire **/
    close():IWire
    {
        if(this.edgeType() === 'Line' || this.length() == 0)
        {
            throw new Error(`Edge::close: Cannot close a single Line Edge!`);
        }

        return this._toWire().close();
    }

    /** Thicken Edge to create a Face (private: without adding result to Scene) */
    @checkInput([[Number,EDGE_DEFAULT_THICKEN],['ThickenDirection', 'center'], ['PointLike', null]], ['auto', 'auto', 'Vector'])
    _thickened(amount?:number, direction?:ThickenDirection,  onPlaneNormal?:PointLike):IFace
    {
        // the same for Edges and Wire: forward to the Wire one
        return this._toWire()._thickened(amount, direction, onPlaneNormal);
    }


    @checkInput([[Number,EDGE_DEFAULT_THICKEN],['ThickenDirection', 'center'], ['PointLike', null]], ['auto', 'auto', 'Vector'])
    thicken(amount:number, direction?:ThickenDirection, onPlaneNormal?:PointLike):IFace
    {
        let newShape = this._thickened(amount, direction, onPlaneNormal);
        this.replaceShape(newShape);
        return newShape;
    }

    /** Thicken the Edge along the normal to create a Face */
    @checkInput([[Number,EDGE_DEFAULT_OFFSET],'PointLike', [Boolean, false]], [Number, Vector, Boolean])
    thickenOffsetted(amount?:number, v?:PointLike, flip?:boolean):IFace 
    {
        let vector = v as Vector;
        vector = vector || this.normal();
        vector = (flip) ? vector.reverse() : vector;
        let edgeOffset = (this.copy(false).move(vector.scale(amount)) as Edge);

        return new Face().fromVertices([this.start(), this.end(), edgeOffset.end(), edgeOffset.start()]);
    }

    /** Offset Edge a given amount into normal direction or reversed with '-amount' and return new Edge (private without adding to Scene)
     *  NOTE: param type does nothing but is for consistency     
    */
    @checkInput([ [Number,EDGE_DEFAULT_OFFSET], [String, null],['PointLike', null]], [Number, 'auto','Vector'])
    _offsetted(amount?:number, type?:string, onPlaneNormal?:PointLike):Edge|Wire
    {
        const edgeType = this.edgeType();

        if (edgeType === 'Line')
        {
            // Line offset: sideways in the plane
            const offsetVec = (onPlaneNormal)
                ? (onPlaneNormal as Vector).crossed(this.directionAtStart()).normalize()
                : (this._lineOffsetDirection() ?? this.normalAt(this.start()));
            const newEdge = this._copy().move(offsetVec.scaled(amount)); // not in the scene: offset() takes its geometry

            return newEdge as Edge;
        }

        if (edgeType === 'Circle' || edgeType === 'Arc')
        {
            // the same circle with another radius: a positive amount makes it bigger
            const [cx, cy, cz, , , , radius] = Array.from(this._kShape.circle());
            if (radius + amount <= this._k.SHAPE_TOLERANCE)
            {
                throw new Error('Edge::_offsetted: Offsetting failed. The offset amount is bigger than the radius of the Edge!')
            }

            return new Edge()._fromKEdge(this._kShape.transformed(trsfScale((radius + amount)/radius, [cx, cy, cz])));
        }

        // Any other curve: move points of it sideways in its plane and put a spline through them
        const OFFSET_SAMPLES = 64;
        const normal = this._offsetPlaneNormal(onPlaneNormal as Vector);
        const closed = this._kShape.closed();

        const offsetPoints = Array.from({ length: OFFSET_SAMPLES + 1 }, (_,i) => Array.from(this._kShape.curveAt(i/OFFSET_SAMPLES)))
                                .map( ([px, py, pz, tx, ty, tz]) =>
                                        new Vector(px, py, pz).added(normal.crossed(new Vector(tx, ty, tz)).normalize().scaled(amount)))
                                .filter( (p,i) => !closed || i < OFFSET_SAMPLES ) // a closed curve returns to its first point by itself
                                .flatMap( p => p.toArray());

        try
        {
            return new Edge()._fromKEdge(this._k.makeSpline(offsetPoints, closed));
        }
        catch (e)
        {
            throw new Error(`Edge::_offsetted: Offsetting failed. Check if the offset amount does not lead to self-intersection! (${e?.message ?? e})`)
        }
    }

    /** The side a straight Edge is offset to without a plane given, as on the mesh kernel
     *  (meshup Curve.offset()): in the coordinate plane the line lies in (a constant z names XY,
     *  then y XZ, then x YZ), square to the line, toward the positive side of X (then Y, then
     *  Z). A positive amount then offsets a line the same way whichever way it runs. Null for
     *  a line in no coordinate plane. */
    _lineOffsetDirection():Vector|null
    {
        const [s, e] = [this.start(), this.end()];
        const tol = 1e-6;
        const planeNormal = (Math.abs(s.z - e.z) <= tol) ? new Vector(0,0,1)
                          : (Math.abs(s.y - e.y) <= tol) ? new Vector(0,1,0)
                          : (Math.abs(s.x - e.x) <= tol) ? new Vector(1,0,0)
                          : null;
        if (!planeNormal){ return null; }
        const d = planeNormal.crossed(this.directionAtStart());
        if (!d || d.length() <= tol){ return null; }
        d.normalize();
        const lead = [d.x, d.y, d.z].find(c => Math.abs(c) > 1e-9) ?? 1;
        return (lead < 0) ? d.reversed() : d;
    }

    /** The normal of the plane an Edge is offset in: the given one, or that of the plane the
     *  curve lies in, turned to the positive side of the Z axis (then Y, then X) so the side an
     *  offset goes to is the same as for a Line */
    _offsetPlaneNormal(onPlaneNormal?:Vector):Vector
    {
        if (onPlaneNormal){ return onPlaneNormal.normalized(); }

        const plane = Array.from(this._k.makeWire([this._kShape]).plane()); // [origin, normal, x axis]
        if (plane.length < 6)
        {
            throw new Error(`Edge::_offsetted: Cannot offset a ${this.edgeType()} Edge that is not flat without the normal of the plane to offset in!`);
        }

        const n = new Vector(plane[3], plane[4], plane[5]);
        const leading = n.toArray().slice().reverse().find( c => Math.abs(c) > this._k.SHAPE_TOLERANCE) ?? 1;

        return (leading < 0) ? n.reversed() : n;
    }


    /** Offset Edge a given amount into normal direction or reversed with '-amount' */
    @flatSceneUpdate
    @checkInput([ [Number,EDGE_DEFAULT_OFFSET], [String, null], ['PointLike', null]], [Number, 'auto','Vector'])
    offset(amount?:number, type?:string, onPlaneNormal?:PointLike):Edge|Wire
    {
        let offsetShape = this._offsetted(amount, type, onPlaneNormal); 
        // Open Shapes sometimes become bigger (after -amount): Check and corrent. Not a line
        // that has its side from its plane (see _lineOffsetDirection()): that side is fixed.
        const sideFixed = this.edgeType() === 'Line' && (onPlaneNormal || this._lineOffsetDirection());
        const growth = offsetShape.bbox().area() - this.bbox().area();
        if( !sideFixed && ((amount > 0 && growth < 0) || (amount < 0 && growth > 0)) ){ offsetShape = this._offsetted(-amount, type, onPlaneNormal);}

        if (offsetShape.type === 'Edge')
        {
            this._fromKEdge(offsetShape._kShape); // take the new kernel edge
            return this;
        }
        else {
            // An offset that is not one Edge any more cannot be taken in place 
            console.warn('Edge::offset: A Spline Edge turned into a Wire after offset!')
            this.replaceShape(offsetShape)
            return offsetShape;
        }
        
    }

    /** Get start value of Edge parameter range.
     *  NOTE: the parameter of an Edge is the fraction of its length: 0 at its start, 1 at its end */
    paramStart():number
    {
        return 0;
    }

    /** Get end value of Edge parameter range (see paramStart) */
    paramEnd():number
    {
        return 1;
    }

    /**
     * Generate a Point at specific percentage of this Edge
     *  @param perc: number between 0 and 1
     */
    @checkInput(Number, Number)
    pointAt(perc:number):Point
    {
        if(perc < 0 || perc > 1)
        {
            console.warn(`Edge:pointAt: Please supply a number in range [0.0-1.0]. Reverted to closest value!`);
            perc = (perc < 0) ? 0.0 : 1.0;
        }

        // the kernel walks every curve by its length
        return this.pointAtParam(perc);
    }

    /** Point at a fraction of the length, as meshup's Curve.pointAtPerc() */
    @checkInput(Number, 'auto')
    pointAtPerc(perc:number):Point|null
    {
        return (this.length() === 0) ? null : new Point(this.pointAt(perc));
    }

    /** Point at a length along this linear Shape from its start, as meshup's
     *  Curve.pointAtLength(); null outside of it */
    @checkInput(Number, 'auto')
    pointAtLength(length:number):Point|null
    {
        const total = this.length();
        if (total === 0 || length < -this._k.SHAPE_TOLERANCE || length > total + this._k.SHAPE_TOLERANCE){ return null; }
        return new Point(this.pointAt(Math.min(Math.max(length / total, 0), 1)));
    }

    /** The area a closed Edge (a circle, an ellipse) encloses, as the mesh kernel answers for a
     *  closed Curve; undefined for an open Edge. Kernel-divergences item 10. */
    area():number
    {
        return this._toWire().area();
    }
    
    /** Get Point at specific param value: the fraction of the Edge's length (see paramStart).
     *  A Line or Arc continues along its own curve outside [0,1], any other Edge stops at its ends */
    @checkInput(Number, Number)
    pointAtParam(param:number):Point
    {
        const fraction = this._isExtendable() ? param : Math.min(Math.max(param, 0), 1);
        return new Point(Array.from(this._kShape.pointAt(fraction)) as PointLike).rounded();
    }

    /** Whether the curve of this Edge continues past its ends (a Line or an Arc) */
    _isExtendable():boolean
    {
        return ['Line', 'Arc'].includes(this.edgeType());
    }

    /** Check if Edge has a Vertex that equals the given Vertex */
    @checkInput('PointLike', 'Vertex')
    isVertex(vertex:PointLike, ...args):Vertex
    {
        return ((vertex as Vertex).equals(this.start())) ? this.start() : (((vertex as Vertex).equals(this.end()) ? this.end() : null) );
    }

    /** Calculate the normal for a point on the Edge */
    @checkInput('PointLike', 'Point')
    normalAt(point:PointLike, ...args):Vector
    {   
        let at = point as Point; // auto converted
        
        // straight line: normal is always the same
        if(this.edgeType() == 'Line')
        {
            return this.normal();
        }

        // the unit normal (towards the centre of curvature) at the place on the Edge nearest the point
        const [, , , , , , nx, ny, nz] = Array.from(this._kShape.curveAt(this.getParamAt(at)));

        return this._roundedVector(nx, ny, nz);
    }

    /** Get normal of Edge at percentage of length */
    @checkInput(Number, 'auto')
    normalAtPerc(perc:number):Vector
    {
        perc = (perc < 0) ? 0 : (perc > 1) ? 1.0 : perc;
        let pointAtPerc = this.pointAt(perc);
        return this.normalAt(pointAtPerc);
    }

    /** Calculate the angle between two touching Edges at either ends */
    @checkInput('Edge', 'Edge')
    angleTo(other:Edge):number
    {
        let intersections = this._intersections(other);

        if (intersections.length == 0)
        {
            console.error(`Edge::angleTo: Supplied Edges don't connect!`)
            return null;
        }

        if (intersections.hasType('Edge'))
        {
            // overlapping Edges: angle is zero
            console.warn(`Edge::angleTo: Both Edges overlap!`)
            return 0.0;
        }

        let intersectionVert = intersections.vertices()[0] as Vertex;
        let firstEdgeNormal:Vector = (this.start().equals(intersectionVert)) ? this.normalAt(this.start()) : this.normalAt(this.end());
        let secondEdgeNormal:Vector = (other.start().equals(intersectionVert)) ? other.normalAt(other.start()) : other.normalAt(other.end());
        
        // return the smallest angle
        let a1 = firstEdgeNormal.angle(secondEdgeNormal);
        let a2 = firstEdgeNormal.angle(secondEdgeNormal.reversed());

        return (a1 < a2) ? a1 : a2;

    }

    //// OPERATIONS ON EDGE ////

    /** Kept for older callers: the kernel's edges always carry their 3D curve */
    _buildCurves()
    {
    }

    /** Extend Edge into a given direction (start or end) 
     *  NOTE: Check quality of Edge - there are signs of resulting Edges not being consistent  
    */
    @checkInput([ [Number, EDGE_DEFAULT_EXTEND_AMOUNT], ['LinearShapeTail', EDGE_DEFAULT_EXTEND_DIRECTION]], [Number,'auto'])
    extend(amount?:number, direction?:LinearShapeTail):Edge
    {
        if(!['Line','Arc'].includes(this.edgeType())){ throw new Error(`Edge::extend(): Extend with edge type "${this.edgeType()}" not yet implemented!`)}

        // The curve is continued by a part of its own length: for a Line and an Arc the fraction
        // of the length is linear along the curve
        const extendFraction = amount / this._kShape.length();
        this._fromKEdge((direction === 'start')
                            ? this._kShape.trimmed(-extendFraction, 1)
                            : this._kShape.trimmed(0, 1 + extendFraction));

        return this;
    }

    /** Extend Edge into a certain direction (start or end) and return a copy */
    @checkInput([[Number,EDGE_DEFAULT_POPULATE_NUM],['LinearShapeTail', EDGE_DEFAULT_EXTEND_DIRECTION]], [Number,'auto'])
    _extended(amount?:number, direction?:LinearShapeTail):Edge 
    {
        return (this._copy() as Edge).extend(amount, direction);
    }


    /** Extend Edge to where it first meets another Shape, as meshup's Curve.extendTo(): from
     *  each end (or only the given one) the curve is continued forwards, and the end that
     *  reaches the other Shape soonest is extended up to it. Places behind an end (on the Edge
     *  itself, or past its other end) never count, so an Edge never gets shorter.
     *  @param other
     *  @param direction Extend at start or end. If not given, the end that reaches other first
     */
    @checkInput(['AnyShape', ['LinearShapeTail', null]], ['auto', 'auto'])
    extendTo(other:AnyShape, direction?:LinearShapeTail):this
    {
        if (this.isCircular()){ return this; } // a whole circle or ellipse has no end to extend

        const length = this.length();
        const tolerance = this._k.SHAPE_TOLERANCE / Math.max(length, this._k.SHAPE_TOLERANCE);
        // far enough to cross anything the other Shape spans
        const probeLength = this.bbox().maxSize() + other.bbox().maxSize()
                                + this.start().distance(other) + this.end().distance(other) + length;

        const sides:Array<LinearShapeTail> = (direction) ? [direction] : ['end', 'start'];
        const reaches = sides.map(side =>
        {
            const probe = this._extended(probeLength, side);
            const hits = (probe?._intersections(other)?.toArray?.() ?? []) as Array<AnyShape>;
            // how far past this end (as a fraction of the length) each hit is
            const past = hits
                    .flatMap(h => (h.type === 'Vertex') ? [h as Vertex] : (h.vertices().toArray() as Array<Vertex>))
                    .map(v => this._fractionOnCurve(v.toPoint(), side))
                    .filter(f => f !== null)
                    .map(f => ({ f, beyond: (side === 'end') ? f - 1 : -f }))
                    .filter(r => r.beyond > tolerance)
                    .sort((a, b) => a.beyond - b.beyond);
            return (past.length) ? { side, ...past[0] } : null;
        }).filter(r => r !== null)
          .sort((a, b) => a.beyond - b.beyond);

        if (reaches.length === 0)
        {
            console.warn(`Edge::extendTo: Can't extend to Shape: no end meets it when continued. Returned original`);
            return this;
        }

        const { side, f } = reaches[0];
        this._fromKEdge((side === 'end') ? this._kShape.trimmed(0, f) : this._kShape.trimmed(f, 1));
        return this;
    }

    /** Split this Edge by other lines (Edges, Wires) at the points where they cross it. The
     *  kernel's split does not cut an Edge with an Edge, so the pieces are trimmed from this
     *  Edge between those points. Other cutters (Faces, Solids) go to the kernel. */
    override _splitted(others:AnyShapeOrCollection, excludeOverlapping?:boolean):AnyShapeOrCollection
    {
        const cutters = new ShapeCollection(others).toArray();
        const allLinear = cutters.length > 0 && cutters.every(c => ['Edge','Wire'].includes(c.type));
        if (!allLinear || this._kShape.closed()){ return super._splitted(others, excludeOverlapping); }

        const fractions = cutters
                .flatMap(c => (this._intersections(c)?.toArray?.() ?? []) as Array<AnyShape>)
                .filter(s => s?.type === 'Vertex')
                .map(v => this._kShape.closestOnEdge((v as Vertex).toPoint().toArray())[0] as number)
                .filter(f => f > 1e-9 && f < 1 - 1e-9)
                .sort((a, b) => a - b)
                .filter((f, i, all) => i === 0 || (f - all[i-1]) * this._kShape.length() > this._k.SHAPE_TOLERANCE);

        if (fractions.length === 0){ return super._splitted(others, excludeOverlapping); }

        const bounds = [0, ...fractions, 1];
        const pieces = bounds.slice(1).map((to, i) => new Edge()._fromKEdge(this._kShape.trimmed(bounds[i], to)));
        return new ShapeCollection(pieces).checkSingle();
    }

    /** The fraction of this Edge's length at which a Point is on its curve, where the curve of a
     *  Line or Arc continues past its ends: below 0 before the start, above 1 after the end.
     *  @param direction for an Arc: the end the curve is followed past to get to the Point
     */
    _fractionOnCurve(point:Point, direction:LinearShapeTail='end'):number|null
    {
        const edgeType = this.edgeType();
        const p = new Vector(point.x, point.y, point.z);
        const start = new Vector(Array.from(this._kShape.start()) as PointLike);

        if (edgeType === 'Line')
        {
            const along = new Vector(Array.from(this._kShape.end()) as PointLike).subtracted(start);
            return p.subtracted(start).dot(along) / along.dot(along);
        }

        if (edgeType === 'Arc')
        {
            const [cx, cy, cz, nx, ny, nz, radius] = Array.from(this._kShape.circle());
            const [, , , tx, ty, tz] = Array.from(this._kShape.curveAt(0));
            const center = new Vector(cx, cy, cz);
            const fromCenter = start.subtracted(center);
            const tangent = new Vector(tx, ty, tz);
            // the axis the arc turns around, counter clockwise from its start
            const axis = (fromCenter.crossed(tangent).dot(new Vector(nx, ny, nz)) < 0) ? new Vector(-nx, -ny, -nz) : new Vector(nx, ny, nz);
            const toPoint = p.subtracted(center);
            const angle = (Math.atan2(fromCenter.crossed(toPoint).dot(axis), fromCenter.dot(toPoint)) + 2*Math.PI) % (2*Math.PI);
            const sweep = this._kShape.length() / radius;
            const onArc = angle <= sweep + 1e-9;

            // not on the arc itself: after its end, or (going back a turn) before its start
            return (onArc || direction === 'end') ? angle/sweep : (angle - 2*Math.PI)/sweep;
        }

        // other curves do not continue: the place on the Edge itself
        return this.getParamAt(point);
    }

    @checkInput(['AnyShape', ['LinearShapeTail', null]], ['auto', 'auto'])
    @sceneAdd
    extendedTo(other:AnyShape, direction?:LinearShapeTail):Edge
    {
        return this._copy().extendTo(other,direction);
    }

    /** The whole of a circular Edge: the full circle (or ellipse) */
    _maxCircularShape():Edge|null
    {
        if (!this.isCircular()){ return null; }

        const [cx, cy, cz, nx, ny, nz, radius] = Array.from(this._kShape.circle());

        return (radius === undefined)
                    ? this._copy() as Edge // an ellipse is whole already
                    : new Edge()._fromKEdge(this._k.makeCircle(radius, [cx, cy, cz], [nx, ny, nz], 0, 360));
    }


    /** Loft (forwarded to Wire) */
    @checkInput(['AnyShapeOrCollection', [Boolean, WIRE_LOFTED_SOLID ]], ['ShapeCollection', 'auto'])
    loft(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):IShell|Solid
    {
        let newShape = this._toWire()._lofted(sections,solid)
        this.replaceShape(newShape);
        return newShape;
    }


    /* Move current Edge so it connects to another Edge or Wire with given from,to = start | end  */
    @checkInput(['LinearShape', [String, EDGE_DEFAULT_ALIGNTO_FROM], [String, EDGE_DEFAULT_ALIGNTO_TO]], ['Wire', String, String])
    alignTo(other:LinearShape, from?:LinearShapeTail, to?:LinearShapeTail):this
    {
        // Main method is in Wire, convert single Edge to Wire and use that method
        let w = this._toWire().alignTo(other,from,to);
        return w._toEdge();
    }

    /** Get parameter on Edge for given Point: the fraction [0-1] of the Edge's length at which
     *  the Point is (see paramStart). If not on Edge will pick closest */
    @checkInput('PointLike', 'Point')
    getParamAt(point:PointLike):number|null
    {
        try {
            return this._kShape.closestOnEdge((point as Point).toArray())[0];
        }
        catch (e)
        {
            console.error(`Edge::getParamAt(): Could not find param for Edge of type "${this.edgeType()}". Returned start parameter`);
            return this.paramStart();
        }
    }

    /** Find the point on this Edge where the line from the given point to that point is
     *  perpendicular to the Edge (the foot of the perpendicular).
     *
     *  By default the *nearest* such point is returned. Some points have no perpendicular foot at
     *  all — beyond the end of a Line, or straight out from the corner of a rectangle — and then
     *  the closest point on the Edge is returned instead.
     *
     *  Pass `all = true` to get every perpendicular foot instead (a circle seen from outside has
     *  two, a spline can have many), sorted by distance ascending. That list contains only genuine
     *  perpendicular feet and may be empty.
     *
     *  @param point - the point to drop the perpendicular from
     *  @param all - return every perpendicular foot instead of only the nearest one
     */
    @checkInput([['PointLike',null],[Boolean, false]], ['Point', Boolean])
    perpendicularPointTo(point:PointLike, all?:boolean):Point|Array<Point>|null
    {
        const at = point as Point; // auto converted
        const feet = this._perpendicularFeet(at);

        if(all){ return feet; }
        if(feet.length){ return feet[0]; }

        // Nothing on this Edge is perpendicular to the given point: return the closest point on it
        const param = this.getParamAt(at);
        return (param === null) ? null : this.pointAtParam(this._clampParam(param));
    }

    /** All perpendicular feet from a Point onto this Edge, sorted by distance ascending */
    _perpendicularFeet(at:Point):Array<Point>
    {
        const FOOT_TOLERANCE = 1e-6;

        try {
            const onto = at.toArray();
            const isFoot = (p:Array<number>, tangent:Array<number>) =>
            {
                const connector = new Vector(onto).subtracted(new Vector(p));
                // a point that is on the Edge already is its own foot
                return connector.length() < FOOT_TOLERANCE
                        || Math.abs(connector.normalized().dot(new Vector(tangent))) < FOOT_TOLERANCE;
            }

            // feet along the Edge: [fraction, x, y, z] each
            const feet = Array.from(this._kShape.perpendicularFeet(onto))
                            .reduce( (rows, n, i) =>
                            {
                                if (i % 4 === 0){ rows.push([]) }
                                rows[rows.length-1].push(n);
                                return rows;
                            }, [] as Array<Array<number>>)
                            .map( row => row.slice(1));

            // The ends of an open Edge count when the Edge is perpendicular right there
            const ends = this._kShape.closed() ? [] :
                            [0,1].map( f => Array.from(this._kShape.curveAt(f)))
                                .filter( c => isFoot(c.slice(0,3), c.slice(3,6)))
                                .map( c => c.slice(0,3));

            return [...feet, ...ends]
                    .filter( (p,i,all) => all.findIndex( o => Math.hypot(o[0]-p[0], o[1]-p[1], o[2]-p[2]) < FOOT_TOLERANCE) === i) // each once
                    .map( p => new Point(p as PointLike).rounded())
                    .sort( (a,b) => a.distance(at) - b.distance(at)); // distance ascending
        }
        catch (e)
        {
            console.error(`Edge::perpendicularPointTo(): Could not project onto Edge of type "${this.edgeType()}". Returned no points`);
            return [];
        }
    }

    /** Bring a parameter onto this Edge: into the range [0,1] of the fraction of its length */
    _clampParam(param:number):number
    {
        const [uMin,uMax] = this.getParamMinMax();
        return Math.min(Math.max(param, uMin), uMax);
    }

    /** Generate a Collection of a given number of Vertices equally spaced over this Edge including the start and end of the Edge */
    @checkInput([[Number, EDGE_DEFAULT_POPULATE_NUM]], Number)
    @sceneAdd
    populated(num?:number):VertexCollection
    {
        // NOTE: 4 points means 3 Edges ~ increments - except for circular Edges
        if(this.isCircular()){ num += 1 };
        const lengthIncrement = 1.0/(num-1); // pointAt uses a percentage [0-1.0]
        const vertices = new VertexCollection();
        for (let p = 0; p <= num; p++) // we start and end with start and end Vertex
        {
            let newVertex = this.pointAt(p*lengthIncrement).toVertex(); // directly add to Scene
            if (newVertex)
            {
                vertices.add(newVertex);
            }
        }
        
        return vertices;
    }

    /** Break a curved Edge up into a Wire consisting of Line Edges with given angle between segments */
    @checkInput([[Number,EDGE_DEFAULT_SEGMENTS_ANGLE], [Number, EDGE_DEFAULT_SEGMENTS_SIZE]], [Number, Number])
    segmentize(angle?:number, size?:number):LinearShape // Wire
    {
        const MINIMUM_POINTS = 2;

        if (this.edgeType() == 'Line')
        {
            console.warn('Edge::segments: We can only segmentize a Curve Edge (Arcs, Spline, Circle etc). Not straight Lines! Try populate(num) to!');
            return this;
        }

        // Points within `size` of the curve, and enough of them to turn at most `angle` from one segment to the next
        const byDeflection = this._polylinePoints(size);
        const numByAngle = Math.ceil(this._turnedAngle() / toRad(angle));
        const points = (numByAngle > byDeflection.length - 1)
                            ? triples(this._kShape.pointsAlong(Math.max(numByAngle, MINIMUM_POINTS - 1)))
                            : byDeflection;

        const vertices = points.map( p => new Vertex(p as PointLike));

        if (vertices.length == 0)
        {
            console.error(`Edge:segments: No segments found! Check the size of angle!`);
            return null;
        }
        else {
            return new Wire().fromVertices(vertices);
        }
    }

    /** How far (in radians) the direction of this Edge turns from its start to its end */
    _turnedAngle():number
    {
        const SAMPLES = 64;
        const tangents = Array.from({ length: SAMPLES + 1 }, (_,i) => Array.from(this._kShape.tangentAt(i/SAMPLES)));

        return tangents.slice(1).reduce( (sum, t, i) =>
        {
            const prev = tangents[i];
            const cos = Math.min(Math.max(t[0]*prev[0] + t[1]*prev[1] + t[2]*prev[2], -1), 1);
            return sum + Math.acos(cos);
        }, 0);
    }

    /** Points along this Edge so that the straight segments between them stay within the
     *  given distance (deflection) of the curve */
    _polylinePoints(deflection:number, spacing:'length'|'parameter'='length'):Array<[number,number,number]>
    {
        const MAX_SEGMENTS = 4096;
        const START_SEGMENTS = 16;

        // Lines, circles and arcs: the kernel keeps to the deflection itself
        if (this._kShape.geomType() !== 'BSPLINE')
        {
            return triples(this._kShape.polyline(deflection));
        }

        // Other curves: points evenly along the length (or the curve's parameter), twice as many
        // until the points halfway between are within the deflection of the segments. Evenly by
        // parameter costs a curve evaluation a point; by length a length measure a point, which on
        // a spline through many points takes seconds
        const pointsAt = (n:number) => (spacing === 'parameter') ? this._kShape.pointsAtParams(n) : this._kShape.pointsAlong(n);
        const refine = (segments:number):Array<[number,number,number]> =>
        {
            const fine = triples(pointsAt(segments * 2));
            const deviation = fine.reduce( (max, p, i) =>
            {
                if (i % 2 === 0){ return max; }
                const a = fine[i-1], b = fine[i+1];
                return Math.max(max, Math.hypot((a[0]+b[0])/2 - p[0], (a[1]+b[1])/2 - p[1], (a[2]+b[2])/2 - p[2]));
            }, 0);

            return (deviation <= deflection || segments * 2 >= MAX_SEGMENTS)
                        ? ((deviation <= deflection) ? fine.filter( (p,i) => i % 2 === 0) : fine)
                        : refine(segments * 2);
        }

        return refine(START_SEGMENTS);
    }

    /** Get distributed points on Edge: the segments between them stay within a deflection of the curve.
     *  NOTE: the deflection is the given number of degrees in radians, taken as a distance in model units
     *  Used in toSVG(): to draw the curve, so the points need not be evenly apart by length
    */
    _segmentizeToPoints(angularDeflection:number=10, force2D:boolean=true):Array<Point>
    {
        const deflection = toRad(angularDeflection);

        return this._polylinePoints(deflection, 'parameter')
                    .map( p => new Point(p[0], p[1], (force2D) ? 0 : p[2]));
    }

    //// CONTEXT PREDICATES ////

    /* Get the Shapes where given current Edge and another intersect */
    @checkInput('Edge', 'Edge')
    _intersectionsWithEdge(other:Edge):Vertex|Edge|ShapeCollection
    {
        // if edges are the same instance return itself
        if(this.same(other))
        {
            return this;
        }

        // Parts the Edges run along each other (collinear Lines, Arcs of one circle) first
        const overlaps = this._overlapsWithEdge(other);
        const onOverlap = (p:[number,number,number]) => overlaps.some( o =>
        {
            const closest = o._kShape.closestOnEdge(p);
            return Math.hypot(closest[1]-p[0], closest[2]-p[1], closest[3]-p[2]) < this._k.SHAPE_TOLERANCE;
        });

        // then the points where they cross or touch
        const vertices = triples(this._kShape.edgeIntersections(other._kShape, this._k.SHAPE_TOLERANCE))
                            .filter( p => !onOverlap(p))
                            .filter( (p,i,all) => all.findIndex( o => Math.hypot(o[0]-p[0], o[1]-p[1], o[2]-p[2]) < this._k.SHAPE_TOLERANCE) === i) // each once
                            .map( p => new Point(p as PointLike).rounded()._toVertex());

        const intersectingShapes = new ShapeCollection();
        [...overlaps, ...vertices].forEach( s => intersectingShapes.push(s));

        if (intersectingShapes.length === 0)
        {
            console.warn(`Edge::_intersectionWithEdge: No intersection between the two Edges!`);
        }

        return intersectingShapes.collapse() as any; // avoid TS errors here: collapse can return all kind of Shapes but here only Edge,Vertex or ShapeCollection
    }

    /** The parts of this Edge that run along another Edge, as Edges */
    _overlapsWithEdge(other:Edge):Array<Edge>
    {
        const tolerance = this._k.SHAPE_TOLERANCE;

        // only curves of the same kind can run along each other
        if (this._kShape.geomType() !== other._kShape.geomType()){ return []; }

        // the fraction on an Edge of a point, if the point is on it
        const fractionOn = (edge:Edge, p:ArrayLike<number>):number|null =>
        {
            const closest = edge._kShape.closestOnEdge(Array.from(p));
            return (Math.hypot(closest[1]-p[0], closest[2]-p[1], closest[3]-p[2]) < tolerance) ? closest[0] : null;
        }

        // Where an overlap can start or end: the ends of each Edge that are on the other one
        const ownEnds = [0,1].filter( f => fractionOn(other, this._kShape.pointAt(f)) !== null);
        const otherEnds = [other._kShape.start(), other._kShape.end()]
                                .map( p => fractionOn(this, p))
                                .filter( f => f !== null)
                                // the seam of a closed Edge is both its start and its end
                                .flatMap( f => (this._kShape.closed() && (f < 1e-9 || f > 1 - 1e-9)) ? [0,1] : [f]);

        const fractions = [...ownEnds, ...otherEnds]
                                .sort( (a,b) => a - b)
                                .filter( (f,i,all) => i === 0 || f - all[i-1] > 1e-9);

        // Between two such places the Edges overlap when the point halfway is on the other too
        return fractions.slice(1)
                    .map( (f,i) => [fractions[i], f])
                    .filter( ([from,to]) => (to - from) * this._kShape.length() > tolerance
                                            && fractionOn(other, this._kShape.pointAt((from + to)/2)) !== null)
                    .map( ([from,to]) => new Edge()._fromKEdge(this._kShape.trimmed(from, to)));
    }

    /** Test if an Edge shares a Vertex with another */
    @checkInput('Edge', 'Edge')
    connected(other:Edge)
    {
        // NOTE: this uses tolerance via Vector.equals()
        return ( 
                this.start().equals(other.start())
                || this.end().equals(other.start()) 
                || this.start().equals(other.end()) 
                || this.end().equals(other.end())
        )
        
    }
    
    /** Check if this Edge is parallel to other given entity */
    parallel(other:PointLike|Edge = null, ...args):boolean
    {
        if ( !(other instanceof Edge) && !isPointLike(other) )
        {
            console.warn(`Edge::parallel: Cannot determine being parallel to for given input "{other}". Please supply another Edge or PointLike`);
            return false;
        }

        let edgeDirection = this.direction().normalized();

        if(isPointLike(other))
        {
            let v = new Vector().fromPointLike(other as PointLike).normalized();
            return edgeDirection.equals(v) || edgeDirection.reversed().equals(v);
        }
        else // Edge
        {
            if(this.edgeType() != (other as Edge).edgeType())
            {
                // Edges of different kinds cannot have equal direction
                return false;
            }
            else if ( this.edgeType() == 'Line' && (other as Edge).edgeType() == 'Line')
            {
                return edgeDirection.equals(other.direction()) || edgeDirection.reversed().equals(other.direction()); 
            }
            else {
                // Advanced Edges like arcs can be parallel to: TODO
                console.warn(`Edge::parallel: Parallel advanced Edges **** NOT IMPLEMENTED ****`)
                return false;
            }
        }
        return false;
    }

    //// SHAPE ANNOTATIONS API ////

    @checkInput([['DimensionOptions',null]], ['auto'])
    dimension(options?:DimensionOptions):IDimensionLine|Array<IDimensionLine>
    {
        // For Edges it is always unclear where to offset dimension to
        // For now we set offset away from origin. See Annotator
        if(!options){ options = { units: null }}
        options.units = options?.units || hostUnits(this); // make sure we have units

        // centralized creation in the Annotator (see DimensionLine.fromShape)
        const dimLines = hostAnnotator(this, 'Edge::dimension()')
            .dimensionLine().fromShape(this, options) as IDimensionLine|Array<IDimensionLine>;

        // A CLOSED Edge (circle, ellipse) cannot be one dimension line: fromShape() hands back
        // the several lines that describe it instead. Link them all to the parent Shape; an Edge
        // on its own has none, and fromShape() already linked its lines to the Edge itself.
        if (this._parent)
        {
            (Array.isArray(dimLines) ? dimLines : [dimLines]).forEach(d => (d as any)?.link(this._parent));
        }

        return dimLines
    }

    /** Alias for dimension() */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dim(options?:DimensionOptions):IDimensionLine|Array<IDimensionLine>
    {
        return this.dimension(options);
    }


    //// OUTPUT ////

    /** Minimal raw data of this Edge */
    toData():Array<Array<number>>
    {
        return (this.vertices().toArray() as Array<Vertex>).map(v => (v as Vertex).toData()); // [[x1,y1,z1],[x2,y2,z2],[xN,yN,zN]]
    }

    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        if (!this.isEmpty())
        {
            return `<Edge:${this.edgeType()} start="[${this.start().toArray()}]" end="[${this.end().toArray()}]" ${this.nodeString()}>`;
        }
        else {
            return `Edge:EMPTY<>`;
        }
    }

    /** Export (segmentized) Edge (only X,Y coords) to SVG string 
     *  <path d="M 10 10 L 100 200">
     *  IMPORTANT: official SVG path (without comma!)
     *  code inspired from CadQuery: https://github.com/CadQuery/cadquery/blob/917d918e34690c101a50a233a11026974b87574b/cadquery/occ_impl/exporters/svg.py#L84
    */
    toSVG():string
    {
        let svgPathD = '' // d attribute of SVG Path
        const segmPoints = this._segmentizeToPoints(EDGE_DEFAULT_SEGMENTS_ANGLE_SVG);

        segmPoints.forEach((point,i) =>
        {
            // NOTE: We just omit the z coordinate. TODO: Warn about exporting a non-flat Edge
            if(i == 0) // first point of Edge, move command
            {
                svgPathD += `M ${point.x} ${point.y}`;
            }
            else {
                // all others: lineTo command
                svgPathD += ` L ${point.x} ${point.y}`;
            }
        })
        
        // Based on attributes we assign some classes for later styling
        const svgNodeStr = `<path d="${svgPathD}" ${this._getSvgPathAttributes()} fill="none" class="${this._getSvgClasses()}"/>`; 

        // NOTE: any dimension lines tied to this Edge will be added in the ShapeCollection.toSVG() method
        return svgNodeStr; // return as string for now
    }

    /** get SVG attributes from style properties of Shape */
    _getSvgPathAttributes():string
    {
        /* 
            NOTES ON SVG EXPORT
            - Because of 'vector-effect="non-scaling-stroke"',  units of SVG are the same as model units in Geom._units  (set by Geom.units() and by default mm )
            - so when exporting SVG attributes with units we need to convert mm (default lineWidth unit) to the model units
            - we set all attributes here, either set by user or default. So the renderers have consistent styling to work with
        */

        const modelUnits = hostUnits(this);

        /*  Line styling comes from the meshup Style model: stroke.{color,opacity,width,dash}.

            ONLY EXPLICIT styling is written inline. Anything the author did not set is left to
            the CSS classes below (`line`, `outline`, `dashed`, …), which is exactly what the
            mesh kernel does — it emits bare `<path class="line outline"/>` and lets the
            document stylesheet decide. Baking the kernel defaults in instead meant every brep
            drawing came out in the default colour at a fixed width, so the same document looked
            different depending on which kernel drew it. */
        const STYLE_TO_ATTR = [
            { prop: 'color', attr: 'stroke', transform : (val) => (val) ? new Color(val).toHex() : null },
            { prop: 'dash', attr: 'stroke-dasharray', transform : (val:Array<number>) =>
                (Array.isArray(val) && val.length)
                    ? val.map(d => fromMM(d, modelUnits)).join(' ')
                    : null },
            { prop: 'width', attr: 'stroke-width' , transform : (val) => (val != null) ? fromMM(val, modelUnits) : null },
            { prop: 'opacity', attr: 'stroke-opacity' , transform : (val) => val ?? null },
        ]

        let svgAttrs = {};

        /*  Explicit style only — explicitData(), NOT toData(): the latter fills in the kernel
            defaults, which is what put a colour and width on every line.

            An Edge exported as part of a bigger Shape (a Wire's edges, a Face's outline)
            carries no style of its own — the author styled the PARENT. So the parent's explicit
            style is the base and the Edge's own wins over it. NOTE: `??` cannot be used to pick
            between them; explicitData() returns `{}` when nothing was set, and `{}` is truthy. */
        const own = (this._effectiveStyle().explicitData() ?? {}) as Record<string,any>;
        const inherited = ((this._parent as Shape)?._effectiveStyle?.().explicitData() ?? {}) as Record<string,any>;

        const merged = {
            ...inherited,
            ...own,
            stroke: { ...(inherited.stroke ?? {}), ...(own.stroke ?? {}) },
        } as Record<string,any>;

        /*  Drop anything still at the kernel default. meshup's Style marks a whole sub-object
            explicit when any part of it is set, so `.dashed([4,4])` also reports the default
            colour and width as "explicit" — writing those inline would put the kernel's red on
            a line the author never coloured. */
        const isDefault = (prop:string, val:any) =>
        {
            const def = (SHAPE_DEFAULT_STYLE.stroke as Record<string,any>)?.[prop]
                        ?? (SHAPE_DEFAULT_STYLE as Record<string,any>)?.[prop];
            return JSON.stringify(val) === JSON.stringify(def);
        }

        const style = { ...merged, stroke: { ...merged.stroke } } as Record<string,any>;
        Object.keys(style.stroke).forEach(k => { if(isDefault(k, style.stroke[k])){ delete style.stroke[k] } });
        if(isDefault('color', style.color)){ delete style.color }
        const stroke = (style.stroke ?? {}) as Record<string,any>;

        STYLE_TO_ATTR.forEach( t =>
        {
            const val = stroke[t.prop] ?? ((t.prop === 'color') ? style.color : null) ?? null;
            const svgValue = t.transform(val as any);
            if(svgValue)
            {
                svgAttrs[t.attr] = svgValue
            }
        })
        /*  Emit deliberate styling as an INLINE STYLE, not as presentation attributes.
            The drawing ships a stylesheet (see ShapeCollection.toSVG) and CSS rules beat
            presentation attributes — `stroke="blue"` would lose to `.line{stroke:black}`,
            silently ignoring what the author asked for. An inline style wins. */
        const declarations = Object.entries(svgAttrs)
            .map(([attr, value]) => `${attr}:${value}`)
            .join(';');

        return declarations ? `style="${declarations}"` : '';
    }

    /** Based on attributes or tests add classes to Svg that help us select and style these SVG elements later */
    _getSvgClasses():string
    {
        const ATTRIBUTE_TRUE_TO_CLASS = {
            hidden : 'hidden',
            outline : 'outline',
        }
        
        const CLASSES_AFTER_TESTS = {
            'line' : (edge) => true, // add for basic geom type styling
            'dashed' : (edge) => ((edge._effectiveStyle()?.explicitData()?.stroke?.dash?.length
                                    ?? edge._parent?._effectiveStyle?.().explicitData()?.stroke?.dash?.length
                                    ?? 0) > 0),
        }

        let classes:Array<string> = [];

        // Add style classes based on attributes
        for (const [attr,value] of Object.entries(this.attributes))
        {
            const toClass = ATTRIBUTE_TRUE_TO_CLASS[attr];
            if(toClass && value)
            {
                classes.push(toClass)
            }
        }
        // Add style classes based on tests
        Object.keys(CLASSES_AFTER_TESTS).forEach( className => {
           if ( CLASSES_AFTER_TESTS[className](this))
           {
                classes.push(className);
            }
        })
        return classes.join(' ');
    }

    /** Export Edge to DXF writer instance 
     *  Now only lines are supported
     *  TODO: Introduce arcs and splines
    */
    toDXF(dxf:any/*DxfBlock*/):this
    {
        // TODO AFTER REFACTOR
        console.warn(`Edge::toDXF: Currently only straight Line Edges are supported for DXF export! Check if Edge is straight and if not convert to Wire with segmentize() first!`);
        return this;
        /*
        const segmPoints = this._segmentizeToPoints(EDGE_DEFAULT_SEGMENTS_ANGLE_SVG);

        segmPoints.forEach((point,i,arr) =>
        {
            if(i < arr.length -1 ) // skip last point
            {
                dxf.addLine(
                    point3d(point.x, point.y, 0), 
                    point3d(arr[i+1].x, arr[i+1].y, 0));
            }
        });

        return this; 
        */
    }

    
    //// UTILS ////

    /** The parameter range of this Edge: the fraction of its length, so always [0,1] (see paramStart) */
    getParamMinMax():Array<number>
    {
        return [this.paramStart(), this.paramEnd()];
    }

    //// MESH-KERNEL API PARITY ////

    /** Fill this Edge (a closed circle, say) into a surface — mesh-kernel name. */
    @sceneAdd
    toPolygon():AnyShape
    {
        return (this.toWire() as any).toFace();
    }

    /** An Edge is one atomic segment — returned as a collection of itself, so
     *  `curve.segments()` behaves the same whichever linear Shape you have. */
    @sceneCarry
    segments():ShapeCollection
    {
        return new ShapeCollection(this);
    }

    /** The only segment of this Edge is the Edge itself (any index returns it). */
    segment(_fromIndex?:number, _toIndex?:number):Edge
    {
        return this;
    }

    /** Join another linear Shape onto this Edge, forming a Wire. Mesh-kernel name. */
    @flatSceneUpdate
    @checkInput('LinearShape', 'auto')
    connect(other:LinearShape):IWire
    {
        const joined = Wire._connected(this as any, other);
        this.replaceShape(joined);
        return joined as IWire;
    }

}