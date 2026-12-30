# Hardware review: anchor checks, export flags and dimensions of views

| | |
|---|---|
| Dates | 2026-12-25 → 2026-12-30 |
| Model | Claude Opus 5.6 (claude-opus-5-6), 1M context, Claude Code agent |
| Tool | Claude Code as agent. The script changes of the first part of the review were made with Claude Fable 5.2 (claude-fable-5-2), and `hardware.overview.test.ts` was started with Claude Opus 5.5 (claude-opus-5-5). The commits and this record were prepared with Claude Opus 5.5 on 2026-12-30, see [records in English](./2026-12-30-records-in-english.md) |
| Human | Mark van der Net: wrote the prompts, asked for the check drawings, the export flags and the diameters, chose `autoDim('view')`, decided what went into the commits |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

The same session as [curve primitives instead of trigonometry](./2026-12-24-curve-primitives.md), after a switch of
model. The commit with the 55 scripts holds the changes of both parts.

## Prompts (verbatim, local time)

Prompts in Dutch, or partly in Dutch, are given in English and marked *(translated)*.

```
2026-12-25 13:27 +0100  Please give me all isometries with anchors (blue) and axis (red) as geomtry for checks   (translated: "met" → "with")
2026-12-25 18:53 +0100  Add flags for exporters, including helpers, visible etc
2026-12-28 16:25 +0100  Can you show me some spec docs of the hardware?
2026-12-28 16:37 +0100  Show me the code for the doc part of one
2026-12-28 16:43 +0100  roundDecimals: ok. And by default.
                        Foldout view uses Shape.autoDim() right? Can  we implement the circle diameter annotation there? Just a linear dim lines?
2026-12-28 17:11 +0100  Less important. For part like shapes there is autoDim part, i wonder if its not a good idea to use only that?
2026-12-28 17:21 +0100  Yes
2026-12-28 19:20 +0100  Tell me about the steps
2026-12-28 21:33 +0100  Ok turn it one for hardware
2026-12-28 21:33 +0100  Try again
```

Both prompts of 21:33 got no answer: the model service returned an error, and nothing was changed.

The commits were made in a later session:

```
2026-12-30 09:46 +0100  Can you check if we committed the hardware components?
2026-12-30 09:48 +0100  Please commit work under AI disclosure policy, make sure all prompts are EN. Then place all hardware scripts in tunneled db under archiyou user for review in editor
```

## Proposals (agent output, approved by the human)

**Check drawings.** Every script, front and back, on both kernels, with each anchor as a blue circle and its axis as
a red arrow, drawn as lines in the drawing. Found on the way: the STL export also takes hidden helper shapes, like the
drill hole of `hex_bolt`.

**Export flags.** The same flags for every exporter:

| Flag | Default | Takes |
|---|---|---|
| `includeVisible` | `true` | visible shapes |
| `includeHidden` | `false` | hidden shapes and shapes in hidden layers |
| `includeHelpers` | `false` | helper shapes, like the hole of a bolt |
| `all` | `false` | hidden shapes and helpers |

As an option (`modeler.toSTL({ includeHelpers: true })`) or in an output path
(`default/model/stl?includeVisible=false&includeHelpers=true`). GLB keeps the whole scene, hidden shapes switched off,
for the viewer; IFC always takes the openings in walls; FreeCAD gets asked-for hidden shapes with visibility off.

**Dimensions of a view.** `foldoutView` had its own code for the outer sizes, and `autoDim` skipped circles. `autoDim`
of the kind `'part'` does not fit a view: a view is a collection of loose lines, and `'part'` dimensions every edge.
Instead:

1. `autoDim('view')`: the outer sizes and the diameters, once per size and view with the count (`20x Ø5`).
2. `foldoutView` only calls `autoDim('view')`; `diameters: false` turns the diameters off.
3. `steps: true` adds the jumps in the outline (plate thickness, head height, the length of a bolt): lines across
   the axis where the outer edge moves at least 10 % of the drawing; patterns of more than 5 pieces, pieces over 95 %
   of the whole, the outer pieces of a symmetric `a | b | a` and sizes another view already gave are left out.

## What changed

meshup:
- `Polygon.holes()` gives the holes as closed curves (it was private).

core:
- `exporters/exportScope.ts`: which shapes an export takes, used by STL, OBJ, AMF, SVG, DXF, DAE, IFC, FreeCAD, SCAD
  and GLB, and by output paths. Also fixed: an output path to STEP always failed (now `modeler.toSTEP()`, brep only,
  with a warning on mesh), and a shape with `.hide()` was still drawn in SVG.
- `annotator/circles.ts` and `annotator/steps.ts`; `autoDim('view')`, and `autoDim()` of a flat part with round holes
  gives the diameters too. `make.foldoutView()` uses it, with `roundDecimals` (default 1), `diameters` and `steps`.
- The CLI skill and the README of core describe the flags and the options.

Scripts:
- The `roundDecimals` line is gone from all 55 scripts; nine that had 0 pass `roundDecimals: 0`.
- `steps: true` on `hex_bolt` and `angle_bracket`.
- With the changes of the first part: the curve primitives, `fillet()` and the layer fixes.
- `tests/execution/hardware.overview.test.ts`: the overview and the check drawings, run by hand
  (`OVERVIEW=1 ANCHORS=1`).

Checks by the agent: 75 new tests for the flags and 18 for the dimensions, on both kernels; all 55 sheets render on
both kernels, every dimension line of the sheets in the same place after the move to `autoDim('view')`. At the commit
(2026-12-30), on the hardware work alone, without the topology work of another session in the same checkout: meshup
1627 tests, core unit tests 2869, of which the three of `ifc.house.test.ts` fail as before.

## Review and decisions by the human

- Asked for the check drawings with anchors and axes, then for flags on every exporter after the report that STL
  takes helpers.
- Accepted `roundDecimals` as an option of `foldoutView`, and asked for it by default.
- Asked for the diameters of circles in `autoDim`, as plain linear dimension lines.
- Asked whether `autoDim('part')` alone would do; approved the agent's counter-proposal `autoDim('view')` with steps.
- Asked for `steps` on all hardware scripts; that was not carried out (service errors), so it is on for `hex_bolt`
  and `angle_bracket` only.
- On 2026-12-30: had the hardware work committed on its own, without the topology work, and put the 55 scripts in
  the editor as the `archiyou` user for review.

## Known and left open

- `steps` is on for two scripts only; on round parts the same size comes twice (x and y), and the self-drilling screw
  gets steps of 0.5 and 0.6.
- Diameters on bolts, nuts and washers also measure chamfers (`Ø16.9` on the hex bolt head).
- In the check drawings: `bolt1` and `bolt2` of `post_base` are on the +x side of the fork only, and `entry` of
  `threaded_rod` is at the bottom, pointing up.
- The editor has no buttons for the export flags yet.
- `autoDim()` on mesh gives no diameters for a face selected from a solid (`select('F||top')`); use `elevation('top')`.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| meshup d3eec37 | Polygon.holes(): the holes as closed curves | "roundDecimals: ok. And by default. Foldout view uses Shape.autoDim() right? ..." |
| 73a3bc5 | Export flags: includeVisible, includeHidden, includeHelpers and all | "Add flags for exporters, including helpers, visible etc" |
| a58faf8 | autoDim('view'): outer sizes, diameters and steps, used by foldoutView | "roundDecimals: ok. And by default. ...", "Yes" |
| 424992e | Hardware scripts: curve primitives, layer fixes, dimensions of views | "Please do a code review. ...", "1. Ok. 2. Yes. 3. Remove. 4. Fix", "roundDecimals: ok. And by default." |
