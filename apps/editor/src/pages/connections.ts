/**
 * page-connections — connect an AI client to this account, and see which ones are connected.
 *
 * One address is all a client needs: it finds the sign-in from there by itself
 * (apps/server/src/routes/oauth.ts, routes/mcp.ts). Below it, the connections that exist, each
 * with what it may do and a button to end it at once.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { Router } from '@vaadin/router';
import { msg, str } from '@lit/localize';
// WebAwesome autoloader can't see tags inside a shadow root — register explicitly.
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/copy-button/copy-button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import { authService, authReady } from '../services/auth-service.js';
import { disconnect, errorText, listConnections, type Connection, type Scope } from '../services/connected-apps.js';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

@customElement('page-connections')
export class PageConnections extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    return html`
      <div class="page">
        <h1>${msg('Connect your AI')}</h1>
        <p class="intro">
          ${msg('Let an AI assistant work with your Archiyou account: look things up in the library and the documentation, write scripts and save them to your account, and publish them when you say so. It works with any assistant that supports MCP connectors.')}
        </p>

        <section>
          <h2>${msg('1. Give your assistant this address')}</h2>
          <div class="address">
            <code>${this._address ?? '…'}</code>
            ${this._address ? html`<wa-copy-button value=${this._address}></wa-copy-button>` : nothing}
          </div>
          <ul class="how">
            <li><strong>Claude</strong> ${msg('(web, desktop, phone): Settings, Connectors, Add custom connector, and paste the address.')}</li>
            <li>
              <strong>Claude Code</strong> ${msg('in a terminal:')}
              <code class="command">claude mcp add --transport http archiyou ${this._address ?? ''}</code>
            </li>
            <li>${msg('Another assistant: add it as a remote MCP server, with this address.')}</li>
          </ul>
          <h2>${msg('2. Sign in when it asks')}</h2>
          <p>${msg('Your assistant opens a page here, where you choose what it may do. It never sees your password.')}</p>
        </section>

        <section>
          <h2>${msg('Connected apps')}</h2>
          ${this._renderConnections()}
        </section>
      </div>
    `;
  }

  private _renderConnections()
  {
    if (this._error) return html`<p class="notice">${this._error}</p>`;
    if (this._connections === null) return html`<wa-spinner></wa-spinner>`;
    if (this._connections.length === 0) return html`<p class="muted">${msg('Nothing is connected yet.')}</p>`;
    return html`
      <ul class="connections">
        ${this._connections.map((connection) => html`
          <li>
            <div class="what">
              <span class="name">${connection.client.name ?? connection.client.host ?? msg('An app')}</span>
              ${connection.client.host ? html`<span class="host">${connection.client.host}</span>` : nothing}
              <span class="may">${connection.scopes.map((scope) => this._scopeText(scope)).join(' · ')}</span>
              <span class="muted">
                ${msg(str`Connected ${day(connection.created)}`)}
                · ${connection.lastUsed ? msg(str`last used ${day(connection.lastUsed)}`) : msg('not used yet')}
              </span>
            </div>
            <wa-button
              size="small" variant="danger" appearance="outlined"
              ?loading=${this._ending === connection.id}
              @click=${() => this._disconnect(connection)}
            >${msg('Disconnect')}</wa-button>
          </li>
        `)}
      </ul>
    `;
  }

  private _scopeText(scope: Scope): string
  {
    switch (scope)
    {
      case 'scripts:read': return msg('read');
      case 'scripts:write': return msg('save');
      case 'scripts:publish': return msg('publish');
    }
  }

  // ── 2. State ──
  @state() private _address: string | null = null;
  @state() private _connections: Connection[] | null = null;
  @state() private _error: string | null = null;
  @state() private _ending: string | null = null;

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    void this._load();
  }

  // ── 4. Behaviour ──
  private async _load()
  {
    await authReady.catch(() => null);
    if (!authService.isAuthenticated())
    {
      Router.go(`/login?next=${encodeURIComponent('/connections')}`);
      return;
    }
    try
    {
      const { address, connections } = await listConnections();
      this._address = address;
      this._connections = connections;
    }
    catch (err)
    {
      this._error = errorText(err) ?? msg('Could not load your connected apps.');
    }
  }

  private async _disconnect(connection: Connection)
  {
    if (this._ending) return;
    this._ending = connection.id;
    try
    {
      await disconnect(connection.id);
      this._connections = (this._connections ?? []).filter((c) => c.id !== connection.id);
    }
    catch (err)
    {
      this._error = errorText(err) ?? msg('Could not end this connection.');
    }
    finally
    {
      this._ending = null;
    }
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      height: 100%;
      overflow-y: auto;
      background: var(--color-bg, #fff);
      color: var(--color-text);
    }
    .page {
      max-width: 720px;
      margin: 0 auto;
      padding: var(--space-2xl, 32px) var(--space-lg, 16px);
    }
    h1 {
      font-family: var(--font-display, var(--font-sans, sans-serif));
      font-size: var(--text-2xl, 1.5rem);
      margin: 0 0 var(--space-sm, 8px);
    }
    h2 {
      font-size: var(--text-base, 1rem);
      margin: var(--space-xl, 24px) 0 var(--space-sm, 8px);
    }
    p { margin: 0 0 var(--space-md, 12px); font-size: var(--text-sm, 0.875rem); }
    .intro, .muted { color: var(--color-text-muted); }
    section { border-top: 1px solid var(--color-border, #cfcfcf); margin-top: var(--space-xl, 24px); }
    .address {
      display: flex;
      align-items: center;
      gap: var(--space-sm, 8px);
      border: 1px solid var(--color-border, #cfcfcf);
      border-radius: var(--radius-md, 8px);
      padding: var(--space-sm, 8px) var(--space-md, 12px);
      background: var(--color-bg-elevated, #fff);
    }
    code { font-family: var(--font-mono, monospace); font-size: var(--text-sm, 0.875rem); overflow-wrap: anywhere; }
    .address code { flex: 1; }
    .how { padding-left: 1.2em; font-size: var(--text-sm, 0.875rem); }
    .how li { margin: var(--space-sm, 8px) 0; }
    .command {
      display: block;
      margin-top: var(--space-xs, 4px);
      padding: var(--space-xs, 4px) var(--space-sm, 8px);
      border-radius: var(--radius-sm, 4px);
      background: var(--color-gray, #f3f3f3);
    }
    .connections { list-style: none; margin: 0; padding: 0; }
    .connections li {
      display: flex;
      align-items: center;
      gap: var(--space-md, 12px);
      padding: var(--space-md, 12px) 0;
      border-bottom: 1px solid var(--color-border, #cfcfcf);
    }
    .what { flex: 1; display: flex; flex-direction: column; gap: 2px; font-size: var(--text-sm, 0.875rem); min-width: 0; }
    .name { font-weight: 600; overflow-wrap: anywhere; }
    .host { font-family: var(--font-mono, monospace); font-size: var(--text-xs, 0.75rem); }
    .muted { font-size: var(--text-xs, 0.75rem); }
    .notice {
      background: color-mix(in srgb, var(--color-warning, #f59e0b) 14%, transparent);
      border-radius: var(--radius-md, 8px);
      padding: var(--space-sm, 8px) var(--space-md, 12px);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-connections': PageConnections;
  }
}
