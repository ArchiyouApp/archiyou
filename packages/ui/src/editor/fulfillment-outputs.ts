/**
 * <fulfillment-outputs> — the output rows of a fulfillment: per row a pipeline, an entity
 * group (model, data tables, documents), an entity name (or all) and the formats to make.
 * Used by the fulfillment editor of <publish-script-menu> and by the outputs of an
 * internal delivery in <delivery-menu>. Serialise the rows with rowsToExports()
 * (publish-constants).
 *
 * Emits:
 *   fulfillment-outputs-change   detail = { rows: OutputRow[] }   any row was changed, added or removed
 */

import { LitElement, html, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { msg } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import type { ScriptMeta } from '@archiyou/core/src/execution/types';

import {
  ENTITY_GROUP_LABELS,
  OUTPUT_WILDCARD,
  PUBLISH_ENTITY_GROUPS,
  formatsForGroup,
  groupHasEntities,
  type OutputRow,
  type PublishEntityGroup,
} from './publish-constants.js';

/** A new row: the model in every format, of the first pipeline. */
export function defaultOutputRow(meta: Pick<ScriptMeta, 'pipelines'> | null | undefined): OutputRow
{
  return { pipeline: outputPipelines(meta)[0], category: 'model', entity: OUTPUT_WILDCARD, formats: formatsForGroup('model') };
}

/** The model ('default') and the script's own pipelines (meta lists only those). */
export function outputPipelines(meta: Pick<ScriptMeta, 'pipelines'> | null | undefined): string[]
{
  return Array.from(new Set<string>(['default', ...(meta?.pipelines ?? [])]));
}

@customElement('fulfillment-outputs')
export class FulfillmentOutputs extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    const pipelines = outputPipelines(this.meta);
    return html`
      <div class="rows">
        ${this.rows.map((row, i) => this._renderRow(row, i, pipelines))}
      </div>
      <button class="btn-add" @click=${this._addRow}>
        <wa-icon library="lucide" name="plus"></wa-icon> ${msg('Add output')}
      </button>
    `;
  }

  private _renderRow(row: OutputRow, i: number, pipelines: string[])
  {
    const entityNames = this._entityNames(row.category);
    const formats = formatsForGroup(row.category);
    return html`
      <div class="output-row">
        <div class="output-selects">
          <select
            class="mini-select"
            title=${msg('Pipeline')}
            @change=${(e: Event) => this._updateRow(i, { pipeline: (e.target as HTMLSelectElement).value })}
          >
            ${pipelines.map(p => html`<option value=${p} ?selected=${p === row.pipeline}>${p}</option>`)}
          </select>

          <select
            class="mini-select"
            title=${msg('Entity group')}
            @change=${(e: Event) => this._setRowGroup(i, (e.target as HTMLSelectElement).value as PublishEntityGroup)}
          >
            ${PUBLISH_ENTITY_GROUPS.map(g => html`
              <option value=${g} ?selected=${g === row.category}>${ENTITY_GROUP_LABELS[g]}</option>`)}
          </select>

          <select
            class="mini-select"
            title=${msg('Entity')}
            ?disabled=${!groupHasEntities(row.category)}
            @change=${(e: Event) => this._updateRow(i, { entity: (e.target as HTMLSelectElement).value })}
          >
            <option value=${OUTPUT_WILDCARD} ?selected=${row.entity === OUTPUT_WILDCARD}>${msg('all')}</option>
            ${entityNames.map(n => html`<option value=${n} ?selected=${n === row.entity}>${n}</option>`)}
          </select>

          <button class="icon-btn" title=${msg('Remove output')} @click=${() => this._removeRow(i)}>
            <wa-icon library="lucide" name="x"></wa-icon>
          </button>
        </div>

        <div class="format-tags">
          ${formats.map(fmt => html`
            <button
              class="tag ${row.formats.includes(fmt) ? 'tag-on' : ''}"
              @click=${() => this._toggleRowFormat(i, fmt)}
            >${fmt}</button>`)}
        </div>
      </div>`;
  }

  // ── 2. Properties ──
  @property({ attribute: false }) rows: OutputRow[] = [];
  /** What the script has (pipelines, tables, docs), from a run; null while unknown. */
  @property({ attribute: false }) meta: Pick<ScriptMeta, 'pipelines' | 'tables' | 'docs' | 'metrics'> | null = null;

  // ── 4. Behaviour & Methods ──
  private _entityNames(group: PublishEntityGroup): string[]
  {
    if (group === 'tables') return this.meta?.tables ?? [];
    if (group === 'docs') return this.meta?.docs ?? [];
    return [];
  }

  private _emit(rows: OutputRow[])
  {
    this.dispatchEvent(new CustomEvent('fulfillment-outputs-change', { detail: { rows }, bubbles: true, composed: true }));
  }

  private _updateRow(i: number, patch: Partial<OutputRow>)
  {
    this._emit(this.rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  /** Entities and formats depend on the group: back to all of them. */
  private _setRowGroup(i: number, group: PublishEntityGroup)
  {
    this._updateRow(i, { category: group, entity: OUTPUT_WILDCARD, formats: formatsForGroup(group) });
  }

  private _toggleRowFormat(i: number, fmt: string)
  {
    const row = this.rows[i];
    if (!row) return;
    this._updateRow(i, { formats: row.formats.includes(fmt) ? row.formats.filter(f => f !== fmt) : [...row.formats, fmt] });
  }

  private _addRow()
  {
    this._emit([...this.rows, defaultOutputRow(this.meta)]);
  }

  private _removeRow(i: number)
  {
    this._emit(this.rows.filter((_, idx) => idx !== i));
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs, 4px);
    }

    .rows {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm, 8px);
    }

    .output-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: var(--space-sm, 8px);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm, 4px);
      background: var(--color-bg);
    }

    .output-selects {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .mini-select {
      flex: 1;
      min-width: 90px;
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      color: var(--color-text);
      background: var(--color-bg);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm, 4px);
      padding: 3px 6px;
      outline: none;
    }

    .mini-select:focus {
      border-color: var(--color-primary);
    }

    .mini-select:disabled {
      opacity: 0.5;
    }

    .icon-btn {
      flex-shrink: 0;
      margin-left: auto;
      width: 22px;
      height: 22px;
      border: none;
      background: transparent;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--color-text-muted);
      border-radius: var(--radius-sm, 4px);
      font-size: 12px;
    }

    .icon-btn:hover {
      background: color-mix(in srgb, var(--color-border) 40%, transparent);
      color: var(--color-text);
    }

    .format-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      align-items: center;
    }

    .tag {
      padding: 2px 8px;
      border: 1px solid var(--color-border);
      border-radius: 999px;
      background: transparent;
      color: var(--color-text-muted);
      font-family: var(--font-mono, monospace);
      font-size: var(--text-xs);
      cursor: pointer;
      transition: all 0.12s;
    }

    .tag:hover {
      border-color: var(--color-primary);
    }

    .tag-on {
      background: var(--color-primary);
      border-color: var(--color-primary);
      color: var(--color-white, #fff);
    }

    .btn-add {
      align-self: flex-start;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      margin-top: 4px;
      padding: 5px 10px;
      border: 1px dashed var(--color-border);
      border-radius: var(--radius-sm, 4px);
      background: transparent;
      color: var(--color-text);
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      cursor: pointer;
    }

    .btn-add:hover {
      border-color: var(--color-primary);
      color: var(--color-primary);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'fulfillment-outputs': FulfillmentOutputs;
  }
}
