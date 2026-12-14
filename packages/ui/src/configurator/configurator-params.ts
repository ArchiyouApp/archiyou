import { LitElement, html, css, nothing, unsafeCSS } from 'lit';
import { customElement } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@awesome.me/webawesome/dist/components/tab-group/tab-group.js';
import '@awesome.me/webawesome/dist/components/tab/tab.js';
import '@awesome.me/webawesome/dist/components/tab-panel/tab-panel.js';

import '../params/param-item.js';
import '../params/param-item-number.js';
import '../params/param-item-number-ranges.js';
import '../params/param-item-boolean.js';
import '../params/param-item-text.js';
import '../params/param-item-options.js';
import '../params/param-item-list.js';
import '../params/param-item-object-list.js';
import '../params/param-item-object.js';
import '../params/param-item-geometry.js';
import '../params/param-item-search.js';

import '../params/param-help.js';

import {
  configuratorParamMenuCollapsed,
  setConfiguratorParamMenuCollapsed,
} from '@archiyou/editor/src/state/configurator';
import { configuratorParams, configuratorValueFor, setConfiguratorValue } from '@archiyou/editor/src/state/configurator';
import { activeParamEntry, executing, isObjectListParam } from '@archiyou/editor/src/state/workspace';
import { translate } from '@archiyou/editor/src/state/locale';
import { groupKey } from '@archiyou/core/src/i18n/keys';
import { BREAKPOINT_COMPACT } from '@archiyou/editor/src/styles/design-tokens';

import type { ScriptParam, ParamValueChangeDetail, ParamEntryRef } from '@archiyou/editor/src/state/workspace';

@localized()
@customElement('configurator-params')
export class ConfiguratorParams extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const collapsed = configuratorParamMenuCollapsed.get();
    // A param the script hides (visible: false, or a visibleIf that is off) still takes its
    // value from the link and the page around the configurator: a site's plot, say
    const params    = configuratorParams.get().filter(p => p.visible !== false);
    const groups    = this._groups(params);
    // Read here, act on it in updated(): signal reads belong in render() so SignalWatcher
    // tracks them, the same pattern model-viewer uses for its pending-* fields.
    this._pendingActiveEntry = activeParamEntry.get();
    // A run is under way (local or on the server): the spinner takes the icon's place and
    // the fields are covered until the result is in, so nothing is changed half-way.
    const busy      = executing.get();
    // Collapsed in the stylesheet, not here: on a phone the header is gone (the sheet
    // is what folds away there), so the fields always show.
    this.toggleAttribute('collapsed', collapsed);

    return html`
      <div class="header" @click=${this._toggleCollapse}>
        ${busy
          ? html`<wa-spinner label=${msg('Updating the model')}></wa-spinner>`
          : html`<wa-icon library="lucide" name="sliders-horizontal"></wa-icon>`}
        <span class="title">${msg('Parameters')}</span>
        <span class="spacer"></span>
        <wa-icon library="lucide" name=${collapsed ? 'chevron-down' : 'chevron-up'}></wa-icon>
      </div>

      <div class="body" aria-busy=${busy ? 'true' : 'false'} @param-value-change=${this._handleParamValueChange}>
        <!-- Takes the clicks while a run is under way. A drag already going on keeps
             going: the slider holds the pointer capture, so its events never reach this. -->
        ${busy ? html`<div class="blocker"></div>` : nothing}
        ${groups.length <= 1
          ? this._renderGroup('main', params)
          : html`
              <wa-tab-group>
                ${groups.map(g => html`<wa-tab panel=${g}>${this._groupLabel(g)}</wa-tab>`)}
                ${groups.map(g => html`
                  <wa-tab-panel name=${g}>
                    ${this._renderGroup(g, params)}
                  </wa-tab-panel>
                `)}
              </wa-tab-group>
            `
        }
        ${params.length === 0
          ? html`<div class="empty">${msg('No parameters defined')}</div>`
          : nothing
        }
      </div>
    `;
  }

  // ── 2. State & Properties ──

  private _pendingActiveEntry: ParamEntryRef | null = null;
  /** The entry ref we last revealed, so a param-menu that the user deliberately collapsed
   *  stays collapsed until something new is actually activated. */
  private _lastRevealedEntry: string | null = null;

  // ── 3. Lifecycle ──

  override updated()
  {
    // A handle click in the 3D view activates a param entry; here that has to open the
    // menu and select the right tab, or the row it activated is somewhere the user cannot
    // see. The editor's equivalent lives in setActiveParamEntry(); this menu's collapse
    // flag is configurator-local, so it is reacted to rather than written from there.
    const ref = this._pendingActiveEntry;
    const key = ref ? `${ref.param}/${ref.index}` : null;
    if (key === this._lastRevealedEntry) return;
    this._lastRevealedEntry = key;
    if (!ref) return;

    setConfiguratorParamMenuCollapsed(false);

    const group = configuratorParams.get().find(p => p.name === ref.param)?.group ?? 'main';
    this.updateComplete.then(() =>
    {
      const tabs = this.renderRoot.querySelector('wa-tab-group') as (HTMLElement & { active: string }) | null;
      if (tabs) tabs.active = group;
    });
  }

  // ── 4. Behaviour & Methods ──

  /** A group's tab caption. 'main' is where params without a group land: a name the
   *  author never wrote, so it is the app's to translate, not the content's. */
  private _groupLabel(group: string): string
  {
    return translate.get()(groupKey(group), group === 'main' ? msg('Main') : group);
  }

  private _groups(params: ScriptParam[]): string[]
  {
    const seen = new Set<string>();
    const groups: string[] = [];
    for (const p of params)
    {
      const g = p.group ?? 'main';
      if (!seen.has(g))
      {
        seen.add(g);
        groups.push(g);
      }
    }
    // 'main' first
    const idx = groups.indexOf('main');
    if (idx > 0)
    {
      groups.splice(idx, 1);
      groups.unshift('main');
    }
    return groups;
  }

  private _renderGroup(group: string, params: ScriptParam[])
  {
    const groupParams = params
      .filter(p => (p.group ?? 'main') === group)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    // The number control draws its own label row (label + value box on one line,
    // slider underneath), so param-item stands back for it. An options list and a
    // switch are short enough to sit next to their label on a phone (inline).
    return groupParams.map(p => html`
      <param-item .param=${p} .t=${translate.get()} readonly mode="presentation"
          ?hideLabel=${p.type === 'number'} ?inline=${p.type === 'options' || p.type === 'boolean'}>
        ${this._renderControl(p)}
      </param-item>
    `);
  }

  private _renderControl(p: ScriptParam)
  {
    // Values live in the configurator's own signal, never on the shared
    // ScriptParam — hand them in so presets are reflected in the controls.
    const v = configuratorValueFor(p);

    switch (p.type)
    {
      case 'number':  return html`<param-item-number  .param=${p} .value=${v} .t=${translate.get()} mode="presentation" context="configurator"></param-item-number>`;
      case 'boolean': return html`<param-item-boolean .param=${p} .value=${v} mode="presentation"></param-item-boolean>`;
      case 'text':    return html`<param-item-text    .param=${p} .value=${v} mode="presentation"></param-item-text>`;
      case 'options': return html`<param-item-options .param=${p} .value=${v} .t=${translate.get()} mode="presentation"></param-item-options>`;
      case 'list':    return isObjectListParam(p)
                        ? html`<param-item-object-list .param=${p} .value=${v} .t=${translate.get()} mode="presentation"></param-item-object-list>`
                        : html`<param-item-list        .param=${p} .value=${v} mode="presentation"></param-item-list>`;
      case 'object':  return html`<param-item-object  .param=${p} .value=${v} .t=${translate.get()} mode="presentation"></param-item-object>`;
      case 'number-ranges': return html`<param-item-number-ranges .param=${p} .value=${v} mode="presentation" context="configurator"></param-item-number-ranges>`;
      case 'geometry': return html`<param-item-geometry .param=${p} .value=${v} mode="presentation"></param-item-geometry>`;
      case 'search':   return html`<param-item-search .param=${p} .value=${v} mode="presentation"></param-item-search>`;
      default:        return nothing;
    }
  }

  private _toggleCollapse()
  {
    setConfiguratorParamMenuCollapsed(!configuratorParamMenuCollapsed.get());
  }

  private _handleParamValueChange(e: CustomEvent<ParamValueChangeDetail>)
  {
    const { name, value } = e.detail;
    if (value !== undefined) setConfiguratorValue(name, value);

    this.dispatchEvent(new CustomEvent('configurator-params-changed', {
      bubbles:  true,
      composed: true,
      detail:   e.detail,
    }));
  }

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: block;
      border-bottom: 1px solid var(--color-border);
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

    .body
    {
      position: relative;
      background: var(--color-bg);
    }

    /* Blocks at once, but only fades the fields after a moment: a fast local run then
       passes without a flash, and a slow one (the server, a heavy script) shows it is busy. */
    .blocker
    {
      position: absolute;
      inset: 0;
      z-index: 1;
      cursor: progress;
      background: color-mix(in srgb, var(--color-bg) 55%, transparent);
      animation: blocker-in 150ms ease-out 200ms both;
    }

    @keyframes blocker-in
    {
      from { opacity: 0; }
      to   { opacity: 1; }
    }

    .header wa-spinner
    {
      font-size: var(--text-sm);
      --track-width: 2px;
      --indicator-color: var(--configurator-accent, var(--color-primary));
    }

    .empty
    {
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      color: var(--color-text-muted, #888);
      font-style: italic;
      padding: var(--space-md);
    }

    /* The tabs sit one level below the "Parameters" header: a full-width strip in the
       subtle surface grey, smaller lowercase labels, the fields on white beneath. Group
       names are the author's (often camelCase or Title Case); lowercase makes a set of
       them read as one. */
    wa-tab-group
    {
      --track-color: var(--color-border);
      /* The site's accent colour when the link gives one (styles/brand-colors). */
      --indicator-color: var(--configurator-accent, var(--color-primary));
    }

    wa-tab-group::part(nav)
    {
      background: var(--color-surface-subtle);
    }

    wa-tab-group::part(tabs)
    {
      padding: 0 var(--space-sm);
    }

    wa-tab::part(base)
    {
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      font-weight: 500;
      text-transform: lowercase;
      color: var(--color-text-muted, #888);
      padding: var(--space-sm) var(--space-sm);
    }

    wa-tab[active]::part(base)
    {
      color: var(--color-text);
    }

    wa-tab-panel
    {
      padding: 0;
    }

    wa-tab-panel::part(base)
    {
      padding: 0;
    }

    :host([collapsed]) .body { display: none; }

    /* ── Compact: no header; the tabs and fields straight under the presets ── */
    @container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})
    {
      .header { display: none; }

      :host([collapsed]) .body { display: block; }

      .body { background: var(--color-bg-elevated); }

      wa-tab-group::part(tabs) { padding: 0 var(--space-xs); }

      wa-tab::part(base) { padding: var(--space-xs) var(--space-sm); }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-params': ConfiguratorParams;
  }
}
