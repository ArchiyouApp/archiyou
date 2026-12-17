/**
 * apps/mcp-app/app-bar.ts — the bar under the model in a conversation (apps/mcp-app/main.ts).
 *
 * It says how the last run went, gives the user the way out to Archiyou (open the script there,
 * save a script the assistant wrote), and passes what happened on to the assistant: every run
 * goes into the model's context (updateModelContext), and a failure can be sent as a message
 * asking it to fix the script, which the host shows the user before it acts.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';
import type { App } from '@modelcontextprotocol/ext-apps/app-with-deps';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

import type { RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import { executionResult, executing } from '../../state/core';

import { parseViews, renderViewSheet } from './views.js';

/** What `show_model` hands the page (apps/server/src/mcp/app/viewer.ts). */
export interface ShownModel
{
  /** The script as ScriptData: code, params, and for a stored one its author, name and version. */
  script: Record<string, unknown> & { name?: string; code?: string };
  /** Param values to open on, by param name. */
  values?: Record<string, unknown>;
  /** Where it is in Archiyou; null for code the assistant has not saved. */
  editorUrl: string | null;
  /** How the assistant refers to it: "alice/house:0.2", or the name it gave unsaved code. */
  label: string;
  /** Whether the user may save it from here (code of the assistant's, and a connection that may write). */
  canSave: boolean;
  /** What this showing is called on the server: the views of its runs are kept under it. */
  shownId?: string;
  /** The views to draw for the assistant, as the command line takes them ('iso,front', 'around'). */
  views?: string;
  /** The user's own scripts it uses as components, for $component('./name'). */
  componentScripts?: Array<Record<string, unknown>>;
}

/** The first error of a run, as the assistant should read it: the line, and what went wrong. */
function firstError(result: RunnerScriptExecutionResult): { line?: number; message: string } | null
{
  const error = result.errors?.[0];
  if (error) return { line: error.lineStart, message: error.message ?? 'The script failed' };
  const message = result.messages?.find((m) => m.type === 'error')?.message;
  return result.status === 'error' ? { message: message ?? 'The script failed' } : null;
}

/** For the bar: the Runner's error report is a block with the code around the line, which the
 *  assistant reads whole; the user sees what went wrong in one line. */
const oneLine = (message: string): string =>
  (message.match(/- error: '(.*)'/)?.[1] ?? message).replace(/\s+/g, ' ').trim();

@localized()
@customElement('mcp-app-bar')
export class McpAppBar extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    if (!this.model) return nothing;
    const result = executionResult.get();
    const running = executing.get();
    const error = result ? firstError(result) : null;

    return html`
      <div class="status ${error ? 'failed' : ''}">
        ${running ? msg('Running…')
          : error ? (error.line ? msg(str`Line ${error.line}: ${oneLine(error.message)}`) : oneLine(error.message))
          : result ? msg(str`Made in ${Math.round(result.duration)} ms, in your browser`) : ''}
      </div>
      <div class="actions">
        ${error ? html`<wa-button size="small" variant="brand" @click=${() => this._askFix(error)} ?disabled=${this._asked}>
          ${this._asked ? msg('Sent to the assistant') : msg('Ask the assistant to fix this')}</wa-button>` : nothing}
        ${this.model.canSave ? html`<wa-button size="small" appearance="outlined" @click=${this._save} ?disabled=${this._saved !== null}>
          ${this._saved ? msg('Saved') : msg('Save to my Archiyou')}</wa-button>` : nothing}
        ${(this._saved ?? this.model.editorUrl) ? html`<wa-button size="small" appearance="plain" @click=${this._open}>
          <wa-icon slot="end" library="lucide" name="external-link"></wa-icon>${msg('Open in Archiyou')}</wa-button>` : nothing}
      </div>
    `;
  }

  // ── 2. Logic ──
  @property({ attribute: false }) app: App | null = null;
  @property({ attribute: false }) model: ShownModel | null = null;
  /** The link of the script once saved from here. */
  @state() private _saved: string | null = null;
  @state() private _asked = false;

  // ── 3. Lifecycle ──
  /** After every render, which every new run causes (SignalWatcher): tell the model about it. */
  override updated(): void
  {
    this._report(executionResult.get());
  }

  // ── 4. Behaviour ──
  /** The last result told to the model, so each run is told once. */
  private _reported: RunnerScriptExecutionResult | null = null;

  /** Tell the model how the run went: it reads this with the user's next message. */
  private _report(result: RunnerScriptExecutionResult | null): void
  {
    if (!result || result === this._reported || !this.app || !this.model) return;
    this._reported = result;
    const error = firstError(result);
    const values = Object.entries(result.request?.params ?? {})
      .map(([name, value]) => `${name}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`).join(', ');
    const text = error
      ? `Archiyou shows ${this.model.label}: the run FAILED${error.line ? ` at line ${error.line}` : ''}: ${error.message}${values ? ` (values: ${values})` : ''}`
      : `Archiyou shows ${this.model.label}: it ran without errors in ${Math.round(result.duration)} ms in the user's browser${values ? `, with ${values}` : ''}.`;
    void this.app.updateModelContext({ content: [{ type: 'text', text }] }).catch(() => { /* a host without it */ });
    void this._sendViews(result, text);
  }

  /** The views of this run, with what the run said, for look_at_model. A newer run replaces
   *  them on the server; drawing takes a moment, so a run superseded meanwhile sends nothing. */
  private async _sendViews(result: RunnerScriptExecutionResult, summary: string): Promise<void>
  {
    const shownId = this.model?.shownId;
    if (!this.app || !shownId) return;
    try
    {
      const failed = firstError(result) !== null;
      const views = parseViews(this.model?.views);
      const image = failed ? null : await renderViewSheet(result, views);
      if (result !== this._reported || shownId !== this.model?.shownId) return;
      await this.app.callServerTool({
        name: 'report_views',
        arguments: { shownId, summary, values: result.request?.params ?? {}, ...(image ? { image, views: views.map((v) => v.label) } : {}) },
      });
    }
    catch (err)
    {
      console.warn('mcp-app: the views did not reach the server:', err);
    }
  }

  private async _askFix(error: { line?: number; message: string }): Promise<void>
  {
    if (!this.app || !this.model) return;
    this._asked = true;
    const where = error.line ? ` at line ${error.line}` : '';
    await this.app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: `The Archiyou script ${this.model.label} fails${where}: ${error.message}. Please fix it and show it again.` }],
    }).catch(() => { this._asked = false; });
  }

  private async _save(): Promise<void>
  {
    if (!this.app || !this.model?.script.code) return;
    const name = String(this.model.script.name ?? 'model');
    const result = await this.app.callServerTool({ name: 'save_script', arguments: { name, code: this.model.script.code, mode: 'create' } });
    const text = result.content?.map((c) => ('text' in c ? c.text : '')).join('\n') ?? '';
    if (result.isError)
    {
      this.dispatchEvent(new CustomEvent('mcp-app-message', { detail: text, bubbles: true, composed: true }));
      return;
    }
    this._saved = text.match(/https?:\/\/\S+\/editor\/\S+/)?.[0] ?? this.model.editorUrl ?? '';
  }

  private _open = (): void =>
  {
    const url = this._saved || this.model?.editorUrl;
    if (url && this.app) void this.app.openLink({ url });
  };

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--wa-space-xs, 0.5rem);
      padding: var(--wa-space-xs, 0.5rem) 0;
      font: inherit;
    }
    .status
    {
      flex: 1 1 12rem;
      color: var(--wa-color-text-quiet, #666);
      font-size: 0.875rem;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .status.failed
    {
      color: var(--wa-color-danger-on-quiet, #c62828);
    }
    .actions
    {
      display: flex;
      flex-wrap: wrap;
      gap: var(--wa-space-2xs, 0.25rem);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'mcp-app-bar': McpAppBar;
  }
}
