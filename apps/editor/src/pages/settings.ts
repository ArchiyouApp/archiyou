/**
 * page-settings — a person's settings: language, units in configurators, theme.
 *
 * For everyone, signed in or not. The settings live in state/settings.ts: kept in this
 * browser, and on the account when signed in, so they apply wherever the person signs in.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';
import { Router } from '@vaadin/router';

import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

import { localeLabel } from '@archiyou/core/src/i18n/locales';

import { allLocales } from '../i18n/locale-codes.js';
import { userState } from '../state/core.js';
import { userSettings, settingsSync, setUserSetting, type UserSettings } from '../state/settings.js';

/** The option of a setting that is not set: its default */
const AUTOMATIC = 'auto';

@localized()
@customElement('page-settings')
export class PageSettings extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const settings = userSettings.get();
    return html`
      <div class="page">
        <h1>${msg('Settings')}</h1>
        <p class="intro">${this._whereKept()}</p>

        <section>
          <wa-select
            label=${msg('Language')}
            hint=${msg('Archiyou, the help and configurators in this language, as far as they are translated into it; the rest stays in English. Automatic: configurators and help in the language of your browser, Archiyou in English.')}
            @change=${(e: Event) => this._set('locale', this._valueOf(e))}
          >
            <wa-option value=${AUTOMATIC} ?selected=${!settings.locale}>${msg('Automatic')}</wa-option>
            ${allLocales.map(locale => html`<wa-option value=${locale} lang=${locale} ?selected=${settings.locale === locale}>${localeLabel(locale)}</wa-option>`)}
          </wa-select>
        </section>

        <section>
          <wa-select
            label=${msg('Units in configurators')}
            hint=${msg('Measurements, dimensions and documents of a configurator in these units. You can still switch in the configurator itself.')}
            @change=${(e: Event) => this._set('unitSystem', this._valueOf(e) as UserSettings['unitSystem'])}
          >
            <wa-option value=${AUTOMATIC} ?selected=${!settings.unitSystem}>${msg('As the configurator was made')}</wa-option>
            <wa-option value="metric" ?selected=${settings.unitSystem === 'metric'}>${msg('Metric (mm, cm, m)')}</wa-option>
            <wa-option value="imperial" ?selected=${settings.unitSystem === 'imperial'}>${msg('Imperial (inch, feet)')}</wa-option>
          </wa-select>
        </section>

        <section>
          <wa-select
            label=${msg('Theme')}
            @change=${(e: Event) => this._set('theme', this._valueOf(e, 'system') as UserSettings['theme'])}
          >
            <wa-option value="system" ?selected=${!settings.theme}>${msg('Match system')}</wa-option>
            <wa-option value="light" ?selected=${settings.theme === 'light'}>${msg('Light')}</wa-option>
            <wa-option value="dark" ?selected=${settings.theme === 'dark'}>${msg('Dark')}</wa-option>
          </wa-select>
        </section>

        ${this._renderSync()}
      </div>
    `;
  }

  private _whereKept()
  {
    const user = userState.get();
    if (user.anonymous)
    {
      return html`${msg('These settings are kept in this browser.')}
        <a href="/login?next=%2Fsettings" @click=${this._signIn}>${msg('Sign in')}</a>
        ${msg('to keep them with your account, wherever you sign in.')}`;
    }
    const who = user.name || user.email || user.id || '';
    return msg(str`These settings are kept with your account ${who}, and apply wherever you sign in.`);
  }

  private _renderSync()
  {
    switch (settingsSync.get())
    {
      case 'saving': return html`<p class="sync muted">${msg('Saving…')}</p>`;
      case 'saved': return html`<p class="sync muted"><wa-icon library="lucide" name="check"></wa-icon> ${msg('Saved to your account')}</p>`;
      case 'failed': return html`<p class="sync notice">${msg('Could not save to your account. The settings apply in this browser; the next change tries again.')}</p>`;
      default: return nothing;
    }
  }

  // ── 4. Behaviour & Methods ──

  /** The picked value, undefined for the default (AUTOMATIC, or `none` where given) */
  private _valueOf(e: Event, none: string = AUTOMATIC): string | undefined
  {
    const value = (e.target as HTMLSelectElement).value;
    return value && value !== none ? value : undefined;
  }

  private _set<K extends keyof UserSettings>(key: K, value: string | undefined)
  {
    setUserSetting(key, value as UserSettings[K] | undefined);
  }

  private _signIn(e: Event)
  {
    e.preventDefault();
    Router.go(`/login?next=${encodeURIComponent('/settings')}`);
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      height: 100%;
      overflow-y: auto;
      background: var(--color-bg);
      color: var(--color-text);
    }

    .page {
      max-width: 720px;
      margin: 0 auto;
      padding: var(--space2xl) var(--space-lg);
    }

    h1 {
      font-family: var(--font-display, var(--font-sans));
      font-size: var(--text2xl);
      margin: 0 0 var(--space-sm);
    }

    p {
      margin: 0 0 var(--space-md);
      font-size: var(--text-sm);
    }

    .intro,
    .muted {
      color: var(--color-text-muted);
    }

    a {
      color: var(--color-primary);
    }

    section {
      border-top: 1px solid var(--color-border);
      padding-top: var(--space-lg);
      margin-top: var(--space-lg);
    }

    wa-select {
      max-width: 28rem;
    }

    .sync {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      margin-top: var(--space-xl);
    }

    .notice {
      background: color-mix(in srgb, var(--color-warning, #f59e0b) 14%, transparent);
      border-radius: var(--radius-md);
      padding: var(--space-sm) var(--space-md);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-settings': PageSettings;
  }
}
