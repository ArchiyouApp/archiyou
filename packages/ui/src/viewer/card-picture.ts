/**
 * card-picture.ts — the model as a configurator's social card shows it.
 *
 * The card (apps/server SocialCard.ts) is dark, and the model stands on it taken apart:
 * yellow lines, purple faces in three flat tones, and what is behind them drawn faintly.
 * One recipe for every model, with nothing to set per script: a fixed isometric camera, the
 * model fitted to the frame, thinner lines the more parts there are, and layers that open by
 * themselves (explode-layers.ts).
 *
 * Like renderModelThumbnail() it is drawn off screen from a run's GLB, with a renderer of its
 * own, and resolves to null when there is nothing to show: no solids, or no WebGL.
 */

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

import type { SceneNodeData } from '@archiyou/core/src/modeler/types';

import { explodeOffsets } from './explode-layers.js';
import { hideByScenegraph } from './model-viewer.js';

/** Twice the room the card has for it (SocialCard.ts PICTURE), for a clean edge. */
export const CARD_PICTURE_WIDTH = 1328;
export const CARD_PICTURE_HEIGHT = 1124;

const COLORS = {
  line: '#ffe200',   // colorAccent
  behind: '#4d3a86',
  top: '#49308a',
  left: '#1f1140',
  right: '#301c5e',
};
const VIEW_DIRECTION = new THREE.Vector3(1, -1, 0.82).normalize();
const LINE_WIDTH = 7.7;
/** Edges sharper than this are drawn; flatter ones belong to a curved surface. */
const EDGE_ANGLE = 25;
/** Parts smaller than this part of the model (screws, nails) would only be specks. */
const SPECK = 0.025;
/** Past this the drawing takes seconds on the main thread, and would be solid yellow. */
const MAX_TRIANGLES = 400_000;

/** One mesh of the model, in world coordinates, without an index. */
interface Part
{
  geometry: THREE.BufferGeometry;
  group: number;
}

export async function renderCardPicture(glb: ArrayBuffer, scenegraph?: SceneNodeData | null): Promise<ArrayBuffer | null>
{
  const disposables: Array<{ dispose(): void }> = [];
  try
  {
    const model = await loadModel(glb, scenegraph, disposables);
    const parts = partsOf(model);
    disposables.push(...parts.map(p => p.geometry));
    if (parts.length === 0 || triangles(parts) > MAX_TRIANGLES) return null;

    takeApart(parts);
    const { shown, camera, unitsPerPixel } = frame(parts);
    if (shown.length === 0) return null;

    const width = LINE_WIDTH * THREE.MathUtils.clamp(1 - Math.log10(Math.max(shown.length, 10) / 10) * 0.3, 0.55, 1);
    const scene = new THREE.Scene();
    scene.add(...drawing(shown, camera, width, unitsPerPixel, disposables));
    return await render(scene, camera);
  }
  catch (err)
  {
    console.warn('renderCardPicture(): failed:', err);
    return null;
  }
  finally
  {
    disposables.forEach(d => d.dispose());
  }
}

//// MODEL ////

async function loadModel(glb: ArrayBuffer, scenegraph: SceneNodeData | null | undefined, disposables: Array<{ dispose(): void }>): Promise<THREE.Object3D>
{
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  loader.setDRACOLoader(draco);
  disposables.push(draco);

  const gltf = await new Promise<GLTF>((resolve, reject) => loader.parse(glb, '', resolve, reject));
  const root = gltf.scene.children.find(c => !c.userData.isViewerHelper) ?? gltf.scene;
  // As the viewer: what the run hid, or without a run what the GLB says the script hid.
  if (scenegraph) hideByScenegraph(root, scenegraph);
  else gltf.scene.traverse((node) => { if (node.userData.defaultVisible === false) node.visible = false; });
  gltf.scene.updateMatrixWorld(true);
  return gltf.scene;
}

function meshesOf(node: THREE.Object3D): Array<THREE.Mesh>
{
  if (!node.visible) return [];
  const mesh = node as THREE.Mesh;
  return [...(mesh.isMesh && mesh.geometry?.attributes?.position ? [mesh] : []), ...node.children.flatMap(meshesOf)];
}

/** Every visible mesh, with the group it moves in: the children of the first node that has
 *  more than one with something to show. */
function partsOf(model: THREE.Object3D): Array<Part>
{
  const filled = (node: THREE.Object3D) => node.children.filter(c => meshesOf(c).length > 0);
  const split = (node: THREE.Object3D): Array<THREE.Object3D> =>
  {
    const children = node.visible ? filled(node) : [];
    return children.length === 0 ? [node] : children.length === 1 ? split(children[0]) : children;
  };

  return split(model).flatMap((node, group) => meshesOf(node).map((mesh) =>
  {
    const source = new THREE.BufferGeometry().setAttribute('position', mesh.geometry.attributes.position);
    source.setIndex(mesh.geometry.index);
    const geometry = (source.index ? source.toNonIndexed() : source.clone()).applyMatrix4(mesh.matrixWorld);
    geometry.computeVertexNormals(); // without an index: one normal per face
    geometry.computeBoundingBox();
    return { geometry, group };
  }));
}

function triangles(parts: Array<Part>): number
{
  return parts.reduce((sum, p) => sum + p.geometry.attributes.position.count / 3, 0);
}

function takeApart(parts: Array<Part>): void
{
  const groups = Array.from({ length: Math.max(...parts.map(p => p.group)) + 1 }, (_, i) =>
    ({ positions: parts.filter(p => p.group === i).map(p => p.geometry.attributes.position.array) }));
  const offsets = explodeOffsets(groups);
  parts.forEach(({ geometry, group }) =>
  {
    const { x, y, z } = offsets[group];
    geometry.translate(x, y, z); // moves the bounding box along
  });
}

//// PICTURE ////

/** The camera that fits the parts worth drawing in the frame, as they project. */
function frame(parts: Array<Part>): { shown: Array<Part>; camera: THREE.OrthographicCamera; unitsPerPixel: number }
{
  const box = parts.reduce((b, p) => b.union(p.geometry.boundingBox!), new THREE.Box3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-6);
  const size = new THREE.Vector3();
  const shown = parts.filter(p => p.geometry.boundingBox!.getSize(size).length() > radius * SPECK);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, radius * 0.01, radius * 12);
  camera.up.set(0, 0, 1);
  camera.position.copy(center).addScaledVector(VIEW_DIRECTION, radius * 5);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);

  const toView = camera.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  const seen = new THREE.Box3();
  shown.forEach(({ geometry }) =>
  {
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) seen.expandByPoint(v.fromBufferAttribute(position, i).applyMatrix4(toView));
  });
  const extent = seen.getSize(new THREE.Vector3());
  const middle = seen.getCenter(new THREE.Vector3());
  const ratio = CARD_PICTURE_WIDTH / CARD_PICTURE_HEIGHT;
  const half = Math.max(extent.x, extent.y * ratio) / 2 * 1.03;
  Object.assign(camera, {
    left: middle.x - half, right: middle.x + half, top: middle.y + half / ratio, bottom: middle.y - half / ratio,
  });
  camera.updateProjectionMatrix();
  return { shown, camera, unitsPerPixel: 2 * half / CARD_PICTURE_WIDTH };
}

/** Everything in a few draws, whatever the number of parts: the faces, the lines behind them,
 *  the lines in front, and an outline around what is round. */
function drawing(parts: Array<Part>, camera: THREE.Camera, width: number, unitsPerPixel: number, disposables: Array<{ dispose(): void }>): Array<THREE.Object3D>
{
  const edges = parts.map(({ geometry }) => edgesOf(geometry, EDGE_ANGLE));
  // More edges at a finer angle: a curved surface, which has no line where it turns away.
  const round = parts.filter(({ geometry }, i) => edgesOf(geometry, 1).length > edges[i].length);

  const faces = new THREE.BufferGeometry();
  faces.setAttribute('position', new THREE.BufferAttribute(concat(parts.map(p => p.geometry.attributes.position.array)), 3));
  faces.setAttribute('color', new THREE.BufferAttribute(tones(concat(parts.map(p => p.geometry.attributes.normal.array)), camera), 3));
  const fill = new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 1.5,
  });
  disposables.push(faces, fill);

  const lines = concat(edges);
  const drawLines = (color: string, linewidth: number, behind: boolean): Array<THREE.Object3D> =>
  {
    if (lines.length === 0) return [];
    const geometry = new LineSegmentsGeometry().setPositions(lines);
    const material = new LineMaterial({ linewidth, depthTest: !behind, depthWrite: !behind });
    material.color = asIs(color);
    material.resolution.set(CARD_PICTURE_WIDTH, CARD_PICTURE_HEIGHT);
    disposables.push(geometry, material);
    const object = new LineSegments2(geometry, material);
    object.renderOrder = behind ? 1 : 2;
    return [object];
  };

  return [
    new THREE.Mesh(faces, fill),
    ...drawLines(COLORS.behind, width * 0.6, true),
    ...drawLines(COLORS.line, width, false),
    ...(round.length ? [outline(round, width * 0.8 * unitsPerPixel, disposables)] : []),
  ];
}

/** The inverted hull: back faces pushed out along their normals, peeking out around the
 *  front ones exactly where the surface turns away. */
function outline(parts: Array<Part>, distance: number, disposables: Array<{ dispose(): void }>): THREE.Mesh
{
  const geometry = new THREE.BufferGeometry();
  const normals = concat(parts.map(p => p.geometry.attributes.normal.array));
  const positions = concat(parts.map(p => p.geometry.attributes.position.array)).map((x, i) => x + normals[i] * distance);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.MeshBasicMaterial({ color: asIs(COLORS.line), side: THREE.BackSide });
  disposables.push(geometry, material);
  return new THREE.Mesh(geometry, material);
}

function edgesOf(geometry: THREE.BufferGeometry, angle: number): ArrayLike<number>
{
  const edges = new THREE.EdgesGeometry(geometry, angle);
  const positions = edges.attributes.position?.array ?? [];
  edges.dispose();
  return positions;
}

/** One of three flat tones per face: level and sloping faces, and the two sides in view. */
function tones(normals: Float32Array, camera: THREE.Camera): Float32Array
{
  const [top, left, right] = [COLORS.top, COLORS.left, COLORS.right].map(c => asIs(c).toArray());
  const toRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const colors = new Float32Array(normals.length);
  for (let i = 0; i < normals.length; i += 3)
  {
    const side = normals[i] * toRight.x + normals[i + 1] * toRight.y + normals[i + 2] * toRight.z;
    colors.set(normals[i + 2] > 0.3 ? top : side < 0 ? left : right, i);
  }
  return colors;
}

/** A colour that comes out of the canvas as written: the renderer converts nothing. */
function asIs(color: string): THREE.Color
{
  return new THREE.Color().setStyle(color, THREE.LinearSRGBColorSpace);
}

function concat(arrays: Array<ArrayLike<number>>): Float32Array
{
  const all = new Float32Array(arrays.reduce((sum, a) => sum + a.length, 0));
  arrays.reduce((at, a) => { all.set(a, at); return at + a.length; }, 0);
  return all;
}

async function render(scene: THREE.Scene, camera: THREE.Camera): Promise<ArrayBuffer | null>
{
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  try
  {
    renderer.setPixelRatio(1);
    renderer.setSize(CARD_PICTURE_WIDTH, CARD_PICTURE_HEIGHT, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.render(scene, camera);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob ? await blob.arrayBuffer() : null;
  }
  finally
  {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
