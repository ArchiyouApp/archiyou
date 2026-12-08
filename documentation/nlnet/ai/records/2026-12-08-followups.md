# Small follow-ups before a deploy: Home after sign-in, the database in the boot log

| | |
|---|---|
| Dates | 2026-12-08 → 2026-12-08 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; each change asked for in the conversation, no plan mode |
| Human | Mark van der Net: asked for each change, saw the boot log line, asked to commit and deploy them |
| Branch | develop |
| Session transcript | kept locally (three sessions); the prompts are reproduced in full below |

Two small changes made in two sessions on 2026-12-08 that were left uncommitted, committed by a
third session before the deploy of next.archiyou.com. The repo copies of ur_house_sketch and
ur_roof (brought to production 0.95 in session 1) went out in the same round as a plain commit,
without this disclosure, at the user's choice.

## Prompts (verbatim, local time)

Session 1 (database line):

```
2026-12-08 10:55 +0100  how is chosen between databases if i start pnpm dev? I have tunnel open, but still pglite is the database backend
2026-12-08 11:00 +0100  i started the server, i see: "[dev-local] database: pglite:///mnt/data/dev/archiyou/archiyou/apps/server/data/pglite-local" --- but no other message, i think this should be very clear with icon: database pg/pglite at [addr] or something like that
```

Session 2 (Home after sign-in):

```
2026-12-08 15:33 +0100  when you just logged in you go directly into the editor, maybe its better to go to the browser?
```

Session 3 (commit and deploy):

```
2026-12-08 15:47 +0100  i want to deploy on dev server. What work is still open?
2026-12-08 15:50 +0100  do 1. also run 5.
```

("1" = commit the uncommitted work so it goes out with the deploy; "5" = build core so the
server's worker runs the current core.)

## What changed

- **Home after sign-in.** `HOME_AFTER_SIGN_IN = '/browser'` in the editor's auth service. The
  login, OAuth callback, password reset and email confirmation go there instead of the empty
  editor; `?next=` still wins when it is a path on this origin. The test follows.
- **The database in the boot log.** `databaseSummary()` in `apps/server/src/db/client.ts`: one
  line, first thing at boot and again next to the listen line, naming PGlite or PostgreSQL, where
  it lives and whether it is the shared server through the ssh tunnel (port 15432, production
  data). No credentials. `pnpm dev:local` says the same in its own words.

## Review and decisions by the human

- Asked for the database line after seeing only the dev-local line at boot, with an icon.
- Asked for Home after sign-in instead of the editor.
- Asked to commit this work and deploy it to next.archiyou.com; chose a plain commit for the
  house sketch's repo copies.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| c7dae6c | Editor: Home after signing in | 15:33 (go to the browser after logging in) |
| e06c56d | Server: the boot log names the database | 11:00 (database pg/pglite at [addr], with an icon) |
