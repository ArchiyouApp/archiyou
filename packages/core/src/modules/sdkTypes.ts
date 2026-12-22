/**
 *  sdkTypes.ts — GENERATED, do not edit.
 *
 *  A verbatim copy of packages/module-sdk/src/types.ts, which is where the module contract is
 *  authored. It is copied in because that package is internal to the Archiyou monorepo and is
 *  never published, while this one is: importing it by name would leave every published
 *  declaration pointing at a package no consumer can install.
 *
 *  Edit the original, then run:  pnpm --filter @archiyou/core sync:sdk-types
 */

/**
 * types.ts — the contract between Archiyou and a script module.
 *
 * A script module adds one global to the scope a user script runs in (see
 * packages/core/src/runner/Runner.ts). Modules are distributed separately from
 * this repository and may be separately licensed, so this file is the ONLY
 * coupling point between the two: a module compiles against these types and
 * nothing else.
 *
 * Deliberately dependency-free — importing anything from @archiyou/core here
 * would make every module repo depend on the whole engine to typecheck. Where a
 * real core type is wanted, it is modelled structurally (see AyArchiyou) so
 * core's own types stay assignable to it.
 *
 * This file is AUTHORED HERE and MIRRORED into the engine as
 * packages/core/src/modules/sdkTypes.ts, a generated verbatim copy. Core is
 * published to npm and this package is not, so core cannot import it by name
 * without shipping an unresolvable import. After editing this file run
 * `pnpm --filter @archiyou/core sync:sdk-types`; a unit test there fails while
 * the copy is stale.
 */

//// MANIFEST ////

/** Where a module's code actually runs.
 *
 *  'client' — a self-contained ESM bundle imported into the Web Worker that runs
 *  scripts. Fast, offline-capable, methods may be synchronous; but an entitled
 *  user can read the bundle.
 *
 *  'server' — the code never leaves the backend. The script-facing global is a
 *  stub that forwards each call over HTTP. Inside the script worker that call is
 *  SYNCHRONOUS (a worker may block on a request), so a script needs no `await`;
 *  anywhere else the stub returns a Promise. Use this for heavy computation or
 *  anything that should not be distributed.
 *
 *  A server module may additionally ship a small client wrapper — see
 *  AyModuleManifest.client — so the script sees objects with methods rather than
 *  a bag of remote procedures.
 */
export type AyModuleRuntime = 'client' | 'server';

/** One editor-autocomplete entry contributed by a module. Shaped to map directly
 *  onto a CodeMirror Completion (see packages/ui/src/editor/completions.ts) —
 *  modules get autocomplete without this package depending on the editor. */
export interface AyModuleCompletion {
    /** Member name, e.g. 'solve'. */
    label: string;
    /** Short signature shown beside the label, e.g. '(model, loads) => Result'. */
    detail?: string;
    /** Longer description shown in the completion's info panel. */
    info?: string;
    type?: 'method' | 'property' | 'function' | 'class';
    /** Documented parameters, shown one per line in the info panel. Options of an
     *  object parameter are named with a dot: `options.title`. */
    params?: Array<{ name: string; info: string }>;
    /** What it returns, in words — shown as "Returns …". */
    returns?: string;
    /** Example code, shown as code. */
    example?: string;
    /** The name of the type in AyModuleManifest.types that it returns, so the
     *  editor completes what follows: `wb = mod.open(url)` → `wb.` lists the
     *  members of that type. */
    returnsType?: string;
}

/** An output format a client module builds, requested like a built-in one:
 *  `default/model/<format>`. The Runner asks the module declaring it through
 *  AyModule.output(); a run whose script does not declare the module gets an
 *  error naming it. Never part of a `default/model/*` wildcard, which stays the
 *  built-in formats. */
export interface AyModuleOutput {
    /** Lowercase format token, e.g. 'btlx'. Must not be a built-in format. */
    format: string;
    /** Output category; only 'model' for now. */
    category: 'model';
    /** File extension without the dot, e.g. 'btlx'. */
    ext: string;
    /** MIME type of the file, e.g. 'application/xml'. */
    mime: string;
    /** Short name for export menus, e.g. 'BTLx (timber)'. */
    label?: string;
    description?: string;
}

/** A module's manifest.json. Read by the backend at boot and handed to the
 *  runner, which validates it before the module is allowed into a scope. */
export interface AyModuleManifest {
    /** Unique, stable id. Used in URLs and in a user's entitlement list, so
     *  renaming one revokes access for everybody who had it. */
    id: string;
    /** The name the script sees, e.g. `example.solve(...)`. Usually equal to
     *  `id`. Validated against every name the runner already occupies; a module
     *  that would shadow a core global is refused, never silently allowed. */
    global: string;
    /** Human-readable name for the module list in the editor. */
    name: string;
    /** Semver of the module itself. Appears in the bundle URL, so it doubles as
     *  the cache key — bump it to invalidate a deployed bundle. */
    version: string;
    /** Semver RANGE of @archiyou/core this module supports, e.g. '^0.9.0'.
     *  Checked at load time. This is what replaces a pinned submodule SHA:
     *  module and engine live in separate repos, so compatibility has to be
     *  declared rather than inferred from a checkout. */
    engine: string;
    runtime: AyModuleRuntime;
    /** Shown in the editor's module list, including to users who lack access —
     *  so keep it descriptive rather than secret. */
    description?: string;
    docsUrl?: string;
    /** Optional autocomplete entries, merged into the editor for entitled users. */
    completions?: Array<AyModuleCompletion>;
    /** Autocomplete for the objects the module's methods return, by type name —
     *  `{ Workbook: [...] }`. A completion's `returnsType` names one of these. */
    types?: Record<string, Array<AyModuleCompletion>>;
    /**
     * Available to everyone, with no entitlement.
     *
     * The module system exists to gate closed-source capabilities, so gating is the
     * default and this is the deliberate opt-out. An open-source module — one whose
     * source anybody can read and build — has nothing to protect, and requiring an
     * admin grant before it would run made it administratively indistinguishable
     * from a paid one.
     *
     * A public module still appears in the catalog, still declares its `engine`
     * range, and is still refused if its name collides with a core global. The only
     * thing that changes is that `entitled` is true for everybody, so the bundle
     * route and the server-call route stop checking `users.modules`.
     *
     * Set by the DEPLOYMENT, not by the user: manifests live in the installed module,
     * so whoever installs a module decides whether it is public.
     */
    public?: boolean;
    /**
     * Part of the standard library: usable without `$module()`.
     *
     * A normal module is loaded only when the script declares it, so that nothing is
     * fetched by accident and the dependency is written where a reader looks for it. A
     * standard module is one the engine itself leans on (core's `make.offer()` opens
     * the offer template with cloudcalc) and that every script should be able to use as it uses
     * `calc`. The runner then loads it for a run that names its global, or that uses a
     * core feature which needs it (core's STANDARD_MODULE_USES), still before the run
     * and still only then: a script that never touches it pays nothing. `$module()`
     * keeps working, and remains the fix when the name is built dynamically.
     *
     * Standard implies public: it is entitled for everybody, like `public: true`.
     *
     * Set by the DEPLOYMENT, like `public`.
     */
    standard?: boolean;
    /**
     * A `runtime: 'server'` module that ALSO ships a client wrapper bundle.
     *
     * The wrapper is loaded like a client module, but its factory receives the
     * server stub (`{ server }`, see AyModuleFactoryContext) and returns the
     * object the script sees. That is how a server module offers an object API —
     * `wb = mod.open(url); wb.compute(...)` — instead of flat remote calls: the
     * wrapper holds the descriptors and forwards each method to `server.*`.
     *
     * The wrapper is readable by every entitled user, like any client bundle. Keep
     * secrets and heavy code on the server side; the wrapper is ergonomics only.
     * Ignored for `runtime: 'client'`.
     */
    client?: boolean;
    /**
     * Keep this server module's worker thread alive between calls, one per user.
     *
     * By default every call runs in a fresh thread. A module whose start-up is
     * expensive (loading a WASM engine, parsing a workbook) can opt into reuse:
     * module-scope state then survives from one call of a user to the next, so
     * the module must expect that — e.g. re-check that cached data is still
     * fresh. State is never shared between users. The thread is terminated after
     * an idle period, on timeout or crash, and when server.js is rebuilt.
     * Ignored for `runtime: 'client'`.
     */
    keepAlive?: boolean;
    /**
     * The module reads shape recipes (how each shape was made: primitives,
     * transforms, booleans), so a run that loads it records them.
     *
     * Recording costs time and memory on every modeling call, so the Runner only
     * switches it on when something reads it: a recipe export format, or a
     * module with this flag. The recipes are read through `ay.recipes` (see
     * AyArchiyou). Client modules only.
     */
    recipes?: boolean;
    /** Output formats the module builds (see AyModuleOutput). Client modules only;
     *  the module must implement AyModule.output(). */
    outputs?: Array<AyModuleOutput>;
}

/** A manifest as served by `GET /modules`, annotated for the current caller.
 *  Locked modules are listed rather than hidden, so the editor can show what
 *  exists and offer an upgrade path instead of failing mysteriously. */
export interface AyModuleCatalogEntry extends AyModuleManifest {
    entitled: boolean;
    /** True when the module ships a DOCS.md the backend can serve — `GET
     *  /modules/:id/docs`.
     *
     *  DOCS.md rather than README.md: a module's README is written for whoever
     *  builds and deploys it, and mixes the script-facing API with build steps,
     *  environment variables and the reasoning behind its security guards. This
     *  route is PUBLIC, so what it serves has to be the half written for the
     *  person using the module. Splitting the file is what makes that a decision
     *  the module author makes deliberately rather than one the editor makes by
     *  publishing whatever happened to be in the README.
     *
     *  A flag rather than the text itself: documentation is far larger than the
     *  rest of an entry, and the catalog is fetched on every run. The editor uses
     *  it to decide whether a module card offers a "read the docs" affordance at
     *  all, and fetches the markdown only once someone asks for it.
     *
     *  Unrelated to `docsUrl`, which points somewhere else entirely. */
    docs?: boolean;
    /** Content fingerprint of the built module, present only while the backend
     *  runs in module-dev mode.
     *
     *  During development a module is rebuilt many times at the SAME version, so
     *  version alone cannot answer "is this the build I already have". The runner
     *  folds this into its module cache key and into the bundle URL, which is
     *  what makes an edit show up on the next run instead of silently reusing the
     *  previous build. Absent in production, where a version bump is the key. */
    rev?: string;
}

//// CLIENT MODULES ////

/** The back-reference every module receives, giving access to the rest of the
 *  engine (modeler, calc, docs, the active kernel, …).
 *
 *  Structurally compatible with core's `ArchiyouModules`, but typed loosely so
 *  this package stays dependency-free. A module developed inside the workspace
 *  overlay can import core's real types directly if it wants them. */
export interface AyArchiyou {
    console: any;
    modeler: any;
    calc: any;
    docs: any;
    annotator: any;
    interactor: any;
    runner: any;
    materials: any;
    /** The registry itself, so one module can reach another. */
    modules?: any;
    oc?: any;
    meshup?: any;
    /** Read access to shape recipes: `recipeOf(shape)`, `resolveRecipe(...)`,
     *  `classify(...)` and friends (core's Recipe.ts `recipeApi`). Present for runs
     *  that record recipes, i.e. when a loaded module declares `recipes: true`. */
    recipes?: any;
    /** Add a pipeline to the run of the script that declared the module: a named step that runs
     *  when its output is asked for (a document made from it, or the pipeline picked in the
     *  editor), as the script's own `$pipeline(name, fn)` does. What `fn` returns is its output:
     *  shapes and tables by key, and `data` (a JSON object) as `<name>/data/json`. Returns the
     *  core Pipeline. Present in runs from core 0.10 on. */
    pipeline?: (name: string, fn: (mainScope?: any) => any) => any;
    [key: string]: any;
}

/** What AyModule.output() is handed to build a file. */
export interface AyModuleOutputContext {
    /** The run's modeler, the same as `ay.modeler`. */
    modeler: any;
    /** Options from the output path, e.g. `{ holes: true }` for `default/model/btlx?holes=true`. */
    options: Record<string, any>;
    /** Name and version of the script being run, for file headers. */
    script: { name?: string; version?: string };
}

/** What a module is told about the run when warm() is called.
 *
 *  Deliberately not the whole request: a warm-up needs to know how to fetch, not
 *  what the user is modelling. */
export interface AyModuleWarmContext {
    /** Base URL of the Archiyou asset proxy — `${assetProxyUrl}/proxy?url=…`.
     *  Undefined when the run has none, in which case a module that needs the
     *  network should skip its warm-up rather than attempt a direct fetch. */
    assetProxyUrl?: string;
    /** The content the app fetched for this run, keyed by contentKey(kind, id).
     *  Absent when there is none. See AyContentItem. */
    content?: Record<string, AyContentItem>;
    /** The script's code with that of its components: to warm up only what it uses (a module
     *  that preloads from the network can skip it when the code never asks). Present in runs
     *  from core 0.10 on. */
    code?: string;
}

//// CONTENT ////

/** A kind of content a module can ask the app for. 'google-sheet' is a Google
 *  Sheet as an .xlsx export. 'google-sheet-copy' is a copy of one in Google Drive
 *  that the app makes with the user's key (see AyGoogleSheetCopy): the run asks for
 *  it, the app makes it, and the next run gets its address. 'make-db' is a snapshot
 *  of the product sheet that the server keeps (core's make/db), as JSON: its id is
 *  a version ('2026-11-24.1') or 'latest'. 'records' is a dataset of records that
 *  signed-in visitors of a configurator published ($records()), as JSON: its id
 *  is '<keeper>/<dataset>', and it holds the records this run's reader may see. */
export type AyContentKind = 'google-sheet' | 'google-sheet-copy' | 'make-db' | 'records';

/** Content the app fetched BEFORE the run and hands to modules through warm().
 *
 *  A script runs synchronously, and the script worker never holds a key — so it
 *  cannot fetch protected content itself, and it cannot wait for the app to do it
 *  mid-run. The app fetches what a run needs up front: anonymously when the
 *  content is public, with one of the user's own keys when it is the user's own
 *  script. A module reads the bytes; it never sees how they were obtained. */
export interface AyContentItem {
    kind: AyContentKind;
    /** Id within the kind — for 'google-sheet', the spreadsheet id; for
     *  'google-sheet-copy', the id of the need it answers. */
    id: string;
    /** The content. Empty for a 'google-sheet-copy': its answer is `copy`. */
    bytes: ArrayBuffer;
    /** Changes whenever the content does (a hash or a modification time), so a
     *  module may keep what it built from the bytes until it changes. */
    version: string;
    /** The document's title, when the source reports one. */
    title?: string;
    /** How the app got it: anonymously, or with one of the user's keys. */
    via: 'public' | 'key';
    /** Which key, by name — never a value. Set when `via` is 'key'. */
    keyName?: string;
    /** For a 'google-sheet-copy': what came of it. */
    copy?: AyGoogleSheetCopyResult;
}

/** Content a run needed and did not have. A module throws a ContentNeededError
 *  carrying these; the runner returns them as `result.needs`, the app fetches
 *  them, and runs the script again. */
export interface AyContentNeed {
    kind: AyContentKind;
    id: string;
    /** The key the script named for it (`{ key: 'urbuild' }`), if any. A name. */
    key?: string;
    /** 'open': the script asked for it. 'import': content it opened refers to it.
     *  'make.db': the script reckons with the make database. 'records': the script
     *  reads a dataset with $records(). */
    reason?: 'open' | 'import' | 'make.db' | 'records';
    /** For a 'google-sheet-copy': the copy to make. */
    copy?: AyGoogleSheetCopy;
}

export interface AyContentNeeds {
    content?: AyContentNeed[];
}

/** The key of an item in AyModuleWarmContext.content. */
export function contentKey(kind: AyContentKind, id: string): string {
    return `${kind}:${id}`;
}

/** Thrown by a module when the run lacks content it needs. The runner recognises
 *  it by its `needs` (not by class, so a module's own copy of this class works). */
export class ContentNeededError extends Error {
    readonly needs: AyContentNeeds;

    constructor(message: string, needs: AyContentNeeds) {
        super(message);
        this.name = 'ContentNeededError';
        this.needs = needs;
    }
}

/** The needs an error carries, or null. Duck-typed: a module bundles its own copy
 *  of ContentNeededError, so `instanceof` would not match across bundles. */
export function contentNeedsOf(e: unknown): AyContentNeeds | null {
    const content = (e as any)?.needs?.content;
    return Array.isArray(content) && content.length ? { content } : null;
}

/** `error`, carrying the needs of `cause` when it has them: a failure that comes from content
 *  the run was not given (a pipeline that needed the make database) stays one, so the run asks
 *  for the content instead of failing. */
export function withContentNeeds<E extends Error>(error: E, cause: unknown): E {
    const needs = contentNeedsOf(cause);
    if (needs) { (error as any).needs = needs; }
    return error;
}

//// AFTER A RUN ////

/** What a module tells the app about a run, once the script ran.
 *
 *  The app uses `used` to show which of the user's keys a run read with — the
 *  content it was HANDED is not that: the app hands a run what earlier runs of the
 *  script needed. */
export interface AyModuleRunReport {
    /** Keys of the content (contentKey(kind, id)) this run read, out of what
     *  warm() was handed. */
    used?: string[];
}

//// COPIES ////

/** Copy a Google Sheet in Google Drive, next to it, and write values into the copy.
 *
 *  A script runs synchronously and its worker holds no keys, so a module cannot
 *  write to the user's Drive itself: it asks for the copy as content it needs
 *  (kind 'google-sheet-copy'), the app makes it with the user's key, and runs the
 *  script again with the answer. The app copies a sheet once per script: not again
 *  for the same values, and not for other values either unless `force` is set. */
export interface AyGoogleSheetCopy {
    kind: 'google-sheet-copy';
    /** The spreadsheet to copy. */
    id: string;
    /** The key the script named for it (`{ key: 'urbuild' }`), if any. A name. */
    key?: string;
    /** Title of the copy. Without one, the app names it `<sourceTitle>_COPY_<date and time>`. */
    title?: string;
    /** Title of the sheet copied, for that default name. */
    sourceTitle?: string;
    /** Where the copy goes: a folder's URL or id, or a path relative to the sheet's folder
     *  (`'Offers'`, `'Offers/2026'`; made when missing). Default: next to the sheet. */
    folder?: string;
    /** What to write into the copy: A1 ranges with their sheet (`'Inputs'!B2:B4`)
     *  and their values, row by row. Written as values, never as formulas. */
    writes: Array<{ range: string; values: unknown[][] }>;
    /** Give anyone with the link this access to the copy. Off unless the script asks. */
    share?: 'reader' | 'writer';
    /** Copy even when this script copied the sheet before with other values. */
    force?: boolean;
}

/** What came of a copy a run asked for.
 *  - 'copied': made now;
 *  - 'existing': this script copied the sheet with the same values before — that copy;
 *  - 'blocked': it copied the sheet with other values before, and `force` was not set —
 *    no copy, `url` is the earlier one;
 *  - 'failed': no copy; `messages` say why and what to do. */
export interface AyGoogleSheetCopyResult {
    status: 'copied' | 'existing' | 'blocked' | 'failed';
    /** Address of the copy, or of the earlier one when blocked. Null when failed. */
    url: string | null;
    title: string;
    /** For the user, in the order they happened. Empty when there is nothing to say. */
    messages: string[];
}

/** A live client module instance.
 *
 *  Follows the same convention as every built-in Archiyou module: construct
 *  empty, then receive the back-reference via setArchiyou(). The runner builds a
 *  fresh scope per run and calls reset() rather than reconstructing, so a module
 *  holding an expensive resource (a WASM instance, a loaded dataset) keeps it
 *  across runs. */
export interface AyModule {
    /**
     * One-time async setup, awaited right after the factory runs and before the
     * module is ever handed to a script. Load WASM, fetch a dataset, warm a
     * cache here.
     *
     * This is what lets a module's script-facing methods stay SYNCHRONOUS: the
     * expensive async work happens once, up front, while the runner is still
     * preparing — the same trick $import() uses to avoid making user scripts
     * await. Called once per loaded instance, not once per run (that is reset()).
     *
     * Throwing here fails the module cleanly: the script gets a stub explaining
     * why, rather than a half-initialised module.
     */
    init?(): Promise<void>;
    /**
     * Optional async per-run warm-up, awaited BEFORE the script executes.
     *
     * The difference from init() is that this one knows about the run, so it can
     * use the asset proxy — init() fires before the module has any idea which
     * execution it belongs to, and a browser worker cannot fetch a third-party
     * host without going through the proxy.
     *
     * Use it to pull in whatever the script should be able to reach
     * synchronously. Keep it cheap on repeat: it runs on every execution, so
     * cache across runs rather than refetching.
     *
     * Throwing here does NOT fail the run — unlike init(), a warm-up is an
     * optimisation. The error is logged and the module is used as-is.
     */
    warm?(ctx: AyModuleWarmContext): Promise<void>;
    /** Called once per run, before the script executes. */
    setArchiyou(ay: AyArchiyou): void;
    /** Called once per run, after setArchiyou — drop per-run state here. */
    reset?(): void;
    /** Build one of the formats the manifest declares in `outputs`, after the
     *  script ran. Returns the file (text or bytes), or null when the model has
     *  nothing to write in this format. */
    output?(format: string, ctx: AyModuleOutputContext): string | Uint8Array | null | Promise<string | Uint8Array | null>;
    /** What this run read and offers, asked once the script ran successfully.
     *  See AyModuleRunReport. Keep per-run state for it, and drop it in reset(). */
    report?(): AyModuleRunReport;
    /** The script-facing API. Anything else on the object is callable from a
     *  user script as `<global>.<name>(...)`. */
    [key: string]: any;
}

/** What a client bundle's factory is handed when constructed. */
export interface AyModuleFactoryContext {
    /** For the wrapper of a hybrid module (AyModuleManifest.client): the
     *  server-module stub. Every member access is a call to the server's
     *  `methods` — synchronous inside the script worker, a Promise elsewhere.
     *  Absent for an ordinary client module. */
    server?: any;
}

/** A client bundle's default export. A plain client module ignores the context. */
export type AyModuleFactory = (ctx?: AyModuleFactoryContext) => AyModule;

//// SERVER MODULES ////

/** One callable method of a server module. Arguments and the return value cross
 *  the network as JSON, so both must be JSON-serializable. */
export type AyServerModuleMethod = (args: any) => Promise<any> | any;

/** A server bundle's default export. Only the names in `methods` are reachable
 *  from a script — an explicit allowlist, so nothing else on the module is
 *  exposed by accident. */
export interface AyServerModule {
    methods: Record<string, AyServerModuleMethod>;
}

//// AUTHORING HELPERS ////

/** Identity function that pins the type of a client module's default export, so
 *  mistakes surface in the module's own build rather than at load time. */
export function defineModule(factory: AyModuleFactory): AyModuleFactory {
    return factory;
}

/** Identity function that pins the type of a server module's default export. */
export function defineServerModule(mod: AyServerModule): AyServerModule {
    return mod;
}
