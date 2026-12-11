# Small improvements: shared configurators, tables that fit, locale numbers, viewer position, scales

| | |
|---|---|
| Dates | 2026-12-11 → 2026-12-11 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; each change asked for in the conversation, no plan mode |
| Human | Mark van der Net: asked for each change, corrected the viewer change to position only, chose the extra scales, asked to commit them |
| Branch | develop |
| Session transcript | kept locally (one session, continued once after its context ran out); the prompts are reproduced in full below |

Six small changes asked for one after another in one session, each committed on its own.

## Prompts (verbatim, local time)

```
2026-12-11 12:53 +0100  When users share scripts I want to automatically share its configurators too. For example ur_house_sketch is shared by archiyou to urbuild. It shows up under shared script but not as configurator. Can you Add a tab "Shared Configurators" and place it there?
2026-12-11 13:00 +0100  there is an inconsistency - shared scripts means shared by me and with me, shared configurators means only shared with me. What do you think about that?
2026-12-11 13:00 +0100  yes, make it two-way with the subtitles
2026-12-11 13:10 +0100  i downloaded the spec sheet of ur_house_sketch but the values of the specifications table are truncated (50...) - this should never happen, the tables are auto scaled right?
2026-12-11 13:15 +0100  Another improvement on configurator and outputs. The metrics bar in the configurator (and in card in the editor) too can you some nice number formatting (locale sensitive). For example now (in NL locale) Prijs: 1123120 ==> 112.320 - Can you implement that - please keep it robust and test is for multiple locales
2026-12-11 13:20 +0100  these docs content translations are those in develop already? Dont see them on ur_house_sketch 0.95 configurator
2026-12-11 13:36 +0100  In the configurator: Can you h aligns the share/embed group with the viewer nav/styling. The center of the signals icon should be exactly center of the nav group. Also in desktop can you bring the nav group centered vertically in the viewer on the right side?
2026-12-11 13:42 +0100  you changed the style. I only want the position
2026-12-11 15:18 +0100  what autoScale do we have now?
2026-12-11 15:20 +0100  Would it be nice to add scales between 1:50 and 1:100 ? Are any of those acceptable?
2026-12-11 15:21 +0100  yes and 1:60 too
2026-12-11 15:23 +0100  For all the small with do a commit please
```

## What changed

- **Shared Configurators tab** (editor browser). Configurators of scripts shared with me, and of
  my scripts that I shared, with the same "shared with / shared by" subtitles as Shared Scripts.
  The library load keeps configurators of files shared with me.
- **Tables fit their width** (docs). A table too narrow for its columns draws its cells, header
  and padding smaller by one factor until every column fits; widths set on columns keep their
  size. Title and caption keep theirs. A rounding error (floor of 3.99999) that cut a value one
  character short is gone. Only widths given too narrow can still end in "…".
- **Locale numbers in the metrics** (configurator metrics bar, editor metric cards).
  `formatMetricValue` in `packages/core/src/i18n/numbers.ts`: grouping and decimals by the
  visitor's locale (nl 1.123.120, en 1,123,120, fr with a narrow space, de-CH, hi, ar-EG, ...),
  at most 2 decimals; strings only when they are a bare whole number, since "1.500" is ambiguous.
- **Locale for server runs** (editor). A validated configurator runs on the server, and the
  request sent no locale, so its documents came back untranslated although the published
  version carries the translations. The request now sends the visitor's locale.
- **Viewer position** (configurator). On a desktop the view controls stand in the middle of the
  right edge; the share/embed group moves in so its last button is right above their centre
  line (on a touch screen too). Styles unchanged; the phone layout unchanged.
- **More automatic scales** (docs). `autoScale()` also picks 1:60, 1:75 and 1:150, so a drawing
  just too big for 1:50 or 1:100 no longer drops to half its size.

## Review and decisions by the human

- Agreed that Shared Configurators should work both ways like Shared Scripts, with subtitles.
- Said a table must never cut its values off and should scale.
- Gave the number example (NL) and asked for tests over several locales.
- Rejected the first viewer change, which also restyled the buttons and the controls: position
  only. The styles were restored and only the offsets changed.
- Chose 1:60 next to the proposed 1:75 and 1:150.
- Left open: a locale for project deliveries (services/projects.ts runs without one), whether
  public shares count as shared configurators, and a deploy so production 0.95 shows the
  translations.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 0d07c95 | Editor: Shared Configurators tab, both ways | 12:53, 13:00 (Shared Configurators tab; two-way with the subtitles) |
| 5655667 | Docs: tables scale their text to fit, never cut values off | 13:10 (specification values truncated) |
| 66965de | Metrics: numbers in the visitor's locale | 13:15 (locale-sensitive number formatting) |
| 6a2e98d | Editor: server runs send the visitor's locale | 13:20 (translations not on the 0.95 configurator) |
| 87df7c3 | Configurator: view controls in the middle of the right edge | 13:36, 13:42 (align the groups; position only) |
| 9d24c68 | Docs: autoScale() also picks 1:60, 1:75 and 1:150 | 15:20, 15:21 (scales between 1:50 and 1:100; 1:60 too) |
| (this commit) | Record: small improvements of 2026-12-11, closed | 15:23 (commit the small work) |
