# Environment values for components, and design tables for pipelines

| | |
|---|---|
| Dates | 2026-12-19 → 2026-12-20 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent: an analysis and plan put to the human in the conversation, then implementation |
| Human | Mark van der Net: wrote the prompts, chose among the plan's proposals, replaced a building object by general environment values, reviewed the drawings and pages made with it |
| Branch | env |
| Session transcript | kept locally; the prompts are reproduced below |

A component (a timber bent, a wall) knows nothing of the building it is placed in, yet its
calculation depends on it: the height of the house sets the wind, the depth the weight of the roof.
This unit gives scripts and components a set of named environment values with assumed defaults, and
lets a pipeline work out a table of results ahead, so a component can look its result up instead of
running the calculation.

## Prompts (local time)

Translated from Dutch, at the human's request. The prompts that led to this change; the rest of the
session is about the struct module (separate repository).

```
2026-12-19 21:21  Could you reflect on which user flows we have now, structuring methods and outputs
                  per audience. I'm thinking of the modelling step 2D vs 3D, automatic modelling from a
                  3D model. This is an important step in setting up the problem. Then the calculation.
                  Load scenarios are very important here. I think most designers think of stability,
                  self-weight with some basic loads. You really want to abstract everything here and
                  just say: this does/does not comply, and these are the solutions: beam section. I
                  wonder whether you can set something like that up from the modelling and a kind of
                  universal load combination. 3. The reporting phase depends heavily on local
                  regulations. Can we point to checks and formats that cover most of the market? Many
                  more options and validations come into play here.
                  Zooming out, I think that with Archiyou we should offer a higher level of abstraction
                  based on tested statistics from our detailed calculation models and test benches. A
                  lot of expert software is only for the expert, while we want to make expertise
                  accessible to more people. So a more universal approach. Analyse what we have now,
                  whether it already achieves what we want, and come up with paradigms, checks and
                  improvements
2026-12-19 21:45  As answers:
                  On modelling, that seems fine. You have that at 2D or 3D level. Because we work a lot
                  with components (wall, bent?), a component has no knowledge of the whole building. We
                  already brought $pipeline.arg() to pass data from assembly to component. But could we
                  make something structural that gives context to components? Could we make a data
                  model for the most important data parameters of a building, for example? Including
                  location. You can also give that certain high defaults. House unknown: then 12 deep,
                  9 high or so?
                  2 calculating. Yes those combinations are nice, but which ones really count? How do
                  you explain them well?
                  3. Ok.
                  Paradigms: 1. Seems good to visualise this with arrows, for example. How are the
                  forces brought to the supports? Tension/compression etc. and deflection. 2. Meh.
                  3. Sounds good, corresponds with the first. Locales are useful here. 4. Those check
                  models for components seem a very good idea to me. I think components should be able
                  to publish/store data; I believe they already do something like that with parts,
                  right? 5 yes. 6. Yes
                  Yes, so I want those detailed standards to become the abstractions to the earlier
                  level. Checks... connections yes.
                  Also beam and diaphragm. No vibrations yet.
                  More testing is a good idea. Based on Eurocodes.
2026-12-19 22:04  I find $building too specific. For Archiyou we should perhaps have a kind of env data
                  that also goes to components?
                  2. Sounds good.
                  Otherwise ok. Go ahead
2026-12-20 12:20  Ok. Everything in the module without disclosure, the core things please do, prompts
                  in EN
```

## Plan (agent output, proposed in the conversation before implementation)

Four steps; steps 1 and 4 are in this repository, steps 2 and 3 (scenarios, force drawings, checks
of joints, bearing and wall diaphragms) are in the struct module.

1. **Environment values in core.** `$env` holds named values about the surroundings of a script:
   flat dotted names (`building.height`, `building.depth`, `site.country` ...), each with units, a
   label and an assumed value for when nobody gives one (a house of 12 m deep and 9 m high).
   `$env.get/given/set/entry/all`. A component gets the environment of the script that places it,
   and can be given values of its own with `.env()`. A pipeline argument can take its default from
   it: `.arg('HOUSE_HEIGHT', 'number', { from: 'building.height' })`. Order: given to the pipeline,
   given to the environment, the argument's default, the assumed value.
4. **Design tables.** `$pipeline(name).tabulate(table, { over: { NAME: [values] }, worst })` declares
   a table over a grid of params, arguments or environment values (at most 400 runs).
   `archiyou tabulate <file>` runs the pipeline once per grid point and writes `<name>.design.json`,
   with what was held fixed and a mark of the script's code. `$component(...).pipeline(p).lookup(table)`
   gives the row at a grid point, the worst of the neighbours between points, and otherwise runs the
   pipeline (or gives null and why). A table made with other fixed inputs or an older script is not
   used. Storing tables on the server (a database table, a route, a hook on publishing) is left for a
   later decision.

## Review and decisions by the human

- Asked for context for components as a data model of a building, with high defaults when the
  building is unknown; then rejected `$building` as too specific: general environment values instead.
- Asked that components can publish and store data, like they already do with parts: the design tables.
- Reviewed the bent and house documents made with environment values and a design table.
- Storing design tables on the server is not built; it needs a new production table and is the
  human's decision.
- Asked the agent to commit the core work with disclosure and to write the prompts in English; the
  commit summary was written by the agent on that request.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| (this commit) | Environment values for components and design tables for pipelines | 2026-12-19 22:04 |
