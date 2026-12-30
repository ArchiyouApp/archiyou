/**
 * <contribution-thread> — a question or remark on an open design with its replies
 * (plans/COMMUNITY.md, M4). The design's author's replies are marked as their answer.
 *
 * Anyone can reply, signed in or not; a reply by the author mails the one who asked, when they
 * left an address. Fires `contribution-changed` with { id } once a reply is in, and
 * `contribution-action` with { action, item } for "Hide" and "Report" (on the question and on
 * each reply): the page knows who may do what.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg } from '@lit/localize';

import type { CommunityContribution, CommunityDesign } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/format-date/format-date.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';

import { keepContributionToken, postContribution } from '@archiyou/editor/src/services/community';

import type { ContributionAction } from './contribution-build.js';

@customElement('contribution-thread')
export class ContributionThread extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    const item = this.item;
    if (!item) return nothing;
    const replies = item.replies ?? [];
    return html`
      <article class="thread" id=${`contribution-${item.id}`} ?data-highlight=${this.highlight}>
        ${this._renderMessage(item, false)}
        ${replies.length
          ? html`<div class="replies">${replies.map(r => this._renderMessage(r, true))}</div>`
          : nothing}
        ${this._replying ? this._renderReply() : html`
          <div class="reply-open">
            <wa-button size="small" appearance="plain" @click=${this._openReply}>
              <wa-icon slot="start" library="lucide" name="reply"></wa-icon>
              ${this.viewerIsAuthor ? msg('Answer') : msg('Reply')}
            </wa-button>
          </div>`}
      </article>
    `;
  }

  private _renderMessage(c: CommunityContribution, reply: boolean)
  {
    return html`
      <div class="message" ?data-reply=${reply} ?data-answer=${c.byAuthor}>
        <header class="head">
          <span class="who">${c.displayName ?? msg('Someone')}</span>
          ${c.byAuthor ? html`<span class="badge">${msg('Author')}</span>` : nothing}
          <span class="when">
            <wa-format-date date=${c.created} day="numeric" month="short" year="numeric"></wa-format-date>
          </span>
          <span class="action">
            ${this.canHide(c)
              ? html`
                <wa-button size="small" appearance="plain" title=${msg('Hide')} aria-label=${msg('Hide')}
                  @click=${() => this._act('hide', c)}>
                  <wa-icon library="lucide" name="eye-off"></wa-icon>
                </wa-button>`
              : html`
                <wa-button size="small" appearance="plain" ?disabled=${this.reported.has(c.id)}
                  title=${this.reported.has(c.id) ? msg('Reported') : msg('Report: this does not belong here')}
                  aria-label=${this.reported.has(c.id) ? msg('Reported') : msg('Report')}
                  @click=${() => this._act('report', c)}>
                  <wa-icon library="lucide" name=${this.reported.has(c.id) ? 'flag-off' : 'flag'}></wa-icon>
                </wa-button>`}
          </span>
        </header>
        <p class="text">${c.text}</p>
      </div>
    `;
  }

  private _renderReply()
  {
    return html`
      <form class="reply" @submit=${this._send} novalidate>
        <wa-textarea
          label=${this.viewerIsAuthor ? msg('Your answer') : msg('Your reply')}
          rows="3"
          resize="auto"
          maxlength="4000"
          required
          .value=${this._text}
          @input=${(e: Event) => { this._text = (e.target as HTMLTextAreaElement).value; }}
        ></wa-textarea>
        ${this.signedIn
          ? nothing
          : html`
            <wa-input
              label=${msg('Your name')}
              hint=${msg('Optional. Shown with your reply.')}
              autocomplete="nickname"
              maxlength="80"
              .value=${this._name}
              @input=${(e: Event) => { this._name = (e.target as HTMLInputElement).value; }}
            ></wa-input>`}
        ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : nothing}
        <div class="reply-actions">
          <wa-button size="small" appearance="plain" @click=${() => { this._replying = false; }}>${msg('Cancel')}</wa-button>
          <wa-button size="small" variant="brand" type="submit" ?loading=${this._sending}>
            <wa-icon slot="start" library="lucide" name="send"></wa-icon>${msg('Send')}
          </wa-button>
        </div>
      </form>
    `;
  }

  // ── 2. Properties & State ──
  @property({ attribute: false }) item: CommunityContribution | null = null;
  @property({ attribute: false }) design: CommunityDesign | null = null;
  /** Whether the viewer may hide this message: the page decides (author, operator, sender). */
  @property({ attribute: false }) canHide: (c: CommunityContribution) => boolean = () => false;
  /** What this browser reported already. */
  @property({ attribute: false }) reported: ReadonlySet<string> = new Set();
  /** The viewer is the design's author: a reply is their answer. */
  @property({ type: Boolean, attribute: 'viewer-is-author' }) viewerIsAuthor = false;
  @property({ type: Boolean, attribute: 'signed-in' }) signedIn = false;
  /** When the page opened (ms): sent with a reply, as the forms do. */
  @property({ type: Number, attribute: false }) startedAt = 0;
  /** The one the address points at (#contribution-<id>). */
  @property({ type: Boolean }) highlight = false;

  @state() private _replying = false;
  @state() private _text = '';
  @state() private _name = '';
  @state() private _sending = false;
  @state() private _error = '';

  // ── 4. Behaviour & Methods ──
  private async _openReply()
  {
    this._replying = true;
    this._error = '';
    await this.updateComplete;
    (this.renderRoot.querySelector('wa-textarea') as HTMLElement | null)?.focus();
  }

  private _act(action: ContributionAction, item: CommunityContribution)
  {
    this.dispatchEvent(new CustomEvent('contribution-action', { detail: { action, item }, bubbles: true, composed: true }));
  }

  private async _send(e: Event)
  {
    e.preventDefault();
    const item = this.item;
    const design = this.design;
    if (!item || !design || this._sending) return;
    if (!this._text.trim())
    {
      this._error = msg('Write your reply first.');
      return;
    }
    this._sending = true;
    this._error = '';
    try
    {
      const { id, token } = await postContribution({
        author: design.author,
        name: design.name,
        kind: 'talk',
        parentId: item.id,
        text: this._text,
        displayName: this._name.trim() || null,
        source: 'web',
        startedAt: this.startedAt,
      });
      keepContributionToken(id, token);
      this._text = '';
      this._replying = false;
      this.dispatchEvent(new CustomEvent('contribution-changed', { detail: { id }, bubbles: true, composed: true }));
    }
    catch (err)
    {
      const body = (err as { body?: { error?: string } })?.body;
      this._error = body?.error || (err as Error)?.message || msg('It could not be sent. Please try again.');
    }
    finally
    {
      this._sending = false;
    }
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    .thread {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      padding: var(--space-md) var(--space-lg);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      background: var(--color-bg-elevated);
      scroll-margin-top: var(--space-xl);
    }

    .thread[data-highlight] {
      border-color: var(--color-primary);
      box-shadow: 0 0 0 2px var(--color-primary-subtle);
    }

    .message {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
    }

    .replies {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      margin-left: var(--space-lg);
      padding-left: var(--space-md);
      border-left: 2px solid var(--color-border);
    }

    .message[data-reply][data-answer] {
      margin-left: calc(-1 * var(--space-md) - 2px);
      padding-left: var(--space-md);
      border-left: 2px solid var(--color-primary);
    }

    .head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-xs) var(--space-sm);
    }

    .who {
      font-weight: 600;
    }

    .badge {
      padding: 0 var(--space-xs);
      border-radius: var(--radius-sm);
      background: var(--color-primary-subtle);
      font-size: var(--text-xs);
      font-weight: 600;
      color: var(--color-primary);
    }

    .when {
      font-size: var(--text-xs);
      color: var(--color-text-gray);
    }

    .text {
      margin: 0;
      line-height: 1.6;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .action {
      margin-left: auto;
      color: var(--color-text-gray);
    }

    .reply-open {
      display: flex;
      margin-left: calc(-1 * var(--space-sm));
    }

    .reply {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      padding-top: var(--space-sm);
    }

    .reply-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-sm);
    }

    .error {
      margin: 0;
      font-size: var(--text-sm);
      color: var(--color-warning);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'contribution-thread': ContributionThread;
  }
}
