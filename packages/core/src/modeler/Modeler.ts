/**
 *   
 *   Modeler.ts
 * 
 *   General modeling API wrapping Brep and Mesh modeling. 
 *   
 *   - Multimode shapes: Modeler can switch between different modes: mesh or brep
 *      - Mesh is using Meshup and is faster, more robust and smaller WASM size, but less accurate
 *      - BREP is using cadrs (a B-rep kernel in Rust): exact surfaces, but slower and a bigger WASM
 
 *   - SmartShapes: Offer unified interface over different kernel shapes, with automatic conversion and delegation to the underlying kernel shape.
 *  
 *   Basic functionality of modeler:
 *    - Basic settings: units(), 
 *    - Explicit switching of mode: mesh(), brep() [hopefully not needed]
 *    - Create primitive shapes: box(), sphere(), boxbetween()
 *    - Add shapes automatically to shape at appropriate place
 *    - 2D sketching: sketch('xy).lineTo(100,10) ...
 *    - Scene management:
 *          - create layers: layer('diagram').color
 *          - capture shapes at given code intervals (TODO)
 * 
 *   TODO:
 *      - bring API of Meshup and Brep kernels closer together
 *          for example: Meshup.Mesh.Box() vs Brep.Solid.makeBox()
 *  
 */


import type { ArchiyouModules, ArchiyouStateData } from "../types";
import type { ModelMode, ModelUnits, KernelClasses, ModelerSceneExportGLTFOptions, ModelerTextOptions } from "./types";

import { ModelModeSchema, ModelUnitsSchema, PointLikeSchema } from "./schemas";

import { Type } from 'typebox'

import { validate, optional } from "../decorators";
import { type AnyShape, isAnyShape } from "./types";
import { isKernelShapeCollection, isKernelShapeOrCollection } from "./typeguards";

import { buildDXF, cascadedStyleData, type toDXFOptions } from "../exporters/DXFExporter";
import { detectExportFrame } from "./utils";
import { buildSVG, buildProjectionSVG, buildThumbnailSVG, buildThumbnailSVGFromCurves, sceneSVG,
    type toSVGOptions, type toProjectionSVGOptions,
    type ThumbnailSVGOptions, type ThumbnailSVGResult } from "../exporters/SVGExporter";
// Type-only: ./DAEExporter is reached through a dynamic import in toDAE() so the COLLADA
// writer and its ~171 KB of base64 WASM stay out of the eager bundle. See DAEExporter.ts.
import type { toDAEOptions } from "../exporters/DAEExporter";
import { hasScopeOptions, scopeOptionsOf, scopedScene, scopedShapes, type ExportScopeOptions } from "../exporters/exportScope";
import type { toFCStdOptions } from "../exporters/FCStdExporter";
import type { toSCADOptions, SCADResult } from "../exporters/SCADExporter";
import type { BuildIFCOptions } from "../exporters/IFC4Exporter";

/** The IFC classifier and exporter, loaded on demand like the other exporters: it is large and most
 *  runs never use it. toIFC() loads it itself. explainIFC() is synchronous for scripts, so the Runner
 *  loads it before running a script that calls explainIFC() (Runner._loadIFCWhenUsed). */
let ifcModule: typeof import("../exporters/IFC4Exporter") | null = null;

/** Load the IFC module once; later calls resolve immediately. */
export async function loadIFCModule(): Promise<typeof import("../exporters/IFC4Exporter")>
{
    ifcModule ??= await import("../exporters/IFC4Exporter");
    return ifcModule;
}

// Meshup namespace — imported as value (for instanceof) and type
import * as meshup from '@archiyou/meshup'

// Side-effect import: augments meshup Shape/SceneNode/ShapeCollection prototypes with the
// visual/app methods (dimension, label, material, onClick, addToScene, toDXF, …). Must load
// before any script runs so those methods exist on the meshup shapes the modeler returns.
import './shapeAnnotations'
import { applyShapeAnnotations } from './shapeAnnotations'

import type { Brep } from './brep/index'
// Type-only namespace import: gives us brepTypes.Point / .AnyShape etc. for the union types
// below WITHOUT pulling the brep barrel into the module graph at runtime.
import type * as brepTypes from './brep/index'

/** The meshup module namespace as a type. meshup no longer exports this alias itself:
 *  a self-referential `typeof import('./index')` inside its barrel broke its dts rollup. */
type Meshup = typeof import('@archiyou/meshup')

import { defaultTextFont, getFont, registerFont, fetchFont } from "./TextFonts";
import { SceneNodeGraphNode, isPointLike } from "@archiyou/meshup";
import { Layouter, copyShapeDetached } from "./Layouter";
import { findAnchor, withAnchor, type Anchor, type AnchorOptions, type AnchorSet } from './anchors';
import './topology/install'; // shape.topology()
import { GLTFBuilder } from "../GLTFBuilder";
import { Animator, animationNamesFor } from "../animator/Animator";
import { Make } from '../make/Make';
import { brepShapeToMeshup, meshupShapeToBrep, isBrepShape, DEFAULT_MESHING_QUALITY } from './brep/toMeshup';

import { systemOfUnit, MM_PER_UNIT } from '../units/UnitConverter';
import { isMeshSolid } from './typeguards';

// Union classes that combine meshup and brep
type PointLike = meshup.PointLike // only use one
type Point = meshup.Point | brepTypes.Point
type Vector = meshup.Vector | brepTypes.Vector
type Vertex = meshup.Vertex | brepTypes.Vertex
/** Anything a Modeler primitive can hand back, from either kernel. Scripts mostly chain on
 *  this, so it stays deliberately loose — the concrete class depends on the active kernel. */
type AnyKernelShape = meshup.Mesh | meshup.Curve | meshup.Polygon | meshup.Vertex | brepTypes.AnyShape


export class Modeler
{
    private _mode: ModelMode = 'mesh'
    
    private _kernels = {
        mesh: null as Meshup | null,
        brep: null as Brep | null, // loaded lazily by _loadBrep() - the OC WASM is 10MB
    } as Record<ModelMode, any>

    declare private _modules: ArchiyouModules
    private _units: ModelUnits
    // Display preference (metric/imperial) — presentation only, does not change
    // geometry. Set from the execution request; unset follows units(), see unitSystem()
    private _unitSystem?: 'metric'|'imperial'

    declare private _scene: meshup.SceneNode
    declare private _activeLayer: meshup.SceneNode | null
    declare private _activeSketch: any
    declare private _make: Make
    /** Cached brep view of `classes` — see the getter. */
    private _brepClasses: KernelClasses | null = null

    /** Serial-id sequence for shapes adopted into this modeler's scene. One counter per
     *  Modeler — Runner.initLocalArchiyou() builds a fresh Modeler per scope, so the main
     *  run and every $component() activation number independently and cannot interleave.
     *  Rebased by reset(); the scene root pulls from it via setSidProvider(). */
    private _sidSeq = 0

    /** The anchors of the script itself (see $anchor()): a component's model() has them
     *  @internal */
    declare _anchorSet: AnchorSet

    /** Open captures (see beginCapture), innermost last, each with the active layer to go
     *  back to when it ends */
    private _captures: Array<{ node: meshup.SceneNode, previous: meshup.SceneNode | null }> = []

    /** Annotations the exporters use instead of the Annotator's, set by withScene() */
    private _exportAnnotations: Array<any> | null = null
    
    stats:Record<string,any> = {}; // stats of last operation

    constructor(mode: ModelMode = 'mesh', units: ModelUnits = 'mm')
    {
        this._mode = mode;
        this._units = units;

        this.reset();
    }

    setArchiyou(modules: ArchiyouModules)
    {
        this._modules = modules;
        this.setMake();
    }

    /** Make are some handy modules. 
     *  Set it on this Modeler instance
     *  user can access them with modeler.make.wall()  */
    setMake()
    {
        // one Make per Modeler: the script's `make` and what shapes reach through their modeler
        // (shape.product()) must be the same; a new run only resets what Make keeps per run
        this._make ??= new Make(this);
        this._make.setArchiyou(this._modules);
    }

    /** Public access to the archiyou modules (annotator, calc, docs, console, ...) */
    get modules(): ArchiyouModules
    {
        return this._modules;
    }

    /** Alias for modules */
    get archiyou(): ArchiyouModules
    {
        return this._modules;
    }

    /** Can instance of Make */
    get make(): Make
    {
        if(!this._make) throw new Error('Make module not set. Call setArchiyou() first.');
        return this._make;
    }

    /** Reset state */
    reset()
    {
        this._scene = meshup.SceneNode.root<meshup.SceneNode>('root'); // new scene root
        this._sidSeq = 0; // a run starts numbering from 1 again
        this._scene.setSidProvider(() => this._nextSid());
        this._captures = [];
        this._anchorSet = [];
        this._exportAnnotations = null;
        this._setActiveLayer(this._scene);
        this.setMake();
    }

    /** Hand out the next shape serial id. Installed on the scene root as a provider by
     *  reset(), so the meshup scene layer can number adopted shapes without knowing about
     *  the Modeler — the same arrangement as the active layer below. */
    private _nextSid(): number
    {
        return ++this._sidSeq
    }

    /** Highest serial id handed out so far (= number of shapes adopted this run). */
    lastSid(): number
    {
        return this._sidSeq
    }

    /** Set the active layer (where new shapes land) and mirror it onto the scene root so
     *  the meshup scene decorators can resolve it from any in-scene shape via
     *  `node.root().activeLayer()`. */
    private _setActiveLayer(node: meshup.SceneNode | null): void
    {
        this._activeLayer = node;
        this._scene?.setActiveLayer(node);
        // Shapes made from captured shapes resolve their layer through the capture root
        this._captures?.at(-1)?.node.setActiveLayer(node);
    }

    /** Adopt a freshly-created meshup shape into this modeler: tag it with the modeler
     *  back-reference (so its augmented visual methods can reach the app modules) and add it
     *  to the scene at the active layer. Returns the same shape for chaining. */
    private _adopt<T>(shape: T): T
    {
        if (shape === null || shape === undefined)
        {
            // A kernel factory returned nothing. Say so here — otherwise this surfaces to the
            // script author as "Cannot set properties of null (setting '_modeler')".
            throw new Error(
                `Modeler: the ${this._mode} kernel could not build that shape (it returned nothing). ` +
                `Check the arguments — for example, that the points span the plane or volume you expect.`);
        }
        (shape as any)._modeler = this;
        this.addToScene(shape);
        return shape;
    }

    /** Guard for primitives only the brep kernel provides (spiral, cone, basePlane). */
    private _requireBrep(method: string): void
    {
        if (this._mode !== 'brep')
        {
            throw new Error(
                `Modeler::${method}(): only available in brep mode — the mesh kernel has no ` +
                `${method} primitive. Switch kernels with mode('brep') or run with kernel: 'brep'.`);
        }
    }

    /** Get active kernel */
    kernel(): Meshup|Brep
    {
        return this._kernels[this._mode];
    }

    /** Switch model kernels, load if needed */
    async switch():Promise<ModelMode>
    {
        this._mode = this._mode === 'mesh' ? 'brep' : 'mesh';
        await this.load();
        return this._mode;
    }

    //// LOADING OF KERNELS ////

    /** Load the kernels this Modeler needs.
     *
     *  The MESH kernel is always loaded, in both modes. It is not just a geometry kernel here:
     *  it owns the scene graph (SceneNode), the style model and the GLTF/SVG exporters that
     *  both kernels share, and Modeler.sketch() uses meshup.Sketch whatever the mode. The brep
     *  kernel is loaded on top of it only when brep mode is selected — its WASM is ~7MB,
     *  soa mesh-only run must never pay for it. */
    async load(): Promise<this>
    {
        try
        {
            if(!this._kernels.mesh)
            {
                await this._loadMeshup();
            }
            if(this._mode === 'brep' && !this._kernels.brep)
            {
                await this._loadBrep();
            }
        }
        catch (e)
        {
            console.error(`Failed to load ${this._mode} kernel:`, e);
            throw e;
        }

        return this;
    }

    async _loadMeshup()
    {
        const t = performance.now();
        this._kernels.mesh = (await import('@archiyou/meshup')) as Meshup;
        await this._kernels.mesh.init(); // load wasm
        console.info(`Meshup kernel loaded in ${Math.round(performance.now() - t)} ms`);
    }

    async _loadBrep()
    {
        const t = performance.now();
        this._kernels.brep = (await import('./brep/index')) as Brep;
        const oc = await this._kernels.brep.init(); // load wasm

        // Give brep Shapes the same app-level methods (.dim(), .label(), .material(), …).
        // Done here, not at import time, so a mesh-only run never touches the OC barrel.
        applyShapeAnnotations(this._kernels.brep.Shape, this._kernels.brep.ShapeCollection, 'brep');

        console.info(`BREP kernel loaded in ${Math.round(performance.now() - t)} ms`);
    }

    /* At least one kernel is loaded */
    loaded():boolean
    {
        return !!this._kernels.mesh || !!this._kernels.brep;
    }

    /** Copy already-loaded kernel references from another Modeler (e.g. the Runner's pre-loaded modeler) */
    inheritKernels(source: Modeler): this
    {
        (Object.keys(source._kernels) as ModelMode[]).forEach(mode =>
        {
            if (source._kernels[mode] && !this._kernels[mode])
                this._kernels[mode] = source._kernels[mode];
        });
        return this;
    }


    /** Kernel classes under ONE set of names, whichever kernel is active.
     *
     *  App modules (the Annotator above all) build helper geometry through this — `classes.
     *  Curve.Line(a, b)`, `new classes.Point(...)` — and must not care which kernel is running.
     *  The mesh kernel already uses these names; brep names its equivalents differently
     *  (Edge/Solid) and builds via `new Edge().makeLine()` rather than a static, so brep gets a
     *  thin adapter. Built once per kernel and cached. */
    get classes(): KernelClasses
    {
        const k = this.kernel();
        if (!k) throw new Error(`Modeler.classes: kernel '${this._mode}' is not loaded. Call load() first.`);

        if (this._mode !== 'brep') { return k as KernelClasses } // meshup already matches

        if (!this._brepClasses)
        {
            const K = k as Brep;
            // A Curve that behaves like meshup's: same constructor, plus the static factories
            // the app calls. brep's linear shape is Edge.
            class BrepCurve extends (K.Edge as any)
            {
                static Line(start: any, end: any) { return new K.Edge().makeLine(start, end) }
                static Arc(start: any, mid: any, end: any) { return new K.Edge().makeArc(start, mid, end) }
            }

            this._brepClasses = {
                Point:           K.Point,
                Vector:          K.Vector,
                Vertex:          K.Vertex,
                Shape:           K.Shape,
                Curve:           BrepCurve,
                Mesh:            K.Solid,   // brep's volumetric shape
                ShapeCollection: K.ShapeCollection,
                Bbox:            K.Bbox,
            } as unknown as KernelClasses;
        }

        return this._brepClasses;
    }

    scene(): meshup.SceneNode
    {
        return this._scene;
    }

    layouter(): Layouter
    {
        return new Layouter(this._scene, { mmPerUnit: MM_PER_UNIT[this._units] ?? 1 })
    }

    /** Add a meshup shape (or array of shapes) to the scene at the active layer. Tags each
     *  with the modeler back-reference so its augmented visual methods can reach the app. */
    addToScene(shape: any | Array<any>): meshup.SceneNode
    {
        const shapes = Array.isArray(shape) ? shape : [shape];
        // Structural check, not an instanceof one: brep Shapes answer isShapeClass() too, and
        // both kernels' shapes go into the same scene.
        if (!shapes.every(s => isAnyShape(s) || s?.isShapeClass?.()))
        {
            throw new Error('Modeler::addToScene(): argument must be a Shape (mesh or brep) or an array of them.');
        }
        shapes.forEach(s =>
        {
            (s as any)._modeler = this;
            // A shape marked tmp() opts out of the scene.
            if ((s as any)._suppressScene) return;
            this._activeLayer!.addShape(s as any);
        });
        return this._activeLayer!;
    }

    /** Set Modeler mode: mesh (default) or brep */
    @validate(ModelModeSchema)
    mode(m?:ModelMode):ModelMode
    {
        if(m){ this._mode = m } // setter
        return this._mode;
    }

    /** Get or set the units the model is built in: all sizes in the script are in these
     *  units. The default is millimetres.
     *
     *  @param u The units to use, such as `'mm'`, `'cm'`, `'m'` or `'inch'`. Leave out to only read them.
     *  @returns The units now in use
     *
     *  @example
     *  units('cm')
     *  box(100, 60, 4) // a table top of 1 m by 60 cm
     */
    @validate(ModelUnitsSchema)
    units(u?:ModelUnits):ModelUnits
    {
        if(u){ this._units = u } // setter
        return this._units;
    }

    /** Display unit system (metric/imperial) — presentation preference only. Unless a request
     *  sets it, it is the system of the model's units(): inch or feet make it imperial. */
    unitSystem(s?:'metric'|'imperial'):'metric'|'imperial'
    {
        if(s){ this._unitSystem = s } // setter
        return this._unitSystem ?? systemOfUnit(this._units);
    }

    //// ==== MODELING PRIMITIVES ==== ////

    /*  Every primitive dispatches on the active kernel. The mesh branch builds meshup shapes;
        the brep branch builds brep ones.Both land in the SAME scene via _adopt(), and
        both are exported by the same pipeline — see Modeler._exportGLBWithOptions().

        NOTE: the @validate schemas are shared by both branches. They use meshup's isPointLike,
        so brep's extra coord forms (relative strings like '+10') are not accepted at this
        level — use the brep classes directly if you need those. */

    /** The loaded brep kernel namespace. Throws a useful error when brep mode was selected but
     *  the kernel never loaded (load() is async and must have completed). */
    private _brep(): Brep
    {
        const k = this._kernels.brep as Brep | null;
        if (!k)
        {
            throw new Error(
                `Modeler: brep mode is selected but the BREP kernel is not loaded. ` +
                `Call \`await modeler.load()\` (or set the kernel on the run request) first.`);
        }
        return k;
    }

    //// POINTLIKES ////

    /** Make a point: a position in space, used to place and measure shapes. A point is
     *  not a shape and does not show up in the model; use vertex() for a visible one.
     *
     *  @param xp The x coordinate, or the whole point as `[x, y, z]`
     *  @param y The y coordinate
     *  @param z The z coordinate
     *
     *  @example
     *  p = point(100, 0, 50)
     *  box(20).moveTo(p)
     */
    @validate(PointLikeSchema)
    point(xp?:PointLike, y?:number, z?:number): Point
    {
        if (this._mode === 'brep') return new (this._brep().Point)(xp as any, y, z)
        return new meshup.Point(xp, y, z) as meshup.Point
    }

    /** Make a vector: a direction with a length, for moving and orienting shapes.
     *
     *  @param xp The x component, or the whole vector as `[x, y, z]`
     *  @param y The y component
     *  @param z The z component
     *
     *  @example
     *  up = vector(0, 0, 200)
     *  box(50).move(up)
     */
    @validate(PointLikeSchema)
    vector(xp?:PointLike, y?:number, z?:number): Vector
    {
        if (this._mode === 'brep') return new (this._brep().Vector)(xp as any, y, z)
        return new meshup.Vector(xp, y, z) as meshup.Vector
    }


    /** Make a vertex: a point that is part of the model, so it shows in the viewer and
     *  can be coloured, named and exported.
     *
     *  @param xp The x coordinate, or the whole point as `[x, y, z]`
     *  @param y The y coordinate
     *  @param z The z coordinate
     *
     *  @example
     *  vertex(0, 0, 100).color('red').name('top')
     */
    @validate(PointLikeSchema)
    vertex(xp?:PointLike, y?:number, z?:number): Vertex
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Vertex)(xp as any, y, z))
        return this._adopt(new meshup.Vertex(meshup.Point.from(xp, y, z)) as meshup.Vertex)
    }


    //// LINEAR SHAPES ////

    /** Make a straight line between two points.
     *
     *  @param start Where the line starts, like `[0, 0, 0]`
     *  @param end Where the line ends
     *
     *  @example
     *  line([0, 0, 0], [200, 100, 0]).color('blue')
     */
    @validate(PointLikeSchema, PointLikeSchema)
    line(start: PointLike, end: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Edge)().makeLine(start as any, end as any))
        return this._adopt(meshup.Curve.Line(start, end) as meshup.Curve)
    }

    /** Make a circular arc through three points.
     *
     *  @param start Where the arc starts
     *  @param mid A point the arc passes through, which sets how far it bends
     *  @param end Where the arc ends
     *
     *  @example
     *  arc([0, 0, 0], [100, 50, 0], [200, 0, 0])
     */
    @validate(PointLikeSchema, PointLikeSchema, PointLikeSchema)
    arc(start: PointLike, mid: PointLike, end: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Edge)().makeArc(start as any, mid as any, end as any))
        // 'threepoint', as documented and as brep does: meshup's own default reads `mid` as a
        // tangent direction (kernel-divergences item 1)
        return this._adopt(meshup.Curve.Arc(start, mid, end, 'threepoint') as meshup.Curve)
    }

    /** Make a smooth curve through a list of points.
     *
     *  @param points The points the curve passes through, in order
     *
     *  @example
     *  spline([0, 0, 0], [100, 80, 0], [200, 0, 0], [300, 60, 0])
     */
    spline(...points: PointLike[]): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Edge)().makeSpline(points as any))
        return this._adopt(meshup.Curve.Interpolated(...points) as meshup.Curve)
    }

    /** Make a line with corners: straight segments from point to point.
     *
     *  @param points The points in order, as a list or one by one
     *
     *  @example
     *  polyline([0, 0, 0], [100, 0, 0], [100, 100, 0], [200, 100, 0])
     */
    polyline(points: PointLike | PointLike[], ...args: PointLike[]): AnyKernelShape
    {
        if (this._mode === 'brep')
        {
            const pts = (isPointLike(points) ? [points, ...args] : [...(points as PointLike[]), ...args]);
            return this._adopt(new (this._brep().Wire)(pts as any))
        }
        return this._adopt(meshup.Curve.Polyline(points, ...args) as meshup.Curve)
    }

    /** Makes a 2D Spiral. brep only — meshup has no spiral primitive yet. */
    spiral(firstRadius: number = 20, secondRadius: number = 50, angle: number = 360, lefthand: boolean = false): AnyKernelShape
    {
        this._requireBrep('spiral');
        return this._adopt(new (this._brep().Wire)().makeSpiral(firstRadius, secondRadius, angle, lefthand))
    }

    /** Makes a Helix about `direction` through `pivot`: `radius`, rising `height` over `angle`
     *  degrees (right hand, or left with `lefthand`). With `coneSemiAngle` (degrees) it runs on a
     *  cone and ends `height·cos α` high. Sweep a thread profile along it with
     *  `profile.sweep(helix, true, false, null, direction)` to keep the profile axial.
     *  brep: an exact curve; mesh: a 3D polyline through the same points. */
    helix(radius: number = 50, height: number = 100, angle: number = 360, pivot?: PointLike,
          direction?: PointLike, lefthand: boolean = false, coneSemiAngle?: number): AnyKernelShape
    {
        if (this._mode === 'brep')
        {
            return this._adopt(new (this._brep().Wire)().makeHelix(
                radius, height, angle, pivot as any, direction as any, lefthand, coneSemiAngle))
        }
        return this._adopt(meshup.Curve.Helix(radius, height, angle, pivot, direction, lefthand, coneSemiAngle))
    }

    //// CLOSED 2D SHAPES ////

    // Both kernels return the OUTLINE, not a surface: a Curve on mesh, a Wire on brep.
    // (Getting this wrong made brep rects answer to the surface API instead of the curve
    // API — .segment()/.extend()/.toPolygon() all missed.)
    /** Make a rectangle outline, flat on the ground. Use plane() for a filled rectangle.
     *
     *  @param width Size along x
     *  @param depth Size along y
     *  @param center Where the middle of the rectangle goes
     *
     *  @example
     *  rect(200, 100).color('orange')
     */
    rect(width: number = 100, depth: number = 100, center: PointLike = [0, 0, 0]): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Wire)().makeRect(width, depth, center as any))
        return this._adopt(meshup.Curve.Rect(width, depth, center) as meshup.Curve)
    }

    /** Make a rectangle outline with two opposite corners at the given points.
     *
     *  @param from One corner
     *  @param to The opposite corner
     *
     *  @example
     *  rectBetween([0, 0, 0], [300, 200, 0])
     */
    @validate(PointLikeSchema, PointLikeSchema)
    rectBetween(from: PointLike, to: PointLike): AnyKernelShape
    {
        // Outline, like rect(). makePlaneBetween (not makeRectBetween) because the latter is
        // XY-only, while the mesh kernel accepts two points spanning any base plane; the
        // resulting Face is reduced to its outer Wire.
        if (this._mode === 'brep')
        {
            const face = new (this._brep().Face)().makePlaneBetween(from as any, to as any);
            return this._adopt(face ? (face as any).outerWire?.() ?? face : face)
        }
        return this._adopt(meshup.Curve.RectBetween(from, to) as meshup.Curve)
    }

    /** Creates a closed planar Polygon from 3+ points.
     *  Accepts either an array — polygon([p1, p2, p3]) — or flat args — polygon(p1, p2, p3). */
    polygon(vertices: PointLike | PointLike[], ...args: PointLike[]): AnyKernelShape
    {
        const points = (isPointLike(vertices) ? [vertices, ...args] : [...(vertices as PointLike[]), ...args]) as PointLike[];
        if (this._mode === 'brep') return this._adopt(new (this._brep().Face)().fromVertices(points as any))
        return this._adopt(new meshup.Polygon(points) as meshup.Polygon)
    }

    /** Make a circle outline, flat on the ground.
     *
     *  @param radius Radius of the circle
     *  @param center Where the middle of the circle goes
     *
     *  @example
     *  circle(80, [100, 0, 0])
     */
    circle(radius: number = 50, center: PointLike = [0, 0, 0]): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Edge)().makeCircle(radius, center as any))
        return this._adopt(meshup.Curve.Circle(radius, center) as meshup.Curve)
    }

    /** Make a regular polygon outline: all sides and corners equal, like the hexagon of a nut.
     *  One corner points along x.
     *
     *  @param sides Number of sides, 3 or more
     *  @param radius From the middle to a corner. With `to` as `'flats'`: to the middle of a side, half the width a wrench measures
     *  @param center Where the middle of the polygon goes
     *  @param to What the radius reaches: `'corners'` or `'flats'`
     *  @param plane The plane it lies on: `'xy'` (the ground), `'xz'` (front) or `'yz'` (side)
     *
     *  @example
     *  regularPolygon(6, 13 / 2, [0, 0, 0], 'flats').extrude(6.5)   // a nut for a wrench of 13
     */
    @validate(Type.Integer({ minimum: 3 }), Type.Number({ exclusiveMinimum: 0 }), optional(PointLikeSchema))
    regularPolygon(sides: number = 6, radius: number = 50, center: PointLike = [0, 0, 0],
                   to: 'corners' | 'flats' = 'corners', plane: meshup.BasePlane = 'xy'): AnyKernelShape
    {
        return this._adoptCurve(meshup.Curve.RegularPolygon(sides, radius, center, to, plane))
    }

    /** Make a star outline: points that reach out, with the corners between them closer to the
     *  middle. The first point is along x. Also the section of a grooved pin, or the recess for
     *  a star bit.
     *
     *  @param points Number of points, 2 or more
     *  @param outerRadius From the middle to a point
     *  @param innerRadius From the middle to a corner between two points
     *  @param center Where the middle of the star goes
     *  @param plane The plane it lies on: `'xy'` (the ground), `'xz'` (front) or `'yz'` (side)
     *
     *  @example
     *  star(5, 100, 40).color('gold')
     */
    @validate(Type.Integer({ minimum: 2 }), Type.Number({ exclusiveMinimum: 0 }), Type.Number({ exclusiveMinimum: 0 }), optional(PointLikeSchema))
    star(points: number = 5, outerRadius: number = 50, innerRadius: number = 25, center: PointLike = [0, 0, 0],
         plane: meshup.BasePlane = 'xy'): AnyKernelShape
    {
        return this._adoptCurve(meshup.Curve.Star(points, outerRadius, innerRadius, center, plane))
    }

    /** Make an arc around a middle point, from one angle to another: a part of a circle, or of
     *  an ellipse with two radii. Angles are in degrees, counterclockwise from the x of the plane.
     *  For an arc through three points see arc().
     *
     *  @param center The middle of the circle or ellipse
     *  @param radius The radius, or `[radiusX, radiusY]` for a part of an ellipse
     *  @param startAngle Where the arc starts, in degrees
     *  @param endAngle Where the arc ends, in degrees
     *  @param plane The plane it lies on: `'xy'` (the ground), `'xz'` (front) or `'yz'` (side)
     *
     *  @example
     *  arcAround([0, 0, 0], 100, 0, 90)                  // a quarter of a circle
     *  arcAround([0, 0, 50], [100, 40], 0, 90, 'xz')     // a quarter of an ellipse, standing up
     */
    @validate(PointLikeSchema, Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Tuple([Type.Number({ exclusiveMinimum: 0 }), Type.Number({ exclusiveMinimum: 0 })])]),
              optional(Type.Number()), optional(Type.Number()))
    arcAround(center: PointLike = [0, 0, 0], radius: number | [number, number] = 50, startAngle: number = 0,
              endAngle: number = 90, plane: meshup.BasePlane = 'xy'): AnyKernelShape
    {
        // brep draws a whole turn as two halves: an arc that ends where it starts has no middle to pin it by
        const whole = Math.abs(endAngle - startAngle) >= 360
        if (this._mode === 'brep' && whole)
        {
            const halves = [0, 180]
                .map(from => meshup.Curve.ArcAround(center, radius, startAngle + from, startAngle + from + 180, plane))
                .map(half => meshupShapeToBrep(half, this._brep() as any))
            return this._adopt(new (this._brep().Wire)().fromEdges(halves))
        }
        return this._adoptCurve(meshup.Curve.ArcAround(center, radius, startAngle, endAngle, plane))
    }

    /** A meshup Curve in the scene: as it is on mesh, as the same Edge or Wire on brep */
    private _adoptCurve(curve: meshup.Curve): AnyKernelShape
    {
        return this._adopt((this._mode === 'brep') ? meshupShapeToBrep(curve, this._brep() as any) : curve)
    }

    /** Make a flat rectangular surface: `plane(width, depth, position, normal)`. Without a
     *  normal it lies flat on the ground; the normal is the direction it faces.
     *
     *  @param args Width, depth, position of its middle and the direction it faces, in that order; all optional
     *
     *  @example
     *  plane(200, 100)                            // on the ground
     *  plane(200, 100, [0, 100, 50], [0, 1, 0])   // standing up, facing +y
     */
    plane(...args: any[]): AnyKernelShape
    {
        const [
            width = 50,
            depth = 50,
            position = [0, 0, 0],
            normal = [0, 0, 1],
        ] = args as [number?, number?, PointLike?, PointLike?]

        if (this._mode === 'brep')
        {
            return this._adopt(new (this._brep().Face)().makePlane(width, depth, position as any, normal as any))
        }

        // A plane is a flat surface, so build it as a Polygon (not a solid Mesh): flat shapes
        // are cut in 2D (see Polygon.cutoff), whereas Mesh.cutoff needs a solid.
        const basePolygon = meshup.Curve.Rect(width, depth, [0, 0, 0]).toPolygon()
        if (!basePolygon)
        {
            throw new Error('plane(): failed to create mesh plane surface.')
        }

        const shape = basePolygon as meshup.Polygon
        const normalVector = new meshup.Vector(normal)
        if (normalVector.length() === 0)
        {
            throw new Error('plane(): normal must be a non-zero vector.')
        }

        const targetNormal = normalVector.normalize()
        const baseNormal = new meshup.Vector(0, 0, 1)
        if (!baseNormal.equals(targetNormal))
        {
            shape.rotateQuaternion(baseNormal.rotationBetween(targetNormal))
        }

        shape.move(position)
        return this._adopt(shape)
    }

    /** Make a flat rectangular surface with two opposite corners at the given points.
     *
     *  @param from One corner
     *  @param to The opposite corner
     *
     *  @example
     *  planeBetween([0, 0, 0], [300, 200, 0])
     */
    @validate(PointLikeSchema, PointLikeSchema)
    planeBetween(from: PointLike, to: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Face)().makePlaneBetween(from as any, to as any))
        return this._adopt(meshup.Polygon.planeBetween(from, to) as meshup.Polygon)
    }

    /** Creates a base plane along a main axis. brep only — it needs the kernel's notion of
     *  a workplane, which meshup does not have. */
    basePlane(axis: string = 'xy', size: number = 100): AnyKernelShape
    {
        this._requireBrep('basePlane');
        return this._adopt(new (this._brep().Face)().makeBasePlane(axis as any, size))
    }

    //// 3D SHAPES ////

    /** Make a box. Only the width given makes a cube. The box starts centred on the
     *  origin; move it into place with move(), moveTo() or align().
     *
     *  @param width Size along x
     *  @param depth Size along y; the width when left out
     *  @param height Size along z; the width when left out
     *  @param position How far to move it from the origin, as `[x, y, z]`
     *
     *  @example
     *  top = box(1200, 700, 30).moveZ(735)
     *  cube = box(100).color('red')
     */
    @validate(Type.Number(), Type.Number(), Type.Number(), optional(PointLikeSchema))
    box(width: number = 100, depth?: number, height?: number, position?: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep')
        {
            return this._adopt(new (this._brep().Solid)().makeBox(width, depth, height, position as any))
        }
        const shape = meshup.Mesh.Box(width, depth, height) as meshup.Mesh
        if (position) { shape.move(position) }
        return this._adopt(shape)
    }

    /** Alias for box */
    @validate(Type.Number(), Type.Number(), Type.Number(), optional(PointLikeSchema))
    cube(width: number = 100, depth?: number, height?: number, position?: PointLike): AnyKernelShape
    {
        return this.box(width, depth, height, position)
    }

    /** Make a box with two opposite corners at the given points. Handy when you know
     *  where a part starts and ends rather than its size.
     *
     *  @param from One corner
     *  @param to The opposite corner
     *
     *  @example
     *  boxBetween([0, 0, 0], [60, 60, 720])   // a table leg standing on the ground
     */
    @validate(PointLikeSchema, PointLikeSchema)
    boxBetween(from: PointLike, to: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep')
        {
            const box = new (this._brep().Solid)().makeBoxBetween(from as any, to as any);
            if (!box)
            {
                throw new Error(`boxBetween(): failed to create a Box between ${from} and ${to}. Do the points span a 3D space?`);
            }
            return this._adopt(box)
        }
        return this._adopt(meshup.Mesh.BoxBetween(from, to) as meshup.Mesh)
    }

    /** Make a ball, centred on the origin.
     *
     *  @param radius Radius of the ball
     *  @param position Where to put its centre, as `[x, y, z]`
     *
     *  @example
     *  sphere(80, [0, 0, 100]).color('blue')
     */
    @validate(Type.Number(), PointLikeSchema)
    sphere(radius: number = 50, position?: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Solid)().makeSphere(radius, position as any))
        const shape = meshup.Mesh.Sphere(radius) as meshup.Mesh
        if (position) { shape.move(position) }
        return this._adopt(shape)
    }

    /** Creates a Cone. brep only — meshup has no cone primitive yet. */
    cone(bottomRadius: number = 50, topRadius: number = 0, height: number = 100, position?: PointLike): AnyKernelShape
    {
        this._requireBrep('cone');
        // NOTE: makeCone builds from the base up; recentre it on the origin like the other solids
        const cone = new (this._brep().Solid)().makeCone(bottomRadius, topRadius, height, position as any, 360)
            .move(0, 0, -height / 2);
        return this._adopt(cone)
    }

    /** Make an upright cylinder, centred on the origin.
     *
     *  @param radius Radius of the cylinder
     *  @param height Height, along z
     *  @param position How far to move it from the origin, as `[x, y, z]`
     *
     *  @example
     *  post = cylinder(40, 900).moveZ(450)   // standing on the ground
     */
    @validate(Type.Number(), Type.Number(), PointLikeSchema)
    cylinder(radius: number = 50, height: number = 100, position?: PointLike): AnyKernelShape
    {
        if (this._mode === 'brep') return this._adopt(new (this._brep().Solid)().makeCylinder(radius, height, position as any))
        const shape = meshup.Mesh.Cylinder(radius, height) as meshup.Mesh
        if (position) { shape.move(position) }
        return this._adopt(shape)
    }

    //// ==== SCENE MANAGEMENT ==== ////

    activeLayer(): meshup.SceneNode | null
    {
        return this._activeLayer;
    }

    /** All shapes in the active layer (see layer()).
     *
     *  @example
     *  layer('legs')
     *  box(60, 60, 720)
     *  box(60, 60, 720).moveX(500)
     *  print(layerShapes().count())
     */
    layerShapes(): meshup.ShapeCollection
    {
        return this._activeLayer ? this._activeLayer.shapes() : new meshup.ShapeCollection();
    }

    /** Start a layer: the shapes made after it go in that layer. Layers group shapes in the
     *  scene tree, and colour or hide them together. A layer that exists already is only
     *  returned, to read or style it (`layer('legs').shapes()`): the shapes made after it go
     *  where they went before. To go back to it, `layer('legs').activate()`.
     *
     *  @param name Name of the layer
     *
     *  @example
     *  layer('top').color('orange')
     *  box(1200, 700, 30)
     *  layer('legs').color('grey')
     *  box(60, 60, 720)
     *  layer('top').activate()
     *  box(1200, 50, 30).moveY(-375)   // in 'top'
     */
    layer(name?: string): meshup.SceneNode
    {
        if (!name) { return this._activeLayer ?? this._scene }

        // A layer of that name; a shape's node of that name is not one
        const existingLayers = this.scene()
            .findAll(n => n.isLayer() && n.name === name);

        if(existingLayers.length > 0)
        {
            if(existingLayers.length > 1){ console.warn(`Multiple layers with name "${name}" found. Getting the first one.`) }
            (existingLayers[0] as any)._modeler = this; // for activate()
            return existingLayers[0];
        }

        const layer = new meshup.SceneNode(name);
        (this._activeLayer!.parent() || this._activeLayer!).addChild(layer);
        (layer as any)._modeler = this; // for activate()
        this._setActiveLayer(layer);
        return this._activeLayer!;
    }

    /** @internal Make a layer the active one: see SceneNode.activate() below the class */
    _activateLayer(node: meshup.SceneNode): void
    {
        this._setActiveLayer(node);
    }

    /** All shapes in the model, as one collection to work on at once.
     *
     *  @example
     *  box(100)
     *  sphere(60).moveX(200)
     *  all().moveZ(100)
     */
    all(): meshup.ShapeCollection
    {
        if(!this._scene){ return new meshup.ShapeCollection(); }
        return new meshup.ShapeCollection(this._scene.shapes());
    }

    /** @alias all */
    allShapes(): meshup.ShapeCollection
    {
        return this.all();
    }

    /** Create a ShapeCollection that only REFERENCES its shapes: the scene graph is left
     *  exactly as it is, so shapes keep the layer they were made in. Safe to build anywhere,
     *  including as a throwaway argument (`make.partList(collection(a,b))`).
     *
     *  Use group() when you also want the shapes gathered under a layer in the scene.
     *
     *  @example
     *  a = box(100)
     *  b = sphere(60).moveX(200)
     *  collection(a, b).color('green')
     */
    collection(...args: Array<any>): meshup.ShapeCollection<any>
    {
        const col = new meshup.ShapeCollection() // empty: keep constructor scene-agnostic
        col._modeler = this
        args.forEach(arg => col.add(arg))
        return col
    }

    /** The anchors of the script itself: scripts call it as `$anchor()` (see ScriptGlobals in
     *  src/runner/Runner.ts).
     *  @internal */
    anchor(name: string, what?: any, where?: string | Array<number> | AnchorOptions, options?: AnchorOptions): Anchor
    {
        if (what !== undefined) { this._anchorSet = withAnchor(this._anchorSet, name, what, where, options, '$anchor') }
        return findAnchor(this._anchorSet, name, '$anchor()')
    }

    /** Create a scene-backed ShapeCollection: a new layer under the current active layer,
     *  with every given Shape MOVED into it - from any layer it was in, because the scene is
     *  a tree and a Shape lives in exactly one place. Shapes added later (`g.add(...)`) are
     *  moved in too.
     *
     *  `group(a, b)` names the layer after the variable it is assigned to (the Runner's
     *  auto-namer); `group('table', a, b)` names it explicitly.
     *
     *  Use collection() when you only want to reference shapes without restructuring.
     *
     *  @example
     *  top = box(1200, 700, 30).moveZ(735)
     *  leg = box(60, 60, 720)
     *  table = group(top, leg)
     */
    group(...args: Array<any>): meshup.ShapeCollection
    {
        const name = (typeof args[0] === 'string') ? args.shift() as string : null

        const col = new meshup.ShapeCollection() // empty: keep constructor scene-agnostic
        col._modeler = this
        const layer = new meshup.SceneNode(name ?? col._name)
        this._activeLayer!.addChild(layer) // child of active layer; do NOT reassign _activeLayer
        col._layer = layer
        if (name){ col.name(name) }
        args.forEach(arg => col.add(arg)) // ShapeCollection.add() re-parents into col._layer
        return col
    }


    /** Select shapes by a selection string — delegates to the active sketch when in sketch mode. */
    select(selectionString: string): any
    {
        if (this._activeSketch && typeof this._activeSketch.select === 'function')
        {
            return this._activeSketch.select(selectionString)
        }
        console.warn('Modeler::select(): only available inside a sketch or in brep mode')
    }

    /** Operate at vertices — delegates to active sketch. */
    atVertices(): any
    {
        if (this._activeSketch && typeof this._activeSketch.atVertices === 'function')
        {
            return this._activeSketch.atVertices()
        }
        console.warn('Modeler::atVertices(): only available inside a sketch or in brep mode')
    }

    //// ==== SKETCH API ==== ////

    // ALWAYS a meshup.Sketch, in both kernels. brep had its own Sketch implementation but it
    // was built around the deleted Brep god-class (layers, activeSketch) and duplicated what
    // meshup.Sketch already does. In brep mode the sketch's curves are converted to brep
    // Edges/Wires when the sketch ends (brep/toMeshup.ts, meshupShapeToBrep), so what a script
    // gets back belongs to the active kernel and can be cut, extended and extruded against the
    // rest of the model. Only the drawing happens in meshup.
    /** Start a 2D drawing on a plane: move the pen with moveTo(), draw with lineTo(),
     *  arcTo() and the like, and finish with close() for a closed shape.
     *
     *  @param plane The plane to draw on: `'xy'` (the ground), `'xz'` (front) or `'yz'` (side)
     *
     *  @example
     *  sketch('xy')
     *     .moveTo(0, 0)
     *     .lineTo(300, 0)
     *     .lineTo(300, 200)
     *     .lineTo(0, 200)
     *     .close()
     */
    sketch(plane: any = 'xy', _yAxis?: any): meshup.Sketch
    {
        this._activeSketch = new meshup.Sketch(plane);
        // we register a callback to capture the result and add to scene
        this._activeSketch.onEnd((curves) =>
        {
            const sketchCurves = (curves as meshup.ShapeCollection<meshup.Curve>).toArray();
            const shapes: Array<any> = (this._mode === 'brep')
                ? sketchCurves.map(c => meshupShapeToBrep(c, this._brep() as any) ?? c)
                : sketchCurves;
            this.addToScene(shapes);
            return shapes.length === 1 ? shapes[0] : new meshup.ShapeCollection(...shapes);
        });
        return this._activeSketch
    }

    //// TEXT ////

    /** Render `text` as native geometry and add it to the scene (mesh mode only).
     *
     *  Styles:
     *   - `'outline'` (default): filled glyph contours as 2-D curves (holes for
     *      counters). Uses a TrueType/OpenType font.
     *   - `'solid'`: the outline extruded into a 3-D solid (`opts.depth`, default 2).
     *   - `'stroke'` (alias `'engrave'`): single-stroke Hershey line curves, ideal
     *      for CNC engraving / pen plotting.
     *
     *  Fonts:
     *   - outline/solid: `opts.font` accepts raw TTF/OTF `Uint8Array`/`ArrayBuffer`,
     *     or the name of a font previously registered with {@link Modeler.loadFont}.
     *     Omitted → the bundled default (Outfit).
     *   - stroke: `opts.font` is a bundled Hershey name (`'sans'`, `'serif'`,
     *     `'script'`, `'gothic'`, `'greek'`), raw `.jhf` text, or omitted for `'sans'`.
     *
     *  Text is laid out on the XY plane from the origin; use `opts.at` to position it. */
    text(text: string, opts: ModelerTextOptions = {}): meshup.ShapeCollection | meshup.Curve | meshup.Mesh
    {
        if (this.mode() !== 'mesh')
        {
            throw new Error('Modeler::text(): native text is only available in mesh mode.')
        }
        if (typeof text !== 'string')
        {
            throw new Error('Modeler::text(): `text` must be a string.')
        }

        const style = opts.style ?? 'outline'
        const align = opts.align ?? 'left'

        if (style === 'stroke' || style === 'engrave')
        {
            // Hershey stroke fonts: forward a bundled name, raw .jhf text or bytes.
            const curves = meshup.Sketch.textStroke(text, { font: opts.font, size: opts.size ?? 5, align })
            return this._addTextCurves(curves, opts.at)
        }

        const fontBytes = this._resolveTextFont(opts.font)

        if (style === 'solid')
        {
            const mesh = meshup.Sketch.textSolid(text, { font: fontBytes, size: opts.size ?? 20, depth: opts.depth ?? 2, align }) as meshup.Mesh
            if (opts.at) { mesh.move(opts.at) }
            return this._adopt(mesh)
        }

        if (style !== 'outline')
        {
            throw new Error(`Modeler::text(): unknown style '${style}'. Use 'outline', 'solid', or 'stroke'.`)
        }

        const curves = meshup.Sketch.textOutline(text, { font: fontBytes, size: opts.size ?? 20, align })
        return this._addTextCurves(curves, opts.at)
    }

    /** Register a font (TTF/OTF) by name for use with {@link Modeler.text}.
     *  `source` may be raw bytes (`Uint8Array`/`ArrayBuffer`) or a URL to a `.ttf`
     *  /`.otf` file (fetched here). Returns the font bytes. woff2 is not supported —
     *  for Google Fonts pass a direct TTF URL, not the CSS API. */
    async loadFont(name: string, source: string | Uint8Array | ArrayBuffer): Promise<Uint8Array>
    {
        if (!name) { throw new Error('Modeler::loadFont(): a non-empty `name` is required.') }
        let bytes: Uint8Array
        if (source instanceof Uint8Array) { bytes = source }
        else if (source instanceof ArrayBuffer) { bytes = new Uint8Array(source) }
        else if (typeof source === 'string') { bytes = await fetchFont(source) }
        else { throw new Error('Modeler::loadFont(): `source` must be a URL string, Uint8Array or ArrayBuffer.') }
        registerFont(name, bytes)
        return bytes
    }

    /** @internal Resolve an outline-text font option to raw bytes. */
    private _resolveTextFont(font?: ModelerTextOptions['font']): Uint8Array
    {
        if (font == null) { return defaultTextFont() }
        if (font instanceof Uint8Array) { return font }
        if (font instanceof ArrayBuffer) { return new Uint8Array(font) }
        if (typeof font === 'string')
        {
            const registered = getFont(font)
            if (!registered)
            {
                throw new Error(`Modeler::text(): unknown font '${font}'. Register it first with loadFont('${font}', <url|bytes>), or pass raw TTF/OTF bytes.`)
            }
            return registered
        }
        throw new Error('Modeler::text(): `font` must be a name, Uint8Array or ArrayBuffer.')
    }

    /** @internal Position text curves, add them to the scene, return one or a collection. */
    private _addTextCurves(curves: meshup.ShapeCollection<meshup.Curve>, at?: PointLike): meshup.ShapeCollection | meshup.Curve
    {
        const shapes = curves.toArray() as meshup.Curve[]
        if (at) { shapes.forEach(s => s.move(at)) }
        this.addToScene(shapes)
        return shapes.length === 1 ? shapes[0] : new meshup.ShapeCollection(...shapes)
    }


    //// OUTPUT ////

    //// PIPELINE OUTPUT ////

    /** Start a capture: shapes made from now on land in a detached root of their own instead
     *  of the scene, until endCapture(). A pipeline (see Pipeline.ts) runs inside one, so the
     *  drawings it makes from the model never end up in the model. Captures nest. */
    beginCapture(name: string): meshup.SceneNode
    {
        const capture = meshup.SceneNode.root<meshup.SceneNode>(name);
        capture.setSidProvider(() => this._nextSid());
        this._captures.push({ node: capture, previous: this._activeLayer });
        this._setActiveLayer(capture);
        return capture;
    }

    /** End the innermost capture and go back to the layer that was active before it */
    endCapture(): meshup.SceneNode | null
    {
        const capture = this._captures.pop();
        if (!capture) { return null }
        this._setActiveLayer(capture.previous);
        return capture.node;
    }

    /** The scene a pipeline outputs: a root named after the pipeline with a layer per key it
     *  returned (`return { iso, front }` gives layers 'iso' and 'front').
     *
     *  Shapes the pipeline made are moved out of its capture into those layers, with the style
     *  their capture layers gave them baked in (DXF reads layers and colours from the node a
     *  shape sits in). Shapes of the model it returned are only referenced, so the model stays
     *  whole. When nothing it returned is a shape, the capture itself is the output: old
     *  pipelines that only assign variables still show what they made. */
    pipelineScene(name: string, capture: meshup.SceneNode | null, returned: Record<string, any> | null): meshup.SceneNode
    {
        const entries = Object.entries(returned ?? {}).filter(([, v]) => isKernelShapeOrCollection(v));
        if (entries.length === 0)
        {
            const root = capture ?? meshup.SceneNode.root<meshup.SceneNode>(name);
            root.name = name;
            return root;
        }

        const root = meshup.SceneNode.root<meshup.SceneNode>(name);
        entries.forEach(([key, value]) =>
        {
            const layer = root.ensureLayer(key);
            const shapes: Array<any> = isKernelShapeCollection(value) ? (value as any).toArray() : [value];
            shapes.forEach(shape =>
            {
                const node = shape?._node ?? null;
                if (capture && node?.root?.() === capture)
                {
                    shape.style?.merge?.(cascadedStyleData(node, shape));
                    layer.addShape(shape);
                }
                else
                {
                    const ref = new meshup.SceneNode(meshup.SceneNode.getName(shape));
                    (ref as any)._shape = shape;
                    layer.addChild(ref);
                }
            });
        });
        return root;
    }

    /** Copies of what a pipeline made, in a layer of the model named after it: what
     *  Pipeline.show() puts in the model to check a pipeline. Its own output stays whole (the
     *  pipeline can still be exported in the same run). Nodes that only reference a model
     *  shape the pipeline returned are left out: that shape is in the model already.
     *  @returns The layer, null when the pipeline made no shapes. */
    showPipelineScene(name: string, output: meshup.SceneNode): meshup.SceneNode | null
    {
        const own = (node: meshup.SceneNode) => node.hasShape() && (node.shape() as any)?._node === node;
        if (!output.descendants().some(own)) { return null }

        const layer = new meshup.SceneNode(`${name} (pipeline)`);
        this._scene.addChild(layer);
        const clone = (source: meshup.SceneNode, parent: meshup.SceneNode): void =>
        {
            if (source.hasShape() && !own(source)) { return }
            const node = new meshup.SceneNode(source.name);
            node.setStyle(source.style.explicitData());
            parent.addChild(node);  // before setShape: it takes its sid from the scene root
            if (source.hasShape())
            {
                const copy = copyShapeDetached(source.shape());
                copy._suppressScene = (source.shape() as any)._suppressScene;
                node.setShape(copy);
            }
            source.children().forEach(child => clone(child, node));
        };
        output.children().forEach(child => clone(child, layer));
        layer.pruneEmptyNodes();
        return layer;
    }

    /** Run `fn` with `root` as the scene (and `annotations` as the ones to export), then put
     *  the scene back. Every exporter reads scene(), so this is how a pipeline's output scene
     *  is exported in all formats without touching the model. */
    async withScene<T>(root: meshup.SceneNode, fn: () => T | Promise<T>, annotations?: Array<any>): Promise<T>
    {
        const [scene, activeLayer, exportAnnotations] = [this._scene, this._activeLayer, this._exportAnnotations];
        this._scene = root;
        this._activeLayer = root;
        this._exportAnnotations = annotations ?? [];
        try
        {
            return await fn();
        }
        finally
        {
            this._scene = scene;
            this._activeLayer = activeLayer;
            this._exportAnnotations = exportAnnotations;
        }
    }

    toGraph():SceneNodeGraphNode
    {
        return this.scene().toGraph()
    }

    async toGLB(options?: ModelerSceneExportGLTFOptions): Promise<Uint8Array>
    {
        return this._exportGLBInScope(options)
    }

    async toGLTF(options?: ModelerSceneExportGLTFOptions): Promise<string>
    {
        const glb = await this._exportGLBInScope(options)
        return new GLTFBuilder(glb).toGLTF();
    }


    /** Export the scene's 2D shapes to an SVG string. Returns null when the scene
     *  has no 2D geometry, so exporters don't hand the user an empty drawing.
     *
     *  Called with no options this is the SCENE, drawn by SceneNode.toSVG(): a node tree of
     *  nested `<g>`s with per-shape inline styling. That hierarchy is the point of the model
     *  export — it is what survives into Illustrator as layers — and it is the one thing the
     *  drawing assembler (which frames one flat drawing) cannot express, so this path stays
     *  where it is rather than being folded into it. See runner.svg.test.ts, which pins it.
     *
     *  Pass options to opt into the richer serializer (padding, square framing, relative
     *  coordinate precision, theme-aware stroke) — that one is the assembler.
     *
     *  `annotations: true` draws the dimension lines over the scene, as a `dimensions` group
     *  of their own: the same ones toDXF() writes (a pipeline's, inside withScene()). It keeps
     *  the scene drawing; on its own it does not switch to the assembler.
     *
     *  Hidden shapes and helpers are in the scene drawing as groups that are not displayed. With
     *  flags (see ExportScopeOptions) it has only what they ask for, all of it displayed. */
    toSVG(options?: toSVGOptions & ExportScopeOptions & { annotations?: boolean }): string | null
    {
        const { annotations, includeVisible, includeHidden, includeHelpers, all, ...drawingOptions } = options ?? {}
        const scope = { includeVisible, includeHidden, includeHelpers, all }
        const exportScene = hasScopeOptions(scope)
            ? scopedScene(this._exportScene(), scope, true)
            : this._exportScene()
        // Asked of the drawing plane, not of is2D(): that tests a bbox extent for an EXACT
        // zero, and a rect rotated onto XZ keeps ~1e-15 of it, so a model built by rotation
        // was turned away as "no 2D shapes in scene".
        if (!detectExportFrame(exportScene.shapes().toArray()))
        {
            console.warn('Modeler::toSVG(): No 2D shapes in scene. Nothing to export.')
            return null
        }
        if (Object.keys(drawingOptions).length === 0)
        {
            return annotations
                ? sceneSVG(exportScene, 'auto', this._exportAnnotations ?? this._modules?.annotator?.getAnnotations?.() ?? [])
                : exportScene.toSVG()
        }

        // The whole collection, not just its curves(): the exporter picks the drawable shapes
        // itself (curves and flat faces alike), and curves() strips the projection groups it
        // reads hidden lines from — a copy is a new collection with no groups on it.
        return buildSVG(exportScene.shapes(), { units: this.units(), ...drawingOptions })
    }

    /** Hidden-line projection of every Mesh in the scene to a 2D SVG line drawing.
     *  Unlike toSVG() this does not need the script to have authored any 2D geometry —
     *  it projects the 3D model on demand. Does NOT mutate the scene.
     *  Returns null when the scene holds no meshes. */
    toProjectionSVG(options?: toProjectionSVGOptions): string | null
    {
        const meshes = this._sceneMeshCollection('toProjectionSVG', options)
        if (!meshes) return null
        return buildProjectionSVG(meshes, { units: this.units(), ...(options ?? {}) })
    }

    /** Size-capped SVG for use as a thumbnail or list icon.
     *
     *  Two sources, in order: a hidden-line projection of the scene's meshes, or — for a
     *  scene that has none — the 2D geometry the script authored, drawn as it lies. The
     *  fallback matters more than it sounds: a 2D-only script (plate layouts, nesting
     *  sheets, anything from rect/circle/offset) previously got NO thumbnail whatsoever,
     *  silently, because this path only ever consumed meshes.
     *
     *  Returns null only when the scene holds no drawable geometry at all, or when even
     *  the degraded drawing exceeds the hard byte cap — callers then show a placeholder
     *  rather than storing something unusable. */
    toThumbnailSVG(options?: ThumbnailSVGOptions): ThumbnailSVGResult | null
    {
        const opts = { units: this.units(), ...(options ?? {}) }
        const shapes = this._exportShapes(options)

        const meshes = shapes.meshes()
        if (meshes && meshes.length > 0) return buildThumbnailSVG(meshes, opts)

        // No 3D to project — draw the 2D geometry itself. `view`/`cam` do not apply.
        const thumb = buildThumbnailSVGFromCurves(shapes, opts)
        if (!thumb)
        {
            console.warn('Modeler::toThumbnailSVG(): No Meshes and no 2D geometry in scene. Nothing to export.')
        }
        return thumb
    }

    /** The scene's Meshes as a ShapeCollection (the projection entrypoints live on the
     *  collection, not on a plain array). Warns and returns null when there is no 3D geometry. */
    private _sceneMeshCollection(method: string, options?: ExportScopeOptions): any | null
    {
        const meshes = this._exportShapes(options).meshes()
        if (!meshes || meshes.length === 0)
        {
            this._warnNoMeshes(method)
            return null
        }
        return meshes
    }

    /** Export all Meshes in the scene to one binary STL. Non-mesh shapes (curves,
     *  polygons, vertices) are skipped. Returns null when the scene has no meshes.
     *  The per-mesh binary STLs are merged by concatenating their triangle records
     *  (binary STL = 80 byte header + uint32 count + 50 bytes per triangle).
     *  Hidden shapes and helpers are left out unless the options ask for them. */
    toSTL(options?: ExportScopeOptions): Uint8Array | null
    {
        const meshes = this._sceneMeshes('toSTL', options)
        if (meshes.length === 0) return null

        const TRI_BYTES = 50;
        const triangleChunks:Array<Uint8Array> = []
        let numTriangles = 0;

        meshes.forEach((mesh) =>
        {
            const stl = mesh.toSTLBinary?.() as Uint8Array | undefined
            if (!stl || stl.byteLength < 84) return;

            const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
            const count = view.getUint32(80, true);
            if (count === 0) return;

            // Guard against a truncated/invalid record block
            const avail = Math.min(count, Math.floor((stl.byteLength - 84) / TRI_BYTES));
            if (avail === 0) return;

            triangleChunks.push(stl.subarray(84, 84 + avail * TRI_BYTES));
            numTriangles += avail;
        })

        if (numTriangles === 0)
        {
            console.warn('Modeler::toSTL(): Meshes in scene produced no triangles.')
            return null
        }

        const out = new Uint8Array(84 + numTriangles * TRI_BYTES);
        // Header (80 bytes, zero-filled except a short signature) + triangle count
        new TextEncoder().encodeInto('Archiyou binary STL export', out.subarray(0, 80));
        new DataView(out.buffer).setUint32(80, numTriangles, true);

        let offset = 84;
        triangleChunks.forEach((chunk) => { out.set(chunk, offset); offset += chunk.byteLength; })

        return out
    }

    /** The shapes an export takes, in scene order: the visible ones, unless the options ask for
     *  others (see ExportScopeOptions) */
    private _exportShapes(options?: ExportScopeOptions): meshup.ShapeCollection
    {
        return new meshup.ShapeCollection(scopedShapes(this._exportScene(), options))
    }

    /** All Meshes an export takes, in scene order. Warns (with the calling method's name)
     *  and returns [] when there is no 3D geometry. */
    private _sceneMeshes(method: string, options?: ExportScopeOptions): Array<any>
    {
        const meshes = (this._exportShapes(options).toArray() as Array<any>).filter(s => isMeshSolid(s))
        if (meshes.length === 0) { this._warnNoMeshes(method) }
        return meshes
    }

    private _warnNoMeshes(method: string): void
    {
        console.warn(`Modeler::${method}(): No Meshes in scene to export. Hidden shapes and helpers only count with includeHidden and includeHelpers.`)
    }

    /** AMF unit name for the modeler's current units. AMF 1.1 only knows
     *  micron/millimeter/centimeter/inch/feet/meter — anything else falls back to millimeter. */
    private _amfUnit(): string
    {
        const AMF_UNITS: Record<string, string> = {
            mm: 'millimeter', cm: 'centimeter', m: 'meter', inch: 'inch', feet: 'feet',
        };
        return AMF_UNITS[this.units()] ?? 'millimeter';
    }

    /** Export all Meshes in the scene to one AMF document (XML string). Each mesh becomes
     *  its own <object> in a shared <amf> root; non-mesh shapes are skipped. Returns null
     *  when the scene has no meshes.
     *  NOTE: the kernel emits one single-object document per mesh, so the objects are
     *  lifted out of those documents and renumbered into one document here.
     *  Hidden shapes and helpers are left out unless the options ask for them. */
    toAMF(options?: ExportScopeOptions): string | null
    {
        const meshes = this._sceneMeshes('toAMF', options)
        if (meshes.length === 0) return null

        const unit = this._amfUnit()
        const objects: Array<string> = []

        meshes.forEach((mesh, i) =>
        {
            const doc = mesh.toAMF?.(mesh.name?.() ?? `object${i}`, unit) as string | undefined
            if (!doc) return;

            // Lift the <object …>…</object> block out of the single-object document
            const start = doc.indexOf('<object');
            const end = doc.lastIndexOf('</object>');
            if (start === -1 || end === -1) return;

            const object = doc.slice(start, end + '</object>'.length)
                // AMF ids must be integers — the kernel writes the object name there
                .replace(/^<object\s+id="[^"]*"/, `<object id="${objects.length}"`);

            objects.push(object);
        })

        if (objects.length === 0)
        {
            console.warn('Modeler::toAMF(): Meshes in scene produced no AMF geometry.')
            return null
        }

        return [
            '<?xml version="1.0" encoding="UTF-8"?>',
            `<amf unit="${unit}" version="1.1">`,
            '  <metadata type="producer">Archiyou</metadata>',
            ...objects,
            '</amf>',
            '',
        ].join('\n')
    }

    /** Export all Meshes in the scene to one Wavefront OBJ document. Each mesh becomes its own
     *  `o` object; non-mesh shapes are skipped. Returns null when the scene has no meshes.
     *
     *  Triangles, like the STL: readers split a larger face as a fan, which is wrong for a concave
     *  one. Vertices that read the same are written once, so an object's faces are connected.
     *  OBJ states neither its unit nor its up axis: the model's own are written (Z up, as the STL),
     *  and named in the header.
     *  Hidden shapes and helpers are left out unless the options ask for them. */
    toOBJ(options?: ExportScopeOptions): string | null
    {
        const meshes = this._sceneMeshes('toOBJ', options)
        if (meshes.length === 0) return null

        // fixed decimals, never an exponent: not every reader takes 1e-7. The + 0 turns -0 into 0
        const coord = (v: number): string => String(+v.toFixed(6) + 0)

        const lines: Array<string> = []
        let numVertices = 0 // OBJ counts vertices over the whole file, from 1

        meshes.forEach((mesh, i) =>
        {
            const { positions, indices } = mesh.toBuffer()
            const ids = new Map<string, number>()

            const vertexId = (index: number): number =>
            {
                const o = index * 3
                const line = `v ${coord(positions[o])} ${coord(positions[o + 1])} ${coord(positions[o + 2])}`
                if (!ids.has(line)) ids.set(line, numVertices + ids.size + 1)
                return ids.get(line)!
            }

            const faces = Array.from({ length: Math.floor(indices.length / 3) }, (_, t) =>
                    [vertexId(indices[t * 3]), vertexId(indices[t * 3 + 1]), vertexId(indices[t * 3 + 2])])
                // a sliver whose corners became one vertex is no face any more
                .filter(([a, b, c]) => a !== b && b !== c && c !== a)
                .map(face => `f ${face.join(' ')}`)
            if (faces.length === 0) return;

            // a name ends at the first space in many readers
            const name = String(mesh.name?.() || `object${i}`).trim().replace(/\s+/g, '_')
            // one by one: spreading a big mesh into push() overflows the stack
            lines.push(`o ${name}`)
            ids.forEach((_, line) => lines.push(line))
            faces.forEach(face => lines.push(face))
            numVertices += ids.size
        })

        if (lines.length === 0)
        {
            console.warn('Modeler::toOBJ(): Meshes in scene produced no triangles.')
            return null
        }

        return [`# Archiyou OBJ export, units: ${this.units()}, up: Z`, lines.join('\n'), ''].join('\n')
    }

    /** Export the whole scene's 2D shapes (and all dimension annotations) to a DXF
     *  string. Non-2D shapes are skipped. The drawing plane is detected from the geometry
     *  itself — a model standing on XZ exports as a front elevation without being rotated
     *  first — or forced with `options.plane`. Returns null when the scene holds no 2D
     *  geometry at all. This is the scene-level entry used by the Runner's `dxf` model
     *  output. */
    toDXF(options?: toDXFOptions): string | null
    {
        const shapes = this._exportScene().shapes().toArray()
        const annotations = this._exportAnnotations ?? this._modules?.annotator?.getAnnotations?.() ?? []
        return buildDXF(shapes as any, annotations, { units: this.units(), ...(options ?? {}) })
    }

    /** STEP file of the exact shapes of the brep kernel; shapes of the mesh kernel are skipped.
     *  Returns null when the scene has none. Hidden shapes and helpers are left out unless the
     *  options ask for them. */
    toSTEP(options?: ExportScopeOptions): string | null
    {
        const shapes = scopedShapes(this.scene(), options).filter(shape => isBrepShape(shape))
        if (shapes.length === 0)
        {
            console.warn("Modeler::toSTEP(): No brep shapes in scene to export: STEP needs the brep kernel ({ kernel: 'brep' }).")
            return null
        }
        const brep = this._brep()
        return new brep.Exporter().exportToSTEP(new brep.ShapeCollection(shapes as any)) ?? null
    }

    /** Export the whole scene to a COLLADA (.dae) document. Unlike the other exporters this
     *  takes the scene ROOT, not a flat shape list — the node hierarchy is preserved as
     *  nested COLLADA <node>s. Meshes keep their n-gon faces and are welded; Curves become
     *  <lines>. Returns null when the scene holds no exportable geometry. */
    async toDAE(options?: toDAEOptions): Promise<string | null>
    {
        const { buildDAE } = await import('../exporters/DAEExporter')
        return buildDAE(this._exportScene(), { units: this.units(), ...(options ?? {}) })
    }

    /** FreeCAD document (.FCStd). Shapes with a recipe become FreeCAD parametric features, the rest
     *  baked geometry. Walks the live scene, not the tessellated export scene: recipes live on the
     *  original shapes, and brep shapes are written exactly. See FCStdExporter.ts. */
    async toFCStd(options?: toFCStdOptions): Promise<Uint8Array | null>
    {
        const { buildFCStd } = await import('../exporters/FCStdExporter')
        const result = await buildFCStd(this.scene(), { units: this.units(), ...(options ?? {}) })
        if (result) console.info(`Modeler::toFCStd(): ${result.report.toString()}`)
        return result?.data ?? null
    }

    /** IFC4 file (.ifc) of the scene. Every product is classified automatically (walls, slabs, roofs, studs,
     *  rafters, insulation, openings, doors, windows...) and written with tessellated bodies, materials,
     *  quantities and an 'Archiyou' property set that records why each element got its class.
     *  See IFC4Exporter.ts. */
    async toIFC(options?: Partial<BuildIFCOptions>): Promise<string | null>
    {
        const { buildIFC } = await loadIFCModule()
        const { text, classification } = buildIFC(this.scene(), { units: this.units(), timestamp: Math.round(Date.now() / 1000), ...(options ?? {}) })
        if (!classification.products.length) { console.warn('Modeler::toIFC(): the model has no products to export'); return null }
        console.info(`Modeler::toIFC(): ${classification.products.length} products in ${classification.storeys.length} storey(s)`)
        return text
    }

    /** Load the IFC classifier, which explainIFC() needs. Scripts never call this: the Runner does it for them. */
    async loadIFC(): Promise<void>
    {
        await loadIFCModule()
    }

    /** Print how the model would export to IFC: every product with its IFC entity, PredefinedType and
     *  the evidence for it, as a tree of storeys, elements and their parts. Classification is
     *  automatic, from the scene hierarchy, names and shape proportions. Returns the same text.
     *
     *  @example
     *  // at the end of a script
     *  explainIFC()
     *  // wallFront   IfcWall.ELEMENTEDWALL   children: thin horizontal, 17 vertical sticks
     *  //   studs/stud0 .. stud6 x7   IfcMember.STUD   name: 'stud' · stick, vertical
     */
    explainIFC(): string
    {
        if (!ifcModule)
        {
            throw new Error('explainIFC(): the IFC classifier is not loaded. Scripts get it automatically; '
                + 'when calling the Modeler directly, await modeler.loadIFC() first.')
        }
        const { result } = ifcModule.classifyScene(this.scene(), { units: this.units() })
        const text = ifcModule.explainIfc(result)
        const log = (console as any).user ?? console.info
        log.call(console, text)
        return text
    }

    /** OpenSCAD file (.scad). Shapes with a recipe become OpenSCAD CSG (cube, cylinder, linear_extrude,
     *  difference...), the rest closed polyhedra. Fixed numbers, no Customizer parameters. Walks the live
     *  scene, where the recipes are. See SCADExporter.ts. */
    async toSCAD(options?: toSCADOptions): Promise<string | null>
    {
        const result = await this.buildSCAD(options)
        if (result) console.info(`Modeler::toSCAD(): ${result.report.summary()}`)
        return result?.text ?? null
    }

    /** The OpenSCAD file with what the export did: its text, the parts in it (module name, scene
     *  path, CSG or baked or 2D, and why) and the report per shape. toSCAD() is its text alone. */
    async buildSCAD(options?: toSCADOptions): Promise<SCADResult | null>
    {
        const { buildSCAD } = await import('../exporters/SCADExporter')
        return buildSCAD(this.scene(), { units: this.units(), ...(options ?? {}) })
    }

    /** Build the ArchiyouStateData payload (scenegraph + annotations + managedHandles) used by
     *  RunnerScriptExecutionResult.state and embedded in GLB extras. */
    toArchiyouState(annotations: Array<any> = [], managedHandles?: import('../interaction/types').ManagedHandlesData, interactiveShapes?: Array<string>): ArchiyouStateData
    {
        const sceneRoot = this.scene();
        sceneRoot?.pruneEmptyNodes();
        return {
            scenegraph: sceneRoot ? sceneRoot.toData(true) : undefined,
            annotations,
            ...(managedHandles !== undefined ? { managedHandles } : {}),
            ...(interactiveShapes !== undefined ? { interactiveShapes } : {}),
        };
    }

    //// UTILS ////

    /** @internal Ensure an active sketch exists; throws a descriptive error if not. */
    private _requireSketch(method: string): any
    {
        if (!this._activeSketch)
        {
            throw new Error(
                `Modeler::${method}(): no active sketch. Call sketch() first.`
            )
        }
        return this._activeSketch
    }

    /** The scene as the exporters should see it.
     *
     *  All output (GLB/SVG/DXF/STL/DAE) is produced by the mesh-kernel exporters walking a
     *  SceneNode graph, so brep geometry has to be tessellated into meshup shapes first (see
     *  brep/toMeshup.ts). This returns a parallel node tree — same names, same hierarchy, same
     *  styles — with brep shapes swapped for their stand-ins.
     *
     *  In a pure mesh run it returns the live scene untouched, so nothing about the existing
     *  mesh output changes.
     *
     *  NOTE: the tree references the ORIGINAL meshup shapes rather than copies, and assigns
     *  them via the node's private `_shape` on purpose: SceneNode.setShape() would re-point
     *  each shape's `_node` at the export tree and tear the live scene apart — and the scene
     *  is still needed afterwards for toArchiyouState().
     */
    private _exportScene(quality?: any): meshup.SceneNode
    {
        const scene = this.scene();
        const hasBrep = scene.shapes().toArray().some((s: any) => isBrepShape(s));
        if (!hasBrep) { return scene }

        const build = (src: meshup.SceneNode): meshup.SceneNode =>
        {
            const out = new meshup.SceneNode(src.name);
            out.setStyle(src.style.explicitData());

            const shape = src.shape() as any;
            if (shape)
            {
                const exported = isBrepShape(shape)
                    ? brepShapeToMeshup(shape, quality ?? DEFAULT_MESHING_QUALITY)
                    : shape;

                if (exported)
                {
                    if ((exported as any).isShapeCollection?.())
                    {
                        // one brep Shape became several meshup ones (mesh + its edges):
                        // nest them so the node keeps one identity in the scene graph
                        (exported as meshup.ShapeCollection).toArray().forEach((s: any, i: number) =>
                        {
                            const child = new meshup.SceneNode(`${src.name}_${i}`);
                            (child as any)._shape = s;
                            out.addChild(child);
                        })
                    }
                    else
                    {
                        (out as any)._shape = exported;
                    }
                }
            }

            src.children().forEach(child => out.addChild(build(child)));
            return out;
        }

        return build(scene);
    }

    /** A GLB has the whole scene, what is hidden switched off. With flags (see ExportScopeOptions)
     *  it is made from a scene of only what they ask for, so the scenegraph in it is the same */
    private async _exportGLBInScope(options?: ModelerSceneExportGLTFOptions): Promise<Uint8Array>
    {
        if (!hasScopeOptions(options)) { return this._exportGLBWithOptions(options) }

        const rest = options?.all ?? true
        const scene = scopedScene(this.scene(), { includeHidden: rest, includeHelpers: rest, ...scopeOptionsOf(options) })
        const annotations = this._exportAnnotations ?? this._modules?.annotator?.getAnnotations?.() ?? []
        return this.withScene(scene, () => this._exportGLBWithOptions(options), annotations)
    }

    private async _exportGLBWithOptions(options?: ModelerSceneExportGLTFOptions): Promise<Uint8Array>
    {
        // Remove empty container nodes before export (e.g. pre-allocated Make group slots)
        this.scene().pruneEmptyNodes();

        // Embed material textures (async, cached) into shape styles so the GLTF
        // builder can bake them into the GLB. No-op when no materials carry textures.
        await this._modules?.materials?.embedTexturesInShapes?.(this.scene().shapes());

        // Base GLB — from an export view of the scene, which converts any brep geometry to
        // its meshup equivalent (see _exportScene). In a pure mesh run this IS the scene.
        const glb = await this._exportScene().toGLB();
        const builder = new GLTFBuilder(glb);

        /*  Animations: the ones this output asks for, and only those. Nothing is resolved for
            an output that asks for none, whatever the script declared — see animator/Animator.ts.
            A standard animation the script did not declare is made here on the spot; `duration`
            and `interpolation` time it, which is what they always did for `animations: true`. */
        const animationNames = animationNamesFor(options?.animations, () => this._modules?.animator?.names() ?? [])
        if (animationNames.length)
        {
            // the script's own when it has one; else one made for this export, over this model
            const animator = this._modules?.animator ?? new Animator({ ...(this._modules ?? {}), modeler: this })
            const resolved = await animator.resolve(animationNames, {
                ...(options?.duration !== undefined ? { duration: options.duration } : {}),
                ...(options?.interpolation ? { interpolation: options.interpolation } : {}),
            })

            // a parameter sweep is merged by the host from one run per frame; a run cannot bake it
            const baked = resolved.filter(a =>
            {
                if (a.params) { console.info(`Modeler::toGLB(): "${a.name}" sweeps parameters, so it is made by running the script once per frame (the editor's Animation tool, or archiyou animate), not baked into one run's GLB.`) }
                return !a.params
            })
            if (baked.length) { await builder.addAnimationData(baked) }
        }

        /*  An instructable: one continuous assembly animation, a camera per step, and the
            step data in extras. Kept separate from the layout animations above — those are two
            fixed views of the finished model, this is a sequence that says how it is built. */
        if (options?.instruct)
        {
            const name = (typeof options.instruct === 'string') ? options.instruct : undefined
            const docs = this._modules?.docs as any
            const instruct = name ? docs?.getInstruct?.(name) : docs?._instructs?.[0]

            if (instruct)
            {
                await builder.addInstruct(instruct.toData(), { cameras: options.instructCameras !== false })
            }
            else
            {
                console.warn(`Modeler::toGLB(): no instructable ${name ? `named "${name}" ` : ''}to bake in. `
                    + `Make one with docs.instruct(${name ? `'${name}'` : ''}) first. `
                    + `Available: ${docs?.instructs?.().join(', ') || '(none)'}`)
            }
        }

        // Archiyou state in GLTF extras: scenegraph (path-keyed) + annotations.
        // Mirrors RunnerScriptExecutionResult.state so a standalone .glb still
        // carries the data the viewer/scene-navigator need. Legacy `annotations`
        // key is also written for one back-compat cycle on the read side.
        const anns = !options?.annotations ? []
            : this._exportAnnotations ? this._exportAnnotations.map(a => a?.toData?.()).filter(Boolean)
            : (this._modules?.annotator?.getAnnotationsData?.() ?? []);
        const archiyouState = this.toArchiyouState(anns);
        await builder.addData({ state: archiyouState });
        if (anns.length)
        {
            await builder.addData({ annotations: anns });
        }

        // finalize GLB
        return await builder.toGLB();
    }

    /** @internal Guard for mesh-only sketch methods. */
    private _requireMeshSketch(method: string): void
    {
        if (this._mode !== 'mesh')
        {
            throw new Error(
                `Modeler::${method}(): only available on a mesh-mode sketch.`
            )
        }
    }

}

/** Go back to a layer: the shapes made after it go in it. layer(name) of a layer that exists
 *  only returns it, to read or style it, so this is how to model in it again.
 *
 *  @example
 *  layer('top'); box(1200, 700, 30)
 *  layer('legs'); box(60, 60, 720)
 *  layer('top').activate()
 *  box(1200, 50, 30).moveY(-375)   // in 'top'
 */
;(meshup.SceneNode.prototype as any).activate = function (this: any): any
{
    if (!this._modeler)
    {
        throw new Error(`SceneNode.activate(): "${this.name}" has no modeler: get the layer with layer('${this.name}')`);
    }
    if (!this.isLayer())
    {
        throw new Error(`SceneNode.activate(): "${this.name}" is a shape, not a layer`);
    }
    this._modeler._activateLayer(this);
    return this;
}
