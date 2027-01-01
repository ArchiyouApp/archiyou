# Cuts along a slanted plane of a solid (mesh kernel)

| | |
|---|---|
| Dates | 2026-12-31 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, agreed to the order of the work |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
```
2026-12-31 18:14 +0000  Ok
```

## Plan (agent output, reviewed by the human before implementation)

The session that builds the joints module found that two cuts sharing one slanted plane lose most of a solid on the mesh kernel, without an error. The agent reproduced it and proposed to look for the cause in meshup and fix it there, with the reported script as a test. The human agreed.

## What was found and changed

- **Cause.** Rounding puts the side of the cutter and the plane of the solid some 1e-13 apart. What lies between them stayed behind as a sheet of no thickness: closed, and with the right volume, so nothing noticed. Once its faces were merged the mesh counted as open, the next boolean fell back to BSP, and that lost most of the solid.
- **Fix.** After every boolean, faces in one plane that look in opposite directions and overlap are taken away where they overlap (`sheets.rs`). It adds up the directed edges of both sides, so no edge appears that was not there; what does not come out exactly is left as it was.
- **Order.** Merged faces no longer come out in an order that depends on the build (`reconstruct.rs`). This changed the order of three equal parts in `kernel.parity.txt`, and nothing else.

## Checks

- Tests in Rust and TypeScript; the two that repeat the reported fault in Rust fail without the fix.
- The reported script on both kernels, at every whole angle from 25 to 65 degrees, and at 35 degrees with the cuts in six different orders.
- All 29 example scripts, 3,741 parts, on the old and the new mesh kernel: the same parts, boxes and volumes. One part has a face less, the back plate of `slidercabinet`, which had a fin of 9 × 9 mm without thickness.
- The time of the merge step stays the same (2.8 against 2.7 ms, median).

## Review and decisions by the human

- Agreed ("Ok") to fix the loads of the struct module first and then this fault. The struct part is not in these commits: it lives in the modules repository.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| b974496 (meshup) | Cuts along a slanted plane no longer lose the solid | 18:14 |
| d0cbca5 | meshup: cuts along a slanted plane no longer lose the solid | 18:14 |
