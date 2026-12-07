/* tslint:disable */
/* eslint-disable */

/**
 * A triangle mesh of a shape, with its edges as polylines.
 */
export class KMesh {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The body edge index of each edge polyline.
     */
    edgeIds(): Uint32Array;
    /**
     * The edges' polyline points (flat xyz), one edge after another.
     */
    edgePoints(): Float32Array;
    /**
     * Where each edge's points start in `edgePoints` (in points), with the total at the end.
     */
    edgeStarts(): Uint32Array;
    /**
     * Triangles (three vertex indices each).
     */
    indices(): Uint32Array;
    /**
     * Vertex normals (flat xyz).
     */
    normals(): Float32Array;
    /**
     * Vertex positions (flat xyz).
     */
    positions(): Float32Array;
    /**
     * The index of the body face each triangle belongs to.
     */
    triangleFaces(): Uint32Array;
}

/**
 * One shape of the kernel.
 */
export class KShape {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The faces' total area.
     */
    area(): number;
    /**
     * `[minx, miny, minz, maxx, maxy, maxz]` of the exact geometry.
     */
    bbox(): Float64Array;
    /**
     * The centre of mass.
     */
    center(): Float64Array;
    /**
     * Edges of this solid chamfered (`d2` < 0: the same distance both sides).
     */
    chamfered(d1: number, d2: number, edges: KShape[]): KShape;
    /**
     * A compound's members; the shape itself otherwise.
     */
    children(): KShape[];
    /**
     * A circular edge's `[cx cy cz, nx ny nz, r]`; empty when it is not one.
     */
    circle(): Float64Array;
    /**
     * Where a point is relative to this solid: 1 inside, 0 on its boundary, -1 outside.
     */
    classify(p: Float64Array | number[], tol: number): number;
    /**
     * Faces that continue one another merged.
     */
    cleaned(): KShape;
    /**
     * Whether an edge or wire ends where it starts (a shell: is closed).
     */
    closed(): boolean;
    /**
     * The fraction (0..1) of an edge's length nearest a point, and that point: `[f, x, y, z]`.
     */
    closestOnEdge(p: Float64Array | number[]): Float64Array;
    /**
     * Another handle of the same shape.
     */
    copy(): KShape;
    /**
     * An edge's curve at a fraction of its length: `[px py pz, tx ty tz (unit tangent),
     * nx ny nz (unit principal normal, zero where straight), curvature]`.
     */
    curveAt(fraction: number): Float64Array;
    /**
     * Where this edge and another meet: points (flat xyz).
     */
    edgeIntersections(other: KShape, tol: number): Float64Array;
    /**
     * The end point of an edge or wire.
     */
    end(): Float64Array;
    /**
     * Faces (this face, or the faces of this shell or compound) swept along a vector into a
     * solid; an edge or wire into a face or shell.
     */
    extruded(v: Float64Array | number[]): KShape;
    /**
     * Edges of this solid rounded with a radius.
     */
    filleted(r: number, edges: KShape[]): KShape;
    /**
     * Its geometric kind: 'LINE', 'CIRCLE', 'ELLIPSE', 'BSPLINE', 'PLANE', 'CYLINDER', ...
     */
    geomType(): string;
    /**
     * The body made sound: loops, senses, gaps and tolerances fixed.
     */
    healed(): KShape;
    /**
     * A shell of this solid, open at `faces`, its walls `t` thick (outward when positive).
     */
    hollowed(faces: KShape[], t: number, sharp: boolean): KShape;
    /**
     * A face's inner wires (its holes).
     */
    innerWires(): KShape[];
    /**
     * Whether the other is the same (sub)shape.
     */
    isSame(o: KShape): boolean;
    /**
     * An identity that two handles of the same (sub)shape share.
     */
    key(): string;
    /**
     * An edge's or wire's length.
     */
    length(): number;
    /**
     * The solids and sheets it is made of, compounds opened.
     */
    members(): KShape[];
    /**
     * A face's normal at the point of it nearest `at` (at its middle when `at` is empty).
     */
    normalAt(at: Float64Array | number[]): Float64Array;
    /**
     * A tight oriented box: `[cx cy cz, xx xy xz, yx yy yz, zx zy zz, hx hy hz]` (centre, the
     * three unit axes, the half sizes along them).
     */
    obbox(): Float64Array;
    /**
     * The solid with every face moved `d` along its normal (outward when positive).
     */
    offsetSolid(d: number, sharp: boolean): KShape;
    /**
     * A closed planar wire offset by `d` in its plane (outwards when positive), its corners
     * sharp or rounded. Several wires when the offset splits it.
     */
    offsetWire(d: number, sharp: boolean): KShape[];
    /**
     * A face's outer wire.
     */
    outerWire(): KShape;
    /**
     * The feet of perpendiculars from a point on an edge's curve, as fractions of its length
     * with their points: `[f, x, y, z, ...]`.
     */
    perpendicularFeet(p: Float64Array | number[]): Float64Array;
    /**
     * The curves a plane cuts from the shape's boundary, as polylines: `[n, x y z ..., n, ...]`
     * (each within `tol` of the exact curve).
     */
    planeSection(origin: Float64Array | number[], normal: Float64Array | number[], tol: number): Float64Array;
    /**
     * The plane a wire (or planar face) lies on: `[ox oy oz, nx ny nz, xx xy xz]`; empty when
     * it is not planar.
     */
    plane(): Float64Array;
    /**
     * The face's surface point at `(u, v)`.
     */
    pointAtUv(u: number, v: number): Float64Array;
    /**
     * The point at a fraction (0..1) of the length of an edge or wire.
     */
    pointAt(fraction: number): Float64Array;
    /**
     * `n + 1` points evenly along the length of an edge or wire.
     */
    pointsAlong(n: number): Float64Array;
    /**
     * `n + 1` points along an edge at even steps of its curve's parameter. Much cheaper than
     * `pointsAlong()`, which measures the length up to every point: these are as even along
     * the edge as its parametrization (nearly so for a spline through points).
     */
    pointsAtParams(n: number): Float64Array;
    /**
     * Points along an edge or wire within `deflection` of it (flat xyz).
     */
    polyline(deflection: number): Float64Array;
    /**
     * An edge or wire run the other way; faces turned round (their normals the other way).
     */
    reversed(): KShape;
    /**
     * Faces revolved `deg` degrees about the axis from `a` to `b`.
     */
    revolved(deg: number, a: Float64Array | number[], b: Float64Array | number[]): KShape;
    /**
     * Its kind: 'Vertex', 'Edge', 'Wire', 'Face', 'Shell', 'Solid' or 'Compound'.
     */
    shapeType(): string;
    /**
     * The body cut in pieces by the plane through `origin` square to `normal`.
     */
    splitByPlane(origin: Float64Array | number[], normal: Float64Array | number[]): KShape;
    /**
     * The start point of an edge or wire.
     */
    start(): Float64Array;
    /**
     * The sub-shapes of a kind, each once.
     */
    subShapes(of: string): KShape[];
    /**
     * An open profile (an edge or wire) swept along a path into a sheet. `mode` 'fixed' keeps
     * its orientation in space, any other keeps its angle to the path.
     */
    sweptSurface(path: KShape, mode: string): KShape;
    /**
     * Faces swept along a path while turning `twist` radians.
     */
    sweptTwisted(path: KShape, twist: number): KShape;
    /**
     * Faces swept along a path (an edge or wire): a solid, or a shell of the sides only.
     * `mode`: 'corrected' (minimal twist), 'frenet', or 'fixed' with `binormal`.
     */
    swept(path: KShape, solid: boolean, mode: string, binormal: Float64Array | number[], round: boolean): KShape;
    /**
     * The unit tangent at a fraction (0..1) of the length of an edge or wire.
     */
    tangentAt(fraction: number): Float64Array;
    /**
     * A triangle mesh within `deflection` mm and `angle` radians of the faces.
     */
    tessellate(deflection: number, angle: number): KMesh;
    /**
     * Faces or a shell made solid: `along` mm along the normals and `against` mm the other way.
     */
    thickened(along: number, against: number, sharp: boolean): KShape;
    /**
     * The shape under an affine map (12 numbers, row by row of the 3x4 matrix).
     */
    transformed(m: Float64Array | number[]): KShape;
    /**
     * The edge's curve between two fractions of its length (outside 0..1 extends a line or
     * an arc along its own curve).
     */
    trimmed(from: number, to: number): KShape;
    /**
     * The face's surface parameters `[u, v]` of the point of it nearest `p`.
     */
    uvAt(p: Float64Array | number[]): Float64Array;
    /**
     * A face's parameter box `[u0, u1, v0, v1]`.
     */
    uvBounds(): Float64Array;
    /**
     * Whether the kernel's check passes.
     */
    valid(): boolean;
    /**
     * The volume (0 for what has none).
     */
    volume(): number;
}

/**
 * The box enclosing shapes: `[minx, miny, minz, maxx, maxy, maxz]`.
 */
export function bounds(shapes: KShape[]): Float64Array;

/**
 * The wires edges chain into end to end (within `tol`, the kernel's own when 0).
 */
export function chainEdges(edges: KShape[], tol: number): KShape[];

/**
 * What `a` and the tools share.
 */
export function common(a: KShape, tools: KShape[]): KShape;

/**
 * `a` without the tools.
 */
export function cut(a: KShape, tools: KShape[]): KShape;

/**
 * The minimum distance between two shapes: `[distance, ax, ay, az, bx, by, bz]`.
 */
export function distance(a: KShape, b: KShape): Float64Array;

/**
 * The shapes in OCCT's BRep text format (what a FreeCAD document holds).
 */
export function exportBrep(shapes: KShape[]): string;

/**
 * Shapes as one STEP file.
 */
export function exportStep(shapes: KShape[]): Uint8Array;

/**
 * Shapes as one binary STL file.
 */
export function exportStl(shapes: KShape[]): Uint8Array;

/**
 * The union of `a` and the others.
 */
export function fuse(a: KShape, others: KShape[]): KShape;

/**
 * A shape read from OCCT's BRep text format.
 */
export function importBrep(text: string): KShape;

/**
 * A STEP file's shapes (a compound when there are several).
 */
export function importStep(bytes: Uint8Array | number[]): KShape;

/**
 * The kernel's name and the commit this build binds.
 */
export function kernelInfo(): string;

/**
 * A loft through wires (and points given as vertices), ruled or smooth.
 */
export function loft(sections: KShape[], ruled: boolean): KShape;

/**
 * The surface through sections that may be open wires (vertices as points at the ends),
 * without end faces: ruled (straight between each pair of sections) or smooth.
 */
export function loftShell(sections: KShape[], ruled: boolean): KShape;

/**
 * The arc from `a` through `m` to `b`.
 */
export function makeArc(a: Float64Array | number[], m: Float64Array | number[], b: Float64Array | number[]): KShape;

/**
 * A Bézier curve of control points, rational when `weights` has one for each.
 */
export function makeBezier(points: Float64Array | number[], weights: Float64Array | number[]): KShape;

/**
 * A box of sizes `l, w, h` with its corner at `corner`.
 */
export function makeBox(l: number, w: number, h: number, corner: Float64Array | number[]): KShape;

/**
 * A circle or arc of it about `center` square to `normal`, from `a1` to `a2` degrees.
 */
export function makeCircle(radius: number, center: Float64Array | number[], normal: Float64Array | number[], a1: number, a2: number): KShape;

/**
 * Shapes together.
 */
export function makeCompound(shapes: KShape[]): KShape;

/**
 * A cone (frustum) from `base` along `dir`.
 */
export function makeCone(r1: number, r2: number, h: number, base: Float64Array | number[], dir: Float64Array | number[], angle: number): KShape;

/**
 * A cylinder from `base` along `dir`.
 */
export function makeCylinder(r: number, h: number, base: Float64Array | number[], dir: Float64Array | number[], angle: number): KShape;

/**
 * A planar face of an outer wire and holes (on the wires' own plane).
 */
export function makeFace(outer: KShape, holes: KShape[]): KShape;

/**
 * Faces from closed wires: a wire inside another is a hole in it.
 */
export function makeFaces(wires: KShape[]): KShape[];

/**
 * A surface filling a closed chain of edges (planar, or a Coons patch of three or four).
 */
export function makeFilledFace(wire: KShape): KShape;

/**
 * A helix as a wire.
 */
export function makeHelix(pitch: number, height: number, radius: number, center: Float64Array | number[], dir: Float64Array | number[], cone_angle: number, lefthand: boolean): KShape;

/**
 * The straight edge from `a` to `b`.
 */
export function makeLine(a: Float64Array | number[], b: Float64Array | number[]): KShape;

/**
 * A B-spline curve by its degree, knots and control points (weights optional).
 */
export function makeNurbs(degree: number, knots: Float64Array | number[], points: Float64Array | number[], weights: Float64Array | number[]): KShape;

/**
 * Segments between consecutive points.
 */
export function makePolygon(points: Float64Array | number[], close: boolean): KShape;

/**
 * Faces sewn at their edges into a shell.
 */
export function makeShell(faces: KShape[]): KShape;

/**
 * The solid a closed shell bounds.
 */
export function makeSolid(shell: KShape): KShape;

/**
 * A sphere about `center`.
 */
export function makeSphere(r: number, center: Float64Array | number[]): KShape;

/**
 * The cubic spline through points (flat xyz).
 */
export function makeSpline(points: Float64Array | number[], periodic: boolean): KShape;

/**
 * A B-spline within `tol` of the points.
 */
export function makeSplineApprox(points: Float64Array | number[], tol: number): KShape;

/**
 * A string's glyph outlines as closed wires in the XY plane (`font`: a font file's bytes).
 */
export function makeTextWires(font: Uint8Array | number[], text: string, size: number, halign: string, valign: string): KShape[];

/**
 * A torus about `center` square to `dir`.
 */
export function makeTorus(r1: number, r2: number, center: Float64Array | number[], dir: Float64Array | number[]): KShape;

/**
 * A vertex.
 */
export function makeVertex(x: number, y: number, z: number): KShape;

/**
 * One wire of edges (and wires), put in an order that joins them.
 */
export function makeWire(edges: KShape[]): KShape;

/**
 * Hidden-line removal of shapes seen along `dir` (2D x along `x_dir`).
 *
 * Returns the projected edges as numbers, one record after another:
 * `[visible (1|0), class (0 sharp, 1 smooth, 2 outline), contour (1|0), shape, kind (0 line,
 * 1 arc, 2 polyline), n, then n values]`: a line's `x0 y0 x1 y1`; an arc's
 * `cx cy r sx sy mx my ex ey full`; a polyline's `x y` pairs.
 *
 * `contour` marks the lines that bound the shape as seen: the outlines of curved faces, the
 * free edges of faces, and sharp edges between a face turned to the viewer and one turned
 * away (the outer edges of a box seen corner-on). `shape` is the index in `shapes` of the
 * shape the line came from, -1 if unknown.
 */
export function project(shapes: KShape[], dir: Float64Array | number[], x_dir: Float64Array | number[], hidden: boolean, tol: number): Float64Array;

/**
 * Where the faces of `a` and `b` meet: a compound of edges (empty when they do not).
 */
export function section(a: KShape, b: KShape): KShape;

/**
 * `a` cut in pieces by the tools (solids, faces or shells, or curves lying on its faces): a
 * compound of the pieces. A tool that misses a piece leaves it whole.
 */
export function split(a: KShape, tools: KShape[]): KShape;

/**
 * Sets up the module: panics are reported to the console.
 */
export function start(): void;

/**
 * The session's tolerance: points nearer than this are one (mm).
 */
export function tolerance(): number;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_kmesh_free: (a: number, b: number) => void;
    readonly __wbg_kshape_free: (a: number, b: number) => void;
    readonly bounds: (a: number, b: number) => [number, number, number, number];
    readonly chainEdges: (a: number, b: number, c: number) => [number, number];
    readonly common: (a: number, b: number, c: number) => [number, number, number];
    readonly cut: (a: number, b: number, c: number) => [number, number, number];
    readonly distance: (a: number, b: number) => [number, number, number, number];
    readonly exportBrep: (a: number, b: number) => [number, number, number, number];
    readonly exportStep: (a: number, b: number) => [number, number, number, number];
    readonly exportStl: (a: number, b: number) => [number, number, number, number];
    readonly fuse: (a: number, b: number, c: number) => [number, number, number];
    readonly importBrep: (a: number, b: number) => [number, number, number];
    readonly importStep: (a: number, b: number) => [number, number, number];
    readonly kernelInfo: () => [number, number];
    readonly kmesh_edgeIds: (a: number) => [number, number];
    readonly kmesh_edgePoints: (a: number) => [number, number];
    readonly kmesh_edgeStarts: (a: number) => [number, number];
    readonly kmesh_indices: (a: number) => [number, number];
    readonly kmesh_normals: (a: number) => [number, number];
    readonly kmesh_positions: (a: number) => [number, number];
    readonly kmesh_triangleFaces: (a: number) => [number, number];
    readonly kshape_area: (a: number) => number;
    readonly kshape_bbox: (a: number) => [number, number, number, number];
    readonly kshape_center: (a: number) => [number, number];
    readonly kshape_chamfered: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly kshape_children: (a: number) => [number, number];
    readonly kshape_circle: (a: number) => [number, number];
    readonly kshape_classify: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly kshape_cleaned: (a: number) => [number, number, number];
    readonly kshape_closed: (a: number) => number;
    readonly kshape_closestOnEdge: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_copy: (a: number) => number;
    readonly kshape_curveAt: (a: number, b: number) => [number, number, number, number];
    readonly kshape_edgeIntersections: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_end: (a: number) => [number, number, number, number];
    readonly kshape_extruded: (a: number, b: number, c: number) => [number, number, number];
    readonly kshape_filleted: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly kshape_geomType: (a: number) => [number, number];
    readonly kshape_healed: (a: number) => [number, number, number];
    readonly kshape_hollowed: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly kshape_innerWires: (a: number) => [number, number, number, number];
    readonly kshape_isSame: (a: number, b: number) => number;
    readonly kshape_key: (a: number) => [number, number];
    readonly kshape_length: (a: number) => number;
    readonly kshape_members: (a: number) => [number, number];
    readonly kshape_normalAt: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_obbox: (a: number) => [number, number, number, number];
    readonly kshape_offsetSolid: (a: number, b: number, c: number) => [number, number, number];
    readonly kshape_offsetWire: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_outerWire: (a: number) => [number, number, number];
    readonly kshape_perpendicularFeet: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_plane: (a: number) => [number, number];
    readonly kshape_planeSection: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly kshape_pointAt: (a: number, b: number) => [number, number, number, number];
    readonly kshape_pointAtUv: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_pointsAlong: (a: number, b: number) => [number, number, number, number];
    readonly kshape_pointsAtParams: (a: number, b: number) => [number, number, number, number];
    readonly kshape_polyline: (a: number, b: number) => [number, number];
    readonly kshape_reversed: (a: number) => [number, number, number];
    readonly kshape_revolved: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly kshape_shapeType: (a: number) => [number, number];
    readonly kshape_splitByPlane: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly kshape_start: (a: number) => [number, number, number, number];
    readonly kshape_subShapes: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_swept: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly kshape_sweptSurface: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly kshape_sweptTwisted: (a: number, b: number, c: number) => [number, number, number];
    readonly kshape_tangentAt: (a: number, b: number) => [number, number, number, number];
    readonly kshape_tessellate: (a: number, b: number, c: number) => [number, number, number];
    readonly kshape_thickened: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly kshape_transformed: (a: number, b: number, c: number) => [number, number, number];
    readonly kshape_trimmed: (a: number, b: number, c: number) => [number, number, number];
    readonly kshape_uvAt: (a: number, b: number, c: number) => [number, number, number, number];
    readonly kshape_uvBounds: (a: number) => [number, number, number, number];
    readonly kshape_valid: (a: number) => number;
    readonly kshape_volume: (a: number) => number;
    readonly loft: (a: number, b: number, c: number) => [number, number, number];
    readonly loftShell: (a: number, b: number, c: number) => [number, number, number];
    readonly makeArc: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly makeBezier: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly makeBox: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly makeCircle: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly makeCompound: (a: number, b: number) => number;
    readonly makeCone: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly makeCylinder: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly makeFace: (a: number, b: number, c: number) => [number, number, number];
    readonly makeFaces: (a: number, b: number) => [number, number, number, number];
    readonly makeFilledFace: (a: number) => [number, number, number];
    readonly makeHelix: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number];
    readonly makeLine: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly makeNurbs: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly makePolygon: (a: number, b: number, c: number) => [number, number, number];
    readonly makeShell: (a: number, b: number) => [number, number, number];
    readonly makeSolid: (a: number) => [number, number, number];
    readonly makeSphere: (a: number, b: number, c: number) => [number, number, number];
    readonly makeSpline: (a: number, b: number, c: number) => [number, number, number];
    readonly makeSplineApprox: (a: number, b: number, c: number) => [number, number, number];
    readonly makeTextWires: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number, number];
    readonly makeTorus: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly makeVertex: (a: number, b: number, c: number) => number;
    readonly makeWire: (a: number, b: number) => [number, number, number];
    readonly project: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly section: (a: number, b: number) => [number, number, number];
    readonly split: (a: number, b: number, c: number) => number;
    readonly start: () => void;
    readonly tolerance: () => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
