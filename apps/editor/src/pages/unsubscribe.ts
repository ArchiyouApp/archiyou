/**
 * page-unsubscribe — where the unsubscribe link of a community mail lands:
 * `/unsubscribe?token=…` (apps/server/src/services/EmailOptouts.ts makes it).
 *
 * Says what the link stops (this design's mail, or all of it) and stops it at the press of a
 * button, without signing in. Opening the page changes nothing, so a mail scanner that follows
 * every link unsubscribes nobody; a mail app's own button posts to the API directly (RFC 8058).
 *
 * Layout and styling follow pages/verify-email.ts, the other page a mail's link opens.
 */

import { LitElement, html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { Router } from '@vaadin/router';
import { msg, str } from '@lit/localize';

import type { UnsubscribeInfo } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

import { ApiError } from '../services/api.js';
import { confirmUnsubscribe, fetchUnsubscribe } from '../services/community.js';

type Status = 'loading' | 'ask' | 'done' | 'invalid' | 'error';

@customElement('page-unsubscribe')
export class PageUnsubscribe extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <div class="card">
        <div class="logo"><img src="/img/archiyou_logo_header.png" alt="Archiyou" /></div>
        ${this._renderBody()}
      </div>
    `;
  }

  private _renderBody()
  {
    switch (this._status)
    {
      case 'loading':
        return html`<wa-icon class="big-icon spin" library="lucide" name="loader-circle"></wa-icon>`;

      case 'ask':
        return html`
          <wa-icon class="big-icon" library="lucide" name="mail-x"></wa-icon>
          <h1>${msg('Stop these emails?')}</h1>
          <p>${this._what()}</p>
          <wa-button variant="brand" size="large" class="submit" ?loading=${this._busy} @click=${this._confirm}>
            ${msg('Unsubscribe')}
          </wa-button>
        `;

      case 'done':
        return html`
          <wa-icon class="big-icon ok" library="lucide" name="circle-check"></wa-icon>
          <h1>${msg('Unsubscribed')}</h1>
          <p>${msg('You will not get these emails any more.')}</p>
          <wa-button variant="neutral" class="submit" @click=${() => Router.go('/community')}>
            ${msg('Back to Archiyou')}
          </wa-button>
        `;

      case 'invalid':
      case 'error':
        return html`
          <wa-icon class="big-icon warn" library="lucide" name="triangle-alert"></wa-icon>
          <h1>${this._status === 'invalid' ? msg('This link is not valid') : msg('Something went wrong')}</h1>
          <p>${this._status === 'invalid'
            ? msg('Open the link from the email again, or write to info@archiyou.com and we will take you off the list.')
            : this._error}</p>
          <wa-button variant="neutral" class="submit" @click=${() => Router.go('/community')}>
            ${msg('Back to Archiyou')}
          </wa-button>
        `;
    }
  }

  // ── 2. State ──
  @state() private _status: Status = 'loading';
  @state() private _info: UnsubscribeInfo | null = null;
  @state() private _busy = false;
  @state() private _error = '';

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    void this._load();
  }

  // ── 4. Behaviour ──
  private get _token(): string
  {
    return new URLSearchParams(window.location.search).get('token') ?? '';
  }

  private _what(): string
  {
    const info = this._info;
    if (!info) return '';
    return info.scope === 'design' && info.design
      ? msg(str`${info.recipient} will no longer get email about builds and questions on ${info.design.title}.`)
      : msg(str`${info.recipient} will no longer get any email about builds and questions on open designs.`);
  }

  private _fail(err: unknown)
  {
    if (err instanceof ApiError && err.status === 404)
    {
      this._status = 'invalid';
      return;
    }
    this._error = (err as Error)?.message || msg('Please try again later.');
    this._status = 'error';
  }

  private async _load()
  {
    if (!this._token)
    {
      this._status = 'invalid';
      return;
    }
    try
    {
      this._info = await fetchUnsubscribe(this._token);
      this._status = this._info.done ? 'done' : 'ask';
    }
    catch (err)
    {
      this._fail(err);
    }
  }

  private async _confirm()
  {
    this._busy = true;
    try
    {
      this._info = await confirmUnsubscribe(this._token);
      this._status = 'done';
    }
    catch (err)
    {
      this._fail(err);
    }
    finally
    {
      this._busy = false;
    }
  }

  // ── 5. Styles ── (shared look with verify-email.ts)
  static override styles = css`
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: var(--space-lg);
      box-sizing: border-box;
      background: var(--color-gray);
    }
    .card {
      background: var(--color-bg-elevated);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      padding: var(--space2xl);
      text-align: center;
      max-width: 420px;
      width: 100%;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
    }
    .logo {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: #ffffff;
      border-radius: var(--radius-lg);
      padding: 10px 18px;
      margin-bottom: var(--space-lg);
    }
    .logo img { height: 40px; display: block; }
    .big-icon { display: block; margin: 0 auto; font-size: 2.5rem; color: var(--color-text-muted); }
    .big-icon.ok { color: var(--color-success); }
    .big-icon.warn { color: var(--color-warning); }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    h1 {
      font-family: var(--font-display);
      font-size: var(--text2xl);
      color: var(--color-text);
      margin: var(--space-sm) 0 var(--space-xs);
    }
    p {
      color: var(--color-text-muted);
      font-size: var(--text-sm);
      margin: 0 0 var(--space-xl);
    }
    .submit { width: 100%; }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-unsubscribe': PageUnsubscribe;
  }
}
