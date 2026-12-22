import { LitElement, html, css } from 'lit';
import { customElement } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import '@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js';

import { outputLocale, outputLocales, setOutputLocale } from '@archiyou/editor/src/state/locale';

/** The option for none: tables and documents as written */
const AS_WRITTEN = 'as-written';

/** The language of the editor's output, in a tool's toolbar (Documents, Data): the next run
 *  makes make's tables and the documents in it (state/locale.ts) */
@customElement('editor-output-locale-picker')
export class EditorOutputLocalePicker extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const locale = outputLocale.get();
    return html`
      <wa-dropdown
        placement="bottom-end"
        hoist
        @wa-select=${(e: CustomEvent) => this._pick((e.detail.item as { value: string }).value)}
      >
        <wa-button
          slot="trigger"
          class="locale-btn"
          size="small"
          appearance="plain"
          with-caret
          title="Language of the output: make's tables and the documents as a reader of that language sees them (— as written)"
        >
          ${locale
            ? html`<span class="locale-code">${locale.toUpperCase()}</span>`
            : html`<wa-icon library="lucide" name="languages" label="Language of the output"></wa-icon>`}
        </wa-button>
        <wa-dropdown-item value=${AS_WRITTEN} type="checkbox" ?checked=${!locale}>—</wa-dropdown-item>
        ${outputLocales.map(code => html`<wa-dropdown-item value=${code} type="checkbox" ?checked=${locale === code}>${code.toUpperCase()}</wa-dropdown-item>`)}
      </wa-dropdown>
    `;
  }

  // ── 4. Behaviour & Methods ──
  private _pick(value: string)
  {
    setOutputLocale(value === AS_WRITTEN ? null : value);
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: inline-flex;
      flex-shrink: 0;
    }

    .locale-code
    {
      font-size: var(--text-xs);
      font-weight: 600;
    }

    wa-dropdown::part(menu)
    {
      background-color: var(--color-bg-elevated);
    }

    wa-dropdown-item
    {
      font-size: var(--text-xs);
    }

    /* the arrow close to the code (WebAwesome leaves 0.75em), and the button narrow */
    .locale-btn::part(caret)
    {
      margin-inline-start: calc(var(--space-xs) / 2);
    }

    .locale-btn::part(base)
    {
      padding-inline: var(--space-xs);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'editor-output-locale-picker': EditorOutputLocalePicker;
  }
}
