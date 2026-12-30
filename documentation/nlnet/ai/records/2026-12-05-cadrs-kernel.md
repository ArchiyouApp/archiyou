# cadrs: the brep kernel, in place of OpenCascade

| | |
|---|---|
| Dates | 2026-12-05 → 2026-12-06 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, in a worktree (`cadrs`) |
| Human | Mark van der Net: wrote the prompts, chose cadrs over OpenCascade after the brepbench and springrep comparison, asked for the make module on brep and for the mesh ↔ cadrs API and result parity |
| Branch | cadrs (worktree), fast-forwarded into develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

One session, continued after context compaction. The `[Image: ...]` lines are screenshots the
author pasted (renders of the brep house).

```
2026-12-05 20:12 +0000  Can you do a pull, then start a worktree named cadrs where you use cadrs to replace our opencascade kernel for brep. Test all the things, compare with the existing OCE and meshup kernels. Also pay attention to visualisation such as projections. Show me some complex examples like the  ur_house_detailed_layers script (see db tunneled, on the production server). I want to see good elevations, isometries etc (translated from Dutch)
2026-12-05 20:12 +0000  Repeat the above (translated from Dutch)
2026-12-05 21:21 +0000  [Image: original 1600x2400, displayed at 1568x2352. Multiply coordinates by 1.02 to map to original image.]
2026-12-05 21:22 +0000  [Image: original 1600x2302, displayed at 1596x2296. Multiply coordinates by 1.00 to map to original image.]
2026-12-05 21:22 +0000  [Image: original 1600x3084, displayed at 1336x2576. Multiply coordinates by 1.20 to map to original image.]
2026-12-05 22:26 +0000  There is an error in the walls of the house in cadrs, you saw right? Also the roof height is not fitting the wall height of front top wall (but this is in both). Continue work the work
2026-12-05 22:28 +0000  [Image: original 1600x2621, displayed at 1505x2464. Multiply coordinates by 1.06 to map to original image.]
2026-12-05 23:07 +0000  Whats the diff in perf between meshup, oce and cadrs?
2026-12-05 23:25 +0000  Can you fix the make module for brep, both oce and cadrs
2026-12-06 08:39 +0000  What do you think of replacing OCE with cadrs? https://brepbench.org/ offers an overview of brep kernels and cadrs is a pretty nice one. Are there others? Can you see if there are difference in approaches? Is cadrs a decent option?
2026-12-06 09:11 +0000  Continue to 1. Can you also check springrep on the important features for archiyou?
2026-12-06 10:00 +0000  Whats the difference in speed?
2026-12-06 12:49 +0000  Ok go ahead and replace OCE with cadrs.  Test meshup vs cadrs api and result consistency
2026-12-06 14:32 +0000  Yes load the wasm file.  Then can you merge into develop branch after testing?
```

## Plan (agent output, agreed in the conversation)

There was no plan-mode plan: the work went step by step on the author's prompts.

1. Replace the OpenCascade (opencascade.js) wasm under the brep layer with cadrs, compiled to
   wasm in `packages/cadrs-wasm` (pinned commit, one local patch, a handle API in `src/lib.rs`).
   Keep the brep layer's API; port its kernel calls to cadrs.
2. Test against the mesh kernel (meshup) and the old OCE build: unit suites, the cadscripts and
   their parity table, projections (hidden lines, sections, elevations, isometries), and a
   complex model (ur_house_detailed_storeys).
3. Make the make module run on brep (walls, roofs, floors), with the semantics of meshup where
   the brep layer differed (closed outlines as regions, extendTo, in-place intersect/connect).
4. Compare cadrs with the other kernels on brepbench and test springrep on what Archiyou needs
   (near-touching booleans, sections, hidden lines, 2D, wasm, speed). Decision by the author:
   cadrs replaces OCE.
5. Finish the replacement (no OpenCascade left as the kernel in code, UI, docs or packaging) and
   test the mesh ↔ cadrs API and results: a snapshot of the public methods of both kernels'
   classes (`api-surface.test.ts`), every API reference example run on both kernels
   (`api-examples.parity.test.ts`), the cadscripts parity table; fix what diverges.
6. Load the kernel's `.wasm` file first in a browser, with the base64 as the fallback (as meshup
   does), so the editor no longer downloads the kernel as 10 MB of JavaScript. Then merge into
   `develop`.

## Review and decisions by the human

- Asked for complex examples (the ur_house storeys model) with elevations and isometries and
  reviewed the renders; pointed out the wall error and the roof height in the brep house.
- Asked for the speed of mesh, OCE and cadrs, and of cadrs and springrep.
- Asked to make the make module run on brep.
- Asked for a comparison of brep kernels (brepbench) and a test of springrep; decided to replace
  OCE with cadrs after it.
- Asked to test the mesh ↔ cadrs API and result consistency; accepted the reported divergences
  (millimetre differences in tomy, Faces vs Solids for diagram pieces in gardenchair, a few stray
  vertices, sphere tessellation and a meshup front-view bug in the API examples).
- Decided that the kernel's `.wasm` file is loaded first, and asked to merge into `develop` after
  testing.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| 4eef9fd | Brep: cadrs replaces OpenCascade | 2026-12-06 12:49 and 14:32 (and the earlier ones on make and the house) |
| d4ce84f | Tests: mesh ↔ cadrs parity | 2026-12-06 12:49 |
| (this commit) | the record closed | 2026-12-06 14:32 |
