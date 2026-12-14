# Annotations checked against each other and the drawing, tried on the timberwall

| | |
|---|---|
| Dates | 2026-12-14 → 2026-12-14 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent, no plan mode; a study and each step proposed in the conversation and approved there; a code review (`/code-review`) run by the human |
| Human | Mark van der Net: asked for the study, chose the timberwall plan document as the stress test, approved the steps, pointed at the values still wrong (the duplicates, the 974, the dashed lines), asked for brep tests, ran the code review and asked to commit and push |
| Branch | develop |
| Session transcript | kept locally (one session, continued several times after its context ran out); the prompts are reproduced below |

A study of what the annotations of a drawing know of each other, then a stress test on the plan
document of the timberwall component with a door and three windows. What came out of it:

- **A check.** After the layout, every annotation is looked at as it is drawn: a text on another
  text, a line or a leader through a text. A document view warns about it once per message
  (`annotationLayer({ check })`, `conflictsOf`, `describeConflict`).
- **Drawn once.** A dimension drawn twice on the same spot (two autoDim levels through the same
  studs) is drawn once on paper.
- **Values clear of the drawing.** The SVG of the drawing is read into line segments
  (`segmentsOfSVG`), and a dimension value inside the drawing moves off a line of it or of
  another annotation: along its own line, past an end, right beside its line, and on a leader
  only as a last resort. An edge along its own line costs less than one across it.
- **Part letters** slide within their part, off a dimension line.
- **autoDim levels** measure a span once when its edges run through several levels (the studs
  through every row across the wall), and measure again when the edges stop in between. They
  leave dashed lines out (grid lines, hidden lines) unless asked with `dashed: true`, for all
  levels or one.

## Prompts (local time)

All prompts were written in English and are verbatim. Prompts that only resumed the session
after its context ran out are left out.

```
2026-12-14 10:58 +0000  Okay, since our last work, we introduced an intelligence layer on top of the annotations, basically around the annotation layer system, in which we do not only simply put annotations on a drawing, but also check and fit and do detections if they touch or overlap, these kind of things. And I want to take this a step further. I think currently each annotation has its own layer and intelligence, but I wonder if it's not a better idea to also, or maybe instead of, introduce a layer where all these annotations are checked and checked on overlaps. At that point, it's probably pretty easy to move these annotations so that they are not overlapping. Can you do a study on what currently is this intelligence related to all annotations together, and do some suggestions of how to improve it, and also check if what is the impact on performance, for example.
2026-12-14 11:02 +0000  Wait, please do a pull first
2026-12-14 11:14 +0000  Ok sounds good. Take the plan document of the timberwall component (get from tunneled db) with a couple of windows in it as a stress test.
2026-12-14 11:39 +0000  Yes
2026-12-14 13:46 +0000  First those 4 duplicates
2026-12-14 13:54 +0000  Do we already check if a annotation is crossing a line on the drawing? Is that difficult?
2026-12-14 14:01 +0000  Well the values of dimension lines can we placed to avoid being on lines right?
2026-12-14 14:53 +0000  And the 974 in the third window?
2026-12-14 15:44 +0000  These level dimension lines need to ignore the dashed lines too. Can you make this a switch but by default it should ignore them
2026-12-14 16:48 +0000  Can you add some tests for the brep kernel. Then propose a commit
2026-12-14 16:59 +0000  /code-review please do a review of the work and if all ok prepare a commit and push to develop
```

## Data used

The timberwall component script was read from the production database through an SSH tunnel
the agent opened, read-only, and closed afterwards. The script and the drawings made from it
stayed in a temporary folder and are not part of this commit.

## Review and decisions by the human

- Chose the timberwall plan document with a door and three windows, and with two windows, as
  the stress test.
- Approved building the check, drawing duplicates once, letters within their part and values
  that slide, and asked to do the duplicate autoDim rows first.
- Asked for values clear of the drawing's own lines, then pointed at the 974 in the third
  window that still sat on a sill.
- Asked for dashed lines to be left out of the level dimensions by default, with a switch.
- Asked for tests in the brep kernel.
- Ran a code review. It found five problems, all fixed before this commit, each with a test:
  - a moved value kept its old box for the labels and callouts after it;
  - spans side by side at one level were taken as one in a model in metres (the tolerance
    is now relative to the drawing's size);
  - the hidden lines of a projection were not left out (they are marked by a group or an
    attribute, not by a dash);
  - rows aligned to the two opposite sides of the drawing measured a span once;
  - the bbox outline could be left in the scene. This one did not happen in practice; the
    outline is now made once and kept out of the scene.

## Checks

- Unit tests: 16 for the check and the layout on paper, 24 for autoDim levels in both kernels.
- Full core suite: the same 15 failures as before this work (cadscripts, the IFC house, the
  SDK types copy, the version, a component script, an API help example); none in the
  annotator.
- UI: type check and 269 tests pass.
- The timberwall walls: 37 and 59 dimension lines, nothing drawn twice, no conflicts left.
  Placing the annotations of the larger wall takes about 1 ms.
- The 12 preview pages of dimensions, labels and callouts were compared with the earlier
  ones; only the iso dimensions changed (two touching values moved apart).

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| (this commit) | Annotations: checked on paper, values clear of the drawing's lines | 11:14 to 16:59 |
