# Pipeline arguments

| | |
|---|---|
| Dates | 2026-12-16 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts, chose the form of the arguments |
| Branch | pipeline-args |
| Session transcript | kept locally; the prompts are reproduced below |

## Prompts (verbatim, local time)

The prompts of the session that led to this change. The rest of the session is about the struct module.

```
Rondom die belastingen tellen aspecten van hele huis mee. Zoals gewicht dak, en dus diepte van het huis. Kunnen we hier niet helder over zijn? Hoe dan?
Kunnen we niet iets doen met pipeline args?
Ik vind {  house } nog niet echt zelfdocumenterend, misschien alleen basis args accepteren? Wat denk jjj?
Ja bouw het in een eigen worktree
Ok volgende stap
```

## Plan (agent output, proposed in the conversation before implementation)

A calculation in a pipeline can need values that do not change the model: the structure of a timber
frame needs the height of the house and the weight of the roof. As script params they would show in
the Parameters panel and in configurators; as constants in the script nobody sees them.

- A pipeline declares them: `$pipeline('struct', fn).arg('HOUSE_HEIGHT', 'number', { default, units, label })`.
  Types `number`, `boolean`, `text` and `options`; no objects or lists, so every value has a name.
- The function reads them as `$HOUSE_HEIGHT`, like a param, only while the pipeline runs.
- Given by a component (`.pipeline('struct', { HOUSE_HEIGHT: 10000 })`), a request (`pipelineArgs`) or
  the CLI (`--arg struct.HOUSE_HEIGHT=10000`).
- Without a default an argument has to be given. A name the pipeline does not have is an error.
- `pipeline.args()` gives the values and whether each was given, so a report can say what is assumed.

## Review and decisions by the human

- Asked for pipeline arguments as the way to make the assumptions of a calculation visible.
- Rejected one `{ house }` object: only basic values, each with its own name.
- Asked for a worktree of its own.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
