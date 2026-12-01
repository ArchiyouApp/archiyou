# Viewer: labels and handles behind the model fade

| | |
|---|---|
| Dates | 2026-11-24 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent |
| Human | Mark van der Net: raised the problem, chose the approach from the options, wrote the prompts, reviews the code |
| Branch | `develop` |
| Session transcript | kept locally (session 6a76b679); the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

### Problem

The viewer's HTML overlays (dimension values, labels, interaction handles) are projected to
the screen each frame with only an "in front of the camera, inside the viewport" check. The
3D dimension lines and arrow cones are depth-tested and disappear behind the model; their
HTML value text stays on top.

### Options looked at

1. Raycast from the camera to each anchor; an opaque hit before it means occluded.
2. Face-normal test (hide when the surface faces away): cheap, but dimension labels float
   beside the model and have no normal.
3. Depth-buffer readback: exact, but an extra render pass and a GPU readback.
4. Canvas hole-punch (HTML behind a transparent canvas, invisible depth-writing quads):
   per-pixel, but the canvas takes the pointer events of interactive labels and handles.
5. Labels drawn in WebGL: loses HTML, CSS and inline editing.

Chosen: 1. The viewer computes an `occluded` flag per anchor; the overlays toggle a class
`ay-occluded` and fade it with CSS (`--ay-occluded-opacity`), full again on hover, while a
dimension is edited and while a handle is dragged.

### Rules found while building it

- See-through surfaces do not occlude: hidden materials (wireframe style) and transparent
  ones below 0.5 opacity (X-Ray, an instruct step's ghosted parts). Blueprint (0.8) does.
- Shape labels, and handles put at a shape, sit at the shape's bounding-box centre, inside
  the solid. The object an anchor lies inside of (its own local bounding box, clear of the
  sides) does not hide it; an anchor on a side of that box (a handle on a face) is on the
  surface and is hidden by its own object from behind.
- Cost: occluders carry a world bounding sphere computed once per frame; each ray only
  raycasts meshes whose sphere the camera-to-anchor stretch passes through and stops at the
  first opaque hit.

## Review and decisions by the human
(filled as you go)

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
