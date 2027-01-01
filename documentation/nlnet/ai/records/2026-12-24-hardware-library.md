# The hardware library complete, and kernel memory between runs

| | |
|---|---|
| Dates | 2026-12-23 → 2026-12-24, undermount slide reworked 2026-12-30 |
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
2026-12-30 13:59 +0100  the undermount slide needs work. Gather some real product images. Like: https://www.proquin.fr/media/catalog/product/cache/6749f0136e53fe3c1c925c2a0179c18d/s/o/softclose-ladegeleiders-400mm_4.jpg - add screw holes and both sides etc.
2026-12-30 14:28 +0100  Can add that new version to the next database, update the cabinet example too. Keep the ai disclosure record the same as all work arounding the hardware scripts, but add it to it.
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

The undermount slide reworked (2026-12-30), `undermount_slide.js`:
- A pair by default, or the left or the right one, with the inside width of the cabinet as a parameter.
- All screw holes of the rail per length, from the detail `medium` on. The positions in the EU table and the anchors
  of the holes changed with it. Source of the holes and of the section: data sheets of a maker (Blum 560H for the EU,
  563H for the US); the script stays generic.
- The three channels have their lips, and round bends at the detail `high`. The fittings at the front and the hook at
  the back follow the product photo of the prompt; their sizes are estimated from it.
- A helper `hole` with the bores the drawer needs, so the scan test lists it with the holes that are not for the
  block it is placed on.
- Checked over the whole parameter space on both kernels (10 tests each), and with a drawer built on the pair: no
  overlaps on the brep kernel.
- Saved to the database of next as a new working version, with the example `hardware_cabinet` changed to use the pair
  and to drill the drawer with its `hole`. The example has no copy in the repository.

## Review and decisions by the human

- Set the list, the rules for the scripts and what to report on them.
- Kept the scripts out of the commits until they could be reviewed, and had the memory looked into first.
- Reviewed the scripts, and asked for the commits after the report on the memory; chose to put the scripts under the disclosure too.
- 2026-12-30: found the undermount slide lacking, gave a product photo to work from, and asked for the screw holes and both sides.

## Known and left open

- Within one run nothing is freed: a large model on brep can still take a lot of memory.
- Sizes without a source are marked "chosen" in the scripts and need a check against product data.
- `hardware.scan.txt` still holds the times of the first twelve scripts, from before the anchors.
- The front fittings of the undermount slide have no data sheet behind them; that its lever locks into the side of the
  drawer is read from the photo.
- The overlap check on the mesh kernel reports overlaps in the undermount slide that come and go between equal runs;
  on brep there are none.
- A mesh `sweep()` gets thin at sharp corners, and a brep boolean with a thread can fail at an exact length; the
  scripts work around both.

## Commits

| Subject |
|---|
| Kernel memory is freed between runs that follow each other |
| Hardware components: all 55, with anchors |
| Undermount slide: a pair, all screw holes, fittings from product photos |
