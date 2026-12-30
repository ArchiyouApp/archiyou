# Charts in documents: line, bar, scatter and pie

| | |
|---|---|
| Dates | 2026-12-08 → 2026-12-09 |
| Model | Opus 5.5 |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, reviewed plan and code, took the design decisions |
| Branch | docs-charts (worktree) → develop (fast-forward) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, UTC)

The human's messages about the chart work, from the plan on, and the core commits it led to. Left
out: messages about other work in the same session (outside this repository) and about filling in
this record, the automatic summary the tool writes when a long conversation is compacted, and the
tool's notes on images it showed. Answers to the agent's questions are under Review and decisions.

```
2026-12-08 20:10 +0000  Ok, make a plan for the implementation of charts in archiyou docs - line, pie, bar and scatter as types I think? Keep this very simple and light (translated from Dutch)
2026-12-08 20:16 +0000  Because its the core archiyou ill switch to english. Ai disclosure publishes the prompts. Please use english from now on. For your questions: yes able to work with tables directly. Work in core but on worktree first.
2026-12-08 21:32 +0000  Show me a screenshot of the types of charts
2026-12-08 21:34 +0000  How much loc is chart?
2026-12-08 21:35 +0000  Ok continue
2026-12-09 08:50 +0000  Can you continue?
2026-12-09 10:15 +0000  Yes
2026-12-09 10:17 +0000  Can you move 6 up. I want to see a basic report from the energy module through archiyou. Work with that small house
2026-12-09 11:27 +0000  Yes
2026-12-09 16:05 +0000  Ok continu
```

## Plan (agent output, reviewed by the human before implementation)

### Starting point

One new container `Chart`, next to `Graphic` and `Table`. It draws itself as SVG in millimetres,
like `Graphic`, so PDF export and the app work with it. No library and no interaction: drawing only.
The first user is the energy module, whose report outputs (`modules/archiyou-modules/energy/advice/outputs.ts`)
already produce charts in this form; its current drawing code (`rapportage/grafiek.ts`) is the basis.

### API: one method, four types

```js
doc.chart({ type: 'line', x: [...], series: [{ name: 'indoor', values: [...] }], unit: '°C' }, { width: '100%', height: 80 })
doc.chart({ type: 'bar', categories: ['A', 'B'], series: [{ name: 'heating', values: [604, 130] }], unit: 'kWh' })
doc.chart({ type: 'scatter', points: [{ x: 130, y: 0, name: 'design 1' }], xUnit: 'kWh', yUnit: 'h', threshold: { y: 50 } })
doc.chart({ type: 'pie', slices: [{ name: 'walls', value: 801 }, { name: 'roof', value: 356 }] })
```

- English and data-first: the same form the energy module's outputs already have.
- Options with the most effect: `dashed` and `bold` per line series; `stacked` and `horizontal` bars
  (horizontal with negative values gives a balance chart); a threshold line on a scatter.
- Fixed: colours in a fixed order (own colours optional), a legend by itself from two series on,
  wrapping to the width; nice axis ticks; the documents' font (Outfit); numbers in the document's
  language.
- From a Calc table, like `doc.table()`: `doc.chart('table name', { type: 'line', x: 'month', y: ['heating'] })`.

### Steps

1. `Chart.ts` with line and bar: the drawing of `grafiek.ts` moved to `packages/core/src/docs/chart/`,
   in English (axes, ticks, legend, lines, bars); `ContainerType` `'chart'`, `Document.chart()`, `toData()`.
2. Scatter and horizontal bars.
3. Pie: segments, percentages on the large ones; for parts of a whole, at most about five parts
   (more are joined as "other").
4. Calc tables as input.
5. Tests per type on the SVG (lines, bars, points, segments, legend), and one PDF export.
6. The energy module draws with `doc.chart()`; `grafiek.ts` goes.

### Not now

Hover and interaction, animation, two y axes, a dark theme, area charts.

### Changes during the work

- Steps 1 to 5 were done together in one commit: the drawing code already existed for all four
  types, so splitting it gave no smaller review.
- The pie shows each part's share in a legend beside it, not on the slices. Text stays in text
  colours and never sits on a coloured slice.
- Text is measured with the widths of Outfit's characters (taken from the font the PDF embeds),
  not a guessed factor, so legends space evenly. A point's label moves off the threshold line.
- `width` and `height` can also be given as options, besides `.width()` and `.height()`.
- A chart's words (series, categories, slices, labels, units, title, caption) go through the run's
  translator like a table's text cells, and its numbers follow the user's locale.
- The generated API help and completions get only the `chart` entries. Running the generators in
  this worktree also picks up unrelated drift (the `material` options, `Make.translator`) and
  misses the meshup classes, so the generated files were not committed as they were.
- Step 6 was moved up at the human's request: a report made with the charts through Archiyou. For
  that, core got two more changes:
  - `archiyou run --docs` writes each document the script makes as `<name>.pdf` (the runner's
    `default/docs/*/pdf` output, which the CLI did not ask for);
  - a page's orientation now turns its size: `pageOrientation('portrait')` and `orientation()` were
    kept as data only, and every page was drawn and exported landscape.

### Decisions by the human before the work

- Charts read Calc tables directly.
- Work in core, on a worktree first (branch `docs-charts`).

## Review and decisions by the human

- Asked for a plan first, "heel simpel en licht"; chose the four types (line, pie, bar, scatter).
- Decided that charts read Calc tables directly, and that the work is done in core on a worktree first.
- Switched the session to English because the prompts are published.
- Looked at a gallery of the four types, and at the line count of the code, before the first commit.
- Chose the summary lines of both commits; filled in the record's Model row himself.
- Moved step 6 up: wanted to see a report made with the charts through Archiyou, and looked at its
  pages before the second commit.
- Said to continue ("Ok continu") after the agent listed the merge into develop as the next step;
  the agent merged on that (a fast-forward).

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 47c09db | Docs: charts (line, bar, scatter, pie) from a spec or a Calc table | "Because its the core archiyou ill switch to english. …" (plan steps 1-5) |
| 78ab72e | Docs: PDF from the CLI (run --docs) and portrait pages | "Can you move 6 up. I want to see a basic report from the energy module through archiyou. Work with that small house" |

