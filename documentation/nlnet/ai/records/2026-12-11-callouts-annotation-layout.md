# Callouts, and one layout for all annotations on paper and in the viewer

| | |
|---|---|
| Dates | 2026-12-11 → 2026-12-14 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; a design page and a six-step proposal written in the conversation and approved there, no plan mode; a code review (`/code-review`) run by the human |
| Human | Mark van der Net: asked for callouts and chose the layouts, asked for a generic layout, approved each step, asked for the viewer fix, ran the code review, approved the fixes, asked to commit |
| Branch | develop |
| Session transcript | kept locally (one session, continued several times after its context ran out); the prompts are reproduced below |

Callout labels (text outside the model with a leader to a point on it), in documents and in the
3D viewer. Then the layout of all annotations made generic: dimensions, labels and callouts are
placed by one step with passes, on paper and in every frame of the viewer.

## Prompts (local time)

The first three prompts were written in Dutch; they are given here in English translation,
marked as such. The others are verbatim. Prompts that only resumed the session after its context
ran out are left out.

```
2026-12-11 21:05 +0000  (translated from Dutch) Ok, I want to introduce so-called callout labels. Those are labels set outside the model that point at something with an arrow. I want them to work in the 3D viewer as well as in 2D/isometries in docs. Come up with some designs for both
2026-12-11 22:28 +0000  (translated from Dutch) Leave out the list. Only column and radial. In 2D, take into account that the anchor is behind the model. Just show it
2026-12-12 15:07 +0000  (translated from Dutch) Ok, can you implement callouts?
2026-12-12 15:44 +0000  Can we make the smart layouting of annotations (the work is pretty much the same for labels, callouts, dimensions) more generic? We had dumb individual annotations first, now slowly introducing group logic.
2026-12-12 15:58 +0000  Yeah continu
2026-12-12 16:17 +0000  Yes
2026-12-12 19:07 +0000  Go on
2026-12-12 19:57 +0000  Continue
2026-12-12 21:56 +0000  Go ahead
2026-12-13 06:49 +0000  Fix 1
2026-12-13 18:35 +0000  /code-review can you do a code review on this label work?
2026-12-13 20:33 +0000  Yes
2026-12-14 09:32 +0000  Yes, please commit. Make sure there's no Dutch language inside the AI disclosures.
```

## Plan (agent output, reviewed by the human before implementation)

### Callouts (design page, 2026-12-11)

A design page with a sample house and seven callouts, in a rotatable 3D view and on an A4 sheet
(isometric and front view), with three layouts: radial, columns and numbered. Advice: a separate
`Callout` type next to `Label`, since the layout needs all callouts of a view at once; one 2D
layout function in core, shared by the viewer and the documents; columns on paper and radial in
the viewer by default. A dot when the callout points at a face, an arrowhead on an edge.

After the human's reply: the numbered layout was dropped, and on paper a callout whose anchor is
hidden behind the model is still shown (dashed leader, open dot, like a hidden line).

### One layout for all annotations (proposal, 2026-12-12)

Dimensions, labels and callouts all do the same four things: collect the annotations of a view,
put them in the view's 2D space, measure their text and keep the texts apart, each in its own way.
Proposal: each annotation describes what it needs (`Placeable`: an anchor, a text size, a
`Freedom` for how it may move), and one step, `layoutAnnotations`, places them together in passes,
each pass treating what earlier passes placed as obstacles. The room around a drawing is then
taken from the placements instead of per-type margin guesses. Migration in six steps, each
shippable on its own:

1. Shared geometry module: hull, exit distance, box overlap and the overlap passes into
   `annotator/layout/`. No change in behaviour.
2. The pipeline itself: `Placeable` and `layoutAnnotations`, with callouts ported first.
3. Dimensions: rows, then value sliding, behind the same output; compare pages before and after.
4. Labels: an orbit pass that picks the angle with the fewest obstacles, replacing Instruct's
   `outwardAngle`.
5. Room around the drawing from the placements; delete `annotationMarginMm` and `_dimRowsMm`.
6. Viewer: one layout per frame for all overlay text.

## What changed

- **Callouts.** `annotator.callout()` and `shape.callout(text, options)`: the anchor is the middle
  of a face (dot), of an edge (arrowhead) or of a solid's front, or `{ at: [x, y, z] }`. Columns
  beside the drawing on paper, radial around the model in the viewer (`callouts` per view, or
  `annotator.callouts({ layout })`). A hidden anchor is drawn dashed on paper; in the viewer it is
  checked every frame and the text fades. A new viewer overlay, `viewer-callouts-overlay.ts`. The
  API snapshot, the editor completions and the CLI skill mention `callout`.
- **`core/src/annotator/layout/`.** `geometry.ts` (hull, exit distance, overlap, `clusterAlong`,
  `separateBoxes`, `coverOf`), `types.ts` (`Placeable`, `Freedom`, `Placement`, `LayoutContext`),
  `layoutAnnotations.ts` and the passes: dimension rows, dimension values, values along their
  line (viewer), labels (orbit) and callouts. Annotations give their `Placeable` through
  `toPlaceable()` and draw from one `placement` option.
- **Labels** turn in 15° steps, as little as they can, off other texts, dimension rows and values
  and the points other annotations point at. A label whose script sets an angle keeps it. Instruct
  part labels fan out from the middle of the drawing through the layout.
- **Room around a drawing** is measured from what the annotations draw (`svgExtent()`), at two
  scales so the part fixed in page millimetres and the part in the model separate; `resolveScale`
  takes a room per side. Deleted: `annotationMarginMm`, the dimension row helpers and the View's
  `_dimRows`/`_dimRowsMm`.
- **Viewer.** One layout per frame for labels, dimension values and callouts. Labels swing around
  their anchor and keep a side they chose; dimension values slide along their line or move off it
  on a leader drawn in the overlay.
- **Review fixes.** Render requests from the overlays are no longer dropped; a label passes an
  angle to the viewer only when the script set one; the layout places dimension lines through the
  drawing's own projection; a view keeps at least a quarter of its size for the drawing and warns
  once when the annotations do not fit; `annotator.label([x, y, z])` and
  `annotator.callout([x, y, z])` no longer throw.

Tests: `callouts.test.ts`, `labelLayout.test.ts`, `valueLayout.test.ts` and additions to the
dimension, label, Instruct, view label and dimension row tests in core; `gltf-callouts.test.ts` in
ui. Pages of plans, isometries and elevations with dimensions, labels and callouts were rendered
before and after each step and compared; the viewer was checked in a headless browser with the real
overlay components over a flat stand-in model.

## Review and decisions by the human

- Chose columns and radial for callouts and dropped the numbered layout; decided that on paper a
  callout with a hidden anchor is shown, not left out.
- Asked to make the layout of labels, callouts and dimensions generic, and approved the six-step
  proposal and each step after its report.
- Asked for the follow-up "Fix 1": dimension values in the viewer avoid each other.
- Ran a code review on the work. Of its six findings, the five in this work were confirmed and
  fixed on the human's approval; the sixth (a quoted font name lost in inline SVG images,
  `Image.ts`) is outside this work and was left alone.
- Asked that the AI disclosures contain no Dutch, so the Dutch prompts appear here translated.
- Left open: labels and moved values do not avoid the drawing's line-work or other leaders; radial
  callouts with two anchors near the middle can drop the same way; on the brep kernel a solid's
  anchor falls back to the middle of its bounding box.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 9d092b1 | Annotations: callouts, one shared layout on paper and in the viewer | 15:07 (implement callouts), 15:44 and following (generic layout, steps 1–6), 06:49 (Fix 1), 20:33 (review fixes), 09:32 (commit) |
| (this commit) | Record: callouts and the annotation layout, closed | 09:32 (commit) |
