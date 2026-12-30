# Hardware review: curve primitives instead of trigonometry

| | |
|---|---|
| Dates | 2026-12-24 → 2026-12-25 |
| Model | Claude Fable 5.2 (claude-fable-5-2), 1M context, Claude Code agent |
| Tool | Claude Code as agent; the commits and this record were prepared with Claude Opus 5.5 (claude-opus-5-5) on 2026-12-30, see [records in English](./2026-12-30-records-in-english.md) |
| Human | Mark van der Net: wrote the prompts, asked for the review and its focus, chose the approach and the names, decided on the four open questions |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

Follows [the hardware library](./2026-12-24-hardware-library.md), whose 55 scripts this review is about. The session
continued with [export flags and dimensions of views](./2026-12-25-export-flags-view-dims.md), on another model.

## Prompts (verbatim, local time)

The session started with prompts about pulling the repository and an overview of the scripts; at the human's request
(the first prompt below) those are left out. All prompts are in English.

```
2026-12-24 22:15 +0100  Ok omit these above prompts from the record.
                        I want to go into review mode.
                        Please do a code review. Focus on readability, allman style, chained methods on new lines, no for loops (use array map/reduce/foreach) and other best practices
2026-12-24 22:26 +0100  Lets dive into goniometry first, simple things we could accept but can we categorize the use of it?
2026-12-24 22:30 +0100  All the ones involving geometry can be part of Curve primitives?
2026-12-24 22:32 +0100  Yes go ahead
2026-12-25 10:58 +0100  1. Ok. 2. Yes. 3. Remove. 4. Fix
```

The answers of 2026-12-25 are to these four questions of the agent:

1. Change the kernel so an elliptical arc stays exact when it is joined to other curves (a new wasm build)?
2. Are the names `regularPolygon`, `star` and `arcAround` right?
3. Should the trigonometry of the hexagon head's chamfer and of the carriage bolt's cap go too?
4. Fix the three layer mistakes the review found (`drawer_slide`, `undermount_slide`, `door_lock`)?

## Proposals (agent output, approved by the human)

**Review of the 55 scripts.** No `for` or `while` loops and Allman braces almost everywhere. One real bug: `layer('x')`
on a layer that already exists does not activate it, so helper lines of `drawer_slide`, `undermount_slide` and
`door_lock` ended up in the wrong layer. Readability: 254 lines with three or more chained methods, 217 lines longer
than 140 characters, 66 nested ternaries, size tables as rows of unnamed numbers.

**Trigonometry, by kind.** 43 lines in 29 scripts:

| Kind | Lines | Scripts | Proposal |
|---|---|---|---|
| Hexagon from its corners | 19 | 8 | a regular polygon in core |
| Arc or rounding as a list of points | 15 | 14 | `fillet()`, or an arc around a centre |
| Star or ribs around a circle | 3 | 3 | a star in core |
| Wave along a line | 1 | 1 | keep |
| Length with Pythagoras | 4 | 4 | keep, it is not geometry |

**Curve primitives.** Three functions in core, each on a `Curve` primitive of meshup (csgrs has the regular polygon and
the star already): `regularPolygon(sides, radius, center, 'corners' | 'flats', plane)`, `star(points, outer, inner,
center, plane)` and `arcAround(center, radius, startAngle, endAngle, plane)`, the radius a pair for part of an ellipse.
On brep they become the same edge or wire. Rounded corners go to the existing `fillet()`.

## What changed

meshup:
- `Curve.RegularPolygon()`, `Curve.Star()` and `Curve.ArcAround()`, also elliptical.
- Joining curves: a straight piece takes the plane of the curve next to it, so an elliptical arc stays one exact arc
  instead of 500 short lines (`Curve3DJs::concat`). Two curves on parallel planes were silently flattened onto one;
  that is fixed too. `connect()` failed on curves that already touch; they are now joined, as brep did.
- Elliptical arcs are sampled in plain numbers: joining went from 117 ms to 0.3 ms.

core:
- `regularPolygon()`, `star()` and `arcAround()` in the modeler, on both kernels. On brep an elliptical arc is one
  weighted Bezier instead of a spline through 24 points.
- `fillet()` on brep skipped the corner where a closed outline starts, or failed. The outer bend of `angle_bracket`
  was never rounded on brep; it is now, as on mesh (volume −1.55 %).

Scripts (committed with the later work of the session, see the next record):
- 21 scripts without trigonometry: from 43 lines in 29 scripts to 5 lines (four `Math.hypot`, the wave of
  `corrugated_sheet`).
- `knob`, `glide` and `ridge_tile` are round now: up to 5 % more volume than the old polygon.
- The three layer mistakes are fixed with `.activate()`.

Checks by the agent: all 55 scripts on both kernels before and after (660 runs, no errors, 48 scripts the same, the
seven differences the intended ones), the scans 220/220, meshup 1626 tests, core 2765 tests. The three failures of
`ifc.house.test.ts` were there before and give the same numbers.

## Review and decisions by the human

- Asked for the review and set its focus: readability, Allman style, chained methods on new lines, no `for` loops.
- Chose to look at the trigonometry first, and decided that what is geometry belongs in curve primitives.
- Approved the proposal of three functions and `fillet()` for the rounded corners.
- Approved the kernel change and its wasm build, accepted the names, had the chamfer and the cap rewritten without
  trigonometry, and had the layer mistakes fixed.
- Left the other style points of the review (long lines, chains, nested ternaries, size tables) for later.

## Known and left open

- The rebuilt wasm is 0.4 MB smaller than the one committed before (8.25 against 8.67 MB) and its exports are in
  another order. The integrity check passes; the cause is not known.
- The style points above.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| meshup 18c0f08 | Curve primitives: regular polygon, star and arc around a centre | "Yes go ahead", "1. Ok. 2. Yes. 3. Remove. 4. Fix" |
| 7b1cd04 | regularPolygon(), star() and arcAround() on both kernels | "Yes go ahead", "1. Ok. 2. Yes. 3. Remove. 4. Fix" |

The script changes of this part are in 424992e, with the work of [the next record](./2026-12-25-export-flags-view-dims.md).
