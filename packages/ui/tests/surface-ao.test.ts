import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AO_HOOKS, AOPacing } from '../src/viewer/surface-ao';

/*  The occlusion is put into three.js's own shaders by replacing text (surface-ao.ts). When an
    update of three.js changes that text nothing fails: the occlusion just disappears, or the
    model does. These fail instead. */
describe('surface AO: the three.js shaders it hooks into', () =>
{
  const surface = THREE.ShaderLib.standard.fragmentShader;
  const ground = THREE.ShaderLib.shadow;

  it('finds its place in the surface shader, once', () =>
  {
    expect(surface.split(AO_HOOKS.surface)).toHaveLength(2);
    expect(surface).toContain('#include <common>');
    // after the light is summed
    expect(surface.indexOf(AO_HOOKS.surface)).toBeGreaterThan(surface.indexOf('#include <lights_fragment_end>'));
  });

  it('has the functions and variables it uses there', () =>
  {
    const physical = THREE.ShaderChunk.lights_physical_pars_fragment;
    expect(physical).toContain('vec3 computeMultiBounceOcclusion( const in float visibility, const in vec3 albedo )');
    expect(physical).toContain('float computeSpecularOcclusion( const in float dotNV, const in float ambientOcclusion, const in float roughness )');
    ['diffuseContribution', 'specularColorBlended', 'roughness'].forEach(name => expect(physical).toMatch(new RegExp(`\\b${name};`)));
    ['geometryNormal', 'geometryViewDir'].forEach(name => expect(THREE.ShaderChunk.lights_fragment_begin).toContain(`vec3 ${name} =`));
    expect(surface).toContain('varying vec3 vViewPosition;');
    expect(THREE.ShaderChunk.opaque_fragment).toContain('#ifdef OPAQUE');
  });

  it('finds its place in the shader of the ground', () =>
  {
    expect(ground.fragmentShader.split(AO_HOOKS.ground)).toHaveLength(2);
    expect(ground.vertexShader.split(AO_HOOKS.groundVertex)).toHaveLength(2);
    expect(ground.vertexShader).toContain('#include <project_vertex>');
    expect(THREE.ShaderChunk.project_vertex).toContain('vec4 mvPosition');
  });
});

describe('surface AO: pacing on a slow GPU', () =>
{
  const run = (pacing: AOPacing, frames: number, dt: number, moving: boolean) =>
  {
    Array.from({ length: frames }).forEach(() => pacing.next(dt, moving));
    return pacing.strength;
  };

  it('stays on while the view moves when frames are quick', () =>
  {
    const pacing = new AOPacing();
    expect(run(pacing, 100, 1 / 60, true)).toBe(1);
    expect(pacing.slow).toBe(false);
  });

  it('goes off while the view moves when frames are slow, and comes back at rest', () =>
  {
    const pacing = new AOPacing();
    expect(run(pacing, 30, 0.06, true)).toBe(0);
    expect(run(pacing, 5, 1 / 60, false)).toBe(0); // not at the first pause of the hand
    expect(run(pacing, 40, 1 / 60, false)).toBe(1);
    expect(pacing.next(1 / 60, false)).toBe(false); // nothing left to draw
  });

  it('does not take the time between two separate changes for a slow frame', () =>
  {
    const pacing = new AOPacing();
    Array.from({ length: 50 }).forEach(() =>
    {
      pacing.next(2, true);
      pacing.next(1 / 60, false);
    });
    expect(pacing.slow).toBe(false);
    expect(pacing.strength).toBe(1);
  });

  it('does not fade for a single change, slow GPU or not', () =>
  {
    const pacing = new AOPacing();
    run(pacing, 30, 0.06, true);
    run(pacing, 40, 1 / 60, false);
    expect(run(pacing, 1, 1 / 60, true)).toBe(1);
  });

  it('measures again after a reset', () =>
  {
    const pacing = new AOPacing();
    run(pacing, 30, 0.06, true);
    pacing.reset();
    expect(run(pacing, 30, 1 / 60, true)).toBe(1);
  });
});
