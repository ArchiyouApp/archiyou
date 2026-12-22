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
 *  of, and texts are pushed off them. Radial leaders keep off the texts too: a callout whose
 *  leader would run through a label, or through the text of another callout, swings around its
 *  anchor to where it does not (swingClear).
 */

import type { XY, Rect, Bounds } from './geometry'
import { convexHull, boundsOf, cornersOf, crossesBox, exitDistance, nearestOnBox, overlaps, separateBoxes } from './geometry'
import { drawnOf } from './check'
import type { CalloutLayout, Freedom, LayoutContext, LayoutMemory, LayoutPass, Placeable, Placement } from './types'

type Outside = Extract<Freedom, { kind:'outside' }>

/** A callout's text while it is being placed */
type Spot = Rect & { id:string, side:'left'|'right', anchor:XY, away?:number }

/** A place for a callout's text: its leader, how many labels that runs through, and what the
 *  place costs before the other callouts are counted. `place` numbers the places a callout can
 *  go, from frame to frame: 0 is where it was put, unmoved */
interface Weighed { s:Spot, place:number, leader:[XY, XY], through:number, cost:number }

/** The directions a callout tries when its leader runs through a text: every 15 degrees, either
 *  way from where it is */
const SWING_STEP_DEG = 15;

/** What a place costs. A text on another text is worst, then a leader through a text, then two
 *  leaders crossing; how far it swings and how long its leader gets decide between the places
 *  that are clear. */
const TEXT_ON_TEXT_COST = 4;
const LEADER_THROUGH_COST = 2;
const LEADERS_CROSS_COST = 0.5;
const SWING_COST = 0.01;
/** Per leader as long as the model is wide */
const LENGTH_COST = 1;

/** What a callout saves by staying swung as it was last frame (viewer), so it does not go to and
 *  fro between two places that are as good */
const STAY_BONUS = 0.25;

/** Rounds of swinging: one that moves may be in the way of one looked at before it */
const SWING_ROUNDS = 3;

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
    const along = (item:Placeable, d:XY):Spot =>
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
        return { id: item.id, x, y, width: item.width, height: item.height, side, anchor: item.anchor };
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

    const boxes = first.map(({ item, box }):Spot =>
    {
        if(!vertical.has(item.id)){ return box }
        // centred over its anchor
        return { ...pastOutline(item, item.anchor.x - item.width / 2, vertical.get(item.id)!, hull, f.gap), side: box.side };
    });

    separateBoxes(boxes, f.pad, context.bounds, placed);

    const rowHeight = Math.max(...items.map(i => i.height));
    /** The places a callout may swing to, `turn` steps from where its text is now: beside the
     *  model, or above or below it with its middle or one of its ends towards the anchor. Only
     *  those wholly off the model and in view: null for the others, so a place keeps its number. */
    const swung = (item:Placeable, from:number, turn:number):Array<Spot|null> =>
    {
        const a = from + turn * SWING_STEP_DEG * Math.PI / 180;
        const d = { x: Math.cos(a), y: Math.sin(a) };
        const beside = along(item, d);
        const reach = exitDistance(hull, item.anchor, d);
        const at = item.anchor.x + d.x * ((Number.isFinite(reach) ? reach : 0) + f.gap);
        const lying = (Math.abs(d.y) < 0.3) ? Array.from({ length: 6 }, () => null) : [0.5, 0, 1].flatMap(share =>
        {
            const x = at - item.width * share;
            const inView = b ? Math.max(b.minX, Math.min(x, b.maxX - item.width)) : x;
            const near = { ...pastOutline(item, inView, d.y > 0, hull, f.gap), side: beside.side };
            // and a row further out, past a text that is there already
            return [near, { ...near, y: near.y + near.away! * (rowHeight + f.pad) }];
        });
        const side = (item.freedom as Outside).side;
        return [beside, ...lying].map(s => (s && clear(s) && fits(s)
            && (!b || (s.y >= b.minY && s.y + s.height <= b.maxY))
            && (!(side === 'left' || side === 'right') || s.side === side)) ? s : null);
    };
    const extent = boundsOf(hull);
    const spots = swingClear(items, boxes, placed, swung, Math.max(extent.maxX - extent.minX, 1e-9), f.pad, context.memory);

    return spots.map(({ anchor, away: _away, ...p }) => ({ ...p, leader: calloutLeader('radial', anchor, p, p.side, f.shoulder) }));
}

/** A text above or below the model from `x` on, clear of the outline over its whole width */
function pastOutline(item:Placeable, x:number, down:boolean, hull:Array<XY>, gap:number):Spot
{
    const edge = hullExtent(hull, x, x + item.width, down) ?? item.anchor.y;
    const y = down ? Math.max(edge, item.anchor.y) + gap : Math.min(edge, item.anchor.y) - gap - item.height;
    return { id: item.id, x, y, width: item.width, height: item.height, side: 'right', anchor: item.anchor, away: down ? 1 : -1 };
}

/** Swing the callouts whose leader runs through a text (a label's, or another callout's), or
 *  crosses another leader, or whose text lies on another, around their anchor to the nearest place where it does not. The
 *  others stay where they are.
 *
 *  A text that lies on the anchor itself cannot be avoided whichever way the leader goes, so it
 *  is not counted. Where nothing is clear, a callout takes the place that is least bad. */
function swingClear(items:Array<Placeable>, start:Array<Spot>, placed:Array<Placement>,
    swung:(item:Placeable, from:number, turn:number) => Array<Spot|null>, modelSize:number, pad:number, memory?:LayoutMemory):Array<Spot>
{
    const texts = placed.flatMap(p => drawnOf(p).texts);
    const leaderOf = (s:Spot):[XY, XY] => [s.anchor, nearestOnBox(s, s.anchor)];
    // what is just `pad` apart, as separateBoxes leaves it, is not on it
    const lieOn = (s:Rect, t:Rect) => overlaps(s, t, pad - 1e-6);
    const runs = ([from, to]:[XY, XY], t:Rect, inset:number) => !contains(t, from) && crossesBox(from, to, t, inset);

    const before = (id:string) => memory?.swings?.get(id);
    /** A place with what it costs whatever the other callouts do: the labels, how far it is */
    const weigh = (s:Spot, turn:number, place:number):Weighed =>
    {
        const leader = leaderOf(s);
        const on = texts.filter(t => lieOn(s, t)).length;
        const through = texts.filter(t => runs(leader, t, -pad / 2)).length;
        const length = Math.hypot(leader[1].x - leader[0].x, leader[1].y - leader[0].y) / modelSize;
        return { s, place, leader, through, cost: on * TEXT_ON_TEXT_COST + through * LEADER_THROUGH_COST
                 + length * LENGTH_COST + Math.abs(turn) * SWING_COST - (place === before(s.id) ? STAY_BONUS : 0) };
    };
    /** What the other callouts, where they are now, add to that */
    const among = (w:Weighed, others:Array<Weighed>) => others.reduce((sum, o) => sum
        + (lieOn(w.s, o.s) ? TEXT_ON_TEXT_COST : 0)
        + (runs(w.leader, o.s, 0) ? LEADER_THROUGH_COST : 0)
        + (runs(o.leader, w.s, 0) ? LEADER_THROUGH_COST : 0)
        + (segmentsCross(w.leader, o.leader) ? LEADERS_CROSS_COST : 0), 0);
    const inConflict = (w:Weighed, others:Array<Weighed>) => w.through > 0
        || others.some(o => lieOn(w.s, o.s) || runs(w.leader, o.s, 0) || segmentsCross(w.leader, o.leader));

    const roomy = (w:Weighed) => !texts.some(t => runs(w.leader, t, -pad * 2));

    const steps = Math.round(180 / SWING_STEP_DEG);
    // +1, -1, +2, -2 ... : the nearer first, so a tie goes to it
    const turns = Array.from({ length: 2 * steps }, (_, n) => (n % 2 ? -1 : 1) * (Math.floor(n / 2) + 1));

    // the places of a callout, cheapest first; worked out once, and only for one that has to move
    const known = new Map<string, Array<Weighed>>();
    const placesOf = (item:Placeable, i:number):Array<Weighed> =>
    {
        const text = start[i]!;
        const from = Math.atan2(text.y + text.height / 2 - item.anchor.y, text.x + text.width / 2 - item.anchor.x);
        const places = known.get(item.id) ?? turns
            .flatMap((turn, t) => swung(item, from, turn).map((s, n) => s ? weigh(s, turn, 1 + t * 10 + n) : null))
            .filter(w => w !== null)
            .sort((p, q) => p.cost - q.cost);
        known.set(item.id, places);
        return places;
    };

    const round = (now:Array<Weighed>):Array<Weighed> => items.reduce((spots:Array<Weighed>, item, i) =>
    {
        const others = spots.filter((_, n) => n !== i);
        const here = spots[i]!;
        // one that moved last frame goes back only when that is clear with room to spare, so it
        // does not drop back and out again while the model turns
        if(!inConflict(here, others) && (!before(item.id) || roomy(here))){ return spots }

        const best = { w: here, cost: here.cost + among(here, others) };
        // cheapest first: once a place alone costs more than the best one in all, so do the rest
        placesOf(item, i).some(w =>
        {
            if(w.cost >= best.cost){ return true }
            const cost = w.cost + among(w, others);
            if(cost < best.cost){ best.w = w; best.cost = cost }
            return false;
        });
        return (best.w === here) ? spots : spots.map((s, n) => (n === i) ? best.w : s);
    }, now);

    const first = start.map(s => weigh(s, 0, 0));
    const done = Array.from({ length: SWING_ROUNDS }).reduce<Array<Weighed>>(spots => round(spots), first);
    if(memory){ memory.swings = new Map(done.map(w => [w.s.id, w.place])) }
    return done.map(w => w.s);
}

/** Whether a point lies in a box */
function contains(b:Rect, p:XY):boolean
{
    return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
}

/** Whether two segments cross each other */
function segmentsCross([a, b]:[XY, XY], [c, d]:[XY, XY]):boolean
{
    const turn = (o:XY, p:XY, q:XY) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
    return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}

/** The lowest (`down`) or highest point of a convex outline between x0 and x1, in y-down
 *  space: where a text above or below it must clear it. Null when the outline is not there. */
function hullExtent(hull:Array<XY>, x0:number, x1:number, down:boolean):number|null
{
    // every frame, for every place tried: no lists made along the way
    const best = hull.reduce((far:number, a, i) =>
    {
        const b = hull[(i + 1) % hull.length]!;
        const lo = Math.max(Math.min(a.x, b.x), x0), hi = Math.min(Math.max(a.x, b.x), x1);
        if(lo > hi){ return far }
        // an edge's ends within the range, and where it crosses the range's sides
        const upright = Math.abs(b.x - a.x) < 1e-9;
        const slope = upright ? 0 : (b.y - a.y) / (b.x - a.x);
        const p = upright ? a.y : a.y + slope * (lo - a.x);
        const q = upright ? b.y : a.y + slope * (hi - a.x);
        return down ? Math.max(far, p, q) : Math.min(far, p, q);
    }, down ? -Infinity : Infinity);
    return Number.isFinite(best) ? best : null;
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
