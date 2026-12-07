# House details: part lists, fasteners, wall materials, scans, scene tree

| | |
|---|---|
| Dates | 2026-12-07 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; each change asked for and agreed in the conversation, no plan mode |
| Human | Mark van der Net: tested ur_house_detailed_storeys, timberwall and ur_floor_foundation in the local editor under the test user, named what was wrong or too busy, and chose the layouts, the materials and which commits carry this disclosure |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, agreed by the human in the conversation)

The human tested the houses in the local editor and asked for each change; the agent proposed
how, the human agreed or adjusted:

1. **Fasteners optional.** `make.fasten(..., { show: false })` hides the screws and still counts
   them in `make.parts()`; timberwall gets `FASTENERS` (off by default).
2. **Part lists.**
   - A part (a name and product, in a group) in more than 4 sizes has its single pieces on one
     line, the sizes listed (`list({ collapse })`).
   - A document table goes compact (one line a row, a smaller badge, the product in a column of
     its own) when the list does not fit its room, up to the next container (the title block):
     `compact: true | false | 'auto'`.
   - Columns `small` and `wrap` (all sizes of a collapsed line, on as many lines as they need);
     texts cut off with '…' at their column; narrow columns keep their width.
   - ur_floor_foundation gets a part list.
3. **Scans skip comments.** The scans for `$component('…')` and `$records('…')` before a run read
   comments too (timberwall's comment made a run fetch a component that is not there).
4. **Wall materials.**
   - A standing panel gets level texture grain whatever its proportions (a gable wall's boards
     turned when the wall was taller than wide).
   - `shape.material(name, { color, texture })`: a material's own colour on one shape, its texture
     optional.
   - timberwall: no double top plate under a gable, ESB sheathing by default, a plain dark grey
     lining.
5. **Scene tree.** A part selected in the model scrolls the tree to its row.

## Review and decisions by the human
- Asked for each change after testing in the editor; chose option 2 (rows of all sizes) and the compact layout as an automatic switch with a flag.
- Rejected the grey wood fibre sheathing for ESB; asked for a plain dark grey lining.
- Chose which commits carry this disclosure: the code (1–5, 7); the timberwall script as a plain commit.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
