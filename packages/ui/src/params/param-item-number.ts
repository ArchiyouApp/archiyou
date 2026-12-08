import { LitElement, html, css, unsafeCSS } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';
import { live } from 'lit/directives/live.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { SignalWatcher } from '@lit-labs/signals';

import '@awesome.me/webawesome/dist/components/icon/icon.js';
import './param-help.js';

import type { ParamUIMode } from './param-item.js';
import type { ScriptParam } from '@archiyou/editor/src/state/workspace';
import { BREAKPOINT_COMPACT } from '@archiyou/editor/src/styles/design-tokens';
import { paramMin, paramMax, paramStep, paramValue } from '@archiyou/editor/src/state/workspace';
import { scriptUnitSystem, configuratorUnitSystem, scriptUnitSystemOverride, configuratorUnitSystemPick } from '@archiyou/editor/src/state/workspace';

import type { ModelUnits } from '@archiyou/core/src/modeler/types';
import type { TranslatorFn } from '@archiyou/core/src/i18n/resolve';
import { paramLabelKey, paramDescriptionKey } from '@archiyou/core/src/i18n/keys';
import type { UnitSystem } from '@archiyou/core/src/units/UnitConverter';
import {
    MM_PER_UNIT, UNIT_SYSTEMS, convert, systemOfUnit, pickBestUnit,
    toMM, fromMM, snapMMToSystem, formatImperial, paramDisplayDecimals, stepDecimals,
} from '@archiyou/core/src/units/UnitConverter';

/** Sentinel stored in param.units to mark a param as explicitly unitless. */
const NONE_UNIT = 'none';

@localized()
@customElement('param-item-number')
export class ParamItemNumber extends SignalWatcher(LitElement)
{
    // ── 1. Render ──

    override render()
    {
        const src     = this._sourceUnit();          // null → unitless (no conversion)
        const display = src ? this._displayUnit(src) : null;

        // For length params, present bounds/value in the display unit (geometry
        // stays in the source unit). Unitless params render raw.
        const min  = (src && display) ? convert(paramMin(this.param),  src, display) : paramMin(this.param);
        const max  = (src && display) ? convert(paramMax(this.param),  src, display) : paramMax(this.param);
        const step = (src && display) ? convert(paramStep(this.param), src, display) : paramStep(this.param);
        const displayValue = (src && display) ? convert(this._value, src, display) : this._value;

        // Step-driven fixed-decimal display when idle/after a slider drag (step 1 →
        // integer, 0.1 → 1 decimal, …); while the field is focused show exactly
        // what the user typed, so a re-render never rewrites it mid-edit.
        const numStr  = this._focused
            ? this._draft
            : this._displayFixed(displayValue, display);
        const fracHint = (src && display && this._displaySystem() === 'imperial')
            ? formatImperial(toMM(this._value, src), { unit: display })
            : null;

        const slider = html`
            <input
                type="range"
                class="slider"
                min=${min}
                max=${max}
                step=${step}
                .value=${live(String(displayValue))}
                @input=${this._onSlider}
            />
        `;

        const numUnit = html`
            <div class="num-unit">
                <input
                    type="number"
                    class="num"
                    min=${ifDefined(this.bare ? undefined : min)}
                    max=${ifDefined(this.bare ? undefined : max)}
                    step=${ifDefined(this.bare ? undefined : step)}
                    .value=${numStr}
                    @focus=${this._onNumberFocus}
                    @mouseup=${this._onNumberMouseUp}
                    @blur=${() => { this._focused = false; }}
                    @input=${this._onNumberInput}
                    @change=${this._onNumber}
                />
                ${this._renderUnitSelect(src, display)}
            </div>
        `;

        const dec = html`
            <button class="step-btn" title=${msg('Decrement')} @click=${this._decrement}>
                <wa-icon library="lucide" name="chevron-left"></wa-icon>
            </button>`;
        const inc = html`
            <button class="step-btn" title=${msg('Increment')} @click=${this._increment}>
                <wa-icon library="lucide" name="chevron-right"></wa-icon>
            </button>`;
        const frac = fracHint
            ? html`<span class="frac-hint" title=${msg('Fractional inches')}>${fracHint}</span>`
            : '';

        // Presentation: label + value box share the top line, the slider gets the
        // full menu width underneath, flanked by the step arrows.
        if (this.mode === 'presentation')
        {
            return html`
                <div class="wrap pres"
                    @mousedown=${(e: MouseEvent) => e.stopPropagation()}
                    @dragstart=${(e: DragEvent) => e.stopPropagation()}
                >
                    <div class="pres-top">
                        <span class="pres-label">${this.t(paramLabelKey(this.param?.name ?? ''), this.param?.label || this.param?.name || '')}</span>
                        <param-help .text=${this.t(paramDescriptionKey(this.param?.name ?? ''), this.param?.description ?? '')}></param-help>
                        <span class="pres-spacer"></span>
                        ${frac}
                        ${numUnit}
                    </div>
                    <div class="pres-bottom">
                        ${dec}
                        ${slider}
                        ${inc}
                    </div>
                </div>
            `;
        }

        return html`
            <div class="wrap"
                @mousedown=${(e: MouseEvent) => e.stopPropagation()}
                @dragstart=${(e: DragEvent) => e.stopPropagation()}
            >
                ${this.bare ? '' : slider}
                ${dec}
                ${numUnit}
                ${frac}
                ${inc}
            </div>
        `;
    }

    /** The unit shown after the number.
     *
     *  Editor (authoring): a dropdown that sets the param's unit, including the
     *  '—' none sentinel.
     *  Configurator (end-user): a plain read-only label — end-users pick a unit
     *  *system* once in the header, and a per-param unit picker only adds noise. */
    private _renderUnitSelect(src: ModelUnits | null, display: ModelUnits | null)
    {
        const system = this._displaySystem();

        if (this.context !== 'editor')
        {
            // Unitless param → no label at all (the box then spans the full width).
            if (!src || !display) return '';
            return html`<span class="unit-label">${display}</span>`;
        }

        return html`
            <select class="unit" @change=${this._onUnit} title="Parameter unit">
                <option value=${NONE_UNIT} ?selected=${!src}>—</option>
                ${UNIT_SYSTEMS[system].map(u => html`
                    <option value=${u} ?selected=${u === display}>${u}</option>
                `)}
            </select>
        `;
    }

    // ── 2. State & Properties ──

    // hasChanged: always true so Lit re-renders this component whenever the
    // parent (param-menu SignalWatcher) passes the same ScriptParam object
    // after an external value change (e.g. handle drag), which mutates
    // _value in-place without changing the object reference.
    @property({ attribute: false, hasChanged: () => true }) param!: ScriptParam;

    /** 'editor' = authoring (display in the script's system, dropdown sets the
     *  param unit). 'configurator' = end-user (display in the local configurator
     *  system, dropdown overrides the display unit only). */
    @property({ type: String }) context: 'editor' | 'configurator' = 'editor';

    /** UI density — see ParamUIMode. */
    @property({ type: String, reflect: true }) mode: ParamUIMode = 'compact';

    /** No slider, and no clamping to bounds. For a value whose schema has no
     *  meaningful range — notably an object property declared as a bare
     *  'number', which is deliberately left unbounded (PARAM_TYPE_SCHEMAS.number
     *  would impose maximum:100). Without this the paramMax() fallback of 100
     *  would silently clamp what the user types. */
    @property({ type: Boolean, reflect: true }) bare = false;

    /** Externally-owned value. The configurator keeps end-user values in its own
     *  signal (never on the shared ScriptParam), so it hands the current value in
     *  here; without it a preset could change the value with no visible effect.
     *  `undefined` → fall back to the param's own value. */
    @property({ attribute: false }) value: number | undefined = undefined;

    /** Translates the label row in presentation mode, which this control draws itself
     *  (param-item stands back for it). The authoring row always shows the source. */
    @property({ attribute: false }) t: TranslatorFn = (_key, fallback) => fallback;

    @state() private _value = 0;
    @state() private _focused = false;

    // The number field's text while it has focus: what the user typed, not yet
    // clamped. Clamping per keystroke turns "4" into the minimum, and the next
    // keystroke appends to that — the value jumps to the maximum.
    private _draft = '';
    // Swallow the mouseup of the click that focused the field, which would
    // otherwise collapse the select-all into a caret.
    private _selectOnMouseUp = false;

    // Tracks the user's Metric/Imperial switch so flipping it can snap the value; '' is no pick.
    private _lastUnitChoice: string | null = null;

    // ── 3. Lifecycle ──

    override connectedCallback()
    {
        super.connectedCallback();
        this._syncValue();
    }

    override updated(changed: Map<string, unknown>)
    {
        // 1. Sync the displayed value from the param state, but only when the
        // external value actually differs — prevents resetting a slider that
        // the user is actively dragging (mid-drag _value ≠ committed param value).
        if (changed.has('param') || changed.has('value'))
        {
            const external = this._externalValue();
            if (external !== undefined && Number(external) !== this._value)
            {
                this._syncValue();
            }
        }

        // 2. On a Metric/Imperial switch, snap the stored value to a nice number
        // in the new system (25mm ⇄ 1") so the user always sees clean values. Only on
        // the user's switch: a run reporting the model's units() also moves the display
        // system, and that must not rewrite the values the script was opened with.
        const choice = this._unitChoice();
        if (this._lastUnitChoice !== null && choice !== this._lastUnitChoice)
        {
            this._snapToSystem(this._displaySystem());
        }
        this._lastUnitChoice = choice;
    }

    // ── 4. Behaviour ──

    /** The system used for *display*: the script's system in the editor, the
     *  end-user's local system in the configurator. */
    private _displaySystem(): UnitSystem
    {
        return this.context === 'configurator' ? configuratorUnitSystem.get() : scriptUnitSystem.get();
    }

    /** The user's own pick behind _displaySystem(), '' when it follows the model. */
    private _unitChoice(): string
    {
        return (this.context === 'configurator' ? configuratorUnitSystemPick.get() : scriptUnitSystemOverride.get()) ?? '';
    }

    /** The unit the stored value/bounds are expressed in (the conversion anchor).
     *  null when the param is unitless: unset, the '—' sentinel, or not a known unit. */
    private _sourceUnit(): ModelUnits | null
    {
        const u = this.param?.units as string | undefined;
        if (u && u in MM_PER_UNIT) return u as ModelUnits;
        return null;
    }

    /** The unit to display in: the source unit when already in the display
     *  system, else an auto-picked best unit for that system. */
    private _displayUnit(src: ModelUnits): ModelUnits
    {
        const system = this._displaySystem();
        if (systemOfUnit(src) === system) return src;
        return pickBestUnit(toMM(paramMax(this.param), src), system);
    }

    /** The value owned outside this component: the caller's `value` when given
     *  (configurator), otherwise the param's own runtime/default value. */
    private _externalValue(): any
    {
        if (this.value !== undefined && this.value !== null) return this.value;
        return this.param ? paramValue(this.param) : undefined;
    }

    private _syncValue()
    {
        const v = this._externalValue();
        this._value = (v !== undefined && v !== null) ? Number(v) : (this.param ? paramMin(this.param) : 0);
    }

    /** Snap the stored value to a nice number in `system` (nearest 1/16" for
     *  imperial, nearest mm for metric), clamped to bounds, and commit if it
     *  changed. Length params only. */
    private _snapToSystem(system: UnitSystem)
    {
        const src = this._sourceUnit();
        if (!src) return; // unitless — nothing to snap

        const snappedMm = snapMMToSystem(toMM(this._value, src), system);
        const snapped = Math.max(paramMin(this.param),
            Math.min(paramMax(this.param), fromMM(snappedMm, src)));

        if (snapped !== this._value)
        {
            this._value = snapped;
            this._dispatchValue(snapped);
        }
    }

    /** Convert a display-unit input back into the source unit (identity when the
     *  param is unitless), then clamp + snap to the param's authored bounds/step. */
    private _commitFromDisplay(displayVal: number)
    {
        const src = this._sourceUnit();
        const srcVal = src ? convert(displayVal, this._displayUnit(src), src) : displayVal;

        // Unbounded param: the min/max/step fallbacks are meaningless here, and
        // clamping to them would destroy the value the user typed.
        if (this.bare)
        {
            this._value = srcVal;
            this._dispatchValue(srcVal);
            return;
        }

        const min  = paramMin(this.param);
        const max  = paramMax(this.param);
        const step = paramStep(this.param);
        const clamped = Math.max(min, Math.min(max, srcVal));
        const snapped = Math.round((clamped - min) / step) * step + min;
        this._value = snapped;
        this._dispatchValue(snapped);
    }

    private _onSlider(e: InputEvent)
    {
        this._commitFromDisplay(Number((e.target as HTMLInputElement).value));
    }

    /** Select the whole value on focus, so typing replaces it. */
    private _onNumberFocus(e: FocusEvent)
    {
        const input = e.target as HTMLInputElement;
        this._draft = input.value;
        this._focused = true;
        this._selectOnMouseUp = true;
        input.select();
    }

    private _onNumberMouseUp(e: MouseEvent)
    {
        if (!this._selectOnMouseUp) return;
        this._selectOnMouseUp = false;
        e.preventDefault();
    }

    /** Commit (Enter or blur): clamp + snap what was typed. */
    private _onNumber(e: Event)
    {
        const input = e.target as HTMLInputElement;
        this._commitFromDisplay(input.value === '' ? this._value : Number(input.value));
        // reflect the snapped value back into the display unit (per-unit decimals)
        const src = this._sourceUnit();
        const disp = src ? this._displayUnit(src) : null;
        input.value = this._displayFixed(src && disp ? convert(this._value, src, disp) : this._value, disp);
        this._draft = input.value;
    }

    /** Live edit: keep the typed text as-is and update the model only once it is
     *  a value inside the bounds — a partly typed number ("4" on the way to 450)
     *  is left alone until it is complete or committed. */
    private _onNumberInput(e: InputEvent)
    {
        const input = e.target as HTMLInputElement;
        this._draft = input.value;
        if (input.value === '') return;
        const parsed = Number(input.value);
        if (!Number.isFinite(parsed)) return;

        const src = this._sourceUnit();
        const srcVal = src ? convert(parsed, this._displayUnit(src), src) : parsed;
        const inBounds = srcVal >= paramMin(this.param) && srcVal <= paramMax(this.param);
        if (!this.bare && !inBounds) return;

        this._value = srcVal;
        this._dispatchValue(srcVal);
    }

    /** Editor only (the configurator renders a read-only unit label): author the
     *  param's unit — a real ModelUnits, or the '—' sentinel for explicitly
     *  unitless. The value stays the same number in the new unit. */
    private _onUnit(e: Event)
    {
        this.dispatchEvent(new CustomEvent('param-value-change', {
            detail:   { name: this.param.name, units: (e.target as HTMLSelectElement).value },
            bubbles:  true,
            composed: true,
        }));
    }

    private _decrement()
    {
        const step = paramStep(this.param);
        const min  = paramMin(this.param);
        this._value = this.bare ? this._value - step : Math.max(min, this._value - step);
        this._dispatchValue(this._value);
    }

    private _increment()
    {
        const step = paramStep(this.param);
        const max  = paramMax(this.param);
        this._value = this.bare ? this._value + step : Math.min(max, this._value + step);
        this._dispatchValue(this._value);
    }

    private _dispatchValue(value: number)
    {
        // Always dispatch in the source (canonical) unit — geometry never changes.
        this.dispatchEvent(new CustomEvent('param-value-change', {
            detail:   { name: this.param.name, value },
            bubbles:  true,
            composed: true,
        }));
    }

    /** Format the number input with as many decimals as the param's step needs
     *  (step 1 → "120", 0.1 → "120.5", 0.25 → "120.25"), so the value shown can
     *  actually be reached with the arrows/slider.
     *
     *  When the value is displayed in another unit than it is stored in the step
     *  no longer lands on a clean grid (1mm ≈ 0.03937"), so the per-unit default
     *  (mm → integer, others → 2 decimals) takes over. */
    private _displayFixed(v: number, unit: ModelUnits | null): string
    {
        return (Number.isFinite(v) ? v : 0).toFixed(this._decimals(unit));
    }

    /** Decimals for the number field — see _displayFixed. */
    private _decimals(unit: ModelUnits | null): number
    {
        const src = this._sourceUnit();
        const converted = !!src && !!unit && src !== unit;
        const fromStep = converted ? null : stepDecimals(paramStep(this.param));
        return fromStep ?? paramDisplayDecimals(unit);
    }

    // ── 5. Styles ──

    static override styles = css`
        :host { display: block; width: 100%; }

        .wrap
        {
            display:     flex;
            align-items: center;
            gap:         4px;
            width:       100%;
        }

        .slider
        {
            flex:      1 1 0;
            min-width: 0;
            cursor:    pointer;
            /* Tints the native range track/thumb so it follows the theme
               (avoids a glaring white track in dark mode), or the accent colour of
               the site around an embedded configurator (styles/brand-colors). */
            accent-color: var(--configurator-accent, var(--color-primary));
        }

        /* ── step arrows ── */
        .step-btn
        {
            flex-shrink:     0;
            display:         inline-flex;
            align-items:     center;
            justify-content: center;
            width:           18px;
            height:          22px;
            padding:         0;
            border:          none;
            background:      transparent;
            cursor:          pointer;
            color:           var(--color-text-muted);
            font-size:       10px;
        }

        .step-btn:hover { color: var(--color-primary); }

        /* ── combined number + unit box ── */
        .num-unit
        {
            display:       flex;
            align-items:   stretch;
            border:        1px solid var(--color-divider);
            border-radius: var(--radius-md, 6px);
            overflow:      hidden;
            flex-shrink:   0;
            width:         110px;
        }

        .num-unit:focus-within { border-color: var(--color-primary); }

        .num
        {
            flex:        1 1 0;
            min-width:   0;
            width:       50px;
            font-family: var(--font-sans);
            font-size:   var(--input-font-size);
            color:       var(--color-text);
            background:  var(--color-bg-elevated);
            border:      none;
            border-right: 1px solid var(--color-divider);
            padding:     1px 4px;
            text-align:  right;
            font-weight: 600;
        }

        .num:focus { outline: none; }

        /* hide native spin buttons */
        .num::-webkit-outer-spin-button,
        .num::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        .num[type=number]               { -moz-appearance: textfield; }

        .unit
        {
            flex-shrink: 0;
            width:       58px;
            font-family: var(--font-sans);
            font-size:   var(--text-xs);
            color:       var(--color-text-gray, #666);
            /* Recessed against the white value cell, so the pair reads as
               "number + its unit" rather than two equal fields. */
            background:  var(--color-surface-subtle, #f5f5f5);
            border:      none;
            padding:     1px 6px;
            cursor:      pointer;
        }

        .unit:focus { outline: none; }

        /* Read-only unit label (configurator) — same footprint as .unit so the
           number box keeps its width whichever variant is rendered. */
        .unit-label
        {
            flex-shrink:  0;
            display:      inline-flex;
            align-items:  center;
            width:        38px;
            font-family:  var(--font-sans);
            font-size:    var(--text-xs);
            color:        var(--color-text-gray, #666);
            background:   var(--color-surface-subtle, #f5f5f5);
            padding:      1px 6px;
            user-select:  none;
        }

        .frac-hint
        {
            /* Fixed width so the fractional-inch text (e.g. 15/16" vs 1 15/16")
               doesn't change the row layout — otherwise the increment button
               visibly "jumps" while dragging the slider. Monospace + ch keeps it
               tight yet scale-safe; overflow guards very large values. */
            flex-shrink:   0;
            box-sizing:    border-box;
            width:         9ch;
            text-align:    center;
            overflow:      hidden;
            font-family:   var(--font-mono, monospace);
            font-size:     var(--text-xs);
            color:         var(--color-text-muted, #888);
            white-space:   nowrap;
        }

        /* ── Presentation mode (configurator) ──
           Row 1: "? LABEL … [value][unit]".  Row 2: ‹ full-width slider ›. */

        .wrap.pres
        {
            display:        flex;
            flex-direction: column;
            align-items:    stretch;
            gap:            var(--space-xs);
        }

        .pres-top
        {
            display:     flex;
            align-items: center;
            gap:         var(--space-xs);
            min-height:  24px;
        }

        .pres-label
        {
            font-family:   var(--font-sans);
            font-size:     var(--text-sm);
            font-weight:   500;
            color:         var(--color-text);
            overflow:      hidden;
            text-overflow: ellipsis;
            white-space:   nowrap;
            min-width:     0;
        }

        .pres-spacer { flex: 1; min-width: var(--space-sm); }

        .pres-bottom
        {
            display:     flex;
            align-items: center;
            gap:         var(--space-xs);
            width:       100%;
        }

        .wrap.pres .slider { flex: 1 1 auto; height: 18px; }

        .wrap.pres .step-btn { width: 20px; height: 24px; font-size: 12px; }

        /* Narrower than the editor's box: no unit dropdown to make room for. */
        .wrap.pres .num-unit { width: 100px; height: 26px; }

        /* Fingers: taller slider (its whole box takes the drag), full-size step
           buttons and value box. */
        @media (pointer: coarse)
        {
            .wrap.pres .slider   { height: var(--hit-min); }
            .wrap.pres .step-btn { width: var(--hit-min); height: var(--hit-min); font-size: 14px; }
            .wrap.pres .num-unit { width: 112px; height: 36px; }
        }

        /* ── Compact configurator (a phone): one line, "LABEL ──●── [value]" ──
           The two rows dissolve into one flex line; the step arrows go (the value box
           takes exact numbers), the slider keeps its finger-high drag area. */
        @container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})
        {
            .wrap.pres
            {
                flex-direction: row;
                align-items:    center;
                gap:            var(--space-sm);
            }

            .pres-top,
            .pres-bottom
            {
                display: contents;
            }

            .wrap.pres .pres-label
            {
                flex:      0 0 30%;
                order:     0;
                /* As small as the group tabs above. */
                font-size: var(--text-xs);
            }

            .wrap.pres param-help { order: 1; }

            .wrap.pres .slider    { order: 2; flex: 1 1 auto; min-width: 0; }

            .wrap.pres .frac-hint { order: 3; }

            .wrap.pres .num-unit  { order: 4; width: 116px; height: 32px; }

            .wrap.pres .step-btn,
            .pres-spacer
            {
                display: none;
            }
        }
    `;
}

declare global
{
    interface HTMLElementTagNameMap
    {
        'param-item-number': ParamItemNumber;
    }
}
