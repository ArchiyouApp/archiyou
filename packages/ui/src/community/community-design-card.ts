/**
 * <community-design-card> — one open design in the community catalogue: its preview, title,
 * author, first tag, and how many builds people showed of it with their average rating. The whole card is a link to the design's page, so it opens in a new
 * tab like any link (the router takes a plain click).
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, str } from '@lit/localize';

import type { CommunityDesign } from '@archiyou/types';
import { assetUrl } from '@archiyou/editor/src/services/api.js';
import { designPath } from '@archiyou/editor/src/services/community.js';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

@customElement('community-design-card')
export class CommunityDesignCard extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    const d = this.design;
    if (!d) return nothing;
    const thumbnail = assetUrl(d.thumbnail);
    const showThumbnail = thumbnail && thumbnail !== this._failedThumbnail;

    return html`
      <a class="card" href=${designPath(d)}>
        <div class="preview">
          ${showThumbnail
            ? html`<img src=${thumbnail} alt="" loading="lazy" @error=${() => { this._failedThumbnail = thumbnail ?? null; }}>`
            : html`<wa-icon library="lucide" name="box"></wa-icon>`}
        </div>
        <div class="body">
          <span class="title" title=${d.title}>${d.title}</span>
          <span class="author">${msg(str`by ${d.author}`)}</span>
          <span class="foot">
            ${d.tags.length ? html`<span class="tag">${d.tags[0]}</span>` : nothing}
            ${d.builds || d.rating
              ? html`
                <span class="stats">
                  ${d.builds
                    ? html`<span title=${d.builds === 1 ? msg('1 build') : msg(str`${d.builds} builds`)}>
                        <wa-icon library="lucide" name="hammer"></wa-icon>${d.builds}</span>`
                    : nothing}
                  ${d.rating
                    ? html`<span title=${msg(str`Rated ${d.rating} of 5`)}>
                        <wa-icon library="lucide" name="star"></wa-icon>${d.rating.toFixed(1)}</span>`
                    : nothing}
                </span>`
              : nothing}
          </span>
        </div>
      </a>
    `;
  }

  // ── 2. State & Properties ──
  @property({ attribute: false }) design: CommunityDesign | null = null;
  /** A preview that failed to load: the placeholder shows instead. */
  @state() private _failedThumbnail: string | null = null;

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      min-width: 0;
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    .card {
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
      border-radius: var(--radius-lg);
      background: var(--color-bg-elevated);
      color: var(--color-text);
      text-decoration: none;
      outline-offset: 2px;
      transition: box-shadow 0.15s ease;
    }

    .card:hover,
    .card:focus-visible {
      box-shadow: 0 4px 16px rgb(24 12 45 / 0.12);
    }

    .preview {
      display: flex;
      align-items: center;
      justify-content: center;
      aspect-ratio: 16 / 10;
      overflow: hidden;
      background: var(--color-primary-subtle);
      color: var(--color-primary);
    }

    .preview img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }

    .preview wa-icon {
      font-size: var(--text5xl);
    }

    .body {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-xs);
      padding: var(--space-lg);
      min-width: 0;
    }

    .title {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--text-base);
      font-weight: 600;
      color: var(--color-text);
    }

    .author {
      font-size: var(--text-sm);
      color: var(--color-text-gray);
    }

    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-sm);
      width: 100%;
      margin-top: var(--space-xs);
    }

    .stats {
      display: flex;
      gap: var(--space-md);
      margin-left: auto;
      font-size: var(--text-xs);
      font-weight: 600;
      color: var(--color-text-gray);
    }

    .stats span {
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
    }

    .tag {
      padding: 2px var(--space-sm);
      border-radius: var(--radius-sm);
      background: var(--color-surface-subtle);
      font-size: var(--text-xs);
      color: var(--color-text-gray);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'community-design-card': CommunityDesignCard;
  }
}
