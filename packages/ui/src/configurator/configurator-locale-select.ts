/**
 * <configurator-locale-select> — language picker for a published configurator.
 *
 * Only rendered when the configurator actually carries more than one language. A picker
 * offering languages that would silently fall back to the original is worse than none.
 *
 * It sits inside the header's version pill and shows the language code (NL, FR); the
 * menu it opens, anchored under it, shows native names with a check at the active one.
 * A Web Awesome dropdown rather than a native <select>: a native list opens wherever the
 * platform puts it (a dialog in the middle of a phone's screen), not at the button. The script's own source language leads the list
 * and says "(original)": machine translation is good enough to ship but
 * not good enough to pass off as authored copy, and a reader who notices an odd phrase
 * should be able to find the author's own words.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import '@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js';

import {
  availableLocales, configuratorLocale, scriptLocale,
  setConfiguratorLocale, localeLabel,
} from '@archiyou/editor/src/state/locale';

@localized()
@customElement('configurator-locale-select')
export class ConfiguratorLocaleSelect extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const locales = availableLocales.get();
    if (locales.length < 2) return nothing;

    const active = configuratorLocale.get();
    const source = scriptLocale.get();

    return html`
      <wa-dropdown placement="bottom-end" @wa-select=${this._handleSelect}>
        <button slot="trigger" class="wrap" part="wrap" title=${msg('Language')} aria-label=${msg('Language')}>
          <span class="code">${active.toUpperCase()}</span>
          <wa-icon class="chevron" library="lucide" name="chevron-down"></wa-icon>
        </button>

        ${locales.map(locale => html`
          <wa-dropdown-item type="checkbox" value=${locale} .checked=${live(locale === active)} lang=${locale}>
            ${locale === source ? msg(str`${localeLabel(locale)} (original)`) : localeLabel(locale)}
          </wa-dropdown-item>`)}
      </wa-dropdown>
    `;
  }

  // ── 4. Behaviour & Methods ──
  private _handleSelect(e: CustomEvent<{ item: { value: string } }>)
  {
    setConfiguratorLocale(e.detail.item.value);
    // Picking the active language again unticks its item: render to tick it again.
    this.requestUpdate();
  }

  // ── 5. Styles ──
  static override styles = css`
    /* No box of its own: with one language it renders nothing and must leave no gap in
       the version pill around it. */
    :host { display: contents; }

    wa-dropdown
    {
      --wa-font-size-m: var(--text-sm, 0.875rem);
    }

    /* Long lists (eleven languages) scroll inside the menu instead of running off the screen. */
    wa-dropdown::part(menu)
    {
      max-height: min(20rem, 60vh);
      overflow-y: auto;
      font-family: var(--font-sans);
    }

    /* Sits inside the version pill (configurator-header), set off by a divider, and
       takes the pill's font and grey. The chevron says it opens. */
    .wrap
    {
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
      margin: 0;
      padding: 0 0 0 var(--space-sm);
      border: none;
      border-left: 1px solid var(--color-border, #cfcfcf);
      background: none;
      color: inherit;
      font: inherit;
      line-height: inherit;
      cursor: pointer;
      white-space: nowrap;
    }

    .wrap:hover { color: var(--color-text); }

    /* A ring for the keyboard only, snug around the code: no frame after a click. */
    .wrap:focus { outline: none; }
    .wrap:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; border-radius: var(--radius-sm, 4px); }

    .wrap wa-icon { font-size: var(--text-xs); pointer-events: none; }

    .code { font-weight: 600; }

    /* Touch: a finger-sized target, without growing the pill: the extra height is
       padding that a negative margin takes back. */
    @media (pointer: coarse)
    {
      .wrap
      {
        padding-block: 12px;
        margin-block: -12px;
      }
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
