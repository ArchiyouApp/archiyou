import { LitElement, html, css, nothing, unsafeCSS } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';

import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';

import { editorScript, executionResult } from '@archiyou/editor/src/state/workspace';
import { translate } from '@archiyou/editor/src/state/locale';
import { assetUrl } from '@archiyou/editor/src/services/api';
import { getServerExecutionTarget } from '@archiyou/editor/src/services/execution-service';
import { configuratorUnitSystem, setConfiguratorUnitSystem } from '@archiyou/editor/src/state/workspace';
import { BREAKPOINT_COMPACT } from '@archiyou/editor/src/styles/design-tokens';
import type { UnitSystem } from '@archiyou/core/src/units/UnitConverter';

import {
  TITLE_KEY, DESCRIPTION_KEY, DETAILS_KEY,
} from '@archiyou/core/src/i18n/keys';

import './configurator-locale-select.js';
import '../unit-switch.js';

@localized()
@customElement('configurator-header')
export class ConfiguratorHeader extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const script  = editorScript.get();
    const t       = translate.get();
    // Source strings stay the fallback for every key, so a missing translation degrades
    // to the author's own words rather than to a blank.
    const name    = t(TITLE_KEY, script?.published?.title ?? script?.name ?? msg('Untitled'));
    const author  = script?.author ?? null;
    const version = script?.version ?? null;

    return html`
      <div class="header">
        <!-- The configurator's own generated preview when it has one; otherwise the
             stub disc (a flat primary-color initial) that stood here alone before. -->
        ${script?.thumbnail
          ? html`<img class="thumb" src=${assetUrl(script.thumbnail)} alt="" loading="lazy"
                      @error=${(e: Event) => { (e.target as HTMLElement).style.display = 'none'; }}>`
          : html`<div class="avatar" aria-hidden="true">${this._initial(author ?? name)}</div>`}

        <div class="titles">
          <span class="name" title=${name}>${name}</span>
          <span class="sub">
            ${author
              ? html`<span class="author">${msg(html`by <span class="author-name">${author}</span>`)}</span>`
              : nothing}
            ${this._renderMeta(version)}
          </span>
        </div>

        ${this._renderVersion(version)}

        <!-- On a phone the unit row below gives up its line: the switch sits up here. -->
        <unit-switch
          class="units"
          short
          .value=${configuratorUnitSystem.get()}
          @unit-system-change=${(e: CustomEvent<UnitSystem>) => setConfiguratorUnitSystem(e.detail)}
        ></unit-switch>
      </div>

      ${this._renderAbout(script)}
    `;
  }

  /** One pill for the version, where the script runs, and its language: the version, a
   *  cloud on the server (a validated published version) or a monitor in this browser,
   *  then the language picker when there is more than one language. The cloud goes again
   *  when the server path fails and runs drop back to the browser. */
  private _renderVersion(version: string | null)
  {
    const onServer = getServerExecutionTarget() !== null;
    return html`
      <span class="version">
        ${version ? html`<span>${version}</span>` : nothing}
        <span class="where" id="where" tabindex="0">
          <wa-icon library="lucide" name=${onServer ? 'cloud' : 'monitor'}
                   label=${onServer ? msg('Runs on the server') : msg('Runs in your browser')}></wa-icon>
        </span>
        <wa-tooltip for="where">${this._whereTip(onServer)}</wa-tooltip>
        <configurator-locale-select></configurator-locale-select>
      </span>`;
  }

  /** On a phone the version and where it runs are small print after the author, instead
   *  of a pill of their own (which the stylesheet then hides, all but its language). */
  private _renderMeta(version: string | null)
  {
    const onServer = getServerExecutionTarget() !== null;
    return html`
      <span class="meta">
        ${version ? html`<span class="meta-version">v${version}</span>` : nothing}
        <wa-icon library="lucide" name=${onServer ? 'cloud' : 'monitor'}
                 label=${this._whereTip(onServer)}></wa-icon>
      </span>`;
  }

  /** Where the last run was executed and how long it took; just where, before the first run */
  private _whereTip(onServer: boolean)
  {
    const duration = executionResult.get()?.duration;
    if (duration === undefined) return onServer ? msg('Executed on the server') : msg('Executed on the client');
    const ms = Math.round(duration);
    return onServer ? msg(str`Executed on the server in ${ms} ms`) : msg(str`Executed on the client in ${ms} ms`);
  }

  /** Description and the longer `details` text, both behind a Show more / Show less
   *  toggle: the title block stays one line until the visitor asks for more. */
  private _renderAbout(script: ReturnType<typeof editorScript.get>)
  {
    const t = translate.get();
    const description = t(DESCRIPTION_KEY, (script?.published?.description ?? script?.description ?? '')).trim();
    const details     = t(DETAILS_KEY, script?.details ?? '').trim();

    if (!description && !details) return nothing;

    return html`
      <div class="about">
        ${this._expanded && description ? html`<p class="description">${description}</p>` : nothing}

        ${this._expanded && details
          ? html`<p class="details ${description ? '' : 'first'}">${details}</p>`
          : nothing}

        <button class="more-btn" @click=${() => { this._expanded = !this._expanded; }}>
          <wa-icon library="lucide" name=${this._expanded ? 'chevron-up' : 'chevron-down'}></wa-icon>
          ${this._expanded ? msg('Show less') : msg('Show more')}
        </button>
      </div>
    `;
  }

  // ── 2. State ──

  /** Description and details visible? Collapsed by default. */
  @state() private _expanded = false;

  // ── 4. Behaviour & Methods ──
  private _initial(from: string): string
  {
    return (from.trim()[0] ?? '?').toUpperCase();
  }

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: block;
      padding: var(--space-md) var(--space-lg);
      border-bottom: 1px solid var(--color-border);
      background: var(--color-bg-elevated);
    }

    .header
    {
      display: flex;
      align-items: center;
      gap: var(--space-md);
      min-width: 0;
    }

    /* Sized to span the title + author block. */
    .avatar
    {
      flex-shrink: 0;
      width: 40px;
      height: 40px;
      border-radius: var(--radius-full, 9999px);
      /* The site's secondary colour when the link gives one (styles/brand-colors). */
      background: var(--configurator-secondary, var(--color-primary));
      color: var(--configurator-on-secondary, var(--color-on-primary, #fff));
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: var(--font-display, var(--font-sans));
      font-size: var(--text-lg);
      font-weight: 600;
      line-height: 1;
      user-select: none;
    }

    /* Square rather than a disc: this is the model's drawing, not a person's avatar,
       and a circular crop would clip the corners of the framed geometry. */
    .thumb
    {
      flex-shrink: 0;
      width: 40px;
      height: 40px;
      object-fit: contain;
      border-radius: var(--radius-sm, 4px);
      /* At 40px the thin, colored lines of the drawing wash out. Filters run on the
         downscaled image: grayscale, then contrast darkens the lines while white faces
         stay white ((brightness - 0.5) * contrast = 0.5). Keep the slope (brightness *
         contrast) moderate: steeper loses the anti-aliasing and the lines turn jagged. */
      filter: grayscale(1) brightness(0.6) contrast(5);
    }

    .titles
    {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 1px;
      flex: 1;
      min-width: 0;
    }

    .name
    {
      font-family: var(--font-sans);
      font-size: var(--text-lg);
      font-weight: 600;
      color: var(--color-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    /* The line under the title: the author, and on a phone the version after it. */
    .sub
    {
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      color: var(--color-text-muted, #888);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .author-name { color: var(--color-text); }

    .version
    {
      display: inline-flex;
      align-items: center;
      gap: var(--space-sm);
      flex-shrink: 0;
      align-self: center;
      font-family: var(--font-mono, monospace);
      font-size: var(--text-xs);
      line-height: 1;
      color: var(--color-gray-dark, #666);
      /* gray-light stays distinguishable from the elevated panel in dark mode. */
      background: var(--color-gray-light, #eee);
      border: 1px solid var(--color-border, #cfcfcf);
      border-radius: var(--radius-full, 9999px);
      padding: 6px 8px;
      white-space: nowrap;
      /* Trim the line box to the digits (cap height to baseline): line-height alone
         centers the font's ascent/descent, which leaves the text riding high. */
      text-box: trim-both cap alphabetic;
    }

    /* The version pill holds up to three parts, split by the same thin divider. */
    .where
    {
      display: inline-flex;
      align-items: center;
      padding-left: var(--space-sm);
      border-left: 1px solid var(--color-border, #cfcfcf);
      cursor: help;
    }

    /* Inherits the version's grey: a quiet hint, not a badge. */
    .where wa-icon { font-size: var(--text-xs); }

    /* Prose, so not in the pill's monospace. */
    .version wa-tooltip
    {
      font-family: var(--font-sans);
      --wa-tooltip-font-size: var(--text-xs);
      --wa-tooltip-line-height: 1.4;
      --max-width: 16rem;
    }

    .where:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; border-radius: var(--radius-sm, 4px); }

    /* ── About: description + details, both behind Show more ── */

    .about
    {
      margin-top: var(--space-sm);
    }

    .description,
    .details
    {
      margin: 0;
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      line-height: 1.5;
      /* text-muted (#999) only reaches ~2.8:1 on the panel — this is body copy
         people actually read, so it takes the darker secondary grey (~5.3:1). */
      color: var(--color-text-gray, #6c7285);
      white-space: pre-wrap;
    }

    .details
    {
      margin-top: var(--space-sm);
      padding-top: var(--space-sm);
      border-top: 1px solid var(--color-border);
    }

    /* Without a description above it, no divider to set it off from. */
    .details.first
    {
      margin-top: 0;
      padding-top: 0;
      border-top: none;
    }

    .more-btn:first-child { margin-top: 0; }

    .more-btn
    {
      display: inline-flex;
      align-items: center;
      gap: var(--space-xs);
      margin-top: var(--space-xs);
      padding: 2px 0;
      border: none;
      background: transparent;
      color: var(--color-gray-dark, #666);
      font-family: var(--font-sans);
      font-size: var(--text-xs);
      font-weight: 500;
      cursor: pointer;
    }

    .more-btn:hover { color: var(--color-text); text-decoration: underline; }

    .more-btn wa-icon { font-size: var(--text-x-xs, 0.625rem); }

    /* Phone-only parts: hidden on the docked sidebar. */
    .meta,
    .units
    {
      display: none;
    }

    /* ── Compact: one tight row; the version is small print, no pill ── */
    @container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})
    {
      :host
      {
        /* Clear of the sheet's grab handle above the title. */
        padding: var(--space-lg) var(--space-md) var(--space-sm);
      }

      .header { gap: var(--space-sm); }

      .avatar,
      .thumb
      {
        width: 28px;
        height: 28px;
      }

      .avatar { font-size: var(--text-sm); }

      .name { font-size: var(--text-base); }

      .sub { font-size: var(--text-xs); }

      .meta
      {
        display: inline-flex;
        align-items: center;
        gap: var(--space-xs);
        margin-left: var(--space-xs);
        font-family: var(--font-mono, monospace);
        font-size: var(--text-x-xs, 0.625rem);
        vertical-align: middle;
      }

      .meta::before { content: '·'; margin-right: var(--space-xs); font-family: var(--font-sans); }

      .meta wa-icon { font-size: var(--text-x-xs, 0.625rem); }

      /* The pill keeps only its language picker, as plain text. */
      .version
      {
        padding: 0;
        background: none;
        border: none;
        font-family: var(--font-sans);
        font-weight: 600;
      }

      .version > span:first-child:not(.where),
      .version .where
      {
        display: none;
      }

      configurator-locale-select::part(wrap)
      {
        padding-left: 0;
        border-left: none;
      }

      .units { display: inline-flex; }

      .about { margin-top: var(--space-xs); }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-header': ConfiguratorHeader;
  }
}
