# Community: ready for the first deployment

| | |
|---|---|
| Dates | 2026-12-30 → 2026-12-30 |
| Model | Claude Opus 5.6 (claude-opus-5-6), Claude Code agent |
| Tool | Claude Code as agent, no plan mode |
| Human | Mark van der Net: wrote the prompts, approved both changes before they were made |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

Follows [Community: designs, builds and talk](./2026-12-09-community.md), merged into develop the same day.

## Prompts (verbatim, local time)

```
2026-12-30 09:58 +0100  What is the status of our community show case page and functionality?
2026-12-30 10:17 +0100  please pull, the community work was is now in develop
2026-12-30 11:06 +0100  yes go ahead. Can you then see if everything is ok for deployment on our next dev server?
2026-12-30 11:20 +0100  ok - the decisions: 1. test designs: unpublish. 2. thats ok. 3. yes we'll pick that up later. Do this and start deployment.
2026-12-30 11:33 +0100  ok
(later, same day)        im reviewing community pages. First please remove the community in the archiyou header. Please remove the QR code for now by default. This should be a flag in titleblock. Please commit and do a hotfix on next dev server
```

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
- After the first review of the live pages: no Community link in the app's header (the pages keep
  their addresses, and the file browser still links to them), and the title block places the QR code
  of an open design only with `titleblock({ qr: true })`. It was on unless switched off.
- Migrating scripts from another library skips a script that comes without code.
- The fediverse test no longer depends on the `SERVER_API_BASE_URL` of a local `.env`.

## Checks before deployment (agent)

On a clean copy of develop with these changes: the production build with the private modules;
all unit and CAD script suites; the server in production mode on PostgreSQL 17 with Redis, a
worker and the repo's Caddyfile. In a browser: the catalogue, a design page with a real design,
and a build sent with a photo (its location data was gone from the stored file). The two live
designs were run on the deployed version and on this one and compared.

## Deployment

Deployed to next.archiyou.com on 2026-12-30: first 1e46a30 with a database backup before it, then
5be4599. Checked on the live site: 17 migrations, the published lists, the catalogue, the fediverse
routes off, two designs run on the server and three opened in a browser. The straw wall 0.2 fails
there: its script calls `visible()` on a collection, which is called `onlyVisible()`. The version
deployed before had the same method names.

## Review and decisions by the human

- Approved both changes before they were made, and the summaries of both commits.
- Had four test designs unpublished; kept the terms and contact address as they are.
- The fediverse account stays off for now and is picked up later.
- Approved both deployments.
- Reviewed the live community pages: had the header link removed and the QR code made opt-in.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| 1e46a30 | Published lists show only what you may see; fediverse off by default | 11:06, 11:20 |
| 5be4599 | Published lists leave out configurators that are unlisted now | 11:33 |
| (this commit) | QR code on plans only on request; no Community link in the header | header and QR code |
