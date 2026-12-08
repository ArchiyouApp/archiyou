# Geometry as a script parameter

| | |
|---|---|
| Dates | 2026-12-07 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code in plan mode (three read-only exploration agents), then as agent |
| Human | Mark van der Net: asked to explore geometry input for scripts (uploaded SVG logo for CNC, URL-encoded GeoJSON site for the house configurator); decided anyone may upload, the host page builds the site data, real roofs (CityJSON) are in scope, plan document only; rejected the server store and fetch/cache design for a stateless base64 value; asked to keep real-world units instead of fitting |
| Branch | geomparam |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

## Plan: geometry as a script parameter: write plans/GEOMETRY_PARAM.md

### Context

Scripts should take geometry as input, not only numbers and text.
- **CNC logo**: in a configurator, an end user uploads an SVG or DXF logo, and the script engraves it on a CNC drawing.
- **House site**: the house configurator (ur_house_sketch and others) gets the plot and the surrounding buildings, including real roofs (3D BAG LoD2). The host page (our site or a partner's) builds this data from an address and passes it in the URL or by postMessage.

**Decided**:
- **Simple and stateless.** A geometry param's value is the file itself, as a base64 string. There is no server store, no asset references, no fetching and no cache. The geometry is ready as soon as the value is set: `$LOGO` is the 2D geometry from the SVG.
- **Formats**: any format the importer reads (SVG, DXF, GeoJSON, STL, ...), plus CityJSON.

**This round: the plan document only.** Nothing gets built.

### Findings the doc builds on

**`$import`** (`packages/core/src/runner/Runner.ts:719-736`, `packages/core/src/importer/Importer.ts`, parsing in `packages/meshup/src/Importer.ts`)
- The parse step `MeshupImporter.load(bytes, {format})` is **synchronous** and takes bytes. A base64 value can go straight into it, without the URL prefetch that `$import` needs.
- What is wrong today:
  - SVG keeps y pointing down, so a logo comes out mirrored.
  - GeoJSON uses lon/lat degrees as x/y with no projection, and drops z.
  - Polygon holes come out as loose curves, with no face.
  - Scaling is only by powers of ten; there are no units and no fit.
- Missing formats: no DAE import (collada-wasm only writes DAE) and no CityJSON.

**Params**
- The types are in `packages/core/src/execution/types.ts:142` and the schemas in `ScriptParam.ts:27-89`.
- The `$NAME` globals are set in `ParamManager.setParamGlobalsInScope` (:931).
- The template for adding a type is the `number-ranges` record (2026-09-28). Bug found while looking: the type guard (`typeguards.ts:17`) already misses `number-ranges`.

**Limits** (these set the size rules below)
- Caddy sends `/configurators/*` to the Node API for the social cards. Node's 16 KB header limit means a long query string fails the page load with a 431.
- The browser address bar holds about 2 MB in Chrome and less in Safari. Links in chat and mail get truncated far sooner.
- Server-side runs and downloads send params as JSON, capped at 4 MB.
- The configurator ignores `visible:false` (`configurator-params.ts:152-186`).
- postMessage `apply` takes a query string (`host-events.ts`).

**ur_house_sketch** has no plot, no north and no neighbours. The live copy is in the script DB.

### Design

#### 1. The `geometry` type
```js
$PARAMS.define('LOGO', 'geometry', { label:'Logo', formats:['svg','dxf'], dims:2, fit:[200,100], maxBytes:500_000 });
$LOGO                 // ShapeCollection of 2D curves, built from the value at run start (empty when unset)
$PARAMS.LOGO.info     // { format, bytes, bbox, crs, origin, warnings }
```

**The value** is one string:
- base64 or base64url of the file;
- optionally gzipped first, which the decoder recognises by the `1f 8b` bytes;
- optionally with the `data:<mime>;base64,` prefix that FileReader produces, whose mime is used as a format hint.
- The format is sniffed from the content, with the existing `detectFormat` plus CityJSON detection.

**Behaviour**:
- It works the same everywhere a value can come from: the configurator, the editor, the URL, postMessage, the CLI and the server API.
- When the run starts, `setParamGlobalsInScope` decodes the value (sync base64 + `gunzipSync`, by adding fflate to core) and parses it synchronously. It then applies the definition: checks, flip, units, fit, origin. The result is `$NAME`, in its own layer named after the param, as with `$import`.
- It is rebuilt on every run, with no cache.
- The cache variant id hashes the values, so it hashes the content too. That is correct without anything extra.

**Definition options**:
- `formats`
- `dims` (2 | 3)
- `maxBytes`, `maxVertices`, `maxFeatures`
- `fit: [w,h(,d)]` (keeps the aspect ratio)
- `units`
- `flipY`
- `crs`
- `origin` ('center' | [x,y] | the name of another geometry param)
- `extrude` (the property that holds the height)

**CLI**: `-p LOGO=./logo.svg` reads the file and passes its base64.

#### 2. Checks and limits (an error is a console message plus `info.warnings`; `$NAME` is then empty; the run never fails)

**Before parsing**:
- `maxBytes` per param. The default is 1 MB decoded, which keeps server runs under the 4 MB JSON limit.
- The format allowlist.
- A cap on the unpacked size of gzip and 3MF.

**After parsing**:
- vertex and feature counts;
- `dims` (a 2D param rejects solids);
- the bbox is not empty and not degenerate;
- SVG `<text>` is reported ("convert to paths");
- open paths are reported where closed ones are expected.

**When the file is uploaded**, the configurator shows the same messages right away, because the run that follows reports them.

#### 3. In the URL (stateless)
- A geometry value goes in the **`#fragment`**, e.g. `/configurators/u/s:1?WIDTH=3000#SITE=H4sI…`.
  - The fragment never reaches the server, so the 16 KB limit and the 431 don't apply.
  - The query stays readable for the social cards, which then show the default geometry.
- `decodeParamValues` reads both the query and the fragment.
- `encodeParamValues` writes geometry values into the fragment, as gzip + base64url.
- Small values in the query also work (`?LOGO=…`), as long as the whole line stays under 16 KB.
- Rough sizes in a shareable link, to be measured:

  | Content | Size in the link |
  |---|---|
  | A plot plus 15 footprints in GeoJSON, rounded to 1 cm | a few KB |
  | A simple logo | a few KB |
  | 3D BAG LoD2 CityJSON for a street | tens to hundreds of KB |

  The last one works in the address bar and an iframe `src`, but not in a chat link. **postMessage has no limit at all.**
- postMessage: `apply` keeps working, because it takes the same query/fragment string. A `geometry` command is added: `{type:'geometry', name, data}`, where `data` is base64 or a raw string or object, which the configurator encodes itself.

#### 4. Units: keep the real size, never guess
No format has a unit field. The unit follows from the CRS or the header, and the importer reads it instead of auto-scaling:

| Format | Source of the unit | Read as |
|---|---|---|
| GeoJSON (RFC 7946) | WGS84 lon/lat degrees, height in m; the old `crs` member (PDOK/ogr2ogr, e.g. EPSG:28992) gives metres | degrees → local tangent plane in m; metre CRS used as it is |
| CityJSON | `metadata.referenceSystem` + `transform` (scale × int + translate) | metres (3D BAG: EPSG:7415 = RD + NAP) |
| CityGML (XML) | `srsName`; `uom` on attributes | metres. **Later**, only if a source delivers only CityGML; 3D BAG delivers CityJSON |
| SVG | `width`/`height` with units + viewBox; px = 1/96 in | mm |
| DXF | `$INSUNITS` | its unit, or unitless with a warning |
| STL/OBJ/glTF | none (glTF: metres by spec) | mm by convention / m for glTF, both overridable with `units` |

**The chain is: source → metres → the model's units** (`modeler.units()`, `Modeler.ts:425`). The default is mm; a script can call `units('cm')` first. A 12.5 m plot then becomes 12500 or 1250.

- **Geo data is never auto-scaled or fitted.** `fit` applies only when the definition asks for it (the logo).
- The definition's `units` option overrides a missing or wrong unit, and the warning says so.

**`$PARAMS.SITE.info` keeps what fitting would lose**:
- `crs`
- `sourceUnits` ('deg' | 'm' | 'mm' | 'px' | ...)
- `scale`: source → model units
- `origin`: absolute in the source CRS, e.g. RD x,y and the NAP ground height
- `north`: +Y
- `bbox` in model units

The helpers `$PARAMS.SITE.toModel([x,y,z])` and `toSource([x,y,z])` convert between source and model coordinates. For example, a house can be placed at an RD coordinate, or its corners reported back in RD.

**Origin**:
- x,y = the centre of the plot when there is one, else of the bbox;
- z = ground level (3D BAG `b3_h_maaiveld`, otherwise the lowest z), so the ground is at z = 0 in the model.

**Consistency**: SITE and SITE3D must use the same CRS. If they don't, there is a warning and no conversion, because RD↔WGS84 approximations are not mm-accurate.

#### 4b. Importer fixes (shared with `$import`)
- SVG y-flip on by default.
- The unit reading above, for SVG and DXF.
- `fit`, only on request.
- Closed curves become faces, holes included.
- `$import` keeps its auto-scale only for files without units, and says so in its warning.

#### 5. Site data (house configurator)

**GeoJSON**
- **CRS and units**: as in §4. WGS84 is projected onto a local tangent plane; RD and other metre CRSs are used as they are. Then metres → model units. +Y = north.
- **Origin**:
  - As in §4: the plot centre and the ground level.
  - `origin:'SITE'` reuses the origin of the param named SITE, so the plot and the 3D buildings line up. That requires both to be in the same CRS: RD for the Netherlands, which is what PDOK and 3D BAG deliver.
- **Placing the house**: the script reads the plot at its real size (`$SITE` in model units, `info.origin` in RD). It places the house on it in model units with `HOUSE_X`, `HOUSE_Y`, `HOUSE_ROTATION`, and can report the house corners back in RD with `toSource()`.
- **`role` property** (plot | building | road | tree): sorts features into sub-layers.
- **Polygons**:
  - a Polygon becomes a face with its holes;
  - a polygon with `height` (or 3D BAG's `b3_h_dak_max` / `b3_h_maaiveld`) is extruded (LoD1);
  - a **PolygonZ becomes 3D faces**.

**CityJSON** (new; 3D BAG LoD2, also `CityJSONFeature` lines)
- vertices with `transform`;
- MultiSurface, Solid and CompositeSurface become triangulated planar polygons with holes, as a meshup Solid;
- the semantics (roof, wall, ground) go into metadata and colour.

#### 6. UI
**The control**: a new `param-item-geometry` Lit control, used both in the editor (`param-menu.ts`) and in the configurator (`configurator-params.ts`).
- A drop zone or file picker.
- The browser reads the file, gzips it and base64-encodes it, and that becomes the value.
- It shows the name, format, size and warnings, with a clear button.
- No server is involved.

**Configurator, social card and project link**:
- The configurator now respects `visible:false`, so SITE and SITE3D are hidden from end users.
- `SocialCard.chipValue` shows the format and size, never the data.
- `ProjectStore.configuratorQuery` gets the geometry type too.

#### 7. The use cases worked out
- **CNC logo demo**: a plate plus `LOGO`. The logo is fitted into a box, its closed curves become faces, and it is engraved or pocketed. The DXF/SVG export pipeline follows, and the warnings for text, open paths and size are visible.
- **ur_house_sketch** (in the DB copy):
  - `SITE` (GeoJSON) and `SITE3D` (CityJSON), both hidden;
  - the plot outline on the ground;
  - the neighbours in a grey context layer, left out of parts, offers and section drawings;
  - house placement with `HOUSE_X`, `HOUSE_Y`, `HOUSE_ROTATION` and a handle;
  - north feeds `ENERGY_AZIMUTH`.

#### 8. Phases
1. **Core**: the type, the value decoding, building in `setParamGlobalsInScope`, the checks, the Importer fixes, the CLI, unit tests (SVG, DXF, GeoJSON, gzip, data-URI, the limits), and the typeguard fix.
2. **GeoJSON** CRS, origin, faces, extrusion and PolygonZ.
3. **CityJSON**.
4. **UI**: the control, the fragment in the URL codec, the configurator `visible`, the social card and project query, and postMessage `geometry`.
5. **ur_house_sketch** site.
6. **CNC logo** demo.

#### 9. Open questions (in the doc)
- Whether neighbours appear in drawings and exports.
- Plot rules (setback, building envelope).
- Whether meshup import results work under the brep/cadrs kernel: check in phase 1.
- Whether `setParamGlobalsInScope` runs after the modeler exists in the scope: check in phase 1.
- DAE import: needed, or does glTF cover it?
- An `https://` value form is left out on purpose (it would need prefetch and cache). Add it only if links with CityJSON turn out too long in practice.
- Saved configurations and script `_value` store the base64 inline. `maxBytes` keeps that bounded.

### Steps after approval
0. Work in a separate worktree on a new branch `geomparam`, created from `develop` (EnterWorktree or `git worktree add .claude/worktrees/geomparam -b geomparam develop`). All files below go there.
1. Create the NLnet AI record `documentation/nlnet/ai/records/2026-12-07-geometry-param.md` (ai-disclosure skill).
2. Measure the real sizes with a Node script in the scratchpad: a plot plus 15 footprints as GeoJSON in WGS84 and RD, a typical logo SVG, and a 3D BAG LoD2 street. Compare raw / gzip / base64url. Also check from the real 3D BAG data that the `referenceSystem` and `transform` fields and the `b3_h_maaiveld` attribute are as described in §4. Fetching the public 3D BAG API sends nothing about the user.
3. Write `plans/GEOMETRY_PARAM.md` from the sections above, with file:line references and the measured sizes.
4. Show it to the user. Commit only when asked: `pnpm commit:ai`, my own files only, using a separate `GIT_INDEX_FILE` because other sessions stage in this tree.

### Verification
- Spot-check the doc's file:line references against the tree, by grepping the cited symbols.
- The URL size figures in the doc come from the measuring script, not from estimates.
- Nothing in `packages/` or `apps/` changes in this round.

### Changes to the plan during phase 1 (core)
- `faces` defaults to false, not true for `dims: 2`: a CNC drawing wants the exact curves (arcs stay arcs); faces tessellate. A script asks for faces when it pockets.
- `$NAME` is a getter on the scope: the file is read when the script first uses it (after the modeler is reset), and not at all when it never does. It is built once per run and never cached across runs.
- The layer of a geometry param is named after the param (`LOGO`); assigning it to a variable does not rename it.
- meshup's SVG import applies transforms but ignores `viewBox` and the width unit, so core reads them (one user unit = width / viewBox width, CSS px otherwise).
- `$import` now shares the units: SVG flipped y-up and kept at real size, DXF/glTF/3MF/AMF by their unit; auto-scale only for files that state no unit (STL, OBJ, GeoJSON). A failed fetch is retried on the next run.
- `crs`, `origin` and `extrude` are left for phase 2, where they are used.
- To test, the human asked for a test script with a geometry param that extrudes all shapes of a GeoJSON, a GeoJSON to upload, and the script in the test user's space in the local database. That brought a minimal upload control forward from phase 4 (`param-item-geometry`, editor and configurator: pick or drop a file, name and size, clear), plus a guard keeping geometry values over 4 KB out of a configurator link's query until the fragment comes. Test files: `packages/core/tests/fixtures/geometry-param/` (geo_extrude_test.js; site-jordaan.geojson, 11 real 3D BAG footprints in RD metres with heights); saved as test/geo_extrude_test in the local copy.

### Visual tweaks to the upload control (human's request)
The upload button was too large: it is now a plain compact button like the param list's Add button (text-xs, fits the 32 px row). A file dragged over the control did not show clearly and lit up the param separator instead: the control now keeps file drags to itself (dashed primary outline, tinted background, "Drop to use this file") and the param menu ignores file drags for reordering, refusing a file dropped elsewhere so the browser does not open it. Checked headless with screenshots.

### Phase 2: GeoJSON as a real place
Asked for with "continue the geomparam work in the geomparam worktree". Built in core (`importer/GeoJsonSite.ts`), not in meshup as the plan had it: the reading is coordinate maths on the JSON before any shape exists, and meshup's Curve/Polygon/extrude are enough to build the shapes, so the meshup repo needs no change.
- CRS from the `crs` member (EPSG:28992/7415 and other projected CRSs as metres), none named → WGS84, numbers too large for degrees → metres with a warning; `crs` overrides.
- WGS84 projected onto the plane touching the WGS84 ellipsoid at the origin (east/north via ECEF), with an exact inverse for `toSource()`; tested against the radii of curvature to the millimetre.
- Origin: middle of the `role: 'plot'` feature (else of everything), ground from `ground`/`b3_h_maaiveld` (else the lowest height, else 0); `origin: '<NAME>'` shares another geometry param's origin and warns when the CRSs differ.
- Polygons: closed curves with holes (faces with `faces`); PolygonZ → a 3D face; `extrude: true` → solids by `height` or 3D BAG roof minus ground, standing on their own ground, courtyards cut out; rings are oriented first (outer counter-clockwise) so solids face outward.
- Shapes are named after the feature's `name`, else role and number (`building_3`); `info.roles` counts them. Sub-layers per role were left out: `layer()` would change the script's active layer.
- `$import` reads GeoJSON the same way (real size, around the middle); `{ autoScale: true }` still fits it, done while building because the kernel refuses to scale curves by the tiny factor a real place needs.
- The test script now uses `extrude: true` and works in mm; saved as a new version of test/geo_extrude_test.

### Phase 3: CityJSON (3D BAG roofs)
Asked for with "yes commit and continue". Built in core (`importer/CityJsonSite.ts`) next to GeoJsonSite, sharing its CRS detection, origin and mapping (`GeoJsonSite.place()`), for the same reason as phase 2.
- Takes a CityJSON file, CityJSONL (header line plus CityJSONFeature lines) and the 3D BAG API's answer (a FeatureCollection with the CityJSON header as `metadata`); vertices × `transform.scale` + `translate`, CRS from `metadata.referenceSystem` (none → metres with a warning).
- One mesh Solid per top-level city object (a Building with its BuildingParts), of the highest LoD it has or the highest at or below `lod`; MultiSurface, CompositeSurface, Solid, MultiSolid and CompositeSolid; surfaces with holes triangulated; attributes (the Building's, where 3D BAG keeps them) on the metadata with id, type, lod and role. `surfaces: true` makes one shape per surface kind (roof, wall, ground), coloured.
- RD + NAP (EPSG:7415) lines up with RD New (EPSG:28992) for `origin: 'SITE'`: compound CRSs are compared by their horizontal part.
- Format detection: CityJSON is sniffed before meshup's, which takes any JSON for a GeoJSON. `$import`, the CLI (`.json`/`.jsonl` by content) and the upload control take it too.
- Found while testing: 7 of the 10 footprints in the phase 1 fixture `site-jordaan.geojson` were 3.32 m east and 2.62 m south of where 3D BAG has them (a transform from another API page). Checked against each building fetched on its own from 3D BAG; the fixture is rebuilt from those answers, and the plot got its ground (0.28 m NAP). The new fixture `site-jordaan.city.jsonl` holds the same 10 buildings, LoD 2.2 only, four attributes.
- Tests: `cityJsonSite.test.ts` (8), two `$import` tests. The test script got a SITE3D param (CityJSON, `origin: 'SITE'`, `lod: 2.2`, `surfaces: true`) whose roofs replace SITE's block extrusions; saved as a new version of test/geo_extrude_test.

### Phase 4: geometry in links, the configurator and the page around it
Asked for with "go ahead" (after phase 3: start phase 4 or merge first). Develop merged in first (2518abd: the configurator's phone layout touched the same files).
- URL codec (core `ScriptParam.ts`): a geometry value over 4 KB goes in the link's fragment (`#SITE3D=...`), which never reaches a server; `decodeParamValues` reads query and fragment; `encodeParamFragment` keeps what else the fragment held; `splitParamLink`/`joinParamLink`; geometry is written as base64url without a data: prefix, and plain base64 whose `+` a query read as a space is read back.
- Configurator: reads the fragment when it opens, writes it back in the address bar, gives it in `configurationQuery()` (`WIDTH=900#SITE3D=...`) to the host and the "Save as project" link; params with `visible: false` are no longer shown (they still take values from the link and the host).
- Host page: a new `geometry` command (`data` as base64, text, a parsed object or bytes), announced in `ready`; `apply` takes the fragment form too.
- Projects: "Save as project" carries the fragment through /projects/new; a project's "From configurator" link, a delivery's adjust link and the download email's link put a large file in the fragment (server `configuratorFragment`).
- Social card: a geometry param gives a chip with its label only, never data (the plan had "SVG, 12 KB"; the card cannot see a large file anyway).
- Define menu: the geometry type, with formats and the largest file.
- Checked in a browser (headless Chromium) against a server of the worktree on its own ports, on a copy of the local database (no Redis, no translation key, so nothing reached the shared worker): a published test configurator opened with SITE in the query and SITE3D in the fragment shows the 3D BAG buildings, keeps the fragment, and does not show SITE3D; a host page sending both files with `geometry` gets one `change` (via host) whose query carries the fragment.
- Found while testing: the server on port 4100 had been restarted with `pnpm dev` (the shared database) instead of `pnpm dev:local`; `local:save` then writes straight into the local copy. Nothing was written to the shared database (reads only, and a refused publish).

### Fixes on develop found while testing (their own record)
Testing in the worktree editor turned up two develop bugs, committed separately on develop with their own record, `2026-12-07-sync-conflict-dead-end.md`: a conflict dialog neither button could close (d738d73), and an older core dropping params of a type it does not know on save, which dropped the geometry param whenever the develop server saved a script of the worktree editor (aa1d0f5).

## Review and decisions by the human
- First plan (server asset store, `asset:` refs, URL prefetch) rejected: "Can we not make it simpler? ... Can this also work stateless?" → the value is the file itself as base64.
- Asked whether GeoJSON and CityGML have native units and to keep that information (fitting loses it) → units section: source CRS → metres → model units, no auto-scale on geo data.
- Approved the plan, to be done in its own worktree, branch `geomparam`.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
