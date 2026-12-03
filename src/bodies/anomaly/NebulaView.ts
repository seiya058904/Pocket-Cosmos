import * as THREE from 'three';
import type { QualityLevel } from '../../render/quality';
import type { AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { COMMON_GLSL } from './glsl';
import { acquireNoise3D, releaseNoise3D } from './noise3d';
import type { NebulaParams } from './params';

const MORPHOLOGY = { bubble: 1, pillars: 2, filaments: 3, bipolar: 4, arcs: 5 } as const;
import { band, ease, smooth } from './reveal';

/*
 * A stellar nursery ray-marched inside a soft-edged sphere: domain-warped gas glowing in Hα and
 * OIII colours (ionised by the embedded stars), dark dust lanes, pillars pointing at the brightest
 * star around a wind-blown cavity, bright rims on the star-facing edges, reflection haze, Herbig–
 * Haro jets, and the young stars themselves with glow and soft diffraction spikes (dimmed by the
 * dust in front of them).
 */

const R_NEB = 1.2;

const VERT = /* glsl */ `
uniform float uHull;
varying vec3 vLocal;
void main() {
  vLocal = position * uHull;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.0);
}
`;

function fragment(nStars: number): string {
  return /* glsl */ `
${COMMON_GLSL}
#define NSTARS ${nStars}
uniform vec3 uCamLocal;
uniform float uR;
uniform vec3 uA;
uniform vec3 uB;
uniform vec3 uC;
uniform vec3 uDustC;
uniform vec3 uRimC;
uniform float uDensity;
uniform float uDust;
uniform float uWarp;
uniform float uFreq;
uniform vec3 uAniso;
uniform vec3 uOff;
uniform float uCavity;
uniform float uRefl;
uniform float uBright;
uniform vec4 uStars[NSTARS];
uniform vec3 uStarC[NSTARS];
uniform vec3 uS0;
uniform float uGather;
uniform float uGlowUp;
uniform float uTime;
uniform float uSwirl;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uFootprint;
uniform vec4 uJet;
uniform vec3 uJetP;
uniform vec3 uJetC;
uniform float uJetOn;
uniform float uAlpha;
uniform vec3 uPillarAxis;
uniform float uWisp;
uniform vec3 uMorphAxis;
varying vec3 vLocal;

#if MORPHOLOGY
// Density envelope on axes seeded once per specimen. The existing turbulent field breaks the edges.
vec2 morphology(vec3 p, vec4 n) {
  vec3 across = normalize(cross(uMorphAxis, vec3(0.0, 0.0, 1.0)));
  vec3 depth = cross(across, uMorphAxis);
  vec3 s = vec3(dot(p, across), dot(p, uMorphAxis), dot(p, depth));
  float perturb = (n.x - 0.5) * 0.10;
#if MORPHOLOGY == 1
  vec3 relative = s - vec3(0.05, -0.08, 0.0);
  float distanceFromShell = abs(length(relative * vec3(0.96, 1.14, 1.22)) - (0.63 + perturb));
  float shell = 1.0 - smoothstep(0.045, 0.17, distanceFromShell);
  return vec2(0.2 + 1.35 * shell, 0.4 + 0.65 * shell);
#elif MORPHOLOGY == 2
  float wall = (1.0 - smoothstep(-0.45, -0.20, s.y + perturb))
    * (1.0 - smoothstep(0.39, 0.80, abs(s.x)));
  float shafts = 0.0;
  for (int i = 0; i < 3; i++) {
    float lane = float(i) - 1.0;
    float tip = 0.46 - 0.19 * abs(lane) + 0.09 * lane;
    float rise = smoothstep(-0.36, tip, s.y);
    vec2 delta = s.xz - vec2(lane * 0.25 + rise * (0.12 - lane * 0.09), lane * 0.09);
    float width = mix(0.20, 0.065, rise) + perturb * 0.28;
    float shaft = 1.0 - smoothstep(width * 0.58, width, length(delta));
    shafts = max(shafts, shaft * (1.0 - smoothstep(tip - 0.06, tip + 0.04, s.y)));
  }
  return vec2(0.22 + wall * 0.74 + shafts * 0.82, 0.40 + wall * 0.78 + shafts * 0.58);
#elif MORPHOLOGY == 3
  // Folded sheets of gas split into two thin, long ribbons through the cloud.
  float wave = 0.34 * sin(3.9 * s.y + s.z * 2.4) + perturb;
  float distanceFromRibbon = min(abs(s.x - wave - 0.22), abs(s.x - wave + 0.24));
  float ribbons = (1.0 - smoothstep(0.035, 0.16, distanceFromRibbon))
    * (1.0 - smoothstep(0.34, 0.74, abs(s.z)));
  return vec2(0.19 + 1.31 * ribbons, 0.42 + 0.64 * ribbons);
#elif MORPHOLOGY == 4
  float y = abs(s.y);
  float lobeR = mix(0.22, 0.42, smoothstep(0.1, 0.46, y));
  float lobe = 1.0 - smoothstep(0.67, 1.13,
    length(vec2(length(s.xz) / lobeR, (y - 0.43 + perturb) / 0.37)));
  float waist = (1.0 - smoothstep(0.08, 0.26, y)) * (1.0 - smoothstep(0.34, 0.65, length(s.xz)));
  return vec2(0.16 + 1.55 * lobe, 0.42 + 0.48 * lobe + 0.84 * waist);
#else
  // A cored, tilted arc enclosing a one-sided curtain rather than a closed sphere.
  float crescent = abs(length((s.xy - vec2(0.13, -0.12)) * vec2(0.95, 1.14)) - 0.59 + perturb);
  float arc = (1.0 - smoothstep(0.065, 0.22, crescent))
    * (1.0 - smoothstep(0.20, 0.55, abs(s.z))) * smoothstep(-0.57, 0.07, s.x + 0.5 * s.y);
  return vec2(0.18 + arc * 1.64, 0.33 + arc * 0.94);
#endif
}
#endif

// Gas (x), dust (y), the cheap star-facing rim (z) at p. Fetches: warp 1, fBm OCT, detail 1,
// rim 2 (RIM), pillars 2 (only near the cavity); empty space costs one fetch.
vec3 field(vec3 p, vec3 Ls) {
  vec3 pg = p * mix(0.66, 1.0, uGather);
  float r = length(pg);
  if (r > uR * 0.97) return vec3(0.0);
  // A slow swirl: the warp field turns about the axis while the base field stays put.
  float sw = uTime * 0.006 * uSwirl;
  vec3 q = pg * (0.2 * uFreq) * uAniso + uOff;
  vec3 qr = vec3(q.x * cos(sw) - q.z * sin(sw), q.y, q.x * sin(sw) + q.z * cos(sw));
  vec4 w4 = tnoise4(qr * 0.55 + 0.37);
  // A ragged, lopsided boundary well inside the march sphere (no visible ball).
  float edge = (1.0 - smoothstep(uR * 0.22, uR * 0.88, r + (w4.w - 0.5) * 0.75 * uR)) * (1.0 - smoothstep(uR * 0.75, uR * 0.97, r));
  if (edge < 0.004) return vec3(0.0);
  vec3 qw = q + (w4.xyz - 0.5) * 0.24 * uWarp;
  float n = tfbm(qw, OCT);
  float th = mix(0.66, 0.44, uGather);
  float gas = smoothstep(th, th + 0.26, n);
  // Thin bright filaments threading the clouds, and the dust lanes (one 4-channel fetch).
  vec4 d4 = tnoise4(qw * 2.2 + 5.1);
  float fil = 1.0 - abs(2.0 * d4.r - 1.0);
  gas += fil * fil * fil * fil * smoothstep(th - 0.12, th + 0.1, n) * 0.7;
  gas *= edge;
  float dust = smoothstep(0.55, 0.76, d4.g * 0.65 + n * 0.5) * edge * edge * uDust;
  float rim = 0.0;
#if RIM
  // The lit side of a cloud: density falls towards the star (two-octave look-up, warp reused).
  float nb = tfbm(qw + Ls * 0.012, 2);
  rim = max(0.0, smoothstep(th, th + 0.26, n) - smoothstep(th, th + 0.26, nb)) * edge;
#endif
  // The wind-blown cavity around the brightest star, rimmed by a compressed shell.
  vec3 v = p - uS0;
  float ds = length(v);
  float cav = smoothstep(uCavity * 0.5, uCavity * 1.05, ds);
  float shellOffset = (ds - uCavity) / (0.1 * uCavity + 0.035);
  float shell = exp(-shellOffset * shellOffset) * edge * smoothstep(0.32, 0.6, n);
  gas = gas * cav + shell * 0.7;
  dust *= cav;
  rim *= cav;
#if PILLARS
  // A dense dust wall on one side of the star with tapering fingers rising towards the star.
  if (ds < uCavity + 1.0) {
    vec3 dir = v / max(ds, 1e-4);
    float side = dot(dir, uPillarAxis);
    if (side > 0.25) {
      float root = uCavity + 0.42 + 0.12 * (tnoise(dir * 0.7 + 2.3) - 0.5);
      float up = clamp((root - ds) / max(root - uCavity, 0.05), 0.0, 1.0);
      float pn = tnoise(dir * 0.5 + uOff * 1.3) + (d4.b - 0.5) * 0.12 + (n - 0.5) * 0.14;
      float finger = smoothstep(0.56 + 0.1 * up, 0.6 + 0.1 * up, pn) * smoothstep(uCavity * 0.95, uCavity * 1.15, ds);
      float wall = smoothstep(root - 0.06, root + 0.04, ds);
      float pil = max(finger, wall) * smoothstep(0.25, 0.55, side) * (1.0 - smoothstep(root + 0.3, root + 0.55, ds));
      dust = max(dust, pil * edge * 1.6);
      gas = max(gas, pil * edge * 0.3);
      // The tips and the star-facing faces of the pillars glow.
      rim = max(rim, finger * (1.0 - up * 0.5) * (1.0 - smoothstep(0.0, 0.2, abs(ds - uCavity * 1.12))) * edge);
    }
  }
#endif
#if MORPHOLOGY
  vec2 shape = mix(vec2(1.0), morphology(pg, w4), smoothstep(0.15, 0.9, uGather));
  gas = gas * shape.x + max(0.0, shape.x - 0.88) * edge * 0.20;
  dust *= shape.y;
  rim *= shape.x;
#endif
  float g = smoothstep(0.0, 0.45, uGather);
  return vec3(gas, dust, rim) * g;
}

void main() {
  vec3 ro = uCamLocal;
  vec3 rd = normalize(vLocal - ro);
  vec2 h = sphereHit(ro, rd, uR);
  if (h.y <= 0.0) discard;
  float t0 = max(h.x, 0.0);
  float t1 = h.y;
  float dt = (t1 - t0) / float(STEPS);
  float t = t0 + dt * ign(gl_FragCoord.xy);
  vec3 col = vec3(0.0);
  float T = 1.0;
  float ts[NSTARS];
  float Ts[NSTARS];
  for (int j = 0; j < NSTARS; j++) {
    ts[j] = dot(uStars[j].xyz - ro, rd);
    Ts[j] = ts[j] < t0 ? 1.0 : -1.0;
  }
  vec3 toS0 = normalize(uS0 - ro);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * t;
    vec3 Ls = normalize(uS0 - p) * (0.2 * uFreq) * uAniso;
    vec3 f = field(p, Ls);
    float gas = f.x;
    float dust = f.y;
    // Ionising light of the stars.
    float F = 0.0;
    for (int j = 0; j < NSTARS; j++) {
      vec3 d = uStars[j].xyz - p;
      F += uStars[j].w / (0.03 + dot(d, d) * 7.0);
    }
    vec3 em = vec3(0.0);
    if (gas + dust > 0.002) {
      // Hα in the outskirts, OIII close to the hot stars.
      vec3 ion = mix(uA, uB, smoothstep(0.8, 3.2, F));
      em = ion * gas * (0.34 * uGlowUp + F * 0.5);
      // Before the stars ignite, the gathering gas glows faintly cold.
      em += vec3(0.3, 0.42, 0.62) * (gas + dust * 0.5) * uWisp;
      em += uC * dust * min(F, 4.0) * uRefl * 0.18;
#if MORPHOLOGY
      // Grazing starlight reveals the mineral tint of the dense absorbing dust.
      em += uDustC * (dust / (1.0 + dust)) * (0.06 * uGlowUp + 0.16 * min(F, 3.0));
#endif
      em += uRimC * f.z * min(F, 3.0) * 1.6;
    }
    em *= uBright;
    float sig = (dust * 11.0 + gas * 0.9) * uDensity;
    float a = exp(-sig * dt);
    // Exact emission over the step for constant extinction.
    col += T * em * (sig > 1e-4 ? (1.0 - a) / sig : dt);
    for (int j = 0; j < NSTARS; j++) if (Ts[j] < 0.0 && ts[j] < t + dt * 0.5) Ts[j] = T;
    T *= a;
    t += dt;
    if (T < 0.012) break;
  }
  // The stars: a sharp core, a soft halo and four faint diffraction spikes.
  for (int j = 0; j < NSTARS; j++) {
    float lum = uStars[j].w;
    if (lum <= 0.0 || ts[j] <= 0.0) continue;
    float tr = Ts[j] < 0.0 ? T : Ts[j];
    vec3 off = ro + rd * ts[j] - uStars[j].xyz;
    float d2 = dot(off, off);
    float px = ts[j] * uFootprint;
    float wc = max(0.008, 1.3 * px);
    float core = exp(-d2 / (wc * wc)) * min(1.0, 0.008 / wc) * 2.0;
    // Bounded halo (no long tails reaching the edge of the march sphere).
    float halo = (0.0025 / (d2 + 0.0025) - 0.0025 / 0.2525) * 0.18 * step(d2, 0.25) + exp(-d2 / 0.035) * 0.06;
    float u = dot(off, uRight);
    float v = dot(off, uUp);
    float sw = max(px * 0.9, 0.0015);
    float spikes = (exp(-abs(u) / 0.09) * exp(-v * v / (sw * sw)) + exp(-abs(v) / 0.09) * exp(-u * u / (sw * sw))) * 0.35;
    vec3 sc = uStarC[j];
    col += (mix(sc, vec3(1.0), 0.6) * core * 3.0 + sc * (halo + spikes)) * lum * mix(tr, 1.0, 0.15);
  }
#if JETS
  // Herbig-Haro jets: a thin beam both ways along the axis, ending in bright bow-shock knots.
  {
    vec3 w0 = ro - uJetP;
    float b = dot(rd, uJet.xyz);
    float sn = sqrt(max(1.0 - b * b, 0.02));
    float tc = clamp((dot(uJet.xyz, w0) - b * dot(rd, w0)) / (sn * sn), -uJet.w, uJet.w);
    vec3 pj = uJetP + uJet.xyz * tc;
    float sc = dot(pj - ro, rd);
    vec3 dq = ro + rd * sc - pj;
    float aa = abs(tc);
    float wj = 0.006 + aa * 0.025;
    float body = exp(-dot(dq, dq) / (wj * wj)) * 1.7725 * wj / sn * smoothstep(0.02, 0.07, aa) * (1.0 - smoothstep(uJet.w * 0.75, uJet.w, aa));
    vec3 kp = uJetP + uJet.xyz * sign(tc) * uJet.w * 0.93;
    vec3 kd = ro + rd * dot(kp - ro, rd) - kp;
    float knot = exp(-dot(kd, kd) / 0.0012);
    float trj = Ts[JET_STAR] < 0.0 ? T : Ts[JET_STAR];
    col += uJetC * (body * 22.0 + knot * 2.2) * uJetOn * uBright * mix(trj, 1.0, 0.3);
  }
#endif
  float alpha = 1.0 - T;
  gl_FragColor = vec4(min(col, vec3(30.0)) * uAlpha, alpha * uAlpha);
}
`;
}

interface Quality {
  steps: number;
  oct: number;
  rim: boolean;
}

function qualityOf(level: QualityLevel, museum: boolean): Quality {
  if (museum || level === 'low') return { steps: 20, oct: 2, rim: false };
  if (level === 'medium') return { steps: 30, oct: 3, rim: true };
  return { steps: 38, oct: 4, rim: true };
}

export class NebulaView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;
  private readonly body = new THREE.Group();
  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly u: Record<string, THREE.IUniform>;
  private readonly p: NebulaParams;
  private readonly museum: boolean;
  private readonly traits: readonly string[];
  private readonly starLum: THREE.Vector4[];
  private readonly glowOut: BodyEmission = { color: new THREE.Color(), intensity: 0 };
  private readonly anchorList: BodyAnchor[] = [];
  private readonly anchorLocal: THREE.Vector3[] = [];
  private scale = 1;
  private reveal = 1;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpV = new THREE.Vector3();

  constructor(p: NebulaParams, opts: { quality: QualityLevel; role: 'hero' | 'museum'; traits: readonly string[] }) {
    this.p = p;
    this.museum = opts.role === 'museum';
    this.traits = opts.traits;
    this.extent = R_NEB * 1.04;
    this.root.add(this.body);
    const v3 = (c: readonly number[]) => new THREE.Vector3(c[0], c[1], c[2]);
    this.starLum = p.stars.map((s) => new THREE.Vector4(s.p[0], s.p[1], s.p[2], s.lum));
    const s0 = p.stars[0];
    const jet = p.jets;
    this.u = {
      uNoise: { value: acquireNoise3D() },
      uHull: { value: R_NEB * 1.03 },
      uCamLocal: { value: new THREE.Vector3() },
      uR: { value: R_NEB },
      uA: { value: v3(p.cA) },
      uB: { value: v3(p.cB) },
      uC: { value: v3(p.cC) },
      uDustC: { value: v3(p.cDust) },
      uRimC: { value: v3(p.cRim) },
      uDensity: { value: p.density },
      uDust: { value: p.dust },
      uWarp: { value: p.warp },
      uFreq: { value: p.freq },
      uAniso: { value: v3(p.aniso) },
      uOff: { value: v3(p.offset).multiplyScalar(4) },
      uCavity: { value: p.cavity },
      uRefl: { value: p.reflection },
      uBright: { value: p.brightness },
      uStars: { value: this.starLum.map((s) => s.clone()) },
      uStarC: { value: p.stars.map((s) => v3(s.c)) },
      uS0: { value: v3(s0.p) },
      uGather: { value: 1 },
      uGlowUp: { value: 1 },
      uTime: { value: 0 },
      uSwirl: { value: p.swirl },
      uRight: { value: new THREE.Vector3(1, 0, 0) },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uFootprint: { value: 0.001 },
      uJet: { value: jet ? new THREE.Vector4(...jet.dir, jet.length) : new THREE.Vector4(0, 1, 0, 0) },
      uJetP: { value: jet ? v3(p.stars[jet.star].p) : new THREE.Vector3() },
      uJetC: { value: jet ? v3(jet.color) : new THREE.Vector3() },
      uJetOn: { value: 0 },
      uAlpha: { value: 1 },
      uPillarAxis: { value: new THREE.Vector3(-s0.p[0], -s0.p[1] - 0.6, -s0.p[2]).normalize() },
      uWisp: { value: 0 },
      uMorphAxis: { value: new THREE.Vector3(0.65 * (p.offset[0] - 0.5), 1, 0.42 * (p.offset[2] - 0.5)).normalize() },
    };
    this.material = new THREE.ShaderMaterial({
      name: 'Nebula',
      uniforms: this.u,
      vertexShader: VERT,
      fragmentShader: fragment(p.stars.length),
      defines: this.defines(opts.quality),
      side: THREE.BackSide,
      transparent: true,
      depthWrite: true,
      depthTest: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const geo = new THREE.IcosahedronGeometry(1, this.museum ? 2 : 3);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R_NEB * 1.1);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.onBeforeRender = (renderer, _scene, camera) => this.beforeRender(renderer, camera);
    this.body.add(this.mesh);
    this.buildAnchors();
    this.setReveal(1);
  }

  private defines(level: QualityLevel): Record<string, number> {
    const q = qualityOf(level, this.museum);
    return {
      STEPS: q.steps,
      OCT: q.oct,
      RIM: q.rim ? 1 : 0,
      PILLARS: this.p.pillars ? 1 : 0,
      JETS: this.p.jets ? 1 : 0,
      JET_STAR: this.p.jets?.star ?? 0,
      MORPHOLOGY: this.p.morphology ? MORPHOLOGY[this.p.morphology] : 0,
    };
  }

  private beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    const u = this.u;
    const inv = this.tmpM.copy(this.mesh.matrixWorld).invert();
    (u.uCamLocal.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    // Camera axes in the nebula frame (diffraction spikes stay screen-aligned).
    const e = camera.matrixWorld.elements;
    (u.uRight.value as THREE.Vector3).set(e[0], e[1], e[2]).transformDirection(inv);
    (u.uUp.value as THREE.Vector3).set(e[4], e[5], e[6]).transformDirection(inv);
    const cam = camera as THREE.PerspectiveCamera;
    const rt = renderer.getRenderTarget();
    const h = Math.max(1, rt ? rt.height : renderer.domElement.height);
    // Pixel footprint per unit distance, in body units (the march runs in body units).
    u.uFootprint.value = (2 * Math.tan(((cam.fov ?? 35) * Math.PI) / 360)) / h;
  }

  setScale(scale: number): void {
    this.scale = scale;
    this.body.scale.setScalar(scale);
  }

  /**
   * Formation (pure in t): wisps gather from emptiness (0–0.5), the cloud brightens (0.3–0.65),
   * the young stars ignite one by one with a flash (0.55–0.92), then the jets switch on.
   */
  setReveal(t: number): void {
    t = THREE.MathUtils.clamp(t, 0, 1);
    this.reveal = t;
    const u = this.u;
    u.uGather.value = ease(band(t, 0.0, 0.5));
    u.uGlowUp.value = 0.2 + 0.8 * smooth(band(t, 0.3, 0.65));
    u.uWisp.value = smooth(band(t, 0.02, 0.2)) * (1 - smooth(band(t, 0.4, 0.7))) * 0.9;
    u.uAlpha.value = smooth(band(t, 0.0, 0.06));
    const n = this.p.stars.length;
    const stars = u.uStars.value as THREE.Vector4[];
    for (let i = 0; i < n; i++) {
      // The brightest star lights up first, then the others one by one.
      const ti = 0.55 + (0.34 * i) / Math.max(1, n - 1);
      const on = smooth(band(t, ti, ti + 0.05));
      const flash = Math.exp(-(((t - ti - 0.03) / 0.025) ** 2)) * 1.8;
      stars[i].w = this.starLum[i].w * (on + flash);
    }
    u.uJetOn.value = this.p.jets ? smooth(band(t, 0.86, 0.98)) : 0;
    this.mesh.visible = t > 0.001;
  }

  setContainment(_radius: number | null): void {
    // The cloud is bounded by its own soft sphere (well inside any orb).
  }

  setSunDirection(_dir: THREE.Vector3): void {
    // Self-luminous.
  }

  setQuality(level: QualityLevel): void {
    this.material.defines = this.defines(level);
    this.material.needsUpdate = true;
  }

  update(time: number): void {
    this.u.uTime.value = time;
  }

  atmosphere(): AtmosphereSource | null {
    return null;
  }

  emission(): BodyEmission | null {
    const k = smooth(band(this.reveal, 0.35, 0.8));
    if (k <= 0.001) return null;
    const a = this.p.cA;
    const b = this.p.cB;
    this.glowOut.color.setRGB(a[0], a[1], a[2]).lerp(this.tmpColor.setRGB(b[0], b[1], b[2]), 0.35);
    this.glowOut.intensity = k * (0.6 + 0.25 * this.p.stars.length * this.p.brightness * 0.3);
    return this.glowOut;
  }

  private readonly tmpColor = new THREE.Color();

  private buildAnchors(): void {
    const p = this.p;
    const s0 = new THREE.Vector3(...p.stars[0].p);
    const add = (topic: BodyAnchor['topic'], v: THREE.Vector3, trait?: string) => {
      this.anchorList.push({ topic, position: [0, 0, 0], trait });
      this.anchorLocal.push(v);
    };
    add('energy', s0.clone());
    add('scale', new THREE.Vector3(0, R_NEB * 0.85, 0));
    add('minerals', new THREE.Vector3(-R_NEB * 0.45, -R_NEB * 0.2, R_NEB * 0.3));
    for (const id of this.traits) {
      if (id === 'young_stars' && p.stars[1]) add('trait', new THREE.Vector3(...p.stars[1].p), id);
      else if (id === 'pillars') add('trait', s0.clone().add(new THREE.Vector3(0, -(p.cavity + 0.25), 0)), id);
      else if (id === 'hh_jets' && p.jets) add('trait', new THREE.Vector3(...p.stars[p.jets.star].p).addScaledVector(new THREE.Vector3(...p.jets.dir), p.jets.length * 0.7), id);
      else if (id === 'wind_cavity') add('trait', s0.clone().add(new THREE.Vector3(p.cavity, 0, 0)), id);
      else if (id === 'reflection' && p.stars[2]) add('trait', new THREE.Vector3(...p.stars[2].p).multiplyScalar(1.15), id);
    }
  }

  anchors(): BodyAnchor[] {
    for (let i = 0; i < this.anchorList.length; i++) {
      const v = this.tmpV.copy(this.anchorLocal[i]).multiplyScalar(this.scale);
      const a = this.anchorList[i];
      a.position[0] = v.x;
      a.position[1] = v.y;
      a.position[2] = v.z;
    }
    return this.anchorList;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    releaseNoise3D();
  }
}
