# Configurator on mobile: compact layout

| | |
|---|---|
| Dates | 2026-12-07 → 2026-12-08 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code in plan mode, then as agent |
| Human | Mark van der Net: wrote the prompts, chose design A with the metric cards of B, compact only; reviewed plan and code |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
The user's own messages; a loaded skill text and a context summary in the transcript are left out. Messages written in Dutch are given in English translation (21:37, the dialog answers, 10:22 and 10:26).

```
2026-12-07 21:37 +0100  The current configurator does not look good on mobile. The version pill is too big, the param fold-out menu can also be much more compact. Metrics should probably get their own row above the download button because I can't see them well.
                        Everything must be smaller and more compact.
                        Start with a screenshot of how it looks now. Then come up with 3 improved designs. Rather simple than busy.
                        (in the question dialog) A is best, but those metric cards of B / Mobile only; plan approved; later: Don't commit yet
2026-12-08 08:10 +0100  Show me the latest version?
2026-12-08 09:49 +0100  Some tweaks: header description not shown by default. Only after clicking show more. Also remove the feedback button. Also can you move on mobile the embed/proj group to the top left, then make the visual control group vertical and aligned top right
2026-12-08 09:58 +0100  The presets, those pails, if there are a lot, they overflow in the X direction. Can you make that drag to scroll?
2026-12-08 10:03 +0100  Do bring the Haiku pill to the right bottom corner.
2026-12-08 10:09 +0100  When I click on the language selection button in the header, the menu shows, or the options show not correctly, they float. Also the border around it is, around the button, is very wide. Please test and fix.
2026-12-08 10:22 +0100  In the mobile version, just leave out embed and view code.
2026-12-08 10:26 +0100  I think the parameters on mobile can be somewhat more compact too. I'm mainly looking at an options menu. In our case roof type. That dropdown takes a whole line. It can simply go next to it. And I also think the labels of the parameters can be a lot smaller. Maybe the same size as the text of the tabs of the parameter groups.
2026-12-08 10:51 +0100  commit this work on develop with AI disclosure - all commits descriptions should be english.
2026-12-08 11:12 +0100  ok
```

## Plan (agent output, reviewed by the human before implementation)
## Configurator on mobile: more compact (design A + the metric cards of B)

### Context
On a phone (390×844), the published configurator wastes most of the sheet. Screenshots of the current state are in
`/tmp/claude-1000/s/042863720555/scratchpad/now-{rest,half,full}.png`:
- The version pill (`0.9 | 🖥 | EN ▾`) wraps into a tall oval.
- The 40px avatar and the large title fill the peek strip.
- One number parameter is about 100px tall.
- The unit row and the "Presets" / "Parameters" headers each take a full row.
- The metrics share the 60px bar with Download and get almost no width.

The user chose mockup **A**, with the metric cards from **B**
(`/tmp/claude-1000/s/042863720555/scratchpad/mockups.png`), and **only for the compact layout** (container `configurator`,
width < `BREAKPOINT_COMPACT` = 48rem). The desktop layout stays as it is.

All changes are CSS inside the existing `@container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})` blocks.
Two small render changes are needed: the unit switch in the header, and one flag. Follow AGENTS.md: Allman braces,
component order, no inline styles, design tokens.

### Changes (all under `packages/ui/src/`)

#### 1. Header: `configurator/configurator-header.ts`
- Compact: thumb/avatar 28px; `.name` → `--text-md`; padding `--space-sm --space-md`.
- Version pill → plain text on compact. Drop the pill's background, border and padding so it reads
  `v0.9 ☁` in muted mono `--text-xs`, on the same line as "by archiyou". Do this by rendering `.version` inside `.titles` after
  the author on compact.
  - Simplest: always render a second, small `<span class="meta">` in `.titles` (version + where-icon). Show it only
    on compact, and on compact hide the pill except for the locale select.
  - Alternatively, render the version once and use CSS `display:contents` plus order. Pick whichever stays readable.
- Locale select stays right as a small `EN ▾`, without the pill frame.
- Add a small `<unit-switch>` (mm | in) to the right of the header, visible only on compact. It uses the same
  `configuratorUnitSystem` / `setConfiguratorUnitSystem` as `configurator-controls.ts`. Keep it at its small size on
  compact: the `@media (pointer: coarse)` enlargement in `unit-switch.ts:102` is overridden from the header via a
  part or custom property. If that is not possible, add a `size="small"` property to unit-switch.

#### 2. Controls: `configurator/configurator-controls.ts` + `configurator.ts`
- New property `unitInHeader` (Boolean). `configurator.ts` passes `?unitInHeader=${display.header}`.
- Compact + `unitInHeader`: hide `.unit-toggle-row`. With `ui.header=0` the row stays, made compact (smaller padding).

#### 3. Presets: `configurator/configurator-presets.ts`
- Compact: hide the "Presets" header. Chips go on one horizontally scrolling row (`flex-wrap: nowrap; overflow-x:auto;
  scrollbar-width:none`), smaller (`--text-xs`/`--text-sm`, padding `4px 10px`), section padding `--space-xs --space-md`.
- Collapse in CSS instead of in render: always render the grid, reflect `collapsed` as a host attribute, and
  `:host([collapsed]) .preset-grid { display: none }`. In the compact container query the header is hidden
  and the grid is always shown. That way a menu collapsed on desktop does not leave the phone without presets.

#### 4. Parameters: `configurator/configurator-params.ts`
- Compact: hide the "Parameters" header row, since the sheet itself is the collapse. Collapse works the same way as
  presets (always render the body, `:host([collapsed]) .body { display:none }`, always visible on compact).
  - The busy state on compact is the `.blocker` that is already there: it covers the fields and fades in after 200ms.
    That is enough; no separate spinner.
  - The `updated()` code that sets `setConfiguratorParamMenuCollapsed(false)` stays.
- Tabs: slightly smaller padding.

#### 5. Number param in one row: `params/param-item-number.ts` + `params/param-item.ts`
- Compact (container query) in presentation mode:
  - `.wrap.pres` → `flex-direction: row; align-items: center; gap: var(--space-sm)`.
  - `.pres-top`, `.pres-bottom` → `display: contents`.
  - order: label (fixed ~4.5rem, ellipsis) → slider (flex 1) → value box (`.num-unit` ~88px, 28px tall).
  - Hide `.step-btn` and `.pres-spacer`; `param-help` stays next to the label.
- Under `pointer: coarse` the slider box keeps `--hit-min` height (that is the drag area), but the row has no further
  padding. `param-item.ts:448` presentation padding on compact → `var(--space-xs) var(--space-md)`.
- Result: about 44px per row instead of about 100px.
- Check other presentation controls (boolean, options) for the same padding, without redesigning them.

#### 6. Metric bar: `configurator/configurator-metric-bar.ts` + `configurator-metric-card.ts`
- Compact: `:host` height `auto` (no 60/80px). `.bar` → `flex-direction: column`, padding `--space-sm --space-md`,
  gap `--space-sm`, plus `env(safe-area-inset-bottom)`.
  - Row 1: `.scroll-area` with metric cards; gap `--space-xs`; no border lines.
  - Row 2: order, publish and download buttons next to each other; Download `flex: 1`, full width, `min-height: var(--hit-min)`,
    centred. `.download-wrap` without border-left and padding.
- Hide the nav buttons (already hidden on touch).
- Metric card compact (B style): background `--color-surface-subtle`, `--radius-md`, no border-right, padding
  `6px 8px`, `flex: 1 0 30%` (three per screen, scrolling beyond that). Label `--text-x-xs`/10px uppercase muted,
  value `--text-sm`/600.
- `.empty` spinner row: only when executing, otherwise row 1 is absent.
- In `configurator.ts` (compact) `--sheet-peek` stays 64px. The metric bar is a flex child below the stage, so the viewer
  shrinks automatically.

### Verification
1. `pnpm -s tsc --noEmit -p packages/ui` (or the repo's usual typecheck) shows no errors.
2. Take screenshots with the existing CDP script `/tmp/claude-1000/s/042863720555/scratchpad/shot.mjs`
   (`node shot.mjs <url> <prefix>`: rest/half/full on 390×844) against `localhost:5173/configurators/...`.
   - For metrics, use a configurator that runs without sign-in and has metrics. The local `ur_house_sketch:0.9` and
     `strawwall:0.2` fail when signed out. Find one or a working version via `localhost:4100/scripts/published`, or test
     with the editor's Configurator Preview.
3. Compare against mockup A/B. Also check desktop (1280×800) for no change, and check `?ui.header=0` (unit row
   stays, sheet title "Parameters" still there).
4. Check the Download popover on mobile: it opens above the button and fits within 100vw.
5. Commit through `pnpm commit:ai` (ai-disclosure skill, new or existing record) after approval.

## Review and decisions by the human
- Of three mockups (A tight, B calm, C minimal) chose A, with the metric cards of B.
- Compact (mobile) layout only; desktop unchanged.
- After reviewing the screenshots: description behind "Show more" too (also on desktop), the
  feedback button removed (everywhere), and on a phone the project/source/embed buttons top-left
  and the viewer menu upright in the top-right corner (logo sticker bottom-right).
- Many presets overflow the one-row chip strip: asked for drag to scroll (mouse; touch swipes natively).
- Logo sticker to the bottom-right corner after all.
- Language picker: the native list floated and the focus frame was wide; replaced by a Web Awesome
  dropdown anchored at the button (also on desktop), and picking from it no longer resizes the sheet.
- Embed panel overflowed a phone and shifted the button group right: fixed (border-box, left-aligned
  on compact).
- On a phone, View source and Embed left out (desktop keeps them).
- Params on a phone more compact: option lists (roof type) and switches beside their label, labels
  the size of the group tabs; label column widened to 30% so the labels fit.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 0b4b709 | Configurator on a phone: compact header, one-line params, metric cards | all prompts above (the plan and its follow-up fixes) |
