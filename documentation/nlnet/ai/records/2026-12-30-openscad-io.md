# OpenSCAD IO: review of the exporter, state of the import

| | |
|---|---|
| Dates | 2026-12-30 → (open) |
| Model | Claude Fable 5.2 (claude-fable-5-2), Claude Code agent |
| Tool | Claude Code as agent: read the code, ran the tests and its own probes, wrote the review below; then, on the human's decisions per finding, wrote the code and tests of the round after it |
| Human | Mark van der Net: wrote the prompts, asked for the review, decided per finding what to do |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

Follows [OpenSCAD export: non-parametric .scad from recipes](./2026-09-15-openscad-export.md), where the exporter
was planned and built. This unit is the OpenSCAD IO work after it: first a review of what exists, in both
directions, then the round of fixes the human chose from it. The plan for all of OpenSCAD IO is one file now,
`plans/OPENSCAD_IO.md` (the folder is not in the repository); the import in it is still to be built.

## Prompts (verbatim, local time)

So far; completed when the unit closes.

```
2026-12-30 09:57 +0100  Can you review the OpenSCAD features? Both Exporter and Importer (is there any?). Is there a clear approach, what is the code quality? How useable it is? This is part of the work on OpenSCAD IO for NLNET, so open a record.
2026-12-30 10:10 +0100  ok lets fix 1. then 2. see if you can harden the brep part. 3. an important criteria of IO is that you can actually use it in openscad/archiyou - so are there solutions to those matrix formulations? 4. thats fine. 5. we'll pick that up later. 6. address the weak spots. 7. Please clean up the OPENSCAD.md plan (and others) - and just keep one plan OPENSCAD_IO and keep that updated.
```

## Review (agent output)

### What exists

| Direction | State |
|---|---|
| Export, Archiyou to `.scad` | Built, wired and tested: `packages/core/src/exporters/SCADExporter.ts` (472 lines) on the recipe layer (`modeler/Recipe.ts`), shared helpers `exportGeometry.ts` and `exportStyle.ts`, `Modeler.toSCAD()`, output path `default/model/scad`, editor File ▸ Export ▸ OpenSCAD, delivery files on the server |
| Import, `.scad` to Archiyou | Not built. `plans/OPENSCAD_IMPORT.md` is a design (a `.scad` source becomes an editable Archiyou script, Customizer variables become `$PARAMS`); its spike is "Not started". No parser dependency, no `convert` command, no `$scad` runtime. `src/importer/` is the asset importer behind `$import()` (SVG, DXF, STL, OBJ, glTF, GeoJSON, CityJSON) and does not read `.scad` |

### Approach of the exporter

Clear, and the same as for FreeCAD and IFC. The recorder notes how each shape was made (box, cylinder, sphere,
cone, extrusion, transforms, booleans); `resolveRecipe()` turns that into a tree of primitives in a frame and
booleans; a mapping table per exporter turns the tree into the target's own constructs; a shape the recorder
could not follow is written as its real geometry (a welded `polyhedron()`), with the reason in the file. The
file is the model as built, with fixed numbers: no Customizer parameters, by decision. One module per part
and a `PART` variable to select one (`-D PART="name"` from the command line).

### Verification, run on 2026-12-30

- `pnpm --filter @archiyou/core test:scad`: 95 of 95 pass (5.8 s).
- Corpus round trip (`tests/execution/scad.roundtrip.test.ts`) and recipe coverage: pass (130 s). 24 scripts,
  551 solid parts, each rendered by real OpenSCAD 2025.01 (WASM build, test-only) with Manifold and with CGAL
  and compared with the Archiyou shape on volume and bounds: 549 match within 1e-5 on both engines. The 2
  others are thin roof membranes, 2.5e-5 and 3.3e-5 off, allowed by name in the test.
- 523 of the 551 parts (95 %) are written as CSG, 28 as polyhedra.

### Findings

1. **A line break in a shape or layer name breaks the file.** Names go into `//` comments unescaped
   (`SCADExporter.ts:370`; the header lines at `:448` to `:452` write the script name, bake reasons and skipped
   names the same way). A shape named `'line one\nsphere(1000);'` gives a file OpenSCAD refuses (parser
   error), and the text after the break stands in the file as code. Reproduced. Parameter values are safe
   (`JSON.stringify`).
2. **Brep kernel: 2D shapes are lost, and the kernel is not in the round trip.** A brep face and edge are
   listed as skipped "(no faces)"; on the mesh kernel a closed face becomes a 2D part. The brep branch at
   `:386` comes before the 2D branch at `:414`. The corpus round trip runs the mesh kernel only. A brep sphere
   or cylinder is written as `sphere()`/`cylinder()` with `$fn = 32`, so OpenSCAD's facets are compared with an
   exact solid (a sphere of 20: 32 976 against 33 510); expected, stated nowhere.
3. **Every rotation, mirror and scale is a `multmatrix`** of 12-digit numbers: all 29 placements in
   `gardenchair`, 501 in `ur_roof`. Exact, and unreadable for someone who wants to edit the file. A rigid
   rotation could be `rotate()`, a mirror `mirror()`.
4. **A baked shape is two lines**: all points on one, all faces on the next, up to 150 000 characters
   (`threadedrod`). Editors and diffs struggle with that.
5. **Reach.** The export is in the editor menu and behind the output path only. The CLI cannot write it
   (`archiyou run --pipeline default:scad` is refused), and the help guide names OpenSCAD only in the credits.
6. **Use in OpenSCAD.** `PART` is a free text variable (it could be a Customizer dropdown of the part names);
   layers are comments, so a layer cannot be selected; a model in metres is written in metres with a remark,
   not scaled.
7. **Code.** Readable and well commented, in seven sections. Weaker points: scene nodes and shapes are `any`
   throughout (17 in the file); `colorOf` swallows exceptions; `scadNumber` writes NaN and Infinity as `0`;
   the projection of an edge into a plane is written out three times (`:184`, `:186`, `:299`); `surfaceOf`
   welds the polygons of every solid, also the ones that become a cube, and a baked shape is welded twice,
   with two different tolerances (1e-9 absolute, 1e-9 of the span); `Modeler.toSCAD()` returns the text only
   and prints the whole per-part report to the console at every export, so the corpus test builds the file a
   second time to get the part list.
8. **Documents.** `plans/OPENSCAD.md` still points at `src/modeler/SCADExporter.ts` (it is in `src/exporters/`),
   says "not committed", and shows a header the exporter does not write.

### Usability, in short

As a way to get the geometry into OpenSCAD: good and verified. Parts keep their names, colours and CSG, and
each can be rendered on its own. As OpenSCAD source to work on: limited, by the decision to leave parameters
out and by findings 3 and 4. As IO: one direction of two.

## The round after the review (agent output)

The numbers in the review above are of the morning, before the pull of develop that day; the ones below are
after it (27 test scripts, 704 solid parts).

### 1. Names in comments

`scadComment()` writes every comment line: control characters and line breaks in a name become a space. Shape,
layer and script names, bake reasons and the skipped list all go through it.

### 2. Brep kernel

In the exporter:

- A brep Wire or closed Edge that is flat becomes a 2D part, a Face or flat Shell too; an open one is listed as
  "open curve", a curved surface as such, a point is left out. Before, all of these were "no faces".
- Solids of both kernels go one way: recipe, else the welded faces (for brep: of its tessellation).

In the recorder (`Recipe.ts`), which the FreeCAD and IFC exports share:

- `mirror()` and `mirrorX/Y/Z()` are recorded. They mirror in place, and only the variant that returns a new
  shape had a row.
- The extrusion of a flat face with straight edges, and of a closed outline, is recorded as a prism of its ring.
  Straight is measured on the curve: the edges of a face swept from a line are splines by name.
- `subtract(a, b)` recorded its first tool only. Three parts of `slidercabinet` had a recipe with a tool missing
  (volume 1.1 to 1.6 % off). Every shape among the arguments is a tool now.
- A collection's `subtract()` changed its solids behind the recorder, and the next call that was watched
  (`clearMeshCache`) got the blame. It goes through a method the recorder has a row for (`Shape._subtractInPlace`).

Result on brep: 525 of 704 parts as CSG (75 %; mesh 565, 80 %). On the 551 parts of the scripts of the morning:
286 before, 483 after. Every part renders in OpenSCAD to the model's volume and bounds, apart from the same two
roof membranes as on mesh.

Not done, listed in the plan: `cutoff` and `cutoffBy` on brep, faces with holes or curved edges, an outline whose
corners the kernel leaves a hair apart.

### 3. Readable transforms

A placement is written as `translate() rotate([a, b, c])`, with `mirror()` or `scale()` where there is one, and
checked against the affine it stands for; a matrix only when that check fails or for a shear. On top of that:

- A prism that was moved, turned, mirrored or scaled is written as the prism of the outline that went along, so
  it never needs a mirror or a scale.
- A mirror along an axis in which the shape is its own mirror image (a centred cube, a cylinder sideways) is left
  out.
- An oblique extrusion is the straight prism with its real height under a matrix that only leans it.

In the 27 exported files of the mesh kernel: 1181 placed primitives, 16 matrices (each the lean of an oblique
extrusion), no `mirror()`, no `scale()`. Before: a matrix for every rotated or mirrored primitive, 501 in
`ur_roof` alone.

### 6. Weak spots

- Scene nodes and shapes are typed (`any` 17 to 1); the kinds of shape are told by class.
- `colorOf` no longer catches exceptions.
- `scadNumber` refuses NaN and Infinity; the shape that holds one is skipped and listed.
- One helper for the projection into a plane.
- A baked shape is welded once (twice only when its faces have holes), with one tolerance; a shape with a recipe
  is not welded at all.
- A surface is told from a solid with a gap by the volume along each axis, which a tube without ends does not
  pass (the old test took it for a solid).
- `Modeler.buildSCAD()` gives the text with the part list and report; `toSCAD()` prints the summary line only.

### 7. Plans

`plans/OPENSCAD_IO.md` replaces `OPENSCAD.md` and `OPENSCAD_IMPORT.md`: state, the export as built, what the
recorder captures per kernel with the measured numbers, what is open, and the import design carried over with
its references to the code brought up to date. The export plan of September stays in full in
[its record](./2026-09-15-openscad-export.md).

### Tests

- `scad.test.ts`: 35 tests (was 22). Transforms are read back with a reading of OpenSCAD's `translate`, `rotate`,
  `mirror`, `scale` and `multmatrix` that is the test's own; 1400 synthetic placements must come out without a
  matrix and be the affine given; brep scenes.
- `scad.roundtrip.test.ts` (unit): a second scene on brep, 17 parts, rendered by OpenSCAD.
- `tests/execution/scad.roundtrip.test.ts`: the corpus on both kernels; new table `scad.roundtrip.brep.txt`.
- `recipe.test.ts`: the new brep rows.
- Run on 2026-12-30: `test:scad` 116 of 116; corpus round trip and coverage 10 of 10 (702 of 704 parts on each
  kernel, the 2 others allowed by name); the unit project 2984 passed, 3 failed, all three in
  `ifc.house.test.ts`, which failed the same way before this work. Type errors 15, as before.
- `check:pack` fails, and did before this work: `modeler/topology/fromMesh.ts` (pulled in that day) imports
  `exportGeometry.ts` statically, which that check wants lazy.

## Review and decisions by the human

- Asked for the review, of both directions, on approach, code quality and usability.
- Decided per finding: fix the names (1); harden brep (2); asked whether the matrices can be solved, because being
  usable in OpenSCAD is a criterion of IO (3); the long lines of a baked shape are fine (4); reach through the CLI
  and the help guide later (5); address the weak spots (6); one plan, `OPENSCAD_IO`, kept up to date (7).

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
