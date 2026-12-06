/** 
 * 
 *  Vertex.ts - A single point in space which together shapes a Edge (Line, Spline, Circle), Wire, Face etc.
 */

import type { PointLike } from './types'
import { Point, Vector, Shape, Edge } from './index'
import { roundToTolerance } from './utils'

// this can disable TS errors when subclasses are not initialized yet
type IEdge = Edge


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { checkInput } from './decorators'

export class Vertex extends Shape
{
    /* 
        Inherited from Shape:
        _k
        _kShape
        _kId

        move()
        
    */
    _x = 0;
    _y = 0; 
    _z = 0;

    constructor(p?:PointLike, ...args)
    {   
        /* NOTE: because a constructor cannot return null this always returns at least Vertex[0,0,0]
            fromPointLike will give an error message if the input is wrong */
        super(); // this sets up basic Shape structure, but not much else
        this.fromPointLike(p, ...args); 
    }

    /** Create Vertex from PointLike input */
    fromPointLike( p?:PointLike, ...args ):Vertex
    {
        const point = new Point().fromPointLike(p, ...args); // we need to capture null if input is bogus

        if (point) // error message is already given in fromPointLike
        {
            // IMPORTANT: set private properties because setters need _kShape
            this._x = point.x;
            this._y = point.y;
            this._z = point.z;
            this._updateKShape();
            return this;
        }
        
        return null;
    }

    /** Class method */
    static fromPointLike(p:any, ...args):Vertex
    {
        return new Vertex().fromPointLike(p, ...args);
    }

    /** For backwards compatibility 
        TODO: Up for removal
    */
    fromAll(v?:PointLike, ...args):Vertex
    {
       console.warn('Vertex::fromAll: **** To be deprecated ****. Use constructor directly: new Vertex(PointLike)');
       
       return this.fromPointLike(v, ...args);
    }

    /**
     *   Create Vertex from a given kernel vertex
     *      With round the Vertex is made anew at its rounded position, so it is no longer
     *      the same kernel shape: don't round where the original is needed (selections)
     */
    _fromKVertex(kVertex?:any, round:boolean=false):Vertex
    {
        if (kVertex && typeof kVertex.shapeType === 'function' && kVertex.shapeType() === 'Vertex')
        {
            this._kShape = kVertex;
            this._updateFromKShape(); // set internal properties from _kShape

            if(round)
            {
                this._updateKShape(roundToTolerance(this._x), roundToTolerance(this._y), roundToTolerance(this._z));
            }
            this._kId = this._hashcode();
        }
        else {
            throw new Error('Vertex::_fromKVertex: No valid kernel vertex given! Check if null, empty or the right Shape type!');
        }

        return this;
    }

    /** Make a new kernel vertex from given [x,y,z] or if not present the existing [x,y,z] */
    _updateKShape(x:number=null,y:number=null,z:number=null):Vertex
    {
        this._x = (x === null) ? this._x : x;
        this._y = (y === null) ? this._y : y;
        this._z = (z === null) ? this._z : z;

        this._kShape = this._k.makeVertex(this._x, this._y, this._z);

        return this;
    }

    /** Updates properties from this._kShape */
    _updateFromKShape():Vertex
    {
        if (this._kShape)
        {
            const position = this._kShape.center();
            this._x = position[0];
            this._y = position[1];
            this._z = position[2];
        }

        return this;
    }

    /** For backward compatibility: Better to use constructor */
    @checkInput('Vector', 'Vector')
    fromVector(v:Vector):Vertex
    {
        console.warn('Vertex::fromVector: **** To be deprecated ****. Use constructor directly: new Vertex(PointLike)');
        this._updateKShape(v.x,v.y,v.z);

        return this;
    }

    /** For backward compatibility: could just use constructor */
    @checkInput('Point', 'Point')
    fromPoint(p:Point)
    {
        console.warn('Vertex::fromPoint: **** To be deprecated ****. Use constructor directly: new Vertex(PointLike)');
        this._updateKShape(p.x,p.y,p.z);

        return this;
    }
    

    //// GETTERS AND SETTERS ////
    // NOTE: Internally we always use the direct private properties _x, _y, _z, outside always the getters/setters x,y,z

    get x():number
    {
        return this._x;
    }

    get y():number
    {
        return this._y;
    }

    get z():number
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

    // overload method on Point
    @checkInput(Number, Number)
    setX(x:number):Vertex
    {
        this._x = x;
        this._updateKShape();
        return this;
    }

    /** Sets y component of Vector  */
    // overload method on Point
    @checkInput(Number, Number)
    setY(y:number):Vertex
    {
        this._y = y;
        this._updateKShape();
        return this;
    }

    /** Sets z component of Vector  */
    // overload method on Point
    @checkInput(Number, Number)
    setZ(z:number):Vertex
    {
        this._z = z;
        this._updateKShape();
        return this;
    }

    //// TRANSFORMATION METHODS ////

    toVector():Vector
    {
        return this.toPoint().toVector();
    }

    toArray():Array<number>
    {
        return this.toPoint().toArray();
    }

    toPoint():Point
    {
        return new Point(this._x, this._y, this._z).rounded(); // round to tolerance
    }

    //// COMPUTED PROPERTIES  ////

    /** The position of the Vertex. Method is for consistency with other Shapes */
    center():any 
    {
        return this.toPoint();
    }

    //// SELF OPERATIONS ////

    /** Extrudes the Vertex to create a Edge with certain length along a Direction Vector: default direction: Z-axis */
    @checkInput([Number, [ 'PointLike', [0,0,1] ]],[Number, 'Vector'])
    extrude(amount:number, direction?:PointLike):IEdge 
    {
        let endVertex = this.copy(false).move( (direction as Vector).normalize().scaled(amount) ); // direction is auto converted 
        let newEdge = new Edge(this, endVertex); 
        this.replaceShape(newEdge);
        return newEdge;
    }


    /** Rounds this Vertex (avoids very small values like 2.0e-15 */
    rounded():Vertex
    {    
        return new Vertex( roundToTolerance(this._x), roundToTolerance(this._y), roundToTolerance(this._z) );
    }

    //// SPECIAL OPERATIONS ////

    /*
    @checkInput('AnyShapeOrCollection', 'auto')
    project(to:AnyShapeOrCollection)
    {
        return this.toPoint().project(to);
    }
    */

    //// OUTPUT ////

    toData():Array<number>
    {
        return [roundToTolerance(this.x), roundToTolerance(this.y), roundToTolerance(this.z)]; 
    }

    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Vertex position="[${this.toArray()}]" ${this.nodeString()}>`;
    }

}