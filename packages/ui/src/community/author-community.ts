/**
 * <author-community> — the signed-in author's side of the community, at /browser/community
 * (plans/COMMUNITY.md, M4): per open design, the builds and talk people sent, the questions
 * they have not answered yet first. Answer, hide or show again right here.
 *
 * Also where the community mail is switched on and off: for all designs, or one by one (the
 * same settings the unsubscribe link in a mail changes).
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { msg, str } from '@lit/localize';

import type { CommunityDesign, CommunityNotificationSettings, ModeratedContribution } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/format-date/format-date.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@awesome.me/webawesome/dist/components/switch/switch.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';

import { assetUrl } from '@archiyou/editor/src/services/api';
import { currentUser } from '@archiyou/editor/src/services/auth-service';
import {
  designPath, fetchCommunityDesigns, fetchMyContributions, fetchNotificationSettings,
  postContribution, setContributionStatus, setNotification,
} from '@archiyou/editor/src/services/community';

/** Shown per design before "Show all". */
const FIRST = 5;

@customElement('author-community')
export class AuthorCommunity extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    if (!currentUser.get())
    {
      return html`<p class="empty">${msg('Sign in to see the builds and questions on your open designs.')}</p>`;
    }
    if (this._loading) return html`<div class="center"><wa-spinner></wa-spinner></div>`;

    return html`
      ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : nothing}
      ${this._renderMail()}
      ${this._designs.length === 0
        ? html`
          <p class="empty">
            ${msg('You have no open designs yet. Publish a configurator and make it public to share it with the community.')}
          </p>`
        : this._designs.map(d => this._renderDesign(d))}
    `;
  }

  private _renderMail()
  {
    const all = this._settings?.all ?? true;
    return html`
      <section class="mail">
        <wa-switch .checked=${all} ?disabled=${!this._settings} @change=${(e: Event) => this._toggleMail('all', e)}>
          ${msg('Email me about every build and question on my designs')}
        </wa-switch>
        <p class="hint">${msg('One email per build or question, with a link to stop them.')}</p>
      </section>
    `;
  }

  private _renderDesign(design: CommunityDesign)
  {
    const items = this._items.filter(c => c.author === design.author && c.name === design.name);
    const waiting = items.filter(c => c.answered === false && c.status === 'shown').length;
    const open = this._expanded.has(design.fileId);
    const shown = open ? items : items.slice(0, FIRST);
    const all = this._settings?.all ?? true;
    const muted = this._settings?.mutedDesigns.includes(design.fileId) ?? false;

    return html`
      <section class="design">
        <header class="head">
          <div class="title">
            <a href=${designPath(design)}>${design.title}</a>
            <span class="counts">
              ${design.builds === 1 ? msg('1 build') : msg(str`${design.builds} builds`)} ·
              ${design.talk === 1 ? msg('1 question') : msg(str`${design.talk} questions`)}
              ${design.rating ? html` · ★ ${design.rating.toFixed(1)}` : nothing}
              ${waiting ? html` · <span class="waiting">${msg(str`${waiting} to answer`)}</span>` : nothing}
            </span>
          </div>
          <wa-switch size="small" .checked=${!muted} ?disabled=${!all || !this._settings}
            @change=${(e: Event) => this._toggleMail(design.fileId, e)}>${msg('Email')}</wa-switch>
        </header>

        ${items.length === 0
          ? html`<p class="none">${msg('Nothing sent yet.')}</p>`
          : html`<div class="rows">${shown.map(c => this._renderRow(design, c))}</div>`}
        ${items.length > FIRST && !open
          ? html`
            <wa-button size="small" appearance="plain" @click=${() => { this._expanded = new Set([...this._expanded, design.fileId]); }}>
              ${msg(str`Show all ${items.length}`)}
            </wa-button>`
          : nothing}
      </section>
    `;
  }

  private _renderRow(design: CommunityDesign, c: ModeratedContribution)
  {
    const hidden = c.status === 'hidden';
    const answering = this._answering === c.id;
    return html`
      <div class="row" ?data-hidden=${hidden} ?data-waiting=${c.answered === false && !hidden}>
        <div class="body">
          <span class="kind">
            ${this._kindLabel(c)}
            ${c.rating ? html` · ${'★'.repeat(c.rating)}` : nothing}
            ${c.answered === false && !hidden ? html` · <span class="waiting">${msg('not answered')}</span>` : nothing}
            ${hidden ? html` · ${this._hiddenLabel(c)}` : nothing}
            ${c.reports ? html` · ${msg(str`reported ${c.reports} times`)}` : nothing}
          </span>
          ${c.text ? html`<p class="text">${c.text}</p>` : nothing}
          ${c.photos.length
            ? html`<div class="photos">${c.photos.map(p => html`<img src=${assetUrl(p.url) ?? ''} alt="" loading="lazy" />`)}</div>`
            : nothing}
          <span class="meta">
            ${c.displayName ?? msg('Someone')} ·
            <wa-format-date date=${c.created} day="numeric" month="short" year="numeric"></wa-format-date> ·
            <a href=${`${designPath(design)}#contribution-${c.parentId ?? c.id}`}>${msg('On the design page')}</a>
          </span>
          ${answering ? this._renderAnswer(design, c) : nothing}
        </div>
        <div class="actions">
          ${c.answered !== null && !hidden && !answering
            ? html`
              <wa-button size="small" variant="brand" appearance=${c.answered ? 'outlined' : 'accent'} @click=${() => this._startAnswer(c)}>
                <wa-icon slot="start" library="lucide" name="reply"></wa-icon>${msg('Answer')}
              </wa-button>`
            : nothing}
          <wa-button size="small" appearance="outlined" ?loading=${this._busy === c.id} @click=${() => this._toggle(c)}>
            <wa-icon slot="start" library="lucide" name=${hidden ? 'eye' : 'eye-off'}></wa-icon>
            ${hidden ? msg('Show again') : msg('Hide')}
          </wa-button>
        </div>
      </div>
    `;
  }

  private _renderAnswer(design: CommunityDesign, c: ModeratedContribution)
  {
    return html`
      <form class="answer" @submit=${(e: Event) => this._sendAnswer(e, design, c)} novalidate>
        <wa-textarea
          label=${msg('Your answer')}
          hint=${c.wantsAnswer ? msg('They asked to hear your answer by email.') : ''}
          rows="3"
          resize="auto"
          maxlength="4000"
          .value=${this._answer}
          @input=${(e: Event) => { this._answer = (e.target as HTMLTextAreaElement).value; }}
        ></wa-textarea>
        <div class="answer-actions">
          <wa-button size="small" appearance="plain" @click=${() => { this._answering = null; }}>${msg('Cancel')}</wa-button>
          <wa-button size="small" variant="brand" type="submit" ?loading=${this._busy === c.id}>
            <wa-icon slot="start" library="lucide" name="send"></wa-icon>${msg('Send')}
          </wa-button>
        </div>
      </form>
    `;
  }

  // ── 2. State ──
  @state() private _designs: CommunityDesign[] = [];
  @state() private _items: ModeratedContribution[] = [];
  @state() private _settings: CommunityNotificationSettings | null = null;
  @state() private _loading = true;
  @state() private _error = '';
  /** The designs whose whole list is open. */
  @state() private _expanded: ReadonlySet<string> = new Set();
  /** The question being answered, and the answer so far. */
  @state() private _answering: string | null = null;
  @state() private _answer = '';
  /** The row with a change in flight. */
  @state() private _busy: string | null = null;

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    this._startedAt = Date.now();
    void this._load();
  }

  /** Signed in (again) as someone else: their lists. */
  override willUpdate()
  {
    const user = currentUser.get()?.id ?? null;
    if (user && user !== this._loadedFor && !this._loading) void this._load();
  }

  // ── 4. Behaviour & Methods ──
  /** When the section opened: an answer is sent with it, as the forms do. */
  private _startedAt = 0;
  /** Whose lists are loaded: a change of account loads again. */
  private _loadedFor: string | null = null;

  private _kindLabel(c: ModeratedContribution): string
  {
    if (c.kind === 'build') return msg('Build');
    if (c.parentId) return c.byAuthor ? msg('Your answer') : msg('Reply');
    return msg('Question or remark');
  }

  private _hiddenLabel(c: ModeratedContribution): string
  {
    if (c.hiddenBy === 'operator') return msg('hidden by the operator');
    if (c.hiddenBy === 'sender') return msg('hidden by the sender');
    return msg('hidden by you');
  }

  private async _load()
  {
    const user = currentUser.get();
    if (!user)
    {
      this._loading = false;
      return;
    }
    this._loadedFor = user.id;
    this._loading = true;
    this._error = '';
    try
    {
      const [designs, mine, settings] = await Promise.all([
        fetchCommunityDesigns({ author: user.id, sort: 'updated', limit: 100 }),
        fetchMyContributions({ limit: 200 }),
        fetchNotificationSettings(),
      ]);
      this._designs = designs.designs;
      this._items = mine.contributions;
      this._settings = settings;
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('Your community could not be loaded.');
    }
    finally
    {
      this._loading = false;
    }
  }

  private async _toggleMail(scope: string, e: Event)
  {
    const on = (e.target as HTMLInputElement).checked;
    try
    {
      this._settings = await setNotification(scope, on);
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('The setting could not be changed.');
    }
  }

  private async _toggle(c: ModeratedContribution)
  {
    this._busy = c.id;
    this._error = '';
    try
    {
      const updated = await setContributionStatus(c.id, c.status === 'hidden' ? 'shown' : 'hidden');
      this._items = this._items.map(i => (i.id === c.id ? updated : i));
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('Could not change that contribution.');
    }
    finally
    {
      this._busy = null;
    }
  }

  private async _startAnswer(c: ModeratedContribution)
  {
    this._answering = c.id;
    this._answer = '';
    await this.updateComplete;
    (this.renderRoot.querySelector('.answer wa-textarea') as HTMLElement | null)?.focus();
  }

  private async _sendAnswer(e: Event, design: CommunityDesign, c: ModeratedContribution)
  {
    e.preventDefault();
    if (!this._answer.trim() || this._busy) return;
    this._busy = c.id;
    this._error = '';
    try
    {
      await postContribution({
        author: design.author,
        name: design.name,
        kind: 'talk',
        parentId: c.id,
        text: this._answer,
        source: 'web',
        startedAt: this._startedAt,
      });
      this._answering = null;
      this._answer = '';
      const mine = await fetchMyContributions({ limit: 200 });
      this._items = mine.contributions;
    }
    catch (err)
    {
      const body = (err as { body?: { error?: string } })?.body;
      this._error = body?.error || (err as Error)?.message || msg('Your answer could not be sent.');
    }
    finally
    {
      this._busy = null;
    }
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-xl);
      box-sizing: border-box;
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    .mail .hint {
      margin: var(--space-xs) 0 0;
      font-size: var(--text-xs);
      color: var(--color-text-gray);
    }

    .design {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-sm);
    }

    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-lg);
      width: 100%;
    }

    .title {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .title a {
      font-family: var(--font-display);
      font-size: var(--text-lg);
      font-weight: 600;
      color: var(--color-text);
      text-decoration: none;
    }

    .title a:hover {
      color: var(--color-primary);
    }

    .counts {
      font-size: var(--text-sm);
      color: var(--color-text-gray);
    }

    .waiting {
      font-weight: 600;
      color: var(--color-primary);
    }

    .rows {
      display: flex;
      flex-direction: column;
      gap: 1px;
      width: 100%;
      overflow: hidden;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-border);
    }

    .row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: start;
      gap: var(--space-lg);
      padding: var(--space-md) var(--space-lg);
      background: var(--color-bg);
    }

    .row[data-waiting] {
      box-shadow: inset 3px 0 0 var(--color-primary);
    }

    .row[data-hidden] .body {
      opacity: 0.6;
    }

    .body {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      min-width: 0;
    }

    .kind {
      font-size: var(--text-xs);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--color-text-muted);
    }

    .text {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .photos {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }

    .photos img {
      width: 72px;
      height: 72px;
      object-fit: cover;
      border-radius: var(--radius-sm);
    }

    .meta {
      font-size: var(--text-sm);
      color: var(--color-text-muted);
    }

    .meta a {
      color: inherit;
    }

    .meta a:hover {
      color: var(--color-primary);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--space-xs);
    }

    .answer {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      margin-top: var(--space-sm);
    }

    .answer-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-sm);
    }

    .none,
    .empty {
      margin: 0;
      font-size: var(--text-sm);
      color: var(--color-text-gray);
    }

    .empty {
      padding: var(--space-xl) 0;
      text-align: center;
    }

    .center {
      display: flex;
      justify-content: center;
      padding: var(--space-xl);
    }

    .error {
      margin: 0;
      padding: var(--space-sm) var(--space-lg);
      border: 1px solid var(--color-warning);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      color: var(--color-warning);
    }

    @media (max-width: 700px) {
      .row {
        grid-template-columns: 1fr;
      }

      .actions {
        justify-content: flex-start;
      }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'author-community': AuthorCommunity;
  }
}
