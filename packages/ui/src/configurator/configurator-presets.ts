import { LitElement, html, css, nothing, unsafeCSS } from 'lit';
import { customElement } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import {
  configuratorPresets,
  applyConfiguratorPreset,
  configuratorPresetMenuCollapsed,
  setConfiguratorPresetMenuCollapsed,
} from '@archiyou/editor/src/state/configurator';
import { translate } from '@archiyou/editor/src/state/locale';
import { presetKey } from '@archiyou/core/src/i18n/keys';
import { BREAKPOINT_COMPACT } from '@archiyou/editor/src/styles/design-tokens';

@localized()
@customElement('configurator-presets')
export class ConfiguratorPresets extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const presets = configuratorPresets.get();

    // Hide the whole menu section when there are no presets to show.
    this.toggleAttribute('hidden', presets.length === 0);
    if (presets.length === 0) return nothing;

    // Collapsed in the stylesheet, not here: on a phone the header is gone and the chips
    // always show, so a menu collapsed on the sidebar does not hide them there.
    const collapsed = configuratorPresetMenuCollapsed.get();
    this.toggleAttribute('collapsed', collapsed);

    return html`
      <div class="header" @click=${this._toggleCollapse}>
        <wa-icon library="lucide" name="bookmark"></wa-icon>
        <span class="title">${msg('Presets')}</span>
        <span class="spacer"></span>
        <wa-icon library="lucide" name=${collapsed ? 'chevron-down' : 'chevron-up'}></wa-icon>
      </div>

      <div class="preset-grid"
        @pointerdown=${this._onDragStart}
        @pointermove=${this._onDragMove}
        @pointerup=${this._onDragEnd}
        @pointercancel=${this._onDragEnd}
        @click=${{ handleEvent: (e: Event) => this._swallowDragClick(e), capture: true }}
      >
        ${presets.map(p => {
          // p.name stays the identifier used to apply the preset; only the caption
          // shown on the button is translated.
          const label = translate.get()(presetKey(p.name), p.name);
          return html`
          <button class="preset-btn" title=${msg(str`Apply preset "${label}"`)}
            @click=${() => this._apply(p.name)}
          >${label}</button>
        `;})}
      </div>
    `;
  }

  // ── 2. State ──

  /** A mouse press on the chip row: where it started, and whether it became a drag. */
  private _drag: { id: number, startX: number, startScroll: number, moved: boolean } | null = null;

  /** Set when a drag ends, so the click that follows does not apply the chip under it. */
  private _justDragged = false;

  // ── 4. Behaviour & Methods ──

  /** Drag to scroll with a mouse: on a phone the chips sit on one row that scrolls
   *  sideways, which a finger swipes natively but a mouse cannot. */
  private _onDragStart(e: PointerEvent)
  {
    // Reset here rather than on a timer: the click may come later than any timeout.
    this._justDragged = false;
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const grid = e.currentTarget as HTMLElement;
    if (grid.scrollWidth <= grid.clientWidth) return;
    this._drag = { id: e.pointerId, startX: e.clientX, startScroll: grid.scrollLeft, moved: false };
  }

  private _onDragMove(e: PointerEvent)
  {
    const drag = this._drag;
    if (!drag || e.pointerId !== drag.id) return;
    const grid = e.currentTarget as HTMLElement;
    const dx = e.clientX - drag.startX;

    // A few pixels of slack, so a slightly shaky click still applies its preset.
    if (!drag.moved && Math.abs(dx) < 5) return;
    if (!drag.moved)
    {
      drag.moved = true;
      grid.setPointerCapture(e.pointerId);
      grid.classList.add('dragging');
    }
    grid.scrollLeft = drag.startScroll - dx;
  }

  private _onDragEnd(e: PointerEvent)
  {
    const drag = this._drag;
    if (!drag || e.pointerId !== drag.id) return;
    const grid = e.currentTarget as HTMLElement;
    if (drag.moved)
    {
      grid.releasePointerCapture(e.pointerId);
      grid.classList.remove('dragging');
      this._justDragged = true;
    }
    this._drag = null;
  }

  private _swallowDragClick(e: Event)
  {
    if (!this._justDragged) return;
    this._justDragged = false;
    e.stopPropagation();
    e.preventDefault();
  }

  /** Applying a preset only writes the configurator's runtime values; the page
   *  re-runs the script off `configurator-params-changed`, so announce it here
   *  too (the param controls never fire for a programmatic change). */
  private _apply(name: string)
  {
    applyConfiguratorPreset(name);
    this.dispatchEvent(new CustomEvent('configurator-params-changed', {
      bubbles:  true,
      composed: true,
      detail:   { preset: name },
    }));
  }

  private _toggleCollapse()
  {
    setConfiguratorPresetMenuCollapsed(!configuratorPresetMenuCollapsed.get());
  }

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: block;
      border-bottom: 1px solid var(--color-border);
    }

    :host([hidden])
    {
      display: none;
    }

    .header
    {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      padding: var(--space-sm) var(--space-md);
      cursor: pointer;
      user-select: none;
      background: var(--color-bg-elevated);
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      color: var(--color-text-muted, #888);
    }

    .header:hover
    {
      background: color-mix(in srgb, var(--color-border) 20%, transparent);
    }

    .title
    {
      font-weight: 500;
      color: var(--color-text);
    }

    .spacer { flex: 1; }

    .preset-grid
    {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
      padding: var(--space-sm) var(--space-lg) var(--space-md);
      background: var(--color-bg);
    }

    /* Deliberately a step below the section headers in the type hierarchy. */
    .preset-btn
    {
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      line-height: 1;
      color: var(--color-text);
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-full, 100px);
      padding: 5px 10px;
      cursor: pointer;
      white-space: nowrap;
    }

    /* Lit in the site's accent colour when the link gives one (styles/brand-colors). */
    .preset-btn:hover
    {
      border-color: var(--configurator-accent, var(--color-primary));
      color: var(--color-primary);
      background: color-mix(in srgb, var(--configurator-accent, var(--color-primary)) 8%, var(--color-bg-elevated));
    }

    .preset-btn:active
    {
      background: color-mix(in srgb, var(--configurator-accent, var(--color-primary)) 16%, var(--color-bg-elevated));
    }

    @media (pointer: coarse)
    {
      .preset-btn { min-height: var(--hit-min); padding: 5px 14px; }
    }

    :host([collapsed]) .preset-grid { display: none; }

    /* ── Compact: no header, the chips on one row that scrolls sideways ── */
    @container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})
    {
      .header { display: none; }

      :host([collapsed]) .preset-grid,
      .preset-grid
      {
        display: flex;
        flex-wrap: nowrap;
        overflow-x: auto;
        scrollbar-width: none;
        padding: var(--space-sm) var(--space-md);
        background: var(--color-bg-elevated);
      }

      .preset-grid::-webkit-scrollbar { display: none; }

      /* Drag to scroll (mouse): no text selection or chip hover while dragging. */
      .preset-grid.dragging
      {
        cursor: grabbing;
        user-select: none;
      }

      .preset-grid.dragging .preset-btn { pointer-events: none; }

      .preset-btn { flex-shrink: 0; min-height: 32px; padding: 5px 12px; }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-presets': ConfiguratorPresets;
  }
}
