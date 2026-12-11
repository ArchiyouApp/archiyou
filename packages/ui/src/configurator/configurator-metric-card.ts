import { LitElement, html, css, unsafeCSS } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@awesome.me/webawesome/dist/components/icon/icon.js';

import type { Metric } from '@archiyou/core/src/calc/types';
import type { TranslatorFn } from '@archiyou/core/src/i18n/resolve';
import { metricKey } from '@archiyou/core/src/i18n/keys';
import { formatMetricValue } from '@archiyou/core/src/i18n/numbers';
import { METRIC_DEFAULT_ICON } from '@archiyou/core/src/constants';
import { BREAKPOINT_COMPACT } from '@archiyou/editor/src/styles/design-tokens';

@customElement('configurator-metric-card')
export class ConfiguratorMetricCard extends LitElement
{
  // ── 1. Render ──
  override render()
  {
    const { metric } = this;
    if (!metric) return html``;

    const icon  = metric.options?.icon ?? METRIC_DEFAULT_ICON;
    const pre   = metric.options?.pre  ?? '';
    const unit  = metric.options?.unit ?? '';
    const label = this.t(metricKey(metric.label || metric.name), metric.label || metric.name);
    // 1123120 as the visitor writes it: 1.123.120 in Dutch, 1,123,120 in English
    const value = formatMetricValue(metric.data, this.locale);

    return html`
      <div class="card">
        <div class="header">
          <wa-icon class="card-icon" library="lucide" name=${icon}></wa-icon>
          <span class="card-label" title=${label}>${label}</span>
        </div>
        <div class="value-row">
          <span class="card-value">${pre}${value}</span>
          ${unit ? html`<span class="card-unit">${unit}</span>` : ''}
        </div>
      </div>
    `;
  }

  // ── 2. Properties ──
  @property({ attribute: false }) metric: Metric | null = null;
  /** The configurator's translator; the metric's own text when there is none. */
  @property({ attribute: false }) t: TranslatorFn = (_key, fallback) => fallback;
  /** The configurator's language, for how its numbers are written; the browser's when there is none. */
  @property({ attribute: false }) locale: string | null = null;

  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: block;
      flex-shrink: 0;
      height: 100%;
    }

    .card
    {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: var(--space-xs);
      padding: var(--space-sm) var(--space-xl);
      background: var(--color-bg-elevated);
      border-right: 1px solid var(--color-border);
      /* As wide as its label (and value), up to a maximum; a longer label ends in … */
      width: max-content;
      max-width: 250px;
      height: 100%;
      box-sizing: border-box;
    }

    .header
    {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
    }

    .card-icon
    {
      font-size: var(--text-sm);
      color: var(--configurator-secondary, var(--color-primary));
      flex-shrink: 0;
    }

    /* The metric name sits at the same level as the "Presets"/"Parameters"
       section headers, set in caps to read as a label rather than a value. */
    .card-label
    {
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      font-weight: 500;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--color-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }

    /* Value left, unit pushed to the card's right edge. */
    .value-row
    {
      display: flex;
      align-items: baseline;
      gap: var(--space-xs);
      width: 100%;
    }

    .card-value
    {
      font-family: var(--font-sans);
      font-size: var(--text-lg, 1.125rem);
      font-weight: 700;
      color: var(--color-text);
      line-height: 1.2;
      word-break: break-word;
      min-width: 0;
    }

    .card-unit
    {
      margin-left: auto;
      flex-shrink: 0;
      font-size: var(--text-xs);
      font-weight: 400;
      color: var(--color-text-muted, #888);
      white-space: nowrap;
    }

    /* Compact configurator: small grey cards on a row of their own, about three to a
       phone's width; the label a caption, the value the thing to read. */
    @container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})
    {
      :host
      {
        /* A third each, also when there are fewer: the cards keep one size. */
        flex: 0 0 calc((100% - 2 * var(--space-xs)) / 3);
        min-width: 0;
        height: auto;
      }

      .card
      {
        gap: 2px;
        width: 100%;
        max-width: none;
        padding: 6px var(--space-sm);
        background: var(--color-surface-subtle);
        border-right: none;
        border-radius: var(--radius-md, 8px);
      }

      .card-icon { display: none; }

      .card-label
      {
        font-size: var(--text-x-xs, 0.625rem);
        color: var(--color-text-muted, #888);
      }

      .value-row { gap: 3px; }

      .card-value
      {
        font-size: var(--text-sm);
        font-weight: 600;
        white-space: nowrap;
      }

      /* Right after the number, not at the edge: a card this small reads as one value. */
      .card-unit { margin-left: 0; }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'configurator-metric-card': ConfiguratorMetricCard;
  }
}
