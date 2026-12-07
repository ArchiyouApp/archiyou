# Local copy of an author's scripts (local:pull, dev:local)

| | |
|---|---|
| Dates | 2026-12-03 → 2026-12-07 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent: proposal in the conversation, built after approval |
| Human | Mark van der Net: wrote the prompts, reviewed the proposal and code, asked for every script of the author (not only shared ones) |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-03 13:35 +0100  i want to have a easier way to test locally, but with a local pglite copy that gets the latest scripts for a user (by default archiyou) - can you propose a way of work?
2026-12-03 13:50 +0100  no i need all scripts of archiyou user - not only the shared ones. to be clear. then build it.
2026-12-03 14:18 +0100  ok can you set up the test scripts (timberwall, ur_house_sketch) for testing the new make module (locally?)
2026-12-03 14:25 +0100  i get an error of the database migration for the local database when i do pnpm dev:local
```

## Plan (agent output, reviewed by the human before implementation)

### Goal
An easier way to test locally: a local PGlite copy that gets the latest scripts of a user
(default `archiyou`) from the shared database, and the editor, server, worker and CLI on it.

### `pnpm local:pull [author]` (apps/server `admin:pull`)
- Source: SERVER_DATABASE_URL of the root .env (the shared database through the tunnel); when
  the tunnel is down, it is opened for the pull with the server and user `pnpm db tunnel`
  saved (key authentication only). Target: `apps/server/data/pglite-local`, never a
  PostgreSQL server. Nothing is written to the source.
- Every script of the author (shared, published and private) with its whole history: a
  renamed script is still found by its old name through older rows, and versions are what
  `@author/name:1.2` and records point at. Scripts of other authors named as `@other/name`
  come along, recursively.
- The author's account with a local password (never the shared hash); records the author
  keeps or owns (skipped while the source has no records table).
- Pulling again adds and refreshes; local-only rows stay and are listed when they are newer
  than the shared latest; `--reset` drops them. A local row holding a shared version number
  gives way.
- Each script also as `<name>.json` (code, params, presets, as the CLI runs it) and
  `<name>.js` in `apps/server/data/local-scripts/<author>/`.

### `pnpm dev:local`
`pnpm dev` with SERVER_DATABASE_URL on the local copy; writes a pid file so a pull cannot
open the PGlite at the same time. turbo.json passes SERVER_DATABASE_URL through to the dev
task: turbo's strict env mode dropped it, and the server fell back to the shared database
(reported by the human as a migration error on `pnpm dev:local`).

### `pnpm local:save <file.js>...` (added on the second prompt)
Repo script files as the next version of the author's script of the same name in the local
copy (never the shared database): params from the code (editor-made ones dropped unless
`--keep-params`), presets, tags and description kept. Straight into the PGlite, or through
the API of the running `pnpm dev:local`. Used to put the repo's timberwall and
ur_house_sketch (the new make module) into the copy.

### Verification
Unit tests between two in-memory PGlites; a real pull; the server on the copy (sign in,
list scripts); the CLI on a pulled script.

## Review and decisions by the human

- Every script of the author, not only the shared ones (2026-12-03).
- Set up timberwall and ur_house_sketch for testing the new make module locally (2026-12-03).

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| bfc69ec | Local copy of an author's scripts: local:pull, local:save, dev:local | 13:50, 14:18, 14:25 (2026-12-03) |
