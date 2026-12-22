# Three fixes: one run at a time in the worker, a clearer Save button, no mail from tests

| | |
|---|---|
| Dates | 2026-12-18 → 2026-12-22 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, no separate plan |
| Human | Mark van der Net: wrote the prompts, reported the faults, decides on the commit |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced below |

Written on 2026-12-18 in two sessions, committed on 2026-12-22.

## Prompts (verbatim, UTC)

```
2026-12-18 15:09  I see. You have to press Save. Because its a bit vague I did not notice. Can you make it alert color?
2026-12-18 15:14  please do these things for me
2026-12-18 15:23  I got a message from mailgun saying that i send too many emails. Can you check why that is the case?
2026-12-18 15:31  ok go ahead
```

## What changed

- `apps/server/src/execution/ExecutionWorker.ts`: the worker's Runner is used by one run at a time. The health
  check, every minute, started a run of its own while a job was busy and reset that job's scope; a document then
  failed on a view that "resolved to undefined". The check is skipped while a job runs, and a job waits for a check
  that has started. Tests in `apps/server/tests/unit/execution.worker.test.ts`. Found while working on the second prompt.
- `packages/ui/src/editor/file-info.ts`: the Save button of the file menu in the alert colour.
- `apps/server/vitest.config.ts`: tests run without a Mailgun key, so they send no real mail.

## Commits

One commit, with this record in it.
