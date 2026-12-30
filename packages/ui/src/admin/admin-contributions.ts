/**
 * <admin-contributions> — builds and talk on every open design, for the operator.
 *
 * Trust first, checks afterwards (plans/COMMUNITY.md): everything people send shows at once,
 * and this list is where the operator looks afterwards. The most reported come first; a row
 * shows what was sent, on which design, by whom, and who hid it. Hiding here overrules the
 * design's author and the sender; showing again undoes anyone's hiding.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { msg, str } from '@lit/localize';

import type { ContributionStatus, ModeratedContribution } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';

import { assetUrl } from '@archiyou/editor/src/services/api';
import { fetchAdminContributions, type AdminContributionSort } from '@archiyou/editor/src/services/admin';
import { designPath, setContributionStatus } from '@archiyou/editor/src/services/community';

const PAGE_SIZE = 25;

type StatusFilter = 'all' | ContributionStatus;

function fmtDate(iso: string): string
{
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

@customElement('admin-contributions')
export class AdminContributions extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <header class="bar">
        <div class="filters">
          <!-- "change", not "wa-change", and ?selected on the option: see <admin-configurators>. -->
          <wa-select size="small" class="select" aria-label=${msg('Sort')} @change=${this._onSort}>
            <wa-icon slot="start" library="lucide" name="arrow-down-up"></wa-icon>
            <wa-option value="reported" ?selected=${this._sort === 'reported'}>${msg('Most reported first')}</wa-option>
            <wa-option value="newest" ?selected=${this._sort === 'newest'}>${msg('Newest first')}</wa-option>
          </wa-select>
          <wa-select size="small" class="select" aria-label=${msg('Status')} @change=${this._onStatus}>
            <wa-option value="all" ?selected=${this._status === 'all'}>${msg('All')}</wa-option>
            <wa-option value="shown" ?selected=${this._status === 'shown'}>${msg('Shown')}</wa-option>
            <wa-option value="hidden" ?selected=${this._status === 'hidden'}>${msg('Hidden')}</wa-option>
          </wa-select>
        </div>
        <span class="count">${this._loading ? nothing : msg(str`${this._total} contributions`)}</span>
      </header>

      ${this._error ? html`<div class="error" role="alert">${this._error}</div>` : nothing}

      ${this._loading
        ? html`<div class="center"><wa-spinner></wa-spinner></div>`
        : this._items.length === 0
          ? html`<div class="center empty">${msg('No contributions match this filter.')}</div>`
          : html`<div class="rows">${this._items.map(c => this._renderRow(c))}</div>`}

      ${this._renderPager()}
    `;
  }

  private _renderRow(item: ModeratedContribution)
  {
    const hidden = item.status === 'hidden';
    return html`
      <div class="row" ?data-hidden=${hidden}>
        <div class="body">
          <span class="kind">
            ${this._kindLabel(item)}
            ${item.rating ? html` · ${'★'.repeat(item.rating)}` : nothing}
            ${item.reports ? html` · <span class="reports">${msg(str`reported ${item.reports} times`)}</span>` : nothing}
            ${hidden ? html` · <span class="hidden-by">${this._hiddenLabel(item)}</span>` : nothing}
          </span>
          ${item.text ? html`<p class="text">${item.text}</p>` : nothing}
          ${item.photos.length
            ? html`<div class="photos">${item.photos.map(p => html`<img src=${assetUrl(p.url) ?? ''} alt="" loading="lazy" />`)}</div>`
            : nothing}
          <span class="meta">
            <a href=${`${designPath(item)}#contribution-${item.parentId ?? item.id}`} target="_blank" rel="noopener">${item.author}/${item.name}</a>
            · ${item.displayName ?? msg('anonymous')}
            · ${fmtDate(item.created)}
          </span>
        </div>
        <div class="actions">
          <wa-button size="small" appearance="outlined" ?loading=${this._busy === item.id} @click=${() => this._toggle(item)}>
            <wa-icon slot="start" library="lucide" name=${hidden ? 'eye' : 'eye-off'}></wa-icon>
            ${hidden ? msg('Show again') : msg('Hide')}
          </wa-button>
        </div>
      </div>
    `;
  }

  private _renderPager()
  {
    const pages = Math.ceil(this._total / PAGE_SIZE);
    if (pages <= 1) return nothing;
    const page = Math.floor(this._offset / PAGE_SIZE) + 1;
    return html`
      <footer class="pager">
        <wa-button size="small" appearance="plain" ?disabled=${this._offset === 0} @click=${() => this._goto(this._offset - PAGE_SIZE)}>
          <wa-icon slot="start" library="lucide" name="chevron-left"></wa-icon>
          ${msg('Previous')}
        </wa-button>
        <span class="page">${msg(str`Page ${page} of ${pages}`)}</span>
        <wa-button size="small" appearance="plain" ?disabled=${page >= pages} @click=${() => this._goto(this._offset + PAGE_SIZE)}>
          ${msg('Next')}
          <wa-icon slot="end" library="lucide" name="chevron-right"></wa-icon>
        </wa-button>
      </footer>
    `;
  }

  // ── 2. State ──
  @state() private _items: ModeratedContribution[] = [];
  @state() private _total = 0;
  @state() private _offset = 0;
  @state() private _sort: AdminContributionSort = 'reported';
  @state() private _status: StatusFilter = 'all';
  @state() private _loading = true;
  @state() private _error = '';
  /** The row with a change in flight. */
  @state() private _busy: string | null = null;

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    void this._load();
  }

  // ── 4. Behaviour & Methods ──
  private _kindLabel(item: ModeratedContribution): string
  {
    if (item.kind === 'build') return msg('Build');
    return item.parentId ? msg('Reply') : msg('Question or remark');
  }

  private _hiddenLabel(item: ModeratedContribution): string
  {
    if (item.hiddenBy === 'operator') return msg('hidden by the operator');
    if (item.hiddenBy === 'author') return msg('hidden by the author');
    return msg('hidden by the sender');
  }

  private async _load()
  {
    this._loading = true;
    this._error = '';
    try
    {
      const page = await fetchAdminContributions({
        sort: this._sort,
        status: this._status === 'all' ? undefined : this._status,
        limit: PAGE_SIZE,
        offset: this._offset,
      });
      this._items = page.contributions;
      this._total = page.total;
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('Could not load contributions.');
      this._items = [];
      this._total = 0;
    }
    finally
    {
      this._loading = false;
    }
  }

  private _onSort(e: Event)
  {
    this._sort = (e.target as HTMLSelectElement).value as AdminContributionSort;
    this._offset = 0;
    void this._load();
  }

  private _onStatus(e: Event)
  {
    this._status = (e.target as HTMLSelectElement).value as StatusFilter;
    this._offset = 0;
    void this._load();
  }

  private _goto(offset: number)
  {
    this._offset = Math.max(0, offset);
    void this._load();
  }

  private async _toggle(item: ModeratedContribution)
  {
    this._busy = item.id;
    this._error = '';
    try
    {
      const updated = await setContributionStatus(item.id, item.status === 'hidden' ? 'shown' : 'hidden');
      // In place: a reload under a status filter would make the row vanish mid-click
      this._items = this._items.map(c => (c.id === item.id ? updated : c));
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('Could not change that contribution.');
    }
    finally
    {
      this._busy = null;
    }
  }

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: flex;
      flex-direction: column;
      gap: var(--space-lg);
      box-sizing: border-box;
      padding: var(--space-lg);
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after
    {
      box-sizing: inherit;
    }

    .bar
    {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-lg);
      flex-wrap: wrap;
    }

    .filters
    {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
    }

    .select { width: 240px; }

    .count,
    .page
    {
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .rows
    {
      display: flex;
      flex-direction: column;
      gap: 1px;
      background: var(--color-border);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      overflow: hidden;
    }

    .row
    {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: start;
      gap: var(--space-lg);
      padding: var(--space-md) var(--space-lg);
      background: var(--color-bg);
    }

    .row[data-hidden] .body
    {
      opacity: 0.6;
    }

    .body
    {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      min-width: 0;
    }

    .kind
    {
      font-size: var(--text-xs);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--color-text-muted);
    }

    .reports
    {
      color: var(--color-warning);
    }

    .text
    {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .photos
    {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }

    .photos img
    {
      width: 72px;
      height: 72px;
      object-fit: cover;
      border-radius: var(--radius-sm);
    }

    .meta
    {
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .meta a
    {
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    .meta a:hover { color: var(--color-primary); }

    .center
    {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: var(--space-lg);
      min-height: 120px;
    }

    .empty
    {
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .error
    {
      padding: var(--space-sm) var(--space-lg);
      border: 1px solid var(--color-warning);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      color: var(--color-warning);
    }

    .pager
    {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-lg);
    }

    @media (max-width: 700px)
    {
      .select { width: 100%; }
      .filters { width: 100%; flex-wrap: wrap; }
      .row { grid-template-columns: 1fr; }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'admin-contributions': AdminContributions;
  }
}
