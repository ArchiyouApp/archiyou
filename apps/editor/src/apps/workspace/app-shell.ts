/**
 * <app-shell> — top-level custom element.
 *
 * Responsibilities:
 *  - Provides the router outlet (<main id="outlet">)
 *  - Initialises @vaadin/router in firstUpdated()
 *  - Applies system dark-theme preference on startup
 *
 * The chrome locale is the language of the settings (state/settings.ts), the source
 * locale when none is set; a configurator shows its own from its language picker while it
 * is on screen (i18n/locale-config.ts).
 */

import { LitElement, html, css } from 'lit';
import { customElement } from 'lit/decorators.js';
import { initRouter } from './router.js';
import { applyStoredTheme } from '../../styles/dark-theme.js';
import { applyInterfaceLocale } from '../../state/settings.js';

@customElement('app-shell')
export class AppShell extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    return html`<main id="outlet"></main>`;
  }

  // ── 3. Lifecycle ──
  override firstUpdated()
  {
    applyStoredTheme();
    void applyInterfaceLocale();

    // NO kernel warmup here. This runs before the router has resolved anything, so
    // warming up would download ~26MB of CAD kernel on EVERY page — including a
    // published configurator that is going to execute server-side and never needs
    // one. The pages that run scripts warm up themselves (the editor, a configurator,
    // the delivery dialog). See services/execution-service.ts.

    const outlet = this.renderRoot.querySelector<HTMLElement>('#outlet')!;
    initRouter(outlet);
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100dvh;
      font-family: var(--font-sans);
      background: var(--color-bg);
      color: var(--color-text);
    }

    main {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'app-shell': AppShell;
  }
}
