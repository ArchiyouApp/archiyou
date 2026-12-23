/**
 * tests/scripts-sync.test.ts — how the editor's local copies (localStorage) and the
 * server's scripts are reconciled, with the real state/core.ts and services/scripts-sync.ts
 * against an in-memory server.
 *
 * The server keeps every save as a version stamped with ITS clock, like ScriptStore does,
 * and refuses a save made from an older version than its latest (`?base=`, a 409 conflict).
 * The editor reconciles on load and pushes the open script when the user edits it; opening a
 * script and the values a run sets stay in the browser.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const USER = 'mark';

//// FAKE SERVER ////

interface Row { data: Record<string, any>; updated: number; id: string }
const server = {
  versions: new Map<string, Row[]>(),
  clock: 0,
  listFails: false,
  /** Row ids that exist on the server but are no file of USER (another user's, say) */
  takenElsewhere: new Set<string>(),
  now(): number { this.clock = Math.max(this.clock + 1000, Date.now()); return this.clock; },
  save(data: Record<string, any>): Record<string, any>
  {
    const updated = this.now();
    const row = { data: { ...data, author: USER }, updated, id: `row-${updated}` };
    this.versions.set(data.fileId, [...(this.versions.get(data.fileId) ?? []), row]);
    return this.toData(row);
  },
  latest(fileId: string): Record<string, any> | undefined
  {
    const rows = this.versions.get(fileId);
    return rows ? this.toData(rows[rows.length - 1]) : undefined;
  },
  toData(row: Row): Record<string, any> { return { ...row.data, id: row.id, updated: new Date(row.updated).toISOString() }; },
  reset() { this.versions.clear(); this.clock = 0; this.listFails = false; this.takenElsewhere.clear(); },
};

const calls: string[] = [];

vi.mock('../src/services/api.js', () =>
{
  class ApiError extends Error { constructor(public status: number, msg = '') { super(msg); } }
  const api = {
    async get(path: string)
    {
      calls.push(`GET ${path}`);
      if (path === `/scripts/${USER}` && server.listFails) throw new ApiError(503, 'unavailable');
      if (path === `/scripts/${USER}`) return [...server.versions.keys()].map(id => server.latest(id));
      const one = path.match(new RegExp(`^/scripts/${USER}/([^/?]+)$`));
      if (one && server.latest(one[1])) return server.latest(one[1]);
      throw new ApiError(404);
    },
    async put(path: string, data: any)
    {
      if (path.endsWith('/manifest')) { calls.push(`MANIFEST ${path} ${data.tables}`); return { success: true, kept: true }; }
      calls.push(`PUT ${data.code}`);
      // Like ScriptStore.saveVersion(): a save made from another version than the latest is refused
      const query = new URLSearchParams(path.split('?')[1] ?? '');
      const latest = server.latest(data.fileId);
      const base = query.get('base');
      if (latest && base && (base !== latest.id || Date.parse(query.get('baseUpdated') ?? '') !== Date.parse(latest.updated))
        && latest.code !== data.code)
      {
        calls.push('409');
        throw new ApiError(409, 'newer version');
      }
      // …and so is a change that does not say what it was made from (the route requires the base)
      if (latest && !base && latest.code !== data.code)
      {
        calls.push('409');
        throw new ApiError(409, 'no base');
      }
      return server.save(data);
    },
    async post(path: string, data: any)
    {
      calls.push(`POST ${data.code}`);
      // Like ScriptStore.create(): a script whose row already exists is a conflict
      if (server.versions.has(data.fileId) || server.takenElsewhere.has(data.fileId)) throw new ApiError(409, 'already exists');
      return server.save(data);
    },
    async delete() { return null; },
  };
  return { api, ApiError, assetUrl: (p: string) => p };
});

/** Like the real auth service on a reload with a stored token: signed in straight away, but
 *  the user (and with it the handle the /scripts/{user} paths need) only arrives when the
 *  /auth/me check answers, a moment later */
vi.mock('../src/services/auth-service.js', async () =>
{
  const { signal } = await import('@lit-labs/signals');
  const user = { id: USER, email: 'm@example.com', name: 'Mark' };
  const currentUser = signal<typeof user | null>(null);
  const authReady = new Promise(resolve => setTimeout(() => { currentUser.set(user); resolve(user); }, 50));
  return {
    currentUser,
    authService: { isAuthenticated: () => true, getUser: () => currentUser.get() },
    authReady,
    onAccountChange: () => () => {},
  };
});

//// FAKE BROWSER STORAGE ////

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => { storage.set(k, v); },
  removeItem: (k: string) => { storage.delete(k); },
};

const ACTIVE_KEY = 'archiyou:editor:script';
const LIST_KEY   = 'archiyou:editor:scripts';

/** A script as the browser stored it */
function stored(code: string, updated: number, fileId = 'F1'): Record<string, any>
{
  return { name: 'house', code, fileId, author: USER, updated: new Date(updated).toISOString(), created: new Date(0).toISOString() };
}

/** Load the editor as a page load does: fresh modules over the given localStorage, and
 *  nothing else — whatever syncing happens is what the editor starts by itself */
async function loadEditor()
{
  vi.resetModules();
  const core = await import('../src/state/core.js');
  const sync = await import('../src/services/scripts-sync.js');
  await vi.advanceTimersByTimeAsync(100); // the /auth/me check, and the pull after it
  return { core, sync };
}

const serverCode = (fileId = 'F1') => server.latest(fileId)?.code;

describe('scripts: local copies vs the server', () =>
{
  beforeEach(() =>
  {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'queueMicrotask'] });
    storage.clear();
    server.reset();
    calls.length = 0;
  });

  afterEach(() => { vi.useRealTimers(); });

  it('1. on load, a newer server version replaces the local copy', async () =>
  {
    const t = Date.now();
    storage.set(ACTIVE_KEY, JSON.stringify(stored('local', t - 60_000)));
    storage.set(LIST_KEY, JSON.stringify([stored('local', t - 60_000)]));
    server.save(stored('server', 0)); // stamped now: newer

    const { core } = await loadEditor();
    expect(core.editorScript.get()?.code).toBe('server');
    expect(core.scripts.get().find(s => s.fileId === 'F1')?.code).toBe('server');
  });

  it('2. on load, a newer local edit is pushed up when its base is the saved version', async () =>
  {
    const saved = server.save(stored('server', 0));
    const later = server.clock + 60_000;
    const edit = { ...stored('local edit', later), syncBase: { id: saved.id, updated: saved.updated } };
    storage.set(ACTIVE_KEY, JSON.stringify(edit));
    storage.set(LIST_KEY, JSON.stringify([edit]));
    storage.set('archiyou:editor:sync-dirty', JSON.stringify(['F1']));

    const { core } = await loadEditor();
    await vi.advanceTimersByTimeAsync(1000); // the push, to its end
    expect(core.editorScript.get()?.code).toBe('local edit');
    expect(serverCode()).toBe('local edit');
  });

  it('2b. a local edit stored without any base (from before they were kept) is asked, not put on top', async () =>
  {
    server.save(stored('server', 0));
    const later = server.clock + 60_000;
    storage.set(ACTIVE_KEY, JSON.stringify(stored('local edit', later)));
    storage.set(LIST_KEY, JSON.stringify([stored('local edit', later)]));

    const { sync } = await loadEditor();
    await vi.advanceTimersByTimeAsync(1000);
    expect(serverCode()).toBe('server');
    expect(sync.saveConflict.get()?.fileId).toBe('F1');
  });

  it('3. an open tab never sees a later server version', async () =>
  {
    server.save(stored('v1', 0));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    const { core } = await loadEditor();

    server.save(stored('v2 from elsewhere', 0)); // another tab, device, or a DB write
    await vi.advanceTimersByTimeAsync(60_000);
    expect(serverCode()).toBe('v2 from elsewhere');
    expect(core.editorScript.get()?.code).toBe('v1'); // only a reload pulls
  });

  it('4. in that stale tab, a run (no edit) sends nothing; an edit is refused, not put on top', async () =>
  {
    server.save(stored('v1', 0));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    const { core, sync } = await loadEditor();

    server.save(stored('v2 from elsewhere', 0));
    core.saveCore({ sync: false });           // what a run that changed a param value does
    await vi.advanceTimersByTimeAsync(1000);
    expect(serverCode()).toBe('v2 from elsewhere');

    core.updateScriptCode('v1 edited');       // an edit of the old copy
    await vi.advanceTimersByTimeAsync(1000);  // the debounced push
    expect(serverCode()).toBe('v2 from elsewhere');
    expect(sync.saveConflict.get()?.fileId).toBe('F1');
    expect(server.versions.get('F1')!.map(r => r.data.code)).toEqual(['v1', 'v2 from elsewhere']);
  });

  it('5. a conflict is resolved by loading the saved version, or by keeping mine on top', async () =>
  {
    server.save(stored('v1', 0));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    const { core, sync } = await loadEditor();
    server.save(stored('v2 from elsewhere', 0));
    core.updateScriptCode('v1 edited');
    await vi.advanceTimersByTimeAsync(1000);

    await sync.resolveConflict('theirs');
    expect(core.editorScript.get()?.code).toBe('v2 from elsewhere');
    expect(sync.saveConflict.get()).toBeNull();

    server.save(stored('v3 from elsewhere', 0));
    core.updateScriptCode('v2 edited');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sync.saveConflict.get()).not.toBeNull();
    await sync.resolveConflict('mine');
    expect(serverCode()).toBe('v2 edited');
    expect(server.versions.get('F1')!.map(r => r.data.code)).toEqual(['v1', 'v2 from elsewhere', 'v3 from elsewhere', 'v2 edited']);

    const { core: reloaded } = await loadEditor(); // and a reload keeps it
    expect(reloaded.editorScript.get()?.code).toBe('v2 edited');
  });

  it('6. a run before the load-time pull sends nothing, and the pull takes the server version', async () =>
  {
    storage.set(ACTIVE_KEY, JSON.stringify(stored('local', Date.now() - 60_000)));
    storage.set(LIST_KEY, JSON.stringify([stored('local', Date.now() - 60_000)]));
    server.save(stored('server', 0));

    vi.resetModules();
    const core = await import('../src/state/core.js');
    await import('../src/services/scripts-sync.js');
    core.saveCore({ sync: false });         // e.g. the first autorun, before the pull lands
    await vi.advanceTimersByTimeAsync(100); // /auth/me, then the pull adopts 'server'
    expect(core.editorScript.get()?.code).toBe('server');
    await vi.advanceTimersByTimeAsync(1000);
    expect(serverCode()).toBe('server');
  });

  it('7. a run that changes nothing, or only values the script sets, makes no server version', async () =>
  {
    server.save(stored('v1', 0));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    const { core } = await loadEditor();
    const before = server.versions.get('F1')!.length;

    core.saveCore({ sync: false });
    core.openScript('F1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.versions.get('F1')!.length).toBe(before);
  });

  it('8. opening a script takes a newer server version first', async () =>
  {
    server.save(stored('v1', 0));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    const { core, sync } = await loadEditor();
    server.save(stored('v2 from elsewhere', 0));

    await sync.refreshFromServer('F1');
    expect(core.openScript('F1')?.code).toBe('v2 from elsewhere');
  });

  it('9. a save of a file the server has, sent as a create: a version when the base is known, else a conflict', async () =>
  {
    // The editor did not know the file was on the server (its load-time pull failed), so it
    // sent a create, which the server refused
    server.save(stored('v1', 0));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    storage.set('archiyou:editor:sync-bases', JSON.stringify({ F1: { id: server.latest('F1')!.id, updated: server.latest('F1')!.updated } }));
    server.listFails = true;                   // the load-time pull fails: F1 stays unknown
    const { core, sync } = await loadEditor();

    core.updateScriptCode('v2 edited');
    await sync.syncSaveNow(core.editorScript.get()!);
    expect(calls.slice(-2)).toEqual(['POST v2 edited', 'PUT v2 edited']);
    expect(serverCode()).toBe('v2 edited');

    // without a stored base, nothing says the copy is current: a conflict, nothing overwritten
    storage.delete('archiyou:editor:sync-bases');
    storage.delete('archiyou:editor:sync-dirty');
    const second = await loadEditor();
    second.core.updateScriptCode('v3 edited');
    await second.sync.syncSaveNow(second.core.editorScript.get()!);
    expect(serverCode()).toBe('v2 edited');
    expect(second.sync.saveConflict.get()?.fileId).toBe('F1');
  });

  it('10. a copy the server has under another account: the conflict still ends, as a new script of mine or kept in the browser', async () =>
  {
    // A copy left in this browser whose row the server has, but not as a file of this user:
    // the create is refused and reading the file gives a 404. The dialog used to stay open
    const foreign = { ...stored('theirs', 0, 'FX'), author: undefined };
    server.takenElsewhere.add('FX');
    storage.set(ACTIVE_KEY, JSON.stringify(foreign));
    storage.set(LIST_KEY, JSON.stringify([foreign]));
    const { core, sync } = await loadEditor();
    core.updateScriptCode('my edit');
    await sync.syncSaveNow(core.editorScript.get()!);
    expect(sync.saveConflict.get()?.fileId).toBe('FX');

    expect(await sync.resolveConflict('mine')).toBe('copied');
    expect(sync.saveConflict.get()).toBeNull();
    const own = core.editorScript.get()!;
    expect(own.fileId).not.toBe('FX');
    expect(own.author).toBe(USER);
    expect(serverCode(own.fileId)).toBe('my edit');

    // the other choice: no saved version to load, so it stays in this browser and is not sent again
    const second = await loadEditor();
    second.core.openScript('FX');
    second.core.updateScriptCode('another edit');
    await second.sync.syncSaveNow(second.core.editorScript.get()!);
    expect(second.sync.saveConflict.get()?.fileId).toBe('FX');
    expect(await second.sync.resolveConflict('theirs')).toBe('local');
    expect(second.sync.saveConflict.get()).toBeNull();
    calls.length = 0;
    second.core.updateScriptCode('and more');
    await second.sync.syncSaveNow(second.core.editorScript.get()!);
    expect(calls.filter(c => !c.startsWith('GET'))).toEqual([]);
  });

  it('12. a copy keeps its own base: an old copy beside a newer base (written by another tab) takes the saved version', async () =>
  {
    const v1 = server.save(stored('v1', 0));                       // the version both tabs opened
    const v2 = server.save(stored('v2 from the other tab', 0));    // saved by the other tab
    // This tab stored its old copy with its own base; the other tab wrote its newer base into the
    // map all tabs share. Before, the copy was paired with that base, and its edit went on top of v2
    const old = { ...stored('v1', 0), syncBase: { id: v1.id, updated: v1.updated } };
    storage.set(ACTIVE_KEY, JSON.stringify(old));
    storage.set(LIST_KEY, JSON.stringify([old]));
    storage.set('archiyou:editor:sync-bases', JSON.stringify({ F1: { id: v2.id, updated: v2.updated } }));

    const { core } = await loadEditor();
    expect(core.editorScript.get()?.code).toBe('v2 from the other tab');
    core.updateScriptCode('v2 edited');
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.versions.get('F1')!.map(r => r.data.code)).toEqual(['v1', 'v2 from the other tab', 'v2 edited']);
  });

  it('13. the stored copy carries the base of its last save', async () =>
  {
    server.save(stored('v1', 0));
    storage.set(ACTIVE_KEY, JSON.stringify(stored('v1', 0)));
    storage.set(LIST_KEY, JSON.stringify([stored('v1', 0)]));
    const { core } = await loadEditor();
    core.updateScriptCode('v1 edited');
    await vi.advanceTimersByTimeAsync(1000);
    core.saveCore({ sync: false });
    const latest = server.latest('F1')!;
    expect(latest.code).toBe('v1 edited');
    // F1 as stored, under whichever space's key state/core.ts uses (one per account)
    const stores = (key: string) => [...storage.entries()].filter(([k]) => k === key || k.startsWith(`${key}:`)).map(([, v]) => JSON.parse(v));
    const active = stores(ACTIVE_KEY).find((d: any) => d?.fileId === 'F1');
    const listed = stores(LIST_KEY).flat().find((d: any) => d?.fileId === 'F1');
    expect(active.syncBase).toEqual({ id: latest.id, updated: latest.updated });
    expect(listed.syncBase).toEqual({ id: latest.id, updated: latest.updated });
  });

  it('11. a script of another user is never saved under this account', async () =>
  {
    const other = { ...stored('theirs', 0, 'FO'), author: 'someone-else' };
    storage.set(ACTIVE_KEY, JSON.stringify(other));
    storage.set(LIST_KEY, JSON.stringify([other]));
    const { core, sync } = await loadEditor();
    calls.length = 0;
    core.updateScriptCode('edited here');
    await sync.syncSaveNow(core.editorScript.get()!);
    expect(calls).toEqual([]);
    expect(sync.saveConflict.get()).toBeNull();
  });

  it('12. the manifest of a run goes to the server by itself, without a save, and once', async () =>
  {
    server.save(stored('v1', 0));
    const { core } = await loadEditor();
    core.openScript('F1');
    await vi.advanceTimersByTimeAsync(1000);
    calls.length = 0;
    const result = (tables: string[], over: Record<string, unknown> = {}) => ({
      status: 'success', state: {}, request: { script: { code: 'v1' } }, outputs: [],
      meta: { units: 'mm', pipelines: [], metrics: [], tables, docs: [], params: [], presets: {}, component: null }, ...over,
    }) as any;

    core.setExecutionResult(result(['sizes']));
    core.setExecutionResult(result(['sizes'])); // the next run says the same
    await vi.advanceTimersByTimeAsync(1000);
    expect(core.editorScript.get()?.manifest()?.tables).toEqual(['sizes']);
    expect(calls).toEqual([`MANIFEST /scripts/${USER}/F1/manifest sizes`]);

    // a run that failed, or of code that was edited since, says nothing
    core.setExecutionResult(result([], { status: 'error' }));
    core.setExecutionResult(result([], { request: { script: { code: 'older' } } }));
    expect(core.editorScript.get()?.manifest()?.tables).toEqual(['sizes']);

    // after an edit it is of older code; the save that waits carries the new run's
    core.updateScriptCode('v2');
    expect(core.editorScript.get()?.manifest()).toBeNull();
    core.setExecutionResult(result(['other'], { request: { script: { code: 'v2' } } }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toEqual([`MANIFEST /scripts/${USER}/F1/manifest sizes`, 'PUT v2']);
    expect(server.latest('F1')?.meta?.tables).toEqual(['other']);
  });
});
