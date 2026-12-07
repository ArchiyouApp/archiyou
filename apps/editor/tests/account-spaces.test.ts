/**
 * tests/account-spaces.test.ts — every account has its own scripts in this browser
 * (state/core.ts): the collection and the open script are kept per account ('@handle'), and
 * 'anonymous' when signed out. A change of account shows that account's scripts and deletes
 * nothing; what was made signed out goes to the next account that signs in.
 *
 * Before, one collection held the scripts of whoever signed in: signed in as test, the editor
 * still listed archiyou's older copies, and linked them as components of test's scripts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

import { EDITOR_START_SCRIPT } from '../src/settings';

//// FAKE SERVER: nothing stored, every save accepted ////

vi.mock('../src/services/api.js', () =>
{
  class ApiError extends Error { constructor(public status: number, msg = '') { super(msg); } }
  const echo = async (_path: string, data: any) => ({ ...data, id: `row-${data.fileId}`, updated: new Date().toISOString() });
  return { api: { get: async () => [], put: echo, post: echo, delete: async () => null }, ApiError, assetUrl: (p: string) => p };
});

//// FAKE AUTH: sign in and out by hand ////

const auth = { token: false };
(globalThis as any).__auth = auth;

vi.mock('../src/services/auth-service.js', async () =>
{
  const { signal } = await import('@lit-labs/signals');
  const state = (globalThis as any).__auth;
  const currentUser = signal<{ id: string } | null>(null);
  const listeners: Array<(account: string | null) => void> = [];
  return {
    currentUser,
    authReady: Promise.resolve(null),
    authService: { isAuthenticated: () => state.token, getUser: () => currentUser.get() },
    onAccountChange: (listener: (account: string | null) => void) => { listeners.push(listener); return () => {}; },
    signIn(id: string) { state.token = true; currentUser.set({ id }); listeners.forEach(l => l(id)); },
    signOut() { state.token = false; currentUser.set(null); listeners.forEach(l => l(null)); },
  };
});

//// FAKE BROWSER STORAGE ////

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => { storage.set(k, v); },
  removeItem: (k: string) => { storage.delete(k); },
};

const read = (key: string) => JSON.parse(storage.get(key) ?? 'null');
const names = (list: Array<{ name?: string }>) => list.map(s => s.name).sort();

function script(name: string, author: string | null, code = `// ${name}`): Record<string, any>
{
  return { name, code, fileId: `F-${name}`, ...(author ? { author } : {}), updated: new Date(0).toISOString(), created: new Date(0).toISOString() };
}

/** A page load over the storage as it is */
async function loadEditor()
{
  vi.resetModules();
  const core = await import('../src/state/core.js');
  const authMock: any = await import('../src/services/auth-service.js');
  await new Promise(resolve => setTimeout(resolve, 10)); // the load-time pull
  return { core, auth: authMock };
}

describe('every account has its own scripts in this browser', () =>
{
  beforeEach(() =>
  {
    storage.clear();
    auth.token = false;
  });

  it('splits the one collection of before into the accounts, once, and keeps nothing twice', async () =>
  {
    auth.token = true; // signed in as test when the editor is updated
    storage.set('archiyou:editor:scripts', JSON.stringify([
      script('foundation_screw', 'archiyou', 'make.products();'),
      script('ur_house_sketch', 'archiyou'),
      script('foundation_screw', 'test', 'screw = box(10);'),
      script('ur_house_sketch', 'test'),
      script('sketch', null),
    ]));
    storage.set('archiyou:editor:script', JSON.stringify(script('ur_house_sketch', 'test')));

    const { core } = await loadEditor();

    // test sees its own, and what was made signed out; archiyou's are kept in its own space
    expect(names(core.scripts.get())).toEqual(['foundation_screw', 'sketch', 'ur_house_sketch']);
    expect(core.scripts.get().find(s => s.name === 'foundation_screw')?.code).toBe('screw = box(10);');
    expect(core.editorScript.get()?.fileId).toBe('F-ur_house_sketch');
    expect(names(read('archiyou:editor:scripts:@archiyou'))).toEqual(['foundation_screw', 'ur_house_sketch']);
    expect(storage.get('archiyou:editor:space')).toBe('@test');
    expect(storage.has('archiyou:editor:scripts')).toBe(false);
    expect(storage.has('archiyou:editor:script')).toBe(false);
  });

  it('signing out shows the anonymous space; signing in again brings the account back as it was', async () =>
  {
    auth.token = true;
    storage.set('archiyou:editor:space', '@test');
    storage.set('archiyou:editor:scripts:@test', JSON.stringify([script('ur_house_sketch', 'test'), script('ur_roof', 'test')]));
    storage.set('archiyou:editor:script:@test', JSON.stringify(script('ur_roof', 'test')));
    const { core, auth: a } = await loadEditor();
    a.signIn('test'); // what the server says on load: the same account, so nothing changes
    expect(core.editorScript.get()?.name).toBe('ur_roof');

    a.signOut();
    expect(core.scripts.get()).toEqual([]);
    expect(core.editorScript.get()?.code).toBe(EDITOR_START_SCRIPT.code);
    expect(names(read('archiyou:editor:scripts:@test'))).toEqual(['ur_house_sketch', 'ur_roof']);

    a.signIn('test');
    expect(names(core.scripts.get())).toEqual(['ur_house_sketch', 'ur_roof']);
    expect(core.editorScript.get()?.name).toBe('ur_roof');
  });

  it('another account sees only its own scripts, and the first keeps its edits', async () =>
  {
    storage.set('archiyou:editor:space', 'anonymous');
    storage.set('archiyou:editor:scripts:@archiyou', JSON.stringify([script('timberwall', 'archiyou')]));
    storage.set('archiyou:editor:scripts:@test', JSON.stringify([script('ur_house_sketch', 'test')]));
    storage.set('archiyou:editor:script:@test', JSON.stringify(script('ur_house_sketch', 'test')));
    const { core, auth: a } = await loadEditor();

    a.signIn('test');
    core.updateScriptCode('edited as test');
    a.signOut();
    a.signIn('archiyou');
    expect(names(core.scripts.get())).toEqual(['timberwall']);
    expect(core.scripts.get().some(s => s.author === 'test')).toBe(false);

    a.signOut();
    a.signIn('test');
    expect(core.editorScript.get()?.code).toBe('edited as test');
  });

  it('what was made signed out goes to the account that signs in; the untouched starter stays', async () =>
  {
    storage.set('archiyou:editor:space', 'anonymous');
    storage.set('archiyou:editor:scripts:anonymous', JSON.stringify([
      script('drawn offline', null),
      { ...script('starter', null), code: EDITOR_START_SCRIPT.code },
    ]));
    storage.set('archiyou:editor:script:anonymous', JSON.stringify(script('drawn offline', null)));
    storage.set('archiyou:editor:scripts:@test', JSON.stringify([script('ur_roof', 'test')]));
    const { core, auth: a } = await loadEditor();
    expect(core.editorScript.get()?.name).toBe('drawn offline');

    a.signIn('test');
    expect(names(core.scripts.get())).toEqual(['drawn offline', 'ur_roof']);
    expect(core.editorScript.get()?.name).toBe('drawn offline'); // test had nothing open
    expect(names(read('archiyou:editor:scripts:anonymous'))).toEqual(['starter']);
    expect(storage.has('archiyou:editor:script:anonymous')).toBe(false);
  });

  it('a browser that never had scripts starts in the anonymous space with the starter', async () =>
  {
    const { core } = await loadEditor();
    expect(core.editorScript.get()?.code).toBe(EDITOR_START_SCRIPT.code);
    expect(storage.get('archiyou:editor:space')).toBe('anonymous');
  });
});
