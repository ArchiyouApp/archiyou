# Projection lines: colours, contours and dimension lines on cadrs, cylinder outlines on meshup

| | |
|---|---|
| Dates | 2026-12-06 → 2026-12-07 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, compared the isometries of the cadscripts on both kernels and chose what to fix |
| Branch | develop (archiyou), develop (meshup submodule) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

The same session as [the cadrs kernel record](./2026-12-05-cadrs-kernel.md), after it closed.

```
2026-12-06 18:35 +0000  Can you show me all cadscripts (files) isometries in meshup and cadrs compared?
2026-12-06 18:50 +0000  Fix the colours, silhouettes and dimension lines in cadrs. Also can you fix the cylinders in meshup? They need the longitudinal lines
2026-12-06 19:27 +0000  1. Make consistent based on meshup 3. Why? Propose way to fix  4. Fix
2026-12-06 22:18 +0000  Ok
2026-12-07 13:11 +0000  Yes
```

"Yes" answers the agent's question whether to implement the proposed speed fix (7 below).

The third prompt answers the list of what the first fixes left open: 1. `hide()` through
`union()` and copies, 2. dashed lines solid on cadrs, 3. cadrs' slow isometries of helices and
cylinders, 4. brep sections in black.

## Plan (agent output, agreed in the conversation)

There was no plan-mode plan. The comparison page (isometries of the 23 cadscripts on both kernels)
showed four differences; the second prompt asked to fix them:

1. **meshup, cylinders without their lengthwise lines.** `classify_edge()` dropped every seam
   between facets closer than the feature angle before it tested for a silhouette, so the
   smooth sides of a cylinder lost their outline. Now such a seam is kept where one facet turns
   to the viewer and the other away (with a margin, so split polygons of one plane seen edge-on
   don't count); truly coplanar and anti-parallel seams are still dropped.
2. **cadrs, no colours.** A collection was projected as one compound, so a line no longer knew
   its shape. The binding's `project()` now gives each line the index of the shape it came from;
   the brep layer projects the members each as itself and gives each line its shape's scene
   style (its layers' with its own on top, visibility left out), as meshup does.
3. **cadrs, silhouettes not drawn as outline.** The binding marks the contour lines: outlines of
   curved faces, free edges of faces, and sharp edges between a face turned to the viewer and one
   turned away (normals at the edge's middle). brep projections put them in an `outline` group,
   which the SVG export draws heavier, as meshup's.
4. **cadrs, no dimension lines.** brep `ShapeCollection.isometry()`/`elevation()` and
   `Shape.elevation()` now carry the dimension lines of what they draw
   (`Annotator.projectAnnotations`), as the meshup projections do.

Then, on the third prompt:

5. **brep, hidden shapes came back visible.** brep `Shape.copy()` copied none of the style, and a
   collection's `union()` gave the fused Shape none either; meshup copies the explicit style
   (hidden included) and fuses into a copy of the first member. Now brep does the same, so in
   kakpinchedstool the hidden leg's copies stay hidden on both kernels.
6. **brep sections in black.** `ShapeCollection.section()` cut one compound; it now cuts and
   projects each member as itself, so the cut and the lines beyond it carry their shape's style.
7. **Why cadrs isometries are slow (analysis, no change).** Measured: the hidden-line removal
   takes 0.01–0.5 s in these scripts; `toSVG()` takes 14–34 s. A projected curve (an ellipse,
   a helix) comes from the kernel as points; the brep layer interpolates a spline through every
   point, and `Edge.toSVG()` samples that spline again with `pointsAlong()`, which places each
   point by arc length (a length integral per point) and doubles the count until the deflection
   is met. Proposed: keep the kernel's points as the drawn curve of a projected edge, so
   `toSVG()` writes them without sampling again; and sample authored splines by parameter
   instead of by length.

Then, on "Yes" (implement 7):

8. **cadrs isometries fast.** Done differently from the proposal where measuring showed more:
   - `Edge.toSVG()` samples a spline by its parameter (a new binding, `pointsAtParams()`): the
     by-length `pointsAlong()` measured the length up to every point. `segmentize()` keeps
     sampling by length.
   - With that out of the way the boxes of the splines took the time (`center()` and
     `moveToOrigin()` in the isometry, a box per edge in the SVG export), the kernel's box of a
     spline being milliseconds. The isometry and elevation now center the drawing on the box of
     the points the projection gave; the SVG export takes an edge's box from the path it wrote.
   - Not built: keeping the kernel's points on the projected edges. The two changes above were
     enough, and points kept with an edge would have had to follow it through every transform,
     chaining into wires and mirroring for the SVG.
   - Result: foundation_screw 32.5 s → 30 ms, spacecurve 35.9 s → 79 ms, ur_floor_foundation
     34.0 s → 116 ms, threadedrod 19.3 s → 0.8 s (isometry plus SVG). The drawings are the same
     within 0.005 mm (the box of the sampled points instead of the exact curves).

## Review and decisions by the human

- Asked for the comparison of all cadscripts and read it; chose the four fixes above. The other
  differences it showed (hide() through union(), dashed lines, slow cadrs isometries, black
  brep sections) came back as the open points of the third prompt.
- On the open points: brep to follow meshup for `hide()` through copies and unions (1); explain
  the slow isometries and propose a fix (3); fix the sections (4). The dashed lines (2) were not
  asked for.
- Tested by the agent: meshup's Rust tests (a new one for a cylinder seen from the side) and TS
  tests, the cadrs smoke test, core's unit and cadscripts tests (two parity tables refreshed: a
  plan line meshup now draws, and float noise), and the isometries of all cadscripts rendered
  again: colours and dimension lines on cadrs as on meshup in every script, the posts of
  ur_floor_foundation and foundation_screw with their lengthwise lines on meshup. After the
  third prompt the unit and cadscripts tests again (no table changes), a probe of hide() through
  copy, mirror, collection copy and union() on both kernels, a section of coloured boxes on both,
  and kakpinchedstool rendered again: the same drawing on both kernels.
- Agreed to implement the speed fix. Tested by the agent: the isometries of all 23 cadscripts on
  cadrs compared with the ones before (same view boxes and point counts, coordinates within
  0.005 mm), unit and cadscripts tests. Two tables (recipe coverage, OpenSCAD round trip) differ
  on ur_house_sketch only: it places windows with an unseeded `Math.random()` and those tests
  run it unseeded, on meshup; they were not refreshed.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| meshup 53864fb | Silhouettes of smooth surfaces: a cylinder keeps its lengthwise outline | 18:50 |
| 2289524 | Projections on cadrs: colours, outlines and dimension lines as on meshup | 18:50 |
| fa3458b | brep as meshup: copies and unions keep their style, sections in colour | 19:27 |
| (this commit) | cadrs isometries in ms: splines drawn by parameter, boxes from points | 2026-12-07 13:11 |
