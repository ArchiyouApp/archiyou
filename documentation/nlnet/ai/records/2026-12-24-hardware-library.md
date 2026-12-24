# The hardware library complete, and kernel memory between runs

| | |
|---|---|
| Dates | 2026-12-23 → 2026-12-24 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent; the plan for the library is kept outside the repository |
| Human | Mark van der Net: wrote the prompts, set the list and the rules for the scripts, asked for the memory problem to be looked into before the commit |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

Follows [the hardware on both kernels](./2026-12-23-hardware-brep-parity.md), where the list and the rules for the
scripts come from (its prompts are in that record). The anchors are from
[component data](./2026-12-23-component-data.md); the rename of `anchor()` to `$anchor()` in these scripts was done in that work.

## Prompts (verbatim, local time)

```
2026-12-23 21:08 +0100  ok the new components structure was merged into develop. It has the anchors that we want to implement in the hardware component scripts. Please revisit the hardware script and implement anchors. Then expand the work to complete the entire list of hardware component for all categories. Again repeating the process as with the first. When done present me with a markdown table with two isometries for both sides, the duration per kernel, parity check, number of lines (and some other stats you might find useful).
2026-12-23 22:58 +0100  continue
2026-12-24 00:41 +0100  I want to review the scripts before commiting. Please dive into the brep memory leak first please
2026-12-24 09:10 +0100  anchor is commited by other session. please commit your work here.
```

## What changed

Scripts, `packages/core/tests/hardware`:
- The first twelve have anchors: `entry` for what goes into the material, `seat` for what is put on a face, and
  the holes. The hole is a helper shape that comes with the model instead of a pipeline.
- 43 new ones, 55 in all: screws, nails and anchors, connectors for timber, furniture hardware, sheets and tiles for
  roofs. Generic components, EU and US, three levels of detail, at most 10 presets, a document 'spec'.

Runner:
- `execute()` gives the event loop three turns before every run but the first. The kernels free their shapes in
  callbacks of the garbage collector, and those wait for such a turn. Runs that follow each other with only `await`
  in between never gave one, so memory grew with every run and the garbage collector ran time and again for nothing.
- 15 different screws with full thread on brep: from 56.7 to 24.8 seconds, kernel memory from 979 to 326 MB.

Tests:
- `runner.memory.test.ts`: the event loop gets its turn, and the shapes of earlier runs are freed. Fails without the fix.
- `hardware.scan.test.ts`: every preset is placed on a block on both kernels: the default anchor is on the face, the
  others are on the model, the hole cuts.

## Review and decisions by the human

- Set the list, the rules for the scripts and what to report on them.
- Kept the scripts out of the commits until they could be reviewed, and had the memory looked into first.
- Reviewed the scripts, and asked for the commits after the report on the memory; chose to put the scripts under the disclosure too.

## Known and left open

- Within one run nothing is freed: a large model on brep can still take a lot of memory.
- Sizes without a source are marked "chosen" in the scripts and need a check against product data.
- `hardware.scan.txt` still holds the times of the first twelve scripts, from before the anchors.
- A mesh `sweep()` gets thin at sharp corners, and a brep boolean with a thread can fail at an exact length; the
  scripts work around both.

## Commits

| Subject |
|---|
| Kernel memory is freed between runs that follow each other |
| Hardware components: all 55, with anchors |
