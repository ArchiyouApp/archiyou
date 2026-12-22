# Search param: the suggestions over the page

| | |
|---|---|
| Dates | 2026-12-21 → 2026-12-22 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, no separate plan |
| Human | Mark van der Net: wrote the prompts, reported the fault, decides on the commit |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-21 15:42  please fix the suggestions in the search box param. They fall behind other param entries and have weird overflow/scrollbar
2026-12-22 13:57  i still see wrong overlayed suggestions in search param box in current deployment
```

## What changed

`packages/ui/src/params/param-item-search.ts`: the suggestions are in a `wa-popup` anchored to the box, over the
page, instead of in the flow of the param list, where its scroll area cut them off. As wide as the box, below it or
above it when there is no room, at most as high as the screen allows; the active suggestion scrolls into view.

Written on 2026-12-21 with Claude Opus 5.5; checked next to the old version in a browser, in a scrolling list, and
committed on 2026-12-22 with Claude Opus 5.6.

## Commits

One commit, with this record in it.
