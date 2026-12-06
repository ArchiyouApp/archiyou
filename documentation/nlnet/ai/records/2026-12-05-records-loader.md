# $records(): datasets read by path, a builder's prices as a pricing layer

| | |
|---|---|
| Dates | 2026-12-05 → 2026-12-06 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; the design was agreed in the conversation, no plan mode |
| Human | Mark van der Net: asked for the review of how builders publish their prices, rejected `.with()`, proposed the path form (`archiyou/builders/vera`), approved the design |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
```
2026-12-05 18:10 +0100  Lets review the way to have builders publish there prices from a configrator. What is it now?
2026-12-05 20:02 +0100  I dont like .with() its too custom, especially when it also needs to be preparsed and loaded.
                        How are row records now loaded? $record(archiyou/builders) right?
                        Maybe a subquery is nice too instead of owner: vera, just use archiyou/builders/vera ?
2026-12-05 20:07 +0100  .records() is not needed right? $records(archiyou/builders) returns all data? Are these raw data or a data table?
2026-12-05 20:09 +0100  Yes
2026-12-05 20:48 +0100  Yes commit
```

## Plan (agent output, agreed by the human in the conversation)

### Review of the state on develop

A builder publishes their prices with the configurator `make/parts/scripts/builder.js` (a
fulfillment of the type Record, dataset `builders`, no key): rate, margins, surcharges and a time
against the norm per phase. An offer lays them over the make database with
`make.pricing().with('archiyou/builders', { owner: 'vera' })`; the Runner finds the dataset with a
regex on `.with('a/b'`. Found in the review:

1. a builder who leaves every phase at 100 % publishes a blank placeholder row in `operations`,
   and `with()` then throws for every offer priced with them;
2. times are stored as seconds (norm × factor) frozen at publish time, while unchanged settings
   follow the defaults;
3. an operation the make database no longer has makes `with()` throw: an old record breaks offers;
4. server runs read public records only (unchanged here, a design question);
5. a builder cannot set product prices or per-operation times in the configurator (unchanged here).

### Design

- `$records('<keeper>/<dataset>[/<owner>[/<key>]]')` replaces `calc.records()`: always a data
  Table, one row per record, with `owner`, `key`, `created`, `version`, `visibility`, the param
  values as columns and a `tables` column with the record's own tables as rows. The path narrows
  to one owner (and key). The `$` says it is fetched before the run, like `$component()`: the
  content scan looks for `$records('…')` only; `calc.records()` and the `.with('a/b'` scan go.
  Revisions (`@3`) are left out: a dataset as the server hands it holds current records only.
- `make.pricing(...layers)` takes its layers as arguments, the last one winning: a records row,
  a Table of one record, or a plain override object (`{ label, settings, phases, operations,
  products }`). `.with()` goes.
- A new override key `phases`: a time factor per phase over the norm time, so a builder's speed
  stays relative to the make database's norm.
- Rows a record holds that the make database does not know (an operation or product since
  removed), and blank rows, are skipped with a warning instead of an error; a plain object with an
  unknown id still throws (a typo in the script).
- `builder.js` publishes `phases` (`{ phase, factor }`) instead of seconds per operation;
  `builder_prices.js` reads `$records('archiyou/builders')` and prices each row.

## Review and decisions by the human

- Rejected `.with()` as too custom, the more so because it had to be found before the run and loaded.
- Proposed the path form `archiyou/builders/vera` instead of an `owner` option.
- Decided that `$records()` returns a data Table whose rows carry everything; no `.records()`.
- Approved the design with the two builder.js fixes ("Yes"), and the commit line.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 7fe3741 | $records(path) reads records; make.pricing() takes a builder's record | 2026-12-05 20:09 "Yes", 20:48 "Yes commit" |
| (this commit) | AI records: records loader, part lists and tables, table formulas | 2026-12-06 20:02 |
