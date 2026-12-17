# AI connect: an MCP server with sign-in, on the Archiyou account

| | |
|---|---|
| Dates | 2026-12-17 → (open) |
| Model | Claude Fable 5.2 (claude-fable-5-2), Claude Code agent |
| Tool | Claude Code as agent: research first, then a written plan put to the human, then implementation |
| Human | Mark van der Net: wrote the prompts, answered the five questions put with the plan (changing two of its proposals), reviews the code before each commit |
| Branch | mcp |
| Session transcript | kept locally; the prompts are reproduced below, translated from Dutch |

An AI client (Claude, Claude Code, any MCP client) connects to a user's Archiyou account by
adding one address and signing in. The server got its own small OAuth 2.1 authorization server
(public clients, PKCE, client metadata documents and dynamic registration), a consent page and
a list of connected apps in the editor, and an MCP endpoint with tools to read the reference
and the library, save scripts to the account, and publish, share and preview them.

## Prompts (translated from Dutch, local time)

The prompts were written in Dutch, except the last one. They are given here in English, at the
human's request, translated by the agent as literally as English allows; the Dutch originals
are in the session transcript.

```
2026-12-17 16:53 +0000  We already have a CLI for AI and a kind of harness for Archiyou. I think it is
                        time to connect AI structurally to the Archiyou platform and a user account.
                        An MCP server would be great, just easy to install, with an auth flow. Maybe
                        also something with which you can link your own AI account in Archiyou
                        (safely, though). Can you have a look at what the cutting edge is
2026-12-17 18:10 +0000  What is an MCP app?
2026-12-17 18:11 +0000  Seems like quite a good idea. Can you dive into that?
2026-12-17 18:42 +0000  We have secure server execution coming (in branch safeexec). So you could
                        possibly go server-side too (for signed-in users, and next to the client-side
                        approach). Can you think that over?
2026-12-17 18:49 +0000  Ok, can you then continue on that execsafecl branch for this work?
2026-12-17 19:08 +0000  1 just do it yourself 2. Ok. 3. Ok. 4. Do more, publishing too, look closely
                        at making social cards and the like that belong with it. 5. Do it on its own
                        "mcp" branch
2026-12-17 19:43 +0000  (asked for the summary lines of the two commits)
                        Commit 1: 1 but make sure all the documentation is in EN including my prompts
                        Commit 2: MCP: read, save, publish
```

## Plan (agent output, reviewed by the human before implementation)


> Approved with changes on 2026-12-17 (see "Decisions by the human"). Branch `mcp`, from
> `develop`. Stages 1 and 2 are built; stage 3 and the later units are not.

### Context

A coding agent can already model with Archiyou through the CLI and its skill (`packages/cli`),
but only on the user's own machine and without their account. The goal is that any AI client
(Claude, ChatGPT, Claude Code, Cursor) connects to a user's Archiyou account by adding one URL
and signing in: read their scripts, save new versions, search the library, look up the API,
and publish when the user asks for it.

Researched 2026-12-17:

- MCP spec `2026-07-28`: stateless HTTP (one POST route), OAuth 2.1 with PKCE, client
  registration by Client ID Metadata Document (CIMD); Dynamic Client Registration (DCR) is
  deprecated but still what clients fall back to; sampling is deprecated.
- Claude's connector rules (claude.com/docs/connectors/building/authentication): a `401` with a
  `resource_metadata` pointer starts sign-in; CIMD is used only when the server metadata has
  `client_id_metadata_document_supported: true` and `none` in
  `token_endpoint_auth_methods_supported`; callback `https://claude.ai/api/mcp/auth_callback`,
  and for Claude Code a loopback redirect on any port; token endpoint takes
  `application/x-www-form-urlencoded`; discovery and token answers within 10 s.
- SDK: `@modelcontextprotocol/server` 2.6.0. `createMcpHandler(factory, { legacy })` gives a
  web-standard `fetch(request, { authInfo })` handler and verifies no tokens itself; it does
  export the bearer check and the challenge answer (`verifyBearerToken`,
  `bearerAuthChallengeResponse`). Its Fastify adapter needs Fastify 5; the server is on Fastify
  4, so the route wraps the fetch handler by hand.

Running a script for the model is **not** in this plan: on the server that is ad-hoc execution,
which the safe-execution plan allows only after its stage D. Until then a saved script comes
back with a link that opens it in the editor, where it runs in the user's own browser.

### Decisions by the human

| # | Question | Proposal | Decision (2026-12-17) |
|---|---|---|---|
| 1 | Who implements OAuth? | Own, small authorization server on the existing `users` table. The editor keeps its session in `localStorage`, not a cookie, so the consent step is an editor page that calls the API with the session token; a library built around cookie sessions (`oidc-provider`, Better Auth) fits badly. | Approved. |
| 2 | What is in this unit? | Stages 1 and 2; stage 3 (CLI login) if wanted now. | Approved: stages 1 and 2. Stage 3 is the next unit. |
| 3 | Public address | `https://<app domain>/mcp`, with the OAuth routes on the same host. | Not asked separately; accepted with the plan. |
| 4 | DCR next to CIMD? | Yes: public clients only, rate limited, unused registrations expire. | Not asked separately; accepted with the plan. |
| 5 | Writing through MCP | Only `save_script`; no publish, share or delete. | **Changed: do more.** Publishing too, with everything that belongs to it, social cards in particular. See "Publishing through MCP". |
| 6 | Branch | On `execsafecl`, behind the review of the sandbox commit. | **Changed:** its own branch `mcp`, from `develop`. The merge of `develop` into `execsafecl` was committed there separately. |

### Design

#### One model for access

A **grant** is one approval by a user of a client for one resource, with scopes. Everything that
acts for a user without their password hangs on a grant: MCP clients now, the CLI in stage 3,
API keys later (`api_keys` of the safe-execution plan, Appendix A, becomes a grant without a
client). Quotas for server runs will count per grant. Every approval is a grant of its own: the
same client on a second machine is a second connection, and ending one leaves the other.

Tables (`apps/server/src/db/schema.ts`, migration `0010_oauth.sql`):

- `oauth_clients`: id, kind (`cimd` | `dcr`), name, uri, redirect URIs, created/fetched/last used.
- `oauth_grants`: id, username, client, client name as approved, resource, scopes, created, last
  used, revoked.
- `oauth_codes`: hash, grant, client, redirect URI, PKCE challenge, expires (60 s), used.
- `oauth_tokens`: hash, grant, kind (`access` | `refresh`), created, expires, replaced.

Tokens are random and opaque (`ay_at_…`, `ay_rt_…`), stored as SHA-256 only. Access tokens last
1 hour, refresh tokens 60 days and are replaced on use; a refresh token that comes back more
than 10 seconds after its replacement ends the grant (within those seconds it is a retry after
a lost answer). No JWTs here: the session token (`routes/auth.ts`) and these tokens are never
accepted in each other's place.

Scopes, each a wider circle of who is affected, shown as separate choices on the consent page:

| Scope | Allows | On the consent page |
|---|---|---|
| `scripts:read` | own scripts, the library, the reference | always on |
| `scripts:write` | create scripts, save new versions | ticked |
| `scripts:publish` | publish, share, edit and take down what is published | not ticked |

A tool whose scope is missing answers with an error text the assistant can pass on ("connect
again and tick that permission"), not with an HTTP error: every client shows the first, few
handle a step-up challenge yet.

#### Stage 1: authorization server (`apps/server/src/oauth/`, `routes/oauth.ts`)

- `GET /.well-known/oauth-protected-resource[/mcp]` and `GET /.well-known/oauth-authorization-server`
  (also at `/.well-known/openid-configuration`): JSON from config. Issuer and resource are on
  `config.ai.publicUrl`: the app's domain in production, the API itself in development. With
  `code_challenge_methods_supported: ["S256"]`, `client_id_metadata_document_supported: true`,
  `token_endpoint_auth_methods_supported: ["none"]`, `authorization_response_iss_parameter_supported`.
- `/oauth/authorize` is an **editor page** (`apps/editor/src/pages/oauth-authorize.ts`): signed
  out goes to login and back; then it asks `GET /oauth/request?…` what is being asked (the
  client's name, its host as the server checked it, the scopes) and shows Connect / Cancel.
  `POST /oauth/decision` with the session token returns the redirect with `code`, `state`, `iss`.
  A request that is not sound is an error on the page, never a redirect. Only accounts with a
  confirmed email address can connect.
- `POST /oauth/token` (`@fastify/formbody`, JSON too): `authorization_code` with PKCE S256, and
  `refresh_token`. A code is claimed in one write; one offered twice ends its grant. Errors as
  RFC 6749 names them.
- `POST /oauth/revoke` (RFC 7009), `POST /oauth/register` (RFC 7591, public clients, 20 an hour
  per address, forgotten after 30 days without a grant).
- Client lookup (`oauth/clients.ts`): a `client_id` that is an `https` URL is read as a CIMD:
  public addresses only (the proxy's address check), no redirects, 64 KB, 5 s, cached a day (a
  copy from before still counts when the site is down); the document's `client_id` must equal
  the URL. Redirect URIs: https, http on the loopback host, or an app's own scheme; they match
  exactly, except the port on the loopback host.
- Editor: "Connected apps" in the account menu opens `pages/connections.ts`: the address to give
  a client, how to add it, and the user's connections (client, scopes, last used) with
  Disconnect (`GET /oauth/grants`, `DELETE /oauth/grants/:id`, session token).
- CORS: the routes a client calls directly (`/mcp`, token, register, revoke, the documents) answer
  every origin, as they take a token and no session; the consent routes stay with the editor.
- Rate limits per address on every OAuth route; expired codes and tokens are purged daily.

#### Stage 2: MCP route and tools (`apps/server/src/mcp/`, `routes/mcp.ts`)

- `/mcp`: no or a bad token gives `401` with `WWW-Authenticate: Bearer … resource_metadata="…"`
  and all three scopes, so a client asks for all and the user narrows on the consent page. With
  a token: the SDK handler with `authInfo`, one server per request. `legacy: 'stateless'`, so
  clients of the revision before are served too. Rate limited per connection.
- Tools call the stores and services, not the HTTP routes, and check the scope themselves. Each
  has a title and a read-only, destructive or open-world hint.

| Tool | Does | Scope |
|---|---|---|
| `whoami` | the account and what the connection may do | read |
| `modelling_guide` | the modelling skill, adapted to a reader with tools | read |
| `lookup_api`, `read_docs`, `get_example` | API reference, guide and tutorials, example scripts | read |
| `search_library` | listed configurators and scripts shared with all | read |
| `list_my_scripts`, `get_script` | own scripts (working copy or a version); others' published or shared ones, as the library routes allow | read |
| `save_script` | `create` (refused when the name is taken) or `update` (refused when there is none); always a row of its own in the history; returns the editor link | write |
| `publish_script`, `share_script`, `update_configurator`, `unpublish_configurator` | see below | publish |
| `list_my_configurators`, `configurator_link`, `preview_social_card` | see below | read |

- The lookup tools share the CLI's code: `packages/cli/src/lookup.ts` is split into
  `reference.ts` (returns text, worded by the caller) and thin printing wrappers.
- The modelling skill is a tool and part of the server's `instructions`. The SDK's skills
  extension is left for later: it is marked experimental and the skill is written around the CLI.
- Caddyfile: `/mcp`, `/oauth/token|register|revoke` and the `/.well-known` documents to the API;
  `/oauth/authorize` stays with the editor, and its two API calls go through `/api`.
- Guide page `help/guide/en/userguide/connect-your-ai.md`; SECURITY.md has a section.

#### Publishing through MCP (decision 5)

What the editor's Publish and Share dialogs do, through the same code: the bodies of the
publish, share and edit routes moved to `services/Publishing.ts`, which both the routes and the
tools call, so a version published from an assistant has its address, its translations queued
and its component parts made like any other.

- `publish_script(name, listed, title?, description?, version?, licence?)`: a new version of the
  saved working copy. `listed` is required, so whether it shows in the public library is always
  a choice made. Version: the next free one, as the dialog proposes. Licence and fulfillments:
  those of the version before, else the dialog's defaults (moved to core so both use the same).
  The script's `$component()` dependencies are shared first, as the editor does; a missing one
  refuses the publish.
- `share_script(name, only_users?, version?, licence?)`: with everyone, or with users who exist.
- `update_configurator`: title, description, licence, listed, in place; translations re-queued.
- `unpublish_configurator(name, version)`: one version offline; the version is required.
- `list_my_configurators`: every published version, listed or by link, and whether it has its
  pictures.
- `configurator_link` and `preview_social_card`: the link that opens a configurator on given
  parameter values and language, and the card as a link crawler gets it: the 1200×630 PNG of
  `services/SocialCard.ts` as image content, with the title, description and value chips.
- No delete through MCP: it cannot be undone.

Two things only a browser does, and the answers say so:

- **Running.** No tool runs a script, so a publish is not preceded by the dialog's test run.
  The assistant is told to have it run first and gives the user the link to look. A server
  run before publishing comes with the `run` tool (later units).
- **Pictures.** The preview and the card picture are drawn in the author's browser and added
  when they next open their scripts (the existing backfill). Until then the card carries title
  and description. Parameters a script declares in code are likewise known to the stored
  version only after a run in the editor, and `published.texts` (document texts for
  translation) is not filled.

#### Stage 3: CLI on the same account (next unit)

`archiyou login` (browser, loopback redirect, PKCE), token in
`~/.config/archiyou/credentials.json` (mode 600); `whoami`, `logout`, `pull user/name`,
`push file.js`. `archiyou init` also writes the MCP server into the project's `.mcp.json`.

#### Later, as their own units

- `run` and `render` tools on the server: after stage D of the safe-execution plan, with a
  CPU-second budget per grant and a result cache; then also the test run before a publish, and
  pictures made on the server.
- An MCP App that shows the model in the chat; first a small probe of what Claude's sandbox
  allows (WebAssembly, `new Function`, workers, WebGL).
- The user's own AI account in the editor (OpenRouter sign-in, Anthropic linked billing), with
  `plans/CO_AI.md`.
- A step-up challenge instead of an error text when a scope is missing, the skills extension,
  a directory listing.

### Verification

- `apps/server/tests/unit/oauth.test.ts` (PGlite): discovery; registration and its refusals; the
  consent answers; the code flow; a wrong verifier; a code used twice; another client or
  redirect; refresh replacement, retry and reuse; revoke; expiry and purge; an unconfirmed
  account; a CIMD client, and its refusals (another `client_id`, a secret, a private address).
- `apps/server/tests/unit/mcp.test.ts`: the official MCP client (`@modelcontextprotocol/client`,
  a test dependency) against a listening server, given only the endpoint's address: it signs in
  from the `401` (discovery, registration, PKCE, `iss`), once on revision 2026-07-28 and
  otherwise on 2025-11-25. Then every group of tools, each refusal without its scope, session
  and connection tokens never taken for each other, and publishing leaving a version as the
  editor does (defaults, components shared first, the card's PNG and links).
- `apps/editor/tests/connected-apps.test.ts`: what of the query is passed on, where the browser
  may be sent.
- The real server booted on a spare port: documents, preflight and `401` with CORS for a foreign
  origin; other routes still refuse it.
- Not done here: the two editor pages seen in a browser; a real client (Claude web, Claude Code,
  MCP Inspector) through the whole sign-in against a deployed stack.

### Housekeeping

- Record `documentation/nlnet/ai/records/2026-12-17-ai-connect.md`; commits with
  `pnpm commit:ai`, after the human's summary and approval.
- New dependencies in `apps/server`: `@modelcontextprotocol/server`, `zod` (its schema
  library), `@fastify/formbody`, `@archiyou/cli` (workspace, for the shared reference);
  `@modelcontextprotocol/client` for the tests.
- Interface texts of the two new pages are in `msg()`; the translation files are not yet
  extracted for them (`pnpm localize:extract`).

## Review and decisions by the human

- 2026-12-17 19:08, on the five questions put with the plan (the prompt of that time, above):
  1. The merge of `develop` into `execsafecl`, made for this work, is committed by the agent.
  2. An own, small authorization server on the existing accounts: approved.
  3. What is built now, stages 1 and 2, with the CLI sign-in as the next unit: approved.
  4. Writing through MCP: not saving only, as proposed, but publishing too, with what belongs
     to it, social cards in particular.
  5. Not on `execsafecl`, as proposed, but on a branch of its own, `mcp`.

  The plan above is the plan as changed by these answers.
- 2026-12-17 19:43, with the summary line of the first commit: all documentation is in English,
  the human's prompts in this record included. They are given in translation, and say so.

## Commits

| Commit | Subject | Prompt it answers |
|---|---|---|
| 703d427 | Connected apps: an OAuth sign-in for AI clients, with a consent page | 19:08, the answers to the plan's questions (stage 1) |
