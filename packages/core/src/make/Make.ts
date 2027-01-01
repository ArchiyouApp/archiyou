/**
 *  Make.ts
 *    Submodule of Modeler.
 *    Contains static methods that make it easier:
 *      - to create more complex things (like a wall)
 *      - create things from the scene (like part lists)
 *
 */

import { OutputTranslator } from '../i18n/output';
import { ArchiyouModules } from '../types';
import type { Modeler } from '../modeler/Modeler';
import { ShapeCollection } from '@archiyou/meshup';
import type * as meshup from '@archiyou/meshup';
import type { Polygon } from '@archiyou/meshup';
import type { Mesh } from '@archiyou/meshup';
import type * as brepTypes from '../modeler/brep/index';
import { Table } from '../calc/Table';
import { roundTo } from '../utils';

import { collectParts, measureAsOne, partSource } from '../modeler/parts';
import { MakeDb } from './db';
import { english, englishQuantities, renamedNote, RENAMED_SINCE } from './db/english';
import { Catalog, type Resolution } from './catalog';
import { PartManager, MakeTables, isPartManager, isPartEntry, COMPONENT_UNITS, referenceMeasures, alongOf, type PartsOptions, type PartPer, type ComponentData, type ComponentUnit } from './parts';
import { Pricing, applySettings, settingsOfDb, type MakeSettings, type PricingLayer, type SettingsInput } from './pricing';
import { ContentNeededError, contentKey } from '../modules/sdkTypes';
import type { BinPacker, CuttingNode, Instance, Part } from '@archiyou/gdrr2bp-wasm';
import type { Packer3D } from '@archiyou/pack3d-wasm';

import { Static } from 'typebox';
import { PackOptionsSchema, Pack3DOptionsSchema, FoldoutViewOptionsSchema } from '../modeler/schemas';
import { FOLDOUT_SIDES, convexHull, foldoutPlacement, outermostAt, projectableCoordinates, projectionLine, rotateSheetPoint } from './build/foldoutView';
import type { FoldoutPlacement, FoldoutProjection, FoldoutSide, SheetPoint, SheetSegment } from './build/foldoutView';
import type { ViewSide } from '../annotator/types';
import { MM_PER_UNIT } from '../units/UnitConverter';
import { layOut, screwSize, type Box3, type FastenOptions, type Vec3 as FastenVec3 } from './build/fasten';
import { boardList, cutList, panelize, type Panel, type PanelBeam, type PanelizeIssue, type PanelizeOptions } from './build/panelize';
import { Topology } from '../modeler/topology/Topology';
import { isClosedSolid, vote } from './pack/packChoice';
import { measure, group as groupShapes, toInstance, toOptions, put, fromGrams } from './pack/pack3d';
import { isMeshSolid } from '../modeler/typeguards';

/** The 2D sheet packer (gdrr2bp), loaded on demand like the 3D load planner and the IFC classifier: most runs never
 *  nest parts, and the module is a few hundred KB. pack2d() and boarding() are synchronous for scripts, so the Runner
 *  loads it before a run whose script, or any of its components, calls pack(), pack2d() or boarding()
 *  (Runner._loadBinPackerWhenUsed). One WebAssembly instance for every Make instance in the process. */
let _sharedBinPacker: BinPacker | null = null;
let _sharedBinPackerReady: Promise<BinPacker> | null = null;
/** The solver's default number of iterations, known once the module is loaded. */
let _binPackerIterations = 2000;

/** Load the 2D sheet packer once; later calls resolve immediately. A failed load is not remembered. */
export function loadBinPackerModule(): Promise<BinPacker>
{
    _sharedBinPackerReady ??= import('@archiyou/gdrr2bp-wasm')
        .then(async ({ BinPacker, DEFAULT_ITERATIONS }) =>
        {
            const packer = await new BinPacker().init();
            _binPackerIterations = DEFAULT_ITERATIONS;
            _sharedBinPacker = packer;
            return packer;
        })
        .catch(error =>
        {
            _sharedBinPackerReady = null;
            throw error;
        });
    return _sharedBinPackerReady;
}

/** Whether the 2D sheet packer has been loaded. */
export function isBinPackerLoaded(): boolean
{
    return _sharedBinPacker !== null;
}

/** The 3D load planner (pack3d), loaded on demand like the IFC classifier: most runs never plan a load, and the
 *  module is a few hundred KB. make.pack3d() is synchronous for scripts, so the Runner loads it before a run whose
 *  script, or any of its components, calls pack3d() (Runner._loadPack3dWhenUsed). One WebAssembly instance for
 *  every Make instance in the process. */
let _pack3d: Packer3D | null = null;
let _pack3dReady: Promise<Packer3D> | null = null;

/** Load the 3D load planner once; later calls resolve immediately. A failed load is not remembered. */
export function loadPack3dModule(): Promise<Packer3D>
{
    _pack3dReady ??= import('@archiyou/pack3d-wasm')
        .then(({ Packer3D }) => new Packer3D().init())
        .then(packer =>
        {
            _pack3d = packer;
            return packer;
        })
        .catch(error =>
        {
            _pack3dReady = null;
            throw error;
        });
    return _pack3dReady;
}

/** Whether the 3D load planner has been loaded. */
export function isPack3dLoaded(): boolean
{
    return _pack3d !== null;
}

/** The loaded 3D load planner, or null when nothing has loaded it (Layouter.packed() uses it). */
export function loadedPack3d(): Packer3D | null
{
    return _pack3d;
}

/** Iterations of the nesting that only feeds the stats of make.boarding(): an estimate, so it keeps
 *  the small budget it always had instead of the larger one of a pack() call. */
const BOARDING_STATS_ITERATIONS = 200;

/** The solver works in whole units. A part is rounded up and the sheet down, so a part never comes
 *  out smaller than it is; 1e-6 of tolerance keeps float noise from costing a unit (600.0000001
 *  stays 600). */
const unitsUp = (value: number): number => Math.ceil(value - 1e-6);
const unitsDown = (value: number): number => Math.floor(value + 1e-6);

/** The solver's name for the direction of the first cut: horizontal cuts run along the sheet's
 *  length and leave strips stacked along its height, vertical ones the other way round. */
const FIRST_CUT_DIRECTION = { horizontal: 'H', vertical: 'V' } as const;

export type PackOptions = Static<typeof PackOptionsSchema>;
export type Pack3DOptions = Static<typeof Pack3DOptionsSchema>;
export type FoldoutViewOptions = Static<typeof FoldoutViewOptionsSchema>;

/** An opening (window/door) in a wall built by wall() */
export interface WallOpening
{
    left: number
    sill: number
    width: number
    height: number
}

/** The sloped top of a wall, see Make.wall(). Heights of the ridge are above the start of the wall */
export interface WallRidge
{
    /** Height of the ridge above the start of the wall; 0 or none with only an `endHeight` */
    height?: number
    /** Where along the wall the ridge is [0-1] */
    center?: number
    /** Height of the wall at its end, from its bottom, when it differs from that at its start */
    endHeight?: number
}

/** Corner a 2D layout starts filling from */
export type Alignment2D = 'topleft' | 'topright' | 'bottomleft' | 'bottomright'

/** Statistics on the last make operation, with the important metrics and the shapes behind
 *  them. Read them after the operation at `make.stats` — this avoids complex return values. */
export interface MakeStats
{
    efficiency: number | null       // [0-100]: how much of the stock used ends up in the layout
    wastedArea: number | null
    numStock: number                // total number of stock sheets/boards needed
    full: ShapeCollection           // elements that use a full stock piece
    cut: ShapeCollection            // elements that need to be cut from stock
    fitted: ShapeCollection         // the cut elements nested onto stock sheets
    waste: ShapeCollection          // areas that could not be filled
}

/** Options for a 2D layout of stock elements (boards, sheets) over a rectangular area */
export interface Layout2DOptions
{
    width: number                              // total width of the layout, in model units
    height: number                             // total height of the layout, in model units
    stockWidth?: number                        // size of the stock elements to fill it with
    stockHeight?: number
    start?: Alignment2D                        // corner to start filling from (default bottomleft)
    direction?: 'horizontal' | 'vertical'      // direction elements are laid in sequence
    grid?: number                              // snap element ends to a grid along the main axis
    gridOffset?: number                        // offset of that grid along the main axis
    leftover?: boolean                         // continue the next row with the cut-off remainder
    cutMargin?: number                         // margin between parts when nesting cut elements
    stats?: boolean                            // gather stats afterwards (default true)
}

/** The Modeler as Make uses it: each primitive narrowed to the concrete meshup class its
 *  mesh branch actually returns. See the `modeler` getter for why this exists. */
type MeshModeler = Omit<Modeler,
        'box'|'cube'|'boxBetween'|'sphere'|'cylinder'|'rect'|'rectBetween'|'circle'
        |'line'|'arc'|'spline'|'polyline'|'plane'|'planeBetween'|'polygon'|'vertex'
        |'point'|'vector'>
    & {
        point(...args: Parameters<Modeler['point']>): meshup.Point
        vector(...args: Parameters<Modeler['vector']>): meshup.Vector
        box(...args: Parameters<Modeler['box']>): meshup.Mesh
        cube(...args: Parameters<Modeler['cube']>): meshup.Mesh
        boxBetween(...args: Parameters<Modeler['boxBetween']>): meshup.Mesh
        sphere(...args: Parameters<Modeler['sphere']>): meshup.Mesh
        cylinder(...args: Parameters<Modeler['cylinder']>): meshup.Mesh
        rect(...args: Parameters<Modeler['rect']>): meshup.Curve
        rectBetween(...args: Parameters<Modeler['rectBetween']>): meshup.Curve
        circle(...args: Parameters<Modeler['circle']>): meshup.Curve
        line(...args: Parameters<Modeler['line']>): meshup.Curve
        arc(...args: Parameters<Modeler['arc']>): meshup.Curve
        spline(...args: Parameters<Modeler['spline']>): meshup.Curve
        polyline(...args: Parameters<Modeler['polyline']>): meshup.Curve
        plane(...args: Parameters<Modeler['plane']>): meshup.Polygon
        planeBetween(...args: Parameters<Modeler['planeBetween']>): meshup.Polygon
        polygon(...args: Parameters<Modeler['polygon']>): meshup.Polygon
        vertex(...args: Parameters<Modeler['vertex']>): meshup.Vertex
    }

/** Miter saw settings for an end cut, in degrees from a square cut. See {@link Make.cutAngles}. */
export interface CutAngles
{
    miter: number   // blade turned around the vertical axis [0-90]
    bevel: number   // blade tilted from vertical [0-90]
}

/** Options for {@link Make.partList}. */
export interface PartListOptions
{
    /** Add a `label` column (A, B, C …) as the first column. Default false — scripts read
     *  these rows positionally, so the shift is opt-in. */
    labels?: boolean
}

//// VECTOR HELPERS ////
/*  Plain [x, y, z] math, so make.cutAngles() reads the same from both kernels */

type Vec3 = [number, number, number]

const COS_1DEG = Math.cos(Math.PI / 180);
const SIN_1DEG = Math.sin(Math.PI / 180);

const xyz = (p: { x: number, y: number, z: number }): Vec3 => [p.x, p.y, p.z];
const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const scale = (p: Vec3, f: number): Vec3 => [p[0] * f, p[1] * f, p[2] * f];
const dot = (p: Vec3, q: Vec3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p: Vec3, q: Vec3): Vec3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const len = (p: Vec3): number => Math.sqrt(dot(p, p));
const unit = (p: Vec3): Vec3 => scale(p, 1 / len(p));

/** Whether a shape is a closed solid: a beam is, an open loft or a single face is not.
 *  `edges` are the shape's own edges(), which meshup groups by kind. */
const isSolid = (shape: any, edges: any): boolean =>
    shape?.type === 'Solid' // brep
    || (isMeshSolid(shape) && !(edges.getGroup('boundary')?.length > 0)); // meshup: no open edges

/** Whether point p lies within (or on) the bounding box of a shape */
const onBbox = (shape: any, p: Vec3): boolean =>
{
    let bbox;
    try
    {
        bbox = shape?.bbox?.();
    }
    catch
    {
        return false; // shapes without extent (empty, text) cannot hold the edge
    }
    if (!bbox) return false;
    const [min, max] = [xyz(bbox.min()), xyz(bbox.max())];
    const tol = 1e-6 * Math.max(1, len(sub(max, min)));
    return p.every((v, i) => v >= min[i] - tol && v <= max[i] + tol);
};

/** The angle (degrees) at which world x lies in a drawing: 0 when it runs to the right */
function frameAngle(drawing: any): number
{
    const o = drawing.toScreen?.([0, 0, 0]);
    const x = drawing.toScreen?.([1, 0, 0]);
    if (!o || !x) return 0;
    const degrees = Math.atan2(x.y - o.y, x.x - o.x) * 180 / Math.PI;
    return (Math.abs(degrees) < 1e-9) ? 0 : degrees;
}

/** The groups of a projection (either kernel's names) and the class each gives its lines */
const PROJECTION_CLASSES: Array<[string, string]> = [
    ['cut', 'cut'], ['visible', 'visible'], ['outline', 'outline'], ['outlines', 'outline'], ['hidden', 'hidden'],
];

/** Say what each line of a drawing is in its classes (`cut`, `visible`, `outline`, `hidden`), as
 *  its groups say: classes stay with a line in any collection, a group does not (a brep
 *  drawing's groups are lost in the fold-out's group) */
function classifyLines(drawing: any): void
{
    const names: Array<string> = drawing.groupNames?.() ?? [];
    PROJECTION_CLASSES
        .filter(([group]) => names.includes(group))
        .forEach(([group, cls]) => drawing.group(group)?.addClass?.(cls));
}

/** Every visible solid of the model, on either kernel: brep shapes are in a meshup collection
 *  too, whose solids() knows only meshes */
function visibleSolids(modeler: any): any
{
    const visible = modeler.all().onlyVisible();
    const solids = visible.solids();
    return solids.length ? solids : modeler.collection(...visible.toArray().filter((s: any) => s.type === 'Solid'));
}

/** Every straight piece of the lines of a drawing, on the sheet */
function sheetSegments(drawing: any): Array<SheetSegment>
{
    return drawing.toArray().flatMap((curve: any) =>
    {
        const points: Array<SheetPoint> = (typeof curve?.points === 'function')
            ? curve.points().map((p: any) => ({ x: p.x, y: p.y }))
            : [];
        return points.slice(1).map((p, i) => [points[i], p] as SheetSegment);
    });
}

export class Make
{
    //// SETTINGS ////
    LAYOUT2D_BOX_DEFAULT_FITTING_MARGIN_SIZE = 5;

    declare private _modeler: Modeler;
    declare private _modules: ArchiyouModules;

    /** Stats on the last operation that gathers them (boarding). See MakeStats. */
    declare stats: MakeStats;

    constructor(modeler: Modeler)
    {
        this._modeler = modeler;
    }

    /** Wire the run's modules. The Modeler keeps one Make and calls this at the start of every
     *  run, so what Make keeps per run starts again here: the stats of the last boarding(), the
     *  problems check() lists, strict(). The make databases and catalogs it read stay: they are
     *  kept per version, which never changes. */
    setArchiyou(modules: ArchiyouModules)
    {
        this._modules = modules;
        (this as any).stats = undefined;
        this._issues = [];
        this._strict = false;
        this._extras = { shapes: 0, adds: [], issues: this._issues };
        this._component = null;
        this._componentUnit = null;
        this._componentSize = null;
        this._settings = [];
    }

    /** Shared BinPacker WASM instance, or null until loaded. */
    private get _binPacker(): BinPacker | null
    {
        return _sharedBinPacker;
    }

    /** Make it easier / readable to use the archiyou modules */
    get archiyou(): ArchiyouModules
    {
        if (!this._modules)
            throw new Error(
                'Make: Archiyou modules not set. This should have been set by Modeler during initialization.'
            );
        return this._modules;
    }

    /**
     *  Get the Modeler module.
     *
     *  Typed as MeshModeler, not Modeler: the Modeler's primitives are typed for both kernels
     *  and hand back a mesh-or-brep union. Narrowing here — rather than at ~40 call sites —
     *  keeps this module type-checking against the meshup API. In brep mode the same calls
     *  reach brep shapes, whose API matches it for everything Make uses (see the
     *  kernel-divergences test "the make module builds on brep too").
     */
    get modeler(): MeshModeler
    {
        return this._anyKernelModeler as unknown as MeshModeler;
    }

    /** The Modeler for the make.*() builders that only use its kernel-neutral API (point,
     *  boxBetween, copy, move, group), so they work in brep mode too, like frame(). Everything
     *  else goes through `modeler`, the same Modeler typed as mesh. */
    private get _anyKernelModeler(): Modeler
    {
        const m = this._modules ? this._modules.modeler : this._modeler;
        if (!m)
            throw new Error(
                'Make: Modeler module not set. Use constructor(modeler) or setArchiyou() to set it.'
            );
        return m;
    }

    //// MAIN METHODS ////

    /** A rectangular frame of four members (bottom, top, left and right), standing on the
     *  origin, parallel to the front: it runs along x and up z, its depth along y.
     *  Works on both kernels (mesh and brep).
     *
     *  @param width      Outer width, along x.
     *  @param height     Outer height, along z.
     *  @param depth      Depth of the members, along y.
     *  @param thickness  Thickness of the members.
     *  @param prio       Which members run through at the corners: 'horizontal' (default) gives
     *                    the top and bottom the full width, 'vertical' the sides the full height.
     *  @returns A group 'Frame' with frameBottom, frameTop, frameLeft and frameRight.
     *
     *  @example
     *  // A window frame of 1000 x 1200, 90 deep, from 44 thick members
     *  frame = make.frame(1000, 1200, 90, 44)
     */
    public frame(width: number, height: number, depth: number, thickness: number, prio: 'horizontal' | 'vertical' = 'horizontal'): ShapeCollection
    {
        // very basic input tests
        if (
            typeof width !== 'number' ||
            typeof height !== 'number' ||
            typeof depth !== 'number' ||
            typeof thickness !== 'number'
        )
        {
            throw new Error(
                `Make.frame(w,h,d,t,p): Please supply numbers for width, height, depth and thickness!`
            );
        }

        if (typeof prio !== 'string')
        {
            prio = 'horizontal';
        }

        const horMemOffset = (prio === 'horizontal') ? [[0, 0, 0], [0, 0, 0]] : [[thickness, 0, 0], [-thickness, 0, 0]]; // [start,end], [start,end]
        const vertMemOffset = (prio === 'horizontal') ? [[0, 0, thickness], [0, 0, -thickness]] : [[0, 0, 0], [0, 0, 0]];

        // Only the kernel-neutral Modeler API: this builder runs in brep mode too
        const modeler = this._anyKernelModeler;

        const bottomMem = modeler.boxBetween(
                                    modeler.point(0, 0, 0).move(horMemOffset[0]),
                                    modeler.point(0, 0, 0).move(width, depth, thickness).move(horMemOffset[1]))
                                    .name('frameBottom');

        const topMem = bottomMem.copy().move(0, 0, height - thickness).name('frameTop');
        const leftMem = modeler.boxBetween(
                            modeler.point(0, 0, 0).move(vertMemOffset[0]),
                            modeler.point(0, 0, 0).move(thickness, depth, height).move(vertMemOffset[1])
                        ).name('frameLeft');

        const rightMem = leftMem.copy().move(width - thickness, 0, 0).name('frameRight');

        // group(): a frame is handed back as one unit, so it gets its own layer in the scene
        return modeler.group(bottomMem, topMem, leftMem, rightMem).name('Frame');
    }

    /** The top of a wall with a sloped one, as points [x, z] from its start to its end: two for one
     *  slope, three with a ridge between them. Null when the wall is level */
    private _wallTop(width: number, height: number, ridge?: WallRidge): Array<[number, number]> | null
    {
        const RIDGE_CENTER_MIN = 0.15; // closer to an end than this the ridge is at that end

        if (!ridge) { return null; }

        const isGiven = (v: any) => v !== undefined && v !== null;
        if ([ridge.height, ridge.center, ridge.endHeight].some(v => isGiven(v) && (typeof v !== 'number' || !Number.isFinite(v)))
            || (isGiven(ridge.endHeight) && ridge.endHeight <= 0))
        {
            console.warn(`Invalid ridge definition: ${JSON.stringify(ridge)}. Ignored.`);
            return null;
        }

        const endHeight = ridge.endHeight ?? height;
        if (!isGiven(ridge.height) || ridge.height <= 0)
        {
            if (endHeight !== height) { return [[0, height], [width, endHeight]]; }
            console.warn(`Invalid ridge height: ${ridge.height}. No ridge.`);
            return null;
        }
        if (!isGiven(ridge.center))
        {
            console.warn(`Invalid ridge definition: ${JSON.stringify(ridge)}. Ignored.`);
            return null;
        }

        const ridgeHeight = height + ridge.height;
        if (ridge.center < RIDGE_CENTER_MIN)
        {
            if (ridge.center !== 0) { console.user(`wall(): ridge.center snapped to 0`); }
            return [[0, ridgeHeight], [width, endHeight]];
        }
        if (ridge.center > 1 - RIDGE_CENTER_MIN)
        {
            if (ridge.center !== 1) { console.user(`wall(): ridge.center snapped to 1`); }
            return [[0, height], [width, ridgeHeight]]; // the end is the ridge
        }
        if (endHeight >= ridgeHeight)
        {
            console.user(`wall(): the end of the wall (${endHeight}) is as high as its ridge (${ridgeHeight}) or higher: one slope from start to end`);
            return [[0, height], [width, endHeight]];
        }
        return [[0, height], [width * ridge.center, ridgeHeight], [width, endHeight]];
    }

    /** How high the underside of the sloped top plate of a wall is at `x` (see _wallTop) */
    private _wallTopPlateUnderside(top: Array<[number, number]>, x: number, plateThickness: number): number
    {
        // the top is concave: at every x the lowest of its slopes' lines
        return Math.min(...top.slice(1).map(([x1, z1], i) =>
        {
            const [x0, z0] = top[i];
            const slope = (z1 - z0) / (x1 - x0);
            return z0 + (x - x0) * slope - plateThickness * Math.hypot(1, slope);
        }));
    }

    /** The header over an opening of a wall: timber on edge, so that its height carries the load over
     *  the opening to the jack studs. As high as the wall is deep (the timber of the studs, turned),
     *  or as the room under the top plate allows. One ply, flush with the front of the wall (-y); over
     *  a wide opening a second one, flush with its back. A flat plate on top spreads the load of the
     *  cripples over it; right under the top plate it needs none.
     *
     *  The limits are spans in header heights, to Eurocode 5 for C24 plies of 38 and 3 m of roof and one
     *  floor on the wall: one ply carries 7 times its height, two carry 10 (under a roof only: 11 and
     *  14). One jack stud at each end then bears up to some 1500.
     *
     *  @param x0    Start of the header, over the jack stud at the start of the opening
     *  @param x1    End of the header
     *  @param z     Underside of the header: the top of the opening's frame
     *  @param zMax  Underside of the top plate, at its lowest over the header
     *  @param span  Width of the opening
     *  @returns The parts, `top`: where the cripples start, and `tooLight`: for a roof, or only with a
     *           floor on the wall too. Null when there is no room for a header */
    private _wallHeader(x0: number, x1: number, z: number, zMax: number, span: number, depth: number, thickness: number)
        : { plies: Array<Mesh>, plates: Array<Mesh>, insulation: Mesh | null, height: number, top: number, tooLight: 'floor' | 'roof' | null } | null
    {
        const HEIGHT_MIN = thickness * 1.5; // less is hardly higher than it is thick
        const GAP_MIN = 2;                  // a smaller gap under the top plate is left as it is
        const SPAN_SINGLE = 7;              // x the height of the header
        const SPAN_DOUBLE = 10;
        const SPAN_SINGLE_ROOF = 11;        // with no floor on the wall
        const SPAN_DOUBLE_ROOF = 14;
        const SPAN_ONE_JACK = 1500;

        const height = Math.min(depth, zMax - z);
        if (height < HEIGHT_MIN) { return null; }

        const isDouble = span > SPAN_SINGLE * height && depth >= thickness * 2;
        const ply = Math.min(thickness, depth);
        const box = (y0: number, y1: number, z0: number, z1: number) =>
            this.modeler.box(x1 - x0, y1 - y0, z1 - z0, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]) as Mesh;

        const plies = [-depth / 2, ...(isDouble ? [depth / 2 - ply] : [])]
            .map(y => box(y, y + ply, z, z + height).name('openingHeader') as Mesh);

        // on top: a flat plate, and a thinner one where the cripples on it would be shorter than it is thick
        const room = zMax - z - height;
        const plate = room > GAP_MIN ? Math.min(thickness, room) : 0;
        const rest = room - plate;
        const filler = plate > 0 && rest > GAP_MIN && rest < thickness ? rest : 0;
        const plates = [plate, filler].filter(t => t > 0).map((t, i) =>
        {
            const bottom = z + height + (i === 0 ? 0 : plate);
            return box(-depth / 2, depth / 2, bottom, bottom + t);
        });

        // what is left of the depth of the wall, beside one ply or between two
        const yBack = isDouble ? depth / 2 - ply : depth / 2;
        const insulation = yBack - (-depth / 2 + ply) > GAP_MIN
            ? box(-depth / 2 + ply, yBack, z, z + height) : null;

        return {
            plies, plates, insulation, height,
            top: z + height + plate + filler,
            tooLight: span > height * (isDouble ? SPAN_DOUBLE_ROOF : SPAN_SINGLE_ROOF) ? 'roof'
                : span > (isDouble ? Math.min(SPAN_DOUBLE * height, SPAN_ONE_JACK) : SPAN_SINGLE * height) ? 'floor'
                : null,
        };
    }

    /** A timber stud wall: plates, studs on a grid, framed openings for windows and doors,
     *  insulation between the studs and, optionally, a sloped top. It starts at the origin
     *  with its centerline along x and stands up z. Notes on the build go to the console.
     *
     *  Each kind of part is a group of the wall, to reach or style on its own (`wall.studs`):
     *  studs, plates, cripplesTop, cripplesBottom, openingFramesHorizontals,
     *  openingFramesVerticals, openingHeaders, openingKingStuds, openingJackStuds, insulation,
     *  gridlines, and the hidden diagram and openingDiagrams.
     *
     *  Every opening has a header: a timber on edge, as high as the wall is deep, right on the jack
     *  studs, which run up to it from the bottom plate in one piece (the sides of the opening). A
     *  flat plate is on it, and one under it (both openingFramesHorizontals). It is doubled, one at each face of
     *  the wall, over an opening wider than 7 times the height of the header. With less room under
     *  the top plate it is less high; without room for one there is a note in the console. These
     *  are rules of thumb for a house (a roof and one floor on the wall), not a calculation.
     *
     *  @param width          Length of the wall, along x.
     *  @param height         Height of the wall, plates included, along z.
     *  @param depth          Thickness of the wall: the depth of the studs, like 140. Needed.
     *  @param studThickness  Thickness of the studs and plates (default 38).
     *  @param grid           Distance between the studs, center to center (default 610).
     *  @param openings       Windows and doors: [{ left, sill, width, height }], with `left`
     *                        from the start of the wall and `sill` from its bottom. Openings
     *                        less than two studs apart are merged into one. An opening with a
     *                        sill under three stud thicknesses snaps to the bottom: it starts on
     *                        the bottom plate, its top in place, without bottom cripples and
     *                        frame bottom (the final openings: `wall.openingDiagrams`).
     *  @param ridge          A sloped top: { height, center, endHeight }, `height` above the wall
     *                        at the ridge and `center` [0-1] where along the wall the ridge is.
     *                        The wall is as high at its end as at its start, unless `endHeight`
     *                        gives the height there (from its bottom). Only an `endHeight` makes
     *                        one slope from start to end. Under a slope an opening that does not
     *                        fit is lowered, and made less high if needed.
     *  @returns The wall: a group with a group per kind of part.
     *
     *  @example
     *  // A wall of 3 x 2.4 m, 140 thick, with one window
     *  wall = make.wall(3000, 2400, 140, 38, 610, [
     *      { left: 800, sill: 900, width: 1200, height: 1000 },
     *  ])
     *  wall.insulation.hide()
     *
     *  @example
     *  // The end wall of a roof with its ridge off the middle: 2.4 m high at the start, 1.8 m at the end
     *  gable = make.wall(4000, 2400, 140, 38, 610, [], { height: 1000, center: 0.4, endHeight: 1800 })
     */
    public wall(width: number, height: number, depth?: number, studThickness?: number, grid?: number, openings: Array<WallOpening> = [], ridge?: WallRidge): ShapeCollection
    {
        // SETTINGS
        const DEFAULT_GRID_DISTANCE = 610;
        const DEFAULT_STUD_THICKNESS = 38;
        const ENDING_STUDS_INSIDE = true;
        const OPENING_WIDTH_MIN = 100;
        const OPENING_HEIGHT_MIN = 100;

        grid = grid || DEFAULT_GRID_DISTANCE;
        studThickness = studThickness || DEFAULT_STUD_THICKNESS;

        // start wall collection. group(): the wall is the scene unit - its addGroup() calls
        // below nest studs/plates/... as sub-layers under it. The intermediate collections it
        // gathers stay plain collection()s: they are bags, and grouping them here would only
        // move their shapes twice and leave empty layers behind.
        const wall = this.modeler.group().name('wall');

        const OPENING_SNAP_POSITION_WITHIN_DISTANCE = studThickness * 2; // kingstud + frame
        const MIN_OPENING_GAP = studThickness * 2; // minimum gap between openings for two king studs
        const OPENING_SNAP_BOTTOM_WITHIN_DISTANCE = studThickness * 3; // a lower sill snaps to the bottom plate

        // the top of the wall as given: from its height at the start, over the ridge (if any), to its height at the end
        const top = this._wallTop(width, height, ridge);
        const sloped = top !== null;
        const topMax = sloped ? Math.max(...top.map(([, z]) => z)) : height;

        // Make diagram of wall, basically a plane or one with a triangle
        const wallDiagram = (
            (sloped)
                ? this.modeler.polygon([
                        [0, 0, 0], // counterclockwise
                        [width, 0, 0],
                        ...[...top].reverse().map(([x, z]) => [x, 0, z] as [number, number, number])
                    ])
                : this.modeler.planeBetween([0, 0, 0], [width, 0, height])
        ).name('wallDiagram');

        // Check, sort and merge openings that are too close to leave room for king studs between them
        openings = [...openings].sort((a, b) => a.left - b.left);
        const mergedOpenings: Array<WallOpening> = [];
        for (const o of openings)
        {
            const prev = mergedOpenings[mergedOpenings.length - 1];
            if (prev && o.left - (prev.left + prev.width) < MIN_OPENING_GAP)
            {
                const mergedRight = Math.max(prev.left + prev.width, o.left + o.width);
                const mergedSill = Math.min(prev.sill, o.sill);
                const mergedTop = Math.max(prev.sill + prev.height, o.sill + o.height);
                prev.width = mergedRight - prev.left;
                prev.sill = mergedSill;
                prev.height = mergedTop - mergedSill;
                console.log(
                    `Openings too close (gap < ${MIN_OPENING_GAP}mm): merged into one`
                );
            }
            else
            {
                mergedOpenings.push({ ...o });
            }
        }
        openings = mergedOpenings;

        // Under a slope: how high an opening can reach. It stays rectangular and keeps the top of its
        // frame, which has to stay under the top plate over both its upper corners
        const maxOpeningTop = (left: number, right: number) => !sloped ? Infinity
            : Math.min(
                this._wallTopPlateUnderside(top, left - studThickness, studThickness),
                this._wallTopPlateUnderside(top, right + studThickness, studThickness)
            ) - studThickness;

        const openingDiagrams = this.modeler.collection().name('openingDiagrams');
        const openingFlags = []; // flags per opening - register a snap of opening to wall frame (leaving out the window frame)

        // Further tests
        openings.forEach((o, i) =>
        {
            const curOpeningFlags = {
                snapTop: false,
                snapBottom: false,
                snapLeft: false,
                snapRight: false
            };
            openingFlags.push(curOpeningFlags);

            if (
                typeof o.left === 'number' &&
                o.left >= 0 &&
                typeof o.sill === 'number' &&
                typeof o.height === 'number' &&
                o.height >= OPENING_HEIGHT_MIN &&
                typeof o.width === 'number' &&
                o.width >= OPENING_WIDTH_MIN
            )
            {
                // Basic horizontal tests
                if (o.left < studThickness)
                {
                    console.user(
                        `Opening #${i} snapped left to start stud at ${studThickness}`
                    );
                    // NOTE: keep width the same
                    o.left = studThickness;
                    curOpeningFlags.snapLeft = true;
                }
                // total width
                if (o.left + o.width > width - 2 * studThickness)
                {
                    // First try to decrease left
                    o.left = width - studThickness - o.width;
                    curOpeningFlags.snapRight = true;
                    if (o.left < studThickness)
                    {
                        o.left = studThickness;
                        curOpeningFlags.snapLeft = true;
                        o.width = width - 2 * studThickness;
                        console.user(
                            `Opening #${i} width decreased to ${o.width} to fit inside wall`
                        );
                    }
                    else
                    {
                        console.user(
                            `Opening #${i} left decreased to ${o.left} to fit width of ${o.width} inside wall`
                        );
                    }
                }

                // Basic vertical tests
                // An opening close to the bottom snaps to it: it starts on the bottom plate, without
                // bottom cripples (too short to make) and the bottom of its frame. Its top stays where
                // it was, unless the sill was below the plate: then its height stays.
                if (o.sill < OPENING_SNAP_BOTTOM_WITHIN_DISTANCE)
                {
                    const givenSill = o.sill;
                    o.height = Math.max(o.sill + o.height, studThickness + o.height) - studThickness;
                    o.sill = studThickness;
                    curOpeningFlags.snapBottom = true;
                    console.user(
                        `wall(): Opening #${i} snapped to bottom: its sill of ${givenSill} is less than ${OPENING_SNAP_BOTTOM_WITHIN_DISTANCE} (3x stud thickness). It now starts on the bottom plate at ${o.sill} with a height of ${o.height}, without bottom cripples and frame bottom`
                    );
                }
                // Vertical checks: combined height and sill - try to keep height over sill
                if (sloped)
                {
                    const maxTop = maxOpeningTop(o.left, o.left + o.width);
                    if (o.sill + o.height > maxTop)
                    {
                        const given = `${Math.round(o.sill)} to ${Math.round(o.sill + o.height)}`;
                        const minSill = studThickness; // on the bottom plate
                        o.sill = Math.max(minSill, maxTop - o.height);
                        o.height = maxTop - o.sill;
                        // too low for bottom cripples: on the bottom plate, its top in place
                        if (o.sill < OPENING_SNAP_BOTTOM_WITHIN_DISTANCE)
                        {
                            o.height += o.sill - minSill;
                            o.sill = minSill;
                            curOpeningFlags.snapBottom = true;
                        }
                        console.user(
                            `wall(): Opening #${i} (${given}) does not fit under the slope of the wall: it now is from ${Math.round(o.sill)} to ${Math.round(o.sill + o.height)}`
                        );
                        if (o.height < OPENING_HEIGHT_MIN)
                        {
                            console.user(`wall(): Opening #${i} has no room under the slope of the wall. Skipped.`);
                            openingFlags.pop();
                            return;
                        }
                    }
                }
                else if (o.sill + o.height > height - 2 * studThickness)
                {
                    let newSill = height - studThickness - o.height; // first lower sill if possible
                    curOpeningFlags.snapTop = true;
                    if (newSill < studThickness)
                    {
                        curOpeningFlags.snapBottom = true;
                        let newHeight = o.height - newSill + studThickness;
                        if (newHeight > height - studThickness)
                        {
                            newHeight = height - studThickness; // height starting from sill
                            console.log(
                                `Opening #${i} Snapped height to minimum of ${height - 2 * studThickness}`
                            );
                        }
                        o.height = newHeight;
                        newSill = studThickness;
                    }

                    o.sill = newSill;
                    console.log(
                        `Opening #${i} Snapped sill to ${newSill} to fit opening in height`
                    );
                }

                // Now make diagram Shape for opening
                openingDiagrams.add(
                    this.modeler.planeBetween(
                        [o.left, 0, o.sill],
                        [o.left + o.width, 0, o.sill + o.height]
                    )
                );
            }
            else
            {
                console.log(
                    `Opening #${i} (width=${o.width} height=${o.height} left=${o.left} sill=${o.sill}) is not well defined! Skipped.`
                );
            }
        });

        // vertical grid
        const gridLines = this.modeler.collection().name('gridlines');
        const numGridLines = Math.floor(width / grid) + 1;
        const remainingWallWidth = width - (numGridLines - 1) * grid;
        const skipEndStud = remainingWallWidth < studThickness ? true : false;

        new Array(numGridLines).fill(null).map((e, i) =>
            gridLines.add(
                this.modeler
                    .line([0, 0, 0], [0, 0, topMax])
                    .move(grid * i)
                    .name(`gridline${i}`)
            )
        );

        // total maximum stud height (this includes ridge)
        const studHeight = topMax - studThickness * 2; // TODO: correction for angle

        // top and bottom-plates
        const bottomPlate = this.modeler
            .boxBetween([0, 0, 0], [width, depth, studThickness])
            .moveY(-depth / 2)
            .name('bottomplate');

        // Top plates are more complex under a slope
        const topPlates = this.modeler.collection();
        let roofLine; 
        let roofLineInside; // used to cut of studs and insulation under a slope

        // normal straight wall
        if (!sloped)
        {
            topPlates.add(
                bottomPlate
                    .copy()
                    .move(0, 0, studHeight + studThickness)
                    .name('topplate')
            );
        }
        else
        {
            const topPoints = top.map(([x, z]) => [x, 0, z] as [number, number, number]);
            // one slope, from start to end
            if(topPoints.length === 2)
            {
                roofLine = this.modeler.line(topPoints[0], topPoints[1]);

                const roofAngleRad = Math.atan((top[1][1] - top[0][1]) / width);
                const ridgeThicknessHeight = studThickness / Math.cos(roofAngleRad);

                const topPlate = roofLine.copy()
                                  .extrude(ridgeThicknessHeight, [0, 0, -1])
                                  .extrude(depth, [0,-1,0])
                                  .moveY(depth / 2)
                                  .name('topplate');
                topPlates.add(topPlate);
                
                roofLineInside = roofLine.copy().moveZ(-ridgeThicknessHeight);
            }
            // two rooflines
            else {
                roofLine = this.modeler.polyline(topPoints[0], topPoints[1], topPoints[2]);

                roofLineInside = roofLine
                          .copy()
                          .offset(-studThickness)
                          .extendTo(this.modeler.line([0,0,0],[0,0,topMax]).tmp())
                          .extendTo(this.modeler.line([width,0,0],[width,0,topMax]).tmp())
                          .name('roofLineInside')
                          .tmp(); // no in scene
                          
                
                const topPlateLeft = roofLine
                                      .segments().first()
                                      .copy()
                                      .connect(roofLineInside.segments().first())
                                      .extrude(depth).moveY(-depth/2)
                                      .name('topPlateLeft')

                const topPlateRight = roofLine.segments().last()
                                      .connect(roofLineInside.segments().last())
                                      .extrude(depth).moveY(-depth/2)
                                      .name('topPlateRight');
                topPlates.add(topPlateLeft, topPlateRight);
            }
        }
        
        const plates = this.modeler.collection(bottomPlate, topPlates);

        // primary studs
        const primaryStuds = this.modeler.collection();

        const stud = this.modeler
            .box(studThickness, depth, studHeight)
            .moveZ(studHeight/2 + studThickness)
            .removeFromScene() as Mesh; // this one is not to be shown

        gridLines.forEach((l, i, arr) =>
        {
            const newStud = stud
                .copy()
                .align(l.start(), 'bottom', 'center')
                .moveZ(studThickness)
                .name('stud' + i);

            if (ENDING_STUDS_INSIDE)
            {
                if (i === 0)
                {
                    newStud.move(studThickness / 2);
                }
                // Without an end stud of its own (the last grid line is at the end of the wall, or
                // closer to it than a stud is thick) the last stud on the grid is the end stud: flush
                // with the end, not half past it
                else if (skipEndStud && i === arr.length - 1)
                {
                    newStud.move(width - newStud.bbox().max().x);
                }
            }
            primaryStuds.add(newStud);
        });

        

        // Ending stud (see: skipEndStud above)
        if (!skipEndStud)
        {
            // Don't add end stud if there is no space between width and last grid line
            // Meaning the wall needs a filler stud
            const endStud = stud.copy().move(width, 0);
            ENDING_STUDS_INSIDE ? endStud.move(-studThickness / 2) : endStud;
            primaryStuds.add(endStud.name('endstud'));
        }

        // Insulation
        let insulation = this.modeler.collection();
        primaryStuds.forEach((stud, i) =>
        {
            if (i < primaryStuds.length - 1)
            {
                const nextStud = primaryStuds.at(i + 1);
                insulation.add(
                    this.modeler
                        .boxBetween(stud.bbox().max(), nextStud.bbox().min())
                        .name('insulation' + i)
                );
            }
        });

        // Under a slope, cut studs and insulation
        let wallRidgeContour;
        let wallRidgeContourSolid;
        if(sloped)
        {
            // make intersection volume
            wallRidgeContour = roofLineInside.copy().connect(
                  this.modeler.line([0,0,0],[width,0,0]).removeFromScene());

            wallRidgeContourSolid = wallRidgeContour.copy().toPolygon()
                .extrude(depth*2).moveY(-depth) // make solid 2x bigger
                .removeFromScene();

            // in place (intersect() keeps the Shape, on both kernels), instead of
            // Collection.intersections() - which is non-replacing and would add the trimmed
            // volumes to the scene alongside the untrimmed studs.
            primaryStuds.forEach((shape) =>
                shape.intersect(wallRidgeContourSolid));
            insulation.forEach((shape) =>
                shape.intersect(wallRidgeContourSolid));
          
        }

        // Openings: Validate openings and give feedback for user when needed
        const checkedOpenings = this.modeler.collection().hide();
        const removedStuds = this.modeler.collection().hide(); // primary studs that were removed
        const crippleStudsTop = this.modeler.collection(); // cut studs
        const crippleStudsBottom = this.modeler.collection();
        const openingFramesHorizontals = this.modeler.collection(); // add resulting frames here
        let openingFramesVerticals = this.modeler.collection(); // add resulting frames here
        const openingKingStuds = this.modeler.collection();
        const openingJackStuds = this.modeler.collection();
        const openingHeaders = this.modeler.collection();
        const headerInsulation = this.modeler.collection(); // beside the headers

        openingDiagrams.forEach((o, i) =>
        {
            // some flags in openingFlags[i]
            const curOpeningFlags = openingFlags[i];
            const openingStart = o.bbox().min();

            // Modify openingDiagrams (flat faces) in place if needed
            let checkedOpening = o as Polygon;
            // fitting the opening replaces its diagram: the one it replaces leaves the scene
            const replaceDiagram = (prev: any, next: any) =>
            {
                if (next !== prev) { prev.removeFromScene(); }
                return next;
            };

            // continue if opening is valid
            if (checkedOpening)
            {
                // Horizontal checks: check position versus studs
                // snap start position to match with nearest stud
                if (curOpeningFlags.snapLeft)
                {
                    // no left frame for opening - keep it like this
                }
                else
                {
                    const nearestStartGridLine = gridLines.nearest(openingStart);
                    const d1 = nearestStartGridLine.distance(openingStart);
                    const snapTestWithinDistance =
                        nearestStartGridLine === gridLines.first()
                            ? OPENING_SNAP_POSITION_WITHIN_DISTANCE + studThickness
                            : OPENING_SNAP_POSITION_WITHIN_DISTANCE;
                    if (
                        d1 < snapTestWithinDistance
                    ) // If within distance snap to given offset aligned to primary stud centerline
                    {
                        const xOffset =
                            nearestStartGridLine === gridLines.first() ? 2 : 1.5;
                        const moveToX =
                            nearestStartGridLine.center().x + studThickness * xOffset;
                        const openingW = checkedOpening.bbox().width();
                        checkedOpening = replaceDiagram(checkedOpening, this.modeler.planeBetween(
                            checkedOpening.bbox().min().setX(moveToX),
                            checkedOpening
                                .bbox()
                                .max()
                                .setX(moveToX + openingW)
                        )) as any;
                        console.log(
                            `Snapped Opening #${i} on a stud at centerline ${nearestStartGridLine.center().x} at distance ${d1}`
                        );
                        // Check if the opening still fits
                        if (checkedOpening.bbox().maxX() > width - studThickness)
                        {
                            // Make it smaller to have it fit and snap to end of wall
                            checkedOpening = replaceDiagram(checkedOpening, this.modeler.planeBetween(
                                checkedOpening.bbox().min(),
                                checkedOpening
                                    .bbox()
                                    .max()
                                    .setX(width - studThickness)
                            ));
                            curOpeningFlags.snapRight = true;
                            console.log(
                                `Opening #${i} was decreased in width to ${checkedOpening.bbox().width()} to fit the end of the wall!`
                            );
                        }
                    }
                }
                // Snapping the width of an opening to maintain grid and avoid weird positioning
                // But width of opening can not change from specified by parameters
                const nextGridLine = gridLines.find(
                    s => checkedOpening.bbox().max().x < s.center().x
                );

                if (nextGridLine)
                {
                    if (curOpeningFlags.snapRight)
                    {
                        // snapped to right of wall. Do nothing
                    }
                    else
                    {
                        // opening is too close to next primary stud to fit in king stud
                        // (but is not at same position for king stud to overlap primary one)
                        // we enlarge the opening to have king stud at position of primary stud

                        const distanceToNextStud =
                            checkedOpening.distance(nextGridLine) - 0.5 * studThickness;
                        const checkDistance =
                            gridLines.last() === nextGridLine
                                ? 2.5 * studThickness
                                : 2 * studThickness;
                        if (
                            distanceToNextStud > studThickness &&
                            distanceToNextStud < checkDistance
                        )
                        {
                            const newOpeningMax = checkedOpening
                                .bbox()
                                .max()
                                .move(distanceToNextStud - studThickness);
                            if (
                                newOpeningMax.x >
                                width - 2 * studThickness
                            ) // enlarge is limited to right side of wall
                            {
                                newOpeningMax.setX(width - 2 * studThickness);
                                curOpeningFlags.snapRight = true; // right snap mode drops frame
                                console.log(`Enlarged opening #${i} to fit to end of wall`);
                            }
                            else
                            {
                                console.log(
                                    `Enlarged opening #${i} by ${distanceToNextStud - studThickness} units to fit to grid studs!`
                                );
                            }
                            checkedOpening = replaceDiagram(checkedOpening, this.modeler.planeBetween(
                                checkedOpening.bbox().min(),
                                checkedOpening
                                    .bbox()
                                    .max()
                                    .move(distanceToNextStud - studThickness)
                            ));
                        }
                        // opening is too close to next primary stud to fit jack and king stud in
                        // enlarge opening so jack studs align to grid line of next primary stud
                        // king stud of opening is then placed off-grid
                        else if (
                            distanceToNextStud > 0 &&
                            distanceToNextStud < studThickness
                        )
                        {
                            checkedOpening = replaceDiagram(checkedOpening, this.modeler.planeBetween(
                                checkedOpening.bbox().min(),
                                checkedOpening.bbox().max().move(distanceToNextStud)
                            ));
                            console.log(
                                `Enlarged opening #${i} by ${distanceToNextStud}mm. Now end jack stud aligns to grid`
                            );
                        }
                        else
                        {
                            // when opening is overlapping with primary stud (so no space for jack stud)
                            // enlarge opening so last cripple can be fitted in and aligns with grid
                            const closeGridLine = gridLines.find(
                                l =>
                                    Math.abs(l.center().x - checkedOpening.bbox().max().x) <
                                    studThickness * 0.5
                            );
                            //closeGridLine.copy(false).move(0,0,100).color('red')
                            if (closeGridLine)
                            {
                                const dx = Math.abs(
                                    closeGridLine.center().x +
                                        studThickness * 0.5 -
                                        checkedOpening.bbox().max().x
                                );
                                checkedOpening = replaceDiagram(checkedOpening, this.modeler.planeBetween(
                                    checkedOpening.bbox().min(),
                                    checkedOpening.bbox().max().move(dx)
                                ));
                                console.log(
                                    `Enlarged opening #${i} by ${dx} units. Now last cripple aligns with grid`
                                );
                            }
                        }
                    }
                }

                // moved or widened to the studs, it can come too high under a slope: a little less high
                const fitted = checkedOpening.bbox();
                const fittedTop = maxOpeningTop(fitted.minX(), fitted.maxX());
                if (fitted.maxZ() > fittedTop)
                {
                    checkedOpening = replaceDiagram(checkedOpening, this.modeler.planeBetween(
                        [fitted.minX(), 0, fitted.minZ()], [fitted.maxX(), 0, fittedTop]
                    ));
                }

                checkedOpenings.add(checkedOpening.name('opening' + i)); // keep track of final openings

                // make opening surrounding frame
                const openingTestBuffer = checkedOpening
                    .copy()
                    .offset(studThickness - 1) // a bit smaller to avoid accuracy problems
                    .extrude(depth * 2)
                    .moveY(depth)
                    .removeFromScene(); // not part of scene

                // the header on the frame, between the king studs (or the end stud of the wall)
                const aroundOpening = openingTestBuffer.bbox();
                const openingWidth = checkedOpening.bbox().width();
                const headerStart = curOpeningFlags.snapLeft ? primaryStuds.first().bbox().maxX() : aroundOpening.minX();
                const headerEnd = curOpeningFlags.snapRight ? primaryStuds.last().bbox().minX() : aroundOpening.maxX();
                const undersideAt = (x: number) => sloped
                    ? this._wallTopPlateUnderside(top, x, studThickness)
                    : height - studThickness;
                const header = curOpeningFlags.snapTop ? null : this._wallHeader(
                    headerStart, headerEnd, aroundOpening.maxZ(),
                    Math.min(undersideAt(headerStart), undersideAt(headerEnd)),
                    openingWidth, depth, studThickness);
                const aboveOpening = header?.top ?? aroundOpening.maxZ(); // where the cripples and jack studs on top start
                // on a header: no cripple or jack stud where it leaves (almost) no room under the top plate
                const hasRoomAbove = (x0: number, x1: number) => !header
                    || Math.max(undersideAt(x0), undersideAt(x1)) - aboveOpening > studThickness / 2;

                if (!header)
                {
                    console.user(`wall(): Opening #${i} has no header: there is no room for one between the opening and the top plate. Lower the opening or make the wall higher`);
                }
                else
                {
                    openingHeaders.add(...header.plies);
                    openingFramesHorizontals.add(...header.plates);
                    if (header.insulation) { headerInsulation.add(header.insulation.name('insulationHeader' + i)); }
                    if (header.tooLight)
                    {
                        const what = `${header.plies.length}x ${studThickness}x${Math.round(header.height)}`;
                        console.user(`wall(): Opening #${i} is ${Math.round(openingWidth)} wide: its header (${what}) is too light ${header.tooLight === 'roof' ? 'to carry a roof' : 'if the wall carries a floor and a roof'}. Have it calculated`);
                    }
                }

                primaryStuds.forEach((stud, studIndex) =>
                {
                    // evaluate overlapping studs to make cripples top and bottom
                    // don't cut first or last stud
                    if (
                        studIndex !== 0 &&
                        studIndex !== primaryStuds.length - 1 &&
                        stud.overlapPerc(openingTestBuffer) > 0.02
                    ) // use overlapPerc for robustness
                    {
                        // Cripples are the parts of the stud below and above the opening's frame. Built as boxes
                        // (not by splitting the stud) so they keep a recipe: fabrication reads their cuts from it.
                        // Under a ridge the top cripple is trimmed by the roof like the stud was.
                        const studBox = stud.bbox();
                        const frameBox = openingTestBuffer.bbox();
                        // box() rather than boxBetween(): it marks the shape a Box, as the studs are
                        const cripple = (z0: number, z1: number) => this.modeler.box(
                            studBox.maxX() - studBox.minX(), studBox.maxY() - studBox.minY(), z1 - z0,
                            [(studBox.minX() + studBox.maxX()) / 2, (studBox.minY() + studBox.maxY()) / 2, (z0 + z1) / 2]);
                        if (frameBox.minZ() > studBox.minZ() + 1e-6)
                        {
                            crippleStudsBottom.add(cripple(studBox.minZ(), frameBox.minZ()).name('crippleBottom'));
                        }
                        if (aboveOpening < studBox.maxZ() - 1e-6 && hasRoomAbove(studBox.minX(), studBox.maxX()))
                        {
                            const crippleTop = cripple(aboveOpening, studBox.maxZ()).name('crippleTop');
                            if (sloped) crippleTop.intersect(wallRidgeContourSolid);
                            crippleStudsTop.add(crippleTop);
                        }
                        // the primary stud itself makes way for the opening
                        removedStuds.add(stud);
                    }
                });

                // make frame around opening
                const openingBufferBbox = openingTestBuffer.bbox();
                // snapped to the bottom, the frame reaches down to the bottom of the wall: its sides
                // then stand on the bottom plate (subtracted below), and its bottom is left out
                const frameExtraBottom = curOpeningFlags.snapBottom ? Math.max(0, openingBufferBbox.minZ()) : 0;
                let openingFrame = this.frame(
                    openingBufferBbox.width(),
                    openingBufferBbox.height() + frameExtraBottom,
                    depth,
                    studThickness,
                    'horizontal'
                ).moveTo(openingTestBuffer.center().moveZ(-frameExtraBottom / 2));

                // Don't add frame left, top and bottom or right if opening was snapped
                const includeFrameParts = [];
                for (const [flag, val] of Object.entries(curOpeningFlags))
                {
                    const FLAG_FALSE_TO_PART = {
                        snapLeft: 'frameLeft',
                        snapRight: 'frameRight',
                        snapBottom: 'frameBottom',
                        snapTop: 'frameTop'
                    };
                    if (FLAG_FALSE_TO_PART[flag] && val === false)
                    {
                        includeFrameParts.push(FLAG_FALSE_TO_PART[flag]);
                    }
                }

                // the parts left out leave the scene too, not only the frame's group
                openingFrame.filter(s => !includeFrameParts.includes(s.name())).removeFromScene();
                openingFrame = this.modeler
                    .collection(
                        openingFrame.filter(s => includeFrameParts.includes(s.name()))
                    )
                    .removeFromScene();

                const frameHorizontals = openingFrame.filter(
                    s => s.name() === 'frameTop' || s.name() === 'frameBottom'
                );
                if (header)
                {
                    // under a header the sides of the frame are its jack studs (below), in one piece
                    // up to it: the top and bottom of the frame go between them
                    const start = curOpeningFlags.snapLeft ? headerStart : headerStart + studThickness;
                    const end = curOpeningFlags.snapRight ? headerEnd : headerEnd - studThickness;
                    frameHorizontals.forEach(s =>
                    {
                        const b = s.bbox();
                        openingFramesHorizontals.add(this.modeler.box(
                            end - start, depth, b.maxZ() - b.minZ(),
                            [(start + end) / 2, 0, (b.minZ() + b.maxZ()) / 2]));
                    });
                }
                else
                {
                    openingFramesHorizontals.add(frameHorizontals);
                    // subtract plates only from this opening's vertical frames before accumulating
                    // (doing it on the whole collection would re-subtract for frames from previous openings)
                    const curVerticals = openingFrame.filter(
                        s => s.name() === 'frameLeft' || s.name() === 'frameRight'
                    );
                    openingFramesVerticals.add(curVerticals.subtract(plates));
                }

                // make king and jack studs for current opening
                const openingFrameBbox = openingFrame.bbox(); // avoid recalculating
                const leftSnapOffset = curOpeningFlags.snapLeft ? studThickness : 0;
                const rightSnapOffset = curOpeningFlags.snapRight ? studThickness : 0;

                // left and right jack studs: from the bottom plate up to the header. Without a header they
                // stop under the frame, and so they do against the end stud of the wall, which takes
                // the end of the header there itself
                const jackSides = [
                    { x: openingFrameBbox.minX() + leftSnapOffset, name: 'openingJackLeft', carries: header && !curOpeningFlags.snapLeft },
                    { x: openingFrameBbox.minX() + openingBufferBbox.width() - studThickness - rightSnapOffset, name: 'openingJackRight', carries: header && !curOpeningFlags.snapRight },
                ];
                jackSides.filter(side => side.carries || !curOpeningFlags.snapBottom).forEach(({ x, name, carries }) =>
                    openingJackStuds.add(this.modeler
                        .boxBetween(
                            [x, -depth / 2, studThickness],
                            [x + studThickness, depth / 2, carries ? aroundOpening.maxZ() : openingFrameBbox.minZ()])
                        .name(carries ? name : name + 'Bottom')));

                // top left and right jack studs, on the header
                if (!curOpeningFlags.snapTop)
                {
                    const jackTop = (x: number, name: string) => this.modeler
                        .boxBetween(
                            [x, -depth / 2, aboveOpening],
                            [x + studThickness, depth / 2, (sloped) ? studHeight : height - studThickness]
                        )
                        .name(name);
                    jackSides
                        .filter(({ x }) => hasRoomAbove(x, x + studThickness))
                        .forEach(({ x, name }) => openingJackStuds.add(jackTop(x, name + 'Top')));
                }

                // King stud left
                if (!curOpeningFlags.snapLeft)
                {
                    const openingKingStudLeft = stud
                        .copy()
                        .align(
                            this.modeler.vertex(openingFrameBbox.minX(), 0, studThickness).removeFromScene(), // a point to align to, not part of the wall
                            'bottomrightcenter',
                            'center'
                        );
                    // remove primary stud that overlaps king stud (when snapping is on this is cleanup automatically)
                    const overlappingPrimaryStud = primaryStuds.filter(
                        s => s.overlapPerc(openingKingStudLeft) > 0.02
                    );
                    if (overlappingPrimaryStud)
                    {
                        removedStuds.add(overlappingPrimaryStud);
                    }
                    openingKingStudLeft.name('openingKingStudLeft');
                    openingKingStuds.add(openingKingStudLeft);
                }
                else
                {
                    // subtract horizontals with primary left stud
                    openingFramesHorizontals.forEach(s =>
                        s.subtract(primaryStuds.first())
                    );
                }

                // King stud right
                if (!curOpeningFlags.snapRight)
                {
                    let openingKingStudRight = stud
                        .copy()
                        .align(
                            this.modeler.vertex(openingFrameBbox.maxX(), 0, studThickness).removeFromScene(), // a point to align to, not part of the wall
                            'bottomleftcenter',
                            'center'
                        );
                    const overlappingPrimaryStudRight = primaryStuds.filter(
                        s => s.overlapPerc(openingKingStudRight) > 0.02
                    );
                    if (overlappingPrimaryStudRight)
                    {
                        removedStuds.add(overlappingPrimaryStudRight);
                    }

                    openingKingStudRight.name('openingKingStudRight');
                    openingKingStuds.add(openingKingStudRight);
                }
                else
                {
                    // subtract horizontals with primary right stud
                    openingFramesHorizontals.forEach(s =>
                        s.subtract(primaryStuds.last())
                    );
                }

                openingFramesHorizontals.forEach(s => s.name('openingHorizontal')); // correct name after subtract
                openingFramesVerticals.forEach(s => s.name('openingVertical')); // correct name after subtract

                // Clean insulation around frame
                insulation = insulation.subtract(openingTestBuffer);
                if (header)
                {
                    // the header and its plates: what goes beside them is one piece (headerInsulation).
                    // A piece that is all within them goes as a whole: cut away to nothing, it would
                    // stay as it is on the brep kernel
                    const zBottom = aroundOpening.maxZ();
                    const inHeader = insulation.filter(s =>
                    {
                        const b = s.bbox();
                        return b.minX() > headerStart - 1 && b.maxX() < headerEnd + 1 && b.minZ() > zBottom - 1 && b.maxZ() < aboveOpening + 1;
                    });
                    if (inHeader.length) { inHeader.removeFromScene(); }
                    insulation.remove(inHeader);
                    insulation = insulation.subtract(this.modeler
                        .boxBetween([headerStart, -depth, zBottom], [headerEnd, depth, aboveOpening])
                        .removeFromScene());
                }
                const leftSnapOffsetInsulation = curOpeningFlags.snapLeft
                    ? studThickness
                    : 0;
                const rightSnapOffsetInsulation = curOpeningFlags.snapRight
                    ? -studThickness
                    : 0;

                // exactly where the king and jack studs stand, around the frame's outer edges: the
                // insulation then touches them, with no overlap and no gap
                insulation
                    .subtract(
                        // king/jack studs combination: left
                        this.modeler
                            .boxBetween(
                                [openingFrameBbox.minX() - studThickness, (depth / 2) * 1.1, 0], // wider than the wall (there is no insulation there anyway)
                                [
                                    openingFrameBbox.minX() + studThickness,
                                    (-depth / 2) * 1.1,
                                    topMax
                                ]
                            )
                            .moveX(leftSnapOffsetInsulation)
                            .removeFromScene()
                    )
                    .subtract(
                        // right
                        this.modeler
                            .boxBetween(
                                [openingFrameBbox.maxX() - studThickness, (depth / 2) * 1.1, 0],
                                [
                                    openingFrameBbox.maxX() + studThickness,
                                    (-depth / 2) * 1.1,
                                    topMax
                                ]
                            )
                            .moveX(rightSnapOffsetInsulation)
                            .removeFromScene()
                    );
            }
        });

        // cut off studs around openings and clean insulation
        if(sloped)
        {
            openingKingStuds.add(
                openingKingStuds.forEach((s) => s.intersect(wallRidgeContourSolid)));
            openingJackStuds.add(
                openingJackStuds.forEach((s) => s.intersect(wallRidgeContourSolid)));
            /*
            insulation.forEach((s) => {
                s.subtract(openingKingStuds);
                s.subtract(openingJackStuds);}
            );
            */
           insulation.subtract(openingKingStuds).subtract(openingJackStuds);
        }

        // a piece with nothing left of it (over a door, with a header right under the top plate) is no part
        const emptied = insulation.filter(s => (s as Mesh).volume() < 1);
        if (emptied.length) { emptied.removeFromScene(); }
        insulation.remove(emptied);
        insulation.add(headerInsulation);

        // organize and output
        removedStuds.removeFromScene();
        primaryStuds.remove(removedStuds);

        // the classes say what each part is to a drawing (see the styler): `.cut.timber`, `.cut.insulation`
        return wall
            .addGroup('diagram', wallDiagram.hide())
            .addGroup('gridlines', gridLines.color('blue').dashed().addClass('gridline'))
            .addGroup('studs', primaryStuds.color('green').addClass('timber', 'stud'))
            .addGroup('plates', plates.color('green').addClass('timber', 'plate'))
            .addGroup('cripplesTop', crippleStudsTop.color('green').addClass('timber', 'cripple'))
            .addGroup('cripplesBottom', crippleStudsBottom.color('green').addClass('timber', 'cripple'))
            .addGroup(
                'openingFramesHorizontals',
                openingFramesHorizontals.color('red').addClass('timber', 'opening-frame')
            )
            .addGroup('openingFramesVerticals', openingFramesVerticals.color('red').addClass('timber', 'opening-frame'))
            .addGroup('openingHeaders', openingHeaders.color('orange').addClass('timber', 'header'))
            .addGroup('openingKingStuds', openingKingStuds.color('brown').addClass('timber', 'king-stud'))
            .addGroup('openingJackStuds', openingJackStuds.color('brown').addClass('timber', 'jack-stud'))
            .addGroup('openingDiagrams', checkedOpenings.color('grey').hide())
            .addGroup('insulation', insulation.color('#222').addClass('insulation'));
    }

    //// 2D LAYOUTS ////

    /** Clear `make.stats`, the statistics of the last boarding(), and return them empty.
     *  boarding() starts with this itself. */
    resetStats(): MakeStats
    {
        this.stats = {
            efficiency: null,
            wastedArea: null,
            numStock: 0,
            full: this.modeler.collection(),
            cut: this.modeler.collection(),
            fitted: this.modeler.collection(),
            waste: this.modeler.collection(),
        };

        return this.stats;
    }

    /** The corner of a width x height layout that `start` names, as a point on the XY plane */
    private _alignment2DToPoint(a: Alignment2D, width: number, height: number): meshup.Point
    {
        return this.modeler.point(
            a.includes('right') ? width : 0,
            a.includes('top') ? height : 0,
            0,
        );
    }

    /** Fill in the defaults of a Layout2DOptions */
    private _checkLayoutOptions(o: Layout2DOptions): Required<Layout2DOptions>
    {
        return {
            width:       o?.width || 1000,
            height:      o?.height || 1000,
            stockWidth:  o?.stockWidth || 100,
            stockHeight: o?.stockHeight || 100,
            start:       o?.start || 'bottomleft',
            direction:   o?.direction || 'horizontal',
            grid:        o?.grid ?? null as unknown as number,
            gridOffset:  o?.gridOffset || 0,
            leftover:    o?.leftover || false,
            cutMargin:   o?.cutMargin ?? this.LAYOUT2D_BOX_DEFAULT_FITTING_MARGIN_SIZE,
            stats:       o?.stats ?? true,
        };
    }

    /** Next stock element at `cursor`, cut back where it would run past the layout edges and
     *  snapped to the grid along the main axis. Returns null when nothing fits any more. */
    private _layout2DBoxesNewBox(cursor: meshup.Point, o: Required<Layout2DOptions>, leftOverSize?: number | null): Polygon | null
    {
        const mainAxis = (o.direction === 'horizontal') ? 'x' : 'y'; // axis elements are laid along
        const secAxis  = (o.direction === 'horizontal') ? 'y' : 'x';

        const mainLimit = (o.direction === 'horizontal') ? o.width : o.height;
        const secLimit  = (o.direction === 'horizontal') ? o.height : o.width;

        const origBoxSize = { x: o.stockWidth, y: o.stockHeight };
        const boxSize = { ...origBoxSize };

        if (leftOverSize) // continue with what was left of the previous element
        {
            boxSize[mainAxis] = leftOverSize;
        }

        // cut back where the element would run past the layout in the secondary direction
        if (cursor[secAxis] + boxSize[secAxis] > secLimit)
        {
            boxSize[secAxis] = secLimit - cursor[secAxis];
        }

        // ... and in the main direction
        let boxLimitedPrim = false;
        if (cursor[mainAxis] + boxSize[mainAxis] > mainLimit)
        {
            boxSize[mainAxis] = mainLimit - cursor[mainAxis];
            boxLimitedPrim = true;
        }

        // if it still fits in the main direction, snap its end to the grid
        if (!boxLimitedPrim && o.grid)
        {
            const startGridOffset = (cursor[mainAxis] < o.gridOffset) ? o.gridOffset : 0;
            const sizeAlongGrid = Math.floor((boxSize[mainAxis] - startGridOffset) / o.grid) * o.grid + startGridOffset;

            if (sizeAlongGrid < 0)
            {
                // can't fit an element to the grid here: register the gap as waste
                this.stats.waste.add(this._layout2DRect(cursor, boxSize));
            }

            boxSize[mainAxis] = (sizeAlongGrid > 0)
                ? sizeAlongGrid
                : (cursor[mainAxis] + origBoxSize[mainAxis] > mainLimit)
                    ? mainLimit - cursor[mainAxis]
                    : Math.floor((origBoxSize[mainAxis] - startGridOffset) / o.grid) * o.grid + startGridOffset;
        }

        if (boxSize.x <= 0 || boxSize.y <= 0) { return null; } // nothing left to place

        return this._layout2DRect(cursor, boxSize);
    }

    /** A layout element: a flat rectangle on the XY plane from `cursor`, `size` big */
    private _layout2DRect(cursor: meshup.Point, size: { x: number, y: number }): Polygon
    {
        return this.modeler.planeBetween(
            [cursor.x, cursor.y, 0],
            [cursor.x + size.x, cursor.y + size.y, 0],
        );
    }

    /** Lay out stock elements over a rectangular area on the XY plane, cutting them to the
     *  layout edges and (optionally) to a grid. Shared engine behind boarding(). */
    private _layout2DBoxes(options?: Layout2DOptions): ShapeCollection
    {
        this.resetStats();

        if (!options?.width || !options?.height)
        {
            throw new Error(`make.boarding(): Please give the area to cover, like make.boarding({ width: 3000, height: 2400 })`);
        }

        const o = this._checkLayoutOptions(options);

        if ((o.direction === 'horizontal' && o.grid > o.stockWidth) ||
            (o.direction === 'vertical' && o.grid > o.stockHeight))
        {
            throw new Error(`Make::_layout2DBoxes(): Make sure the stock size (stockWidth or stockHeight, depending on direction) is bigger than the grid!`);
        }

        const createdElems = this.modeler.group(); // returned as one unit: give it a layer
        createdElems.name('boards'); // name() is a getter/setter, so keep it off the chain
        let cursor = this._alignment2DToPoint(o.start, o.width, o.height);

        const mainAxis = (o.direction === 'horizontal') ? 'x' : 'y';
        const mainLimit = (o.direction === 'horizontal') ? o.width : o.height;
        const secLimit = (o.direction === 'horizontal') ? o.height : o.width;

        let leftOverBoxSize: number | null = null; // remainder of the previous element, along the main axis

        // Hard stop: every iteration must place an element, so this can only be hit if the
        // cursor stops advancing — cheaper to bound than to prove it never happens.
        const MAX_ELEMENTS = 10000;

        for (let i = 0; i < MAX_ELEMENTS; i++)
        {
            const newBox = this._layout2DBoxesNewBox(cursor, o, leftOverBoxSize);
            if (!newBox) { break; } // nothing fits any more

            leftOverBoxSize = null;
            createdElems.add(newBox);

            const boxWidth = newBox.bbox().width();
            const boxDepth = newBox.bbox().depth();

            // full stock element, or one that had to be cut?
            if (Math.round(boxWidth) !== o.stockWidth || Math.round(boxDepth) !== o.stockHeight)
            {
                this.stats.cut.add(newBox);
            }
            else
            {
                this.stats.full.add(newBox);
            }

            // advance the cursor along the main axis
            cursor = (o.direction === 'horizontal')
                ? this.modeler.point(cursor.x + boxWidth, cursor.y, 0)
                : this.modeler.point(cursor.x, cursor.y + boxDepth, 0);

            // main direction filled up: start the next row
            if (cursor[mainAxis] >= mainLimit)
            {
                cursor = (o.direction === 'horizontal')
                    ? this.modeler.point(0, cursor.y + boxDepth, 0)
                    : this.modeler.point(cursor.x + boxWidth, 0, 0);

                leftOverBoxSize = (o.leftover)
                    ? ((o.direction === 'horizontal') ? o.stockWidth - boxWidth : o.stockHeight - boxDepth)
                    : null;
                if (leftOverBoxSize !== null && leftOverBoxSize <= 0) { leftOverBoxSize = null; }
            }

            // secondary direction filled up: done
            if ((o.direction === 'horizontal' && cursor.y >= secLimit) ||
                (o.direction === 'vertical' && cursor.x >= secLimit))
            {
                break;
            }
        }

        if (o.stats) { this._layout2DBoxesStats(o); }

        return createdElems;
    }

    /** Work out how much stock a finished layout needs, by nesting its cut elements */
    private _layout2DBoxesStats(o: Required<Layout2DOptions>): MakeStats
    {
        this.stats.numStock = this.stats.full.length;
        this.stats.efficiency = 100;

        if (this.stats.cut.length === 0) { return this.stats; }

        if (!this._binPacker)
        {
            // pack2d() is synchronous but its WASM is not (scripts get it loaded by the Runner): skip the nesting rather than throw,
            // the layout itself is already complete.
            console.warn(`Make::boarding(): the bin packer is not loaded yet, so cut elements were not nested — stats.efficiency and stats.wastedArea are left unset.`);
            this.stats.efficiency = null;
            return this.stats;
        }

        // Only for the stats: show the nesting with make.stats.fitted.addToScene()
        this.stats.fitted = this.pack2d(this.stats.cut, {
            width: o.stockWidth,
            height: o.stockHeight,
            kerf: o.cutMargin,
            rotation: false,
            maxIterations: BOARDING_STATS_ITERATIONS,
        }).tmp();

        // pack() groups its results per sheet (sheet1, sheet2, …): one sheet = one stock piece
        let sheets = 0;
        this.stats.fitted.forEachGroup(() => { sheets++; });
        this.stats.numStock += sheets;

        const stockUsedArea = this.stats.numStock * o.stockWidth * o.stockHeight;
        const cutPartsArea = this.stats.cut.reduce((sum, shape) => sum + ((shape as any).area?.() ?? 0), 0);
        const fullPartsArea = this.stats.full.reduce((sum, shape) => sum + ((shape as any).area?.() ?? 0), 0);

        this.stats.efficiency = (stockUsedArea > 0)
            ? Math.round((fullPartsArea + cutPartsArea) / stockUsedArea * 100)
            : null;
        this.stats.wastedArea = stockUsedArea - fullPartsArea - cutPartsArea;

        return this.stats;
    }

    /**
     * Board up a rectangular area on the XY plane with stock elements (boards, sheets).
     *
     * Elements are laid in sequence along `direction`, cut back at the layout edges and — when
     * a `grid` is given — snapped so their ends land on that grid (how boarding meets the studs
     * behind it). With `leftover: true` the off-cut of a row starts the next one.
     *
     * Statistics on cuts, stock count and waste land on `make.stats` afterwards. The cut
     * elements nested onto stock are at `make.stats.fitted`, out of the scene; show them with
     * `make.stats.fitted.addToScene()`.
     *
     * @param options  The area and the stock:
     *   - width, height: the area to cover, from the origin (needed)
     *   - stockWidth, stockHeight: one board or sheet (default 100 x 100)
     *   - direction: 'horizontal' (default) lays the boards along x, 'vertical' along y
     *   - start: corner to start from, 'bottomleft' (default), 'bottomright', 'topleft' or 'topright'
     *   - grid, gridOffset: snap the board ends to a grid, like the studs behind (default none)
     *   - leftover: start the next row with the off-cut of the last board (default false)
     *   - cutMargin: room between parts nested onto stock (default 5)
     *   - stats: gather `make.stats` (default true)
     * @returns A group 'boards' of flat rectangles on the XY plane; extrude them for thickness.
     *
     * @example
     * // Sheets of 1220 x 2440 over a 3 x 2.4 m wall, their joints on the studs every 610
     * sheets = make.boarding({ width: 3000, height: 2400, stockWidth: 1220, stockHeight: 2440, grid: 610, leftover: true })
     * print(make.stats.numStock, 'sheets needed')
     */
    boarding(options?: Layout2DOptions): ShapeCollection
    {
        return this._layout2DBoxes(options);
    }

    //// SPECIALS WITH STRUTS AND FRAMEWORKS ////

    /**
     * Find the 2D strut of a given width that exactly fits diagonally into a rectangular space,
     * as a flat Polygon on the XY plane (extrude it to get a solid).
     *
     * NOTE: it's easiest to see how this works by considering the special cases
     * width = spaceWidth, width = spaceHeight and angle(spaceWidth, spaceHeight) = 45 deg.
     *
     * @param width      Width of the strut.
     * @param space      [width, height] of the space it has to fit into.
     * @param withSpace  Also return the space itself as a blue outline (for debugging a fit).
     * @returns The strut as a flat Polygon, or with withSpace a group of the strut and the space.
     *
     * @example
     * // A 90 wide brace that fits diagonally into a 1000 x 600 space, made 44 thick
     * brace = make.fitRectStrut(90, [1000, 600]).extrude(44)
     */
    fitRectStrut(width: number, space: Array<number>, withSpace: boolean = false): Polygon | ShapeCollection
    {
        if (typeof width !== 'number' || !Array.isArray(space) || space.length < 2)
        {
            throw new Error(`Make::fitRectStrut(width, space): Please supply a strut width and a space as [width, height]!`);
        }

        const spaceAngle = Math.atan((space[1] - width) / (space[0] - width));
        const diagAlignHeight = Math.cos(spaceAngle) * width;
        const diagAlignWidth = Math.sin(spaceAngle) * width;

        const baseLine = this.modeler.line(
            [diagAlignWidth, 0, 0],
            [space[0], space[1] - diagAlignHeight, 0],
        );

        // Sweep the base line sideways *within* the XY plane. A straight line has no unique
        // normal, so Curve.extrude()'s own default would fall back to +Z and stand the strut
        // upright; z x direction is the in-plane perpendicular (what brep's Edge.normal() used).
        const sideways = this.modeler.vector(0, 0, 1).cross(baseLine.direction()).normalize();
        const strut = baseLine.extrude(width, sideways) as Polygon;

        if (!withSpace) { return strut; }

        return this.modeler.group( // returned as one unit: strut + its space diagram
            strut,
            this.modeler.rectBetween([0, 0, 0], [space[0], space[1], 0]).color('blue'),
        );
    }

    /**
     * Pack shapes, in 2D onto sheets or in 3D into bins, whichever the shapes need.
     *
     * Every shape votes on what it is. A curve, a polygon, an open surface or a plate (a solid at most a tenth as thick
     * as it is wide, like a board) is flat and votes 2D; any other closed solid votes 3D. The majority decides, and a tie
     * goes to 2D. When the shapes are mixed it says so in a warning, with the counts, and what becomes of the minority:
     * solids packed in 2D are laid flat and packed by their footprint, curves and polygons packed in 3D cannot be loaded and
     * are left out (plates are loaded as boxes).
     *
     * The options are those of the packer chosen: `make.pack2d()` (sheets: width, height, kerf, ...; the default sheet is
     * 2440 x 1220) or `make.pack3d()` (bins, weights, stops, ...; bins are needed). To choose yourself, call one of them.
     *
     * @param shapes  The shapes to pack.
     * @param options The options of `pack2d()` or of `pack3d()`, see there.
     * @returns The packed copies in groups per sheet or per bin, as `pack2d()` and `pack3d()` return them. The statistics
     *   are at `modeler.stats`.
     *
     * @example
     * // Boards are plates: they are nested onto sheets
     * boards = collection(box(800, 400, 18), box(800, 400, 18), box(600, 400, 18), box(564, 600, 18))
     * sheets = make.pack(boards, { width: 2440, height: 1220, kerf: 4 })
     *
     * @example
     * // Cartons are solids: they are loaded into bins
     * cartons = collection(box(400, 300, 250), box(400, 300, 250), box(600, 400, 300), box(600, 400, 300))
     * loaded = make.pack(cartons, { bins: [{ name: 'pallet', length: 1200, width: 800, height: 1800 }] })
     */
    public pack(shapes: ShapeCollection, options: Partial<PackOptions> | Pack3DOptions = {}): ShapeCollection
    {
        const all = shapes.toArray() as any[];
        const { flat, solid, dimension } = vote(all);

        if (flat.length > 0 && solid.length > 0)
        {
            const aside = dimension === '3d'
                ? `the ${flat.filter(i => !isClosedSolid(all[i])).length} curve(s) and polygon(s) cannot be loaded and are left out, plates are loaded as boxes`
                : `the ${solid.length} solid(s) are laid flat and packed by their footprint`;
            console.warn(
                `Make::pack(): the shapes are mixed: ${flat.length} flat (curves, polygons, plates) and ${solid.length} solid. ` +
                `Packing in ${dimension === '3d' ? '3D, into bins' : '2D, onto sheets'}, the choice of the majority; ${aside}. ` +
                `Call make.pack2d() or make.pack3d() to choose yourself.`
            );
        }

        if (dimension === '2d')
        {
            if ('bins' in options)
            {
                console.warn(`Make::pack(): the shapes are flat (${flat.length} curves, polygons or plates), so they are packed onto sheets and the bins are ignored. Call make.pack3d() to load plates into bins.`);
            }
            return this.pack2d(shapes, options as Partial<PackOptions>);
        }

        if (!Array.isArray((options as Pack3DOptions).bins))
        {
            throw new Error(
                `Make::pack(): ${solid.length} of the ${all.length} shapes are solids, which are loaded into bins in 3D, and no bins were given. ` +
                `Give them, like make.pack(shapes, { bins: [{ length: 1200, width: 800, height: 1800 }] }), or call make.pack2d() to nest them onto sheets as flat footprints.`
            );
        }
        // curves and polygons have no volume to load: they stay out, and the indices of the report are those of the shapes given
        const kept = all.map((_, i) => i).filter(i => isClosedSolid(all[i]));
        const result = this.pack3d(kept.length === all.length ? shapes : this.modeler.collection(...kept.map(i => all[i])), options as Pack3DOptions);
        if (kept.length !== all.length)
        {
            this.modeler.stats.unplaced = [...this.modeler.stats.unplaced.map((i: number) => kept[i]), ...all.map((_, i) => i).filter(i => !kept.includes(i))];
        }
        return result;
    }

    /**
     * Pack a collection of shapes onto rectangular sheets using guillotine bin-packing (what `make.pack()` does for flat shapes).
     *
     * Each shape is copied, laid flat on the XY plane via its OBBox principal-axis
     * alignment, and measured. The solver then assigns every copy to a sheet position
     * (optionally rotating 90°). Shapes are translated to their solution coordinates
     * and returned as a new collection.
     *
     * @param shapes  Shapes to pack — typically Meshes, Polygons or Curves.
     * @param options The sheets and the solver:
     *   - width, height: one sheet (default 2440 x 1220)
     *   - kerf: gap between the parts, like the saw blade (default 0)
     *   - rotation: allow turning parts 90° (default true). Pass a function `(shape, index) => boolean`
     *     to decide per part: a part it returns false for keeps the orientation it has when laid flat,
     *     its x along the sheet's width (for a part with grain)
     *   - seed: the solver's random choices (default 0). The same parts and seed always give the same
     *     layout, on every machine; another seed tries another layout
     *   - maxIterations: cap on the solver's rounds (default 2000)
     *   - maxStages: most cutting stages per sheet; 2 cuts strips first and then pieces out of each
     *     strip, as on a panel saw (default unlimited)
     *   - firstCut: 'horizontal' or 'vertical' fixes the direction of the first cut on every sheet:
     *     horizontal cuts run along the sheet's width and leave strips stacked along its height,
     *     vertical cuts the other way round (default: the solver chooses)
     *   - maxTime: time budget of the solver in seconds (default none). It ends the run by the clock,
     *     so the layout then depends on how fast the machine is: prefer maxIterations
     * @returns A group 'packed' of the placed copies with the sheet outlines, side by side
     *   along x. The solver's statistics are at `modeler.stats`.
     *
     * @example
     * // Nest the panels of a cabinet onto sheets, with a 4 mm saw kerf
     * panels = collection(box(800, 400, 18), box(800, 400, 18), box(600, 400, 18), box(564, 600, 18))
     * sheets = make.pack2d(panels, { width: 2440, height: 1220, kerf: 4 })
     *
     * @example
     * // Panels named 'door…' have grain along x and must not be turned; the rest may
     * panels = collection(box(700, 400, 18).name('door1'), box(700, 400, 18).name('door2'), box(560, 600, 18).name('side'))
     * sheets = make.pack2d(panels, { width: 2440, height: 1220, kerf: 4, rotation: (panel) => !panel.name().startsWith('door') })
     */
    public pack2d(shapes: ShapeCollection, options: Partial<PackOptions> = {}): ShapeCollection
    {
        const DEFAULT_PACK_OPTIONS: Required<PackOptions> = {
            width: 2440,
            height: 1220,
            kerf: 0,
            // Bound the search by iterations, not by the clock: the same parts then give the same
            // layout on every machine (maxTime ends the run by the clock, so it stays opt-in as a
            // hard cap for very large jobs). 2000 iterations take about 100 ms for a few hundred
            // parts, and on the cabinet jobs measured it is enough for the sheet count not to
            // depend on the seed; 200 was not.
            maxTime: null,
            maxIterations: _binPackerIterations,
            rotation: true,
            seed: 0,
            maxStages: null,
            firstCut: null
        };

        const opts = { ...DEFAULT_PACK_OPTIONS, ...options };

        type ItemPlacement = {
            partIndex: number;
            x: number;
            y: number;
            length: number;
            height: number;
        };

        function extractPlacements(node: CuttingNode, x: number, y: number, out: ItemPlacement[]): void
        {
            if (node.kind === 'item' && node.item !== undefined)
            {
                out.push({
                    partIndex: node.item,
                    x,
                    y,
                    length: node.length,
                    height: node.height
                });
                return;
            }
            if (node.kind === 'structure')
            {
                let cx = x,
                    cy = y;
                for (const child of node.children)
                {
                    extractPlacements(child, cx, cy, out);
                    if (node.orientation === 'V') cx += child.length;
                    else cy += child.height;
                }
            }
        }

        if (!this._binPacker)
            throw new Error(
                'Make::pack2d(): the 2D sheet packer is not loaded. Scripts get it automatically when they call pack(), pack2d() or boarding(); ' +
                'when calling the Modeler directly, await loadBinPackerModule() from the Make module first.'
            );
        const bp = this._binPacker;
        const kerf = opts.kerf;

        // Whether a shape may be turned: one answer for all, or asked per shape (parts with grain)
        const mayTurn = (s: any, index: number): boolean =>
            (typeof opts.rotation === 'function') ? Boolean(opts.rotation(s, index)) : opts.rotation;

        // Copy each shape, lay flat, record 2D footprint
        type PreparedShape = { shape: any; fw: number; fh: number; canRotate: boolean };
        const prepared: PreparedShape[] = [];

        shapes.forEach((s, index) =>
        {
            const copy: any = (s as any).copy();
            if (typeof copy.layflat === 'function') copy.layflat();
            const bb = copy.bbox?.();
            if (!bb) return;
            prepared.push({
                shape: copy,
                fw: bb.width() as number,
                fh: bb.depth() as number,
                canRotate: mayTurn(s, index)
            });
        });

        if (prepared.length === 0) return this.modeler.collection();

        // Group shapes with identical footprints so the solver can treat them as
        // interchangeable (demand > 1), giving it more freedom to find a tighter layout.
        // Parts that may be turned and parts that may not are never the same kind.
        type DimGroup = { fw: number; fh: number; canRotate: boolean; indices: number[] };
        const dimMap = new Map<string, DimGroup>();
        prepared.forEach(({ fw, fh, canRotate }, i) =>
        {
            const key = `${unitsUp(fw + kerf)}x${unitsUp(fh + kerf)}${canRotate ? '' : ' fixed'}`;
            if (!dimMap.has(key)) dimMap.set(key, { fw, fh, canRotate, indices: [] });
            dimMap.get(key)!.indices.push(i);
        });
        const groups = Array.from(dimMap.values());
        // Per-group cursor: tracks which prepared index to hand out next for each group.
        const groupCursors = groups.map(() => 0);

        const parts: Part[] = groups.map((g, gi) => ({
            length: unitsUp(g.fw + kerf),
            height: unitsUp(g.fh + kerf),
            demand: g.indices.length,
            value: 1,
            reference: gi,
            canRotate: g.canRotate
        }));

        // Every part carries one kerf, so the sheet does too: n parts then fit when the parts
        // plus the n - 1 cuts between them do, and a part as wide as the sheet still fits
        const instance: Instance = {
            name: 'pack',
            sheets: [
                {
                    length: unitsDown(opts.width + kerf),
                    height: unitsDown(opts.height + kerf),
                    cost: 1,
                    stock: null,
                    firstCut: opts.firstCut ? FIRST_CUT_DIRECTION[opts.firstCut] : null
                }
            ],
            parts
        };

        const solution = bp.solve(instance, {
            rotationAllowed: true, // every part carries its own say, see canRotate above
            maxRunTime: opts.maxTime,
            maxRRIterations: opts.maxIterations,
            seed: opts.seed,
            maxStages: opts.maxStages
        });

        const SHEET_MARGIN = 100;
        const placedIndices = new Set<number>();
        const result = this.modeler.group().name('packed'); // sheets become sub-layers below

        for (let pi = 0; pi < solution.patterns.length; pi++)
        {
            const pattern = solution.patterns[pi];
            const offsetX = pi * (opts.width + SHEET_MARGIN);
            const groupShapes: any[] = [];

            // Sheet outline: the real sheet, without the kerf the solver got
            const sheetRect = this.modeler.rect(opts.width, opts.height, [
                opts.width / 2,
                opts.height / 2,
                0
            ]);
            sheetRect.translate(offsetX, 0, 0);
            groupShapes.push(sheetRect);

            // Placed parts for this sheet
            const placements: ItemPlacement[] = [];
            extractPlacements(pattern.root, 0, 0, placements);

            const tol = Math.max(1, kerf);

            for (const pl of placements)
            {
                const gi = solution.parts[pl.partIndex].reference;
                if (gi === null || gi === undefined) continue;
                const idx = groups[gi as number].indices[groupCursors[gi as number]++];
                const { shape, fw, fh, canRotate } = prepared[idx];

                // Determine whether the solver rotated this part (length/height swapped); a part
                // that is not allowed to turn never was, however close its sides are
                const fitsNormal =
                    Math.abs(pl.length - (fw + kerf)) < tol &&
                    Math.abs(pl.height - (fh + kerf)) < tol;
                const fitsRotated =
                    Math.abs(pl.length - (fh + kerf)) < tol &&
                    Math.abs(pl.height - (fw + kerf)) < tol;
                if (canRotate && !fitsNormal && fitsRotated) shape.rotateZ(90);

                const bb = shape.bbox?.();
                if (!bb) continue;

                shape.translate(
                    pl.x - bb.minX() + offsetX,
                    pl.y - bb.minY(),
                    0
                );

                placedIndices.add(idx);
                groupShapes.push(shape);
            }

            result.addGroup(`sheet${pi + 1}`, groupShapes as any);
        }

        // Remove copies that the solver could not place (sheet too small)
        prepared.forEach(({ shape }, i) =>
        {
            if (!placedIndices.has(i)) shape.removeFromScene?.();
        });

        this.modeler.stats = { ...solution.stats };

        return result;
    }

    /**
     * Load shapes into bins (pallets, crates, trailers) so that every shape stands, and the weight limits, the weight
     * that may rest on a shape, the unloading order and the balance of the load are met.
     *
     * Each shape counts as its bounding box as modelled, z up. The plan puts a copy of it in its place, turned if it may be,
     * and returns the copies with the outline of every bin; the shapes themselves stay where they are. The same shapes,
     * options and seed always give the same plan, on every machine. Lengths are in model units, weights in kg (lb with
     * imperial units).
     *
     * A shape stands when `support` of its base rests on the floor or on other shapes and its centre is over that
     * contact. A shape may carry what `maxLoad` says, shared over the shapes under it by the area of contact. What is
     * unloaded at an earlier `stop` is never under, nor between the `door` and, what is unloaded at a later one. The
     * balance of a bin (a band for the centre of gravity, two supports with load limits) is met by moving the load
     * along the bin; what cannot be met is reported, not refused.
     *
     * @param shapes  The shapes to load: meshes, solids or anything with a bounding box.
     * @param options The bins and the rules:
     *   - bins: the kinds of bin, each `{ length, width, height, maxWeight, cost, stock, door, balance }` (only the
     *     size is needed). The plan with the lowest total cost is looked for; `stock` limits how many of a kind there are
     *   - rotation: how shapes may be turned: 'upright' (default: as modelled, also turned about the vertical), 'fixed',
     *     'free', `{ up: 'x', yaw: false }` for the axes that may point up, or a function `(shape, index) =>` any of these
     *   - weight: kg of a shape: a number for all or a function `(shape, index) => number`. Default `shape.weight()`, from
     *     its material, else 0
     *   - maxLoad: kg that may rest on a shape: a number for all or a function; 0 for fragile, null (default) for no limit
     *   - stop: at which stop a shape is unloaded, a number or a function (default 0: no order). Lower stops are unloaded
     *     first, so they end up nearer the door and on top
     *   - support: share of the base that has to rest on something, 0 to 1 (default 0.8; 1 for full support)
     *   - gap: clearance between shapes along x and y (default 0)
     *   - seed: the search's random choices (default 0); another seed tries another plan
     *   - maxIterations: steps of the search that improves the plan (default 100; 0 for the first plan found)
     *   - maxEvaluations: a limit on the work in placements tried, not on the time (default 40 million)
     * @returns A group 'loaded' with a sub-group per bin (bin1, bin2, …): the outline of the bin and the placed copies,
     *   side by side along y. The report is at `modeler.stats`: `bins` (name, items, fill, weight, centre of gravity,
     *   support loads and `balanceOk` of each), `unplaced` (the indices of the shapes that fitted no bin, were too heavy
     *   or ran out of stock), `cost`.
     *
     * @example
     * // Parts in a shipping crate of 1200 x 800 x 600: they may lie flat or stand on an edge
     * parts = collection(box(1000, 300, 18), box(1000, 300, 18), box(800, 500, 18), box(600, 120, 40), box(600, 120, 40))
     * loaded = make.pack3d(parts, { bins: [{ name: 'crate', length: 1200, width: 800, height: 600 }], rotation: 'free' })
     *
     * @example
     * // Cartons on a pallet of 1200 x 800 x 1800 that may carry 600 kg, every carton fully supported. The glass carries
     * // nothing on top of it, the other cartons 150 kg
     * cartons = collection(box(400, 300, 250).name('glass1'), box(400, 300, 250).name('glass2'), box(400, 300, 250).name('carton3'),
     *                      box(400, 300, 250).name('carton4'), box(600, 400, 300).name('carton5'), box(600, 400, 300).name('carton6'))
     * loaded = make.pack3d(cartons, {
     *     bins: [{ name: 'pallet', length: 1200, width: 800, height: 1800, maxWeight: 600, cost: 25 }],
     *     support: 1,
     *     weight: 15,
     *     maxLoad: (carton) => carton.name().startsWith('glass') ? 0 : 150,
     * })
     *
     * @example
     * // Wall elements in a trailer that opens at the rear, in two stops (the last one is loaded first and ends up deepest),
     * // the load balanced between the kingpin and the rear axles
     * walls = collection(box(2800, 250, 2600), box(2800, 250, 2600), box(2800, 250, 2600), box(3000, 250, 2500), box(3000, 250, 2500), box(3000, 250, 2500))
     * loaded = make.pack3d(walls, {
     *     bins: [{ name: 'trailer', length: 13600, width: 2450, height: 2700, maxWeight: 24000, door: '+x',
     *              balance: { cog: { x: 0.15, y: 0.05 }, axles: [{ at: 1800, maxLoad: 9000 }, { at: 11600, maxLoad: 20000 }] } }],
     *     rotation: 'free',
     *     weight: 900,
     *     stop: (wall, i) => i < 3 ? 2 : 1,
     * })
     */
    public pack3d(shapes: ShapeCollection, options: Pack3DOptions): ShapeCollection
    {
        const planner = _pack3d;
        if (!planner)
        {
            throw new Error(
                'Make::pack3d(): the 3D load planner is not loaded. Scripts get it automatically when they call pack3d() by name; ' +
                'when calling the Modeler directly, await loadPack3dModule() from the Make module first.'
            );
        }
        const modeler = this.modeler;
        const context = { mmPerUnit: MM_PER_UNIT[modeler.units()], imperial: modeler.unitSystem() === 'imperial' };
        const originals = shapes.toArray() as any[];
        if (originals.length === 0) return modeler.collection();

        const groups = groupShapes(measure(originals, options, context));
        const instance = toInstance(groups, options, context);
        const plan = planner.solve(instance, toOptions(options, context));

        // a bin that limits the weight or asks for balance has nothing to work with if no shape has a weight
        const asksForWeight = options.bins.some(bin => bin.maxWeight != null || bin.balance?.cog || bin.balance?.axles);
        if (asksForWeight && groups.every(({ item }) => !item.weight))
        {
            console.warn('Make::pack3d(): no shape has a weight, so the weight limits and the balance have nothing to work with. Give weight: kg, or a material.');
        }

        // the bins side by side along y, with a tenth of their width between them
        const widths = plan.bins.map(load => instance.bins[load.bin].dims[1] / context.mmPerUnit);
        const offsets = widths.map((_, b) => widths.slice(0, b).reduce((sum, width) => sum + width * 1.1, 0));

        const result = modeler.group().name('loaded');
        plan.bins.forEach((load, b) =>
        {
            const [length, width, height] = instance.bins[load.bin].dims.map(side => side / context.mmPerUnit);
            const outline = modeler.boxBetween([0, offsets[b], 0], [length, offsets[b] + width, height]).wireframe();
            const placed = load.placements.map(p =>
            {
                const copy = groups[p.item].members[p.copy].shape.copy();
                put(copy, p.orientation, [p.x, p.y, p.z], offsets[b], context);
                return copy;
            });
            result.addGroup(`bin${b + 1}`, [...outline.toArray(), ...placed] as any);
        });

        const unplaced = plan.unplaced.map(({ item, copy }) => groups[item].members[copy].index);
        if (unplaced.length > 0)
        {
            const names = unplaced.map(i => originals[i].name?.() || `shape ${i + 1}`);
            console.warn(`Make::pack3d(): ${unplaced.length} shape(s) could not be loaded (too big or too heavy for every bin, or the stock ran out): ${names.join(', ')}`);
        }
        const unbalanced = plan.bins.filter(load => !load.balanceOk);
        if (unbalanced.length > 0)
        {
            console.warn(`Make::pack3d(): the balance asked for is not met in ${unbalanced.length} bin(s); see modeler.stats.bins`);
        }

        modeler.stats = {
            bins: plan.bins.map(load =>
            {
                const bin = instance.bins[load.bin];
                return {
                    name: options.bins[load.bin].name ?? `bin ${load.bin + 1}`,
                    items: load.placements.length,
                    fill: load.volume / (bin.dims[0] * bin.dims[1] * bin.dims[2]),
                    weight: fromGrams(load.weight, context),
                    cog: load.cog ? load.cog.map(mm => mm / context.mmPerUnit) : null,
                    axleLoads: load.axleLoads.map(grams => fromGrams(grams, context)),
                    balanceOk: load.balanceOk,
                };
            }),
            unplaced,
            cost: plan.stats.cost,
            iterations: plan.stats.iterations,
            evaluations: plan.stats.evaluations,
        };

        return result;
    }

    //// CUTTING ////

    /** The angles to set on a miter saw for the end cut of a beam-like shape, in degrees:
     *  `miter` turns the blade around the vertical axis, `bevel` tilts it from vertical.
     *  A square cut is { miter: 0, bevel: 0 }.
     *
     *  The edge says which end and how the beam lies on the saw: it is an edge of the end
     *  cut, and the other face it bounds lies on the saw table. So the top-left edge measures
     *  the left end with the top face down on the table. The beam runs along the fence (its
     *  length axis follows its longest edges); which side is against the fence does not
     *  change the angles. A compound cut measured from another face of the same end (another
     *  edge) gives other angles: that is the same cut with the beam turned over.
     *
     *  On a mitered beam select the edge through its face, `beam.select('F||top').select('E||left')`:
     *  a slanted end reaches further left along another face, so `beam.select('E||topleft')`
     *  can pick the edge of that face instead.
     *
     *  An edge from select() knows the beam it was selected from (through its face, too).
     *  Any other edge, like a copy, is looked up in the scene: pass the beam as second
     *  argument when that finds none, or shapes that disagree about the cut.
     *
     *  @param edge  An edge of the end cut: the one it shares with the face on the table.
     *  @param beam  The beam the edge belongs to (optional, see above).
     *  @returns The miter and bevel in degrees, as `{ miter, bevel }`.
     *
     *  @example
     *  beam = box(600, 90, 40)
     *  angles = make.cutAngles(beam.select('F||bottom').select('E||left'))
     *  print(angles.miter, angles.bevel) // 0 0: a square cut
     */
    cutAngles(edge: meshup.Curve | brepTypes.Edge, beam?: meshup.Mesh | brepTypes.Solid): CutAngles
    {
        const USAGE = `Make::cutAngles(edge, beam?): Please supply a single edge of a beam's end cut, like beam.select('F||top').select('E||left')`;
        const e = edge as any;

        if (!e || e.isShapeCollection?.() || typeof e.start !== 'function' || typeof e.end !== 'function')
            throw new Error(USAGE);

        const [a, b] = [xyz(e.start()), xyz(e.end())];
        if (len(sub(b, a)) === 0)
            throw new Error(`${USAGE}. Got an edge without length.`);

        /*  select() keeps the shape an edge was selected from, up a chain (edge → face → solid).
            An edge that was not selected is looked up in the scene. */
        const rootOf = (shape: any): any => shape?._parent ? rootOf(shape._parent) : shape;
        const owner = beam ?? (e._parent ? rootOf(e._parent) : null);
        if (owner)
        {
            const measured = this._cutAnglesOn(owner, a, b);
            if ('reason' in measured) throw new Error(`Make::cutAngles(edge, beam?): ${measured.reason}`);
            return measured;
        }

        const measured = this._anyKernelModeler.all().toArray()
                            .filter(shape => onBbox(shape, a) && onBbox(shape, b))
                            .map(shape => this._cutAnglesOn(shape, a, b));
        const found = measured.filter((m): m is CutAngles => !('reason' in m));

        if (found.length === 0)
        {
            // the edge is on a shape, just not an edge of a cut: say what is wrong with it
            const onShape = measured.find(m => 'reason' in m && m.onShape) as { reason: string } | undefined;
            throw new Error(onShape
                ? `Make::cutAngles(edge, beam?): ${onShape.reason}`
                : `${USAGE}. Could not find the beam this edge is on: pass it as second argument.`);
        }

        const disagree = found.some(angles => Math.abs(angles.miter - found[0].miter) > 1e-6 || Math.abs(angles.bevel - found[0].bevel) > 1e-6);
        if (disagree)
            throw new Error(`Make::cutAngles(edge, beam?): This edge is on ${found.length} shapes that give different angles. Pass the beam as second argument.`);

        return found[0];
    }

    /** Miter saw angles for the end cut of `shape` at edge a-b, or why there are none
     *  (onShape: the edge does lie on a face of the shape) */
    private _cutAnglesOn(shape: meshup.Shape | brepTypes.AnyShape, a: Vec3, b: Vec3): CutAngles | { reason: string, onShape: boolean }
    {
        const s = shape as any;
        const shapeEdges = (typeof s.edges === 'function') ? s.edges() : null;
        if (!shapeEdges || !isSolid(s, shapeEdges))
            return { reason: 'The beam is not a closed solid.', onShape: false };

        const length = len(sub(b, a));
        const u = scale(sub(b, a), 1 / length);
        const tol = Math.max(1e-6, 1e-5 * length);
        const along = (p: Vec3) => dot(sub(p, a), u);
        const offLine = (p: Vec3) => len(sub(sub(p, a), scale(u, along(p))));

        /*  A face is on the edge when one of its own edges runs along it for some length.
            Checking segments rather than planes keeps the other triangles of a triangulated
            face out, and so do faces that only touch an end point. */
        const onEdge = (face: any): boolean =>
            face.edges().toArray().some((fe: any) =>
            {
                const [p, q] = [xyz(fe.start()), xyz(fe.end())];
                if (offLine(p) > tol || offLine(q) > tol) return false;
                const [s0, s1] = [along(p), along(q)].sort((x, y) => x - y);
                return Math.min(s1, length) - Math.max(s0, 0) > tol;
            });

        const normals = (s.faces().toArray() as Array<any>)
                            .filter(onEdge)
                            .map(face => unit(xyz(face.normal())))
                            .reduce((distinct: Array<Vec3>, n) =>
                                distinct.some(m => dot(m, n) > COS_1DEG) ? distinct : [...distinct, n], []);

        if (normals.length !== 2)
            return { reason: `The edge should be between the end cut and one side of the beam, but it borders ${normals.length} face(s).`, onShape: normals.length > 0 };

        /*  The length axis: the direction the most edge length runs in. Not the longest edge
            alone, since the diagonal of a steep miter on a short piece can beat the sides,
            and not the OBB, whose PCA axis leans when only one end is cut. */
        const axis = (shapeEdges.toArray() as Array<any>)
                        .map(se => sub(xyz(se.end()), xyz(se.start())))
                        .filter(d => len(d) > tol)
                        .reduce((groups: Array<{ dir: Vec3, length: number }>, d) =>
                        {
                            const group = groups.find(g => Math.abs(dot(g.dir, unit(d))) > COS_1DEG);
                            return group
                                ? groups.map(g => (g === group) ? { ...g, length: g.length + len(d) } : g)
                                : [...groups, { dir: unit(d), length: len(d) }];
                        }, [])
                        .sort((g, h) => h.length - g.length)[0]?.dir;

        if (!axis) return { reason: 'Could not find the length axis of the beam.', onShape: true };

        // The side on the table runs along the beam, the end cut crosses it
        const [side, end] = [...normals].sort((n, m) => Math.abs(dot(n, axis)) - Math.abs(dot(m, axis)));
        if (Math.abs(dot(side, axis)) > SIN_1DEG)
            return { reason: 'The edge is between two cut faces: select the edge the end cut shares with a side of the beam.', onShape: true };
        if (Math.abs(dot(end, axis)) < SIN_1DEG)
            return { reason: 'The edge runs along the beam: select an edge of the end cut.', onShape: true };

        /*  On the saw the beam's side lies on the table (up = its normal) with the length axis
            along the fence. The turntable turns the blade by the miter m around up, the bevel b
            then tilts it around the line where it meets the table. From a square cut (blade
            normal = axis) that gives the blade normal
                n = cos(b)cos(m) * axis + cos(b)sin(m) * across + sin(b) * up
            Signs only say left or right, so they are dropped. */
        const across = unit(cross(side, axis));
        const bevel = Math.asin(Math.min(1, Math.abs(dot(end, side))));
        const miter = Math.atan2(Math.abs(dot(end, across)), Math.abs(dot(end, axis)));

        return { miter: roundTo(miter * 180 / Math.PI, 6), bevel: roundTo(bevel * 180 / Math.PI, 6) };
    }

    //// DRAWINGS ////

    /** The plan with its elevations folded out around it, in a cross: the classic sheet of a
     *  spec or a building permit, a multiview orthographic projection (the "glass box",
     *  unfolded; an épure in stereotomy). Each elevation is turned so it shares an axis with
     *  the plan, and a feature lies on one line across both. Thin projection lines (extension
     *  lines, "lignes de rappel") join the corners of the plan to the views, and dimension lines
     *  give the overall sizes in the gaps.
     *
     *  Third angle by default: each view on the side it looks at, its top toward the plan (the
     *  front elevation below the plan). `projection: 'first'` puts each one on the opposite
     *  side, its base toward the plan (the ISO layout).
     *
     *  The drawings lie flat on z = 0, centred on `at`. They go in the scene as one group, with
     *  groups `plan`, `front`, `back`, `left`, `right` and `projectionLines`; the shapes drawn
     *  are not changed. Lines get the classes of what they are (`cut`, `visible`, `outline`,
     *  `projection`), for the styler: `styler.set('projection', { dash: [3, 2] })`.
     *
     *  On both kernels: mesh (the default) and brep.
     *
     *  @param shapes  What to draw (default: every visible solid, `all().onlyVisible().solids()`)
     *  @param options How to draw it:
     *   - cutHeight: height (z) of a horizontal section for the plan, like 1500 for a floor
     *     plan. Left out: the plan is the top view
     *   - views: the elevations around the plan (default all four: front, back, left, right)
     *   - projection: 'third' (default) or 'first' angle
     *   - gap: between the plan and each view (default a fifth of the largest side of the plan)
     *   - projectionLines: true or 'outline' (default) from the outer corners of the plan,
     *     'features' from every corner seen from that side, false for none
     *   - dims: true or 'overall' (default) for the width and depth of the plan and the height,
     *     'views' also the width and height of every view, false for none
     *   - diameters: with dims, also a line across a circle of every diameter in a view, like
     *     '4x Ø5' for the holes in a plate (default true)
     *   - steps: with dims, also where the outline of a view jumps, like the head of a bolt or
     *     the thickness of an angle (default false)
     *   - roundDecimals: decimals of the dimensions (default 1)
     *   - at: where the centre of the plan goes (default [0, 0]). Use it rather than moving the
     *     result afterwards: dimension lines do not follow a move
     *   - hiddenLines, method, featureAngle: as for elevation()
     *  @returns The drawings, as one group in the scene
     *
     *  @example
     *  house = box(4000, 5000, 3000).moveZ(1500)
     *  sheet = make.foldoutView(all(), { cutHeight: 1500, at: [0, -12000] })
     *
     *  @example
     *  // only the front and the right side, first angle, every corner projected
     *  boxBetween([0, 0, 0], [2000, 1000, 500])
     *  boxBetween([0, 0, 0], [400, 300, 1500])
     *  make.foldoutView(all(), { views: ['front', 'right'], projection: 'first', projectionLines: 'features' })
     */
    public foldoutView(shapes?: ShapeCollection, options: FoldoutViewOptions = {}): ShapeCollection
    {
        const modeler = this._anyKernelModeler as any; // only projections, lines and groups: both kernels
        const source = (shapes ?? visibleSolids(modeler)) as any;
        if (!source?.toArray?.().length)
        {
            throw new Error('Make::foldoutView(shapes, options): nothing to draw. Give the shapes, like all().onlyVisible().solids().');
        }

        const views = (options.views ?? FOLDOUT_SIDES) as Array<FoldoutSide>;
        const unknown = views.filter(v => !FOLDOUT_SIDES.includes(v));
        if (unknown.length)
        {
            throw new Error(`Make::foldoutView(): unknown view(s) ${unknown.join(', ')}. Use ${FOLDOUT_SIDES.join(', ')}.`);
        }
        const projection: FoldoutProjection = (options.projection === 'first') ? 'first' : 'third';
        const projectionOptions = Object.fromEntries(
            Object.entries({ hiddenLines: options.hiddenLines, method: options.method, featureAngle: options.featureAngle })
                .filter(([, v]) => v !== undefined));
        const at = Array.isArray(options.at)
            ? { x: options.at[0] ?? 0, y: options.at[1] ?? 0 }
            : { x: (options.at as any)?.x ?? 0, y: (options.at as any)?.y ?? 0 };

        // One world point, to line the views up with the plan: where it lands in each drawing
        const probe = source.bbox().center();

        //// THE PLAN ////

        const plan = (options.cutHeight != null)
            ? source._section([0, 0, options.cutHeight], [0, 0, 1], projectionOptions)
            : source._elevation('top', projectionOptions);
        if (!plan?.toArray().length)
        {
            throw new Error((options.cutHeight != null)
                ? `Make::foldoutView(): nothing is cut or seen below the cut at ${options.cutHeight}. Give a lower cutHeight.`
                : 'Make::foldoutView(): the plan is empty: are the shapes solids?');
        }
        // world x to the right on the sheet, as the views are lined up against it
        const planTurn = -frameAngle(plan);
        const planProbe = rotateSheetPoint(plan.toScreen(probe), planTurn);
        if (planTurn !== 0) plan.rotateZ(planTurn, [0, 0, 0]);
        classifyLines(plan);
        const planCentre = plan.bbox().center();
        const planShift = { x: at.x - planCentre.x, y: at.y - planCentre.y };
        plan.move(planShift.x, planShift.y, 0);
        const planAt = { x: planProbe.x + planShift.x, y: planProbe.y + planShift.y };
        const planBox = plan.bbox();
        const gap = options.gap ?? Math.max(planBox.width(), planBox.depth()) / 5;

        //// THE VIEWS ////

        const placed = views
            .map(side =>
            {
                const placement = foldoutPlacement(side, projection);
                const drawing = source._elevation(side, projectionOptions);
                if (!drawing?.toArray().length) return null;
                classifyLines(drawing);
                const probeAt = rotateSheetPoint(drawing.toScreen(probe), placement.rotation);
                if (placement.rotation !== 0) drawing.rotateZ(placement.rotation, [0, 0, 0]);
                const box = drawing.bbox();
                const along = planAt[placement.axis] - probeAt[placement.axis];
                const across = (placement.side < 0)
                    ? planBox.min()[placement.across] - gap - box.max()[placement.across]
                    : planBox.max()[placement.across] + gap - box.min()[placement.across];
                drawing.move(...((placement.axis === 'x') ? [along, across, 0] : [across, along, 0]) as [number, number, number]);
                return { side, placement, drawing };
            })
            .filter(Boolean) as Array<{ side: FoldoutSide, placement: FoldoutPlacement, drawing: any }>;

        //// PROJECTION LINES ////

        const size = Math.max(planBox.width(), planBox.depth(), gap);
        const tolerance = size * 1e-6;
        const planSegments = sheetSegments(plan);
        const lineMode = options.projectionLines ?? true;
        const lines = (lineMode === false) ? [] : placed.flatMap(({ placement, drawing }) =>
        {
            const vertices = planSegments.flat();
            const corners = (lineMode === 'features') ? vertices : convexHull(vertices);
            const viewSegments = sheetSegments(drawing);
            return projectableCoordinates(corners, planSegments, placement, tolerance)
                .map(c =>
                {
                    const planEdge = outermostAt(planSegments, placement.axis, c, placement.side, tolerance);
                    const viewEdge = outermostAt(viewSegments, placement.axis, c, -placement.side as -1 | 1, tolerance);
                    return (planEdge === null || viewEdge === null)
                        ? null
                        : projectionLine(c, planEdge, viewEdge, placement, gap * 0.06);
                })
                .filter(Boolean)
                .map(([a, b]: SheetSegment) => (modeler.line([a.x, a.y, 0], [b.x, b.y, 0]) as any).addClass('projection'));
        });

        //// DIMENSIONS ////

        const dimMode = options.dims ?? true;
        if (dimMode !== false)
        {
            this._foldoutDims(plan, placed, gap, dimMode === 'views', options);
        }

        //// ONE GROUP ////

        const result = modeler.group().name('foldoutView');
        result.addGroup('plan', plan);
        placed.forEach(({ side, drawing }) => result.addGroup(side, drawing));
        if (lines.length) result.addGroup('projectionLines', modeler.collection(...lines));
        return result;
    }

    /** The dimension lines of a fold-out view, each view with autoDim('view'): the width and depth
     *  of the plan in the gaps next to it, the height beside the first view, and with `perView` the
     *  width and height of every view. */
    private _foldoutDims(
        plan: any,
        placed: Array<{ side: FoldoutSide, placement: FoldoutPlacement, drawing: any }>,
        gap: number,
        perView: boolean,
        { diameters, steps, roundDecimals }: FoldoutViewOptions,
    ): void
    {
        const annotator = this.archiyou.annotator;
        if (!annotator) return;

        // the side of a drawing toward the sheet's -1 or 1 along an axis
        const sideAt = (axis: 'x' | 'y', direction: -1 | 1): ViewSide =>
            (axis === 'x')
                ? ((direction < 0) ? 'left' : 'right')
                : ((direction < 0) ? 'bottom' : 'top');
        // of the plan: in the gap of a view (the front one first)
        const gapOf = (prefer: Array<FoldoutSide>, across: 'x' | 'y') =>
            sideAt(across, prefer.map(side => placed.find(p => p.side === side)).find(Boolean)?.placement.side ?? -1);
        // of a view: its height on the low side along the axis it shares with the plan, its width away from the plan
        const heightSide = ({ axis }: FoldoutPlacement) => sideAt(axis, -1);
        const widthSide = ({ across, side }: FoldoutPlacement) => sideAt(across, side);

        const views: Array<{ drawing: any, sides: Array<ViewSide>, axes: { x: string, y: string } }> = [
            {
                drawing: plan,
                sides: [gapOf(['front', 'back'], 'y'), gapOf(['left', 'right'], 'x')],
                axes: { x: 'x', y: 'y' },
            },
            ...placed.map(({ placement, drawing }, i) => ({
                drawing,
                sides: perView
                    ? [heightSide(placement), widthSide(placement)]
                    : (i === 0) ? [heightSide(placement)] : [],
                axes: (placement.axis === 'x') ? { x: 'x', y: 'z' } : { x: 'z', y: 'y' },
            })),
        ];

        // a size along an axis of the model that one view gives is not a step of the next one
        views.reduce((given: Record<string, Array<number>>, { drawing, sides, axes }) =>
        {
            const dims = annotator.autoDimView(drawing, {
                sides,
                offset: gap * 0.4,
                diameters: diameters ?? true,
                steps: steps ?? false,
                roundDecimals: roundDecimals ?? 1,
                given: { x: given[axes.x] ?? [], y: given[axes.y] ?? [] },
            });
            return dims
                .filter(dim => !dim.prefix) // not the diameters
                .reduce((all, dim) =>
                {
                    const { x, y } = dim.targetDir();
                    const axis = (Math.abs(x) > Math.abs(y)) ? axes.x : axes.y;
                    return { ...all, [axis]: [...(all[axis] ?? []), Math.hypot(x, y)] };
                }, given);
        }, {});
    }

    //// DATA GATHERING /////

    //// FASTENINGS ////

    /**
     *  Screws between two sets of parts. Wherever a part of `from` lies against a part of `into`,
     *  screws go through the part of `from` into the part of `into`, laid out by a pattern. Each
     *  screw is drawn as a circle on the face it goes in at (the work face) and a line along its
     *  full length, so you can see how long it is and check where its tip ends up.
     *
     *  Parts are found touching by their bounding boxes, so this is for parts square to the axes,
     *  like framing and boards. `products.collect()` counts the screws by their product.
     *
     *  @param from     The parts the screws go through first (their heads are on these).
     *  @param into     The parts the screws go into.
     *  @param options  - product: the product id of the screw, like 'screw-stainless-6x100'; its
     *                    diameter and length are read from it ('…6x100') unless given
     *                  - diameter, length: in mm
     *                  - pattern: 'row' (default): `pitch` apart along each contact;
     *                    'end': `count` screws on each contact, like two into the end of a stud
     *                  - pitch: distance in a row, default 150 mm
     *                  - count: screws per contact for 'end', default 2
     *                  - edge: distance from the ends of a contact, default 3 × the diameter (at least 10 mm)
     *                  - component: the component they belong to ('timber_frame_wall')
     *                  - per: what they grow with when the component is scaled: 'length' for screws
     *                    into each stud, 'element' (default: the component's unit)
     *                  - show: false hides the screws (a model with many is hard to read); they are
     *                    still counted in make.parts(). Default true
     *  @returns A group 'fastening' with the circles and lines. `.screws` lists each screw: its head,
     *           tip, direction, and how far it goes into the second part (`penetration`).
     *
     *  @example
     *  // Two screws through each plate into the end of every stud, and a board screwed to the studs
     *  wall = make.wall(3000, 2700, 235, 38, 600)
     *  make.fasten(wall.plates, wall.studs, { product: 'screw-stainless-6x100', pattern: 'end', count: 2 })
     *  board = box(3000, 16, 2700).move(1500, -125.5, 1350)
     *  make.fasten(board, wall.studs, { product: 'screw-stainless-4.5x50', pitch: 150 })
     */
    fasten(from: any, into: any, options: FastenOptions = {}): ShapeCollection
    {
        const modeler = this._anyKernelModeler;
        const mm = MM_PER_UNIT[modeler.units()] ?? 1;
        const size = screwSize(options.product);
        const diameter = (options.diameter ?? size.diameter);
        const length = (options.length ?? size.length);
        if (!(diameter! > 0) || !(length! > 0))
        {
            throw new Error(`Make.fasten(): needs the size of the screw: a product id like 'screw-stainless-6x100', or { diameter, length } in mm`);
        }
        const d = diameter! / mm, l = length! / mm;
        const settings = {
            diameter: d,
            length: l,
            pattern: options.pattern ?? 'row',
            pitch: (options.pitch ?? 150) / mm,
            count: Math.max(1, Math.round(options.count ?? 2)),
            edge: (options.edge ?? Math.max(10, 3 * diameter!)) / mm,
        } as const;

        // the solids in what was given: a shape, a collection (also nested, like a wall's groups) or an array
        const solids = (shapes: any): any[] =>
            shapes == null ? []
            : Array.isArray(shapes) ? shapes.flatMap(solids)
            : shapes.isShapeCollection?.() ? shapes.toArray().flatMap(solids)
            : (Number(shapes.volume?.()) > 0 ? [shapes] : []);
        const boxOf = (shape: any): Box3 =>
        {
            const b = shape.bbox();
            return { min: [b.minX(), b.minY(), b.minZ()], max: [b.maxX(), b.maxY(), b.maxZ()] };
        };
        const a = solids(from), b = solids(into);
        const screws = layOut(a.map(boxOf), b.map(boxOf), settings);
        if (screws.length === 0)
        {
            console.warn(`Make.fasten(): no part of \`from\` lies against a part of \`into\`: no screws`);
        }

        // the drawing: a circle of the head (twice the diameter) on the work face, a line to the tip
        const data = { product: options.product ?? null, diameter: diameter!, length: length!, component: options.component ?? this.component() ?? null, label: options.label ?? null, per: options.per ?? null, shown: options.show !== false };
        const curves = screws.flatMap(screw =>
        {
            const axis = screw.direction.findIndex(v => v !== 0);
            const [u, v] = [0, 1, 2].filter(i => i !== axis);
            const ring = Array.from({ length: 17 }, (_, k) =>
            {
                const t = (k % 16) / 16 * 2 * Math.PI;
                const p = [...screw.head] as FastenVec3;
                p[u!] += d * Math.cos(t);
                p[v!] += d * Math.sin(t);
                return p;
            });
            const head = (modeler.polyline(ring) as any);
            const shank = (modeler.line(screw.head, screw.tip) as any);
            head._fastening = { ...data, head: true };
            shank._fastening = { ...data, head: false };
            return [head, shank];
        });

        // what can be seen from the geometry: a tip that comes out, or one that barely goes in
        const out = screws.filter(s => s.penetration > s.into + 1e-6).length;
        const short = screws.filter(s => s.penetration < 4 * d).length;
        if (out) { console.warn(`Make.fasten(): ${out} of ${screws.length} screws (${length} mm) come out of the far side of the part they go into`); }
        if (short) { console.warn(`Make.fasten(): ${short} of ${screws.length} screws (${length} mm) go less than 4 × their diameter into the second part`); }

        const group = modeler.group('fastening', ...curves).color('#b03a2e') as ShapeCollection;
        // not drawn, still counted: the parts count hidden screws that were never shown (see collect.ts)
        if (options.show === false) { group.hide(); }
        (group as any).screws = screws;
        return group;
    }

    //// PANELS ////

    /**
     *  A frame of beams in every flat face of a mesh, cut so that the frames close against each
     *  other: the panels of a geodesic dome, a folded roof, a faceted wall. The mesh can be any Shape
     *  or collection with flat faces of three corners and up, also with inward corners and holes.
     *
     *  Each beam is cut on two axes: along its length at half the angle with the next panel (the
     *  bevel), and at both ends by a mitre with a tilted blade. All of these come back as numbers, with
     *  the square sizes to set them out with.
     *
     *  The faces look outward and the beams are on the inside of them. Curved and bent faces are
     *  refused: divide those in triangles first.
     *
     *  Boards go on the outside of the frames, on the inside or on both, as `{ boards }` says.
     *
     *  @param mesh     The shape, or its topology: then faces can be left out by a tag.
     *  @param options  - width: thickness of the beams, of the timber they are sawn from
     *                  - depth: of the beams, square to the panel; or instead
     *                    stock: the height of the timber, and the beams get as deep as fits in it
     *                  - gap: between two panels, default 0
     *                  - corner: 'mitre' (default) or 'butt': one beam runs through at each corner
     *                  - boundary: 'flat' (default): open sides that lie in one plane together, like the
     *                    foot of a dome, are cut along it. 'square': square to the panel
     *                  - boards: thickness of a board on the outside; or `{ outside, inside, edges }` with
     *                    edges 'bevel' (default, they close at the angle of the joint) or 'square'; or a
     *                    function of the face that gives one of these. With `sheet: [2500, 1250]` larger
     *                    boards are divided, and every seam gets a stud
     *                  - skip: faces without a panel, a function or the name of a tag
     *                  - flip: beams on the other side of the faces
     *                  - flatness: how far a face may be from flat, default 0.5 mm
     *                  - same: beams that differ less are one sort, default 0.5 mm
     *  @returns A group 'panels' with the group `beams`, `boards` when there are any, and `studs` when they have a sheet. Besides the shapes it has
     *           `.panels`, with the face, beams, studs and boards of each and its sort (A, B, ...); `.cutlist` and
     *           `.boardlist`, a row for every sort of beam and board, for calc.table(); `.depth`; and
     *           `.issues`, where beams do not fit. Parts are called after their panel and their sort:
     *           'panel3_beam2', 'panel3_studS1', 'panel3_outside_B1', with an 'm' when it is the mirror image.
     *
     *  @example
     *  // Four slanted sides and a flat top, open below
     *  side = polyline([-1500, -1500, 0], [1500, -1500, 0], [700, -700, 900], [-700, -700, 900]).close().tmp().toFace().tmp()
     *  shape = collection([0, 90, 180, 270].map(turn => side.copy().rotateZ(turn, [0, 0, 0])), plane(1400, 1400).tmp().move(0, 0, 900))
     *  frames = make.panelize(shape, { width: 38, stock: 89, gap: 2, boards: 12 })
     *  calc.table('cutlist', frames.cutlist)
     *  calc.table('boards', frames.boardlist)
     */
    panelize(mesh: any, options: PanelizeOptions): ShapeCollection & { panels: Array<Panel>, cutlist: Array<Record<string, string | number>>, boardlist: Array<Record<string, string | number>>, depth: number, issues: Array<PanelizeIssue> }
    {
        const USAGE = `Make.panelize(mesh, { width, depth }): `;
        const { width, depth, stock, gap, corner, boundary } = options ?? {};
        const positive = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0;
        if (!positive(width) || !(positive(depth) || (depth === undefined && positive(stock)))) { throw new Error(`${USAGE}needs the width of the beams and their depth, or the height of the timber they are sawn from as { stock }`); }
        if (gap !== undefined && !(positive(gap) || gap === 0)) { throw new Error(`${USAGE}gap has to be 0 or more`); }
        if (corner !== undefined && !['mitre', 'butt'].includes(corner)) { throw new Error(`${USAGE}corner is 'mitre' or 'butt'`); }
        if (boundary !== undefined && !['flat', 'square'].includes(boundary)) { throw new Error(`${USAGE}boundary is 'flat' or 'square'`); }

        const modeler = this._anyKernelModeler as any;
        const shapes = Array.isArray(mesh) ? modeler.collection(mesh) : mesh;
        const topology: Topology | undefined = shapes instanceof Topology ? shapes : shapes?.topology?.();
        if (!topology) { throw new Error(`${USAGE}needs a Shape, a collection or a topology`); }

        const mm = MM_PER_UNIT[modeler.units() as keyof typeof MM_PER_UNIT] ?? 1;
        const { panels, issues, depth: deep } = panelize(topology, options, mm);
        issues.forEach(issue => console.warn(`Make.panelize(): ${issue.message}`));

        const solid = (faces: Array<Array<[number, number, number]>>): any => topology._shape(kernel => kernel.solid(faces));
        const beams = panels.flatMap((panel, p) => panel.beams.map((beam: PanelBeam) =>
            beam.shape = solid(beam.faces).name(`panel${p + 1}_beam${beam.type}${beam.mirrored ? 'm' : ''}`)));
        const studs = panels.flatMap((panel, p) => panel.studs.map((stud: PanelBeam) =>
            stud.shape = solid(stud.faces).name(`panel${p + 1}_stud${stud.type}${stud.mirrored ? 'm' : ''}`)));
        const boards = panels.flatMap((panel, p) => panel.boards.map(board =>
            board.shape = board.holes.reduce((whole, hole) => whole.subtract(solid(hole)), solid(board.faces)).name(`panel${p + 1}_${board.side}_${board.type}${board.mirrored ? 'm' : ''}`)));

        const group = modeler.group('panels') as any;
        group.addGroup('beams', modeler.collection(beams));
        if (panels.some(panel => panel.sheet)) { group.addGroup('studs', modeler.collection(studs)); }
        if (boards.length) { group.addGroup('boards', modeler.collection(boards)); }
        return Object.assign(group, { panels, cutlist: cutList(panels, mm), boardlist: boardList(panels, mm), depth: deep, issues });
    }

    /** Gone with the offer template (2026-12): an offer is a pipeline over the parts of a model. */
    offer(..._args: Array<any>): never
    {
        throw new Error('make.offer() is gone: an offer is a pipeline over the parts, priced: '
            + "make.parts(...).by('group').offer(make.pricing()) (see plans/PARTS.md)");
    }

    /** The make databases this Make read, by the version of their content: parsed once each. */
    private _dbs = new Map<string, MakeDb>();

    /**
     *  The make database: a snapshot of the product sheet (materials, products, operations,
     *  components, settings) with a version, so every number says where it came from. The run is
     *  handed it as content (kind 'make-db'): the server keeps the snapshots, a sync makes them
     *  from the sheet (see make/db/snapshot.ts). Without a version, the latest it was given.
     *
     *      db = make.db()
     *      db.version                       // '2026-11-24.1'
     *      db.setting('settings.rate_labor')
     *      make.db('2026-11-24.1')          // pinned: the same numbers every time
     *
     *  When the run was not given it, the run stops and asks for it (result.needs); the app
     *  fetches it and runs again, as for a Google Sheet.
     */
    db(version: string = 'latest'): MakeDb
    {
        const content = (this.archiyou?.runner as any)?.getActiveExecRequest?.()?.content as Record<string, any> | undefined;
        // a pinned version may also have come as 'latest' (a product read back names the version it was found in)
        const item = content?.[contentKey('make-db', version)]
            ?? (version === 'latest' ? undefined : Object.values(content ?? {}).find((c: any) => c?.kind === 'make-db' && c.version === version));
        if (!item)
        {
            throw new ContentNeededError(
                `make.db(): the make database${version === 'latest' ? '' : ` ${version}`} was not given to this run. `
                + 'The editor and the server fetch it before a run; from the CLI pass it with --makedb <file.json>.',
                { content: [{ kind: 'make-db', id: version, reason: 'make.db' }] });
        }
        const key = `${version}|${item.version}`;
        if (!this._dbs.has(key)) { this._dbs.set(key, MakeDb.fromBytes(item.bytes)); }
        const db = this._dbs.get(key)!;
        if (version !== 'latest' && db.version !== version)
        {
            throw new Error(`make.db('${version}'): was given ${db.version} instead`);
        }
        return db;
    }

    //// PRODUCTS ON SHAPES ////

    private _catalogs = new Map<string, Catalog>();
    private _strict = false;
    private _issues: Array<MakeIssue> = [];
    private _extras: MakeExtras = { shapes: 0, adds: [], issues: this._issues };

    /** The products of the make database, found by name: see make/catalog/Catalog.ts */
    catalog(version: string = 'latest'): Catalog
    {
        const db = this.db(version);
        if (!this._catalogs.has(db.version)) { this._catalogs.set(db.version, new Catalog(db)); }
        return this._catalogs.get(db.version)!;
    }

    /** Gone with the make database's components tab (2026-12): a component is a component script. */
    components(..._args: Array<any>): never
    {
        throw new Error("make.components() is gone with the make database's components tab: a component is a script that "
            + "publishes its parts per preset; read them with $component('@author/name').preset('...').parts()");
    }

    /**
     *  Stop the run at the first problem from here on, instead of listing it in check(): a name
     *  that is no product, a name read as another, a size that fits no product, two products
     *  that fit equally well. For what is published or priced for a client. `make.strict(false)`
     *  turns it off.
     */
    strict(on: boolean = true): this
    {
        this._strict = on;
        return this;
    }

    /**
     *  What went wrong or was guessed while giving shapes their products, in the order it
     *  happened: each with the shape's name, what was asked and what was done about it.
     *
     *      make.check()   // [{ level: 'warning', where: "stud3.product('stdu')", name: 'stdu', message: "'stdu' read as 'stud'" }]
     */
    check(): Array<MakeIssue>
    {
        return [...this._issues];
    }

    /** Gone (2026-12): make.parts() has the parts, and what they weigh, cost and take to make. */
    estimate(..._args: Array<any>): never
    {
        throw new Error('make.estimate() is gone: make.parts() has the parts, with products(), operations(), weight(), hours(), '
            + 'prices(), cost(), cuts() and order(); see make/parts/PartManager.ts');
    }

    /**
     *  The parts of shapes, and of other parts: a table of what they are made of, with views of
     *  their materials, products and the work they take, and what they weigh. See
     *  make/parts/PartManager.ts.
     *
     *      house = make.parts()                          // every shape of the scene, and what was added
     *      walls = make.parts(southWall, northWall)      // parts of parts, in the groups of their names
     *      kitchen = make.parts([{ product: 'worktop', pcs: 1 }, { operation: 'install_furniture', pcs: 1 }])   // parts as rows
     *      house.products(); house.operations(); house.weight(); house.by('group').materials()
     *
     *  Problems (a shape without a product, an id that is no product) go to make.check() as well,
     *  and stop the run when make.strict().
     *
     *  @param sources - shapes, collections, scene nodes or part managers; default every shape of the scene
     */
    parts(...sources: Array<any>): PartManager
    {
        const options: PartsOptions = (sources.length >= 1 && isOptions(sources[sources.length - 1])) ? sources.pop() : {};
        const ctx = this._partsContext();
        // parts given as rows: make.parts([{ product: 'worktop', pcs: 1 }, { operation: 'install_furniture', pcs: 1 }])
        const isEntries = (s: any) => Array.isArray(s) && s.length > 0 && s.every(isPartEntry);
        const entries = sources.filter(isEntries).map(list => PartManager.fromEntries(ctx, list, options));
        const managers = [...sources.filter(isPartManager), ...entries];
        const shapes = sources.filter(s => s != null && !isPartManager(s) && !isEntries(s));
        if (sources.length === 1 && entries.length === 1) { return entries[0]!; }
        if (!managers.length)
        {
            return PartManager.fromShapes(ctx, shapes.length ? shapes : [this.modeler.all()], this._extras, options);
        }
        const own = shapes.length ? [PartManager.fromShapes(ctx, shapes, this._extras, options)] : [];
        return PartManager.combine(ctx, [...own, ...managers], options);
    }

    /**
     *  Parts that are one of several alternatives, each by its label: a foundation on ground
     *  screws or a concrete slab. The chosen one (default the first) is what they are: in every
     *  view, cost() and the price. In an offer by group their line becomes a choice of all of
     *  them, with what each costs more or less, picked on its page.
     *
     *      foundation = make.alternatives({
     *          'Ground screws': $component('ur_floor_foundation').parts().scaleToArea(footprint),
     *          'Concrete slab': make.parts([{ product: 'concrete-c20', volume: footprint * 0.2 }, { product: 'xps-150', area: footprint }]),
     *      })
     *      house = make.parts(foundation, walls, roof)
     *      house.by('group').offer()             // the line 'Foundation': Ground screws / Concrete slab
     *      foundation.choose('Concrete slab')    // from here on the slab
     *
     *  @param alternatives - parts by label: part managers (make.parts(), $component().parts()) or rows
     *  @param options.chosen - the label of the one they are (default the first)
     */
    alternatives(alternatives: Record<string, any>, options: { chosen?: string } = {}): PartManager
    {
        if (!alternatives || typeof alternatives !== 'object' || Array.isArray(alternatives) || Object.keys(alternatives).length < 2)
        {
            throw new Error(`make.alternatives(): give two or more alternatives by label, like { 'Ground screws': make.parts(...), 'Concrete slab': make.parts([...]) }`);
        }
        const unknown = Object.keys(options ?? {}).filter(k => k !== 'chosen');
        if (unknown.length) { throw new Error(`make.alternatives(): '${unknown[0]}' is no option. There is: chosen`); }
        const entries = Object.entries(alternatives).map(([label, parts]): [string, PartManager] =>
        {
            if (isPartManager(parts)) { return [label, parts]; }
            if (Array.isArray(parts) && parts.length > 0 && parts.every(isPartEntry)) { return [label, this.parts(parts)]; }
            throw new Error(`make.alternatives(): '${label}' is no parts. Give make.parts(...), $component(...).parts() or rows like [{ product: 'concrete-c20', volume: 2 }]`);
        });
        const chosen = options.chosen === undefined ? 0 : entries.findIndex(([label]) => label === options.chosen);
        if (chosen < 0) { throw new Error(`make.alternatives(): no alternative '${options.chosen}' to choose. There are: ${entries.map(([label]) => label).join(', ')}`); }
        return PartManager.fromAlternatives(this._partsContext(), entries, chosen);
    }

    /** What parts are reckoned with: the run's make database, modules, pricing, problems and the
     *  words it shows */
    private _partsContext()
    {
        const db = this.db();
        this._materialsFrom(db);
        return {
            tables: MakeTables.of(db),
            modules: () => this.archiyou,
            issue: (issue: MakeIssue) => this._issue({ ...issue }),
            pricing: () => this.pricing(),
            translator: () => this.translator(),
        };
    }

    /** What make shows, in the user's language: the run's translator (the locale is the user's,
     *  see i18n/output.ts) with the words of the make database's tab `translation`. Outside a
     *  run, or without a locale, everything as written. */
    translator(): OutputTranslator
    {
        const translator = this.archiyou?.translator ?? OutputTranslator.none();
        if (!translator.language()) { return translator; }
        let rows: Array<Record<string, unknown>> | null = null;
        try { rows = this.db().tables().includes('translation') ? this.db().table('translation') : null; }
        catch { rows = null; } // no make database in this run: make's words stay English
        return translator.useMakeDb(rows);
    }

    /** A component's parts from what it published (see $component(...).parts()); `note` is said
     *  in make.check() (they were made by running it) */
    componentParts(data: ComponentData, source: 'published' | 'run', note?: string): PartManager
    {
        if (note) { this._issue({ level: 'warning', where: '$component().parts()', name: data.component ?? '', message: note }); }
        return PartManager.fromComponent(this._partsContext(), data, source);
    }

    /** What make.settings() was given in this run, in order */
    private _settings: Array<SettingsInput> = [];

    /**
     *  What prices are reckoned with besides the products and the work: the hourly rate, the
     *  labour factor, margins, surcharges, VAT and waste. The defaults are the make database's
     *  (for its locality); a run sets its own, which hold for every price it asks after.
     *
     *  | setting | default (NL) | |
     *  |---|---|---|
     *  | currency | 'EUR' | all prices are in it |
     *  | locality | 'NL' | where the defaults hold |
     *  | rate | 40 | what an hour of work costs, excl. VAT |
     *  | labor_factor | 1.5 | paid hours per hour of an operation's norm time (fetching, setting up, checking) |
     *  | margins | { material: 10, labor: 10, general: 0 } | % on material, on labour, and on both |
     *  | surcharges | { overhead: 5, profit: 8, project: 2, risk: 3, site: 2 } | each % of the subtotal, added up |
     *  | vat | 21 | % on the total |
     *  | waste | { beam: 0.1, board: 0.1, ... } | material waste per form, as a fraction |
     *
     *      make.settings()                                      // what holds now
     *      make.settings({ rate: 45, margins: { labor: 15 } })  // this run's own; the rest stays
     *
     *  A builder's own (their rate, speed, prices) are laid over these per pricing:
     *  make.pricing($records('archiyou/builders/vera')).
     *  @returns the settings that hold now
     */
    settings(input?: SettingsInput): MakeSettings
    {
        if (input !== undefined)
        {
            if (input && typeof input === 'object' && 'locale' in input)
            {
                throw new Error(`make.settings(): the locale is not the script's but the user's (the configurator visitor's language, the editor user's). `
                    + `make shows its words and numbers in it by itself${this.translator().language() ? ` (this run: '${this.translator().language()}')` : ''}.`);
            }
            // checked now, so a wrong key stops at the call that has it
            const { settings, sources } = settingsOfDb(this.db());
            applySettings(settings, sources, input, 'settings', 'make.settings()');
            this._settings.push(input);
        }
        return this.pricing().settings();
    }

    /**
     *  How parts are priced: the make database's prices and norm times with make.settings(), and
     *  over them the layers given, in order (the last one wins). A layer is a builder's published
     *  prices, a record of $records(), or an object of your own. See make/pricing/Pricing.ts.
     *
     *      make.pricing()                                      // the make database's
     *      make.pricing($records('archiyou/builders/vera'))    // with Vera's rate, speed and prices over it
     *      make.pricing({ label: 'what if', settings: { rate: 52 }, phases: { assembly: 1.2 }, operations: { install_wall: { time: 1800 } } })
     *      house.by('group').offer(make.pricing($records('archiyou/builders/vera')))
     *
     *  An object has `settings` (as make.settings() takes them), `phases` (time against the norm
     *  per phase, a factor), `operations` and `products` (by id, the columns it changes) and a
     *  `label` (the source its numbers show). A record holds them as its tables of these names;
     *  what the make database no longer has in it is left out with a warning (make.check()).
     *
     *  @param layers - records of $records() (a row, or the Table of one), or objects
     */
    pricing(...layers: Array<PricingLayer>): Pricing
    {
        const db = this.db();
        const base = settingsOfDb(db);
        const own = this._settings.reduce((acc, input) => applySettings(acc.settings, acc.sources, input, 'settings', 'make.settings()'), base);
        // a record is read as often as it is priced with: what it says is said once
        const warn = (message: string) => this._issues.some(i => i.message === message) ? undefined : this._issue({ level: 'warning', where: 'make.pricing()', name: '', message });
        return layers.reduce((pricing, layer) => pricing._with(layer, warn), new Pricing(MakeTables.of(db), own.settings, own.sources));
    }

    /**
     *  What this run publishes as a component: its parts, the element they make (its measures in
     *  m, m2, m3) and what it is (its id, unit, preset and the preset's label). The server keeps it
     *  per preset of a published component script; $component(...).parts() reads it back. See
     *  make/parts/component.ts.
     */
    componentData(): ComponentData
    {
        const scope: any = (this._modules as any)?.runner?.getActiveScope?.();
        const params = scope?._paramManager;
        const preset: string | null = params?.activePreset?.() ?? null;
        const options = (preset ? params.presetOptions(preset) : {}) ?? {};
        const parts = this.parts();
        const shapes = parts.rows().map(row => row.shape).filter(Boolean);
        const tryNumber = (fn: () => number): number | null => { try { const v = fn(); return Number.isFinite(v) ? v : null; } catch { return null; } };
        const cost = parts.cost();
        const declared = params?.getDefinedPresets?.() ?? {};
        // the side of the element each part's length runs along: what its length grows with
        const along = alongOf(shapes);
        const data = parts.toJSON();
        const rows = parts.rows();
        data.rows = data.rows.map((row, i) => (rows[i]?.shape ? { ...row, along: along(rows[i]!.shape) } : row));
        return {
            format: 1,
            component: this.component(),
            preset,
            label: String(options.label ?? ''),
            variantOf: String(options.variantOf ?? ''),
            unit: this._componentUnit ?? 'pcs',
            measures: referenceMeasures(shapes, this._componentSize ?? undefined),
            makeDb: this.db().version,
            parts: data,
            summary: {
                weight: parts.weight(), volume: parts.volume(), hours: parts.hours(), rc: tryNumber(() => parts.rc()), gwp: tryNumber(() => parts.gwp()),
                subtotal: cost.subtotal, total: cost.total, currency: cost.currency,
            },
            presets: Object.fromEntries(Object.keys(declared).map(name => [name, { values: params.presetValues(name) ?? {}, options: { ...params.presetOptions(name) } }])),
        };
    }

    /** Say a problem: kept and logged, so the model still runs (a shape that could not be given
     *  a product has none, and check() lists it); when strict, it stops the run */
    private _issue(issue: MakeIssue): void
    {
        // a Dutch name that was renamed is said once, however often it is used
        if (issue.message.includes(RENAMED_SINCE) && this._issues.some(i => i.message === issue.message)) { return; }
        if (this._strict)
        {
            throw new Error(`${issue.where}: ${issue.message}`);
        }
        this._issues.push(issue);
        console.warn(`${issue.where}: ${issue.message}`);
    }

    /**
     *  Give shapes a product of the make database by name (shape.product()): each solid the
     *  product its size fits among those the name can mean. The shape takes the product's
     *  material. See Catalog for how a name is found. With `asOne` the solids are one product
     *  together: the largest carries it, with the size of the whole, the others are part of it.
     *  @returns the resolutions, one per part (shapes of the same size are one part)
     */
    productFor(shapes: any, name: string | Array<string>, options: ProductForOptions = {}): Array<Resolution>
    {
        // several names: per part the first that gives it a product without an error
        // (['SLS', 'SLS-FINGERJOINTED']: finger-jointed only where longer than SLS comes)
        const names = (Array.isArray(name) ? name : [name]).map(String);
        const said = Array.isArray(name) ? `[${names.map(n => `'${n}'`).join(', ')}]` : `'${name}'`;
        const one = options.asOne ? measureAsOne(asArray(shapes)) : null;
        const parts = one ? [{ measure: one.measure, shapes: [one.main] }]
            : collectParts(partSource(shapes), { labels: false, order: 'scene', includeHidden: true });
        let catalog: Catalog;
        try { catalog = this.catalog(options.db); }
        catch (e)
        {
            // Without the make database (a run not signed in, a test) the shapes keep the name and
            // their size, and make.parts() finds the product: a component needs nothing to run
            if (!(e instanceof ContentNeededError)) { throw e; }
            const pending = { kind: 'make', pending: names, said, tolerance: options.tolerance, fit: options.fit, recipe: options.recipe, label: options.label, asOne: !!one, block: options.component ?? this.component() ?? undefined, waste: options.waste, per: options.per, db: options.db ?? null };
            if (!parts.length) { asArray(shapes).forEach(shape => this._carry(shape, { ...pending, measure: null })); }
            parts.forEach(part => part.shapes.forEach(shape => this._carry(shape, { ...pending, measure: part.measure })));
            if (one) { this.partOfFor(one.rest, one.main); }
            return [];
        }
        this._materialsFrom(catalog.db);
        // the component the part is in: said, else the one this run is (make.component())
        options = { ...options, component: options.component ?? this.component() ?? undefined };
        const resolve = (measure: any) => { const f = catalog.resolveFirst(names, measure, options.tolerance, options.fit !== false); return { n: f.name, r: f.resolution }; };
        if (!parts.length)
        {
            // no solid: a curve or a point is a product only by a name that means one
            const { n, r } = resolve(null);
            this._mark(asArray(shapes), n, said, r, options);
            return [r];
        }
        return parts.map(part =>
        {
            const { n, r } = resolve(part.measure);
            this._mark(part.shapes, n, said, r, options);
            if (one && r.product)
            {
                this.partOfFor(one.rest, one.main);
                this._giveMaterial(one.rest, r.product);
            }
            return r;
        });
    }

    /**
     *  Add what the model does not show, for make.parts(): `make.add('tape-universal-60',
     *  { length: 12 }, { component: 'timber_frame_wall', label: 'board joints' })`, quantities in the
     *  sheet's units (pcs, length m, area m2, volume m3, cut_length m). In a component it goes with
     *  the shapes it gave a product: a model that uses the component twice gets it twice.
     *  The Dutch quantity keys of before 2026-12 (st, lengte, oppervlak, zaaglengte) and Dutch ids
     *  are still taken, with a warning in make.check().
     */
    add(id: string, quantities: Record<string, number>, options: MakeExtras['adds'][number]['options'] = {}): this
    {
        const component = options.component ?? this.component() ?? undefined;
        this._extras.adds.push({ id, quantities: this._quantities(quantities, `make.add('${id}')`), options: component ? { ...options, component } : options });
        return this;
    }

    /** Gone with the make database's components tab (2026-12): a script adds what its model does not show itself. */
    complete(..._args: Array<any>): never
    {
        throw new Error("make.complete() is gone with the make database's components tab: add what the model does not show "
            + "with make.add(), or take a component's parts with $component('@author/name').parts()");
    }

    private _component: string | null = null;
    /** make.component(id, { unit }): what the component is counted in */
    private _componentUnit: ComponentUnit | null = null;
    /** make.component(id, { size }): the element's nominal sides (mm), over what is drawn */
    private _componentSize: { length?: number, height?: number, thickness?: number } | null = null;

    /**
     *  The component this run is: a script that draws and adds all of something that is built
     *  (a wall: its studs, boards, screws, the work on them) and publishes its parts per preset
     *  when a version of it is published or shared (see make.componentData()). Its id is the
     *  preset's when the preset says one, else what the script says:
     *   1. the component of the preset it runs ($PARAMS.activePreset()), as the preset's options
     *      say: `$PARAMS.preset('esb', { SHEATHING: 'esb15' }, { component: 'timber_frame_wall_esb' })`;
     *   2. else what the script says: `make.component('timber_frame_wall')`.
     *  It travels with the shapes: a model using the component has them as parts of it.
     *
     *  `unit` says what it is counted in: 'm2' (a wall, a floor), 'm' (a beam), 'm3', 'pcs' (a
     *  door; the default). Its parts are published per that unit's measure of the element as
     *  modelled (see make.componentData()), and scaled from it.
     *
     *  `size` gives its nominal sides (mm) where what is drawn differs: the end studs of a wall
     *  of 3000 stand half outside it. Its parts are scaled from these.
     *
     *      make.component('timber_frame_wall', { unit: 'm2', size: { length: $WIDTH, height: $HEIGHT } })
     *      make.component('timber_frame_wall')     // this script is that component
     *      make.component()                        // which one it is now, or null
     */
    component(id?: string, options: { unit?: ComponentUnit, size?: { length?: number, height?: number, thickness?: number } } = {}): string | null
    {
        if (options.size !== undefined) { this._componentSize = { ...options.size }; }
        if (options.unit !== undefined)
        {
            if (!COMPONENT_UNITS.includes(options.unit)) { throw new Error(`make.component(): unit '${options.unit}' is none of ${COMPONENT_UNITS.join(', ')}`); }
            this._componentUnit = options.unit;
        }
        if (id !== undefined)
        {
            this._component = String(id).trim() || null;
            return this._component;
        }
        return this._resolveComponent();
    }

    /** What the script itself is as a component, whatever preset it runs: its id (null when only
     *  its presets have one, `byPreset`) and unit; null when it is none. For its manifest. */
    declaredComponent(byPreset: boolean = false): { id: string | null, unit: ComponentUnit } | null
    {
        return (this._component || byPreset) ? { id: this._component, unit: this._componentUnit ?? 'pcs' } : null;
    }

    private _resolveComponent(): string | null
    {
        const scope: any = (this._modules as any)?.runner?.getActiveScope?.();
        const params = scope?._paramManager;
        const preset: string | null = params?.activePreset?.() ?? null;
        const ofPreset = preset ? params.presetOptions(preset)?.component : undefined;
        if (ofPreset) { return String(ofPreset); }
        return this._component;
    }

    /** Quantities by their English keys: a Dutch key of before 2026-12 is renamed, and said once */
    private _quantities(quantities: Record<string, number>, where: string): Record<string, number>
    {
        const { quantities: q, renamed } = englishQuantities(quantities ?? {});
        renamed.forEach(([dutch, en]) => this._issue({ level: 'warning', where, name: dutch, message: `the quantity ${renamedNote(dutch, en)}` }));
        return q;
    }

    /**
     *  Say that shapes are drawn but reckoned as part of something else (shape.partOf()): the head
     *  plate in the product of the pile it is on. make.parts() then neither counts them nor lists
     *  them as having no product.
     *  @param what - a component or product id, or the shape it is part of
     */
    partOfFor(shapes: any, what: any): void
    {
        const of = typeof what === 'string' ? what
            : (this.productOf(what)?.id ?? (typeof what?.name === 'function' ? what.name() : '') ?? 'another shape');
        asArray(shapes).forEach(shape => this._carry(shape, { kind: 'make', partOf: of || 'another shape', db: null }));
    }

    /** What this run added with add() */
    extras(): MakeExtras
    {
        return this._extras;
    }

    /** Let the shapes carry this run's add(), each a share */
    private _carry(shape: any, mark: Record<string, unknown>): void
    {
        if (shape._product?.extras !== this._extras) { this._extras.shapes++; }
        shape._product = { ...mark, extras: this._extras };
    }

    /**
     *  Make shapes stand for a component: a component script, whose parts make.parts() scales to
     *  each shape as scaleToArea() does (`wall.component($component('@archiyou/timberwall').preset('esb'))`).
     */
    componentFor(shapes: any, id: string | { parts: () => PartManager, ref?: string }): void
    {
        if (isPartManager(id))
        {
            throw new Error(`${describe(shapes)}.component(): give the component itself, $component('...'), not its parts: the shape gives the size it is scaled to`);
        }
        // a component script ($component(...)): make.parts() scales its parts to each shape
        if (id && typeof id === 'object' && typeof (id as any).parts === 'function')
        {
            asArray(shapes).forEach(shape => this._carry(shape, { kind: 'make', componentOf: id, db: null }));
            return;
        }
        // a name alone: the script has to be loaded before the run, and only $component('...') says to
        throw new Error(`${describe(shapes)}.component('${id}'): give the component script, `
            + `${describe(shapes)}.component($component('${id}')): make.parts() then scales its parts to the shape`);
    }

    /** What a shape is, as shape.product() and shape.component() said: undefined when nothing */
    productOf(shape: any): ShapeProduct | undefined
    {
        // shape._product: what meshup carries to a copy, so a copied stud is still a stud
        const made = shape?._product;
        if (made?.kind !== 'make') { return undefined; }
        if (made.componentOf) { return { kind: 'component', id: String(made.componentOf.ref ?? ''), db: null }; }
        if (made.partOf) { return { kind: 'part of', id: made.partOf, db: made.db }; }
        if (made.pending) { return { kind: 'product', id: '', name: made.said, pending: true, db: null }; }
        const product = this.catalog(made.db).get(made.product);
        return product ? {
            kind: 'product', id: product.id, term: String(product.row['term'] ?? '') || undefined, groups: product.groups,
            form: product.form, material: String(product.row['material'] ?? '') || undefined,
            name: made.name, how: made.how, measure: made.measure, db: made.db,
        } : undefined;
    }

    /** Note on each shape what it is, and say what was guessed or went wrong */
    private _mark(shapes: Array<any>, name: string, said: string, r: Resolution, options: ProductForOptions): void
    {
        const where = `${describe(shapes)}.product(${said})`;
        r.issues.forEach(i => this._issue({ level: i.level, where, name, message: i.message }));
        if (!r.product) { return; }
        const db = this.catalog(options.db).db.version;
        shapes.forEach(shape =>
        {
            this._carry(shape, { kind: 'make', product: r.product!.id, name, how: r.how, measure: r.measure, recipe: options.recipe, label: options.label, asOne: options.asOne === true, block: options.component, waste: options.waste, per: options.per, db });
        });
        this._giveMaterial(shapes, r.product);
    }

    /** The shapes take the material of their product, unless they have one */
    private _giveMaterial(shapes: Array<any>, product: NonNullable<Resolution['product']>): void
    {
        const material = String(product.row['material'] ?? '').trim();
        if (!material) { return; }
        shapes.filter(shape => !shape._material && typeof shape.material === 'function').forEach(shape => shape.material(material));
    }

    /** The run's materials from the make database, once: a product's material has its properties */
    private _materialsFrom(db: MakeDb): void
    {
        const materials = this.archiyou?.materials as any;
        if (materials && !materials.loaded) { materials.fromRows(db.table('materials')); }
    }

    /** Generate a part list Calc table from a ShapeCollection of cuboid parts
     *  (beam-like and plate-like solids). Without shapes it lists everything in the
     *  scene: `make.partList()` is `make.partList(all())`.
     *
     *  Each shape is classified and measured inline from its oriented bounding box (OBB).
     *  With dims sorted ascending → [thickness, width, length]:
     *   - beam : length dominates the larger section dim   (length / width     >= BEAM_RATIO)
     *   - plate: thin relative to its in-plane size        (width  / thickness >= PLATE_RATIO)
     *  Cube-ish blocks (neither) and non-solids are skipped.
     *
     *  For optimal information gathering:
     *   - organize shapes into groups (group name → part name)
     *   - name individual shapes (shape name → subpart name)
     *
     *  @param shapes   The parts (default: everything in the scene).
     *  @param name     Name of the table (default: the name of the collection, else 'parts').
     *  @param options  - labels: add a label column (A, B, C …) as the first column (default false)
     *  @returns A Calc table with the columns part, subpart, type, section, length and quantity:
     *    one row per distinct part, and the total length per section in its footer.
     *
     *  @example
     *  // Four legs and a top: the legs merge into one row, quantity 4
     *  leg = box(44, 44, 720).name('leg')
     *  leg.copy().moveX(1000)
     *  leg.copy().moveY(600)
     *  leg.copy().move(1000, 600)
     *  box(1200, 800, 18).move(500, 300, 369).name('top')
     *  parts = make.partList()
     */
    partList(shapes?: ShapeCollection, name?: string, options?: PartListOptions): Table
    {
        shapes = shapes ?? this.modeler.all();
        const withLabels = options?.labels === true;

        /*  `label` is opt-in and goes FIRST when it is on. Off by default because scripts read
            these rows positionally (see the cadscripts) and silently shifting every column
            would break them. `docs.instruct` always asks for it. */
        const COLUMNS = [
            ...(withLabels ? ['label'] : []),
            'part',
            'subpart',
            'type',
            'section',
            'length',
            'quantity'
        ]; // TODO: materials

        if (
            !ShapeCollection.isShapeCollection(shapes) ||
            shapes.length === 0
        )
        {
            throw new Error(
                `Make::partList: Please supply a valid ShapeCollection of beam-like or plate-like shapes to generate a partlist!`
            );
        }

        /** Strip a trailing index from a shape name so numbered copies collapse
         *  into one subpart: 'purlin1' → 'purlin', 'stud_12' → 'stud'.
         *  Names that are only a number are kept as is. */
        const baseSubpartName = (shapeName: string): string =>
        {
            const base = shapeName.replace(/[\s_\-.]*\d+$/, '');
            return base || shapeName;
        };

        console.info(
            `Make::partList(shapes, name): Got ${shapes.length} shape(s) to make a part list with. Naming and grouping shapes improves the result.`
        );

        /*  A cut list is beams and plates. A block — measurable, solid, but neither long nor
            thin — is not something you cut to length, so it is left out, as it always has
            been. docs.instruct asks collectParts() for all three kinds instead, because a
            manual step cannot point at a part that has no name. */
        const parts = collectParts(shapes, {
            kinds: ['beam', 'plate'],
            order: 'scene',
            labels: withLabels ? 'alpha' : false,
        });

        /*  The subpart column is rebuilt from the instances rather than taken from part.name:
            numbered copies collapse ('purlin1', 'purlin2' → 'purlin') and names are deduplicated
            exactly, where collectParts() keeps the old substring test for docs.instruct's sake
            (a 'stud' would otherwise swallow a 'studs'). */
        const subpartsOf = (part: typeof parts[number]): string =>
            [...new Set(part.shapes
                .map(shape => baseSubpartName((shape as any).name?.() ?? ''))
                .filter(Boolean))]
                .join(',');

        const groupedRows = parts.map(part => ([
            ...(withLabels ? [part.label] : []),
            part.group,
            subpartsOf(part),
            part.measure.kind,
            part.section,
            part.length,
            part.quantity,
        ]));

        /*  A plain cut list reads best most-frequent first. With labels on, the table is the
            legend to a manual, so it stays in label order (A, B, C …) instead. */
        if (!withLabels)
        {
            groupedRows.sort((a, b) =>
                (b[5] as number) - (a[5] as number) ||                 // quantity (desc)
                String(a[0]).localeCompare(String(b[0])) ||            // part
                String(a[1]).localeCompare(String(b[1])) ||            // subpart
                (b[4] as number) - (a[4] as number)                    // length (desc)
            );
        }

        // Make Calc table
        const tableName =
            name ||
            ((shapes as any)._name && (shapes as any)._name !== 'collection'
                ? (shapes as any)._name
                : 'parts');

        const table = this.archiyou.calc.table(
            tableName,
            groupedRows,
            COLUMNS
        ) as Table;

        // Footer: total length (L x Q) per type + section, as grouped subtotal rows
        table.footer(
            {
                subpart: 'total per section',
                length: (_vals, rows) =>
                    rows.reduce(
                        (sum, r) =>
                            sum + (Number(r.length) || 0) * (Number(r.quantity) || 0),
                        0
                    )
            },
            { groupBy: ['type', 'section'] } // type & section columns auto-filled per subtotal row
        );

        return table;
    }
}


//// PRODUCTS ON SHAPES: TYPES ////

export interface ProductForOptions
{
    /** How far a size may be off and still fit (mm). Default 1. */
    tolerance?: number;
    /** A product whose recipe this one follows where it has none of its own */
    recipe?: string;
    /** Describes the shapes in lists: 'stijlen en regels' */
    label?: string;
    /** The solids are one product together, not each one: the shaft and the head plate of a pile,
     *  `collection(head, shaft).product('ground-screw', { asOne: true, label: 'ground screw' })`.
     *  Its size is that of the whole; part lists call it by its label. A copy of all its solids
     *  is another one. Default false: every solid in a collection is a product. */
    asOne?: boolean;
    /** false: take the product whatever the shape's size, for a part drawn otherwise than it is
     *  sold (a rafter cut at an angle, whose box is wider than its section; a pile drawn
     *  schematically). Its quantities still come from the shape. Default true: a misfit is said. */
    fit?: boolean;
    /** A version of the make database; default the latest the run was given */
    db?: string;
    /** Material waste as a fraction (0.15 is 15 %), instead of the sheet's for the product's form */
    waste?: number;
    /** The component the part is in ('timber_frame_wall'), when it is not the one this run is
     *  (make.component()): make.parts().by('component') groups by it */
    component?: string;
    /** What the part grows with when its component is scaled to another size: 'unit' (the
     *  component's unit, default), 'area', 'length', 'height' or 'element'. Studs of a wall grow
     *  with its length: `{ per: 'length' }`. See PartManager. */
    per?: PartPer;
}

/** What a script adds to what its shapes are, for make.parts(): make.add(). Shared
 *  by the shapes it gave a product or component: each brings an equal share of it, so a copy of
 *  the whole (a wall used twice) brings all of it again, and a part of it its part. */
export interface MakeExtras
{
    /** How many shapes share it */
    shapes: number;
    adds: Array<{ id: string, quantities: Record<string, number>, options: { label?: string, component?: string, waste?: number, recipe?: string, per?: PartPer } }>;
    /** The problems of the run (its make.check()), so a model using the component hears of them */
    issues: Array<MakeIssue>;
}

/** A problem make.check() lists */
export interface MakeIssue
{
    level: 'warning' | 'error';
    /** The call it came from: "stud3.product('stdu')" */
    where: string;
    /** The name the script used */
    name: string;
    message: string;
}

/** What shape.product() returns without a name */
export interface ShapeProduct
{
    kind: 'product' | 'component' | 'part of';
    id: string;
    term?: string;
    groups?: Array<string>;
    /** beam, board, batt, piece, ... (was `vorm` until 2026-12) */
    form?: string;
    material?: string;
    /** The name the script gave, and how it was found */
    name?: string;
    how?: string | null;
    measure?: any;
    /** The version of the make database it came from; null when the run had none */
    db: string | null;
    /** Named, but not found yet: the run had no make database; make.parts() finds it */
    pending?: boolean;
}

/** The options make.parts() takes last: a plain object, not a shape or a part manager */
const isOptions = (v: any): boolean => v != null && typeof v === 'object' && v.constructor === Object && !isPartManager(v);

/** The shapes, collections within collections flattened */
const asArray = (shapes: any): Array<any> =>
    (Array.isArray(shapes) ? shapes : (typeof shapes?.toArray === 'function' ? shapes.toArray() : [shapes]))
        .flatMap((s: any) => (s && typeof s.toArray === 'function' && s !== shapes ? asArray(s) : [s]))
        .filter((s: any) => s != null);

/** A shape or collection by its name, for messages: 'stud3', 'wall (12 shapes)' */
function describe(shapes: any): string
{
    const name = typeof shapes?.name === 'function' ? shapes.name() : shapes?._name;
    const count = asArray(shapes).length;
    return `${name || 'shape'}${count > 1 ? ` (${count} shapes)` : ''}`;
}
