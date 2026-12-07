# House sketch, roof, component lookup, account spaces, offer phases

| | |
|---|---|
| Dates | 2026-12-07 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, driven by the prompts below; no plan mode |
| Human | Mark van der Net: reported the missing shed roof, asked to merge the production model of ur_house_sketch (foldoutView, mid-floors) into the repo copy, reported the component error in the editor and asked for a space per account in the browser (and that clearing another account's scripts is dangerous), asked for the labour per phase in the offer and for a switch for it, reported the roof build-up cut parallel to the z-axis; tested in the editor between the steps |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

No plan was written for this unit: each prompt asked for one fix or change, proposed and
answered in the conversation.

- ur_house_sketch: the shed roof's line was made with `.tmp()`, which carries over to the roof made
  from it; `.hide()` as in production. Then the repo copy (an old model base with the parts offer)
  merged with the production model: foldoutView spec sheet, even windows, NUM_FLOORS by
  STOREY_HEIGHT_MIN, DEPTH up to 12 m; upper floors fitted under the roof, so a shed has its floor
  on the high side; the offer prices the upper floors by their area as built.
- Runner: a bare `$component('name')` resolved to the first linked script of that name, which could
  be another account's stale copy in the browser; the run's own author's script comes first.
- Editor: one script collection per account in localStorage (`@handle`, `anonymous`), switched on a
  change of account; the legacy collection split once; nothing deleted.
- Server: closes the HTTP server and the PGlite database on SIGINT/SIGTERM (an unclosed PGlite
  could not be recovered on 2026-12-07; the local copy was rebuilt from the shared database).
- `offer({ phases: true })`: the labour per phase (onsite, preparation, assembly, installation,
  finishing), at the pricing's rate; without it the live `labor = hours * rate` column.
- ur_roof: the outer boarding, waterproofing and tile lats made between plumb lines; now offset
  along the slope's normal, so their ends are square to the roof line.

## Review and decisions by the human
- Keep the merged ur_house_sketch's mid-floors (they were missing on a shed).
- A space per account instead of clearing: "clearing is dangerous".
- Labour per phase in euros at a fixed rate (chosen over hidden hours columns or 14 columns), then
  as an option `offer({ phases })`, off by default.
- Commits split per topic; another session's uncommitted work in the same files left out.

## Commits
The two script commits (ur_house_sketch, ur_roof) are plain commits without the disclosure, at the
human's request ("no ai disclosure"), like the earlier work on the products and scripts.

| Commit | Subject | Prompt it answers |
|---|---|---|
