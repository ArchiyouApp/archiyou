/**
 * <page-community> — the catalogue of open designs, at /community (design A, "catalogue grid").
 *
 * Search, a sort and the tags narrow the grid; "Show more" loads the next page. The filters
 * live in the address (?q=&tag=&sort=) so a filtered catalogue can be linked to, and a reload
 * or the back button keeps it. Anyone may look; no account and no CAD kernel are needed.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';
import type { RouterLocation } from '@vaadin/router';

import { COMMUNITY_SORTS, type CommunityDesign, type CommunitySort, type CommunityTag } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@archiyou/ui/community/community-design-card.js';

import { fetchCommunityDesigns, fetchCommunityTags } from '../services/community.js';

/** Designs per page. */
const PAGE_SIZE = 24;
/** How long typing pauses before the search runs. */
const SEARCH_DELAY_MS = 300;
/** Tags shown before "More tags". */
const TAGS_SHOWN = 12;

@localized()
@customElement('page-community')
export class PageCommunity extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <div class="page">
        <header class="intro">
          <h1>${msg('Community')}</h1>
          <p>${msg('Open designs you can change to your size and build yourself. Pick one, set it up, and show what you made.')}</p>
        </header>

        <div class="toolbar">
          <wa-input
            class="search"
            type="search"
            placeholder=${msg('Search designs')}
            aria-label=${msg('Search designs')}
            .value=${this._q}
            with-clear
            @input=${this._onSearch}
            @wa-clear=${this._onSearch}
          >
            <wa-icon slot="start" library="lucide" name="search"></wa-icon>
          </wa-input>
          <wa-select class="sort" aria-label=${msg('Sort')} value=${this._sort} @change=${this._onSort}>
            ${COMMUNITY_SORTS.map(sort => html`<wa-option value=${sort}>${this._sortLabel(sort)}</wa-option>`)}
          </wa-select>
        </div>

        ${this._renderTags()}
        ${this._renderResults()}
      </div>
    `;
  }

  private _renderTags()
  {
    if (this._tags.length === 0) return nothing;
    const shown = this._allTags ? this._tags : this._tags.slice(0, TAGS_SHOWN);
    // A tag picked through a link may be outside the first few: keep it visible.
    const picked = this._tag && !shown.some(t => t.tag.toLowerCase() === this._tag.toLowerCase())
      ? [{ tag: this._tag, count: 0 }] : [];

    return html`
      <div class="tags" role="group" aria-label=${msg('Tags')}>
        ${this._renderTag('', msg('All'))}
        ${[...picked, ...shown].map(t => this._renderTag(t.tag, t.tag))}
        ${this._tags.length > TAGS_SHOWN && !this._allTags
          ? html`<wa-button size="small" appearance="plain" @click=${() => { this._allTags = true; }}>${msg('More tags')}</wa-button>`
          : nothing}
      </div>
    `;
  }

  private _renderTag(tag: string, label: string)
  {
    const active = tag.toLowerCase() === this._tag.toLowerCase();
    return html`
      <wa-button
        size="small"
        pill
        variant=${active ? 'brand' : 'neutral'}
        appearance=${active ? 'accent' : 'outlined'}
        aria-pressed=${active ? 'true' : 'false'}
        @click=${() => this._pickTag(tag)}
      >${label}</wa-button>
    `;
  }

  private _renderResults()
  {
    if (this._error)
    {
      return html`
        <div class="state">
          <wa-icon library="lucide" name="triangle-alert"></wa-icon>
          <p>${this._error}</p>
          <wa-button size="small" @click=${() => this._load()}>${msg('Try again')}</wa-button>
        </div>`;
    }
    if (this._loading && this._designs.length === 0)
    {
      return html`<div class="state"><wa-spinner></wa-spinner></div>`;
    }
    if (this._designs.length === 0)
    {
      return html`
        <div class="state">
          <wa-icon library="lucide" name="search-x"></wa-icon>
          <p>${this._q || this._tag ? msg('No designs match. Try other words or another tag.') : msg('There are no public designs yet.')}</p>
        </div>`;
    }

    return html`
      <div class="grid">
        ${this._designs.map(design => html`<community-design-card .design=${design}></community-design-card>`)}
      </div>
      <div class="more">
        <span class="count">${msg(str`${this._designs.length} of ${this._total}`)}</span>
        ${this._designs.length < this._total
          ? html`<wa-button appearance="filled" variant="brand" ?loading=${this._loading} @click=${() => this._load(true)}>
              ${msg('Show more')}
            </wa-button>`
          : nothing}
      </div>
    `;
  }

  // ── 2. State & Properties ──
  @property({ attribute: false }) location?: RouterLocation;

  @state() private _designs: CommunityDesign[] = [];
  @state() private _total = 0;
  @state() private _tags: CommunityTag[] = [];
  @state() private _allTags = false;
  @state() private _q = '';
  @state() private _tag = '';
  @state() private _sort: CommunitySort = 'newest';
  @state() private _loading = false;
  @state() private _error = '';

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    this._readQuery();
    void this._load();
    fetchCommunityTags()
      .then(tags => { this._tags = tags; })
      .catch(() => { /* the catalogue works without its tags */ });
  }

  override disconnectedCallback()
  {
    super.disconnectedCallback();
    clearTimeout(this._searchTimer);
  }

  // ── 4. Behaviour & Methods ──
  private _searchTimer?: ReturnType<typeof setTimeout>;
  /** Counts loads, so an answer to an older one is dropped. */
  private _request = 0;

  private _sortLabel(sort: CommunitySort): string
  {
    if (sort === 'built') return msg('Most built');
    return sort === 'updated' ? msg('Recently updated') : msg('Newest');
  }

  /** The filters from the address: a shared link opens on them. */
  private _readQuery()
  {
    const query = new URLSearchParams(window.location.search);
    this._q = query.get('q') ?? '';
    this._tag = query.get('tag') ?? '';
    const sort = query.get('sort') as CommunitySort | null;
    this._sort = sort && COMMUNITY_SORTS.includes(sort) ? sort : 'newest';
  }

  /** The filters into the address, without a new history entry per keystroke. */
  private _writeQuery()
  {
    const query = new URLSearchParams(
      [['q', this._q.trim()], ['tag', this._tag], ['sort', this._sort === 'newest' ? '' : this._sort]]
        .filter(([, value]) => value),
    ).toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }

  /** The first page for the current filters, or (`more`) the next one. */
  private async _load(more = false)
  {
    const request = ++this._request;
    this._loading = true;
    this._error = '';
    try
    {
      const page = await fetchCommunityDesigns({
        q: this._q.trim() || undefined,
        tag: this._tag || undefined,
        sort: this._sort,
        limit: PAGE_SIZE,
        offset: more ? this._designs.length : 0,
      });
      if (request !== this._request) return;
      this._designs = more ? [...this._designs, ...page.designs] : page.designs;
      this._total = page.total;
    }
    catch (err)
    {
      if (request !== this._request) return;
      this._error = (err as Error)?.message || msg('The designs could not be loaded.');
    }
    finally
    {
      if (request === this._request) this._loading = false;
    }
  }

  /** A changed filter: back to the first page, and into the address. */
  private _refilter()
  {
    this._writeQuery();
    void this._load();
  }

  private _onSearch(e: Event)
  {
    this._q = (e.target as HTMLInputElement).value ?? '';
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => this._refilter(), SEARCH_DELAY_MS);
  }

  private _onSort(e: Event)
  {
    const sort = (e.target as HTMLSelectElement).value as CommunitySort;
    if (!COMMUNITY_SORTS.includes(sort) || sort === this._sort) return;
    this._sort = sort;
    this._refilter();
  }

  private _pickTag(tag: string)
  {
    if (tag.toLowerCase() === this._tag.toLowerCase()) return;
    this._tag = tag;
    this._refilter();
  }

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

    .page {
      display: flex;
      flex-direction: column;
      gap: var(--space2xl);
      max-width: 1216px;
      margin: 0 auto;
      padding: var(--space3xl) var(--space2xl) var(--space4xl);
    }

    .intro {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text4xl);
      font-weight: 600;
      line-height: 1.2;
    }

    .intro p {
      margin: 0;
      max-width: 620px;
      font-size: var(--text-base);
      color: var(--color-text-gray);
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-md);
      align-items: center;
    }

    .search {
      flex: 1 1 320px;
    }

    .sort {
      flex: 0 0 200px;
    }

    .tags {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-sm);
    }

    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: var(--space-xl);
    }

    .more {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-md);
    }

    .count {
      font-size: var(--text-sm);
      color: var(--color-text-gray);
    }

    .state {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-md);
      padding: var(--space4xl) 0;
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
      .page {
        gap: var(--space-xl);
        padding: var(--space-xl) var(--space-lg) var(--space3xl);
      }

      h1 {
        font-size: var(--text3xl);
      }

      .sort {
        flex: 1 1 100%;
      }

      .grid {
        grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
        gap: var(--space-lg);
      }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-community': PageCommunity;
  }
}
