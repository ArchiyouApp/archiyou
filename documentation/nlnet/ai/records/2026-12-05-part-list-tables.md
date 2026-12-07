# Part lists with lettered parts, and table styles in documents

| | |
|---|---|
| Dates | 2026-12-05 → 2026-12-06 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; explored with a prototype, the design agreed in the conversation, no plan mode |
| Human | Mark van der Net: asked for a more sophisticated document style with part lists and circled labels, chose the timberwall plan as the example, reviewed the prototype renders, moved the part list into the model (make.parts().list()), asked for the table settings (title, caption, borders) |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
```
2026-12-05 21:26 +0100  We always had quite technical style of outputs in docs module by default. Tables are pretty ugly and simple. I wonder if we can take a jump in sophistication. Especially for things like partlists. We could have nice circular labels on parts, and have those too in the table.
                        Can you explore some ways to do this. Take the document of timberwall component as example. First output it as is, then add a automatic part list and labeling on top. Come up with a simple but sophisticated style and show it too me
2026-12-05 21:40 +0100  Propose the docs.table() api.
                        Or is it docs.partlist() ?
2026-12-05 21:48 +0100  (translated from Dutch) Well, it may be better to do the parts and labels in the model: make.partlist(wall) => generates labels and a parts table.
                        Then docs.table('parts'). Simpler?
2026-12-05 21:54 +0100  (translated from Dutch) make.parts() returns a product manager right? Why not make.parts().list() ?
2026-12-05 21:59 +0100  Ok. docs.table() need to get more styling options. Maybe a title (on top), caption (below), you get those border settings too: horizontal: t/f, vertical: t/f, borderColor, borderColorH/V. Can you propose a table() settings interface?
2026-12-05 22:05 +0100  Yes build it
2026-12-05 23:25 +0100  Continu
2026-12-05 23:51 +0100  I noted that the bottom and top plates to the right are not the full width of the wall, what happene there?
2026-12-06 00:06 +0100  Is the db tunnel open: save this new timberwall to db
2026-12-06 00:11 +0100  Couple of tweaks? The distance between the dimension line 'levels'. Why is that so big? Any solutions?
2026-12-06 00:15 +0100  Ok try 2
2026-12-06 00:37 +0100  Ok give me some solution to that
2026-12-06 11:01 +0100  Ok
```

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
- Asked for the timberwall document as it was first, then with a part list and labels on top; reviewed the prototype renders.
- Moved the part list and its labels into the model: `make.parts().list()` (in place of a `make.partlist()`), shown with `docs.table('<name>')`.
- Asked for table settings (title, caption, horizontal and vertical lines and their colours) and approved the interface ("Yes build it").
- Spotted that the plates on the right did not reach the end of the wall (fixed in make.wall()).
- Had the new timberwall saved to the production database (no commit).
- Found the rows of dimension lines too far apart and chose rows on paper, 7 mm apart ("Ok try 2").
- Found the values of short dimensions on top of each other and chose to lay them out per row ("Ok").
- Asked for all commit content in English.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| be20917 | Part lists with lettered parts on drawings; table styles in documents | 2026-12-05 22:05 "Yes build it" |
| ea8d394 | make.wall(): the last stud on the grid ends flush with the wall | 2026-12-05 23:51 |
| d732ecd | Document views put dimension lines in rows on paper, 7 mm apart | 2026-12-06 00:15 "Ok try 2" |
| 022e918 | Short dimension values in a row keep apart: past its end or along it | 2026-12-06 00:37, 11:01 "Ok" |
| (this commit) | AI records: records loader, part lists and tables, table formulas | 2026-12-06 20:02 |
