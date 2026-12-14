/**
 *  layout/dimensions.ts
 *
 *  The passes that place dimension lines, first of all: they are the most tied to the geometry,
 *  and everything placed after them keeps clear of them.
 *
 *    rows      the dimension lines outside a drawing go in rows per side, as the drawing will
 *              be read: the lines on one line (a chain) are one row, rows outwards in the order
 *              they were made, each row a fixed distance on paper further out than the last.
 *    values    the values of short dimensions that would land on each other in a row are laid
 *              out together: past the end of the row where there is room, else moved apart
 *              along it, each on a leader from its own line.
 *
 *  The work is done in the model's plane, y UP, as the dimension lines measure it: the
 *  layout's y-down coordinates are flipped on the way in and out (exactly — a negation), so a
 *  drawing comes out as it did when these were functions of their own.
 *
 *  A dimension line moves by its own offset, so a row asks the line where it would be at
 *  another one (RowLine.line) rather than working it out from outside.
 */

import type { XY, Bounds, Rect } from './geometry'
import { boundsOf, clusterAlong, spanStart } from './geometry'
import type { Freedom, LayoutPass, Placeable, Placement } from './types'
import { drawnLineParts } from './check'

type Side = 'left' | 'right' | 'bottom' | 'top'
type Row = Extract<Freedom, { kind:'row' }>

/** A dimension line as a row sees it. In the layout's y-down space. */
export interface RowLine
{
    /** Where the line is at an offset of its own units; at its current one when left out */
    line(offset?:number):{ start:XY, end:XY }
    /** The direction it stands off its measured points in */
    direction:XY
    /** Its offset, in its own units */
    offset:number
}

/** A dimension's value, as laid out in a row */
export interface ValueMetrics
{
    /** Width of the value text along the line, and its height */
    width:number
    fontSize:number
    /** The line is shorter than its value: the value goes beside it */
    small:boolean
    /** How far beside the line, in text heights */
    leaderFactor:number
}

/** Where a dimension's value went, in the model's plane (y up) */
export interface ValuePlacement
{
    /** The middle of the value text */
    at:XY
    /** Where its leader starts: the middle of the line, or the end the value was moved past */
    from:XY
}

/** The dimension lines of a drawing that run along one of its sides, in rows */
export interface Rows<T>
{
    /** Per side, the rows from the drawing outwards; each row the dimension lines on one line */
    sides:Record<Side, Array<Array<{ dim:T, coord:number }>>>
    /** Every dimension line in a row */
    stacked:Set<T>
    /** The sides of the geometry, in model units (y up) */
    edges:Bounds
}

const up = (p:XY):XY => ({ x: p.x, y: -p.y });

/** Sort dimension lines into rows per side of a drawing (see the file header). Only straight
 *  dimensions along x or y that lie outside the geometry are in a row: one across the drawing
 *  (an opening, dimensioned inside) stays where it was put.
 *
 *  @param box the geometry's box, y down
 */
export function sortIntoRows<T>(items:Array<T>, lineOf:(t:T) => RowLine|null, box:Bounds):Rows<T>
{
    const edges = { minX: box.minX, maxX: box.maxX, minY: -box.maxY, maxY: -box.minY };
    const tolerance = Math.max(edges.maxX - edges.minX, edges.maxY - edges.minY) * 1e-6 + 1e-9;
    const found = items.flatMap(dim =>
    {
        const r = lineOf(dim);
        if(!r){ return [] }
        const c = [r.direction.x, -r.direction.y];
        const axis = Math.abs(c[0]!) > 0.999 ? 'x' : Math.abs(c[1]!) > 0.999 ? 'y' : null;
        if(!axis){ return [] }
        const sign = Math.sign(axis === 'x' ? c[0]! : c[1]!);
        const { start, end } = r.line();
        const [at, to] = [up(start), up(end)];
        const coord = axis === 'x' ? at.x : at.y;
        const edge = axis === 'x' ? (sign > 0 ? edges.maxX : edges.minX) : (sign > 0 ? edges.maxY : edges.minY);
        const out = (coord - edge) * sign;
        if(out < -tolerance){ return [] }  // across the drawing
        const side:Side = axis === 'x' ? (sign > 0 ? 'right' : 'left') : (sign > 0 ? 'top' : 'bottom');
        return [{ dim, side, coord, out, span: Math.hypot(to.x - at.x, to.y - at.y) }];
    });

    const sides = { left: [], right: [], bottom: [], top: [] } as Rows<T>['sides'];
    (['left', 'right', 'bottom', 'top'] as Array<Side>).forEach(side =>
    {
        const onSide = found.filter(f => f.side === side);
        // a row: the lines that lie on one line (to a hundredth of a model unit)
        const key = (f:{ out:number }) => Math.round(f.out * 100);
        const lines = [...new Set(onSide.map(key))].map(k => onSide.filter(f => key(f) === k));
        sides[side] = lines
            .sort((a, b) => a[0]!.out - b[0]!.out || Math.max(...a.map(f => f.span)) - Math.max(...b.map(f => f.span)))
            .map(row => row.map(f => ({ dim: f.dim, coord: f.coord })));
    });
    return { sides, stacked: new Set(found.map(f => f.dim)), edges };
}

/** The offsets that put each row `spacingMm` further from the drawing than the one before it,
 *  on paper: the first `spacingMm` from the geometry. In each line's own offset units. */
export function rowOffsets<T>(rows:Rows<T>, lineOf:(t:T) => RowLine|null, unitsPerMm:number, spacingMm:number):Map<T, number>
{
    const offsets = new Map<T, number>();
    const { edges } = rows;
    (Object.entries(rows.sides) as Array<[Side, Rows<T>['sides'][Side]]>).forEach(([side, sideRows]) =>
    {
        const sign = (side === 'right' || side === 'top') ? 1 : -1;
        const edge = side === 'left' ? edges.minX : side === 'right' ? edges.maxX : side === 'bottom' ? edges.minY : edges.maxY;
        sideRows.forEach((row, i) =>
        {
            const want = edge + sign * (i + 1) * spacingMm * unitsPerMm;
            row.forEach(({ dim, coord }) =>
            {
                const r = lineOf(dim)!;
                const c = [r.direction.x, -r.direction.y];
                const along = Math.abs((side === 'left' || side === 'right') ? c[0]! : c[1]!) || 1;
                offsets.set(dim, (r.offset ?? 0) + (want - coord) * sign / along);
            });
        });
    });
    return offsets;
}

type RowItem<T> = { dim:T, lo:number, hi:number, mid:number, line:number } & ValueMetrics

/** Where the values of short dimensions go when they would land on each other (see the file
 *  header). Only the dimensions whose value moved get a placement. In the model's plane. */
export function rowValues<T>(rows:Rows<T>, lineOf:(t:T) => RowLine|null,
    valueOf:(t:T, offset?:number) => ValueMetrics|null, offsets?:Map<T, number>):Map<T, ValuePlacement>
{
    const placements = new Map<T, ValuePlacement>();
    (Object.entries(rows.sides) as Array<[Side, Rows<T>['sides'][Side]]>).forEach(([side, sideRows]) =>
    {
        const vertical = side === 'left' || side === 'right'; // the row runs along y
        const outward = (side === 'right' || side === 'top') ? 1 : -1;
        const point = (along:number, across:number) => vertical ? { x: across, y: along } : { x: along, y: across };

        sideRows.forEach(row =>
        {
            const items = row.map(({ dim }) =>
            {
                const offset = offsets?.get(dim);
                const metrics = valueOf(dim, offset);
                if(!metrics){ return null }
                const { start, end } = lineOf(dim)!.line(offset);
                const [s, e] = [up(start), up(end)];
                const [a, b] = vertical ? [s.y, e.y] : [s.x, e.x];
                return { dim, lo: Math.min(a, b), hi: Math.max(a, b), mid: (a + b) / 2,
                         line: vertical ? s.x : s.y, ...metrics };
            }).filter(Boolean).sort((p, q) => p!.lo - q!.lo) as Array<RowItem<T>>;
            if(items.length < 2){ return }

            const gap = items[0]!.fontSize * 0.25;
            const short = items.filter(i => i.small).sort((p, q) => p.mid - q.mid);
            const crowded = clusterAlong(short.map(i => ({ members: [i], want: [i.mid], size: i.width })), gap)
                .filter(c => c.members.length > 1).flatMap(c => c.members);
            if(!crowded.length){ return }

            // 1. past the end of the row
            const first = items[0]!; const last = items[items.length - 1]!;
            const pastEnd = [first, last].filter((i, n) => crowded.includes(i) && (n === 0 || i !== first));
            pastEnd.forEach(i =>
            {
                const dir = (i === first) ? -1 : 1;
                const end = (i === first) ? i.lo : i.hi;
                placements.set(i.dim, { at: point(end + dir * (2 * gap + i.width / 2), i.line), from: point(end, i.line) });
            });

            // 2. apart along the row, beside it
            const beside = short.filter(i => !pastEnd.includes(i));
            clusterAlong(beside.map(i => ({ members: [i], want: [i.mid], size: i.width })), gap).forEach(c =>
            {
                c.members.reduce((at, i) =>
                {
                    const center = at + i.width / 2;
                    if(Math.abs(center - i.mid) > gap * 1e-3)
                    {
                        const across = i.line + outward * i.fontSize * i.leaderFactor;
                        placements.set(i.dim, { at: point(center, across), from: point(i.mid, i.line) });
                    }
                    return at + i.width + gap;
                }, spanStart(c));
            });
        });
    });
    return placements;
}

//// PASSES ////

const rowOf = (p:Placeable):RowLine => p.freedom as Row;

/** The room a dimension line takes where it is: its line, and its value text around it */
function lineBox(p:Placeable, offset?:number):Rect
{
    const f = p.freedom as Row;
    const { start, end } = f.line(offset);
    const b = boundsOf([start, end]);
    return { x: b.minX - f.fontSize, y: b.minY - f.fontSize,
             width: b.maxX - b.minX + 2 * f.fontSize, height: b.maxY - b.minY + 2 * f.fontSize };
}

/** Dimension lines into rows, each row its spacing further out. Every dimension line gets a
 *  placement — the ones not in a row where they are — so later passes keep clear of them all. */
export const dimensionRowPass:LayoutPass =
{
    kind: 'row',
    place(items, context)
    {
        const f = items[0]!.freedom as Row;
        const rows = sortIntoRows(items, rowOf, boundsOf(context.outline));
        const offsets = (f.spacingMm > 0) ? rowOffsets(rows, rowOf, f.unitsPerMm, f.spacingMm) : new Map<Placeable, number>();
        return items.map(p =>
        {
            const offset = offsets.get(p);
            const placement:Placement = { id: p.id, ...lineBox(p, offset), leader: [], ...(offset !== undefined ? { offset } : {}) };
            return withDrawn(p, placement);
        });
    },
};

/** The values of short dimensions in a row, laid out together. Refines the row placements of
 *  the dimensions whose value moved: their leader runs from the line to the middle of the value. */
export const dimensionValuePass:LayoutPass =
{
    kind: 'row',
    place(items, context, placed)
    {
        const valued = items.filter(p => !!(p.freedom as Row).value);
        if(!valued.length){ return [] }

        const before = new Map(placed.map(p => [p.id, p]));
        const offsets = new Map(valued.flatMap(p =>
        {
            const offset = before.get(p.id)?.offset;
            return (offset !== undefined) ? [[p, offset] as [Placeable, number]] : [];
        }));
        const rows = sortIntoRows(valued, rowOf, boundsOf(context.outline));
        const values = rowValues(rows, rowOf, (p, offset) => (p.freedom as Row).value!(offset), offsets);

        return [...values.entries()].map(([p, v]):Placement =>
        {
            const m = (p.freedom as Row).value!(offsets.get(p))!;
            const at = up(v.at);
            const text = { x: at.x - m.width / 2, y: at.y - m.fontSize, width: m.width, height: 2 * m.fontSize };
            return withDrawn(p, { ...(before.get(p.id) ?? { id: p.id, ...lineBox(p, offsets.get(p)) }),
                                  id: p.id, ...text, leader: [up(v.from), at] });
        });
    },
};

/** A dimension line's placement with what it draws there, when the line can say */
function withDrawn(p:Placeable, placement:Placement):Placement
{
    const drawn = (p.freedom as Row).drawn?.(placement.offset, placement);
    return drawn ? { ...placement, drawn: drawnLineParts(drawn) } : placement;
}
