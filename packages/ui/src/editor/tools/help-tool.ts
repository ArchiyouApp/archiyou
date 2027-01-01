import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';
import { SignalWatcher } from '@lit-labs/signals';
import { msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/input/input.js';

import {
  helpTab, helpEntry, helpStep, helpTutorials, helpTutorialTag, helpCurrentStep, helpLocale, helpLocales,
  helpApi, helpApiQuery, helpApiEntry, helpApiLookup, helpFollowCursor, helpPanelOpen,
  ONBOARDING_PATH, openHelpDoc, goToHelpStep, closeHelpDoc, loadHelpTutorials, setHelpLocale, runHelpCode, helpImageUrl,
  loadHelpApi, showApiEntry, setHelpFollowCursor, helpDocPath,
  type HelpEntry,
} from '@archiyou/editor/src/state/help';
import { codeAt, helpTags, HELP_TAGS, type HelpBlock, type HelpTag } from '../help/help-content.js';
import { searchApi, type ApiEntry, type ApiIndex, type ApiLookup } from '../help/help-reference.js';
import { renderMarkdown } from '../../utils/markdown.js';

/**
 * The help panel: the editor tour, step-by-step tutorials (both played from markdown
 * in help/<section>/<locale>/, see state/help.ts) and the API reference (help-reference.ts).
 * A step's `<!-- highlight: … -->` spotlights a part of the editor while it is shown.
 */
@customElement('editor-help-tool')
export class EditorHelpTool extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const tab = helpTab.get();
    const entry = helpEntry.get();
    const tabButton = (id: typeof tab, icon: string, label: string) => html`
      <button role="tab" class="tab ${tab === id ? 'active' : ''}" aria-selected=${tab === id} @click=${() => this._selectTab(id)}>
        <wa-icon library="lucide" name=${icon}></wa-icon>${label}
      </button>`;

    return html`
      <div class="tabs" role="tablist">
        ${tabButton('tour', 'compass', msg('Tour'))}
        ${tabButton('tutorials', 'graduation-cap', msg('Tutorials'))}
        ${tabButton('reference', 'book-open', msg('Reference'))}
        <span class="spacer"></span>
        ${helpLocales.length > 1 ? html`
          <select class="locale" aria-label=${msg('Language')} @change=${this._handleLocale}>
            ${helpLocales.map(l => html`<option value=${l} ?selected=${l === helpLocale.get()}>${l.toUpperCase()}</option>`)}
          </select>` : nothing}
      </div>
      ${tab === 'reference' ? this._renderReference()
        : tab === 'tour' ? (entry?.path === ONBOARDING_PATH ? this._renderPlayer(entry) : nothing)
        : entry && entry.path !== ONBOARDING_PATH ? this._renderPlayer(entry) : this._renderTutorialList()}
    `;
  }

  //// Reference ////

  private _renderReference()
  {
    const index = helpApi.get();
    if (!index)
    {
      void loadHelpApi();
      return html`<div class="body empty">${msg('Loading the reference…')}</div>`;
    }

    const query = helpApiQuery.get();
    const id = helpApiEntry.get();
    const entry = id ? index.byId.get(id) : undefined;
    const lookup = helpApiLookup.get();
    const follow = helpFollowCursor.get();

    return html`
      <div class="ref-bar">
        <wa-input
          class="search"
          size="small"
          type="search"
          placeholder=${msg('Search the API')}
          .value=${query}
          with-clear
          @input=${(e: Event) => this._search((e.target as HTMLInputElement).value)}
        >
          <wa-icon slot="start" library="lucide" name="search"></wa-icon>
        </wa-input>
        <button
          class="follow ${follow ? 'active' : ''}"
          aria-pressed=${follow}
          title=${msg('Follow the cursor: show the reference for the word you are on. F1 looks up once.')}
          @click=${() => setHelpFollowCursor(!follow)}
        ><wa-icon library="lucide" name="text-cursor-input"></wa-icon></button>
      </div>
      <div class="body ref">
        ${this._trail.length && entry ? html`
          <button class="back" @click=${this._back}><wa-icon library="lucide" name="arrow-left"></wa-icon>${msg('Back')}</button>` : nothing}
        ${entry ? this._renderApiEntry(index, entry)
          : query ? this._renderApiList(searchApi(index, query), msg('Nothing matches.'))
          : lookup?.word ? this._renderLookup(lookup)
          : this._renderApiOverview(index)}
      </div>
    `;
  }

  private _renderApiOverview(index: ApiIndex)
  {
    const chips = (entries: ApiEntry[]) => html`
      <div class="chips">${entries.map(e => html`<button class="chip" @click=${() => this._open(e.id)}>${e.name}</button>`)}</div>`;

    return html`
      <p class="hint">${msg('Search, or press F1 in the code for the word at the cursor.')}</p>
      <h4>${msg('Functions')}</h4>
      ${chips(index.globals.filter(e => e.kind === 'function'))}
      <h4>${msg('Modules')}</h4>
      ${chips(index.globals.filter(e => e.kind === 'module'))}
      <h4>${msg('Classes')}</h4>
      ${chips(index.classes)}
    `;
  }

  private _renderLookup(lookup: ApiLookup)
  {
    if (lookup.param)
    {
      return html`
        <h3 class="api-title"><code>$${lookup.param}</code></h3>
        <p>${msg(str`A parameter of this script. It is defined with $PARAMS.define('${lookup.param}', …) and shows up as a control in the Parameters panel.`)}</p>
        <button class="link" @click=${() => this._open('ParamManager.define')}>$PARAMS.define()</button>
      `;
    }
    if (!lookup.entries.length) return html`<p class="empty">${msg(str`Nothing in the reference for “${lookup.word}”.`)}</p>`;

    return html`
      <p class="hint">${lookup.entries.every(e => e.owner)
        ? msg(str`“${lookup.word}” exists on several kinds of object; which one is not clear from the code here.`)
        : msg(str`Matches for “${lookup.word}”:`)}</p>
      ${this._renderApiList(lookup.entries, '')}
    `;
  }

  private _renderApiList(entries: ApiEntry[], empty: string)
  {
    if (!entries.length) return empty ? html`<p class="empty">${empty}</p>` : nothing;

    return html`
      <div class="api-list">
        ${entries.map(e => html`
          <button class="api-row" @click=${() => this._open(e.id)}>
            <span class="api-name">
              <code>${e.owner ? html`<span class="api-owner">${e.owner}.</span>` : nothing}${e.name}${e.kind === 'method' || e.kind === 'function' ? '()' : ''}</code>
              ${e.deprecated ? html`<span class="badge">${msg('deprecated')}</span>` : nothing}
            </span>
            ${e.doc ? html`<span class="api-summary">${firstSentence(e.doc)}</span>` : nothing}
          </button>`)}
      </div>
    `;
  }

  private _renderApiEntry(index: ApiIndex, e: ApiEntry)
  {
    const link = (id: string | undefined) => id && index.byId.has(id)
      ? html`<button class="link" @click=${() => this._open(id)}>${id}</button>`
      : html`<code>${id ?? ''}</code>`;
    const members = (e.kind === 'class' || e.kind === 'type') ? (index.byOwner.get(e.id) ?? []) : [];
    // the names in a type that have an entry of their own (ProjectionOptions) open it
    const typeLinks = (type: string) => type.split(/([A-Za-z_$][\w$]*)/).map(part => index.byId.has(part) && part !== e.id
      ? html`<button class="link" @click=${() => this._open(part)}>${part}</button>`
      : part);

    return html`
      <h3 class="api-title">
        <code>${e.owner ? html`<button class="link" @click=${() => this._open(e.owner!)}>${e.owner}</button>.` : nothing}${e.name}</code>
        <span class="kind">${e.static ? msg('static') + ' ' : ''}${e.kind}</span>
      </h3>
      ${e.deprecated ? html`<p class="deprecated">${msg('Deprecated: better not use this in new scripts.')}</p>` : nothing}
      ${e.extends ? html`<p class="hint">${msg('Extends')} ${link(e.extends)}</p>` : nothing}
      ${e.doc
        ? html`<div class="markdown description">${unsafeHTML(renderMarkdown(e.doc))}</div>`
        : html`<p class="empty">${msg('No description yet.')}</p>`}

      ${e.params?.length ? html`
        <h4>${msg('Arguments')}</h4>
        <div class="section args">
          ${e.params.map(p => html`
            <p class="arg">
              <span class="arg-name">${p.name}</span>
              <span class="arg-type">${typeLinks(p.type)}</span>
              ${p.doc ? html`<span class="arg-doc">${unsafeHTML(inlineMarkdown(p.doc))}</span>` : nothing}
              ${p.optional ? html`<span class="arg-optional">${p.default ? msg(str`(optional: default ${p.default})`) : msg('(optional)')}</span>` : nothing}
            </p>`)}
        </div>` : nothing}

      ${e.returns && e.kind !== 'class' ? html`
        <h4>${msg('Returns')}</h4>
        <p class="section">${link(e.returns)}${e.returnsDoc ? html` <span class="arg-doc">${unsafeHTML(inlineMarkdown(e.returnsDoc))}</span>` : nothing}</p>` : nothing}

      ${e.examples?.length ? html`
        <h4>${e.examples.length > 1 ? msg('Examples') : msg('Example')}</h4>
        <div class="section">
          ${e.examples.map((code, i) => html`
            <div class="code">
              <div class="code-bar">
                <button class="run" @click=${() => this._copy(code, i)}>
                  <wa-icon library="lucide" name=${this._copied === i ? 'check' : 'copy'}></wa-icon>${this._copied === i ? msg('Copied') : msg('Copy')}
                </button>
              </div>
              <pre><code>${code}</code></pre>
            </div>`)}
        </div>` : nothing}

      ${members.length ? html`
        <h4>${msg('Members')}</h4>
        <div class="section">${this._renderApiList(members, '')}</div>` : nothing}
    `;
  }

  private _renderTutorialList()
  {
    const tutorials = helpTutorials.get();
    if (!tutorials) return html`<div class="body empty">${msg('Loading…')}</div>`;

    const tag = helpTutorialTag.get();
    const shown = tag === 'all' ? tutorials : tutorials.filter(t => helpTags(t.doc).includes(tag));

    return html`
      <div class="tags" role="tablist" aria-label=${msg('Tutorial topics')}>
        ${['all', ...HELP_TAGS].map(id => html`
          <button
            role="tab"
            class="tag ${id === tag ? 'active' : ''}"
            aria-selected=${id === tag}
            @click=${() => helpTutorialTag.set(id)}
          >${this._tagLabel(id)}</button>`)}
      </div>
      <div class="body list">
        ${shown.length ? shown.map(t => this._renderCard(t)) : html`<p class="empty">${msg('No tutorials on this topic yet.')}</p>`}
      </div>
    `;
  }

  private _renderCard(t: HelpEntry)
  {
    const thumbnail = t.doc.meta.thumbnail ? helpImageUrl(t, t.doc.meta.thumbnail) : null;

    return html`
      <button class="card" @click=${() => openHelpDoc(t.path)}>
        ${thumbnail ? html`<img class="thumbnail" src=${thumbnail} alt="" loading="lazy">` : nothing}
        <span class="card-body">
          <span class="card-title">${t.doc.meta.title ?? t.path}</span>
          ${t.doc.meta.description ? html`<span class="card-text">${t.doc.meta.description}</span>` : nothing}
          <span class="card-meta">
            ${helpTags(t.doc).map(tag => html`<span class="card-tag">${this._tagLabel(tag)}</span>`)}
          </span>
        </span>
      </button>`;
  }

  /** Display name of a tutorial tab; unknown tags show as written. */
  private _tagLabel(tag: string): string
  {
    const labels: Record<HelpTag | 'all', string> = {
      all:           msg('All'),
      beginner:      msg('Beginner'),
      advanced:      msg('Advanced'),
      practical:     msg('Practical'),
      modeling:      msg('Modeling'),
      documentation: msg('Documentation'),
      io:            msg('IO'),
      publishing:    msg('Publishing'),
    };
    return labels[tag as HelpTag] ?? tag;
  }

  private _renderPlayer(entry: HelpEntry)
  {
    const steps = entry.doc.steps;
    const index = helpStep.get();
    const step = helpCurrentStep.get();
    const last = index === steps.length - 1;
    const onTour = entry.path === ONBOARDING_PATH;

    return html`
      <div class="body player">
        <div class="kicker">
          <span>${onTour ? msg('Tour') : msg('Tutorial')} · ${entry.doc.meta.title ?? ''}</span>
          <span class="count">${index + 1} / ${steps.length}</span>
        </div>
        ${index === 0 ? this._renderBlocks(entry.doc.intro, entry, -1) : nothing}
        ${step ? html`
          <h3 class="step-title">${step.title}</h3>
          ${this._renderBlocks(step.blocks, entry, index)}` : nothing}
      </div>
      <div class="dots">
        ${steps.map((s, i) => html`
          <button
            class="dot ${i === index ? 'current' : i < index ? 'done' : ''}"
            title=${s.title}
            aria-label=${msg(str`Step ${i + 1}: ${s.title}`)}
            @click=${() => goToHelpStep(i)}
          ></button>`)}
      </div>
      <div class="footer">
        <wa-button size="small" appearance="outlined" ?disabled=${index === 0} @click=${() => goToHelpStep(index - 1)}>
          ${msg('Back')}
        </wa-button>
        <span class="spacer"></span>
        ${last
          ? html`<wa-button size="small" variant="brand" @click=${closeHelpDoc}>${onTour ? msg('Show tutorials') : msg('Finish')}</wa-button>`
          : html`<wa-button size="small" variant="brand" @click=${() => goToHelpStep(index + 1)}>${msg('Next')}</wa-button>`}
      </div>
    `;
  }

  private _renderBlocks(blocks: HelpBlock[], entry: HelpEntry, stepIndex: number)
  {
    return blocks.map((block, i) => block.kind === 'markdown'
      // Safe by construction: see utils/markdown.ts (raw HTML in the source is escaped;
      // relative images resolve only to files bundled next to the help markdown)
      ? html`<div class="markdown" @click=${this._handleMarkdownClick}>${unsafeHTML(renderMarkdown(block.text, {
          resolveImage: src => helpImageUrl(entry, src),
          resolveLink: href => helpDocPath(entry, href),
        }))}</div>`
      : html`
        <div class="code">
          ${block.action ? html`
            <div class="code-bar">
              <button
                class="run"
                title=${msg('Put the tutorial code up to here in the editor and run it')}
                @click=${() => runHelpCode(codeAt(entry.doc, stepIndex, i) ?? block.code)}
              ><wa-icon library="lucide" name="play"></wa-icon>${msg('Run')}</button>
            </div>` : nothing}
          <pre><code>${block.code}</code></pre>
        </div>`);
  }

  /** A link to another help document (`data-help-doc`, see utils/markdown.ts) opens it
   *  in the player instead of navigating the editor away. Every other link is external
   *  and opens in its own tab, which needs nothing from us. */
  private _handleMarkdownClick(e: MouseEvent)
  {
    const link = (e.composedPath()[0] as HTMLElement)?.closest?.('a[data-help-doc]');
    if (!link) return;

    e.preventDefault();
    void openHelpDoc(link.getAttribute('data-help-doc')!);
  }

  // ── 2. State & Signals ──
  // helpTab, helpEntry, helpStep, helpTutorials, helpCurrentStep, helpLocale, helpApi… (state/help.ts)

  /** Reference entries visited before the one shown, for Back */
  @state() private _trail: string[] = [];
  /** Index of the example just copied, for a moment */
  @state() private _copied: number | null = null;

  private _spotlight = new Spotlight();

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    helpPanelOpen.set(true);
    if (!helpTutorials.get()) void loadHelpTutorials();
  }

  override disconnectedCallback()
  {
    super.disconnectedCallback();
    helpPanelOpen.set(false);
    this._spotlight.show([]);
  }

  override updated()
  {
    // Spotlight only while a tour or tutorial step is on screen
    const playing = helpTab.get() !== 'reference' && (helpTab.get() === 'tour') === (helpEntry.get()?.path === ONBOARDING_PATH);
    this._spotlight.show(playing ? (helpCurrentStep.get()?.highlight ?? []) : []);

    // A new step or entry starts at its top, not where the previous one was scrolled to
    const shown = helpTab.get() === 'reference' ? helpApiEntry.get() : helpCurrentStep.get();
    if (this._shown !== shown)
    {
      this._shown = shown;
      this.shadowRoot?.querySelector('.body')?.scrollTo({ top: 0 });
    }
  }

  // ── 4. Behaviour & Methods ──
  private _shown: unknown = null;
  private _copiedTimer?: ReturnType<typeof setTimeout>;

  private _selectTab(tab: 'tour' | 'tutorials' | 'reference')
  {
    if (tab === 'tour' && helpEntry.get()?.path !== ONBOARDING_PATH)
    {
      void openHelpDoc(ONBOARDING_PATH);
      return;
    }
    // Tutorials again, from a tutorial: back to the list
    if (tab === 'tutorials' && helpTab.get() === 'tutorials')
    {
      closeHelpDoc();
      return;
    }
    helpTab.set(tab);
  }

  /** Show a reference entry, remembering the current one for Back */
  private _open(id: string)
  {
    const current = helpApiEntry.get();
    if (current) this._trail = [...this._trail, current];
    showApiEntry(id);
  }

  private _back()
  {
    const previous = this._trail[this._trail.length - 1];
    this._trail = this._trail.slice(0, -1);
    showApiEntry(previous ?? null);
  }

  private _search(query: string)
  {
    helpApiQuery.set(query);
    helpApiEntry.set(null);
    this._trail = [];
  }

  private async _copy(code: string, index: number)
  {
    try
    {
      await navigator.clipboard.writeText(code);
      this._copied = index;
      clearTimeout(this._copiedTimer);
      this._copiedTimer = setTimeout(() => (this._copied = null), 1500);
    }
    catch { /* clipboard unavailable: the code is still there to select */ }
  }

  private async _handleLocale(e: Event)
  {
    await setHelpLocale((e.target as HTMLSelectElement).value);
    void loadHelpTutorials();
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      box-sizing: border-box;
      /* The panel can be narrow; parts below adapt to its width, not the window's */
      container-type: inline-size;
      overflow: hidden;
      font-family: var(--font-sans);
      /* --color-bg-code is near-white on the white panel in light mode, too faint to
         frame code; a tint of the text colour shows in both themes */
      --help-code-bg: color-mix(in srgb, var(--color-text) 7%, var(--color-bg-elevated, #fff));
      font-size: var(--text-sm);
      color: var(--color-text);
    }

    *, *::before, *::after { box-sizing: inherit; }

    .tabs {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      padding: var(--space-xs) var(--space-sm);
      border-bottom: 1px solid var(--color-border);
      flex-shrink: 0;
    }
    .tab {
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
      padding: var(--space-xs) var(--space-sm);
      border: none;
      border-radius: var(--radius-md);
      background: transparent;
      color: var(--color-text-muted);
      font: inherit;
      cursor: pointer;
    }
    .tab:hover { color: var(--color-text); }
    @container (max-width: 340px)
    {
      .tab wa-icon { display: none; }
    }
    .tab.active {
      background: var(--color-primary-subtle);
      color: var(--color-primary);
    }
    .spacer { flex: 1; }
    .locale {
      font: inherit;
      font-size: var(--text-xs);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--color-text);
    }

    .body {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      padding: var(--space-md);
    }
    .empty { color: var(--color-text-muted); }

    /* ── Tutorial list ── */
    .tags {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
      padding: var(--space-sm) var(--space-md) 0;
      flex-shrink: 0;
    }
    .tag {
      padding: 0 6px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-full);
      background: transparent;
      color: var(--color-text-muted);
      font: inherit;
      font-size: var(--text-x-xs, 0.625rem);
      line-height: 1.6;
      cursor: pointer;
    }
    .tag:hover { color: var(--color-text); }
    .tag.active {
      border-color: var(--color-primary);
      background: var(--color-primary-subtle);
      color: var(--color-primary);
    }

    .list {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }
    .card {
      display: flex;
      align-items: flex-start;
      gap: var(--space-sm);
      padding: var(--space-xs);
      overflow: hidden;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-bg);
      color: var(--color-text);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .card:hover { border-color: var(--color-primary); }
    /* Beside the text; the whole model shows, whatever the image's own proportions */
    .thumbnail {
      display: block;
      flex: 0 0 15%;
      max-width: 60px;
      aspect-ratio: 1;
      object-fit: contain;
      background: var(--color-bg-code, rgba(0, 0, 0, 0.04));
      border-radius: var(--radius-sm);
    }
    .card-body {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
      line-height: 1.35;
    }
    .card-title { font-size: var(--text-sm); font-weight: 600; }
    .card-text { font-size: var(--text-xs); color: var(--color-text-muted); }
    .card-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 3px;
      color: var(--color-text-muted);
    }
    .card-tag {
      padding: 0 3px;
      font-size: var(--text-x-xs, 0.625rem);
      line-height: 1.5;
      border-radius: var(--radius-sm);
      background: var(--color-primary-subtle);
      color: var(--color-primary);
    }

    /* ── Player ── */
    .kicker {
      display: flex;
      justify-content: space-between;
      gap: var(--space-sm);
      margin-bottom: var(--space-md);
      font-size: var(--text-xs);
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--color-text-muted);
    }
    .count { flex-shrink: 0; }
    .step-title {
      margin: var(--space-sm) 0;
      font-size: var(--text-base);
      font-weight: 600;
    }

    .markdown {
      /* Images size against this width (cqi) */
      container-type: inline-size;
      line-height: 1.6;
      overflow-wrap: break-word;
    }
    .markdown > :first-child { margin-top: 0; }
    .markdown p, .markdown ul, .markdown ol { margin: 0.6rem 0; }
    .markdown ul, .markdown ol { padding-left: 1.4rem; }
    .markdown a { color: var(--color-primary); text-decoration: none; }
    .markdown a:hover { text-decoration: underline; }
    /* Images (screenshots, animations) are the width of the panel and at most 16:9
       tall; wider images keep their own ratio. A portrait image is centred with space
       left and right instead of growing tall and pushing the text out of view. */
    .markdown img {
      display: block;
      width: 100%;
      height: auto;
      max-height: calc(100cqi * 9 / 16);
      object-fit: contain;
      background: var(--color-bg-code, rgba(0, 0, 0, 0.04));
      border-radius: var(--radius-md);
      border: 1px solid var(--color-border);
    }
    /* Asides (:::note/tip/caution/danger, see utils/markdown.ts), coloured as on the docs site */
    .markdown .aside {
      --aside-color: var(--color-primary);
      --aside-icon: url(https://cdn.jsdelivr.net/npm/lucide-static@1.16.0/icons/notebook-pen.svg);
      margin: 0.75rem 0;
      padding: var(--space-sm) var(--space-md);
      border-left: 3px solid var(--aside-color);
      border-radius: var(--radius-sm);
      background: color-mix(in srgb, var(--aside-color) 8%, var(--color-bg-elevated, #fff));
    }
    /* Icons are lucide's, from where the app's lucide library (apps/editor/src/icons.ts)
       loads them; a mask so they take the title's colour */
    .markdown .aside-tip {
      --aside-color: var(--color-success);
      --aside-icon: url(https://cdn.jsdelivr.net/npm/lucide-static@1.16.0/icons/rocket.svg);
    }
    .markdown .aside-caution {
      --aside-color: var(--color-warning);
      --aside-icon: url(https://cdn.jsdelivr.net/npm/lucide-static@1.16.0/icons/shield-alert.svg);
    }
    .markdown .aside-danger {
      --aside-color: var(--color-danger);
      --aside-icon: url(https://cdn.jsdelivr.net/npm/lucide-static@1.16.0/icons/triangle-alert.svg);
    }
    .markdown .aside > :first-child { margin-top: 0; }
    .markdown .aside > :last-child { margin-bottom: 0; }
    .markdown .aside-title {
      margin-bottom: var(--space-xs);
      font-weight: 600;
      color: var(--aside-color);
    }
    .markdown .aside-title::before {
      content: '';
      display: inline-block;
      width: 1.1em;
      height: 1.1em;
      margin-right: var(--space-xs);
      vertical-align: -0.2em;
      background: currentColor;
      mask: var(--aside-icon) center / contain no-repeat;
    }

    /* The panel is narrow and often narrower still; a long line wraps (with its
       continuation indented) rather than putting a scrollbar under the text. */
    .markdown pre,
    .code pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      text-indent: -1.5ch;
    }

    .markdown code,
    .code pre {
      font-family: var(--font-mono, monospace);
      background: var(--help-code-bg);
      border-radius: var(--radius-sm);
    }
    .markdown code { font-size: 0.9em; padding: 0.1rem 0.35rem; }
    /* Code rendered by the markdown itself (inside an aside): as a code block, no Run */
    .markdown pre {
      margin: 0.6rem 0;
      /* Room on the left for the hanging indent of a wrapped line */
      padding: var(--space-sm) var(--space-md) var(--space-sm) calc(var(--space-md) + 1.5ch);
      background: var(--help-code-bg);
      border-radius: var(--radius-sm);
      font-size: var(--text-xs);
      line-height: 1.5;
    }
    .markdown pre code { padding: 0; font-size: inherit; background: none; }

    .code {
      margin: 0.75rem 0;
    }
    .code pre {
      margin: 0;
      padding: var(--space-sm) var(--space-md) var(--space-sm) calc(var(--space-md) + 1.5ch);
      font-size: var(--text-xs);
      line-height: 1.5;
    }
    .code-bar {
      display: flex;
      justify-content: flex-end;
    }
    .run {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 1px var(--space-sm);
      border: none;
      border-radius: var(--radius-sm) var(--radius-sm) 0 0;
      background: var(--help-code-bg);
      color: var(--color-primary);
      font: inherit;
      font-size: var(--text-xs);
      cursor: pointer;
    }
    .run:hover { background: var(--color-primary-subtle); }
    .code-bar + pre { border-top-right-radius: 0; }

    .footer {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      padding: var(--space-sm) var(--space-md);
      flex-shrink: 0;
    }
    .dots {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 6px;
      padding: var(--space-sm) var(--space-md) 0;
      border-top: 1px solid var(--color-border);
      flex-shrink: 0;
    }
    .dot {
      width: 8px;
      height: 8px;
      padding: 0;
      border: 1px solid var(--color-primary);
      border-radius: var(--radius-full);
      background: transparent;
      cursor: pointer;
    }
    .dot.done { background: color-mix(in srgb, var(--color-primary) 40%, transparent); }
    .dot.current { background: var(--color-primary); }

    /* ── Reference ── */
    .ref-bar {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      padding: var(--space-sm) var(--space-md) 0;
      flex-shrink: 0;
    }
    /* Search field and follow button share one height */
    .ref-bar .search {
      flex: 1;
      min-width: 0;
      font-size: var(--text-sm);
      --wa-form-control-height: 28px;
    }
    .follow {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      width: 28px;
      height: 28px;
      padding: 0;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--color-text-muted);
      cursor: pointer;
    }
    .follow.active {
      border-color: var(--color-primary);
      background: var(--color-primary-subtle);
      color: var(--color-primary);
    }

    .ref h4 {
      margin: var(--space-md) 0 var(--space-xs);
      font-size: var(--text-xs);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--color-text-muted);
    }
    .hint, .ref .empty {
      margin: 0 0 var(--space-sm);
      font-size: var(--text-xs);
      color: var(--color-text-muted);
    }
    .ref code {
      font-family: var(--font-mono, monospace);
    }

    .back, .link {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 0;
      border: none;
      background: none;
      color: var(--color-primary);
      font: inherit;
      cursor: pointer;
    }
    .back { font-size: var(--text-xs); margin-bottom: var(--space-xs); }
    .link { font-family: var(--font-mono, monospace); }
    .link:hover { text-decoration: underline; }

    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 3px;
    }
    .chip {
      padding: 0 5px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--color-text);
      font-family: var(--font-mono, monospace);
      font-size: var(--text-xs);
      cursor: pointer;
    }
    .chip:hover { border-color: var(--color-primary); color: var(--color-primary); }

    .api-list {
      display: flex;
      flex-direction: column;
    }
    .api-row {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 3px var(--space-xs);
      border: none;
      border-bottom: 1px solid color-mix(in srgb, var(--color-border) 60%, transparent);
      background: none;
      color: var(--color-text);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .api-row:hover { background: var(--color-primary-subtle); }
    .api-name { font-size: var(--text-xs); }
    .api-owner { color: var(--color-text-muted); }
    .api-summary {
      font-size: var(--text-x-xs, 0.625rem);
      color: var(--color-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .badge {
      margin-left: var(--space-xs);
      padding: 0 3px;
      border-radius: var(--radius-sm);
      background: color-mix(in srgb, var(--color-warning, #f59e0b) 20%, transparent);
      font-size: var(--text-x-xs, 0.625rem);
    }

    .api-title {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--space-sm);
      margin: 0 0 var(--space-xs);
      font-size: var(--text-sm);
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .kind {
      flex-shrink: 0;
      font-size: var(--text-x-xs, 0.625rem);
      font-weight: 400;
      color: var(--color-text-muted);
    }
    .deprecated { color: var(--color-warning, #f59e0b); font-size: var(--text-xs); }
    .description { font-size: var(--text-xs); }

    /* Content under a section heading sits in, so the headings carry the structure */
    .section {
      margin: 0;
      padding-left: var(--space-md);
      font-size: var(--text-xs);
    }

    /* One argument per line: name  type  optional, default …  what it is */
    .arg {
      margin: 0 0 var(--space-xs);
      line-height: 1.5;
    }
    .arg > span + span { margin-left: 6px; }
    .arg-name {
      font-family: var(--font-mono, monospace);
      font-weight: 700;
      color: var(--color-text);
    }
    .arg-type {
      font-style: italic;
      color: var(--color-primary);
    }
    .arg-optional {
      color: var(--color-text-muted);
      white-space: nowrap;
    }
    .arg-doc { color: var(--color-text-muted); }
  `;
}

/**
 * Rings parts of the editor while a help step talks about them.
 *
 * The parts live in other components' shadow roots, so the ring is a fixed element
 * on document.body placed over each target's box, and it follows the target when
 * the layout changes. No dimming overlay: the help text sits beside the target and
 * must stay readable. Targets carry `data-help="<id>"` (HELP_TARGETS).
 */
class Spotlight
{
  private _targets: Element[] = [];
  private _rings: HTMLElement[] = [];
  private _ids = '';
  private _retry?: ReturnType<typeof setTimeout>;
  private _observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this._place());
  private _onLayout = () => this._place();

  /** Ring the targets with these ids; an empty list removes the rings. */
  show(ids: string[], attempt = 0): void
  {
    const key = ids.join(' ');
    if (key === this._ids && attempt === 0) return;
    this._ids = key;
    clearTimeout(this._retry);
    this._clear();
    if (!ids.length) return;

    const targets = ids
      .map(id => deepQuery(`[data-help="${id}"]`))
      .filter((el): el is Element => !!el && isVisible(el));

    // A target can still be rendering (a panel that just opened); look again shortly
    if (targets.length < ids.length && attempt < 10)
    {
      this._retry = setTimeout(() => this.show(ids, attempt + 1), 150);
      if (!targets.length) return;
    }

    this._targets = targets;
    this._rings = targets.map(() => createRing());
    targets.forEach(t => this._observer?.observe(t));
    window.addEventListener('resize', this._onLayout);
    window.addEventListener('scroll', this._onLayout, true);
    this._place();
  }

  private _place(): void
  {
    this._targets.forEach((target, i) =>
    {
      const r = target.getBoundingClientRect();
      Object.assign(this._rings[i].style, {
        left:   `${r.left - 4}px`,
        top:    `${r.top - 4}px`,
        width:  `${r.width + 8}px`,
        height: `${r.height + 8}px`,
      });
    });
  }

  private _clear(): void
  {
    this._observer?.disconnect();
    window.removeEventListener('resize', this._onLayout);
    window.removeEventListener('scroll', this._onLayout, true);
    this._rings.forEach(ring => ring.remove());
    this._rings = [];
    this._targets = [];
  }
}

/** A ring element on document.body; styled in code because it lives outside any shadow root. */
function createRing(): HTMLElement
{
  const ring = document.createElement('div');
  ring.className = 'archiyou-help-spotlight';
  ring.setAttribute('aria-hidden', 'true');
  Object.assign(ring.style, {
    position: 'fixed',
    zIndex: '900',
    pointerEvents: 'none',
    borderRadius: '8px',
    border: '2px solid var(--color-primary, #2447e6)',
    transition: 'left 0.2s, top 0.2s, width 0.2s, height 0.2s',
  });
  document.body.append(ring);

  const glow = (alpha: number) => `0 0 0 6px color-mix(in srgb, var(--color-primary, #2447e6) ${alpha}%, transparent)`;
  ring.animate([{ boxShadow: glow(35) }, { boxShadow: glow(5) }], { duration: 900, direction: 'alternate', iterations: Infinity });
  return ring;
}

/** First element matching `selector` anywhere in the document, including open shadow roots. */
function deepQuery(selector: string, root: Document | ShadowRoot = document): Element | null
{
  return root.querySelector(selector)
    ?? [...root.querySelectorAll('*')]
      .filter(el => el.shadowRoot)
      .reduce<Element | null>((found, host) => found ?? deepQuery(selector, host.shadowRoot!), null);
}

/** One line of markdown (an argument's description) without the paragraph around it;
 *  safe for unsafeHTML, as renderMarkdown() is */
function inlineMarkdown(text: string): string
{
  return renderMarkdown(text).trim().replace(/^<p>([\s\S]*)<\/p>$/, '$1');
}

/** The first sentence of a doc comment, as plain text for a list row */
function firstSentence(doc: string): string
{
  const para = doc.split(/\n\s*\n/)[0].replace(/\s+/g, ' ').replace(/`/g, '');
  const end = para.search(/[.!?](\s|$)/);
  return end > 0 ? para.slice(0, end + 1) : para;
}

function isVisible(el: Element): boolean
{
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'editor-help-tool': EditorHelpTool;
  }
}
