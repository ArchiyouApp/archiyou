import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@awesome.me/webawesome/dist/components/popup/popup.js';

import type { ParamUIMode } from './param-item.js';
import type { ScriptParam } from '@archiyou/editor/src/state/workspace';
import { paramValue } from '@archiyou/editor/src/state/workspace';
import { fetchSuggestions } from '@archiyou/editor/src/services/search-suggest';
import { searchSuggestConfig, isSearchPicked, type SearchSuggestion } from '@archiyou/core/src/execution/ScriptParam';
import type { SearchValue } from '@archiyou/core/src/execution/types';

/** Between the last key and the question, so a fast typist asks once */
const WAIT_MS = 250;

/**
 * A 'search' param: type, get suggestions from the source the script names (`suggest`), pick
 * one. What was picked ({ id, label }) becomes the value; the run then loads the data for it
 * (`load`). A suggestion that cannot be picked (a street, a postcode) fills the box with its
 * label, to type on from.
 */
@localized()
@customElement('param-item-search')
export class ParamItemSearch extends LitElement
{
    // ── 1. Render ──

    override render()
    {
        const picked = this._picked();
        const config = searchSuggestConfig(this._schema());
        return html`
            <div class="wrap">
                <!-- The suggestions in a popup over the page (its top layer), anchored to the box:
                     in the flow they sat inside the param list, behind the rows below and inside
                     its scroll area. Below the box, above it when there is no room. -->
                <wa-popup
                    placement="bottom-start"
                    distance="2"
                    sync="width"
                    flip
                    shift
                    auto-size="vertical"
                    auto-size-padding="8"
                    ?active=${this._open && this._hasList()}
                >
                    <div slot="anchor" class="field ${this._open ? 'open' : ''}">
                        <wa-icon library="lucide" name="search" class="lead"></wa-icon>
                        <input
                            type="text"
                            class="input"
                            role="combobox"
                            aria-autocomplete="list"
                            aria-expanded=${this._open ? 'true' : 'false'}
                            .value=${this._editing ? this._typed : (picked?.label ?? picked?.id ?? '')}
                            placeholder=${config ? msg('Type to search…') : msg('No suggestion source')}
                            ?disabled=${!config}
                            @input=${this._onInput}
                            @keydown=${this._onKeyDown}
                            @focus=${this._onFocus}
                            @blur=${this._onBlur}
                        />
                        ${this._loading ? html`<wa-spinner class="spin"></wa-spinner>` : nothing}
                        ${picked && !this._editing ? html`
                            <button class="clear-btn" title=${msg('Clear')} @mousedown=${this._clear}>
                                <wa-icon library="lucide" name="x"></wa-icon>
                            </button>` : nothing}
                    </div>
                    ${this._open ? this._renderList() : nothing}
                </wa-popup>
                ${this._error ? html`<span class="error">${this._error}</span>` : nothing}
            </div>
        `;
    }

    /** There is something to show under the box: suggestions, or that none were found */
    private _hasList(): boolean
    {
        return this._suggestions.length > 0 || !this._loading;
    }

    private _renderList()
    {
        if (this._suggestions.length === 0)
        {
            return this._loading ? nothing : html`<div class="list"><div class="none">${msg('Nothing found')}</div></div>`;
        }
        return html`
            <div class="list" role="listbox">
                ${this._suggestions.map((s, i) => html`
                    <div class="item ${i === this._active ? 'active' : ''} ${s.pickable ? '' : 'narrow'}"
                        role="option"
                        aria-selected=${i === this._active ? 'true' : 'false'}
                        @mousedown=${(e: MouseEvent) => { e.preventDefault(); this._choose(s); }}
                        @mouseenter=${() => { this._active = i; }}
                    >
                        <span class="text">
                            <span class="label">${s.label}</span>
                            ${s.detail ? html`<span class="detail">${s.detail}</span>` : nothing}
                        </span>
                        ${s.pickable ? nothing : html`<wa-icon library="lucide" name="corner-down-right" title=${msg('Search within')}></wa-icon>`}
                    </div>`)}
            </div>
        `;
    }

    // ── 2. State & Properties ──

    @property({ attribute: false }) param!: ScriptParam;
    /** UI density — see ParamUIMode. */
    @property({ type: String, reflect: true }) mode: ParamUIMode = 'compact';
    /** Externally-owned value (the configurator's runtime value); `undefined` falls back to
     *  the param's own value. */
    @property({ attribute: false }) value: SearchValue | undefined = undefined;

    /** Typing: the box shows what is typed, not what was picked */
    @state() private _editing = false;
    @state() private _typed = '';
    @state() private _suggestions: Array<SearchSuggestion> = [];
    @state() private _active = -1;
    @state() private _open = false;
    @state() private _loading = false;
    @state() private _error = '';

    // ── 3. Lifecycle ──

    override disconnectedCallback()
    {
        super.disconnectedCallback();
        clearTimeout(this._timer);
        this._abort?.abort();
    }

    override updated(changed: Map<string, unknown>)
    {
        // Arrowing through a long list: the active suggestion stays in sight
        if (changed.has('_active') && this._open)
        {
            this.renderRoot.querySelector('.item.active')?.scrollIntoView({ block: 'nearest' });
        }
    }

    // ── 4. Behaviour ──

    private _timer?: ReturnType<typeof setTimeout>;
    private _abort?: AbortController;

    private _schema(): Record<string, any>
    {
        return (this.param?.schema ?? {}) as Record<string, any>;
    }

    private _picked(): SearchValue | undefined
    {
        const v = (this.value !== undefined) ? this.value : (this.param ? paramValue(this.param) : undefined);
        return isSearchPicked(v) ? v : undefined;
    }

    private _onFocus()
    {
        if (this._editing && this._suggestions.length) this._open = true;
    }

    /** Leaving the box ends the search; the value stays what was last picked */
    private _onBlur()
    {
        clearTimeout(this._timer);
        this._abort?.abort();
        this._loading = false;
        this._open = false;
        this._editing = false;
        this._active = -1;
    }

    private _onInput(e: InputEvent)
    {
        this._editing = true;
        this._typed = (e.target as HTMLInputElement).value;
        this._ask();
    }

    /** Ask for suggestions once typing pauses */
    private _ask()
    {
        clearTimeout(this._timer);
        this._abort?.abort();
        this._error = '';
        const config = searchSuggestConfig(this._schema());
        const q = this._typed.trim();
        if (!config || q.length < config.minChars)
        {
            this._suggestions = [];
            this._open = false;
            this._loading = false;
            return;
        }

        this._timer = setTimeout(async () =>
        {
            const abort = new AbortController();
            this._abort = abort;
            this._loading = true;
            try
            {
                const found = await fetchSuggestions(config, q, abort.signal);
                if (abort.signal.aborted) return;
                this._suggestions = found;
                this._active = found.findIndex(s => s.pickable);
                this._open = this._editing;
            }
            catch (err)
            {
                if ((err as Error)?.name === 'AbortError') return;
                this._suggestions = [];
                this._open = false;
                this._error = msg('No suggestions: the search service did not answer');
            }
            finally
            {
                if (this._abort === abort) this._loading = false;
            }
        }, WAIT_MS);
    }

    private _onKeyDown(e: KeyboardEvent)
    {
        const count = this._suggestions.length;
        if (e.key === 'ArrowDown' && count)
        {
            e.preventDefault();
            this._open = true;
            this._active = (this._active + 1) % count;
        }
        else if (e.key === 'ArrowUp' && count)
        {
            e.preventDefault();
            this._active = (this._active - 1 + count) % count;
        }
        else if (e.key === 'Enter' && this._open && this._suggestions[this._active])
        {
            e.preventDefault();
            this._choose(this._suggestions[this._active]);
        }
        else if (e.key === 'Escape')
        {
            (e.target as HTMLInputElement).blur();
        }
    }

    /** A suggestion that can be picked becomes the value; another fills the box to type on */
    private _choose(s: SearchSuggestion)
    {
        if (!s.pickable)
        {
            this._typed = `${s.label} `;
            this._editing = true;
            const input = this.renderRoot.querySelector<HTMLInputElement>('input.input');
            if (input)
            {
                input.value = this._typed;
                input.focus();
            }
            this._ask();
            return;
        }

        const label = s.detail ? `${s.label}, ${s.detail}` : s.label;
        this._emit({ id: s.id, label });
        this.renderRoot.querySelector<HTMLInputElement>('input.input')?.blur();
        this._onBlur();
    }

    private _clear(e: MouseEvent)
    {
        e.preventDefault();
        this._typed = '';
        this._suggestions = [];
        this._error = '';
        this._emit({});
    }

    private _emit(value: SearchValue)
    {
        this.dispatchEvent(new CustomEvent('param-value-change', {
            detail:   { name: this.param.name, value },
            bubbles:  true,
            composed: true,
        }));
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

        .field
        {
            display:       flex;
            align-items:   center;
            gap:           4px;
            min-width:     0;
            padding:       0 4px 0 6px;
            background:    var(--color-bg-elevated);
            border:        1px solid var(--color-border);
            border-radius: var(--radius-sm, 3px);
        }

        .field:focus-within { border-color: var(--color-primary); }

        .lead
        {
            flex-shrink: 0;
            font-size:   var(--text-xs);
            color:       var(--color-text-muted);
        }

        .input
        {
            flex:        1;
            min-width:   0;
            font-family: var(--font-sans);
            font-size:   var(--input-font-size);
            color:       var(--color-text);
            background:  transparent;
            border:      none;
            outline:     none;
            padding:     2px 0;
        }

        .input:disabled { color: var(--color-text-muted); }

        .spin
        {
            flex-shrink: 0;
            font-size:   var(--text-xs);
        }

        .clear-btn
        {
            display:     inline-flex;
            align-items: center;
            flex-shrink: 0;
            padding:     2px;
            font-size:   var(--text-xs);
            color:       var(--color-text-muted);
            background:  transparent;
            border:      none;
            cursor:      pointer;
        }

        .clear-btn:hover { color: var(--color-alert); }

        /* In the popup: at most 16rem high, less when the screen has less room
           (--auto-size-available-height, set by wa-popup); scrolls only up and down */
        .list
        {
            display:        flex;
            flex-direction: column;
            box-sizing:     border-box;
            width:          100%;
            max-height:     min(16rem, var(--auto-size-available-height, 16rem));
            overflow-x:     hidden;
            overflow-y:     auto;
            overscroll-behavior: contain;
            scrollbar-width: thin;
            font-family:    var(--font-sans);
            background:     var(--color-bg-elevated);
            border:         1px solid var(--color-border);
            border-radius:  var(--radius-sm, 3px);
            box-shadow:     var(--wa-shadow-m, 0 4px 12px rgb(0 0 0 / 0.15));
        }

        .item
        {
            display:     flex;
            align-items: center;
            gap:         4px;
            padding:     4px 6px;
            cursor:      pointer;
            font-size:   var(--text-xs);
        }

        .item.active { background: color-mix(in srgb, var(--color-primary) 14%, transparent); }

        .item wa-icon { flex-shrink: 0; color: var(--color-text-muted); }

        .text
        {
            display:        flex;
            flex-direction: column;
            flex:           1;
            min-width:      0;
        }

        .label, .detail
        {
            overflow:      hidden;
            text-overflow: ellipsis;
            white-space:   nowrap;
        }

        .label { color: var(--color-text); }
        .detail { color: var(--color-text-muted); }
        .narrow .label { color: var(--color-text-muted); }

        .none
        {
            padding:   4px 6px;
            font-size: var(--text-xs);
            color:     var(--color-text-muted);
        }

        /* Presentation mode (configurator): roomier for end users */
        :host([mode="presentation"]) .input { padding: 5px 0; }
        :host([mode="presentation"]) .item { padding: 6px 8px; font-size: var(--text-sm, 13px); }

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
        'param-item-search': ParamItemSearch;
    }
}
