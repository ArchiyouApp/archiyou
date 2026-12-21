/**
 *  layout/callouts.ts
 *
 *  The pass that places callouts: text outside the model, with a leader back to one point on it.
 *
 *    radial    each text sits on the line from the middle of the model through its anchor,
 *              just outside the outline. Turning the model moves it smoothly and it never
 *              changes sides, which is why the viewer uses it.
 *    columns   the texts stand in a column left and right of the model, in the order of their
 *              anchors' height, each leader with a short level shoulder into its text. Leaders
 *              on one side do not cross. Calm on a still sheet, which is why paper uses it.
 *
 *  What an earlier pass placed is in the way: its boxes widen the outline the texts keep clear
 *  of, and texts are pushed off them.
 */

import type { XY, Rect, Bounds } from './geometry'
import { convexHull, boundsOf, cornersOf, exitDistance, nearestOnBox, separateBoxes } from './geometry'
import type { CalloutLayout, Freedom, LayoutContext, LayoutMemory, LayoutPass, Placeable, Placement } from './types'

type Outside = Extract<Freedom, { kind:'outside' }>

export const calloutPass:LayoutPass =
{
    kind: 'outside',
    place(items, context, placed)
    {
        if(!items.length){ return [] }
        const f = items[0]!.freedom as Outside;   // one view, one layout and spacing
        const outline = [...context.outline, ...placed.flatMap(cornersOf)];
        const hull = convexHull(outline.length ? outline : items.map(i => i.anchor));
        const box = boundsOf(hull);
        const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };

        return (f.layout === 'columns')
            ? layoutColumns(items, box, centre, f, context)
            : layoutRadial(items, hull, centre, f, context, placed);
    },
};

/** The leader from an anchor to a text box: straight to the nearest point of the box (radial),
 *  or out to an elbow and level into the side of the text (columns). For a renderer that eases
 *  the texts to their places, and draws the leaders to where the texts are now. */
export function calloutLeader(kind:CalloutLayout, anchor:XY, box:Rect, side:'left'|'right', shoulder:number):Array<XY>
{
    if(kind === 'radial'){ return [anchor, nearestOnBox(box, anchor)] }

    const textEdge = (side === 'left') ? box.x + box.width : box.x;
    const mid = box.y + box.height / 2;
    const elbow = { x: textEdge + ((side === 'left') ? shoulder : -shoulder), y: mid };
    return [anchor, elbow, { x: textEdge, y: mid }];
}

//// RADIAL ////

function layoutRadial(items:Array<Placeable>, hull:Array<XY>, centre:XY, f:Outside,
    context:LayoutContext, placed:Array<Placement>):Array<Placement>
{
    /** The text out along `d` from its anchor, just past the outline */
    const along = (item:Placeable, d:XY) =>
    {
        const exit = exitDistance(hull, item.anchor, d);
        const reach = (Number.isFinite(exit) ? exit : 0) + f.gap;
        const at = { x: item.anchor.x + d.x * reach, y: item.anchor.y + d.y * reach };

        // A text beside the line reads away from the model; one straight above or below it is
        // centred on the line
        const sideways = Math.abs(d.x) > 0.3;
        const x = sideways ? (d.x > 0 ? at.x : at.x - item.width) : at.x - item.width / 2;
        const y = sideways ? at.y - item.height / 2 : (d.y > 0 ? at.y : at.y - item.height);
        const side:'left'|'right' = (d.x < 0) ? 'left' : 'right';
        return { id: item.id, x, y, width: item.width, height: item.height, side, anchor: item.anchor, away: undefined as number | undefined };
    };
    // A text beside the model that does not fit between it and the edge of the view would be
    // pushed back over the model: it goes straight above or below the model instead, the way
    // its anchor is from the middle, where there is room
    const b = context.bounds;
    const fits = (box:Rect) => !b || (box.x >= b.minX && box.x + box.width <= b.maxX);
    // clear of the outline: wholly above or below it over the width of the text
    const clear = (box:Rect) =>
    {
        const low = hullExtent(hull, box.x, box.x + box.width, true);
        const high = hullExtent(hull, box.x, box.x + box.width, false);
        return low === null || high === null || box.y >= low - 1e-6 || box.y + box.height <= high + 1e-6;
    };
    const first = items.map(item => ({ item, box: along(item, radialDirection(item, centre)) }));
    const moved = first.filter(({ item, box }) =>
    {
        const forced = (item.freedom as Outside).side;
        return !(forced === 'left' || forced === 'right') && !(fits(box) && clear(box));
    });

    // the ones that go above or below: each to the side of the middle its anchor is on, unless
    // that side is already the fuller one by more than its own height
    const stacked = { up: 0, down: 0 };
    const vertical = new Map(moved
        .sort((p, q) => Math.abs(q.item.anchor.y - centre.y) - Math.abs(p.item.anchor.y - centre.y))
        .map(({ item }) =>
        {
            const natural = item.anchor.y > centre.y;
            const [mine, other] = natural ? [stacked.down, stacked.up] : [stacked.up, stacked.down];
            const down = (mine - other > item.height) ? !natural : natural;
            stacked[down ? 'down' : 'up'] += item.height + f.pad;
            return [item.id, down];
        }));

    const boxes = first.map(({ item, box }) =>
    {
        if(!vertical.has(item.id)){ return box }
        // centred over its anchor, clear of the outline over its whole width
        const down = vertical.get(item.id)!;
        const x = item.anchor.x - item.width / 2;
        const edge = hullExtent(hull, x, x + item.width, down) ?? item.anchor.y;
        const y = down ? Math.max(edge, item.anchor.y) + f.gap : Math.min(edge, item.anchor.y) - f.gap - item.height;
        return { id: item.id, x, y, width: item.width, height: item.height, side: box.side, anchor: item.anchor, away: down ? 1 : -1 };
    });

    separateBoxes(boxes, f.pad, context.bounds, placed);

    return boxes.map(({ anchor, away: _away, ...p }) => ({ ...p, leader: calloutLeader('radial', anchor, p, p.side, f.shoulder) }));
}

/** The lowest (`down`) or highest point of a convex outline between x0 and x1, in y-down
 *  space: where a text above or below it must clear it. Null when the outline is not there. */
function hullExtent(hull:Array<XY>, x0:number, x1:number, down:boolean):number|null
{
    const ys = hull.flatMap((a, i) =>
    {
        const b = hull[(i + 1) % hull.length]!;
        const lo = Math.max(Math.min(a.x, b.x), x0), hi = Math.min(Math.max(a.x, b.x), x1);
        if(lo > hi){ return [] }
        // an edge's ends within the range, and where it crosses the range's sides
        const at = (x:number) => (Math.abs(b.x - a.x) < 1e-9) ? Math.max(a.y, b.y) : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
        return (Math.abs(b.x - a.x) < 1e-9) ? [a.y, b.y] : [at(lo), at(hi)];
    });
    if(!ys.length){ return null }
    return down ? Math.max(...ys) : Math.min(...ys);
}

/** The way out from the middle of the model through the anchor, bent to a forced side */
function radialDirection(item:Placeable, centre:XY):XY
{
    const dx = item.anchor.x - centre.x;
    const dy = item.anchor.y - centre.y;
    const length = Math.hypot(dx, dy);
    const d = (length < 1e-9) ? { x: 0, y: -1 } : { x: dx / length, y: dy / length };

    const side = (item.freedom as Outside).side;
    const forced = (side === 'left') ? -1 : (side === 'right') ? 1 : 0;
    if(!forced){ return d }

    // at least 45 degrees off the vertical, towards the side asked for
    const x = forced * Math.max(Math.abs(d.x), Math.SQRT1_2);
    const y = Math.sign(d.y || -1) * Math.sqrt(Math.max(0, 1 - x * x));
    return { x, y };
}

//// COLUMNS ////

function layoutColumns(items:Array<Placeable>, box:Bounds, centre:XY, f:Outside, context:LayoutContext):Array<Placement>
{
    const memory = context.memory;
    const sided = items.map(item =>
    {
        const side = sideOf(item, centre.x, memory);
        memory?.sides.set(item.id, side);
        return { item, side };
    });

    const bounds = context.bounds;
    const top = bounds?.minY ?? -Infinity;
    const bottom = bounds?.maxY ?? Infinity;

    const column = (side:'left'|'right'):Array<Placement> =>
    {
        const list = sided.filter(s => s.side === side).map(s => s.item)
                          .sort((a, b) => a.anchor.y - b.anchor.y);
        if(!list.length){ return [] }

        // Down the column in anchor order, each text as close to its anchor's height as the
        // one above it allows; then the whole column back up if it ran off the bottom...
        const down = list.reduce((acc:Array<number>, item, i) =>
        {
            const want = item.anchor.y - item.height / 2;
            const below = (i === 0) ? top : acc[i - 1]! + list[i - 1]!.height + f.pad;
            return [...acc, Math.max(want, below)];
        }, []);
        const last = list.length - 1;
        const overrun = Math.max(0, down[last]! + list[last]!.height - bottom);
        const ys = down.map(y => y - overrun);
        // ...without pushing the first ones off the top
        const fitted = ys.reduce((acc:Array<number>, y, i) =>
            [...acc, (i === 0) ? Math.max(y, top) : Math.max(y, acc[i - 1]! + list[i - 1]!.height + f.pad)], []);

        const edge = (side === 'left') ? box.minX - f.gap : box.maxX + f.gap;

        return list.map((item, i) =>
        {
            const y = fitted[i]!;
            const x = (side === 'left')
                ? Math.max(bounds?.minX ?? -Infinity, edge - item.width)
                : Math.min((bounds?.maxX ?? Infinity) - item.width, edge);
            const rect = { x, y, width: item.width, height: item.height };
            return { id: item.id, ...rect, side, leader: calloutLeader('columns', item.anchor, rect, side, f.shoulder) };
        });
    };

    return [...column('left'), ...column('right')];
}

/** The column a callout goes in: the side it was forced to, or the side its anchor is on —
 *  staying on the side it had until the anchor is `hysteresis` past the middle. */
function sideOf(item:Placeable, middle:number, memory?:LayoutMemory):'left'|'right'
{
    const forced = (item.freedom as Outside).side;
    if(forced === 'left' || forced === 'right'){ return forced }
    const before = memory?.sides.get(item.id);
    const hysteresis = memory?.hysteresis ?? 0;
    if(before === 'left' && item.anchor.x < middle + hysteresis){ return 'left' }
    if(before === 'right' && item.anchor.x > middle - hysteresis){ return 'right' }
    return (item.anchor.x < middle) ? 'left' : 'right';
}
