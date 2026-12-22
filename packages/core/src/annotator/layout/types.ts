/**
 *  layout/types.ts
 *
 *  What an annotation tells the layout about itself, and what it gets back.
 *
 *  An annotation that takes part in a layout describes itself as a Placeable: where it points,
 *  how big its text is, and how it may move (its Freedom). The layout places every Placeable of
 *  one view together and gives each a Placement: where its text went and the leader to it.
 *  The annotation then draws itself there (toSVG({ placement })) or the viewer moves its
 *  overlay there.
 *
 *  All in one y-down space: SVG units on paper, px in the viewer.
 */

import type { XY, Rect, Bounds } from './geometry'
import type { RowLine, ValueMetrics } from './dimensions'

export type CalloutLayout = 'radial' | 'columns'
export type CalloutSide = 'auto' | 'left' | 'right'

/** How an annotation's text may move. Each layout pass takes one kind (see layoutAnnotations).
 *
 *  A kind may carry functions: they answer from the annotation's own geometry (where a
 *  dimension line would be at another offset), which a pass cannot work out from outside. */
export type Freedom =
    /** A dimension line: stacked in a row along the drawing's side, its value laid out with the
     *  others in that row. Its line and direction come from RowLine. */
    | (RowLine & {
        kind:'row'
        /** Room between rows on paper, the first row from the drawing; 0 leaves the rows be */
        spacingMm:number
        /** Drawing units per page millimeter */
        unitsPerMm:number
        /** Height of its value text */
        fontSize:number
        /** Its value, when the drawing lays out the values per row (drawings in the model's
         *  plane); null leaves them where the line puts them */
        value:((offset?:number) => ValueMetrics|null)|null
        /** What it draws at an offset, for a placement: its line, its value's box and the leader
         *  to it, from the drawing code itself. What later passes keep clear of, and what a value
         *  inside the drawing slides from (layout/values). Left out: the row's box stands for it. */
        drawn?:(offset?:number, placement?:Placement) => DrawnLine
      })
    /** Text outside the model with a leader to its anchor: a callout. The spacing is the
     *  callouts' own, so it travels with them. */
    | {
        kind:'outside'
        layout:CalloutLayout
        side?:CalloutSide
        /** Room between the model's outline and the texts */
        gap:number
        /** Least room between two texts */
        pad:number
        /** Length of the level shoulder into a text in a column */
        shoulder:number
      }
    /** A dimension's value in the viewer: on its line, which runs from start to end as seen.
     *  It slides along the line out of the way, or goes past an end of it or beside it on a
     *  leader. (On paper a dimension's value moves with its row: 'row'.) */
    | {
        kind:'along'
        start:XY
        end:XY
        /** Least room between its text and what is in its way */
        pad:number
      }
    /** A label: its text on a leader of a fixed length, turned around its anchor */
    | {
        kind:'orbit'
        /** Length of its leader, anchor to the middle of the text; 0: the text is on the anchor */
        radius:number
        /** Where its leader points when nothing is in the way: degrees with 90 up, or away
         *  from the middle of the drawing */
        angle:number|'outward'
        /** It keeps that angle whatever is in the way: the script named it */
        fixed:boolean
        /** Least room between its text and what is in its way */
        pad:number
      }

    /** A label without a leader on a part, a part letter: its text may go anywhere inside the
     *  part, as near its middle as is clear */
    | {
        kind:'within'
        /** The part as drawn: where the middle of the text may go is inside it */
        region:Rect
        /** Least room between its text and what is in its way */
        pad:number
      }

/** What a dimension line draws: its line, the box of its value (turned with the line, as
 *  axis-aligned sides) and where the leader to the value starts, if it has one */
export interface DrawnLine
{
    line:[XY, XY]
    text:Rect
    from:XY|null
}

/** An annotation, as the layout sees it */
export interface Placeable
{
    id:string
    /** Where it points */
    anchor:XY
    /** Its text */
    width:number
    height:number
    freedom:Freedom
}

/** Where an annotation's text went, and the leader from its anchor to it */
export interface Placement extends Rect
{
    id:string
    /** Which side of the anchor the text is on: where it starts reading from (callouts) */
    side?:'left'|'right'
    /** From the anchor to the text. Two points, or three with a shoulder; none when the text
     *  stays where the annotation puts it */
    leader:Array<XY>
    /** A dimension line's new offset, in its own units, when its row moved it */
    offset?:number
    /** A dimension's value moved along its own line: where the middle of its text goes. It
     *  needs no leader, it is still on its line */
    at?:XY
    /** What it draws, when that is more than its box: the boxes of its texts and the lines it
     *  draws, which a text must not lie on (a dimension's line, a leader). The later passes keep
     *  clear of these; without them, of the box. */
    drawn?:{ texts:Array<Rect>, lines:Array<[XY, XY]> }
}

/** What a layout knows about the view it places annotations in */
export interface LayoutContext
{
    /** The model as seen in the view: points on or around it. Texts keep clear of their hull. */
    outline:Array<XY>
    /** Keep texts inside these (the viewer's canvas). Unbounded when left out. */
    bounds?:Bounds
    /** What a layout remembers between frames, read and updated; leave out on paper */
    memory?:LayoutMemory
    /** The lines of the drawing itself (its line-work, not its annotations), where the layout
     *  knows them: on paper. A value inside the drawing keeps off those that cross it. */
    drawing?:Array<[XY, XY]>
    /** Where every annotation of the view points, whatever its kind: no text should cover
     *  what another one points at. Filled in by layoutAnnotations. */
    anchors?:Array<XY & { id:string }>
}

/** Between frames: which column each callout was in, so one does not flip at the middle, and
 *  how far each label was turned, so one does not swing between two angles that fit as well */
export interface LayoutMemory
{
    sides:Map<string, 'left'|'right'>
    /** How far past the middle an anchor has to go before its text changes sides */
    hysteresis:number
    /** Steps each label was turned from the angle it wants (see layout/labels) */
    turns?:Map<string, number>
    /** Which place each callout swung to, to keep its leader off a text (see layout/callouts) */
    swings?:Map<string, number>
}

/** One kind of annotation placed: given the ones placed before it, which are in its way */
export interface LayoutPass
{
    kind:Freedom['kind']
    place(items:Array<Placeable>, context:LayoutContext, placed:Array<Placement>):Array<Placement>
}
