# Editor: a save conflict that neither button could end

| | |
|---|---|
| Dates | 2026-12-07 → 2026-12-07 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; found while testing the geometry param work (record 2026-12-07-geometry-param, branch geomparam), no plan mode |
| Human | Mark van der Net: reported the dialog that would not close, confirmed the fix, decided to commit it separately to develop |
| Branch | develop (the editor part made in the geomparam worktree and applied as a patch; the core part made on develop) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-07 16:11 +0100  I am trying at that port.(http://localhost:5175/editor/) that I'm getting in this weird loop about the OAuth version with a pop-up, and when I choose either of the buttons, so keep mine or get saved, the pop-up does not disappear and I am basically stuck. Can you replicate and fix?
2026-12-07 16:22 +0100  [Request interrupted by user]
2026-12-07 16:56 +0100  can you continue - i think the problem with the old version update modal is fixed.
2026-12-07 17:01 +0100  commit the dialog fix separately to develop
2026-12-07 17:10 +0100  Can you check about the dialog. When i open: (localhost link)/editor/geo_extrude_test i directly get the dialog? Why? If remains even after I say load the saved session
```

(The 17:05 prompt in between was about the geometry param's visuals: record 2026-12-07-geometry-param. Links are left out of records and commits.)

## What was wrong (agent analysis)

The "Newer version on the server" dialog closes only when `resolveConflict()` clears the
conflict, and both of its buttons first read the file under the signed-in account
(`GET /scripts/<user>/<fileId>`). For a copy in the browser whose row the server has, but not as
a file of this user, the create is refused (409, `ScriptStore.insertRow`: the row id exists)
and that read is a 404. `fetchLatest()` turned every error into `null`, so the dialog stayed
open saying "Could not reach the server", for either button.

Reproduced headless (Playwright against the worktree editor, as the local user test) with a
browser copy whose row id was taken.

Two more problems in the same path:

- Saves did not skip scripts of another author. The load-time pull already did; the other
  save paths did not.
- `resolveConflict('mine')` fell back to whatever script was open when the conflicted file
  was not in the collection. It could save an unrelated script.

## The fix

`apps/editor/src/services/scripts-sync.ts`:

- `fetchLatest()` tells a 404 (`'missing'`) from an unreachable server (`null`).
- `resolveConflict()` returns how it ended (`ConflictOutcome`). For a missing file, "Keep mine"
  saves the copy as a new script of the user (new ids, their name on it) and "Load the saved
  version" keeps it in this browser only, not sent again this session. Only an unreachable
  server leaves the conflict open.
- A script of another author is never saved under this account.
- The copy to resolve is the conflicted file's own, never an unrelated open script.

`apps/editor/src/pages/editor.ts` shows a notice per outcome. Tests 10 and 11 in
`apps/editor/tests/scripts-sync.test.ts`.

Develop meanwhile added a space of scripts per account in the browser (ec91db8), which removes
the most common way into this situation (another account's scripts left in the browser). The
dead end itself was still there.

## Second cause: a param type the server does not know (core)

After the fix the human still got the dialog on opening `/editor/geo_extrude_test` in the
geomparam worktree editor, and "Load the saved version" did not end it for good. Reproduced
headless: right after loading the saved version the editor saved again, because the loaded
version had no `SITE` param. The API server runs develop's core, which does not know the
`geometry` type of the worktree, and `Script._buildParams()` silently skipped every param it
could not read: every save lost `SITE`, every run in the worktree editor put it back (a change
to save), and two tabs on the script kept overtaking each other's saves.

The human chose the fix on develop: `packages/core/src/Script.ts` keeps a param of a type this
version does not know as it came (`_unknownParams`), writes it back in its place in
`toData()`, and leaves it out of `validate()`/`diagnoseData()` and of what the script itself
works with. A param of a known type that is broken is still dropped. This also prevents silent
data loss in production whenever an older server or editor handles a script of a newer one.
Tests in `packages/core/tests/unit/execution/Script.test.ts`. Checked on the running local
server: a save with `SITE` keeps it, and opening the script no longer saves by itself.

Human's prompt: "Can you check about the dialog. When i open: (...)/editor/geo_extrude_test i
directly get the dialog? Why? If remains even after I say load the saved session"; decision:
"Keep unknown params".

## Review and decisions by the human

- Confirmed on the worktree editor that the dialog problem was gone.
- Decided to commit the fix on its own to develop, apart from the geometry param work.
- Chose to fix the second cause on develop by keeping params of an unknown type (over running everything from the worktree, or only closing extra tabs).

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| d738d73 | Editor: a save conflict on a script not in your account can be ended | 16:11 |
| (next) | Params of an unknown type are kept, not dropped on save | 17:10 |
