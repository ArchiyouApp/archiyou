/**
 * page-published-configurator — standalone configurator for a published script.
 *
 * Served at /configurators/:user/:scriptAndVersion (a top-level route, no editor
 * nav-bar, so it is embeddable). Fetches the published script from the backend,
 * loads it as the active (read-only) script via openSharedScript(), then renders
 * the shared <page-configurator>. The configurator warms up the worker and runs
 * the script on mount, so it is only rendered once the script is loaded.
 *
 * This is also where the execution backend is chosen. A version an admin has marked
 * `published.validated` runs SERVER-SIDE, which means this page never loads the CAD
 * kernel — ~26MB it would otherwise download just to show a GLB and a metrics bar.
 * The decision has to be made here, before <page-configurator> mounts and calls
 * warmupWorker(). `?exec=client` forces the browser kernel for debugging (comparing
 * the two backends is how you check a server result renders identically).
 *
 * `?embed=1` marks a configurator shown inside another site (see isEmbedded()), the `ui.*`
 * keys set what it shows (state/configurator-display) and the colours and theme it shows it in
 * (styles/brand-colors), and `?preset=Large` opens a preset. `?project=<id>` comes from a
 * project's "From configurator": "Save as project" then adds to that project.
 */

import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';
import { type RouterLocation } from '@vaadin/router';

import type { ScriptData } from '@archiyou/core/src/execution/types';
import { projectLabel } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@archiyou/ui/configurator/configurator.js';

import { openSharedScript } from '../state/workspace';
import {
  applyConfiguratorParamsFromQuery, configuratorProject, deliveryTokenFromUrl, isEmbedded, projectIdFromUrl,
} from '../state/configurator-url';
import { applyDisplayFromQuery, configuratorDisplay, resetDisplay } from '../state/configurator-display';
import { applyBrandColors, removeBrandColors } from '../styles/brand-colors.js';
import { overrideTheme } from '../styles/dark-theme.js';
import { applyLocaleFromQuery, detectPreferredLocale } from '../state/locale';
import { setChromeLocale } from '../i18n/locale-config';
import { allLocales } from '../i18n/locale-codes';
import { fetchPublishedScriptVersion } from '../services/publishing.js';
import { fetchProject, reportAdjustOpened } from '../services/projects.js';
import { setServerExecutionTarget, setPublishedScript, type ServerExecutionTarget } from '../services/execution-service.js';

@localized()
@customElement('page-published-configurator')
export class PagePublishedConfigurator extends SignalWatcher(LitElement)
{
  @property({ attribute: false }) location?: RouterLocation;

  @state() private _status: 'loading' | 'ready' | 'error' = 'loading';
  /** Why the configurator could not be shown: a known case, or the server's own words. */
  @state() private _error: { reason: 'invalid' | 'not-found' | 'failed', detail?: string } | null = null;
  /** Shown inside another site's page (`?embed=1`). */
  private _embedded = false;

  override connectedCallback()
  {
    super.connectedCallback();
    // ?lang=de wins over the browser's preference: a link shared in one language should
    // open in that language for whoever follows it.
    applyLocaleFromQuery(window.location.search);
    this._embedded = isEmbedded(window.location.search);
    // ?ui.header=0&ui.style=techdraw… — what the site embedding it wants to show.
    applyDisplayFromQuery(window.location.search);
    // ?ui.primary=1a659e&ui.theme=light — in the colours of the site around it, set on this
    // element so they reach every component below and outlive a theme switch.
    const display = configuratorDisplay.get();
    applyBrandColors(this, display.colors);
    overrideTheme(display.theme);
    // Until the script is here, its languages are unknown: the visitor's own language
    // for the loading and error states. The configurator takes over once it mounts.
    void setChromeLocale(detectPreferredLocale([...allLocales]));
    void this._load();
  }

  override disconnectedCallback()
  {
    super.disconnectedCallback();
    // The target is module-scoped, so it MUST NOT outlive this page: navigating on to
    // the editor would otherwise leave it POSTing this configurator's script instead of
    // running the one being edited. <layout-main> clears it too, so neither teardown
    // order can leave a stale one behind.
    setServerExecutionTarget(null);
    setPublishedScript(null);
    configuratorProject.set(null);
    // Nor its display options, colours and theme: the editor's Configurator Preview shows
    // everything, in Archiyou's colours and the visitor's own theme.
    removeBrandColors(this);
    overrideTheme(null);
    resetDisplay();
  }

  private async _load()
  {
    const params = (this.location?.params ?? {}) as Record<string, string>;
    const user = params.user;
    const scriptAndVersion = params.scriptAndVersion;

    if (!user || !scriptAndVersion)
    {
      this._status = 'error';
      this._error = { reason: 'invalid' };
      return;
    }

    try
    {
      const data = await fetchPublishedScriptVersion(user, scriptAndVersion);
      if (!data)
      {
        this._status = 'error';
        this._error = { reason: 'not-found', detail: `${user}/${scriptAndVersion}` };
        return;
      }
      // Load read-only as the active script; the configurator picks it up.
      openSharedScript(data as unknown as Record<string, any>);
      // Before <page-configurator> mounts: it calls warmupWorker() on connect, which
      // is a no-op once a server target is set. Getting here late would download the
      // kernel anyway and waste the whole point.
      setServerExecutionTarget(this._serverTarget(user, scriptAndVersion, data));
      // A visitor may be signed out: module bundles come on the author's entitlement.
      setPublishedScript(`${user}/${scriptAndVersion}`);
      // ?preset=Large&WIDTH=1200 — a shared link opens on that exact model. Applied
      // after the script is loaded (its params are what type the raw strings) and
      // before <page-configurator> mounts, so the first run is already the right one.
      applyConfiguratorParamsFromQuery(window.location.search + window.location.hash);
      // Opened from a delivery's "Adjust this design": the professional sees that it was
      const delivery = deliveryTokenFromUrl();
      if (delivery) reportAdjustOpened(delivery);
      this._setProject(projectIdFromUrl());
      this._status = 'ready';
    }
    catch (err)
    {
      this._status = 'error';
      this._error = { reason: 'failed', detail: (err as Error)?.message };
    }
  }

  /** The project this was opened from: its id at once, its number and title when the server answers
   *  (not at all for someone else's project or a signed-out visitor, who still get the link). */
  private _setProject(id: string | null)
  {
    configuratorProject.set(id ? { id, label: '', title: '' } : null);
    if (!id) return;
    fetchProject(id)
      .then(p => { if (configuratorProject.get()?.id === id) configuratorProject.set({ id, label: projectLabel(p.number), title: p.title }); })
      .catch(() => { /* the button still works, without the number */ });
  }

  /** Server-side when an admin validated this version, unless ?exec=client says
   *  otherwise. Null ⇒ run in the browser, as before.
   *
   *  `validated` is server-owned (the API stamps it on read and refuses client
   *  writes), so trusting it here is safe — and it is only a hint regardless: the
   *  execute endpoint re-checks it and 401s if it is not actually set. */
  private _serverTarget(user: string, scriptAndVersion: string, data: ScriptData): ServerExecutionTarget | null
  {
    const exec = new URLSearchParams(window.location.search).get('exec');
    if (exec === 'client') return null;
    if (data.published?.validated !== true) return null;
    return { user, scriptAndVersion };
  }

  /** At render time, so the message follows a chrome locale that arrives later. */
  private _errorText(): string
  {
    const error = this._error;
    if (error?.reason === 'invalid') return msg('Invalid configurator URL.');
    if (error?.reason === 'not-found') return msg(str`Configurator “${error.detail}” was not found.`);
    return error?.detail || msg('Failed to load the configurator.');
  }

  override render()
  {
    if (this._status === 'loading')
    {
      return html`<div class="center"><wa-spinner></wa-spinner></div>`;
    }
    if (this._status === 'error')
    {
      return html`
        <div class="center error">
          <wa-icon library="lucide" name="triangle-alert"></wa-icon>
          <p>${this._errorText()}</p>
        </div>`;
    }
    return html`<page-configurator ?embedded=${this._embedded}></page-configurator>`;
  }

  static override styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100dvh;
      background: var(--color-bg, #fff);
    }

    page-configurator {
      /* Must stay flex column — the component lays out its split-panel (fills)
         and the fixed-height metric bar as flex children. A plain display of
         block here overrides the component's own :host rule and collapses the
         layout, making the metric bar drift with the split divider. */
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }

    .center {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      width: 100%;
      height: 100dvh;
      font-family: var(--font-sans);
      color: var(--color-text-muted, #666);
    }
    .center.error wa-icon { font-size: 32px; color: var(--color-warning, #d97706); }
    .center.error p { margin: 0; font-size: var(--text-sm, 0.875rem); max-width: 380px; text-align: center; }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-published-configurator': PagePublishedConfigurator;
  }
}
