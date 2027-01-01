# Holes in booleans of flat faces (both kernels)

| | |
|---|---|
| Dates | 2026-12-31 → 2027-01-01 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, agreed to the change of behaviour |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
```
2026-12-31 21:27 +0000  Ok go ahead
2026-12-31 22:20 +0000  yes, start with split, cutoff and offset
```

## Plan (agent output, reviewed by the human before implementation)

The session that builds the joints module found that a flat face minus a face inside it stays whole on the mesh kernel. The agent found it was wider: a hole was also lost at every next boolean, and on the brep kernel a round outline cut nothing. It proposed to have subtract, intersection and union keep and cut holes on mesh faces, with the cases as tests on both kernels, to change the meshup test that expected the old behaviour, and to look at the round outline on brep in the same go. The human agreed.

## What was found and changed

- **Mesh kernel.** `Polygon` worked with outlines only. Subtract, intersection and union now work on regions, an outline with its holes (`flatRegions.ts`), through the 2D boolean that meshup already had for sketches. That one rounds on a grid, so every corner is put back on the corner or crossing it came from. Pieces thinner than the grid are dropped.
- **What follows from it.** The area leaves out the holes; a copy, an extrusion and a conversion to a mesh keep them.
- **Brep kernel.** An outline drawn in the plane of a flat face now counts as the region it bounds, as on mesh (`_regionOnFace` in `Shape.ts`).
- **Changed behaviour.** A cutter that lies fully inside a face makes a hole, where the face used to stay whole. One test in meshup expected the old result and was changed.

## Second step: split, cutoff and offset

The human agreed to let these take the holes along too.

- **Mesh, split and cutoff.** They run on the same regions as the booleans. Since the area leaves out the holes, they had refused a face with a hole altogether.
- **Mesh, offset.** Written anew for a region with its holes (`flatOffset.ts`). Rings that stay clear of each other are moved; otherwise what lies within the distance is cut away edge by edge. So holes close, meet or run into the outline as they should.
- **Both kernels.** An offset past the middle of a face gave the outline turned inside out, with an area. Now nothing is left: mesh gives `null`, brep a copy of the face, both with a warning.
- **Brep.** `offset()` takes holes along (`Face.ts`). A line through a hole splits the face (`_sheetThroughHoles` in `Shape.ts`). The corner names of mesh (`sharp`, `round`, `smooth`) work on brep.

## What still differs or is left

- A cut that severs a face: mesh keeps the largest piece and warns, brep keeps all pieces.
- Mesh projects a cutter onto the plane of the face, brep wants it in that plane.
- On mesh, `loft()` and `toCurve()` use the outline only.
- An offset at which the outline runs into itself (a slot closes, a neck breaks): mesh works it out, brep keeps the face as it was and warns. A hole that only partly closes is closed as a whole on brep, with a warning.
- Splitting with a closed shape: brep also gives the part inside it, mesh only what is around it.

## Checks

- New tests: 31 in meshup, and 48 in core that run on both kernels.
- Offsets of 400 random regions against the distance of 120,000 points to them: no point on the wrong side. A smaller set is kept as a test.
- All 29 example scripts, 3,741 parts, on the old and the new mesh kernel, after each step. The first step: identical. The second: the same boxes, volumes and areas; some beams of `gardenchair` have a face less.
- The suites of meshup, core, ui and the joints module. The three failures in core (`ifc.house`) were there before.

## Review and decisions by the human

- Agreed to the change of behaviour before it was made.
- Chose to do split, cutoff and offset next.
- Approved the four commits by their messages, and with them the changed answer of an offset past the middle of a face.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 9373352 (meshup) | Booleans of flat faces cut and keep holes | 12-31 21:27 |
| 24d4030 | Holes in flat faces work on both kernels | 12-31 21:27 |
| 0fe0b13 (meshup) | Split, cutoff and offset of flat faces take holes along | 12-31 22:20 |
| d6a4890 | Split and offset of faces with holes, on both kernels | 12-31 22:20 |
