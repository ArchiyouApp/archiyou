/**
 * <configurator-locale-select> — language picker for a published configurator.
 *
 * Only rendered when the configurator actually carries more than one language. A picker
 * offering languages that would silently fall back to the original is worse than none.
 *
 * It sits inside the header's version pill and shows the language code (NL, FR); the
 * list it opens shows native names. The script's own source language leads the list
 * and says "(original)": machine translation is good enough to ship but
 * not good enough to pass off as authored copy, and a reader who notices an odd phrase
 * should be able to find the author's own words.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import {
  availableLocales, configuratorLocale, scriptLocale,
  setConfiguratorLocale, localeLabel,
} from '@archiyou/editor/src/state/locale';

@localized()
@customElement('configurator-locale-select')
export class ConfiguratorLocaleSelect extends SignalWatcher(LitElement)
{
  override render()
  {
    const locales = availableLocales.get();
    if (locales.length < 2) return nothing;

    const active = configuratorLocale.get();
    const source = scriptLocale.get();

    return html`
      <label class="wrap" title=${msg('Language')}>
        <span class="code">${active.toUpperCase()}</span>
        <select
          class="select"
          aria-label=${msg('Language')}
          @change=${(e: Event) => setConfiguratorLocale((e.target as HTMLSelectElement).value)}
        >
          ${locales.map(locale => html`
            <option value=${locale} ?selected=${locale === active}>
              ${locale === source ? msg(str`${localeLabel(locale)} (original)`) : localeLabel(locale)}
            </option>`)}
        </select>
        <wa-icon class="chevron" library="lucide" name="chevron-down"></wa-icon>
      </label>
    `;
  }

  static override styles = css`
    /* No box of its own: with one language it renders nothing and must leave no gap in
       the version pill around it. */
    :host { display: contents; }

    /* Sits inside the version pill (configurator-header), set off by a divider, and
       takes the pill's font and grey. The chevron says it opens. */
    .wrap
    {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
      padding-left: var(--space-sm);
      border-left: 1px solid var(--color-border, #cfcfcf);
      color: inherit;
      cursor: pointer;
      white-space: nowrap;
    }

    .wrap:hover { color: var(--color-text); }
    .wrap:focus-within { outline: 2px solid var(--color-primary); outline-offset: 2px; border-radius: var(--radius-sm, 4px); }

    .wrap wa-icon { font-size: var(--text-xs); pointer-events: none; }

    .code { font-weight: 600; }

    /* Invisible, over the whole pill: a click anywhere opens the native list, which is
       what keyboards, screen readers and phones handle best. */
    .select
    {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      cursor: pointer;
      font: inherit;
    }

    /* Touch: finger-sized, and 16px so iOS doesn't zoom when the list opens. */
    @media (pointer: coarse)
    {
      .wrap { min-height: var(--hit-min); }
      .select { font-size: var(--input-font-size); }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-locale-select': ConfiguratorLocaleSelect;
  }
}
