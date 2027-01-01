/**
 * indexed-png.ts — a drawing's pixels as a PNG with a palette.
 *
 * A canvas only writes PNGs in full colour. A drawing has a handful of colours and the
 * blends along its lines: with a palette of at most 256 it looks the same in a fifth of the
 * bytes, which counts on a page with a hundred cards.
 */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_COLORS = 256;
/** Colours closer than this (0–255 per channel) share a place in the palette. */
const ALIKE = 10;

/** The PNG of RGBA pixels, as a canvas gives them. */
export async function encodeIndexedPng(rgba: Uint8ClampedArray, width: number, height: number): Promise<ArrayBuffer>
{
  const { palette, indices } = quantize(rgba);

  // Every row starts with the number of its filter: none, the best for flat areas
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) rows.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 3, 0, 0, 0], 8); // 8 bits per pixel, with a palette

  const parts = [
    new Uint8Array(SIGNATURE),
    chunk('IHDR', header),
    chunk('PLTE', new Uint8Array(palette.flatMap(([r, g, b]) => [r, g, b]))),
    chunk('tRNS', new Uint8Array(palette.map(([, , , a]) => a))),
    chunk('IDAT', await deflate(rows)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  parts.reduce((at, p) => { png.set(p, at); return at + p.length; }, 0);
  return png.buffer;
}

//// PALETTE ////

type Color = [number, number, number, number];

/** A palette, and for every pixel the nearest colour in it. */
function quantize(rgba: Uint8ClampedArray): { palette: Array<Color>; indices: Uint8Array }
{
  // A pixel as one number, whatever the byte order of the machine
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >> 2);
  const counts = new Map<number, { count: number; color: Color }>();
  for (let i = 0; i < pixels.length; i++)
  {
    const known = counts.get(pixels[i]);
    if (known) known.count++;
    else counts.set(pixels[i], { count: 1, color: [rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], rgba[4 * i + 3]] });
  }

  const colors = [...counts.values()].sort((a, b) => b.count - a.count).map(({ color }) => color);
  const palette = paletteOf(colors, ALIKE);

  const places = new Map([...counts].map(([key, { color }]): [number, number] => [key, nearest(palette, color)]));
  const indices = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) indices[i] = places.get(pixels[i])!;
  return { palette, indices };
}

/** From the most used colour on, each that is not like one already there. With too many for the
 *  palette the measure of alike is wider, or the rare ones would all be far off. */
function paletteOf(colors: Array<Color>, alike: number): Array<Color>
{
  const palette = colors.reduce<Array<Color>>((all, color) =>
    all.length <= MAX_COLORS && all.every(c => difference(c, color) > alike) ? [...all, color] : all, []);
  return palette.length <= MAX_COLORS ? palette : paletteOf(colors, alike * 1.4);
}

function nearest(palette: Array<Color>, color: Color): number
{
  return palette.reduce((best, c, i) =>
  {
    const d = difference(c, color);
    return d < best.d ? { i, d } : best;
  }, { i: 0, d: Infinity }).i;
}

/** The largest difference of a channel, as it shows: a colour that is nearly transparent hardly counts. */
function difference(a: Color, b: Color): number
{
  const channel = (i: number): number => Math.abs(a[i] * a[3] - b[i] * b[3]) / 255;
  return Math.max(channel(0), channel(1), channel(2), Math.abs(a[3] - b[3]));
}

//// FILE ////

async function deflate(data: Uint8Array): Promise<Uint8Array>
{
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Length, name, data and a checksum over the last two. */
function chunk(name: string, data: Uint8Array): Uint8Array
{
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set([...name].map(c => c.charCodeAt(0)), 4);
  bytes.set(data, 8);
  view.setUint32(8 + data.length, crc32(bytes.subarray(4, 8 + data.length)));
  return bytes;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) =>
  Array.from({ length: 8 }).reduce<number>(c => (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1, n));

function crc32(bytes: Uint8Array): number
{
  return (bytes.reduce((crc, byte) => CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
}
