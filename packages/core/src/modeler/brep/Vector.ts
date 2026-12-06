/**
 * 
 *  Archiyou Vector Shape 
 *    inherits from Point
 *    
 */

import type { MainAxis, PointLike  } from './types'
import { Point, Vertex } from './index'
import { isPointLike  } from './typeguards' // typeguards
import { toDeg, toRad, roundToTolerance } from '.' // utils
import { SHAPE_TOLERANCE } from './kernel'

// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { checkInput } from './decorators'

export class Vector extends Point
{  
    /* inherited from Point:
        _x = 0;;
        _y = 0;
        _z = 0;

        get x()
        get y()
        get z()
        set x()
        set y()
        set z()
    */
    
    //// CREATION METHODS ////
    constructor (p?:PointLike, ...args)
    {
        super(p, ...args);
    }

    /* Test if a given object is a Vector */
    static isVector(obj:any):boolean
    {
        return (!obj) ? false : (obj instanceof Vector);
    }

    /** Overload from Point */
    fromPointLike( p?:PointLike, y?:number, z?:number ):Vector
    {
        let point = new Point().fromPointLike(p, y, z); // we need to capture null if input is bogus

        if (point)
        {
            this._x = point.x;
            this._y = point.y;
            this._z = point.z;
            return this;
        }
        
        return null; // NOTE: new Vector() always returns an instance
    }

    /** Class method */
    static fromPointLike(v:any, ...args):Vector
    {
        return new Vector().fromPointLike(v, ...args);
    }

    //// CREATION METHODS ////

    /* ==== Inherited from Point ====

        fromPointLike(p:PointLike):Point
        distance: Will be overloaded
        project
    */

    /** Try to convert anything to a Vector
        mostly here for backwards compatibiliy
        TODO: slowly move this out since the constructor does the same */
    fromAll(v:any, ...args):Vector
    {
        if (isPointLike(v))
        {
            return new Vector(v, ...args);
        }
        else {
            console.warn(`Vector::fromAll: Could not convert "${v}" to a Vector. Please supply: Coord (absolute or relative), an array of Coords, Point, Vector or Vertex`);
            return null;
        }
        
    }

    /** Random Vector in a circle of given radius */
    random(radius:number=1)
    {
        return new Vector( 
            ((Math.random()) < 0.5 ? -1 : 1) * Math.random()*radius, 
            ((Math.random()) < 0.5 ? -1 : 1) * Math.random()*radius, 
            ((Math.random()) < 0.5 ? -1 : 1) * Math.random()*radius);
    }

    //// TRANSFORMATIONS ////

    toVector():Vector
    {
        // is overloading in Point
        return this;
    }

    toPoint()
    {
        return new Point(this._x, this._y, this._z);
    }

    toVertex()
    {
        return new Vertex(this._x, this._y, this._z);
    }

    toArray():[number,number,number]
    {
        return [this._x,this._y,this._z];
    }


    //// SETTING PROPERTIES ////

    /** Sets x,y,z components of Vector  */
    @checkInput( 'PointLike', 'Vector')
    set(vector:PointLike, y?:number, z?:number):Vector
    {
        const v = Point.fromPointLike(vector, y, z);
        this._x = v.x;
        this._y = v.y;
        this._z = v.z;
        return this;
    }   

    /** Sets x component of Vector  */
    // overload method on Point
    @checkInput(Number, Number)
    setX(x:number):Vector
    {
        this._x = x;
        return this;
    }

    /** Sets y component of Vector  */
    // overload method on Point
    @checkInput(Number, Number)
    setY(y:number):Vector
    {
        this._y = y;
        return this;
    }

    /** Sets z component of Vector  */
    // overload method on Point
    @checkInput(Number, Number)
    setZ(z:number):Vector
    {
        this._z = z;
        return this;
    }

    setComponent(a:MainAxis, v:number)
    {
        return this[`set${a.toUpperCase()}`](v);
    }

    //// COMPUTED PROPERTIES ////

    /** Return the magnitude/length of this Vector */
    magnitude()
    {
        return Math.sqrt(this.squareMagnitude());
    }

    /** Return the magnitude/length of this Vector */
    length()
    {
        return this.magnitude();
    }

    /** Return the squared magnitude/length of this Vector */
    squareMagnitude()
    {
        return this._x*this._x + this._y*this._y + this._z*this._z;
    }

    /** Check if this Vector is normal to another: their angle is a quarter turn, within the
     *  tolerance (in radians). A zero length Vector is normal to nothing. */
    @checkInput('PointLike', Vector)
    isNormalTo(other:PointLike, y?:number, z?:number):boolean
    {
        const angle = this._angleRad(Point.fromPointLike(other, y, z).toVector());
        return (angle === null) ? false : Math.abs(Math.PI/2 - angle) <= SHAPE_TOLERANCE;
    }

    /** The angle with another Vector in radians [0, PI], or null when one of them has no length.
     *  Near 0 and PI the sine is used and elsewhere the cosine, which keeps small angles accurate. */
    _angleRad(other:Vector):number|null
    {
        const [a, b] = [this._unit(), other._unit()];
        if(!a || !b){ return null; }
        const cosinus = a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
        if(cosinus > -0.70710678118655 && cosinus < 0.70710678118655)
        {
            return Math.acos(cosinus);
        }
        const sinus = Math.sqrt(
            (a[1]*b[2] - a[2]*b[1])**2 + (a[2]*b[0] - a[0]*b[2])**2 + (a[0]*b[1] - a[1]*b[0])**2);
        return (cosinus < 0) ? Math.PI - Math.asin(Math.min(1, sinus)) : Math.asin(Math.min(1, sinus));
    }

    /** This Vector at unit length as numbers, or null when it has no length */
    _unit():[number,number,number]|null
    {
        const d = this.magnitude();
        return (d > 0) ? [this._x/d, this._y/d, this._z/d] : null;
    }

    /** This Vector as a unit axis direction. A zero Vector has no direction: the z axis is taken. */
    _axisDir():[number,number,number]
    {
        const dir = this._unit();
        if(!dir)
        {
            console.error(`Vector::_axisDir: Cannot use a [0,0,0] Vector as direction: defaulted to [0,0,1]!`);
            return [0,0,1];
        }
        return dir;
    }

    /** Return the angles around the different axis
     *     !!!! Some of these values can be null - for example for [100,0,0] => rotation around X axis = null  !!!!
     */
    angles():Array<number>
    {
        // YZ plane => X axis
        let vzy = this.copy().setX(0);
        let ryz = (vzy.length() > 0) ? vzy.angleRef(new Vector(0,1,0), new Vector(-1,0,0)) : null; 
        // ryz = (ryz == 180 ) ? 0 : ryz; // test
        
        // XZ plane => Y axis
        let vxz = this.copy().setY(0);
        let rxz = (vxz.length() > 0) ? vxz.angleRef(new Vector(1,0,0), new Vector(0,1,0)) : null; // correct for left-hand
        // rxz = (rxz == 180 ) ? 0 : rxz; // test

        // XY plane => Z axis
        let vxy = this.copy().setZ(0);
        // NOTE: don't really understand why we need to flip the reference axis to get the right result!
        let rxy = (vxy.length() > 0) ? vxy.angleRef(new Vector(1,0,0), new Vector(0,0,-1)) : null; // protect against null values
        // rxy = (rxy == 180 ) ? 0 : rxy; // test

        return [ryz, rxz, rxy]; // x,y,z axis
    }


    /** Return a new Vector with all its coordinates positive */
    abs():Vector
    {
        return new Vector(Math.abs(this._x), Math.abs(this._y), Math.abs(this._z));
    }

    //// MODIFYING THE VECTOR ////

    /** Move the Vector - mainly for consistency for example Vertex */
    @checkInput('PointLike', 'Vector')
    move(p:PointLike, y?:number, z?:number):Vector
    {
        const moveVec = Point.fromPointLike(p, y, z).toVector();
        this._x += moveVec.x;
        this._y += moveVec.y;
        this._z += moveVec.z;
        return this;
    }

    /** Copy Vector and return a new one */
    copy():Vector
    {
        return new Vector(this._x, this._y, this._z);
    }

    /** Add a PointLike to this Vector */
    @checkInput('PointLike', 'Vector')
    add(vector:PointLike, y?:number, z?:number):Vector
    {
        const v = Point.fromPointLike(vector, y, z).toVector();
        this._x += v.x;
        this._y += v.y;
        this._z += v.z;
        return this;
    }

    /** Add PointLike to this one and return a new Vector  */
    @checkInput('PointLike', 'Vector')
    added(vector:PointLike, y?:number, z?:number):Vector
    {
        return this.copy().add(vector, y, z);
    }

    /** Subtract a PointLike from current Vector */
    @checkInput('PointLike', 'Vector')
    subtract(vector:PointLike, y?:number, z?:number):Vector
    {
        const v = Point.fromPointLike(vector, y, z).toVector();
        this._x -= v.x;
        this._y -= v.y;
        this._z -= v.z;
        return this;
    }

    /** Subtract a PointLike from this one and return a new Vector  */
    @checkInput('PointLike', 'Vector')
    subtracted(vector:PointLike, y?:number, z?:number):Vector
    {
        return this.copy().subtract(vector, y, z);
    }

    /** Multiple Vector with scalar (1D,2D,3D) and return current Vector 
     *  We can multiple with one number or by axis with Array [x,y,z]
    */
    @checkInput('PointLike', 'auto') // let through and figure out, because we need to detect single number or Vector input
    multiply(scalar:number|PointLike, ...args):Vector // NOTE: args to signify that checkInput will gather them and avoid TS warnings
    {
        /*
         
        Depending on inputs we see input as general scalar or per axis scalar:

            Vector(1,1,1).multiply(30) ==> Vector(30,30,30)
            Vector(1,1,1).multiply([30]) ==> Vector(30,0,0) - follows point logic - feels right
            Vector(1,1,1).multiply(30,0,0) ==> Vector(30,0,0)
            Vector(1,1,1).multiply([30,0,0]) ==> Vector(30,0,0)
        */
        
        const scalarVec = Point.fromPointLike(scalar as PointLike).toVector();
        const singleScalar = (typeof(scalar) === 'number') ? true : false;

        this._x *= scalarVec.x;
        this._y *= singleScalar ? scalarVec.x : scalarVec.y;
        this._z *=  singleScalar ? scalarVec.x : scalarVec.z;
        
        
        return this;
    }

    /** Multiply Vector with scalar and return a copy of Vector */
    @checkInput('PointLike', 'auto')
    multiplied(scalar:number|PointLike):Vector
    {
        return this.copy().multiply(scalar);
    }

    /** Scale is an alias for multiply */
    @checkInput('PointLike', 'auto')
    scale(scalar:number|PointLike):Vector
    {
        return this.multiply(scalar);
    }

    /** Scaled is an alias for multiplied */
    @checkInput('PointLike', 'auto')
    scaled(scalar:number|PointLike):Vector
    {
        return this.multiplied(scalar);
    }

    /** Divide Vector by scalar and return current Vector */
    @checkInput('PointLike', 'auto')
    divide(scalar:number|PointLike):Vector
    {
        const scalarVec = Point.fromPointLike(scalar as PointLike).toVector();
        const singleScalar = (typeof scalar === 'number');
        this._x /= scalarVec.x;
        this._y /= singleScalar ? scalarVec.x : scalarVec.y;
        this._z /= singleScalar ? scalarVec.x : scalarVec.z;
        return this;
    }

    /** Divide Vector by this one and return a new Vector  */
    @checkInput('PointLike', 'auto')
    divided(scalar:PointLike):Vector
    {
        return this.copy().divide(scalar);
    }

    /** Calculate Cross Vector with this and other vector and return a new Vector */
    @checkInput('PointLike', 'Vector')
    crossed(other:PointLike, y?:number, z?:number):Vector
    {
        const otherVec = Point.fromPointLike(other, y, z).toVector();
        if(this.equals(otherVec))
        {
            console.warn(`Vector::crossed: Vectors are the same. Returned null`)
            return null;
        }
        return new Vector(
            this._y*otherVec.z - this._z*otherVec.y,
            this._z*otherVec.x - this._x*otherVec.z,
            this._x*otherVec.y - this._y*otherVec.x);
    }

    /** Make this Vector the cross product of itself and another (in place, as meshup's
     *  Vector.cross(); crossed() gives a new Vector) */
    @checkInput('PointLike', 'Vector')
    cross(other:PointLike, y?:number, z?:number):Vector
    {
        const o = Point.fromPointLike(other, y, z).toVector();
        const [x1, y1, z1] = [this._x, this._y, this._z];
        this._x = y1*o.z - z1*o.y;
        this._y = z1*o.x - x1*o.z;
        this._z = x1*o.y - y1*o.x;
        return this;
    }

    /** Calculate Dot / Inner product with this and other Vector */
    @checkInput('PointLike', 'Vector')
    dot(other:PointLike, y?:number, z?:number):number
    {
        const otherVec = Point.fromPointLike(other, y, z).toVector();
        return this._x*otherVec.x + this._y*otherVec.y + this._z*otherVec.z;
    }

    /** Normalize current Vector and return */
    normalize():Vector 
    {
        if(this.equals([0,0,0]))
        {
            console.warn(`Vector::normalize(): Can't normalize a zero length Vector!`)
        }
        else 
        {
            const d = this.magnitude();
            this._x /= d;
            this._y /= d;
            this._z /= d;
        }
        
        return this;
    }

    /** Normalize current Vector and return a copy */
    normalized():Vector 
    {
        return this.copy().normalize();
    }

    /** Reverse current Vector and return current Vector */
    reverse():this 
    {
        this._x = -this._x;
        this._y = -this._y;
        this._z = -this._z;
        return this;
    }

    /** Reverse current Vector and return a copy */
    reversed():Vector 
    {
        return this.copy().reverse();
    }

    /** Mirror current Vector about an axis: a half turn around it.
        A Vector is a direction without a place, so the position of the axis has no effect.
        @param position position of mirror axis - default [0,0,0]
        @param direction direction of mirror axis - default Y axis [0,1,0]
    */
    @checkInput( [ ['PointLike',[0,0,0]] , ['PointLike',[0,1,0]] ], [Vector, Vector]) // default values in checkInput
    mirror(position?:PointLike, direction?:PointLike):Vector
    {
        const [a, b, c] = Point.fromPointLike(direction ?? [0,1,0]).toVector()._axisDir();
        const [x, y, z] = [this._x, this._y, this._z];
        // twice the part along the axis, minus the Vector itself
        const [m1, m2, m3] = [2.0*a*b, 2.0*a*c, 2.0*b*c];
        this._x = ((2.0*a*a) - 1.0)*x + m1*y + m2*z;
        this._y = m1*x + ((2.0*b*b) - 1.0)*y + m3*z;
        this._z = m2*x + m3*y + ((2.0*c*c) - 1.0)*z;
        return this;
    }

    /** Mirror current Vector and return a copy */
    mirrored(position?:PointLike, direction?:PointLike):Vector
    {
        return this.copy().mirror(position, direction);
    }

    /** The shortest-arc rotation that turns this Vector onto `other`, as a quaternion
     *  {x, y, z, w} — what Shape.rotateQuaternion() takes. Mesh-kernel name and shape of answer
     *  (meshup Vector.rotationBetween). */
    @checkInput('PointLike', 'Vector')
    rotationBetween(other:PointLike):{ x:number, y:number, z:number, w:number }
    {
        const to = Point.fromPointLike(other).toVector();
        const TINY = 2.2250738585072014e-308; // smallest length a quaternion can be divided by
        const norm = (q:Array<number>) => Math.sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]);
        /* A quaternion [x,y,z,w] at unit length. One that is too short to divide by is first
            scaled by the sum of its parts, and is the identity when it has none. */
        const normalized = (q:Array<number>):Array<number> =>
        {
            const sum = Math.abs(q[0]) + Math.abs(q[1]) + Math.abs(q[2]) + Math.abs(q[3]);
            const stable = (norm(q) >= TINY) ? q : (sum > 0) ? q.map(c => c/sum) : [0,0,0,1];
            const scale = 1.0/norm(stable);
            return stable.map(c => c*scale);
        }
        // The rotation over twice the angle (cross and dot product), halved by adding 1 to w
        const double = normalized([
            this._y*to.z - this._z*to.y,
            this._z*to.x - this._x*to.z,
            this._x*to.y - this._y*to.x,
            this._x*to.x + this._y*to.y + this._z*to.z]);
        const w = double[3] + 1.0;
        // Opposite Vectors: a half turn about any axis normal to this one
        const half = (w > TINY)
                        ? [double[0], double[1], double[2], w]
                        : (this._z*this._z > this._x*this._x)
                            ? [0.0, this._z, -this._y, w]
                            : [this._y, -this._x, 0.0, w];
        const q = normalized(normalized(half));
        return { x: q[0], y: q[1], z: q[2], w: q[3] };
    }

    /**
     *   Rotate this Vector about `axis` (a direction through the origin — a vector is a
     *   direction, it has no position). Same signature as meshup's Vector.rotate(axis, angle).
     *   @param axis  direction of the rotation axis (default z)
     *   @param angle in degrees, right-handed about `axis`
     */
    @checkInput( [['PointLike',[0,0,1]], Number], ['Vector', Number])
    rotate(axis:PointLike, angle:number):this
    {
        const v = Point.fromPointLike(axis ?? [0,0,1]).toVector()._axisDir();
        const [sin, cos] = [Math.sin(toRad(angle)), Math.cos(toRad(angle))];
        // Rotation matrix: the part along the axis stays, the part square to it turns
        const cross = [
            [0, -v[2], v[1]],
            [v[2], 0, -v[0]],
            [-v[1], v[0], 0],
        ];
        const m = [0,1,2].map(r => [0,1,2].map(c =>
            (cross[r][c]*sin + (((r === c) ? 1 : 0) - v[r]*v[c])*cos) + v[r]*v[c]));
        const [x, y, z] = [this._x, this._y, this._z];
        this._x = m[0][0]*x + m[0][1]*y + m[0][2]*z;
        this._y = m[1][0]*x + m[1][1]*y + m[1][2]*z;
        this._z = m[2][0]*x + m[2][1]*y + m[2][2]*z;
        return this;
    }

    /**
     *   Same as rotate() but returns a copy
     */
    @checkInput( [['PointLike',[0,0,1]], Number], ['Vector', Number])
    rotated(axis:PointLike, angle:number):Vector
    {
        return this.copy().rotate(axis, angle);
    }

    @checkInput(Number,'auto')
    rotateX(angle:number):this
    {
        return this.rotate([1,0,0], angle)
    }

    @checkInput(Number,'auto')
    rotateY(angle:number):this
    {
        return this.rotate([0,1,0], angle)
    }

    @checkInput(Number,'auto')
    rotateZ(angle:number):this
    {
        return this.rotate([0,0,1], angle)
    }

    /** Swap x,y coordinates for some 2D applications */
    swappedXY():Vector
    {
        return new Vector(this._y, this._x, this._z);
    }

    /** Get largest component along any (negative) axis */
    largestAxis():MainAxis
    {
        return [
            { c: 'x', n: Math.abs(this.x) },
            { c: 'y', n: Math.abs(this.y) },
            { c : 'z', n : Math.abs(this.z) }
        ].sort( (a,b) => b.n - a.n)[0].c as MainAxis 
    }
    
    isOrtho():boolean
    {
        const n = this.normalized().abs();
        if(n.toArray().every(c => c === 0)){ return false }; // [0,0,0] not ortho
        return n.toArray().every(c => c === 1 || c === 0)
    }

    //// RELATIONS WITH OTHER VECTORS ////

    /** Check if this Vector is the opposite of another Vector */
    @checkInput('PointLike', 'Vector')
    isOpposite(other:PointLike, y?:number, z?:number):boolean
    {
        // the angle between them is a half turn, within the tolerance (in radians)
        const angle = this._angleRad(Point.fromPointLike(other, y, z).toVector());
        return (angle === null) ? false : Math.PI - angle <= SHAPE_TOLERANCE;
    }

    /** Check if this Vector is parallel to another Vector */
    @checkInput('PointLike', 'Vector')
    isParallel(other:PointLike, y?:number, z?:number):boolean
    {
        const otherVec = Point.fromPointLike(other, y, z).toVector();
        if(this.length() == 0 || otherVec.length() == 0)
        {
            console.warn(`Vector::isParallel: Cannot check parallelism with zero length Vector`)
            return null;
        }
        // same or opposite direction, within the tolerance (in radians)
        const angle = this._angleRad(otherVec);
        return angle <= SHAPE_TOLERANCE || Math.PI - angle <= SHAPE_TOLERANCE;
    }

    /** Get the axis that this Vector could represent, if not null */
    isWhatAxis():string
    {
        const AXIS = { 'x' : new Vector(1,0,0), 'y' : new Vector(0,1,0), 'z' : new Vector(0,0,1) };

        for (const [axis,vec] of Object.entries(AXIS))
        {
            if(this.normalize().equals(vec))
            {
                return axis;
            }
        }

        return null;
    }

    /** Return the smallest angle between this and another Vector in degrees */
    @checkInput('PointLike', 'Vector')
    angle(other:PointLike, y?:number, z?:number):number
    {
        const otherVec = Point.fromPointLike(other, y, z).toVector();
        if(this.length() == 0 || otherVec.length() == 0)
        {
            console.warn(`Vector::angle: Cannot calculate angle with a zero length Vector. Returned null`)
            return null;
        }
        return roundToTolerance(toDeg(this._angleRad(otherVec)));
    }

    /** Angle [0-360] on XY plane 
     *  alias backwards compat
    */
    angle2D():number
    {
        return this.angleXY();
    }

    /** Angle [0-360] on XY plane */
    angleXY():number
    {
        const v = this.copy().setZ(0); // make 2D on XY plane
        let a = v.angleRef([1,0,0],[0,0,-1]);
        return (a < 0) ? 360+a : a;
    }

    /** Angle on XY (top) plane */
    angleXZ():number
    {
        return this.copy().setY(0).angleRef([1,0,0], [0,0,1]);
    }

    /** Angle around Y-axis, alias of angleXZ */
    angleY():number
    {
        return this.angleXZ();
    }

    /** Angle on YZ (right) plane */
    angleYZ():number
    {
        return this.copy().setX(0).angleRef([0,1,0], [0,0,1]);
    }

    /** Angle around X-axis, alias of angleYZ */
    angleX():number
    {
        return this.angleYZ();
    }

    /** Return the angle between one Vector and another where ref defines the positive sense of rotation */
    @checkInput(['PointLike','PointLike'], ['Vector','Vector'])
    angleRef(other:PointLike, ref:PointLike):number
    {
        const otherVec = Point.fromPointLike(other).toVector();
        const refVec   = Point.fromPointLike(ref).toVector();

        if( this.normalized().equals(otherVec.normalized())){  return 0 }

        const angle = this._angleRad(otherVec);
        if(angle === null || refVec.magnitude() === 0)
        {
            console.warn(`Vector::angleRef: Cannot calculate angle with a zero length Vector. Returned null`)
            return null;
        }
        /* ref defines the positive sense of rotation: the angle is positive if the cross product
            of this and other points to the same side as ref, otherwise it is negative */
        const [a, b] = [this._unit(), otherVec._unit()];
        const side = (a[1]*b[2] - a[2]*b[1])*refVec.x + (a[2]*b[0] - a[0]*b[2])*refVec.y + (a[0]*b[1] - a[1]*b[0])*refVec.z;
        return roundToTolerance(toDeg((side >= 0.0) ? angle : -angle));
    }

    @checkInput('PointLike', 'Vector')
    projectedToPlane(normal:PointLike):Vector
    {
        const n = Point.fromPointLike(normal).toVector();
        return this.subtracted(
                n.scaled(
                    this.copy().dot(normal)/n.squareMagnitude())
                )
    }

    /** Get smallest angle with another Vector around a axis direction */
    @checkInput(['PointLike', 'PointLike'], ['Vector', 'Vector'])
    angleAround(other:PointLike, axis:PointLike):number
    {
        return this.projectedToPlane(axis).angle(other)
    }

    /** Check if this Vector is the same as another */
    @checkInput('PointLike', 'Vector')
    equals(other:PointLike, y?:number, z?:number):boolean
    {
        const otherVec = Point.fromPointLike(other, y, z).toVector();
        // Same length within the tolerance, and (unless one is as good as zero) the same
        // direction within the tolerance in radians
        const [length, otherLength] = [this.magnitude(), otherVec.magnitude()];
        const sameLength = Math.abs(length - otherLength) <= SHAPE_TOLERANCE;
        if(length <= SHAPE_TOLERANCE || otherLength <= SHAPE_TOLERANCE)
        {
            return sameLength;
        }
        return sameLength && this._angleRad(otherVec) <= SHAPE_TOLERANCE;
    }

    /** Returns distance between current Vector with another */
    @checkInput('PointLike', 'Vector') // convert input to Vector
    distance(other:PointLike, y?:number, z?:number):number
    {
        return this.subtracted(other, y, z).length();
    }

    /** Returns the X/Y/Z Plane that Vectors share */
    @checkInput('PointLike', 'Vector') // convert input to Vector
    sharedPlanes(other:PointLike, y?:number, z?:number):Array<string>
    {
        const TOLERANCE = SHAPE_TOLERANCE;
        const otherVec = Point.fromPointLike(other, y, z).toVector();

        const planes = [];
        if ( Math.abs(this._x - otherVec.x) <= TOLERANCE) planes.push('x');
        if ( Math.abs(this._y - otherVec.y) <= TOLERANCE) planes.push('y');
        if ( Math.abs(this._z - otherVec.z) <= TOLERANCE) planes.push('z');

        return planes;
    }

    //// UTILS ////

    round():Vector // overloaded from Point
    {
        this._x = roundToTolerance(this._x);
        this._y = roundToTolerance(this._y);
        this._z = roundToTolerance(this._z);

        return this;
    }

    rounded():Vector  // overloaded from Point
    {
        return this.copy().round();
    }

    //// REPRESENTATIONS ////

    // Point:toData

    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Vector[${this.toData()}]>`;
    }

}