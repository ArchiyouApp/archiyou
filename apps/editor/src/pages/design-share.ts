/**
 * page-design-share — where the QR code on the plans of an open design lands:
 * `/designs/{author}/{name}/share?v={version}&{sizes}` (core docs/Document.ts makes the link).
 *
 * Standalone, like pages/delivery.ts: no nav-bar and no CAD kernel, because it opens on a
 * phone, often on a building site. It says which design and which sizes the plans were made
 * with, and holds <share-contribution-form>. Once sent, it links to the design page, where what
 * was sent shows at once (plans/COMMUNITY.md: trust first, checks afterwards).
 *
 * `?kind=talk` opens it on "A question or remark".
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { RouterLocation } from '@vaadin/router';
import { msg, str } from '@lit/localize';

import type { CommunityDesign, ContributionKind } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@archiyou/ui/community/share-contribution-form.js';

import { ApiError } from '../services/api.js';
import { designPath, fetchCommunityDesign } from '../services/community.js';

type Status = 'loading' | 'form' | 'sent' | 'missing' | 'error';

/** The sizes in the link, as the script's values: numbers where they read as one. */
function valuesFromQuery(query: URLSearchParams): Record<string, unknown>
{
  return [...query.entries()]
    .filter(([key]) => key !== 'v' && key !== 'kind')
    .reduce<Record<string, unknown>>((acc, [key, raw]) =>
    {
      const number = raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
      return { ...acc, [key]: number ?? (raw === 'true' ? true : raw === 'false' ? false : raw) };
    }, {});
}

@customElement('page-design-share')
export class PageDesignShare extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <main class="sheet">
        <header class="top">
          <a class="logo" href="/community"><img src="/img/archiyou_logo_header.png" alt="Archiyou" /></a>
        </header>
        ${this._renderBody()}
      </main>
    `;
  }

  private _renderBody()
  {
    const design = this._design;
    switch (this._status)
    {
      case 'loading':
        return html`<wa-icon class="big-icon spin" library="lucide" name="loader-circle"></wa-icon>`;

      case 'form':
        return design
          ? html`
            ${this._renderDesign(design)}
            <share-contribution-form
              .design=${design}
              .version=${this._version}
              .values=${this._values}
              .kind=${this._kind}
              source=${this._version ? 'qr' : 'web'}
              @contribution-sent=${this._onSent}
            ></share-contribution-form>`
          : nothing;

      case 'sent':
        return html`
          <section class="message">
            <wa-icon class="big-icon ok" library="lucide" name="circle-check"></wa-icon>
            <h1>${msg('Thank you!')}</h1>
            <p>${msg('It is on the design page now. The author gets a message about it.')}</p>
            <wa-button variant="brand" size="large" class="wide" href=${this._sentHref()}>
              ${msg('See it on the design page')}
            </wa-button>
          </section>
        `;

      case 'missing':
      case 'error':
        return html`
          <section class="message">
            <wa-icon class="big-icon warn" library="lucide" name="triangle-alert"></wa-icon>
            <h1>${this._status === 'missing' ? msg('This design is not open (any more)') : msg('Something went wrong')}</h1>
            <p>${this._status === 'missing'
              ? msg('Its author may have stopped sharing it. Other open designs are in the community.')
              : this._error}</p>
            <wa-button variant="neutral" class="wide" href="/community">${msg('To the community')}</wa-button>
          </section>
        `;
    }
  }

  private _renderDesign(design: CommunityDesign)
  {
    const sizes = Object.entries(this._values);
    return html`
      <section class="design">
        ${design.thumbnail ? html`<img class="thumb" src=${design.thumbnail} alt="" />` : nothing}
        <div class="about">
          <h1>${design.title}</h1>
          <span class="by">
            ${msg(str`by ${design.author}`)}
            ${this._version ? html` · ${msg(str`plans of version ${this._version}`)}` : nothing}
          </span>
        </div>
      </section>
      ${sizes.length
        ? html`
          <dl class="sizes" aria-label=${msg('Made with these sizes')}>
            ${sizes.map(([key, value]) => html`<div><dt>${key}</dt><dd>${String(value)}</dd></div>`)}
          </dl>`
        : nothing}
    `;
  }

  // ── 2. State & Properties ──
  @property({ attribute: false }) location?: RouterLocation;

  @state() private _status: Status = 'loading';
  @state() private _design: CommunityDesign | null = null;
  @state() private _error = '';
  @state() private _sentId = '';

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    const query = new URLSearchParams(window.location.search);
    this._version = query.get('v');
    this._kind = query.get('kind') === 'talk' ? 'talk' : 'build';
    this._values = valuesFromQuery(query);
    void this._load();
  }

  // ── 4. Behaviour ──
  private _version: string | null = null;
  private _kind: ContributionKind = 'build';
  private _values: Record<string, unknown> = {};

  private async _load()
  {
    const params = (this.location?.params ?? {}) as Record<string, string>;
    if (!params.author || !params.name)
    {
      this._status = 'missing';
      return;
    }
    try
    {
      this._design = await fetchCommunityDesign(params.author, params.name);
      this._status = 'form';
    }
    catch (err)
    {
      if (err instanceof ApiError && err.status === 404)
      {
        this._status = 'missing';
        return;
      }
      this._error = (err as Error)?.message || msg('Please try again later.');
      this._status = 'error';
    }
  }

  private _onSent(e: CustomEvent<{ id: string }>)
  {
    this._sentId = e.detail.id;
    this._status = 'sent';
    window.scrollTo({ top: 0 });
  }

  private _sentHref(): string
  {
    return this._design ? `${designPath(this._design)}#contribution-${this._sentId}` : '/community';
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      min-height: 100vh;
      box-sizing: border-box;
      background: var(--color-gray);
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    .sheet {
      display: flex;
      flex-direction: column;
      gap: var(--space-xl);
      max-width: 560px;
      min-height: 100vh;
      margin: 0 auto;
      padding: var(--space-lg);
      background: var(--color-bg-elevated);
    }

    .top {
      display: flex;
      justify-content: center;
    }

    .logo {
      display: inline-flex;
      padding: 8px 14px;
      border-radius: var(--radius-lg);
      background: #ffffff;
    }

    .logo img {
      display: block;
      height: 32px;
    }

    .design {
      display: flex;
      align-items: center;
      gap: var(--space-md);
    }

    .thumb {
      flex: none;
      width: 72px;
      height: 72px;
      object-fit: cover;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: #ffffff;
    }

    .about {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      min-width: 0;
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text2xl);
      line-height: 1.2;
    }

    .by {
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .sizes {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs) var(--space-md);
      margin: 0;
      padding: var(--space-sm) var(--space-md);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
    }

    .sizes div {
      display: flex;
      gap: var(--space-xs);
    }

    .sizes dt {
      color: var(--color-text-muted);
    }

    .sizes dd {
      margin: 0;
      font-weight: 600;
    }

    .message {
      text-align: center;
    }

    .message p {
      margin: var(--space-sm) 0 var(--space-xl);
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .big-icon {
      display: block;
      margin: var(--space-xl) auto var(--space-sm);
      font-size: 2.5rem;
      color: var(--color-text-muted);
    }

    .big-icon.ok {
      color: var(--color-success);
    }

    .big-icon.warn {
      color: var(--color-warning);
    }

    .spin {
      animation: spin 1s linear infinite;
    }

    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .spin {
        animation: none;
      }
    }

    .wide {
      width: 100%;
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-design-share': PageDesignShare;
  }
}
