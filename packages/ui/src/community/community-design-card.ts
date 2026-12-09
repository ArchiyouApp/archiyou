/**
 * <community-design-card> — one open design in the community catalogue: its preview, title,
 * author and first tag. The whole card is a link to the design's page, so it opens in a new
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
          ${d.tags.length ? html`<span class="tag">${d.tags[0]}</span>` : nothing}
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
      aspect-ratio: 4 / 3;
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

    .tag {
      margin-top: var(--space-xs);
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
