/**
 * ScriptAssetStore — images an author keeps for their scripts, as files on disk with a
 * public URL: the static pages of a manual (vector SVG), a logo, a photo.
 *
 *     {config.scriptAssets.path}/{author}/{name}-{hash12}.{ext}
 *     served at {config.scriptAssets.urlPrefix}/{author}/{name}-{hash12}.{ext}
 *
 * A script names the URL (`doc.image(url)`, `$import(url)`), so assets are public by URL,
 * like a published script. The content hash makes a URL immutable: an asset uploaded again
 * with other bytes gets a new URL, so a published version keeps showing what it was
 * published with, and the files can be cached forever. Uploading the same bytes again
 * gives the same URL.
 *
 * They are served from the API's own origin, so what is taken is checked: the type by its
 * extension and its first bytes, and an SVG refused when it could run anything or reach out
 * (script, event handlers, foreignObject, links that are not into the file itself or an
 * embedded image). Served with `nosniff` and a sandboxing CSP regardless (routes/assets.ts).
 */

import { createHash } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { config } from '../config';

/** What an asset may be, by extension. */
export const ASSET_TYPES: Record<string, string> = {
  svg: 'image/svg+xml; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const SAFE_AUTHOR = /^[a-zA-Z0-9._-]{1,128}$/;
const ASSET_FILE = /^([a-z0-9-]{1,60})-([0-9a-f]{12})\.(svg|png|jpg|jpeg|webp)$/;

export interface ScriptAsset
{
  /** The file name: `{name}-{hash}.{ext}` */
  file: string;
  /** The name it was uploaded with, made safe */
  name: string;
  /** Where it is served, relative to the API */
  url: string;
  bytes: number;
  modified: string;
}

export class ScriptAssetError extends Error
{
  constructor(public readonly statusCode: number, message: string)
  {
    super(message);
  }
}

/** The name an asset is kept under: lower case letters, digits and dashes */
export function assetStem(name: string): string
{
  return name.replace(/\.[^.]*$/, '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'asset';
}

/** Why these bytes are not an asset of this type, or null when they are */
export function checkAsset(ext: string, bytes: Buffer): string | null
{
  if (bytes.length === 0) return 'empty';
  if (ext === 'png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? null : 'not a PNG';
  if (ext === 'jpg' || ext === 'jpeg') return (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ? null : 'not a JPEG';
  if (ext === 'webp') return (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') ? null : 'not a WebP';
  if (ext === 'svg') return checkSvg(bytes.toString('utf8'));
  return `.${ext} is not taken`;
}

/** Why this SVG is refused, or null. Not a sanitizer: an SVG that could run anything or
 *  load anything is refused whole, as a drawing has no need for either. */
export function checkSvg(svg: string): string | null
{
  const start = svg.replace(/^﻿/, '').replace(/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*/, '');
  if (!/^<svg[\s>]/i.test(start)) return 'not an SVG (it should start with <svg>)';
  const refused: Array<[RegExp, string]> = [
    [/<!DOCTYPE|<!ENTITY/i, 'a DOCTYPE or ENTITY'],
    [/<\?xml-stylesheet/i, 'an xml-stylesheet'],
    [/<\s*(script|foreignObject|iframe|embed|object|audio|video|handler|listener)\b/i, 'an element that can run or embed content'],
    [/\son[a-z]+\s*=/i, 'an event handler attribute'],
    [/javascript\s*:|vbscript\s*:/i, 'a script URL'],
    [/@import/i, 'a CSS @import'],
  ];
  const found = refused.find(([re]) => re.test(svg));
  if (found) return `it has ${found[1]}`;
  // Links only into the file itself (#id) or to an embedded raster image
  const links = [...svg.matchAll(/\b(?:xlink:)?href\s*=\s*["']\s*([^"']*)["']/gi)].map(m => m[1]);
  const outside = links.find(link => !link.startsWith('#') && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(link));
  if (outside !== undefined) return `it links to "${outside.slice(0, 60)}" (only #ids and embedded PNG/JPEG/GIF/WebP images are taken)`;
  const urls = [...svg.matchAll(/url\(\s*["']?\s*([^"')]*)/gi)].map(m => m[1]);
  const outsideUrl = urls.find(u => !u.startsWith('#') && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(u));
  if (outsideUrl !== undefined) return `it loads "${outsideUrl.slice(0, 60)}" in a url() (only #ids are taken)`;
  return null;
}

export class ScriptAssetStore
{
  private get root(): string { return resolve(config.scriptAssets.path); }
  private get urlPrefix(): string { return config.scriptAssets.urlPrefix.replace(/\/+$/, ''); }

  /** Keep `bytes` as an asset of `author` named `name` (its extension says the type) */
  async write(author: string, name: string, bytes: unknown): Promise<ScriptAsset>
  {
    const dir = this.dirOf(author);
    const body = Buffer.isBuffer(bytes) ? bytes : ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
    if (!body) throw new ScriptAssetError(400, 'Send the file itself as the body (application/octet-stream)');
    const ext = (name.match(/\.([a-zA-Z0-9]+)$/)?.[1] ?? '').toLowerCase();
    if (!ASSET_TYPES[ext]) throw new ScriptAssetError(415, `"${name}": only ${Object.keys(ASSET_TYPES).map(e => `.${e}`).join(', ')} files can be assets`);
    if (body.length > config.scriptAssets.maxFileBytes) throw new ScriptAssetError(413, `"${name}" is ${body.length} bytes, an asset can be at most ${config.scriptAssets.maxFileBytes}`);
    const refused = checkAsset(ext, body);
    if (refused) throw new ScriptAssetError(422, `"${name}" is not taken: ${refused}`);

    const hash = createHash('sha256').update(body).digest('hex').slice(0, 12);
    const file = `${assetStem(name)}-${hash}.${ext}`;
    const existing = await this.list(author);
    const same = existing.find(a => a.file === file);
    if (same) return same;
    const used = existing.reduce((total, a) => total + a.bytes, 0);
    if (used + body.length > config.scriptAssets.quotaBytes)
    {
      throw new ScriptAssetError(413, `Your assets would take ${used + body.length} bytes, more than the ${config.scriptAssets.quotaBytes} you have: remove some first`);
    }

    await mkdir(dir, { recursive: true });
    const target = join(dir, file);
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, target);
    return this.describe(author, file, body.length, new Date());
  }

  /** The author's assets, newest first */
  async list(author: string): Promise<ScriptAsset[]>
  {
    const dir = this.dirOf(author);
    const files = await readdir(dir).catch(() => [] as string[]);
    const assets = await Promise.all(files.filter(f => ASSET_FILE.test(f)).map(async (file) =>
    {
      const s = await stat(join(dir, file));
      return this.describe(author, file, s.size, s.mtime);
    }));
    return assets.sort((a, b) => b.modified.localeCompare(a.modified));
  }

  /** The file to serve, or null when there is none */
  async open(author: string, file: string): Promise<{ stream: ReadStream; bytes: number; type: string } | null>
  {
    const m = file.match(ASSET_FILE);
    if (!m || !SAFE_AUTHOR.test(author)) return null;
    const path = join(this.dirOf(author), file);
    const s = await stat(path).catch(() => null);
    if (!s?.isFile()) return null;
    return { stream: createReadStream(path), bytes: s.size, type: ASSET_TYPES[m[3]] };
  }

  /** Remove one of the author's assets. A script that still names it shows it no more. */
  async remove(author: string, file: string): Promise<boolean>
  {
    if (!ASSET_FILE.test(file)) return false;
    const path = join(this.dirOf(author), file);
    const s = await stat(path).catch(() => null);
    if (!s) return false;
    await rm(path, { force: true });
    return true;
  }

  private dirOf(author: string): string
  {
    if (!SAFE_AUTHOR.test(author) || author === '.' || author === '..') throw new ScriptAssetError(400, 'Not a valid author');
    return join(this.root, author.toLowerCase());
  }

  private describe(author: string, file: string, bytes: number, modified: Date): ScriptAsset
  {
    const name = file.match(ASSET_FILE)?.[1] ?? file;
    return { file, name, url: `${this.urlPrefix}/${author.toLowerCase()}/${file}`, bytes, modified: modified.toISOString() };
  }
}

export const scriptAssetStore = new ScriptAssetStore();
