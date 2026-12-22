# Callout leaders keep off the labels in the viewer

| | |
|---|---|
| Dates | 2026-12-22 → 2026-12-22 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent, no separate plan |
| Human | Mark van der Net: wrote the prompts, decides on the commit |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

A small follow-up to the callouts of `2026-12-21-energy-reports.md`.

## Prompts (verbatim, local time)

```
2026-12-22 12:44  in ur_house_sketch_energy with a lot of call outs the lines of the callouts overlap with the simple labels. Please fix
2026-12-22 13:31  commit the energy/script work without ai disclosure. the viewer with
```

## What changed

- `packages/core/src/annotator/layout/callouts.ts`: a callout whose leader runs through a label or another
  callout's text, crosses another leader, or whose text lies on another, swings around its anchor to a place
  where it does not; where nothing is clear it takes the least bad place. The place is remembered from frame to
  frame, so a text does not go to and fro while the model turns.
- `packages/ui/src/viewer/model-viewer.ts`: labels are drawn over the callouts, so a leader that cannot avoid a
  label goes behind it.
- Tests in `packages/core/tests/unit/annotator/callouts.test.ts`.

## Commits

One commit, with this record in it.
