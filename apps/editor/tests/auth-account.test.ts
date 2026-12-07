/**
 * tests/auth-account.test.ts — when the auth service says the editor changed to another account
 * (onAccountChange), which state/core.ts uses to show that account's own scripts. Signing in or
 * out is a change; a stored token the server could not check (offline) is not: the account is
 * unknown then, not gone, and the scripts it had stay in view.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const network = { mode: 'ok' as 'ok' | 'offline' | 'rejected', user: 'test' };

vi.mock('../src/services/network.js', () => ({
  netFetch: async (url: string) =>
  {
    await new Promise(resolve => setTimeout(resolve, 5)); // a server takes a moment to answer
    if (network.mode === 'offline') throw new Error('offline');
    if (network.mode === 'rejected') return { ok: false, status: 401, json: async () => ({}) };
    const user = { id: network.user, email: `${network.user}@example.com`, name: network.user };
    const body = String(url).endsWith('/auth/me') ? user : { token: `token-${network.user}`, user };
    return { ok: true, status: 200, json: async () => body };
  },
}));

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => { storage.set(k, v); },
  removeItem: (k: string) => { storage.delete(k); },
};

async function loadAuth()
{
  vi.resetModules();
  const auth = await import('../src/services/auth-service.js');
  const heard: Array<string | null> = [];
  auth.onAccountChange(account => heard.push(account));
  await auth.authReady;
  return { auth, heard };
}

describe('auth: changes of account', () =>
{
  beforeEach(() =>
  {
    storage.clear();
    network.mode = 'ok';
    network.user = 'test';
  });

  it('signing in, out, and in as another account are each a change', async () =>
  {
    const { auth, heard } = await loadAuth();
    await auth.authService.login('test', 'pw');
    auth.authService.logout();
    network.user = 'archiyou';
    await auth.authService.login('archiyou', 'pw');
    // (no token at load: signed out from the start, before anyone listens)
    expect(heard).toEqual(['test', null, 'archiyou']);
  });

  it('a stored token the server cannot check (offline) is no change', async () =>
  {
    storage.set('archiyou:auth:token', 'token-test');
    network.mode = 'offline';
    const { auth, heard } = await loadAuth();
    expect(auth.currentUser.get()).toBeNull();
    expect(heard).toEqual([]);
  });

  it('a stored token the server rejects is signed out', async () =>
  {
    storage.set('archiyou:auth:token', 'token-old');
    network.mode = 'rejected';
    const { heard } = await loadAuth();
    expect(heard).toEqual([null]);
  });

  it('the same account again is no change', async () =>
  {
    storage.set('archiyou:auth:token', 'token-test');
    const { auth, heard } = await loadAuth();
    await auth.authService.refresh();
    expect(heard).toEqual(['test']);
  });
});
