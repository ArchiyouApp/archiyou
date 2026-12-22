/**
 *  layout/geometry.ts
 *
 *  The 2D pieces every annotation layout is made of: the outline of a model, how far a ray
 *  travels to leave it, boxes and how far they overlap, and the two ways of pulling things that
 *  overlap apart — along a line (dimension values in a row) and in the plane (callout texts).
 *
 *  Pure, and in a y-DOWN space: screen pixels in the viewer, SVG units on paper.
 */

export interface XY { x:number, y:number }

/** A box by its top-left corner and size */
export interface Rect { x:number, y:number, width:number, height:number }

/** A box by its sides */
export interface Bounds { minX:number, minY:number, maxX:number, maxY:number }

/** Convex hull, counter-clockwise in a y-down space (Andrew's monotone chain) */
export function convexHull(points:Array<XY>):Array<XY>
{
    const sorted = points
        .filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
        .map(p => ({ x: p.x, y: p.y }))
        .sort((a, b) => a.x - b.x || a.y - b.y);
    if(sorted.length < 3){ return sorted }

    const cross = (o:XY, a:XY, b:XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const half = (list:Array<XY>) => list.reduce((chain:Array<XY>, p) =>
    {
        const kept = [...chain];
        while(kept.length >= 2 && cross(kept[kept.length - 2]!, kept[kept.length - 1]!, p) <= 0){ kept.pop() }
        kept.push(p);
        return kept;
    }, []);

    const lower = half(sorted);
    const upper = half([...sorted].reverse());
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The sides of a set of points */
export function boundsOf(points:Array<XY>):Bounds
{
    const xs = points.map(p => p.x);
    const ys = points.map(p => p.y);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** Both boxes in one; either may be missing */
export function unionOf(a:Bounds|null, b:Bounds|null):Bounds|null
{
    if(!a || !b){ return a ?? b }
    return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
             maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

/** The sides of a box of `width` by `height` centred on `at` and turned by `degrees` */
export function turnedBoxBounds(at:XY, width:number, height:number, degrees:number = 0):Bounds
{
    const a = degrees * Math.PI / 180;
    const hw = (Math.abs(Math.cos(a)) * width + Math.abs(Math.sin(a)) * height) / 2;
    const hh = (Math.abs(Math.sin(a)) * width + Math.abs(Math.cos(a)) * height) / 2;
    return { minX: at.x - hw, minY: at.y - hh, maxX: at.x + hw, maxY: at.y + hh };
}

/** The sides of a set of points, each grown by `reach` all round */
export function reachOf(points:Array<XY>, reach:number = 0):Bounds
{
    const b = boundsOf(points);
    return { minX: b.minX - reach, minY: b.minY - reach, maxX: b.maxX + reach, maxY: b.maxY + reach };
}

/** The corners of a box, for an outline */
export function cornersOf(b:Rect):Array<XY>
{
    return [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y },
            { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }];
}

/** How far a ray from `from` along `dir` travels before it leaves the hull. Infinity when it
 *  does not cross it, which is a start outside the hull. */
export function exitDistance(hull:Array<XY>, from:XY, dir:XY):number
{
    if(hull.length < 2){ return 0 }
    return hull.reduce((nearest, p, i) =>
    {
        const q = hull[(i + 1) % hull.length]!;
        const ex = q.x - p.x;
        const ey = q.y - p.y;
        const den = dir.x * ey - dir.y * ex;
        if(Math.abs(den) < 1e-12){ return nearest }
        const wx = p.x - from.x;
        const wy = p.y - from.y;
        const t = (wx * ey - wy * ex) / den;      // along the ray
        const s = (wx * dir.y - wy * dir.x) / den; // along the hull's side
        return (t > 1e-9 && s >= -1e-9 && s <= 1 + 1e-9) ? Math.min(nearest, t) : nearest;
    }, Infinity);
}

/** The point of a box nearest to `p`: where a leader from `p` meets it */
export function nearestOnBox(b:Rect, p:XY):XY
{
    return {
        x: Math.min(Math.max(p.x, b.x), b.x + b.width),
        y: Math.min(Math.max(p.y, b.y), b.y + b.height),
    };
}

/** How far two boxes overlap along x and y, `pad` included. Both positive is an overlap. */
export function overlapOf(a:Rect, b:Rect, pad:number = 0):{ x:number, y:number }
{
    return {
        x: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + pad,
        y: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + pad,
    };
}

export function overlaps(a:Rect, b:Rect, pad:number = 0):boolean
{
    const o = overlapOf(a, b, pad);
    return o.x > 0 && o.y > 0;
}

/** Whether the segment from `a` to `b` runs through a box, its sides moved in by `inset`
 *  (Liang-Barsky): a line that only touches it does not */
export function crossesBox(a:XY, b:XY, box:Rect, inset:number = 0):boolean
{
    const [x0, x1] = [box.x + inset, box.x + box.width - inset];
    const [y0, y1] = [box.y + inset, box.y + box.height - inset];
    if(x0 >= x1 || y0 >= y1){ return false }
    // wholly to one side of it, as most are
    if(Math.max(a.x, b.x) < x0 || Math.min(a.x, b.x) > x1 || Math.max(a.y, b.y) < y0 || Math.min(a.y, b.y) > y1){ return false }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // each side as p * t <= q; the part of the segment inside all four is [t0, t1]
    const sides:Array<[number, number]> = [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]];
    const range = sides.reduce((r:[number, number]|null, [p, q]) =>
    {
        if(!r){ return null }
        if(Math.abs(p) < 1e-12){ return (q < 0) ? null : r }
        const t = q / p;
        return (p < 0) ? [Math.max(r[0], t), r[1]] : [r[0], Math.min(r[1], t)];
    }, [0, 1]);
    return !!range && range[0] < range[1];
}

/** The boxes and lines that reach into an area: the only ones a text placed inside it can
 *  cover. A pass that tries many places for one text weighs each against these only. */
export function nearArea(area:Bounds, boxes:Array<Rect>, lines:Array<[XY, XY]>):{ boxes:Array<Rect>, lines:Array<[XY, XY]> }
{
    return {
        boxes: boxes.filter(r => r.x <= area.maxX && r.x + r.width >= area.minX && r.y <= area.maxY && r.y + r.height >= area.minY),
        lines: lines.filter(([a, b]) => Math.min(a.x, b.x) <= area.maxX && Math.max(a.x, b.x) >= area.minX
                                     && Math.min(a.y, b.y) <= area.maxY && Math.max(a.y, b.y) >= area.minY),
    };
}

/** How much of what is in the way a text covers, in text areas (and outside the bounds, the
 *  part of it that is): what a layout pass weighs the places it tries by. A line through it,
 *  or less than `linePad` from it, counts as much as a point it covers. */
export function coverOf(p:Rect, inTheWay:Array<Rect>, pad:number, bounds?:Bounds, lines:Array<[XY, XY]> = [], linePad:number = 0):number
{
    const area = Math.max(p.width * p.height, 1e-9);
    const over = inTheWay.reduce((sum, r) =>
    {
        const o = overlapOf(p, r, pad);
        // a point (an anchor) is covered or not; a box by how much
        return (o.x > 0 && o.y > 0) ? sum + Math.max(o.x * o.y / area, 0.5) : sum;
    }, 0) + lines.reduce((sum, [a, b]) => crossesBox(a, b, p, -linePad) ? sum + 0.5 : sum, 0);
    if(!bounds){ return over }

    const outX = Math.max(0, bounds.minX - p.x) + Math.max(0, p.x + p.width - bounds.maxX);
    const outY = Math.max(0, bounds.minY - p.y) + Math.max(0, p.y + p.height - bounds.maxY);
    return over + (outX * p.height + outY * p.width) / area;
}

//// PULLING APART ////

/** Things side by side along a line, as one group: what they are, where each wants its middle,
 *  and how long the group is with its gaps. */
export interface Span<T>
{
    members:Array<T>
    want:Array<number>
    size:number
}

/** Where a group along a line starts: centred on the middle of what its members want */
export function spanStart<T>(s:Span<T>):number
{
    return s.want.reduce((t, w) => t + w, 0) / s.want.length - s.size / 2;
}

/** Things side by side along a line, merged where they would overlap: each group is centred on
 *  the middle of what its members want, and merging goes on until no two groups touch. The
 *  list must be in order along the line. */
export function clusterAlong<T>(list:Array<Span<T>>, gap:number):Array<Span<T>>
{
    const touch = list.findIndex((s, n) => n < list.length - 1 && spanStart(s) + s.size + gap > spanStart(list[n + 1]!));
    if(touch < 0){ return list }
    const [a, b] = [list[touch]!, list[touch + 1]!];
    const merged = { members: [...a.members, ...b.members], want: [...a.want, ...b.want], size: a.size + gap + b.size };
    return clusterAlong([...list.slice(0, touch), merged, ...list.slice(touch + 2)], gap);
}

/** Push overlapping boxes apart, up and down, a number of rounds; inside the bounds when there
 *  are any. Moves the boxes given. `fixed` boxes are in the way but are not moved. */
export function separateBoxes(boxes:Array<Rect & { away?:number }>, pad:number, bounds?:Bounds, fixed:Array<Rect> = [], rounds:number = 60):void
{
    const clamp = (b:Rect) =>
    {
        if(!bounds){ return }
        b.x = Math.min(Math.max(b.x, bounds.minX), bounds.maxX - b.width);
        b.y = Math.min(Math.max(b.y, bounds.minY), bounds.maxY - b.height);
    };

    Array.from({ length: rounds }).forEach(() =>
    {
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b =>
        {
            const o = overlapOf(a, b, pad);
            if(o.x <= 0 || o.y <= 0){ return }
            const [upper, lower] = (a.y + a.height / 2 <= b.y + b.height / 2) ? [a, b] : [b, a];
            // two boxes that may only move away from what they keep clear of (above it: up,
            // below it: down) make room that way only; otherwise each goes half the way
            const away = (r:Rect) => (r as Rect & { away?:number }).away ?? 0;
            if(away(upper) < 0 && away(lower) < 0){ upper.y -= o.y; return }
            if(away(upper) > 0 && away(lower) > 0){ lower.y += o.y; return }
            upper.y -= o.y / 2;
            lower.y += o.y / 2;
        }));
        boxes.forEach(a => fixed.forEach(f =>
        {
            const o = overlapOf(a, f, pad);
            if(o.x <= 0 || o.y <= 0){ return }
            // a box that may only move away from what it keeps clear of goes past it that way
            const away = (a as Rect & { away?:number }).away ?? 0;
            if(away < 0){ a.y = f.y - a.height - pad; return }
            if(away > 0){ a.y = f.y + f.height + pad; return }
            a.y += (a.y + a.height / 2 <= f.y + f.height / 2) ? -o.y : o.y;
        }));
        boxes.forEach(clamp);
    });
}
