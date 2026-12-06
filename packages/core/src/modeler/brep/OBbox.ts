/**
 *      OBbox.ts - Orientated Orientated Bounding Box
 * */

import type { PointLike, MainAxis } from '.' // types
import { Point, Vector, Shape, Edge, Face, Solid, AnyShape } from '.'

import { roundToTolerance } from '.'
import { SHAPE_TOLERANCE } from './kernel'


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { checkInput } from './decorators'
import { addResultToScene, OBbox as MeshupOBbox } from '@archiyou/meshup'
import { trsfToLocal } from './kernel'

type Vec3 = [number, number, number];

const dot = (a:ArrayLike<number>, b:ArrayLike<number>):number => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];

/** The convex hull of 2D points, counter-clockwise (Andrew's monotone chain) */
function convexHull2D(points:Array<[number, number]>):Array<[number, number]>
{
    const sorted = [...points].sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const turn = (o:[number, number], a:[number, number], b:[number, number]) => (a[0] - o[0])*(b[1] - o[1]) - (a[1] - o[1])*(b[0] - o[0]);
    // one half of the hull: each point drops the earlier ones it would make turn right
    const chain = (pts:Array<[number, number]>) => pts.reduce((h:Array<[number, number]>, p) =>
    {
        const kept = h.slice();
        const keep = (arr:Array<[number, number]>):Array<[number, number]> =>
            (arr.length >= 2 && turn(arr[arr.length - 2], arr[arr.length - 1], p) <= 0) ? keep(arr.slice(0, -1)) : arr;
        return [...keep(kept), p];
    }, []);
    const lower = chain(sorted);
    const upper = chain(sorted.slice().reverse());
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export class OBbox
{
    //// PROPERTIES

    _geom:any;
    /** Center of the box */
    _center:[number,number,number] = [0,0,0];
    /** The three unit axes of the box: x, y, z */
    _axes:Array<[number,number,number]> = [[1,0,0],[0,1,0],[0,0,1]];
    /** Half of the size along each of the axes */
    _halfSizes:[number,number,number] = [0,0,0];

    position:Point; // center of obbox
    /** The Shape this OBbox was measured from - lets shape()/box()/rect()/line() land in its scene */
    _source:AnyShape = null;

    /** Create 2D or 3D Bbox from a Shape */
    constructor(shape:AnyShape)
    {
        if(shape)
        {
            this.create(shape)
        }
        else {
            console.warn(`OBbox(): Please supply a shape to create OBbox. Or set later with create(shape)`)
        }
    }

    create(shape:AnyShape):this
    {
        this._source = shape; // so shapes made from this OBbox can join the measured Shape's scene
        this._fromKOBbox(shape._kShape.obbox());

        // The kernel's axes are the principal axes of points on the Shape. These are not always
        // those of the smallest box (a beam cut at an angle): turn them to the smallest one.
        const points = this._pointsOf(shape);
        if (points.length >= 4)
        {
            this._setAxes(this._smallestBoxAxes(points, this._axes), points);
        }

        // Measure the Shape itself along the axes
        const [x, y, z] = this._axes;
        const b = shape._kShape.transformed(trsfToLocal([0,0,0], x, y, z)).bbox();
        const mid = [0,1,2].map(i => (b[i] + b[i + 3])/2);
        this._halfSizes = [0,1,2].map(i => (b[i + 3] - b[i])/2) as [number,number,number];
        this._center = [0,1,2].map(c => x[c]*mid[0] + y[c]*mid[1] + z[c]*mid[2]) as [number,number,number];
        this.position = this.center();
        return this;
    }

    /** Points on the Shape for finding its box: its tessellation and the polylines of its Edges */
    _pointsOf(shape:AnyShape):Array<Vec3>
    {
        const kShape = shape._kShape;
        const b = kShape.bbox();
        const size = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2], SHAPE_TOLERANCE);
        const deflection = size/200;
        const triples = (flat:ArrayLike<number>):Array<Vec3> =>
            Array.from({ length: Math.floor(flat.length/3) }, (_, i) => [flat[3*i], flat[3*i + 1], flat[3*i + 2]] as Vec3);
        const meshPoints = (() =>
        {
            try { return triples(kShape.tessellate(deflection, 0.5).positions()); }
            catch(e) { return []; } // no Faces
        })();
        const edgePoints = kShape.subShapes('Edge').flatMap(kEdge => triples(kEdge.polyline(deflection)));
        const vertexPoints = kShape.subShapes('Vertex').map(kVertex => Array.from(kVertex.bbox()).slice(0, 3) as Vec3);
        return [...meshPoints, ...edgePoints, ...vertexPoints];
    }

    /** The axes of the smallest box around the points, starting from the given (right-handed)
     *  frame: each round turns the frame about one of its axes to the smallest rectangle around
     *  the points seen along it (rotating calipers on their convex hull), while the box shrinks */
    _smallestBoxAxes(points:Array<Vec3>, start:Array<Vec3>):Array<Vec3>
    {
        const ROUNDS = 4;
        const volumeOf = (axes:Array<Vec3>) => axes.reduce((v, a) => v*Math.max(this._extentAlong(points, a), SHAPE_TOLERANCE), 1);
        type Round = { axes:Array<Vec3>, volume:number, done:boolean };
        const best = Array.from({ length: ROUNDS }).reduce<Round>((acc:Round) =>
        {
            if (acc.done){ return acc; }
            const winner = [0,1,2]
                .map(i => this._turnedToSmallestRect(points, acc.axes, i))
                .map(axes => ({ axes, volume: volumeOf(axes) }))
                .reduce((a, c) => (c.volume < a.volume) ? c : a);
            const better = winner.volume < acc.volume*(1 - 1e-9);
            return better ? { ...winner, done: false } : { ...acc, done: true };
        }, { axes: start, volume: volumeOf(start), done: false });
        return best.axes;
    }

    /** The frame turned about its axis i so that the other two span the smallest rectangle
     *  around the points projected on their plane */
    _turnedToSmallestRect(points:Array<Vec3>, axes:Array<Vec3>, i:number):Array<Vec3>
    {
        const [u, v] = [axes[(i + 1) % 3], axes[(i + 2) % 3]];
        const hull = convexHull2D(points.map(p => [dot(p, u), dot(p, v)] as [number, number]));
        if (hull.length < 3){ return axes; }
        // each side of the hull as a side of the rectangle: the one of least area
        const best = hull.map((p, k) =>
        {
            const q = hull[(k + 1) % hull.length];
            const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (len < 1e-12){ return { angle: 0, area: Infinity }; }
            const [cx, cy] = [(q[0] - p[0])/len, (q[1] - p[1])/len];
            const along = hull.map(h => h[0]*cx + h[1]*cy);
            const across = hull.map(h => -h[0]*cy + h[1]*cx);
            const area = (Math.max(...along) - Math.min(...along))*(Math.max(...across) - Math.min(...across));
            return { angle: Math.atan2(cy, cx), area };
        }).reduce((a, c) => (c.area < a.area) ? c : a);
        const [c, s] = [Math.cos(best.angle), Math.sin(best.angle)];
        const turned = [...axes];
        turned[(i + 1) % 3] = [0,1,2].map(k => c*u[k] + s*v[k]) as Vec3;
        turned[(i + 2) % 3] = [0,1,2].map(k => -s*u[k] + c*v[k]) as Vec3;
        return turned;
    }

    /** The size of the points along a direction */
    _extentAlong(points:Array<Vec3>, axis:Vec3):number
    {
        const along = points.map(p => dot(p, axis));
        return along.reduce((m, a) => Math.max(m, a), -Infinity) - along.reduce((m, a) => Math.min(m, a), Infinity);
    }

    /** Set the axes, the thinnest first, as a right-handed frame (see _fromKOBbox) */
    _setAxes(axes:Array<Vec3>, points:Array<Vec3>):this
    {
        const [x, y, z] = axes
            .map(dir => ({ dir, size: this._extentAlong(points, dir) }))
            .sort((a, c) => a.size - c.size)
            .map(a => a.dir);
        this._axes = [x, y, (dot(cross(x, y), z) < 0) ? [-z[0], -z[1], -z[2]] : z];
        return this;
    }

    /** Fill this OBbox from the 15 numbers the kernel measured on a shape:
     *  the center (3), the unit x, y and z axis (3 each) and the half sizes along them (3).
     *
     *  The axes are kept in the order smallest size first: width() is the thinnest side,
     *  height() the longest. They stay a right-handed frame: when sorting swaps two axes
     *  the last one is turned around.
     */
    _fromKOBbox(b:ArrayLike<number>):this
    {
        const n = Array.from(b);
        const axes = [0,1,2]
            .map(i => ({ dir: n.slice(3 + i*3, 6 + i*3) as [number,number,number], half: n[12 + i] }))
            .sort((a, c) => a.half - c.half);
        const [x, y, z] = axes.map(a => a.dir);
        const handedness = (x[1]*y[2] - x[2]*y[1])*z[0] + (x[2]*y[0] - x[0]*y[2])*z[1] + (x[0]*y[1] - x[1]*y[0])*z[2];

        this._center = [n[0], n[1], n[2]];
        this._axes = [x, y, (handedness < 0) ? [-z[0], -z[1], -z[2]] : z];
        this._halfSizes = axes.map(a => a.half) as [number,number,number];
        this.position = this.center();

        return this;
    }

    /** Put a Shape this OBbox just built into the measured Shape's scene (no-op when there is
     *  no source, or the source is standalone / tmp()). Mirrors meshup OBbox._attach(). */
    _attach<T>(shape:T):T
    {
        addResultToScene(this._source, shape);
        return shape;
    }

    /** Get center of Orientated Bounding Box */
    center():Point
    {
        return new Point(this._center).round();
    }

    /** Get corner Points of Bbox in global coordinate system */
    corners():Array<Point>
    {
        const xAxisWidthHalf = this.xDir().scaled(this.width()/2); // normal of OBbox x axis
        const yAxisDepthHalf = this.yDir().scaled(this.depth()/2); // 
        const zAxisHeightHalf = this.zDir().scaled(this.height()/2);

        return [
            this.center().moved(xAxisWidthHalf.reversed()).move(yAxisDepthHalf).move(zAxisHeightHalf), // in local: leftbottomfront
            this.center().moved(xAxisWidthHalf).move(yAxisDepthHalf).move(zAxisHeightHalf), // rightbottomfront
            this.center().moved(xAxisWidthHalf).move(yAxisDepthHalf.reversed()).move(zAxisHeightHalf), // rightbottomback
            this.center().moved(xAxisWidthHalf.reversed()).move(yAxisDepthHalf.reversed()).move(zAxisHeightHalf), // leftbottomback

            this.center().moved(xAxisWidthHalf.reversed()).move(yAxisDepthHalf).move(zAxisHeightHalf.reversed()), //  lefttopfront
            this.center().moved(xAxisWidthHalf).move(yAxisDepthHalf).move(zAxisHeightHalf.reversed()), // righttopfront
            this.center().moved(xAxisWidthHalf).move(yAxisDepthHalf.reversed()).move(zAxisHeightHalf.reversed()), // righttopback
            this.center().moved(xAxisWidthHalf.reversed()).move(yAxisDepthHalf.reversed()).move(zAxisHeightHalf.reversed()), // lefttopback
        ]
    }

    /** Return X axis normal of this OBbox, mostly along global x-axis */
    xDir():Vector
    {
        return new Point(this._axes[0]).round().toVector();
    }

    /** Return Y axis normal of this OBbox */
    yDir():Vector
    {
        return new Point(this._axes[1]).round().toVector();
    }

    /** Return Z axis normal of this OBbox */
    zDir():Vector
    {
         return new Point(this._axes[2]).round().toVector();
    }

    width():number
    {
        return roundToTolerance(this._halfSizes[0]*2)
    }

    depth():number
    {
        return roundToTolerance(this._halfSizes[1]*2)
    }

    height():number
    {
        return roundToTolerance(this._halfSizes[2]*2)
    }

    //// MESH-KERNEL VOCABULARY (meshup OBbox) ////
    /*  meshup sorts its principal axes by extent: axes()[0] is the longest side, length() its
        size, thickness() the smallest. This box keeps its own x/y/z order, so these
        sort on the way out. */

    /** The three box axes, longest extent first. */
    axes():[Vector, Vector, Vector]
    {
        return this._sortedAxes().map(a => a.dir) as [Vector, Vector, Vector];
    }

    /** The three full extents, longest first (meshup OBbox.size(), as [x, y, z] of that order). */
    size():Point
    {
        const s = this._sortedAxes().map(a => a.size);
        return new Point(s[0], s[1], s[2]);
    }

    /** The longest side. */
    length():number
    {
        return this.maxSize();
    }

    /** The smallest side. */
    thickness():number
    {
        return this.minSize();
    }

    /** Quaternion that turns this box's frame onto world XYZ: the longest side along +X, the
     *  middle one along +Y and the thinnest along +Z, as meshup OBbox.toOrthoQuaternion(), which
     *  the Layouter lays shapes flat with. With two equal sides the turn about the third is not unique. */
    toOrthoQuaternion():{ x:number, y:number, z:number, w:number }
    {
        const [x, y, z] = this.axes().map(a => a.normalized());
        const turned = (a:Vector, b:Vector) => [a.reversed(), b.reversed()];
        // right-handed, the thinnest side pointing up, the longest towards +X
        const [x1, y1] = [x, (x.crossed(y).dot(z) < 0) ? y.reversed() : y];
        const [x2, z2] = (z.dot(0, 0, 1) < 0) ? turned(x1, z) : [x1, z];
        const [x3, y3] = (x2.dot(1, 0, 0) < 0) ? turned(x2, y1) : [x2, y1];
        return MeshupOBbox.quaternionFromRotationMatrix(
            x3.x, x3.y, x3.z,
            y3.x, y3.y, y3.z,
            z2.x, z2.y, z2.z,
        );
    }

    private _sortedAxes():Array<{ dir:Vector, size:number }>
    {
        return [
            { dir: this.xDir(), size: this.width() },
            { dir: this.yDir(), size: this.depth() },
            { dir: this.zDir(), size: this.height() },
        ].sort((a, b) => b.size - a.size);
    }

    copy()
    {
        // TODO: For BBox compat
    }

    /** Get Point of left, front, bottom corner in global coordinate system */
    min():Point
    {
        return this.corners()[0]
    }

    @checkInput('MainAxis', 'auto')
    minAtAxis(a:MainAxis)
    {
        // TODO: For BBox compat
    }

    @checkInput('MainAxis', 'auto')
    maxAtAxis(a:MainAxis)
    {
        // TODO: For BBox compat
    }

    /** Get maximum point (right,top,back) */
    max():Point
    {
        return this.corners()[6]
    }

    minX():number
    {
        return this.min().x;
    }

    maxX():number
    {
        return this.max().x;
    }

    minY():number
    {
        return this.min().y;
    }

    maxY():number
    {
        return this.max().y;
    }

    minZ():number
    {
        return this.min().z;
    }

    maxZ():number
    {
        return this.max().z;
    }


    /** Maximum size of Bbox */
    maxSize():number
    {
        return [this.width(), this.height(),this.depth()].sort((a,b) => b - a )[0];
    }

    /** Maximum size of Bbox */
    minSize():number
    {
        return [this.width(), this.height(),this.depth()]
                    .sort((a,b) => a - b )
                    .filter(s => s !== 0)[0]; // 0 sizes (when Bbox is 2D/1D) are not used
    }

    /** Get frontal Face (3D) or Edge (2D) */
    front()//:Vertex|Edge|Face
    {
        // TODO
       // return this._getSide('front');
    }

    /** Get back Face (3D) or Edge (2D) */
    back()//:Vertex|Edge|Face
    {
        // TODO
       //return this._getSide('back');
    }

    /** Get left Face (3D) or Edge (2D) */
    left()//:Vertex|Edge|Face
    {
        // TODO
        //return this._getSide('left');
    }

    /** Get left Face (3D) or Edge (2D) */
    right()//:Vertex|Edge|Face
    {
        // TODO
        //return this._getSide('right');
    }

    /** Get left Face (3D) or Edge (2D) */
    top()//:Vertex|Edge|Face
    {
        // TODO
        //return this._getSide('top');
    }

    /** Get left Face (3D) or Edge (2D) */
    bottom()//:Vertex|Edge|Face
    {
        // TODO
        //return this._getSide('bottom');
    }

    /** Get one of the 8 Vertices of the Bbox 
     *  @param - a string like 'leftfront', 'bottomright'
     *  Order of sides does not matter
    */
    corner(where:string)//:Point // TODO: change to Point
    {
        // TODO
    }

    /** Get the diagonal of Orientated Bounding Box as Vertex (zero size Bbox) or Edge */
    diagonal()//:Vertex|Edge
    {
        // TODO
    }

    /** Get position of Bbox based on percentages of x,y,z */
    @checkInput('PointLike', 'Point')
    getPositionAtPerc(p:PointLike, ...args)//:Point
    {
        // TODO
    }

    /** Enlarge by offsetting current Bbox in all direction a given amount. Returns a new Bbox. */
    enlarged(amount:number)//:OBbox
    {
      // TODO
    }

    /** Return a new Bbox by adding another */
    added(other:OBbox)//:OBbox
    {
        // TODO
    }


    //// CALCULATED PROPERTIES ////

    /** Check if Orientated Bounding Box of zero size so a Point */
    isPoint():boolean
    {
        return (this.width() <= SHAPE_TOLERANCE 
                    && this.depth() <= SHAPE_TOLERANCE 
                    && this.height() <= SHAPE_TOLERANCE);
    }
    
    /** Check if Orientated Bounding Box is 2D */
    is2D():boolean
    {
        // IMPORTANT: Bbox can be pretty inaccurate! Sometimes 1 unit on each axis for flat Shapes.
        // We introduce this TOLERANCE_2D
        const TOLERANCE_2D = 0.4;
        
        return (this.width() <= TOLERANCE_2D + SHAPE_TOLERANCE 
                    || this.depth() <= TOLERANCE_2D + SHAPE_TOLERANCE 
                    || this.height() <= TOLERANCE_2D + SHAPE_TOLERANCE);
        
    }

    /** Check if Orientated Bounding Box is 3D */
    is3D()
    {
        const TOLERANCE_3D = 0.4;
        return this.width() > TOLERANCE_3D
                &&  this.depth() > TOLERANCE_3D
                &&  this.height() > TOLERANCE_3D
    }

    /** Checks if sizes along axis are zero */
    _sizesAreZero():Array<boolean|boolean|boolean>
    {
        const TOLERANCE = 0.4;
        return [
            (this.width() <= TOLERANCE + SHAPE_TOLERANCE),
            (this.depth() <= TOLERANCE + SHAPE_TOLERANCE), 
            (this.height() <= TOLERANCE + SHAPE_TOLERANCE)
        ];
    }

    /** Bbox has only one size dimension (the others are zero) */
    is1D():boolean
    {
        return this._sizesAreZero().filter(dim => dim).length === 2
    }

    /** The axis that is missing in 2D bbox */
    axisMissingIn2D():MainAxis|null
    {
        if(!this.is2D()){ return null;}

        if (this.height() <= SHAPE_TOLERANCE)
        {
            return 'z';
        }
        else if(this.width() <= SHAPE_TOLERANCE)
        {
            return 'x';
        }
        else {
            return 'y';
        }
    }

    /** Along what axis is this 1D Bbox */
    sizeAxis1D():MainAxis|null
    {
        if(!this.is1D()){ return null };
        const axisIndex = this._sizesAreZero().findIndex(isZero => !isZero);
        return (axisIndex !== -1) ? ['x','y','z'][axisIndex] as MainAxis : null;
    }

    /** Axis on which the bbox has a size */
    hasAxes():Array<MainAxis>
    {
        const axes:Array<MainAxis> = [];
        if(this.width() >= SHAPE_TOLERANCE){ axes.push('x'); }
        if(this.depth() >= SHAPE_TOLERANCE){  axes.push('y'); }
        if(this.height() >= SHAPE_TOLERANCE){ axes.push('z'); }
        return axes;
    }

    /** Get size of current Bbox along given axis */
    @checkInput([['MainAxis', 'x']], ['auto'])
    sizeAlongAxis(axis:MainAxis):number
    {
        const AXIS_TO_SIDE = { 
            x : 'width',
            y : 'depth',
            z : 'height',
        }

        return this[AXIS_TO_SIDE[axis]]();
    }   

    /** Get the real Shape of this Orientated Bounding Box, matching its dimensionality:
     *      3D => box Solid, 2D => rectangle Face, 1D => line Edge
     *  A zero-size (point) OBbox has no Shape and returns null.
     *  The result is added to the scene the measured Shape lives in - see _attach().
     */
    shape():Edge|Face|Solid|null
    {
        if(this.isPoint())
        {
            console.warn(`OBbox::shape(): OBbox has no size, so there is no Shape to make. Returned null`);
            return null;
        }

        return this._attach(this._shapeRaw());
    }

    /** The Shape of this OBbox without any scene bookkeeping - for measuring inside brep */
    _shapeRaw():Edge|Face|Solid|null
    {
        return (this.is1D()) ? this._lineRaw() :
                            (this.is2D()) ? this._rectRaw() : (this.is3D())
                                ? this._boxRaw() : null
    }

    /** Alias for shape() */
    toShape():Edge|Face|Solid|null
    {
        return this.shape();
    }

    /** Make Line from 1D Bbox */
    line():Edge|null
    {
        return this._attach(this._lineRaw());
    }

    _lineRaw():Edge|null
    {
        if(!this.is1D())
        { 
            console.warn(`Bbox::line: Bbox is not 1D, so can't turn into a single Line!`);
            return null; 
        }
        return new Edge().makeLine(this.min(), this.max());
    }

    /** Create 2D Rectangle Face from Bbox */
    rect():Face
    {
        return this._attach(this._rectRaw());
    }

    _rectRaw():Face
    {
        if(!this.is2D())
            {
                console.warn(`Bbox::rect: Bbox is not 2D, so can't turn into a rectangle Face!`);
                return null;
        }
        if(this._sizesAreZero().filter(isZero => isZero).length !== 1)
        {
            console.warn(`OBbox::rect(): OBbox has no two sides with a size, so it can't turn into a rectangle Face! Returned null`);
            return null;
        }

        /*  Ring of the 4 corners spanning the two axes that do have a size.
            NOTE: corners().slice(0,4) is only the ring in the xy plane of the OBbox frame.
            The flat axis of an OBbox is not its z axis (the thinnest side comes first),
            and on a Shape flat along x or y that ring collapses into a doubled line. */
        const halfDirs = [
            this.xDir().scaled(this.width()/2),
            this.yDir().scaled(this.depth()/2),
            this.zDir().scaled(this.height()/2),
        ];
        const flatAxisIndex = this._sizesAreZero().findIndex(isZero => isZero);
        const [u,v] = [0,1,2].filter(i => i !== flatAxisIndex).map(i => halfDirs[i]);
        const center = this.center();
        const corner = (su:number, sv:number):Point => center.moved(u.scaled(su)).move(v.scaled(sv));

        return new Face().fromVertices([ corner(-1,-1), corner(1,-1), corner(1,1), corner(-1,1) ]);
    }

    /** returns a Box Shape for this Bbox if not 2D, otherwise null */
    box():Solid|null
    {
        return this._attach(this._boxRaw());
    }

    _boxRaw():Solid|null
    {
        if(!this.is3D())
        { 
            console.warn(`Bbox::box: Bbox is not 3D, so can't turn into a Box!`);
            return null;
        }
        // the ring of corners at the far end of the z axis, pulled back along it over the full height
        return new Face().fromVertices(this.corners().slice(0,4))._extruded(this.height(), this.zDir().reversed())
    }   

    /** Return flipped Bbox that is mirrored in x-axis. For certain 2D ops */
    flippedY()//:Bbox
    {
        // TODO
    }

    /** Gets the Edge seperating width in two equal halves */
    widthHalfLine():Edge
    {
        const yDirWidthHalf = this.yDir().scaled(this.depth()/2);
        return new Edge().makeLine(
                this.center().moved(yDirWidthHalf.reversed()),
                this.center().moved(yDirWidthHalf),
                )
    }

    /** Gets the Edge seperating depth in two equal halves */
    depthHalfLine():Edge
    {
        // along the width; a flat box without width has it along its longest side
        const half = (this.width() > SHAPE_TOLERANCE) ? this.xDir().scaled(this.width()/2) : this.zDir().scaled(this.height()/2);
        return new Edge().makeLine(
                this.center().moved(half.reversed()),
                this.center().moved(half),
                )
    }

    /** Get Sub Shapes associated with given sides
        @param side - combinations of front|back|right|left|top|bottom
        NOTE: we use _getSide for now - but we might refactor
    */
    getSidesShape(sidesString:string)//:Face|Edge|Vertex
    {
        // TODO
    }

    /** Get individual Bbox side shapes based on sidestring
     *  @param sidesString any combination between front/back,left/right,top/bottom
     */
    _getIndividualSideShapes(sidesString:string)//:Record<Side,Face|Edge|Vertex>
    {
        // TODO
    }

    /** Get area of bbox */
    area():number|null
    {
        if(this.is2D())
        {
            return this._rectRaw().area();
        }
        else {
            return roundToTolerance(this._boxRaw().faces().toArray().reduce( (sum, f) => sum + f.area(), 0));
        }
    }

    volume():number|null
    {
        if(this.is3D())
        {
                return this._boxRaw().volume();
        }
        return null;
    }

    //// OPERATIONS / CHECKS ////

    contains(other:Shape)//:boolean
    {
        // TODO
    }

    _containsOBbox(other:OBbox)//:boolean
    {
        // TODO
    }

    //// DATA EXPORTS ////

    toData():Array<Array<number>>
    {
        return this.corners().map(c => c.toArray());
    }

    toString():string
    {
        return `OBbox<[${this.corners()}]`;
    }

    ///// UTILS ////

    /** Get side of OBbox - NOTE: Some sides can be zero length */
    _getSide(side:string)// :Vertex|Edge|Face
    {   
       // TODO
    }



}