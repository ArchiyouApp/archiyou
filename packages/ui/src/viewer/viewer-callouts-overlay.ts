import { LitElement, html, svg, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';

/** A callout as the overlay draws it: text outside the model, a leader back to its anchor */
export interface OverlayCallout
{
  id: string;
  text: string;
  /** What marks the anchor end: a dot on a face, an arrowhead on an edge */
  target: 'dot' | 'arrow' | 'none';
  /** Characters per line before the text wraps; unset does not wrap */
  maxWidth?: number | null;
  class?: string;
}

/** Where a callout is this frame, in screen px */
export interface OverlayCalloutPos
{
  /** Top-left of the text box */
  x: number;
  y: number;
  /** Anchor first, then the elbow (columns) and the point the leader meets the text */
  leader: Array<{ x: number; y: number }>;
  side: 'left' | 'right';
  visible: boolean;
  /** The model is in front of the anchor: dashed leader, open dot, faded text */
  occluded: boolean;
}

/**
 * HTML/SVG overlay for callouts, layered on top of the 3D viewer canvas.
 *
 * The viewer places all callouts of the model together every frame (calloutLayout, in core —
 * the same rules a drawing uses) and pushes where they went through `setPositions()`: the
 * text boxes move, the leaders are redrawn, nothing is re-rendered by Lit. `sizes()` reports
 * how big each text came out, which is what the layout needs to keep them apart.
 *
 * Restyle with CSS:
 *   - classes: `.ay-callout`, `.ay-callout-leader`, `.ay-occluded`, plus any class from the script
 *   - CSS custom properties (see `:host` below), e.g. `viewer-callouts-overlay { --ay-callout-color: red }`
 */
@customElement('viewer-callouts-overlay')
export class ViewerCalloutsOverlay extends LitElement
{
  override render()
  {
    return html`
      <svg class="ay-callout-leaders">
        ${repeat(this.callouts, (c) => c.id, (c) => svg`
          <g class="ay-callout-leader" data-id=${c.id}>
            <polyline></polyline>
            ${c.target === 'dot' ? svg`<circle class="ay-callout-dot" r="2.5"></circle>` : null}
            ${c.target === 'arrow' ? svg`<polygon class="ay-callout-arrow"></polygon>` : null}
          </g>`)}
      </svg>
      ${repeat(this.callouts, (c) => c.id, (c) => html`
        <div class="ay-callout ${c.class ?? ''} ${c.maxWidth ? 'ay-callout--wrap' : ''}" data-id=${c.id}
             part="callout">${c.text}</div>`)}
    `;
  }

  /** The callouts to draw. Set once per model load. */
  @property({ attribute: false })
  callouts: OverlayCallout[] = [];

  /** Text boxes measured since the callouts were last set, by id */
  private _sizes = new Map<string, { width: number; height: number }>();

  override updated(changed: Map<string, unknown>)
  {
    if (!changed.has('callouts')) return;
    this._sizes.clear();
    // the wrapping width is per callout: a custom property the stylesheet reads, not a style
    this.callouts.forEach((c) =>
    {
      const el = this._box(c.id);
      if (el && c.maxWidth) el.style.setProperty('--ay-callout-max-ch', String(c.maxWidth));
    });
  }

  /** How big each text box is, in px. Measured once after the callouts were set; a box
   *  that is not laid out yet (the overlay hidden) reports nothing, and is measured later. */
  sizes(): Map<string, { width: number; height: number }>
  {
    this.callouts.forEach((c) =>
    {
      if (this._sizes.has(c.id)) return;
      const el = this._box(c.id);
      if (el && el.offsetWidth > 0) this._sizes.set(c.id, { width: el.offsetWidth, height: el.offsetHeight });
    });
    return this._sizes;
  }

  /** Put each callout where the layout placed it this frame */
  setPositions(positions: Record<string, OverlayCalloutPos>)
  {
    this.callouts.forEach((c) =>
    {
      const p = positions[c.id];
      const box = this._box(c.id);
      const leader = this.renderRoot.querySelector(`.ay-callout-leader[data-id="${c.id}"]`) as SVGGElement | null;
      if (!box || !leader) return;

      const show = !!p?.visible && p.leader.length >= 2;
      box.classList.toggle('ay-hidden', !show);
      leader.classList.toggle('ay-hidden', !show);
      if (!show) return;

      box.style.transform = `translate(${p.x}px, ${p.y}px)`;
      box.classList.toggle('ay-callout--left', p.side === 'left');
      box.classList.toggle('ay-occluded', p.occluded);
      leader.classList.toggle('ay-occluded', p.occluded);

      leader.querySelector('polyline')?.setAttribute('points', p.leader.map((q) => `${q.x},${q.y}`).join(' '));
      const [tip, next] = [p.leader[0]!, p.leader[1]!];
      leader.querySelector('circle')?.setAttribute('cx', String(tip.x));
      leader.querySelector('circle')?.setAttribute('cy', String(tip.y));
      leader.querySelector('polygon')?.setAttribute('points', arrowPoints(tip, next));
    });
  }

  private _box(id: string): HTMLElement | null
  {
    return this.renderRoot.querySelector(`.ay-callout[data-id="${id}"]`) as HTMLElement | null;
  }

  static override styles = css`
    :host {
      position: absolute;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
      z-index: 5; /* above canvas (0), below viewer-menu (10) — with the labels */

      /* ── Theming knobs (override on the element) ── */
      --ay-callout-color: var(--color-text, #1e293b);
      --ay-callout-bg: transparent;
      --ay-callout-font-size: var(--text-xs, 0.75rem);
      --ay-callout-padding: 2px var(--space-xs, 4px);
      --ay-callout-leader-color: var(--color-text, #1e293b);
      --ay-callout-leader-width: 1px;
      --ay-callout-dot-color: var(--ay-callout-leader-color);
      /* An anchor the model is in front of: the text fades, the leader goes dashed */
      --ay-callout-occluded-opacity: 0.45;
      --ay-callout-dash: 4 3;
      /* Paper-white halo so the text reads over the model and the grid */
      --ay-callout-halo: var(--color-bg, #fff);
    }

    .ay-callout-leaders {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      overflow: visible;
    }

    .ay-callout-leader polyline {
      fill: none;
      stroke: var(--ay-callout-leader-color);
      stroke-width: var(--ay-callout-leader-width);
    }
    .ay-callout-dot,
    .ay-callout-arrow {
      fill: var(--ay-callout-dot-color);
      stroke: var(--ay-callout-dot-color);
      stroke-width: var(--ay-callout-leader-width);
    }
    .ay-callout-leader.ay-occluded polyline {
      stroke-dasharray: var(--ay-callout-dash);
    }
    .ay-callout-leader.ay-occluded .ay-callout-dot,
    .ay-callout-leader.ay-occluded .ay-callout-arrow {
      fill: var(--ay-callout-halo);
    }

    .ay-callout {
      position: absolute;
      top: 0;
      left: 0;
      /* a newline in the text is a line break; otherwise one line */
      white-space: pre;
      font-family: var(--font-sans, sans-serif);
      font-size: var(--ay-callout-font-size);
      line-height: 1.25;
      color: var(--ay-callout-color);
      background: var(--ay-callout-bg);
      padding: var(--ay-callout-padding);
      text-shadow: 0 0 3px var(--ay-callout-halo), 0 0 2px var(--ay-callout-halo);
      will-change: transform;
    }
    .ay-callout--wrap {
      white-space: pre-line;
      width: max-content;
      max-width: calc(var(--ay-callout-max-ch, 24) * 1ch);
    }
    /* Left of the model the text reads up to its leader */
    .ay-callout--left {
      text-align: right;
    }
    .ay-callout.ay-occluded {
      opacity: var(--ay-callout-occluded-opacity);
    }

    .ay-hidden {
      visibility: hidden;
    }
  `;
}

/** An arrowhead with its tip at `tip`, pointing away from `from` */
function arrowPoints(tip: { x: number; y: number }, from: { x: number; y: number }): string
{
  const LENGTH = 8;
  const HALF = 2.5;
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const l = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / l, dy / l];
  const [bx, by] = [tip.x - ux * LENGTH, tip.y - uy * LENGTH];
  return `${tip.x},${tip.y} ${bx - uy * HALF},${by + ux * HALF} ${bx + uy * HALF},${by - ux * HALF}`;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'viewer-callouts-overlay': ViewerCalloutsOverlay;
  }
}
