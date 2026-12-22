/**
 * tests/settings.test.ts — a person's settings (state/settings.ts): kept in the browser,
 * taken over from the account at sign-in, sent to an account that has none yet, and every
 * change sent to the account while signed in.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const network = {
  /** The account's settings, as the server keeps them */
  account: {} as Record<string, unknown>,
  /** PATCH bodies sent */
  patches: [] as unknown[],
};

vi.mock('../src/services/network.js', () => ({
  netFetch: async (url: string, init?: { method?: string; body?: string }) =>
  {
    if (init?.method === 'PATCH')
    {
      const patch = JSON.parse(init.body ?? '{}');
      network.patches.push(patch);
      network.account = Object.fromEntries(Object.entries({ ...network.account, ...patch }).filter(([, v]) => v !== null));
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ settings: network.account }), text: async () => JSON.stringify({ settings: network.account }) };
    }
    const user = { id: 'test', email: 'test@example.com', name: 'test', settings: network.account };
    const body = String(url).endsWith('/auth/me') ? user : { token: 'token-test', user };
    return { ok: true, status: 200, json: async () => body };
  },
}));

const applied = { theme: [] as string[], locale: [] as string[] };

vi.mock('../src/styles/dark-theme.js', () => ({
  getThemePreference: () => storage.get('archiyou:theme') ?? 'system',
  setThemePreference: (preference: string) => { storage.set('archiyou:theme', preference); applied.theme.push(preference); },
}));

vi.mock('../src/i18n/locale-config.js', () => ({
  chromeLocaleFor: (locale: string) => locale,
  setChromeLocale: async (locale: string) => { applied.locale.push(locale); },
}));

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => { storage.set(k, v); },
  removeItem: (k: string) => { storage.delete(k); },
};

async function load()
{
  vi.resetModules();
  const auth = await import('../src/services/auth-service.js');
  const settings = await import('../src/state/settings.js');
  await auth.authReady;
  return { auth, settings };
}

/** Let the PATCH sent in the background arrive */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('settings', () =>
{
  beforeEach(() =>
  {
    storage.clear();
    network.account = {};
    network.patches = [];
    applied.theme = [];
    applied.locale = [];
  });

  it('signed out: kept in this browser and applied, nothing sent', async () =>
  {
    const { settings } = await load();
    settings.setUserSetting('locale', 'nl');
    settings.setUserSetting('theme', 'dark');
    await settle();

    expect(settings.userSettings.get()).toEqual({ locale: 'nl', theme: 'dark' });
    expect(JSON.parse(storage.get('archiyou:settings')!)).toEqual({ locale: 'nl' });
    expect(storage.get('archiyou:theme')).toBe('dark');
    expect(applied.locale).toEqual(['nl']);
    expect(network.patches).toEqual([]);

    // read back on the next page load
    const again = await load();
    expect(again.settings.userSettings.get()).toEqual({ locale: 'nl', theme: 'dark' });
  });

  it('undefined takes a setting back to its default', async () =>
  {
    const { settings } = await load();
    settings.setUserSetting('locale', 'de');
    settings.setUserSetting('locale', undefined);
    expect(settings.userSettings.get()).toEqual({});
    expect(settings.interfaceLocale.get()).toBe('en');
  });

  it('signing in: the account\'s settings take over from the browser\'s', async () =>
  {
    const { auth, settings } = await load();
    settings.setUserSetting('locale', 'nl');
    settings.setUserSetting('unitSystem', 'imperial');
    network.account = { locale: 'de', theme: 'dark' };

    await auth.authService.login('test', 'pw');
    await settle();

    expect(settings.userSettings.get()).toEqual({ locale: 'de', theme: 'dark' });
    expect(applied.theme).toEqual(['dark']);
    expect(applied.locale.at(-1)).toBe('de');
    expect(network.patches).toEqual([]);
  });

  it('signing in to an account without settings: it gets the browser\'s', async () =>
  {
    const { auth, settings } = await load();
    settings.setUserSetting('locale', 'nl');
    settings.setUserSetting('unitSystem', 'metric');

    await auth.authService.login('test', 'pw');
    await settle();

    expect(network.patches).toEqual([{ locale: 'nl', unitSystem: 'metric' }]);
    expect(network.account).toEqual({ locale: 'nl', unitSystem: 'metric' });
  });

  it('signed in: every change goes to the account, a default as null', async () =>
  {
    storage.set('archiyou:auth:token', 'token-test');
    network.account = { locale: 'fr' };
    const { settings } = await load();
    expect(settings.userSettings.get()).toEqual({ locale: 'fr' });

    settings.setUserSetting('unitSystem', 'imperial');
    settings.setUserSetting('locale', undefined);
    await settle();

    expect(network.patches).toEqual([{ unitSystem: 'imperial' }, { locale: null }]);
    expect(network.account).toEqual({ unitSystem: 'imperial' });
    expect(settings.settingsSync.get()).toBe('saved');
  });

  it('signing out keeps them in the browser', async () =>
  {
    storage.set('archiyou:auth:token', 'token-test');
    network.account = { locale: 'ja' };
    const { auth, settings } = await load();
    auth.authService.logout();
    expect(settings.userSettings.get()).toEqual({ locale: 'ja' });
  });
});
