# Space curve

| | |
|---|---|
| Dates | 2026-12-02 → 2026-12-03 |
| Model | Claude Fable 5.2 (claude-fable-5-2), Claude Code agent |
| Tool | Claude Code in plan mode, then as agent; the record was closed by Claude Opus 5.5 after a model switch |
| Human | Mark van der Net: wrote the prompts, reviewed plan and code |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

The first two asked for research and an answer only; the third started the unit.

```
2026-12-02 20:23 +0100  Is there a good library for 3D curves, now Meshup only has 2D curves (through hypercurve)
2026-12-02 20:28 +0100  can you check in the other session making the helix what kind of curve that is? Is that hard coded in rust, or ts?
2026-12-02 21:18 +0100  I want you to implement a simple rust native 3D curve (as addition to the planar/2D one based on hypercurve) for things like the helix, sweeps etc. Please do a in depth research and come up with a plan that is efficient and performative. It would like to have at least the features you mentioned (the list from evaluation to stable frame), filleting,chamfering,smoothing would be a nice addition, but only if its reasonable.
```

## Plan (agent output, reviewed by the human before implementation)

## A native 3D space curve in meshup's Rust core

### Context

meshup's curve (`Curve3DJs`, `rust/src/wasm/curve_js.rs`) is planar: a 3D frame plus a 2D
hypercurve. Non-planar input survives only as `world_pts`, a list of raw 3D points set by
`makePolyline`. That patch is honoured by transforms, `length`, `bbox`, `pointAt`, `tangentAt`,
`tessellate` and closest point, and ignored by the rest:

- `trim`, `split`, `fillet`, `chamfer`, `controlPoints`, `spans`, `spanParams`, `concat`,
  `extend`, `closePath` work on the best-fit-plane projection;
- `reverse` drops the 3D points; `isPlanar()` always says true;
- `trim` takes planar-length fractions while `pointAt` takes 3D-length fractions;
- `Curve.Interpolated` (core `spline()`) through non-planar points is flattened silently;
- `Curve.Helix` (7d33780) is `helix_points` → `Curve.Polyline`: sampled points, no curve;
- sweep frames are built from chords of tessellated points (`sketch/sweep.rs`).

Outcome: a small f64 space-curve type in the Rust core that replaces `world_pts`, so a helix,
a 3D polyline and a 3D spline are real curves with evaluation, length, tessellation, closest
point, split/trim/reverse/join, stable frames, and line–line fillet/chamfer plus smoothing.
The TS API does not change; non-planar curves just start behaving correctly.

No external crate: curvo needs nalgebra ^0.35 (we pin =0.34.1), pulls argmin/spade/geo, and
has no rotation-minimizing frames, chamfer or analytic helix. truck is cgmath. Own code,
about 1000–1300 lines.

### Design

#### Core type: `rust/src/spacecurve/` (new module, no wasm, no hypercurve)

Named `spacecurve`, not `curve3`: `rust/docs/rust-first.md` reserves `src/curve3/` for step F1
(moving the planar model out of the binding).

```rust
pub enum Seg
{
    Line  { a: Point3<Real>, b: Point3<Real> },
    Arc   { c: Point3<Real>, x: Vector3<Real>, y: Vector3<Real>, r: Real, sweep: Real },
    Helix { c: Point3<Real>, x: Vector3<Real>, y: Vector3<Real>, z: Vector3<Real>,
            r0: Real, r1: Real, rise: Real, sweep: Real },   // cylinder or cone, analytic
    Cubic { p: [Point3<Real>; 4] },                          // non-rational Bezier
}
pub struct SpaceCurve { segs: Vec<Seg>, closed: bool, lengths: Vec<Real> /* cumulative, built once */ }
```

Plain `f64`/nalgebra, enum dispatch, no generics, no dynamic matrices, no solver crates.
Splines are converted to cubic Beziers at creation, so every operation is per-segment code on
four points (no knot vectors, no knot insertion). Public parameter is the normalised
arc-length fraction in [0,1], the convention `Curve.ts` already uses everywhere.

| File | Contents | Algorithm |
|---|---|---|
| `mod.rs` | `Seg`, `SpaceCurve`, `point/d1/d2` per segment, constructors `polyline`, `helix`, `from_segs`, `join` | analytic; Bernstein for Cubic. `helix` takes the arguments of `helix_points` (OCC `gp_Ax2` X rule via `sweep::ax2_x_direction`, left hand, cone semi-angle) |
| `measure.rs` | `length`, `param_at_length`, `point_at`, `points_at`, `tangent_at`, `bbox` | closed form for Line, Arc, cylindrical Helix; 5-point Gauss-Legendre (adaptive, const nodes) for Cubic and conical Helix; inverse = binary search in `lengths` + Newton with bisection bracket |
| `tessellate.rs` | `tessellate(&TessQuality) -> Vec<Point3>`, plus a variant returning params and analytic unit tangents | Arc/Helix: `segments_per_turn` of `hcurve::TessQuality` (same count as today's helix, so existing meshes and the parity snapshot hold); Cubic: Wang's formula, clamped by min/max segments |
| `closest.rs` | `param_closest_to_point` | Line and Arc closed form; Helix and Cubic: seeded Newton on `(C−P)·C'=0` with clamp + bisection fallback; per-segment bbox pruning |
| `edit.rs` | `split`, `trim(t0,t1)`, `reverse`, `close`, `extend(len, side)`, rigid `transform(&Isometry3)`, `scale`, `mirror` | per-segment: lerp, divide sweep, de Casteljau. Mirror flips Arc/Helix handedness |
| `frames.rs` | `frames(&TessQuality, up: Option<Vector3>) -> Vec<Isometry3>` | no `up`: double reflection (Wang et al. 2008) on tessellation points with analytic tangents, re-orthonormalised each step; closed curve: residual twist spread by arc length. With `up`: `x = up × t`, previous x kept where `t ∥ up` |
| `spline.rs` | `interpolate(points, closed)`, `smooth(points, closed)` | `interpolate`: C2 cubic through points, centripetal parameters, hand-written Thomas tridiagonal solve (Sherman-Morrison when closed), emitted as Beziers. `smooth`: centripetal Catmull-Rom → Beziers (local, no solve) |
| `corner.rs` | `fillet(radius, only)`, `chamfer(setback, only)` | Line–Line corners only: always coplanar, exact 3D arc (`d = r / tan(θ/2)`, clamped to the available length). Other corners are left as they are |

`helix_points` stays as a thin wrapper (`SpaceCurve::helix(..).tessellate(..)`), so its tests
and `helixPoints` keep working.

Fillet scope, deliberately: no constant-radius arc exists between two non-coplanar curved
segments, and OCC and Rhino both refuse that case. Line–line covers the real use (3D
polylines such as pipe and rail paths). Coplanar line–arc corners and G1 blends are left out.

#### Binding: `world_pts` becomes `space` in `Curve3DJs`

`world_pts: Option<Vec<Point3<Real>>>` → `space: Option<SpaceCurve>`. The frame + planar geom
stay as the projected shadow they are today, built from the space curve's tessellation by one
private `from_space(SpaceCurve)`, so planar-only operations (`intersect`, `boolean`, `offset`,
`splitAtCurve`, `area`) behave exactly as now. No new wasm class, so `Curve.ts` needs no
branching and no second kernel type.

- Every current `world_pts` site (table of 18, e.g. `length` 1147, `bbox` 1391, `translate`
  1257, `paramClosestToPoint` 1615) becomes a one-line call into `SpaceCurve`. The hand-rolled
  3D polyline walking in `world_points`/`arc_length_table` goes away for space curves.
- Methods that flatten today get a leading delegation when `space` is set:
  `reverse`, `trim`, `fillet`, `chamfer`, `extend`, `closePath`, `concat` (also when the two
  operands are not coplanar: a join instead of an error), `controlPoints`, `spans`
  (Line/Arc segments come back as exact planar curves, Helix/Cubic as space curves),
  `segmentCount`, `subtype` (`Polyline` / `Helix` / `Spline`), `degree`, `spanParams`
  (Line, Arc, Cubic kinds exist; Helix as lines), `isPlanar` (false).
- Constructors: `makePolyline` non-coplanar → `SpaceCurve::polyline`; `makeInterpolated`
  non-coplanar (same 1e-6 test) → `SpaceCurve::interpolate` instead of flattening; new
  `makeHelix(...)`; new `smooth()`.
- New `toSpace()`-style private conversion of a planar curve (line/arc spans via
  `hcurve::arc_params`, other spans as lines) so any curve can give frames.

Binding rule (`rust/tests/binding_rule.rs`): methods stay ≤ 12 lines since each is convert +
one core call. The `curve_js.rs` file budget (1965) "only goes down"; removed `world_pts`
logic should offset the delegations. If the net count still grows, stop and ask before
re-recording `binding_rule.txt`.

#### Sweep on the curve's own frames

`sketch/sweep.rs`: `sweep_profile` and `Sketch::sweep` take frames from
`SpaceCurve::frames(..)` instead of `transported_frames`/`binormal_frames` over chords (those
two and `mirror_tangent` are removed once nothing calls them). New binding
`sweepProfileOnCurve(rings, closed_profile, path: &Curve3DJs, up, solid, auto_rotate)`;
`sweepProfile` with a point path stays (it builds a polyline `SpaceCurve`).

#### TypeScript (`packages/meshup/src`), conversion only

- `Curve.Helix` → `Curve3DJs.makeHelix(...)` (drops the `helixPoints` + `Polyline` route).
- `Curve.sweep` / `Sketch.sweep` pass `path.inner()` to `sweepProfileOnCurve`.
- New `Curve.smooth()` → `smooth()`.
- `types.ts` `CsgrsModule`: add the new exports. `getOnPlane`/`isPlanar` in TS stay.
- Not in scope: `toData`/`fromData` keep writing a non-planar curve as a polyline;
  non-uniform scale of an open curve keeps its TS tessellate fallback; no change to
  `packages/core` except the parity script below.

### Steps

1. **Core, measured first**: `spacecurve/` `mod.rs`, `measure.rs`, `tessellate.rs`,
   `closest.rs`, `edit.rs` with in-module Rust tests (helix length = `sqrt((r·θ)²+h²)`, arc and
   line closed forms, cubic length against dense sampling, `param_at_length` round trip,
   closest point on each segment kind, split+join = original, reverse twice = original).
   Port the three `helix_*` tests of `sweep.rs` onto `SpaceCurve::helix`.
2. **Splines, corners, frames**: `spline.rs`, `corner.rs`, `frames.rs` with tests
   (interpolation passes through its points and is C1 at joints; fillet arc is tangent to both
   legs and has radius r; frames stay orthonormal, RMF on a closed planar circle returns to its
   start, fixed-up frames on a helix keep x radial).
3. **Binding**: `world_pts` → `space` in `curve_js.rs`, delegations, `makeHelix`, `smooth`,
   3D `makeInterpolated`. `pnpm rust:check`, binding rule test.
4. **Sweep** on curve frames; `sweepProfileOnCurve`. Existing sweep tests
   (`thread_with_up_has_no_drift`, `straight_sweep_equals_extrude`, …) must still pass.
5. **TS + wasm**: `pnpm build:wasm`, `Curve.Helix`, `Curve.sweep`, `Sketch.sweep`,
   `Curve.smooth`, `types.ts`. New vitest cases in `tests/unit/Curve.test.ts` for a helix and
   a 3D polyline: `reverse`, `trim`, `split`, `vertices`, `fillet`, `chamfer` stay 3D;
   `trim` and `pointAt` agree; `Interpolated` through non-planar points passes through them;
   `isPlanar()` false.
6. **Parity**: a cadscript `tests/cadscripts/scripts/spacecurve.js` in `packages/core`
   (3D polyline filleted and swept as a pipe, 3D spline swept); `pnpm test:parity -u` and
   review the snapshot diffs (`kernel.parity.txt`, `recipe.coverage.txt`, `scad.roundtrip.txt`).

### Verification

From `packages/meshup`: `pnpm rust:test`, `pnpm rust:check`, `pnpm build:wasm`,
`pnpm test:run`, `pnpm lint`, `pnpm check:wasm-integrity`. From `packages/core`:
`pnpm test:parity` and `pnpm test:cadscripts` (`threadedrod` row unchanged or within
tolerance). Compare wasm size before and after and the time of the `threadedrod` script, and
report both.

### Process

NLnet disclosure: open a record in `documentation/nlnet/ai/records/` on approval
(`ai-disclosure` skill), commit with `pnpm commit:ai`, Allman braces, map/fold over loops.
meshup is a submodule shared with other sessions: commit own hunks only.

## Review and decisions by the human

- Approved the plan as written (no changes asked).
- Chose to record the binding rule again rather than leave the test failing or hold the
  commit (asked when the test failed; it already failed on meshup 7d33780).
- Chose the commit summaries. The meshup line was shortened by the agent to fit the 72-character
  limit of `pnpm commit:ai`.
- The code was reviewed through the test results and the commit message; the line-by-line
  review is the author's to do.

### Where the implementation left the plan (agent, for review)

- **Spline through points**: chord-length spacing with not-a-knot ends (three points: a
  parabola), not centripetal spacing with natural ends. The parity script showed the first
  choice 5% off brep; this one is what OCC's interpolation does and matches it.
  `smooth()` keeps centripetal Catmull-Rom.
- **Sweep along points** (`sweepProfile`, `Sketch::sweep(points)`) keeps its own frame
  functions (`transported_frames`, `binormal_frames`, `mirror_tangent`): a polyline through
  helix points has no exact end tangents, so routing it over the space curve would have made
  it less exact. Only the new curve route (`sweepProfileOnCurve`, `sweepOnCurve`) uses
  `SpaceCurve::frames`; TypeScript now always takes that route.
- **Control points** of a space curve: a cubic gives its control points, a helix (which has
  none) the points of its tessellation, so `isStraight()` stays right.
- **Closest point**: no bounding-box pruning per segment; every segment is asked.
- **`toData()`** writes a curved curve in space as a polyline through its tessellation.
- **Binding rule**: `rust/tests/binding_rule.rs` already failed on meshup 7d33780 before this
  work (`curve_js.rs` 2044 lines against a record of 1965, `mesh_js.rs` 1214 against 1179).
  This work brings `curve_js.rs` to 2125 and `sketch_js.rs` from 739 to 756: one-line
  delegations per method, and the conversion between the planar model (which still lives in
  the binding until rust-first step F1) and the space curve.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| meshup 415a288 | A native curve in space in the Rust core: helix, 3D polyline, spline | plan approved (steps 1 to 5) |
| (this commit) | meshup: space curves; a pipe and a rail along them in the parity suite | plan approved (step 6) |
