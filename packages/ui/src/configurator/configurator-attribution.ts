/**
 * configurator-attribution — the small "made with Archiyou" sticker that floats over
 * a corner of the configurator viewer.
 */

import { LitElement, html, css } from 'lit';
import { customElement } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';

/** Where the Archiyou logo links to. */
const ARCHIYOU_URL = 'https://archiyou.com';

@localized()
@customElement('configurator-attribution')
export class ConfiguratorAttribution extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <a class="bar" href=${ARCHIYOU_URL} target="_blank" rel="noopener"
          title=${msg('Made with Archiyou')}>
        <img src="/img/archiyou_logo_header.png" alt="Archiyou">
      </a>
    `;
  }

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: flex;
      font-family: var(--font-sans);
    }

    /* Deliberately white in both themes — it reads as a sticker on the model,
       and the dark-text Archiyou logo needs a light ground. */
    .bar
    {
      display: flex;
      align-items: center;
      padding: 6px 12px;
      border-radius: var(--radius-full, 9999px);
      background: var(--color-white, #fff);
      line-height: 0;
      opacity: 0.9;
    }

    .bar:hover { opacity: 1; }

    .bar img
    {
      height: 14px;
      width: auto;
      display: block;
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-attribution': ConfiguratorAttribution;
  }
}
