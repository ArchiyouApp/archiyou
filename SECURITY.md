# Security policy

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Email **info@archiyou.com** with `SECURITY` in the subject. Include what you
found, how to reproduce it, and what an attacker could achieve. We will confirm
receipt, keep you posted while we work on it, and credit you in the fix unless
you would rather stay anonymous.

Archiyou is a small project — please allow a reasonable window for a fix before
disclosing publicly.

## Known limitations you should read before self-hosting

These are design characteristics, not undisclosed bugs. Anyone running their own
instance needs to know about them.

### Script execution is not sandboxed

The script Runner compiles user script source with `new AsyncFunction`
(`packages/core/src/runner/Runner.ts`). There is no `vm`, no isolate, and no
separate process.

- **In the browser** this runs inside a Web Worker. That worker cannot reach
  `document` or `localStorage`, which is the boundary the editor relies on.
- **On the server** there is no such boundary. A script executed by the worker
  process gets full Node capability: `fs`, `child_process`, network,
  `process.env`.

Server-side execution is therefore **disabled by default**. `POST
/scripts/published/execute/...` has two independent gates and both ship off; with
neither set, every request 403s.

1. **Trusted authors.** An authenticated caller, where the *script's* author appears
   in `SERVER_EXECUTION_AUTHORS` (ships empty). Coarse-grained: it trusts everything
   that author ever publishes, including code pushed after you added them.
2. **Admin-validated scripts.** `SERVER_EXECUTION_VALIDATED=1` plus a specific
   published version marked `published.validated` by an admin. The caller may be
   **anonymous** — a published configurator's visitor has no account — so this path
   is per-IP rate limited (`SERVER_EXECUTION_RATE_LIMIT`).

The second path deliberately trades caller identity for code review. What is being
trusted is one immutable `(fileId, version)` snapshot: a published row's `code` never
changes, publishing a new version starts unvalidated, and `validated` is writable only
by an admin — `ScriptStore.toRow()` forces it off on every insert, so a client cannot
publish itself into server-side execution. **Validate a script only after reading its
code**; the `/admin` screen shows the source for exactly that reason. Anonymous
execution is still arbitrary code running unsandboxed in the worker, so keep the
container hardening below.

The worker that runs those scripts is part of the standard `docker-compose.yml` stack,
so it starts with everything else. **That on its own enables nothing**: with both gates
above unset the API never enqueues a job and the worker idles on an empty queue. The
`.env` settings are the switch, not the container.

Keep the hardening on that service: it runs as a non-root user with all capabilities
dropped, gets `cpus`/`mem_limit`/`pids_limit`, mounts the code read-only, and is
deliberately given a minimal environment that excludes `SERVER_JWT_SECRET` and the
Mailgun key. That last rule is enforced in CI against the rendered config
(`apps/server/scripts/check-worker-env.py`).

`SERVER_EXECUTION_TIMEOUT_MS` bounds a run, but **only partially**: script code
shares the worker's event loop, so a tight synchronous loop (`while(true){}`)
starves the timer and will not be interrupted. The container limits and BullMQ's
stall detection are what contain that case.

Replacing this with a real isolate is tracked as an open issue.

### Third-party scripts in the browser

A published configurator runs another author's script in the viewer's session.
Mitigations in place:

- script-produced SVG is sanitised with DOMPurify before rendering
- dynamic param behaviours are only `new Function`-hydrated for scripts the
  signed-in user owns, never for foreign ones
- the importer parses pasted script data without evaluating it
- the deployed CSP (the repo-root `Caddyfile`) constrains what a script can reach

Note that the CSP must allow `'unsafe-eval'`, because that is how the Runner
works. Session tokens are JWTs held in `localStorage`, so any XSS that does get
through can read one.

A published configurator's gated module bundles are served on its **author's**
entitlement (`GET /modules/:id/:version/bundle.js?script=user/name:version`),
because a visitor may be signed out: when that published version declares the
module with a literal `$module('id')` and the author is entitled. Anyone who can
open such a configurator can therefore read those bundles.

### Keys in the browser

The editor's *Keys* menu stores the user's own credentials — a Google service
account, AI provider keys, API keys — in the browser
(`apps/editor/src/services/secret-manager.ts`). What holds:

- **Never in the script worker.** Keys live in `localStorage` (or
  `sessionStorage`, "this tab only") on the main thread, which a worker cannot
  read, and are used there. A run receives content a key fetched — a private
  Google Sheet's bytes — never the key or a token. Nothing is persisted in
  IndexedDB or the Cache API, which a worker can read.
- **Own scripts only.** Keys fetch content only for the signed-in user's own
  script (or an unsaved draft); for anyone else's — a configurator, a shared
  script — only public content is fetched. The worker is replaced when a run's
  ownership differs from the previous one's, so modules cannot carry what one
  run was given into another.
- **Pinned hosts.** Each key is only ever sent to the hosts it is for (a
  service account: Google's token endpoint and APIs).
- **Writes are described, and made once.** A run reads with a read-only token.
  The one write a script can ask for — a copy of a Google Sheet with its inputs
  written in (cloudcalc's `cloudcopy()`) — ends the run as a need carrying a
  description, is checked in the editor, and is made with a write token, for
  the user's own script only; the script runs again and gets the copy's url. A script copies a
  sheet once (`apps/editor/src/services/cloud-copies.ts`): not again for the
  same inputs, and not for other inputs unless it passes `force`. The copy goes
  next to the sheet, values are written as values, not formulas, and it is
  shared beyond its folder only when the script asks. Copies carry private
  Drive app properties (hashes of the script and inputs, and the copy's
  Archiyou link) so earlier copies can be found; only the key's own Google
  project can read them.
- **Links are not open redirects.** A copy is handed to the script as an
  Archiyou link (`/go/<key>`, `apps/server/src/routes/links.ts`) reserved
  before Drive has made it. Keys are 10 random base58 characters (about 58
  bits), so links cannot be guessed or listed; only the user who reserved a
  link can set it, and only to `https://docs.google.com/` or
  `https://drive.google.com/` (`config.links.targets`). The link stores the
  sheet's address and title, never a key.
- **Not sent to Archiyou.** Keys are not stored on the server.

What does not hold: a key in `localStorage` is readable by an XSS on this origin,
like the session token — and a service-account key lives longer than a session.
Use a service account just for Archiyou, share only what it needs (as Viewer),
use "this tab only" on shared machines, and replace a key you suspect.

### Sessions

Tokens are stateless JWTs with a 7-day lifetime and **no revocation list**. A
leaked token stays valid until it expires; there is no way to invalidate it
server-side. Refresh tokens plus revocation are tracked as an open issue.

### Connected apps (MCP)

An AI client acts for a user through `POST /mcp`, signed in with OAuth 2.1 against
this server (`apps/server/src/routes/oauth.ts`): public clients only, PKCE (S256)
required, exact redirect URIs (any port on the loopback host), authorization codes
that live a minute and work once. Unlike the session tokens above, these tokens are
opaque, stored only as SHA-256, and checked against the database on every call: the
user ends a connection under *Connected apps* and it stops at once. Refresh tokens
are replaced on use, and one that comes back after its replacement ends the
connection. Only an account with a confirmed email address can connect an app.

A connection carries scopes the user chose on the consent page: reading, saving,
publishing. The consent page is part of the editor and makes its decision with the
session token in a header, not a cookie, so another site cannot approve for the user;
it shows the client's host as this server checked it, and says so when the name is
only what the client claimed.

What to know:

- **The tools run no script.** A version published through MCP has not been test-run
  by the server, where the editor's Publish dialog runs it first. A broken script
  gives a broken configurator page, not code execution here.
- **A client's name is not verified** unless it is identified by a metadata document
  (then its host is). A registered client can call itself anything; the redirect URI
  is what an approval is bound to.
- **Client metadata documents are fetched by the server** when a client identifies
  itself by URL: https only, public addresses only, no redirects, 64 KB, 5 seconds.
  The DNS-rebinding gap described under the asset proxy applies here too.
- **Rate limits are in-process**, like the others: per address on the OAuth routes,
  per connection on `/mcp`.
- **The model in the chat runs in the user's browser.** `show_model` hands a script to a
  page the client shows in a sandboxed frame on an origin of its own
  (`apps/server/src/mcp/app/viewer.ts`, `apps/editor/src/apps/mcp-app`). The page holds
  no login: it gets the user's own components in the tool's result, loads its files from
  `/mcp-app/*`, and reads the public library (`GET /scripts/{published,shared}/*`,
  `/components/*`, `/modules`, a module's docs and bundle) with CORS open to every origin
  (`isOpenToAnyOrigin` in `config.ts`). Those answer the same to anyone without a token;
  a browser sends no cookie to them, and a token is only what a caller already holds.
  Server runs (`/scripts/published/execute`) and module calls stay with this origin.
- **Views of the model are kept in memory** (`report_views`, `look_at_model`): per user,
  the last ten shown models, one sheet each (3 MB at most), for the assistant's turn.

### The asset proxy

`GET /proxy?url=` is intentionally unauthenticated so browser scripts can
`$import()` remote assets that CORS would otherwise block. It validates against
SSRF (rejecting loopback, private, link-local, CGNAT and multicast targets,
re-checking every redirect hop), caps the response size, times out, and rate
limits per IP.

The upstream `Content-Type` is echoed verbatim, because the importer uses it as the
format signal — so the response is instead declawed on the way out: `nosniff`,
`Content-Security-Policy: default-src 'none'; sandbox`, and
`Content-Disposition: attachment`. Together those mean a proxied HTML or SVG
document downloads rather than renders if it is ever navigated to, and cannot
execute script or claim our origin if it is framed. `fetch()` — how every real
consumer reads this route — is unaffected. This matters because in the recommended
single-host deployment the API answers on the *app's own* origin, whose CSP must
allow `'unsafe-eval'` and `'unsafe-inline'` for the Runner.

Residual gaps, tracked as open issues: the DNS lookup used for validation is not
the one `fetch` ultimately connects with, so a DNS-rebinding race is possible; and
the IPv6 blocklist uses prefix string matching rather than proper prefix-length
checks. Set `SERVER_PROXY_ALLOWLIST` to close this down if you do not need
arbitrary hosts.

## Deployment checklist

- [ ] `SERVER_JWT_SECRET` set to a real random value (`openssl rand -base64 48`).
      The server refuses to boot in production without it.
- [ ] `SERVER_EXECUTION_AUTHORS` left empty unless you truly need server-side
      execution.
- [ ] `SERVER_EXECUTION_VALIDATED` left unset unless you intend to run
      admin-validated scripts for anonymous callers, and you have someone reading
      script code before validating it.
- [ ] `REDIS_PASW` set **in the repo-root `.env`** — that is where compose reads
      it from, and without it the root `docker-compose.yml` starts Redis with
      `--requirepass ""`, i.e. no password. Compose only warns; it does not fail.
- [ ] `SERVER_SEED_TEST_USER` **not** set in production, so the `test` account is
      never created.
- [ ] `FRONTEND_URL` set to your real origin; it drives the CORS allowlist and the
      links in outgoing email.
- [ ] `SERVER_PROXY_ALLOWLIST` considered.
- [ ] `POSTGRES_PASW` set **in the repo-root `.env`**, like `REDIS_PASW` above — the
      `postgres` container refuses to initialise without a password, and the api's
      `SERVER_DATABASE_URL` is built from it.
- [ ] **5432 is not published to the internet.** The shipped compose binds it to
      `127.0.0.1` only; developers reach it through `pnpm db tunnel` (ssh). Changing
      that line to `"5432:5432"` puts the whole script library on the public internet
      behind one password.
- [ ] Database backups arranged outside the app, with PostgreSQL's own tools
      (`pg_dump -Fc` from the `postgres` container) or your host's snapshots. Do
      **not** copy the `pg_data` volume out from under a running server: that is a
      torn cluster, and it will not be obvious until you try to restore it.
