/**
 * page-oauth-authorize — an AI client asks to act for the signed-in user.
 *
 * The client sends the browser here with an OAuth authorization request in the query
 * (apps/server/src/routes/oauth.ts). The page asks the server what it is looking at, shows
 * who asks and for what, and posts the user's choice; the answer is the address to go back
 * to. Nothing in the query is trusted or shown as it came: the client's name and host are the
 * server's, and a request that is not sound is an error here instead of a redirect.
 *
 * Layout and styling mirror pages/verify-email.ts.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { Router } from '@vaadin/router';
import { msg, str } from '@lit/localize';
// WebAwesome autoloader can't see tags inside a shadow root — register explicitly.
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import { authService, authReady } from '../services/auth-service.js';
import { authorizationParams, decide, errorCode, errorText, readConsentRequest, type AuthorizationParams, type ConsentRequest, type Scope } from '../services/connected-apps.js';

type Status = 'checking' | 'ready' | 'leaving' | 'failed';

/** Saving is offered ticked, publishing is not: what others get to see is a choice to make. */
const OFFERED_BY_DEFAULT: Scope[] = ['scripts:read', 'scripts:write'];

@customElement('page-oauth-authorize')
export class PageOAuthAuthorize extends LitElement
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
      case 'checking':
        return html`<wa-icon class="big-icon spin" library="lucide" name="loader-circle"></wa-icon>`;

      case 'leaving':
        return html`
          <wa-icon class="big-icon spin" library="lucide" name="loader-circle"></wa-icon>
          <p>${msg('Taking you back to the app…')}</p>
        `;

      case 'failed':
        return html`
          <wa-icon class="big-icon warn" library="lucide" name="triangle-alert"></wa-icon>
          <h1>${msg('This connection request cannot be used')}</h1>
          <p>${this._error ?? msg('Start again from the app you want to connect.')}</p>
          <wa-button variant="neutral" class="wide" @click=${() => Router.go('/')}>${msg('Back to Archiyou')}</wa-button>
        `;

      case 'ready':
        return this._renderConsent(this._request!);
    }
  }

  private _renderConsent(request: ConsentRequest)
  {
    const { client, account } = request;
    const name = client.name ?? client.host ?? msg('An app');
    return html`
      <h1>${msg(str`Connect ${name} to Archiyou?`)}</h1>
      <p class="who">
        ${client.host ? html`<span class="host"><wa-icon library="lucide" name=${client.verified ? 'globe' : 'corner-down-right'}></wa-icon>${client.host}</span>` : nothing}
        ${client.verified
          ? nothing
          : html`<span class="hint">${msg('This app named itself. Only continue if you started this from it; you will be sent back to the address above.')}</span>`}
      </p>

      <div class="scopes">
        <p class="lead">${msg(str`It will act as ${account.username} and may:`)}</p>
        ${request.scopes.map((scope) => html`
          <wa-checkbox
            ?checked=${this._chosen.includes(scope)}
            ?disabled=${scope === 'scripts:read'}
            @change=${(e: Event) => this._toggle(scope, (e.target as HTMLInputElement).checked)}
          >${this._scopeText(scope)}</wa-checkbox>
        `)}
      </div>

      ${account.verified
        ? nothing
        : html`<p class="notice">${msg('Confirm your email address first: open the link we sent you, then come back to this page.')}</p>`}
      ${this._error ? html`<p class="notice">${this._error}</p>` : nothing}

      <div class="actions">
        <wa-button variant="neutral" appearance="outlined" ?disabled=${this._busy} @click=${() => this._decide(false)}>${msg('Cancel')}</wa-button>
        <wa-button variant="brand" ?disabled=${!account.verified} ?loading=${this._busy} @click=${() => this._decide(true)}>${msg('Connect')}</wa-button>
      </div>
      <p class="hint">${msg('You can end this connection at any time under Connected apps in your account menu.')}</p>
    `;
  }

  private _scopeText(scope: Scope): string
  {
    switch (scope)
    {
      case 'scripts:read': return msg('Read your scripts and search the library');
      case 'scripts:write': return msg('Create scripts and save new versions of yours');
      case 'scripts:publish': return msg('Publish, share and unpublish your scripts');
    }
  }

  // ── 2. State ──
  @state() private _status: Status = 'checking';
  @state() private _request: ConsentRequest | null = null;
  @state() private _chosen: Scope[] = [];
  @state() private _error: string | null = null;
  @state() private _busy = false;

  private _params: AuthorizationParams = {};

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    void this._load();
  }

  // ── 4. Behaviour ──
  private async _load()
  {
    this._params = authorizationParams(window.location.search);
    await authReady.catch(() => null);
    if (!authService.isAuthenticated())
    {
      // Sign in first, then straight back here with the request intact.
      Router.go(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }
    try
    {
      this._request = await readConsentRequest(this._params);
      this._chosen = this._request.scopes.filter((scope) => OFFERED_BY_DEFAULT.includes(scope));
      this._status = 'ready';
    }
    catch (err)
    {
      this._error = errorText(err);
      this._status = 'failed';
    }
  }

  private _toggle(scope: Scope, on: boolean)
  {
    this._chosen = on ? [...this._chosen.filter((s) => s !== scope), scope] : this._chosen.filter((s) => s !== scope);
  }

  private async _decide(approve: boolean)
  {
    if (this._busy) return;
    this._busy = true;
    this._error = null;
    try
    {
      const redirect = await decide(this._params, approve, this._chosen);
      this._status = 'leaving';
      window.location.assign(redirect);
    }
    catch (err)
    {
      this._error = errorText(err) ?? msg('Could not connect. Try again.');
      // A request that stopped being sound has nothing left to decide; an unconfirmed
      // address is something the user can still fix on this page.
      if (errorCode(err) !== 'email_not_verified') this._status = 'failed';
    }
    finally
    {
      this._busy = false;
    }
  }

  // ── 5. Styles ── (shared look with verify-email.ts / login.ts)
  static override styles = css`
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: var(--space-lg, 16px);
      box-sizing: border-box;
      background: var(--color-gray, #f3f3f3);
    }
    .card {
      background: var(--color-bg-elevated, #fff);
      border: 1px solid var(--color-border, #cfcfcf);
      border-radius: var(--radius-lg, 12px);
      padding: var(--space-2xl, 32px);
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
      border-radius: var(--radius-lg, 12px);
      padding: 10px 18px;
      margin-bottom: var(--space-lg, 16px);
    }
    .logo img { height: 40px; display: block; }
    .big-icon { font-size: 2.5rem; }
    .big-icon.warn { color: var(--color-warning, #f59e0b); }
    .spin { animation: spin 1s linear infinite; color: var(--color-text-muted); }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    h1 {
      font-family: var(--font-display, var(--font-sans, sans-serif));
      font-size: var(--text-xl, 1.25rem);
      color: var(--color-text);
      margin: var(--space-sm, 8px) 0 var(--space-sm, 8px);
      overflow-wrap: anywhere;
    }
    p {
      color: var(--color-text-muted);
      font-size: var(--text-sm, 0.875rem);
      margin: 0 0 var(--space-lg, 16px);
    }
    .who { display: flex; flex-direction: column; align-items: center; gap: var(--space-xs, 4px); }
    .host {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono, monospace);
      color: var(--color-text);
      overflow-wrap: anywhere;
    }
    .hint { font-size: var(--text-xs, 0.75rem); }
    p.hint { margin: var(--space-lg, 16px) 0 0; }
    .scopes {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm, 8px);
      text-align: left;
      border-top: 1px solid var(--color-border, #cfcfcf);
      padding-top: var(--space-lg, 16px);
      margin-bottom: var(--space-lg, 16px);
    }
    .scopes .lead { margin: 0; color: var(--color-text); }
    .notice {
      color: var(--color-text);
      background: color-mix(in srgb, var(--color-warning, #f59e0b) 14%, transparent);
      border-radius: var(--radius-md, 8px);
      padding: var(--space-sm, 8px) var(--space-md, 12px);
      text-align: left;
    }
    .actions { display: flex; gap: var(--space-sm, 8px); }
    .actions wa-button { flex: 1; }
    .wide { width: 100%; }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-oauth-authorize': PageOAuthAuthorize;
  }
}
