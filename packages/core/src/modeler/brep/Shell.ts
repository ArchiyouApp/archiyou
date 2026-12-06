/** 
 * 
 *  Face.ts - A collection of Wires that form the (inner and outher) enclosure of a surface: together form a shell

 * 
 */

import type { MakeShellInput, ThickenDirection, ShapeType,
            AnyShapeOrCollection, AnyShapeSequence } from '.' // types

import { isCoordArray, isLinearShape } from '.' // typeguards

import { Vector, Point, Shape, Vertex, Edge, Wire, Face, Solid, ShapeCollection } from '.'

import { flattenEntities } from '.' // utils

import { triples } from './kernel'
import type { KShape } from './kernel'

// this can disable TS errors when subclasses are not initialized yet
type ISolid = Solid


// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { sceneAdd, sceneCarry } from '@archiyou/meshup'
import { checkInput, protectKernel } from './decorators'

type Vec3 = Array<number>

// Plain vector maths on [x,y,z] arrays
const vSub = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vAdd = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vDot = (a:ArrayLike<number>, b:ArrayLike<number>):number => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const vCross = (a:ArrayLike<number>, b:ArrayLike<number>):Vec3 => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const vLength = (a:ArrayLike<number>):number => Math.hypot(a[0], a[1], a[2]);
const vScaled = (a:ArrayLike<number>, f:number):Vec3 => [a[0]*f, a[1]*f, a[2]*f];
const vUnit = (a:ArrayLike<number>):Vec3 => vScaled(a, 1 / (vLength(a) || 1));

/** An Edge of a wireframe: its kernel Edge, the ids of the nodes it runs between, the unit
 *  directions in which it leaves them and points along it */
type FrameEdge = { kEdge:KShape, from:number, to:number, fromDir:Vec3, toDir:Vec3, points:Array<Vec3> }
/** A plane as a unit normal and its distance from the origin along it */
type FramePlane = { normal:Vec3, offset:number }

export class Shell extends Shape
{
    
    /* 
    Inherited from Shape:
        + _kShape
        + _kId
    Inheritec from Obj
        + _position:Vector
        + _k
    */

    constructor(entities?:any, ...args:Array<any>)
    {   
        super();

        if(entities == null)
        {
            //console.warn(`Shell::constructor: Empty Shell created!`)
        }
        else if(ShapeCollection.isShapeCollection(entities))
        {
            this.fromAll(entities);
        }
        else
        {
            let selectedEntities = (Array.isArray(entities) && !isCoordArray(entities)) ? (entities as Array<any>).concat(args) as Array<any>: [entities, ...args];
            selectedEntities = flattenEntities(selectedEntities); // NOTE: we could also use flattenEntitiesToArray            
            if(selectedEntities.length == 0)
            {
                console.warn(`Shell::constructor: Empty Shell created!`)
            }
            else {
                this.fromAll(selectedEntities);   
            }
        }   
    }

    /** Take a kernel Shell as this Shell
     *  NOTE: the kernel holds a Shell of one Face as that Face: this Shell then wraps a kernel Face
     *  @param round - kept for callers; the kernel's shapes need no rounding pass */
    _fromKShell(kShell:KShape, round:boolean=true):Shell
    {
        if (!kShell)
        {
            throw new Error(`Shell::_fromKShell: Could not make a valid Shell. Check if the kernel Shape is not null!`);
        }
        this._clearKShape();
        this._kShape = kShell;
        this._kId = this._hashcode();

        return this;
    }

    /** A Shell is a Shell, also when the kernel holds it as its single Face
     *  (or, forced from Faces that do not connect, as a group of Faces) */
    get type():ShapeType
    {
        return 'Shell';
    }

    @checkInput('MakeShellInput', 'ShapeCollection')
    fromAll(entities:MakeShellInput): Shell
    {
        const shapes = entities as ShapeCollection; // auto converted

        if (shapes.getShapesByType('Face').length >= 1)
        {
            const r = this.fromFaces(shapes); // Can return non-Shells -
            return (r instanceof Shell)
                    ? r as Shell
                    : (ShapeCollection.isShapeCollection(r))
                        ? (r as ShapeCollection).filter(s => s.type === 'Shell').first() as Shell
                        : null
        }
        else if (shapes.getShapesByType('Edge').length >= 2)
        {
            return this.fromEdges(shapes);
        }
    }

    @checkInput('Face', 'auto')
    fromFace(face:Face):Shell
    {
        // NOTE: the kernel gives a Shell of one Face back as that Face
        return this._fromKShell(this._k.makeShell([face._kShape]));
    }

    @checkInput(['MakeShellInput',[Boolean,false]], ['ShapeCollection', 'auto'])
    fromFaces(faces:MakeShellInput, forceShell?:boolean):Shell|AnyShapeOrCollection|null
    {
        let shapes = faces as ShapeCollection; // auto converted
        let facesCollection = shapes.getShapesByType('Face');

        if (facesCollection.length == 0)
        {
            console.error('Shell::fromAll: Could not create Shell, no Faces given. Empty Shell created!');
            return null; // NOTE: this will create an empty Shell
        }

        if (facesCollection.length == 1)
        {
            return this.fromFace(facesCollection.first() as Face);
        }

        // Faces sewn at the Edges they share: a single Shell, or a group of Shells and Faces when they do not all connect
        let kSewResult:KShape;
        try
        {
            kSewResult = this._k.makeShell(facesCollection.toArray().map(curFace => curFace._kShape));
        }
        catch(e)
        {
            console.error(`Shell::fromFaces: Could not combine ${faces.length} Faces into Shell!`);
            return null;
        }

        const sewResultType = this._getShapeTypeFromKShape(kSewResult)
        if (sewResultType === 'Shell' || forceShell)
        {
            if(sewResultType !== 'Shell')
            {
                console.warn(`Shell::fromFaces(): Combining Faces did not result in one Shell, but forceShell is set! a Bad Shell can be expected!`)
            }
            return this._fromKShell(kSewResult).checkAndFix() as Shell;
        }
        else {
            const nonShellShape = this._fromKShape(kSewResult);
            console.warn(`Shell::fromFaces(): Combining ${facesCollection.length} Faces resulted in result type "${nonShellShape.type}"`)
            return nonShellShape;
        }

    }

    /** Creates an Shell by interpolating between two (=Loft) or more Edges 
     *  Generally used in the context of filling but might be handy as seperate function */
    @checkInput('AnyShapeSequence', 'ShapeCollection')
    fromEdges(edges:AnyShapeSequence):Shell
    {
        let uncheckedEdges = edges as ShapeCollection; // auto converted
        let checkedEdges = uncheckedEdges.getShapesByType('Edge');

        if(checkedEdges.length == 0)
        {
            throw new Error(`Face::fromEdges: Please supply an array of Edges`);
        }
        else if (checkedEdges.length < 2)
        {
            throw new Error(`Face::fromEdges: Please supply an array of at least 2 Edges`);
        }
        else if (checkedEdges.length == 2)
        {
            // a lofted Face Surface
            const firstEdge = edges[0];
            const otherEdge = edges[1];
            const shellLoft = firstEdge._toWire()._lofted(otherEdge, false); // Shell only ( can have only 1 Face)
            this._fromKShell(shellLoft._kShape);
            
            return this;
        }
        else if(checkedEdges.length > 4)
        {
            throw new Error(`Face::fromBoundaryEdges: Please supply an array of maximum 4 Edges`);
        }
        else {
            // a smooth patch between 3 or 4 boundary Edges (the kernel puts them in an order that joins them)
            try
            {
                const kFace = this._k.makeFilledFace(this._k.makeWire(checkedEdges.toArray().map(e => e._kShape)));
                this._fromKShell(this._k.makeShell([kFace]));
            }
            catch(e)
            {
                console.error(`Shell::fromEdges: Could not make Shell: ${e?.message ?? e}`);
                return null;
            }

            return this;

        }
    }

    /** Create a Shell from a Wireframe of planar Edges or Wires:
     *  every closed loop of Edges that lies in one plane becomes a Face
     */
    @checkInput('AnyShapeOrCollection', 'ShapeCollection')
    fromWireFrame(wireframe:AnyShapeOrCollection):this
    {
        const allEdges = new ShapeCollection();
        (wireframe as ShapeCollection) // auto converted by checkInput
            .filter( s => isLinearShape(s))
            .forEach( s => allEdges.add(s.edges()))

        if (allEdges.length === 0){ throw new Error(`Shell::fromWireFrame: No edges found in input!`); }

        const kFaces = this._wireFrameFaces(allEdges.toArray().map(e => e._kShape));
        if (kFaces.length === 0)
        {
            throw new Error(`Shell::fromWireFrame: Could not get any Faces from Wires!`)
        }

        // NOTE: Faces that do not connect are still kept together in this Shell
        this.fromFaces(new ShapeCollection(kFaces.map(kFace => new Face()._fromKFace(kFace))), true);

        return this;
    }

    /** The planar Faces that the Edges of a wireframe enclose.
     *  The Edges are grouped by the planes they span; in every plane the Edges form a graph,
     *  and each region that graph encloses is a Face (a loop inside another is a hole in it) */
    _wireFrameFaces(kEdges:Array<KShape>):Array<KShape>
    {
        const tol = this._k.SHAPE_TOLERANCE;
        const near = (a:ArrayLike<number>, b:ArrayLike<number>) => vLength(vSub(a, b)) < tol;

        // The nodes of the wireframe: the end points of its Edges, the same within tolerance once
        const nodes:Array<Vec3> = [];
        const nodeOf = (p:Vec3):number =>
        {
            const found = nodes.findIndex(n => near(n, p));
            return (found >= 0) ? found : nodes.push(p) - 1;
        }

        const frameEdges:Array<FrameEdge> = kEdges.map(kEdge =>
        {
            const start = Array.from(kEdge.start());
            const end = Array.from(kEdge.end());
            return {
                kEdge: kEdge,
                from: nodeOf(start),
                to: nodeOf(end),
                fromDir: Array.from(kEdge.tangentAt(0)),
                toDir: vScaled(kEdge.tangentAt(1), -1),
                points: (kEdge.geomType() === 'LINE') ? [start, end] : triples(kEdge.pointsAlong(8)),
            }
        });

        // The planes: of every two Edges that leave a node in different directions, and of every curved Edge
        const asPlane = (normal:Vec3, point:Vec3):FramePlane =>
        {
            const lead = normal.find(c => Math.abs(c) > 1e-9) ?? 1;
            const n = vScaled(vUnit(normal), (lead < 0) ? -1 : 1); // one of the two normals of a plane, always the same one
            return { normal: n, offset: vDot(n, point) };
        }
        const cornerPlanes = nodes.flatMap((node, i) =>
        {
            const leaving = frameEdges.flatMap(e => [ ...(e.from === i ? [e.fromDir] : []), ...(e.to === i ? [e.toDir] : []) ]);
            return leaving.flatMap((d1, j) => leaving.slice(j + 1)
                                                .map(d2 => vCross(d1, d2))
                                                .filter(normal => vLength(normal) > 1e-6)
                                                .map(normal => asPlane(normal, node)));
        });
        const curvePlanes = frameEdges
                                .filter(e => e.kEdge.geomType() !== 'LINE')
                                .map(e => triples(this._k.makeWire([e.kEdge]).plane()))
                                .filter(plane => plane.length > 0)
                                .map(([origin, normal]) => asPlane(normal, origin));
        const planes = [...cornerPlanes, ...curvePlanes].reduce((unique:Array<FramePlane>, plane) =>
            unique.some(u => vLength(vSub(u.normal, plane.normal)) < 1e-6 && Math.abs(u.offset - plane.offset) < tol)
                ? unique
                : [...unique, plane], []);

        return planes.flatMap(plane =>
        {
            const inPlane = frameEdges.filter(e => e.points.every(p => Math.abs(vDot(plane.normal, p) - plane.offset) < tol));
            return this._planeGraphLoops(inPlane, plane).flatMap(kLoopEdges =>
            {
                const kWires = this._k.chainEdges(kLoopEdges, 0).filter(kWire => kWire.closed());
                return (kWires.length > 0) ? this._k.makeFaces(kWires) : [];
            });
        });
    }

    /** The regions that Edges in one plane enclose, each as the kernel Edges round it
     *  (those of its outer boundary, and of loops that hang inside it on a connecting Edge) */
    _planeGraphLoops(frameEdges:Array<FrameEdge>, plane:FramePlane):Array<Array<KShape>>
    {
        // An Edge with an end that no other Edge continues can not be part of a loop: take those away until none is left
        const withoutLooseEnds = (edges:Array<FrameEdge>):Array<FrameEdge> =>
        {
            const degree = edges.reduce((d:Record<number, number>, e) => ({ ...d, [e.from]: (d[e.from] ?? 0) + 1 }), {});
            const degreeBoth = edges.reduce((d:Record<number, number>, e) => ({ ...d, [e.to]: (d[e.to] ?? 0) + 1 }), degree);
            const kept = edges.filter(e => degreeBoth[e.from] >= 2 && degreeBoth[e.to] >= 2);
            return (kept.length === edges.length) ? kept : withoutLooseEnds(kept);
        }
        const edges = withoutLooseEnds(frameEdges);

        // A closed Edge (a Circle) is a loop by itself
        const closedLoops = edges.filter(e => e.from === e.to).map(e => [e.kEdge]);
        const open = edges.filter(e => e.from !== e.to);

        // Coordinates in the plane
        const axis = [0, 1, 2].map(i => (i === plane.normal.reduce((least, c, j, n) => (Math.abs(c) < Math.abs(n[least])) ? j : least, 0)) ? 1 : 0);
        const xDir = vUnit(vCross(plane.normal, axis));
        const yDir = vCross(plane.normal, xDir);
        const flat = (p:Vec3):[number, number] => [vDot(p, xDir), vDot(p, yDir)];

        // Every Edge is two half Edges: 2i runs along Edge i, 2i + 1 runs back
        const halfEdges = open.flatMap((e, i) => [2*i, 2*i + 1]);
        const edgeOf = (h:number) => open[h >> 1];
        const origin = (h:number) => (h % 2 === 0) ? edgeOf(h).from : edgeOf(h).to;
        const target = (h:number) => (h % 2 === 0) ? edgeOf(h).to : edgeOf(h).from;
        const angle = (h:number) =>
        {
            const [x, y] = flat((h % 2 === 0) ? edgeOf(h).fromDir : edgeOf(h).toDir);
            return Math.atan2(y, x);
        }
        // the half Edges that leave each node, counter-clockwise
        const leaving = halfEdges.reduce((byNode:Record<number, Array<number>>, h) =>
                            ({ ...byNode, [origin(h)]: [...(byNode[origin(h)] ?? []), h] }), {});
        Object.values(leaving).forEach(list => list.sort((a, b) => angle(a) - angle(b)));

        // Arriving at a node, go on along the first Edge clockwise from the one arrived on:
        // that walks round the region left of the half Edge, counter-clockwise
        const next = (h:number):number =>
        {
            const around = leaving[target(h)];
            return around[(around.indexOf(h ^ 1) - 1 + around.length) % around.length];
        }
        const visited:Record<number, boolean> = {};
        const walk = (h:number, loop:Array<number>):Array<number> =>
        {
            if (visited[h]){ return loop; }
            visited[h] = true;
            return walk(next(h), [...loop, h]);
        }
        const loops = halfEdges.reduce((all:Array<Array<number>>, h) => (visited[h]) ? all : [...all, walk(h, [])], []);

        // The area a loop encloses: positive when it runs counter-clockwise (a region), negative for the outside
        const area = (loop:Array<number>):number =>
        {
            const outline = loop.flatMap(h => ((h % 2 === 0) ? edgeOf(h).points : [...edgeOf(h).points].reverse()).slice(0, -1).map(flat));
            return outline.reduce((sum, p, i) =>
            {
                const q = outline[(i + 1) % outline.length];
                return sum + (p[0]*q[1] - q[0]*p[1]) / 2;
            }, 0);
        }

        const regionLoops = loops
                .filter(loop => area(loop) > this._k.SHAPE_TOLERANCE ** 2)
                // an Edge walked both ways only connects loops: it bounds nothing
                .map(loop => loop.filter(h => !loop.includes(h ^ 1)).map(h => edgeOf(h).kEdge))
                .filter(kLoopEdges => kLoopEdges.length > 0);

        return [...closedLoops, ...regionLoops];
    }


    //// TRANSFORMATIONS ////

    /** Get the outer Wire of Shell (private) */
    _toWire():Wire
    {
        return this.outerWire();    
    }

    /** Get the outer Wire of Shell */
    @sceneAdd
    toWire():Wire
    {
        return this._toWire();
    }

    /** Returns the first Face. Handy for one Face Shells (private) */
    _toFace():Face
    {
        return this.faces()[0];
    }

    @sceneAdd
    toFace():Face
    {
        return this._toFace();
    }

    _toSolid():ISolid
    {
        return new Solid().fromShell(this);
    }

    @sceneAdd
    toSolid():ISolid
    {
        return new Solid().fromShell(this);
    }

//// COMPUTED PROPERTIES ////

    /** Get outer Wire of this Shell: the boundary of an open Shell  */
    outerWire():Wire
    {
        // A Shell of only one Face: the outer Wire of that Face
        if(this.faces().length == 1)
        {
            return this.faces()[0].outerWire();
        }
        else {
            const tol = this._k.SHAPE_TOLERANCE;
            // The boundary is made of the Edges that only one Face uses
            const kFaceEdges = this._kShape.subShapes('Face').flatMap(kFace => kFace.subShapes('Edge').map(kEdge => ({ kFace: kFace, kEdge: kEdge })));
            const uses = kFaceEdges.reduce((count:Map<string, number>, fe) => count.set(fe.kEdge.key(), (count.get(fe.kEdge.key()) ?? 0) + 1), new Map<string, number>());

            // ... but not the seam of a Face that closes on itself (a cylinder): there the Face lies on both sides of the Edge
            const isSeam = (kFace:KShape, kEdge:KShape):boolean =>
            {
                if (kFace.geomType() === 'PLANE'){ return false; }
                const mid = kEdge.pointAt(0.5);
                const sideways = vUnit(vCross(kFace.normalAt(mid), kEdge.tangentAt(0.5)));
                const step = Math.max(tol * 10, kEdge.length() * 1e-3);
                return [1, -1].every(side =>
                {
                    const p = vAdd(mid, vScaled(sideways, side * step));
                    return this._k.distance(this._k.makeVertex(p[0], p[1], p[2]), kFace)[0] < step * 0.5;
                });
            }

            const kFreeEdges = kFaceEdges
                                .filter(fe => uses.get(fe.kEdge.key()) === 1 && !isSeam(fe.kFace, fe.kEdge))
                                .map(fe => fe.kEdge);

            if (kFreeEdges.length === 0){ return null; } // a closed Shell has no boundary

            // Make sure we get one closed Wire: the longest
            const wires = this._k.chainEdges(kFreeEdges, 0).map(kWire => new Wire()._fromKWire(kWire));
            const closedWires = wires.filter(w => w.closed());
            return ((closedWires.length > 0) ? closedWires : wires).sort((a, b) => b.length() - a.length())[0];
        }
    }

    /** Calculated center of Surface (not middle!) */
    center():Point
    {
        return new Point(Array.from(this._kShape.center()));
    }

    is2DXY(): boolean 
    {
        return this.vertices().every(v => (v as Vertex).z <= this._k.SHAPE_TOLERANCE)
    }

    // !!!! TODO !!!!
    normal():Vector
    {
        console.warn('Shell::normal: Not implemented yet! Using method on first Face!');
        return (this.faces().first() as Face).normal(); // NOTE: Don't use center because it might not be on the Shell
    }

    /** Get normal at a given Point on the surface */
    // !!!! TODO !!!!
    normalAt(point:Point):Vector
    {
        console.warn('Shell::normalAt: Not implemented yet! Use method on first Face!');
        return (this.faces().first() as Face).normalAt(point);
    }

    //// OPERATIONS ON SHELL ////

    /*
        Shape._offsetted
        Shape.offset
        Shape.offsetted
    */ 

    /** Thicken the shell to create a Solid (private: without adding to Scene) */
    @checkInput([Number,'ThickenDirection'],['auto','auto'])
    _thickened(amount:number, direction:ThickenDirection):ISolid
    {   
// NOTE: same API as thickened everywhere else!
        // NOTE: amount - or + does not really matter

        // special default case: centered thickening
        if(direction == 'center' || direction == null)
        {
            let oneSideShell = this._offsetted(amount/2);
            let otherSideShell = this._offsetted(-amount/2);

            let newSolid = (oneSideShell as Shell)._bridge(otherSideShell as Shell);

            return newSolid;
        }
        else {
            // we got a direction indication: either a string or real Point
            let directionPosition:Point;

            if (typeof direction == 'string')
            {   
                // direction indications using the bbox indication              
                let percXYZ = this._alignStringToAlignPerc(direction);
                let bbox = this.bbox().enlarged(10); // make a bigger bbox just to avoid zero dimensions for horizontal/vertical lines
                directionPosition = bbox.getPositionAtPerc(percXYZ[0], percXYZ[1], percXYZ[2]);
            }
            else {
                directionPosition = new Vector().fromAll(direction);
            }

            // we got a direction to thicken to
            let oneSideSolid = this._bridgeThickened(amount);
            let otherSideSolid = this._bridgeThickened(-amount);

            let d1 = directionPosition._toVertex().distance(oneSideSolid.center()._toVertex());
            let d2 = directionPosition._toVertex().distance(otherSideSolid.center()._toVertex());

            if(d1 <= d2)
            {
                return oneSideSolid;
            }
            else {
                return otherSideSolid;
            }
        }
    }


    /** Private method that is used by thickened */
    @checkInput(Number, 'auto')
    _bridgeThickened(amount:number):ISolid
    {        
        let result = this._offsetted(amount);

        if (ShapeCollection.isShapeCollection(result))
        {
            console.warn(`Shell:_bridgeThickened: offset resulted in multiple Shapes. Took first`);
            result = (result as ShapeCollection).first();
        }

        // The offset gives a Shell, not a Solid:
        // close it by finding two outerwiresfor the original shell and offsetted shell, then create extra Shell for sides by lofting the two outer wires
        if (result.type == 'Shell')
        {
            // We get an offset Shell in the result
            return  this._bridge(result as Shell);
        }
        else {
            console.error(`Shell:_bridgeThickened: Offsetted failed in thicken operation. Check validity of given Shell!`);
            return null;
        }
            
    }

    /** Stitch two Shells together to create a Solid (EXPERIMENTAL) */
    @protectKernel([`This is an experimental method. Might not work!`])
    @checkInput(Shell, 'auto')
    _bridge(other:Shell):ISolid
    {
        const offsetShellWire = (other as Shell).outerWire();
        const originaShellWire = this.outerWire();
        const sideShell = originaShellWire._lofted(offsetShellWire, false) as Shell;
        const newSolid = new Solid().fromShells(new ShapeCollection(this, other as Shell,sideShell));
        return newSolid;
    }

    //// OUTPUT ////
    
    /** Export entity and minimal data as string (used for outputting on console and hashing ) */
    toString():string
    {
        return `<Shell numFaces="${this.faces().length}" ${this.nodeString()}>`;
    }

}