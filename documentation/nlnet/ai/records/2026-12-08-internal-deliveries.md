# Internal deliveries: outputs instead of an email

| | |
|---|---|
| Dates | 2026-12-08 → 2026-12-08 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent (no separate plan) |
| Human | Mark van der Net: wrote the prompts, tested the change in the editor, reviewed the code |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
The user's own messages; a loaded skill text in the transcript is left out.

```
2026-12-08 12:29 +0100  I want to make internal deliveries in the project space better. There should be a clear different approach. For a client the delivery is an email, but for internal it is just generating files. So you can leave out the title, Attach extra files and message (also no sending emails to user). Instead the user can define output just like one does when defining a fulfillment in the publish configurator menu. Entity (model, document, data etc), entity names and formats. Just re-use that fulfillment menu for it. But do call it outputs in the delivery menu.
2026-12-08 14:57 +0100  i tested it. Ccommit this work with AI disclosure
```

## Approach (agent output, reviewed by the human)
- The output rows of the fulfillment editor (pipeline, entity group, entity name, formats) moved
  out of `<publish-script-menu>` into a shared `<fulfillment-outputs>` component
  (`packages/ui/src/editor/fulfillment-outputs.ts`); the publish menu uses it unchanged.
- `<delivery-menu>`: Client keeps the email form (title, outputs, extra files, message,
  recipient). Internal shows only "Outputs" (`<fulfillment-outputs>`), defaulting to the model
  (GLB) and the documents (PDF), or the ordered product's own outputs; the entity names come from
  one run of the design (its ScriptMeta). The button reads "Make files".
- `generateDeliveryFiles` takes either the client checkboxes or a list of output paths.
- Server: an internal delivery is one without a recipient (`internal: true` on create, no title
  needed: "Internal files"). Sending it freezes the files and gives a link but emails nobody, is
  not counted in the send cap, and cannot be answered. A client delivery without an address is
  now refused on create, so "no recipient" always means internal. `DeliveryData` and
  `DeliveryView` carry `internal`.
- Delivery files take the other formats a script makes (STEP, STL, OBJ, DXF, glTF, IFC, SVG,
  JSON, HTML, ...); only GLB, PDF and PNG open in place, so an SVG or HTML file never runs on the
  API's origin.
- The client page views the GLB and lists every other file; the deliveries list and the activity
  show internal ones as "Internal files".
- Tests: `apps/server/tests/unit/deliveries.test.ts` updated (HTML is now accepted; a client draft
  without an address is refused) and an internal-delivery test added; server unit suite green.

## Review and decisions by the human
- Asked for the split: client = email, internal = only generating files, with outputs defined as
  in a fulfillment and the section called "Outputs".
- Tested the change in the editor before asking to commit.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| ca7a87f | Internal deliveries: outputs, no email | 12:29 (the split, outputs as in a fulfillment) |
