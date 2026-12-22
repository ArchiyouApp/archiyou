# Energy reports: three reports and their data, straight from the energy module

| | |
|---|---|
| Dates | 2026-12-21 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent: the energy demo improved with the human in the editor, then a plan put to the human, then implementation |
| Human | Mark van der Net: wrote the prompts, steered the demo visually, approved the plan, reviews before each commit |
| Branch | develop (archiyou); main (archiyou-modules, meshup) |
| Session transcript | kept locally; the prompts are reproduced in full below |

Before the plan, in the same session, the energy demo script (`archiyou/ur_house_sketch_energy`, versions
v2–v13 in the shared script database) was made fast and visual at the human's request: BENG metrics instead
of the full advice on every run, a quick passive advice by NTA 8800's monthly method, ray-traced roof
overhangs, a summer-sun heatmap on the facades. That work needed changes in core (a module re-linked to the
parent scope after a component, callout line breaks and placement), the editor's viewer (callout line breaks),
meshup (a stroke width of 0 draws no edges) and the energy module (`quick()`, monthly results, labels,
`drawWindowChanges()`, sun study options). Those changes are committed under this record too.

## Prompts (verbatim, local time)

(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)


### Context

The energy demo (`archiyou/ur_house_sketch_energy`, v13 on 2026-12-21) shows a lot in the model: the
energy model in place of the concept model, a quick passive advice (window sizes, insulation, overheating
measures), labels per face, ray-traced roof overhangs, a summer-sun heatmap on the facades. But most of it
was written into the script during the session (ray tracing per face, heatmap grid, labels, notes), and the
three reports it carries (`energieadvies`, `scenario`, `beng`) lag behind:

- the house view in them shows label text instead of the house;
- they are Dutch while the model is English;
- they show none of what the model shows (quick advice, heatmap, overhangs);
- `energieadvies` runs its own slower full advice, which can disagree with the model;
- `scenario` and `beng` use the fixed default installation.

Decisions so far (Mark, 2026-12-21):

- **The advice is live in the model, not a report.** It changes with every edit.
- **Three reports**, each for one reader:
  1. **Resident**: the design as started, the passive analysis, heatmaps on facades and floors, then the
     heating and cooling scenarios.
  2. **BENG**, for the municipality, environment agencies and policy makers: what a Uniec 3 BENG report
     prints, in that order, marked as an indication.
  3. **Expert**: how it was computed and how far to trust it.
- **The reports come from the module**, not from the script: the script only says how its geometry is the
  thermal envelope.
- **Every report has easy data outputs** next to its PDF.
- Passive first: one installation until there are scenarios to choose (air/air heat pump that also cools).

### The shape

One call does the analysis, the model visuals and the reports:

```js
$module('energy')
house = energy.envelope({ front: $FRONT_FACES, units: 'mm', ... }).section(...)   // the script's own part
analysis = await energy.analysis({
    house,                          // the thermal envelope (windows, shades)
    model: energyModel,             // design -> model, so the advice can vary the glass
    dwelling: 'nl-detached',
    roof: roofSolids,               // the real roof, ray traced for the overhangs
    floors: [{ name: 'ground floor', z: 0 }, { name: 'first floor', z: 3000 }],   // for the floor heatmaps
    installation: { heating: 'air-air-heat-pump', cooling: 'air-air-cooling' },
    pv: { peak: $SOLAR_PV },
    lang: 'en',
})
analysis.show()        // the model: shell, windows, heatmap, labels, quick advice, overhang labels, summary
analysis.reports()     // the pipelines and documents 'energy-resident', 'energy-beng', 'energy-expert'
```

`analysis` also carries the numbers (`analysis.metrics`, `analysis.quick`, `analysis.faces`), so a script
can still pick what it wants. On every run only the fast part is computed (one annual simulation, the NTA
8800 variants of the quick advice, one ray trace for the facades and the overhangs); everything a report
needs beyond that is computed in its pipeline, when it is asked for.

### Reports and their data

Each report is a pipeline that returns **named tables** (the data), **views and images** (for the document),
and a **dataset** (one JSON object with everything, for machines). Its document is made from the pipeline.

Data outputs per report, with today's output paths:

| | Path | Format |
|---|---|---|
| each table | `energy-resident/tables/<name>/xlsx` (or `json`, `html`) | exists |
| every table at once | `energy-resident/tables/*/xlsx` | exists (one file per table) |
| **one workbook**, a sheet per table | `energy-resident/data/xlsx` | **new in core** |
| the dataset | `energy-resident/data/json` | **new**: a JSON output a pipeline returns |
| the document | `energy-resident/docs/energy-resident/pdf` | exists |

Table names are stable and English (`faces`, `monthly`, `scenarios-heating`, …): they are the interface for
anyone exporting. Values are numbers with a unit column, not formatted text, so a spreadsheet can compute
with them; the document formats them. CSV I leave out unless asked: XLSX and JSON cover spreadsheets and
code.

#### 1. Resident (`energy-resident`)

| Section | Tables (data) | In the document |
|---|---|---|
| The design | `design` (floor area, volume, glass, Rc per element, orientation) | iso view with heatmap, key numbers |
| How it performs | `performance` (kWh/year, cost, warmest and coldest hour, hours too warm, heat pump kW) | four key numbers |
| Per month | `monthly` (heat, cost, indoor min/mean/max, sun gain, hours too warm) | bar of heat per month, band of indoor temperature |
| Per face | `faces` (area, glass, Rc, heat loss share, sun gain share, overheating share, overhang effect summer/winter) | table + the facades as a heatmap |
| Sun on the facades | `facade-sun` (per cell: face, x, z, kWh/m²) | the walls folded out flat, coloured (new drawing) |
| Sun on the floors | `floor-sun` (per cell, per storey, per day) | floor plans coloured, three days |
| The warmest week | `warmest-week` (hourly: outdoor, indoor, comfort limit) | line chart |
| What the model suggested | `suggestions` (the quick advice at the time of the report) | one box: the advice is live, the report a snapshot |
| Heating and cooling | `scenarios-heating`, `scenarios-cooling`, `scenarios-years` (investment, energy, maintenance, 15-year total, comfort) | the options side by side, cost over the years |
| BENG in one line | `beng-summary` | pass or fail, refers to the BENG report |

#### 2. BENG (`energy-beng`)

In the order of the Uniec 3 reports we read for the validation (`validation/beng/`), so a municipality
worker finds things where they expect them. Its dataset is **a dossier in the format of
`validation/beng/dossier.ts`**: an adviser's official calculation of the same house can then be read in
the same format and set next to ours line by line.

| Section | Tables |
|---|---|
| Status | `status`: an indication by NTA 8800:2025+C2:2026+A1:2026, not certified software, not for a permit; checked against 35 Uniec reports (BENG 1 all within 10 %) |
| Project | `project` (description, place, dwelling type, new build, date) |
| Building | `building` (Ag, Als, compactness, height, storeys, construction of floors and walls, zones) |
| Constructions | `constructions` (opaque, Rc), `windows` (U, g, area) |
| Geometry | `planes` (orientation, tilt, gross, net), `openings` (orientation, area, obstruction, sun shading) |
| Envelope | `ground-floor` (perimeter), `thermal-bridges` (method), `airtightness` (qv10) |
| Installations | `heating`, `hot-water`, `cooling`, `ventilation`, `pv` (generator, source, forfaitair or declared, COP/EER, delivered) |
| Results | `results` (BENG 1, 2, 3, TOjuli against the limits), `functions` (energy per function), `tojuli` (per orientation), `label` (energy label, new) |
| Assumptions | `assumptions` (what the design does not say, as the norm takes it) |

#### 3. Expert (`energy-expert`)

| Section | Tables |
|---|---|
| Inputs | `inputs` (everything that went in, and from where: script, dwelling file, catalog, norm) |
| Heat balance | `balance` (per item over the year), `balance-monthly` |
| Load | `load-duration` (hourly heat, sorted), `design-heat-loss` (per element at −10 °C) |
| Two methods | `methods` (NTA 8800 monthly next to the EnergyPlus port: heat, cold, overheating) |
| Shading | `shading` (per window: the ray-traced roof next to what NTA 8800's table factors and the EnergyPlus port take) |
| Sensitivity | `sensitivity` (Rc −20 %, qv10 ×2, fewer people at home, colder year: what each does to heat and overheating) (new) |
| Checks | `checks` (the port against EnergyPlus, BESTEST), `validation` (our NTA 8800 against the 35 dossiers) |

The comparison with Ron's AARD sheet (the expert prototype in `rapportage/`) stays out for now: it needs
cloudcalc and the sheet, which a model run does not have.

### Work

#### Core (archiyou repo)

1. **A pipeline from a module.** A module gets `docs` and `modeler` but cannot register a pipeline; today it
   would have to reach into `ay.runner`. Add `pipeline(name, fn)` to what a module is given (sdkTypes,
   ModuleRegistry, Runner), registered in the scope of the script that declared the module.
2. **A pipeline's data as a whole**, one new output category `data` without an entity name (like `model`):
   `<pipeline>/data/json` is the `data` object the pipeline returns, or else all its tables by name;
   `<pipeline>/data/xlsx` is all its tables in one workbook, a sheet each, values only (a table's own
   workbook, with formulas and styles, stays `<pipeline>/tables/<name>/xlsx`). Not in a category wildcard
   (`*/*`): asked for by name. The CLI writes them with `--pipeline <name>:json,xlsx`.
   (Changed during the work from `workbook/xlsx` and `data/json` as two categories: one concept, fewer
   places that assume `model` is the only path without an entity.)
3. (merged into 2)
4. Commit what is already done and uncommitted: the module relink after a component (the missing energy
   model), callout line breaks, the callout layout above and below the model, the viewer's line breaks.

#### Energy module (archiyou-modules repo)

1. **`energy.analysis()`**: moves out of the script what the session wrote into it: the ray tracing per
   face (sun gain and overheating shares, overhang effect), the facade heatmap, the labels, the quick
   advice's notes and drawing, the summary label. `show()` draws, `reports()` registers the three pipelines.
2. **Ray-traced shading into the calculations**, so the reports do not contradict the heatmap:
   - NTA 8800: per window the obstruction factor per month from the ray trace (with and without the roof)
     instead of the table factor for a constant overhang;
   - EnergyPlus port: the real roof's underside and edges as shading surfaces instead of the eave strips.
3. **Floors**: storey floors in the energy model from `floors`, and the floor heatmap (`sunComparison`).
4. **New drawings and tables**: the facades folded out as a coloured elevation (SVG, for the document);
   the BENG input tables (constructions, windows, planes, openings, installations, ventilation, PV); the
   energy label from the results; the sensitivity runs; the dataset per report (BENG in the dossier format).
5. **The three reports**: pipelines and documents, English and Dutch (`lang`).
6. Keep `referentie/woning.js` working (it uses the older calls).

#### meshup (own repo)

Commit what is done: a stroke width of 0 draws no edges (with its test).

#### The script

`ur_house_sketch_energy` keeps only its own part (how its geometry is the envelope, its floor levels) and
the `energy.analysis()` call. Saved to the shared database as a new version; validated with the CLI
(model, each pipeline, each document, the data outputs) and in the editor.

### Speed

- Every run: ≤ 10 s on the CLI with the energy analysis on (now 9 s).
- Reports, when asked: resident ~20 s (the scenarios are 6–12 annual simulations, the floor heatmap a few
  seconds), BENG < 2 s, expert ~10 s (sensitivity runs).

### Tests

- Core: a module registers a pipeline and its document finds it; the workbook output has a sheet per table;
  the data output.
- Module: each report's tables exist with their columns and units; the BENG dataset passes
  `validation/beng/check.mts`; the energy label against the norm's table; ray-traced shading against the
  table factor for a plain overhang (they should agree there); the facade map.
- CLI on the script: `--pipeline energy-resident --docs` and the outputs above, each report opened and
  looked at.

### Open questions

1. The workbook and data outputs are core changes: fine to make them general (any pipeline), as planned?
2. The heat pump size: from the design heat loss at −10 °C (as the prototype did), or leave sizing to the
   installer and only show the peak?
3. The resident report's `suggestions` box: keep it (my advice), or leave the advice out of every report?

## Review and decisions by the human

- 2026-12-21: approved the plan; the workbook and data outputs general (any pipeline); keep the `suggestions`
  box in the resident report. Heat pump size not answered: taken from the design heat loss at −10 °C, marked
  as indicative, with the simulated peak beside it.
- During the work: the module commit made plain, without a disclosure block (module repo convention). The workbook
  and data outputs became one output category `data` (`<pipeline>/data/json`, `<pipeline>/data/xlsx`) instead of
  `workbook/xlsx` plus `data/json`. Shading: NTA 8800 takes per window the minimal-obstruction factor times the
  ray-traced share the real roof lets through per month; the simulation gets the roof's undersides as shading surfaces.
- Before the plan: the advice is passive first with one installation (air/air heat pump that also cools);
  English; labels in two lines; the main label metrics only, as a white rounded label; the energy model in
  the place of the concept model, the concept model left out; heatmap see-through and without lines; the
  main geometry grey with white lines; the original windows outlined black; the eave boxes removed.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| 55d1aef | Modules: back to the script's scope after a component ran | "cant we make a basic advise very fast? …" |
| c0a77a2 | Callouts: line breaks, and above or below the model if no room beside it | "fix the two line labels. …" |
| e6223dd | Pipelines from script modules, a pipeline's data as JSON and a workbook | plan approval (core 1-2) |
| defd8a5 | Documents: an image by name takes the SVG its pipeline returns | plan approval (the module's reports) |
| meshup bff6972 | GLTFBuilder: a stroke width of 0 draws no edges | "for the heatmap i dont like the lines …" |
| archiyou-modules 7920a7a | energy: energy.analysis(), with the resident, BENG and expert reports | plain commit, no disclosure block, at the human's decision (module repo) |
| archiyou-modules 82342fe | energy: the house with its roof and its sun in the reports, and faster runs | plain commit, at the human's decision (2026-12-22) |
| 703a0bd | Modules: warm() gets the script's code | plain commit, at the human's decision (2026-12-22) |
