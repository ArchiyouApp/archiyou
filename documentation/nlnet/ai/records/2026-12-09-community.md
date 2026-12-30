# Community: designs, builds and talk

| | |
|---|---|
| Dates | 2026-12-09 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; researched and planned in the conversation (plans/COMMUNITY.md), no plan mode |
| Human | Mark van der Net: chose designs A (catalogue grid) and F (single-column design page) from the design artifact; asked for a QR code on the plans leading to a form for builds and questions, and for ActivityPub; decided on trust first with checks afterwards, one email per contribution with an unsubscribe, CC BY 4.0 for makers' photos, `/designs/...` as the public page, one fediverse account for the whole site, and milestones 1 to 5 in order on a separate branch |
| Branch | community (worktree) |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

## Plan: the community — designs, builds and talk

### Context

Last open item on the NLnet roadmap: "New open design platform: workspaces, design library".
In the design artifact "Archiyou community page — 3 alternatives" the owner chose:

- **A — Catalogue grid** for the community page: tags, sort (most built / newest / recently
  updated), cards with name, author, number of builds.
- **F — Single column** for the design page: the live configurator at full width, then tabs
  Design / Builds / Talk, ratings, "Share your build".

The owner wants the fastest possible way to contribute: **a QR code on the plans opens a short form
to add a build or a question/remark**, and then **ActivityPub**, so a design can be followed and
answered from the fediverse.

#### What is already there (checked in the code)

| Need | What exists | Fits? |
|---|---|---|
| A list of designs | `ScriptStore.listPublishedConfigurators({ q, limit, offset })`; scripts carry `description` and `tags` | Yes: the catalogue reads this |
| A design's live configurator | `/configurators/:user/:script:version`, params in the query (`state/configurator-url.ts`, codec in core `ScriptParam`) | Yes: page F embeds the same component |
| Anonymous posts | `feedback` table + `POST /feedback`, rate-limited, moderated on /admin | The pattern to follow |
| Records store (`records`, dac35eb) | Signed-in only, data a script run makes, no files | **No.** Builds and talk get their own table |
| Files on disk | `ProjectFileStore` (types by extension, stored under row id), `ThumbnailStore` | The pattern for photos |
| Images in a PDF | Docs: `image()`, `titleblock()` reads the running script's version and params | A QR code is a new container |
| Email | `EmailService` (deliveries, fulfillments, team alerts) | Add "new build / question" |
| 3D for the fediverse | GLB export in core; thumbnails are rendered in the browser and uploaded, because the server runs no scripts | GLB per published version, made the same way |
| Fediverse | Nothing yet | New |

### User stories

Roles: **visitor** (anyone, no account), **maker** (has the plans, built or is building it),
**author** (published the design), **operator** (runs archiyou.com), **fediverse user**.

#### Find and look (M1)
1. *As a visitor, I browse open designs on /community, filter by tag and sort by most built,
   newest or recently updated.* Cards show the thumbnail, name, author, builds. Search uses the
   existing `q`. "Show more" loads the next page.
2. *As a visitor, I open a design and change it to my size right there.* /designs/:user/:script
   shows the latest version: configurator at full width, then Design (description, licence,
   version, author), Builds, Talk. The address keeps the params, as the configurator does now.

#### Contribute from the plans (M2, M3)
3. *As a maker, I scan the QR code on my plans and land on a form for exactly this design.*
   The code holds author, script, version and the params that differ from the defaults, so the
   form already says "Plywood bookshelf v1.4 · 80 × 180 cm · 5 shelves". The page loads fast on a
   phone: no CAD kernel, no sign-in.
4. *As a maker, I share a build in under a minute:* one to six photos, a line of text, a name
   (optional) and a rating (optional). Photos are made smaller and their location data removed
   before they leave the phone, and again on the server.
5. *As a maker, I ask a question or leave a remark* with the same form ("Build" / "Question or
   remark"). Optionally an email address to hear when the author answers; it is never shown.
6. *As an author, I am told of new builds and questions* by email, one message per contribution,
   with links to answer or hide it. *Every such email lets me unsubscribe with one click*, from
   this design or from all of them, without signing in; I can switch it back on in my account.
   The same goes for a maker who left an address to hear an answer.
7. *Trust first, checks afterwards.* What a maker sends shows at once. The author can hide or
   answer it; anyone can report it; the operator sees reports on /admin and can hide anything.
   Bots are kept out before posting (rate limit, honeypot field, time check), people are not
   held back.

#### Show it (M4)
8. *As a visitor, I see the builds* (photo grid with the sizes and rating of each) *and the talk*
   (threads, the author's answers marked) on the design page; the catalogue counts builds.
9. *As an author, I open the plans PDF from the editor and see the QR code* in the title block,
   without writing anything: `titleblock()` adds it when the script is published. A script can
   also place one itself with `doc.qr(url)` or switch it off with `titleblock({ qr: false })`.

#### The fediverse (M5)
10. *As a fediverse user, I follow the community (@community@archiyou.com) and see new designs and
    new versions in my timeline*: a post with the render, the description, the author and the link.
11. *As a fediverse user, my reply to such a post appears under Talk*, at once, like the rest.
    A post with photos that mentions the design's link counts as a build.
12. *As someone running Manyfold, I follow the Archiyou community and get the designs as 3D models*:
    the post carries Manyfold's `f3di` extension and the GLB as an attachment. Others still see
    the image and the link.

### Milestones

#### M1. Community page and design page (read-only)
- Server: `GET /community/designs?tag=&sort=&q=&offset=` over `listPublishedConfigurators`,
  with tags and (from M2 on) build counts; `GET /community/tags`.
- Editor: routes `/community` and `/designs/:user/:script` inside `layout-main`; the nav bar gets
  "Community". Pages `pages/community.ts`, `pages/design.ts`; components in `packages/ui/src/community/`
  (`community-grid`, `design-card`, `design-tabs`). The configurator component as used by
  `published-configurator.ts`, embedded.
- Home (/browser) links "All designs" to /community.

#### M2. Contributions: store, photos, moderation
- Table `contributions` (migration): `id`, `kind` ('build' | 'talk'), `parent_id` (a reply),
  `script_author`, `script_name`, `script_file_id`, `script_version`, `values` (jsonb, the
  params from the QR), `text`, `rating`, `display_name`, `username` (when signed in), `email`
  (for the answer, never served), `status` ('shown' | 'hidden', starts 'shown'), `source`
  ('qr' | 'web' | 'fediverse'), `remote_uri`, `reports` (count), `created`. Snapshot columns as
  in `feedback`.
- Table `contribution_photos`: id, contribution, width, height, order. Files in
  `{config.contributions.path}/{author}/{contributionId}/{photoId}.jpg` (`ContributionPhotoStore`,
  like ProjectFileStore): JPEG/WebP/PNG only, checked on their bytes, re-encoded on the server
  (adds `sharp` to the server) so no metadata survives, at most 2000 px.
- Routes: `POST /contributions` (no sign-in, rate-limited like `/feedback`, a honeypot field and
  a time check against bots), `POST /contributions/:id/photos`, `GET /designs/:user/:script/contributions`
  (shown only), the author's `GET /contributions/mine`, `PATCH /contributions/:id` (hide, show,
  answer), `POST /contributions/:id/report` (anyone, rate-limited), the operator's list on
  /admin, most reported first.
- Events `contribution.created`, `contribution.hidden`, `contribution.reported`;
  `EmailService.sendContribution()` and `sendContributionAnswer()` (to a maker who left an address).
- Unsubscribe: table `email_optouts` (address or username, scope 'all' or a script file id,
  created). Each email carries a signed link (HMAC over address and scope, no expiry) to
  `GET /unsubscribe/:token` (a confirmation page with a button) and `POST /unsubscribe/:token`,
  plus the headers `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
  (RFC 8058) so mail apps show their own button. `EmailService.send()` gets a `headers` option
  (Mailgun takes them as `h:` fields). Senders check the opt-outs before sending. In the account:
  "Email me about builds and questions" on/off, and per design in the author's Community section.
- Tests: `apps/server/tests/unit/contributions.test.ts` (a post without sign-in shows at once, an
  author only moderates their own designs, a report reaches the operator, photos lose their
  EXIF, the rate limit holds, an unsubscribe token stops the next email and a forged one fails).

#### M3. QR code and the share form
- Core: a `Qr` doc container (`packages/core/src/docs/Qr.ts`) drawn as one SVG path, so the PDF
  gets vectors; `doc.qr(url, { size })`. QR encoding through a small dependency-free library
  (e.g. `uqr`), to be checked for licence and size.
- `titleblock()` adds the code when the run knows its published script
  (`runner.getActiveExecRequest().script.published`): the link is
  `{library}/designs/{author}/{name}/share?v={version}&{params}`, params written with core's
  `encodeParamValues` (only what differs from the defaults, as in configurator links).
  Very long param sets fall back to version only.
- Editor: route `/designs/:user/:script/share`, standalone like `/d/:token` (no layout, no kernel):
  `pages/design-share.ts` with `<share-contribution-form>` in `packages/ui/src/community/`.
  Mobile first: the photo picker opens the camera; photos are resized and re-encoded in the
  browser (canvas) before uploading. The form says photos are shared under CC BY 4.0. After
  sending: the contribution, live on the design page.
- Tests: core unit test for the QR container and the titleblock link; Playwright on the form at
  390 × 844 with a photo.

#### M4. Builds and Talk on the design page, moderation for authors
- Builds tab: photo grid, sizes from `values` ("Open with these sizes" opens the configurator on
  them), rating; average rating in the header. Talk tab: threads, author's answers marked,
  "Ask or comment" (the same form, inline).
- Author: a "Community" section in /browser with the latest builds and questions per design,
  unanswered questions first.
- Catalogue sort "most built" and the counts on cards switch on.

#### M5. ActivityPub
- Library: a TypeScript ActivityPub framework (to evaluate: Fedify) for WebFinger, HTTP
  signatures, inbox/outbox; it runs next to Fastify on `/.well-known/webfinger`, `/ap/*`.
- One actor for the whole site: `@community@archiyou.com`, type Service. No per-author or
  per-design accounts, so no setting for authors and no handles of ours on other servers
  beyond the author's name in a post's text.
- Outbox: when a version appears on /community, `Create` of a `Note` from the community actor
  with the thumbnail as image attachment, the description, the author, tags as hashtags and
  the link to the design page. A new version of a design already posted is a new Note that
  links to the first.
- Each Note's id maps to its design and version, so a reply lands under the right design.
- Inbox: `Follow` / `Undo`, and `Create` of a `Note` replying to one of ours → a contribution with
  source 'fediverse', shown at once, `remote_uri` kept. Deletes from the remote side remove it.
- 3D: the published version gets a GLB, made in the browser at publish like thumbnails, and the
  Note carries it as an attachment (`model/gltf-binary`) with the `f3di` properties Manyfold uses.
  Before building this: contact Manyfold's maintainer about the extension.
- Tests: signed requests in and out against a local Mastodon-compatible test server or recorded
  fixtures; a reply round trip.

### Decisions (2026-12-09)

1. Moderation: trust first, checks afterwards. Nothing waits for approval.
2. Authors get one email per contribution, and can unsubscribe from every one of them.
3. Photos from makers are CC BY 4.0, stated on the form.
4. `/designs/...` is the public design page; `/configurators/...` stays for embedding.
5. The fediverse gets one account for the whole site, `@community@archiyou.com`.

### Open questions for the owner

6. **Order:** M1 → M5 as above, or the QR flow first (M2 + M3) with a bare design page.

### Verification

- Per milestone: `pnpm -s turbo run test` for the touched packages, `tsc --noEmit`, and screenshots
  at 1280 × 800 and 390 × 844.
- End to end after M3: publish a test design, export its plans PDF with `pnpm -s archiyou run --docs`,
  read the QR from the PDF render, post a build with a photo from the phone viewport, see it on
  the design page at once, report it, hide it as the author.

### AI disclosure

On approval: a record `documentation/nlnet/ai/records/2026-12-09-community.md`, commits with
`pnpm commit:ai`, English only.

## Review and decisions by the human

- Chose design A for the community page and F for the design page.
- Asked for the quickest way to contribute: a QR code on the plans to a form for a build or a
  question/remark, then ActivityPub; asked whether 3D can be shown on ActivityPub and which
  NLnet-funded projects work on it (answered: Manyfold, Icosa Gallery).
- Moderation: "trust with checks afterwards", nothing waits for approval.
- Email to authors one per contribution, "with option to unsubscribe".
- Photos CC BY 4.0; `/designs/...` public, `/configurators/...` stays for embedding.
- Asked what "one account per author" meant, then chose one fediverse account for the whole site.
- Milestones 1 to 5 in order, in a separate worktree and branch `community`.

## Changes to the plan during the work (agent, reported to the human)

- M1: the new strings of the catalogue and the design page are translated into all ten
  languages by hand, as the i18n test asks for every language to translate the same strings;
  `localize:extract` would have rewritten every translation file.
- M2: the unsubscribe token goes in the query (`/unsubscribe?token=`), not the path: it is
  longer than a path parameter may be (100 characters).
- M2: the author answers with a reply (`POST /contributions` with `parentId`, signed in), not
  with `PATCH`; the reply is marked as the author's answer and mails the sender who asked for it.
- M2: the mails are sent by `ContributionNotifier` straight from the routes, without an event
  bus; a contribution reported three times also alerts the team.
- M2: the switch "Email me about builds and questions" has its API (`/community/notifications`)
  but no screen yet: there is no account page, so it moves to the author's Community section (M4).
- M2: the operator's list and the unsubscribe page are in English, like the rest of /admin and
  the mails themselves.
- M3: QR codes are encoded with `uqr` 0.1.3 (MIT, no dependencies, 27 kB unminified). Core had no
  `encodeParamValues`; `encodeParamChanges` in `execution/ScriptParam.ts` now writes the values
  that differ from the defaults, the way configurator links do.
- M3: the title block only adds the code for a version published as public; a private or
  unpublished run gets no code. `titleblock({ qr: false })` leaves it out.
- M3: core's docs draw a size in mm a little smaller than asked (a '20mm' code is about 18.7 mm
  wide on the page). This was already so for every container and is not changed here; the
  tests compare the code with an image of the same size.
- M3: the repo has no Playwright suite, so the share form was checked with a one-off Playwright
  script at 390 × 844: a build with a photo, a rating and a name; a question; a design that is
  not open. That script is not committed.
- M3: the share form's strings are not translated yet; they use `msg()`, so that can follow.
- M4: the counts (builds, questions, average rating) are worked out per request with one grouped
  query over `contributions`, like the catalogue itself; no counters are stored.
- M4: the author's section is "My open designs" at `/browser/community`, under Community in the
  sidebar. It is not an asset section, so it has no tab: on a narrow screen, where the sidebar
  is hidden, it is reached by its link only.
- M4: the author answers from that list or on the design page; a question counts as answered
  once the author has a shown reply under it. Hidden questions are not counted as waiting.
- M4: a build's "Open with these sizes" reloads the configurator frame on those sizes and puts
  them in the page's address.
- M4: the new strings are not translated yet, like those of M3.
- M5: the library is Fedify 2.4.6 (`@fedify/fedify`, `@fedify/vocab`, `@fedify/vocab-runtime`,
  all MIT), with `temporal-polyfill` 1.0.9 (MIT) for the dates its vocabulary takes: Node 22
  has no `Temporal` yet. Adding them moved the `drizzle-orm` and `vitest` entries in the
  lockfile, because `@opentelemetry/api`, which Fedify brings, is an optional peer of both.
- M5: Fedify's own Fastify plugin needs Fastify 5 and the server runs 4, so
  `routes/federation.ts` is a small bridge of its own: these paths only, the body kept as the
  bytes that came in (the signature covers its digest).
- M5: the 3D part (a GLB per version, with Manyfold's `f3di` properties) is left out: the plan
  asked to contact Manyfold's maintainer first, and that has not happened. Posts carry the
  design's card image.
- M5: posting is a sweep every minute, not a hook on publishing: a version that has been on
  /community for three minutes and was not posted yet goes out. The preview the card shows is
  uploaded by the browser after publishing, and nothing is lost over a restart.
- M5: the actor's keys (RSA and Ed25519) are made the first time and kept in the database
  (`ap_keys`), as is Fedify's cache (`ap_kv`). Deliveries use Fedify's in-process queue: a
  delivery still waiting when the server restarts is lost, the post itself is not.
- M5: a reply is a build when it carries photos, talk otherwise; a reply to such a reply joins
  its thread. Photos are copied here (public https addresses only, checked at each redirect,
  at most 12 MB) and re-encoded like the form's. An edited post (`Update`) is not followed.
- M5: no Mastodon test server: `tests/unit/federation.test.ts` plays the other server at
  `fetch` (its actor, its key, its photo) and signs its requests with Fedify's `signRequest`.
- M5: the account's handle is `@community@<host of FRONTEND_URL>`. For `@community@archiyou.com`
  that host must serve `/.well-known/webfinger`, `/.well-known/nodeinfo` and `/ap/*` from the API
  (Caddyfile); on next.archiyou.com it would be `@community@next.archiyou.com`.
- M5: `SERVER_ACTIVITYPUB=off` turns it all off.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
