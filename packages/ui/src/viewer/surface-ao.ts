import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 *  Ambient occlusion for the model's surfaces: soft darkening where parts meet, in corners and
 *  under legs.
 *
 *  The usual passes (N8AO, and the GTAOPass three.js had until r188) draw the scene to a texture
 *  and darken that picture. That breaks or fades the edge lines and greys the background. Here
 *  the picture is drawn straight to the canvas, with its anti-aliasing, as without occlusion:
 *
 *   1. only the surfaces are drawn, at half size, to a texture with their normal and depth
 *   2. the occlusion is worked out from that and blurred, minding depth and normal
 *   3. the surface materials read it and darken their ambient light, and their direct light a bit
 *
 *  Lines, grid, labels and gizmo have other materials and never see it. Step 3 hooks into
 *  three.js's own shaders by text: tests/surface-ao.test.ts fails when an update changes them.
 */

/** The layer the surfaces of step 1 are on; nothing else in the viewer uses layers */
const AO_LAYER = 30;

/** Size of the occlusion texture against the canvas. Smaller is not faster on the GPUs tried. */
const AO_SCALE = 0.5;
const AO_SAMPLES = 10;
/** How far a surface darkens another one, as part of the model's diagonal */
const AO_RADIUS = 0.15;
/** Strength. High, because light materials get much of it back: they bounce light into corners */
const AO_POWER = 4.5;
/** The part of the occlusion that direct light gets too: not physical, but it is what makes
 *  contacts read on the sunny side */
const AO_DIRECT = 0.65;
/** How dark the ground gets where the model stands on it */
const AO_GROUND = 0.35;

// Normal and depth share one half float texture. A half float is too coarse for the depth of a
// house (steps of a centimetre or two), so depth is kept in two parts.
const PACK_GLSL = /* glsl */`
  vec2 ayPackNormal(vec3 n)
  {
    n /= abs(n.x) + abs(n.y) + abs(n.z);
    return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  }
  vec3 ayUnpackNormal(vec2 e)
  {
    vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
    float t = max(-n.z, 0.0);
    n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);
    return normalize(n);
  }
  vec2 ayPackDepth(float d)
  {
    float unit = exp2(floor(log2(d)) - 9.0);
    float coarse = floor(d / unit) * unit;
    return vec2(coarse, d - coarse);
  }
`;

const SURFACE_VERTEX = /* glsl */`
  #include <common>
  #include <batching_pars_vertex>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vAyNormal;
  varying vec3 vAyPosition;
  void main()
  {
    #include <batching_vertex>
    #include <beginnormal_vertex>
    #include <morphinstance_vertex>
    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    vAyNormal = transformedNormal;
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    #include <logdepthbuf_vertex>
    vAyPosition = mvPosition.xyz;
  }
`;

const SURFACE_FRAGMENT = /* glsl */`
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uDepthScale;
  varying vec3 vAyNormal;
  varying vec3 vAyPosition;
  ${PACK_GLSL}
  void main()
  {
    #include <logdepthbuf_fragment>
    // A mesh without normals is drawn flat: take the normal of the triangle
    vec3 n = dot(vAyNormal, vAyNormal) > 1e-8
      ? normalize(vAyNormal) * (gl_FrontFacing ? 1.0 : -1.0)
      : normalize(cross(dFdx(vAyPosition), dFdy(vAyPosition)));
    gl_FragColor = vec4(ayPackNormal(n), ayPackDepth(max(-vAyPosition.z / uDepthScale, 1e-4)));
  }
`;

const QUAD_VERTEX = /* glsl */`
  varying vec2 vUv;
  void main()
  {
    vUv = uv;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }
`;

const OCCLUSION_FRAGMENT = /* glsl */`
  uniform sampler2D tSurface;
  uniform vec4 uProjection; // half the view at depth 1 (xy), or at any depth when orthographic (zw)
  uniform bool uOrtho;
  uniform float uRadius;
  varying vec2 vUv;
  ${PACK_GLSL}
  vec3 positionAt(vec2 uv, float depth)
  {
    vec2 ndc = uv * 2.0 - 1.0;
    return vec3(uOrtho ? ndc * uProjection.zw : ndc * uProjection.xy * depth, -depth);
  }
  void main()
  {
    vec4 surface = texture2D(tSurface, vUv);
    float depth = surface.z + surface.w;
    if (depth == 0.0)
    {
      gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0);
      return;
    }
    vec3 p = positionAt(vUv, depth);
    vec3 n = ayUnpackNormal(surface.xy);
    vec2 reach = 0.5 * uRadius / (uOrtho ? uProjection.zw : uProjection.xy * depth);
    float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float sum = 0.0;
    for (int i = 0; i < ${AO_SAMPLES}; i++)
    {
      float t = (float(i) + 0.5) / float(${AO_SAMPLES});
      float angle = turn + float(i) * 2.3999632;
      vec2 uv = vUv + vec2(cos(angle), sin(angle)) * reach * t;
      if (any(notEqual(uv, clamp(uv, 0.0, 1.0)))) continue; // not in the picture: not known
      vec2 other = texture2D(tSurface, uv).zw;
      float otherDepth = other.x + other.y;
      if (otherDepth == 0.0) continue;
      vec3 d = positionAt(uv, otherDepth) - p;
      float dd = dot(d, d);
      float near = max(0.0, 1.0 - dd / (uRadius * uRadius));
      sum += near * near * max(0.0, dot(d, n) - 0.0008 * depth) / sqrt(dd + 1e-9) * (0.35 + t);
    }
    float open = clamp(1.0 - 2.4 * sum / float(${AO_SAMPLES}), 0.0, 1.0);
    gl_FragColor = vec4(pow(open, ${AO_POWER.toFixed(2)}), depth, 0.0, 1.0);
  }
`;

const BLUR_FRAGMENT = /* glsl */`
  uniform sampler2D tOcclusion;
  uniform sampler2D tSurface;
  uniform vec2 uStep;
  varying vec2 vUv;
  ${PACK_GLSL}
  void main()
  {
    vec2 center = texture2D(tOcclusion, vUv).xy;
    vec3 n = ayUnpackNormal(texture2D(tSurface, vUv).xy);
    float sum = center.x;
    float weights = 1.0;
    for (int i = -4; i <= 4; i++)
    {
      if (i == 0) continue;
      vec2 uv = vUv + uStep * float(i);
      vec2 other = texture2D(tOcclusion, uv).xy;
      float w = exp(-float(i * i) * 0.09)
        * step(abs(other.y - center.y), 0.012 * center.y)
        * step(0.9, dot(n, ayUnpackNormal(texture2D(tSurface, uv).xy)));
      sum += other.x * w;
      weights += w;
    }
    gl_FragColor = vec4(sum / weights, center.y, 0.0, 1.0);
  }
`;

/** Reads the occlusion at a pixel, from the texels nearest in depth: at half size, those of
 *  another part next to it would leave a halo along every outline */
const READ_GLSL = /* glsl */`
  uniform sampler2D tAyOcclusion;
  uniform vec2 uAySize;
  uniform vec2 uAyCanvas;
  uniform float uAyDepthScale;
  uniform float uAyStrength;
  float ayOcclusion(float viewDepth)
  {
    if (uAyStrength <= 0.0) return 1.0;
    float depth = viewDepth / uAyDepthScale;
    vec2 at = gl_FragCoord.xy / uAyCanvas * uAySize - 0.5;
    vec2 f = fract(at);
    ivec2 corner = ivec2(floor(at));
    float sum = 0.0;
    float weights = 0.0;
    for (int y = 0; y < 2; y++)
    for (int x = 0; x < 2; x++)
    {
      vec2 texel = texelFetch(tAyOcclusion, clamp(corner + ivec2(x, y), ivec2(0), ivec2(uAySize) - 1), 0).xy;
      float w = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y) + 0.001;
      w /= 0.0005 + abs(texel.y - depth) / depth;
      sum += texel.x * w;
      weights += w;
    }
    return mix(1.0, sum / weights, uAyStrength);
  }
`;

/** The places in three.js's shaders that step 3 hooks into */
export const AO_HOOKS = {
  /** MeshStandardMaterial, fragment: after the light is summed, before it is put out */
  surface: '#include <aomap_fragment>',
  /** ShadowMaterial, vertex and fragment */
  groundVertex: '#include <fog_vertex>',
  ground: 'opacity * ( 1.0 - getShadowMask() )',
};

const SURFACE_READ_GLSL = /* glsl */`
  #ifdef OPAQUE
  {
    float ayAo = ayOcclusion(vViewPosition.z);
    float aySpecularAo = computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), ayAo, material.roughness);
    reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion(ayAo, material.diffuseContribution);
    reflectedLight.indirectSpecular *= computeMultiBounceOcclusion(aySpecularAo, material.specularColorBlended);
    reflectedLight.directDiffuse *= mix(1.0, ayAo, ${AO_DIRECT.toFixed(2)});
  }
  #endif
`;

/** Surfaces take part when they are opaque: behind glass the occlusion of what is behind counts */
function isOpaqueSurface(mesh: THREE.Mesh): boolean
{
  return [mesh.material].flat().every(m => (m as THREE.MeshStandardMaterial).isMeshStandardMaterial && m.visible && !m.transparent);
}

export class SurfaceAO
{
  /** 0 (none) to 1 */
  get strength(): number { return this._read.uAyStrength.value; }
  set strength(value: number) { this._read.uAyStrength.value = value; }

  private _renderer: THREE.WebGLRenderer;
  private _surface: THREE.WebGLRenderTarget;
  private _occlusion: THREE.WebGLRenderTarget;
  private _scratch: THREE.WebGLRenderTarget;

  private _surfaceMaterial: THREE.ShaderMaterial;
  private _occlusionQuad: FullScreenQuad;
  private _blurQuad: FullScreenQuad;

  /** Holds the model and the ground for step 1, without taking them out of the viewer's scene:
   *  a scene of its own has no lights, no background and no other helpers to switch off */
  private _scene = new THREE.Scene();
  private _meshes: THREE.Mesh[] = [];
  private _ground?: THREE.Mesh;
  private _radius = 1;

  /** Shared by every material that reads the occlusion */
  private _read = {
    tAyOcclusion:  { value: null as THREE.Texture | null },
    uAySize:       { value: new THREE.Vector2(1, 1) },
    uAyCanvas:     { value: new THREE.Vector2(1, 1) },
    uAyDepthScale: { value: 1 },
    uAyStrength:   { value: 0 },
  };

  /** Whether this browser can draw to half float textures */
  static supports(renderer: THREE.WebGLRenderer): boolean
  {
    return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  }

  constructor(renderer: THREE.WebGLRenderer)
  {
    this._renderer = renderer;

    const target = (format: THREE.PixelFormat, depthBuffer: boolean) => new THREE.WebGLRenderTarget(1, 1, {
      format, depthBuffer,
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
    });
    this._surface = target(THREE.RGBAFormat, true);
    this._occlusion = target(THREE.RGFormat, false);
    this._scratch = target(THREE.RGFormat, false);
    this._read.tAyOcclusion.value = this._occlusion.texture;

    this._surfaceMaterial = new THREE.ShaderMaterial({
      vertexShader: SURFACE_VERTEX,
      fragmentShader: SURFACE_FRAGMENT,
      uniforms: { uDepthScale: this._read.uAyDepthScale },
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    });
    this._scene.overrideMaterial = this._surfaceMaterial;

    const quad = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new FullScreenQuad(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERTEX, fragmentShader, uniforms,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    }));
    this._occlusionQuad = quad(OCCLUSION_FRAGMENT, {
      tSurface: { value: this._surface.texture },
      uProjection: { value: new THREE.Vector4() },
      uOrtho: { value: false },
      uRadius: { value: 1 },
    });
    this._blurQuad = quad(BLUR_FRAGMENT, {
      tOcclusion: { value: null },
      tSurface: { value: this._surface.texture },
      uStep: { value: new THREE.Vector2() },
    });
  }

  /** Take a model: its surfaces occlude each other and the ground (a mesh with a ShadowMaterial).
   *  Call it when the model has its final materials, before it is drawn. */
  setModel(model: THREE.Object3D, ground?: THREE.Mesh): void
  {
    const box = new THREE.Box3().setFromObject(model);
    this._radius = Math.max(box.getSize(new THREE.Vector3()).length(), 1e-6) * AO_RADIUS;

    this._meshes = [];
    model.traverse(node =>
    {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh && [mesh.material].flat().some(m => (m as THREE.MeshStandardMaterial).isMeshStandardMaterial)) this._meshes.push(mesh);
    });
    new Set(this._meshes.flatMap(mesh => mesh.material)).forEach(material => this._patchSurface(material));

    if (ground && ground !== this._ground)
    {
      this._patchGround(ground.material as THREE.ShadowMaterial);
      ground.layers.enable(AO_LAYER);
      this._ground = ground;
    }

    this._scene.children = (this._ground) ? [model, this._ground] : [model];
  }

  /** Let go of the model, which is about to be disposed */
  clear(): void
  {
    this._meshes = [];
    this._scene.children = [];
  }

  /** Work out the occlusion for the canvas as this camera sees the model. Call it before the
   *  scene is drawn, whenever the camera or the model moved. */
  compute(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, target: THREE.Vector3): void
  {
    if (!this._meshes.length) return;

    const renderer = this._renderer;
    this._resize();

    // Depth is kept relative to the distance of what is looked at
    const scale = Math.max(camera.position.distanceTo(target), 1e-6);
    this._read.uAyDepthScale.value = scale;

    const projection = camera.projectionMatrix.elements;
    const uniforms = (this._occlusionQuad.material as THREE.ShaderMaterial).uniforms;
    uniforms.uProjection.value.set(1 / projection[0], 1 / projection[5], 1 / projection[0] / scale, 1 / projection[5] / scale);
    uniforms.uOrtho.value = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    uniforms.uRadius.value = this._radius / scale;

    // A part can turn see-through (a fade, a ghosted step of an instruction) and back
    this._meshes.forEach(mesh =>
    {
      if (isOpaqueSurface(mesh)) mesh.layers.enable(AO_LAYER);
      else mesh.layers.disable(AO_LAYER);
    });
    // Seen from below the ground is not drawn, so it must not hide the model here
    if (this._ground)
    {
      if (camera.position.z > this._ground.position.z) this._ground.layers.enable(AO_LAYER);
      else this._ground.layers.disable(AO_LAYER);
    }

    const layers = camera.layers.mask;
    const clearColor = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    const previousTarget = renderer.getRenderTarget();

    camera.layers.set(AO_LAYER);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this._surface);
    renderer.render(this._scene, camera);
    camera.layers.mask = layers;

    renderer.setRenderTarget(this._occlusion);
    this._occlusionQuad.render(renderer);
    this._blur(this._occlusion, this._scratch, 1, 0);
    this._blur(this._scratch, this._occlusion, 0, 1);

    renderer.setRenderTarget(previousTarget);
    renderer.setClearColor(clearColor, clearAlpha);
  }

  dispose(): void
  {
    this.clear();
    [this._surface, this._occlusion, this._scratch].forEach(target => target.dispose());
    this._surfaceMaterial.dispose();
    [this._occlusionQuad, this._blurQuad].forEach(quad =>
    {
      quad.material.dispose();
      quad.dispose();
    });
  }

  private _blur(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x: number, y: number): void
  {
    const uniforms = (this._blurQuad.material as THREE.ShaderMaterial).uniforms;
    uniforms.tOcclusion.value = from.texture;
    uniforms.uStep.value.set(x / from.width, y / from.height);
    this._renderer.setRenderTarget(to);
    this._blurQuad.render(this._renderer);
  }

  private _resize(): void
  {
    const canvas = this._renderer.getDrawingBufferSize(this._read.uAyCanvas.value);
    const width = Math.max(1, Math.ceil(canvas.x * AO_SCALE));
    const height = Math.max(1, Math.ceil(canvas.y * AO_SCALE));
    [this._surface, this._occlusion, this._scratch].forEach(target => target.setSize(width, height));
    this._read.uAySize.value.set(width, height);
  }

  private _patchSurface(material: THREE.Material): void
  {
    if (!(material as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
    material.onBeforeCompile = (shader) =>
    {
      Object.assign(shader.uniforms, this._read);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${READ_GLSL}`)
        .replace(AO_HOOKS.surface, `${AO_HOOKS.surface}\n${SURFACE_READ_GLSL}`);
    };
    material.customProgramCacheKey = () => 'ay-surface-ao';
    material.needsUpdate = true;
  }

  private _patchGround(material: THREE.ShadowMaterial): void
  {
    material.onBeforeCompile = (shader) =>
    {
      Object.assign(shader.uniforms, this._read);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vAyDepth;')
        .replace(AO_HOOKS.groundVertex, `${AO_HOOKS.groundVertex}\nvAyDepth = -mvPosition.z;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vAyDepth;\n${READ_GLSL}`)
        .replace(AO_HOOKS.ground, `max(${AO_HOOKS.ground}, ${AO_GROUND.toFixed(2)} * (1.0 - ayOcclusion(vAyDepth)))`);
    };
    material.customProgramCacheKey = () => 'ay-ground-ao';
    material.needsUpdate = true;
  }
}

/** Slower than this per frame (s) while the view moves, occlusion waits until it stands still */
const PACING_SLOW_FRAME = 0.036;
const PACING_FRAMES = 12;
/** How long the view stands still before the occlusion comes back, and how long it fades (s) */
const PACING_REST = 0.15;
const PACING_FADE = 0.15;

/**
 *  Decides per frame how strong the occlusion is. Fast enough: always full. On a slow GPU it
 *  fades out while the view moves and back in when it stands still; the viewer only draws when
 *  something changes, so a slow frame at rest is not noticed.
 */
export class AOPacing
{
  strength = 1;
  slow = false;

  private _frameTimes: number[] = [];
  private _movingFrames = 0;
  private _rest = 0;

  /** Another model or canvas size: measure again */
  reset(): void
  {
    this.slow = false;
    this._frameTimes = [];
  }

  /** The next animation frame, `dt` seconds after the last. `moving`: something other than the
   *  occlusion itself makes it draw. Returns whether the strength changed, so has to be drawn. */
  next(dt: number, moving: boolean): boolean
  {
    // The time since the last frame says something about drawing only if that one drew as well
    if (moving && this._movingFrames > 0) this._frameTimes = [...this._frameTimes, dt].slice(-PACING_FRAMES);
    this._movingFrames = moving ? this._movingFrames + 1 : 0;
    this._rest = moving ? 0 : this._rest + dt;

    if (this._frameTimes.length === PACING_FRAMES)
    {
      const median = [...this._frameTimes].sort((a, b) => a - b)[PACING_FRAMES >> 1];
      if (median > PACING_SLOW_FRAME) this.slow = true;
    }

    // One frame drawn for a click or a new parameter value is not moving
    const hold = this.slow && (this._movingFrames > 2 || (this.strength < 1 && this._rest < PACING_REST));
    const before = this.strength;
    const step = Math.min(dt, 0.05) / PACING_FADE;
    this.strength = hold ? Math.max(0, before - step) : Math.min(1, before + step);
    return this.strength !== before;
  }
}
