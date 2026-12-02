# Screw threads from standard operations

| | |
|---|---|
| Dates | 2026-12-02 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, picking up a plan written 2026-09-27 |
| Human | Mark van der Net: wrote the prompts, reviewed plan and code, chose the Rust core for meshup and kept the brep `autoRotate` default |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

## Screw threads from standard operations: helix + sweep on both kernels

### Context

The question (2026-09-27) was whether meshup can model a screw thread. The answer was "only by
hand": build rings of a tooth profile and stitch them with `Mesh.fromPolygons()`. The follow-up
asked for **as many standard operations as possible**, i.e. the textbook route OCC's own
bottle tutorial takes:

```js
const path   = helix(5, 15, 3600);                     // radius, height, angle: 10 turns of 1.5
const tooth  = polyline([4.1, 0, -0.7], [5, 0, 0], [4.1, 0, 0.7], [4.1, 0, -0.7]);   // axial plane, at the helix start
const thread = tooth.sweep(path, true, false, null, [0, 0, 1]);  // solid, no autoRotate, no align, fixed up = helix axis
const rod    = cylinder(4.15, 17).moveTo(0, 0, 7.5).union(thread);
```

That script runs on neither kernel today, and each kernel fails for a different reason:

| | brep | mesh (meshup) |
|---|---|---|
| `helix()` | exists, `Modeler.ts:581` → `Wire.makeHelix()` (`brep/Wire.ts:302`), exact OCC curve on a cylinder or cone | throws `_requireBrep('helix')` — no primitive |
| `shape.sweep(path, solid, autoRotate, alignToPath)` | exists (`brep/Shape.ts:4586`, `brep/Wire.ts:1221`), `BRepOffsetAPI_MakePipeShell` in its default corrected-Frenet mode | no `Curve.sweep()` / `Polygon.sweep()`; only `Sketch.sweep(path)` (`meshup/src/Sketch.ts:636`), a different API |
| profile stays pointing at the axis along a helix | unknown — never tested. `SetMode_3(gp_Dir)` is in a "these modes don't really seem to work" comment (`Wire.ts:1240`), but was tried with a made-up direction `(0,1,1)` | no — the Rust sweep uses parallel transport (`rust/src/sketch/extrudes.rs:898`); on a helix the teeth slowly twist |

**Intended outcome:** the script above builds the same threaded rod on both kernels, from
`helix()`, `sweep()` and `union()` — no thread primitive, no hand-built mesh. The rod joins the
parity suite, so the two kernels stay together.

### Decisions

- **meshup leads, brep adapts** (as with all parity work). The script API is brep's existing
  signatures; meshup grows to match them, and brep only gains the one new option.
- **No `thread()` primitive** in this plan. Standard ops first; a convenience wrapper (ISO pitch
  tables, chamfered ends) can come later as a script or make builder once these ops are proven.
- **meshup sweeps in the Rust core** (revised 2026-12-02, owner's decision, following Rust-first of
  2026-11-25: no geometry in `src/*.ts`, a binding only converts). The September version put the
  sweep in TypeScript; that is dropped. What stays from it: brep carries the profile **rigidly in
  3D** relative to the path's first frame (`Add_1(profile, WithContact=false, …)`), so the profile
  does not have to lie perpendicular to the path, and meshup does the same. That gives an **exact
  axial tooth profile** (no 1/cos(lead angle) stretch). The existing Rust `Sketch::sweep` becomes a
  wrapper over the same core sweep, so there is one implementation (as P3 of Rust-first asks).
- **The brep binormal mode works** (spike 2026-12-02, scratch test, removed). Helix r 5, h 15,
  3600°, the axial tooth of the Context script, `autoRotate=false`:

  | mode | valid solid | volume | drift of the last section |
  |---|---|---|---|
  | default (corrected Frenet) | yes | 197.9 (wrong) | 1.14 |
  | `SetMode_1(true)` Frenet | yes | 174.166 | 0.001 |
  | `SetMode_3(0,0,1)` binormal | yes | 174.166 | 1e-14 |
  | binormal, `autoRotate=true` | yes | 174.166 | 1e-14 (same as false) |
  | binormal, left hand | yes | 174.166 | 1e-14 |

  Pappus for an axial profile gives 0.63·2π·4.4·10 = 174.170. A cone with semi-angle 80° ends at
  z = 15·cos 80° = 2.60, which confirms the `cos α` height below. Union with the rod: a valid solid,
  2.5 s. So no ThruSections fallback is needed.
- **`autoRotate` keeps its default `true`** on brep (owner's decision); meshup copies it. With `up`
  given it changes nothing on brep (table above), and meshup does the same.
- **The new option is an explicit `up` direction**, the fifth argument after brep's
  `alignToPath`. Given, every frame is built from it (OCC's "binormal mode"); left out, the
  frame mode stays as it is on each kernel. Automatic detection is an open question (below).

### Design

#### 1. meshup `Curve.Helix()` — brep's signature and geometry

```ts
static Helix(radius = 50, height = 100, angle = 360, pivot: PointLike = [0,0,0],
             direction: PointLike = [0,0,1], lefthand = false, coneSemiAngle?: number): Curve
```

Must reproduce `Wire.makeHelix()` point for point, including three details that are easy to miss:

- **Start direction.** brep builds the surface on `gp_Ax3(pivot, direction)`, so the helix
  starts along OCC's derived X direction (for +Z that is +X, i.e. at `(radius, 0, 0)`). The core
  copies `gp_Ax2`'s rule for picking X from a main direction, so the start matches for any
  `direction`, not only +Z.
- **Handedness.** `lefthand` negates the angular direction of the parameter line (`d = -1`).
- **Cone.** With `coneSemiAngle`, OCC's `v` runs along the cone's generatrix, not along the
  axis: per turn the radius grows by `pitch·sin α` and the height by `pitch·cos α`. So a tapered
  brep helix is `height·cos α` tall, not `height` (confirmed by the spike).

The points come from the Rust core: `helix_points(radius, height, angle, pivot, direction,
lefthand, cone_semi_angle, per_turn) -> Vec<Point3>`, with `max(8, curveSegmentsPerTurn)` points
per turn from the quality profile. A meshup Curve is a 2D curve in a frame, so
`Curve.Interpolated()` would flatten the helix. `Curve.Polyline()` keeps the true 3D points of a
non-planar input (`world_pts` in `curve_js.rs`), and move/rotate/copy carry them. So
`Curve.Helix()` is one binding call plus `Curve.Polyline()`. `Modeler.helix()` then drops
`_requireBrep` and calls it on mesh.

#### 2. meshup `Polygon.sweep()` and `Curve.sweep()` — brep's signature, Rust core

```ts
sweep(path: Curve, solid = true, autoRotate = true, alignToPath?: Alignment, up?: PointLike): Solid | null   // brep's defaults
```

The core (`rust/src/sketch/extrudes.rs`, or a `sweep` module next to it):

```rust
pub fn sweep_frames(path: &[Point3], up: Option<Vector3>) -> Vec<Isometry3>   // one frame per path point
pub fn sweep_rings(rings_local: &[Vec<Point3>], frames: &[Isometry3], caps: Option<&[[Point3; 3]]>, metadata) -> Mesh
pub fn sweep_profile(exterior: &[Point3], holes: &[Vec<Point3>], path: &[Point3], up: Option<Vector3>,
                     solid: bool, auto_rotate: bool, metadata) -> Mesh                 // the rigid 3D carry
```

1. Frames: **`up` given:** `x = normalize(up × t)`, `y = t × x` (OCC's binormal mode). If `up` is
   parallel to the tangent, the previous frame is kept. **`up` left out:** parallel transport,
   exactly as `Sketch::sweep` does today, so its results do not change.
2. `local = F₀⁻¹ · profile` (rigid, all three coordinates kept). With `auto_rotate` and no `up`,
   the profile is first rotated about its centre so its normal lies along the start tangent.
3. For every frame `Fᵢ`: ring `Fᵢ · local`; neighbouring rings are stitched into two triangles
   per edge; hole rings the same, wound the other way.
4. `solid` → both ends capped with the profile triangulated once in its own plane
   (`Sketch::triangulate_with_holes`) and moved by `F₀` and `Fₙ`. A closed path gets no caps.
   `solid = false` → walls only, as brep's Shell.
5. `Sketch::sweep(path)` = its 2D rings at z = 0 + `sweep_rings` with parallel-transport frames.

Bindings: one static on `MeshJs` (flat arrays in, `MeshJs` out) and one function for the helix
points. `tests/binding_rule.rs` lets binding files only shrink, so these lines are paid for in
the same files: the unused `SketchJs::sweepComponents` goes, and if that is not enough, a small
piece of logic F1 already lists for the core (`mesh_js.rs` `vertexCount`/`splitByPlane`) moves
there. The binding-rule record is then rewritten with the lower numbers only.

TypeScript (one call each): `Polygon.sweep()` passes its outer ring and holes (after
`alignToPath`, done with the existing `align()` on a copy, as brep does); `Curve.sweep()`: a
closed curve → `toPolygon().sweep(...)`, an open curve → walls only. `Sketch.sweep(path)` keeps
its semantics and binding.

`Sketch.sweep()` in TS sends a mesh that is already in world space through
`_alignMeshToWorld()` (`Sketch.ts:647`), the suspected double transform for sketches off the XY
plane. A test with a non-XY sketch pins it. `_alignMeshToWorld()` itself (`alignByPoints` to the
origin, then `translate(origin)` again) may offset by the origin twice for extrude/revolve too.
That gets checked with one test. If it is a bug, it is **reported, not fixed here**.

#### 3. brep: the `up` option, and a dropped argument

- `Wire._sweeped(path, solid, autoRotate, alignToPath, up?)`: when `up` is given,
  `builder.SetMode_3(new Vector(up)._toOcDir())` before `Add_1`. Remove the old comment block
  once it is tested, replaced by one line saying what does and does not work.
- `Wire.sweep()` currently **drops `alignToPath`** (`this._sweeped(path, solid, autoRotate)`,
  `Wire.ts:1302`). Pass it and `up` through. Same for `Shape._sweeped` / `Shape.sweep`.
- `@checkInput` rows get `['PointLike', null]` → `'Vector'` for `up`.

The risk that was here (binormal mode not working in this opencascade.js build) is gone: see the
spike under Decisions. Frenet mode also works on a helix, so the old comment is simply wrong.

#### 4. core wiring

- `Modeler.helix()`: mesh branch `this._adopt(meshup.Curve.Helix(...))`, docstring updated.
- `constants.ts`: `FACTORY_RETURN_TYPES.helix = 'Curve'`, and helix removed from the "throws in
  mesh mode" comment. `spiral` stays brep-only (out of scope).
- `modeler.brep.test.ts:66-77`: helix is no longer brep-only; the mesh-throws expectation moves to
  `spiral`/`cone`.
- Regenerate completions and the API reference (`generate-api`, `api.generated.json`,
  `completions-data.generated.ts`) so `helix` and `sweep` show on mesh.

#### 5. Parity

New cadscript `tests/cadscripts/scripts/threadedrod.js`: the script from the Context section,
plus a left-hand M-style thread on a tapered helix, so both the cone and handedness are covered.

- `test:parity`: bbox and volume per shape on both kernels. Expected residual: the mesh volume is
  a little under brep's (chordal loss on the helix and cylinder). That is fine within the table's
  tolerance. Anything else becomes **divergence item 38** in the `kernel-divergences.test.ts`
  header.
- Snapshots that will change and ship in the diff: `kernel.parity.txt`, `recipe.coverage.txt`
  (the sweep is unrecorded → *baked*, correct: "unknown means baked"), `scad.roundtrip.txt`.

### Tests

meshup (existing test files for Curve and Polygon, no new file):
- `Curve.Helix`: start point, end point, length (`2π·r·turns` in the `SpiralHelix.test.ts`
  style), left hand, a non-Z direction, and a cone with the `cos α` height.
- `Polygon.sweep` along a straight line equals `extrude()` (volume, bbox).
- Sweep along a helix with `up = axis`: closed and manifold; **no drift** — the last ring,
  rotated back by `−angle` about the axis and moved down by `height`, lies on the first ring
  within tolerance; the tooth stays in the axial plane (its points' tangential coordinate is ~0).
- Without `up` along the same helix: the old parallel-transport drift is still there (documents
  why `up` exists).
- `Sketch.sweep` on an XY sketch is unchanged; on an XZ sketch the result starts at the path start.

core:
- `modeler.brep.test.ts`: brep `sweep(helix, true, false, null, [0,0,1])` gives a valid solid
  whose section at the end matches the start (the same no-drift check through
  `BRepCheck`/section). Plus `alignToPath` now reaches `Wire.sweep`.
- `test:kernels`, `test:parity`, and the full core and meshup suites.

### Size

| Piece | Where | LOC |
|---|---|---|
| `helix_points` incl. the gp_Ax2 X-rule and the cone, + Rust tests | `meshup/rust/src` | ~60 + 60 |
| `sweep_frames` / `sweep_rings` / `sweep_profile`, `Sketch::sweep` on top, + Rust tests | `meshup/rust/src/sketch/extrudes.rs` | ~150 (−100 old) + 100 |
| Two bindings, paid for in the same files | `meshup/rust/src/wasm` | ±0 |
| `Curve.Helix()`, `Polygon.sweep()`, `Curve.sweep()` | `meshup/src` | ~40 |
| brep `up` + pass `alignToPath` through, comment cleanup | `core/src/modeler/brep/Wire.ts`, `Shape.ts` | ~+15 / −12 |
| Modeler + constants | `core/src/modeler/Modeler.ts`, `core/src/constants.ts` | ~5 |
| Tests | existing meshup/core test files | ~150 |
| Cadscript | `core/tests/cadscripts/scripts/threadedrod.js` | ~25 |

A WASM rebuild (`pnpm build:wasm`) and the meshup checks of Rust-first: `pnpm rust:test`,
`pnpm rust:check`, `pnpm test:run`, `pnpm lint`, `pnpm check:wasm-integrity`.

### Implementation order

1. ~~Brep spike~~ done 2026-12-02: binormal mode works.
2. meshup core: `helix_points`, the sweep functions, `Sketch::sweep` on top, Rust tests; bindings;
   WASM rebuild; then the TS methods + vitest. Commit in the `packages/meshup` submodule (commit
   from a clean tree, test the committed content).
3. brep `up` + `alignToPath` pass-through.
4. core wiring, generated API/completions.
5. Cadscript, `test:kernels`, `test:parity`, snapshot refresh, divergence 38 if needed.

Commits via `pnpm commit:ai` under the record
`documentation/nlnet/ai/records/2026-12-02-screw-thread.md`.

### Open questions

1. **Automatic `up` for helix paths?** A helix could remember its axis, so `tooth.sweep(path)`
   gives a correct thread without the fifth argument. That is friendlier, but it is state that
   must survive `copy()`/`move()`/`rotate()` on both kernels, which is where metadata tends to
   leak. Recommendation: explicit `up` now, and revisit once the thread script has been written
   by someone other than us.

## Review and decisions by the human

- 2026-12-02: picked the plan up. The agent pointed out that its "meshup sweeps in TypeScript"
  decision predates Rust-first (2026-11-25); the human chose the Rust core.
- 2026-12-02: `autoRotate` stays `true` by default on brep; meshup copies it.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
