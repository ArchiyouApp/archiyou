/**
 * state/core.ts — the core workspace state.
 *
 * Everything every page/component needs: the user, the active script, all
 * latest scripts, and execution status (executing + result). Param definitions
 * and presets live ON the active `Script` (canonical model); the editor authors
 * them (see editor.ts) and the configurator derives from them.
 *
 * Scripts are constructed exclusively via `Script.fromData()`. The active
 * script (`editorScript`) is also represented in the `scripts` collection
 * with the **same JS instance** (matched by `fileId`) — so in-place edits to
 * the active script automatically show up in the list without copying.
 */

import { signal, computed } from '@lit-labs/signals';

import { Script } from '@archiyou/core/src/Script';
import { makeManifest, sameManifest } from '@archiyou/core/src/execution/manifest';
import type { RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import type { ModelMode } from '@archiyou/core/src/modeler/types';
import type { ScriptData } from '@archiyou/core/src/execution/types';
import { uuid4 } from '@archiyou/core/src/utils';

import { EDITOR_START_SCRIPT } from '../settings';
import type { UserState, WorkspaceCoreState } from './types';
import { scenegraph, reconcileScenegraph, setInteractiveShapes, applyManagedParamsAndPresets, applyManagedValues, clearSceneState } from './editor';
import { applyManagedBehaviours, evaluateParamBehaviours } from './param-behaviours';
import { currentUser, authService, onAccountChange } from '../services/auth-service.js';
import { syncCreate, syncSaveActive, syncSaveNow, syncDelete, syncManifest, flushPendingSave, cancelPendingSaves } from '../services/scripts-sync.js';
import { splitStoredCopy, setBaseOfCopy, storedCopy } from './sync-base.js';

//// LOCAL STORAGE ////

// Every account has its own space in this browser: its scripts and the one it has open, under
// `archiyou:editor:scripts:@<handle>` and `archiyou:editor:script:@<handle>`; signed out, the
// space is 'anonymous'. Until December 2026 one collection held the scripts of whoever signed
// in, so after a change of account the other account's (older) copies were still listed, and
// linked as components of its scripts. _splitLegacyCollection() moves that collection into the
// spaces, once; nothing is deleted before it is in a space.
const SCRIPT_STORAGE_KEY  = 'archiyou:editor:script';   // + ':' + space; on its own: the legacy one
const SCRIPTS_STORAGE_KEY = 'archiyou:editor:scripts';  // idem
/** The space in use. Being there also says the legacy collection was split */
const SPACE_STORAGE_KEY = 'archiyou:editor:space';
const ANONYMOUS_SPACE = 'anonymous';
const UNITS_FOLLOW_MODEL_KEY = 'archiyou:editor:units-follow-model';

/** The space of an account: '@handle' (a handle has no '@'), or 'anonymous' */
function _spaceOf(account: string | null | undefined): string
{
  return account ? `@${account.toLowerCase()}` : ANONYMOUS_SPACE;
}

/** The space in use: chosen at load (_initialSpace), changed with the account (_switchSpace) */
let _space = ANONYMOUS_SPACE;
/** The legacy collection could not be split (storage full): one collection for all, as before */
let _legacyMode = false;

function _activeKey(space = _space): string
{
  return _legacyMode ? SCRIPT_STORAGE_KEY : `${SCRIPT_STORAGE_KEY}:${space}`;
}

function _listKey(space = _space): string
{
  return _legacyMode ? SCRIPTS_STORAGE_KEY : `${SCRIPTS_STORAGE_KEY}:${space}`;
}

function _readJson(key: string): any
{
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
  catch { return null; }
}

/** The author of stored script data, or null */
function _authorOf(data: any): string | null
{
  return (typeof data?.author === 'string' && data.author) ? data.author.toLowerCase() : null;
}

/** The starter script as it comes, never edited: not worth moving into an account */
function _isUntouchedStarter(data: any): boolean
{
  return !_authorOf(data) && data?.code === EDITOR_START_SCRIPT.code;
}

/** Move the legacy collection (one for every account) into the spaces, once: each script into
 *  its author's space, those without an author (made signed out, never synced) into the
 *  anonymous one, which the next account to sign in takes over (_adoptAnonymous). The open
 *  script goes into the space it was open in. The legacy keys go only when all spaces are
 *  written; when storage is full, nothing changes and the editor keeps the legacy collection. */
function _splitLegacyCollection(): void
{
  try
  {
    if (localStorage.getItem(SPACE_STORAGE_KEY)) return;
  }
  catch { _legacyMode = true; return; }

  const stored = _readJson(SCRIPTS_STORAGE_KEY);
  const list = (Array.isArray(stored) ? stored : []).filter((d: any) => d && typeof d === 'object');
  const active = _readJson(SCRIPT_STORAGE_KEY);
  const activeData = (active && typeof active === 'object' && !Array.isArray(active.params)) ? active : null;

  // The space the browser was in: signed in, the account whose scripts these are (the author
  // of the open script when it is one of the collection's, else the most frequent author)
  const authors = list.map(_authorOf).filter(Boolean) as string[];
  const frequent = authors.reduce((best: string | null, a) =>
    (!best || authors.filter(x => x === a).length > authors.filter(x => x === best).length) ? a : best, null);
  const activeIsOwn = !!activeData && list.some((d: any) => d.fileId && d.fileId === activeData.fileId);
  const current = !authService.isAuthenticated() ? ANONYMOUS_SPACE
    : _spaceOf((activeIsOwn ? _authorOf(activeData) : null) ?? frequent);

  const spaces = list.reduce((all: Map<string, any[]>, d: any) =>
  {
    const space = _spaceOf(_authorOf(d));
    all.set(space, [...(all.get(space) ?? []), d]);
    return all;
  }, new Map<string, any[]>());

  const written: string[] = [];
  try
  {
    [...spaces].forEach(([space, scripts]) =>
    {
      localStorage.setItem(`${SCRIPTS_STORAGE_KEY}:${space}`, JSON.stringify(scripts));
      written.push(`${SCRIPTS_STORAGE_KEY}:${space}`);
    });
    if (active)
    {
      // the legacy shapes (a code string, flat params) stay as they are: the loader reads them
      const space = (activeData && _authorOf(activeData) && spaces.has(_spaceOf(_authorOf(activeData))))
        ? _spaceOf(_authorOf(activeData)) : current;
      localStorage.setItem(`${SCRIPT_STORAGE_KEY}:${space}`, JSON.stringify(active));
      written.push(`${SCRIPT_STORAGE_KEY}:${space}`);
    }
    localStorage.setItem(SPACE_STORAGE_KEY, current);
    localStorage.removeItem(SCRIPTS_STORAGE_KEY);
    localStorage.removeItem(SCRIPT_STORAGE_KEY);
  }
  catch (err)
  {
    written.forEach(key => { try { localStorage.removeItem(key); } catch { /* as it was */ } });
    console.warn('core.ts: could not give each account its own scripts in this browser (storage full?); one collection for all, as before', err);
    _legacyMode = true;
  }
}

/** The space to start in: the one last in use while signed in, else the anonymous one. The
 *  server's answer on who is signed in comes later, and changes it when it differs */
function _initialSpace(): string
{
  if (_legacyMode || !authService.isAuthenticated()) return ANONYMOUS_SPACE;
  try { return localStorage.getItem(SPACE_STORAGE_KEY) ?? ANONYMOUS_SPACE; }
  catch { return ANONYMOUS_SPACE; }
}

/** An account that signs in takes over what was made signed out in this browser (as when the
 *  editor had one collection: its pull sends them up). The untouched starter stays. */
function _adoptAnonymous(space: string): void
{
  if (_legacyMode || space === ANONYMOUS_SPACE) return;
  try
  {
    const anonymous = _readJson(_listKey(ANONYMOUS_SPACE)) ?? [];
    const adopt = anonymous.filter((d: any) => d?.fileId && !_authorOf(d) && !_isUntouchedStarter(d));
    if (adopt.length === 0) return;

    const own = _readJson(_listKey(space)) ?? [];
    const ownIds = new Set(own.map((d: any) => d.fileId));
    localStorage.setItem(_listKey(space), JSON.stringify([...own, ...adopt.filter((d: any) => !ownIds.has(d.fileId))]));

    // the script open while signed out stays open, unless the account has its own open
    const anonymousActive = _readJson(_activeKey(ANONYMOUS_SPACE));
    const adoptedActive = adopt.find((d: any) => d.fileId === anonymousActive?.fileId);
    if (adoptedActive && !localStorage.getItem(_activeKey(space)))
    {
      localStorage.setItem(_activeKey(space), JSON.stringify(anonymousActive));
    }

    const adoptedIds = new Set(adopt.map((d: any) => d.fileId));
    localStorage.setItem(_listKey(ANONYMOUS_SPACE), JSON.stringify(anonymous.filter((d: any) => !adoptedIds.has(d.fileId))));
    if (adoptedActive) localStorage.removeItem(_activeKey(ANONYMOUS_SPACE));
  }
  catch (err)
  {
    console.warn('core.ts: could not move the scripts made signed out into the account', err);
  }
}

/** The canonical data payload for a fresh editor script. */
function _freshScriptData(): Record<string, any>
{
  return EDITOR_START_SCRIPT;
}

/** Build a fresh Script via the sanctioned factory; fall back to a
 *  minimal `{ code }` payload if param validation fails so the editor
 *  never boots with a null active script. */
function _freshScript(): Script
{
  const script = Script.fromData(_freshScriptData());
  if (script) return script;

  console.warn('core.ts: fresh script failed to validate with default params; falling back to code-only payload');
  const fallback = Script.fromData({ name: EDITOR_START_SCRIPT.name, code: EDITOR_START_SCRIPT.code });
  if (!fallback) throw new Error('core.ts: _freshScript() — even the code-only fallback failed to validate.');
  return fallback;
}

/** Whether the active script at startup came from localStorage (a returning
 *  browser) vs. the built-in starter (a fresh one). Snapshotted once at
 *  module load — used to explain deep-link failures to the user (see
 *  `wasActiveScriptRestored`). */
let _restoredFromStorage = false;

/** Load the persisted active script from localStorage (handles legacy shapes). */
function _loadPersistedScript(): Script
{
  try
  {
    const raw = localStorage.getItem(_activeKey());
    if (!raw) return _freshScript();
    _restoredFromStorage = true;

    const data = JSON.parse(raw);

    // Legacy: plain code string
    if (typeof data === 'string')
    {
      const s = Script.fromData({ name: EDITOR_START_SCRIPT.name, code: data });
      return s ?? _freshScript();
    }

    // Legacy: { code, params: [...] } — old flat params are incompatible, drop them
    if (Array.isArray(data.params))
    {
      const s = Script.fromData({
        name: EDITOR_START_SCRIPT.name,
        code: data.code ?? EDITOR_START_SCRIPT.code,
      });
      return s ?? _freshScript();
    }

    // Canonical ScriptData, stored with the server version it was made from (sync-base.ts)
    const { data: copy, base } = splitStoredCopy(data);
    const loaded = Script.fromData(copy);
    if (loaded instanceof Script) setBaseOfCopy(loaded, base);
    return (loaded instanceof Script) ? loaded : _freshScript();
  }
  catch { return _freshScript(); }
}

/** Until October 2026 every script the editor opened was stamped `units: 'metric'`, which
 *  now reads as a deliberate override of the model's own system (see state/units.ts).
 *  Removed once per browser, before anything loads. 'imperial' was only ever picked by
 *  hand, so it stays. */
function _clearLegacyUnitStamps(): void
{
  try
  {
    if (localStorage.getItem(UNITS_FOLLOW_MODEL_KEY)) return;
    const unstamp = (d: any) =>
    {
      if (d && typeof d === 'object' && d.units === 'metric') delete d.units;
      return d;
    };
    const active = localStorage.getItem(SCRIPT_STORAGE_KEY);
    if (active) localStorage.setItem(SCRIPT_STORAGE_KEY, JSON.stringify(unstamp(JSON.parse(active))));
    const list = JSON.parse(localStorage.getItem(SCRIPTS_STORAGE_KEY) ?? 'null');
    if (Array.isArray(list)) localStorage.setItem(SCRIPTS_STORAGE_KEY, JSON.stringify(list.map(unstamp)));
    localStorage.setItem(UNITS_FOLLOW_MODEL_KEY, '1');
  }
  catch { /* storage unavailable or unreadable – the loaders cope on their own */ }
}

/** Load the persisted scripts collection (best-effort: skips invalid entries). */
function _loadPersistedScripts(): Script[]
{
  try
  {
    const raw = localStorage.getItem(_listKey());
    if (!raw) return [];

    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];

    const out: Script[] = [];
    for (const entry of data)
    {
      const { data: copy, base } = splitStoredCopy(entry);
      const s = Script.fromData(copy);
      if (s) { setBaseOfCopy(s, base); out.push(s); }
    }
    return out;
  }
  catch { return []; }
}

/** Persist the active script. Cheap — runs on every keystroke.
 *  `sync: false` keeps it in this browser: for what is not an edit of the user (opening a
 *  script, the values a run of the script sets itself), so a copy that was not edited here
 *  never goes back to the server over a newer version. */
export function saveActive(opts: { sync?: boolean } = {}): void
{
  try
  {
    const script = editorScript.get();
    if (!script) return;
    localStorage.setItem(_activeKey(), JSON.stringify(storedCopy(script)));
    if (opts.sync === false) return;
    // Never mirror a foreign (read-only) script back to our own account.
    if (_scriptIsForeign(script)) return;
    // Mirror to the server (debounced + no-op when anonymous).
    syncSaveActive(script);
  }
  catch { /* storage unavailable – silently ignore */ }
}

/** Persist the scripts collection. Only call on lifecycle events
 *  (archive / open / delete) to avoid serialising the whole library
 *  on every keystroke. */
export function saveCollection(): void
{
  try
  {
    const list = scripts.get();
    localStorage.setItem(_listKey(), JSON.stringify(list.map(s => storedCopy(s))));
  }
  catch { /* storage unavailable – silently ignore */ }
}

/** Persist active + collection (`sync: false`: in this browser only, see saveActive). */
export function saveCore(opts: { sync?: boolean } = {}): void
{
  saveActive(opts);
  saveCollection();
}

//// SIGNALS ////

/** User state, derived from the auth service's `currentUser` signal so the
 *  whole app reacts to sign-in/out through one source of truth. */
export const userState = computed<UserState>(() => {
  const u = currentUser.get();
  return u
    ? { anonymous: false, id: u.id, email: u.email, name: u.name, avatarUrl: u.avatarUrl, isAdmin: u.isAdmin === true }
    : { anonymous: true, id: null, email: null, name: null, avatarUrl: null, isAdmin: false };
});

// Hydration: load collection first, then active, then ensure the active
// script is represented in the collection (upsert by fileId in memory) so
// the on-disk collection's possibly-stale twin gets corrected on next save.
_clearLegacyUnitStamps();
_splitLegacyCollection();
_space = _initialSpace();
_adoptAnonymous(_space);
const _initialScripts = _loadPersistedScripts();
const _initialActive  = _loadPersistedScript();

/** True when this browser already had a saved script (the editor is showing
 *  it — deep-link failures leave it untouched). False on a fresh browser,
 *  where the editor is instead showing the built-in starter script. */
export const wasActiveScriptRestored = _restoredFromStorage;
{
  // Keep the "active is represented in the collection" invariant — but not for a
  // foreign (read-only) script restored as active, which must stay out of "My
  // Scripts".
  const idx = _initialScripts.findIndex(s => s.fileId === _initialActive.fileId);
  if (idx >= 0) _initialScripts[idx] = _initialActive;
  else if (!_scriptIsForeign(_initialActive)) _initialScripts.push(_initialActive);
}

// `equals: () => false` — every `.set()` notifies, even when the script
// reference hasn't changed. We mutate the active Script in place (code,
// metadata, params…) and call `editorScript.set(script)` to broadcast;
// without this, the polyfill's default `Object.is` check would suppress
// the notification and watchers would never see the new content.
export const editorScript     = signal<Script | null>(_initialActive, { equals: () => false });
export const scripts          = signal<Script[]>(_initialScripts);
export const executing        = signal<boolean>(false);
export const executionResult  = signal<RunnerScriptExecutionResult | null>(null);

/** The document the Documents tool shows, by name; null (or a name the script does not
 *  have) is its first. A run makes only this document: each document runs its own pipeline,
 *  so making all of them made the tool slow to open. Session-only. */
export const selectedDoc      = signal<string | null>(null);

/** The document to show of these names (from the run's meta): the picked one, else the first */
export function docToShow(names: string[]): string | undefined
{
  const picked = selectedDoc.get();
  return (picked && names.includes(picked)) ? picked : names[0];
}

/** How the editor makes the outputs of its open tools that the result on screen lacks (the
 *  document just picked). The page registers it. */
let _toolOutputsFiller: (() => void) | null = null;

export function registerToolOutputsFiller(filler: (() => void) | null): void
{
  _toolOutputsFiller = filler;
}

/** Show this document in the Documents tool, made by a run of its own if the result has
 *  not got it yet */
export function selectDoc(name: string): void
{
  selectedDoc.set(name);
  _toolOutputsFiller?.();
}

/** Per-statement execution mode: run the script statement-by-statement so a single
 *  failure halts with a partial model instead of losing the whole run, and each
 *  statement is timed (see the Profiling tool). Toggled in the Run options menu.
 *  Session-only, like `executing`/`executionResult`. */
export const perStatement     = signal<boolean>(true);

/** Automatic execute: re-run the script automatically a short delay after code
 *  changes (and on load / unit flip). When off, the user runs manually via the
 *  Run button. Toggled in the Run options menu. Session-only. */
export const autoRun          = signal<boolean>(true);

/** Geometry kernel for the next run: the fast, robust mesh kernel (meshup/csgrs) or the
 *  accurate BREP kernel (cadrs). Toggled in the Run options menu, applied per whole
 *  run — a script cannot switch mid-way.
 *
 *  Session-only, deliberately: this is a testing/comparison switch, not a property of the
 *  script (unlike units, which live on the Script). Note the brep kernel loads a ~7MB WASM
 *  on first use, so the first brep run is slower. */
export const kernel           = signal<ModelMode>('mesh');

/** The pipeline whose output the viewer shows and Export exports: 'default' is the model,
 *  any other a `$pipeline` of the script (drawings, a cutting plan). Picked with the chip
 *  next to the Run button. Session-only, like `kernel`; goes back to 'default' when the
 *  script no longer has it. */
export const activePipeline   = signal<string>('default');

/** The animations baked into the model on screen, as the GLB path asks for them
 *  (`animations=`): 'declared' while the Animation tool is open, the names a published
 *  configurator's link or page asks for ('flyin,build'). Null, the run bakes none, which is
 *  what keeps a run that does not animate as fast as before. Session-only, like
 *  `activePipeline`. */
export const bakeAnimations   = signal<string | null>(null);

/** The output path of the GLB the viewer shows for a pipeline. A pipeline's own
 *  annotations go into its GLB: the viewer's annotations from result.state are the model's.
 *  The model's carries the script's animations while the Animation tool is open. */
export function pipelineModelPath(pipeline: string): string
{
  if (pipeline !== 'default') return `${pipeline}/model/glb?annotations=true`;
  const animations = bakeAnimations.get();
  return animations ? `default/model/glb?animations=${animations}` : 'default/model/glb';
}

/** A model output path ('default/model/dxf?annotations=true') for the active pipeline */
export function forActivePipeline(path: string): string
{
  return path.replace(/^default\//, `${activePipeline.get()}/`);
}

/** How the editor runs the script for a few outputs on request (a table as its HTML page),
 *  with the code and parameter values on screen, after the run going on. The result is not
 *  shown: it is the caller's. The page registers it; a tool calls it without knowing how a
 *  run is put together. */
/** `asWritten`: without the output language (Documents tool), as the script writes it: what is
 *  published as the source of its translations */
export type OutputRunOptions = { asWritten?: boolean };
export type OutputRunner = (outputs: string[], options?: OutputRunOptions) => Promise<RunnerScriptExecutionResult | undefined>;
let _outputRunner: OutputRunner | null = null;

export function registerOutputRunner(runner: OutputRunner | null): void
{
  _outputRunner = runner;
}

/** A run of the script for just these output paths ('offerdoc/tables/offerte/html') */
export function runOutputs(outputs: string[], options: OutputRunOptions = {}): Promise<RunnerScriptExecutionResult | undefined>
{
  if (!_outputRunner) return Promise.reject(new Error('runOutputs(): no editor to run the script'));
  return _outputRunner(outputs, options);
}

/** Combined view — use when you need the full core shape. */
export const core = computed<WorkspaceCoreState>(() => ({
  user:      userState.get(),
  script:    editorScript.get(),
  scripts:   scripts.get(),
  executing: executing.get(),
  result:    executionResult.get(),
}));

/** The currently active script. */
export const selectedScript = computed(() => editorScript.get());

//// EDITOR MODE (read / edit) ////

/** True when `s` belongs to someone else — a shared script opened from the
 *  library. Such scripts are read-only: they must be forked before editing and
 *  are never mirrored back to the signed-in user's account. Before auth
 *  resolves (`me` still null) a script that carries both an author and shared
 *  metadata is treated as foreign so we never leak edits upstream. */
function _scriptIsForeign(s: Script | null): boolean
{
  if (!s) return false;
  const me = currentUser.get()?.id ?? null;
  if (s.author && me && s.author !== me) return true;
  if (s.author && !me && !!s.shared) return true;
  return false;
}

/** 'read' for a foreign shared script, 'edit' otherwise. Reactive: recomputes
 *  when the active script or the signed-in user changes. */
export const editorMode = computed<'read' | 'edit'>(() =>
  _scriptIsForeign(editorScript.get()) ? 'read' : 'edit',
);

/** Convenience flag for components/guards. */
export const isReadOnly = computed<boolean>(() => editorMode.get() === 'read');

//// MUTATIONS ////

/** Trigger reactivity after mutating the active script in place. */
export function bumpScript(): void
{
  editorScript.set(editorScript.get());
}

/** Trigger reactivity after mutating the scripts array in place. */
export function bumpScripts(): void
{
  scripts.set([...scripts.get()]);
}

/** Upsert a script into the collection by fileId (mutates the array). */
function _upsertScript(s: Script): void
{
  const list = scripts.get();
  const idx = list.findIndex(x => x.fileId === s.fileId);
  if (idx >= 0) list[idx] = s;
  else          list.push(s);
}

/** Archive the given script into the collection (no-op for null). Foreign
 *  (read-only) scripts are never archived — they must not appear in "My
 *  Scripts" nor be synced to the user's account. */
function _archiveScript(s: Script | null): void
{
  if (!s) return;
  if (_scriptIsForeign(s)) return;
  _upsertScript(s);
  bumpScripts();
}

/** Make another script the active one. The run of the script left behind goes with it, so
 *  the viewer and the tools show nothing of it while the new one has not run yet. */
function _activate(script: Script): void
{
  if (editorScript.get()?.fileId !== script.fileId) clearExecutionResult();
  editorScript.set(script);
}

/** Archive current active, create a fresh default script, set as active. */
export function createNewScript(): Script
{
  _archiveScript(editorScript.get());

  const fresh = _freshScript();
  _upsertScript(fresh);   // also represent the new active in the collection
  _activate(fresh);
  bumpScripts();
  saveActive();
  saveCollection();
  syncCreate(fresh);
  return fresh;
}

function _normalizeImportedScriptName(name?: string): string | undefined
{
  const base = name?.trim().toLowerCase();
  return base ? base : undefined;
}

function _uniqueImportedScriptName(name?: string): string | undefined
{
  const normalized = _normalizeImportedScriptName(name);
  if (!normalized) return undefined;
  if (!isScriptNameTaken(normalized)) return normalized;

  const importBase = normalized.endsWith('-imported')
    ? normalized
    : `${normalized}-imported`;

  if (!isScriptNameTaken(importBase)) return importBase;

  let index = 2;
  while (isScriptNameTaken(`${importBase}-${index}`))
  {
    index++;
  }
  return `${importBase}-${index}`;
}

/** Import ScriptData-like payload as a new local editor script.
 *  The imported script always gets fresh local ids so it never overwrites an
 *  existing script by identity. Returns the opened Script or null if invalid. */
export function importScriptFromData(data: Record<string, any>): Script | null
{
  const validated = Script.fromData(data);
  if (!validated) return null;

  const importedData = validated.toData() as Record<string, any>;
  const importedName = _uniqueImportedScriptName(importedData.name);

  const localScript = Script.fromData({
    ...importedData,
    id: uuid4(),
    fileId: uuid4(),
    name: importedName,
  });

  if (!localScript) return null;

  _archiveScript(editorScript.get());
  _upsertScript(localScript);
  _activate(localScript);
  bumpScripts();
  saveActive();
  saveCollection();
  syncCreate(localScript);

  return localScript;
}

/** Open a script from the collection by fileId.
 *  Archives the current active first; the opened script stays in the list. */
export function openScript(fileId: string): Script | null
{
  const list = scripts.get();
  const target = list.find(s => s.fileId === fileId);
  if (!target) return null;

  _archiveScript(editorScript.get());   // ensure current is in the list
  _activate(target);
  saveActive({ sync: false });          // opening is not an edit: nothing to send to the server
  saveCollection();
  return target;
}

/** Open a shared script fetched from the library as the active script. If it
 *  belongs to another user it opens read-only (see editorMode); it is not added
 *  to "My Scripts" and never synced. Returns the opened Script or null. */
export function openSharedScript(data: Record<string, any>): Script | null
{
  const script = Script.fromData(data);
  if (!script) return null;

  _archiveScript(editorScript.get());   // ensure current (if editable) is in the list
  _activate(script);
  saveActive();                         // local persistence only — sync is skipped for foreign
  return script;
}

/** Fork the active script into a new, editable script owned by the current user.
 *  Copies the code/params/metadata under a fresh fileId+id, clears sharing/
 *  publishing/version, and selects it. The name is kept as-is (uniqueness is by
 *  author namespace). Returns the forked Script or null. */
export function forkScript(): Script | null
{
  const source = editorScript.get();
  if (!source) return null;

  const data = source.toData() as Record<string, any>;
  const me = currentUser.get()?.id;

  const fork = Script.fromData({
    ...data,
    id:        uuid4(),
    fileId:    uuid4(),
    author:    me,           // owned by the forking user (undefined when anonymous)
    version:   null,         // a fork starts unversioned
    shared:    null,         // not shared
    published: null,         // not published
    created:   null,
    updated:   null,
  });
  if (!fork) return null;

  _archiveScript(source);    // no-op if the source was foreign/read-only
  _upsertScript(fork);
  editorScript.set(fork);
  bumpScripts();
  saveActive();
  saveCollection();
  syncCreate(fork);
  return fork;
}

/** Remove a script from the collection by fileId. If it was the active one,
 *  fall back to the next entry or a fresh script. */
export function deleteScriptById(fileId: string): void
{
  const list = scripts.get();
  const filtered = list.filter(s => s.fileId !== fileId);
  scripts.set(filtered);

  const active = editorScript.get();
  if (active && active.fileId === fileId)
  {
    if (filtered.length > 0)
    {
      _activate(filtered[filtered.length - 1]);
    }
    else
    {
      const fresh = _freshScript();
      _upsertScript(fresh);
      _activate(fresh);
      bumpScripts();
    }
    saveActive();
  }

  saveCollection();
  syncDelete(fileId);
}

/** Create a new empty script and select it. Returns the new script.
 *  Kept as a thin alias for backwards compatibility. */
export function createScript(_name?: string): Script
{
  return createNewScript();
}

/** Replace the active script. */
export function setScript(script: Script | null): void
{
  editorScript.set(script);
  saveActive();
}

/** Update the code of the active script and persist it. */
export function updateScriptCode(code: string): void
{
  const script = editorScript.get();
  if (!script) return;
  script.code = code;
  script.updated = new Date();
  saveActive();
  editorScript.set(script);
}

/** Bring back the code, params and presets of a stored version of the active script.
 *  The save still waiting for its debounce goes out first, so the state from just before
 *  the restore keeps a row of its own; the restore itself is saved as a checkpoint, which
 *  the server never merges away. Undoing a restore is restoring the row before it. */
export async function restoreScriptVersion(data: ScriptData): Promise<void>
{
  const script = editorScript.get();
  if (!script || isReadOnly.get()) return;
  if (script.fileId) await flushPendingSave(script.fileId);

  script.code = data.code;
  script.params = script._buildParams(data.params);
  script.presets = data.presets ?? {};
  script.meta = data.meta as typeof script.meta;
  script.updated = new Date();
  saveActive();
  saveCollection();
  editorScript.set(script);
  await syncSaveNow(script, { checkpoint: true });
}

/** Update the name of the active script. */
export function updateScriptName(name: string): void
{
  const script = editorScript.get();
  if (!script) return;
  script.name = name.toLowerCase();
  saveActive();
  editorScript.set(script);
}

/** Persist editor metadata onto the active Script (canonical model) and save. */
export function updateScriptMeta(
  meta: { title?: string; description?: string; details?: string; tags?: string[] },
): void
{
  const script = editorScript.get();
  if (!script) return;
  if (meta.title !== undefined)       script.title       = meta.title.trim() || undefined;
  if (meta.description !== undefined) script.description = meta.description;
  if (meta.details !== undefined)     script.details     = meta.details;
  if (meta.tags !== undefined)        script.tags        = [...meta.tags];
  script.updated = new Date();
  saveActive();
  editorScript.set(script);
}

/** Keep what a run reported of the active script that is the same for every run: its manifest
 *  (core's execution/manifest.ts). Not of a run that failed, and not on another user's script. */
function _keepManifest(result: RunnerScriptExecutionResult): void
{
  const script = editorScript.get();
  const ran = result.request?.script as { code?: string } | undefined;
  // the code can have been edited while it ran
  if (!script || result.status === 'error' || !ran?.code || ran.code !== script.code || _scriptIsForeign(script)) return;
  const manifest = makeManifest(result.meta, ran.code, 'editor');
  if (!manifest || sameManifest(manifest, script.meta)) return;
  script.meta = manifest;
  saveCore({ sync: false });
  syncManifest(script);
}

/** Store the result of the latest execution. Also reconciles the app-owned
 *  scenegraph against the new one from `result.state` so user-toggled
 *  visibility on still-existing paths survives the re-run. We update the
 *  scenegraph synchronously **before** notifying executionResult watchers
 *  (the model-viewer) so its GLB load sees an up-to-date tree. */
export function setExecutionResult(result: RunnerScriptExecutionResult): void
{
  const next = reconcileScenegraph(scenegraph.get(), result.state?.scenegraph ?? null);
  scenegraph.set(next);
  setInteractiveShapes(result.state?.interactiveShapes ?? []);
  // Merge any params/presets the script declared at runtime ($PARAMS.define/preset)
  // into the active script so the param menu reflects them. Diff-gated + deterministic
  // so it cannot trigger a re-run loop. (Code is the source of truth.)
  applyManagedParamsAndPresets(result.state?.managedParams, result.state?.managedPresets);
  _keepManifest(result);
  // Values the script wrote with $PARAMS.NAME.set()/push(): kept as the params' values, may
  // schedule a re-run. After the definitions, so a param defined and set in one run exists.
  applyManagedValues(result.state?.managedValues);
  // Apply + evaluate dynamic param behaviours (enableIf/visibleIf/...) declared this run.
  // Separate from managedParams: behaviours never change a param's definition. Behaviours
  // are not persisted, so evaluation here only refreshes the UI (no save).
  const activeScript = editorScript.get();
  if (activeScript)
  {
    // `trusted` gates a main-thread `new Function` on the script's behaviour
    // source: only ever do that for a script the signed-in user owns, never for a
    // foreign one (published configurator / someone else's shared script).
    applyManagedBehaviours(
      activeScript,
      result.state?.managedBehaviours,
      !_scriptIsForeign(activeScript),
    );
    if (evaluateParamBehaviours(activeScript)) bumpScript();
  }
  // The script no longer has the pipeline that was picked: back to the model
  const pipeline = activePipeline.get();
  if (pipeline !== 'default' && result.status !== 'error' && result.meta && !(result.meta.pipelines ?? []).includes(pipeline))
  {
    activePipeline.set('default');
  }
  executionResult.set(result);
}

/** Forget the latest run, with the scene state that came from it: nothing to show until the
 *  next run. For a switch to another script, see _activate(). */
export function clearExecutionResult(): void
{
  clearSceneState();
  setInteractiveShapes([]);
  executionResult.set(null);
}

export function setExecuting(value: boolean): void
{
  executing.set(value);
}

/** Set the list of all latest scripts. */
export function setScripts(list: Script[]): void
{
  scripts.set(list);
  saveCollection();
}

/** Returns true if another script in the collection already uses this name.
 *  Comparison is case-insensitive. Pass the current script's `fileId` to
 *  `ignoreFileId` so renaming a script to its own name does not collide. */
export function isScriptNameTaken(name: string, ignoreFileId?: string): boolean
{
  const target = (name ?? '').trim().toLowerCase();
  if (!target) return false;
  return scripts.get().some(s =>
    s.fileId !== ignoreFileId && (s.name ?? '').toLowerCase() === target,
  );
}

//// ACCOUNTS ////

/** The editor changes to another account, or to none (signed out): the space left keeps its
 *  scripts and the one it had open, and the editor shows those of the account it changes to.
 *  Nothing of either account is deleted. The sign-in that caused it pulls next (login page,
 *  OAuth callback, or the load-time pull waiting for the user). */
function _switchSpace(account: string | null): void
{
  if (_legacyMode) return;
  const next = _spaceOf(account);
  if (next === _space) return;

  // the space left, as it is now; its debounced saves were for its account
  saveActive({ sync: false });
  saveCollection();
  cancelPendingSaves();

  _space = next;
  try { localStorage.setItem(SPACE_STORAGE_KEY, next); }
  catch { /* storage unavailable */ }
  _adoptAnonymous(next);

  const list = _loadPersistedScripts();
  const hasActive = (() => { try { return !!localStorage.getItem(_activeKey()); } catch { return false; } })();
  const active = hasActive ? _loadPersistedScript() : _freshScript();
  // the open script is the collection's instance (see the top of this file); a fresh starter
  // stays out of it until it is edited
  const idx = list.findIndex(s => s.fileId === active.fileId);
  if (idx >= 0) list[idx] = active;
  else if (hasActive && !_scriptIsForeign(active)) list.push(active);

  scripts.set(list);
  _activate(active);
  saveCollection();
  if (hasActive) saveActive({ sync: false });
}

onAccountChange(_switchSpace);
