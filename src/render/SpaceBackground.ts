import * as THREE from 'three';
import { Rng, mixSeed } from '../core/rng';
import { NOISE_GLSL } from './shaders/noise';

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute vec4 aLight;
uniform float uTime;
uniform float uPixelRatio;
uniform float uVisibility;
varying vec3 vColor;
varying float vFlare;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  mv.xyz -= modelViewMatrix[3].xyz * (1.0 - smoothstep(2.5, 6.0, aSize) * 0.35);
  gl_Position = projectionMatrix * mv;
  // Keep a subpixel star's integrated brightness as it crosses pixel boundaries.
  vFlare = smoothstep(5.5, 7.9, aSize);
  float footprint = max(3.6, aSize);
  gl_PointSize = footprint * (1.0 + vFlare * 2.8) * uPixelRatio;
  float aPhase = aLight.a;
  float tw = 0.89 + 0.11 * sin(uTime * (0.35 + aPhase * 1.7) + aPhase * 37.0);
  vColor = aLight.rgb * (3.0 * uVisibility) * tw * (aSize * aSize / (footprint * footprint));
}
`;

const STAR_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vFlare;
void main() {
  vec2 c = (gl_PointCoord - 0.5) * (1.0 + vFlare * 2.8);
  float d2 = dot(c, c);
  float core = exp(-d2 * 39.0);
  float halo = exp(-d2 * 12.0) * 0.13;
  if (vFlare > 0.0) {
    vec2 axis = abs(c);
    float spikes = exp(-min(axis.x, axis.y) * 16.0 - d2 * 1.15);
    halo += vFlare * (spikes * 0.075 + 0.036 * exp(-d2 * 1.85));
  }
  gl_FragColor = vec4(vColor * (core + halo), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const NEBULA_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const NEBULA_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uOffset;
uniform vec3 uBandAxis;
varying vec3 vDir;

float bell(float d) { return exp(-d * d); }

void main() {
  vec3 d = normalize(vDir);
  // A bright, mottled far arm, bisected by a nearer absorbing dust lane. All
  // the expensive turbulence is baked once in direction space, including the poles.
  vec3 p = d * 3.6 + uOffset;
  vec3 q = vec3(snoise(p), snoise(p + 4.7), snoise(p - 3.9));
  vec3 w = p + 0.38 * q;
  float fog = fbm(w, 6);
  float knots = fbm(w * 3.9 + 2.3, 5);
  float wisps = fbm(d * 45.0 + q * 2.0, 4);
  float lane = dot(d, uBandAxis);
  float h = lane + 0.075 * fog + 0.033 * knots;
  float arm = bell(h * 7.5);
  float wide = bell(lane * 3.0);
  float extinction = smoothstep(-0.25, 0.25, knots + 0.28 * wisps + 0.23 * fog);
  float dust = bell((h - 0.011 + 0.019 * wisps) * 21.0) * (0.43 + 0.57 * extinction);
  float ridges = bell((knots - 0.13 + 0.42 * fog + 0.15 * wisps) * 9.0);
  float glow = max(0.0, 0.35 + 0.83 * fog + 0.59 * knots + 0.43 * wisps);
  float bright = 0.33 + 0.67 * smoothstep(-0.2, 0.42, abs(d.x) + fog * 0.27);
  vec3 gas = mix(vec3(0.15,0.44,0.92), vec3(0.60,0.22,0.56), smoothstep(-0.4,0.3, fog - d.x));
  vec3 col = vec3(0.005,0.007,0.014);
  col += vec3(0.008,0.013,0.027) * (0.5 + fog) * (0.4 + wide);
  col += gas * (0.005 + 0.038 * wide) * glow * glow;
  vec3 armTint = mix(vec3(0.36,0.6,1.0), vec3(1.0,0.66,0.45), smoothstep(0.01,0.32, fog - lane));
  col += armTint * bright * arm * (0.011 + 0.082 * glow * glow + 0.017 * ridges * glow);
  col *= 1.0 - 0.85 * dust;
  float seam = bell((h - 0.05 + 0.05 * knots + 0.026 * wisps) * 52.0);
  col += vec3(0.16,0.7,1.0) * (0.019 * ridges + 0.026) * seam * bright * glow;
  col += vec3(0.9,0.42,0.26) * bell((h + 0.042) * 37.0) * ridges * 0.021 * bright;
  gl_FragColor = vec4(col * 6.0, 1.0);
}
`;

const SUN_VERT = /* glsl */ `
uniform vec3 uSunPos;
uniform float uSize;
varying vec2 vUv;
void main() {
  vec4 mv = viewMatrix * vec4(uSunPos, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy;
}
`;

const SUN_FRAG = /* glsl */ `
uniform vec3 uSunColor;
varying vec2 vUv;
void main() {
  float d = length(vUv);
  // The photosphere resolves as a small warm disc. Keep the aureole below
  // saturation so it can pick up the sunset colour through the atmosphere.
  float edge = max(fwidth(d), 0.001);
  float disc = 1. - smoothstep(0.051 - edge, 0.051 + edge, d);
  float glow = exp(-d * 6.6) * 0.41 + exp(-d * 22.0) * 2.6;
  vec2 v = vUv;
  vec2 oblique = abs(vec2(dot(v, vec2(0.5, 0.866)), dot(v, vec2(-0.5, 0.866))));
  float spike = min(abs(v.x), min(oblique.x, oblique.y));
  float rays = exp(-spike * 164. - d * 6.6) * 0.44;
  vec3 col = uSunColor * (disc * 14. + vec3(1.,0.83,0.67) * glow + rays);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STAR_RADIUS = 900;

// Keep alpha intact for transparent rings crossing the sky.
const SKY_ADDITIVE = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
} as const;

/** Starfield, nebula sky (baked into a cube map), and a glowing sun billboard. */
export class SpaceBackground {
  readonly group = new THREE.Group();
  readonly sun: THREE.Mesh;
  private readonly stars: THREE.Points;
  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly sunMaterial: THREE.ShaderMaterial;
  private cubeTarget: THREE.WebGLCubeRenderTarget | null = null;
  private lastSeed = -1;

  constructor(timeUniform: THREE.IUniform<number>) {
    this.starMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: timeUniform, uPixelRatio: { value: 1 }, uVisibility: { value: 1 } },
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      ...SKY_ADDITIVE,
      depthWrite: false,
      transparent: true,
    });
    this.stars = new THREE.Points(new THREE.BufferGeometry(), this.starMaterial);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -10;
    this.group.add(this.stars);

    this.sunMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uSunPos: { value: new THREE.Vector3(0, 0, 800) },
        uSize: { value: 260 },
        uSunColor: { value: new THREE.Color(1, 0.96, 0.9) },
      },
      vertexShader: SUN_VERT,
      fragmentShader: SUN_FRAG,
      ...SKY_ADDITIVE,
      depthWrite: false,
      transparent: true,
    });
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.sunMaterial);
    this.sun.frustumCulled = false;
    this.sun.renderOrder = -9;
    this.group.add(this.sun);
  }

  dispose(): void {
    this.stars.geometry.dispose();
    this.starMaterial.dispose();
    this.sun.geometry.dispose();
    this.sunMaterial.dispose();
    this.cubeTarget?.dispose();
  }

  setPixelRatio(pr: number): void {
    this.starMaterial.uniforms.uPixelRatio.value = pr;
  }

  setVisibility(scene: THREE.Scene, visibility: number): void {
    this.starMaterial.uniforms.uVisibility.value = visibility;
    scene.backgroundIntensity = visibility / 6;
  }

  setSun(dir: THREE.Vector3, color: THREE.Color, intensity: number): void {
    (this.sunMaterial.uniforms.uSunPos.value as THREE.Vector3).copy(dir).multiplyScalar(800);
    (this.sunMaterial.uniforms.uSunColor.value as THREE.Color).copy(color).multiplyScalar(intensity);
  }

  releaseForContextLoss(scene: THREE.Scene): void {
    // Detach Three's old GPU deletion handlers while the context is still lost.
    scene.background = null;
    this.stars.geometry.dispose();
    this.cubeTarget?.dispose();
    this.cubeTarget = null;
  }

  restore(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    this.build(renderer, scene, this.lastSeed, true);
  }

  /** Regenerate stars + nebula for a seed (cheap; nebula is rendered once into a cube map). */
  build(renderer: THREE.WebGLRenderer, scene: THREE.Scene, seed: number, force = false): void {
    if (seed === this.lastSeed && !force) return;
    this.lastSeed = seed;
    const rng = new Rng(mixSeed(seed, 0x5ca1ab1e));

    // Galactic band orientation, shared by stars and nebula.
    const band = new THREE.Vector3(-0.45, 0.92, -0.075).normalize();

    const field = 23500;
    const count = field + 14800;
    const pos = new Float32Array(count * 3);
    const light = new Uint8Array(count * 4);
    const size = new Float32Array(count);
    const tmp = new THREE.Vector3();
    const tint = new THREE.Vector3();
    for (let i = 0; i < field; i++) {
      // Background grain collects in ragged knots around the equator.
      const faint = i >= 5400;
      let v: [number, number, number] = rng.unitVector();
      if (rng.chance(faint ? 0.75 : 0.38)) {
        tmp.set(...v);
        tmp.addScaledVector(band, -tmp.dot(band)).normalize();
        const width = 0.055 + 0.028 * Math.sin(28 * tmp.x + 9 * tmp.z);
        tmp.addScaledVector(band, rng.normal(0, faint ? width : 0.19)).normalize();
        v = [tmp.x, tmp.y, tmp.z];
      }
      pos[i * 3] = v[0] * STAR_RADIUS;
      pos[i * 3 + 1] = v[1] * STAR_RADIUS;
      pos[i * 3 + 2] = v[2] * STAR_RADIUS;
      const mag = Math.pow(rng.next(), 7);
      size[i] = faint ? 1.75 + 0.8 * mag : 1.9 + mag * 6.1;
      const temp = rng.next();
      starColor(temp, tint);
      const b = faint ? 0.09 + mag * 0.2 : 0.32 + mag * 1.85;
      light[i * 4] = Math.round(tint.x * b * 85);
      light[i * 4 + 1] = Math.round(tint.y * b * 85);
      light[i * 4 + 2] = Math.round(tint.z * b * 85);
      light[i * 4 + 3] = Math.round(rng.next() * 255);
    }
    const offset = new THREE.Vector3(rng.range(-50, 50), rng.range(-50, 50), rng.range(-50, 50));
    // Small clumps at the edge of the dust lane give depth even on slow pans.
    const arm = new THREE.Vector3(band.y, -band.x, 0).normalize();
    const across = new THREE.Vector3().crossVectors(band, arm);
    for (let start = field; start < count;) {
      const az = rng.range(0, Math.PI * 2);
      const h = rng.normal(0, 0.051) + 0.026 * Math.sin(az * 13);
      const width = rng.range(0.005, 0.033);
      const end = Math.min(count, start + rng.int(13, 120));
      const warmth = rng.next();
      for (; start < end; start++) {
        const a = az + rng.normal(0, width * 1.65);
        tmp.copy(arm).multiplyScalar(Math.cos(a)).addScaledVector(across, Math.sin(a));
        tmp.addScaledVector(band, h + rng.normal(0, width)).setLength(STAR_RADIUS).toArray(pos, start * 3);
        const power = rng.next() ** 8;
        size[start] = 1.6 + power * 1.55;
        const b = 7 + power * 24;
        light[start * 4] = b * (0.58 + 0.64 * warmth);
        light[start * 4 + 1] = b * 0.88;
        light[start * 4 + 2] = b * (1.25 - 0.56 * warmth);
        light[start * 4 + 3] = rng.next() * 255;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aLight', new THREE.BufferAttribute(light, 4, true));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.stars.geometry.dispose();
    this.stars.geometry = g;

    const nebulaMat = new THREE.ShaderMaterial({
      uniforms: {
        uOffset: { value: offset },
        uBandAxis: { value: band },
      },
      vertexShader: NEBULA_VERT,
      fragmentShader: NEBULA_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), nebulaMat);
    const bakeScene = new THREE.Scene();
    bakeScene.add(sphere);

    if (!this.cubeTarget) {
      // The diffuse sky has no HDR peaks. Pre-expose into RGBA8, saving half
      // the bandwidth of a half-float cube. The point stars stay HDR.
      this.cubeTarget = new THREE.WebGLCubeRenderTarget(512, {
        depthBuffer: false,
        type: THREE.UnsignedByteType,
        generateMipmaps: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    }
    const cubeCamera = new THREE.CubeCamera(0.1, 100, this.cubeTarget);
    const prevTarget = renderer.getRenderTarget();
    cubeCamera.update(renderer, bakeScene);
    renderer.setRenderTarget(prevTarget);
    sphere.geometry.dispose();
    nebulaMat.dispose();

    scene.background = this.cubeTarget.texture;
    scene.backgroundIntensity = 1 / 6;
  }
}

/** Approximate star colours from cool red to hot blue. */
const STOPS = [
  [0.0, [1.0, 0.62, 0.42]],
  [0.25, [1.0, 0.83, 0.65]],
  [0.55, [1.0, 0.97, 0.92]],
  [0.8, [0.82, 0.9, 1.0]],
  [1.0, [0.62, 0.74, 1.0]],
] as const;

function starColor(t: number, out: THREE.Vector3): void {
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i][0]) {
      const [t0, c0] = STOPS[i - 1];
      const [t1, c1] = STOPS[i];
      const k = (t - t0) / (t1 - t0);
      out.set(c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k);
      return;
    }
  }
  out.set(1, 1, 1);
}
