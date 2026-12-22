import { LitElement, html, css } from 'lit';
import { customElement, state, query } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';

import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import '@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js';
import './output-locale-picker.js';

import { executionResult, runOutputs } from '@archiyou/editor/src/state/workspace';
import { getOutput } from '@archiyou/core/src/runner/worker/output';
import type { ComputedFooterRow, CellStyle, TableStyle, TableAlternatives } from '@archiyou/core/src/calc/types';
import { formatNumber } from '@archiyou/core/src/calc/numfmt';
import { cellStyleOf, StyleClasses, validLocale } from '@archiyou/core/src/calc/style';

type DataRow = Record<string, any>;
/** A table of the run: the model's ('default') or the picked pipeline's */
type TableData = { pipeline: string; name: string; rows: DataRow[]; footer: ComputedFooterRow[]; style?: TableStyle; alternatives?: TableAlternatives[] };
type TableMap = Record<string, TableData>;
/** What the output menu makes of a table: its HTML page (in a new tab) or an Excel workbook */
type TableOutputFormat = 'html' | 'xlsx';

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
          size="small"
          .value=${selected}
          @change=${(e: Event) =>
          {
            this._selectedTable = ((e.target as HTMLElement & { value: string }).value);
          }}
        >
          ${tableNames.map(name => html`<wa-option value=${name}>${label(name)}</wa-option>`)}
        </wa-select>
        <span class="row-count">${rows.length} row${rows.length !== 1 ? 's' : ''}</span>
        <span class="spacer"></span>
        <editor-output-locale-picker></editor-output-locale-picker>
        <wa-dropdown
          class="output-dropdown"
          placement="bottom-end"
          hoist
          @wa-select=${(e: CustomEvent) => this._handleOutput(tableMap[selected], (e.detail.item as { value: string }).value as TableOutputFormat)}
        >
          <wa-button
            slot="trigger"
            class="output-btn"
            size="small"
            appearance="plain"
            with-caret
            ?loading=${this._outputBusy}
            ?disabled=${this._outputBusy}
            title="Output the table"
          >
            <wa-icon library="lucide" name="file-down" label="Output the table"></wa-icon>
          </wa-button>
          <wa-dropdown-item value="html">HTML (new tab)</wa-dropdown-item>
          <wa-dropdown-item value="xlsx">Excel</wa-dropdown-item>
        </wa-dropdown>
      </div>
      ${this._outputError ? html`<p class="output-error">${this._outputError}</p>` : ''}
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
  @state() private _outputBusy = false;
  @state() private _outputError = '';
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

  /** Make the table in the picked format, by a run of its own (in the output language):
   *  its HTML page in a new tab, or an Excel workbook as a download */
  private async _handleOutput(table: TableData | undefined, format: TableOutputFormat)
  {
    if (!table || this._outputBusy) return;
    if (format === 'html') await this._openHtml(table);
    else await this._saveXlsx(table);
  }

  /** The table's HTML page (`<pipeline>/tables/<name>/html`: the generated one, or the page
   *  the script gave it with Table.html(), like an offer), opened in a new tab. The tab is
   *  opened right away, on the click, so no popup blocker stops it */
  private async _openHtml(table: TableData)
  {
    const tab = window.open('', '_blank');
    if (!tab)
    {
      this._outputError = 'The browser blocked the new tab. Allow pop-ups for the editor and try again.';
      return;
    }
    tab.document.title = `${table.name}.html`;
    tab.document.body.textContent = `Making ${table.name}.html …`;
    try
    {
      const page = await this._makeOutput(table, 'html');
      if (typeof page !== 'string') throw new Error('the run gave no page');
      const url = URL.createObjectURL(new Blob([page], { type: 'text/html' }));
      tab.location.href = url;
      // the tab has loaded it by then; it keeps the page when the address is revoked
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    catch (err)
    {
      tab.close();
      this._outputError = `No HTML page for ${table.name}: ${(err as Error).message}`;
    }
  }

  /** The table as an Excel workbook (`<pipeline>/tables/<name>/xlsx`: the generated one, or
   *  the workbook the script gave it with Table.xlsx()), as a download */
  private async _saveXlsx(table: TableData)
  {
    try
    {
      const workbook = await this._makeOutput(table, 'xlsx');
      if (!(workbook instanceof ArrayBuffer) && !ArrayBuffer.isView(workbook)) throw new Error('the run gave no workbook');
      const url = URL.createObjectURL(new Blob([workbook as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${table.name}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
    }
    catch (err)
    {
      this._outputError = `No Excel file for ${table.name}: ${(err as Error).message}`;
    }
  }

  /** One output of the table, made by a run of its own */
  private async _makeOutput(table: TableData, format: TableOutputFormat): Promise<unknown>
  {
    const path = `${table.pipeline}/tables/${table.name}/${format}`;
    this._outputBusy = true;
    this._outputError = '';
    try
    {
      const result = await runOutputs([path]);
      const output = result ? getOutput(result, path) : undefined;
      if (output === undefined || output === null)
      {
        throw new Error(result?.errors?.[0]?.message ?? 'the run gave nothing');
      }
      return output;
    }
    finally
    {
      this._outputBusy = false;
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

    .table-select
    {
      flex: 0 1 auto;
      min-width: 80px;
      max-width: 180px;
      font-size: var(--text-xs);
    }

    .table-select::part(combobox),
    .table-select::part(display-input),
    .table-select::part(listbox)
    {
      font-size: var(--text-xs);
    }

    .spacer { flex: 1; }

    /* The output menu: small text on a white panel, like the Documents tool's save menu */
    .output-dropdown { flex-shrink: 0; }

    .output-dropdown::part(menu)
    {
      background-color: var(--color-bg-elevated);
    }

    .output-dropdown wa-dropdown-item
    {
      font-size: var(--text-xs);
    }

    .output-btn::part(caret)
    {
      margin-inline-start: calc(var(--space-xs) / 2);
    }

    .output-btn::part(base)
    {
      padding-inline: var(--space-xs);
    }

    .output-error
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

