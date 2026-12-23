# Hardware on both kernels: screw threads, names, scale per axis and drawings

| | |
|---|---|
| Dates | 2026-12-23 → 2026-12-23 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent; the plan for the library is kept outside the repository |
| Human | Mark van der Net: wrote the prompts, set the rules for the scripts, chose LOCALE + SIZE, asked for the same results on brep and for the commits |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

Twelve generic hardware components (screws, bolts, nut, washer, nail, brackets, joist hanger, post base) were
written as scripts in `packages/core/tests/hardware`. The scripts are script work and not part of this record.
What the kernels needed to make them the same on mesh and brep is, with its tests. An earlier model of the same
family wrote a first plan for the library; none of the code here is from it.

## Prompts (verbatim, local time)

```
2026-12-23 11:41 +0100  I want to introduce a curated library of components for wood working, furniture and building. Can you research existing things like that in the open source world (openscad etc) and come up with a essential selection of fasteners, brackets, profiles etc. /effort xhigh
2026-12-23 11:59 +0100  ok the list sounds about right. let us first focus on building. some notes on the design: yes I would to have an easy way to 'apply' fasteners to pieces - although at first this can be just by having the geometry (hidden) to subtract with. Another question i have: what about detail? For some we need a 'level of detail' param: low, medium, high maybe? For screws this would be low as a couple of lines, medium as solids without any detail, high with full threads, head rounding etc. For the last we might bump into modeling constraints of a mesh kernel?
2026-12-23 12:15 +0100  just where to fit this in: i want to create the scripts here locally (maybe just in tests/hardware ?) - I want to have it as normal scripts we later place on the server (with tag: hardware / components). The use should be with $component. So for example beam = ...; beam.subtract($component('bolt').model().hole); <== model() returns ShapeCollection, .hole => is a group name : that works right?
2026-12-23 12:22 +0100  please check, review and improve what sonnet has produced in this context and the plans/COMPONENT_LIBRARY.md
2026-12-23 12:39 +0100  give me some choices on these questions
2026-12-23 12:55 +0100  I want you to first compile a list of 50 hardware components in the building and furniture category. For US and EU market. It should be based on spec ranges you find on the internet. Please chose the most-used ones, add a estimation of usage and give sources your research.
2026-12-23 13:38 +0100  i would also like things like corrugated sheet/profielplaat, basic roof tiles - the basic construction products as parametric components. You think there are handy?
2026-12-23 13:44 +0100  keep it simple, these products - no tubes/gutters/etc. Keep focus on 1 and 2. Add these to the list.
2026-12-23 13:52 +0100  If not already, lets gather some visual materials to aid building these scripts. Get a good feeling of the parameter space of types and presets that are most standard.
2026-12-23 14:34 +0100  Please start implementation one by one of basic hardware components - add them to tests/hardware directory. Every script should have a well define parameter space, including locale: US/EU, level of detail. In the presets the most used variants - but keep them to a max of 10. For every component add a spec sheet with a foldout view and basic description in the titleblock. Keep the code simple and flat - no functions, nests, for loops (use forEach), simple variable names (no too many camelCases), add documentation lines on more difficult parts, but keep it self-explainatory. Do a test of the script and spec with a scan of its parameter space. Keep track of the execution speed and model size for variety of detail levels.
2026-12-23 15:49 +0100  please fix brep for me so we have parity. Explain the LOCALE + SIZE vs PRODUCT for me?
2026-12-23 18:46 +0100  yes LOCALE + SIZE is good. We'll later update the product data
2026-12-23 18:49 +0100  first i want you to commit any core work so we can merge other work into it
```

## What changed

core, brep kernel:
- `revolve()` of a closed flat outline gives a solid that is in view, as on mesh.
- What is extruded or revolved from an outline is named after its own variable, not after the outline.
- `scale()` and `scaled()` take a factor per axis, `scale([1, 2, 0.5])`.

cadrs, the kernel under brep, as patches on its pinned commit (`packages/cadrs-wasm/patches`):
- 0002: booleans with a screw thread failed or gave a wrong solid at many numbers of turns. Points and shapes were
  recognised from a fixed number of samples, which on a thread can all lie on another turn or at one angle.
- 0002: a drawing showed the back of a thread through its rod, and lines at the joints between its parts.
- 0003: the box of a flat curve took far too long. The sheet of a bolt with full thread went from 20 to 7 seconds.
- The wasm is rebuilt from these sources.

meshup:
- `sweep(..., segments)`: facets per full turn of the path, as `revolve()` has. A thread is much lighter with 24.

Tests:
- `fasteners.parity.test.ts`: the above on both kernels; threads of 8 to 33.5 turns against the calculated volume, and
  the length of the lines in their drawing.
- `hardware.scan.test.ts`: every preset of every component, the same model on both kernels, and on request the
  whole parameter space. `hardware.scan.txt` holds the times and sizes per level of detail.

## Review and decisions by the human

- Approved the list of components; generic ones only, no products of a vendor, no beams, boards, gutters or tubes.
- Set the rules for the scripts: EU and US, three levels of detail, at most 10 presets, a spec sheet, flat code.
- Asked for the same results on brep after it was reported that the scripts ran on mesh only.
- Chose `LOCALE` + `SIZE` over a param with product ids, after an explanation of both.
- Asked for the commits after the report of the changes and the test results.

## Known and left open

- A drawing on brep has a line where a shank tapers, which mesh leaves out: brep has no `featureAngle`.
- Full threads are slower on brep: a bolt with its sheet takes 7 seconds, a threaded rod 50.
- The hole of a component has 8 sides on mesh and is round on brep.
- The two kernel patches are not reported to cadrs yet.

## Commits

| Repository | Subject |
|---|---|
| meshup | sweep(): segments sets the facets per turn of the path |
| archiyou | Hardware the same on brep as on mesh: threads, names, scale per axis |
