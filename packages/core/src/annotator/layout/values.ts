/**
 *  layout/values.ts
 *
 *  The pass that places the values of dimension lines in the viewer, where a dimension is a
 *  line seen at any angle rather than one in a row along a drawing's side (layout/dimensions).
 *
 *  A value stays where its dimension puts it, on its line, unless something is in the way:
 *  another value, or what an annotation points at. Then it goes where it covers least, in this
 *  order of preference:
 *
 *    along     slid along its own line, the shortest way; no leader, it is still on the line
 *    past      past an end of its line, on a leader from that end
 *    beside    beside the middle of its line, on a leader to it
 *
 *  The values of the longer lines are placed first: they have the most room on their own line,
 *  and the short ones, which crowd, find their way around them.
 */

import type { XY, Rect } from './geometry'
import { coverOf } from './geometry'
import type { Freedom, LayoutPass, Placeable, Placement } from './types'

type Along = Extract<Freedom, { kind:'along' }>

/** How far a value slides along its line per step, in its own widths */
const SLIDE_STEP = 0.5;
/** The most steps it slides either way */
const SLIDE_STEPS = 6;

/** What each way of moving costs, against covering something (a share of the text's area,
 *  at least 0.5 for each thing covered): sliding a step, going past an end, going beside */
const SLIDE_COST = 0.02;
const PAST_COST = 0.15;
const BESIDE_COST = 0.25;

/** A spot a value can go: the middle of its text, where its leader starts, what it costs */
interface Spot
{
    at:XY
    from:XY|null
    cost:number
}

export const valuePass:LayoutPass =
{
    kind: 'along',
    place(items, context, placed)
    {
        // what the other annotations point at; a value's own anchor is where its text is, which
        // is in the way as a box once it is placed
        const values = new Set(items.map(i => i.id));
        const anchors = (context.anchors ?? []).filter(a => !values.has(a.id))
            .map(a => ({ id: a.id, x: a.x, y: a.y, width: 0, height: 0 }));
        const longestFirst = [...items].sort((a, b) => lengthOf(b) - lengthOf(a));

        const done = longestFirst.reduce((list:Array<Placement>, item) =>
        {
            const inTheWay:Array<Rect> = [...placed, ...list, ...anchors];
            const pad = alongOf(item).pad;
            const best = spotsOf(item)
                .map(spot => ({ spot, cost: spot.cost + coverOf(textAt(item, spot.at), inTheWay, pad, context.bounds) }))
                .reduce((b, t) => (t.cost < b.cost) ? t : b);
            return [...list, placementOf(item, best.spot)];
        }, []);

        // in the order they came
        const byId = new Map(done.map(p => [p.id, p]));
        return items.map(i => byId.get(i.id)!);
    },
};

function alongOf(item:Placeable):Along
{
    return item.freedom as Along;
}

function lengthOf(item:Placeable):number
{
    const { start, end } = alongOf(item);
    return Math.hypot(end.x - start.x, end.y - start.y);
}

/** Every spot the value tries, the one its dimension puts it at first */
function spotsOf(item:Placeable):Array<Spot>
{
    const { start, end } = alongOf(item);
    const length = lengthOf(item);
    const home:Spot = { at: item.anchor, from: null, cost: 0 };
    if(length < 1e-6){ return [home] }

    const u = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
    const n = { x: -u.y, y: u.x };
    // half the text's extent along the line, and across it
    const halfAlong = (Math.abs(u.x) * item.width + Math.abs(u.y) * item.height) / 2;
    const halfAcross = (Math.abs(n.x) * item.width + Math.abs(n.y) * item.height) / 2;
    const gap = item.height / 2;
    const on = (s:number):XY => ({ x: start.x + u.x * s, y: start.y + u.y * s });

    // where the dimension puts it, along the line; the text stays on the line between its ends
    const homeAt = (item.anchor.x - start.x) * u.x + (item.anchor.y - start.y) * u.y;
    const step = item.width * SLIDE_STEP;
    const along = Array.from({ length: 2 * SLIDE_STEPS }, (_, k) => (k % 2 ? 1 : -1) * Math.ceil((k + 1) / 2))
        .map(k => ({ s: homeAt + k * step, k }))
        .filter(({ s }) => s >= halfAlong && s <= length - halfAlong)
        .map(({ s, k }):Spot => ({ at: on(s), from: null, cost: Math.abs(k) * SLIDE_COST }));

    const past:Array<Spot> = [
        { at: on(length + gap + halfAlong), from: end, cost: PAST_COST },
        { at: on(-gap - halfAlong), from: start, cost: PAST_COST },
    ];

    const middle = on(length / 2);
    const beside = [1, -1].flatMap(side => [1, 2].map((far):Spot => ({
        at: { x: middle.x + n.x * side * (halfAcross + far * gap * 2), y: middle.y + n.y * side * (halfAcross + far * gap * 2) },
        from: middle,
        cost: BESIDE_COST * far,
    })));

    return [home, ...along, ...past, ...beside];
}

/** The value's text box, its middle at a point */
function textAt(item:Placeable, at:XY):Rect
{
    return { x: at.x - item.width / 2, y: at.y - item.height / 2, width: item.width, height: item.height };
}

function placementOf(item:Placeable, spot:Spot):Placement
{
    return { id: item.id, ...textAt(item, spot.at), leader: spot.from ? [spot.from, spot.at] : [] };
}
