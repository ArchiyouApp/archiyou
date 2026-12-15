/**
 * SocialCard.ts — what a link crawler sees for a published configurator.
 *
 * Slack, LinkedIn, WhatsApp, X and the rest read a page's Open Graph tags without running
 * any JavaScript, so a configurator link pasted anywhere used to show the bare SPA shell:
 * "Archiyou", no picture. Two things fix that, both served by the API (Caddy sends
 * /configurators/* here, see the Caddyfile; routes in routes/library.ts):
 *
 *   the page   the SPA shell with a title, a description and og:/twitter: tags written
 *              into <head> (configuratorPage). Nothing else about it changes, so the
 *              configurator loads exactly as it did from the static file.
 *   the card   a 1200×630 PNG (renderCard): the model taken apart in yellow lines on the
 *              dark brand colour, beside the title. The values the link sets are in the
 *              page's description, not on the card.
 *
 * The picture is the model at its DEFAULTS, drawn by the editor when the version was published
 * (CardPictures.ts; a version without one shows its thumbnail). The server runs no script for a card; the chips are what make it
 * the configuration the link holds. Drawing the link's own model, for admin-validated
 * versions, is the next step (plans/SOCIAL_CARDS.md).
 *
 * The link is read with core's decodeParamValues, the function the page itself uses, so a
 * card never shows a value the configurator would ignore.
 *
 * Cards are cached in memory by content. Crawlers fetch an image once and keep their own
 * copy, so a small LRU is plenty, and no supply of param combinations can fill a disk.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';

import type { ScriptData } from '@archiyou/core/src/execution/types';
import { Script } from '@archiyou/core/src/Script';
import { decodeParamValues, type ScriptParam } from '@archiyou/core/src/execution/ScriptParam';
import { makeTranslator, type TranslatorFn } from '@archiyou/core/src/i18n/resolve';
import { TITLE_KEY, DESCRIPTION_KEY, paramLabelKey, paramOptionKey } from '@archiyou/core/src/i18n/keys';

import { config } from '../config';
import { cardPictures } from './CardPictures';
import { thumbnailStore } from './ThumbnailStore';

/** The size every platform agrees on for a large preview (1.91:1). */
export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

const CACHE_SIZE = 64;
const DESCRIPTION_MAX_CHARS = 300;

//// CONTENT ////

/** One value the link sets, as the description says it: "Width" + "5000 mm". */
export interface CardChip
{
  label: string;
  value: string;
}

/** What the page's tags and the card say about one version, opened from one link. */
export interface CardContent
{
  title: string;
  description: string;
  author: string;
  chips: Array<CardChip>;
}

/**
 * Title, description and chips for a published version and a query string, in the
 * language `?lang=` asks for, falling back per string to what the author wrote, the way
 * the configurator header does. A chip for every param the link sets: the link only holds
 * values a visitor changed, so they were visible to them, even when the param is hidden
 * by default and a behaviour showed it.
 */
export function cardContent(data: ScriptData, search: string): CardContent
{
  const t = makeTranslator(data, new URLSearchParams(search).get('lang') ?? '');
  const script = Script.fromData(data);
  const params = script ? Object.values(script.params).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [];
  const values = decodeParamValues(search, params);

  return {
    title: t(TITLE_KEY, data.published?.title || data.name || 'Untitled'),
    description: t(DESCRIPTION_KEY, data.published?.description ?? data.description ?? '').trim(),
    author: data.author ?? '',
    chips: params
      .filter(p => p.name in values)
      .map(p => ({ label: t(paramLabelKey(p.name), p.label || p.name), value: chipValue(p, values[p.name], t) })),
  };
}

function chipValue(param: ScriptParam, value: any, t: TranslatorFn): string
{
  switch (param.type)
  {
    case 'number':
      return [formatNumber(value), param.units].filter(Boolean).join(' ');
    case 'number-ranges':
      return (value as Array<number>).map(formatNumber).join(', ');
    case 'boolean':
      return value ? 'on' : 'off';
    case 'options':
      return t(paramOptionKey(param.name, value), String(value));
    case 'list':
      return String((value as Array<unknown>).length);
    case 'object':
      return ''; // nothing short to say about it: the label alone says it was set
    case 'geometry':
      return ''; // a file: never its data on a card, the label says one was given
    case 'search':
      return String((value as { label?: string, id?: string })?.label ?? (value as { id?: string })?.id ?? ''); // what was picked
    default:
      return String(value);
  }
}

function formatNumber(n: number): string
{
  return String(Math.round(n * 100) / 100);
}

//// PAGE ////

/** The built SPA shell, or null when there is none (the editor is not built yet). */
export async function readShell(): Promise<string | null>
{
  try
  {
    return await readFile(config.social.spaIndexPath, 'utf8');
  }
  catch
  {
    return null;
  }
}

/** Absolute URLs, as crawlers need: the page as it was requested, and its card. Both
 *  carry the request's query unchanged, so the card reads the same link the page does. */
export function socialUrls(requestUrl: string, user: string, scriptAndVersion: string): { page: string; image: string }
{
  const frontend = config.frontendUrl.replace(/\/+$/, '');
  const api = new URL(config.social.apiBaseUrl, `${frontend}/`).href.replace(/\/+$/, '');
  const query = requestUrl.includes('?') ? requestUrl.slice(requestUrl.indexOf('?')) : '';
  // ':' between name and version stays literal, as in the configurator URL itself
  const file = encodeURIComponent(scriptAndVersion).replace(/%3A/gi, ':');
  return {
    page: `${frontend}${requestUrl}`,
    image: `${api}/cards/${encodeURIComponent(user)}/${file}.png${query}`,
  };
}

/** The shell with this configurator's title and social tags written into <head>. */
export function configuratorPage(shell: string, content: CardContent, urls: { page: string; image: string }): string
{
  const description = describe(content);
  const tags = [
    ['name', 'description', description],
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Archiyou'],
    ['property', 'og:title', content.title],
    ['property', 'og:description', description],
    ['property', 'og:url', urls.page],
    ['property', 'og:image', urls.image],
    ['property', 'og:image:type', 'image/png'],
    ['property', 'og:image:width', String(CARD_WIDTH)],
    ['property', 'og:image:height', String(CARD_HEIGHT)],
    ['property', 'og:image:alt', content.author ? `${content.title} by ${content.author}` : content.title],
    ['name', 'twitter:card', 'summary_large_image'],
  ]
    .map(([attribute, key, value]) => `    <meta ${attribute}="${key}" content="${escapeXml(value)}" />`)
    .join('\n');

  // Replacer functions, not strings: a title may well contain `$&`.
  return shell
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeXml(content.title)} · Archiyou</title>`)
    .replace(/<\/head>/i, () => `${tags}\n  </head>`);
}

/** The description crawlers show: the author's own words, then what the link sets. */
function describe(content: CardContent): string
{
  const chips = content.chips.map(c => [c.label, c.value].filter(Boolean).join(' ')).join(' · ');
  const text = [content.description, chips].filter(Boolean).join(' — ')
    || (content.author ? `A configurable design by ${content.author}` : 'A configurable design');
  return (text.length > DESCRIPTION_MAX_CHARS) ? `${text.slice(0, DESCRIPTION_MAX_CHARS - 1).trimEnd()}…` : text;
}

function escapeXml(text: string): string
{
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

//// CARD ////

const FONT_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));
/** The brand logo, from the editor's own public assets (the api container mounts the whole
 *  checkout). A card without it is still a card. */
const LOGO_PATH = fileURLToPath(new URL('../../../editor/public/img/ay_logo_white.png', import.meta.url));

/** resvg loads no system fonts (the container has none): only the two families the app
 *  itself uses, as static TTFs — resvg reads no WOFF. Glyphs outside them stay blank. */
const RESVG: ResvgRenderOptions = {
  font: {
    fontFiles: ['Outfit-SemiBold.ttf', 'PlusJakartaSans-Regular.ttf', 'PlusJakartaSans-SemiBold.ttf'].map(f => `${FONT_DIR}${f}`),
    loadSystemFonts: false,
    defaultFontFamily: 'Plus Jakarta Sans',
  },
};

/** The app's design tokens (apps/editor/src/styles/design-tokens.ts) as plain values: this
 *  is a picture, not a page, so there is nothing for a CSS variable to resolve against. */
const COLORS = {
  background: '#180c2d', // colorSecondary
  grid: '#8f7bff',
  title: '#ffffff',
  accent: '#ffe200',     // colorAccent
};

interface TextStyle
{
  family: string;
  weight: number;
  size: number;
  color: string;
  spacing: number;
}

const MARGIN = 56;
const LOGO = { x: MARGIN, y: 48, width: 230, height: 46 };
/** Where the model goes; the editor draws it at twice this size (card-picture.ts). */
const PICTURE = { x: 528, y: 34, width: 664, height: 562 };
/** The room for the title beside the picture. */
const TEXT_WIDTH = 464;
/** The title is as large as it can be in at most three lines. */
const TITLE_SIZES = [124, 112, 100, 90, 80, 72, 64, 56, 48];
const TITLE_LINES = 3;
const GRID_STEP = 56;

const cache = new Map<string, Buffer>();
let logo: Promise<Buffer | null> | null = null;

/** The card PNG for this content, from the cache when the same card was drawn before. */
export async function renderCard(data: ScriptData, content: CardContent): Promise<Buffer>
{
  const own = await cardPictures.read(data.id);
  const thumbnail = own ? null : await thumbnailStore.read(data.thumbnail);
  const picture = own ? { bytes: own.bytes, type: 'image/png' } : thumbnail;

  // By what is drawn, not by what the row says: a thumbnail whose file turns up later counts.
  const key = createHash('sha256').update(JSON.stringify([own?.hash ?? (thumbnail ? data.thumbnail : null), content.title])).digest('hex');
  const hit = cache.get(key);
  if (hit)
  {
    cache.delete(key); // re-insert: Map order is the LRU order
    cache.set(key, hit);
    return hit;
  }

  logo ??= readFile(LOGO_PATH).catch(() => null);
  const png = new Resvg(cardSvg(content, picture, await logo), RESVG).render().asPng();

  cache.set(key, png);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return png;
}

/**
 * The card as SVG: the logo and the title on the left, the model on the right, an isometric
 * grid behind them. Without a picture the title takes the whole width. Nothing else: a card
 * is seen at a few centimetres wide, and the description is in the page's tags.
 *
 * resvg lays text out but does not wrap it, so lines are broken here, measured with resvg
 * itself (textWidth).
 */
function cardSvg(content: CardContent, picture: { bytes: Buffer; type: string } | null, logoPng: Buffer | null): string
{
  const width = picture ? TEXT_WIDTH : CARD_WIDTH - 2 * MARGIN;

  const top = LOGO.y + LOGO.height + 24;
  const bottom = CARD_HEIGHT - MARGIN;
  const { lines, style } = layoutTitle(displayTitle(content.title), width, bottom - top);
  const step = lineHeight(style);
  // In the middle of the card, unless that runs into the logo
  const titleTop = Math.max(top, (CARD_HEIGHT - lines.length * step) / 2);

  const parts = [
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${COLORS.background}"/>`,
    isometricGrid(),
    picture ? image(picture.bytes, picture.type, PICTURE.x, PICTURE.y, PICTURE.width, PICTURE.height) : '',
    logoPng ? image(logoPng, 'image/png', LOGO.x, LOGO.y, LOGO.width, LOGO.height) : '',
    ...lines.map((line, i) =>
    {
      const color = (i > 0 && i === lines.length - 1) ? COLORS.accent : COLORS.title;
      return textNode(line, { ...style, color }, MARGIN, titleTop + i * step + baseline(style));
    }),
  ];

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">${parts.join('')}</svg>`;
}

/** Lines along the two ground axes of the picture's isometry: one down for every two across. */
function isometricGrid(): string
{
  const rise = CARD_WIDTH / 2;
  const lines = Array.from({ length: Math.ceil((CARD_HEIGHT + rise) / GRID_STEP) }, (_, i) => i * GRID_STEP - rise)
    .map(y => `M0 ${y}L${CARD_WIDTH} ${y + rise}M0 ${y + rise}L${CARD_WIDTH} ${y}`);
  return `<path d="${lines.join('')}" stroke="${COLORS.grid}" stroke-opacity="0.13" stroke-width="1.5" fill="none"/>`;
}

/** A title the author wrote stays as it is; a bare script name ("ur_tiny_diy") is made
 *  readable ("Ur tiny diy"). */
function displayTitle(title: string): string
{
  if (!/^[a-z0-9_-]+$/.test(title)) return title;
  const words = title.replace(/[_-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : title;
}

/** The largest title that fits without cutting a word; the smallest, cut, when none does. */
function layoutTitle(title: string, width: number, height: number): { lines: Array<string>; style: TextStyle }
{
  const styles = TITLE_SIZES.map<TextStyle>(size =>
    ({ family: 'Outfit', weight: 600, size, color: COLORS.title, spacing: -0.025 * size }));
  const words = title.split(/\s+/).filter(Boolean);
  const widest = (style: TextStyle) => Math.max(0, ...words.map(word => textWidth(word, style)));
  // One line more than allowed, so a title that needs it shows itself
  const fits = (style: TextStyle) => widest(style) <= width
    && wrapText(title, style, width, TITLE_LINES + 1).length <= Math.min(TITLE_LINES, Math.floor(height / lineHeight(style)));

  const style = styles.find(fits) ?? styles[styles.length - 1];
  return { lines: wrapText(title, style, width, TITLE_LINES), style };
}

function lineHeight(style: TextStyle): number
{
  return Math.round(style.size * 1.02);
}

/** From the top of a line to its baseline. */
function baseline(style: TextStyle): number
{
  return Math.round(style.size * 0.9);
}

function image(bytes: Buffer, type: string, x: number, y: number, width: number, height: number): string
{
  return `<image href="data:${type};base64,${bytes.toString('base64')}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/>`;
}

function textNode(text: string, style: TextStyle, x: number, y: number): string
{
  return `<text x="${x}" y="${y}" xml:space="preserve" font-family="${style.family}" font-weight="${style.weight}" font-size="${style.size}" letter-spacing="${style.spacing}" fill="${style.color}">${escapeXml(text)}</text>`;
}

/** How wide a text is once drawn: resvg lays it out and reports the bounding box. */
function textWidth(text: string, style: TextStyle): number
{
  if (text.trim() === '') return 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="300">${textNode(text, style, 0, 200)}</svg>`;
  const box = new Resvg(svg, RESVG).getBBox();
  return box ? box.x + box.width : 0;
}

/**
 * Break `text` into at most `maxLines` lines no wider than `width`; when it does not fit,
 * the last line ends in an ellipsis. A word wider than a line is cut where it overflows.
 */
function wrapText(text: string, style: TextStyle, width: number, maxLines: number): Array<string>
{
  const fits = (line: string) => textWidth(line, style) <= width;
  const cut = (word: string): Array<string> => fits(word)
    ? [word]
    : Array.from(word).reduce<Array<string>>((lines, char) =>
    {
      const last = lines[lines.length - 1];
      return (last !== undefined && fits(last + char)) ? [...lines.slice(0, -1), last + char] : [...lines, char];
    }, []);

  const lines = text.split(/\s+/).filter(Boolean).reduce<Array<string>>((acc, word) =>
  {
    if (acc.length > maxLines) return acc; // already too long: stop measuring
    const last = acc[acc.length - 1];
    return (last !== undefined && fits(`${last} ${word}`)) ? [...acc.slice(0, -1), `${last} ${word}`] : [...acc, ...cut(word)];
  }, []);

  if (lines.length <= maxLines) return lines;
  return [...lines.slice(0, maxLines - 1), ellipsize(lines[maxLines - 1], fits)];
}

/** The longest start of `line` that fits with an ellipsis after it. */
function ellipsize(line: string, fits: (line: string) => boolean): string
{
  const chars = Array.from(line);
  const keep = chars.map((_, i) => chars.length - i).find(n => fits(`${chars.slice(0, n).join('').trimEnd()}…`)) ?? 0;
  return `${chars.slice(0, keep).join('').trimEnd()}…`;
}
