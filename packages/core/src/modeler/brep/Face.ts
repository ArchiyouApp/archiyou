/** 
 * 
 *  Face.ts - A collection of Wires that form the (inner and outher) enclosure of a surface: together form a shell

 */

// constants
import { FACE_PLANE_WIDTH, FACE_PLANE_DEPTH, 
        FACE_PLANE_POSITION, FACE_PLANE_NORMAL, 
        FACE_BASEPLANE_AXIS, FACE_BASEPLANE_SIZE, 
        FACE_CIRCLE_RADIUS, FACE_EXTRUDE_AMOUNT, 
        FACE_OFFSET_AMOUNT, FACE_OFFSET_TYPE, 
        FACE_THICKEN_AMOUNT, FACE_THICKEN_DIRECTION, 
        FACE_LOFT_SOLID, FACE_NORMAL_EDGE_SIZE, 
        FACE_FILLET_RADIUS, FACE_CHAMFER_DISTANCE, 
        FACE_CHAMFER_ANGLE } from './constants'

import type { PointLike, Cursor, PointLikeSequence, MakeFaceInput, 
        AnyShape, Axis, ThickenDirection,
        PointLikeOrAnyShape, PointLikeOrVertexCollection,
        AnyShapeSequence, AnyShapeOrCollection, PointLikeOrAnyShapeOrCollectionOrSelectionString, 
        SelectionString,
        DimensionOptions } from './types'; 

// typeguards
import { isPointLike, isCoordArray, isPointLikeSequence, 
    isAnyShapeSequence, isAnyShape, isSelectionString
} from './typeguards'

import { Vector, Point, Shape, Vertex, Edge, Wire, Shell, Solid,
        ShapeCollection, VertexCollection } from '.'
import type { DimensionLine } from '../../annotator/AnnotatorDimensionLine'

import { flattenEntities, toRad, roundToTolerance } from '.' // utils

import { trsfIdentity, triples } from './kernel'
import type { KShape } from './kernel'

// this can disable TS errors when subclasses are not initialized yet
type IShell = Shell
type ISolid = Solid


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { sceneAdd, sceneCarry } from '@archiyou/meshup'
import { checkInput, protectKernel, flatSceneUpdate } from './decorators'
import { hostAnnotator } from './host'

type Vec3 = Array<number>

// Plain vector maths on [x,y,z] arrays
const vSub = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vAdd = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vDot = (a:ArrayLike<number>, b:ArrayLike<number>):number => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const vCross = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const vLength = (a:ArrayLike<number>):number => Math.hypot(a[0], a[1], a[2]);
const vScaled = (a:ArrayLike<number>, f:number):Vec3 => [a[0]*f, a[1]*f, a[2]*f];
const vUnit = (a:ArrayLike<number>):Vec3 => vScaled(a, 1 / (vLength(a) || 1));

/** The x and y axes of the plane with a given (unit) normal: the world x and y axes turned by
 *  the smallest rotation that takes +z to the normal, as the mesh kernel's plane() turns its
 *  rectangle (meshup Vector.rotationBetween). A normal straight down turns half a turn about y.
 *  The rotation is R = I + [w]× + [w]×²/(1 + c), with w = z × n and c = z · n. */
function planeAxes(n:Vec3):[Vec3, Vec3]
{
    const c = n[2];
    if (c > 1 - 1e-12) return [[1, 0, 0], [0, 1, 0]];
    if (c < -1 + 1e-12) return [[-1, 0, 0], [0, 1, 0]];
    const f = 1 / (1 + c);
    return [
        [1 - n[0]*n[0]*f, -n[0]*n[1]*f, -n[0]],
        [-n[0]*n[1]*f, 1 - n[1]*n[1]*f, -n[1]],
    ];
}

export class Face extends Shape
{

    /*
        Inherited from Obj:
            + _k
Inherited from Shape:
            + _kShape
            + _kId
    */

    constructor(entities?:any, ...args:Array<any>)
    {   
        super();

        if (entities)
        {
            let selectedEntities = (Array.isArray(entities) && !isCoordArray(entities)) ? (entities as Array<any>).concat(args) as Array<any>: [entities, ...args];
            selectedEntities = flattenEntities(selectedEntities); // NOTE: we could also use flattenEntitiesToArray
            
            this.fromAll(selectedEntities);   
        }
        else {
            //console.warn(`Face::constructor: Empty Shape created!`);
        }
    }

    /** Create Face from all kinds of inputs */
    @checkInput('MakeFaceInput', 'auto')
    fromAll(o:MakeFaceInput, ...args)
    {
        /* 
            We can create a Face from:
            - a Face - copy the Face
            - a Wire - with closing it
            - a series of Points (PointLikeSequence): Create a 2D/3D Line Wire and close 
            - a series of Edges in ShapeCollection or Array (AnyShapeSequence)

        */

        if (isAnyShape(o) && o.type == 'Face')
        {
            this._fromKFace( (o as unknown as Face).copy()._kShape);
        }
        else if(isAnyShape(o) && o.type == 'Wire')
        {
            this.fromWire(o as Wire);
        }
        else if (isPointLikeSequence(o))
        {
            let vertexCollection = new VertexCollection(o, ...args); // capture all as VertexCollection
            this.fromVertices(vertexCollection);
        }
        else if (isAnyShapeSequence(o)) // Array or ShapeCollection of Edges
        {
            let edgeCollection = new ShapeCollection(o).getShapesByType('Edge');
            this.fromEdges(edgeCollection);
        }
        else {
            console.error(`Face::fromAll: Could not make Face from input ${o}. Check if its a series of Points, a Wire, a Face or a series of Edges!`);
            return null;
        }

        return this;

    }
    
    //@cacheOperation
    /** Create Face from a Wire */
    @checkInput('Wire', 'Wire')
    fromWire(wire: Wire):Face|Shell
    {   
        wire.close();

        if (wire.planar())
        {
            try
            {
                this._fromKFace(this._k.makeFace(wire._kShape, []));
            }
            catch(e)
            {
                throw new Error(`Face::fromWire: Cannot build Face: "${e?.message ?? e}". Check if the Wire describes a space!`);
            }
            return this;
        }
        else
        {
            let wireEdges = wire.edges();
            if (wireEdges.length > 4)
            {
                throw new Error(`Face::fromWire: Cannot build non-planar Face with more than 4 Edges. Got ${wireEdges.length}`);
            }
            else {
                // use Shell.fromEdges to make non-planar Face
                const newShape = new Shell().fromEdges(wireEdges).checkDowngrade();
                this._fromKFace(newShape._kShape);

                if(newShape.type != 'Face')
                {
                    // !!!! This results in a Face class with a Shell Shape inside it !!!!
                    console.warn('Face::fromEdges: Non-planar Edges generated a Shell, not a Face. ')
                }

                return this;
            }

        }
    }

    /** Create a Face from Vertices */
    //@cacheOperation
    @checkInput('PointLikeSequence', 'VertexCollection')
    fromVertices(vertices:PointLikeSequence, ...args):Face // also get args for ex: Face.fromVertices([0,0,0],[100,0,0])
    {
        vertices = vertices as VertexCollection; // auto converted
        let wire = new Wire().fromVertices(vertices)
        wire.close();

        return this.fromWire(wire) as Face;
    }

    //@cacheOperation
    @checkInput('AnyShapeSequence', 'ShapeCollection')
    fromEdges(shapes:AnyShapeSequence, ...args):Face // also flat arguments Face.fromEdges(edge1,edge2)
    {
        // TODO: auto-connect Edges?
        shapes = shapes as ShapeCollection; // auto convert
        let edgeCollection = shapes.getShapesByType('Edge');

        if (edgeCollection.length == 0)
        {
            console.warn(`Face::fromEdges: Could not create Face from Edges. Please provide a Array or ShapeCollection of connected Edges!`);
            return null;
        }

        let wire = new Wire().fromEdges(edgeCollection);
        wire.close();
        return this.fromWire(wire) as Face;
    }

    /** Take a kernel Face as this Face
     *  @param round - kept for callers; the kernel's shapes need no rounding pass */
    _fromKFace(kFace:KShape, round:boolean=true):Face
    {
        if(!kFace)
        {
            throw new Error(`Face::_fromKFace: Could not make a valid Face. Check if the kernel Shape is not null!`)
        }
        this._clearKShape();
        this._kShape = kFace;
        this._kId = this._hashcode();

        return this;
    }

    //// CURSOR ////

    /** Generate Cursor */
    getCursor():Cursor
    {
        return { point: this.center(), direction: this.normalAt(this.center()) }
    }

    //// CREATION METHODS ////

    //@cacheOperation
    @checkInput([ [Number,FACE_PLANE_WIDTH], [Number, FACE_PLANE_DEPTH],  ['PointLike',FACE_PLANE_POSITION], ['PointLike',FACE_PLANE_NORMAL]],[Number, Number, 'Point', 'Vector'])
    makePlane(width?:number, depth?:number, position?:PointLike, normal?:PointLike):Face
    {
        // NOTE: When we use normals to rotate the plane the width and depth can be turned around. See also planeBetween.
        const origin = (position as Point).toArray(); // auto converted
        const n = vUnit((normal as Vector).toArray());
        const [xDir, yDir] = planeAxes(n);
        const corner = (u:number, v:number) => vAdd(origin, vAdd(vScaled(xDir, u), vScaled(yDir, v)));
        const w = width * 0.5;
        const d = depth * 0.5;

        // the rectangle runs counter-clockwise seen against the normal: the Face faces along it
        const kWire = this._k.makePolygon([...corner(-w, -d), ...corner(w, -d), ...corner(w, d), ...corner(-w, d)], true);
        this._fromKFace(this._k.makeFace(kWire, []));

        return this;

        // TODO: test for zero width/depth
    }

    /** Make a planar Face between two corner points, the mesh kernel's way (meshup
     *  Polygon.planeBetween / Curve.RectBetween): the base plane is the one the two points span
     *  least across, and the four corners are laid out from `from` along the plane's x axis
     *  first, so the face's NORMAL follows the corner order — planeBetween(a, b) and
     *  planeBetween(b, a) face the same way, but swapping only one coordinate flips it, exactly
     *  as on meshup. A fixed per-plane normal (what this did before) made the default extrude()
     *  go the other way for half the corner orders. */
    @checkInput([ 'PointLike', 'PointLike' ], ['Vector','Vector'])
    makePlaneBetween(from:PointLike, to:PointLike)
    {
        const BASE_PLANES:Record<string, { normal:[number,number,number], xDir:[number,number,number], yDir:[number,number,number] }> = {
            'xy': { normal: [0,0,1],  xDir: [1,0,0], yDir: [0,1,0] },
            'yz': { normal: [1,0,0],  xDir: [0,1,0], yDir: [0,0,1] },
            'xz': { normal: [0,-1,0], xDir: [1,0,0], yDir: [0,0,1] },
        }
        const a = from as Vector, b = to as Vector;
        const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y), dz = Math.abs(b.z - a.z);
        const plane = (dz <= dy && dz <= dx) ? 'xy' : (dy <= dx) ? 'xz' : 'yz';
        const def = BASE_PLANES[plane];
        const dot = (p:Vector, d:[number,number,number]) => p.x*d[0] + p.y*d[1] + p.z*d[2];

        const ax = dot(a, def.xDir), ay = dot(a, def.yDir), bx = dot(b, def.xDir), by = dot(b, def.yDir);
        const n = (dot(a, def.normal) + dot(b, def.normal)) / 2; // the plane sits between the points
        const toWorld = (u:number, v:number):[number,number,number] => [
            u*def.xDir[0] + v*def.yDir[0] + n*def.normal[0],
            u*def.xDir[1] + v*def.yDir[1] + n*def.normal[1],
            u*def.xDir[2] + v*def.yDir[2] + n*def.normal[2],
        ];
        if (Math.abs(ax - bx) < 1e-9 || Math.abs(ay - by) < 1e-9)
        {
            console.warn(`Face::makePlaneBetween: Can not make plane: the points do not span an area in the ${plane} plane!`);
            return null;
        }
        return this.fromVertices([toWorld(ax, ay), toWorld(bx, ay), toWorld(bx, by), toWorld(ax, by)]);
    }

    /** Make the base planes of the coordinate system
     *  @param axis can be 'z' for 'xy' plane, or directly 'xy'
    */
    //@cacheOperation
    @checkInput([['Axis', FACE_BASEPLANE_AXIS], [Number, FACE_BASEPLANE_SIZE]], ['auto','auto'] )
    makeBasePlane(axis?:Axis, size?:number)
    {
        // We work with the XY Plane as a basis, then simple transform it according to below settings
        const BASE_PLANES_ROTATIONS = {
            'xy' : { rotateAxis: 'x', angle: 0 }, 
            'xz' : { rotateAxis: 'x', angle: 90 }, 
            'yz' : { rotateAxis: 'y', angle: 90 },
            'z' : { rotateAxis: 'x' , angle: 0 }, // XY
            'x' : { rotateAxis: 'y' , angle: 90 }, // YZ
            'y' : { rotateAxis: 'x' , angle: 90 }, // XZ
        }
        
        axis = axis.toLowerCase() as Axis;

        let plane = this.makePlane(size, size);
        let rotation = BASE_PLANES_ROTATIONS[axis];
        return plane['rotate' + rotation.rotateAxis.toUpperCase()](rotation.angle);
    }

    /** Make a 2D plane from two coordinates. See makePlaneBetween for 3D */
    //@cacheOperation
    @checkInput(['PointLike','PointLike'],['Vector', 'Vector'])
    makeRectBetween(from:PointLike,to:PointLike):Face
    {
        let fromV = from as Vector; // auto converted
        let toV = to as Vector;
        
        let diagonalVec = toV.subtracted(fromV);
        let position = fromV.added(diagonalVec.scaled(0.5)).setZ(fromV.z);
        let width = Math.abs(diagonalVec.x);
        let depth = Math.abs(diagonalVec.y);

        if (width == 0 || depth == 0 )
        {
            console.error(`Face::makeRect: Please make sure the Rectangle has a width and depth on XY plane! Given width="${width}" and height="${depth}`);
            return null;
        }
        
        return this.makePlane(width, depth, position);

    }

    /** Create a circular Face with given radius (default:50) and center (default: [0,0,0]) */
    // NOTE: center defaults to the origin, like Edge.makeCircle — without a default,
    // `makeCircle(50)` was rejected as a missing argument.
    @checkInput([ [Number, FACE_CIRCLE_RADIUS ], ['PointLike', [0,0,0]] ], ['auto', 'Point'])
    makeCircle(radius?:number, center?:PointLike ):Face
    {
        const circleFace = new Face().fromWire(new Edge().makeCircle(radius, center)._toWire());
        this._fromKFace(circleFace._kShape);

        return this;
    }

    /** Make a Face that fills a closed chain of Edges that need not lie in one plane:
     *  a planar chain gives a planar Face, three or four Edges a smooth patch between them.
     *  NOTE: a non-planar boundary of more than four Edges is not supported */
    @checkInput(['AnyShapeOrCollection', ['PointLikeSequence', null], ['AnyShapeOrCollection',null]], ['ShapeCollection', 'auto', 'ShapeCollection'])
    makeNonPlanar(wireOrEdges:AnyShapeOrCollection, surfacePoints?:PointLikeSequence, holes?:AnyShapeOrCollection):this|AnyShapeOrCollection
    {
        const allEdges = new ShapeCollection();
        (wireOrEdges as ShapeCollection).forEach(s => { if(['Wire','Edge'].includes(s.type)){ allEdges.add(s.edges()) }}); // wireOrEdges auto converted to ShapeCollection

        const kWire = this._k.makeWire(allEdges.toArray().map(e => e._kShape));
        if (allEdges.length > 4 && kWire.plane().length === 0)
        {
            throw new Error(`Face::makeNonPlanar: Cannot fill a non-planar boundary of more than 4 Edges. Got ${allEdges.length}. Split the boundary into patches of 3 or 4 Edges!`);
        }

        const newShapeOrCollection = new Shape()._fromKShape(this._k.makeFilledFace(kWire));
        if(Shape.isShape(newShapeOrCollection) && (newShapeOrCollection as Shape).type === 'Face')
        {
            this._fromKFace((newShapeOrCollection as Shape)._kShape);
            return this;
        }
        else {
            console.warn(`Face::makeNonPlanar: Result not a Face. Returned new Shape or ShapeCOllection, but did not update original Face`)
            return newShapeOrCollection
        }
        // TODO: implement holes and surface points
    }

    /** Create Wire of Face without adding to scene */
    _toWire():Wire
    {
        return this.wires()[0];
    }

    @sceneAdd
    toWire():Wire
    {
        return this.wires()[0];
    }

    /** Create Shell with one Face */
    toShell():IShell
    {
        return new Shell().fromFaces([this], true) as Shell;
    }

    _toShellWhenKShell():Face|Shell
    {
        return (this.type === 'Shell') ? new Shell()._fromKShell(this._kShape) : this;
    }

    //// CALCULATED PROPERTIES ////

    /** Center of this surface (not its center of mass!) - Override center() of Shape because it results in weird results */
    center():Point
    {
        return this.surfaceCenter();
    }

    /** Check if this Face is planar */
    isPlanar():boolean
    {
        let w = this.wires();
        
        return (w.length > 0) ? w[0].planar() : false;
    }

    is2DXY(): boolean 
    {
        return this.vertices().every(v => (v as Vertex).z <= this._k.SHAPE_TOLERANCE)
    }

    /** Alias for isPlanar */
    planar():boolean
    {
        return this.isPlanar();
    }

    /** Get subtype of Face - used in Selectors */
    faceType():string
    {
        return (this.isPlanar()) ? 'Planar' : 'Curved';
    }

    outerWire():Wire
    {
        return new Wire()._fromKWire(this._kShape.outerWire());
    }

    innerWires():ShapeCollection
    {
        return new ShapeCollection(this._kShape.innerWires().map(kWire => new Wire()._fromKWire(kWire)));
    }

    //// THE MESH KERNEL'S NAMES (meshup Polygon) ////

    /** The length of the outer boundary */
    perimeter():number
    {
        return this.outerWire().length();
    }

    /** The edges of the holes in the Face, each as a closed Wire */
    holes():Array<Wire>
    {
        return this.innerWires().toArray() as Array<Wire>;
    }

    /** How many holes the Face has */
    holeCount():number
    {
        return this._kShape.innerWires().length;
    }

    /** Whether the Face has holes */
    hasHoles():boolean
    {
        return this.holeCount() > 0;
    }

    /** The outer boundary as a closed Wire (meshup Polygon.toCurve()) */
    toCurve():Wire
    {
        return this.outerWire();
    }

    /** Turn the Face to face the other way: the mesh kernel's name for reverse() */
    flip():this
    {
        this.reverse();
        return this;
    }

     /** Get min U, max U, min V and max V parameters of current Face */
    uvBounds()
    {
        return Array.from(this._kShape.uvBounds());
    }

    /** Reverse Face: it then faces the other way */
    reverse():Face
    {
        if (this._kShape.plane().length > 0)
        {
            // a planar Face faces the way its outer Wire turns: build it on the Wire run backwards
            const kFace = this._k.makeFace(this._kShape.outerWire().reversed(), this._kShape.innerWires());
            this._fromKFace(kFace);
        }
        else
        {
            // the same surface and boundary with the normal turned around
this._fromKFace(this._kShape.reversed());
        }
        return this;
    }

    /** Get uv paramaters at center of Face */
    uvCenter():Array<number>
    {
        let bounds = this.uvBounds();
        let uMid = bounds[0] + (bounds[1] - bounds[0])/2;
        let vMid = bounds[2] + (bounds[3] - bounds[2])/2;
        return [uMid, vMid];
    }

    /** Get center of this Face surface */
    surfaceCenter():Point
    {
        let uvCenter = this.uvCenter();
        return this.pointAtUv(uvCenter[0], uvCenter[1]);
    }

    /** The area centroid of this Face — what the mesh kernel calls the centre of a flat shape,
     *  and the pivot layflat() turns about. Differs from surfaceCenter() (the middle of the
     *  surface's uv range) on any face that is not a parallelogram. */
    _areaCentroid():Point
    {
        return new Point(Array.from(this._kShape.center()));
    }

    /** Get normal of Plane Face - use normalAt for curved surfaces */
    normal():Vector
    {
        if (!this.isPlanar())
        {
            console.warn(`Face::normal: Face is not planar. Use normalAt to get normal at specific location! Returned normal at first Vertex`);
        }

        // a planar Face has one normal; a curved one answers at its first Vertex
        const at = (this.isPlanar()) ? [] : (this.vertices().first() as Vertex).toArray();
        return new Vector(Array.from(this._kShape.normalAt(at)));
    }

    /** Get the normal at a certain Point location on the Face */
    @checkInput('PointLike','Point')
    normalAt(p:PointLike):Vector
    {
        const point = Point.fromPointLike(p); // auto converted by @checkInput

        if(point == null || !this._hasPoint(point.toArray()))
        {
            console.warn(`Face::normalAt: Given point ${point} does not lie on this Face! Returned null`);
            return null;
        }

        // the kernel answers at the point of the Face nearest the given one, pointing out of the material
        return new Vector(Array.from(this._kShape.normalAt(point.toArray())));
    }

    /** Get normal at given uv coordinates */
    @checkInput([Number,Number],[Number,Number])
    normalAtUv(u:number, v:number):Vector
    {
        // check if uv parameters are within bounds
        if(!this._testUvToBounds(u,v))
        {
            console.warn(`Face::normalAtUv: UV values [${u},${v}] are out of bounds! Returned null`);
            return null;
        }

        try
        {
            // already pointing out of the material: no orientation to correct
            return new Vector(Array.from(this._kShape.normalAt(this._kShape.pointAtUv(u, v))));
        }
        catch(e)
        {
            console.error(`Face::normalAtUv: Could not get normal of this Face.`)
            return null;
        }
    }

    /** Create a Edge for Planar Face Normal */
    @checkInput([Number,FACE_NORMAL_EDGE_SIZE], Number)
    normalEdge(size?:number)
    {
        return new Edge(this.center(), this.surfaceCenter().toVector().added(this.normal().scaled(size)))
    }

    /** Calculate the area of this Face */
    area():number
    {
        return roundToTolerance(this._kShape.area());
    }


    //// OPERATIONS ON FACE ////

    /** Rotate this Face to its normal is parallel to the given Vector */
    @checkInput(['PointLike',['PointLike', null]], ['Vector', 'auto'])
    rotateTo(vector:PointLike,pivot?:PointLike):Face
    {
        const toVec = (vector as Vector).normalize();
        const curNormal = this.normal();

        if (toVec.equals(curNormal))
        {
            // normal is already toVec
            return;
        }

        const angle = curNormal.angle(toVec);

        const rotationAxisVec = curNormal.crossed(toVec);
        const rotationPivot = (pivot as Point) || this.center();

        this.rotateAround(angle, rotationAxisVec, rotationPivot);

        return this;
    }

    /** Extrude a Face a certain amount into a given direction. (private: not added to Scene)
     *  This always creates a different type of Shape ( from Face to Solid ) to use extruded instead of extrude for now
    */
    @checkInput([ [Number, FACE_EXTRUDE_AMOUNT], ['PointLike',null]], [Number, 'auto']) // don't check direction
    _extruded(amount?:number, direction?:PointLike):ISolid
    {
        let directionVec= (direction) ? new Vector(direction) : this.normal();
        
        let extrudeVec = directionVec.normalized().scaled(amount);

        // A Face that is not planar gets its thickness along its own normals: the kernel
        // sweeps planar Faces only
        if (!this.isPlanar())
        {
            if (direction){ console.warn(`Face::_extruded: A Face that is not planar is thickened along its normals: direction is not used`); }
            const kThick = (amount > 0) ? this._kShape.thickened(amount, 0, false) : this._kShape.thickened(0, -amount, false);
            return new Solid()._fromKSolid(kThick);
        }

        let newSolid = new Solid()._fromKSolid(this._kFlatFace().extruded(extrudeVec.toArray()));

        return newSolid;
    }


    /** Same as extruded() but replaces old Shape with extruded one */
    @checkInput([ [Number, FACE_EXTRUDE_AMOUNT], ['PointLike',null]], [Number, 'auto']) // don't check direction
    extrude(amount?:number, direction?:PointLike):ISolid
    {
        let extrudedFace = this._extruded(amount, direction) as Solid;
        if (!extrudedFace)
        {
            console.error(`Face::extrude: Failed. Kept original Face. Check given amount (${amount}) and direction (${direction})`);
            return null;
        }

        this.replaceShape(extrudedFace, false); // not hidden with its outline (see Shape.extrude())
        this._inheritName(extrudedFace);
        return extrudedFace;
    }

    /** For consistency: Refer shell() to extrude() on Faces */
    @checkInput([[Number,FACE_EXTRUDE_AMOUNT]], ['auto'])
    shell(amount?:number):ISolid
    {
        console.warn(`Face::IShell: Shelling does not really work on Faces. Did an extrude instead!`)
        return this.extrude(amount);
    }


    /** Make a bigger (+amount) or smaller (-amount) Face (private). Its holes go along: they get
     *  smaller where the Face gets bigger. One without room left closes
     *  NOTE: onPlaneNormal is for consistency and does nothing
    */
    @checkInput([[Number,FACE_OFFSET_AMOUNT],[String, FACE_OFFSET_TYPE],['PointLike',null]], ['auto', 'auto', 'Vector'])
    _offsetted(amount?:number, type?:string, onPlaneNormal?:PointLike):this
    {
        if (!this.isPlanar())
        {
            console.warn(`Face::offsetted: Cannot offset non-planar Face! You can try to convert to Shell and offset.`);
            return this;
        }

        const outline = this._offsetRing(this._toWire(), amount, type);
        if(!outline)
        {
            console.warn(`Face::offsetted: The outline of the Face runs into itself at an offset of ${amount}. Returned copy of original`);
            return this._copy() as this; // avoid TS warning
        }

        const newFace = outline._copy() as this; // avoid TS warning
        const holes = this.holes()
                        .map(hole => this._offsetRing(hole, -amount, type))
                        .filter(hole => hole !== null);
        if (holes.length < this.holeCount())
        {
            console.warn(`Face::offsetted: ${this.holeCount() - holes.length} hole(s) without room at an offset of ${amount}: closed`);
        }
        if (holes.length === 0){ return newFace; }

        // bigger holes can run into each other and into the outline: what is left can be in pieces
        const left = newFace._subtracted(new ShapeCollection(holes)) as any;
        const pieces = ((left?.type === 'Face') ? [left] : new ShapeCollection(left).toArray().flatMap((s:any) => s.type === 'Face' ? [s] : s.faces().toArray()) as Array<Face>)
                        .sort((a, b) => b.area() - a.area());
        if (pieces.length === 0)
        {
            console.warn(`Face::offsetted: Nothing is left of the Face at an offset of ${amount}. Returned copy of original`);
            return this._copy() as this;
        }
        if (pieces.length > 1)
        {
            console.warn(`Face::offsetted: The Face falls apart into ${pieces.length} pieces: kept the largest`);
        }
        return pieces[0] as this;
    }

    /** What the outline or a hole of this Face bounds at a distance (positive is bigger). Null when
     *  there is no room for it: the kernel then turns the ring inside out, so that it comes closer to
     *  the original than the distance, or flattens it. */
    _offsetRing(ring:Wire, amount:number, type?:string):Face|null
    {
        try
        {
            const moved = ring._offsetted(amount, type);
            const tolerance = Math.max(this._k.SHAPE_TOLERANCE, Math.abs(amount) * 1e-6);
            const hasRoom = moved && this._k.distance(moved._kShape, ring._kShape)[0] >= Math.abs(amount) - tolerance;
            const region = hasRoom ? moved._toFace() : null;
            return (region && region.area() > tolerance * moved.length()) ? region : null;
        }
        catch(e)
        {
            return null; // nothing left of it
        }
    }


    /** Make the Face bigger (+amount) or smaller (-amount) */
    @flatSceneUpdate
    @checkInput([[Number,FACE_OFFSET_AMOUNT],[String, FACE_OFFSET_TYPE],['PointLike',null]], ['auto', 'auto', 'Vector'])
    offset(amount?:number, type?:string, onPlaneNormal?:PointLike):this
    {
       const offsetFace = this._offsetted(amount, type)

       if(!offsetFace)
       {
            console.warn(`Face::offset: Could not offset Face. Returned original!`);
       }
       else {
            this._updateFromKShape(offsetFace._kShape);
       }

       return this;
    }


    /** Thicken the Face a given amount and direction to create a Solid */
    @checkInput([ [Number,FACE_THICKEN_AMOUNT],['ThickenDirection',FACE_THICKEN_DIRECTION]], [Number, 'auto'])
    _thickened(amount?:number, direction?:ThickenDirection):ISolid
    {
        // This is actually extrude with extra alignments, we use the methods on Shell
        return this.toShell()._thickened(amount, direction);
    }
   

    /** Thicken current Face  */
    @checkInput([ [Number,FACE_THICKEN_AMOUNT],['ThickenDirection',FACE_THICKEN_DIRECTION]], [Number, 'auto'])
    thicken(amount?:number, direction?:ThickenDirection):ISolid
    {
        let thickenedShape = this._thickened(amount, direction);
        if (!thickenedShape)
        {
            console.error(`Face::thickened: Thickening failed. Face remains the same. Check given amount and direction.`)
            return null;
        }

        this.replaceShape(thickenedShape);
        return thickenedShape
    }

    /** Make a Shell or Solid by lofting outerWire of Face to other Wire Shapes  */
    @checkInput(['AnyShapeOrCollection', [Boolean, FACE_LOFT_SOLID ]], ['ShapeCollection', 'auto'])
    _lofted(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):IShell|Solid
    {
        let outerWire = this.outerWire();
        return outerWire._lofted(sections, solid); // already added to Scene
    }


    /** Loft current Face */
    @checkInput(['AnyShapeOrCollection', [Boolean, FACE_LOFT_SOLID ]], ['ShapeCollection', 'auto'])
    loft(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):IShell|Solid
    {
        let outerWire = this.outerWire();
        let loftedShape = outerWire._lofted(sections, solid);
        this.replaceShape(loftedShape);
        return loftedShape;
    }

    /** Extrude and twist a given amount of angles (private, without adding to scene ) */
    @checkInput([[Number,100],[Number, 360],['PointLike', null],['PointLike',[0,0,1]],[Boolean,false]],['auto','auto', 'Point', 'Vector','auto'])
    _twistExtruded(amount?:number, angle?:number, pivot?:PointLike, direction?:PointLike, lefthand?:boolean):ISolid
    {
        let outerSolid = this.outerWire()._twistExtruded(amount,angle,pivot,direction,lefthand);
        let innerSolids = this.innerWires().toArray().map( w => (w as Wire)._twistExtruded(amount,angle,pivot,direction,lefthand));
        
        if (innerSolids.length == 0 )
        {
            this.replaceShape(outerSolid)
            return outerSolid;
        }
        else {
            // subtract innerSolids from outerSolid
            let resultSolid = outerSolid;
            innerSolids.forEach( solid => resultSolid._subtracted(solid))
            return resultSolid;
        }
    }



    /** Extrude Face and rotate a given angle */
    @checkInput([[Number,100],[Number, 360],['PointLike', null],['PointLike',[0,0,1]],[Boolean,false]],['auto','auto', 'Point', 'Vector','auto'])
    twistExtrude(amount?:number, angle?:number, pivot?:PointLike, direction?:PointLike, lefthand?:boolean):ISolid
    {
       let resultSolid = this._twistExtruded(amount,angle,pivot,direction,lefthand);
       this.replaceShape(resultSolid);
       return resultSolid;
    }

    /** Round corners of Wire with given radius, at given Vertex (same or equals) or VertexCollection or all if given none */
    @protectKernel('Size of fillet may not exceed length of neighboring Edges')
    @checkInput([[Number,FACE_FILLET_RADIUS],['PointLikeOrAnyShapeOrCollectionOrSelectionString', null]],['auto','auto'])
    fillet(radius?:number, at?:PointLikeOrAnyShapeOrCollectionOrSelectionString )
    {
        if(this.isEmpty() || !this.planar())
        {
            console.warn(`Face::fillet: Cannot fillet a empty or non-planar Face!`);
            return;
        }
        
        // Fillet can either supply a SelectionString or Any Shape or Collection
        let filletVertices = new VertexCollection();
        let doCheck = true;
        if (at == null)
        {   
            filletVertices = this.vertices() as VertexCollection; // all
            doCheck = false;
        }
        if (isSelectionString(at))
        {
            let selectedShapes = this.select(at as SelectionString);
            if (selectedShapes == null)
            {
                console.warn(`No vertices found with selection string: "${at}. Fell back to all!`);
                filletVertices = this.vertices() as VertexCollection;
                doCheck = false;
            }
            else {
                filletVertices = selectedShapes.getSubShapes('Vertex') as VertexCollection;
            }
        }
        else // a Shape or Collection
        {
            filletVertices = new ShapeCollection(at).getSubShapes('Vertex') as VertexCollection;
        }

        // now start tests
        let checkedVertices = new ShapeCollection();
        let faceVertices = this.vertices();
        if (doCheck && filletVertices && filletVertices.length > 0)
        {
            
            filletVertices.forEach( v => 
            {
                if (faceVertices.has(v))
                {
                    checkedVertices.add(v);
                }
                else 
                {
                    let equalVertex = faceVertices.find( fv => fv.equals(v)); // also try to get original Vertex or Face based on equal geometry
                    if (equalVertex)
                    {
                        checkedVertices.add(equalVertex);
                    }
                    else {
                        console.warn(`Face::fillet: Skipped given Vertex "${v}": Is not part of current Face or does not equal a Vertex on Face!`);
                    }
                }
            })
        }
        else 
        {
            checkedVertices = filletVertices; // directly take filletVertices without testing
        }
        
        // one last test
        let filletAtVertices = ((checkedVertices && checkedVertices.length > 0) ? checkedVertices : faceVertices) as VertexCollection;
        filletAtVertices = filletAtVertices.unique() as VertexCollection; // remove double vertices for more robustness

        const corners = this._cornerPoints(this._kShape, filletAtVertices.toArray().map(v => (v as Vertex).toArray()));
        if (corners.length === 0)
        {
            console.warn(`Face::fillet: No corners to fillet at the given Vertices!`);
            return this;
        }

        try
        {
            const kFace = this._workedCorners(this._kFlatFace(), corners, Math.max(radius, 1), (prism, kEdges) => prism.filleted(radius, kEdges));
            this._fromKFace(kFace);
        }
        catch(e)
        {
            throw new Error(`Face::fillet: Could not fillet Face with radius ${radius}: "${e?.message ?? e}". Size of fillet may not exceed length of neighboring Edges`);
        }

        return this;
    }

    /** The given points that are real corners of a kernel Face: where two of its Edges meet
     *  (not the seam Vertex of a single closed Edge like a Circle) */
    _cornerPoints(kFace:KShape, points:Array<Array<number>>):Array<Array<number>>
    {
        const tol = this._k.SHAPE_TOLERANCE;
        const ends = kFace.subShapes('Edge').map(kEdge => [Array.from(kEdge.start()), Array.from(kEdge.end())]);
        const near = (a:ArrayLike<number>, b:ArrayLike<number>) => vLength(vSub(a, b)) < tol;
        return points.filter(p => ends.filter(([s, e]) => near(s, p) || near(e, p)).length >= 2);
    }

    /** Work the corners of a planar kernel Face with an operation on Solids (the kernel rounds
     *  and chamfers the Edges of Solids, not the corners of Faces): the Face is swept a little
     *  against its normal into a prism, the prism's Edges that stand on the corners are given
     *  to `work`, and the cap of the worked prism in the Face's own plane is the new Face.
     *  @returns a new kernel Face on its own (no part of the prism)
     */
    _workedCorners(kFace:KShape, corners:Array<Array<number>>, height:number, work:(prism:KShape, kEdges:Array<KShape>) => KShape):KShape
    {
        const tol = this._k.SHAPE_TOLERANCE;
        const normal = Array.from(kFace.normalAt([]));
        const origin = triples(kFace.plane())[0];
        const near = (a:ArrayLike<number>, b:ArrayLike<number>) => vLength(vSub(a, b)) < tol;

        // swept against the normal: the cap that stays in the Face's plane then faces as the Face does
        const prism = kFace.extruded(vScaled(normal, -height));
        const kEdges = prism.subShapes('Edge').filter(kEdge =>
        {
            const start = kEdge.start();
            const end = kEdge.end();
            const standing = kEdge.geomType() === 'LINE' && Math.abs(Math.abs(vDot(vUnit(vSub(end, start)), normal)) - 1) < 1e-6;
            return standing && corners.some(c => near(c, start) || near(c, end));
        });

        if (kEdges.length === 0)
        {
            throw new Error(`no corners of the Face found at the given points`);
        }

        const kCap = work(prism, kEdges).subShapes('Face').find(f =>
                        f.geomType() === 'PLANE'
                        && Math.abs(vDot(vSub(f.center(), origin), normal)) < tol
                        && vDot(f.normalAt([]), normal) > 0.99);
        if (!kCap)
        {
            throw new Error(`the worked Face could not be found`);
        }

        return kCap.transformed(trsfIdentity()); // a body of its own
    }

     /** Chamfer two connected Edges at given Vertex and with and angle of given Edge */
     @protectKernel('Size of chamfer may not exceed length of neighboring Edges')
     @checkInput([[Number,FACE_CHAMFER_DISTANCE],[Number,FACE_CHAMFER_ANGLE],['PointLikeOrVertexCollection', null],['AnyShapeOrCollection',null]],['auto','auto', 'VertexCollection', 'ShapeCollection'])
     chamfer(distance?:number, angle?:number, vertices?:PointLikeOrVertexCollection, edges?:ShapeCollection )
     {
         if(this.isEmpty() || !this.planar())
         {
             console.warn(`Face::chamfer: Cannot fillet a empty or non-planar Face!`);
             return;
         }

        // check given Vertex, otherwise all
        let chamferEdges = vertices as VertexCollection; // auto converted
        let faceVertices = this.vertices();
        let checkedVertices = new ShapeCollection();

        if (chamferEdges && chamferEdges.length > 0)
        {
            chamferEdges.forEach( v => 
            {
                if (faceVertices.has(v))
                {
                    checkedVertices.add(v);
                }
                else 
                {
                    let equalVertex = faceVertices.find( fv => fv.equals(v)); // also try to get original Vertex or Face based on equal geometry
                    if (equalVertex)
                    {
                        checkedVertices.add(equalVertex);
                    }
                    else {
                        console.warn(`Face::fillet: Skipped given Vertex "${v}": Is not part of current Face or does not equal a Vertex on Face!`);
                    }
                }
            })
        }
 
         let chamferAtVertices = ((checkedVertices && checkedVertices.length > 0) ? checkedVertices : this.vertices()) as VertexCollection;
 
         const tol = this._k.SHAPE_TOLERANCE;
         const near = (a:ArrayLike<number>, b:ArrayLike<number>) => vLength(vSub(a, b)) < tol;
         const angleRad = toRad(angle);

         // The corners are cut one after another: every cut gives a new Face, whose Edges are looked up again
         const kChamfered = chamferAtVertices.toArray().reduce( (kFace:KShape, vertex, i) =>
         {
             const corner = (vertex as Vertex).toArray();
             // the Edges of the Face at this corner, and their direction leaving it
             const atCorner = kFace.subShapes('Edge')
                                .map(kEdge => ({ kEdge: kEdge, atStart: near(kEdge.start(), corner), atEnd: near(kEdge.end(), corner) }))
                                .filter(e => e.atStart || e.atEnd)
                                .map(e => ({ ...e, leaving: (e.atStart) ? Array.from(e.kEdge.tangentAt(0)) : vScaled(e.kEdge.tangentAt(1), -1) }));

             if (atCorner.length < 2)
             {
                 console.warn(`Face::chamfer: Skipped Vertex "${vertex}": no corner of the Face there!`);
                 return kFace;
             }

             // The primary Edge: the given one if it really is at the corner, otherwise the Edge that arrives at the corner
             const givenEdge = (edges && edges[i] && ( edges[i].start().equals(vertex) || edges[i].end().equals(vertex))) ? edges[i] as Edge : null;
             const givenMid = (givenEdge) ? givenEdge._kShape.pointAt(0.5) : null;
             const primary = ((givenMid) ? atCorner.find(e => near(e.kEdge.pointAt(0.5), givenMid)) : null)
                                || atCorner.find(e => e.atEnd && !e.atStart)
                                || atCorner[0];
             const secondary = atCorner.find(e => e !== primary);

             // distance along the primary Edge, the chamfer line at the given angle to it:
             // that fixes the distance along the other Edge (sine rule in the cut off triangle)
             const cornerAngle = Math.acos(Math.max(-1, Math.min(1, vDot(primary.leaving, secondary.leaving))));
             if (cornerAngle + angleRad >= Math.PI - 1e-9)
             {
                 throw new Error(`Face::chamfer: A chamfer at angle ${angle} does not meet the other Edge at Vertex "${vertex}"`);
             }
             const otherDistance = distance * Math.sin(angleRad) / Math.sin(cornerAngle + angleRad);
             const height = Math.max(distance, otherDistance, 1);

             if (Math.abs(otherDistance - distance) < tol)
             {
                 return this._workedCorners(kFace, [corner], height, (prism, kEdges) => prism.chamfered(distance, -1, kEdges));
             }

             // Two different distances: the kernel does not say which side gets the first one,
             // so check where the cut meets the primary Edge and turn the distances around if needed
             const fraction = distance / primary.kEdge.length();
             const onPrimary = primary.kEdge.pointAt((primary.atStart) ? fraction : 1 - fraction);
             const candidates = [[distance, otherDistance], [otherDistance, distance]]
                                    .map(([d1, d2]) => this._workedCorners(kFace, [corner], height, (prism, kEdges) => prism.chamfered(d1, d2, kEdges)));
             return candidates.find(kCandidate => kCandidate.subShapes('Vertex').some(kVertex => near(kVertex.center(), onPrimary)))
                        || candidates[0];

         }, this._kFlatFace());

         this._fromKFace(kChamfered);

         return this;
    }

    /** Create a new Face by projecting current onto another Face, Shell or Solid 
     *   NOTE: converted from code by Roger Maitland for CadQuery: https://github.com/CadQuery/cadquery/issues/562
     *   TODO: FINISH
    */
    
    @checkInput(['AnyShape', ['PointLike',null], ['PointLike', null]], ['auto','Vector', 'Vector'])
    _projectTo(other:AnyShape, direction:Vector, center?:Vector):null|ShapeCollection
    {
        if(!direction && !center){ throw new Error(`Wire._projectTo: Please supply a PointLike for direction or center!`);}
        if(['Vertex', 'Edge', 'Wire'].includes(other.type)){ throw new Error(`Wire._projectTo: Please supply a Face, Shell or Solid to project on!`);}

        const projOuterWires = this.outerWire();
        const projInnerWires = this.innerWires()

        return null
    }


    //// SPECIFIC METHODS ON FACE ====

    _intersectionsWithFace(other:Face):Shape|Vertex|Edge|Vertex|Face|ShapeCollection
    {
        const tol = this._k.SHAPE_TOLERANCE;
        const a = this._kShape;
        const b = other._kShape;
        const planeA = triples(a.plane());
        const planeB = triples(b.plane());

        if (planeA.length === 0 || planeB.length === 0)
        {
            // the curves where the two surfaces meet, trimmed to both Faces
const kSection = this._kSection(a, b);
            return (kSection) ? new Shape()._fromKShape(kSection) : null;
        }

        const [originA, normalA] = planeA;
        const [originB, normalB] = planeB;
        const lineDir = vCross(normalA, normalB);

        if (vLength(lineDir) < 1e-9)
        {
            // parallel planes: Faces in the same plane share an area, others nothing
            if (Math.abs(vDot(vSub(originB, originA), normalA)) > tol){ return null; }
            return new Shape()._fromKShape(this._k.common(a, [b]));
        }

        // Two planes meet in a line: take a piece of it longer than this Face,
        // and keep what lies in this Face and then in the other
        const dir = vUnit(lineDir);
        const inA = vCross(normalA, dir); // in plane A, square to the line
        const onLine = vAdd(originA, vScaled(inA, vDot(vSub(originB, originA), normalB) / vDot(inA, normalB)));
        const bbox = a.bbox();
        const reach = vLength(vSub(onLine, [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2]))
                        + vLength(vSub([bbox[3], bbox[4], bbox[5]], [bbox[0], bbox[1], bbox[2]])) + 1;
        const kLine = this._k.makeLine(vAdd(onLine, vScaled(dir, -reach)), vAdd(onLine, vScaled(dir, reach)));

        const kInThis = this._k.common(kLine, [a]);
        const kPieces = kInThis.subShapes('Edge');
        const kShared = (kPieces.length > 0)
                            ? kPieces.map(kPiece => this._k.common(kPiece, [b]))
                                .flatMap(kPart => (kPart.subShapes('Edge').length > 0) ? kPart.subShapes('Edge') : kPart.subShapes('Vertex'))
                            : kInThis.subShapes('Vertex').filter(kVertex => this._k.distance(kVertex, b)[0] < tol); // the line only touches this Face

        const intersectionShapes = new ShapeCollection(
                kShared.map(k => (k.shapeType() === 'Edge') ? new Edge()._fromKEdge(k) : new Vertex()._fromKVertex(k)));

        return intersectionShapes.collapse();

    }

    //// FACE SPECIFIC CALCULATED PROPERTIES ////

   @checkInput([Number,Number],[Number,Number])
   _testUvToBounds(u:number, v:number):boolean
    {
        let bounds = this.uvBounds();
        return (u >= bounds[0] && u <= bounds[1] && v >= bounds[2] && v <= bounds[3])
    }

    /** The kernel Face of this Face, on a plane whenever it is flat: the kernel holds some flat
     *  Faces (that of an extruded line) on another kind of surface, and sweeps only Faces on a plane.
     *  Such a Face is built again from its Wires, facing the same way. Others are given as they are. */
    _kFlatFace():KShape
    {
        const kFace = this._kShape;
        if (kFace.geomType() === 'PLANE' || kFace.plane().length === 0)
        {
            return kFace;
        }
        const normal = kFace.normalAt([]);
        const kRebuilt = this._k.makeFace(kFace.outerWire(), kFace.innerWires());
        return (vDot(kRebuilt.normalAt([]), normal) > 0)
                    ? kRebuilt
                    : this._k.makeFace(kFace.outerWire().reversed(), kFace.innerWires());
    }

    /** Whether a point lies on this Face (within tolerance) */
    _hasPoint(point:Array<number>):boolean
    {
        return this._k.distance(this._k.makeVertex(point[0], point[1], point[2]), this._kShape)[0] <= this._k.SHAPE_TOLERANCE;
    }

    /** Get position Vector at UV coords */
    @checkInput([Number,Number],[Number, Number])
    pointAtUv(u:number, v:number):Point
    {
        return new Point(Array.from(this._kShape.pointAtUv(u, v)));
    }

    /** Get UV coordinates of point on Face */
    @checkInput('PointLike', 'Vertex')
    uvAt(point:PointLike):Array<number>
    {
        let vertex= point as Vertex; // auto converted
        
        if(!this._hasPoint(vertex.toArray()))
        {
            console.error(`Face::uvAt: Point ${vertex} is not on this Face!`);
            return null;
        }
        
        // the surface parameters of the point of the Face nearest the given one
        let uv = Array.from(this._kShape.uvAt(vertex.toArray()));

        if (!uv || uv[0] == null || uv[1] == null )
        {
            console.warn(`uvAt: Given point [${vertex.toArray()}] not on Face!`);
            return null;
        }

        // check if its within bounds
        let bounds = this.uvBounds();
        uv[0] = (uv[0] < bounds[0]) ? bounds[0] : uv[0];
        uv[0] = (uv[0] > bounds[1]) ? bounds[1] : uv[0];
        uv[1] = (uv[1] < bounds[2]) ? bounds[2] : uv[1];
        uv[1] = (uv[1] > bounds[3]) ? bounds[3] : uv[1];
        
        return uv;
    }

    //// PREDICATES RELATED TO OTHER SHAPES ////

    /** Check if a given Point or Shape can be considered parallel to current Face */
    @checkInput('PointLikeOrAnyShape', 'auto')
    parallel(other:PointLikeOrAnyShape):boolean
    {
        const NOT_WORKING_TYPES = [ 'Vertex', 'Edge', 'Wire', 'Shell', 'Solid'];

        if ( isAnyShape(other) && NOT_WORKING_TYPES.includes((other as Shape).type) )
        {
            console.warn(`Face::parallel: Parallel to Shape of type "${(other as Shape).type}" does not really make sense!`);
            return false;
        }

        if (isPointLike(other))
        {
            if (this.isPlanar())
            {
                return this.normal().equals(new Vector(other as PointLike).normalized());
            }
            else {
                return false;
            }
        }
        else if ( isAnyShape(other) && (other as AnyShape).type == 'Face' )
        {
            if ( this.isPlanar() && ( other as Face).isPlanar() )
            {
                return this.normal().equals( (other as Face).normal());
            }
            else {
                console.warn(`Face::parallel: **** NOT IMPLEMENTED: advanced Faces parallel ****`);
                return false;
            }
        }

        return false;
    }
    
    /** Check if this Face is orthogonal (parallel with one of the base planes) */
    orthogonal():boolean
    {
        const AXIS = [[1,0,0],[0,1,0],[0,0,1],[-1,0,0],[0,-1,0],[0,0,-1]]; // all axis Vectors

        if (!this.isPlanar())
        {
            return false; // curved surfaces cannot be orthogonal
        }

        // A planar Face has the same normal everywhere: take it at the centre of the UV bounds.
        // normal() finds it through the first Vertex, which costs an intersection and a projection.
        const [u, v] = this.uvCenter();
        const normal = this.normalAtUv(u, v);
        return normal != null && AXIS.find( axisNormal => normal.round().equals(new Vector(axisNormal))) != undefined;
    }

    //// SHAPE ANNOTATIONS API ////

    /** Simply generate dimension lines for all visible Edges in this Face 
     *  TODO: make sure offsets are right, skip same edges in boxes
    */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dimension(dim?:DimensionOptions):DimensionLine|Array<DimensionLine>
    {
        // centralized creation in the Annotator (see DimensionLine.fromShape)
        return hostAnnotator(this, 'Face::dimension()').dimensionLine().fromShape(this, dim) as DimensionLine|Array<DimensionLine>;
    }

    /** Alias for dimension() */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dim(dim?:DimensionOptions):DimensionLine|Array<DimensionLine>
    {
        return this.dimension(dim);
    }

    //// OUTPUT ////
    
    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Face:${this.faceType()} numVertices="${this.vertices().length}" numEdges="${this.edges().length}" ${this.nodeString()}>`;
    }


}