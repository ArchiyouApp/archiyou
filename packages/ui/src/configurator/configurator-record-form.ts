/**
 * <configurator-record-form> — "Publish" on a configurator: a `record` fulfillment
 * (core's ScriptPublishedFulfillmentSchema).
 *
 * The signed-in visitor publishes the design on screen (its param values and the tables the
 * script makes of them) as a record in the author's dataset, and chooses who may read it.
 * One record per visitor and key: publishing again replaces what readers see. What the
 * visitor published before for the key on screen can be loaded back into the params, or
 * withdrawn. Lives in the metric bar's popover, like the order form.
 * Configurator chrome is plain English, as elsewhere in the configurator.
 *
 * In the editor's preview nothing is sent: publishing works once the script is published.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import type { RecordData, RecordVisibilityName } from '@archiyou/types';
import type { ScriptPublishedFulfillmentData } from '@archiyou/core/src/ScriptSchema';

import { editorScript, userState } from '@archiyou/editor/src/state/workspace';
import { accessOf, isRecord, recordVisibilities } from '@archiyou/editor/src/services/fulfillment';
import { loadRecord, myRecords, publishRecord, recordForCurrentKey, withdrawRecord } from '@archiyou/editor/src/services/records';

@customElement('configurator-record-form')
export class ConfiguratorRecordForm extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const author = editorScript.get()?.author ?? 'the maker';
    const forms = this.forms();
    const chosen = forms.find(f => f.name === this._form) ?? forms[0];
    if (!chosen) return nothing;

    const signedOut = userState.get().anonymous;
    const visibilities = recordVisibilities(chosen);
    const visibility = visibilities.includes(this._visibility) ? this._visibility : this._defaultVisibility(chosen);
    const mine = recordForCurrentKey(chosen, this._records);

    return html`
      <form @submit=${this._submit}>
        <div class="header">${chosen.name}</div>
        ${chosen.description ? html`<p class="about">${chosen.description}</p>` : nothing}

        ${forms.length > 1
          ? html`
            <fieldset class="choices">
              <legend>What to publish</legend>
              ${forms.map(f => html`
                <label class=${f.name === chosen.name ? 'choice selected' : 'choice'}>
                  <input type="radio" name="form" .checked=${f.name === chosen.name}
                    @change=${() => { this._form = f.name; this._published = null; this._load(); }}>
                  <span>${f.name}</span>
                </label>`)}
            </fieldset>`
          : nothing}

        ${signedOut
          ? html`
            <p class="note">Publishing needs an Archiyou account, so what you publish stays yours.</p>
            <button class="send" type="button" @click=${this._signIn}>Sign in to publish</button>`
          : html`
            ${mine
              ? html`
                <div class="mine">
                  <span>You published this on ${this._date(mine.created)} (${this._visibilityLabel(mine.visibility, author)}).</span>
                  <span class="mine-actions">
                    <button class="link" type="button" @click=${() => loadRecord(mine)}>Load my published values</button>
                    <button class="link danger" type="button" ?disabled=${this._sending} @click=${() => this._withdraw(mine)}>Withdraw</button>
                  </span>
                </div>`
              : nothing}

            <fieldset class="choices">
              <legend>Who can read it</legend>
              ${visibilities.map(v => html`
                <label class=${v === visibility ? 'choice selected' : 'choice'}>
                  <input type="radio" name="visibility" .checked=${v === visibility}
                    @change=${() => { this._visibility = v; }}>
                  <span>${this._visibilityLabel(v, author)}</span>
                </label>`)}
            </fieldset>

            ${accessOf(chosen) === 'code'
              ? html`
                <label class="field">
                  <span>Access code <span class="required">*</span></span>
                  <input type="text" autocomplete="off" required maxlength="200" .value=${this._code}
                    @input=${(e: Event) => { this._code = (e.target as HTMLInputElement).value; this._error = ''; }}>
                </label>`
              : nothing}

            ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : nothing}
            ${this._published
              ? html`<p class="done"><wa-icon library="lucide" name="circle-check"></wa-icon> Published (revision ${this._published.rev}).</p>`
              : nothing}
            ${this.preview ? html`<p class="note">Preview: publishing works once this configurator is published.</p>` : nothing}

            <button class="send" type="submit" ?disabled=${this._sending || this.preview}>
              ${this._sending ? 'Publishing…' : mine ? 'Publish again' : 'Publish'}
            </button>
            <p class="privacy">The values you set here and the tables made of them are saved under your account.</p>`}
      </form>
    `;
  }

  // ── 2. Properties, State ──
  /** In the editor's configurator preview: show the form, send nothing. */
  @property({ type: Boolean }) preview = false;

  @state() private _form = '';
  @state() private _visibility: RecordVisibilityName = 'keeper';
  @state() private _code = '';
  @state() private _records: RecordData[] = [];
  @state() private _published: RecordData | null = null;
  @state() private _sending = false;
  @state() private _error = '';

  /** The account the visitor's records were last asked for (null: not asked yet). */
  private _loadedFor: string | null = null;

  // ── 3. Lifecycle ──
  /** A signed-in visitor's own records are asked once, and again after signing in. */
  override willUpdate()
  {
    const user = userState.get();
    const who = user.anonymous ? '' : String(user.id ?? '');
    if (who === this._loadedFor) return;
    this._loadedFor = who;
    if (who) void this._load();
    else this._records = [];
  }

  // ── 4. Behaviour & Methods ──
  /** The record fulfillments of this configurator. */
  forms(): ScriptPublishedFulfillmentData[]
  {
    return (editorScript.get()?.published?.fulfillments ?? []).filter(isRecord);
  }

  /** Clear the last result, so the popover reopens clean. */
  reset()
  {
    this._published = null;
    this._error = '';
  }

  /** What the author asked for first: the widest visibility on offer short of private. */
  private _defaultVisibility(fulfillment: ScriptPublishedFulfillmentData): RecordVisibilityName
  {
    const offered = recordVisibilities(fulfillment);
    return offered.find(v => v !== 'private') ?? 'private';
  }

  private _visibilityLabel(visibility: RecordVisibilityName, author: string): string
  {
    return ({
      private: 'Only me',
      keeper: `Me and ${author}`,
      public: 'Everyone',
    })[visibility];
  }

  private _date(iso: string): string
  {
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  private _chosen(): ScriptPublishedFulfillmentData | undefined
  {
    const forms = this.forms();
    return forms.find(f => f.name === this._form) ?? forms[0];
  }

  private async _load()
  {
    const chosen = this._chosen();
    if (!chosen || this.preview || userState.get().anonymous) return;
    try
    {
      this._records = await myRecords(chosen);
    }
    catch
    {
      // Not knowing what was published before only hides "Load my published values"
      this._records = [];
    }
  }

  /** Sign in and come back here; from another site's page in a new tab, where the
   *  visitor's Archiyou session lives. */
  private _signIn()
  {
    const url = new URL(window.location.href);
    url.searchParams.delete('embed');
    const login = `/login?next=${encodeURIComponent(url.pathname + url.search)}`;
    if (window.self !== window.top) window.open(login, '_blank', 'noopener');
    else window.location.assign(login);
  }

  private async _submit(e: Event)
  {
    e.preventDefault();
    const chosen = this._chosen();
    if (!chosen || this.preview) return;
    const visibilities = recordVisibilities(chosen);
    const visibility = visibilities.includes(this._visibility) ? this._visibility : this._defaultVisibility(chosen);

    this._sending = true;
    this._error = '';
    this._published = null;
    try
    {
      this._published = await publishRecord(chosen, {
        visibility,
        code: accessOf(chosen) === 'code' ? this._code.trim() : null,
      });
      await this._load();
    }
    catch (err)
    {
      this._error = this._message(err, 'Publishing failed. Please try again.');
    }
    finally
    {
      this._sending = false;
    }
  }

  private async _withdraw(record: RecordData)
  {
    this._sending = true;
    this._error = '';
    this._published = null;
    try
    {
      await withdrawRecord(record.id);
      await this._load();
    }
    catch (err)
    {
      this._error = this._message(err, 'Withdrawing failed. Please try again.');
    }
    finally
    {
      this._sending = false;
    }
  }

  /** The server's own words when it gave any, else the error's, else `fallback`. */
  private _message(err: unknown, fallback: string): string
  {
    const body = (err as { body?: { error?: string } }).body;
    return body?.error ?? ((err instanceof Error && err.message) ? err.message : fallback);
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      width: min(22rem, 100vw - 16px);
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    form {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      padding: var(--space-md);
    }

    .header {
      font-weight: 600;
    }

    .about,
    .note,
    .privacy,
    .done {
      margin: 0;
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .privacy {
      font-size: var(--text-xs);
    }

    .done {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      color: var(--color-text);
    }

    .done wa-icon {
      color: var(--color-success);
    }

    .choices {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      margin: 0;
      padding: 0;
      border: none;
    }

    .choices legend {
      margin-bottom: var(--space-xs);
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .choice {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      padding: var(--space-xs) var(--space-sm);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      cursor: pointer;
    }

    .choice.selected {
      border-color: var(--color-primary);
      background: var(--color-primary-subtle);
    }

    .mine {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      padding: var(--space-sm);
      border-radius: var(--radius-md);
      background: var(--color-bg);
      font-size: var(--text-sm);
    }

    .mine-actions {
      display: flex;
      gap: var(--space-md);
    }

    .link {
      padding: 0;
      border: none;
      background: none;
      color: var(--color-primary);
      font: inherit;
      text-decoration: underline;
      cursor: pointer;
    }

    .link.danger {
      color: var(--color-danger);
    }

    .link:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      font-size: var(--text-sm);
    }

    .required {
      color: var(--color-danger);
    }

    .field input {
      width: 100%;
      box-sizing: border-box;
      min-height: var(--hit-min);
      padding: var(--space-xs) var(--space-sm);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
      background: var(--color-bg);
      color: var(--color-text);
      font: inherit;
      font-size: var(--input-font-size, var(--text-sm));
    }

    .field input:focus {
      outline: 2px solid var(--color-primary);
      outline-offset: -1px;
    }

    .error {
      margin: 0;
      font-size: var(--text-sm);
      color: var(--color-danger);
    }

    .send {
      min-height: var(--hit-min);
      padding: var(--space-sm) var(--space-md);
      border: none;
      border-radius: var(--radius-md);
      background: var(--color-primary);
      color: var(--color-on-primary, #fff);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }

    .send:disabled {
      opacity: 0.5;
      cursor: default;
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-record-form': ConfiguratorRecordForm;
  }
}
