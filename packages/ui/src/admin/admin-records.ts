/**
 * <admin-records> — the operator's view of the datasets: what signed-in visitors published
 * through a configurator's `record` fulfillment (server: routes/records.ts).
 *
 * One row per dataset (`keeper/dataset`), with how many records and owners it has and when
 * it last changed. Opening one lists its current records: who published what, when, with
 * which script version and for whom to read. What a record says (its values and tables)
 * is not shown: a record its owner kept private is not the operator's to read.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';

import type { DatasetSummary, RecordSummary } from '@archiyou/types';

import { fetchAdminDataset, fetchAdminDatasets } from '@archiyou/editor/src/services/admin';

/** Format an ISO date string as "DD/MM/YYYY HH:MM" (locale-aware). Mirrors <admin-feedback>. */
function fmtDate(iso: string | null | undefined): string
{
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

const idOf = (d: DatasetSummary) => `${d.keeper}/${d.dataset}`;

@customElement('admin-records')
export class AdminRecords extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <header class="bar">
        <span class="count">${this._loading ? nothing : msg(str`Datasets: ${this._datasets.length}`)}</span>
        <wa-button size="small" appearance="plain" ?disabled=${this._loading} @click=${this._load}>
          <wa-icon slot="start" library="lucide" name="refresh-cw"></wa-icon>
          ${msg('Refresh')}
        </wa-button>
      </header>

      ${this._error ? html`<div class="error" role="alert">${this._error}</div>` : nothing}

      ${this._loading
        ? html`<div class="center"><wa-spinner></wa-spinner></div>`
        : this._datasets.length === 0
          ? html`<div class="center empty">${msg('Nobody published a record yet.')}</div>`
          : html`<div class="rows">${this._datasets.map(d => this._renderDataset(d))}</div>`}
    `;
  }

  private _renderDataset(dataset: DatasetSummary)
  {
    const id = idOf(dataset);
    const open = this._open === id;
    return html`
      <div class="dataset" ?data-open=${open}>
        <button class="row" aria-expanded=${open ? 'true' : 'false'} @click=${() => this._toggle(dataset)}>
          <wa-icon library="lucide" name=${open ? 'chevron-down' : 'chevron-right'}></wa-icon>
          <span class="name">${id}</span>
          <span class="meta">${msg(str`${dataset.records} records`)} · ${msg(str`${dataset.owners} owners`)}</span>
          <span class="meta date">${fmtDate(dataset.updated)}</span>
        </button>
        ${open ? this._renderRecords() : nothing}
      </div>
    `;
  }

  private _renderRecords()
  {
    if (this._records === null) return html`<div class="center"><wa-spinner></wa-spinner></div>`;
    return html`
      <table>
        <thead>
          <tr>
            <th>${msg('Owner')}</th>
            <th>${msg('About')}</th>
            <th>${msg('Revision')}</th>
            <th>${msg('Who reads it')}</th>
            <th>${msg('Tables')}</th>
            <th>${msg('Version')}</th>
            <th>${msg('Published')}</th>
          </tr>
        </thead>
        <tbody>
          ${this._records.map(r => html`
            <tr ?data-withdrawn=${r.withdrawn}>
              <td>${r.owner}</td>
              <td>${r.key || '—'}</td>
              <td>${r.rev}</td>
              <td>${r.withdrawn ? msg('withdrawn') : this._visibility(r)}</td>
              <td>${r.tables.join(', ') || '—'}</td>
              <td>${r.version ?? '—'}</td>
              <td>${fmtDate(r.created)}</td>
            </tr>`)}
        </tbody>
      </table>
    `;
  }

  // ── 2. State, Properties & Signals ──
  @state() private _datasets: DatasetSummary[] = [];
  @state() private _loading = true;
  @state() private _error = '';
  /** `keeper/dataset` of the dataset that is open, and its records (null while they load). */
  @state() private _open: string | null = null;
  @state() private _records: RecordSummary[] | null = null;

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    void this._load();
  }

  // ── 4. Behaviour & Methods ──
  private async _load()
  {
    this._loading = true;
    this._error = '';
    this._open = null;
    try
    {
      this._datasets = await fetchAdminDatasets();
    }
    catch (err)
    {
      this._error = (err as Error)?.message ?? msg('Could not load the datasets.');
      this._datasets = [];
    }
    finally
    {
      this._loading = false;
    }
  }

  private async _toggle(dataset: DatasetSummary)
  {
    const id = idOf(dataset);
    if (this._open === id)
    {
      this._open = null;
      return;
    }
    this._open = id;
    this._records = null;
    this._error = '';
    try
    {
      const records = await fetchAdminDataset(dataset.keeper, dataset.dataset);
      // Another dataset may have been opened while this one loaded
      if (this._open === id) this._records = records;
    }
    catch (err)
    {
      this._error = (err as Error)?.message ?? msg('Could not load the records.');
      this._open = null;
    }
  }

  private _visibility(record: RecordSummary): string
  {
    if (record.visibility === 'public') return msg('everyone');
    if (record.visibility === 'keeper') return msg('owner and author');
    return msg('owner only');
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
    }

    .count,
    .meta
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

    .dataset { background: var(--color-bg); }

    .row
    {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto auto;
      align-items: center;
      gap: var(--space-md);
      width: 100%;
      padding: var(--space-md) var(--space-lg);
      border: 0;
      background: none;
      font: inherit;
      color: inherit;
      text-align: left;
      cursor: pointer;
    }

    .row:hover { background: var(--color-bg-elevated); }

    .name
    {
      font-family: var(--font-mono, monospace);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .date { min-width: 11em; text-align: right; }

    table
    {
      width: 100%;
      border-collapse: collapse;
      border-top: 1px solid var(--color-border);
      font-size: var(--text-sm);
    }

    th,
    td
    {
      padding: var(--space-sm) var(--space-lg);
      text-align: left;
      white-space: nowrap;
    }

    th
    {
      font-weight: 600;
      color: var(--color-text-muted);
    }

    tbody tr { border-top: 1px solid var(--color-divider, var(--color-border)); }
    tr[data-withdrawn] { color: var(--color-text-muted); }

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

    @media (max-width: 700px)
    {
      .row { grid-template-columns: auto minmax(0, 1fr); }
      .row .meta { grid-column: 2; }
      .date { text-align: left; }
      table { display: block; overflow-x: auto; }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'admin-records': AdminRecords;
  }
}
