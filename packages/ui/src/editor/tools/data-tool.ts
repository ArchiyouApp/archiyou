import { LitElement, html, css } from 'lit';
import { customElement, state, query } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';

import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/button/button.js';

import { executionResult, runOutputs } from '@archiyou/editor/src/state/workspace';
import { getOutput } from '@archiyou/core/src/runner/worker/output';
import type { ComputedFooterRow, CellStyle, TableStyle, TableAlternatives } from '@archiyou/core/src/calc/types';
import { formatNumber } from '@archiyou/core/src/calc/numfmt';
import { cellStyleOf, StyleClasses, validLocale } from '@archiyou/core/src/calc/style';

type DataRow = Record<string, any>;
/** A table of the run: the model's ('default') or the picked pipeline's */
type TableData = { pipeline: string; name: string; rows: DataRow[]; footer: ComputedFooterRow[]; style?: TableStyle; alternatives?: TableAlternatives[] };
type TableMap = Record<string, TableData>;

@customElement('editor-data-tool')
export class EditorDataTool extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const result = executionResult.get();

    if (!result)
    {
      return this._renderEmpty('database', 'Run the script to see table data');
    }

    const tableMap = this._buildTableMap();
    const tableNames = Object.keys(tableMap);

    if (tableNames.length === 0)
    {
      return this._renderEmpty('table', 'No tables in this script');
    }

    const selected = (this._selectedTable && tableNames.includes(this._selectedTable))
      ? this._selectedTable
      : tableNames[0];

    const { rows, footer, style, alternatives } = tableMap[selected] ?? { rows: [], footer: [] };
    // a row with alternatives: a marker in the cell of its choice, the alternatives as its title
    const altAt = new Map((alternatives ?? []).map(a => [a.row, a]));
    const label = (key: string) => (tableMap[key].pipeline === 'default') ? tableMap[key].name : `${tableMap[key].name} (${tableMap[key].pipeline})`;
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    // a table with a style (from a sheet or Table.style()) shows that look instead of the striping
    const classes = new StyleClasses();
    this._tableCss = classes;
    const cell = (value: any, cellStyle: CellStyle | undefined, extra = '', title?: string) =>
    {
      const formatted = (cellStyle?.format) ? formatNumber(value, cellStyle.format, validLocale(style?.locale)) : null;
      const cls = [classes.get(cellStyle, !!style && typeof value === 'number'), extra].filter(Boolean).join(' ');
      return html`<td class=${cls} title=${title ?? String(value ?? '')}>${formatted ?? value ?? ''}</td>`;
    };

    return html`
      <div class="toolbar">
        <wa-select
          class="table-select"
          .value=${selected}
          @change=${(e: Event) =>
          {
            this._selectedTable = ((e.target as HTMLElement & { value: string }).value);
          }}
        >
          ${tableNames.map(name => html`<wa-option value=${name}>${label(name)}</wa-option>`)}
        </wa-select>
        <span class="row-count">${rows.length} row${rows.length !== 1 ? 's' : ''}</span>
        <wa-button
          size="small"
          appearance="plain"
          title="Open the table as its HTML page, in a new tab"
          ?loading=${this._htmlBusy}
          @click=${() => this._openHtml(tableMap[selected])}
        >
          <wa-icon slot="start" library="lucide" name="external-link"></wa-icon>
          HTML
        </wa-button>
      </div>
      ${this._htmlError ? html`<p class="html-error">${this._htmlError}</p>` : ''}
      <div class="table-wrapper">
        ${columns.length === 0
          ? html`<p class="empty-msg">Table is empty</p>`
          : html`
            <table class=${style ? 'styled' : ''}>
              <thead>
                <tr>
                  ${columns.map(col => html`<th class=${classes.get({ ...(style?.header ?? {}), width: style?.columns?.[col]?.width })}>${style?.columns?.[col]?.label ?? col}</th>`)}
                </tr>
              </thead>
              <tbody>
                ${rows.map((row, i) => html`
                  <tr>
                    ${columns.map(col => (altAt.get(i)?.column === col)
                      ? this._altCell(row[col], altAt.get(i)!, style ? cellStyleOf(style, i, col) : undefined, cell)
                      : cell(row[col], style ? cellStyleOf(style, i, col) : undefined))}
                  </tr>
                `)}
              </tbody>
              ${footer.length === 0
                ? ''
                : html`
                  <tfoot>
                    ${footer.map(fRow => html`
                      <tr class=${fRow.line ? 'footer-row footer-line' : 'footer-row'}>
                        ${columns.map(col =>
                        {
                          const val = fRow.values?.[col] ?? '';
                          // footers take the column's number format and alignment, and their own fill
                          const { fill, color, bold, italic, ...colLook } = style?.columns?.[col] ?? {};
                          return cell(val, { ...colLook, width: undefined, fill: fRow.fill } as CellStyle, fRow.bold !== false ? 'footer-bold' : '');
                        })}
                      </tr>
                    `)}
                  </tfoot>
                `}
            </table>
          `}
      </div>
    `;
  }

  // ── 2. State ──
  @state() private _selectedTable: string | null = null;
  @state() private _htmlBusy = false;
  @state() private _htmlError = '';
  @query('.table-select') private _select!: HTMLElement & { value: string };

  // ── 3. Lifecycle ──
  override firstUpdated()
  {
    // the table's own look goes in a sheet of its own, so cells need no inline styles
    this.shadowRoot!.adoptedStyleSheets = [...this.shadowRoot!.adoptedStyleSheets, this._styleSheet];
  }

  override updated()
  {
    const css = this._tableCss?.css() ?? '';
    if (css !== this._appliedCss)
    {
      this._styleSheet.replaceSync(css);
      this._appliedCss = css;
    }

    const tableNames = Object.keys(this._buildTableMap());
    if (tableNames.length === 0) return;

    if (!this._selectedTable || !tableNames.includes(this._selectedTable))
    {
      this._selectedTable = tableNames[0];
    }

    // Keep wa-select in sync (its value can lag the slotted options on first paint)
    if (this._select && this._select.value !== this._selectedTable)
    {
      this._select.value = this._selectedTable;
    }
  }

  // ── 4. Behaviour & Methods ──
  private _styleSheet = new CSSStyleSheet();
  private _tableCss: StyleClasses | null = null;
  private _appliedCss = '';

  /** The tables of the run, by key: the name for the model's, 'pipeline/name' for those of
   *  the picked pipeline (the editor asks for both, see _executeOnce) */
  private _buildTableMap(): TableMap
  {
    const outputs = executionResult.get()?.outputs ?? [];
    return outputs
      .filter(o => o.path.category === 'tables' && o.path.format === 'json' && Array.isArray(o.output))
      .reduce<TableMap>((map, o) =>
      {
        const pipeline = o.path.pipeline ?? 'default';
        const name = o.path.entityName ?? 'table';
        map[pipeline === 'default' ? name : `${pipeline}/${name}`] = {
          pipeline,
          name,
          rows: o.output as DataRow[],
          footer: (o.footer ?? []) as ComputedFooterRow[],
          style: o.style,
          alternatives: o.alternatives,
        };
        return map;
      }, {});
  }

  /** The cell that shows a row's choice: its value and a marker of how many alternatives it has */
  private _altCell(value: any, alt: TableAlternatives, cellStyle: CellStyle | undefined,
    cell: (value: any, cellStyle: CellStyle | undefined, extra?: string, title?: string) => unknown)
  {
    const chosen = alt.labels[alt.chosen] ?? '';
    const shown = (value === chosen || value === undefined || value === null || value === '') ? chosen : `${value}: ${chosen}`;
    return cell(shown, cellStyle, 'has-alternatives', `Alternatives: ${alt.labels.join(', ')} (the HTML page lets you pick)`);
  }

  /** The table's HTML page (`<pipeline>/tables/<name>/html`: the generated one, or the page
   *  the script gave it with Table.html(), like an offer) made by a run of its own, opened
   *  in a new tab. The tab is opened right away, on the click, so no popup blocker stops it */
  private async _openHtml(table: TableData | undefined)
  {
    if (!table || this._htmlBusy) return;
    const path = `${table.pipeline}/tables/${table.name}/html`;
    const tab = window.open('', '_blank');
    if (!tab)
    {
      this._htmlError = 'The browser blocked the new tab. Allow pop-ups for the editor and try again.';
      return;
    }
    tab.document.title = `${table.name}.html`;
    tab.document.body.textContent = `Making ${table.name}.html …`;
    this._htmlBusy = true;
    this._htmlError = '';
    try
    {
      const result = await runOutputs([path]);
      const page = result ? getOutput(result, path) : undefined;
      if (typeof page !== 'string')
      {
        const why = result?.errors?.[0]?.message ?? 'the run gave no page';
        throw new Error(why);
      }
      const url = URL.createObjectURL(new Blob([page], { type: 'text/html' }));
      tab.location.href = url;
      // the tab has loaded it by then; it keeps the page when the address is revoked
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    catch (err)
    {
      tab.close();
      this._htmlError = `No HTML page for ${table.name}: ${(err as Error).message}`;
    }
    finally
    {
      this._htmlBusy = false;
    }
  }

  private _renderEmpty(icon: string, message: string)
  {
    return html`
      <div class="empty-state">
        <wa-icon library="lucide" name=${icon} class="empty-icon"></wa-icon>
        <span class="empty-msg">${message}</span>
      </div>
    `;
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-height: 0;
      overflow: hidden;
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      color: var(--color-text);
    }

    /* ─── Empty state ─── */
    .empty-state
    {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--space-sm);
      width: 100%;
      height: 100%;
      color: var(--color-gray-dark);
    }

    .empty-icon { font-size: 2rem; opacity: 0.4; }

    .empty-msg
    {
      font-size: var(--text-sm);
      color: var(--color-gray-dark);
      text-align: center;
      padding: 0 var(--space-lg);
      margin: 0;
    }

    /* ─── Toolbar ─── */
    .toolbar
    {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      padding: var(--space-xs) var(--space-sm);
      background: var(--color-gray);
      border-bottom: 1px solid var(--color-border);
      flex-shrink: 0;
    }

    .table-select { flex: 1; min-width: 0; font-size: var(--text-xs); --wa-font-size-medium: var(--text-xs); }

    .html-error
    {
      margin: 0;
      padding: var(--space-xs) var(--space-sm);
      font-size: var(--text-xs);
      color: var(--color-danger);
      border-bottom: 1px solid var(--color-border);
      flex-shrink: 0;
    }

    .row-count
    {
      font-size: var(--text-xs);
      color: var(--color-gray-dark);
      white-space: nowrap;
      flex-shrink: 0;
    }

    /* ─── Table ─── */
    .table-wrapper
    {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }

    table
    {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--text-xs);
    }

    thead
    {
      position: sticky;
      top: 0;
      z-index: 1;
    }

    th
    {
      background: var(--color-neutral-100, #f1f5f9);
      color: var(--color-text);
      font-weight: 600;
      text-align: left;
      padding: 6px 10px;
      border-bottom: 2px solid var(--color-border);
      white-space: nowrap;
    }

    td
    {
      padding: 5px 10px;
      border-bottom: 1px solid var(--color-border);
      color: var(--color-text);
      white-space: nowrap;
      max-width: 200px;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    table:not(.styled) tbody tr:nth-child(even) td { background: var(--color-neutral-50, #f8fafc); }

    table:not(.styled) tbody tr:hover td
    {
      background: color-mix(in srgb, var(--color-primary) 6%, transparent);
    }

    /* A styled table shows its own fills: no striping, and the hover tints over the fill */
    table.styled tbody tr:hover td
    {
      box-shadow: inset 0 0 0 9999px color-mix(in srgb, var(--color-primary) 8%, transparent);
    }

    /* ─── Footer (aggregations) ─── */
    tfoot td
    {
      background: var(--color-neutral-100, #f1f5f9);
      color: var(--color-text);
      white-space: nowrap;
    }

    tfoot tr.footer-line td
    {
      border-top: 2px solid var(--color-border);
    }

    tfoot td.footer-bold { font-weight: 600; }

    td.has-alternatives::after {
      content: ' ▾';
      color: var(--wa-color-brand-60, #3b82f6);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'editor-data-tool': EditorDataTool;
  }
}

