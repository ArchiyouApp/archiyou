/**
 * 
 *  Archiyou Point
 *      A very basic mathematical construct that serves as parent of Vector and Vertex
 *      
 *      It's also an important part of working with coordinates and thus geometry
 *      So it contains a lot of logic to parse multiple inputs into a Point:
 *      - Numbers Point(x,y)
 *      - Array [x,y,z]
 *      - or instances of Point, Vector or Vertex
 *      - It also supports relative coordinates: Point('+10',0,0) either from origin (if single Point) or from last Point in sequences
 *      
 *      Code structure and relations:
 *        - Although this class does most of the work, PointLike and IsPointLike in typings handles first stage of input checking and typing
 *        - Vector and Vertex extend the Point class
 */

import type { MainAxis, PointLike, PolarCoord, 
    Cursor, AnyShapeOrCollection, Plane } from '.' // types

import { AXIS_TO_VECS } from './constants' // see typeguards
import { isPointLike, isCoord, isAxis, isCursor} from './typeguards'

import { Vector, Vertex, Edge, ShapeCollection } from '.'

import { isRelativeCartesianCoordString, parseRelativePolarCoordString, relativeCoordToNumber, roundToTolerance} from '.' // utils

import { SHAPE_TOLERANCE } from './kernel'


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { checkInput } from './decorators'

export class Point
{  
    _x = 0;
    _y = 0;
    _z = 0;
    _cursor:Cursor; // { point, direction }

    //// CREATION METHODS ////
    constructor (p?:PointLike, ...args)
    {
        // IMPORTANT: this method always creates a Point, default is [0,0,0]
        this.fromPointLike(p, ...args); 
    }

    /* Test if a given object is a Point */
    static isPoint(obj:any):boolean
    {
        return (!obj) ? false : (obj instanceof Point);
    }

    /** Create a Point from a PointLike (see typings.ts) */
    // NOTE: allow everything coming in here
    fromPointLike( xp?:PointLike, y?:number, z?:number): Point | Vector
    {
        const p = ((y ?? true) || (z ?? true)) ? xp : [xp, y || 0, z || 0]; // if y and z are given, we assume first argument is x and not a PointLike

        if (p === null || p === undefined)
        {
            // new Point() or new Vector() is handy to have default to [0,0,0]
            return this;
        }
        else if(isPointLike(p))
        {
            // an instance of a PointLike Class
            let anyPoint = p as any;
            // direct instances
            if (anyPoint instanceof Point || anyPoint instanceof Vector || anyPoint instanceof Vertex)
            {
                this._x = anyPoint.x;
                this._y = anyPoint.y;
                this._z = anyPoint.z;
                return this;
            }
            // Array of at least one number or string with relative coord, the rest will be 0
            else if (Array.isArray(p) && isCoord(p[0]))
            {
                let pointArr = [0,0,0].map( (v,i) =>  p[i] ?? v ); // default value (0) or value in given array p
                let pointArrChecked = this._arrayResolveRelativeCoordinates(pointArr);
                [this._x,this._y,this._z] = pointArrChecked;
                return this;
            }
            // Given one or more coordinates (number and relative coord strings) in arguments
            else if(isCoord(p)) 
            {
                // just one or more coords in arguments
                let pointArrChecked = this._arrayResolveRelativeCoordinates([p, y || 0, z || 0]);
                [this._x,this._y,this._z] = pointArrChecked;
                return this;
            }
            else if(isAxis(p))
            {
                [this._x,this._y,this._z] = AXIS_TO_VECS[p];
                return this;
            }
            // Anything else carrying x/y/z: a meshup Point/Vector/Vertex, or a plain {x,y,z}.
            // This is what lets mesh-kernel points be handed straight to brep methods.
            else if(typeof anyPoint === 'object' && anyPoint !== null
                    && typeof anyPoint.x === 'number' && typeof anyPoint.y === 'number')
            {
                this._x = anyPoint.x;
                this._y = anyPoint.y;
                this._z = anyPoint.z ?? 0; // z is optional, matching the meshup contract
                return this;
            }
            else {
                console.error(`Point::toPoint: Could not create a Point from input "${p}. This error should not occur: Check isPointLike method`);
                return null;
            }
        }
        else 
        {
            // NOTE: error message is generated from isPointLike()
            console.error(`fromPointLike: Could not make Point from input "${p}"`);
            return null; 
        }

    }

    /** Set cursor on this Point instance, so we can make relative coords */
    cursor(cursor:Point|Cursor):Point
    {
        
        this._cursor = (isCursor(cursor)) ? cursor : (Point.isPoint(cursor)) ? { point: cursor, direction: new Vector(1,0,0) } : null;

        if (!this._cursor)
        {
            console.warn(`Point::cursor: Invalid cursor "${cursor}". Defaulted to [0,0,0]`);
            this._cursor = { point : new Point() };
        }
        
        return this;
    }
    
    /** Class method */
    static fromPointLike(v:any, ...args):Point
    {
        return new Point().fromPointLike(v, ...args);
    }

    //// SETTING PROPERTIES ////

    get x()
    {
        return this._x;
    }

    get y()
    {
        return this._y;
    }

    get z()
    {
        return this._z;
    }

    set x(x:number)
    {
        this.setX(x);
    }

    set y(y:number)
    {
        this.setY(y);
    }

    set z(z:number)
    {
        this.setZ(z);
    }

    /** Sets x,y,z components of Point  */
    @checkInput( 'PointLike', 'Point')
    set(point:PointLike, ...args):Point // NOTE: args to signify that checkInput will gather them and avoid TS warnings
    {
        point = point as Point; 
        this.setX(point.x);
        this.setY(point.y);
        this.setZ(point.z);
        
        return this;
    }   

    /** Sets x component of Point  */
    @checkInput(Number, Number)
    setX(x:number):Point
    {
        this._x = x;
        return this;
    }

    /** Sets y component of Point  */
    @checkInput(Number, Number)
    setY(y:number):Point
    {
        this._y = y;
        return this;
    }

    /** Sets z component of Point  */
    @checkInput(Number, Number)
    setZ(z:number):Point
    {
        this._z = z;
        return this;
    }

    @checkInput(['MainAxis',Number],['auto', 'auto'])
    setComponent(a:MainAxis, v:number):Point
    {
        this[`set${a.toUpperCase()}`](v)
        return this;
    }

    //// COMPUTED PROPERTIES ////

    isOrigin():boolean
    {
        return this._x == 0 && this._y == 0 && this._z == 0
    }

    //// TRANSFORMATION METHODS ////

    toArray():[number,number,number]
    {
        return [this._x, this._y, this._z];
    }

    
    toVector():Vector
    {
        return new Vector(this);
    }
    

    /** Transform Point to new Vertex without adding to Scene */
    _toVertex():Vertex
    {
        return new Vertex(this._x, this._y, this._z);
    }

    /** Transform Point to new Vertex and add to Scene */
    toVertex()
    {
        return this._toVertex();
    }



    
    //// TRANSFORMATIONS ////

    copy():Point
    {
        return new Point(this.x,this.y, this.z);
    }

    /** Add a PointLike to this Vector */
    @checkInput('PointLike', 'Point')
    add(v:PointLike, ...args):Point // NOTE: args to signify that checkInput will gather them and avoid TS warnings
    {
        let dp = v as Point; // autoconverted
        this.x += dp.x;
        this.y += dp.y;
        this.z += dp.z;

        return this; 
    }

    /** Add PointLike to this one and return a new Vector  */
    @checkInput('PointLike', 'Point')
    added(v:PointLike, ...args):Point
    {
        return this.copy().add(v);
    }

    /** Move Point */
    @checkInput('PointLike', 'Vector')
    move(vec:PointLike, ...args):Point
    {
        let moveVec = vec as Vector; // auto converted
        this.x += moveVec.x;
        this.y += moveVec.y;
        this.z += moveVec.z;

        return this;
    }

    /** Move Point along x axis */
    @checkInput('Number', 'auto')
    moveX(dx:number):Point
    {
        this.x += dx
        return this;
    }

    /** Move Point along y axis */
    @checkInput('Number', 'auto')
    moveY(dy:number):Point
    {
        this.y += dy;
        return this;
    }

    /** Move Point along y axis */
    @checkInput('Number', 'auto')
    moveZ(dz:number):Point
    {
        this.z += dz;
        return this;
    }

    /** Move this Point onto a target: a Point is dimensionless, so this sets its coordinates.
     *  As meshup's Point.moveTo(), for API parity with Shape.moveTo() */
    @checkInput('PointLike', 'auto')
    moveTo(target:PointLike, ...args):Point
    {
        const t = target as Point; // auto converted
        return this.setX(t.x).setY(t.y).setZ(t.z);
    }

    @checkInput('Number', 'auto')
    moveToX(x:number):Point
    {
        return this.setX(x);
    }

    @checkInput('Number', 'auto')
    moveToY(y:number):Point
    {
        return this.setY(y);
    }

    @checkInput('Number', 'auto')
    moveToZ(z:number):Point
    {
        return this.setZ(z);
    }

    @checkInput('PointLike', 'Vector')
    moved(vec:PointLike, ...args):Point
    {
        let moveVec = vec as Vector; // auto converted
        let p = this.copy()
        p.x += moveVec.x;
        p.y += moveVec.y;
        p.z += moveVec.z;

        return p;
    }

    //// RELATIONS WITH OTHER POINTS ////

    /** Test if given entity has equivalent geometry as current Point */
    @checkInput('PointLike', 'Point')
    equals(other:PointLike, ...args):boolean
    {
        other = other as Point;
        const tolerance = SHAPE_TOLERANCE;
        return Math.abs(this._x - other._x) <= tolerance && 
               Math.abs(this._y - other._y) <= tolerance && 
               Math.abs(this._z - other._z) <= tolerance;
    }

    /** Test if given PointLike entity has equivalent geometry with a tolerance */
    @checkInput(['PointLike', ['Number', 1]], ['Point', 'auto'])
    equalsTolerance(other:PointLike, tolerance:number)
    {
        const p = other as Point; // auto converted
        return Math.abs(this._x - p._x) <= tolerance && 
               Math.abs(this._y - p._y) <= tolerance && 
               Math.abs(this._z - p._z) <= tolerance;
    }

    @checkInput('PointLike', 'auto')
    distance(other:PointLike):number
    {
        let otherPoint = new Point(other);
        let dx = otherPoint.x - this._x;
        let dy = otherPoint.y - this._y;
        let dz = otherPoint.z - this._z;
        return Math.sqrt(dx*dx+dy*dy+dz*dz);
    }
    
    /** We got a Point array with relative coordinates: resolve into real numbers based on previous Point 
     *    
     *  2 Types:
     *      - cartesian ['+10','-10']
     *      - polar coordinates ['100<30'] or ['100<<20'] (relative angle)
    */
    _arrayResolveRelativeCoordinates(pointArr:Array<string|number>, cursor:Cursor=null):Array<number>
    {
        const AXIS = ['x', 'y', 'z'];

        let pointAbsCoords = [];

        if (!isCursor(cursor))
        {
            cursor = this._cursor || { point: new Point() }; 
        }

        pointArr.every( (v,i) =>
        {
            if (typeof v === 'string')
            {
                if (isRelativeCartesianCoordString(v))
                {
                    pointAbsCoords[i] = cursor.point[AXIS[i]] + (relativeCoordToNumber(v) || 0); // protect against null values from relativeCoordToNumber and default to zero0
                }
                else if(parseRelativePolarCoordString(v) != null)
                {
                    // polar coordinates are given with only one string ['100<20'] or ['300<<30'] (relative angle TODO)
                    let polarCoord:PolarCoord = parseRelativePolarCoordString(v);

                    let angle = polarCoord.angle;
                    // relative angle
                    if(polarCoord.relativeAngle)
                    {
                        if(Vector.isVector(cursor.direction))
                        {
                            let baseAngle = cursor.direction.angles()[2]; // angle around z-axis
                            angle += baseAngle;
                        }
                        else {
                            console.warn(`Point::_arrayResolveRelativeCoordinates: Got relative angle polar coordinate but no cursor direction!`)
                        }
                    }
                    let offsetVec = new Vector(polarCoord.length).rotate([0,0,1], angle);
                    let offsettedPoint = cursor.point.toVector().add(offsetVec)
                    pointAbsCoords = offsettedPoint.toArray();

                    return false; // quit loop
                }
                else {
                    console.error(`_arrayResolveRelativeCoordinates: Encountered a non-coordinate string: "${v}". Defaulting to 0.`);
                    pointAbsCoords[i] = 0;
                }
                
            }
            else {
                // just keep coordinate
                pointAbsCoords[i] = pointArr[i];
            }

            return true;
        })

        return pointAbsCoords;
    }

    /** Calculate orthogonal projections from this Point to Edges/Wires of a given Shape or ShapeCollection
        A projected Point from an original Point to a Curve is the point on a other Shape
        where the line between the two points is perpendicular to the Curve at the projected Point
    */
    @checkInput('AnyShapeOrCollection', 'ShapeCollection')
    project(to:AnyShapeOrCollection):Array<Point>
    {
        // We make it simple and just use the Edges as curves in a generic shape to compute projection points.
        // A straight or circular Edge is projected on its whole line or circle, also outside the Edge itself.
        const toOperantsCollection = to as ShapeCollection; // autoconverted
        const toOperants = (toOperantsCollection.count() === 1) ? toOperantsCollection.first() : toOperantsCollection;
        const rounded = (x:number, y:number, z:number) => new Point(roundToTolerance(x), roundToTolerance(y), roundToTolerance(z));

        const projectedPoints:Array<Point> = toOperants.edges().toArray().flatMap( curEdge => // NOTE: is Shape is a Vertex there will be no edges()
        {
            const kEdge = (curEdge as Edge)._kShape;
            const geomType = kEdge.geomType();

            if (geomType === 'LINE')
            {
                // the foot on the line through start and end
                const [start, end] = [new Vector(Array.from(kEdge.start()) as PointLike), new Vector(Array.from(kEdge.end()) as PointLike)];
                const along = end.subtracted(start);
                if (along.squareMagnitude() === 0){ return []; }
                const t = this.toVector().subtracted(start).dot(along) / along.squareMagnitude();
                const foot = start.added(along.scaled(t));
                return [rounded(foot.x, foot.y, foot.z)];
            }

            const circle = (geomType === 'CIRCLE') ? Array.from(kEdge.circle()) : [];
            if (circle.length === 7)
            {
                // the nearest and the farthest point of the circle: both on the line from its
                // centre to this Point laid in the plane of the circle
                const center = new Vector(circle[0], circle[1], circle[2]);
                const radial = this.toVector().subtracted(center).projectedToPlane([circle[3], circle[4], circle[5]]);
                if (radial.magnitude() <= SHAPE_TOLERANCE){ return []; } // on the axis: no single foot
                const toFoot = radial.normalized().scaled(circle[6]);
                return [center.added(toFoot), center.subtracted(toFoot)].map(f => rounded(f.x, f.y, f.z));
            }

            // any other curve: where the line to this Point is square to the Edge
            const feet = Array.from(kEdge.perpendicularFeet(this.toArray())); // [fraction, x, y, z, ...]
            return Array.from({ length: Math.floor(feet.length/4) }, (_, i) => rounded(feet[i*4 + 1], feet[i*4 + 2], feet[i*4 + 3]));
        });

        return projectedPoints.sort( (a,b) => a.distance(this) - b.distance(this)  ); // order by distance ascending
        // TODO: return single if only one
    }

    /** Flip x-coordinate */
    flippedX():Point
    {
        return new Point(-this._x, this._y, this._z)
    }

    /** Flip y-coordinate */
    flippedY():Point
    {
        return new Point(this._x, -this._y, this._z)
    }

    /** Flip z-coordinate */
    flippedZ():Point
    {
        return new Point(this._x, this._y, -this._z)
    }

    /** Does current Point share plane with the other */
    @checkInput('PointLike', 'Point')
    sharedPlane(other:PointLike):Plane
    {
        const TOLERANCE = SHAPE_TOLERANCE;
        const otherPoint = other as Point;

        if(this.equals(otherPoint))
        {
            console.warn(`Point:sharedPlane: Points are equal!`)
            return null;
        }
        else if(Math.abs(this.z - otherPoint.z) <= TOLERANCE)
        {
            return 'xy';
        }
        else if(Math.abs(this.x - otherPoint.x) <= TOLERANCE)
        {
            return 'yz'
        }
        else if(Math.abs(this.y - otherPoint.y) <= TOLERANCE)
        {
            return 'xz'
        }
        return null;
    }

    //// UTILS ////

    round():Point
    {
        this._x = roundToTolerance(this._x);
        this._y = roundToTolerance(this._y);
        this._z = roundToTolerance(this._z);

        return this;
    }

    rounded():Point
    {
        return new Point(this._x, this._y, this._z).round();
    }

    //// OUTPUT ////

    toData()
    {
        return [this._x, this._y, this._z];
    }

    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Point[${this.toData()}]>`;
    }

}