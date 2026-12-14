/**
 *  layout/within.ts
 *
 *  The pass that places part letters: a label without a leader on a part, which names the part
 *  by lying on it (the letters of a part list on an elevation). It may go anywhere inside the
 *  part as drawn, so where it starts (the middle of the part) is the one place it need not be:
 *  when a dimension's value, a line or another letter is there, it moves along the part, as
 *  little as it can, to where it is clear.
 *
 *  After the dimensions, which are tied to the geometry they measure, and before the labels
 *  with leaders, which then turn clear of the letters.
 */

import type { XY, Rect } from './geometry'
import { coverOf, nearArea } from './geometry'
import type { Freedom, LayoutPass, Placeable, Placement } from './types'
import { drawnOf } from './check'

type Within = Extract<Freedom, { kind:'within' }>

/** How far a letter moves per step, in its own size (the smaller of its width and height) */
const STEP = 0.5;

/** What moving costs, per step from the middle of the part, against covering something (a
 *  share of the text's area, at least 0.5 for each thing covered or line through it) */
const STEP_COST = 0.01;

/** The most places a letter tries on a large part: the ones nearest where it starts */
const MOST_SPOTS = 400;

export const withinPass:LayoutPass =
{
    kind: 'within',
    place(items, context, placed)
    {
        // the last placement of each counts (a row's value pass refines the row's)
        const latest = new Map(placed.map(p => [p.id, p]));
        const drawn = [...latest.values()].map(drawnOf);
        const texts = drawn.flatMap(d => d.texts);
        const lines = drawn.flatMap(d => d.lines);
        // what the annotations still to come point at; a letter's own anchor is only where it starts
        const letters = new Set(items.map(i => i.id));
        const anchors = (context.anchors ?? []).filter(a => !letters.has(a.id) && !latest.has(a.id))
            .map(a => ({ x: a.x, y: a.y, width: 0, height: 0 }));

        return items.reduce((done:Array<Placement>, item) =>
        {
            const { region, pad } = item.freedom as Within;
            // only what reaches into the part, its text and its room round it included
            const [rx, ry] = [item.width / 2 + pad, item.height / 2 + pad];
            const near = nearArea({ minX: Math.min(region.x, item.anchor.x) - rx, minY: Math.min(region.y, item.anchor.y) - ry,
                                    maxX: Math.max(region.x + region.width, item.anchor.x) + rx,
                                    maxY: Math.max(region.y + region.height, item.anchor.y) + ry },
                                  [...texts, ...done, ...anchors], lines);
            // as far from a line as from a text: a letter is drawn with an outline round it
            const costAt = (spot:{ at:XY, cost:number }) => spot.cost + coverOf(textAt(item, spot.at), near.boxes, pad, context.bounds, near.lines, pad);
            const home = { at: item.anchor, cost: 0 };
            // clear where it starts: it stays, and the other places need not be made
            const spots = (costAt(home) === 0) ? [home] : [home, ...spotsWithin(item)];
            const best = spots
                .map(spot => ({ spot, cost: costAt(spot) }))
                .reduce((b, t) => (t.cost < b.cost) ? t : b);
            const box = textAt(item, best.spot.at);
            // where it started, it is drawn as it always was
            const leader = (best.spot === spots[0]) ? [] : [item.anchor, best.spot.at];
            return [...done, { id: item.id, ...box, leader }];
        }, []);
    },
};

/** Where else the middle of the letter may go: inside its part, on a grid of steps from where
 *  it starts, the nearest first. Across a part narrower than the letter it stays where it is. */
function spotsWithin(item:Placeable):Array<{ at:XY, cost:number }>
{
    const region = (item.freedom as Within).region;
    const step = Math.max(Math.min(item.width, item.height) * STEP, 1e-9);
    const range = (from:number, lo:number, hi:number):Array<number> =>
    {
        if(lo > hi){ return [from] }
        const back = Math.floor((from - lo) / step);
        const ahead = Math.floor((hi - from) / step);
        return Array.from({ length: Math.max(back, 0) + Math.max(ahead, 0) + 1 }, (_, n) => from + (n - Math.max(back, 0)) * step)
            .filter(v => v >= lo - 1e-9 && v <= hi + 1e-9);
    };
    const { x, y } = item.anchor;
    const xs = range(x, region.x + item.width / 2, region.x + region.width - item.width / 2);
    const ys = range(y, region.y + item.height / 2, region.y + region.height - item.height / 2);

    return xs.flatMap(sx => ys.map(sy => ({ at: { x: sx, y: sy }, cost: Math.hypot(sx - x, sy - y) / step * STEP_COST })))
        .filter(s => s.at.x !== x || s.at.y !== y)
        .sort((a, b) => a.cost - b.cost)
        .slice(0, MOST_SPOTS);
}

/** The letter's box, its middle at a point */
function textAt(item:Placeable, at:XY):Rect
{
    return { x: at.x - item.width / 2, y: at.y - item.height / 2, width: item.width, height: item.height };
}
