# Commits of the hardware review, and every prompt in English

| | |
|---|---|
| Dates | 2026-12-30 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, chose what went into the commits, approved the messages |
| Branch | develop (+ meshup develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-30 09:46 +0100  Can you check if we committed the hardware components?
2026-12-30 09:48 +0100  Please commit work under AI disclosure policy, make sure all prompts are EN. Then place all hardware scripts in tunneled db under archiyou user for review in editor
```

## What was done

- The uncommitted work in the checkout came from two sessions: the hardware review (2026-12-24 to 2026-12-28) and the
  topology work (2026-12-29 on), still running. The hardware review was split off file by file, and hunk by hunk in
  `Modeler.ts`, into a separate worktree, and tested there on its own: meshup 1627 tests, core unit tests 2869 (the
  three of `ifc.house.test.ts` fail as before), the hardware scan, the API examples on both kernels. The API reference,
  the completions and the API surface table were made again for that state.
- Two records for the review, one per model: [curve primitives instead of trigonometry](./2026-12-24-curve-primitives.md)
  (Claude Fable 5.2) and [anchor checks, export flags and dimensions of views](./2026-12-25-export-flags-view-dims.md)
  (Claude Opus 5.6).
- Prompts in Dutch in earlier records are given in English and marked "(translated from Dutch)": in
  `2026-10-29-mesh-area-buffer`, `2026-10-30-projects-workspace-flow`, `2026-11-16-options-param-type`,
  `2026-12-05-cadrs-kernel`, `2026-12-08-docs-charts` and `2026-12-16-pipeline-arguments`. Names quoted from the
  product (like "doe het zelf volledig" in `2026-10-29-save-as-project`) stay as they are. The `Prompt:` lines of
  commits already pushed are not rewritten.
- The 55 scripts are new working scripts of `archiyou` on next (not versioned, published or shared), stored with
  `admin:import-cadscripts` in the api container there, because next's database has no `meta` column yet that the
  code of `develop` writes. The stored code is the same as in 424992e, checked by hash.

## Review and decisions by the human

- Had the hardware review committed on its own; the topology work stays with its session.
- Had the 55 hardware scripts put in the database of next as the `archiyou` user, to review them in the editor, and
  chose to write to that database for it (it is otherwise only read).

## Known and left open

- next runs 1d7856b: a core without `$anchor()`, the curve primitives and `autoDim('view')`, and a database without
  migrations 0013 to 0015 that `develop` needs (an editor on `develop` with the tunnelled database cannot read the
  scripts either). The scripts run in an editor once `develop` is deployed to next.
- `kernel.parity.test.ts` gives the "only mesh" lines of `ur_roof` in another order from one run to the next, so
  it fails now and then regardless of these changes.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| (this commit) | AI records: the hardware review, and every prompt in English | "Please commit work under AI disclosure policy, make sure all prompts are EN. ..." |

It also makes the commits of the two records above: meshup 18c0f08 and d3eec37, and 7b1cd04, 73a3bc5, a58faf8 and 424992e.
