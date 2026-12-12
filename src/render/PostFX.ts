/*
 * Adapted from Tiny Planet (src/render/PostFX.ts) for Pocket Cosmos: the atmosphere pass now
 * handles several planets at any scale, a glass layer is composited with screen-space refraction,
 * and the final pass gained full-screen transition controls. See NOTICE.md.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { AtmosphereSource } from '../bodies/BodyView';
import type { QualitySettings } from './quality';

/** Objects on this layer are drawn after the atmosphere pass and may sample the scene behind them. */
export const GLASS_LAYER = 3;
/** Maximum number of atmospheres composited in one frame (nearest to the camera win). */
export const MAX_ATMOSPHERES = 4;

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Single-scattering Rayleigh + Mie atmosphere, ray marched per pixel and composited over the
 * scene using the depth buffer, so it correctly hazes the surface, glows at the limb and reddens
 * sunlight passing through it. Several atmospheres are applied far to near.
 */
const ATMO_FRAG = /* glsl */ `
#define PI 3.14159265359
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform int uAtmoCount;
uniform vec3 uAtmoCenter[${MAX_ATMOSPHERES}];
// x = inner radius, y = outer radius, z = Rayleigh scale height, w = Mie scale height (world units)
uniform vec4 uAtmoShape[${MAX_ATMOSPHERES}];
uniform vec3 uBetaR[${MAX_ATMOSPHERES}];
uniform vec3 uBetaM[${MAX_ATMOSPHERES}];
uniform float uAtmoStrength[${MAX_ATMOSPHERES}];
uniform float uMieG;
uniform float uIntensity;
uniform float uSurfaceHaze;
varying vec2 vUv;

vec2 raySphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float cc = dot(oc, oc) - r * r;
  float h = b * b - cc;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

vec3 applyAtmosphere(vec3 col, vec3 ro, vec3 rd, float sceneDist, vec3 C, vec4 shape, vec3 betaR, vec3 betaM, float strength) {
  float inner = shape.x;
  float outer = shape.y;
  float scaleR = shape.z;
  float scaleM = shape.w;
  vec2 ta = raySphere(ro, rd, C, outer);
  float t0 = max(ta.x, 0.0);
  float t1 = min(ta.y, sceneDist);
  if (t1 <= t0) return col;

  float segLen = (t1 - t0) / float(ATMO_STEPS);
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  float odR = 0.0;
  float odM = 0.0;
  float shadowR = inner * 0.99;
  float soft = 0.025 * inner;
  for (int i = 0; i < ATMO_STEPS; i++) {
    vec3 p = ro + rd * (t0 + segLen * (float(i) + 0.5));
    float h = max(length(p - C) - inner, 0.0);
    float dR = exp(-h / scaleR) * segLen;
    float dM = exp(-h / scaleM) * segLen;
    odR += dR;
    odM += dM;

    // Planet shadow on the atmosphere (soft terminator).
    vec3 oc = C - p;
    float tca = dot(oc, uSunDir);
    float lit = 1.0;
    if (tca > 0.0) {
      float d = sqrt(max(dot(oc, oc) - tca * tca, 0.0));
      lit = smoothstep(shadowR - soft, shadowR + soft, d);
    }
    if (lit <= 0.0) continue;

    vec2 tl = raySphere(p, uSunDir, C, outer);
    float lseg = max(tl.y, 0.0) / float(ATMO_LIGHT_STEPS);
    float lR = 0.0;
    float lM = 0.0;
    for (int j = 0; j < ATMO_LIGHT_STEPS; j++) {
      vec3 q = p + uSunDir * (lseg * (float(j) + 0.5));
      float hq = max(length(q - C) - inner, 0.0);
      lR += exp(-hq / scaleR);
      lM += exp(-hq / scaleM);
    }
    vec3 tau = betaR * (odR + lR * lseg) + betaM * 1.1 * (odM + lM * lseg);
    vec3 attn = exp(-tau) * lit;
    sumR += dR * attn;
    sumM += dM * attn;
  }

  float mu = dot(rd, uSunDir);
  float phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float g = uMieG;
  float g2 = g * g;
  float phaseM = 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));
  // Artistic control: less haze looking straight down at the surface, full glow at the limb.
  vec3 oc0 = C - ro;
  float closest = sqrt(max(dot(oc0, oc0) - pow(max(dot(oc0, rd), 0.0), 2.0), 0.0));
  float hazeK = mix(uSurfaceHaze, 1.0, smoothstep(inner * 0.55, inner * 1.02, closest)) * strength;
  vec3 inscatter = uSunColor * uIntensity * hazeK * (sumR * betaR * phaseR + sumM * betaM * phaseM);
  vec3 trans = exp(-(betaR * odR + betaM * 1.1 * odM) * hazeK);
  return col * trans + inscatter;
}

void main() {
  vec4 scene = texture2D(tColor, vUv);
  if (uAtmoCount <= 0) {
    gl_FragColor = scene;
    return;
  }
  float depth = texture2D(tDepth, vUv).x;
  vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vp /= vp.w;
  vec3 rd = normalize(mat3(uCamWorld) * normalize(vp.xyz));
  vec3 ro = uCamPos;
  float sceneDist = depth >= 0.9999999 ? 1e9 : length(vp.xyz);

  vec3 col = scene.rgb;
  // Sorted far to near on the CPU.
  for (int i = 0; i < ${MAX_ATMOSPHERES}; i++) {
    if (i >= uAtmoCount) break;
    col = applyAtmosphere(col, ro, rd, sceneDist, uAtmoCenter[i], uAtmoShape[i], uBetaR[i], uBetaM[i], uAtmoStrength[i]);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

const COPY_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tDiffuse, vUv);
}
`;

const FINAL_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uVignette;
uniform float uSaturation;
uniform float uContrast;
uniform vec2 uResolution;
// Transitions: fade to a colour, an additive flash, radial zoom streaks and chromatic fringes.
uniform vec3 uFadeColor;
uniform float uFade;
uniform float uFlash;
uniform vec3 uFlashColor;
uniform vec2 uFlashCenter;
uniform float uFlashPrism;
uniform float uZoomBlur;
uniform vec2 uZoomCenter;
uniform float uAberration;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleScene(vec2 uv) {
  vec3 c = texture2D(tDiffuse, uv).rgb;
  if (uAberration > 0.0) {
    vec2 d = (uv - 0.5) * uAberration;
    c.r = texture2D(tDiffuse, uv - d).r;
    c.b = texture2D(tDiffuse, uv + d).b;
  }
  return c;
}

void main() {
  vec3 col;
  if (uZoomBlur > 0.0) {
    col = vec3(0.0);
    vec2 dir = vUv - uZoomCenter;
    float jitter = hash12(gl_FragCoord.xy);
    for (int i = 0; i < 12; i++) {
      float t = (float(i) + jitter) / 12.0;
      col += sampleScene(vUv - dir * uZoomBlur * t);
    }
    col /= 12.0;
  } else {
    col = sampleScene(vUv);
  }
  vec2 q = vUv - 0.5;
  q.x *= uResolution.x / max(uResolution.y, 1.0);
  col *= 1.0 - uVignette * smoothstep(0.45, 1.25, length(q));
  if (uFlash > 0.0) {
    // Light bursts from its source: a hot core, a broad halo and only a slight lift of the whole
    // frame (a flat full-screen tint reads as a cheap wash).
    vec2 fq = vUv - uFlashCenter;
    fq.x *= uResolution.x / max(uResolution.y, 1.0);
    float fd2 = dot(fq, fq);
    float shape = 1.7 * exp(-fd2 / 0.012) + 0.7 / (1.0 + fd2 * 26.0) + 0.03;
    vec3 burst = uFlashColor * shape;
    if (uFlashPrism > 0.0) {
      // Prismatic halo: one bright ring whose edges disperse (red outside, blue inside), expanding
      // as it fades. The channels overlap, so it reads as light, not as three coloured circles.
      float fd = sqrt(fd2);
      float rr = 0.14 + 0.42 * (1.0 - uFlashPrism);
      vec3 ring = vec3(
        exp(-pow((fd - rr - 0.024) / 0.05, 2.0)),
        exp(-pow((fd - rr) / 0.05, 2.0)),
        exp(-pow((fd - rr + 0.024) / 0.05, 2.0)));
      burst += ring * 1.1 * uFlashPrism * uFlashPrism;
    }
    col += burst * uFlash;
  }
  gl_FragColor = vec4(max(col, 0.0), 1.0);
  #include <tonemapping_fragment>
  // Gentle grade after tone mapping: a little more colour, a soft S-curve.
  vec3 g = gl_FragColor.rgb;
  float luma = dot(g, vec3(0.2126, 0.7152, 0.0722));
  g = clamp(mix(vec3(luma), g, uSaturation), 0.0, 1.0);
  g = mix(g, g * g * (3.0 - 2.0 * g), uContrast);
  g = mix(g, uFadeColor, clamp(uFade, 0.0, 1.0));
  gl_FragColor.rgb = g;
  #include <colorspace_fragment>
  gl_FragColor.rgb += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
}
`;

/**
 * Uniforms shared with every material on GLASS_LAYER: the HDR scene behind the glass (after the
 * atmosphere pass), the scene depth for occlusion, and the render size.
 */
export interface GlassUniforms {
  [name: string]: THREE.IUniform;
  tScene: THREE.IUniform<THREE.Texture | null>;
  tDepth: THREE.IUniform<THREE.Texture | null>;
  uResolution: THREE.IUniform<THREE.Vector2>;
}

/** Full-screen transition controls (all 0 = off). */
export interface TransitionState {
  fade: number;
  fadeColor: THREE.Color;
  flash: number;
  flashColor: THREE.Color;
  /** Where the flash comes from, in screen UV (0..1, origin bottom-left). */
  flashCenter: THREE.Vector2;
  /** 0..1: the flash splits into a prismatic ring that expands as it fades. */
  prism: number;
  zoomBlur: number;
  zoomCenter: THREE.Vector2;
  aberration: number;
}

export class PostFX {
  private sceneRT: THREE.WebGLRenderTarget;
  private hdrA: THREE.WebGLRenderTarget;
  private hdrB: THREE.WebGLRenderTarget;
  private readonly atmoMat: THREE.ShaderMaterial;
  private readonly atmoQuad: FullScreenQuad;
  private readonly copyMat: THREE.ShaderMaterial;
  private readonly copyQuad: FullScreenQuad;
  private readonly finalMat: THREE.ShaderMaterial;
  private readonly finalQuad: FullScreenQuad;
  readonly bloom: UnrealBloomPass;
  readonly glassUniforms: GlassUniforms = {
    tScene: { value: null },
    tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
  };
  readonly transition: TransitionState = {
    fade: 0,
    fadeColor: new THREE.Color(0, 0, 0),
    flash: 0,
    flashColor: new THREE.Color(1, 1, 1),
    flashCenter: new THREE.Vector2(0.5, 0.5),
    prism: 0,
    zoomBlur: 0,
    zoomCenter: new THREE.Vector2(0.5, 0.5),
    aberration: 0,
  };
  /** Sun direction and colour used by the atmosphere pass (shared with the stage's key light). */
  readonly sunDir: THREE.Vector3;
  readonly sunColor: THREE.Color;
  private width = 1;
  private height = 1;
  private quality: QualitySettings;
  private readonly atmoList: AtmosphereSource[] = [];

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    sun: { dir: THREE.Vector3; color: THREE.Color },
    quality: QualitySettings,
  ) {
    this.quality = quality;
    this.sunDir = sun.dir;
    this.sunColor = sun.color;
    this.sceneRT = this.createSceneTarget(1, 1, quality.msaa);
    this.hdrA = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.hdrB = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });

    const vec3s = () => Array.from({ length: MAX_ATMOSPHERES }, () => new THREE.Vector3());
    this.atmoMat = new THREE.ShaderMaterial({
      name: 'AtmospherePass',
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: this.sunDir },
        uSunColor: { value: this.sunColor },
        uAtmoCount: { value: 0 },
        uAtmoCenter: { value: vec3s() },
        uAtmoShape: { value: Array.from({ length: MAX_ATMOSPHERES }, () => new THREE.Vector4(1, 1.2, 0.05, 0.02)) },
        uBetaR: { value: vec3s() },
        uBetaM: { value: vec3s() },
        uAtmoStrength: { value: new Array<number>(MAX_ATMOSPHERES).fill(1) },
        uMieG: { value: 0.76 },
        uIntensity: { value: 3.4 },
        uSurfaceHaze: { value: 0.6 },
      },
      defines: { ATMO_STEPS: quality.atmoSteps, ATMO_LIGHT_STEPS: quality.atmoLightSteps },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ATMO_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.atmoQuad = new FullScreenQuad(this.atmoMat);

    this.copyMat = new THREE.ShaderMaterial({
      name: 'CopyPass',
      uniforms: { tDiffuse: { value: null } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COPY_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.copyQuad = new FullScreenQuad(this.copyMat);

    const t = this.transition;
    this.finalMat = new THREE.ShaderMaterial({
      name: 'FinalPass',
      uniforms: {
        tDiffuse: { value: null },
        uVignette: { value: 0.35 },
        uSaturation: { value: 1.12 },
        uContrast: { value: 0.12 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uFadeColor: { value: t.fadeColor },
        uFade: { value: 0 },
        uFlash: { value: 0 },
        uFlashColor: { value: t.flashColor },
        uFlashCenter: { value: t.flashCenter },
        uFlashPrism: { value: 0 },
        uZoomBlur: { value: 0 },
        uZoomCenter: { value: t.zoomCenter },
        uAberration: { value: 0 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: FINAL_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.finalQuad = new FullScreenQuad(this.finalMat);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.4, 2.2);
  }

  private createSceneTarget(w: number, h: number, samples: number): THREE.WebGLRenderTarget {
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.type = THREE.UnsignedIntType;
    return new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples,
      depthTexture,
      depthBuffer: true,
      stencilBuffer: false,
    });
  }

  /**
   * The HDR target the scene is drawn into. Shader programs differ between screen and offscreen
   * targets (tone mapping, colour space), so warm-up compiles must run with this target current.
   */
  get sceneTarget(): THREE.WebGLRenderTarget {
    return this.sceneRT;
  }

  setQuality(q: QualitySettings): void {
    const msaaChanged = q.msaa !== this.quality.msaa;
    const atmoChanged = this.atmoMat.defines.ATMO_STEPS !== q.atmoSteps || this.atmoMat.defines.ATMO_LIGHT_STEPS !== q.atmoLightSteps;
    this.quality = q;
    if (atmoChanged) {
      this.atmoMat.defines.ATMO_STEPS = q.atmoSteps;
      this.atmoMat.defines.ATMO_LIGHT_STEPS = q.atmoLightSteps;
      this.atmoMat.needsUpdate = true;
    }
    if (msaaChanged) {
      this.sceneRT.depthTexture?.dispose();
      this.sceneRT.dispose();
      this.sceneRT = this.createSceneTarget(this.width, this.height, q.msaa);
    }
    this.setSize(this.width, this.height);
  }

  /** Temporary fullscreen quad with cloned atmosphere shader for async quality precompilation. */
  createQualityProbe(q: QualitySettings): { objects: THREE.Object3D[]; dispose(): void } | null {
    if (this.atmoMat.defines.ATMO_STEPS === q.atmoSteps && this.atmoMat.defines.ATMO_LIGHT_STEPS === q.atmoLightSteps) return null;
    const mat = this.atmoMat.clone();
    mat.defines = { ...this.atmoMat.defines, ATMO_STEPS: q.atmoSteps, ATMO_LIGHT_STEPS: q.atmoLightSteps };
    mat.needsUpdate = true;
    const geo = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geo, mat);
    return {
      objects: [mesh],
      dispose: () => {
        geo.dispose();
        mat.dispose();
      },
    };
  }

  setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.sceneRT.setSize(this.width, this.height);
    this.hdrA.setSize(this.width, this.height);
    this.hdrB.setSize(this.width, this.height);
    const bloomScale = this.quality.level === 'high' ? 0.75 : 0.5;
    this.bloom.setSize(Math.max(1, Math.round(this.width * bloomScale)), Math.max(1, Math.round(this.height * bloomScale)));
    (this.finalMat.uniforms.uResolution.value as THREE.Vector2).set(this.width, this.height);
    this.glassUniforms.uResolution.value.set(this.width, this.height);
  }

  setLook(bloomStrength: number, atmosphereIntensity: number): void {
    this.bloom.strength = bloomStrength;
    this.bloom.enabled = bloomStrength > 0.001;
    this.atmoMat.uniforms.uIntensity.value = atmosphereIntensity;
  }

  /** Grade controls (defaults: vignette 0.35, saturation 1.12, contrast 0.12). */
  setGrade(vignette: number, saturation: number, contrast: number): void {
    const u = this.finalMat.uniforms;
    u.uVignette.value = vignette;
    u.uSaturation.value = saturation;
    u.uContrast.value = contrast;
  }

  /**
   * Render a frame.
   * @param atmospheres atmospheres to composite (any order; the nearest MAX_ATMOSPHERES are used)
   * @param glass whether any object on GLASS_LAYER is visible (skips the glass pass otherwise)
   */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number, atmospheres: readonly AtmosphereSource[], glass: boolean): void {
    const r = this.renderer;
    const camLayers = camera.layers.mask;

    // 1. Opaque + transparent scene (everything except glass) with depth.
    camera.layers.disable(GLASS_LAYER);
    r.setRenderTarget(this.sceneRT);
    r.clear(true, true, false);
    r.render(scene, camera);
    camera.layers.mask = camLayers;

    // 2. Atmospheres.
    const au = this.atmoMat.uniforms;
    au.tColor.value = this.sceneRT.texture;
    au.tDepth.value = this.sceneRT.depthTexture;
    (au.uInvProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    (au.uCamWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
    const camPos = au.uCamPos.value as THREE.Vector3;
    camPos.setFromMatrixPosition(camera.matrixWorld);
    this.prepareAtmospheres(atmospheres, camPos);
    let hdr = this.sceneRT;
    if (au.uAtmoCount.value > 0) {
      r.setRenderTarget(this.hdrA);
      this.atmoQuad.render(r);
      hdr = this.hdrA;
    }

    // 3. Glass: copy the scene so glass can refract it, then draw glass on top.
    if (glass) {
      this.copyMat.uniforms.tDiffuse.value = hdr.texture;
      r.setRenderTarget(this.hdrB);
      this.copyQuad.render(r);
      this.glassUniforms.tScene.value = hdr.texture;
      this.glassUniforms.tDepth.value = this.sceneRT.depthTexture;
      const background = scene.background;
      const autoClear = r.autoClear;
      scene.background = null;
      r.autoClear = false;
      camera.layers.set(GLASS_LAYER);
      r.render(scene, camera);
      camera.layers.mask = camLayers;
      r.autoClear = autoClear;
      scene.background = background;
      hdr = this.hdrB;
    }

    // 4. Bloom (in place) and 5. grade/tone map to the screen.
    // Avoid double-resolving an MSAA sceneRT when bloom runs on non-atmosphere/non-glass frames.
    if (this.bloom.enabled && hdr === this.sceneRT && this.sceneRT.samples > 0) {
      this.copyMat.uniforms.tDiffuse.value = this.sceneRT.texture;
      r.setRenderTarget(this.hdrA);
      this.copyQuad.render(r);
      hdr = this.hdrA;
    }
    if (this.bloom.enabled) this.bloom.render(r, hdr, hdr, dt, false);

    const fu = this.finalMat.uniforms;
    const t = this.transition;
    fu.tDiffuse.value = hdr.texture;
    fu.uFade.value = t.fade;
    fu.uFlash.value = t.flash;
    fu.uFlashPrism.value = t.prism;
    fu.uZoomBlur.value = t.zoomBlur;
    fu.uAberration.value = t.aberration;
    r.setRenderTarget(null);
    this.finalQuad.render(r);
  }

  private prepareAtmospheres(list: readonly AtmosphereSource[], camPos: THREE.Vector3): void {
    const au = this.atmoMat.uniforms;
    const items = this.atmoList;
    items.length = 0;
    for (const a of list) if (a.intensity > 0.001 && a.outer > a.inner) items.push(a);
    // Keep the nearest ones, then draw far to near.
    items.sort((a, b) => a.center.distanceToSquared(camPos) - b.center.distanceToSquared(camPos));
    if (items.length > MAX_ATMOSPHERES) items.length = MAX_ATMOSPHERES;
    items.reverse();
    const centers = au.uAtmoCenter.value as THREE.Vector3[];
    const shapes = au.uAtmoShape.value as THREE.Vector4[];
    const betaR = au.uBetaR.value as THREE.Vector3[];
    const betaM = au.uBetaM.value as THREE.Vector3[];
    const strength = au.uAtmoStrength.value as number[];
    items.forEach((a, i) => {
      centers[i].copy(a.center);
      shapes[i].set(a.inner, a.outer, a.scaleR, a.scaleM);
      betaR[i].copy(a.betaR);
      betaM[i].copy(a.betaM);
      strength[i] = a.intensity;
    });
    au.uAtmoCount.value = items.length;
  }

  private releaseFrameTargets(): void {
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.hdrA.dispose();
    this.hdrB.dispose();
  }

  releaseForContextLoss(): void {
    // Unregister the old renderer's dispose handlers before Three rebuilds its GL state.
    // The same target descriptors are allocated again on first use after restoration.
    this.releaseFrameTargets();
    this.bloom.renderTargetBright.dispose();
    for (const target of this.bloom.renderTargetsHorizontal) target.dispose();
    for (const target of this.bloom.renderTargetsVertical) target.dispose();
  }

  dispose(): void {
    this.releaseFrameTargets();
    this.atmoMat.dispose();
    this.copyMat.dispose();
    this.finalMat.dispose();
    this.atmoQuad.dispose();
    this.copyQuad.dispose();
    this.finalQuad.dispose();
    this.bloom.dispose();
  }
}
