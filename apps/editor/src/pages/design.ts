/**
 * <page-design> — one open design, at /designs/:author/:name (design F, "single column").
 *
 * The live configurator at full width, then what the design is: title, author, version,
 * licence, when it changed, its description and tags; then what people made of it and said
 * about it (<design-contributions>, plans/COMMUNITY.md M4). "Open with these sizes" on a build
 * puts the configurator on that build's sizes.
 *
 * The configurator is the published one in a frame, as any site embeds it
 * (/configurators/:author/:name:version?embed=1). It cannot sit in this page directly: it
 * takes over the app's active script and execution target, which belong to the editor in
 * this layout. Through the frame's messages (services/host-events) the visitor's sizes go
 * into this page's address, `/designs/maker/shelf?WIDTH=900`, so the link they copy opens on
 * the same model; and that query goes into the frame when the page opens.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';
import type { RouterLocation } from '@vaadin/router';

import type { CommunityDesign } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/format-date/format-date.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/rating/rating.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@archiyou/ui/community/design-contributions.js';

import { ApiError } from '../services/api.js';
import { designPathWith, fetchCommunityDesign, valuesFromQuery } from '../services/community.js';

/** The envelope of what a published configurator posts to the page around it. The same as
 *  HOST_MESSAGE_SOURCE in services/host-events, written out: importing that module would pull
 *  the configurator's state into this page. */
const CONFIGURATOR_MESSAGE_SOURCE = 'archiyou-configurator';

/** 'CC-BY-SA-4.0' → 'CC BY-SA 4.0', as licences are written. */
function licenceLabel(licence: string): string
{
  return licence.replace(/^CC-/, 'CC ').replace(/-(\d+(\.\d+)?)$/, ' $1');
}

@localized()
@customElement('page-design')
export class PageDesign extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    if (this._status === 'loading')
    {
      return html`<div class="state"><wa-spinner></wa-spinner></div>`;
    }
    if (this._status !== 'ready' || !this._design)
    {
      return html`
        <div class="state">
          <wa-icon library="lucide" name=${this._status === 'not-found' ? 'search-x' : 'triangle-alert'}></wa-icon>
          <p>${this._status === 'not-found' ? msg('This design is not (or no longer) public.') : this._error}</p>
          <wa-button href="/community" size="small">${msg('All designs')}</wa-button>
        </div>`;
    }

    const d = this._design;
    return html`
      <div class="viewer">
        <iframe
          src=${this._frameSrc(d)}
          title=${msg(str`Configurator of ${d.title}`)}
          allow="fullscreen; clipboard-write"
        ></iframe>
      </div>

      <article class="content">
        <a class="back" href="/community">
          <wa-icon library="lucide" name="arrow-left"></wa-icon>${msg('Community')}
        </a>
        <h1>${d.title}</h1>
        <p class="meta">
          <span>${msg(str`by ${d.author}`)}</span>
          <span>v${d.version}</span>
          ${d.licence ? html`<span>${licenceLabel(d.licence)}</span>` : nothing}
          <span>${msg('updated')} <wa-format-date date=${d.updated} day="numeric" month="short" year="numeric"></wa-format-date></span>
        </p>
        ${d.builds || d.rating
          ? html`
            <p class="stats">
              ${d.rating
                ? html`
                  <span class="rating">
                    <wa-rating readonly size="small" value=${d.rating} precision="0.5" label=${msg(str`Rated ${d.rating} of 5`)}></wa-rating>
                    ${d.rating.toFixed(1)} <span class="muted">(${d.ratings})</span>
                  </span>`
                : nothing}
              <span>${d.builds === 1 ? msg('1 build') : msg(str`${d.builds} builds`)}</span>
            </p>`
          : nothing}
        ${d.description ? html`<p class="description">${d.description}</p>` : nothing}
        ${d.tags.length
          ? html`
            <div class="tags">
              ${d.tags.map(tag => html`<a class="tag" href=${`/community?tag=${encodeURIComponent(tag)}`}>${tag}</a>`)}
            </div>`
          : nothing}
        <div class="actions">
          <wa-button appearance="outlined" href=${this._fullScreenHref(d)} target="_blank">
            <wa-icon slot="start" library="lucide" name="maximize-2"></wa-icon>
            ${msg('Open full screen')}
          </wa-button>
        </div>

        <design-contributions
          .design=${d}
          .values=${valuesFromQuery(this._query.split('#')[0])}
          @open-values=${this._openValues}
          @contributions-changed=${this._refresh}
        ></design-contributions>
      </article>
    `;
  }

  // ── 2. State & Properties ──
  @property({ attribute: false }) location?: RouterLocation;

  @state() private _design: CommunityDesign | null = null;
  @state() private _status: 'loading' | 'ready' | 'not-found' | 'error' = 'loading';
  @state() private _error = '';
  /** The configuration in the address (`WIDTH=900&preset=Large`), kept as the visitor changes it. */
  @state() private _query = '';

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    // Read once: the frame is made with it, and from then on the frame tells what changed. An
    // anchor to a build or a question is this page's, not the configurator's.
    const hash = /^#contribution-/.test(window.location.hash) ? '' : window.location.hash;
    this._query = window.location.search.replace(/^\?/, '') + hash;
    this._frameQuery = this._query;
    window.addEventListener('message', this._onFrameMessage);
    void this._load();
  }

  override disconnectedCallback()
  {
    super.disconnectedCallback();
    window.removeEventListener('message', this._onFrameMessage);
  }

  // ── 4. Behaviour & Methods ──
  /** The query the page opened with, for the frame. Not `_query`: a frame whose src followed
   *  every change would reload and start the configurator over. */
  private _frameQuery = '';

  private async _load()
  {
    const params = (this.location?.params ?? {}) as Record<string, string>;
    if (!params.author || !params.name)
    {
      this._status = 'not-found';
      return;
    }
    try
    {
      this._design = await fetchCommunityDesign(params.author, params.name);
      this._status = 'ready';
    }
    catch (err)
    {
      if (err instanceof ApiError && err.status === 404)
      {
        this._status = 'not-found';
        return;
      }
      this._status = 'error';
      this._error = (err as Error)?.message || msg('The design could not be loaded.');
    }
  }

  /** The counts changed (something was added or hidden): read the design again, quietly. */
  private _refresh = async () =>
  {
    const d = this._design;
    if (!d) return;
    try
    {
      this._design = await fetchCommunityDesign(d.author, d.name);
    }
    catch
    {
      /* the counts stay as they were */
    }
  };

  /** A build's "Open with these sizes": the configurator, and the address, on its sizes. */
  private _openValues = (e: CustomEvent<{ values: Record<string, unknown> }>) =>
  {
    const d = this._design;
    if (!d) return;
    const path = designPathWith(d, e.detail.values);
    const query = path.includes('?') ? path.slice(path.indexOf('?') + 1) : '';
    this._query = query;
    // A new src: the frame starts again, on these sizes
    this._frameQuery = query;
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    this.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** The published configurator, embedded, on the configuration of this page's address.
   *  Pinned to the version shown, so the page and the model agree. */
  private _frameSrc(d: CommunityDesign): string
  {
    const [search, hash] = this._frameQuery.split('#');
    const query = ['embed=1', search].filter(Boolean).join('&');
    return `${this._configuratorPath(d)}?${query}${hash ? `#${hash}` : ''}`;
  }

  /** The same configurator on its own page, on the configuration shown now. */
  private _fullScreenHref(d: CommunityDesign): string
  {
    const [search, hash] = this._query.split('#');
    return `${this._configuratorPath(d)}${search ? `?${search}` : ''}${hash ? `#${hash}` : ''}`;
  }

  private _configuratorPath(d: CommunityDesign): string
  {
    return `/configurators/${encodeURIComponent(d.author)}/${encodeURIComponent(d.name)}:${encodeURIComponent(d.version)}`;
  }

  /** What the configurator in the frame tells: a new configuration goes into the address. */
  private _onFrameMessage = (event: MessageEvent) =>
  {
    const frame = this.renderRoot.querySelector('iframe');
    if (!frame || event.source !== frame.contentWindow || event.origin !== window.location.origin) return;
    const data = event.data as { source?: string; type?: string; query?: unknown } | null;
    if (data?.source !== CONFIGURATOR_MESSAGE_SOURCE || typeof data.query !== 'string') return;
    if (!['ready', 'change', 'preset'].includes(data.type ?? '')) return;
    if (data.query === this._query) return;

    this._query = data.query;
    const [search, hash] = data.query.split('#');
    const url = `${window.location.pathname}${search ? `?${search}` : ''}${hash ? `#${hash}` : ''}`;
    window.history.replaceState(window.history.state, '', url);
  };

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      box-sizing: border-box;
      background: var(--color-surface-subtle);
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    .viewer {
      height: min(72vh, 760px);
      min-height: 420px;
      background: var(--color-bg-elevated);
    }

    iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
    }

    .content {
      display: flex;
      flex-direction: column;
      gap: var(--space-lg);
      max-width: 880px;
      margin: 0 auto;
      padding: var(--space2xl) var(--space2xl) var(--space4xl);
    }

    .back {
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
      align-self: flex-start;
      font-size: var(--text-sm);
      font-weight: 600;
      color: var(--color-primary);
      text-decoration: none;
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text4xl);
      font-weight: 600;
      line-height: 1.2;
    }

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs) var(--space-md);
      margin: 0;
      font-size: var(--text-sm);
      color: var(--color-text-gray);
    }

    .stats {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-xs) var(--space-lg);
      margin: 0;
      font-size: var(--text-sm);
      font-weight: 600;
    }

    .rating {
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
    }

    .muted {
      font-weight: 400;
      color: var(--color-text-gray);
    }

    design-contributions {
      margin-top: var(--space-xl);
    }

    .description {
      margin: 0;
      font-size: var(--text-base);
      line-height: 1.7;
      white-space: pre-line;
    }

    .tags {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-sm);
    }

    .tag {
      padding: 2px var(--space-sm);
      border-radius: var(--radius-sm);
      background: var(--color-bg-elevated);
      font-size: var(--text-xs);
      color: var(--color-text-gray);
      text-decoration: none;
    }

    .tag:hover {
      color: var(--color-primary);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-sm);
    }

    .state {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-md);
      padding: var(--space4xl) var(--space-lg);
      text-align: center;
      color: var(--color-text-gray);
    }

    .state wa-icon {
      font-size: var(--text3xl);
    }

    .state p {
      margin: 0;
    }

    @media (max-width: 48rem) {
      .viewer {
        height: 80vh;
        min-height: 480px;
      }

      .content {
        padding: var(--space-xl) var(--space-lg) var(--space3xl);
      }

      h1 {
        font-size: var(--text3xl);
      }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-design': PageDesign;
  }
}
