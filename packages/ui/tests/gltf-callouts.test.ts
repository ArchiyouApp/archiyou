import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';

// the editor app's settings and state are not a dependency of this package: stand-ins
vi.mock('@archiyou/editor/src/settings', () => ({
  DIMENSION_LINE_COLOR: 0x000000, DIMENSION_ARROW_LENGTH: 1, DIMENSION_ARROW_RADIUS: 0.3,
}));
vi.mock('@archiyou/editor/src/state/workspace', () => ({
  executionResult: { get: () => null }, scriptModelUnits: { get: () => 'mm' },
}));

import { applyAnnotations } from '../src/viewer/gltf-annotations';

/** Callouts in the run's annotations reach the viewer as callouts, not as labels or dimensions */
describe('applyAnnotations: callouts', () =>
{
  const gltf = { parser: { json: {} } } as any;

  it('parses a callout with its anchor, target, side, layout and wrapping', async () =>
  {
    const { htmlLabels, callouts } = await applyAnnotations(gltf, new THREE.Group(), [
      { type: 'callout', position: [1, 2, 3], value: 'Zinc gutter', target: 'arrow', side: 'left',
        layout: 'columns', maxWidth: 12, class: 'roof' },
    ] as any);

    expect(htmlLabels).toHaveLength(0);
    expect(callouts).toHaveLength(1);
    const c = callouts[0]!;
    expect(c.text).toBe('Zinc gutter');
    expect(c.anchorLocal.toArray()).toEqual([1, 2, 3]);
    expect(c.target).toBe('arrow');
    expect(c.side).toBe('left');
    expect(c.layout).toBe('columns');
    expect(c.maxWidth).toBe(12);
    expect(c.class).toBe('roof');
  });

  it('defaults to a dot, either side and the radial layout', async () =>
  {
    const { callouts } = await applyAnnotations(gltf, new THREE.Group(), [
      { type: 'callout', position: [0, 0, 0], value: 'x' },
    ] as any);
    expect(callouts[0]).toMatchObject({ target: 'dot', side: 'auto', layout: 'radial', maxWidth: null });
  });

  it('keeps callouts apart from labels', async () =>
  {
    const { htmlLabels, callouts } = await applyAnnotations(gltf, new THREE.Group(), [
      { type: 'label', position: [0, 0, 0], value: 'A' },
      { type: 'callout', position: [0, 0, 0], value: 'B' },
    ] as any);
    expect(htmlLabels.map((l) => l.text)).toEqual(['A']);
    expect(callouts.map((c) => c.text)).toEqual(['B']);
  });
});
