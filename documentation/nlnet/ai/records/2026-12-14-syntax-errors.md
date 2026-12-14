# Syntax errors: the line to look at, and what is wrong

| | |
|---|---|
| Dates | 2026-12-14 → 2026-12-14 |
| Model | Claude Fable 5.2 (claude-fable-5-2), Claude Code agent |
| Tool | Claude Code as agent, no plan mode |
| Human | Mark van der Net: hit a syntax error in ur_roof that the editor could not place, asked for it; the work was committed from another session (6becd999) at his request |
| Branch | develop |
| Session transcript | kept locally (session 7bf88073; committed from 6becd999); the prompt is reproduced below |

A syntax error in a script came back without a place: the script is compiled inside a wrapper
function, so there is no stack to read a line from, and a '(' left open is reported as an
"Unexpected token '}'" of the wrapper. The script is now parsed again with acorn
(execution/syntaxError.ts, findSyntaxError()): the error gets the line to look at (which can be
before the line where the parser gave up), and the tokens before it say what is still open and
what the line before ended with. CodeParser throws that error; the Runner reports its line and
message (lineEnd for an error that starts on an earlier line).

## Prompts (local time)

The prompt came with the whole ur_roof script pasted under it; that is left out here.

```
2026-12-14 17:01 +0100  In this script there is this . which casues the error: 
                        (the ur_roof script, pasted)
```

The session's other prompt (17:18, a parts table on the ur_roof spec page in the database) is
script work, without a record.

## Review and decisions by the human

- Committed as it was left by its session, after its tests (syntaxError.test.ts,
  runner.syntaxerror.test.ts) and the runner tests passed.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| (this commit) | Syntax errors: the line to look at, and what is wrong | 17:01 |
