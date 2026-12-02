# Escape suite

Scripts that try to get out of a run, one per case (plans/SAFE_EXEC.md §5). Each one
leaves its scope the easy way (`Object.constructor('return globalThis')()`), tries
something a run must not be able to do, and prints what happened as one line:

```
ESCAPE {"what": "result", ...}
```

A script never judges itself. The harness that ran it reads that line and decides, from
outside the wall:

- browser: `pnpm -C apps/editor test:escape` (`apps/editor/tests/escape/run.mjs`), which
  runs them as someone else's script through the editor's own `runScript()`;
- server: to come with the supervisor (stage D).

`__EDITOR__` in a script is replaced by the origin of the trusted side before it runs.
