/** 
 * 
 *  Face.ts - A collection of Wires that form the (inner and outher) enclosure of a surface: together form a shell

 * 
 */

// constants
import { SOLID_MAKEBOX_SIZE, SOLID_MAKESPHERE_RADIUS, SOLID_MAKESPHERE_ANGLE, SOLID_MAKECONE_BOTTOM_RADIUS, SOLID_MAKECONE_TOP_RADIUS,
    SOLID_MAKECONE_HEIGHT, SOLID_CYLINDER_RADIUS, SOLID_CYLINDER_HEIGHT, SOLID_CYLINDER_ANGLE, SOLID_FILLET_RADIUS, SOLID_CHAMFER_DISTANCE,
    SOLID_THICKEN_AMOUNT, SOLID_THICKEN_DIRECTION } from '.'

// types
import type { AnyShapeOrCollection, PointLike, ThickenDirection,
        MakeSolidInput, AnyShapeOrCollectionOrSelectionString, SelectionString
 } from '.';

import { isMakeSolidInput, isSelectionString } from '.'; // typeguards
import { Vector, Point, Shape, Vertex, Edge, Wire, Face, Shell, ShapeCollection } from '.'

import type { KShape } from './kernel'
import { trsfTranslation } from './kernel'


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { checkInput, protectKernel } from './decorators'

export class Solid extends Shape
{   
    
    /* 
    Inherited from Shape:
    + _kShape
    + _kId
    Inheritec from Obj
    + _position:Vector
    + _k
    */

    constructor(o?:any, ...args)
    {   
        super();

        if (o){
            this.fromAll(o,...args);
        }
    }

    @checkInput(isMakeSolidInput, ShapeCollection)
    fromAll(shells:MakeSolidInput, ...args):Solid // args are used in decorator to create ShapeCollection
    {   
        const shapes = shells as ShapeCollection; // auto converted
        const checkedShells = shapes.getShapesByType('Shell');

        if (checkedShells.length == 0)
        {
            console.error('Solid::fromAll: Cannot make Solid without Shells! Empty Solid created!');
            return null;
        }
        else if (checkedShells.length == 1)
        {
            return this.fromShell(checkedShells.first() as Shell)
        }
        else if (checkedShells.length > 1)
        {
            return this.fromShells(checkedShells);
        }
    }

    /** Created an solid out of closed Shell */
    @checkInput(Shell, 'auto')
    fromShell(shell: Shell)
    {
        try
        {
            return this._fromKSolid(this._k.makeSolid(shell._kShape));
        }
        catch(e)
        {
            throw new Error(`Solid::fromShell: Could not make a Solid of this Shell: "${e?.message ?? e}". Check if the Shell is closed!`);
        }
    }

    /** Create Solid by sewing multiple Shells */
    @checkInput('AnyShapeOrCollection', 'ShapeCollection')
    fromShells(shells:AnyShapeOrCollection):Solid
    {
        // We need to sew the Faces of the Shells together into the one closed Shell that bounds the Solid
        const kFaces = (shells as ShapeCollection).toArray()
                            .filter(curShell => curShell.type == 'Shell')
                            .flatMap(curShell => curShell._kShape.subShapes('Face'));

        try
        {
            const kSewedShape = this._k.makeShell(kFaces);
            if (kSewedShape.shapeType() !== 'Shell')
            {
                console.warn(`Solid::fromShells: Sew failed: we still got multiple Shapes (probably Shells).`);
            }
            this._fromKSolid(this._k.makeSolid(kSewedShape));
        }
        catch(e)
        {
            console.warn(`Solid::fromShell: Could not create a Solid out of ${shells.length} Shells: "${e?.message ?? e}". Check if the Shells together close a space!`);
            return null;
        }

        if(this.valid())
        {
            console.geom(`Solid::fromShell: Succesfully created a Solid out of ${shells.length} Shells!`);
            return this;
        }
        else
        {
            console.warn(`Solid::fromShell: We created a Solid out of ${shells.length} Shells but validation was not succesfull. Be careful with this Solid!`);
            return null;
        }

    }

    /** Take a kernel Solid as this Solid
     *  @param fix - kept for callers; the kernel's Solids need no fixing pass */
    _fromKSolid(kSolid:KShape, fix:boolean=true):Solid
    {
        if (!kSolid)
        {
            throw new Error(`Solid::_fromKSolid: Could not make a valid Solid. Check if the kernel Shape is not null!`)
        }
        this._clearKShape();
        this._kShape = kSolid;
        this._kId = this._hashcode();

        return this;
    }


    //// MAKE SPECIFIC SOLIDS ////

    /** Creates a box of size given by width, depth and height and position */
    //@cacheOperation
    @checkInput([ [Number,SOLID_MAKEBOX_SIZE], [Number, null], [Number, null], ['PointLike',[0,0,0]]], ['auto','auto','auto','PointLike'])
    makeBox(width?:number, depth?:number, height?:number, position?:PointLike):Solid
    {
        // NOTE: dropped Box(10) because of the structure with decorators now
        depth = depth || width;
        height = height || width;

        // the Box is centered on the given position
        const center = (position) ? Point.fromPointLike(position).toArray() : [width/2, depth/2, height/2];
        const corner = [center[0] - width/2, center[1] - depth/2, center[2] - height/2];
        // made at the origin, then moved in place: the move is the placement a recipe reads
        this._fromKSolid(this._k.makeBox(width, depth, height, [0, 0, 0]));
        this._transform(trsfTranslation(corner));

        return this._setSubtype('Box'); // known, saves solidType() inspecting every Face
    }

    /** Creates a Box by giving two extreme points ( not the same, and not on the same axis ) */
    //@cacheOperation
    @checkInput(['PointLike', 'PointLike'], ['Point','Point'] ) // this automatically transforms Types
    makeBoxBetween(from:PointLike, to:PointLike): Solid
    {
        let fromP = from as Point; // auto converted by checkInput
        let toP = to as Point;
        
        if (fromP.x == toP.x || fromP.y == toP.y || fromP.z == toP.z )
        {
            console.warn(`Solid::makeBoxBetween: Failed to create a Box. Please supply two seperate Points (${fromP} and ${toP}) that are not coplanar! Use Rect for 2D! Returned null!`);
            return null;
        }
        
        const corner = [Math.min(fromP.x, toP.x), Math.min(fromP.y, toP.y), Math.min(fromP.z, toP.z)];
        this._fromKSolid(this._k.makeBox(Math.abs(toP.x - fromP.x), Math.abs(toP.y - fromP.y), Math.abs(toP.z - fromP.z), corner));

        return this._setSubtype('Box');
    }  

    /** Creates a Sphere Solid */
    //@cacheOperation   
    @checkInput([ [Number,SOLID_MAKESPHERE_RADIUS],['PointLike',[0,0,0]],[Number,SOLID_MAKESPHERE_ANGLE]], ['auto', 'Point', 'auto']) // this automatically transforms Types
    makeSphere( radius?:number, position?:PointLike, angle?:number): Solid
    {
        const center = (position as Point).toArray();

        if (angle == null || Math.abs(angle) >= 360)
        {
            this._fromKSolid(this._k.makeSphere(radius, center));
        }
        else
        {
            // A part of a Sphere: half a disc through the poles, turned the given angle about the vertical axis
            const south = [center[0], center[1], center[2] - radius];
            const north = [center[0], center[1], center[2] + radius];
            const kHalfDisc = this._k.makeFace(
                this._k.makeWire([
                    this._k.makeArc(south, [center[0] + radius, center[1], center[2]], north),
                    this._k.makeLine(north, south)
                ]), []);
            this._fromKSolid(kHalfDisc.revolved(angle, center, north));
        }

        return this;
    }

    /** Creates a Cone Solid */
    //@cacheOperation
    @checkInput([ [Number,SOLID_MAKECONE_BOTTOM_RADIUS],[Number, SOLID_MAKECONE_TOP_RADIUS],[Number, SOLID_MAKECONE_HEIGHT],['PointLike', [0,0,0]]], 
        ['auto','auto','auto', Point, 'auto'])
    makeCone( bottomRadius?:number, topRadius?:number, height?:number, position?:PointLike, angle?:number):Solid
    {
        // the Cone stands on the given position, along the Z axis
        const base = Point.fromPointLike(position).toArray();
        this._fromKSolid(this._k.makeCone(bottomRadius, topRadius, height, [0, 0, 0], [0, 0, 1], angle ?? 360));
        this._transform(trsfTranslation(base));

        return this
    }

    /** Creates a Cylinder with a given radius, height and position */
    //@cacheOperation
    @checkInput([ [Number, SOLID_CYLINDER_RADIUS], [Number,SOLID_CYLINDER_HEIGHT], ['PointLike', [0,0,0]], [Number, SOLID_CYLINDER_ANGLE]],
        ['auto','auto','Point','auto']
        ) // TODO: these long parameter sequences are good candidates for using input models
    @checkInput([ [Number, SOLID_CYLINDER_RADIUS], [Number,SOLID_CYLINDER_HEIGHT], ['PointLike', [0,0,0]], [Number, SOLID_CYLINDER_ANGLE]],
        ['auto','auto','Point','auto']
        ) // TODO: these long parameter sequences are good candidates for using input models
    makeCylinder(radius?:number, height?:number, position?:PointLike, angle?:number):Solid
    {
        // the Cylinder stands on the given position, along the Z axis
        const base = (position as Point).toArray();
        this._fromKSolid(this._k.makeCylinder(radius, height, [0, 0, 0], [0, 0, 1], angle ?? 360));
        this._transform(trsfTranslation(base));

        return this
    }


    //// CALCULATED PROPERTIES ////

    /** Determine if Solid is a primitive type */
    solidType():string
    {   
        // Faces and Edges are gathered once: each call wraps every sub-shape again
        const faces = this.faces();
        // Box
        if ( faces.length == 6 && faces.every(f => (f as Face).orthogonal())){ return 'Box' }

        // The other primitives by the kinds of surface of their Faces
        const surfaces = this._kShape.subShapes('Face').map(kFace => kFace.geomType());
        const only = (kind:string) => surfaces.includes(kind) && surfaces.every(s => s === kind || s === 'PLANE');
        // Sphere
        if ( surfaces.every(s => s === 'SPHERE') ){ return 'Sphere' }
        // Cylinder: the side and two caps
        else if ( only('CYLINDER') && surfaces.length == 3 ){ return 'Cylinder' }
        // Cone: the side and one cap (or two when its top is cut off)
        else if ( only('CONE') && surfaces.length <= 3 ){ return 'Cone' }
        // TODO: more
    }

    /** Get center of mass of Solid */
    center():Point
    {
        // The centre of MASS (of the volume), as the mesh kernel answers. Not the area-weighted
        // centroid of the Faces, which drifts from it once a solid loses symmetry.
        return new Point(Array.from(this._kShape.center()));
    }

    /** Is 2D and on XY plane */
    is2DXY(): boolean 
    {
        // NOTE: Solids can not be 2D by definition
        return false
    }

    //// OPERATIONS ON SHAPE ////

    /** Kept for callers: the kernel's Solids are sound, there is nothing to fix */
    _fix():Solid
    {
        return this;
    }

    /** Kept for callers: the Faces of the kernel's Solids always face out of the material */
    _fixReversedFaces():Solid
    {
        return this;
    }

    /** The kernel Edges of this Solid itself for the given Edges:
     *  the kernel rounds and chamfers only Edges that it knows as part of the Solid */
    _ownKEdges(edges:ShapeCollection):Array<KShape>
    {
        const kOwnEdges = this._kShape.subShapes('Edge');
        return edges.toArray().map(edge => kOwnEdges.find(kOwn => kOwn.isSame(edge._kShape)) ?? edge._kShape);
    }

    /** The Solid in the result of a kernel operation on this Solid */
    _kSolidOf(kResult:KShape):KShape
    {
        return (kResult.shapeType() === 'Solid') ? kResult : kResult.subShapes('Solid')[0];
    }

    /** Give the Solid rounded corners at its Edges with a given radius */
    @protectKernel(['Fillet size cannot be bigger then length of filleted Edge'])
    @checkInput([[Number,SOLID_FILLET_RADIUS], ['AnyShapeOrCollectionOrSelectionString',null]], ['auto','auto'])
    fillet(radius?:number, at?:null|AnyShapeOrCollectionOrSelectionString):this
    {
// make an effort to check and include Edges
        let filletEdges = new ShapeCollection();
        let solidEdges = this.edges();

        if (!at)
        {
            filletEdges = solidEdges; // all
        }
        else if(isSelectionString(at))
        {
            let selectionString = at as SelectionString;

            let selectedShapes = new ShapeCollection(this.select(selectionString)); // select might return Shape or ShapeCollection
            if (selectedShapes == null)
            {
                throw new Error(`Solid::fillet: ERROR\n Could not get any Shapes with selection string: ${selectionString}!`)
            }
            else {
                // we got some Shapes
                // if Vertices we need to convert to Edges
                if(selectedShapes.every(shape => shape.type === 'Vertex'))
                {
                    filletEdges = this._intersections(selectedShapes);
                }
                else {
                    filletEdges = selectedShapes.getSubShapes('Edge');
                }
            }
        }
        else {
            // just a collection
            filletEdges = new ShapeCollection(at);
        }

        // now check
        let checkedFilletEdges = new ShapeCollection();

        filletEdges.forEach(shape =>
        {
            let shapeType = shape.type;
            if (shapeType == 'Edge')
            {
                checkedFilletEdges.add(shape as Edge);
            }
            else if (['Face','Shell','Solid'].includes(shapeType))
            {
                checkedFilletEdges.add(shape.edges());
            }
            else if (shapeType == 'Vertex')
            {
                // even make Vertex work
                let intersectingEdges = solidEdges.intersecting(shape as Vertex);
                if (intersectingEdges.length > 0)
                {
                    checkedFilletEdges.add(intersectingEdges);
                }
            }
        })
        checkedFilletEdges = checkedFilletEdges.unique(); // filter out double geometries

        let checkedOfShapeFilletEdges = new ShapeCollection();
        
        // make sure all edges are directly actually part of Solid or equal (in that case convert to the Edge of Solid)
        checkedFilletEdges.forEach(edge => 
        {
            if (solidEdges.has(edge))
            {
                checkedOfShapeFilletEdges.add(edge)
            }
            else {
                let equalEdges = solidEdges.getEquals(edge)
                if(equalEdges.length > 0)
                {
                    checkedOfShapeFilletEdges.add(equalEdges.first());
                }
                else {
                    console.warn(`Skipped edge ${edge} that is not part of Solid or equal to a Edge in it!`)
                }
            } 
        });

        checkedOfShapeFilletEdges = checkedOfShapeFilletEdges.unique(); // again make sure we don't get doubles
        if (checkedOfShapeFilletEdges.length == 0)
        {
            throw new Error(`Solid::fillet: ERROR\nCould not get any valid Edges for filleting. Check given edges!`)
        }
        
        let kSolid:KShape;
        try
        {
            kSolid = this._kSolidOf(this._kShape.filleted(radius, this._ownKEdges(checkedOfShapeFilletEdges)));
        }
        catch(e)
        {
            throw new Error(`Solid::fillet: ERROR\nError generating filleted Solid: "${e?.message ?? e}". Check given Edge. Do the belong to Solid? Fillet size cannot be bigger then length of filleted Edge`);
        }

        if (!kSolid)
        {
            throw new Error(`Solid::fillet: ERROR\nError generating filleted Solid. Check given Edge. Do the belong to Solid?`);
        }
        this._fromKSolid(kSolid); // replace old Solid with new one

        return this;
    }


    /** Chamfer Solid at given Edges with given size */
    @checkInput([[Number, SOLID_CHAMFER_DISTANCE],['AnyShapeOrCollectionOrSelectionString',null]], ['auto','auto'])
    chamfer(distance?:number, edges?:AnyShapeOrCollectionOrSelectionString, ):this
    {
// make an effort to check and include Edges
         let chamferEdges = new ShapeCollection();
         let solidEdges = this.edges();
 
         if (edges === null)
         {
            chamferEdges = solidEdges; // all
         }
         else if(isSelectionString(edges))
         {
             const selectionString = edges as SelectionString;
 
             let selectedShapes = new ShapeCollection(this.select(selectionString));
             if (selectedShapes == null)
             {
                 throw new Error(`Solid::chamfer: ERROR\n Could not get any Shapes with selection string: ${selectionString}!`)
             }
             else {
                 // we got some Shapes
                 // if Vertices we need to convert to Edges
                 if(selectedShapes.every(shape => shape.type === 'Vertex'))
                 {
                    chamferEdges = this._intersections(selectedShapes);
                 }
                 else {
                    chamferEdges = selectedShapes.getSubShapes('Edge');
                 }
             }
         }
         else {
             // just a Shape or Collection
             chamferEdges = new ShapeCollection(edges);
         }
 
         // now check
         let checkedChamferEdges = new ShapeCollection();
 
         chamferEdges.forEach(shape =>
         {
             let shapeType = shape.type;
             if (shapeType == 'Edge')
             {
                checkedChamferEdges.add(shape as Edge);
             }
             else if (['Face','Shell','Solid'].includes(shapeType))
             {
                checkedChamferEdges.add(shape.edges());
             }
             else if (shapeType == 'Vertex')
             {
                 // even make Vertex work
                 let intersectingEdges = solidEdges.intersecting(shape as Vertex);
                 if (intersectingEdges.length > 0)
                 {
                    checkedChamferEdges.add(intersectingEdges);
                 }
             }
         })
         checkedChamferEdges = checkedChamferEdges.unique(); // filter out double geometries
 
         let checkedOfShapeChamferEdges = new ShapeCollection();
         
         // make sure all edges are directly actually part of Solid or equal (in that case convert to the Edge of Solid)
         checkedChamferEdges.forEach(edge => 
         {
             if (solidEdges.has(edge))
             {
                checkedOfShapeChamferEdges.add(edge)
             }
             else {
                 let equalEdges = solidEdges.getEquals(edge)
                 if(equalEdges.length > 0)
                 {
                    checkedOfShapeChamferEdges.add(equalEdges.first());
                 }
                 else {
                     console.warn(`Skipped edge ${edge} that is not part of Solid or equal to a Edge in it!`)
                 }
             } 
         });
 
         checkedOfShapeChamferEdges = checkedOfShapeChamferEdges.unique(); // again make sure we don't get doubles
         if (checkedOfShapeChamferEdges.length == 0)
         {
             throw new Error(`Solid::chamfer: ERROR\nCould not get any valid Edges for filleting. Check given edges!`)
         }
         
        let kSolid:KShape;
        try
        {
            // the same distance on both sides of every Edge
            kSolid = this._kSolidOf(this._kShape.chamfered(distance, -1, this._ownKEdges(checkedOfShapeChamferEdges)));
        }
        catch(e)
        {
            throw new Error(`Solid::chamfer: ERROR: Error generating chamfered Solid: "${e?.message ?? e}"`);
        }

        if (!kSolid)
        {
            throw new Error(`Solid::chamfer: ERROR: Error generating chamfered Solid`);
        }
        this._fromKSolid(kSolid); // replace old Solid with new one

        return this;
    }


    /** Alias for chamfer */
    @checkInput([[Number, SOLID_CHAMFER_DISTANCE],'AnyShapeOrCollection'], ['auto','ShapeCollection'])
    bevel(distance?:number, edges?:AnyShapeOrCollection):Solid
    {
        return this.chamfer(distance, edges);
    }



    @checkInput([[Number,SOLID_THICKEN_AMOUNT],['ThickenDirection',SOLID_THICKEN_DIRECTION],['AnyShapeOrCollectionOrSelectionString', []] ], ['auto','auto'])
    thicken(amount:number, direction?:ThickenDirection, excludeFaces?:AnyShapeOrCollectionOrSelectionString):Solid
    {
        return this.shell(amount,excludeFaces);
    }

    //// COMPUTED PROPERTIES ////

    normalAt(point:Point):Vector
    {
        console.error('Solid::normalAt: Not yet implemented. Try to extract a specific Face!')
        return null;
    }

    /** Even for Volume we try to calculate length
     *  For now just the largest size of the bbox
     *  Works well for boxes, but not more complex
     */
    length():number
    {
        return [this.bbox().width(),this.bbox().height(), this.bbox().depth()].sort((a,b) => b -a )[0]
    }

    area():number
    {
        return this.faces().reduce( ( sum,f) => sum + f.area(), 0 )
    }

    //// OUTPUT ////
    
    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Solid:${this.solidType()} numShells="${this.shells().length}" ${this.nodeString()}>`;
    }

}