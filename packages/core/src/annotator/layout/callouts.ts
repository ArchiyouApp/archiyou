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
    const boxes = items.map(item =>
    {
        const d = radialDirection(item, centre);
        const exit = exitDistance(hull, item.anchor, d);
        const reach = (Number.isFinite(exit) ? exit : 0) + f.gap;
        const at = { x: item.anchor.x + d.x * reach, y: item.anchor.y + d.y * reach };

        // A text beside the line reads away from the model; one straight above or below it is
        // centred on the line
        const sideways = Math.abs(d.x) > 0.3;
        const x = sideways ? (d.x > 0 ? at.x : at.x - item.width) : at.x - item.width / 2;
        const y = sideways ? at.y - item.height / 2 : (d.y > 0 ? at.y : at.y - item.height);
        const side:'left'|'right' = (d.x < 0) ? 'left' : 'right';
        return { id: item.id, x, y, width: item.width, height: item.height, side, anchor: item.anchor };
    });

    separateBoxes(boxes, f.pad, context.bounds, placed);

    return boxes.map(({ anchor, ...p }) => ({ ...p, leader: calloutLeader('radial', anchor, p, p.side, f.shoulder) }));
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
