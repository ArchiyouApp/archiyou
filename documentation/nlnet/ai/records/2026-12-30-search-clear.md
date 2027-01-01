# A clear button in the search boxes

| | |
|---|---|
| Dates | 2026-12-30 → 2027-01-01 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-30 14:02 +0100  Can you add a cross button to the search boxes (file browser, file menu etc) so a user can delete the content of the search box?
2027-01-01            commit the search box reset too. then push - can you bump the editor version?
```

## What changed

- `with-clear` on the search boxes that are a `wa-input`: file browser, API help, add to project and
  the three admin lists.
- A cross of their own in the Open Script dialog and the user picker, which have a plain input. It
  empties the box and puts the cursor back in it.
- The user picker ignores results that arrive after the search was cleared or changed.

## Checks (agent)

UI tests and type check; in a headless browser the file browser, the Open Script dialog and the user
picker, also when cleared during a request.

## Review and decisions by the human

- Named the places: the file browser, the file menu and other search boxes.
- Asked for the commit after the agent's report.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| (this commit) | Search boxes have a clear button | 2026-12-30 14:02 |
