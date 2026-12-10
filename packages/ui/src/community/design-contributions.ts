/**
 * <design-contributions> — Builds and Talk on the page of an open design (plans/COMMUNITY.md,
 * M4): what people made of it, and what they asked or said about it.
 *
 * Two tabs, each with "Show more". "Share your build" and "Ask or comment" open the same form
 * the QR code on the plans leads to, here inline. What is sent shows at once.
 *
 * Who may do what is decided here, the way the server decides it: the design's author and the
 * operator (signed in) and the sender (with the token this browser kept) can hide; anyone else
 * can report. A `#contribution-<id>` address (from a mail, or after sending) opens the tab that
 * holds it and scrolls to it.
 *
 * Fires `contributions-changed` after something was added or hidden: the page's counts change.
 * Builds fire `open-values` (bubbling through): the page opens the configurator on them.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { msg, str } from '@lit/localize';

import type { CommunityContribution, CommunityDesign, ContributionKind } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@awesome.me/webawesome/dist/components/tab/tab.js';
import '@awesome.me/webawesome/dist/components/tab-group/tab-group.js';

import { currentUser } from '@archiyou/editor/src/services/auth-service';
import {
  contributionToken, fetchContributions, reportContribution, setContributionStatus,
} from '@archiyou/editor/src/services/community';

import './contribution-build.js';
import './contribution-thread.js';
import './share-contribution-form.js';
import type { ContributionAction } from './contribution-build.js';

const PAGE_SIZE = 12;

interface KindList
{
  items: CommunityContribution[];
  total: number;
  loading: boolean;
}

const EMPTY: KindList = { items: [], total: 0, loading: true };

@customElement('design-contributions')
export class DesignContributions extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const builds = this._lists.build;
    const talk = this._lists.talk;
    return html`
      <wa-tab-group active=${this._tab} @wa-tab-show=${this._onTab}>
        <wa-tab slot="nav" panel="build">
          <wa-icon library="lucide" name="hammer"></wa-icon>
          ${msg('Builds')}<span class="count">${builds.loading ? '' : builds.total}</span>
        </wa-tab>
        <wa-tab slot="nav" panel="talk">
          <wa-icon library="lucide" name="messages-square"></wa-icon>
          ${msg('Talk')}<span class="count">${talk.loading ? '' : talk.total}</span>
        </wa-tab>
      </wa-tab-group>

      ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : nothing}
      ${this._tab === 'build' ? this._renderBuilds() : this._renderTalk()}
    `;
  }

  private _renderBuilds()
  {
    const list = this._lists.build;
    return html`
      <div class="panel">
        ${this._renderShare('build')}
        ${list.loading && list.items.length === 0
          ? html`<div class="center"><wa-spinner></wa-spinner></div>`
          : list.items.length === 0
            ? html`<p class="empty">${msg('Nobody showed a build yet. Made this? Show how it turned out.')}</p>`
            : html`
              <div class="builds">
                ${list.items.map(item => html`
                  <contribution-build
                    .item=${item}
                    ?can-hide=${this._canHide(item)}
                    ?reported=${this._reported.has(item.id)}
                    ?highlight=${this._highlight === item.id}
                    @contribution-action=${this._onAction}
                  ></contribution-build>`)}
              </div>`}
        ${this._renderMore('build')}
      </div>
    `;
  }

  private _renderTalk()
  {
    const list = this._lists.talk;
    const user = currentUser.get();
    return html`
      <div class="panel">
        ${this._renderShare('talk')}
        ${list.loading && list.items.length === 0
          ? html`<div class="center"><wa-spinner></wa-spinner></div>`
          : list.items.length === 0
            ? html`<p class="empty">${msg('No questions or remarks yet.')}</p>`
            : html`
              <div class="threads">
                ${list.items.map(item => html`
                  <contribution-thread
                    .item=${item}
                    .design=${this.design}
                    .canHide=${this._canHideBound}
                    .reported=${this._reported}
                    .startedAt=${this._startedAt}
                    ?viewer-is-author=${this._viewerIsAuthor}
                    ?signed-in=${!!user}
                    ?highlight=${this._highlight === item.id}
                    @contribution-action=${this._onAction}
                    @contribution-changed=${this._onChanged}
                  ></contribution-thread>`)}
              </div>`}
        ${this._renderMore('talk')}
      </div>
    `;
  }

  private _renderShare(kind: ContributionKind)
  {
    if (this._formKind !== kind)
    {
      return html`
        <div class="share">
          <wa-button variant="brand" appearance=${kind === 'build' ? 'accent' : 'outlined'} @click=${() => this._openForm(kind)}>
            <wa-icon slot="start" library="lucide" name=${kind === 'build' ? 'camera' : 'message-circle-question'}></wa-icon>
            ${kind === 'build' ? msg('Share your build') : msg('Ask or comment')}
          </wa-button>
        </div>`;
    }
    return html`
      <section class="form">
        <header class="form-head">
          <h3>${kind === 'build' ? msg('Share your build') : msg('Ask or comment')}</h3>
          <wa-button size="small" appearance="plain" aria-label=${msg('Close')} @click=${() => { this._formKind = null; }}>
            <wa-icon library="lucide" name="x"></wa-icon>
          </wa-button>
        </header>
        <share-contribution-form
          .design=${this.design}
          .version=${this.design?.version ?? null}
          .values=${this.values}
          kind=${kind}
          source="web"
          @contribution-sent=${this._onSent}
        ></share-contribution-form>
      </section>
    `;
  }

  private _renderMore(kind: ContributionKind)
  {
    const list = this._lists[kind];
    if (list.items.length === 0 || list.items.length >= list.total) return nothing;
    return html`
      <div class="more">
        <wa-button appearance="outlined" ?loading=${list.loading} @click=${() => this._load(kind, true)}>
          ${msg(str`Show more (${list.total - list.items.length})`)}
        </wa-button>
      </div>
    `;
  }

  // ── 2. Properties & State ──
  @property({ attribute: false }) design: CommunityDesign | null = null;
  /** The configuration on screen now: a build shared from here is made with it. */
  @property({ attribute: false }) values: Record<string, unknown> = {};

  @state() private _tab: ContributionKind = 'build';
  @state() private _lists: Record<ContributionKind, KindList> = { build: EMPTY, talk: EMPTY };
  @state() private _formKind: ContributionKind | null = null;
  /** What this browser reported (this visit). */
  @state() private _reported: ReadonlySet<string> = new Set();
  @state() private _highlight: string | null = null;
  @state() private _error = '';

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    this._startedAt = Date.now();
  }

  override updated(changed: Map<string, unknown>)
  {
    if (changed.has('design') && this.design && this.design.fileId !== this._loadedFor)
    {
      this._loadedFor = this.design.fileId;
      void this._loadAll(this._anchor());
    }
  }

  // ── 4. Behaviour & Methods ──
  /** When the page opened: replies are sent with it, as the forms do. */
  private _startedAt = 0;
  /** The design the lists are of. */
  private _loadedFor: string | null = null;

  private get _viewerIsAuthor(): boolean
  {
    const user = currentUser.get();
    return !!user && !!this.design && user.id.toLowerCase() === this.design.author.toLowerCase();
  }

  private _canHide(item: CommunityContribution): boolean
  {
    return this._viewerIsAuthor || currentUser.get()?.isAdmin === true || !!contributionToken(item.id);
  }

  private _canHideBound = (item: CommunityContribution) => this._canHide(item);

  /** The contribution the address points at, if any. */
  private _anchor(): string | null
  {
    const match = /^#contribution-([A-Za-z0-9-]{1,64})$/.exec(window.location.hash);
    return match ? match[1] : null;
  }

  private async _loadAll(focus: string | null = null)
  {
    await Promise.all([this._load('build'), this._load('talk')]);
    if (focus) await this._focus(focus);
  }

  private async _load(kind: ContributionKind, more = false)
  {
    const design = this.design;
    if (!design) return;
    const current = this._lists[kind];
    this._lists = { ...this._lists, [kind]: { ...current, loading: true } };
    try
    {
      const page = await fetchContributions(design.author, design.name, {
        kind,
        limit: PAGE_SIZE,
        offset: more ? current.items.length : 0,
      });
      const items = more ? [...current.items, ...page.contributions] : page.contributions;
      this._lists = { ...this._lists, [kind]: { items, total: page.total, loading: false } };
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('Builds and talk could not be loaded.');
      this._lists = { ...this._lists, [kind]: { ...current, loading: false } };
    }
  }

  /** Open the tab that holds `id` (or the thread a reply of that id is in) and scroll to it. */
  private async _focus(id: string)
  {
    const thread = this._lists.talk.items.find(t => t.id === id || t.replies?.some(r => r.id === id));
    const build = this._lists.build.items.find(b => b.id === id);
    const target = build ?? thread;
    if (!target) return;
    this._tab = build ? 'build' : 'talk';
    this._highlight = target.id;
    await this.updateComplete;
    const el = this.renderRoot.querySelector(build ? 'contribution-build[highlight]' : 'contribution-thread[highlight]');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private _onTab(e: CustomEvent<{ name: string }>)
  {
    const name = e.detail?.name;
    if (name === 'build' || name === 'talk') this._tab = name;
  }

  private _openForm(kind: ContributionKind)
  {
    this._formKind = kind;
  }

  private async _onSent(e: CustomEvent<{ id: string }>)
  {
    this._formKind = null;
    const id = e.detail.id;
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#contribution-${id}`);
    await this._loadAll(id);
    this._changed();
  }

  private async _onChanged(e: CustomEvent<{ id: string }>)
  {
    e.stopPropagation();
    await this._loadAll(e.detail.id);
    this._changed();
  }

  private async _onAction(e: CustomEvent<{ action: ContributionAction; item: CommunityContribution }>)
  {
    const { action, item } = e.detail;
    this._error = '';
    try
    {
      if (action === 'report')
      {
        await reportContribution(item.id);
        this._reported = new Set([...this._reported, item.id]);
        return;
      }
      await setContributionStatus(item.id, 'hidden', contributionToken(item.id) ?? undefined);
      await this._loadAll();
      this._changed();
    }
    catch (err)
    {
      this._error = (err as Error)?.message || msg('That did not work. Please try again.');
    }
  }

  private _changed()
  {
    this.dispatchEvent(new CustomEvent('contributions-changed', { bubbles: true, composed: true }));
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

    wa-tab-group {
      --track-color: var(--color-divider);
    }

    wa-tab-group::part(body) {
      display: none;
    }

    wa-tab::part(base) {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      font-weight: 600;
    }

    wa-tab[active]::part(base) {
      box-shadow: inset 0 -2px 0 var(--color-primary);
    }

    .count {
      min-width: 1.5em;
      font-size: var(--text-xs);
      font-weight: 600;
      color: var(--color-text-gray);
    }

    .panel {
      display: flex;
      flex-direction: column;
      gap: var(--space-lg);
      padding-top: var(--space-lg);
    }

    .share {
      display: flex;
    }

    .form {
      padding: var(--space-lg);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      background: var(--color-bg-elevated);
    }

    .form-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: var(--space-md);
    }

    .form-head h3 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-lg);
    }

    .builds {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
      gap: var(--space-lg);
    }

    .threads {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
    }

    .more,
    .center {
      display: flex;
      justify-content: center;
    }

    .center {
      padding: var(--space-xl);
    }

    .empty {
      margin: 0;
      padding: var(--space-xl) 0;
      text-align: center;
      color: var(--color-text-gray);
    }

    .error {
      margin: var(--space-md) 0 0;
      padding: var(--space-sm) var(--space-md);
      border: 1px solid var(--color-warning);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      color: var(--color-warning);
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'design-contributions': DesignContributions;
  }
}
