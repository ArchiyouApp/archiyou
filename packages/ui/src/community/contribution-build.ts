/**
 * <contribution-build> — one build of an open design, as the design page shows it
 * (plans/COMMUNITY.md, M4): its photos, what the maker wrote, their rating, the version and the
 * sizes they made it with.
 *
 * "Open with these sizes" fires `open-values` with { values }: the page puts the configurator on
 * them. "Hide" and "Report" fire `contribution-action` with { action, item }: the page knows
 * who may do what, and does it.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { msg, str } from '@lit/localize';

import type { CommunityContribution } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/format-date/format-date.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/rating/rating.js';

import { assetUrl } from '@archiyou/editor/src/services/api';

export type ContributionAction = 'hide' | 'report';

@customElement('contribution-build')
export class ContributionBuild extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    const item = this.item;
    if (!item) return nothing;
    const [first, ...rest] = item.photos;
    const sizes = Object.entries(item.values ?? {});

    return html`
      <article class="build" id=${`contribution-${item.id}`} ?data-highlight=${this.highlight}>
        ${first
          ? html`
            <a class="photo main" href=${assetUrl(first.url) ?? ''} target="_blank" rel="noopener">
              <img src=${assetUrl(first.url) ?? ''} alt=${msg('Photo of this build')} loading="lazy"
                width=${first.width} height=${first.height} />
            </a>`
          : nothing}
        ${rest.length
          ? html`
            <div class="more">
              ${rest.map(p => html`
                <a class="photo" href=${assetUrl(p.url) ?? ''} target="_blank" rel="noopener">
                  <img src=${assetUrl(p.url) ?? ''} alt="" loading="lazy" />
                </a>`)}
            </div>`
          : nothing}

        <div class="body">
          <header class="head">
            <span class="who">${item.displayName ?? msg('Someone')}</span>
            ${item.rating
              ? html`<wa-rating readonly size="small" value=${item.rating} label=${msg(str`Rated ${item.rating} of 5`)}></wa-rating>`
              : nothing}
          </header>
          ${item.text ? html`<p class="text">${item.text}</p>` : nothing}
          ${sizes.length
            ? html`
              <dl class="sizes" aria-label=${msg('Made with these sizes')}>
                ${sizes.map(([key, value]) => html`<div><dt>${key}</dt><dd>${String(value)}</dd></div>`)}
              </dl>`
            : nothing}
          <footer class="foot">
            <span class="meta">
              <wa-format-date date=${item.created} day="numeric" month="short" year="numeric"></wa-format-date>
              ${item.version ? html` · v${item.version}` : nothing}
            </span>
            <span class="actions">
              ${sizes.length
                ? html`
                  <wa-button size="small" appearance="outlined" @click=${this._openValues}>
                    <wa-icon slot="start" library="lucide" name="sliders-horizontal"></wa-icon>
                    ${msg('Open with these sizes')}
                  </wa-button>`
                : nothing}
              ${this.canHide
                ? html`
                  <wa-button size="small" appearance="plain" @click=${() => this._act('hide')}>
                    <wa-icon slot="start" library="lucide" name="eye-off"></wa-icon>${msg('Hide')}
                  </wa-button>`
                : html`
                  <wa-button size="small" appearance="plain" ?disabled=${this.reported}
                    title=${msg('Tell us this does not belong here')} @click=${() => this._act('report')}>
                    <wa-icon slot="start" library="lucide" name="flag"></wa-icon>${this.reported ? msg('Reported') : msg('Report')}
                  </wa-button>`}
            </span>
          </footer>
        </div>
      </article>
    `;
  }

  // ── 2. Properties ──
  @property({ attribute: false }) item: CommunityContribution | null = null;
  /** The viewer may hide it: the design's author, the operator, or its sender. */
  @property({ type: Boolean, attribute: 'can-hide' }) canHide = false;
  /** This browser reported it already. */
  @property({ type: Boolean }) reported = false;
  /** The one the address points at (#contribution-<id>). */
  @property({ type: Boolean }) highlight = false;

  // ── 4. Behaviour & Methods ──
  private _openValues()
  {
    this.dispatchEvent(new CustomEvent('open-values', { detail: { values: this.item?.values ?? {} }, bubbles: true, composed: true }));
  }

  private _act(action: ContributionAction)
  {
    this.dispatchEvent(new CustomEvent('contribution-action', { detail: { action, item: this.item }, bubbles: true, composed: true }));
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    .build {
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      background: var(--color-bg-elevated);
      scroll-margin-top: var(--space-xl);
    }

    .build[data-highlight] {
      border-color: var(--color-primary);
      box-shadow: 0 0 0 2px var(--color-primary-subtle);
    }

    .photo {
      display: block;
    }

    .photo img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .main {
      aspect-ratio: 4 / 3;
      background: var(--color-surface-subtle);
    }

    .more {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 2px;
      padding-top: 2px;
    }

    .more .photo {
      aspect-ratio: 1;
    }

    .body {
      display: flex;
      flex: 1;
      flex-direction: column;
      gap: var(--space-sm);
      padding: var(--space-md) var(--space-lg) var(--space-sm);
    }

    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-sm);
    }

    .who {
      font-weight: 600;
    }

    .text {
      margin: 0;
      line-height: 1.6;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .sizes {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs) var(--space-md);
      margin: 0;
      font-size: var(--text-xs);
    }

    .sizes div {
      display: flex;
      gap: var(--space-xs);
    }

    .sizes dt {
      color: var(--color-text-gray);
    }

    .sizes dd {
      margin: 0;
      font-weight: 600;
    }

    .foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-xs);
      margin-top: auto;
    }

    .meta {
      font-size: var(--text-xs);
      color: var(--color-text-gray);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'contribution-build': ContributionBuild;
  }
}
