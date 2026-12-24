# Component data

| | |
|---|---|
| Dates | 2026-12-23 → 2026-12-24 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent; the plan was made with Claude Fable 5.2 (claude-fable-5-2) |
| Tool | Claude Code: analysis and plan in conversation, then as agent |
| Human | Mark van der Net: wrote the prompts, decided on names, levels and anchors, reviewed the plan |
| Branch | component-data (+ meshup) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-23 11:53 +0100  Im preparing a big component library (see claude components session) and want to think ahead on components. We already saw the need to need more from components for easy management. We saw the introduction of $component('...').presets(), the parts as data from component presets. The thing here is to avoid expensive execution to know things from a component with a data layer that we safe somewhere. Distinction here is also meta data that is the same for all component scripts (pipelines for example, presets) and per-execution~preset (parts). Please start with an anaysis how we take care of these things. If it is consistent and any good?
2026-12-23 12:04 +0100  what is that lookup()?
2026-12-23 12:05 +0100  ok now what do you propose?
2026-12-23 12:10 +0100  i like it. just some questions: 2. pre preset data: maybe call the table script_presets? - components now become a weird term?
2026-12-23 12:17 +0100  any alternatives on the name script_presets looks like presets, nothing more
2026-12-23 12:19 +0100  i like to add script_ because it shows parenting: what do you think of script_preset_snapshots?
2026-12-23 12:20 +0100  ok that works. now explain to be me the script_design_tables? What would be in there, show a data sample too
2026-12-23 12:24 +0100  yes it used mostly for the struct module right? i gives the solution space for a component basically?
2026-12-23 12:26 +0100  so maybe a better name is script_pipeline_solutions ?
2026-12-23 12:27 +0100  lookups is pretty nice? what do you think?
2026-12-23 12:28 +0100  ok write it in the plan first
2026-12-23 12:38 +0100  ok first the points: 1. yes. 2. yes. 3. leave it. 4. something reasonable. ===> Then I want to add on other thing to the mix and see if we can fit it in the current model: I want components to publish 'anchors' that help the user be able to assemble them. For example to position a bolt on a entrypoint on a beam surface: beam = ....; $component('bolt').model().moveTo('entry', beam.select('F||top').center()); // 'entry' is an anchor of the bolt component; there also head, tip etc. This needs anchors to be further integrated in the core of course. Maybe we dont even need to save this to data? I could help to be able to introspect it: $component('bolt').anchors() ? Another question, how do script publish 'anchors'? Please do a analysis and come up with a review of the idea
2026-12-23 12:44 +0100  agree of the direction: instead of mate, what are other more generic names. screw.place(beam.select('F||top')) ?
2026-12-23 12:47 +0100  maybe an anchor also publishes an extra up?
2026-12-23 12:48 +0100  for 2: why not the normal of a face?
2026-12-23 12:50 +0100  i thought up was basically the height/axis of a screw - along is the secondary axis (screw doesn need one)
2026-12-23 12:51 +0100  yes pretty nice, what things would have a secondary axis?
2026-12-23 12:52 +0100  yes placing with double anchors is great - we can use alignsPoints ?
2026-12-23 12:56 +0100  please add these gaps into the plan
2026-12-23 12:58 +0100  Start this work in a worktree
2026-12-23 13:41 +0100  use a local pglite database for the work here. go ahead with step 2
2026-12-23 13:58 +0100  first let me see whats more on the plan
2026-12-23 13:59 +0100  please go ahead and do 3, then ill do a review
2026-12-23 14:23 +0100  set up a nice test for me to review in the editor
2026-12-23 14:28 +0100  ok the test looks good. can you also show a test with the anchors and place() ?
2026-12-23 14:29 +0100  no first implement those please and come back with a test.
2026-12-23 14:55 +0100  the hinge i dont understand.
2026-12-23 14:58 +0100  well its ok. I looks ok. Please go ahead and fix the alignByPoints in brep and implement into collections. Add some tests too. Continue with the named groups and anchor positions in the snapshot. for the anchor names: accept it but give a warning.
2026-12-23 15:52 +0100  first about the name construction() - its too vague. Propose some others.
2026-12-23 15:53 +0100  yes rename it to helper()
2026-12-23 16:00 +0100  do a pull and see if you can fix the meshup problems
2026-12-23 18:37 +0100  it looks good. I want to finish this part so we can better create and test the hardware components script themselves (see other claude session). Is that set?
2026-12-23 18:41 +0100  go ahead and prepare the commits. NLNET AI policy applies.
2026-12-23 18:43 +0100  yes go
2026-12-23 21:10 +0100  just a question: we introduced anchor(..) to define anchors in the script, also for use in components. Should it be call it $anchor since it is a structural meta structure like $pipeline(), $handle() etc. What do you think?
2026-12-24 00:42 +0100  indeed rename to $anchor. quickly rewrite the hardware scripts in tests/hardware too please.
2026-12-24 08:07 +0100  commit the anchor work
```

## Plan (agent output, reviewed by the human before implementation)

## Component data: what is known about a script without running it

Analysis and proposal, 2026-12-23. Steps 1 to 3 and the anchors are built on branch
`component-data`; steps 4 (lookups) and 5 (library browser) are not.

### Why

A component library means many scripts, each with presets and pipelines. Lists, dashboards,
dialogs and other scripts need to know things about a component (its presets, its pipelines, its
parts, its valid range) without paying for a run. Today that knowledge is kept in five different
ways, and the script-level part is not kept at all.

### What exists today

| Data | Level | Where kept | Made when | Read without a run? |
|---|---|---|---|---|
| Params, preset values, title, tags | script version | `script_versions` row | editor save | yes |
| Preset options (label, component id, variantOf) | script version | only in code (`$PARAMS.preset(.., options)`) | at run | no |
| `ScriptMeta`: pipelines, their arguments, tables, docs, metrics, bbox | script version (mostly) | nowhere, only on a run result | every run | no |
| Parts, measures, unit, summary | per preset | `components` table | server job after publish or share | yes, with conditions |
| Design tables (`lookup()`) | per pipeline and inputs | `<name>.design.json` beside the script, CLI only | `archiyou tabulate` by hand | yes, CLI only |
| Run results | per activation | Runner memory | on run | same session only |

#### What is good

- Parts per (version, preset): keyed on an immutable version, replaced as a whole, and the make
  database they were made with is recorded. Prices are worked out at read time, so they do not go
  stale.
- The parts job never blocks a publish; `pnpm admin:components parts` makes them again.
- `lookup()` has the best read rule: it checks a mark of the code, says where the answer came from
  (`exact`, `neighbour`, `run`) and why, and can refuse a run (`{ run: false }`).
- The key of the run cache covers everything a result depends on.

#### What is wrong

1. **Script-level meta is never stored.** The publish dialog runs the script to learn its pipelines
   and tables (`packages/ui/src/editor/publish-script-menu.ts`), the delivery menu runs it once per
   configuration (`packages/ui/src/projects/delivery-menu.ts`), `$component().info()` runs it.
2. **Presets have two sources.** `presets()` reads the stored ones, which exist only when the
   editor merged them after a run and the script was saved. Otherwise it runs the component,
   without saying so.
3. **Preset options are worked out and dropped.** `make.componentData()` returns every preset with
   values and options; `ComponentStore` keeps label, variantOf and component of the presets that
   are a component.
4. **Data only for scripts with parts.** A script without `make.component()` gets no row.
5. **Three stores, three keys, three ways to fall back.** Only `lookup()` lets the caller refuse
   a run.
6. **Detection by regex on code.** `/\bmake\.component\(/` decides whether a script is a
   component, `/\.parts\(/` on the asking script decides whether published parts are fetched, and
   `parentCode.includes('.parts(')` whether the parts are made along with the documents.
7. **Published parts are narrow.** Only `@author/name` with a version, no `params()`, the exact
   preset. All presets are fetched, with all their parts, when one is used.
8. **Whether data is made depends on the server.** No worker, or an author outside
   `SERVER_EXECUTION_AUTHORS`: no parts, and only a log line says so. A reader cannot tell "not
   made yet" from "failed" from "not a component".
9. **Design tables have no place on the server.** In the editor and on the server `lookup()`
   always ends in a run.
10. **The stored `summary`** (weight, hours, Rc, GWP, subtotal) has no reader in a run.

### Proposal

Three levels, three stores, one read rule.

| Level | Store | Holds |
|---|---|---|
| A script version | `script_versions.meta` | the manifest: what a version is |
| A preset of it | `script_preset_snapshots` | what each preset gave when it ran |
| A pipeline over a grid of inputs | `script_pipeline_lookups` | what a pipeline gave at each point |

#### 1. The manifest: `script_versions.meta`

One JSON column with everything that is the same for every run of a version:

```json
{
  "format": 1,
  "made": { "at": "2026-12-23T10:14:00Z", "by": "editor", "code": "9f3a1c07" },
  "units": "mm",
  "component": { "id": "timber_frame_wall", "unit": "m2" },
  "params": ["WIDTH", "DEPTH", "SHEATHING"],
  "pipelines": ["struct"],
  "pipelineArgs": { "struct": [{ "name": "HOUSE_HEIGHT", "type": "number", "from": "building.height", "default": 6000, "units": "mm" }] },
  "designs": { "struct": [{ "table": "frame", "over": { "SPAN": [3000, 4000, 5000] } }] },
  "tables": ["parts"], "docs": ["calculation"], "metrics": ["weight"],
  "presets": {
    "esb": { "values": { "DEPTH": 235, "SHEATHING": "esb15" },
             "options": { "label": "Timber frame wall 235, wood fiber, ESB", "component": "timber_frame_wall_esb", "variantOf": "timber_frame_wall" } }
  }
}
```

As built (`packages/core/src/execution/manifest.ts`), it differs from the first proposal:

- **Flat, as `ScriptMeta` is.** Tables per pipeline are only known by running each pipeline; a
  normal run does not.
- **Stored only when it is of the row's code**, and no edit: it makes no version and leaves
  `updated` alone. After a run the editor sends it by itself (`PUT /scripts/:user/:fileId/manifest`),
  as a run saves nothing.
- **The publish dialog still runs the script**: it needs the picture and the duration.
- **It is of the param values of the run it came from.** A script that makes other tables for
  other values shows those of its last run, also in the delivery menu, which ran the design at
  its own values before.
- `info()` still runs a component whose code-defined params are not stored with it (saved by the
  CLI or an AI client, never opened in the editor).

- **Written by the run that already happens.** The editor has `result.meta` after every run and
  sends the manifest with the save. The server's job writes it again when it runs the version. So
  every script has one, also without a worker.
- **`made.code`** is the mark of the code it was made from (`designCodeMark()`): a reader sees
  that a working copy changed since.
- **Read by** the delivery menu, `$component().info()`, `presets()` and a
  library browser. None of them runs the script when the manifest is of its code.
- `component: null` says the script is no building element. That replaces the regex.
- Left out of library list responses, which already carry every script's code.

`ScriptMeta` in core grows to carry this (presets with options, the component, tables and docs per
pipeline); the manifest is what a run reports, stored.

#### 2. Per preset: `script_preset_snapshots`

The `components` table, renamed and widened. "Component" already means two other things
(`$component()`: a script used as a part; `make.component(id)`: a building element); this table is
what a version gave at one preset, at one moment, with one make database.

| Column | Content |
|---|---|
| `version_id`, `file_id`, `author`, `script`, `version` | the script version |
| `preset` | its name, '' for the script at its defaults |
| `status`, `error` | `made`, `failed` (with why), `skipped` (may not run here) |
| `component`, `label`, `variant_of`, `unit` | as now; `component` null when it is none |
| `measures`, `parts`, `summary` | as now; `parts` null without parts |
| `bbox`, `metrics` | new: the model's box and the values of its metrics |
| `make_db`, `code`, `created` | what it was made from |

- A row for **every** preset, also without parts (hardware, profiles).
- Readers in a run: `$component(x).preset(p).parts()` as now, and `.summary()` for the numbers.
- `GET /components/:user/:script` stays as an alias of the new route while a deployed core calls it.
- In code: `PresetSnapshotStore`, `PresetSnapshot`.

#As built (branch `component-data`, migration 0014; `services/PresetSnapshots.ts`, `PresetSnapshotStore.ts`):

- The migration renames the table, so rows made before stay; they have no `code`, `bbox` or `metrics`.
- `error` holds the reason of `skipped` as well: no worker, an author whose scripts do not run on
  the server, or more than 60 presets. A skip does not replace what was made of the same code.
- Deleting a script deletes its snapshots.
- Core reads `GET /snapshots/:user/:script`. `GET /components/...` stays for a deployed core and
  gives only the presets with parts.
- `parts()` and `summary()` follow one rule: published, else run. `{ run: false }` gives null, and so
  does the request setting `componentRuns: false`, under which a call that needs a run throws.
  `summary()` says `source` and `why`; for `parts()` why is in `make.check()`.
- Prices in a summary are of the make database at the publish (`makeDb`), not of the run's own.

### 3. Per pipeline: `script_pipeline_lookups`

What `$pipeline(name).tabulate(table, { over })` asks for and `lookup(table)` reads: the answer of
one pipeline at each point of a grid of inputs. One row per (version, pipeline, table).

| Column | Content |
|---|---|
| `version_id`, `author`, `script`, `version` | the script version |
| `pipeline`, `name` | `struct`, `frame` |
| `axes` | the inputs that vary, with their values |
| `rows` | per combination: the values, or null with the error |
| `fixed` | every other input the runs went by |
| `worst` | the column that says which of two results is the worse |
| `status`, `error`, `make_db`, `code`, `created` | as for the snapshots |

The JSON columns are core's `DesignTableData` (`packages/core/src/execution/DesignTable.ts`) as it
is. A sample:

```json
{
  "name": "frame", "pipeline": "struct",
  "axes": [
    { "name": "SPAN", "kind": "param", "values": [3000, 4000, 5000], "units": "mm" },
    { "name": "HOUSE_HEIGHT", "kind": "arg", "values": [6000, 9000], "units": "mm", "from": "building.height", "default": 6000 }
  ],
  "rows": [
    { "at": [3000, 6000], "values": { "beam": "45x195", "unity": 0.71 } },
    { "at": [5000, 9000], "values": null, "error": "no beam in the catalog is strong enough" }
  ],
  "worst": { "column": "unity", "order": "max" },
  "fixed": { "params": { "SPACING": 600 }, "args": {}, "env": { "site.country": "NL" } },
  "made": { "at": "2026-12-23T10:14:00Z", "script": "archiyou/frame", "version": "0.4.0", "code": "9f3a1c07" }
}
```

- Built for the struct module, but not tied to it: energy over insulation and climate, price over
  size, packing over the element's sizes.
- It is a component's **solution space, sampled**: a null row marks where it has no solution, so a
  configurator can limit a slider to the valid range without a run.
- Costly to make (one run per combination), so **on request**, not with every publish: an action
  in the editor and `archiyou tabulate --publish`, with the status shown.
- Core's type becomes `PipelineLookup` when it is touched, so one word is left.

#### 4. One read rule

Every reader in core behaves as `lookup()` does now:

1. what is stored, when it is of this code;
2. else a run;
3. the result says where it came from (`published`, `exact`, `neighbour`, `run`) and why;
4. `{ run: false }` gives null instead of a run, and a Runner setting forbids component runs
   altogether, for lists and dashboards.

#### 5. No detection by regex

- Whether a script is a component: the manifest says.
- Published data is asked for by the run itself, through the content-needed mechanism that exists
  (the run stops, the app fetches, the run starts again), instead of scanning the code for
  `.parts(`. The manifest is small and comes with the script.

#As built (`packages/core/src/runner/Runner.ts`, `missesPublishedParts()` and `_loadMissedPublishedParts()`):

- The Runner does it itself, not through `result.needs`: it already has the address and token of the
  library, and `execute()` ran once more for missed search data in the same way. So the editor, the
  server and the CLI needed no change.
- `parts()` or `summary()` of a component not in hand stops the run without an error; the data of all
  its published components is fetched at once and the run starts again. Kept per version, so once per Runner.
- Not fetched: `./name` and `:dev` (nothing published), other params than a preset's, and a script that
  is no component by its manifest.
- The cost, in the worst case (a detailed house that asks at its very end): a second pass of 1 s on a
  cold run of 4 to 5 s, as results of components are kept between the passes.
- Still by scanning, on purpose: which components and which make database a script uses, as those are
  needed before nearly every run.

## Anchors

Added 2026-12-23. A component publishes named places it is put by: a screw its `entry`, `head`
and `tip`; a bracket one per leg. Mostly a modelling feature of core; its data fits the stores
above. It is the general form of the "origin and direction" every fastener has in
`plans/COMPONENT_LIBRARY.md`, and of the placement helper that plan asks core for.

#### What an anchor is

A point, and up to two directions:

- **`axis`**: its own axis, the direction it points. Laid onto the normal of the face it is placed
  on. A screw's axis is the screw's.
- **`turn`**: a second direction, at right angles to the axis, that fixes the turn around it. Only
  for what is not round: brackets, hangers, hinges, slides, profiles, beams by their end, windows.
  Screws, bolts, dowels, washers and holes have none.

```js
anchor('entry', [0, 0, 0], { axis: '-z' })                  // a point and its axis
anchor('tip', body, 'bottom', { axis: '-z' })               // from a shape: follows the params
anchor('seat', plate, 'back', { axis: 'y', turn: 'z' })    // fully fixed
```

- One anchor is the **default**: what `place()` goes by when none is named. The script marks it,
  else it is the first.
- Any collection can have anchors, not only a component's model: a beam can name its holes.
- The words `align()` knows (left, right, front, back, top, bottom, center, start, end) are no
  anchor names: defining one throws.

#### Placing

| Method | Does | By |
|---|---|---|
| `align(other, pivot, alignment)` | moves, as now | bbox points, and now anchor names too |
| `place(z)` | on a height, as now | the underside |
| `place(target, anchor?, { turn }?)` | new: moves and turns | anchors |

```js
screw.place(beam.select('F||top'))                               // axis onto the face's normal
screw.place(beam.select('F||top'), 'tip')                        // by another anchor
bracket.place(post.select('F||front'), 'seat', { turn: 'x' })    // turned a quarter on the face
hinge.place(door.anchor('hinge1'))                               // anchor to anchor
hinge.place([door.anchor('hole1'), door.anchor('hole2')], ['screw1', 'screw2'])   // two anchors
screw.place({ at: [100, 0, 89], axis: '-z' })
```

Where the turn on the target's side comes from, in this order: what is given (`{ turn }`), the
target anchor's own turn, world Z laid onto the face, the face's longest edge (a face lying flat).
The last two are a guess: said in the docs and by `info()`.

#### The engine: `alignByPoints`

An anchor gives points: its point, that moved along its axis, that moved along its turn. Every
case of `place()` is then one `alignByPoints` of two or three points:

| Case | Points | Left free |
|---|---|---|
| One anchor with an axis (a screw on a face) | 2 → 2 | the spin around the axis |
| One anchor with axis and turn (a bracket on a face) | 3 → 3 | nothing |
| Two anchors, points only (a hinge on two holes) | 2 → 2 | the spin around the line between them |
| Two anchors, one with an axis; three anchors | 3 → 3 | nothing |

#### Gaps to close in core

1. **No anchors at all yet**: `anchor()`, a collection's `anchors()` and `anchor(name)`, and
   anchor names as `pivot` and `alignment` of `align()`.
2. **Their carrier.** Transforms are baked into the geometry; a collection has no matrix. Either
   anchors are hidden shapes (they follow every move on both kernels, but leak into the bbox,
   exports, parts lists and drawings, each of which then has to leave them out), or data on the
   collection (no leaks, but every transform of both kernels has to move them, and the component
   graph has to carry them through `model()`). Proposed: data on the collection. The number of
   transform paths on the brep kernel is not counted yet.
3. **`alignByPoints` is not on a mesh collection**: on the mesh kernel only on `Solid` and
   `Curve`; brep has it on shape and collection. A component's `model()` is a collection, so it
   needs one that moves all its shapes, hidden layers and anchors as one.
4. **With two points it keeps world Z up** (`packages/meshup/src/Solid.ts`). Right for a standing
   face; the fallback for a face lying flat (its longest edge) has to come in as a third point.
5. **Two anchors that do not fit their targets.** Holes 32 apart on targets 35 apart: today the
   first point lands and the second is aimed at, without a word. `place()` compares the two
   distances and stops with both numbers beyond a small tolerance. A real design error, said
   where it is made.
6. **`withScale` stays off.** Hardware is never stretched to fit.
7. **Anchors go through the same move and turn** as the shapes, or a second `place()` of the same
   part goes wrong. Mirroring keeps an anchor valid but makes a left-hand hinge a right-hand one:
   to test.
8. **`place(face)` needs the face's normal and a point on it** from a selection, on both kernels.
9. **Hidden layers and top layers as groups** of a component's model (`bolt.hole`): the same
   work the library plan lists, and `place()` has to move them with the rest.
10. **`make.fasten()`** gives a head point and a direction per screw: the same thing under another
    name. One shared type, so a component is placed straight on a fasten position. Who then
    carries the product is the library plan's open decision.

#### Its data

- **In a run nothing is stored**: the anchors come with `model()`, in the cached result too.
- **Manifest**: the names and what each has, so `$component('bolt').anchors()`, `info()`, the
  editor and an error ("no anchor 'entri'; it has: entry, head, tip") need no run:

  ```json
  "anchors": {
    "entry": { "axis": true, "turn": false, "default": true },
    "back":  { "axis": true, "turn": true }
  }
  ```

- **Snapshots**, later: their positions per preset, beside `bbox`, for a list or a graphical tool.
- Anchors whose number follows a param (`hole1..holeN`): the manifest has those of the run at the
  defaults, a snapshot those of its preset.
- A component's anchors do not show on a model that uses it: it names again what it hands on.

### As built (2026-12-23)

`packages/core/src/modeler/anchors.ts`, one module for both kernels; tests in
`tests/unit/modeler/kernels/anchors.test.ts`. Different from the above:

- **The axis points out of the part**, as a face's normal does, so on a face or another part's
  anchor the two point at each other: the axis goes against theirs. `{ at, axis }` and a screw of
  `make.fasten()` say how the part itself is to point: there it goes along.
- **Carrier: the shapes, not the collection.** Each shape has a tag: the set of anchors and the
  transform since they were set. Both kernels move a collection by its shapes, so anchors follow
  every move, copy and regrouping, and nothing leaks into bbox, exports or parts.
- **One engine for `place()` and `alignByPoints()`**, `modeler/placing.ts`: one rotation from two
  frames, done as turns about x, y and z. `alignByPoints()` is on shapes and collections of both
  kernels now. Measured before: brep was right in all 864 cases (its "STILL A BUG" note was out of
  date), and only its collections had none. The mesh kernel was wrong: with two points a solid
  missed in 50 to 53 of 54 ways round, three could miss at a quarter turn around y, curves took no
  two points, faces and collections had none. Fixed in meshup itself (`src/alignByPoints.ts`,
  and `Solid.rotate()` about a free axis); core puts its own over it for places by name and the same
  errors on both kernels.
- **Normals of moved solids** (meshup, Rust `Mesh::transform`): a move along a face's normal turned
  that normal around, so the flat end of a cylinder or a drilled beam was drawn dark. Found by the
  bolt demo; not from this work.
- **Projections in the same pieces every time** (meshup, `edge_projection.rs`): the order of a HashMap
  follows memory, so one drawing came as 5, 6 or 7 lines. Ordered maps now; the lines are the same.
- An anchor taken from a face has its normal as axis. `anchor('back', ...)` in the examples above is
  not allowed by the rule on `align()`'s words: the example is a `seat`.
- `$component().anchors()` and `info()` read the manifest; an older manifest without anchors: a run.
- **Anchor names**: `align()`'s words ('front', 'end') are accepted with a warning. On that part
  `align()` then takes the anchor, not the place on the bounding box. A place name that does not
  exist ('botom') is an error in `anchor()` and `alignByPoints()`; it silently was the center.
- **Named groups**: each top layer of a component is a group of its `model()` (`bolt.body`), kept by
  copies and moves. A layer named as a method of collections ('top') is there with `getGroup()`.
- **Helpers** (`modeler/helper.ts`): `layer('hole').helper()` or
  `shape.helper()`, the state the library plan calls construction; renamed by Mark 2026-12-23, as too vague. Hidden, not in the size of a
  model, never counted by `make.parts()`, and it comes along with a component: `bolt.hole`. The flag
  is on the shapes, not in the style: the style is meshup's.
- **Snapshots**: `script_preset_snapshots.anchors` (migration 0015): `{ at, axis, turn, default }`
  per anchor at each preset. Read with GET /snapshots; no script function reads them yet. Rows of
  before have none until they are made again.
- Not built: saying in `info()` that a turn was a guess; a switch in the editor to show helpers.

Order: axis-only anchors and `place()` with the first fasteners (library plan, phase 1 and 2);
`turn` and two anchors with the timber connectors (phase 3).

### Steps

| Step | What | Result |
|---|---|---|
| 1 (built) | Manifest: `ScriptMeta` widened, column `meta` (migration 0013), written after a run, on save and by the server job, read by the delivery menu, `info()`, `preset()` and `presets()` | most hidden runs gone |
| 2 (built) | `components` → `script_preset_snapshots`: a row per preset, status, bbox and metrics, `.summary()`, the read rule for parts | every script has data, and says when it has none |
| 3 (built) | Fetching through content-needed, the regexes removed | parts through `shape.component()` and helpers found too |
| 4 | `script_pipeline_lookups`: table, route, the action to make them, `lookup()` reads them in the editor and on the server | lookups outside the CLI |
| 5 | Library browser over manifests and snapshots | a library that lists without running |

Each step is deployable by itself. Steps 1, 2 and 4 each need a migration.

### Decisions

Taken, 2026-12-23:

- Names: `script_versions.meta`, `script_preset_snapshots`, `script_pipeline_lookups`.
- Three levels: script version, preset, pipeline over inputs.

- **Trust.** A manifest written by the editor is data from the client, as params and presets are
  now: fine for names and labels. Parts, prices and lookups stay made by the server.
- **`:dev` versions.** The working copy has a manifest too (from the editor's last run), no
  snapshots or lookups.
- **Other params than a preset's.** Parts for `params()` beside a preset still need a run. Left as
  it is; a lookup over those params is the answer where it matters.
- **Making lookups.** Started by the script's author, for a version that may run on the server.
  At most 200 runs per table (the grid is refused when it is larger, with the count), one table
  at a time per author, and a table can be stopped while it is being made. The numbers are a
  first setting, in the server's config.

## Review and decisions by the human

- Three levels of data (script version, preset, pipeline over inputs) and the names of their stores.
- A manifest from the editor is trusted for names and labels only; `:dev` has a manifest too;
  parts for other params than a preset's stay a run.
- Anchors have an `axis` and an optional `turn`, and are placed with `place()`.
- Tested the component data and the anchors with review scripts in the editor. Did not follow the
  hinge in the demo, and left it as it is.
- Asked for `alignByPoints()` to be put right and on collections too, for the named groups, and for
  anchor positions in the snapshots.
- Anchor names equal to `align()`'s words: accepted, with a warning.
- `construction()` was too vague a name: `helper()`.
- Asked for the two faults found in meshup to be fixed there, and approved the result.
- Proposed `$anchor()` for the anchors of a script, as `$pipeline()` and `$handle()` are named, and
  decided on it. `.anchor()` of a shape or collection keeps its name. The plan above still says
  `anchor()`.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| 417fc50 (meshup) | Normals of moved solids, alignByPoints on all shapes, stable projections | do a pull and see if you can fix the meshup problems |
| 8ee25ef | Component data without a run, anchors and place(), helper shapes | the steps of the plan, from "Start this work in a worktree" to "yes rename it to helper()" |
| (this commit) | $anchor() names the places of a script | indeed rename to $anchor. |
