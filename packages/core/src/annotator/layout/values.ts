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
 *
 *  On paper the dimensions along a drawing's sides go in rows (layout/dimensions), and their
 *  values with them. The ones inside the drawing (through an opening, across a part) are in no
 *  row: their values move the same way as in the viewer (insideValuePass), clear of the texts
 *  and the lines drawn before them.
 */

import type { XY, Rect } from './geometry'
import { boundsOf, coverOf, crossesBox, nearArea } from './geometry'
import type { Freedom, LayoutPass, Placeable, Placement } from './types'
import { sortIntoRows } from './dimensions'
import { drawnOf, drawnLineParts } from './check'

type Along = Extract<Freedom, { kind:'along' }>
type Row = Extract<Freedom, { kind:'row' }>

/** How far a value slides along its line per step, in its own lengths along the line */
const SLIDE_STEP = 0.5;
/** The most steps it slides either way */
const SLIDE_STEPS = 6;

/** What each way of moving costs, against covering something (a share of the text's area,
 *  at least 0.5 for each thing covered): sliding a step, going past an end, going beside */
const SLIDE_COST = 0.02;
const PAST_COST = 0.15;
const BESIDE_COST = 0.25;
/** What hiding a line of the drawing under a value costs: half of lying on an annotation's */
const DRAWING_LINE_COST = 0.25;
/** Hiding an edge of the drawing along its line, and the most those may cost together: less
 *  than going beside on a leader, more than right beside its line */
const EDGE_ALONG_COST = 0.15;
const EDGE_ALONG_MOST = 0.24;
/** Going right beside its line, without a leader: less than past an end or on a leader */
const NEXT_TO_COST = 0.1;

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
    const step = 2 * halfAlong * SLIDE_STEP;
    const along = Array.from({ length: 2 * SLIDE_STEPS }, (_, k) => (k % 2 ? 1 : -1) * Math.ceil((k + 1) / 2))
        .map(k => ({ s: homeAt + k * step, k }))
        .filter(({ s }) => s >= halfAlong && s <= length - halfAlong)
        .map(({ s, k }):Spot => ({ at: on(s), from: null, cost: Math.abs(k) * SLIDE_COST }));

    const past:Array<Spot> = [
        { at: on(length + gap + halfAlong), from: end, cost: PAST_COST },
        { at: on(-gap - halfAlong), from: start, cost: PAST_COST },
    ];

    // beside the middle, or a text's length further on either way: clear of a line that
    // crosses the middle, as a long one across a short one in a chain
    const middle = on(length / 2);
    const shifts = [0, 1, -1].map(k => k * (halfAlong + gap));
    const beside = [1, -1].flatMap(side => [1, 2].flatMap(far => shifts.map((shift):Spot => ({
        at: { x: middle.x + u.x * shift + n.x * side * (halfAcross + far * gap * 2),
              y: middle.y + u.y * shift + n.y * side * (halfAcross + far * gap * 2) },
        from: middle,
        cost: BESIDE_COST * far + ((shift === 0) ? 0 : SLIDE_COST),
    }))));

    return [home, ...along, ...past, ...beside];
}

/** The values of the dimension lines inside a drawing, on paper: those in no row (see the file
 *  header). Each stays where its line puts it unless it lies on a text, a line or a leader
 *  drawn before it, or on what an annotation points at; then it goes where it covers least.
 *  Only on a drawing in the model's own plane, as the rows' values (RowLine.value). */
export const insideValuePass:LayoutPass =
{
    kind: 'row',
    place(items, context, placed)
    {
        const movable = (i:Placeable) => !!(i.freedom as Row).value && !!(i.freedom as Row).drawn;
        if(!items.some(movable)){ return [] }

        const rows = sortIntoRows(items, i => i.freedom as Row, boundsOf(context.outline));
        const inside = items.filter(i => movable(i) && !rows.stacked.has(i));
        // the last placement of each counts: a row's value pass refines the row's
        const latest = new Map(placed.map(p => [p.id, p]));
        // what the other annotations point at; a dimension's own anchor is the middle of its line
        const dimensions = new Set(items.map(i => i.id));
        const anchors = (context.anchors ?? []).filter(a => !dimensions.has(a.id))
            .map(a => ({ x: a.x, y: a.y, width: 0, height: 0 }));
        const drawn = new Map([...latest.values()].map(p => [p.id, drawnOf(p)]));
        const lengths = new Map(inside.map(i => [i, lineLength(i)]));
        const longestFirst = [...inside].sort((a, b) => lengths.get(b)! - lengths.get(a)!);

        return longestFirst.flatMap(item =>
        {
            const f = item.freedom as Row;
            const row = latest.get(item.id) ?? { id: item.id, x: 0, y: 0, width: 0, height: 0, leader: [] };
            const home = f.drawn!(row.offset, row);
            // what the others draw
            const texts:Array<Rect> = [];
            const lines:Array<[XY, XY]> = [];
            drawn.forEach((d, id) =>
            {
                if(id === item.id){ return }
                texts.push(...d.texts);
                lines.push(...d.lines);
            });
            const pad = (item.freedom as Row).fontSize * 0.2;

            const value:Placeable = {
                id: item.id,
                anchor: { x: home.text.x + home.text.width / 2, y: home.text.y + home.text.height / 2 },
                width: home.text.width,
                height: home.text.height,
                freedom: { kind: 'along', start: home.line[0], end: home.line[1], pad },
            };
            // its own spot has the leader it is drawn with, if it is beside its line; on paper, a
            // value may also go right beside its line without a leader, as drawings mostly put it
            const spots = [...spotsOf(value).map((spot, n) => (n === 0) ? { ...spot, from: home.from } : spot),
                           ...(context.drawing ? nextToLine(value, pad) : [])];
            // only what reaches to where it may go: its line, and as far round it as a spot is
            const reach = boundsOf([...spots.map(s => s.at), ...home.line]);
            const [rx, ry] = [value.width + pad, value.height + pad];
            const near = nearArea({ minX: reach.minX - rx, minY: reach.minY - ry, maxX: reach.maxX + rx, maxY: reach.maxY + ry },
                                  [...texts, ...anchors], lines);
            // the drawing's own lines, but the one its line lies on: the edge it measures, which
            // it covers wherever on its line it is
            const along = { x: home.line[1].x - home.line[0].x, y: home.line[1].y - home.line[0].y };
            const alongLength = Math.hypot(along.x, along.y) || 1;
            const onItsLine = ([a, b]:[XY, XY]) =>
                [a, b].every(q => Math.abs(along.x * (q.y - home.line[0].y) - along.y * (q.x - home.line[0].x)) / alongLength < pad);
            const drawing = nearArea({ minX: reach.minX - rx, minY: reach.minY - ry, maxX: reach.maxX + rx, maxY: reach.maxY + ry },
                                     [], context.drawing ?? []).lines
                .filter(l => !onItsLine(l));
            const cost = (spot:Spot) =>
            {
                const box = textAt(value, spot.at);
                // a leader of its own through another text, or along another's line, is as bad as lying on it
                const leader = spot.from
                    ? (near.boxes.filter(t => t.width > 0 && crossesBox(spot.from!, spot.at, t)).length
                       + near.lines.filter(l => runsAlong(spot.from!, spot.at, l, pad)).length) * 0.5
                    : 0;
                // the value's background hides a line of the drawing: less bad than lying on an
                // annotation; one along its line, the edge of a part it runs by, less again, and
                // those together never so bad that it goes off on a leader for them
                const hidden = drawing.filter(([a, b]) => crossesBox(a, b, box));
                const along = hidden.filter(l => parallelTo(l, home.line)).length;
                const hides = (hidden.length - along) * DRAWING_LINE_COST + Math.min(along * EDGE_ALONG_COST, EDGE_ALONG_MOST);
                return spot.cost + leader + hides + coverOf(box, near.boxes, pad, context.bounds, near.lines);
            };
            // clear where it is: it stays
            if(cost(spots[0]!) === 0){ return [] }
            const best = spots.map(spot => ({ spot, cost: cost(spot) })).reduce((b, t) => (t.cost < b.cost) ? t : b);
            if(best.spot === spots[0]){ return [] }

            const moved:Placement = best.spot.from
                ? { ...row, leader: [best.spot.from, best.spot.at] }
                : { ...row, leader: [], at: best.spot.at };
            const now = f.drawn!(row.offset, moved);
            // its box where the value went now: the labels and callouts after it keep clear of
            // that box, not of the spot it left
            const placement:Placement = { ...moved, ...now.text, drawn: drawnLineParts(now) };
            drawn.set(item.id, placement.drawn!);
            return [placement];
        });
    },
};

/** Right beside its line, either side, where it is along it or a few steps further: no leader
 *  needed. The steps as the value's own along its line (spotsOf). */
function nextToLine(item:Placeable, pad:number):Array<Spot>
{
    const { start, end } = alongOf(item);
    const length = lengthOf(item);
    if(length < 1e-6){ return [] }
    const u = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
    const n = { x: -u.y, y: u.x };
    const halfAlong = (Math.abs(u.x) * item.width + Math.abs(u.y) * item.height) / 2;
    const halfAcross = (Math.abs(n.x) * item.width + Math.abs(n.y) * item.height) / 2;
    const step = 2 * halfAlong * SLIDE_STEP;
    const homeAt = (item.anchor.x - start.x) * u.x + (item.anchor.y - start.y) * u.y;
    const steps = [0, ...Array.from({ length: 2 * SLIDE_STEPS }, (_, k) => (k % 2 ? 1 : -1) * Math.ceil((k + 1) / 2))];
    return steps
        .filter(k => homeAt + k * step >= halfAlong && homeAt + k * step <= length - halfAlong)
        .flatMap(k => [1, -1].map((side):Spot => ({
            at: { x: item.anchor.x + u.x * k * step + n.x * side * (halfAcross + pad),
                  y: item.anchor.y + u.y * k * step + n.y * side * (halfAcross + pad) },
            from: null,
            cost: NEXT_TO_COST + Math.abs(k) * SLIDE_COST,
        })));
}

/** Whether two lines run the same way, within about 10 degrees */
function parallelTo([a, b]:[XY, XY], [c, d]:[XY, XY]):boolean
{
    const [lx, ly, mx, my] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
    return Math.abs(lx * my - ly * mx) < 0.17 * Math.hypot(lx, ly) * Math.hypot(mx, my);
}

/** Whether a leader runs along a line, on it: then it is not seen, and the value seems lost */
function runsAlong(from:XY, to:XY, [a, b]:[XY, XY], pad:number):boolean
{
    const [lx, ly] = [to.x - from.x, to.y - from.y];
    const [mx, my] = [b.x - a.x, b.y - a.y];
    const [l, m] = [Math.hypot(lx, ly), Math.hypot(mx, my)];
    if(l < 1e-6 || m < 1e-6){ return false }
    const parallel = parallelTo([from, to], [a, b]);
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const t = Math.max(0, Math.min(1, ((middle.x - a.x) * mx + (middle.y - a.y) * my) / (m * m)));
    return parallel && Math.hypot(middle.x - (a.x + t * mx), middle.y - (a.y + t * my)) < pad;
}

function lineLength(item:Placeable):number
{
    const { start, end } = (item.freedom as Row).line();
    return Math.hypot(end.x - start.x, end.y - start.y);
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
