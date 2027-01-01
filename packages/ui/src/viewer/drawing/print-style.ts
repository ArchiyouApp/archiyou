/**
 * print-style.ts — the look of a model's picture: a two colour print.
 *
 * White faces with thick blue lines, all of one width. Shade is hatched in purple, and so is
 * the shadow on the ground. One side of the model is yellow, with orange hatches. The paper
 * and its hatches lie a little out of register, and what is behind the model shows faintly.
 */

import { outlineOf, pathOf, type Point } from './borders.js';
import type { Region, Tone, Tracing } from './trace.js';

const COLORS = {
  line: '#2447e6',    // colorPrimary
  paper: '#ffffff',
  shade: '#925fff',
  accent: '#ffe200',  // colorAccent
  accentShade: '#ff9d00',
};

const LINE_WIDTH = 4.8;
const HIDDEN = { width: 1.1, opacity: 0.25 };
const SEE_THROUGH = { width: 1.6, opacity: 0.6 };
/** How far the paper is out of register. */
const SHIFT = 5;
const HATCH = { angle: -52, step: 6, width: 1.5, opacity: 0.6 };

/** The drawing as an SVG. `name` decides which side is yellow: always the same for a script,
 *  while the scripts of a page differ. */
export function printSvg(drawing: Tracing, name: string): string
{
  const { width, height, regions, borders } = drawing;
  const weight = weightOf(drawing.partCount);
  const lineWidth = LINE_WIDTH * weight;
  const accent = accentSide(drawing, lineWidth, name);
  const step = HATCH.step * Math.max(0.8, weight);

  const outline = (pick: (region: Region) => boolean): string => outlineOf(borders, regions, pick);
  const fill = (color: string, d: string): string => d && `<path d="${d}" fill="${color}" fill-rule="evenodd" stroke="${color}" stroke-width="0.7"/>`;
  const hatch = (id: string, color: string, pick: (region: Region) => boolean, gap: number, angle = HATCH.angle): string =>
    hatched(id, outline(pick), color, gap, angle, width, height);
  const side = (tone: Tone, lit: boolean) => (r: Region): boolean => r.kind === 'face' && r.tone === tone && accent.has(r) === lit;
  const stroke = (lines: Array<Array<Point>>, w: number, opacity = 1): string => lines.length === 0 ? ''
    : `<path d="${lines.map(pathOf).join('')}" fill="none" stroke="${COLORS.line}" stroke-width="${round(w)}"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`;

  const covered = regions.reduce((sum, r) => r.kind === 'face' ? sum + r.area : sum, 0) / (width * height);
  const edges = borders.filter(b => b.kind === 'edge' || b.kind === 'outline').map(b => b.points);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${round(width)}" height="${round(height)}" viewBox="0 0 ${round(width)} ${round(height)}">`,
    hatch('ground', COLORS.shade, r => r.kind === 'shadow', step, 0),
    `<g transform="translate(${round(SHIFT * weight)} ${round(SHIFT * weight * 0.8)})">`,
    fill(COLORS.paper, outline(r => r.kind === 'face' && !accent.has(r))),
    fill(COLORS.accent, outline(r => accent.has(r))),
    hatch('middle', COLORS.shade, side(1, false), step * 2),
    hatch('dark', COLORS.shade, side(0, false), step),
    hatch('accent-middle', COLORS.accentShade, side(1, true), step * 2),
    hatch('accent-dark', COLORS.accentShade, side(0, true), step),
    '</g>',
    stroke(drawing.hidden, HIDDEN.width, HIDDEN.opacity),
    stroke(drawing.seeThrough, SEE_THROUGH.width, SEE_THROUGH.opacity),
    // Beside solids a curve is a detail; on its own, or with a few small ones, it is the model
    stroke(drawing.curves, covered > 0.03 ? lineWidth / 2 : lineWidth),
    stroke(edges, lineWidth),
    '</svg>',
  ].join('');
}

/** Thinner lines the more parts there are: 1 for up to eight, never below 0.7. */
function weightOf(partCount: number): number
{
  return Math.max(0.7, 1 - Math.log10(Math.max(partCount, 8) / 8) * 0.5);
}

function hatched(id: string, area: string, color: string, step: number, angle: number, width: number, height: number): string
{
  if (!area) return '';
  const reach = Math.ceil(Math.hypot(width, height) / 2);
  const count = Math.ceil(reach / step);
  const lines = Array.from({ length: 2 * count + 1 }, (_, i) => `M${-reach} ${round((i - count) * step)}h${2 * reach}`).join('');
  return `<clipPath id="${id}"><path d="${area}" clip-rule="evenodd"/></clipPath>`
    + `<g clip-path="url(#${id})"><path d="${lines}" transform="translate(${round(width / 2)} ${round(height / 2)}) rotate(${angle})" `
    + `stroke="${color}" stroke-width="${HATCH.width}" stroke-opacity="${HATCH.opacity}" fill="none"/></g>`;
}

//// ACCENT ////

/** Pieces of one side farther apart than this, in units, are not taken together. */
const NEAR = 16;
/** A side with less open area than this part of the model is too small to stand out. */
const LEAST = 0.03;

/**
 * The regions that are yellow: the largest flat side that faces up, left or front — the
 * name says which of the three. A side can be of many parts, such as the planks of a seat.
 * It is measured between its lines, or a row of thin parts, all line in the picture, would win.
 */
function accentSide({ regions, borders }: Tracing, lineWidth: number, name: string): Set<Region>
{
  const faces = regions.filter(r => r.kind === 'face' && r.area > 0);
  if (faces.length === 0) return new Set();
  const total = faces.reduce((sum, r) => sum + r.area, 0);
  const sizes = sizesOf(regions, borders);

  const level = (a: Region, b: Region): boolean => Math.abs(a.offset - b.offset) < 0.006
    && a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1] + a.normal[2] * b.normal[2] > 0.998;
  const near = (a: Region, b: Region): boolean =>
  {
    const [p, q] = [sizes.get(a)!, sizes.get(b)!];
    return Math.max(p.x0 - q.x1, q.x0 - p.x1, p.y0 - q.y1, q.y0 - p.y1) < NEAR;
  };
  const open = (r: Region): number => Math.max(0, r.area - sizes.get(r)!.border * lineWidth / 2) / total;

  const largest = (tone: Tone): { side: Array<Region>; open: number } =>
  {
    const rest = new Set(faces.filter(r => r.tone === tone));
    const grow = (side: Array<Region>, last: Array<Region>): Array<Region> =>
    {
      const more = [...rest].filter(r => last.some(l => level(l, r) && near(l, r)));
      more.forEach(r => rest.delete(r));
      return more.length > 0 ? grow([...side, ...more], more) : side;
    };
    return [...rest].reduce((best, r) =>
    {
      if (!rest.delete(r)) return best; // already part of a side
      const side = grow([r], [r]);
      const area = side.reduce((sum, q) => sum + open(q), 0);
      return area > best.open ? { side, open: area } : best;
    }, { side: [] as Array<Region>, open: 0 });
  };

  const sides = ([0, 1, 2] as Array<Tone>).map(largest);
  const own = sides[hash(`${name} side`) % 3];
  const { side } = own.open >= LEAST ? own : sides.reduce((best, s) => s.open > best.open ? s : best);

  // Something round has several tones: it is yellow all around, or it would be cut in two
  const surface = (r: Region): string => `${r.part}/${r.surface}`;
  const tones = faces.reduce((all, r) => all.set(surface(r), (all.get(surface(r)) ?? new Set()).add(r.tone)), new Map<string, Set<Tone>>());
  const round = new Set(side.map(surface).filter(s => tones.get(s)!.size > 1));
  return new Set([...side, ...faces.filter(r => round.has(surface(r)))]);
}

interface Size
{
  border: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The length of the border and the bounding box of every region. */
function sizesOf(regions: Array<Region>, borders: Tracing['borders']): Map<Region, Size>
{
  const sizes = new Map(regions.map((r): [Region, Size] => [r, { border: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }]));
  borders.forEach(({ left, right, points }) =>
  {
    const length = points.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0, 0);
    [left, right].map(i => sizes.get(regions[i])!).forEach((size) =>
    {
      size.border += length;
      points.forEach(([x, y]) =>
      {
        size.x0 = Math.min(size.x0, x); size.x1 = Math.max(size.x1, x);
        size.y0 = Math.min(size.y0, y); size.y1 = Math.max(size.y1, y);
      });
    });
  });
  return sizes;
}

/** FNV-1a: a number that says nothing about the name, but is always the same for it. */
function hash(text: string): number
{
  return [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
}

function round(v: number): number
{
  return Math.round(v * 10) / 10;
}
