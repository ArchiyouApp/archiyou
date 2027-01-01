/**
 * glb-parts.ts — what a drawing needs of a model: its triangles and curves in world coordinates.
 *
 * Read straight from the GLB, without three.js: this runs in the drawing worker, and the
 * exporter writes plain files (one buffer, no compression). Only what is visible comes out.
 */

import type { SceneNodeData } from '@archiyou/core/src/modeler/types';

export type Vec3 = [number, number, number];
export type Triangle = [number, number, number];

/** One surface mesh: its points, each once, and triangles of indices into them. */
export interface SolidPart
{
  verts: Array<Vec3>;
  tris: Array<Triangle>;
  /** 1 is solid, less lets the parts behind it through. */
  alpha: number;
}

export interface ModelParts
{
  solids: Array<SolidPart>;
  /** Lines and curves of the model itself, as polylines. */
  curves: Array<Array<Vec3>>;
}

interface GltfNode
{
  children?: Array<number>;
  mesh?: number;
  matrix?: Array<number>;
  translation?: Array<number>;
  rotation?: Array<number>;
  scale?: Array<number>;
  extras?: { defaultVisible?: boolean };
}

interface GltfPrimitive
{
  attributes: { POSITION?: number };
  indices?: number;
  mode?: number;
  material?: number;
}

interface Gltf
{
  scene?: number;
  scenes: Array<{ nodes?: Array<number> }>;
  nodes: Array<GltfNode>;
  meshes?: Array<{ primitives: Array<GltfPrimitive> }>;
  accessors: Array<{ bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }>;
  bufferViews: Array<{ byteOffset?: number; byteStride?: number }>;
  materials?: Array<{ pbrMetallicRoughness?: { baseColorFactor?: Array<number> } }>;
}

type Matrix = Array<number>;
type NumberArray = Float32Array | Uint32Array | Uint16Array | Uint8Array;

const GLB_MAGIC = 0x46546c67;
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const ARRAY_TYPES = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array } as const;
const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const MODE = { lines: 1, loop: 2, strip: 3, triangles: 4 };

/** The visible parts of a GLB. What the run hid comes from the scenegraph, as in the viewer;
 *  without one, from what the GLB itself says the script hid. */
export function partsOf(glb: ArrayBuffer, scenegraph?: SceneNodeData | null): ModelParts
{
  const { json, start } = open(glb);
  const parts: ModelParts = { solids: [], curves: [] };

  const visit = (index: number, parent: Matrix, graph: SceneNodeData | undefined): void =>
  {
    const node = json.nodes[index];
    if (scenegraph ? graph?.style?.visible === false : node.extras?.defaultVisible === false) return;

    const matrix = multiply(parent, localMatrix(node));
    const primitives = node.mesh === undefined ? [] : json.meshes?.[node.mesh]?.primitives ?? [];
    primitives.forEach(p => addPrimitive(json, glb, start, p, matrix, parts));

    // The graph has a node for every object, not for the meshes under it
    const children = node.children ?? [];
    const objects = children.filter(i => json.nodes[i].mesh === undefined);
    children.forEach(i => visit(i, matrix, graph?.children?.[objects.indexOf(i)]));
  };

  (json.scenes[json.scene ?? 0]?.nodes ?? []).forEach((index, i) => visit(index, IDENTITY, i === 0 ? scenegraph ?? undefined : undefined));
  return parts;
}

function open(glb: ArrayBuffer): { json: Gltf; start: number }
{
  const view = new DataView(glb);
  if (glb.byteLength < 28 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error('partsOf(): not a GLB');
  const length = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, length))) as Gltf;
  return { json, start: 20 + length + 8 };
}

function addPrimitive(json: Gltf, glb: ArrayBuffer, start: number, primitive: GltfPrimitive, matrix: Matrix, parts: ModelParts): void
{
  if (primitive.attributes.POSITION === undefined) return;
  const mode = primitive.mode ?? MODE.triangles;
  if (!Object.values(MODE).includes(mode)) return;

  const position = readAccessor(json, glb, start, primitive.attributes.POSITION);
  const index = primitive.indices === undefined ? null : readAccessor(json, glb, start, primitive.indices);
  const count = index?.length ?? position.length / 3;

  if (mode !== MODE.triangles)
  {
    const points = Array.from({ length: count }, (_, i) => pointAt(position, index ? index[i] : i, matrix));
    if (mode === MODE.lines) parts.curves.push(...points.filter((_, i) => i % 2 === 0 && i + 1 < count).map((p, i) => [p, points[2 * i + 1]]));
    else if (count > 1) parts.curves.push(mode === MODE.loop ? [...points, points[0]] : points);
    return;
  }

  // The file has a point per face at every corner: here they are one, so faces know their neighbours
  const verts: Array<Vec3> = [];
  const seen = new Map<string, number>();
  const at = Array.from({ length: position.length / 3 }, (_, i) =>
  {
    const p = pointAt(position, i, matrix);
    const key = `${Math.round(p[0] * 1e3)},${Math.round(p[1] * 1e3)},${Math.round(p[2] * 1e3)}`;
    const known = seen.get(key);
    if (known !== undefined) return known;
    seen.set(key, verts.length);
    return verts.push(p) - 1;
  });
  const corner = (i: number): number => at[index ? index[i] : i];
  const tris = Array.from({ length: Math.floor(count / 3) }, (_, i): Triangle => [corner(3 * i), corner(3 * i + 1), corner(3 * i + 2)])
    .filter(([a, b, c]) => a !== b && b !== c && a !== c);
  if (tris.length === 0) return;

  const alpha = json.materials?.[primitive.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor?.[3] ?? 1;
  parts.solids.push({ verts, tris, alpha });
}

function readAccessor(json: Gltf, glb: ArrayBuffer, start: number, index: number): NumberArray
{
  const accessor = json.accessors[index];
  const view = json.bufferViews[accessor.bufferView ?? -1];
  const ArrayType = ARRAY_TYPES[accessor.componentType as keyof typeof ARRAY_TYPES];
  const size = COMPONENTS[accessor.type];
  if (!view || !ArrayType || !size) throw new Error('partsOf(): this GLB is compressed or uses an unknown number type');

  const offset = start + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const itemBytes = size * ArrayType.BYTES_PER_ELEMENT;
  const step = view.byteStride ?? itemBytes;
  const bytes = new Uint8Array(accessor.count * itemBytes);
  const source = new Uint8Array(glb);
  if (step === itemBytes) bytes.set(source.subarray(offset, offset + bytes.length));
  // Positions and normals may take turns in one buffer
  else for (let i = 0; i < accessor.count; i++) bytes.set(source.subarray(offset + i * step, offset + i * step + itemBytes), i * itemBytes);
  return new ArrayType(bytes.buffer);
}

function pointAt(position: NumberArray, i: number, m: Matrix): Vec3
{
  const [x, y, z] = [position[3 * i], position[3 * i + 1], position[3 * i + 2]];
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function multiply(a: Matrix, b: Matrix): Matrix
{
  return a.map((_, i) =>
  {
    const [column, row] = [(i >> 2) * 4, i & 3];
    return a[row] * b[column] + a[row + 4] * b[column + 1] + a[row + 8] * b[column + 2] + a[row + 12] * b[column + 3];
  });
}

function localMatrix(node: GltfNode): Matrix
{
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [a, b, c] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    tx, ty, tz, 1,
  ];
}
