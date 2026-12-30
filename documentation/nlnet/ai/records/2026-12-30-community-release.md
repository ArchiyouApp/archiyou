# Community: ready for the first deployment

| | |
|---|---|
| Dates | 2026-12-30 → (open) |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent, no plan mode |
| Human | Mark van der Net: wrote the prompts, approved both changes before they were made |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

Follows [Community: designs, builds and talk](./2026-12-09-community.md), merged into develop the same day.

## Prompts (verbatim, local time)

(filled when the unit closes)

## What was agreed (agent's proposal, approved by the human)

1. `GET /scripts/published` stops returning code and configurators that are not public. The
   browser page and the project picker use the list for a user's own and shared configurators,
   so those keep working.
2. The fediverse account is off unless `SERVER_ACTIVITYPUB=on` (it was on by default): a dev
   server on the shared database would record designs as posted, with localhost links, and the
   public server would then skip them. This replaces "`SERVER_ACTIVITYPUB=off` turns it all
   off" in the record above.

## As built

- `ScriptStore.listPublishedFor(username, author?)`: public configurators, the user's own, and
  those of scripts shared with them by name; code only for their own. Both published lists use
  it. One configurator by its address stays open to anyone with the link, code included,
  because the browser runs it.
- When a public version is followed by an unlisted one, others see the public version.
- Found on the live site after the first deployment: a configurator its author had made unlisted
  was still listed (without code), because an old working copy of it said public. Only released
  versions count now.
- Migrating scripts from another library skips a script that comes without code.
- The fediverse test no longer depends on the `SERVER_API_BASE_URL` of a local `.env`.

## Checks before deployment (agent)

On a clean copy of develop with these changes: the production build with the private modules;
all unit and CAD script suites; the server in production mode on PostgreSQL 17 with Redis, a
worker and the repo's Caddyfile. In a browser: the catalogue, a design page with a real design,
and a build sent with a photo (its location data was gone from the stored file). The two live
designs were run on the deployed version and on this one and compared.

## Review and decisions by the human

(filled when the unit closes)

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
