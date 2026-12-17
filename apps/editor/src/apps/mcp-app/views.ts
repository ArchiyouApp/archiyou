/**
 * apps/mcp-app/views.ts — the model as the assistant sees it: a sheet of views, drawn in the
 * user's browser after every run and sent to the server, where `look_at_model` hands it to
 * the assistant (apps/server/src/mcp/app/viewer.ts). It is how the assistant checks a script
 * against a photo or a sketch from the conversation, within its own turn.
 *
 * The views are those of the command line (`archiyou run --views`, packages/cli/src/run.ts):
 * named directions, `around` (eight, to find the one a photo was taken from) and `cam:x,y,z`,
 * each a direction from the model to the camera, z up.
 */

import { renderModelThumbnail } from '@archiyou/ui/viewer/model-viewer.js';
import type { RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';

import { glbOf, scenegraphOf } from '../../services/thumbnails';

type Direction = [number, number, number];

const NAMED: Record<string, Direction> = {
  front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1], iso: [-1, -1, 1],
};

/** Eight directions at 45° steps from the front, 30° up (as the command line's `around`). */
const AROUND: Array<{ label: string; direction: Direction }> = [0, 45, 90, 135, 180, 225, 270, 315].map((deg) =>
{
  const a = deg * Math.PI / 180;
  return { label: `${deg}°`, direction: [Math.sin(a), -Math.cos(a), 0.58] as Direction };
});

export const DEFAULT_VIEWS = 'iso,front,right,top';
const MAX_VIEWS = 8;
const TILE = 384;
const COLUMNS = 4;

export interface View
{
  label: string;
  direction: Direction;
}

/** `iso,front,cam:-1,-0.3,0.25` or `around` → views; what it does not know is left out. */
export function parseViews(spec: string | undefined): Array<View>
{
  // The commas inside cam:x,y,z are its coordinates, not separators
  const tokens = (spec || DEFAULT_VIEWS).toLowerCase()
    .replace(/cam:\s*([^,\s]+)\s*,\s*([^,\s]+)\s*,\s*([^,\s]+)/g, 'cam:$1;$2;$3')
    .split(',').map((t) => t.trim()).filter(Boolean);
  const views = tokens.flatMap((token): Array<View> =>
  {
    if (token === 'around') return AROUND;
    if (NAMED[token]) return [{ label: token, direction: NAMED[token] }];
    const numbers = token.startsWith('cam:') ? token.slice(4).split(';').map(Number) : [];
    return numbers.length === 3 && numbers.every(Number.isFinite) && numbers.some((n) => n !== 0)
      ? [{ label: `cam:${numbers.join(',')}`, direction: numbers as Direction }]
      : [];
  });
  return (views.length > 0 ? views : parseViews(DEFAULT_VIEWS)).slice(0, MAX_VIEWS);
}

/** The views of a run's model on one sheet, left to right and then down, as a PNG in base64;
 *  null when it drew nothing. Unlabelled: what each is goes with it as text (a canvas draws
 *  no text in a font the machine lacks, and the page's own may not have loaded). */
export async function renderViewSheet(result: RunnerScriptExecutionResult, views: Array<View>): Promise<string | null>
{
  const glb = glbOf(result);
  if (!glb) return null;
  const scenegraph = scenegraphOf(result);
  const tiles = await views.reduce<Promise<Array<{ image: ImageBitmap | null }>>>(async (done, view) =>
  {
    // One at a time: each makes a WebGL context of its own
    const list = await done;
    const png = await renderModelThumbnail(glb, { size: TILE, direction: view.direction, background: 0xffffff, scenegraph });
    const image = png ? await createImageBitmap(new Blob([png], { type: 'image/png' })) : null;
    return [...list, { image }];
  }, Promise.resolve([]));
  if (tiles.every((t) => !t.image)) return null;

  const columns = Math.min(COLUMNS, tiles.length);
  const rows = Math.ceil(tiles.length / columns);
  const canvas = document.createElement('canvas');
  canvas.width = columns * TILE;
  canvas.height = rows * TILE;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.strokeStyle = '#dddddd';
  tiles.forEach(({ image }, i) =>
  {
    const x = (i % columns) * TILE;
    const y = Math.floor(i / columns) * TILE;
    if (image) g.drawImage(image, x, y, TILE, TILE);
    g.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
  });

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // btoa takes a binary string; built in chunks, as one spread of a large array overflows the stack
  const chunks = Array.from({ length: Math.ceil(bytes.length / 0x8000) }, (_, i) => String.fromCharCode(...bytes.subarray(i * 0x8000, (i + 1) * 0x8000)));
  return btoa(chunks.join(''));
}
