/**
 *  circles.ts
 *    Finds the circles in a flat drawing or part, to dimension their diameters
 *    (Annotator.autoDimCircles).
 *
 *    The two kernels draw a circle differently. On brep it is an Edge that knows it is a circle, or
 *    a Wire of the arcs it was cut into. On mesh it is a Curve: of arcs when it was drawn as a
 *    circle, of short straight lines when it is the edge of a solid, with its corners on the circle.
 *    The projection of a mesh may miss one of those lines: that is still a circle.
 */

/** A circle that lies flat on the XY plane, and the shape that draws it */
export interface FlatCircle
{
    x: number
    y: number
    z: number
    diameter: number
    shape: any
}

type XYZ = [number, number, number];

/** The longest side of a polygon that is read as a circle, seen from its middle: that of a
 *  polygon with 12 sides. A hexagon or an octagon is a shape of its own. */
const MAX_SIDE_DEGREES = 30;

/** How far a corner may lie from the circle, as a part of its radius */
const TOLERANCE = 1e-3;

/** The circles that `shape` draws: itself, or the holes in it. Only those flat on XY. */
export function circlesOf(shape: any): Array<FlatCircle>
{
    const holes: Array<any> = shape?.holes?.() ?? []; // a flat face or region
    const outline = shape?.type === 'Polygon' ? shape.toCurve() : shape;
    return [outline, ...holes]
        .map(circleOf)
        .filter((circle): circle is FlatCircle => circle !== null);
}

/** Whether both ends of a line lie on the circle: it is one of the sides it is drawn with */
export function isSideOf(line: any, circle: FlatCircle): boolean
{
    return [line.start(), line.end()]
        .every(p => Math.abs(Math.hypot(p.x - circle.x, p.y - circle.y) - circle.diameter / 2) <= circle.diameter * TOLERANCE);
}

/** The circle that a curve draws, or null when it is anything else */
function circleOf(shape: any): FlatCircle | null
{
    const found = (typeof shape?.spanParams === 'function')
        ? circleOfCurve(shape)
        : circleOfEdges(shape);
    return found ? { ...found, shape } : null;
}

/** A brep Edge or Wire: circles and arcs that go round once */
function circleOfEdges(shape: any): Omit<FlatCircle, 'shape'> | null
{
    if (!['Edge', 'Wire'].includes(shape?.type)) return null;
    const edges: Array<any> = (shape.type === 'Wire') ? shape.edges().toArray() : [shape];
    if (!edges.every(edge => ['Circle', 'Arc'].includes(edge.edgeType()))) return null;

    const box = shape.bbox();
    const diameter = edges.reduce((length, edge) => length + edge.length(), 0) / Math.PI;
    const round = [box.width() - diameter, box.depth() - diameter, box.height()] // flat on XY
        .every(difference => Math.abs(difference) <= diameter * TOLERANCE);
    if (!round) return null;
    const { x, y, z } = box.center();
    return { x, y, z, diameter };
}

/** A mesh Curve */
function circleOfCurve(curve: any): Omit<FlatCircle, 'shape'> | null
{
    const spans: Array<any> = curve.spanParams();
    if (spans.every(span => span.kind === 'arc')) return curve.isClosed() ? circleOfArcs(spans) : null;
    if (spans.every(span => span.kind === 'line'))
    {
        const corners = spans.map(span => span.start);
        return circleOfCorners(curve.isClosed() ? corners : [...corners, spans.at(-1).end]);
    }
    return null;
}

/** Arcs that share their middle and radius */
function circleOfArcs(arcs: Array<{ center: XYZ, radius: number, start: XYZ, mid: XYZ }>): Omit<FlatCircle, 'shape'> | null
{
    const { center: [x, y, z], radius } = arcs[0]!;
    const same = arcs.every(arc =>
        Math.abs(arc.radius - radius) <= radius * TOLERANCE
        && Math.hypot(arc.center[0] - x, arc.center[1] - y, arc.center[2] - z) <= radius * TOLERANCE
        && [arc.start, arc.mid].every(p => Math.abs(p[2] - z) <= radius * TOLERANCE));
    return same ? { x, y, z, diameter: 2 * radius } : null;
}

/** Corners that all lie on one circle, with no long side between them, nor from the last to the first */
function circleOfCorners(corners: Array<XYZ>): Omit<FlatCircle, 'shape'> | null
{
    if (corners.length < 360 / MAX_SIDE_DEGREES) return null;
    const third = Math.floor(corners.length / 3);
    const middle = middleThrough(corners[0]!, corners[third]!, corners[2 * third]!);
    if (!middle) return null;

    const [x, y] = middle;
    const z = corners[0]![2];
    const radius = Math.hypot(corners[0]![0] - x, corners[0]![1] - y);
    const halfSide = MAX_SIDE_DEGREES / 2 * Math.PI / 180;
    const longest = 2 * radius * Math.sin(halfSide) * (1 + TOLERANCE);
    // all the way round, not a nearly straight piece of a very large circle
    const around = [0, 1]
        .map(axis => corners.map(corner => corner[axis]!))
        .every(values => Math.max(...values) - Math.min(...values) >= 2 * radius * Math.cos(halfSide) * (1 - TOLERANCE));
    const round = around && corners.every((corner, i) =>
    {
        const next = corners[(i + 1) % corners.length]!;
        return Math.abs(Math.hypot(corner[0] - x, corner[1] - y) - radius) <= radius * TOLERANCE
            && Math.abs(corner[2] - z) <= radius * TOLERANCE
            && Math.hypot(next[0] - corner[0], next[1] - corner[1]) <= longest;
    });
    return round ? { x, y, z, diameter: 2 * radius } : null;
}

/** The middle of the circle through three points on the XY plane; null when they are on one line */
function middleThrough(a: XYZ, b: XYZ, c: XYZ): [number, number] | null
{
    const [bx, by, cx, cy] = [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]];
    const d = 2 * (bx * cy - by * cx);
    const [bb, cc] = [bx * bx + by * by, cx * cx + cy * cy];
    if (Math.abs(d) <= 1e-9 * Math.max(bb, cc)) return null;
    return [a[0] + (cy * bb - by * cc) / d, a[1] + (bx * cc - cx * bb) / d];
}
