# Part lists with lettered parts, and table styles in documents

| | |
|---|---|
| Dates | 2026-12-05 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; explored with a prototype, the design agreed in the conversation, no plan mode |
| Human | Mark van der Net: asked for a more sophisticated document style with part lists and circled labels, chose the timberwall plan as the example, reviewed the prototype renders, moved the part list into the model (make.parts().list()), asked for the table settings (title, caption, borders) |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, agreed by the human in the conversation)

Explored first with a prototype (docs.partlist(), a 'clean' table style, filled circle labels),
rendered on the timberwall plan document (as it is, and with a part list and labels). The human
then moved the part list into the model and asked for a table settings interface. Agreed design:

### make.parts(...).list(options)
- A view of the PartManager like parts(), products(), prices(): a table '<name> list'.
- One row per distinct part: shapes with the same product and size merged, lettered A, B, C, ...
  (`numbers: true`: 1, 2, 3). Shapes without a product are listed too (without a product type);
  what was added with make.add() or make.fasten() as products (screws, tape) follows without a
  letter. Work (operations) is not listed.
- The letters go on the shapes as labels (a filled circle with the letter, on the part): one per
  part, spread over the model, or every instance (`each: true`); `labels: false` gives only the
  table. Calling list() again replaces its labels.
- The table carries its own look in its style: the letter column as badges, the product type
  under the part name, the quantity to the right, a caption ('7 parts, 16 pieces').

### Projections carry labels
- elevation(), iso() and isometry() already carry dimension lines over (Annotator.projectAnnotations,
  with toScreen()). They now carry the labels of the shapes they draw as well, at the projected
  anchor; `labels: false` in the projection options leaves them out. So a document's drawing shows
  the part letters without any document setting.

### Labels
- Label options `fill`, `color` and `stroke` for the paper rendering (a filled badge).

### Document tables: .table(name, options)
- `style`: 'clean' (default: rules between the rows, a quiet header in capitals, numbers to the
  right), 'grid' (every cell boxed, a grey header: the old look) or 'plain' (no lines).
- `title` (above) and `caption` (below), each text or { text, size, color, bold, align }.
- `columns`: a list (which and in what order) or per column { label, width, align, color, bold,
  unit, badge, under }.
- `header`: false, or { fill, color, uppercase, size, bold }; `footer`: false hides the totals.
- `font`: { size, color } (fontsize/fontcolor still work); `borders`: true/false/'horizontal'/
  'vertical'/'all' or { horizontal, vertical, outer, color, horizontalColor, verticalColor,
  width, outerWidth }; `rowHeight`, `padding`, `zebra`.
- A calc table's own style (Table.style(): its columns' align, bold, colour, badge, under; its
  title and caption) is read first; the document's options go over it.

## Review and decisions by the human
- The prototype's docs.partlist() is replaced: the part list belongs to the model (make.parts().list()).
- Borders grouped under `borders` (proposed; the human had named them flat).

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
