/**
 *  make/build/panelize.ts — a frame of beams in every flat face of a mesh. Only the geometry.
 *
 *  make.panelize(mesh, options) turns the faces of any shape into panels that close against each
 *  other: a geodesic dome, a roof, a folded wall. Faces have to be flat and can have any number of
 *  corners, also inward ones, and holes.
 *
 *  Every beam is cut on two axes:
 *   - along its length, at the bevel: half the angle between its panel and the next one. Both long
 *     sides lean the same way, so it is a plank ripped twice at one angle.
 *   - at its two ends, by a mitre in the plane of the panel and a tilt of the saw blade. The tilt is
 *     there because the two beams of a corner lean.
 *
 *  A beam is made from its eight corners, without any boolean. Where more than three panels meet in a
 *  point the tips of beams that are not neighbours can run into each other at the inside. Those are cut
 *  off on a plane between the two panels ('trim'), see planeBetween().
 *
 *  Boards go on the outside of the frame, on its inside or both. Their edges follow the sides of the
 *  panel (bevelled), or are square and stop where they would cross into the next panel.
 *
 *  Boards larger than a sheet are divided, with a stud behind every seam: see panelseams.ts.
 *
 *  Lengths are in model units, angles in degrees unless they are called `lean` (radians).
 */

import type { Topology, TopologyEdge, TopologyFace, TopologySet, TopologyVertex, Point3 } from '../../modeler/topology/Topology';
import { areaVector, between, centerOf, clip, cross, degrees, dot, minus, plus, shared, size, unit, volumeOf } from './flatsolid';
import type { HalfSpace } from './flatsolid';
import { divide, fitsIn, rectangles } from './panelseams';

/** Steeper than this an open side is not cut along the plane it lies in: what is left is a knife */
const STEEPEST = Math.PI / 3;
/** Corners straighter than this have no beam running through */
const STRAIGHT = Math.PI / 6;
/** Two beams share more than this part of the smallest one when they overlap */
const SHARED = 1e-7;

export interface PanelizeOptions
{
    /** Thickness of the beams: of the timber they are sawn from. */
    width: number;
    /** Depth of the beams, square to the panel. */
    depth?: number;
    /** Instead of depth: the height of the timber. The beams become as deep as the most slanted of
     *  them can be sawn from it. */
    stock?: number;
    /** Space between two panels. Default 0. */
    gap?: number;
    /** 'mitre' (default): both beams of a corner are cut halfway. 'butt': one runs through and the
     *  next stands against it, which can be screwed from the side. */
    corner?: 'mitre' | 'butt';
    /** Sides without a neighbour. 'flat' (default): when such a side of the whole lies in one plane,
     *  like the foot of a dome, the beams are cut along that plane. 'square': square to their panel. */
    boundary?: 'flat' | 'square';
    /** Boards on the frames: the thickness of one on the outside, or what is on both sides. Or a
     *  function that gives that for a face: a window, a panel without a board. */
    boards?: PanelBoards | ((face: TopologyFace) => PanelBoards | null | undefined);
    /** Faces without a panel, as a function or the name of a tag. Their neighbours are still cut to
     *  the angle with them. */
    skip?: string | ((face: TopologyFace, index: number) => unknown);
    /** Beams on the other side of the faces: for a mesh whose faces look inward. */
    flip?: boolean;
    /** How far a face may be from flat. Default 0.5 mm. */
    flatness?: number;
    /** Beams that differ less than this in every size are the same. Default 0.5 mm. */
    same?: number;
}

/** A thickness, for a board on the outside, or one for each side */
export type PanelBoards = number | {
    outside?: number;
    inside?: number;
    /** 'bevel' (default): at the angle of the joint, so that boards close against each other. 'square':
     *  cut straight, and small enough to stay clear of the next panel. */
    edges?: 'bevel' | 'square';
    /** Length and width of the sheets they come out of. Boards that are larger are divided, with a stud
     *  behind every seam and the gap between panels in it. */
    sheet?: [number, number];
};

/** How one end of a beam is cut. A size is how much shorter the beam gets over that distance:
 *  negative when it gets longer. */
export interface PanelEnd
{
    /** On the outer face: the angle from square */
    mitre: number;
    /** On the outer face: along the beam, over the width of that face */
    across: number;
    /** On the side of the beam: the angle from square */
    slope: number;
    /** On the side of the beam: along the beam, over the height of that side */
    down: number;
    /** How far the blade tilts, with the beam lying on its outer face: what a saw is set to, with the
     *  mitre. Less than the slope, as the cut is not square to the side */
    tilt: number;
    /** What is cut off besides, where a panel that is not a neighbour comes too close: the height of
     *  the tip that goes. 0 for none */
    trim: number;
}

export interface PanelBeam
{
    /** Number of the sort of beam: beams with one number are the same */
    type: string;
    /** It is the mirror image of its sort */
    mirrored: boolean;
    /** The one it is on. Studs have none */
    edge: TopologyEdge | null;
    /** From point to point: what it takes of the timber */
    length: number;
    /** Along its outer long edge */
    outer: number;
    /** Half the angle with the next panel. Negative where the two make a valley */
    bevel: number;
    /** The same as a size: how far the beam leans in over its depth */
    lean: number;
    /** Width of its outer face */
    face: number;
    /** Height of its sides */
    side: number;
    /** Height of the timber it is sawn from */
    stock: number;
    ends: [PanelEnd, PanelEnd];
    volume: number;
    /** Corners of its outer face: start and end of the outer edge, end and start of the inner one */
    outside: [Point3, Point3, Point3, Point3];
    /** The same corners on the inside, before any trim */
    inside: [Point3, Point3, Point3, Point3];
    /** The flat faces it is made of, seen from outside */
    faces: Point3[][];
    /** @internal */ name?: string;
    shape?: any;
}

export interface Panel
{
    /** Letter of the sort of panel: panels with one letter have the same beams */
    type: string;
    mirrored: boolean;
    face: TopologyFace;
    beams: PanelBeam[];
    /** Beams across it, behind the seams of its boards */
    studs: PanelBeam[];
    /** Those on the outside first */
    boards: PanelBoard[];
    /** @internal Without inward corners or holes: only then can its boards be trimmed */ convex: boolean;
    /** @internal What is free within the beams, on the outside and on the inside */ free: [Point3[][], Point3[][]];
    /** @internal What its boards come out of, when they are divided */ sheet?: [number, number];
}

export interface PanelBoard
{
    /** Name of the sort of board (B1, B2, ...): boards with one name are the same */
    type: string;
    /** It is the mirror image of its sort. Never for square edges: then it is the same board turned over */
    mirrored: boolean;
    side: 'outside' | 'inside';
    thickness: number;
    /** Its largest face, seen with that face up */
    outline: Point3[];
    /** The edges from each point of the outline to the next: the angle they are sawn at from square, and
     *  that as a size over the thickness. Above zero they go in under the outline */
    edges: Array<{ length: number, bevel: number, run: number }>;
    /** The smallest rectangle it comes out of */
    length: number;
    width: number;
    /** Of its largest face, without its holes */
    area: number;
    volume: number;
    /** The flat faces it is made of, seen from outside. Its holes are solids as well */
    faces: Point3[][];
    holes: Point3[][][];
    shape?: any;
}

export interface PanelizeIssue
{
    /** 'small': the beams do not fit in the face. 'overlap': beams run into each other */
    code: 'small' | 'overlap';
    message: string;
    faces: TopologyFace[];
}

export interface Panelized
{
    panels: Panel[];
    depth: number;
    issues: PanelizeIssue[];
}

//// THE SIDES OF A FACE ////

interface Side
{
    edge: TopologyEdge;
    /** Where it starts, in the plane of the face */
    from: Point3;
    along: Point3;
    inward: Point3;
    lean: number;
    /** Half the gap with the next panel, in the plane of the face */
    gap: number;
    /** Width of its beam in the plane of the face */
    width: number;
}

/** A point of a corner, by how far it is in from the side that ends there and the one that starts */
type Corner = (side: 'end' | 'start', deep: number, inner: boolean) => Point3;

const offsetOf = (side: Side, deep: number): number => side.gap + deep * Math.tan(side.lean);

/** How the beams of two sides meet, as a function that gives their points at any depth
 *  @param depths the depths it is used at */
function cornerOf(a: Side, b: Side, normal: Point3, corner: 'mitre' | 'butt', depths: number[]): Corner
{
    const p = b.from;
    const g = dot(a.inward, b.inward), turn = Math.atan2(dot(cross(a.along, b.along), normal), g);
    const f = 1 / (1 - g * g);
    const meet = (x: number, y: number): Point3 => plus(plus(p, a.inward, (x - g * y) * f), b.inward, (y - g * x) * f);
    const at = (side: Side, deep: number, inner: boolean): number => offsetOf(side, deep) + (inner ? side.width : 0);

    // Two sides nearly in line that do not lean the same: where they cross is far away. They are cut
    // halfway, square to the panel
    const apart = Math.max(...depths.flatMap(deep => [false, true].map(inner => Math.abs(at(a, deep, inner) - at(b, deep, inner)))));
    if (Math.abs(turn) < STRAIGHT && apart > Math.abs(Math.sin(turn)) * Math.min(a.width, b.width) * 2 || Math.abs(turn) < 1e-6)
    {
        const half = unit(plus(a.inward, b.inward));
        return (end, deep, inner) =>
        {
            const side = end === 'end' ? a : b;
            return plus(p, half, at(side, deep, inner) / dot(side.inward, half));
        };
    }
    if (corner === 'mitre' || Math.abs(turn) < STRAIGHT) { return (_, deep, inner) => meet(at(a, deep, inner), at(b, deep, inner)); }
    // the one that ends here runs through: to the outside of the next, or around an inward corner to
    // its inside. The next one stands against it
    const inwardCorner = turn < 0;
    return (end, deep, inner) => end === 'end'
        ? meet(at(a, deep, inner), at(b, deep, inwardCorner))
        : meet(at(a, deep, !inwardCorner), at(b, deep, inner));
}

/** An opening of which all edges lie in one plane, like the foot of a dome */
interface Opening
{
    edges: Set<TopologyEdge>;
    vertices: Set<TopologyVertex>;
    normal: Point3;
    at: number;
}

function flatOpenings(topology: Topology, flatness: number): Opening[]
{
    return topology.boundary().flatMap((ring): Opening[] =>
    {
        const vertices = new Set(ring.flatMap(e => [e.start, e.end]));
        const points = [...vertices].map(v => v.point);
        const far = (d: (p: Point3) => number): Point3 => points.reduce((a, b) => d(b) > d(a) ? b : a);
        const a = points[0]!, b = far(p => size(minus(p, a)));
        const line = unit(minus(b, a)), c = far(p => size(cross(minus(p, a), line)));
        const square = cross(line, minus(c, a));
        if (size(square) < flatness) { return []; }
        const normal = unit(square), at = dot(normal, a);
        return points.every(p => Math.abs(dot(p, normal) - at) <= flatness) ? [{ edges: new Set(ring), vertices, normal, at }] : [];
    });
}

/** The sides of a face, for its outside and every hole. The beams are on the side away from `normal` */
function sidesOf(face: TopologyFace, normal: Point3, openings: Opening[], { width, gap, flip }: { width: number, gap: number, flip: boolean }): Side[][]
{
    const center = face.center, edges = face.edges();
    // the corners in the plane of the face: a face may be a little off
    const flat = (p: Point3): Point3 => plus(p, normal, -dot(minus(p, center), normal));
    return [face.vertices(), ...face.holes()].map(loop =>
    {
        const ring = flip ? [...loop].reverse() : [...loop];
        return ring.map((vertex, i): Side =>
        {
            const next = ring[(i + 1) % ring.length]!;
            const edge = edges.find(e => (e.start === vertex && e.end === next) || (e.end === vertex && e.start === next))!;
            const from = flat(vertex.point), along = unit(minus(flat(next.point), from)), inward = cross(normal, along);
            const plane = openings.find(opening => opening.edges.has(edge))?.normal;
            const half = edge.boundary ? 0 : edge.angle / 2 * Math.PI / 180 * (flip ? -1 : 1);
            const lean = plane ? leanAlong(plane, along, inward, normal) : half;
            return { edge, from, along, inward, lean, gap: edge.boundary ? 0 : gap / 2 / Math.cos(lean), width: width / Math.cos(lean) };
        });
    });
}

/** How far a side leans when it is cut along a plane, or 0 when that is too slanted */
function leanAlong(plane: Point3, along: Point3, inward: Point3, normal: Point3): number
{
    const way = cross(plane, along), down = -dot(way, normal);
    const lean = Math.atan2(dot(way, inward) * Math.sign(down), Math.abs(down));
    return Math.abs(lean) > STEEPEST ? 0 : lean;
}

//// THE PANELS ////

/** The panels of the faces of a mesh. Throws when the faces can not be framed at all
 *  @param mm how many millimetres there are in a model unit */
export function panelize(topology: Topology, options: PanelizeOptions, mm = 1): Panelized
{
    const { width, gap = 0, corner = 'mitre', boundary = 'flat', flip = false, skip } = options;
    const flatness = options.flatness ?? 0.5 / mm, same = options.same ?? 0.5 / mm, tolerance = 1e-6 * width;
    const skipped = new Set<TopologyFace>(skip === undefined ? [] : topology.faces(skip as any));
    checkFaces(topology, skipped, flatness);

    // those that are skipped are worked out too: the others are trimmed as if they were there, so that
    // leaving a panel out does not change the sort of its neighbours
    const faces = topology.faces(f => f.planarity <= flatness);
    const openings = boundary === 'flat' ? flatOpenings(topology, flatness) : [];
    const normalOf = (face: TopologyFace): Point3 => flip ? plus([0, 0, 0], face.normal, -1) : face.normal;
    const sides = new Map(faces.map(face => [face, sidesOf(face, normalOf(face), openings, { width, gap, flip })]));

    const leans = faces.filter(face => !skipped.has(face)).flatMap(face => sides.get(face)!).flat().map(side => Math.abs(side.lean));
    const depth = options.depth ?? leans.reduce((least, lean) => Math.min(least, (options.stock! - width * Math.tan(lean)) * Math.cos(lean)), options.stock!);
    if (!(depth > 0)) { throw new Error(`Make.panelize(): timber of ${width} x ${options.stock} is too low for a side that leans ${degrees(Math.max(...leans)).toFixed(1)}°`); }

    const small: TopologyFace[] = [];
    const all = faces.flatMap((face): Panel[] =>
    {
        const panel = frame(face, sides.get(face)!, normalOf(face), { width, depth, corner, boards: boardsOf(options.boards, face), tolerance });
        if (!panel && !skipped.has(face)) { small.push(face); }
        return panel ? [panel] : [];
    });
    standOn(all, openings, normalOf, tolerance);
    const overlaps = trimTips(topology, all, gap, normalOf, tolerance).filter(face => !skipped.has(face));

    const panels = all.filter(({ face }) => !skipped.has(face));
    nameTypes(panels, same, mm);
    panels.forEach(panel => finish(panel, sides.get(panel.face)!, normalOf(panel.face), { width, depth, gap, tolerance }));
    nameStuds(panels, same);
    nameBoards(panels, same, mm);
    const list = (of: TopologyFace[]): string => `${of.slice(0, 6).map(f => f.id).join(', ')}${of.length > 6 ? ', ...' : ''}`;
    return {
        panels, depth,
        issues: [
            ...(small.length ? [{ code: 'small' as const, faces: small, message: `${small.length} face(s) are too small for beams of ${width} x ${Number(depth.toFixed(1))} with their boards, and have no panel: ${list(small)}` }] : []),
            ...(overlaps.length ? [{ code: 'overlap' as const, faces: overlaps, message: `beams run into each other in or around ${overlaps.length} face(s): ${list(overlaps)}` }] : []),
        ],
    };
}

/** Stops at what can not be framed, and says where */
function checkFaces(topology: Topology, skipped: Set<TopologyFace>, flatness: number): void
{
    const refuse = (elements: TopologySet<any>, message: string): void =>
    {
        if (elements.length) { throw new Error(`Make.panelize(): ${message}: ${elements.slice(0, 6).map(e => e.id).join(', ')}${elements.length > 6 ? ', ...' : ''}`); }
    };
    if (topology.faces().every(f => skipped.has(f))) { throw new Error(`Make.panelize(): there are no faces to make panels of. Lines around flat regions can become faces with topology({ rooms: true })`); }
    refuse(topology.faces(f => !skipped.has(f) && !(f.planarity <= flatness)), `these faces are not flat. Divide them in triangles, or allow more with { flatness }`);
    refuse(topology.edges(e => e.curved && e.faces().some(f => !skipped.has(f))), `these edges of faces are curved`);
    refuse(topology.edges(e => e.faces().length > 2), `these edges have more than two faces`);
    refuse((topology.check().find(issue => issue.code === 'winding')?.elements ?? []) as any, `the faces on both sides of these edges look in opposite directions. Turn one around`);
}

/** What boards a face gets */
function boardsOf(boards: PanelizeOptions['boards'], face: TopologyFace): { outside: number, inside: number, square: boolean, sheet?: [number, number] }
{
    const given = typeof boards === 'function' ? boards(face) : boards;
    const { outside = 0, inside = 0, edges = 'bevel', sheet } = typeof given === 'object' ? given ?? {} : { outside: given ?? 0 } as Exclude<PanelBoards, number>;
    if (![outside, inside].every(t => Number.isFinite(t) && t >= 0)) { throw new Error(`Make.panelize(): boards are a thickness, or { outside, inside }, got ${JSON.stringify(given)}`); }
    if (!['bevel', 'square'].includes(edges)) { throw new Error(`Make.panelize(): the edges of boards are 'bevel' or 'square', got '${edges}'`); }
    if (sheet !== undefined && !(Array.isArray(sheet) && sheet.length === 2 && sheet.every(x => Number.isFinite(x) && x > 0))) { throw new Error(`Make.panelize(): the sheet of boards is its [length, width], got ${JSON.stringify(sheet)}`); }
    return { outside, inside, square: edges === 'square', sheet };
}

/** A beam between two faces of four corners, with how it is cut */
function beamOf(edge: TopologyEdge | null, outside: PanelBeam['outside'], inside: PanelBeam['inside'], along: Point3, normal: Point3, { lean, width, depth, tolerance }: { lean: number, width: number, depth: number, tolerance: number }): PanelBeam
{
    const { tan, cos } = Math, face = width / cos(lean), side = depth / cos(lean);
    const all = [...outside, ...inside].map(p => dot(minus(p, outside[0]), along));
    const cut = (a: number, b: number, sign: 1 | -1): PanelEnd =>
    {
        const across = minus(outside[b]!, outside[a]!), down = minus(inside[a]!, outside[a]!);
        const over = sign * dot(across, along), under = sign * dot(down, along);
        return {
            mitre: degrees(Math.atan2(over, face)), across: over, slope: degrees(Math.atan2(under, side)), down: under,
            tilt: degrees(Math.asin(Math.abs(dot(unit(cross(across, down)), normal)))) * (Math.sign(under) || 1), trim: 0,
        };
    };
    const faces = between(outside, inside, tolerance);
    return {
        type: '', mirrored: false, edge, length: Math.max(...all) - Math.min(...all), outer: all[1]!, bevel: degrees(lean), lean: depth * tan(lean),
        face, side, stock: side + width * tan(Math.abs(lean)), ends: [cut(0, 3, 1), cut(1, 2, -1)], volume: volumeOf(faces), outside, inside, faces,
    };
}

/** The beams and boards of one panel, or null when they do not fit */
function frame(face: TopologyFace, loops: Side[][], normal: Point3, { width, depth, corner, boards, tolerance }: { width: number, depth: number, corner: 'mitre' | 'butt', boards: ReturnType<typeof boardsOf>, tolerance: number }): Panel | null
{
    const depths = [0, depth];
    const drop = (p: Point3, deep: number): Point3 => plus(p, normal, -deep);
    const cornersOf = (loops: Side[][], by: 'mitre' | 'butt', depths: number[]): Corner[][] =>
        loops.map(sides => sides.map((side, i) => cornerOf(sides[(i + sides.length - 1) % sides.length]!, side, normal, by, depths)));
    const corners = cornersOf(loops, corner, depths);

    const beams = loops.flatMap((sides, l) => sides.map((side, i): PanelBeam | null =>
    {
        const start = corners[l]![i]!, end = corners[l]![(i + 1) % sides.length]!;
        const ring = (deep: number): PanelBeam['outside'] =>
            [start('start', deep, false), end('end', deep, false), end('end', deep, true), start('start', deep, true)].map(p => drop(p, deep)) as PanelBeam['outside'];
        const outside = ring(0), inside = ring(depth);
        const x = (p: Point3): number => dot(minus(p, side.from), side.along);
        if ([outside, inside].some(([a, b, c, d]) => x(b) - x(a) <= tolerance || x(c) - x(d) <= tolerance)) { return null; }

        return beamOf(side.edge, outside, inside, side.along, normal, { lean: side.lean, width, depth, tolerance });
    }));
    if (beams.some(beam => !beam)) { return null; }

    // a board: the sides of the face going on outward or inward, whichever beam runs through behind it
    const boardOn = (side: PanelBoard['side'], thickness: number): PanelBoard | null =>
    {
        const [top, bottom] = side === 'outside' ? [-thickness, 0] : [depth, depth + thickness];
        // square edges are where the joint is furthest in
        const straight = (of: Side): Side => ({ ...of, lean: 0, gap: Math.max(offsetOf(of, top), offsetOf(of, bottom)) });
        const around = boards.square ? loops.map(sides => sides.map(straight)) : loops;
        const points = cornersOf(around, 'mitre', [top, bottom]);
        const outline = (l: number, deep: number): Point3[] =>
            around[l]!.flatMap((_, i) => (['end', 'start'] as const).map(end => drop(points[l]![i]!(end, deep, false), deep)));
        const fits = around.every((sides, l) => [top, bottom].every(deep =>
        {
            const ring = outline(l, deep);
            return sides.every((of, i) => dot(minus(ring[(2 * i + 2) % ring.length]!, ring[2 * i + 1]!), of.along) > tolerance);
        }));
        if (!fits) { return null; }
        const [plate, ...holes] = around.map((_, l) => between(outline(l, top), outline(l, bottom), tolerance));
        return {
            type: '', mirrored: false, side, thickness, outline: [], edges: [], length: 0, width: 0, area: 0, faces: plate!,
            // a hole runs the other way round: its volume is below zero until it is turned
            volume: [plate!, ...holes].reduce((sum, faces) => sum + volumeOf(faces), 0),
            holes: holes.map(hole => hole.map(ring => [...ring].reverse())),
        };
    };
    const made = (['outside', 'inside'] as const).filter(side => boards[side]).map(side => boardOn(side, boards[side]));
    if (made.includes(null)) { return null; }

    const convex = loops.length === 1 && loops[0]!.every((side, i, sides) => dot(cross(side.along, sides[(i + 1) % sides.length]!.along), normal) > -1e-9);
    const inner = cornersOf(loops, 'mitre', depths);
    const free = depths.map(deep => inner.map(corners => corners.flatMap(corner => (['end', 'start'] as const).map(end => drop(corner(end, deep, true), deep))))) as Panel['free'];
    return { type: '', mirrored: false, face, beams: beams as PanelBeam[], studs: [], boards: made as PanelBoard[], convex, free, sheet: boards.sheet };
}

/** Divides the boards that are larger than a sheet, and measures them all */
function finish(panel: Panel, loops: Side[][], normal: Point3, { width, depth, gap, tolerance }: { width: number, depth: number, gap: number, tolerance: number }): void
{
    const { free, boards, sheet } = panel;
    if (sheet && boards.length)
    {
        // the ways seams can run, by the sorts of the beams: equal panels are divided alike, wherever they start
        const ways = loops.flat().map((side, i) => ({ along: side.along, beam: panel.beams[i]! }))
            .sort((a, b) => Number(a.beam.type) - Number(b.beam.type) || Number(a.beam.mirrored) - Number(b.beam.mirrored)).map(({ along }) => along);
        const { pieces, studs } = divide({ free, boards, sides: ways, normal, width, sheet, gap, tolerance });
        panel.boards = boards.flatMap((board, i) => pieces[i]!.length === 1 ? [board] : pieces[i]!.map(piece =>
            ({ ...board, ...piece, volume: volumeOf(piece.faces) - piece.holes.reduce((sum, hole) => sum + volumeOf(hole), 0) })));
        panel.studs = studs.map(({ outside, inside, along }) => beamOf(null, outside, inside, along, normal, { lean: 0, width, depth, tolerance }));
    }
    panel.boards.forEach(board => measureBoard(board, normal, sheet));
}

/** What there is to say of a board as it is in the end, trimmed and all */
function measureBoard(board: PanelBoard, normal: Point3, sheet?: [number, number]): void
{
    const flat = board.faces.map(face => { const area = areaVector(face); return { face, size: size(area), normal: unit(area) }; });
    const [large] = flat.filter(f => Math.abs(dot(f.normal, normal)) > 1 - 1e-9).sort((a, b) => b.size - a.size);
    board.outline = large!.face;
    const { outline, thickness } = board;
    const near = (a: Point3, b: Point3): boolean => size(minus(a, b)) < 1e-6 * thickness;
    board.edges = outline.map((p, i) =>
    {
        const q = outline[(i + 1) % outline.length]!;
        const beside = flat.find(f => f !== large && f.face.some(a => near(a, p)) && f.face.some(a => near(a, q)));
        const lean = beside ? -Math.asin(Math.max(-1, Math.min(1, dot(beside.normal, large!.normal)))) : 0;
        return { length: size(minus(q, p)), bevel: degrees(lean) + 0, run: thickness * Math.tan(lean) + 0 };
    });
    // the smallest rectangle that comes out of the sheet, or else the smallest
    const around = rectangles(outline, normal), fitting = sheet ? around.filter(fitsIn(sheet, 1e-6 * thickness)) : [];
    const boxes = fitting.length ? fitting : around;
    Object.assign(board, boxes.reduce((a, b) => b.length * b.width < a.length * a.width * (1 - 1e-9) ? b : a));
    // a hole has a face in the same plane
    const open = board.holes.map(hole => hole.find(face => face.every(p => Math.abs(dot(minus(p, outline[0]!), large!.normal)) < 1e-6 * thickness))!);
    board.area = large!.size - open.reduce((sum, face) => sum + size(areaVector(face)), 0);
}

//// TRIMMING ////

/** A beam or a board */
type Piece = PanelBeam | PanelBoard;

/** What a panel has in one of its corners. A board with inward corners can not be cut here */
const piecesAt = (panel: Panel, vertex: TopologyVertex): Piece[] =>
    [...panel.beams.filter(({ edge }) => edge!.start === vertex || edge!.end === vertex), ...(panel.convex ? panel.boards : [])];

/** Cuts a piece in a corner of its panel. False when that would take half of it
 *  @param given the piece before any other trim: how much goes does not depend on the order */
function trim(piece: Piece, plane: HalfSpace, vertex: TopologyVertex, tolerance: number, given = piece.faces): boolean
{
    const over = Math.max(...given.flat().map(point => dot(plane.normal, point) - plane.at));
    if (over <= tolerance) { return true; }
    const faces = clip(piece.faces, plane, tolerance), volume = volumeOf(faces);
    if (volume < piece.volume / 2) { return false; }
    if ('ends' in piece)
    {
        const [start, end] = piece.outside;
        const at = piece.ends[size(minus(start, vertex.point)) < size(minus(end, vertex.point)) ? 0 : 1];
        at.trim = Math.max(at.trim, over);
    }
    piece.faces = faces;
    piece.volume = volume;
    return true;
}

/** Panels that touch a flat opening with a corner only end on it as well: nothing under the floor */
function standOn(panels: Panel[], openings: Opening[], normalOf: (face: TopologyFace) => Point3, tolerance: number): void
{
    openings.forEach(({ vertices, edges, normal, at }) => panels.forEach(panel =>
    {
        const side = Math.sign(at - dot(normal, panel.face.center));
        if (!side || Math.abs(dot(normal, normalOf(panel.face))) > Math.sin(STEEPEST)) { return; }
        const plane = { normal: plus([0, 0, 0], normal, side), at: at * side };
        panel.face.vertices().filter(vertex => vertices.has(vertex)).forEach(vertex =>
            piecesAt(panel, vertex).filter(piece => !('edge' in piece && edges.has(piece.edge!))).forEach(piece => trim(piece, plane, vertex, tolerance)));
    }));
}

/** A plane through a point that two panels share, with each of them on its own side: a half space for
 *  each. Null when there is none that leaves most of their beams */
function planeBetween(p: Panel, q: Panel, vertex: TopologyVertex, normalOf: (face: TopologyFace) => Point3, piecesOf: (panel: Panel) => Point3[][][], gap: number, tolerance: number): [HalfSpace, HalfSpace] | null
{
    const panels = [p, q], at = vertex.point;
    const into = panels.map(panel => inCorner(panel.face, vertex));
    // Around a hilltop: halfway the planes of the two faces, each keeps what is under it. In a saddle that
    // is not between them: there it is halfway the directions the two corners point in, or in between
    const level = minus(normalOf(q.face), normalOf(p.face)), ahead = minus(into[1]!, into[0]!);
    if (size(ahead) < 1e-6) { return null; }
    const upright = size(level) < 1e-6 ? null : unit(level), flat = unit(ahead);
    const sign = upright && dot(upright, flat) < 0 ? -1 : 1;
    const normals = [...(upright ? [upright] : []), flat, ...(upright ? [0.5, 1, 2].map(f => unit(plus(flat, upright, sign * f))) : [])];

    const options = normals.flatMap((normal): Array<{ halves: [HalfSpace, HalfSpace], lost: number }> =>
    {
        const [a, b] = into.map(way => dot(normal, way)) as [number, number];
        if (a * b >= -1e-9) { return []; }
        const halves = [a, b].map(side =>
        {
            const out = plus([0, 0, 0], normal, -Math.sign(side));
            return { normal: out, at: dot(out, at) - gap / 2 };
        }) as [HalfSpace, HalfSpace];
        const lost = panels.flatMap((panel, k) => piecesOf(panel).map(faces => { const all = volumeOf(faces); return { all, gone: all - volumeOf(clip(faces, halves[k]!, tolerance)) }; }));
        return lost.some(({ all, gone }) => gone > all / 2) ? [] : [{ halves, lost: lost.reduce((sum, { gone }) => sum + gone, 0) }];
    });
    // the first when it does, so that equal corners are cut alike; only a saddle needs a choice
    const hill = upright && options[0] && dot(upright, into[0]!) * dot(upright, into[1]!) < 0 && p.face.vertices().every(v => dot(normalOf(q.face), minus(v.point, at)) < tolerance);
    return hill ? options[0]!.halves : options.sort((a, b) => a.lost - b.lost)[0]?.halves ?? null;
}

/** The direction from a corner of a face into it, halfway its two sides */
function inCorner(face: TopologyFace, vertex: TopologyVertex): Point3
{
    const ring = face.vertices(), i = ring.indexOf(vertex);
    if (i < 0) { return unit(minus(face.center, vertex.point)); }
    const [to, from] = [ring[(i + 1) % ring.length]!, ring[(i + ring.length - 1) % ring.length]!].map(v => unit(minus(v.point, vertex.point))) as [Point3, Point3];
    // across the side that goes on from here, which is also right for an inward corner
    return unit(cross(face.normal, minus(to, from)));
}

/** Cuts off the tips of beams that run into a panel they are not next to. Gives the faces where that is
 *  not enough */
function trimTips(topology: Topology, panels: Panel[], gap: number, normalOf: (face: TopologyFace) => Point3, tolerance: number): TopologyFace[]
{
    const panelOf = new Map(panels.map(panel => [panel.face, panel]));
    const wrong = new Set<TopologyFace>();
    // as they were before any of this: what is cut does not depend on the order
    const given = new Map<Piece, Point3[][]>(panels.flatMap(panel => [...panel.beams, ...panel.boards]).map(piece => [piece, piece.faces]));
    const overlap = (a: Piece, b: Piece, of: (piece: Piece) => Point3[][]): boolean =>
        shared(of(a), of(b), tolerance) > SHARED * Math.min(a.volume, b.volume);

    topology.vertices().forEach(vertex =>
    {
        const around = vertex.faces().flatMap(face => panelOf.get(face) ?? []);
        around.forEach((p, i) => around.slice(i + 1).forEach(q =>
        {
            const pairs = piecesAt(p, vertex).flatMap(a => piecesAt(q, vertex).map(b => [a, b] as const)).filter(([a, b]) => overlap(a, b, piece => given.get(piece)!));
            if (!pairs.length) { return; }

            const plane = planeBetween(p, q, vertex, normalOf, panel => piecesAt(panel, vertex).filter(piece => pairs.some(pair => pair.includes(piece))).map(piece => given.get(piece)!), gap, tolerance);
            const sides = plane ? plane.map((half, k) =>
                piecesAt([p, q][k]!, vertex).filter(piece => pairs.some(pair => pair.includes(piece))).every(piece => trim(piece, half, vertex, tolerance, given.get(piece)!))) : [false];
            if (sides.includes(false) || pairs.some(([a, b]) => overlap(a, b, piece => piece.faces))) { wrong.add(p.face); wrong.add(q.face); }
        }));
    });

    // in a face with inward corners beams that are not next to each other can meet
    panels.filter(panel => panel.beams.length > 3 || panel.face.holes().length).forEach(panel =>
    {
        const { beams } = panel;
        if (beams.some((a, i) => beams.slice(i + 1).some(b => overlap(a, b, piece => piece.faces)))) { wrong.add(panel.face); }
    });
    return [...wrong];
}

//// WHAT IS THE SAME ////

/** Gives beams and panels that are the same one name, and finds which are mirrored
 *  @param mm how many millimetres there are in a model unit: the order they are named in does not depend on it */
function nameTypes(panels: Panel[], same: number, mm: number): void
{
    const sizes = (beam: PanelBeam, [a, b]: [PanelEnd, PanelEnd]): number[] => [beam.outer, beam.lean, a.across, a.down, a.trim, b.across, b.down, b.trim];
    const close = (a: number[], b: number[]): boolean => a.every((x, i) => Math.abs(x - b[i]!) <= same);

    // the longest first. Only beams of about the same length are held next to each other
    const beams = panels.flatMap(panel => panel.beams).sort((a, b) => Math.round(b.outer * mm * 1000) - Math.round(a.outer * mm * 1000));
    const kinds: Array<{ sizes: number[], equal: boolean }> = [];
    let first = 0;
    beams.forEach(beam =>
    {
        const own = sizes(beam, beam.ends), other = sizes(beam, [beam.ends[1], beam.ends[0]]);
        const near = kinds.slice(first).findIndex(kind => kind.sizes[0]! <= beam.outer + same);
        first = near < 0 ? kinds.length : first + near;
        const among = kinds.slice(first);
        const as = among.findIndex(kind => close(kind.sizes, own)), mirror = as < 0 ? among.findIndex(kind => close(kind.sizes, other)) : -1;
        const kind = as >= 0 ? as : mirror;
        beam.type = `${kind >= 0 ? first + kind + 1 : kinds.push({ sizes: own, equal: close(own, other) })}`;
        beam.mirrored = mirror >= 0;
    });

    // a panel is the beams around it, wherever you start
    const hand = (beam: PanelBeam, turned: boolean): string => kinds[Number(beam.type) - 1]!.equal ? beam.type : `${beam.type}${beam.mirrored !== turned ? 'm' : ''}`;
    const around = (names: string[]): string => names.map((_, i) => [...names.slice(i), ...names.slice(0, i)].join(' ')).sort()[0]!;
    const described = panels.map(panel => ({
        panel,
        own: around(panel.beams.map(beam => hand(beam, false))),
        other: around([...panel.beams].reverse().map(beam => hand(beam, true))),
    }));
    const letters = new Map<string, string>(), area = (panel: Panel): number => Math.round(panel.face.area * mm * mm * 1000);
    described.sort((a, b) => area(b.panel) - area(a.panel) || a.panel.face.index - b.panel.face.index).forEach(({ panel, own, other }) =>
    {
        panel.mirrored = !letters.has(own) && letters.has(other);
        const key = panel.mirrored ? other : own;
        if (!letters.has(key)) { letters.set(key, letterOf(letters.size)); }
        panel.type = letters.get(key)!;
    });
}

/** The same for studs, S1, S2 ... A stud is square: it can be turned over and end for end */
function nameStuds(panels: Panel[], same: number): void
{
    const close = (a: number[], b: number[]): boolean => a.every((x, i) => Math.abs(x - b[i]!) <= same);
    const sizes = (outer: number, [a, b]: [PanelEnd, PanelEnd], over: number, under: number, swap: boolean): number[] =>
    {
        // along another of its four long edges
        const length = outer - (over < 0 ? a.across + b.across : 0) - (under < 0 ? a.down + b.down : 0);
        const ends = [a, b].map(end => [end.across * over, end.down * under]);
        return [length, ...(swap ? ends.reverse() : ends).flat()];
    };
    const kinds: number[][] = [], round = (x: number): number => Math.round(x / same);
    panels.flatMap(panel => panel.studs).sort((a, b) => round(b.length) - round(a.length)).forEach(stud =>
    {
        // turned around one of its three axes; its mirror images are those with one change more
        const turned = ([[1, 1, false], [-1, -1, false], [-1, 1, true], [1, -1, true]] as const).map(([over, under, swap]) => sizes(stud.outer, stud.ends, over, under, swap));
        const images = ([[1, 1, true], [-1, -1, true], [-1, 1, false], [1, -1, false]] as const).map(([over, under, swap]) => sizes(stud.outer, stud.ends, over, under, swap));
        const as = kinds.findIndex(kind => turned.some(own => close(kind, own))), mirror = as < 0 ? kinds.findIndex(kind => images.some(own => close(kind, own))) : -1;
        stud.type = `S${Math.max(as, mirror) >= 0 ? Math.max(as, mirror) + 1 : kinds.push(turned[0]!)}`;
        stud.mirrored = mirror >= 0;
    });
}

/** The same for boards, by their outline, how far their edges go in and where their holes are */
function nameBoards(panels: Panel[], same: number, mm: number): void
{
    interface Kind { type: string, thickness: number, around: number[][], volume: number }
    // at each corner: on to the next one and the one after that, the edge to the next, and across to the holes
    const walk = (points: Point3[], runs: number[], holes: Point3[]): number[][] => points.map((p, i) =>
        [points[(i + 1) % points.length]!, points[(i + 2) % points.length]!].map(q => size(minus(q, p)))
            .concat(runs[i]!, holes.reduce((sum, hole) => sum + size(minus(hole, p)), 0)));
    const close = (a: number[][], b: number[][]): boolean => a.length === b.length
        && a.some((_, turn) => b.every((sizes, i) => sizes.every((x, k) => Math.abs(x - a[(i + turn) % a.length]![k]!) <= same)));
    const kinds: Kind[] = [];
    const round = (area: number): number => Math.round(area * mm / same);
    panels.flatMap(panel => panel.boards).sort((a, b) => round(b.area) - round(a.area)).forEach(board =>
    {
        const { outline, thickness, volume } = board, runs = board.edges.map(edge => edge.run);
        const holes = board.holes.map(hole => centerOf(hole.flat()));
        const around = walk(outline, runs, holes);
        // the other way round, the edge that came before a corner follows it
        const other = walk([...outline].reverse(), runs.map((_, i) => runs[(2 * runs.length - 2 - i) % runs.length]!), holes);
        const among = kinds.filter(kind => Math.abs(kind.thickness - thickness) <= 1e-9
            && Math.abs(kind.volume - volume) <= 4 * same * thickness * Math.sqrt(board.area));
        const as = among.find(kind => close(kind.around, around)), mirror = as ? undefined : among.find(kind => close(kind.around, other));
        if (!as && !mirror) { kinds.push({ type: `B${kinds.length + 1}`, thickness, around, volume }); }
        board.type = (as ?? mirror ?? kinds.at(-1)!).type;
        // with square edges it is the same board turned over
        board.mirrored = !!mirror && runs.some(run => Math.abs(run) > same);
    });
}

/** A, B, ... Z, AA, AB ... */
const letterOf = (i: number): string => (i < 26 ? '' : letterOf(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + i % 26);

/** Sizes to a tenth of a millimetre, whatever the unit of the model; angles to a tenth of a degree
 *  @param mm how many millimetres there are in a model unit */
const rounding = (mm: number): { size: (x: number) => number, angle: (x: number) => number } =>
{
    const decimals = Math.max(0, Math.ceil(Math.log10(mm) - 1e-9) + 1);
    return { size: x => Number(x.toFixed(decimals)) + 0, angle: x => Number(x.toFixed(1)) + 0 };
};

/** A row per sort of beam, for a table. The studs last
 *  @param mm how many millimetres there are in a model unit */
export function cutList(panels: Panel[], mm = 1): Array<Record<string, string | number>>
{
    const { size: round, angle } = rounding(mm), ANGLES = ['mitre', 'slope', 'tilt'];
    const sorts = panels.flatMap(panel => [...panel.beams, ...panel.studs]).reduce((all, beam) =>
        all.set(beam.type, [...(all.get(beam.type) ?? []), beam]), new Map<string, PanelBeam[]>());
    return [...sorts.entries()].sort((a, b) => Number(a[0].startsWith('S')) - Number(b[0].startsWith('S')) || Number(a[0].replace('S', '')) - Number(b[0].replace('S', ''))).map(([type, beams]) =>
    {
        const beam = beams.find(b => !b.mirrored)!;
        return {
            beam: type, pieces: beams.length, mirrored: beams.filter(b => b.mirrored).length,
            length: round(beam.length), outer: round(beam.outer), stock: round(beam.stock),
            bevel: angle(beam.bevel), lean: round(beam.lean),
            ...Object.fromEntries(beam.ends.flatMap((end, i) => (['mitre', 'across', 'slope', 'down', 'tilt', 'trim'] as const).map(key => [`${key} ${i + 1}`, (ANGLES.includes(key) ? angle : round)(end[key])]))),
        };
    });
}

/** A row per sort of board, for a table
 *  @param mm how many millimetres there are in a model unit */
export function boardList(panels: Panel[], mm = 1): Array<Record<string, string | number>>
{
    const { size: round, angle } = rounding(mm);
    const sorts = panels.flatMap(panel => panel.boards).reduce((all, board) =>
        all.set(board.type, [...(all.get(board.type) ?? []), board]), new Map<string, PanelBoard[]>());
    return [...sorts.entries()].sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1))).map(([type, boards]) =>
    {
        const board = boards.find(b => !b.mirrored)!;
        // every angle once, with its size over the thickness
        const bevels = new Map(board.edges.map(edge => [angle(edge.bevel), round(edge.run)]));
        return {
            board: type, pieces: boards.length, mirrored: boards.filter(b => b.mirrored).length, side: [...new Set(boards.map(b => b.side))].join(', '),
            thickness: round(board.thickness), length: round(board.length), width: round(board.width), corners: board.outline.length,
            bevels: [...bevels.keys()].join(', '), runs: [...bevels.values()].join(', '),
        };
    });
}
