/**
 *  layout/layoutAnnotations.ts
 *
 *  Place the annotations of one view together.
 *
 *  Annotations used to place themselves, one at a time, each by its own rules — which is how
 *  two labels landed on each other and a callout on a dimension row. Here every annotation
 *  that can move describes itself (a Placeable), and one layout places them in passes, one
 *  per kind of freedom. A pass sees what the passes before it placed as in its way, so the
 *  order is the order of precedence: what is most tied to the geometry goes first.
 *
 *  Both renderers call this: a document once per view, in SVG units; the viewer every frame,
 *  in px.
 */

import type { LayoutContext, LayoutPass, Placeable, Placement } from './types'
import { calloutPass } from './callouts'
import { dimensionRowPass, dimensionValuePass } from './dimensions'
import { labelPass } from './labels'
import { insideValuePass, valuePass } from './values'
import { withinPass } from './within'

/** The passes, in order of precedence: the rows of dimension lines, then their values (in
 *  rows on paper, along their lines in the viewer, and on paper the values of the lines inside
 *  the drawing), then the letters on the parts, then the labels near their anchors, then the
 *  callouts around all of it.
 *
 *  A later pass may return a placement for an id placed before: it refines it (the values
 *  passes add a leader to a row's placement, or move its value along its line), and the last
 *  one counts. What is still wrong after them all: layout/check. */
export const LAYOUT_PASSES:ReadonlyArray<LayoutPass> = [dimensionRowPass, dimensionValuePass, valuePass, insideValuePass, withinPass, labelPass, calloutPass];

/** Where every Placeable of one view goes, by id */
export function layoutAnnotations(items:Array<Placeable>, context:LayoutContext,
    passes:ReadonlyArray<LayoutPass> = LAYOUT_PASSES):Map<string, Placement>
{
    const all = { ...context, anchors: items.map(i => ({ id: i.id, x: i.anchor.x, y: i.anchor.y })) };
    const placed = passes.reduce((done:Array<Placement>, pass) =>
    {
        const mine = items.filter(i => i.freedom.kind === pass.kind);
        return mine.length ? [...done, ...pass.place(mine, all, done)] : done;
    }, []);
    return new Map(placed.map(p => [p.id, p]));
}
