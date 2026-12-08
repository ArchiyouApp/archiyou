import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import type { ParamUIMode } from './param-item.js';
import type { ScriptParam } from '@archiyou/editor/src/state/workspace';
import { paramValue } from '@archiyou/editor/src/state/workspace';
import { GeometryValue } from '@archiyou/core/src/importer/GeometryValue';
import { GEOMETRY_MAX_BYTES } from '@archiyou/core/src/execution/ScriptParam';

/** File extensions per format, for the file picker */
const EXTENSIONS: Record<string, Array<string>> = {
    svg: ['.svg'], dxf: ['.dxf'], geojson: ['.geojson', '.json'], cityjson: ['.json', '.jsonl'], stl: ['.stl'], obj: ['.obj'],
    gltf: ['.gltf'], glb: ['.glb'], '3mf': ['.3mf'], amf: ['.amf'],
};

/**
 * A 'geometry' param: pick or drop a file. The file itself becomes the value (gzip + base64,
 * see GeometryValue.encode); nothing is uploaded anywhere. The run that follows reads it and
 * reports what it made of it on the console.
 */
@localized()
@customElement('param-item-geometry')
export class ParamItemGeometry extends LitElement
{
    // ── 1. Render ──

    override render()
    {
        const has = this._valueLength() > 0;
        return html`
            <div class="wrap ${this._dragging ? 'dragging' : ''}"
                @dragenter=${this._onDragOver}
                @dragover=${this._onDragOver}
                @dragleave=${this._onDragLeave}
                @drop=${this._onDrop}
            >
                <input class="file" type="file" accept=${this._accept()} @change=${this._onPick} />
                <div class="row">
                    ${this._dragging
                        ? html`<span class="drop-hint">
                                   <wa-icon library="lucide" name="file-down"></wa-icon>
                                   ${msg('Drop to use this file')}
                               </span>`
                        : html`
                            <button class="pick-btn" title=${this._accept()} @click=${this._openPicker}>
                                <wa-icon library="lucide" name="upload"></wa-icon>
                                ${has ? msg('Replace') : msg('Choose file')}
                            </button>
                            ${has ? html`
                                <span class="name" title=${this._fileName || msg('A file')}>${this._label()}</span>
                                <button class="clear-btn" title=${msg('Remove the file')} @click=${this._clear}>
                                    <wa-icon library="lucide" name="x"></wa-icon>
                                </button>`
                            : html`<span class="hint">${msg('or drop it here')}</span>`}`}
                </div>
                ${this._error ? html`<span class="error">${this._error}</span>` : nothing}
            </div>
        `;
    }

    // ── 2. State & Properties ──

    @property({ attribute: false }) param!: ScriptParam;
    /** UI density — see ParamUIMode. */
    @property({ type: String, reflect: true }) mode: ParamUIMode = 'compact';
    /** Externally-owned value (the configurator's runtime value); `undefined` falls back to
     *  the param's own value. */
    @property({ attribute: false }) value: string | undefined = undefined;

    /** Name of the file picked in this session; a value from elsewhere (a link, a saved
     *  configuration) has none */
    @state() private _fileName = '';
    @state() private _fileBytes = 0;
    @state() private _error = '';
    @state() private _dragging = false;

    // ── 3. Lifecycle ──

    override updated(changed: Map<string, unknown>)
    {
        // a value set from elsewhere is not the file picked here
        if ((changed.has('param') || changed.has('value')) && this._valueLength() === 0)
        {
            this._fileName = '';
            this._fileBytes = 0;
        }
    }

    // ── 4. Behaviour ──

    private _current(): string
    {
        const v = (this.value !== undefined) ? this.value : (this.param ? paramValue(this.param) : '');
        return (typeof v === 'string') ? v : '';
    }

    private _valueLength(): number
    {
        return this._current().length;
    }

    private _schema(): Record<string, any>
    {
        return (this.param?.schema ?? {}) as Record<string, any>;
    }

    private _accept(): string
    {
        const formats: Array<string> = Array.isArray(this._schema().formats) ? this._schema().formats : Object.keys(EXTENSIONS);
        return [...new Set(formats.flatMap(f => EXTENSIONS[f] ?? []))].join(',');
    }

    private _label(): string
    {
        const kb = Math.ceil((this._fileBytes || this._valueLength() * 0.75) / 1000);
        return this._fileName ? `${this._fileName} · ${kb} KB` : msg(str`A file · ${kb} KB`);
    }

    private _openPicker()
    {
        this.renderRoot.querySelector<HTMLInputElement>('input.file')?.click();
    }

    private async _onPick(e: Event)
    {
        const input = e.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = ''; // picking the same file again still fires change
        if (file) await this._take(file);
    }

    /** A file dragged over the control. Kept here: the param menu around it reorders params on
     *  drag and would otherwise mark this row as a drop target for a param */
    private _onDragOver(e: DragEvent)
    {
        if (!ParamItemGeometry.isFileDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        this._dragging = true;
    }

    /** Only when the pointer leaves the control: moving onto the button or the text inside it
     *  also fires dragleave */
    private _onDragLeave(e: DragEvent)
    {
        const wrap = e.currentTarget as HTMLElement;
        if (wrap.contains(e.relatedTarget as Node | null)) return;
        this._dragging = false;
    }

    private async _onDrop(e: DragEvent)
    {
        if (!ParamItemGeometry.isFileDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        this._dragging = false;
        const file = e.dataTransfer?.files?.[0];
        if (file) await this._take(file);
    }

    /** The file becomes the value. Too large is refused here, before anything runs; what the
     *  run makes of it (format, units, limits) it says on the console */
    private async _take(file: File)
    {
        const maxBytes = Number(this._schema().maxBytes) || GEOMETRY_MAX_BYTES;
        if (file.size > maxBytes)
        {
            this._error = msg(str`${file.name} is ${Math.ceil(file.size / 1000)} KB, more than the ${Math.ceil(maxBytes / 1000)} KB allowed`);
            return;
        }

        this._error = '';
        this._fileName = file.name;
        this._fileBytes = file.size;
        this._emit(GeometryValue.encode(new Uint8Array(await file.arrayBuffer())));
    }

    /** Whether a drag carries files (not a param or a tab being reordered) */
    static isFileDrag(e: DragEvent): boolean
    {
        return Array.from(e.dataTransfer?.types ?? []).includes('Files');
    }

    private _clear()
    {
        this._fileName = '';
        this._fileBytes = 0;
        this._error = '';
        this._emit('');
    }

    private _emit(value: string)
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
            gap:            var(--space-2xs, 2px);
            width:          100%;
            box-sizing:     border-box;
            border:         1px dashed transparent;
            border-radius:  var(--radius-sm, 3px);
            transition:     background-color 0.1s, border-color 0.1s;
        }

        /* A file over the control: plainly a drop target */
        .wrap.dragging
        {
            border-color: var(--color-primary);
            background:   color-mix(in srgb, var(--color-primary) 12%, transparent);
        }

        .file { display: none; }

        .row
        {
            display:     flex;
            align-items: center;
            gap:         var(--space-xs, 4px);
            min-width:   0;
        }

        /* As small as the other controls of a param row (the list's Add button) */
        .pick-btn
        {
            display:       inline-flex;
            align-items:   center;
            gap:           4px;
            flex-shrink:   0;
            padding:       2px 8px;
            font-family:   var(--font-sans);
            font-size:     var(--text-xs);
            line-height:   1.4;
            color:         var(--color-text-muted);
            background:    transparent;
            border:        1px solid var(--color-border);
            border-radius: var(--radius-sm, 4px);
            cursor:        pointer;
        }

        .pick-btn:hover
        {
            border-color: var(--color-primary);
            color:        var(--color-text);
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

        .drop-hint
        {
            display:     inline-flex;
            align-items: center;
            gap:         4px;
            padding:     2px 8px;
            font-size:   var(--text-xs);
            line-height: 1.4;
            color:       var(--color-primary);
        }

        /* Presentation mode (configurator): a little roomier for end users */
        :host([mode="presentation"]) .pick-btn { padding: 4px 10px; }

        .name, .hint
        {
            flex:          1;
            min-width:     0;
            overflow:      hidden;
            text-overflow: ellipsis;
            white-space:   nowrap;
            font-size:     var(--text-xs);
        }

        .name { color: var(--color-text); }
        .hint { color: var(--color-text-muted); }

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
        'param-item-geometry': ParamItemGeometry;
    }
}
