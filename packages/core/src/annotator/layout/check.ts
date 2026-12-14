/**
 *  layout/check.ts
 *
 *  What is still wrong once the annotations of a view are placed: a text on another text, or a
 *  line (a dimension line, a leader) through a text. The passes each keep clear of what they
 *  know of; this looks at everything as it is drawn, whatever placed it, so a view can say what
 *  it could not solve.
 *
 *  And what a placement draws, for the passes that keep clear of the texts and lines placed
 *  before them rather than of their boxes.
 *
 *  In the layout's y-down space.
 */

import type { XY, Rect } from './geometry'
import { crossesBox } from './geometry'
import type { Placement } from './types'

/** What an annotation draws, as the check sees it */
export interface Drawn
{
    id:string
    /** How a warning names it: `dimension 487`, `label "E"` */
    name:string
    /** The boxes of its texts */
    texts:Array<Rect>
    /** The lines it draws that are not leaders: a dimension's line */
    lines:Array<[XY, XY]>
    /** Its leaders, from what it points at to its text */
    leaders:Array<[XY, XY]>
}

/** Something drawn on something else: a text of `a` on a text of `b`, or a line or leader of `a`
 *  through a text of `b` */
export interface Conflict
{
    kind:'text'|'line'|'leader'
    a:Drawn
    b:Drawn
}

/** The segments of a polyline */
export function segmentsOf(points:Array<XY>):Array<[XY, XY]>
{
    return points.slice(1).map((p, i):[XY, XY] => [points[i]!, p]);
}

/** What a placement draws: its texts, and the lines a text must not lie on. Its box and its
 *  leader when it does not say more. */
export function drawnOf(p:Placement):{ texts:Array<Rect>, lines:Array<[XY, XY]> }
{
    return p.drawn ?? { texts: [p], lines: segmentsOf(p.leader) };
}

/** What a dimension line draws, as the passes after it keep clear of it: its value, its line
 *  and the leader to its value */
export function drawnLineParts(d:{ line:[XY, XY], text:Rect, from:XY|null }):{ texts:Array<Rect>, lines:Array<[XY, XY]> }
{
    const middle = { x: d.text.x + d.text.width / 2, y: d.text.y + d.text.height / 2 };
    return { texts: [d.text], lines: [d.line, ...(d.from ? [[d.from, middle] as [XY, XY]] : [])] };
}

/** Everything drawn on something else. Less than `tolerance` is touching, not lying on.
 *
 *  The texts sorted along x, so each is only compared with the ones beside it: about as many
 *  comparisons as there are texts, however many there are, on a drawing where they are spread. */
export function conflictsOf(drawn:Array<Drawn>, tolerance:number = 0):Array<Conflict>
{
    const texts = drawn.flatMap(d => d.texts.map(t => ({ d, t })))
                       .sort((p, q) => p.t.x - q.t.x);

    const onText = texts.flatMap(({ d, t }, i) =>
    {
        const right = t.x + t.width - tolerance;
        const beside = texts.slice(i + 1);
        const end = beside.findIndex(o => o.t.x >= right);
        return beside.slice(0, end < 0 ? beside.length : end)
            .filter(o => o.d !== d)
            .filter(o => Math.min(t.y + t.height, o.t.y + o.t.height) - Math.max(t.y, o.t.y) > tolerance)
            .map((o):Conflict => ({ kind: 'text', a: d, b: o.d }));
    });

    const through = (kind:'line'|'leader') => drawn.flatMap(d =>
        (kind === 'line' ? d.lines : d.leaders).flatMap(([p, q]) =>
        {
            const [lo, hi] = [Math.min(p.x, q.x), Math.max(p.x, q.x)];
            return texts
                .filter(o => o.d !== d && o.t.x < hi && o.t.x + o.t.width > lo)
                .filter(o => crossesBox(p, q, o.t, tolerance))
                .map((o):Conflict => ({ kind, a: d, b: o.d }));
        }));

    // once each: two texts of one pair, or one line through two texts of another, are one conflict
    const seen = new Set<string>();
    return [...onText, ...through('line'), ...through('leader')].filter(c =>
    {
        const ids = (c.kind === 'text') ? [c.a.id, c.b.id].sort() : [c.a.id, c.b.id];
        const key = `${c.kind}|${ids.join('|')}`;
        if(seen.has(key)){ return false }
        seen.add(key);
        return true;
    });
}

/** A conflict as a warning says it */
export function describeConflict(c:Conflict):string
{
    switch(c.kind)
    {
        case 'text': return `${c.a.name} on ${c.b.name}`;
        case 'line': return `the line of ${c.a.name} through ${c.b.name}`;
        case 'leader': return `the leader of ${c.a.name} through ${c.b.name}`;
    }
}
