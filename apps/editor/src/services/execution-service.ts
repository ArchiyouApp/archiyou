/**
 * execution-service.ts
 *
 * Thin singleton service that owns script execution and exposes a single
 * `runScript()`. Any component (editor, configurator, fulfillment
 * downloads) can import this without knowing where the work happens.
 *
 * TWO BACKENDS:
 *
 *   local (default) — the Archiyou core Web Worker, created on first use and
 *     reused. Loading it means loading the CAD kernel: ~1.9MB of worker bundle
 *     plus ~14MB of base64-inlined mesh WASM. Fine for the editor, which needs a
 *     kernel anyway.
 *
 *   server — POST /scripts/published/execute/:user/:scriptAndVersion, used by a
 *     published configurator whose version an admin has marked `validated`
 *     (apps/server/src/routes/execute.ts). The kernel is never touched, which is
 *     the entire point: a configurator only needs to show a GLB and some metrics,
 *     and should not download a CAD kernel to do it.
 *
 * The server path is opt-in per page via setServerExecutionTarget(), and it falls
 * back to the local worker if the request cannot be made — so a configurator keeps
 * working when Redis is down or validation has been withdrawn, at the cost of
 * loading the kernel that one time.
 *
 * Both backends return the same RunnerScriptExecutionResult: the server runs the
 * same core Runner and JSON-encodes the result, base64-wrapping binary outputs.
 * The viewer and the download path already unwrap that form.
 *
 * CONTENT. A local run may need content the worker cannot fetch itself: a script runs
 * synchronously, and the worker holds no keys (plans/PROTECTED_CONTENT.md). So this
 * funnel fetches it before the run — what the script is known to need — and, when a
 * run still stops on a module's ContentNeededError (result.needs), fetches that and
 * runs again. Keys are only ever used for the user's own script (secret-manager.ts),
 * and the worker is replaced when a run's ownership differs from the last one's, so
 * nothing one script was given lingers for another.
 *
 * TRUST (plans/SAFE_EXEC.md). A script that is not the user's own runs without their
 * login token and, when the build has a sandbox origin, in a worker on that origin
 * (src/sandbox): a page with no login whose CSP lets no request leave. What it has to
 * fetch it asks the editor (sandbox/bridge.ts), its result is checked before use, and
 * the functions it left for the viewer (handle mappings) are called in the sandbox too.
 */

import { signal } from '@lit-labs/signals';
import type { RunnerWorker as RunnerWorkerType, ParamFramesData, ParamFramesReport } from '@archiyou/core';
import { validateResult } from '@archiyou/core/src/execution/ResultValidator';
import { runScriptFunctionHere, setScriptFunctionEvaluator } from '@archiyou/ui/viewer/handle-param.js';
import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import type { ConsoleMessage } from '@archiyou/core/src/console/types';

import type { ScriptData } from '@archiyou/core/src/ScriptSchema';

import { api, ApiError } from './api.js';
import { authService } from './auth-service.js';
import { ensureModuleCatalog } from './module-service.js';
import { secretManager, type ContentProblem, type RunTrust } from './secret-manager.js';
import { scriptDataOf, isOwnScript, knownNeeds, rememberNeeds } from './content-needs.js';
import { knownCopies, resolveCopies } from './cloud-copies.js';
import { sendSignal } from './signals.js';
import { sandboxOrigin } from '../sandbox/sandbox-frame.js';
import { createSandboxedWorker } from '../sandbox/sandboxed-worker.js';
import { createForeignBridge } from '../sandbox/bridge.js';
import { callInSandbox } from '../sandbox/sandbox-functions.js';

// Base URL of the backend. Same value api.ts/auth-service.ts use; '' → root-relative.
// Feeds two core lookups that have to reach the server on their own: the $import()
// asset proxy, and the shared-library fallback for $component('./name').
const API_BASE_URL = (import.meta.env.SERVER_API_BASE_URL as string | undefined) ?? '';

//// SERVER EXECUTION TARGET ////

/** Which published script server-side runs address. */
export interface ServerExecutionTarget
{
  user: string;
  /** `name` or `name:version`, exactly as it appears in the configurator URL. */
  scriptAndVersion: string;
}

/** A signal so the page can show which backend runs it (the configurator header's Cloud
 *  pill), and see it drop back to the browser when the server path fails. */
const serverTarget = signal<ServerExecutionTarget | null>(null);

/**
 * Route every subsequent runScript() at the server instead of the local worker.
 *
 * Set by <page-published-configurator> when the published version is `validated`.
 * Pass null to go back to the local worker (the fallback path does this itself).
 *
 * Module-level rather than per-request because it is a property of the PAGE, not of
 * a call: the configurator, its fulfillment downloads and anything else running in
 * that page must all agree, and none of those call sites should have to know.
 */
export function setServerExecutionTarget(target: ServerExecutionTarget | null): void
{
  serverTarget.set(target);
}

/** Read inside a SignalWatcher render, this also re-renders when the target changes. */
export function getServerExecutionTarget(): ServerExecutionTarget | null
{
  return serverTarget.get();
}

/** The last foreground run on the server: when it finished, how long the visitor waited
 *  for it (request to result) and how long the script took on the server. Shown in the
 *  configurator header's cloud tooltip. Null until one has run. */
export interface ServerRunTiming
{
  at: number;
  totalMs: number;
  computeMs: number;
}

export const lastServerRun = signal<ServerRunTiming | null>(null);

//// PUBLISHED SCRIPT ////

let publishedScript: string | null = null;

/**
 * The published script this page runs, as `user/scriptAndVersion` — set by
 * <page-published-configurator>, null everywhere else. Module bundles are then requested
 * on the script AUTHOR's entitlement, because the visitor may be signed out
 * (routes/modules.ts on the server). Page-level, for the same reason as the server target.
 */
export function setPublishedScript(ref: string | null): void
{
  publishedScript = ref;
}

//// LOCAL WORKER ////

// Loaded on demand. The import itself is dynamic so a page that only ever executes
// server-side never pulls the core barrel (and its Comlink/worker plumbing) into its
// critical path — `new Worker(...)` inside RunnerWorker.init() is what would fetch
// the kernel chunks.
let workerPromise: Promise<RunnerWorkerType> | null = null;

/** Where the worker lives: in the editor ('own'), or on the sandbox origin ('sandbox'). */
type WorkerPlace = 'own' | 'sandbox';
let workerPlace: WorkerPlace | null = null;

/** Where a run belongs. Someone else's script goes to the sandbox when there is one. */
function placeFor(own: boolean): WorkerPlace
{
  return (!own && sandboxOrigin()) ? 'sandbox' : 'own';
}

/** The API base as the sandbox has to name it: absolute, because a relative address
 *  would mean the sandbox's own origin there. */
function absoluteApiBase(): string
{
  return new URL(API_BASE_URL || '/', location.href).href.replace(/\/+$/, '');
}

async function getWorker(place: WorkerPlace = workerPlace ?? 'own'): Promise<RunnerWorkerType>
{
  if (workerPromise && workerPlace !== place) resetWorker();
  if (!workerPromise)
  {
    workerPlace = place;
    const sandbox = (place === 'sandbox') ? sandboxOrigin() : null;
    workerPromise = import('@archiyou/core').then(({ RunnerWorker }) => sandbox
      ? new RunnerWorker({
        createWorker: () => createSandboxedWorker(sandbox),
        bridge: createForeignBridge({ apiBase: absoluteApiBase(), pageOrigin: location.origin }),
      })
      : new RunnerWorker());
  }
  return workerPromise;
}

/** Tear the worker down; the next run starts a fresh one (and loads the kernel again). */
function resetWorker(): void
{
  const previous = workerPromise;
  workerPromise = null;
  workerPlace = null;
  previous?.then((w) => w.terminate()).catch(() => { /* never started */ });
}

//// SCRIPT FUNCTIONS ////

/** Whether the result on screen is of the user's own script. Null until a run was made. */
let shownRunOwn: boolean | null = null;

// A handle's mapping or a dimension's remap reaches the viewer as source text. The user's
// own is called on the page, as it always was. Someone else's is called in the sandbox,
// and not at all when there is none: on the page it would run with the login in reach.
setScriptFunctionEvaluator(async (call) =>
{
  if (shownRunOwn) return runScriptFunctionHere(call);
  const sandbox = sandboxOrigin();
  if (!sandbox) throw new Error('Functions of a script that is not yours are not run here: this site has no sandbox for them.');
  return callInSandbox(sandbox, call);
});

//// STOPPING ////

/** A run let go of by stopExecution() */
class RunStopped extends Error
{
  override name = 'RunStopped';
}

let stopRuns: () => void = () => undefined;
let stopSignal: Promise<never> = newStopSignal();

/** What the local runs going on race: it rejects when they are stopped */
function newStopSignal(): Promise<never>
{
  const signal = new Promise<never>((_, reject) => { stopRuns = () => reject(new RunStopped('The run was stopped')); });
  signal.catch(() => undefined); // a signal no run raced is no unhandled rejection
  return signal;
}

/**
 * Stop the local runs going on. A script runs synchronously in the worker and cannot be
 * interrupted, so the worker is torn down (the next run starts a fresh one and loads the
 * kernel again), and its runs, whose answer will never come, are let go: runScript()
 * gives them undefined. A run on the server goes on.
 */
export function stopExecution(): void
{
  stopRuns();
  stopSignal = newStopSignal();
  resetWorker();
}

//// CONTENT ////

/** Whether the last local run was of the user's own script. */
let lastRunOwn: boolean | null = null;

/**
 * Keep foreign and own runs apart. Modules live on in the worker between runs (that is
 * what lets them keep a loaded workbook or engine), so a foreign script run after the
 * user's own could read what the user's run was given. A fresh worker cannot.
 */
function separateTrust(trust: RunTrust, d: Partial<ScriptData>): void
{
  // Other people's scripts are kept apart from each other too, by author: what one left
  // in the worker (a global, a patched prototype) could bend the result of the next.
  const from = trust.own ? null : (d.author ?? '');
  if (lastRunOwn !== null && (lastRunOwn !== trust.own || lastRunFrom !== from)) resetWorker();
  lastRunOwn = trust.own;
  lastRunFrom = from;
}

/** Whose script the last local run was of, when not the user's own (see separateTrust). */
let lastRunFrom: string | null = null;

/** A sandboxed run names our server in full: a relative address would mean the sandbox. */
function addressForSandbox(request: RunnerScriptExecutionRequest): void
{
  const absolute = (base: string | undefined) => new URL(base || '/', location.href).href.replace(/\/+$/, '');
  request.assetProxyUrl = absolute(request.assetProxyUrl);
  request.componentLibraryUrl = absolute(request.componentLibraryUrl);
  request.moduleApiUrl = absolute(request.moduleApiUrl);
}

/** Put what could not be fetched in front of the error, so the user reads the fix. */
function explainProblems(result: RunnerScriptExecutionResult, problems: ContentProblem[]): RunnerScriptExecutionResult
{
  if (!problems.length) return result;
  const text = problems.map((p) => p.message).join('\n');
  const [first, ...rest] = result.errors ?? [];
  return {
    ...result,
    errors: [{ ...(first ?? { status: 'error' }), message: `${text}\n\n${first?.message ?? ''}`.trim() } as any, ...rest],
    messages: [...(result.messages ?? []), createErrorConsoleMessage(text)],
  };
}

/**
 * Run locally with the content the script needs. Fetch what is known up front; when the
 * run still stops for content (result.needs), fetch that and run again — three times at
 * most: a workbook can only reveal its imports once it is loaded, and a copy
 * (cloudcalc's cloudcopy(), see cloud-copies.ts) its inputs once it is computed.
 */
async function runLocalWithContent(request: RunnerScriptExecutionRequest): Promise<RunnerScriptExecutionResult>
{
  const d = scriptDataOf(request);
  const trust: RunTrust = { own: isOwnScript(d) };
  separateTrust(trust, d);
  if (placeFor(trust.own) === 'sandbox') addressForSandbox(request);

  const started = performance.now();
  const known = knownNeeds(d);
  if (known.length)
  {
    const { content } = await secretManager.resolve(known, trust);
    request.content = { ...(request.content ?? {}), ...content };
  }
  request.content = { ...(request.content ?? {}), ...knownCopies(d) };
  const steps = [`content ${ms(started)}`];
  const result = await runAgainForNeeds(request, d, trust, 3, steps);
  // Only when a run stopped for content and ran again: where the time of that went.
  if (steps.length > 2) console.info(`runScript(): ${steps.join(' → ')} = ${ms(started)}`);
  return result;
}

async function runAgainForNeeds(request: RunnerScriptExecutionRequest, d: Partial<ScriptData>, trust: RunTrust, triesLeft: number, steps: string[]): Promise<RunnerScriptExecutionResult>
{
  const stopped = stopSignal; // the one of this run: a stop makes a new one
  const place = placeFor(trust.own);
  const worker = await getWorker(place);
  const ran = performance.now();
  const raw = await Promise.race([worker.run(request), stopped]);
  // What a sandboxed run hands back was made by the script: checked before it is used
  const result = (place === 'sandbox') ? validateResult(raw, request) : raw;
  const needs = result?.needs?.content ?? [];
  steps.push(`run ${ms(ran)}${needs.length ? ` (stopped for ${[...new Set(needs.map((n) => n.kind))].join(', ')})` : ''}`);
  if (!needs.length) return result;

  // Sheets are remembered, so the next run has them up front. A copy is not: it is asked
  // with the inputs of one run, and handed on as an answer (knownCopies) once made.
  const sheets = needs.filter((n) => n.kind === 'google-sheet');
  if (sheets.length) rememberNeeds(d, sheets);
  const missing = needs.filter((n) => !request.content?.[`${n.kind}:${n.id}`]);
  const fetching = performance.now();
  const [{ content, problems }, copies] = (missing.length && triesLeft > 0)
    ? await Promise.all([secretManager.resolve(missing, trust), resolveCopies(missing, d, trust)])
    : [{ content: {}, problems: [] as ContentProblem[] }, {}];
  steps.push(`fetched ${ms(fetching)}`);
  if (!Object.keys(content).length && !Object.keys(copies).length) return explainProblems(result, problems); // nothing new: stop, and say why

  request.content = { ...(request.content ?? {}), ...content, ...copies };
  return runAgainForNeeds(request, d, trust, triesLeft - 1, steps);
}

function ms(since: number): string
{
  return `${Math.round(performance.now() - since)} ms`;
}

function formatUnknownError(error: unknown): string
{
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try
  {
    return JSON.stringify(error);
  }
  catch
  {
    return String(error);
  }
}

/** Duck-typed rather than `instanceof`: the class lives behind the dynamic import
 *  above, so it may not have been loaded yet when this runs. */
function isCoreLoadError(error: unknown): error is Error & { details?: string[] }
{
  return error instanceof Error && error.name === 'ArchiyouCoreLoadError';
}

function createErrorConsoleMessage(message: string): ConsoleMessage
{
  return {
    type: 'error',
    time: new Date().toLocaleTimeString(),
    from: 'core',
    message,
  };
}

export function createExecutionFailureResult(
  request: RunnerScriptExecutionRequest,
  error: unknown,
): RunnerScriptExecutionResult
{
  const isLoadError = isCoreLoadError(error);
  const message = [
    formatUnknownError(error),
    ...(isLoadError ? error.details ?? [] : []),
  ].filter(Boolean).join('\n');

  return {
    created: new Date(),
    status: 'error',
    duration: 0,
    request,
    errors: [{
      status: 'error',
      message,
      code: typeof request.script === 'string' ? request.script : (request.script as any)?.code,
    }],
    warnings: isLoadError ? ['Kernel startup failed before script execution began.'] : undefined,
    messages: [createErrorConsoleMessage(message)],
    state: {} as RunnerScriptExecutionResult['state'],
  };
}

//// SERVER EXECUTION ////

interface ExecuteEnvelope
{
  success: boolean;
  error?: string;
  data?: RunnerScriptExecutionResult;
}

/**
 * Run on the server. The script itself is NOT sent — the server loads the published
 * version from its own database, which is the only copy it will trust anyway.
 *
 * Throws on a transport failure so the caller can fall back; a script that ran and
 * failed comes back normally, as a result with status 'error'.
 */
async function runOnServer(
  target: ServerExecutionTarget,
  request: RunnerScriptExecutionRequest,
): Promise<RunnerScriptExecutionResult>
{
  const path = `/scripts/published/execute/${encodeURIComponent(target.user)}/${encodeURIComponent(target.scriptAndVersion)}`;

  const response = await api.post<ExecuteEnvelope>(path, {
    params: request.params,
    preset: request.preset,
    outputs: request.outputs,
    // Presentation only, but omitting it silently renders an imperial configurator
    // in metric — the server has no other way to know.
    unitSystem: request.unitSystem,
    docUnitSystem: request.docUnitSystem,
  });

  if (!response.data)
  {
    // 2xx with no payload: treat as a script/pipeline error rather than a transport
    // one, so we surface it instead of quietly loading a 26MB kernel.
    return createExecutionFailureResult(request, new Error(response.error ?? 'The server returned no result.'));
  }

  return {
    ...response.data,
    // JSON has no Date. Nothing downstream reads this today, but the type says Date
    // and a string here would be a trap for whatever reads it next.
    created: new Date(response.data.created ?? Date.now()),
    // Echo back the request the CALLER made. The server echoes its own, which carries
    // the full stored script and would otherwise replace the caller's view of it.
    request,
  };
}

//// FOREGROUND ACTIVITY ////

// What the background thumbnail work (services/thumbnails.ts) yields to: a run someone is
// waiting on. Counted here, on the one funnel every run goes through, so the thumbnail
// service never has to know who runs scripts. Its own runs pass `background: true` and
// are not counted.
let foregroundRuns = 0;
let lastForegroundRunAt = 0;

/** Is a foreground run (editor, configurator, download) in flight right now? */
export function isExecutionBusy(): boolean
{
  return foregroundRuns > 0;
}

/** When the last foreground run started (epoch ms; 0 when none has). */
export function lastExecutionAt(): number
{
  return lastForegroundRunAt;
}

//// PUBLIC API ////

export interface RunScriptOptions
{
  /** Nobody is waiting on this run (a thumbnail backfill): it is not counted as
   *  foreground activity, so it never holds up the background work's own idle gate. */
  background?: boolean;
  /** Give up after this long and answer with an error result (see RunTimedOut). On the
   *  server the clock covers the whole request; locally it starts once the kernel is
   *  loaded, so a first download on a slow line is not counted. A local run that times
   *  out takes the worker down with it, as stopExecution() does: a script running
   *  synchronously cannot be interrupted any other way. Unset: no limit for the user's
   *  own script (the editor), FOREIGN_RUN_TIMEOUT_MS for someone else's. */
  timeoutMs?: number;
}

/** How long a script that is not the user's own may run when the caller set no limit: it
 *  starts on opening a link, and nobody chose to wait for it. */
export const FOREIGN_RUN_TIMEOUT_MS = 60_000;

/** A run that took longer than RunScriptOptions.timeoutMs */
export class RunTimedOut extends Error
{
  override name = 'RunTimedOut';
  constructor(readonly timeoutMs: number)
  {
    super(`The model took longer than ${Math.round(timeoutMs / 1000)} s to make.`);
  }
}

/** The run, or a RunTimedOut rejection after `ms`; no limit when `ms` is unset. */
function withTimeout<T>(run: Promise<T>, ms: number | undefined): Promise<T>
{
  if (!ms) return run;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new RunTimedOut(ms)), ms); });
  return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Execute a script request — on the server when a target is set, otherwise in the
 * shared local worker (initialising it on first use). Undefined when the run was stopped
 * (stopExecution()).
 */
export async function runScript(request: RunnerScriptExecutionRequest, options: RunScriptOptions = {}): Promise<RunnerScriptExecutionResult | undefined>
{
  if (!options.background)
  {
    foregroundRuns++;
    lastForegroundRunAt = Date.now();
  }
  const own = isOwnScript(scriptDataOf(request));
  const timeoutMs = options.timeoutMs ?? (own ? undefined : FOREIGN_RUN_TIMEOUT_MS);
  try
  {
    const target = serverTarget.get();
    if (target)
    {
      try
      {
        const started = performance.now();
        const result = await withTimeout(runOnServer(target, request), timeoutMs);
        if (!options.background)
        {
          shownRunOwn = own;
          lastServerRun.set({ at: Date.now(), totalMs: performance.now() - started, computeMs: result.duration ?? 0 });
        }
        return result;
      }
      catch (error)
      {
        // Slow is not broken: the server is still the right place, and falling back would
        // load the kernel on top of a run that is already late. Say so; the next run asks
        // the server again. (The request itself goes on; its answer is dropped.)
        if (error instanceof RunTimedOut) return createExecutionFailureResult(request, error);

        // Transport failure: the pipeline is down (503), validation was withdrawn
        // (401/403), we are being throttled (429), or the network is gone. Drop to the
        // local worker and stop trying — retrying per keystroke would just be slow.
        // NOTE a 422 lands here too, which self-heals but would also mask a genuine
        // client/server disagreement about params; check the console if geometry is
        // fine locally but never runs server-side.
        const status = error instanceof ApiError ? ` (HTTP ${error.status})` : '';
        console.warn(
          `runScript(): server-side execution failed${status}; falling back to the local kernel.`,
          error,
        );
        setServerExecutionTarget(null);
        sendSignal({
          type: 'execution.fallback',
          source: 'configurator',
          script: `${target.user}/${target.scriptAndVersion}`,
          message: `Server run refused${status || `: ${(error as Error)?.message ?? 'network error'}`}`,
          data: error instanceof ApiError ? { status: error.status } : undefined,
        });
      }
    }

    try
    {
      // Point $import() at the backend asset proxy unless the caller set one.
      request.assetProxyUrl ??= API_BASE_URL;
      // Let $component('./name') fall back to the author's shared library when the caller
      // linked no local scripts — the published-configurator case. Harmless in the editor:
      // linked workspace scripts always take precedence, so this is never reached there.
      request.componentLibraryUrl ??= API_BASE_URL;

      // Gated script modules. The catalog is cached per user, so this is a no-op
      // after the first call (and warmupWorker() primes it). Locked modules are
      // included on purpose — the runner needs them to explain itself when a
      // script uses one. The token is what lets the runner fetch a gated bundle;
      // the server re-checks entitlement on every such request regardless.
      request.modules ??= await ensureModuleCatalog();
      request.moduleApiUrl ??= API_BASE_URL;
      // The login token goes along with the user's own script only. A run can read its
      // request, so someone else's script would have the visitor's login for the taking.
      if (own) request.authToken ??= (await authService.getToken()) ?? undefined;
      else delete request.authToken;
      if (publishedScript) request.publishedScript ??= publishedScript;

      // The viewer needs the full result (scenegraph/annotations/handles), so use run().
      // The kernel first, outside the time limit (getWorker() is shared, so the run below
      // finds it ready).
      if (timeoutMs) await (await getWorker(placeFor(own))).init();
      const result = await withTimeout(runLocalWithContent(request), timeoutMs);
      if (!options.background) shownRunOwn = own;
      return result;
    }
    catch (error)
    {
      if (error instanceof RunStopped) return undefined;
      if (error instanceof RunTimedOut)
      {
        // The worker is still busy with it and would hold up every run after it
        stopExecution();
        return createExecutionFailureResult(request, error);
      }
      console.error('runScript(): failed:', error);
      return createExecutionFailureResult(request, error);
    }
  }
  finally
  {
    if (!options.background) foregroundRuns--;
  }
}

/**
 * Merge the GLBs of a parameter sweep's frames into one animated GLB, in the local worker
 * (core's mergeParamFrameGlbs), so the main thread loads no glTF library for it.
 */
export async function mergeParamFrames(
  frames: Array<ArrayBuffer>,
  data: ParamFramesData & { values?: Array<Record<string, any>> },
): Promise<{ glb: ArrayBuffer; report: ParamFramesReport }>
{
  const worker = await getWorker();
  return worker.mergeParamFrames(frames, data);
}

/**
 * Pre-warm the local worker without running a script, so the WASM kernel is loaded
 * before the first execution.
 *
 * A NO-OP when a server target is set: warming up is exactly the ~26MB download the
 * server path exists to avoid. Callers can therefore keep calling this
 * unconditionally — <page-configurator> does.
 */
export async function warmupWorker(): Promise<void>
{
  if (serverTarget.get()) return;

  // Fetch the module catalog alongside the kernel so the first run doesn't wait
  // on it. Deliberately not awaited together with a failure path: a missing
  // catalog is not an error (see module-service).
  void ensureModuleCatalog();
  // A page that shows a published script (a configurator) will run someone else's, as far
  // as can be told before the script is here: warm up where that run will be.
  const worker = await getWorker(workerPlace ?? placeFor(lastRunOwn ?? !publishedScript));
  await worker.init();
}
