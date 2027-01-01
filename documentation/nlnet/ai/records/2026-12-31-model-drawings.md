# Thumbnails and social cards as a two colour print

| | |
|---|---|
| Dates | 2026-12-31 → 2027-01-01 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: wrote the prompts; graphical review, ideas and optimization of the style in rounds of variations; approved the build |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)

```
2026-12-31 10:47 +0100  I think the thumbails on the browser are not really popping and visible enough. Lines thickness dont seem consistent, the white fills are OK versus the gray background, but when a model has no strong color it also just a black and white drawing without much power. Can you take sedia chair, ur_house_sketch and wedge_anchor and an overview like hardware script and explore different styles - I think SVG variations would work best right. Keep the gray background in the card for now, and create variations with high color and visibility.
2026-12-31 19:01 +0100  On the original archiyou.com website there are svgs with gradients colors as lines. Can you experiment with those. Update the overview
2026-12-31 19:31 +0100  i want another variant with white fill, blue thick lines, and one highlight in yellow. another variant: for every thumbnail you choose a basecolor from archiyou template ( so blue or purple) and a highlight (red or yellow) and 2 brightnesses of those apply that to each thumbnail.
2026-12-31 19:33 +0100  i want another variant that dives more into that print variant. so black/blue lines, white/cream fills, and dots for shadows.
2026-12-31 19:36 +0100  can you make that S variant with colors for archiyou? so yellow hightlight, blue/purple for lines
2026-12-31 19:39 +0100  another variant on that print: no dots but lines as hatches, outline thickness is same as inner lines.
2026-12-31 19:42 +0100  hatches should have more opacity, be thinner and finer
2026-12-31 19:46 +0100  V is pretty nice. As test can you add - very thinly and high opacity in blue - the 'hidden' lines in the models?
2026-12-31 19:48 +0100  can you make hidden lines a bit more see-through ?
2026-12-31 19:51 +0100  very nice. would it be possible to get a more consistent highlighed face? the yellow fills look almost random
2026-12-31 19:55 +0100  can you randomize the face, not only up, but also left and front ? i looks a bit too boring now
2026-12-31 19:56 +0100  first evaluate what the performance will be generating thumbs like this
2026-12-31 20:04 +0100  ok go ahead, build it and store as PNG. Also redesign the social cards to this same style.
2027-01-01 11:39 +0100  commit it under AI policy, add user graphical review, ideas and optimization
```

## Plan (agent output, reviewed by the human before implementation)

After some 26 styles on a comparison page the human chose white faces, thick blue lines, purple
hatches, one yellow side and faint hidden lines. The agent measured what it costs, and proposed:

1. Draw the model as an SVG in a background worker, so the page does not wait for it.
2. Convert it to a PNG, 768 pixels wide, and store that: the server stays as it is.
3. Lay thin upright models at an angle.
4. Redesign the social cards in the same style (asked for by the human with the approval).
5. Redraw existing pictures only after a separate approval: it changes the shared database.

## What changed

- `packages/ui/src/viewer/drawing/` (new): the GLB's visible parts (`glb-parts.ts`), a raster of what
  is seen where (`trace.ts`), its borders as lines (`borders.ts`), the look (`print-style.ts`), the
  worker (`drawing.worker.ts`, `draw-model.ts`), PNGs with a palette (`indexed-png.ts`) and the
  entry (`model-drawing.ts`).
- `packages/ui/src/viewer/card-picture.ts` removed: a social card's picture is the same drawing.
- `apps/editor/src/services/thumbnails.ts` and its callers: the new drawing, with the script's name,
  which decides the yellow side. The viewer's render stays for what cannot be drawn.
- `apps/server/src/services/SocialCard.ts`: light background, dark logo and title, last line blue.
- Everywhere a thumbnail is shown: room for 16:10 instead of a square.

## Checks (agent)

- Tests: `packages/ui` and `apps/editor` whole, of `apps/server` only the social card and thumbnail
  tests; type checks of the three; a production build of the editor.
- 8 sample models and 31 test models drawn and looked at, among them models of lines only, glass and
  long bolts.
- In Chrome: 90 to 200 ms a thumbnail in the worker, the page busy for less than 50 ms. Thumbnails are
  17 to 27 kB, the pictures on social cards 44 to 79 kB.
- Not tested: Safari, Firefox, phones, the dark theme, the largest detailed houses, a full round in
  the running app (run, upload, card).
- Existing pictures were not redrawn. The old card pictures were made for a dark card, so the new card
  belongs in one deployment with redrawn ones.

## Review and decisions by the human

Graphical review, ideas and optimization, in rounds on a comparison page:

- Found the thumbnails too weak: uneven lines, little colour. Asked for SVG variations in high colour
  on four models they named.
- Ideas: the gradient lines of the first archiyou.com; white faces with thick blue lines and one
  yellow highlight; a base colour and a highlight per thumbnail; the print look with dots for shadow,
  then in Archiyou's colours, then with hatches for dots and one line thickness; hidden lines in blue.
- Optimization of the look: finer, thinner, more see-through hatches; fainter hidden lines; a yellow
  side that is consistent instead of random, then varied between top, left and front because always
  the top was too boring.
- Had the cost of drawing thumbnails this way measured before anything was built.
- Chose PNG for storage, and the same style for the social cards.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| (this commit) | Thumbnails and social cards drawn as a two colour print | 2026-12-31 20:04 |
