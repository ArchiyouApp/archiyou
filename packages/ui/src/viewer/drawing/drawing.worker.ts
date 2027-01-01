/**
 * drawing.worker.ts — draws models off the main thread, one after the other (model-drawing.ts).
 */

import { drawModel, type DrawModelRequest } from './draw-model.js';

export interface DrawingAnswer
{
  id: number;
  svg?: string | null;
  error?: string;
}

self.onmessage = ({ data }: MessageEvent<DrawModelRequest & { id: number }>): void =>
{
  const answer = (a: Omit<DrawingAnswer, 'id'>): void => (self as unknown as Worker).postMessage({ id: data.id, ...a });
  try
  {
    answer({ svg: drawModel(data) });
  }
  catch (err)
  {
    answer({ error: (err as Error)?.message ?? String(err) });
  }
};
