# AI disclosure

Archiyou is funded by the [NLnet NGI0 Commons Fund](https://nlnet.nl/project/Archiyou/). NLnet's [policy on generative AI](https://nlnet.nl/foundation/policies/generativeAI/) asks that the provenance of generated code is clear per contribution: which model (with version), how it was used, the prompts and the output or a summary, kept where no login is needed and nothing disappears. This folder is that record.

How Archiyou uses AI, in short: the work is planned in the team, supported by agents. The agent writes a plan, we review it; the agent writes code and tests, we review the code, guide the standards and clarity, and test the applications. All parametric CAD scripts are hand-crafted. See also the "AI disclosure" section of the [main README](../../../README.md).

## The process

A **unit of work** is one approved plan. It gets one **record** in [`records/`](./records/) and a set of commits that point at it.

1. **Plan approval → record.** When a plan is approved, the agent copies it to `records/YYYY-MM-DD-<topic>.md` under the skeleton below and commits it with the first code commit. When the plan changes during the work, the record changes with it.
2. **Every commit that adds generated code** is made with `pnpm commit:ai` (see below). The human writes the summary; the model, prompt and record fields are filled in; the message is shown and committed only after approval. Commits without generated code (hand-written scripts, docs the human wrote, config) are ordinary commits.
3. **End of the unit → close the record.** The agent appends the verbatim prompts of the session, the review notes (what the human tested, changed, decided) and the commit table, and commits that as the last commit of the unit.
4. **Index.** The table at the bottom of this page lists every record.

For Claude Code the process is written as a project skill, [`.claude/skills/ai-disclosure/`](../../../.claude/skills/ai-disclosure/SKILL.md), which the agent applies without being told.

### Record skeleton

```markdown
# <Topic>

| | |
|---|---|
| Dates | 2026-09-14 → 2026-09-15 |
| Model | Claude Opus 5 (claude-opus-5), 1M context, Claude Code agent |
| Tool | Claude Code in plan mode, then as agent |
| Human | <name>: wrote the prompts, reviewed plan and code, tested ..., took the design decisions |
| Branch | recipe |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
## Plan (agent output, reviewed by the human before implementation)
## Review and decisions by the human
## Commits
```

The `Model` row is read by `pnpm commit:ai`: it becomes the `Model:` line of every commit, and its product name (the part before the first parenthesis) goes into the author line.

### Commit format

```
Author: Mark van der Net with Claude Opus 5 <mark@archiyou.com>

<subject: the human's summary>

<body: the human's description, optional>

Model: Claude Opus 5 (claude-opus-5), 1M context, Claude Code agent
Prompt: "<the prompt that led to this commit>"
Record: documentation/nlnet/ai/records/2026-09-14-freecad-export.md
Output: (this commit)
Review: <what the human checked or decided for this commit>
```

No co-author trailers and no links: the record in this repository is the reference, not a chat platform.

### `pnpm commit:ai`

`scripts/ai-commit.mjs`, no dependencies. After `git add`:

- **Interactive** (`pnpm commit:ai`): pick the record, type the summary and an optional description, the prompt and the review note; the full message is printed; `y` commits.
- **From an agent** (no terminal): the agent asks the human for the summary, runs `pnpm commit:ai -- --dry-run --record ... --summary ... --prompt ... --review ...`, shows the printed message, and on approval runs the same command with `--yes` instead of `--dry-run`.

The script refuses a message that contains a link or a co-author trailer, a summary over 72 characters, a missing record, and a commit with nothing staged.

## Coverage

| Work | Disclosure |
|---|---|
| From 2026-09-14 on (branch `recipe` and later) | per-unit records below, per-commit disclosure |
| Before 2026-09-14 | the general statement in the main README: code assistant until March 2026, agent after that, mainly Claude Sonnet then Opus; the public history of that period is squashed |

## Records

| Date | Topic | Model | Branch | Commits |
|---|---|---|---|---|
| 2026-09-14 | [FreeCAD export: Recipe layer and .FCStd exporter](./records/2026-09-14-freecad-export.md) | Claude Opus 5 | recipe | 5 |
| 2026-09-14 | [Configurator feedback: storage, admin overview](./records/2026-09-14-configurator-feedback.md) | Claude Opus 5 | recipe | part of 22a4393 |
| 2026-09-15 | [PNG thumbnails: background generation, viewer-rendered](./records/2026-09-15-png-thumbnails.md) | Claude Fable 5.1 | recipe | 1 |
| 2026-09-15 | [IFC4 export: automatic classification and .ifc exporter](./records/2026-09-15-ifc4-export.md) | Claude Opus 5 | recipe | part of 22a4393 |
| 2026-09-15 | [OpenSCAD export: non-parametric .scad from recipes](./records/2026-09-15-openscad-export.md) | Claude Opus 5 | recipe | part of 22a4393 |
| 2026-09-16 | [Kernel parity: cadscript bbox table, divergence inventory and brep API fixes](./records/2026-09-16-kernel-parity.md) | Claude Fable 5.1 | recipe (+ meshup develop) | 3 |
| 2026-09-16 | [Kernel parity, second unit: closing the remaining mesh ↔ brep gaps](./records/2026-09-16-kernel-gaps.md) | Claude Fable 5.1 | recipe (+ meshup develop) | 8 |
| 2026-09-17 | [Plugins cleanup: remove the editor plugin system, to be revisited with modules](./records/2026-09-17-plugins-cleanup.md) | Claude Fable 5.1 | recipe | 2 |
| 2026-09-16 | [Fabrication from the model: fab module, norm book, estimate and BTLx](./records/2026-09-16-fab-fabrication.md) | Claude Opus 5 | recipe | 2 |
| 2026-09-21 | [Frontend design fresh-up](./records/2026-09-21-frontend-design-refresh.md) | Claude Opus 5 | recipe | 1 |
| 2026-09-21 | [Merge develop into recipe: partList onto collectParts, keeping the cut-list fixes](./records/2026-09-21-merge-develop-into-recipe.md) | Claude Opus 5 | recipe | 1 (merge) |
| 2026-09-21 | [Core test fixes: stale ScriptParam fixtures and a misaimed wall diagram assertion](./records/2026-09-21-core-test-fixes.md) | Claude Opus 5 | develop | 1 |
| 2026-09-22 | [Help content: docs-only sections and links between documents](./records/2026-09-22-help-content-links.md) | Claude Opus 5 | develop | 2 |
| 2026-09-24 | [Scene to code: highlight the statement that made a shape](./records/2026-09-24-scene-statement-links.md) | Claude Opus 5.5 | develop | 1 |
| 2026-09-24 | [Script-set param values, handle mapping and the param menu](./records/2026-09-24-param-set-values.md) | Claude Opus 5.5 | develop (+ meshup main) | 9 (1 in meshup) |
| 2026-09-25 | [Faster hidden-line drawings: cuboid check, batched contact faces, chained polylines](./records/2026-09-25-projection-contact-faces.md) | Claude Opus 5.5 | develop (+ meshup main) | 3 (1 in meshup) |
| 2026-09-25 | [Documents: image sizing, doc autocomplete, titleblock variables, viewer dimension labels](./records/2026-09-25-docs-image-titleblock.md) | Claude Opus 5.5 | develop | 4 |
| 2026-09-25 | [Projections: one options object, a plain project(), styles kept, brep parity](./records/2026-09-25-projection-api.md) | Claude Opus 5.5 | develop (+ meshup main) | 3 (1 in meshup) |
| 2026-09-25 | [Lofts: flat sides, outward walls, kept corners, fast sampling; align() to curve ends](./records/2026-09-25-loft-align-robustness.md) | Claude Opus 5.5 | develop (+ meshup main) | 2 (1 in meshup) |
| 2026-09-26 | [Dimension lines in isometries and elevations](./records/2026-09-26-projection-dimensions.md) | Claude Opus 5.5 | develop (+ meshup main) | 2 (1 in meshup) |
| 2026-09-26 | [Dimension sizes from constants, autoDim on nearly flat parts, parameter field typing](./records/2026-09-26-doc-dimension-sizes-param-input.md) | Claude Opus 5.5 | develop (+ meshup main) | 3 (1 in meshup) |
| 2026-09-27 | [Miter saw angles from a beam edge (make.cutAngles), parent tracking in meshup select()](./records/2026-09-27-make-cut-angles.md) | Claude Opus 5.5 | develop (+ meshup main) | 3 (1 in meshup) |
| 2026-09-27 | [Dimension lines offset in the plane of what they measure](./records/2026-09-27-dimension-offset-plane.md) | Claude Opus 5.5 | develop | 1 |
| 2026-09-28 | [Param type number-ranges: a slider with two handles](./records/2026-09-28-number-ranges-param.md) | Claude Opus 5.5 | develop | 3 |
| 2026-09-28 | [Menu params locked by enable() or enableIf(true)](./records/2026-09-28-programmatic-param-flag.md) | Claude Opus 5.5 | develop | 1 |
| 2026-09-28 | [Configurator: dimension edits, param order, document centering](./records/2026-09-28-configurator-edits-param-order.md) | Claude Opus 5.5 | develop | 3 |
| 2026-09-21 | [Help: onboarding tour, tutorials, API reference, docs site](./records/2026-09-21-help-tool.md) | Claude Opus 5 | help (merged into develop) | 5 |
| 2026-09-26 | [Mobile-first frontend: configurator, browser, editor](./records/2026-09-26-mobile-first-frontend.md) | Claude Opus 5.5 | develop | 4 (phase 1 inside f60058b) |
| 2026-09-26 | [Script modules: recipes and output formats; fab out of the engine](./records/2026-09-26-module-recipes-outputs.md) | Claude Opus 5.5 | develop | 2 |
| 2026-09-28 | [Editor: one run per edit, tool outputs in the same run](./records/2026-09-28-editor-single-run.md) | Claude Opus 5.5 | develop | 2 |
| 2026-09-28 | [Script version history: browse, diff, restore](./records/2026-09-28-script-versions.md) | Claude Opus 5.5 | develop | 2 |
| 2026-09-28 | [meshup: Sketch.lineTo() after a skipped line, 3D corner keywords on a flat Bbox](./records/2026-09-28-meshup-sketch-bbox.md) | Claude Opus 5.5 | develop (+ meshup main) | 3 (2 in meshup) |
| 2026-09-29 | [Metric / imperial unit system for the docs module](./records/2026-09-29-imperial-docs.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-01 | [TypeScript errors: the easy ones in core, ui and meshup](./records/2026-10-01-typescript-fixes.md) | Claude Sonnet 5.5 | develop (+ meshup main) | 2 (1 in meshup) |
| 2026-10-05 | [Dimension lines follow their shapes out of the scene; section() in the scene and on brep](./records/2026-10-05-sections-scene-annotations.md) | Claude Opus 5.5 | develop (+ meshup main) | 4 (2 in meshup) |
| 2026-10-01 | [Frontend release check: editor version and the CI compose check](./records/2026-10-01-frontend-release-check.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-05 | [Viewer labels with fully rounded ends](./records/2026-10-05-viewer-label-pills.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-05 | [Merge the Postgres branch into develop, local Postgres in Docker](./records/2026-10-05-pg-merge-local-postgres.md) | Claude Opus 5.5 | develop | 2 |
| 2026-10-06 | [Tutorial-related tweaks: make and docs suggestions, prepend, document placement and export](./records/2026-10-06-tutorial-tweaks.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-06 | [One root .env; server backups removed](./records/2026-10-06-one-env-no-backups.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-06 | [Dev server on the production database: `pnpm db:tunnel`, honest boot errors](./records/2026-10-06-db-tunnel.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-06 | [CLI and skill for coding agents (`archiyou` package)](./records/2026-10-06-cli-agent-harness.md) | Claude Opus 5.5 (plan: Claude Fable 5.1) | agent (+ meshup main) | 8 (2 in meshup) |
| 2026-10-08 | [Server modules: warm workers per user, Server-Timing, entitlement cache](./records/2026-10-08-warm-module-workers.md) | Claude Opus 5.5 | agent | 1 |
| 2026-10-08 | [Code editor: a new undo history for every script opened](./records/2026-10-08-codebox-undo-reset.md) | Claude Opus 5.5 | agent | 1 |
| 2026-10-08 | [calc.Table: boolean cell values, and an error instead of a table without rows](./records/2026-10-08-table-boolean-cells.md) | Claude Opus 5.5 | agent | 1 |
| 2026-10-09 | [Quiet consoles: step logging removed from the Archiyou and browser consoles](./records/2026-10-09-quiet-consoles.md) | Claude Opus 5.5 | keys (+ meshup main) | 2 (1 in meshup) |
| 2026-10-08 | [Protected content: a Keys menu in the editor, and cloudcalc in the browser](./records/2026-10-08-protected-content.md) | Claude Opus 5.5 | keys | 1 (open) |
| 2026-10-09 | [cloudcopy(): the script waits for its copy](./records/2026-10-09-cloudcopy-wait.md) | Claude Opus 5.5 | keys | 1 (shared with protected content) |
| 2026-10-09 | [CLI: `--modules` runs scripts that use script modules](./records/2026-10-09-cli-modules.md) | Claude Opus 5.5 | keys | 1 |
| 2026-10-09 | [Links: a redirect the script gets before its copy exists](./records/2026-10-09-links.md) | Claude Opus 5.5 | keys | 1 |
| 2026-09-21 | [SQLite → PostgreSQL for apps/server](./records/2026-09-23-sqlite-to-postgres.md) | Claude Fable 5.1 (plan), Claude Opus 5 (implementation) | pg (merged into develop) | 6 |
| 2026-09-23 | [Kernel performance: brep naming and meshing, per-run overhead, editor double run](./records/2026-09-23-brep-performance.md) | Claude Opus 5.5 | pg (merged into develop) | 3 |
| 2026-10-06 | [Configurator and editor tweaks: published params open on defaults, header thumbnail contrast, file browser button](./records/2026-10-06-configurator-editor-tweaks.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-06 | [Social cards for published configurators](./records/2026-10-06-social-cards.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-06 | [Configurator translations: params, options and metrics, language codes, server-owned sets; boolean switches](./records/2026-10-06-configurator-translations.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-06 | [Configurator chrome in eleven languages: @lit/localize set up, buttons and labels translated](./records/2026-10-06-configurator-chrome-i18n.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-13 | [Merged component documents: every page shown, also on re-runs](./records/2026-10-13-merged-component-docs.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-13 | [Editor: menu UI tweaks (code editor minimize, metric cards, completions)](./records/2026-10-13-editor-ui-tweaks.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-13 | [make.boarding(): an error without an area, and the kerf in pack()](./records/2026-10-13-boarding.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-13 | [Stack release check: core 0.10.0, dumps ignored](./records/2026-10-13-stack-release-check.md) | Claude Opus 5.5 | develop | 3 (+2 without disclosure) |
| 2026-10-16 | [Sheet styling in tables: Data tool and xlsx export](./records/2026-10-16-sheet-table-styles.md) | Claude Opus 5.5 | develop (+ cloudcalc in modules) | 2 (1 in modules) |
| 2026-10-19 | [DXF and SVG export: readable, portable dimensions](./records/2026-10-19-dxf-dimensions.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-24 | [Caddy: published configurators may be framed by other sites](./records/2026-10-24-configurator-embedding.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-24 | [Configurator: `?embed=1` leaves out "View source" and "Embed" inside other sites](./records/2026-10-24-configurator-embed-param.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-24 | [Configurator: events for the page it is embedded in](./records/2026-10-24-configurator-host-events.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-25 | [Configurator: display options in the link, isometric for visitors, commands from the page](./records/2026-10-25-configurator-display-and-page-commands.md) | Claude Opus 5.5 | develop | 1 |
| 2026-10-26 | [Animator: scripted and standard animations, baked into the GLB](./records/2026-10-26-animator.md) | Claude Opus 5.5, plan with Claude Fable 5.1 | animator → develop | 9 |
| 2026-10-27 | [Animator: animate params from the Add menu](./records/2026-10-27-animate-params.md) | Claude Opus 5.5 | animator → develop | 1 |
| 2026-10-28 | [GDRR: reproducible layouts, per-part rotation, stages and first cut](./records/2026-10-28-gdrr-reproducible.md) | Claude Sonnet 5.5 | develop | 2 |
| 2026-10-29 | [3D load planning: make.pack3d(), our own Rust/WASM module](./records/2026-10-29-pack3d.md) | Claude Sonnet 5.5 | develop | 7 |
| 2026-10-29 | [Mesh.area() and the centre of a flat mesh in Rust](./records/2026-10-29-mesh-area-buffer.md) | Claude Opus 5.5 | develop | 2 |
| 2026-10-05 | [Projects: requests, configurations, deliveries and client activity](./records/2026-10-05-projects.md) | Claude Opus 5.5 (research and design subagents on Claude Fable 5.1) | projects (WIP) → develop | 6 |
| 2026-10-29 | [Save as project from a configurator, and Projects merged into develop](./records/2026-10-29-save-as-project.md) | Claude Opus 5.5 | projects-merge → develop | 4 |
| 2026-11-03 | [Standard modules: cloudcalc without a `$module()` declaration](./records/2026-11-03-standard-modules.md) | Claude Fable 5.1 | develop | 2 |
| 2026-10-30 | [Shared geometry in the GLB, and layouts on both kernels](./records/2026-10-30-shared-geometry-and-layouts.md) | Claude Opus 5.5 | develop | 6 |
| 2026-10-30 | [Projects: a fast project page, dossier files, designs from a configurator](./records/2026-10-30-projects-workspace-flow.md) | Claude Opus 5.5 | develop | 4 |
| 2026-11-10 | [Param groups: one delete icon in the tab bar, centred tabs](./records/2026-11-10-param-group-tabs.md) | Claude Opus 5.5 | develop | 1 |
| 2026-11-10 | [Fulfillment access and the configurator's events](./records/2026-11-10-fulfillment-access.md) | Claude Opus 5.5 | develop | 3 |
| 2026-11-03 | [Script saves without overwriting newer versions](./records/2026-11-03-save-conflicts.md) | Claude Opus 5.5 | develop | 3 |
| 2026-11-09 | [Document switcher fix and Pipeline.show()](./records/2026-11-09-pipeline-show.md) | Claude Opus 5.5 | develop | 2 |
| 2026-11-09 | [Opening a script: a busy button, and no model of the script left behind](./records/2026-11-09-script-open.md) | Claude Opus 5.5 | develop | 1 |
| 2026-11-10 | [Titleblock: optional description line](./records/2026-11-10-titleblock-description.md) | Claude Fable 5.1 | develop | 1 |
| 2026-11-10 | [Fold-out view on the brep kernel](./records/2026-11-10-foldout-view-brep.md) | Claude Opus 5.5 | develop | 1 |
| 2026-11-16 | [Params: an options param with numbers is a number param](./records/2026-11-16-options-param-type.md) | Claude Opus 5.5 | develop | 1 |
| 2026-11-24 | [pnpm dev with server-side execution, and the configurator's run status](./records/2026-11-24-dev-execution-services.md) | Claude Opus 5.5 | develop | 2 |
| 2026-11-24 | [Viewer: labels and handles behind the model fade](./records/2026-11-24-occluded-annotations.md) | Claude Opus 5.5 | develop | 2 |
| 2026-12-01 | [Records and datasets](./records/2026-12-01-records.md) | Claude Fable 5.2 | records, develop | 4 |
| 2026-12-02 | [A native 3D space curve in meshup's Rust core](./records/2026-12-02-space-curve.md) | Claude Fable 5.2 | develop (+ meshup develop) | 2 (1 in meshup) |
| 2026-12-03 | [A smaller meshup kernel and package](./records/2026-12-03-wasm-size.md) | Claude Opus 5.5 | develop (+ meshup develop) | 3 (2 in meshup) |
| 2026-12-03 | [Parts: one table of parts per model and component, priced by defaults and builders](./records/2026-12-03-parts.md) | Claude Opus 5.5 | develop | 15 (plain, before this record) + 1 |
| 2026-12-05 | [cadrs: the brep kernel, in place of OpenCascade](./records/2026-12-05-cadrs-kernel.md) | Claude Opus 5.5 | cadrs → develop | 3 |
| 2026-12-05 | [$records(): datasets read by path, a builder's prices as a pricing layer](./records/2026-12-05-records-loader.md) | Claude Opus 5.5 | develop | 1 + record |
| 2026-12-05 | [Part lists with lettered parts, and table styles in documents](./records/2026-12-05-part-list-tables.md) | Claude Opus 5.5 | develop | 4 + record |
| 2026-12-06 | [Formulas in table columns](./records/2026-12-06-table-formulas.md) | Claude Opus 5.5 | develop | 1 + record |
| 2026-12-03 | [Local copy of an author's scripts](./records/2026-12-03-local-pull.md) | Claude Opus 5.5 | develop | 1 + record |
| 2026-12-08 | [Charts in documents: line, bar, scatter and pie](./records/2026-12-08-docs-charts.md) | Opus 5.5 | docs-charts → develop | 2 + record |
| 2026-12-07 | [House sketch, roof, component lookup, account spaces, offer phases](./records/2026-12-07-sketch-editor.md) | Claude Opus 5.5 | develop | 4 (+ 2 plain) + record |
| 2026-12-07 | [Make output in the user's locale](./records/2026-12-07-locale.md) | Claude Opus 5.5 | develop | 2 + record |
| 2026-12-06 | [Projection lines: colours, contours and dimension lines on cadrs, cylinder outlines on meshup](./records/2026-12-06-projection-lines.md) | Claude Opus 5.5 | develop (+ meshup develop) | 4 (1 in meshup) |
| 2026-12-07 | [Editor: a save conflict that neither button could end](./records/2026-12-07-sync-conflict-dead-end.md) | Claude Opus 5.5 | develop | 2 |
| 2026-12-07 | [Configurator on a phone: compact layout](./records/2026-12-07-configurator-mobile.md) | Claude Opus 5.5 | develop | 1 + record |
| 2026-12-08 | [Internal deliveries: outputs instead of an email](./records/2026-12-08-internal-deliveries.md) | Claude Opus 5.5 | develop | 1 + record |
| 2026-12-08 | [Small follow-ups before a deploy: Home after sign-in, the database in the boot log](./records/2026-12-08-followups.md) | Claude Opus 5.5 | develop | 2 + record |
| 2026-12-11 | [Small improvements: shared configurators, tables that fit, locale numbers, viewer position, scales](./records/2026-12-11-small-improvements.md) | Claude Opus 5.5 | develop | 6 + record |
| 2026-12-11 | [Callouts, and one layout for all annotations on paper and in the viewer](./records/2026-12-11-callouts-annotation-layout.md) | Claude Opus 5.5 | develop | 1 + record |
| 2026-12-14 | [Docs, help, autoDim levels and the browser: a day of improvements](./records/2026-12-14-docs-help-browser.md) | Claude Opus 5.5 | develop, meshup | 13 + record |
| 2026-12-14 | [Syntax errors: the line to look at, and what is wrong](./records/2026-12-14-syntax-errors.md) | Claude Fable 5.2 | develop | 1 |
| 2026-12-19 | [Environment values for components, and design tables for pipelines](./records/2026-12-19-env-and-design-tables.md) | Claude Opus 5.5 | env | 1 + record |
| 2026-12-18 | [Three fixes: one run at a time in the worker, a clearer Save button, no mail from tests](./records/2026-12-18-worker-save-button-mail.md) | Claude Opus 5.5 | develop | 1 |
| 2026-12-21 | [Data tool: the output language, and a table as HTML or Excel](./records/2026-12-21-data-tool-output.md) | Claude Opus 5.5 | develop | 1 |
| 2026-12-21 | [Search param: the suggestions over the page](./records/2026-12-21-search-param-popup.md) | Claude Opus 5.5 | develop | 1 |
| 2026-12-22 | [Callout leaders keep off the labels in the viewer](./records/2026-12-22-callout-leaders.md) | Claude Opus 5.6 | develop | 1 |
| 2026-12-23 | [Component data without a run, anchors and place(), helper shapes](./records/2026-12-23-component-data.md) | Claude Opus 5.6 | component-data (+ meshup) | 4 (1 in meshup) |
| 2026-12-23 | [The designs on both kernels: drawings, booleans and test runs](./records/2026-12-23-designs-kernel-fixes.md) | Claude Opus 5.6 | develop (+ meshup develop) | 4 (2 in meshup) |
| 2026-12-23 | [Hardware on both kernels: screw threads, names, scale per axis and drawings](./records/2026-12-23-hardware-brep-parity.md) | Claude Opus 5.6 | develop (+ meshup develop) | 2 (1 in meshup) |
| 2026-12-24 | [The hardware library complete, and kernel memory between runs](./records/2026-12-24-hardware-library.md) | Claude Opus 5.6 | develop | 3 |
| 2026-12-24 | [Hardware review: curve primitives instead of trigonometry](./records/2026-12-24-curve-primitives.md) | Claude Fable 5.2 | develop (+ meshup develop) | 2 (1 in meshup) |
| 2026-12-25 | [Hardware review: anchor checks, export flags and dimensions of views](./records/2026-12-25-export-flags-view-dims.md) | Claude Opus 5.6 | develop (+ meshup develop) | 4 (1 in meshup) |
| 2026-12-30 | [Commits of the hardware review, and every prompt in English](./records/2026-12-30-records-in-english.md) | Claude Opus 5.5 | develop | 1 |
| 2026-12-30 | [Community: ready for the first deployment](./records/2026-12-30-community-release.md) | Claude Opus 5.6 | develop | 3 |
| 2026-12-29 | [Topology: how a shape hangs together](./records/2026-12-29-topology.md) | Claude Opus 5.6, Claude Fable 5.2 | develop (+ meshup develop) | 13 (3 in meshup) |
| 2026-12-30 | [A clear button in the search boxes](./records/2026-12-30-search-clear.md) | Claude Opus 5.6 | develop | 1 |
| 2026-12-30 | [Viewer: three.js 0.188, light, shadows and ambient occlusion](./records/2026-12-30-viewer-ao.md) | Claude Opus 5.6 | develop | 1 |
| 2026-12-31 | [Thumbnails and social cards as a two colour print](./records/2026-12-31-model-drawings.md) | Claude Opus 5.6 | develop | 1 |
| 2026-12-31 | [Cuts along a slanted plane of a solid (mesh kernel)](./records/2026-12-31-flush-cuts.md) | Claude Opus 5.6 | develop (+ meshup develop) | 2 (1 in meshup) |
| 2026-12-31 | [Holes in booleans, splits and offsets of flat faces (both kernels)](./records/2026-12-31-flat-face-holes.md) | Claude Opus 5.6 | develop (+ meshup develop) | 4 (2 in meshup) |
