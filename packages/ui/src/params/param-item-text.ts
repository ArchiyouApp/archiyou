import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { ifDefined } from 'lit/directives/if-defined.js';

import type { ParamUIMode } from './param-item.js';
import type { ScriptParam } from '@archiyou/editor/src/state/workspace';
import { paramValue, paramMinLength, paramMaxLength } from '@archiyou/editor/src/state/workspace';

/** Not synced yet: unlike undefined, no value is ever this */
const NOT_SYNCED = Symbol('not synced');

@localized()
@customElement('param-item-text')
export class ParamItemText extends LitElement
{
    // ── 1. Render ──

    override render()
    {
        return html`
            <div class="wrap">
                <input
                    type="text"
                    class="input ${this._error ? 'invalid' : ''}"
                    .value=${this._value}
                    maxlength=${ifDefined(paramMaxLength(this.param))}
                    placeholder=${msg('Enter text…')}
                    @input=${this._onInput}
                    @blur=${this._onBlur}
                />
                ${this._error ? html`<span class="error">${this._error}</span>` : ''}
            </div>
        `;
    }

    // ── 2. State & Properties ──

    // hasChanged: always true, as in param-item-number: the editor writes a new value (a preset,
    // a handle) into the SAME param object, so the reference alone never changes
    @property({ attribute: false, hasChanged: () => true }) param!: ScriptParam;
    /** UI density — see ParamUIMode. */
    @property({ type: String, reflect: true }) mode: ParamUIMode = 'compact';
    /** Externally-owned value (the configurator's runtime value); `undefined`
     *  falls back to the param's own value. */
    @property({ attribute: false }) value: string | undefined = undefined;

    @state() private _value = '';
    @state() private _error = '';

    /** The outside value last shown: with `param` always changed, the control follows the outside
     *  only when that value changed, so what the user is busy with is never reset by a re-render */
    private _synced: unknown = NOT_SYNCED;

    // ── 3. Lifecycle ──

    override connectedCallback()
    {
        super.connectedCallback();
        this._sync();
    }

    override updated(changed: Map<string, unknown>)
    {
        if (changed.has('param') || changed.has('value')) this._sync();
    }

    private _sync()
    {
        const v = this.value !== undefined ? this.value : (this.param ? paramValue(this.param) : '');
        if (v === this._synced) { return; }
        this._synced = v;
        this._value = String(v ?? '');
    }

    // ── 4. Behaviour ──

    private _onInput(e: InputEvent)
    {
        const val    = (e.target as HTMLInputElement).value;
        const minLen = paramMinLength(this.param);
        const maxLen = paramMaxLength(this.param);

        this._value = val;

        if (val.length < minLen)
        {
            this._error = msg(str`Min ${minLen} chars`);
            return;
        }

        if (maxLen !== undefined && val.length > maxLen)
        {
            this._error = msg(str`Max ${maxLen} chars`);
            return;
        }

        this._error = '';
        this.dispatchEvent(new CustomEvent('param-value-change', {
            detail:   { name: this.param.name, value: val },
            bubbles:  true,
            composed: true,
        }));
    }

    private _onBlur(e: FocusEvent)
    {
        const val    = (e.target as HTMLInputElement).value;
        const minLen = paramMinLength(this.param);

        if (val.length < minLen)
        {
            this._value = String(this.param.default ?? '');
            this._error = '';
        }
    }

    // ── 5. Styles ──

    static override styles = css`
        :host { display: block; width: 100%; }

        .wrap
        {
            display:        flex;
            flex-direction: column;
            gap:            2px;
            width:          100%;
        }

        .input
        {
            width:         100%;
            box-sizing:    border-box;
            font-family:   var(--font-sans);
            font-size:     var(--input-font-size);
            color:         var(--color-text);
            background:    var(--color-bg-elevated);
            border:        1px solid var(--color-border);
            border-radius: var(--radius-sm, 3px);
            padding:       2px 6px;
        }

        .input:focus
        {
            outline:      none;
            border-color: var(--color-primary);
        }

        .input.invalid { border-color: var(--color-alert); }

        /* Presentation mode (configurator): roomier input for end users. */
        :host([mode="presentation"]) .input { padding: 5px 8px; }

        .error
        {
            font-size:   var(--text-xs);
            color:       var(--color-alert);
            line-height: 1.2;
        }
    `;
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'param-item-text': ParamItemText;
    }
}
