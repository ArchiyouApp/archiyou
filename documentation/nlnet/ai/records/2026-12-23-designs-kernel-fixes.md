# The designs on both kernels: drawings, booleans and test runs

| | |
|---|---|
| Dates | 2026-12-23 → 2026-12-23 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent, no separate plan |
| Human | Mark van der Net: wrote the prompts, decided the order of the scripts and how intersection() answers, asked for the commits |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

The designs in the core tests had to run without errors on mesh and brep and each give a document "spec".
The scripts themselves are script work and not part of this record; the kernel, tooling and test code that
came with them is.

## Prompts (verbatim, local time)

```
2026-12-23 11:38 +0100  in the core tests/cadscripts (and subfolder) i want only the cadscripts i started archiyou with and will keep in sync with the database. there has been gathering a lot of others. Can you propose a new order?
2026-12-23 11:42 +0100  what is corpus? its also a vague name
2026-12-23 11:43 +0100  maybe just call them tests/execution ?
2026-12-23 11:44 +0100  what wrong with the boxpubtest?
2026-12-23 11:45 +0100  ok to make it more clear: why not rename cadscripts => designs - and move components into the tests folder?
2026-12-23 12:22 +0100  please check where the latest version is: locally or in the tunneled db
2026-12-23 12:31 +0100  please get the latest versions here locally and start fixing them. All these designs should have no errors, work on mesh and brep equally and should output a
                          valid consistent doc called "spec" with shows basic drawings a table of parts (use the new make.parts) - use the titleblock new description field to add a
                          little context.
2026-12-23 14:59 +0100  for the good to knows: make this consistent and do it like meshup. One can check if something is a shape collection or not. Fix the autoDim() on brep.
2026-12-23 15:55 +0100  go ahead and bring the fixed scripts to the tunneled db. Then commit and push according to your stated approach
```

## What changed

meshup:
- A slice sorts its crossings along the cut, holes included, and faces with a notch are triangulated: a plan no
  longer draws lines across a door (Rust, wasm rebuilt).
- `Solid.obbox()` also tries a box on the largest faces: a beam with a slanted end got a box too large.
- `Polygon.extrude()` with a negative length gave a solid turned inside out.
- The seam between two sloped cuboids is drawn where they touch, not around their bboxes.
- `intersection()` gives the shape when one piece is shared and a `ShapeCollection` when there are several, for
  solids, polygons and collections as curves already did; `isShapeCollection()` on every shape.

core:
- brep `intersection()` and `intersect()` answer as on mesh. The kernel boolean is tried the other way round when it
  fails, and says so when that fails too: a failure read as "nothing shared".
- brep `mirror()` works in place; isometries from other corners are upright; pieces of a line without length are left
  out of drawings.
- `autoDim()` works on a `collection()` on brep, and links the dimensions to it.
- The CLI's clash check counts every shared piece on brep and reports a failed boolean.
- The test runs moved to `tests/execution`, with a small make database; a new test checks that every design gives a
  document "spec" with a parts list on both kernels.

## Review and decisions by the human

- Asked for the scripts of the core tests by kind, and chose the names: designs, components, execution.
- Kept `boxpubtest` and `programmaticparams` among the designs.
- Decided that brep follows meshup for `intersection()`: one shape or a collection, which a script can check.
- Asked for the fix of `autoDim()` on brep after it was reported.
- Asked for the commits after the report of the changes and the test results.

## Known and left open

- Mesh booleans now and then report an overlap between solids that only touch, at some sizes.
- Two solids that share nothing give an empty `Solid` on mesh and null on brep.

## Commits

| Repository | Subject |
|---|---|
| meshup | Plans through doors and drawings of sloped parts drawn right |
| meshup | intersection() gives every shared piece, on all shapes |
| archiyou | brep as mesh: intersection(), mirror(), iso; autoDim() on collections |
| archiyou | Test runs in tests/execution; every design checked for its spec |
