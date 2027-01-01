/** 
 * 
 *  Wire.ts - A ordered collection of Edges
 * 
 * 
 */

// constants
import { WIRE_RECT_WIDTH, WIRE_RECT_DEPTH, WIRE_RECT_POSITION, WIRE_POPULATE_NUM, WIRE_COMBINE_RADIUS, WIRE_LOFTED_SOLID, 
    WIRE_SWEEPED_SOLID, WIRE_SWEEPED_AUTOROTATE, WIRE_THICKEN_AMOUNT, WIRE_THICKEN_DIRECTION, WIRE_OFFSET_AMOUNT,
    WIRE_OFFSET_TYPE, WIRE_FILLET_RADIUS, WIRE_CHAMFER_DISTANCE, WIRE_CHAMFER_ANGLE } from '.'

// types
import type { PointLike, Cursor, AnyShape, AnyShapeOrCollection,
        Alignment, LinearShape, PointLikeSequence, 
        PointLikeOrVertexCollection, LinearShapeTail,
        AnyShapeSequence, ThickenDirection, 
        MakeWireInput, ShapeType,
        DimensionOptions } from '.'

// typeguards
import { isCoordArray, isAnyShape } from '.'

import { Vector, Shape, Vertex, Point, Edge, Face, Shell, Solid,
        ShapeCollection, VertexCollection } from '.'
import type { DimensionLine } from '../../annotator/AnnotatorDimensionLine'
import type { KShape } from './kernel'
import { triples, trsfRotation, trsfTranslation } from './kernel'

import { flattenEntitiesToArray, toRad } from '.' // utils

// plain vector maths on the [x,y,z] arrays the kernel takes and gives
type Vec3 = Array<number>
const vAdd = (a:Vec3, b:Vec3):Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vSub = (a:Vec3, b:Vec3):Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vScale = (a:Vec3, s:number):Vec3 => [a[0]*s, a[1]*s, a[2]*s];
const vDot = (a:Vec3, b:Vec3):number => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const vCross = (a:Vec3, b:Vec3):Vec3 => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const vLength = (a:Vec3):number => Math.hypot(a[0], a[1], a[2]);
const vDistance = (a:Vec3, b:Vec3):number => vLength(vSub(a, b));
const vUnit = (a:Vec3):Vec3 => { const l = vLength(a); return (l > 0) ? vScale(a, 1/l) : [0, 0, 0]; };
const vFarthest = (points:Array<Vec3>, measure:(p:Vec3) => number):Vec3 =>
    points.reduce((best, p) => (measure(p) > measure(best)) ? p : best, points[0]);

/** Whether points lie on one straight line (within a tolerance) */
function pointsStraight(points:Array<Vec3>, tolerance:number):boolean
{
    if (points.length < 3){ return true; }
    const origin = points[0];
    const far = vFarthest(points, p => vDistance(p, origin));
    const direction = vUnit(vSub(far, origin));
    return points.every(p => vLength(vCross(vSub(p, origin), direction)) <= tolerance);
}

/** The plane through points (within a tolerance) as its origin and unit normal,
 *  or null when they are not on one plane or do not fix one (all on one line) */
function pointsPlane(points:Array<Vec3>, tolerance:number):{ origin:Vec3, normal:Vec3 }|null
{
    if (points.length < 3 || pointsStraight(points, tolerance)){ return null; }
    const origin = points[0];
    const direction = vUnit(vSub(vFarthest(points, p => vDistance(p, origin)), origin));
    const offLine = vFarthest(points, p => vLength(vCross(vSub(p, origin), direction)));
    const normal = vUnit(vCross(direction, vSub(offLine, origin)));
    return points.every(p => Math.abs(vDot(vSub(p, origin), normal)) <= tolerance) ? { origin, normal } : null;
}


// this can disable TS errors when subclasses are not initialized yet
type IFace = Face
type IShell = Shell
type ISolid = Solid


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { sceneAdd, sceneCarry } from '@archiyou/meshup'
import { checkInput, protectKernel, flatSceneUpdate } from './decorators'
import { hostAnnotator } from './host'

export class Wire extends Shape
{   
    /* 
        Inherited from Shape:
            + _k
            + _kShape
            + _kId
    */

    constructor(entities?:MakeWireInput, ...args)
    {   
        super(); // Shape constructor

        if (entities)
        {
            let selectedEntities = (Array.isArray(entities) && !isCoordArray(entities)) ? (entities as Array<any>).concat(args) as Array<any>: [entities, ...args];
            this.fromAll(selectedEntities);
        }
        else {
            // NOTE: empty Wire is allowed: but warn
            // console.warn(`Wire:Wire(): Created an empty Wire. Check if you initialize geometry before working with it!`)
        }
    }

    /** Copy a other Wire instance 
     *  NOTE: Is this still needed, as we have a copy method?
    */
    _fromWire(w:Wire):Wire
    {
        if (w && Shape.isShape(w) && w.type === 'Wire' && !w.isEmpty())
        {
            this._kShape = w._kShape; // kernel shapes are immutable: sharing one is safe
        }
        return this;
    }

    /** Take a kernel wire (a kernel edge becomes a Wire of that one Edge)
     *  NOTE: fix and round are kept for the callers: the kernel needs neither pass */
    _fromKWire(kWire:any, fix:boolean=true, round:boolean=true):Wire
    {
        const kType = kWire?.shapeType?.();
        if(kType === 'Wire' || kType === 'Edge')
        {
            // First clear previous if any
            this._clearKShape();

            this._kShape = (kType === 'Edge') ? this._k.makeWire([kWire]) : kWire;
            this._kId = this._hashcode();

            return this;
        }
        else {
            throw new Error(`Wire::_fromKWire: Could not make a valid Wire. Check if not null and a kernel wire!`)
        }
    }

    /** Try to convert something into a Wire */
    @checkInput('MakeWireInput', 'auto')
    fromAll(o:MakeWireInput):Wire
    {
        /* Reasonable inputs for a Wire:
            - Single Shapes that can be turned into Wire
            - Line Wire from Points: A sequence of points in PointSequence(s) - VertexCollection 
            - Detailed Wire: 
                - one or more Edges or Wires (LinearShapes) that are connected. PointLikes can create Line Edges
        */

        if (o)
        {
            this._addEntities(o);
        }
        
        return this;
    }

    /** Class method */
    static fromAll(o:any):Wire
    {
        return new Wire().fromAll(o);
    }
 
    /** Sequentually build a Wire */
    @checkInput('MakeWireInput', 'auto')
    _addEntities(entities:MakeWireInput)
    {   
        const entitiesArray = flattenEntitiesToArray(entities);
        const collection = new ShapeCollection(entitiesArray);
        this._fromShapeCollection(collection);

        return this;
        
    }

    /** Process Shapes sequentially and combine them into a Wire */
    @checkInput('ShapeCollection', 'ShapeCollection')
    _fromShapeCollection(shapes:ShapeCollection):Wire
    {

        let appropriateShapes = shapes.getShapesByTypes(['Vertex','Edge','Wire']);
        
        let newWireEdges = new ShapeCollection();
        let startVertex = null;
        let lastVertex = null;

        appropriateShapes.forEach( shape => 
        {
            lastVertex = (newWireEdges.length > 0) ? (newWireEdges.last() as LinearShape).end() : startVertex;            
            
            switch (shape.type)
            {
                case 'Vertex':
                    let vertex = shape as Vertex;

                    if (!lastVertex) // set startVertex by first Vertex being handled
                    {
                        startVertex = vertex;
                    }
                    else if(!vertex.equals(lastVertex))
                    {
                        newWireEdges.push(new Edge(lastVertex, vertex));
                    }
                    else {
                        console.warn(`Wire::_fromShapeCollection: Skipped same Vertex`);
                        console.warn(vertex);
                    }
                    break;

                case 'Edge' :
                    let edge = shape as Edge;
                    if(lastVertex != null && !edge.start().equals(lastVertex))
                    {
                        console.warn(`Wire:_fromShapeCollection: Given Edge ${edge} does not line up. Connected with Line Edge!`);
                        newWireEdges.push( new Edge(lastVertex, edge.start()));
                    }
                    newWireEdges.push(shape);
                    break;

                case 'Wire':
                    let wire = shape as Wire;
                    if(lastVertex != null && !wire.start().equals(lastVertex))
                    {
                        console.warn(`Wire:_fromShapeCollection: Given Wire ${wire} start Vertex does not line up. Connected with Line Edge!`);
                        newWireEdges.push( new Edge(lastVertex, wire.start()));
                    }
                    newWireEdges.concat(wire.edges());
                    break;
            }
        })

        this.fromEdges(newWireEdges)

        return this;
    }

    //// CURSOR ////

    getCursor():Cursor
    {
        return { point: this.end().toPoint(), direction: this.directionAtEnd() }
    }

    //// PUBLIC CREATION METHODS ////

    @checkInput('AnyShapeSequence', 'ShapeCollection')
    fromEdges(edges:AnyShapeSequence, ...args):Wire
    {
        /** Attempt to create a Wire from connecting Edges: the kernel puts them in an order
         *  that joins them (and turns the ones that run the other way) */

        let edgesCollection = edges as ShapeCollection; // auto converted

        let checkedEdgesCollection = edgesCollection.getShapesByType('Edge'); // filter out all non-Edge Shapes

        if (checkedEdgesCollection.length === 0)
        {
            console.warn(`Wire.fromEdges: No Edges given: the Wire stays as it is!`);
            return this;
        }

        const kWires = this._chainKEdges(checkedEdgesCollection.toArray().map(e => e._kShape));

        if (kWires.length !== 1)
        {
            console.warn(`Wire.fromEdges::ERROR: Failed to build Wire from ${checkedEdgesCollection.length} Edges: they form ${kWires.length} separate chains. Trying to connect lose Edges`)
            const combinedWire = this.combineEdges(checkedEdgesCollection);
            // NOTE: this Wire takes the combined one too, so a Wire made by its constructor is not left empty
            return (combinedWire?._kShape) ? this._fromKWire(combinedWire._kShape) : this;
        }
        else {
            this._fromKWire(kWires[0], true);

            // Close the Wire if the first and last Edges connect
            if (this._hasClosingEdges())
            {
                this.close();
            }

            return this;
        }

    }

    /** The kernel wires that kernel edges chain into end to end (within the Shape tolerance), the one with the most edges first */
    _chainKEdges(kEdges:Array<KShape>):Array<KShape>
    {
        const usable = kEdges.filter(k => k);
        if (usable.length === 0){ return []; }
        return this._k.chainEdges(usable, this._k.SHAPE_TOLERANCE)
                    .map(kWire => ({ kWire, numEdges: kWire.subShapes('Edge').length }))
                    .sort((a, b) => b.numEdges - a.numEdges)
                    .map(c => c.kWire);
    }

    /** Create Wire with Line Edges from Vertices **/
    @checkInput('PointLikeSequence', 'VertexCollection')
    fromVertices(vertices: PointLikeSequence, ...args):Wire
    {
        let vertexCollection = vertices as VertexCollection; // auto converted
        
        let edges = [];
        vertexCollection.forEach((curVert,i) => 
        {
                if (i < vertexCollection.length - 1)
                {
                    let nextVert:Vertex = vertices[i+1];
                    edges.push( new Edge().makeLine( curVert as Vertex, nextVert as Vertex));
                }
        });

        this.fromEdges(edges);
    
        return this;
    }

    /** Create Wire from Points (Vertices or an Array or coords) */
    @checkInput('PointLikeSequence', 'VertexCollection')
    fromPoints(points: PointLikeSequence)
    {
        return this.fromVertices(points as VertexCollection); 
    }

    /** Create flat Rectangular Wire */
    @checkInput([[Number, WIRE_RECT_WIDTH], [Number, WIRE_RECT_DEPTH], ['PointLike', WIRE_RECT_POSITION] ], ['auto','auto', 'Vector'])
    makeRect(width?:number, depth?:number, position?:PointLike):Wire
    {
        let positionVec = position as Vector; 
        let rectFace = new Face().makePlane(width, depth, positionVec);
        let wire = rectFace.wires()[0];
        this._fromWire(wire); // this Wire takes the kernel wire of the rectangle
        
        return this;
    }

    /** Create a (righthand or lefthand) Helix with a radius, height and angle. Advanced coneSemiAngle (angle at top) for making a changing Helix radius (- for smaller to top) */
    // Taken from CadQuery: https://github.com/CadQuery/cadquery/blob/3032e0f8fe4856b037313def4b0bf431cae87708/cadquery/occ_impl/shapes.py
    // But simplified API
    @checkInput([[Number,50],[Number,100],[Number,360],['PointLike',[0,0,0]],['PointLike',[0,0,1]],[Boolean, false],[Number, null]], ['auto','auto','auto','Point','Vector', 'auto', 'auto'])
    makeHelix(radius?:number, height?:number, angle?:number, pivot?:PointLike, direction?:PointLike, lefthand?:boolean, coneSemiAngle?:number)
    {
        // bounds [-90,90] - 90 or 0 is straight cylindrical helix
        coneSemiAngle = (coneSemiAngle < -90) ? -90 : (coneSemiAngle > 90) ? 90 : coneSemiAngle;

        // On a cylinder, or tapering on a cone. The semi-angle is half of the angle in the top of the cone:
        // the radius grows along the direction when it is positive.
        // On a cone the height is measured along its slope
        const onCylinder = !coneSemiAngle || Math.abs(coneSemiAngle) == 90;
        const KERNEL_CYLINDER_ANGLE = 360; // what the kernel takes for 'no cone'

        const pitch = height/(angle/360); // the height of one full turn

        const kWire = this._k.makeHelix(
                            pitch,
                            height,
                            radius,
                            (pivot as Point).toArray(),
                            (direction as Vector).toArray(),
                            (onCylinder) ? KERNEL_CYLINDER_ANGLE : coneSemiAngle,
                            lefthand === true);

        return this._fromKWire(kWire);
    }

    /** Make 2D Spiral */
    // Approach from FreeCad: https://github.com/FreeCAD/FreeCAD/blob/48aafc3f8b36ded8dc80fbf83ec608898ed16d4a/src/Mod/Part/App/TopoShape.cpp
    // With slightly different API
    @checkInput([[Number,100],[Number,50],[Number,360],[Boolean, false]], ['auto','auto','auto'])
    makeSpiral(firstRadius:number, secondRadius:number, angle:number, lefthand?:boolean)
    {
        /* The spiral lies in the XY plane around the origin. It starts at [firstRadius,0,0] and its radius
            changes evenly with the angle to secondRadius: counter clockwise, or clockwise when lefthand.
            The kernel has no spiral curve: it is a spline through points of the exact spiral,
            close enough together to stay well within the Shape tolerance
        */
        const POINTS_PER_TURN = 128;
        const MIN_POINTS = 8;

        // some input tests
        if(angle < 0)
        {
            console.warn(`Wire::makeSpiral: Please use a positive angle. If you want to reverse direction use [lefthand=] true' as 4th argument!`);
            angle = 360;
        }

        const numPeriods = angle/360;
        const turnDirection = (lefthand) ? -1 : 1;
        const numPoints = Math.max(MIN_POINTS, Math.ceil(numPeriods * POINTS_PER_TURN));

        const spiralCoords = Array.from({ length: numPoints + 1 }, (_, i) =>
        {
            const along = i/numPoints; // 0 at the start, 1 at the end
            const radius = firstRadius + (secondRadius - firstRadius) * along;
            const turned = turnDirection * 2.0 * Math.PI * numPeriods * along;
            return [radius * Math.cos(turned), radius * Math.sin(turned), 0];
        }).flat();

        const kEdge = this._k.makeSpline(spiralCoords, false);
        return this._fromKWire(this._k.makeWire([kEdge]));
    }

    //// TRANSFORMATIONS ////

    /** Return the first Edge (private)) */
    _toEdge()
    {
        if (this.edges().length > 0)
        {
            return this.edges()[0];
        }
        else {
            console.warn(`Wire::toEdge: Could not get Edge: Wires has no edges!`);
            return null;
        }
    }

    /** Return the first Edge (comes in handy when using Wire methods on single Edge Wire) */
    @sceneAdd
    toEdge()
    {
        return this._toEdge();
    }

    /** For consistency */
    _toWire()
    {
        return this;
    }

    /** For consistency */
    toWire()
    {
        return this;
    }

    /** Union of two closed planar outlines is the outline of the union of the regions they
     *  bound, as meshup's Curve.union() answers. Anything else unions as Shapes do. */
    override _unioned(other:AnyShapeOrCollection):AnyShapeOrCollection|null
    {
        const thisRegion = this._asRegion();
        const otherRegion = (isAnyShape(other)) ? (other as any as Shape)._asRegion() : null;
        if (!thisRegion || !otherRegion){ return super._unioned(other); }

        const fused = thisRegion._unioned(otherRegion);
        const faces = (new ShapeCollection(fused).toArray() as Array<AnyShape>).filter(s => s.type === 'Face') as Array<Face>;
        // Faces that only share an Edge can stay apart after the fuse (it splits them where they
        // meet, but does not merge them): _regionsOfFaces() takes those together again
        const regions = (faces.length) ? Wire._regionsOfFaces(faces) : [];
        if (regions.length === 0){ return super._unioned(other); }
        return (regions.length === 1) ? regions[0].outline : new ShapeCollection(regions.map(r => r.outline));
    }

    /** Whether two Edges are the same one, as Faces next to each other each hold it */
    static _sameEdge(a:Edge, b:Edge):boolean
    {
        const tolerance = a._k.SHAPE_TOLERANCE;
        return a.center().distance(b.center()) <= tolerance && Math.abs(a.length() - b.length()) <= tolerance;
    }

    /** Planar Faces as the regions they make: Faces that share an Edge (or a stretch of one) are
     *  one region. Each comes with its outline and its area, largest first. A group of Faces
     *  whose outline does not close comes as the outlines of its Faces. */
    static _regionsOfFaces(faces:Array<Face>):Array<{ outline:Wire, area:number }>
    {
        const pieces = Wire._edgePiecesOfFaces(faces);
        const shares = (i:number, j:number) => pieces.some(p => p.face === i
                            && pieces.some(o => o.face === j && Wire._sameEdge(p.edge, o.edge)));

        // every Face joins the groups it shares an Edge with into one
        const groups = faces.reduce((acc, face, i) =>
        {
            const touching = acc.filter(g => g.some(j => shares(i, j)));
            const rest = acc.filter(g => !touching.includes(g));
            return [...rest, [...touching.flat(), i]];
        }, [] as Array<Array<number>>);

        return groups
                .flatMap(g =>
                {
                    const outline = (g.length === 1) ? faces[g[0]].outerWire()
                                        : Wire._outlineOfPieces(pieces.filter(p => g.includes(p.face)).map(p => p.edge));
                    return (outline)
                        ? [{ outline, area: g.reduce((sum, i) => sum + faces[i].area(), 0) }]
                        : g.map(i => ({ outline: faces[i].outerWire(), area: faces[i].area() }));
                })
                .sort((a, b) => b.area - a.area);
    }

    /** The Edges of the outlines of Faces, each split where a corner of any of them lies on it:
     *  so two Faces that share only a stretch of an Edge hold that stretch as the same piece */
    static _edgePiecesOfFaces(faces:Array<Face>):Array<{ face:number, edge:Edge }>
    {
        const edges = faces.flatMap((f, face) => (f.outerWire().edges().toArray() as Array<Edge>).map(edge => ({ face, edge })));
        const corners = edges.flatMap(e => [e.edge.start(), e.edge.end()]).map(p => p.toArray());

        return edges.flatMap(({ face, edge }) =>
        {
            const tolerance = edge._k.SHAPE_TOLERANCE;
            const length = edge.length();
            // closestOnEdge() gives [fraction, x, y, z] of the point on the Edge nearest a corner
            const fractions = corners
                    .map(c => ({ c, on: edge._kShape.closestOnEdge(c) }))
                    .filter(({ c, on }) => Math.hypot(on[1]-c[0], on[2]-c[1], on[3]-c[2]) <= tolerance)
                    .map(({ on }) => on[0] as number)
                    .filter(f => f * length > tolerance && (1 - f) * length > tolerance)
                    .sort((a, b) => a - b)
                    .filter((f, i, all) => i === 0 || (f - all[i-1]) * length > tolerance);
            const bounds = [0, ...fractions, 1];
            return (fractions.length === 0)
                    ? [{ face, edge }]
                    : bounds.slice(1).map((to, i) => ({ face, edge: new Edge()._fromKEdge(edge._kShape.trimmed(bounds[i], to)) }));
        });
    }

    /** The outline of pieces of Edges (see _edgePiecesOfFaces): the pieces that no other one
     *  is the same as, joined into one closed Wire. Null when they do not form one. */
    static _outlineOfPieces(edges:Array<Edge>):Wire|null
    {
        const free = edges.filter((e, i) => !edges.some((o, j) => j !== i && Wire._sameEdge(e, o)));
        if (free.length === 0 || free.length === edges.length){ return null; }

        const kWires = new Wire()._chainKEdges(free.map(e => e._kShape));
        if (kWires.length !== 1){ return null; }
        const wire = new Wire()._fromKWire(kWires[0], true);
        return (wire.closed()) ? wire : null;
    }

    /** Try to convert Wire to Face (private) */
    _toFace()
    {
        return new Face().fromWire(this.close()) as Face;
    }

    /** Try to convert Wire to Face */
    @sceneAdd
    toFace():IFace
    {
        return this._toFace();
    }

    //// CALCULATED PROPERTIES ////

    /** Points that span this Wire: its Vertices and points along its curved Edges */
    _spanPoints():Array<Array<number>>
    {
        const SAMPLE_DEFLECTION_OF_LENGTH = 1e-3;
        const deflection = Math.max(this._k.SHAPE_TOLERANCE, this._kShape.length() * SAMPLE_DEFLECTION_OF_LENGTH);
        return triples(this._kShape.polyline(deflection));
    }

    /** The plane this Wire lies on, as its origin and unit normal.
     *  Null when the Wire is not planar, and when it is straight (it then lies on any plane through it) */
    _plane():{ origin:Array<number>, normal:Array<number> }|null
    {
        if (!this._kShape){ return null; }

        let kPlane:ArrayLike<number> = [];
        try
        {
            kPlane = this._kShape.plane(); // origin, normal, x direction: empty when not planar
        }
        catch(e)
        {
            kPlane = [];
        }

        if (kPlane.length >= 6)
        {
            return { origin: [kPlane[0], kPlane[1], kPlane[2]], normal: vUnit([kPlane[3], kPlane[4], kPlane[5]]) };
        }
        // The kernel judges with its own (much smaller) tolerance: test again with the Shape tolerance
        return pointsPlane(this._spanPoints(), this._k.SHAPE_TOLERANCE);
    }

    /** Check if Wire is coplanar */
    planar():boolean
    {
        // we can say one edge Wire is also planar
        if(this.edges().length == 1)
        {
            return true;
        }

        // NOTE: a straight Wire of more Edges counts as planar too, like the one Edge Wire
        return this._plane() !== null || pointsStraight(this._spanPoints(), this._k.SHAPE_TOLERANCE);
    }


    /** Get subtype of Wire, used for selecting */
    wireType():string
    {
        if (this.planar() && !this.closed()){ return 'Planar' } // NOTE: for simplicity and consistency: output as Planar
        else if (!this.planar() && this.closed()){ return 'Closed'}
        else if (this.planar() && this.closed()){ return this._isRect() ? 'Rect' : 'PlanarClosed' }

        return 'OtherWire'; // the default
    }

    /** A closed Wire of four straight Edges, each at a right angle to the next: what rect()
     *  makes. The mesh kernel calls such a Curve 'Rect' too */
    _isRect():boolean
    {
        const edges = this.edges().toArray() as Array<Edge>;
        if (edges.length !== 4 || !edges.every(e => e.edgeType() === 'Line')){ return false }
        const directions = edges.map(e => e.direction(true));
        return directions.every((d, i) => Math.abs(d.dot(directions[(i + 1) % 4])) < 1e-6);
    }

    /** Check if a Wire is closed */
    closed():boolean
    {
        return (this._kShape) ? this._kShape.closed() === true : false;
    }

    /** The mesh kernel's name for closed() (meshup Curve.isClosed()) */
    isClosed():boolean
    {
        return this.closed();
    }

    /** The mesh kernel's name for planar() (meshup Curve.isPlanar()) */
    isPlanar():boolean
    {
        return this.planar();
    }

    /** Whether the Wire is one straight line: only line Edges, all along the same direction */
    isStraight(tolerance:number = 1e-6):boolean
    {
        const edges = this.edges().toArray() as Array<Edge>;
        if (!edges.length || !edges.every(e => e.edgeType() === 'Line')){ return false }
        const first = edges[0].direction(true);
        return edges.every(e => first.crossed(e.direction(true)).length() < tolerance);
    }

    /** The start and end points of every Edge of this Wire, in the order of the Edges */
    _edgeEnds():Array<Array<Array<number>>>
    {
        return (this.edges().toArray() as Array<Edge>)
                    .map(e => [Array.from(e._kShape.start()), Array.from(e._kShape.end())]);
    }

    /** Check if Wire is continuous: every Edge starts or ends where the one before it does */
    checkConnections():boolean
    {
        const tolerance = this._k.SHAPE_TOLERANCE;
        const ends = this._edgeEnds();

        return ends.every((curEnds, i) =>
                    i === 0 || ends[i-1].some(p => curEnds.some(q => vDistance(p, q) <= tolerance)));
    }

    /** Check if Edges of this Wire cross each other, or touch elsewhere than where both of them start or end */
    selfIntersecting():boolean
    {
        const tolerance = this._k.SHAPE_TOLERANCE;
        const kEdges = (this.edges().toArray() as Array<Edge>).map(e => e._kShape);
        const ends = this._edgeEnds();
        const atEndOf = (point:Array<number>, edgeIndex:number) => ends[edgeIndex].some(p => vDistance(p, point) <= tolerance);

        // every Edge against every one after it
        return kEdges.some((kEdge, i) =>
                    kEdges.some((kOther, o) =>
                        o > i && triples(kEdge.edgeIntersections(kOther, tolerance))
                                    .some(point => !atEndOf(point, i) || !atEndOf(point, o))
                    ));
    }

    /** Get the start Vertex of the Wire */
    start():Vertex
    {
        return this.vertices().at(0) as Vertex; // although [0] could work with experimental fake keys we use official ShapeCollection.at method
    }

    /** Get the end Vertex of the Wire. A closed Wire ends where it starts, so start() and end()
     *  are the same point — as on the mesh kernel (kernel-divergences item 11). */
    end():Vertex
    {
        if (this.closed()) { return this.start(); }
        return this.vertices().at(this.vertices().length-1) as Vertex;
    }

    /** The area a closed planar Wire encloses, as the mesh kernel answers for a closed Curve;
     *  undefined for an open or non-planar Wire (a wire has no surface of its own). Kernel-
     *  divergences item 10. */
    area():number
    {
        if (!this.closed() || !this.planar()) { return undefined; }
        return new Face().fromWire(this._copy() as Wire)?.area?.();
    }

    is2DXY(): boolean 
    {
        return this.vertices().every(v => (v as Vertex).z <= this._k.SHAPE_TOLERANCE)
    }

    /** Get Normal of the Wire at the start Vertex */
    normalAtStart():Vector
    {
        return this.normalAt(this.start());
    }

    /** Get Normal of the Wire at the end Vertex */
    normalAtEnd():Vector
    {
        return this.normalAt(this.end());
    }
    
    /** Get workplane normal if Wire is planar */
    workPlaneNormal():Vector
    {
        let edges = this.edges();
        if (!this.planar())
        {
            console.warn(`Wire::workPlaneNormal: Wire is not planar. Returned null`)
            return null;
        }

        if(edges.length == 1)
        {
            return edges[0].workPlaneNormal(); // if 2D Edge returns normal otherwise null
        }
        
        let v1 = edges[0].direction().normalize();
        let v2 = edges[1].direction().normalize();

        // if vectors are the same but reversed: do our best to 
        // TODO: Implement a more robust solution?
        if(v1.angle(v2) == 180)
        {
            v1 = (edges[0].edgeType() != 'Line') ? edges[0].directionAtPerc(0.3) : edges[0].direction().normalize();
            v2 = (edges[0].edgeType() != 'Line') ? edges[1].directionAtPerc(0.8) : edges[0].direction().normalize();
        }

        let n = v2.crossed(v1).normalize();
        // protect against [0,0,0] workplane which is impossible
        if (n.equals([0,0,0])){ n = new Vector(0,0,1) };
        
        return n;
    }

    /** Get Direction Vector of Wire at the start Vertex */
    directionAtStart():Vector
    {
        let firstEdge = this.edges()[0];
        return firstEdge.directionAt(firstEdge.start());
    }

    /** Get Direction Vector of Wire at the end Vertex */
    directionAtEnd():Vector
    {
        let edges = this.edges();
        let lastEdge = edges[edges.length-1];
        return lastEdge.directionAt(lastEdge.end());
    }
    

    /** Get Edge that contains or is closest to Point */
    @checkInput('PointLike', 'Vertex')
    edgeAtPoint(point:PointLike, ...args):Edge
    {
        let vertex = point as Vertex; // auto converted
        let intersectedEdges = this.edges().filter( e => e._intersections(vertex));

        // if not directly on the Wire: get closest Edge
        let atEdge = intersectedEdges[0] || this.edges().all().sort( (e1,e2) => e1.distance(vertex) - e2.distance(vertex))[0]; // distance ascending
        
        return atEdge
    }


    /** Get the normal on a Point on the Wire  */
    // NOTE: Normals of 3D Wires can be underdetermined (like with all Edges)
    // But if the Wire is planar the normal will lying on that plane (for good 2D use)
    @checkInput('PointLike', 'Point')
    normalAt(point:PointLike, ...args):Vector // ...args for flattened x,y,z input
    {
        // get Edge where the given point is on or closest to
        let atPoint = point as Point; // auto converted
        let atEdge = this.edgeAtPoint(atPoint);

        if (this.planar())
        {
            // NOTE: a straight Wire is planar too, but bounds no Face
            let face:Face = null;
            try
            {
                face = (this.copy(false) as Wire)._toFace(); // avoid adding to scene
            }
            catch(e)
            {
                face = null;
            }
            if (face){
                return face.normal().crossed(atEdge.directionAt(atPoint)).normalize();
            }
        }
        
        // fall back to underdetermined (XY) Edge normal
        return atEdge.normalAt(point);
    }

    /** Get normal of Face bounded by Wire
     *  NOTE: NormalAt gives on point on the Wire, normal that of the workplane
     *  A closed Wire along a coordinate plane answers the normal toward the positive axis,
     *  whatever its corner order: like meshup's Curve.normal(), and the direction a default
     *  extrude() takes (kernel-divergences item 37)
    */
    normal():Vector
    {
        console.info(`Wire::normal: normal() gives the normal of the workplane of the Wire. Use normalAt of the normal at a Point on the Line`)
        const normal = this.workPlaneNormal();
        if (!normal || !this.closed()){ return normal; }

        const components = [normal.x, normal.y, normal.z];
        const dominant = components.reduce((best, c, i) => (Math.abs(c) > Math.abs(components[best]) ? i : best), 0);
        const nearCardinal = Math.abs(components[dominant]) > 1 - 1e-6;
        return (nearCardinal && components[dominant] < 0) ? normal.reversed() : normal;
    }

    @checkInput('PointLike', Vertex)
    directionAt(point:PointLike, ...args):Vector
    {
        let vertex = point as Vertex; // auto converted
        let atEdge = this.edgeAtPoint(vertex);
        return atEdge.directionAt(point);
    }

    /** Find the point on this Wire where the line from the given point to that point is
     *  perpendicular to the Wire (the foot of the perpendicular).
     *
     *  By default the *nearest* such point is returned. Some points have no perpendicular foot at
     *  all — straight out from the corner of a rectangle, for example — and then the closest point
     *  on the Wire is returned instead.
     *
     *  Pass `all = true` to get every perpendicular foot instead, sorted by distance ascending.
     *  That list contains only genuine perpendicular feet and may be empty.
     *
     *  @param point - the point to drop the perpendicular from
     *  @param all - return every perpendicular foot instead of only the nearest one
     */
    @checkInput([['PointLike',null],[Boolean, false]], ['Point', Boolean])
    perpendicularPointTo(point:PointLike, all?:boolean):Point|Array<Point>|null
    {
        const at = point as Point; // auto converted

        // NOTE: gather per Edge - the kernel drops perpendiculars on the curve of one Edge.
        // Corners between Edges are skipped anyway: a corner has no tangent
        const feet = this.edges().toArray()
                .reduce( (acc:Array<Point>, e) => acc.concat((e as Edge)._perpendicularFeet(at)), [])
                // the same foot can come out of two Edges that meet there
                .filter( (p,i,points) => !points.slice(0,i).some( other => other.equals(p) ))
                .sort( (a,b) => a.distance(at) - b.distance(at)); // distance ascending

        if(all){ return feet; }
        if(feet.length){ return feet[0]; }

        // Nothing on this Wire is perpendicular to the given point: return the closest point on it
        const closest = this.edges().toArray()
                .map( e => (e as Edge).pointAtParam((e as Edge)._clampParam((e as Edge).getParamAt(at))))
                .sort( (a,b) => a.distance(at) - b.distance(at));

        return closest[0] ?? null;
    }

    /** Get a Point at a certain percentage of the Wire */
    @checkInput(Number, Number)
    pointAt(perc:number):Vector  // TODO: rename to Vertex at? 
    {
        // NOTE: The same as Edge - combine?
        if(perc < 0 )
        {
            console.warn(`Wire:pointAt: Please supply a number in range [0.0 and 1.0]!`);
            perc = 0.0;
        }
        else if ( perc > 1.0)
        {
            console.warn(`Wire:pointAt: Please supply a number in range [0.0 and 1.0]!`);
            perc = 1.0;
        }

        // by ARC LENGTH, not by parameter: on a polyline whose segments differ in length the
        // two walk at different speeds, and middle() means "half the length along" — as on
        // the mesh kernel (kernel-divergences item 12). The kernel takes a fraction of the
        // Wire's whole length, so this is exact.
        const v = new Vector(Array.from(this._kShape.pointAt(perc)));
        return v.rounded();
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

    /** Get a Point at a parameter of the Wire: the parameter runs from 0 through the
     *  parameter ranges of its Edges, one after another */
    @checkInput(Number, Number)
    pointAtParam(param:number):Vector
    {
        const edges = this.edges().toArray() as Array<Edge>;

        const walked = edges.reduce((acc, edge, i) =>
        {
            if (acc.point){ return acc; }
            const range = edge.paramEnd() - edge.paramStart();
            const isLast = (i === edges.length - 1);
            return (acc.remaining <= range || isLast)
                        ? { remaining: 0, point: edge.pointAtParam(edge.paramStart() + Math.max(0, Math.min(range, acc.remaining))) }
                        : { remaining: acc.remaining - range, point: null as Point };
        }, { remaining: param, point: null as Point });

        return (walked.point) ? new Vector(walked.point.toArray()).rounded() : null;
    }

    /** Generate a Collection of a given number of Vertices equally spaces over this Wire including the start and end 
     *  IMPORTANT: Parameters on a Wire are not homogenous with length units: We need a bit more advanced solution 
     */
    @checkInput([[Number,WIRE_POPULATE_NUM]], Number)
    @sceneAdd
    populated(num?:number):ShapeCollection
    {
        // Forward to Edge if only one 
        if(this.edges().length === 1)
        {
            return this.edges()[0].populated(num)
        }

        const totalEdgeLength = this.edges().all().reduce((acc, e) => acc + e.length(), 0);
        
        const distancePerPoint = totalEdgeLength/(num - 1);

        let travelledDistance = 0;
        const allEdges = this.edges();
        let curEdgeIndex = 0;
        let curEdge = allEdges[curEdgeIndex];
        let curEdgeTravelledAtStart = 0;

        let verticesOnWire = new ShapeCollection();
        
        for (let p = 0; p < num; p++ )
        {
            travelledDistance = distancePerPoint * p; // start with 0
            let travelledOnEdge = travelledDistance - curEdgeTravelledAtStart;
        
            if (travelledOnEdge > curEdge.length() ) // does not fit on the current Edge
            {
                // move to next Edge
                curEdgeIndex += 1;
                curEdgeTravelledAtStart = curEdgeTravelledAtStart + curEdge.length(); // end of Edge
                travelledOnEdge = travelledDistance - curEdgeTravelledAtStart; // new travelled distance on next Edge is what remains
                curEdge = allEdges[curEdgeIndex]; // switch to next Edge
                
                if(!curEdge)
                {
                    // add end Vertex and stop
                    verticesOnWire.add( allEdges[allEdges.length-1].end()); // add Vertex to ShapeCollection
                    break;
                }
            }

            verticesOnWire.add( curEdge.pointAt( travelledOnEdge / curEdge.length())._toVertex() ); // add Vertex to ShapeCollection
        }

        verticesOnWire.setName(`PopulatedVertices`); // set name in scenegraph. TODO: smart names like PopulatedVerticesOf{ParentShape}

        return verticesOnWire;
    }

    /** Get the length of this Wire */
    length():number 
    {   
        if (this.isEmpty() && this.edges().length == 0){
            console.warn(`Wire::length: Empty Wire`);
            return 0;
        }

        let length = 0;
        this.edges().forEach( e => length += e.length() );
        return length;
    }

    /** Get center of Wire - This is not the middle Point! See middle() */
    center():Point
    {
        return (this._kShape) ? this.bbox().center() : null;
    }

    /** Return middle of Wire */
    middle():Point
    {
        return this.pointAt(0.5);
    }

    //// OPERATIONS ON WIRE ////

    /** Do checks and fix Wire
     *  NOTE: Nothing to fix: the kernel orders and connects the Edges when it makes the Wire.
     *  Kept for the callers
     */
    checkAndFix():Wire
    {
        return this;
    }


    /** Close this Wire by creating Edge from last Vertex to first */
    close():Wire
    {
        // check if the Edges already close or not
        if (this.closed())
        {
            // do nothing
        }
        else
        {
            // create extra Edge from last Vertex to first and make rebuild Wire
            let closingEdge = new Edge().makeLine(this.end(), this.start());
            this.fromEdges(this.edges().add(closingEdge)); // edges() returns ShapeCollection, all() gives the array of Shapes
        }

        return this;

    }

    /** Reverse order of Wire by reversing Edges */
    reverse():Wire
    {
        // built from the Edges, each the other way round
        const reversedEdges = [];
        this.edges().reverse()
            .forEach( e => {
                const curEdge = e as Edge;
                reversedEdges.push( new Edge(curEdge.end(), curEdge.start()) );
            });
        const w = new Wire().fromEdges(reversedEdges);
        this._fromWire(w);

        return this;
    }

    /** Same as reverse but return a copy */
    reversed():Wire
    {
        return (this.copy() as Wire).reverse();
    }

    /** Extend the end of this Wire that is nearest to another Shape until it meets it, like
     *  meshup's Curve.extendTo(): the first or last Edge is extended along its own curve.
     *  @param other the Shape to extend to
     *  @param direction extend at the start or the end. If not given, the end nearest to other */
    @checkInput(['AnyShape', ['LinearShapeTail', null]], ['auto', 'auto'])
    extendTo(other:AnyShape, direction?:LinearShapeTail):this
    {
        const edges = this.edges().toArray() as Array<Edge>;
        if (edges.length === 0){ return this; }

        direction = direction || (
                        (this.end().distance(other) < this.start().distance(other))
                            ? 'end' : 'start');

        const index = (direction === 'start') ? 0 : edges.length - 1;
        const extended = (edges[index]._copy() as Edge).extendTo(other, direction);
        if (!extended){ return this; } // already touching

        const newEdges = edges.map((e, i) => (i === index) ? extended : e);
        this._fromWire(new Wire().fromEdges(newEdges));
        return this;
    }


    /** Extra algorithm to combine Edges into Wire - The kernel does this mostly too - but this is triggered as last resort */
    @checkInput(['AnyShapeSequence',[Number,WIRE_COMBINE_RADIUS]], [ShapeCollection, 'auto'] )
    combineEdges(edges:AnyShapeSequence, radius?:number):Wire
    {
        edges = (edges as ShapeCollection).getShapesByType('Edge');
        let edgeGroups:Array<Array<Edge>> = this._groupEdges(edges, radius);
        if (edgeGroups.length > 1)
        {
            console.warn(`Wire::combineEdges: We have loose Edge groups! So resulting Wire is missing inputs. Please check!`);
        }

        // The biggest group (with its gaps filled) as one Wire. If even that does not chain into one
        // (Edges that branch) we take its longest chain: no way back into fromEdges, that would never end
        const kWires = this._chainKEdges((edgeGroups[0] || []).map(e => e._kShape));
        if (kWires.length > 1)
        {
            console.warn(`Wire::combineEdges: The Edges do not form one chain: took the longest one of ${kWires.length}. Please check!`);
        }

        return (kWires.length > 0) ? new Wire()._fromKWire(kWires[0]) : new Wire();
    }

    /** We get unconnected Edges a lot ( Edges that almost meet, or come in any order )
        This algorithm reconstructs a Collection of Array of Edges into a ordered (by number of Edges) Array of Wires */
    @checkInput(['AnyShapeSequence',[Number,WIRE_COMBINE_RADIUS]], ['ShapeCollection', 'auto'])
    _groupEdges(edges:AnyShapeSequence, radius?:number):Array<Array<Edge>>
    {
        const EDGE_ISCONNECTED_RANGE = radius;
        const ADD_LINE_EDGE_IF_GAP = true;

        edges = edges as ShapeCollection; // auto converted

        if (edges.length <= 1)
        {
            return [edges.toArray() as Array<Edge>]; // just collapse the one Edge into one group
        }

        let edgesArr:Array<Edge> = edges.getShapesByType('Edge').toArray() as Array<Edge>;

        let unusedEdges:Array<Edge> = [...edgesArr];
        
        let startEdge = unusedEdges.shift();
        let curGroupExternalEdges = [ startEdge ];
        let edgeGroups:Array<Array<Edge>> = [ [startEdge] ]; // Start with first Edge

        while(unusedEdges.length != 0)
        {
            // find first Edge that is connected to the Edges in curGroupExternalEdges
            let connectingGroupEdge, connectedEdge;

            connectedEdge = unusedEdges.find( e => 
            {
                let groupEdgeConnected = curGroupExternalEdges.find( groupEdge => groupEdge.connected(e) || (groupEdge.distance(e) < EDGE_ISCONNECTED_RANGE)  )
                connectingGroupEdge = groupEdgeConnected;

                return (groupEdgeConnected != undefined)
            });
            
            if (!connectedEdge)
            {
                // no connected Edge: create new group with next Edge
                let newGroupEdge = unusedEdges.shift();
                curGroupExternalEdges = [newGroupEdge]
                edgeGroups.push([newGroupEdge]);
            }
            else 
            {
                let translateConnectedEdge = connectingGroupEdge.distance(connectedEdge) > 0.0; // flag if we need to translate

                let groupEdgeConnectedAt;
                if(!translateConnectedEdge)
                {
                    groupEdgeConnectedAt =  ( connectingGroupEdge.start().equals(connectedEdge.start()) || connectingGroupEdge.start().equals(connectedEdge.end())) ? 'start' : 'end';
                }
                else {
                    groupEdgeConnectedAt =  (connectingGroupEdge.start().distance(connectedEdge) < connectingGroupEdge.end().distance(connectedEdge)) ? 'start' : 'end'
                }
                
                let edgeConnectedAtReverse;

                if (!translateConnectedEdge)
                {
                    edgeConnectedAtReverse = ( connectingGroupEdge[groupEdgeConnectedAt]().equals(connectedEdge[groupEdgeConnectedAt]())) ? true : false; // reverse when start()=start() or end()=end()
                }
                else 
                {
                    edgeConnectedAtReverse = ( connectingGroupEdge[groupEdgeConnectedAt]().distance(connectedEdge.end()) < connectingGroupEdge[groupEdgeConnectedAt]().distance(connectedEdge.start()) );
                }

                let edgeConnectedAt = (edgeConnectedAtReverse) ? ((groupEdgeConnectedAt == 'start' ) ? 'start' : 'end') : ((groupEdgeConnectedAt == 'end' ) ? 'start' : 'end' );

                unusedEdges = unusedEdges.filter( e => e !== connectedEdge); // remove connectedEdge from unused Edges array

                // !!!! NOTE: We don't need to reverse Edges - the kernel can handle those as long as the Vertices are ligned up - Also it can handle gaps under tolerance

                let gapEdge:Edge = null;
                if (ADD_LINE_EDGE_IF_GAP)
                {
                    let d = connectedEdge.distance(connectingGroupEdge);
                    if ( d > this._k.SHAPE_TOLERANCE && d <= EDGE_ISCONNECTED_RANGE)
                    {
                        let firstVertex = connectingGroupEdge[groupEdgeConnectedAt](); // start() or end()
                        let secondVertex = connectedEdge[edgeConnectedAt]();
                        gapEdge = new Edge().makeLine(firstVertex, secondVertex);
                        console.warn(`Wire::_groupEdges: We filled a gap between edges of size "${d}". Current radius="${EDGE_ISCONNECTED_RANGE}". Change this parameter to avoid creating extra Edges!`);
                    }
                }
                
                // now add the connected Edge to the existing group : either at start or end
                let curEdgeGroup = edgeGroups[edgeGroups.length-1];
                if(curEdgeGroup.length == 1)
                { // only one Edge in Group - first Edge
                    if (groupEdgeConnectedAt == 'start')
                    {
                        if (gapEdge) curEdgeGroup.splice(0,0,gapEdge);
                        curEdgeGroup.splice(0,0,connectedEdge); // add 
                    }
                    else {
                        if (gapEdge) curEdgeGroup.push(gapEdge);
                        curEdgeGroup.push(connectedEdge);
                    }
                }
                else {
                    // we have multiple Edges in current group: see at end or beginning
                    if(curEdgeGroup.indexOf(connectingGroupEdge) == 0) // at the start
                    {
                        if (gapEdge) curEdgeGroup.splice(0,0,gapEdge);
                        curEdgeGroup.splice(0,0,connectedEdge);
                    }
                    else 
                    { // at end
                        if (gapEdge) curEdgeGroup.push(gapEdge);
                        curEdgeGroup.push(connectedEdge);
                    }
                }

                curGroupExternalEdges = [curEdgeGroup[0], curEdgeGroup[curEdgeGroup.length-1] ];
            }
        }

        edgeGroups.sort( (g1,g2) => g2.length - g1.length); // sort based on number of Edges in groups (descending)
        
        return edgeGroups;
    }

    //// SHAPE OPERATIONS ON WIRE ////

    /** Make a Solid by lofting from one Wire through section Wires (private: without adding to Scene)  */
    @protectKernel([]) // TODO: hints
    @checkInput(['AnyShapeOrCollection', [Boolean, WIRE_LOFTED_SOLID ]], ['ShapeCollection', 'auto'])
    _lofted(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):IShell|Solid
    {
        // TODO: test ruled

        const RULED = false;
        const SHAPES_CAN_BE_LOFTED:Array<ShapeType> = ['Vertex', 'Edge', 'Wire','Face'];
        const SHAPES_TO_WIRE:Array<ShapeType> = ['Edge', 'Face'];
        
        // combine current Shape with given sections
        sections = new ShapeCollection(this, (sections as ShapeCollection).getShapesByTypes(SHAPES_CAN_BE_LOFTED));
        sections = sections.map( s => SHAPES_TO_WIRE.includes((s as AnyShape).type) ? (s as AnyShape)._toWire() : s);

        // check if we need to try to make a solid or not: only closed sections bound one
        const sectionShapes = sections.toArray() as Array<any>;
        const allClosed = sectionShapes.every(s => !(s.closed && s.closed() == false)); // NOTE: allow vertices too!
        const canBeSolid = allClosed && solid;

        // the sections for the kernel: wires, and vertices for a section that is one point
        const kSections:Array<KShape> = sectionShapes.reduce((acc:Array<KShape>, section) =>
        {
            if(section instanceof Wire)
            {
                return acc.concat([(section as Wire)._kShape]);
            }
            else if( (section as any) instanceof Edge) // NOTE: avoid a weird TS error
            {
                return acc.concat([(section as Edge)._toWire()._kShape]);  // single Edge Wire
            }
            else if((section as any) instanceof Vertex)
            {
                return acc.concat([(section as Vertex)._kShape]);
            }
            else {
                console.warn(`Wire::lofted: Skipped unknown section Shape: ${section}`)
                return acc;
            }
        }, []);

        try
        {
            let kLoft:KShape;

            if (allClosed)
            {
                // The kernel makes a Solid of closed sections. Not wanted: only its sides,
                // so without the Faces that close it at the first and last section
                const kSolid = this._loftedClosedSections(kSections, RULED);
                const kEndWires = [kSections[0], kSections[kSections.length-1]].filter(k => k.shapeType() === 'Wire');
                kLoft = (canBeSolid) ? kSolid : this._withoutFacesOn(kSolid, kEndWires);
            }
            else
            {
                kLoft = this._loftedOpenSections(kSections, RULED);
            }

            return new Shape()._fromKShape(kLoft) as Shell|Solid;
        }
        catch(e)
        {
            throw new Error(`Wire::_lofted(): Loft failed to generate. Check the given profiles! ${e?.message ?? e}`)
        }
    }

    /** Loft closed kernel sections (wires, and vertices as points) into a kernel solid */
    _loftedClosedSections(kSections:Array<KShape>, ruled:boolean):KShape
    {
        try
        {
            return this._k.loft(kSections, ruled);
        }
        catch(e)
        {
            // The kernel (cadrs) makes no smooth loft that starts or ends in a point ('End conditions
            // need profiles at both ends, not points'): such a loft gets straight (ruled) sides
            const hasPoints = kSections.some(k => k.shapeType() === 'Vertex');
            if (ruled || !hasPoints){ throw e; }
            console.warn(`Wire::_lofted(): A smooth loft cannot start or end in a point yet: made it with straight sides!`);
            return this._k.loft(kSections, true);
        }
    }

    /** Loft kernel sections of which some are open into the Face(s) through them */
    _loftedOpenSections(kSections:Array<KShape>, ruled:boolean):KShape
    {
        const kSectionEdges = kSections.map(k => (k.shapeType() === 'Vertex') ? [] : k.subShapes('Edge'));
        const numEdges = Math.max(...kSectionEdges.map(kEdges => kEdges.length));
        const edgesPairUp = kSectionEdges.every(kEdges => kEdges.length === 0 || kEdges.length === numEdges);

        // Two sections whose Edges pair up one to one (or one of them a point): between every pair of Edges
        // the surface is the straight sweep from the one to the other: a filled Face with two straight sides
        if (kSections.length === 2 && numEdges > 0 && edgesPairUp)
        {
            const tolerance = this._k.SHAPE_TOLERANCE;
            const endsOf = (kSection:KShape, kEdges:Array<KShape>, i:number):Array<Array<number>> =>
                            (kEdges.length === 0)
                                ? [Array.from(kSection.center()), Array.from(kSection.center())]
                                : [Array.from(kEdges[i].start()), Array.from(kEdges[i].end())];

            const kFaces = Array.from({ length: numEdges }, (_, i) =>
            {
                const [fromStart, fromEnd] = endsOf(kSections[0], kSectionEdges[0], i);
                const [toStart, toEnd] = endsOf(kSections[1], kSectionEdges[1], i);
                const kSides = [[fromStart, toStart], [fromEnd, toEnd]]
                                    .filter(side => vDistance(side[0], side[1]) > tolerance)
                                    .map(side => this._k.makeLine(side[0], side[1]));
                const kBoundary = [kSectionEdges[0][i], kSectionEdges[1][i]].filter(k => k).concat(kSides);
                return this._k.makeFilledFace(this._k.makeWire(kBoundary));
            });

            return (kFaces.length === 1) ? kFaces[0] : this._k.makeShell(kFaces);
        }

        // The surface through sections that may be open wires (and vertices as points), without
        // Faces closing its ends: a Shell, or a Face when it is only one
        return this._k.loftShell(kSections, ruled);
    }

    /** A kernel solid without the Faces that lie on given kernel wires (its caps): the rest as a kernel shell */
    _withoutFacesOn(kSolid:KShape, kWires:Array<KShape>):KShape
    {
        const tolerance = this._k.SHAPE_TOLERANCE;
        const kFaces = kSolid.subShapes('Face');
        const liesOnWire = (kFace:KShape) => kWires.some(kWire =>
                                kFace.subShapes('Vertex').every(kVertex => this._k.distance(kVertex, kWire)[0] <= tolerance));
        const kSides = kFaces.filter(kFace => !liesOnWire(kFace));

        const kKept = (kSides.length > 0) ? kSides : kFaces;

        return (kKept.length === 1) ? kKept[0] : this._k.makeShell(kKept);
    }


    /** Make a Solid by lofting a flat Shape through a number of sections  */
    @checkInput(['AnyShapeOrCollection', [Boolean, WIRE_LOFTED_SOLID ]], ['ShapeCollection', 'auto'])
    loft(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):IShell|Solid
    {
        let loftedShape = this._lofted(sections,solid);
        this.replaceShape(loftedShape);
        return loftedShape;
    }

    /** Sweep a profile Wire or Face ( see Face.ts implementation: splitting inner and outerwires) along a path to create a Shell or Solid
     *  The profile is carried rigidly (not moved onto the path), so it need not stand perpendicular to the path.
     *  @param autoRotate  Turn a (closed, planar) profile square to the path before it is swept
     *  @param up  A fixed direction every frame is built from (a constant binormal). Give the axis of a
     *             helix path to keep a thread profile in its axial plane. Left out: the frame with the least twist.
     *  TODO: holes in profile from Face
    */
    @checkInput(['LinearShape',['Boolean', WIRE_SWEEPED_SOLID],[Boolean, WIRE_SWEEPED_AUTOROTATE],['Alignment', null],['PointLike', null]],['auto','auto','auto','auto','Vector'])
    _sweeped(path:LinearShape, solid?:boolean, autoRotate?:boolean, alignToPath?:Alignment, up?:PointLike):IFace|Shell|Solid
    {
        // The corners at the kinks of the path are straight (mitred), not rounded
        const ROUND_CORNERS = false;

        let profileWire:Wire = this;
        let pathWire:Wire = (path instanceof Wire) ? path : path._toWire(); // if Edge convert to Wire

        // align type the Profile to the start of the path before sweeping: use combinations like left/right, front/back, (bottom/top)
        if(alignToPath)
        {
            this.align(pathWire.start(), alignToPath);
        }

        // The kernel (cadrs) has no sweep with a fixed binormal (the profile turning only about the
        // up direction): with up the sweep is 'corrected' (least twist) too. That is the same on a
        // path in a plane square to up, and on a helix around it
        const mode = (up) ? 'binormal' : 'corrected';
        const binormal = (up) ? (up as Vector).toArray() : [];

        const kPath = pathWire._kShape;
        const profileIsClosed = profileWire.closed();

        try
        {
            let kSwept:KShape;

            if (profileIsClosed)
            {
                // NOTE: autoRotate is for closed profiles only: open ones (Edges) are swept as they lie
                const kProfile = (autoRotate) ? this._kSquaredToPath(profileWire, kPath) : profileWire._kShape;
                kSwept = (solid)
                            ? kProfile.swept(kPath, true, mode, binormal, ROUND_CORNERS)
                            : this._kSweptSides(kProfile, kPath, mode, binormal, ROUND_CORNERS);
            }
            else
            {
                kSwept = this._kSweptOpenProfile(profileWire, pathWire, mode, binormal, ROUND_CORNERS);
            }

            return new Shape()._fromKShape(kSwept) as IFace|Shell|Solid;
        }
        catch(e)
        {
            throw new Error(`Wire::sweeped: Sweep failed. Try to turn off autoRotate for 2D Shapes! ${e?.message ?? e}`);
        }
    }

    /** The kernel wire of a (closed, planar) profile turned square to a kernel path: about the point of the
     *  path nearest the middle of the profile, the smallest turn that brings its plane square to the path there */
    _kSquaredToPath(profile:Wire, kPath:KShape):KShape
    {
        const ANGLE_TOLERANCE = 1e-9;

        const plane = profile._plane();
        if (!plane){ return profile._kShape; }

        const middle = Array.from(profile._kShape.center());
        const nearest = kPath.subShapes('Edge')
                            .map(kEdge => ({ kEdge, at: Array.from(kEdge.closestOnEdge(middle)) })) // [fraction, x, y, z]
                            .sort((a, b) => vDistance(a.at.slice(1), middle) - vDistance(b.at.slice(1), middle))[0];
        if (!nearest){ return profile._kShape; }

        const tangent = Array.from(nearest.kEdge.tangentAt(nearest.at[0]));
        // the normal of a plane has no side of its own: take the one that looks along the path
        const normal = (vDot(plane.normal, tangent) < 0) ? vScale(plane.normal, -1) : plane.normal;
        const axis = vCross(normal, tangent);
        const angle = Math.atan2(vLength(axis), vDot(normal, tangent));

        return (angle < ANGLE_TOLERANCE)
                    ? profile._kShape
                    : profile._kShape.transformed(trsfRotation(nearest.at.slice(1), axis, angle));
    }

    /** Sweep a closed kernel profile along a kernel path into its sides only: a kernel shell */
    _kSweptSides(kProfile:KShape, kPath:KShape, mode:string, binormal:Array<number>, round:boolean):KShape
    {
        try
        {
            return kProfile.swept(kPath, false, mode, binormal, round);
        }
        catch(e)
        {
            // The kernel (cadrs) sweeps no open shell from a closed profile ('Surface sweeps take
            // sketch curves, not faces'): the sides are the swept solid without its end Faces
            const AREA_TOLERANCE_OF_AREA = 1e-6;
            const tolerance = this._k.SHAPE_TOLERANCE;

            const kSolid = kProfile.swept(kPath, true, mode, binormal, round);
            const kFaces = kSolid.subShapes('Face');
            const pointsOf = (kFace:KShape) => kFace.subShapes('Vertex').map(kVertex => Array.from(kVertex.center()));
            // how far the Vertices of a Face are from a point, from near to far
            const reachFrom = (kFace:KShape, from:Array<number>) => pointsOf(kFace).map(p => vDistance(p, from)).sort((a, b) => a - b);

            // the Face at the start: all its Vertices are on the profile
            const kStartFace = kFaces.find(kFace =>
                                    kFace.subShapes('Vertex').every(kVertex => this._k.distance(kVertex, kProfile)[0] <= tolerance));
            if (!kStartFace){ return this._k.makeShell(kFaces); } // a closed path: no Faces at its ends

            // the Face at the end is the one at the start carried along: flat, the same size,
            // and its Vertices as far from the end of the path as those of the start Face are from its start
            const startReach = reachFrom(kStartFace, Array.from(kPath.start()));
            const startArea = kStartFace.area();
            const pathEnd = Array.from(kPath.end());
            const kEndFace = kFaces.find(kFace =>
            {
                if (kFace.isSame(kStartFace) || kFace.geomType() !== 'PLANE'){ return false; }
                const reach = reachFrom(kFace, pathEnd);
                return reach.length === startReach.length
                        && Math.abs(kFace.area() - startArea) <= AREA_TOLERANCE_OF_AREA * (1 + startArea)
                        && reach.every((r, i) => Math.abs(r - startReach[i]) <= tolerance);
            });

            const kSides = kFaces.filter(kFace => !kFace.isSame(kStartFace) && !(kEndFace && kFace.isSame(kEndFace)));
            return (kSides.length === 1) ? kSides[0] : this._k.makeShell(kSides);
        }
    }

    /** Sweep an open profile (Edges that do not close) along a path into the Face(s) it passes */
    _kSweptOpenProfile(profile:Wire, path:Wire, mode:string, binormal:Array<number>, round:boolean):KShape
    {
        const tolerance = this._k.SHAPE_TOLERANCE;
        const kProfile = profile._kShape;
        const kPath = path._kShape;
        const kPathEdges = kPath.subShapes('Edge');
        const pathStart = Array.from(kPath.start());

        // Along one straight Edge the profile is just moved from its start to its end
        if (kPathEdges.length === 1 && kPathEdges[0].geomType() === 'LINE')
        {
            return kProfile.extruded(vSub(Array.from(kPath.end()), pathStart));
        }

        // One straight Edge that lies in the plane of the path, square to the path at its start (as thicken()
        // sweeps it): what it passes is the strip between the path offset to the one end of the Edge and to the other
        const kProfileEdges = kProfile.subShapes('Edge');
        const pathPlane = path._plane();
        if (kProfileEdges.length === 1 && kProfileEdges[0].geomType() === 'LINE' && pathPlane)
        {
            const sideways = vUnit(vCross(pathPlane.normal, Array.from(kPath.tangentAt(0))));
            const fromPathStart = [kProfile.start(), kProfile.end()].map(p => vSub(Array.from(p), pathStart));
            const isSidewaysOnly = fromPathStart.every(v => vLength(vSub(v, vScale(sideways, vDot(v, sideways)))) <= tolerance);

            if (isSidewaysOnly)
            {
                return path._kStripBetweenOffsets(vDot(fromPathStart[0], sideways), vDot(fromPathStart[1], sideways), pathPlane.normal);
            }
        }

        // An open profile swept into the surface it passes: a Face or a Shell
        return kProfile.sweptSurface(kPath, mode);
    }

    /** The flat kernel face between this planar Wire offset by one amount and by another, in its plane.
     *  The amounts are along (normal x direction of the Wire): to the left of it, seen against the normal */
    _kStripBetweenOffsets(firstAmount:number, secondAmount:number, normal:Array<number>):KShape
    {
        const SHARP_CORNERS = true;
        const tolerance = this._k.SHAPE_TOLERANCE;

        if (Math.abs(firstAmount - secondAmount) <= tolerance)
        {
            throw new Error(`Wire::_kStripBetweenOffsets: A strip needs two different offsets!`);
        }

        if (this.closed())
        {
            // The kernel offsets a closed Wire outward: find out which way that is for our amounts.
            // A point just left of the middle of the first Edge is outside when it is off the Face in the Wire
            const kFirstEdge = this._kShape.subShapes('Edge')[0];
            const probeDistance = Math.min(1, kFirstEdge.length()) * 0.01;
            const probe = vAdd(Array.from(kFirstEdge.pointAt(0.5)),
                                vScale(vUnit(vCross(normal, Array.from(kFirstEdge.tangentAt(0.5)))), probeDistance));
            const kInside = this._k.makeFace(this._kShape, []);
            const leftIsOutward = this._k.distance(kInside, this._k.makeVertex(probe[0], probe[1], probe[2]))[0] > probeDistance * 0.5;
            const outward = (leftIsOutward) ? 1 : -1;

            const kRims = [firstAmount, secondAmount].flatMap(amount =>
                                (Math.abs(amount) <= tolerance) ? [this._kShape] : this._kShape.offsetWire(amount * outward, SHARP_CORNERS));
            const kFaces = this._k.makeFaces(kRims); // the inner rim becomes a hole in the outer one
            return (kFaces.length === 1) ? kFaces[0] : this._k.makeCompound(kFaces);
        }

        const kRims = [firstAmount, secondAmount].map(amount => this._kOffsetOpen(amount, SHARP_CORNERS, normal));
        const kEnds = [
            this._k.makeLine(Array.from(kRims[0].start()), Array.from(kRims[1].start())),
            this._k.makeLine(Array.from(kRims[0].end()), Array.from(kRims[1].end())),
        ];
        const kOutlines = this._chainKEdges(kRims.flatMap(kRim => kRim.subShapes('Edge')).concat(kEnds));

        if (kOutlines.length !== 1 || !kOutlines[0].closed())
        {
            throw new Error(`Wire::_kStripBetweenOffsets: The offsets do not close into one outline. Check if the amounts do not lead to self-intersection!`);
        }
        return this._k.makeFace(kOutlines[0], []);
    }


    /** Sweep a profile Wire or Face ( see Face.ts implementation: splitting inner and outerwires) along a path to create a Shell or Solid  */
    @checkInput(['LinearShape',['Boolean', WIRE_SWEEPED_SOLID],[Boolean, WIRE_SWEEPED_AUTOROTATE],['Alignment', null],['PointLike', null]],['auto','auto','auto','auto','Vector'])
    sweep(path:LinearShape, solid?:boolean, autoRotate?:boolean, alignToPath?:Alignment, up?:PointLike):IFace|Shell|Solid
    {
        let sweepedShape = this._sweeped(path, solid, autoRotate, alignToPath, up);
        this.replaceShape(sweepedShape);
        return sweepedShape;
    }

    /** Thicken (2D) Wire to create a thick Face (private: without adding to Scene)
     *   Compared to offset thickening creates a higher order Shape while offset keeps original Shape type
     *   @param amount The total thickness added
     *   @param direction PointLike or Side (top,bottom,left,right,front,back)
     *   @param onPlaneNormal Force the resulting Face to be on a specific plane given by its normal
    */
    @checkInput([[Number,WIRE_THICKEN_AMOUNT],['ThickenDirection', WIRE_THICKEN_DIRECTION], ['PointLike', null]], ['auto', 'auto', 'Vector'])
    _thickened(amount:number, direction?:ThickenDirection, onPlaneNormal?:PointLike):IFace
    {
        let planeVec = (onPlaneNormal as Vector) || this.workPlaneNormal();
        let normalAtStart = (planeVec) ? planeVec.crossed(this.directionAtStart()).normalize() : this.normalAtStart();
        let thickenOffsetVec = normalAtStart.scaled(amount);
        let offsetEdge:Edge; // manually align the offsetEdge based on the direction
        
        if(!direction || direction == 'center' || direction == 'all') // default: centered on path
        {
            offsetEdge = new Edge(this.start(), this.start().toVector().added(thickenOffsetVec));
            offsetEdge.align(this.start(), 'center');
        }
        else {
            // based on direction indication we get a Vec that we compare  distance with from the normal and flipped normal
            let directionPosition:Vector;

            if (typeof direction == 'string')
            {   
                // direction indications using the bbox indication              
                let percXYZ = this._alignStringToAlignPerc(direction as string);
                let bbox = this.bbox().enlarged(10); // make a bigger bbox just to avoid zero dimensions for horizontal/vertical lines
                directionPosition = bbox.getPositionAtPerc(percXYZ[0], percXYZ[1], percXYZ[2]).toVector();
            }
            else {
                // given a PointLike
                directionPosition = new Vector(direction)
            }

            // we got a direction to thicken to
            let fromVec = this.center().toVector();
            let v1 = fromVec.added(normalAtStart);
            let v2 = fromVec.subtracted(normalAtStart);

            let d1 = directionPosition.distance(v1);
            let d2 = directionPosition.distance(v2);

            if(d1 <= d2)
            {
                offsetEdge = new Edge(this.start(), this.start().toVector().added(thickenOffsetVec));
            }
            else {
                offsetEdge = new Edge(this.start(), this.start().toVector().subtracted(thickenOffsetVec));
            }
            offsetEdge.alignTo(this, 'start', 'start'); // align the (start of) offset Edge to start of this Wire
        }


        // do the sweep with pre-aligned offsetEdge and no autorotate
        // NOTE: We need to check for Shape types with only one subtype ( like Shell only one Face => downgrade then)
        let newFace = offsetEdge._sweeped(this, false, false, null).checkDowngrade() as Face; // !!!! autoRotate needs to be off for 2D shapes! !!!!

        newFace._unifyDomain(); // remove subdivision on same plane

        return newFace
    }


    /** Thicken (2D) Wire to create a thick Face  
        @param direction PointLike or Side (top,bottom,left,right,front,back)
    */
    @checkInput([[Number,WIRE_THICKEN_AMOUNT],['ThickenDirection', WIRE_THICKEN_DIRECTION], ['PointLike', null]], ['auto', 'auto', 'Vector'])
    thicken(amount:number, direction?:ThickenDirection, onPlaneNormal?:PointLike):IFace
    {
        let newShape = this._thickened(amount, direction, onPlaneNormal);
        this.replaceShape(newShape);

        return newShape;
    }

    /** Offset Wire to create a new parallel Wire at given distance (private) 
     *  IMPORTANT: minus amount means the Wire becomes smaller. We will check for that!
     *  TODO: Offsetting a simple Wire can generate unordered Edges and problems later on. Need to introduce checks
     *  ex: polyline([0,0,25],[50,0,50],[100,0,25])._offsetted(5)  => 2 vertices!              
    */
    @checkInput([[Number,WIRE_OFFSET_AMOUNT],[String, WIRE_OFFSET_TYPE], ['PointLike', null]], ['auto', 'auto', 'Vector'])
    _offsetted(amount?:number, type?:string, onPlaneNormal?:PointLike):Wire
    {
        // TODO: can we use onPlaneNormal for open 3D Wires?

        // What happens at the corners: 'arc' rounds them with an arc around the corner,
        // 'intersection' and 'tangent' (the default) extend the Edges until they meet (sharp corners)
        const OFFSET_2D_SHARP = {
            'tangent' : true,
            'arc' : false,
            'intersection' : true,
            // the names of the mesh kernel
            'sharp' : true,
            'round' : false,
            'smooth' : true,
            }

        if (!this.planar())
        {
            console.error(`Wire::offset: Cannot offset a non-planar Wire!`);
            return null;
        }

        const sharp:boolean = OFFSET_2D_SHARP[type] ?? OFFSET_2D_SHARP[WIRE_OFFSET_TYPE];
        let offsetWire:Wire;

        if(this.closed())
        {
            // Closed Wire
            if(this.selfIntersecting())
            {
                console.error(`Wire::offset: Cannot offset a self-intersecting Wire or Face!`);
                return null;
            }

            // Fix case if Wire has only one single (probably a Circle)
            const downgradedShape = this.checkDowngrade();
            if(downgradedShape.type == 'Edge')
            {
                return (downgradedShape._offsetted(amount, type, onPlaneNormal) as Edge)._toWire();
            }

            // The kernel offsets outward with a positive amount. It can give more Wires: when the offset splits the Wire
            const kOffsetWires = this._kShape.offsetWire(amount, sharp);

            if (kOffsetWires.length === 0)
            {
                throw new Error('Wire::_offsetted: Offsetting failed. Check if the offset amount does not lead to self-intersection!')
            }

            offsetWire = ((kOffsetWires.length === 1)
                            ? new Wire()._fromKWire(kOffsetWires[0])
                            : new Shape()._fromKShape(this._k.makeCompound(kOffsetWires))) as Wire;
        }
        else
        {
            // offset open Wire: in its own plane, or the one given
            const normal:Array<number> = (onPlaneNormal as Vector)?.toArray()
                                            ?? this._plane()?.normal
                                            ?? this.workPlaneNormal()?.toArray()
                                            ?? [0,0,1];

            offsetWire = new Wire()._fromKWire(this._kOffsetOpen(amount, sharp, normal));

            // Test if -amount results in smaller Wire (only when its a open Wire)
            const growth = offsetWire.bbox().area() - this.bbox().area();
            if( (amount > 0 && growth < 0) || (amount < 0 && growth > 0) )
            {
                offsetWire = new Wire()._fromKWire(this._kOffsetOpen(-amount, sharp, normal)); // switch amount
            }
        }

        offsetWire._unifyDomain();

        return offsetWire;
    }

    /** Offset an open Wire in a plane (given by its normal) into a new kernel wire
     *  Every Edge is offset on its own: a Line moves sideways, an Arc gets another radius, any other curve
     *  becomes a spline through its offset points. Then every Edge is joined to the next:
     *  cut off where they cross, and where they come apart extended until they meet (sharp) or bridged with an arc around the corner
     *  @param amount  to the left of the Wire seen against the normal (along normal x direction), negative to the right
     */
    _kOffsetOpen(amount:number, sharp:boolean, normal:Array<number>):KShape
    {
        const POINTS_ON_OFFSET_CURVE = 32;
        const tolerance = this._k.SHAPE_TOLERANCE;

        if (Math.abs(amount) <= tolerance){ return this._kShape; }

        const planeNormal = vUnit(normal);
        const sidewaysAt = (tangent:ArrayLike<number>):Array<number> => vUnit(vCross(planeNormal, Array.from(tangent)));

        const offsetOfEdge = (kEdge:KShape):KShape|null =>
        {
            const start = Array.from(kEdge.start());
            const end = Array.from(kEdge.end());
            const kind = kEdge.geomType();

            if (kind === 'LINE')
            {
                const shift = vScale(sidewaysAt(kEdge.tangentAt(0)), amount);
                if (vLength(shift) <= tolerance)
                {
                    throw new Error(`Wire::_kOffsetOpen: Cannot offset an Edge that runs along the normal of the plane!`);
                }
                return this._k.makeLine(vAdd(start, shift), vAdd(end, shift));
            }

            if (kind === 'CIRCLE')
            {
                const circle = Array.from(kEdge.circle()); // center, normal, radius
                const center = circle.slice(0, 3);
                const radius = circle[6];
                // the radius grows when sideways is away from the center
                const awayFromCenter = vDot(sidewaysAt(kEdge.tangentAt(0)), vUnit(vSub(start, center)));
                const newRadius = radius + amount * Math.sign(awayFromCenter);
                if (newRadius <= tolerance){ return null; } // nothing left of this Edge

                const [newStart, newMiddle, newEnd] = [start, Array.from(kEdge.pointAt(0.5)), end]
                                                        .map(p => vAdd(center, vScale(vSub(p, center), newRadius/radius)));
                return this._k.makeArc(newStart, newMiddle, newEnd);
            }

            // any other curve
            const offsetCoords = Array.from({ length: POINTS_ON_OFFSET_CURVE + 1 }, (_, i) =>
            {
                const curve = Array.from(kEdge.curveAt(i/POINTS_ON_OFFSET_CURVE)); // point, unit tangent, ...
                return vAdd(curve.slice(0, 3), vScale(sidewaysAt(curve.slice(3, 6)), amount));
            }).flat();
            return this._k.makeSpline(offsetCoords, false);
        }

        // the offset Edges, each with the corner of this Wire it starts from
        const offsets = this._kShape.subShapes('Edge')
                            .map(kEdge => ({ kEdge: offsetOfEdge(kEdge), corner: Array.from(kEdge.start()) }))
                            .filter(o => o.kEdge !== null);

        if (offsets.length === 0)
        {
            throw new Error('Wire::_offsetted: Offsetting failed: nothing is left of the Wire. Check the offset amount!')
        }

        const kJoinedEdges = offsets.reduce((kDone:Array<KShape>, next) =>
        {
            if (kDone.length === 0){ return [next.kEdge]; }
            const kJoint = this._kJoinOffsetEdges(kDone[kDone.length-1], next.kEdge, next.corner, amount, sharp);
            return kDone.slice(0, -1).concat(kJoint);
        }, []);

        const kWires = this._chainKEdges(kJoinedEdges);
        if (kWires.length !== 1)
        {
            throw new Error('Wire::_offsetted: Offsetting failed. Check if the offset amount does not lead to self-intersection!')
        }
        return kWires[0];
    }

    /** Join two offset kernel edges that follow each other, at the corner of the original Wire between them.
     *  Returns the first one, a bridge between them if needed, and the second one */
    _kJoinOffsetEdges(kFirst:KShape, kSecond:KShape, corner:Array<number>, amount:number, sharp:boolean):Array<KShape>
    {
        const ALMOST_TURNED_BACK = Math.PI * 0.95; // no sharp corner on a turn sharper than this: it would be very far away
        const tolerance = this._k.SHAPE_TOLERANCE;

        const firstEnd = Array.from(kFirst.end());
        const secondStart = Array.from(kSecond.start());
        const nearestTo = (points:Array<Array<number>>, to:Array<number>) =>
                                [...points].sort((a, b) => vDistance(a, to) - vDistance(b, to))[0];
        // cut both edges at a point they share
        const cutAt = (kA:KShape, kB:KShape, point:Array<number>):Array<KShape>|null =>
        {
            const fractionOnA = kA.closestOnEdge(point)[0];
            const fractionOnB = kB.closestOnEdge(point)[0];
            return (fractionOnA > 0 && fractionOnB < 1) ? [kA.trimmed(0, fractionOnA), kB.trimmed(fractionOnB, 1)] : null;
        }

        // They still meet (the Wire runs smoothly through the corner)
        if (vDistance(firstEnd, secondStart) <= tolerance)
        {
            return [kFirst, kSecond];
        }

        // They cross (the inside of a corner): both end at the crossing
        const crossings = triples(kFirst.edgeIntersections(kSecond, tolerance));
        const kCut = (crossings.length > 0) ? cutAt(kFirst, kSecond, nearestTo(crossings, corner)) : null;
        if (kCut){ return kCut; }

        // They came apart (the outside of a corner)
        const firstDirection = Array.from(kFirst.tangentAt(1));
        const secondDirection = Array.from(kSecond.tangentAt(0));
        const turn = Math.acos(Math.max(-1, Math.min(1, vDot(firstDirection, secondDirection))));

        if (sharp && turn < ALMOST_TURNED_BACK)
        {
            // extend both along their own curve, far enough to meet
            const reach = Math.abs(amount) * (2 * Math.tan(turn/2) + 1);
            const kFirstLonger = this._kExtendedEdge(kFirst, reach, true);
            const kSecondLonger = this._kExtendedEdge(kSecond, reach, false);
            const meetings = (kFirstLonger && kSecondLonger) ? triples(kFirstLonger.edgeIntersections(kSecondLonger, tolerance)) : [];
            const kExtended = (meetings.length > 0) ? cutAt(kFirstLonger, kSecondLonger, nearestTo(meetings, corner)) : null;
            if (kExtended){ return kExtended; }
        }

        // Rounded (or no way to make it sharp): an arc around the corner from the one to the other
        const outward = vAdd(vSub(firstEnd, corner), vSub(secondStart, corner));
        const arcDirection = (vLength(outward) > tolerance) ? vUnit(outward) : firstDirection; // turned right back: over the top
        const arcMiddle = vAdd(corner, vScale(arcDirection, Math.abs(amount)));
        return [kFirst, this._k.makeArc(firstEnd, arcMiddle, secondStart), kSecond];
    }

    /** A kernel edge made longer along its own curve, at its end or at its start. Only a Line or an Arc can: null for others */
    _kExtendedEdge(kEdge:KShape, extraLength:number, atEnd:boolean):KShape|null
    {
        const MOST_OF_CIRCLE = 0.95; // an Arc is not extended into a full Circle
        const kind = kEdge.geomType();
        const length = kEdge.length();

        if (length <= 0 || !['LINE', 'CIRCLE'].includes(kind)){ return null; }

        const roomLeft = (kind === 'CIRCLE')
                            ? 2 * Math.PI * Array.from(kEdge.circle())[6] * MOST_OF_CIRCLE - length
                            : extraLength;
        const extraFraction = Math.min(extraLength, roomLeft) / length;

        if (extraFraction <= 0){ return null; }
        return (atEnd) ? kEdge.trimmed(0, 1 + extraFraction) : kEdge.trimmed(-extraFraction, 1);
    }


    /** Create a new version of current Wire that is parallel at a given distance */
    @flatSceneUpdate
    @checkInput([[Number,WIRE_OFFSET_AMOUNT],[String, WIRE_OFFSET_TYPE], ['PointLike',null]], ['auto', 'auto', 'Vector'])
    offset(amount?:number, type?:string, onPlaneNormal?:PointLike):Wire
    {
        const newWire = this._offsetted(amount, type, onPlaneNormal);
        this._fromKWire(newWire._kShape); // update Wire
        return this;
    }

    /** Extrude a Wire while rotating around the center with a given angle (private: without adding to Scene) */
    @checkInput([[Number,100],[Number, 360],['PointLike', null],['PointLike',[0,0,1]],[Boolean,false]],['auto','auto', 'Point', 'Vector','auto'])
    _twistExtruded(amount?:number, angle?:number, pivot?:PointLike, direction?:PointLike, lefthand?:boolean):ISolid
    {
        // The Wire is swept along a straight axis from the pivot, the extrusion amount long,
        // while it turns the given angle around that axis: counter clockwise seen against the direction, or clockwise when lefthand
        let pivotPoint = (pivot) ? (pivot as Point) : this.center();
        const axisStart = pivotPoint.toArray();
        const axisEnd = vAdd(axisStart, vScale(vUnit((direction as Vector).toArray()), amount));
        const kAxis = this._k.makeLine(axisStart, axisEnd);
        const twist = toRad(angle) * ((lefthand) ? -1 : 1);

        const kSolid = this._kShape.sweptTwisted(kAxis, twist);
        return new Shape()._fromKShape(kSolid) as Solid;
    }


    @checkInput([[Number,100],[Number, 360],['PointLike', null],['PointLike',[0,0,1]],[Boolean,false]],['auto','auto', 'Point', 'Vector','auto'])
    twistExtrude(amount?:number, angle?:number, pivot?:PointLike, direction?:PointLike, lefthand?:boolean):ISolid
    {
        let newSolid = this._twistExtruded(amount,angle,pivot,direction,lefthand)
        this.replaceShape(newSolid);
        return newSolid;
    }

    /** Create a new Wire by projecting this Wire onto another Shape
     *  either from one direction or concentric
     *  
     *  Returns a ShapeCollection with front and back groups
     * 
     *  TODO: When projecting on surface that has same dimensions as projecting Face results can wrong, 
     *          edges are added between front and back projection
     *  NOTE: Converted from code by Roger Maitland for CadQuery: https://github.com/CadQuery/cadquery/issues/562
     
     */
    @checkInput(['AnyShape', ['PointLike',null], ['PointLike', null]], ['auto','Vector', 'Vector'])
    _projectTo(other:AnyShape, direction:Vector, center?:Vector):ShapeCollection|null
    {
        if(['Vertex', 'Edge', 'Wire'].includes(other.type)){ throw new Error(`Wire._projectTo: Please supply a Face, Shell or Solid to project on!`);}
        // default direction: from center to center
        if(!direction)
        {
            direction = (other.center().distance(this.center()) > 0) ? other.center().toVector().subtract(this.center()).toVector() : null;
        }
    
        if(!direction && !center){ throw new Error(`Wire._projectTo: Please supply a PointLike for direction or center!`);}

        let onlyFront = false;
        // Face is OK, but we use a trick to convert to solid first by extruding away from projection and use front projection only
        if(other.type === 'Face')
        {
            const extrudeVec = (other.center().distance(this.center()) > 0) ? other.center().toVector().subtracted(this.center()) : direction ?? null;
            if(extrudeVec)
            {
                other = other._extruded(10, extrudeVec )
                onlyFront = true;
            }
            else {
                console.warn('Wire::projectTo: You provided a Face to project on, could not extrude it with direction or distance Vector. Projection with fail!')
            }
        }

        if (!direction)
        {
            throw new Error('Wire::projectTo: Projection from a center point is not available: give a direction');
        }
        // The wire swept along the direction, both ways and beyond both Shapes: where that
        // surface cuts the Faces of the other Shape is the projection
        const [b1, b2] = [this._kShape.bbox(), other._kShape.bbox()];
        const reach = Math.hypot(
            Math.max(b1[3], b2[3]) - Math.min(b1[0], b2[0]),
            Math.max(b1[4], b2[4]) - Math.min(b1[1], b2[1]),
            Math.max(b1[5], b2[5]) - Math.min(b1[2], b2[2])) + 1;
        const along = direction.normalized();
        const kSwept = this._kShape
            .transformed(trsfTranslation(along.scaled(-reach).toArray()))
            .extruded(along.scaled(2*reach).toArray());
        const kProjection = this._kSection(kSwept, other._kShape);
        const kProjectedWires:Array<KShape> = (kProjection)
            ? this._k.chainEdges(kProjection.subShapes('Edge'), this._k.SHAPE_TOLERANCE) : [];

        const projWires = kProjectedWires.map(kWire => new Wire()._fromKWire(kWire));

        const frontWires = [] as Array<Wire>;
        const backWires = [] as Array<Wire>;
        if (projWires.length > 1)
        {
            const projWireCenters = projWires.map(w => w.center().toVector())
            const projectionCenter = projWireCenters.reduce(
                    (v1,v2) => v1.added(v2), 
                    new Vector(0,0,0)).scaled(1/projWireCenters.length)
                
            const projWiresDirections:Array<Vector> = projWireCenters.map( c => projectionCenter.subtracted(c).normalized()); // Fixed from original code
            const directionNormalized:Vector = (direction) ? direction.normalized() : center.subtracted(projectionCenter).normalized();
            
            projWiresDirections.forEach((d,i) => 
            {
                if(d.dot(directionNormalized) > 0) // dot product > 0 means angle < 90
                {
                    frontWires.push(projWires[i]) 
                }
                else {
                    backWires.push(projWires[i])
                }
            })
        }
        else if (projWires.length === 1) 
        {
            frontWires.push(projWires[0]);
        }

        const c = new ShapeCollection().addGroup('front', frontWires);

        if(!onlyFront && backWires.length > 0){ c.addGroup('back', backWires) };
                        
        return (c.length > 0) ? c : null;
    }

    @checkInput(['AnyShape', ['PointLike',null], ['PointLike', null]], ['auto','Vector', 'Vector'])
    @sceneAdd
    projectTo(other:AnyShape, direction:Vector, center:Vector):ShapeCollection|null
    {
        return this._projectTo(other,direction,center);
    }

    /** Aligning linear Shapes to each other so they form a connected Line */
    @checkInput(['LinearShape','LinearShapeTail'],['auto','auto'])
    alignTo(other:LinearShape, pivot:LinearShapeTail='start', alignment:LinearShapeTail='end'):this
    {
        let destVec = other[alignment]().toVector(); // either end() or start()
        let origVec = this[pivot]().toVector(); // either end() or start()

        return this.move(destVec.subtracted(origVec));
    }

    /** Fillet Wire at given Vertices or all */
    @protectKernel('At least 2 Edges')
    @checkInput([[Number, WIRE_FILLET_RADIUS],['PointLikeOrVertexCollection',null]],['auto','VertexCollection'])
    fillet(radius?:number, at?:PointLikeOrVertexCollection )
    {
        /* IMPORTANT: Closing Wires to create Faces can quickly result in badly shaped Faces
            Especially when using it for local operations like fillet this will results in a lot of avoidable errors
            For example when closing Edge is parallel to another one (resulting in self-intersection)
            For filleting Wires we choose a different approach: converting every 2 Edges at fillet Vertex to triangle face
        */
        
        // check given vertices
        let filletVertices = at as VertexCollection;
        let allVertices = this.vertices();
        // an open Wire cannot be filleted at its start and end. A closed one has no loose ends: its first Vertex is done last (below)
        const closed = this.closed();
        let allowedVertices = closed ? allVertices.shallowCopy() : allVertices.shallowCopy().remove(this.start(), this.end());
        let checkedVertices = new VertexCollection();
        
        if (filletVertices && filletVertices.length > 0)
        {
            filletVertices.forEach(v => 
            {
                if (allowedVertices.has(v))
                {
                    checkedVertices.add(v);
                }
                else {
                    let equalVertex = allowedVertices.find( fv => fv.equals(v)); // also try to get original Vertex or Face based on equal geometry
                    if (equalVertex)
                    {
                        console.warn(`Wire::fillet: Added fillet Vertex "${v} because it's equal to one of the Vertices of this Wire!`);
                        checkedVertices.add(equalVertex);
                    }
                    else {
                        console.warn(`Wire::fillet: Ignored one Vertex "${v} that is not in the Wire or is at start or end!`);
                    }
                }
            })
        }
        else {
            checkedVertices = allowedVertices as VertexCollection;
        }
        
        // we iterate all fillet Vertices, find neighboring Edges, make triangle Face, fillet and add to Edges of new Wire
        let origEdges = this.edges();
        let filletEdges = new ShapeCollection();

        allVertices.forEach( (vertex,i) =>
        {

            // let i = allVertices.toArray().indexOf(allVertices.find(v => vertex.equals(v))); // NOTE: Vertices instances could not be the same, so need to use equals
            
            let doFillet = !this.start().equals(vertex) && !this.end().equals(vertex) && checkedVertices.find( cv => cv.equals(vertex)) != null;

            if (doFillet)
            {
                // NOTE: vertex can not be at end or start
                let e1 = (filletEdges.length == 0) ? origEdges[i-1] : filletEdges.last(); 
                let e2 = origEdges[i] as Edge;
                
                if (e1.length() > 0 && e2.length() > 0 && (e1.edgeType() == 'Line' && !e1.direction().equals(e2.direction())))
                {
                    // make Face from 2 Edges and fillet
                    let triangleFace = new Wire().fromEdges(e1,e2)._toFace();
                    let closingEdge = triangleFace.edges().filter( e => !e.equals(e1) && !e.equals(e2) )[0];
                    let localFilletVertex = triangleFace.vertices().find(v => v.equals(vertex));
                    triangleFace.fillet(radius, localFilletVertex);
                    let newFilletEdges = triangleFace.edges().filter( e => !e.equals(closingEdge));
                    // remove last after fillet because that Edge changed
                    // (on a closed Wire nothing was added yet at its second Vertex: its first Edge then comes with the fillet)
                    if (filletEdges.length > 0 && e1.equals(filletEdges.last()))
                    {
                        filletEdges.pop();
                    }
                    filletEdges.add(newFilletEdges);
                }
                else {
                    console.warn(`Wire::fillet: Skipped fillet Vertex at "${vertex}" because neighboring Edges are not suitable!`);
                }
            }
            else {
                // no fillet
                let noFilletEdges = new ShapeCollection();
                if(!this.start().equals(vertex))
                {
                    if(filletEdges.length == 0 )
                    {
                        noFilletEdges.add(origEdges[i-1]);
                    }
                }
                if(!this.end().equals(vertex))
                {
                    noFilletEdges.add(origEdges[i]);
                }
                
                filletEdges.add(noFilletEdges);
            }
        })
        
        // The first Vertex of a closed Wire lies between its last Edge and its first one. Both are in
        // the new Wire by now, trimmed where their other ends were filleted
        const first = this.start();
        if (closed && filletEdges.length > 2 && checkedVertices.find( cv => cv.equals(first)) != null)
        {
            const e1 = filletEdges.last() as Edge;
            const e2 = filletEdges.first() as Edge;

            if (e1.length() > 0 && e2.length() > 0 && e1.edgeType() == 'Line' && e2.edgeType() == 'Line' && !e1.direction().equals(e2.direction()))
            {
                const triangleFace = new Wire().fromEdges([e1, e2])._toFace();
                const closingEdge = triangleFace.edges().filter( e => !e.equals(e1) && !e.equals(e2) )[0];
                triangleFace.fillet(radius, triangleFace.vertices().find(v => v.equals(first)));
                const rounded = triangleFace.edges().filter( e => !e.equals(closingEdge));
                filletEdges = new ShapeCollection(filletEdges.toArray().slice(1, -1)).add(rounded);
            }
            else {
                console.warn(`Wire::fillet: Skipped fillet Vertex at "${first}" because neighboring Edges are not suitable!`);
            }
        }

        const newWire = new Wire().fromEdges(filletEdges);
        this._fromKWire(newWire._kShape, false); 

        return this;
    }

    /** Fillet Wire at given Vertices or all */
    @protectKernel('At least 2 Edges')
    @checkInput([[Number,WIRE_CHAMFER_DISTANCE],[Number,WIRE_CHAMFER_ANGLE],['PointLikeOrVertexCollection', null]],['auto','auto', 'VertexCollection', 'VertexCollection'])
    chamfer(distance?:number, angle?:number, vertices?:PointLikeOrVertexCollection )
    {
        // check given vertices
        let chamferVertices = vertices as VertexCollection;
        let allVertices = this.vertices()
        let allowedVertices = allVertices.shallowCopy().remove(this.start(), this.end()); // cannot do fillet at start and end Vertices
        let checkedVertices = new VertexCollection();
        
        if (chamferVertices && chamferVertices.length > 0)
        {
            chamferVertices.forEach(v => 
            {
                if (allowedVertices.has(v))
                {
                    checkedVertices.add(v);
                }
                else {
                    let equalVertex = allowedVertices.find( fv => fv.equals(v)); // also try to get original Vertex or Face based on equal geometry
                    if (equalVertex)
                    {
                        console.warn(`Wire::chamfer: Added chamfer Vertex "${v} because it's equal to one of the Vertices of this Wire!`);
                        checkedVertices.add(equalVertex);
                    }
                    else {
                        console.warn(`Wire::chamfer: Ignored one Vertex "${v} that is not in the Wire or is at start or end!`);
                    }
                }
            })
        }
        else {
            checkedVertices = allowedVertices as VertexCollection;
        }
        
        // we iterate all fillet Vertices, find neighboring Edges, make triangle Face, fillet and add to Edges of new Wire
        let origEdges = this.edges();
        let chamferEdges = new ShapeCollection();

        allVertices.forEach( vertex =>
        {

            let i = allVertices.toArray().indexOf(allVertices.find(v => vertex.equals(v))); // NOTE: Vertices instances could not be the same, so need to use equals
            
            let doFillet = !this.start().equals(vertex) && !this.end().equals(vertex) && checkedVertices.find( cv => cv.equals(vertex)) != null;

            if (doFillet)
            {
                // NOTE: vertex can not be at end or start
                let e1 = (chamferEdges.length == 0) ? origEdges[i-1] : chamferEdges.last(); 
                let e2 = origEdges[i] as Edge;
                
                if (e1.length() > 0 && e2.length() > 0 && (e1.edgeType() == 'Line' && !e1.direction().equals(e2.direction())))
                {
                    // make Face from 2 Edges and fillet
                    let triangleFace = new Wire().fromEdges(e1,e2)._toFace();
                    let closingEdge = triangleFace.edges().filter( e => !e.equals(e1) && !e.equals(e2) )[0];
                    let localFilletVertex = triangleFace.vertices().find(v => v.equals(vertex));
                    triangleFace.chamfer(distance, angle, localFilletVertex);
                    let newFilletEdges = triangleFace.edges().filter( e => !e.equals(closingEdge));
                    // remove last after fillet because that Edge changed
                    if (e1.equals(chamferEdges.last()))
                    {
                        chamferEdges.pop();
                    }
                    chamferEdges.add(newFilletEdges);
                }
                else {
                    console.warn(`Wire::chamfer: Skipped chamfer Vertex at "${vertex}" because neighboring Edges are not suitable!`);
                }
            }
            else {
                // no chamfer
                let noFilletEdges = new ShapeCollection();
                if(!this.start().equals(vertex))
                {
                    if(chamferEdges.length == 0 )
                    {
                        noFilletEdges.add(origEdges[i-1]);
                    }
                }
                if(!this.end().equals(vertex))
                {
                    noFilletEdges.add(origEdges[i]);
                }
                
                chamferEdges.add(noFilletEdges);
            }
        })
        
        const newWire = new Wire().fromEdges(chamferEdges);
        this._fromKWire(newWire._kShape, false); 

        return this;
    }

    //// CONTEXT PREDICATES ////

    @checkInput('LinearShape', 'auto')
    _intersectionsWithWire(other:Wire|Edge):ShapeCollection
    {
        // We use the intersection functions on Edges for now 
        let edges = this.edges();
        let otherEdges = (other instanceof Wire) ? other.edges() : [other as Edge];

        let intersections = { 'Vertex' : [], 'Edge' : [] }

        edges.forEach( e1 => 
            {
                otherEdges.forEach( e2 =>
                {
                   let intersectionShapes = e1._intersections(e2); // intersections return ShapeCollection or null

                   if (intersectionShapes != null)
                   {
                       // place in intersections lookup map
                       intersectionShapes.forEach( s => 
                       {
                           intersections[s.type].push(s);
                       })
                   }

                });
            }
        );

        // we clean up Vertices that are the same as Vertices in the Edges
        // TODO: move these aggregations methods to ShapeCollection
        // NOTE: Can unique be used?
        let uniqueVerts = [];
        intersections['Vertex'].forEach(v => {
            let vertexPresent = false;
            for (let c = 0; c < intersections['Edge'].length; c++)
            {
                let e = intersections['Edge'][c];
                if (e.hasVertex(v))
                {
                    vertexPresent = true;
                    break;
                }
            }
            if (!vertexPresent)
            {
                // this Vertex is not in any Edge
                // to be sure: also test for doubles
                let inUniqueVerts = false;
                for (let c = 0; c < uniqueVerts.length; c++)
                {
                    let uniqueVert = uniqueVerts[c];
                    if (uniqueVert.equals(v)){
                        inUniqueVerts = true;
                        break;
                    }
                }
                if (!inUniqueVerts){
                    uniqueVerts.push(v);
                }
            }
        });
        intersections['Vertex'] = uniqueVerts;

        // we now have intersecting Vertices and Edges: we need to check if Edges together form a Wire
        let combinedWireAndEdgesCollection = new ShapeCollection(intersections['Edge']).upgrade(); // return a ShapeCollection and try to join Shapes into higher order ones
        // remove Shapes that are contained by others. So in this case Edges that are contained by the resulting Wire
        combinedWireAndEdgesCollection._removeContained();
        
        return new ShapeCollection(intersections['Vertex']).add(combinedWireAndEdgesCollection);
           
    }

    //// SHAPE ANNOTATIONS API ////

    /** Simply generate dimension lines for all visible Edges in this Face 
     *  TODO: make sure offsets are right, skip same edges in boxes
    */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dimension(dim?:DimensionOptions):DimensionLine|Array<DimensionLine>
    {
        // centralized creation in the Annotator (see DimensionLine.fromShape)
        return hostAnnotator(this, 'Wire::dimension()').dimensionLine().fromShape(this, dim) as DimensionLine|Array<DimensionLine>;
    }

    /** Alias for dimension() */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dim(dim?:DimensionOptions):DimensionLine|Array<DimensionLine>
    {
        return this.dimension(dim);
    }

    //// UTILS ////

    // TO BE FASED OUT
    _hasClosingEdges():boolean
    {
        let edgesCollection = this.edges(); 
        
        return this.start().equals(this.end())
    }

    //// OUTPUT ////
    
    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Wire:${this.wireType()} numVertices="${this.vertices().length}" numEdges="${this.edges().length}" ${this.nodeString()}>`;
    }

    //// MESH-KERNEL API PARITY ////

    /** Fill this outline into a surface. Mesh-kernel name (a meshup Curve becomes a Polygon);
     *  on brep a Wire becomes a Face. */
    @sceneAdd
    toPolygon():AnyShape
    {
        return this.toFace();
    }

    /** The atomic segments of this Wire — its Edges. Mesh-kernel name. */
    @sceneCarry
    segments():ShapeCollection
    {
        return this.edges();
    }

    /** A single segment (or a range of them) by index. Negative indexes count from the end.
     *  One segment comes back as an Edge, several as a Wire — mirroring the mesh kernel,
     *  where a multi-span selection becomes a CompoundCurve. */
    @sceneAdd
    segment(fromIndex:number, toIndex?:number):AnyShape
    {
        const edges = this.edges().toArray() as Array<Edge>;
        const norm = (i:number) => (i < 0) ? edges.length + i : i;
        const from = norm(fromIndex);
        const to = norm(toIndex ?? fromIndex);

        const picked = edges.slice(Math.min(from,to), Math.max(from,to) + 1);
        if(picked.length === 0)
        {
            console.warn(`Wire::segment(): no segment at index ${fromIndex}. This Wire has ${edges.length}.`);
            return null;
        }
        return (picked.length === 1) ? picked[0] : new Wire().fromEdges(new ShapeCollection(picked));
    }

    /** Join another linear Shape onto this one, forming a single Wire. Mesh-kernel name. */
    @flatSceneUpdate
    @checkInput('LinearShape', 'auto')
    connect(other:LinearShape):this
    {
        // a Wire stays a Wire: this one becomes the joined one, as meshup's connect() mutates
        this._fromWire(Wire._connected(this, other));
        return this;
    }

    /** Two linear Shapes joined into one Wire, as meshup's Curve.connect() does: their end
     *  points are paired the way that gives the shortest total gap (the pairing whose lines do
     *  not cross), and a straight Edge bridges both pairs. Two lines side by side so become a
     *  closed outline. Shapes that already meet at an end are only joined. */
    static _connected(a:LinearShape, b:LinearShape):Wire
    {
        const [aStart, aEnd, bStart, bEnd] = [(a as any).start(), (a as any).end(), (b as any).start(), (b as any).end()]
                                                .map(p => new Point(p));
        const pairings = [[[aStart, bStart], [aEnd, bEnd]], [[aStart, bEnd], [aEnd, bStart]]];
        const gap = (pairing:Array<Array<Point>>) => pairing.reduce((sum, [p, q]) => sum + p.distance(q), 0);
        const best = (gap(pairings[0]) <= gap(pairings[1])) ? pairings[0] : pairings[1];
        const tol = (a as any)._k.SHAPE_TOLERANCE;
        // Shapes that already meet are only joined (an L stays open): bridging the other ends
        // too would close what nobody asked to close (meshup refuses that case altogether)
        const meet = best.some(([p, q]) => p.distance(q) <= tol);
        const bridges = meet ? [] : best.map(([p, q]) => new Edge().makeLine(p, q));
        return new Wire().fromEdges(new ShapeCollection([...(a as any).edges().toArray(), ...(b as any).edges().toArray(), ...bridges]));
    }

}