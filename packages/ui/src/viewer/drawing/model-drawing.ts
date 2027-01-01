/**
 * model-drawing.ts — the picture of a model on its cards: script thumbnails and social cards.
 *
 * The model is drawn as an SVG in a worker, since a large one takes a second, and stored as
 * a PNG: an SVG of a detailed model is several times larger and slow to paint in a page full
 * of cards. The picture is transparent, so it sits on any card. The steps: glb-parts.ts (what
 * is visible) → trace.ts (what is seen where) → print-style.ts (the look).
 */

import type { SceneNodeData } from '@archiyou/core/src/modeler/types';

import type { DrawModelRequest } from './draw-model.js';
import type { DrawingAnswer } from './drawing.worker.js';
import { encodeIndexedPng } from './indexed-png.js';

export interface PictureSize
{
  width: number;
  height: number;
}

/** A script's thumbnail: the 16:10 of a card, sharp at twice its width. */
export const THUMBNAIL_SIZE: PictureSize = { width: 768, height: 480 };
/** On a social card: twice the room it has there (apps/server SocialCard.ts PICTURE). */
export const CARD_PICTURE_SIZE: PictureSize = { width: 1328, height: 1124 };

export interface ModelDrawingOptions extends PictureSize
{
  /** Which shapes are hidden: a run's scenegraph, or the editor's with its eye toggles. */
  scenegraph?: SceneNodeData | null;
  /** The script's name: it decides which side of the model is yellow. */
  name?: string;
}

/** All drawings are this many units wide, so lines are as thick in every picture. */
const DRAWING_WIDTH = 640;
/** A worker that takes longer than this is stopped: no picture is worth it. */
const TIMEOUT_MS = 30_000;
/** Without work for this long the worker goes, and its memory with it. */
const IDLE_MS = 20_000;

/** The PNG of a model, or null when there is nothing to draw or drawing is not possible here. */
export async function renderModelDrawing(glb: ArrayBuffer, { width, height, scenegraph, name }: ModelDrawingOptions): Promise<ArrayBuffer | null>
{
  try
  {
    const svg = await draw({ glb, scenegraph, name, width: DRAWING_WIDTH, height: DRAWING_WIDTH * height / width });
    return svg ? await toPng(svg, width, height) : null;
  }
  catch (err)
  {
    console.warn('renderModelDrawing(): failed:', err);
    return null;
  }
}

//// WORKER ////

interface Job
{
  resolve: (svg: string | null) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let lastId = 0;
const jobs = new Map<number, Job>();

async function draw(request: DrawModelRequest): Promise<string | null>
{
  try
  {
    return await drawInWorker(request);
  }
  catch (err)
  {
    if (!(err instanceof NoWorkerError)) throw err;
    const { drawModel } = await import('./draw-model.js');
    return drawModel(request);
  }
}

/** There is no worker to be had here, which says nothing about the model. */
class NoWorkerError extends Error {}

function drawInWorker(request: DrawModelRequest): Promise<string | null>
{
  const target = startWorker();
  const id = ++lastId;
  clearTimeout(idleTimer);
  return new Promise<string | null>((resolve, reject) =>
  {
    const timer = setTimeout(() => stopWorker(new Error('the drawing took too long')), TIMEOUT_MS);
    const done = (): void =>
    {
      clearTimeout(timer);
      jobs.delete(id);
      if (jobs.size === 0) idleTimer = setTimeout(() => stopWorker(), IDLE_MS);
    };
    jobs.set(id, { resolve: (svg) => { done(); resolve(svg); }, reject: (err) => { done(); reject(err); } });
    try
    {
      // Copied, not transferred: the model is still the caller's
      target.postMessage({ id, ...request });
    }
    catch (err)
    {
      jobs.get(id)?.reject(err as Error);
    }
  });
}

function startWorker(): Worker
{
  if (worker) return worker;
  try
  {
    worker = new Worker(new URL('./drawing.worker.ts', import.meta.url), { type: 'module' });
  }
  catch (err)
  {
    throw new NoWorkerError((err as Error).message);
  }
  worker.onmessage = ({ data }: MessageEvent<DrawingAnswer>) =>
  {
    const job = jobs.get(data.id);
    if (data.error !== undefined) job?.reject(new Error(data.error));
    else job?.resolve(data.svg ?? null);
  };
  // Not from a drawing, which answers with its error: the worker itself did not load
  worker.onerror = event => stopWorker(new NoWorkerError(event.message));
  return worker;
}

function stopWorker(reason?: Error): void
{
  worker?.terminate();
  worker = null;
  [...jobs.values()].forEach(job => job.reject(reason ?? new Error('the drawing was stopped')));
  clearTimeout(idleTimer);
}

//// PNG ////

/** Only a page can paint an SVG, not a worker: some 10 to 50 ms. */
async function toPng(svg: string, width: number, height: number): Promise<ArrayBuffer | null>
{
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try
  {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    return await encodeIndexedPng(context.getImageData(0, 0, width, height).data, width, height);
  }
  finally
  {
    URL.revokeObjectURL(url);
  }
}
