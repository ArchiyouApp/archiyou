import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import {
  scriptPresets,
  presetMenuCollapsed,
  setPresetMenuCollapsed,
  deletePreset,
  renamePreset,
  activatePreset,
  reorderPresets,
  scheduleExecution,
} from '@archiyou/editor/src/state/workspace';

import type { ScriptPreset } from '@archiyou/editor/src/state/workspace';

@customElement('presets-menu')
export class PresetsMenu extends SignalWatcher(LitElement)
{
  @state() private _renamingPreset: string | null = null;
  @state() private _renameDraft = '';
  @state() private _deletingPreset: string | null = null;
  /** The preset being dragged, and where it would land: before or after the row under the pointer */
  @state() private _draggingPreset: string | null = null;
  @state() private _dropTarget: { name: string; after: boolean } | null = null;

  // ── Render ──

  override render()
  {
    const collapsed = presetMenuCollapsed.get();
    this.toggleAttribute('collapsed', collapsed);

    const presets = scriptPresets.get();

    return html`
      <div class="header" @click=${this._toggleCollapse}>
        <wa-icon library="lucide" name="bookmark"></wa-icon>
        <span class="title">presets</span>
        <span class="spacer"></span>
        <wa-icon library="lucide" name=${collapsed ? 'chevron-down' : 'chevron-up'}></wa-icon>
      </div>

      ${!collapsed ? html`
        <div class="preset-list"
            @dragover=${this._onDragOver}
            @drop=${this._onDrop}
            @dragleave=${this._onDragLeave}>
          ${presets.length === 0
            ? html`<div class="empty-list">No presets — save one from the Parameters panel</div>`
            : presets.map(p => this._renderPresetRow(p))
          }
        </div>
      ` : nothing}
    `;
  }

  // ── Row rendering ──

  private _renderPresetRow(preset: ScriptPreset)
  {
    const isRenaming = preset.name === this._renamingPreset;
    const isDeleting = preset.name === this._deletingPreset;
    const drop = (this._dropTarget?.name === preset.name) ? (this._dropTarget.after ? 'drop-after' : 'drop-before') : '';
    const dragging = (this._draggingPreset === preset.name) ? 'dragging' : '';

    return html`
      <div class="preset-row ${drop} ${dragging}"
          data-name=${preset.name}
          @dragstart=${(e: DragEvent) => this._onDragStart(e, preset.name)}
          @dragend=${this._onDragEnd}
          @pointerup=${this._disarm}>
        ${isRenaming ? nothing : html`
          <span class="grip" title="Drag to reorder" @pointerdown=${this._arm}>
            <wa-icon library="lucide" name="grip-horizontal"></wa-icon>
          </span>`}
        <wa-icon class="preset-icon" library="lucide" name="bookmark"></wa-icon>

        ${isRenaming
          ? html`
              <input
                class="name-input"
                .value=${this._renameDraft}
                @blur=${this._commitRename}
                @keydown=${this._onRenameKeydown}
                @click=${(e: Event) => e.stopPropagation()}
                @input=${(e: InputEvent) =>
                  (this._renameDraft = (e.target as HTMLInputElement).value)}
              />`
          : html`
              <span
                class="preset-name"
                @dblclick=${(e: Event) => { e.stopPropagation(); this._startRename(preset.name); }}
              >${preset.name}</span>`
        }

        <span class="spacer"></span>

        ${isDeleting
          ? html`
              <span class="confirm-label">Delete?</span>
              <button class="action-btn confirm-yes" title="Confirm delete"
                  @click=${(e: Event) => { e.stopPropagation(); this._confirmDelete(preset.name); }}>
                <wa-icon library="lucide" name="check"></wa-icon>
              </button>
              <button class="action-btn" title="Cancel"
                  @click=${(e: Event) => { e.stopPropagation(); this._deletingPreset = null; }}>
                <wa-icon library="lucide" name="x"></wa-icon>
              </button>`
          : html`
              <button class="action-btn activate-btn" title="Apply preset"
                  @click=${(e: Event) => { e.stopPropagation(); this._apply(preset.name); }}>
                <wa-icon library="lucide" name="play"></wa-icon>
                Apply
              </button>
              <button class="action-btn danger" title="Delete preset"
                  @click=${(e: Event) => { e.stopPropagation(); this._deletingPreset = preset.name; }}>
                <wa-icon library="lucide" name="trash-2"></wa-icon>
              </button>`
        }
      </div>
    `;
  }

  // ── Apply ──

  /** Apply a preset's values and re-run. The editor only re-executes off
   *  `param-value-change` from <param-menu>; a preset writes the values straight
   *  onto the script, so it has to ask for the run itself. */
  private _apply(name: string)
  {
    activatePreset(name);
    scheduleExecution();
  }

  // ── Rename ──

  private _startRename(name: string)
  {
    this._renamingPreset = name;
    this._renameDraft = name;
    this.updateComplete.then(() =>
    {
      this.renderRoot.querySelector<HTMLInputElement>('.name-input')?.select();
    });
  }

  private _commitRename()
  {
    const oldName = this._renamingPreset;
    const newName = this._renameDraft.trim();
    this._renamingPreset = null;

    if (!oldName || !newName || newName === oldName) return;

    const exists = scriptPresets.get().some(pr => pr.name === newName);
    if (exists) return;

    renamePreset(oldName, newName);
  }

  private _onRenameKeydown(e: KeyboardEvent)
  {
    e.stopPropagation();
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    if (e.key === 'Escape') this._renamingPreset = null;
  }

  // ── Delete ──

  private _confirmDelete(name: string)
  {
    this._deletingPreset = null;
    deletePreset(name);
  }

  // ── Reorder (drag a row by its grip) ──

  /** A row is draggable only while its grip is pressed: elsewhere a press renames (double click)
   *  or presses a button, and must not start a drag */
  private _arm(e: PointerEvent)
  {
    (e.currentTarget as HTMLElement).closest('.preset-row')?.setAttribute('draggable', 'true');
  }

  private _disarm(e: Event)
  {
    (e.currentTarget as HTMLElement).removeAttribute('draggable');
  }

  private _onDragStart(e: DragEvent, name: string)
  {
    if (!(e.currentTarget as HTMLElement).hasAttribute('draggable')) { e.preventDefault(); return; }
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', name);
    this._draggingPreset = name;
    this._deletingPreset = null;
  }

  private _onDragOver(e: DragEvent)
  {
    if (!this._draggingPreset) return; // not one of these rows: a file, a param
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    const row = (e.target as HTMLElement).closest('.preset-row[data-name]') as HTMLElement | null;
    if (!row) return;
    const box = row.getBoundingClientRect();
    this._dropTarget = { name: row.dataset['name']!, after: e.clientY > box.top + box.height / 2 };
  }

  private _onDrop(e: DragEvent)
  {
    if (!this._draggingPreset) return;
    e.preventDefault();
    const moved = this._draggingPreset;
    const target = this._dropTarget;
    this._onDragEnd();
    if (!target || target.name === moved) return;

    const names = scriptPresets.get().map(p => p.name).filter(n => n !== moved);
    const at = names.indexOf(target.name) + (target.after ? 1 : 0);
    names.splice(at, 0, moved);
    reorderPresets(names);
  }

  private _onDragLeave(e: DragEvent)
  {
    const into = e.relatedTarget as Node | null;
    if (!into || !this.renderRoot.querySelector('.preset-list')?.contains(into)) this._dropTarget = null;
  }

  private _onDragEnd()
  {
    this.renderRoot.querySelectorAll('.preset-row[draggable]').forEach(row => row.removeAttribute('draggable'));
    this._draggingPreset = null;
    this._dropTarget = null;
  }

  // ── Collapse ──

  private _toggleCollapse()
  {
    setPresetMenuCollapsed(!presetMenuCollapsed.get());
  }

  // ── Styles ──

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      background: var(--color-bg-elevated);
      border-bottom: 1px solid var(--color-border);
      flex-shrink: 0;
      overflow: visible;
    }

    *,
    *::before,
    *::after { box-sizing: border-box; }

    /* ── Header ── */

    .header {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      height: var(--space3xl);
      padding: 0 var(--space-md);
      flex-shrink: 0;
      user-select: none;
      cursor: pointer;
      background: var(--color-bg-elevated);
      border-bottom: 1px solid var(--color-divider);
    }

    :host([collapsed]) .header {
      border-bottom: none;
    }

    .title {
      font-weight: 400;
      color: var(--color-text);
      font-size: var(--text-sm);
    }

    /* Sentence case ("Presets", not "presets") without touching the markup. */
    .title::first-letter { text-transform: uppercase; }

    .spacer { flex: 1; }

    /* ── Preset list ── */

    .preset-list {
      flex-shrink: 0;
      max-height: 180px;
      overflow-y: auto;
    }

    .empty-list {
      padding: 10px 16px;
      color: var(--color-text-gray);
      font-size: var(--text-xs);
    }

    /* ── Row ── */

    .preset-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px 4px 10px;
      border-bottom: 1px solid var(--color-border);
      background: var(--color-bg-elevated);
      user-select: none;
    }

    .preset-row:hover {
      background: color-mix(in srgb, var(--color-border) 20%, transparent);
    }

    /* The handle to drag a row by, as the params have it: shown on hover */
    .grip {
      display: flex;
      align-items: center;
      flex-shrink: 0;
      visibility: hidden;
      opacity: 0.45;
      cursor: grab;
      color: var(--color-text-gray, #666);
      font-size: 11px;
      transition: opacity 0.1s;
    }

    .preset-row:hover .grip { visibility: visible; }
    .grip:hover { opacity: 0.9; }
    @media (hover: none) { .grip { visibility: visible; } }

    /* Where a dragged preset lands: a line above or below the row */
    .preset-row.drop-before { box-shadow: inset 0 2px 0 var(--color-gray-dark); }
    .preset-row.drop-after { box-shadow: inset 0 -2px 0 var(--color-gray-dark); }
    .preset-row.dragging { opacity: 0.5; }

    .preset-icon {
      flex-shrink: 0;
      color: var(--color-gray-dark, #666);
      opacity: 0.35;
      font-size: 11px;
    }

    .preset-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--text-sm);
      color: var(--color-gray-dark, #555);
      cursor: default;
    }

    .name-input {
      flex: 1;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      color: var(--color-text);
      background: var(--color-bg, #fff);
      border: 1px solid var(--color-primary);
      border-radius: var(--radius-sm, 4px);
      padding: 1px 4px;
      outline: none;
    }

    /* ── Action buttons ── */

    .action-btn {
      display: flex;
      align-items: center;
      gap: 4px;
      height: 22px;
      padding: 0 6px;
      border: none;
      background: transparent;
      cursor: pointer;
      border-radius: var(--radius-sm, 4px);
      color: var(--color-gray-dark, #666);
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      flex-shrink: 0;
      opacity: 0;
      transition: opacity 0.1s;
    }

    .preset-row:hover .action-btn { opacity: 1; }
    /* Touch has no hover to reveal the actions: keep them visible. */
    @media (hover: none) { .action-btn { opacity: 1; } }
    .preset-row:has(.confirm-label) .action-btn { opacity: 1; }

    .action-btn:hover {
      background: color-mix(in srgb, var(--color-border) 40%, transparent);
    }

    .activate-btn {
      font-weight: 500;
      color: var(--color-primary);
    }

    .activate-btn:hover {
      background: color-mix(in srgb, var(--color-primary) 12%, transparent);
    }

    .action-btn.danger:hover { color: var(--color-alert); }

    /* ── Delete confirmation ── */

    .confirm-label {
      font-size: var(--text-xs);
      color: var(--color-alert, #ef4444);
      font-weight: 500;
      white-space: nowrap;
    }

    .confirm-yes { color: var(--color-alert, #ef4444); }
    .confirm-yes:hover {
      background: color-mix(in srgb, var(--color-alert, #ef4444) 15%, transparent) !important;
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'presets-menu': PresetsMenu;
  }
}
