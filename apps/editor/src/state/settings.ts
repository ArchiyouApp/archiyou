/**
 * state/settings.ts — a person's settings: language, units in configurators, theme.
 *
 * Kept in this browser for everyone. When signed in they are also kept on the account
 * (users.settings, PATCH /auth/me/settings), so they follow the person to another
 * browser: at sign-in the account's settings take over from the browser's, and an
 * account that has none yet gets the browser's. Every change goes to both.
 *
 * A setting that is not set is its default:
 *   - locale      configurators and help in the browser's language, Archiyou itself in
 *                 its source language (English). Set, it is the language of all three.
 *   - unitSystem  configurators in the units their script was written in
 *   - theme       the system's light or dark
 *
 * The theme is stored where it always was (styles/dark-theme.ts), which applies it before
 * anything else loads; this module keeps it in step with the account.
 *
 * Deliberately light: no core state, so the nav bar, the configurator and the help can
 * import it without pulling in the editor.
 */

import { signal, computed } from '@lit-labs/signals';
import type { UserSettings, UserSettingsPatch } from '@archiyou/types';

import { currentUser, onAccountChange } from '../services/auth-service.js';
import { api } from '../services/api.js';
import { getThemePreference, setThemePreference } from '../styles/dark-theme.js';
import { setChromeLocale, chromeLocaleFor } from '../i18n/locale-config.js';
import { sourceLocale } from '../i18n/locale-codes.js';

export type { UserSettings };

/** Language and units; the theme has its own key (styles/dark-theme.ts) */
const STORAGE_KEY = 'archiyou:settings';

//// STATE ////

const _settings = signal<UserSettings>(_loadStored());

/** Saving to the account: 'idle' until a change, then 'saving', 'saved' or 'failed' */
const _sync = signal<'idle' | 'saving' | 'saved' | 'failed'>('idle');

export const userSettings = computed<UserSettings>(() => _settings.get());
export const settingsSync = computed(() => _sync.get());

/** The language Archiyou's own text is shown in: the setting, else the source language */
export const interfaceLocale = computed<string>(() => chromeLocaleFor(_settings.get().locale ?? sourceLocale));

type SettingsListener = (next: UserSettings, previous: UserSettings) => void;
const _listeners: SettingsListener[] = [];

//// ACTIONS ////

/** Change one setting; undefined takes it back to its default. Applied at once, kept in
 *  this browser, and on the account when signed in. */
export function setUserSetting<K extends keyof UserSettings>(key: K, value: UserSettings[K] | undefined): void
{
  const previous = _settings.get();
  if (previous[key] === value) return;
  const next = { ...previous };
  if (value === undefined) delete next[key];
  else next[key] = value;
  _apply(next, previous);
  void _saveToAccount({ [key]: value ?? null });
}

/** Show Archiyou's own text in the language of the settings: at startup, and when a
 *  configurator, which shows its own language, closes. */
export function applyInterfaceLocale(): Promise<void>
{
  return setChromeLocale(interfaceLocale.get());
}

/** Hear when settings change (picked here, or taken over from the account). Returns the
 *  function that stops listening. */
export function onSettingsChange(listener: SettingsListener): () => void
{
  _listeners.push(listener);
  return () =>
  {
    const i = _listeners.indexOf(listener);
    if (i >= 0) _listeners.splice(i, 1);
  };
}

//// INTERNALS ////

function _apply(next: UserSettings, previous: UserSettings): void
{
  _settings.set(next);
  _store(next);
  if ((next.theme ?? 'system') !== (previous.theme ?? 'system')) setThemePreference(next.theme ?? 'system');
  if (next.locale !== previous.locale) void applyInterfaceLocale();
  _listeners.forEach(listener => listener(next, previous));
}

async function _saveToAccount(patch: UserSettingsPatch): Promise<void>
{
  if (!currentUser.get()) return;
  _sync.set('saving');
  try
  {
    await api.patch<{ settings: UserSettings }>('/auth/me/settings', patch);
    _sync.set('saved');
  }
  catch (err)
  {
    // Kept in this browser all the same; the next change tries the account again
    console.warn('Settings could not be saved to the account:', err);
    _sync.set('failed');
  }
}

/** Signed in (or another account): the account's settings take over; an account without
 *  any gets this browser's. Signing out keeps them in the browser. */
function _adoptAccount(): void
{
  const user = currentUser.get();
  if (!user) return;
  const account = user.settings ?? {};
  const local = _settings.get();
  if (Object.keys(account).length > 0)
  {
    _apply({ ...account }, local);
    return;
  }
  if (Object.keys(local).length > 0) void _saveToAccount({ ...local });
}

function _loadStored(): UserSettings
{
  const theme = getThemePreference();
  let stored: UserSettings = {};
  try
  {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    stored = {
      ...(typeof parsed?.locale === 'string' ? { locale: parsed.locale } : {}),
      ...(parsed?.unitSystem === 'metric' || parsed?.unitSystem === 'imperial' ? { unitSystem: parsed.unitSystem } : {}),
    };
  }
  catch { /* storage blocked or a broken value: the defaults */ }
  return { ...stored, ...(theme !== 'system' ? { theme } : {}) };
}

function _store(settings: UserSettings): void
{
  const { theme: _theme, ...rest } = settings;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(rest)); }
  catch { /* not kept past this page: survivable */ }
}

// The account at hand when this module loads, and every one after it
_adoptAccount();
onAccountChange(account =>
{
  if (account) _adoptAccount();
});
