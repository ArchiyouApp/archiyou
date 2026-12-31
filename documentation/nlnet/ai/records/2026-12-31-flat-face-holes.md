# Holes in booleans of flat faces (both kernels)

| | |
|---|---|
| Dates | 2026-12-31 → (open) |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, agreed to the change of behaviour |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

The session that builds the joints module found that a flat face minus a face inside it stays whole on the mesh kernel. The agent found it was wider: a hole was also lost at every next boolean, and on the brep kernel a round outline cut nothing. It proposed to have subtract, intersection and union keep and cut holes on mesh faces, with the cases as tests on both kernels, to change the meshup test that expected the old behaviour, and to look at the round outline on brep in the same go. The human agreed.

## What was found and changed

- **Mesh kernel.** `Polygon` worked with outlines only. Subtract, intersection and union now work on regions, an outline with its holes (`flatRegions.ts`), through the 2D boolean that meshup already had for sketches. That one rounds on a grid, so every corner is put back on the corner or crossing it came from. Pieces thinner than the grid are dropped.
- **What follows from it.** The area leaves out the holes; a copy, an extrusion and a conversion to a mesh keep them.
- **Brep kernel.** An outline drawn in the plane of a flat face now counts as the region it bounds, as on mesh (`_regionOnFace` in `Shape.ts`).
- **Changed behaviour.** A cutter that lies fully inside a face makes a hole, where the face used to stay whole. One test in meshup expected the old result and was changed.

## What still differs or is left

- A cut that severs a face: mesh keeps the largest piece and warns, brep keeps all pieces.
- Mesh projects a cutter onto the plane of the face, brep wants it in that plane.
- On mesh, `split()`, `cutoff()` and `offset()` still drop holes, with a warning; `loft()` and `toCurve()` use the outline only.

## Checks

- New tests: 16 in meshup, and 32 in core that run on both kernels.
- All 29 example scripts, 3,741 parts, on the old and the new mesh kernel: identical, at the same speed.
- The suites of meshup, core, ui and the joints module. The three failures in core (`ifc.house`) were there before.

## Review and decisions by the human

- Agreed to the change of behaviour before it was made.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
