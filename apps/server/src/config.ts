/**
 * config.ts — typed environment config. Each entry point imports ./env first, which
 * loads the repository's one .env (at the root) before this module is used.
 *
 * Convention: the one frontend-facing setting is grouped under FRONTEND;
 * everything else is BACKEND and prefixed `SERVER_` in the environment.
 */

import { resolveModulesDir } from './modules/discoverRoots';

const isProduction = process.env.NODE_ENV === 'production';

/** Where the installed script modules are, and how we worked that out. Resolved
 *  once at import: it stats a handful of directories, and every consumer —
 *  ModuleHost, the boot log, `admin:modules --list` — must agree on the answer. */
const modulesDir = resolveModulesDir(process.env.SERVER_MODULES_DIR);

// Legacy file-based execution-result cache (execution/Library.ts) reads these
// from the environment directly. They are no longer part of the documented
// .env — keep dev defaults so instantiating that class never throws.
process.env.LIBRARY_PATH ??= './data/cache';
process.env.LIBRARY_URL ??= `http://localhost:${process.env.SERVER_PORT ?? 4100}`;

/** In production a real secret is mandatory; in dev we fall back to a fixed
 *  value so `pnpm dev` boots with no `.env`. Tokens signed with it are not
 *  secure — never run production without a real SERVER_JWT_SECRET.
 *
 *  Resolved lazily (see the `jwtSecret` getter below) so that processes which
 *  never mint or verify a token — notably the execution worker — do not need the
 *  secret in their environment at all. Handing it to the worker would put it in
 *  reach of the unsandboxed script Runner. */
let jwtSecretCache: string | undefined;
function jwtSecret(): string {
  if (jwtSecretCache !== undefined) return jwtSecretCache;
  const v = process.env.SERVER_JWT_SECRET;
  if (v) return (jwtSecretCache = v);
  if (isProduction) throw new Error('Missing required environment variable: SERVER_JWT_SECRET');
  console.warn('⚠️  SERVER_JWT_SECRET not set — using an insecure dev default. Set SERVER_JWT_SECRET for production.');
  return (jwtSecretCache = 'dev-insecure-jwt-secret-change-me');
}

export const config = {
  //// FRONTEND ////

  /** Public origin of the frontend app (editor + configurator). Base for
   *  password-reset links and the published configurator URLs stamped on
   *  publish. Defaults to the Vite dev server so `pnpm dev` works with no `.env`. */
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',

  //// BACKEND ////

  port: Number(process.env.SERVER_PORT ?? 4100),
  /** Lazy: only the API process touches this, so the worker can run without it. */
  get jwtSecret(): string { return jwtSecret(); },

  /**
   * Where the script database lives. Postgres either way — the URL only picks the
   * driver (db/client.ts opens it):
   *
   *   postgres://… | postgresql://…   a real PostgreSQL server: the container in
   *                                   docker-compose, or the central instance through
   *                                   an ssh tunnel.
   *   memory://                       PGlite in RAM, gone with the process. What every
   *                                   test file sets, explicitly, so a developer's .env
   *                                   can never point the suite at a shared database.
   *   pglite://<dir> | unset          PGlite on disk under <dir>, relative to apps/server.
   *
   * PGlite is PostgreSQL compiled to WASM, running inside this process: the same
   * dialect, the same schema and the same migrations, with nothing to install. That is
   * the default precisely so that connecting to a database other people also use is
   * always a deliberate act, never something a checkout does on its own.
   */
  databaseUrl: process.env.SERVER_DATABASE_URL ?? 'pglite://./data/pglite',

  /**
   * Browser origins allowed to call this API. `frontendUrl` is always included;
   * SERVER_CORS_ORIGINS adds more (comma-separated) for extra frontends or API
   * consumers. Previously this was `origin: true`, which reflected any origin —
   * so every website on the internet could call every public endpoint.
   *
   * In the recommended same-origin deployment (editor and /api behind one host)
   * no CORS is needed at all and this list is simply unused.
   */
  corsOrigins: [
    process.env.FRONTEND_URL ?? 'http://localhost:5173',
    ...(process.env.SERVER_CORS_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  ],

  /**
   * Server-side script execution (routes/execute.ts → ExecutionWorker → Runner).
   *
   * ⚠️  SECURITY: the Runner compiles script source with `new AsyncFunction` and
   * runs it directly in the worker's Node process — there is no sandbox, so a
   * script gets full Node capability (fs, child_process, network, process.env).
   * In the browser that is contained by the Web Worker boundary; on the server
   * it is not.
   *
   * Therefore this feature is DISABLED BY DEFAULT — BOTH gates below ship off, and
   * either one alone is enough to run a script:
   *
   *   1. `allowedAuthors` (SERVER_EXECUTION_AUTHORS) — a trusted-author allowlist for
   *      authenticated API/batch callers. Coarse: it trusts everything that author ever
   *      publishes, including code they push tomorrow.
   *   2. `allowValidated` (SERVER_EXECUTION_VALIDATED) — the per-script path that backs
   *      published configurators. An admin marks one published version `validated` after
   *      reading its code, and only that version may run. Callers may be ANONYMOUS on
   *      this path (a configurator visitor has no account), which is why it is rate
   *      limited and why the unit of trust is one immutable (fileId, version) code
   *      snapshot rather than a person.
   *
   * Tracking issue: replace with a real isolate (isolated-vm / per-job container)
   * so this can be opened up again.
   */
  execution: {
    allowedAuthors: (process.env.SERVER_EXECUTION_AUTHORS ?? '')
      .split(',')
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
    /** Master switch for the validated-script path. Off ⇒ `published.validated` is inert
     *  and only the author allowlist can reach the executor. */
    allowValidated: process.env.SERVER_EXECUTION_VALIDATED === '1',
    /**
     * Where the EXECUTION WORKER can reach this API. Stamped into the job by
     * routes/execute.ts as the run's assetProxyUrl / componentLibraryUrl / moduleApiUrl,
     * so a server-side run can resolve `$import()` assets, `$component('./name')` from the
     * author's shared library, and gated module bundles — all things the browser client
     * fills in for itself (see apps/editor/src/services/execution-service.ts).
     *
     * This is NOT frontendUrl and NOT a public URL: the worker is a separate container on
     * the internal network, so under the shipped docker-compose it must be
     * `http://api:4100`. The localhost default only fits a worker running on the host.
     * Only the api service needs it — the worker just uses what arrives in the job.
     */
    internalApiUrl: process.env.SERVER_INTERNAL_API_URL ?? `http://localhost:${process.env.SERVER_PORT ?? 4100}`,
    /** Wall-clock cap on a single script run, so `while(true){}` can't pin the worker. */
    timeoutMs: Number(process.env.SERVER_EXECUTION_TIMEOUT_MS ?? 60_000),
    /** How long the worker serves a Google Sheet a run reads from memory before it fetches
     *  it again, in the background (execution/SheetContent.ts). A changed sheet shows in runs
     *  after at most this, plus one fetch. */
    contentTtlMs: Number(process.env.SERVER_EXECUTION_CONTENT_TTL_MS ?? 60_000),
    /**
     * Per-IP cap on the execute route. This is the only route that runs unsandboxed code
     * for an unauthenticated caller, so it is also the only one where a bare loop of
     * requests costs real CPU. Keyed on request.ip, which is only meaningful because
     * trustProxy is set in index.ts — behind Caddy without it, every client shares one
     * bucket. Generous by default: a configurator legitimately re-runs on every slider
     * move (debounced to ~1 run per 300ms client-side).
     */
    rateLimit: {
      max: Number(process.env.SERVER_EXECUTION_RATE_LIMIT ?? 30),
      timeWindow: process.env.SERVER_EXECUTION_RATE_WINDOW ?? '1 minute',
    },
  },

  /**
   * Gated script modules (routes/modules.ts → ModuleHost). See modules/README.md.
   *
   * Modules are built and distributed OUTSIDE this repository and cloned into
   * `modules/`, where each is `<id>/{manifest.json,bundle.js|server.js}`. With
   * none installed the whole feature is inert: `dir` resolves to empty, `GET
   * /modules` returns [], and the server behaves exactly as it does today. That
   * is what lets this repository stand alone as open source.
   *
   * Server-runtime modules are loaded into worker threads rather than the API
   * event loop — they are expected to be long-running and CPU-bound, and a worker
   * thread's terminate() actually enforces a timeout (unlike the script-execution
   * timeout, which a synchronous loop can starve; see ExecutionWorker).
   */
  modules: {
    /**
     * Directory of installed modules. Empty ⇒ feature disabled.
     *
     * May name SEVERAL directories, comma- or colon-separated, scanned in order with the
     * first definition of an id winning. One was enough while every module lived in a single
     * private repository; an open-source module gets its own repository checked out
     * alongside, and the backend has to see both.
     *
     * **Usually left unset**: with no `SERVER_MODULES_DIR` the roots are discovered under
     * the checkout's `modules/` overlay (see modules/discoverRoots.ts), which is where a
     * module repository is cloned anyway — so installing one takes no configuration, and a
     * checkout with none installed stays exactly as inert as before. Set the variable to
     * override that (a deployment holding modules elsewhere), or to `off` to load nothing
     * even though something is installed.
     */
    dir: modulesDir.dir,
    /** 'env' | 'discovered' | 'off' | 'none' — reported at boot and by
     *  `admin:modules --list`, so "why can the server not see my module" has a
     *  visible answer rather than an inferred one. */
    dirSource: modulesDir.source,
    /**
     * Development mode: watch `dir` and re-scan on change, serve bundles
     * uncached, and publish a content revision so the editor and the runner can
     * tell a rebuild apart from the version it already has.
     *
     * Defaults ON outside production, because the alternative is a stale bundle
     * that looks like a working one: bundles are served immutable, so without
     * this a rebuilt module keeps running the old code through reloads and
     * restarts alike, with nothing to indicate why.
     */
    dev: process.env.SERVER_MODULES_DEV
      ? /^(1|true|yes)$/i.test(process.env.SERVER_MODULES_DEV)
      : process.env.NODE_ENV !== 'production',
    /** Wall-clock cap on one server-module call, enforced by terminating the thread. */
    callTimeoutMs: Number(process.env.SERVER_MODULES_CALL_TIMEOUT_MS ?? 60_000),
    /** Max concurrently-running module worker threads. */
    poolSize: Number(process.env.SERVER_MODULES_POOL_SIZE ?? 2),
    /** How long a user's module entitlements are cached in memory (UserService.hasModule).
     *  Bounds how late a revoke from the admin CLI takes effect. 0 disables the cache. */
    entitlementTtlMs: Number(process.env.SERVER_MODULES_ENTITLEMENT_TTL_MS ?? 30_000),
    /** `keepAlive` modules: how long a user's warm worker thread may sit idle before it is terminated. */
    warmIdleMs: Number(process.env.SERVER_MODULES_WARM_IDLE_MS ?? 120_000),
    /** `keepAlive` modules: max warm worker threads alive at once (least recently used is evicted). */
    warmMax: Number(process.env.SERVER_MODULES_WARM_MAX ?? 8),
    /** Per-user rate limit on module calls: max requests within the window. */
    rateLimit: Number(process.env.SERVER_MODULES_RATE_LIMIT ?? 60),
    /** Rate-limit window in ms. */
    rateWindowMs: Number(process.env.SERVER_MODULES_RATE_WINDOW_MS ?? 60_000),
  },

  /**
   * Asset proxy (routes/proxy.ts) — lets browser scripts `$import()` remote
   * assets (SVG/GeoJSON/STL/…) that CORS would otherwise block. Open but
   * guarded: SSRF checks, a size cap, a request timeout and a per-IP rate limit.
   * All env-overridable. `allowlist` (comma-separated hostnames) is optional;
   * when set, only those hosts may be proxied.
   */
  proxy: {
    /** Max response size in bytes (default 5 MB). */
    maxBytes: Number(process.env.SERVER_PROXY_MAX_BYTES ?? 5 * 1024 * 1024),
    /** Upstream request timeout in ms. */
    timeoutMs: Number(process.env.SERVER_PROXY_TIMEOUT_MS ?? 10_000),
    /** Max redirect hops to follow (each revalidated against SSRF rules). */
    maxRedirects: Number(process.env.SERVER_PROXY_MAX_REDIRECTS ?? 4),
    /** Per-IP rate limit: max requests within the window. */
    rateLimit: Number(process.env.SERVER_PROXY_RATE_LIMIT ?? 60),
    /** Rate-limit window in ms. */
    rateWindowMs: Number(process.env.SERVER_PROXY_RATE_WINDOW_MS ?? 60_000),
    /** How long an answer is kept and served again, in ms (0: never kept). */
    cacheMs: Number(process.env.SERVER_PROXY_CACHE_MS ?? 5 * 60_000),
    /** Largest answer kept, in bytes (default 512 KB: suggestions, a plot's CityJSON). */
    cacheMaxBytes: Number(process.env.SERVER_PROXY_CACHE_MAX_BYTES ?? 512 * 1024),
    /** Most answers kept at once. */
    cacheEntries: Number(process.env.SERVER_PROXY_CACHE_ENTRIES ?? 500),
    /** Optional comma-separated hostname allowlist (empty = allow any public host). */
    allowlist: (process.env.SERVER_PROXY_ALLOWLIST ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  },

  /**
   * Per-IP rate limits on the credential endpoints (/auth/login, /auth/register,
   * /auth/forgot-password, /auth/reset-password, /auth/resend-verification).
   * There was previously no limiting at all, leaving password brute-force and
   * reset-mail bombing wide open.
   *
   * Keyed on request.ip, which is only meaningful because trustProxy is set in
   * index.ts — behind Caddy without it, every client shares one bucket.
   */
  authRateLimit: {
    max: Number(process.env.SERVER_AUTH_RATE_LIMIT ?? 10),
    timeWindow: process.env.SERVER_AUTH_RATE_WINDOW ?? '5 minutes',
  },

  /** Per-IP rate limit on POST /feedback, which anonymous visitors may call. */
  feedbackRateLimit: {
    max: Number(process.env.SERVER_FEEDBACK_RATE_LIMIT ?? 10),
    timeWindow: process.env.SERVER_FEEDBACK_RATE_WINDOW ?? '10 minutes',
  },

  /** Per-IP rate limit on POST /orders: product orders from a configurator, which
   *  anonymous visitors send (plans/PROJECTS.md). */
  orderRateLimit: {
    max: Number(process.env.SERVER_ORDER_RATE_LIMIT ?? 10),
    timeWindow: process.env.SERVER_ORDER_RATE_WINDOW ?? '10 minutes',
  },
  /** Orders one configurator takes in 24 hours; beyond it the form says to try tomorrow.
   *  The form is public, so this caps what can land in one author's inbox. */
  ordersPerConfiguratorPerDay: Number(process.env.SERVER_ORDERS_PER_CONFIGURATOR_PER_DAY ?? 200),

  /**
   * Gated fulfillments (routes/fulfillments.ts): a configurator visitor asks for files by
   * email, or to unlock a download (signed-in, listed users, access code). Public, so rate
   * limited per IP; emailed ones also cost a server run, so they are capped per
   * configurator per day, and an email larger than `maxEmailBytes` is not sent (Mailgun
   * takes 25 MB per message).
   */
  fulfillments: {
    rateLimit: {
      max: Number(process.env.SERVER_FULFILLMENT_RATE_LIMIT ?? 10),
      timeWindow: process.env.SERVER_FULFILLMENT_RATE_WINDOW ?? '10 minutes',
    },
    /** The download ping of free downloads: cheap, counted once per visitor and day. */
    downloadRateLimit: {
      max: Number(process.env.SERVER_FULFILLMENT_DOWNLOAD_RATE_LIMIT ?? 60),
      timeWindow: process.env.SERVER_FULFILLMENT_DOWNLOAD_RATE_WINDOW ?? '10 minutes',
    },
    emailsPerConfiguratorPerDay: Number(process.env.SERVER_FULFILLMENT_EMAILS_PER_CONFIGURATOR_PER_DAY ?? 100),
    maxEmailBytes: Number(process.env.SERVER_FULFILLMENT_MAX_EMAIL_BYTES ?? 20 * 1024 * 1024),
  },

  /**
   * Deliveries (plans/PROJECTS.md): what a professional sends a client — the frozen files
   * of one configuration behind a link. The files are made in the professional's browser
   * and stored here; they are only ever served through the delivery's link, so revoking it
   * takes them offline too. Every verified user can send deliveries, so mail to strangers
   * is capped per sender, and the disk per sender.
   */
  deliveries: {
    path: process.env.SERVER_DELIVERY_PATH ?? './data/deliveries',
    maxFileBytes: Number(process.env.SERVER_DELIVERY_MAX_FILE_BYTES ?? 25 * 1024 * 1024),
    maxDeliveryBytes: Number(process.env.SERVER_DELIVERY_MAX_BYTES ?? 60 * 1024 * 1024),
    /** All of one professional's delivery files together. */
    quotaBytes: Number(process.env.SERVER_DELIVERY_QUOTA_BYTES ?? 2 * 1024 * 1024 * 1024),
    sendPerHour: Number(process.env.SERVER_DELIVERY_SEND_PER_HOUR ?? 10),
    sendPerDay: Number(process.env.SERVER_DELIVERY_SEND_PER_DAY ?? 50),
    /** Accounts younger than a day: registering to send spam should not pay. */
    newAccountSendPerDay: Number(process.env.SERVER_DELIVERY_NEW_ACCOUNT_SEND_PER_DAY ?? 5),
  },
  /**
   * A project's dossier (services/ProjectFileStore.ts): files the professional uploads to
   * keep with a project and can attach to a delivery. Private: served only to them, and to
   * a client only as a copy inside a delivery.
   * ⚠️  `path` must be a persistent volume in production, as for deliveries.
   */
  projectFiles: {
    path: process.env.SERVER_PROJECT_FILE_PATH ?? './data/project-files',
    maxFileBytes: Number(process.env.SERVER_PROJECT_FILE_MAX_BYTES ?? 25 * 1024 * 1024),
    /** All of one professional's dossier files together. */
    quotaBytes: Number(process.env.SERVER_PROJECT_FILE_QUOTA_BYTES ?? 2 * 1024 * 1024 * 1024),
  },
  /**
   * Script assets (services/ScriptAssetStore.ts, routes/assets.ts): images an author uploads
   * for their scripts' documents (the static pages of a manual, a logo) and `$import()`s.
   * Public by URL, content-addressed and immutable: `{urlPrefix}/{author}/{name}-{hash}.{ext}`.
   * A persistent volume in production, like thumbnails.
   */
  scriptAssets: {
    path: process.env.SERVER_SCRIPT_ASSET_PATH ?? './data/script-assets',
    urlPrefix: process.env.SERVER_SCRIPT_ASSET_URL_PREFIX ?? '/assets',
    /** One file. A page of a manual with its drawings embedded is 1-3 MB as SVG. */
    maxFileBytes: Number(process.env.SERVER_SCRIPT_ASSET_MAX_BYTES ?? 10 * 1024 * 1024),
    /** All of one author's assets together. */
    quotaBytes: Number(process.env.SERVER_SCRIPT_ASSET_QUOTA_BYTES ?? 500 * 1024 * 1024),
  },
  /** Per-IP rate limit on the client's side of a delivery (the page and its files). */
  deliveryRateLimit: {
    max: Number(process.env.SERVER_DELIVERY_RATE_LIMIT ?? 120),
    timeWindow: process.env.SERVER_DELIVERY_RATE_WINDOW ?? '1 minute',
  },
  /** Per-IP rate limit on a client's response (accept, decline, request changes). */
  respondRateLimit: {
    max: Number(process.env.SERVER_RESPOND_RATE_LIMIT ?? 20),
    timeWindow: process.env.SERVER_RESPOND_RATE_WINDOW ?? '10 minutes',
  },

  /** Project activity (plans/PROJECTS.md): opens, downloads and responses of clients and
   *  the professional's own actions. Kept this long, then purged (ProjectStore.purgeEvents). */
  events: {
    retentionDays: Number(process.env.SERVER_EVENTS_RETENTION_DAYS ?? 365),
  },

  /**
   * Signals (src/signals): errors and a few events, routed by type (src/signals/rules.ts) to
   * Umami, to the `signals` table and to an email to the team. Every part is inert until it is
   * configured: no Umami URL and website id, no Umami; no address, alerts and the daily report
   * are only printed to the console.
   */
  signals: {
    /** Where the API reaches Umami, e.g. https://umami.archiyou.com. */
    umamiUrl: (process.env.SERVER_UMAMI_URL ?? '').replace(/\/$/, ''),
    /** The Umami website the platform's events go to ("Archiyou platform"). */
    umamiWebsiteId: process.env.SERVER_UMAMI_WEBSITE_ID ?? '',
    /** An Umami API key, only to read view counts for the daily report's failure rates. */
    umamiApiKey: process.env.SERVER_UMAMI_API_KEY ?? '',
    /** Who gets alerts and the daily report: comma-separated addresses. */
    to: (process.env.SERVER_SIGNALS_EMAIL ?? '').split(',').map((a) => a.trim()).filter(Boolean),
    /** Hour of the day (UTC) after which the report on yesterday goes out. */
    reportHourUtc: Number(process.env.SERVER_SIGNALS_REPORT_HOUR ?? 6),
    retentionDays: Number(process.env.SERVER_SIGNALS_RETENTION_DAYS ?? 90),
    /** Alert emails in one hour at most; the rest are only counted, in the report. */
    alertMaxPerHour: Number(process.env.SERVER_SIGNALS_ALERT_MAX_PER_HOUR ?? 10),
    /** Per-IP rate limit on POST /signals, which anonymous visitors call: every page opened is
     *  a request, and an office shares one address. */
    rateLimit: {
      max: Number(process.env.SERVER_SIGNALS_RATE_LIMIT ?? 120),
      timeWindow: process.env.SERVER_SIGNALS_RATE_WINDOW ?? '10 minutes',
    },
  },

  /**
   * Links (`/go/<key>`, routes/links.ts). `baseUrl` is what a link starts with; unset, it is
   * the origin the editor reached the API on (behind Caddy the app's own domain, which routes
   * /go/* here; in dev the API itself). A link may only point at `targets` (URL prefixes),
   * so an Archiyou link can never send anyone to a page of someone else's choosing.
   */
  links: {
    baseUrl: process.env.SERVER_LINKS_BASE_URL || null,
    targets: ['https://docs.google.com/', 'https://drive.google.com/'],
    /** A link still pending after this was never finished: the editor making it is gone. */
    pendingMs: 15 * 60_000,
    /** Per IP, on reserving and setting links (signed in). */
    writeRateLimit: {
      max: Number(process.env.SERVER_LINKS_RATE_LIMIT ?? 120),
      timeWindow: '10 minutes',
    },
    /** Per IP, on following them (anyone). */
    readRateLimit: {
      max: Number(process.env.SERVER_GO_RATE_LIMIT ?? 300),
      timeWindow: '1 minute',
    },
  },

  /**
   * Connected apps (plans/AI_CONNECT.md): the OAuth routes an AI client signs in through
   * (routes/oauth.ts) and the MCP endpoint it then calls (routes/mcp.ts).
   */
  ai: {
    /**
     * The origin clients reach those routes on, and the OAuth issuer. In production the
     * app's own domain: Caddy sends /mcp, /oauth/token and the /.well-known documents here.
     * In development this server itself, as there is no Caddy in front.
     */
    publicUrl: (process.env.SERVER_AI_PUBLIC_URL
      ?? (isProduction ? (process.env.FRONTEND_URL ?? 'http://localhost:5173') : `http://localhost:${process.env.SERVER_PORT ?? 4100}`)).replace(/\/+$/, ''),
    /** The sandbox probe (mcp/app/probe.ts): tools that measure what a host's pages may run,
     *  for trying a new AI client. Off unless asked for, as users have no use for them. */
    probe: process.env.SERVER_AI_PROBE === 'on',
    /** Seconds. A code is exchanged at once; an access token is renewed by the client. */
    codeTtl: 60,
    accessTtl: Number(process.env.SERVER_AI_ACCESS_TTL ?? 3600),
    refreshTtl: Number(process.env.SERVER_AI_REFRESH_TTL ?? 60 * 24 * 3600),
    /** A refresh token used again within this many seconds of its replacement is a retry
     *  after a lost answer, not a theft: it gets new tokens instead of ending the grant. */
    refreshRetryGrace: 10,
    /** Reading a client's metadata document. */
    clientDocument: { maxBytes: 64 * 1024, timeoutMs: 5000, cacheMs: 24 * 3600_000 },
    /** A client that registered itself and was never used is forgotten after this many days. */
    unusedClientDays: 30,
    /** Per IP, on the routes anyone can call (token, register, revoke, the documents). */
    rateLimit: {
      max: Number(process.env.SERVER_AI_OAUTH_RATE_LIMIT ?? 120),
      timeWindow: '1 minute',
    },
    /** Per IP, on registering a client: rarely needed, and each one is a row. */
    registerRateLimit: { max: 20, timeWindow: '1 hour' },
    /** Per grant, on the MCP endpoint. */
    mcpRateLimit: {
      max: Number(process.env.SERVER_AI_MCP_RATE_LIMIT ?? 240),
      timeWindow: '1 minute',
    },
    /** The most text one tool answer carries (a script's code, a docs page). */
    maxResultChars: 60_000,
  },

  /**
   * Maximum request body size. Fastify's default is 1 MiB, which script bodies were
   * already approaching (code + params + presets) — a 413 on publish is not a failure
   * mode worth having. (Thumbnails travel as their own `image/png` body, see plugin.ts.)
   */
  bodyLimitBytes: Number(process.env.SERVER_BODY_LIMIT_BYTES ?? 4 * 1024 * 1024),

  /**
   * Script thumbnails: PNG renders of the model made in the BROWSER — after a run in the
   * editor, after a share/publish, or backfilled from the browser page (server-side
   * execution is disabled — see `execution` above) — written here as files and served
   * statically at `/thumbnails/`. Filenames are content-addressed, so the URL changes
   * whenever the picture does and `Cache-Control: immutable` is always correct.
   *
   * ⚠️  `path` must be a persistent volume in production, or thumbnails vanish on redeploy
   * while the DB still points at them (clients fall back to a placeholder icon).
   */
  /**
   * Snapshots of the product sheet for make.db() (services/MakeDbStore.ts): added by
   * `pnpm admin:makedb add <file>`, given to runs as content. A persistent volume in production.
   */
  makedb: {
    path: process.env.SERVER_MAKEDB_PATH ?? './data/makedb',
  },

  /**
   * Records (routes/records.ts): what signed-in visitors publish through a configurator's
   * `record` fulfillment, read by runs as datasets. Publishing is rate limited per IP and a
   * record's tables are capped in size; reading a dataset is public, so limited too.
   */
  records: {
    rateLimit: {
      max: Number(process.env.SERVER_RECORD_RATE_LIMIT ?? 30),
      timeWindow: process.env.SERVER_RECORD_RATE_WINDOW ?? '10 minutes',
    },
    readRateLimit: {
      max: Number(process.env.SERVER_RECORD_READ_RATE_LIMIT ?? 300),
      timeWindow: process.env.SERVER_RECORD_READ_RATE_WINDOW ?? '10 minutes',
    },
    maxDataBytes: Number(process.env.SERVER_RECORD_MAX_DATA_BYTES ?? 256 * 1024),
  },

  /**
   * Community (routes/community.ts): the public catalogue of open designs. Read by anyone,
   * so limited per IP like the other public reads.
   */
  community: {
    readRateLimit: {
      max: Number(process.env.SERVER_COMMUNITY_READ_RATE_LIMIT ?? 300),
      timeWindow: process.env.SERVER_COMMUNITY_READ_RATE_WINDOW ?? '1 minute',
    },
  },

  /**
   * Contributions (routes/contributions.ts): builds and talk on an open design, sent by anyone
   * without an account. Trust first, so nothing waits for approval; what keeps bots out is
   * here: a limit per IP on posting and on photos, a cap per design and day, and the time a
   * person needs at least to fill in the form. Photos are re-encoded on the server
   * (services/ContributionPhotoStore.ts).
   * ⚠️  `path` must be a persistent volume in production, as for project files.
   */
  contributions: {
    path: process.env.SERVER_CONTRIBUTION_PATH ?? './data/contributions',
    rateLimit: {
      max: Number(process.env.SERVER_CONTRIBUTION_RATE_LIMIT ?? 10),
      timeWindow: process.env.SERVER_CONTRIBUTION_RATE_WINDOW ?? '10 minutes',
    },
    photoRateLimit: {
      max: Number(process.env.SERVER_CONTRIBUTION_PHOTO_RATE_LIMIT ?? 30),
      timeWindow: process.env.SERVER_CONTRIBUTION_PHOTO_RATE_WINDOW ?? '10 minutes',
    },
    reportRateLimit: {
      max: Number(process.env.SERVER_CONTRIBUTION_REPORT_RATE_LIMIT ?? 20),
      timeWindow: process.env.SERVER_CONTRIBUTION_REPORT_RATE_WINDOW ?? '10 minutes',
    },
    /** Contributions one design takes in 24 hours: caps what one form can put in an inbox. */
    perDesignPerDay: Number(process.env.SERVER_CONTRIBUTIONS_PER_DESIGN_PER_DAY ?? 200),
    /** A form sent sooner after it opened is a bot's. */
    minFormMs: Number(process.env.SERVER_CONTRIBUTION_MIN_FORM_MS ?? 3000),
    /** How long the sender's token adds photos; hiding their own stays possible. */
    photoWindowMs: Number(process.env.SERVER_CONTRIBUTION_PHOTO_WINDOW_MS ?? 60 * 60 * 1000),
    /** One photo as uploaded (the browser makes it smaller first; this is the ceiling). */
    maxPhotoBytes: Number(process.env.SERVER_CONTRIBUTION_MAX_PHOTO_BYTES ?? 12 * 1024 * 1024),
    /** Longest side of a stored photo. */
    maxPhotoSide: Number(process.env.SERVER_CONTRIBUTION_MAX_PHOTO_SIDE ?? 2000),
  },

  /**
   * The fediverse (services/federation, plans/COMMUNITY.md M5): one actor for the whole site,
   * `@community@<host of FRONTEND_URL>`, that posts every open design and takes replies as talk.
   * Its URLs are on FRONTEND_URL: the proxy sends `/.well-known/webfinger`,
   * `/.well-known/nodeinfo` and `/ap/*` to this server unchanged (Caddyfile).
   */
  activitypub: {
    /** Only with SERVER_ACTIVITYPUB=on; otherwise the routes answer 404 and nothing is posted.
     *  For one server per database, the one on the public host: what is posted is recorded as
     *  posted, with links to FRONTEND_URL, so a dev server on the shared database would post
     *  localhost links and the public server would then skip those designs. */
    enabled: process.env.SERVER_ACTIVITYPUB === 'on',
    /** The actor's name: `@community@archiyou.com`. */
    handle: process.env.SERVER_ACTIVITYPUB_HANDLE ?? 'community',
    /** How often new versions on /community are looked for, to post. */
    sweepMs: Number(process.env.SERVER_ACTIVITYPUB_SWEEP_MS ?? 60 * 1000),
    /** A version is posted this long after it was published: its preview is uploaded by the
     *  browser right after publishing, and the post should carry it. */
    postDelayMs: Number(process.env.SERVER_ACTIVITYPUB_POST_DELAY_MS ?? 3 * 60 * 1000),
    /** Photos taken from a fediverse reply: at most this many bytes each. */
    maxRemotePhotoBytes: Number(process.env.SERVER_ACTIVITYPUB_MAX_PHOTO_BYTES ?? 12 * 1024 * 1024),
  },

  thumbnails: {
    path: process.env.SERVER_THUMBNAIL_PATH ?? './data/thumbnails',
    /** Public prefix the files are served under. Relative → same origin as the API. */
    urlPrefix: process.env.SERVER_THUMBNAIL_URL_PREFIX ?? '/thumbnails',
    /** Hard cap on a stored thumbnail. A 512px shaded render is 50–200 KB as PNG; this
     *  leaves room for a busy one, not for a photo. Also bounds the `image/png` body. */
    maxBytes: Number(process.env.SERVER_THUMBNAIL_MAX_BYTES ?? 512 * 1024),
    /**
     * JSON Lines diagnostic log for the thumbnail lifecycle — browser generation, what
     * arrived, and why anything was dropped (services/thumbnailLog.ts). Thumbnail
     * failures are silent by design on both ends, so without this "sometimes there is
     * no thumbnail" cannot be investigated at all.
     *
     * Set SERVER_THUMBNAIL_LOG='' to turn it off entirely.
     */
    logPath: process.env.SERVER_THUMBNAIL_LOG ?? './data/logs/thumbnails.log',
    /** Rotate to `.log.1` past this size (one generation kept). 0 ⇒ never rotate. */
    logMaxBytes: Number(process.env.SERVER_THUMBNAIL_LOG_MAX_BYTES ?? 5 * 1024 * 1024),
  },

  /**
   * The fonts documents set lines of Arabic, Japanese and Chinese in (packages/core
   * src/docs/lineFonts.ts): the execution worker reads them from here when a document's text
   * needs one, and the API serves them to the editor, which needs them to make a PDF itself.
   */
  lineFonts: {
    /** Relative to apps/server, the api and worker containers' working dir */
    path: process.env.SERVER_LINE_FONTS_PATH ?? '../../packages/core/assets/line-fonts',
    /** Public prefix the files are served under. Relative → same origin as the API. */
    urlPrefix: '/fonts/lines',
  },

  /**
   * Social cards: what a link crawler (Slack, LinkedIn, WhatsApp, X) sees for a published
   * configurator — Open Graph tags in the page and a 1200×630 preview image
   * (services/SocialCard.ts). Crawlers run no JavaScript, so the SPA shell served for
   * /configurators/* comes from here, with the tags written in, instead of from Caddy.
   */
  social: {
    /** The built SPA shell. Relative to apps/server, the api container's working dir. */
    spaIndexPath: process.env.SERVER_SPA_INDEX ?? '../editor/dist/index.html',
    /** This API as the browser reaches it — the editor build's SERVER_API_BASE_URL —
     *  resolved against frontendUrl for the absolute og:image URL. */
    apiBaseUrl: process.env.SERVER_API_BASE_URL || '/api',
    /** Per-IP limit on rendering cards. A cached card costs nothing; a new one a few ms. */
    rateLimit: {
      max: Number(process.env.SERVER_SOCIAL_RATE_LIMIT ?? 60),
      timeWindow: process.env.SERVER_SOCIAL_RATE_WINDOW ?? '1 minute',
    },
  },

  /**
   * Google Gemini, used to translate a published configurator's end-user-facing copy
   * into the locales in @archiyou/core's TRANSLATION_LOCALES.
   *
   * Runs as a background job after publishing (translation/), never in the request path:
   * the author neither triggers nor waits for it, and every failure is silent — an
   * untranslated configurator still works, in the language it was authored in.
   *
   * With no API key the whole feature is simply off: jobs return immediately. Boot never
   * fails over this (same posture as `mailgun` above).
   */
  gemini: {
    apiKey: process.env.SERVER_GEMINI_API_KEY ?? '',
    /** Stronger than DbBuilder's flash-lite: ten-way UI copy with register and length
     *  constraints is a harder task than structured scraping. */
    model: process.env.SERVER_GEMINI_MODEL ?? 'gemini-2.5-flash',
    timeoutMs: Number(process.env.SERVER_GEMINI_TIMEOUT_MS ?? 60_000),
    /** Refuse to translate a script with more strings than this, so one pathological
     *  configurator cannot burn the budget. */
    maxKeys: Number(process.env.SERVER_GEMINI_MAX_KEYS ?? 400),
    /** Per-author translation jobs allowed per hour. This costs real money per account,
     *  so the bucket is the account — not the IP. */
    maxJobsPerHour: Number(process.env.SERVER_GEMINI_MAX_JOBS_PER_HOUR ?? 20),
  },

  /** Redis/BullMQ for the server-side execution pipeline (ExecutionBroker/Worker). */
  redis: {
    host: process.env.SERVER_REDIS_HOST ?? 'localhost',
    port: Number(process.env.SERVER_REDIS_PORT ?? 6379),
    password: process.env.SERVER_REDIS_PASSWORD || undefined,
  },

  /**
   * Mailgun (transactional email, e.g. password reset). Matches the legacy setup
   * (EU region, mg.archiyou.com). When `key` is empty the EmailService logs the
   * message to the console instead of sending — so dev works with no credentials.
   */
  mailgun: {
    key: process.env.SERVER_MAILGUN_KEY ?? '',
    domain: process.env.SERVER_MAILGUN_DOMAIN ?? 'mg.archiyou.com',
    apiBase: process.env.SERVER_MAILGUN_API_BASE ?? 'https://api.eu.mailgun.net',
    from: process.env.SERVER_EMAIL_FROM ?? 'Archiyou <info@archiyou.com>',
  },

  /**
   * A convenience development account, seeded on boot by userService.seedTestUser().
   * `username` is the script `author` handle used to scope ownership. The defaults
   * let `pnpm dev` work with no `.env` at all.
   *
   * ⚠️  NOT seeded in production. Previously this ran unconditionally on every
   * boot, so a production container came up with a `test` / `test1234` account —
   * publicly known credentials, and `test` is a plausible script-author handle.
   * To seed it deliberately in production, set SERVER_SEED_TEST_USER=true AND an
   * explicit SERVER_TEST_USER_PASSWORD (see `seedTestUser` below).
   */
  testUser: {
    username: (process.env.SERVER_TEST_USER_USERNAME ?? 'test').toLowerCase(),
    email: process.env.SERVER_TEST_USER_EMAIL ?? 'test@archiyou.com',
    password: process.env.SERVER_TEST_USER_PASSWORD ?? 'test1234',
    name: process.env.SERVER_TEST_USER_NAME ?? 'Test User',
  },

  /**
   * Whether to seed the account above. Always on outside production; in
   * production it requires both an explicit opt-in and a real password, so the
   * default credentials can never reach a live instance.
   */
  seedTestUser:
    // On PGlite the database belongs to this checkout alone, so seeding it is free.
    // Against a shared Postgres it is not: every dev machine would otherwise write
    // `test` / `test1234` — publicly known credentials, and `test` is a plausible
    // author handle — into the database production reads. There it takes the same
    // explicit opt-in production has always needed.
    (!isProduction && !/^postgres(ql)?:\/\//i.test(process.env.SERVER_DATABASE_URL ?? ''))
    || (process.env.SERVER_SEED_TEST_USER === 'true' && !!process.env.SERVER_TEST_USER_PASSWORD),
};

/** Any http(s) origin on the loopback host, whatever the port. */
const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Whether a browser Origin may call this API (see plugin.ts).
 *
 * The explicit allowlist always wins. On top of it, DEVELOPMENT accepts any
 * loopback origin regardless of port: Vite silently moves to the next free port
 * (5174, 5175, …) when 5173 is taken — e.g. a second dev server, or a stale one
 * still holding it — and the mismatch surfaces in the browser as an opaque
 * "No 'Access-Control-Allow-Origin' header" on the login preflight, which looks
 * like the server being down rather than a port change. Production is unaffected:
 * there it stays strictly FRONTEND_URL + SERVER_CORS_ORIGINS.
 */
export function isAllowedOrigin(origin: string): boolean {
  if (config.corsOrigins.includes(origin)) return true;
  return !isProduction && LOCALHOST_ORIGIN.test(origin);
}

/** The routes of connected apps (routes/oauth.ts, routes/mcp.ts) that clients call directly,
 *  the files of the app the MCP server shows in a conversation (routes/mcpApp.ts), which a
 *  host loads from a sandbox origin of its own, and the public library that app's runs read
 *  other authors' components and script modules from (routes/library.ts, routes/components.ts,
 *  routes/modules.ts: their GET routes, public or with a token the caller sends itself; not
 *  the server runs of /execute or a module's server calls). */
const OPEN_PATHS = /^\/(mcp(\/|\?|$)|mcp-app\/|oauth\/(token|register|revoke)|\.well-known\/(oauth-|openid-configuration)|scripts\/(published|shared)(?!\/execute)(\/|\?|$)|(components|snapshots)\/|modules(\?|$|\/[^/]+\/(docs|[^/]+\/bundle\.js)(\?|$)))/;

/**
 * Whether a route answers every browser origin (see plugin.ts). Only the ones an AI client
 * calls with a token of its own; the consent routes (/oauth/request, /oauth/decision) carry
 * the user's session and stay with the editor's origin.
 */
export function isOpenToAnyOrigin(url: string): boolean {
  return OPEN_PATHS.test(url);
}
