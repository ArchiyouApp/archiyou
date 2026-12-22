# Data tool: the output language, and a table as HTML or Excel

| | |
|---|---|
| Dates | 2026-12-21 → 2026-12-22 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, no separate plan |
| Human | Mark van der Net: wrote the prompt, decides on the commit |
| Branch | develop |
| Session transcript | kept locally; the prompt is reproduced below |

## Prompts (verbatim, UTC)

```
2026-12-21 13:07  I want to add some options in the data toolbar just like in the docs. I want to add the same language switch and output (=> html, excel) - make the option field smaller and align that the row numer to the left for more space.
```

## What changed

- `packages/ui/src/editor/tools/output-locale-picker.ts` (new): the language picker of the Documents tool as a
  component of its own, used by the Documents and the Data tool.
- `packages/ui/src/editor/tools/data-tool.ts`: an output menu, HTML in a new tab or an Excel workbook as a download,
  each made by a run of its own; a smaller table picker.

## Commits

One commit, with this record in it.
