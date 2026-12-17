/**
 *  layout/labels.ts
 *
 *  The pass that places labels: text on a leader of a fixed length, turned around its anchor.
 *
 *  A label keeps close to what it names, so it is not moved away like a callout is; only the
 *  angle of its leader is free. It points the way it wants (straight up, or away from the middle
 *  of the drawing for the parts of a manual, which fans them out) when nothing is in the way.
 *  When something is (a label placed before it, a dimension row, what another annotation points
 *  at) it turns, as little as it can, to where it fits.
 *
 *  On paper the lines of the drawing are in its way too: a value on a diagram reads badly with
 *  the diagram's own line through it. Where no angle on its leader is clear, the leader may grow
 *  once, to half as long again, before the label settles for covering something.
 *
 *  A label whose script names its angle keeps it, unless the script lets it turn (`turn`), and a
 *  label without a leader sits on its anchor. All are still placed: what they cover is in the way
 *  of the labels after them.
 */

import type { XY, Rect } from './geometry'
import { boundsOf, coverOf, crossesBox } from './geometry'
import type { Freedom, LayoutContext, LayoutPass, Placeable, Placement } from './types'

type Orbit = Extract<Freedom, { kind:'orbit' }>

/** The angles a free label tries, either way from the one it wants: every 15 degrees */
const ORBIT_STEP_DEG = 15;

/** What turning costs, per step away from the wanted angle, against covering something.
 *  Small: a label turns away from anything it would cover, however far it has to. */
const TURN_COST = 0.01;

/** What a label saves by staying turned as far as it was last frame (viewer). Less than a step
 *  of turning, so a label still turns back to where it wants to be once that is clear; enough
 *  to keep it from swinging to and fro between two turns that fit as well (as far up as down)
 *  as the model is turned. */
const STAY_BONUS = TURN_COST / 2;

/** What a line of the drawing through the text costs: half of covering another label */
const DRAWING_LINE_COST = 0.25;

/** A leader through another label's text, or another label's leader through its own: as bad
 *  as a line of the drawing through it */
const LEADER_CROSS_COST = DRAWING_LINE_COST;

/** The longer leader a label may take where nothing at its own length is clear, and what that
 *  costs: more than turning all the way round, less than a line of the drawing through it */
const LONGER_LEADER = 1.5;
const LONGER_COST = 0.2;

export const labelPass:LayoutPass =
{
    kind: 'orbit',
    place(items, context, placed)
    {
        if(!items.length){ return [] }
        const box = boundsOf(context.outline.length ? context.outline : items.map(i => i.anchor));
        const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };

        const wanted = (i:Placeable):number =>
        {
            const a = orbitOf(i).angle;
            return (a === 'outward') ? outwardAngle(i.anchor, centre) : a;
        };
        // the labels that cannot turn are in the way of the ones that can, wherever they are listed
        const fixed = items.filter(i => !isFree(i)).map(i => placeAt(i, wanted(i)));
        // what every annotation points at, a callout's or a dimension's too, not only a label's
        const anchors = (context.anchors ?? items.map(i => ({ id: i.id, ...i.anchor })))
            .map(a => ({ id: a.id, x: a.x, y: a.y, width: 0, height: 0 }));

        const free = items.filter(isFree).reduce((done:Array<Placement>, item) =>
        {
            const inTheWay = [...placed, ...fixed, ...done, ...anchors.filter(a => a.id !== item.id)];
            return [...done, turnClear(item, wanted(item), inTheWay, context)];
        }, []);

        // in the order they came
        const byId = new Map([...fixed, ...free].map(p => [p.id, p]));
        return items.map(i => byId.get(i.id)!);
    },
};

/** Away from the middle of the drawing, in degrees with 90 up (the way a Label reads its
 *  angle). Straight up from the middle itself, which is where the label of a one-part drawing
 *  is. */
export function outwardAngle(anchor:XY, centre:XY):number
{
    const dx = anchor.x - centre.x;
    const dy = centre.y - anchor.y;     // y down
    if(Math.hypot(dx, dy) < 1e-9){ return 90 }
    return Math.atan2(dy, dx) * 180 / Math.PI;
}

function orbitOf(item:Placeable):Orbit
{
    return item.freedom as Orbit;
}

function isFree(item:Placeable):boolean
{
    const f = orbitOf(item);
    return f.radius > 0 && !f.fixed;
}

/** The label with its text at the end of its leader, the leader at an angle (degrees, 90 up) */
function placeAt(item:Placeable, angle:number, stretch:number = 1):Placement
{
    const radius = orbitOf(item).radius * stretch;
    const a = angle * Math.PI / 180;
    const at = { x: item.anchor.x + Math.cos(a) * radius, y: item.anchor.y - Math.sin(a) * radius };
    return {
        id: item.id,
        x: at.x - item.width / 2,
        y: at.y - item.height / 2,
        width: item.width,
        height: item.height,
        leader: (radius > 0) ? [item.anchor, at] : [],
    };
}

/** The angle closest to the wanted one at which the label covers least of what is in its way.
 *  Remembered between frames when the context keeps turns. */
function turnClear(item:Placeable, wanted:number, inTheWay:Array<Rect>, context:LayoutContext):Placement
{
    const pad = orbitOf(item).pad;
    const before = context.memory?.turns?.get(item.id);
    const steps = Math.round(180 / ORBIT_STEP_DEG);
    // 0, +1, -1, +2, -2 ... : the nearer turn first, so a tie goes to it
    const turns = Array.from({ length: 2 * steps }, (_, n) => (n % 2 ? 1 : -1) * Math.ceil(n / 2) || 0);

    const drawing = context.drawing ?? [];
    const linesThrough = (p:Placement) => drawing.reduce((n, [a, b]) => crossesBox(a, b, p, -pad) ? n + 1 : n, 0);
    // the leaders of what is placed, and this one's leader as far as its text
    const leaders = inTheWay.filter((r:any) => r.leader?.length === 2).map((r:any) => r.leader as [XY, XY]);
    const leadersCrossed = (p:Placement) =>
    {
        const [from, to] = p.leader;
        const through = (from && to) ? inTheWay.filter(r => r.width > 0 && crossesBox(from, to, r, 0)).length : 0;
        return through + leaders.filter(([a, b]) => crossesBox(a, b, p, -pad)).length;
    };
    const tried = [1, LONGER_LEADER].flatMap(stretch => turns.map(turn =>
    {
        const p = placeAt(item, wanted + turn * ORBIT_STEP_DEG, stretch);
        const stay = (turn === before && stretch === 1) ? STAY_BONUS : 0;
        return { p, turn, cost: coverOf(p, inTheWay, pad, context.bounds) + linesThrough(p) * DRAWING_LINE_COST
                                + leadersCrossed(p) * LEADER_CROSS_COST
                                + Math.abs(turn) * TURN_COST + (stretch > 1 ? LONGER_COST : 0) - stay };
    }));
    const best = tried.reduce((b, t) => (t.cost < b.cost) ? t : b);
    context.memory?.turns?.set(item.id, best.turn);
    return best.p;
}
