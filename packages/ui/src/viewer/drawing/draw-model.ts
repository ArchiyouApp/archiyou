/**
 * draw-model.ts — from a model to its drawing as SVG. Runs in the worker, or without one.
 */

import type { SceneNodeData } from '@archiyou/core/src/modeler/types';

import { partsOf } from './glb-parts.js';
import { printSvg } from './print-style.js';
import { traceModel } from './trace.js';

export interface DrawModelRequest
{
  glb: ArrayBuffer;
  /** A run's scenegraph: which shapes are hidden. */
  scenegraph?: SceneNodeData | null;
  /** The script's name: it decides which side is yellow. */
  name?: string;
  /** The size of the drawing in its own units. */
  width: number;
  height: number;
}

/** Past this it takes many seconds, and would be solid blue. */
const MAX_TRIANGLES = 1_500_000;

/** The SVG, or null when there are no solids or curves to draw. */
export function drawModel({ glb, scenegraph, name, width, height }: DrawModelRequest): string | null
{
  const parts = partsOf(glb, scenegraph);
  if (parts.solids.reduce((sum, p) => sum + p.tris.length, 0) > MAX_TRIANGLES) return null;
  const drawing = traceModel(parts, width, height);
  return drawing && printSvg(drawing, name ?? '');
}
