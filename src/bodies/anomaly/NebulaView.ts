import * as THREE from 'three';
import type { QualityLevel } from '../../render/quality';
import type { AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { COMMON_GLSL } from './glsl';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import type { NebulaParams } from './params';
import { nursery, type StarClusters } from './StarClusters';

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
vec2 morphology(vec3 p, vec4 n, vec3 across, vec3 depth) {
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

// Gas (x), dust (y), star-facing ionization rim (z), and directional self-shadow (w) at p.
// Reuses the rim towards-star fetch for 3D volumetric chiaroscuro at zero extra texture cost.
vec4 field(vec3 p, vec3 Ls, vec2 swCS
#if MORPHOLOGY
  , vec3 morphAcross, vec3 morphDepth
#endif
) {
  vec3 pg = p * mix(0.66, 1.0, uGather);
  float r = length(pg);
  if (r > uR * 0.97) return vec4(0.0, 0.0, 0.0, 1.0);
  // A slow swirl: the warp field turns about the axis while the base field stays put.
  vec3 q = pg * (0.22 * uFreq) * uAniso + uOff;
  vec3 qr = vec3(q.x * swCS.x - q.z * swCS.y, q.y, q.x * swCS.y + q.z * swCS.x);
  vec4 w4 = tnoise4(qr * 0.58 + 0.37);
  // A ragged, sculpted cosmic boundary with open dark voids (never a fuzzy cotton ball).
  float edge = (1.0 - smoothstep(uR * 0.20, uR * 0.86, r + (w4.w - 0.46) * 0.88 * uR)) * (1.0 - smoothstep(uR * 0.74, uR * 0.97, r));
  if (edge < 0.004) return vec4(0.0, 0.0, 0.0, 1.0);
  vec3 qw = q + (w4.xyz - 0.5) * 0.28 * uWarp;
  float n = tfbm(qw, OCT);
  float th = mix(0.68, 0.47, uGather);
  float gasBase = smoothstep(th, th + 0.22, n);
  // Crisp bright filaments + dark obscuring dust lanes carved from a single 4-channel detail fetch.
  vec4 d4 = tnoise4(qw * 2.45 + 5.1);
  float fil = 1.0 - abs(2.0 * d4.r - 1.0);
  float ridge = 1.0 - abs(2.0 * d4.b - 1.0);
  float gas = gasBase * (0.62 + 0.58 * pow(ridge, 2.0))
    + pow(fil, 3.6) * smoothstep(th - 0.14, th + 0.08, n) * 1.05;
  gas *= edge;
  // Dense dark Bok-globule dust lanes that silhouette dramatically against glowing background gas.
  float dustCore = smoothstep(0.48, 0.76, d4.g * 0.62 + n * 0.46 + (1.0 - ridge) * 0.14);
  float dust = dustCore * dustCore * edge * (0.35 + 0.65 * edge) * (0.28 + 1.0 * uDust);
  float rim = 0.0;
  float shade = 1.0;
#if RIM
  // Sample density step towards the brightest O/B star: bright ionization front + 3D self-shadowing.
  float nb = tfbm(qw + Ls * 0.019, 2);
  float front = max(0.0, smoothstep(th - 0.03, th + 0.20, n) - smoothstep(th - 0.03, th + 0.20, nb));
  float dustFront = max(0.0, dustCore - smoothstep(0.46, 0.72, nb));
  rim = (front * 1.45 + dustFront * 1.15 * uDust) * edge;
  shade = exp(-max(nb - 0.42, 0.0) * 3.1);
#endif
  // The wind-blown cavity around the brightest star, rimmed by a compressed glowing shock front.
  vec3 v = p - uS0;
  float ds = length(v);
  float cav = smoothstep(uCavity * 0.48, uCavity * 1.05, ds);
  float shellOffset = (ds - uCavity) / (0.085 * uCavity + 0.03);
  float shell = exp(-shellOffset * shellOffset) * edge * smoothstep(0.30, 0.58, n) * (0.7 + 0.6 * fil);
  gas = gas * cav + shell * 0.95;
  dust *= cav;
  rim = rim * cav + shell * 0.42;
#if PILLARS
  // Dense sculpted dust pillars with glowing photo-evaporating tips pointing toward the star.
  if (ds < uCavity + 1.08) {
    vec3 dir = v / max(ds, 1e-4);
    float side = dot(dir, uPillarAxis);
    if (side > 0.22) {
      float root = uCavity + 0.42 + 0.12 * (tnoise(dir * 0.75 + 2.3) - 0.5);
      float up = clamp((root - ds) / max(root - uCavity, 0.05), 0.0, 1.0);
      float pn = tnoise(dir * 0.55 + uOff * 1.3) + (d4.b - 0.5) * 0.14 + (n - 0.5) * 0.15;
      float finger = smoothstep(0.54 + 0.1 * up, 0.59 + 0.1 * up, pn) * smoothstep(uCavity * 0.94, uCavity * 1.12, ds);
      float wall = smoothstep(root - 0.06, root + 0.04, ds);
      float pil = max(finger, wall) * smoothstep(0.22, 0.52, side) * (1.0 - smoothstep(root + 0.3, root + 0.55, ds));
      dust = max(dust, pil * edge * 2.15);
      gas = max(gas, pil * edge * 0.24);
      // Bright photo-ionization crests along the star-facing pillar tips and flanks.
      float cap = 1.0 - smoothstep(0.0, 0.19, abs(ds - uCavity * 1.12));
      float flank = finger * (1.0 - smoothstep(0.59 + 0.1 * up, 0.68 + 0.1 * up, pn));
      rim = max(rim, (finger * (1.0 - up * 0.45) * cap * 1.55 + flank * 0.85) * edge
        * smoothstep(0.22, 0.52, side) * (1.0 - smoothstep(root, root + .34, ds)));
    }
  }
#endif
#if MORPHOLOGY
  vec2 shape = mix(vec2(1.0), morphology(pg, w4, morphAcross, morphDepth), smoothstep(0.15, 0.9, uGather));
  gas = gas * shape.x + max(0.0, shape.x - 0.92) * edge * 0.14 * (0.45 + 0.85 * ridge);
  dust *= shape.y * 1.15;
  rim *= shape.x * 1.1;
#endif
  if (gas + dust + rim < 0.0003) return vec4(0.0, 0.0, 0.0, shade);
  // Laminae drawn out by the stellar wind: strong extinction in the dark folds,
  // narrow emission from their illuminated edges and intermittent openings.
  vec3 drift = qw * 3.7 + (d4.bga - 0.5) * 0.27;
  vec4 lace = tnoise4(drift);
  vec4 grit = tnoise4(drift * 2.36 + (lace.gab - 0.5) * 0.34);
  float frontD = n + 0.40 * (d4.g - 0.5) + 0.26 * (lace.r - 0.5) + 0.20 * (grit.g - 0.5);
  float seam = exp(-abs(frontD - 0.56) * 45.0);
  float knot = smoothstep(0.44, 0.76, frontD + (lace.a - 0.5) * 0.36);
  float lit = smoothstep(0.23, 0.8, d4.b + 0.7 * (lace.g - 0.5));
  gas *= (0.11 + 2.55 * lit * lit) * (0.22 + 1.6 * grit.r);
  dust *= 0.08 + 3.25 * knot;
  gas *= 1.18 - 0.75 * knot;
  // Cold outer knots carve scalloped cavities. A narrow warm transition
  // follows only the illuminated side, broken up by advected fine grains.
  float ridgeLit = smoothstep(.47, .74, grit.b + .4 * (lace.r - .5));
  dust *= .7 + .58 * ridgeLit;
  rim = rim * (.11 + 2.3 * seam) + seam * gas * (.36 + 1.62 * ridgeLit);
  float g = smoothstep(0.0, 0.45, uGather);
  return vec4(vec3(gas, dust, rim) * g, shade);
}

void main() {
  vec3 ro = uCamLocal;
  vec3 rd = normalize(vLocal - ro);
  vec2 h = sphereHit(ro, rd, uR);
  if (h.y <= 0.0) discard;

  // Uniform slices perpendicular to the viewing direction. Sampling the
  // chord in equal fractions compresses the noise against the silhouette.
  float dt = (2.0 * uR) / float(STEPS);
  float t0 = max(-dot(ro, rd) - uR, 0.0);
  // Skip empty slices in front of the sphere without moving the sample grid.
  float t = t0 + dt * (0.5 + max(0., floor((h.x - t0) / dt + 0.5)));
  vec3 col = vec3(0.0);
  float T = 1.0;
  float ts[NSTARS];
  float Ts[NSTARS];
  for (int j = 0; j < NSTARS; j++) {
    ts[j] = dot(uStars[j].xyz - ro, rd);
    Ts[j] = ts[j] < t0 ? 1.0 : -1.0;
  }
  float sw = uTime * 0.006 * uSwirl;
  vec2 swCS = vec2(cos(sw), sin(sw));
#if MORPHOLOGY
  vec3 morphAcross = normalize(cross(uMorphAxis, vec3(0.0, 0.0, 1.0)));
  vec3 morphDepth = cross(morphAcross, uMorphAxis);
#endif
  vec3 freqAniso = (0.22 * uFreq) * uAniso;
  for (int i = 0; i < STEPS; i++) {
    if (t > h.y) break;
    vec3 p = ro + rd * t;
    vec3 Ls = normalize(uS0 - p) * freqAniso;
#if MORPHOLOGY
    vec4 f = field(p, Ls, swCS, morphAcross, morphDepth);
#else
    vec4 f = field(p, Ls, swCS);
#endif
    float gas = f.x;
    float dust = f.y;
    float shade = f.w;
    if (gas + dust + f.z <= 0.002) {
      for (int j = 0; j < NSTARS; j++) {
        if (Ts[j] < 0.0 && ts[j] < t + dt * 0.5) Ts[j] = T;
      }
      t += dt;
      continue;
    }
    vec3 em = vec3(0.0);
    if (gas + dust > 0.002) {
      float F = 0.0;
      for (int j = 0; j < NSTARS; j++) {
        vec3 d = uStars[j].xyz - p;
        F += uStars[j].w / (0.028 + dot(d, d) * 7.2);
      }
      // H-alpha in the cool outskirts, vivid OIII close to hot stars, sculpted by directional self-shadow.
      vec3 ion = mix(uA, uB, smoothstep(0.44, 2.68, F * (0.49 + shade)));
      em = ion * gas * (0.46 * uGlowUp + F * 0.54) * (0.26 + 0.98 * shade);
      // Before the stars ignite, the gathering gas glows faintly cold.
      em += vec3(0.3, 0.42, 0.62) * (gas + dust * 0.4) * uWisp;
      em += uC * dust * min(F, 4.0) * uRefl * 0.055 * (0.3 + 0.7 * shade);
#if MORPHOLOGY
      // Warm mineral back-scatter only on the lit face of dense dust so dark pillar cores stay inky.
      em += uDustC * (dust / (1.0 + dust * 1.4)) * (0.012 * uGlowUp + 0.04 * min(F, 3.0)) * shade;
#endif
      // Incandescent photo-evaporation rims along star-facing dust & pillar ridges.
      em += mix(uRimC, ion, 0.14) * f.z * (0.24 * uGlowUp + min(F, 3.4)) * 2.12;
    }
    em *= uBright;
    float sig = (dust * 13.8 + gas * 0.95) * uDensity;
    float a = exp(-sig * dt);
    // Exact emission over the step for constant extinction.
    col += T * em * (sig > 1e-4 ? (1.0 - a) / sig : dt);
    for (int j = 0; j < NSTARS; j++) {
      if (Ts[j] < 0.0 && ts[j] < t + dt * 0.5)
        Ts[j] = T * mix(1., a, clamp(0.5 + (ts[j] - t) / dt, 0., 1.));
    }
    T *= a;
    t += dt;
    if (T < 0.012) break;
  }
  // The stars: jewel-like cores, dust-reddened extinction, and crisp diffraction glints on the brightest stars.
  for (int j = 0; j < NSTARS; j++) {
    float lum = uStars[j].w;
    if (lum <= 0.0 || ts[j] <= 0.0) continue;
    float tr = Ts[j] < 0.0 ? T : Ts[j];
    vec3 off = ro + rd * ts[j] - uStars[j].xyz;
    float d2 = dot(off, off);
    float px = ts[j] * uFootprint;
    float wc = max(0.0065, 1.15 * px);
    float core = exp(-d2 / (wc * wc)) * min(1.0, 0.0065 / wc) * 2.5;
    // Bounded halo (no long tails reaching the edge of the march sphere).
    float halo = (0.0022 / (d2 + 0.0022) - 0.0022 / 0.2522) * 0.16 * step(d2, 0.25) + exp(-d2 / 0.028) * 0.05;
    float u = dot(off, uRight);
    float v = dot(off, uUp);
    float sw = max(px * 0.72, 0.0012);
    float spLen = j == 0 ? 0.13 : 0.075;
    float spikes = (exp(-abs(u) / spLen) * exp(-v * v / (sw * sw)) + exp(-abs(v) / spLen) * exp(-u * u / (sw * sw))) * (j == 0 ? 0.52 : 0.26);
    // Dust extinction reddens embedded stars naturally rather than turning them muddy grey.
    vec3 sc = mix(uStarC[j] * vec3(1.15, 0.62, 0.32), uStarC[j], pow(tr, 0.65));
    col += (mix(sc, vec3(1.0), 0.68) * core * 3.4 + sc * (halo + spikes)) * lum * mix(tr, 1.0, 0.12);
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
    float wj = 0.004 + aa * 0.014;
    float body = exp(-dot(dq, dq) / (wj * wj)) * 1.7725 * wj / sn * smoothstep(0.02, 0.07, aa) * (1.0 - smoothstep(uJet.w * 0.75, uJet.w, aa));
    vec3 kp = uJetP + uJet.xyz * sign(tc) * uJet.w * 0.93;
    vec3 kd = ro + rd * dot(kp - ro, rd) - kp;
    float bow = (length(kd) - 0.025) / 0.007;
    float knot = exp(-dot(kd, kd) / 0.00035) + 0.24 * exp(-bow * bow) * smoothstep(-0.01, 0.02, dot(kd, uJet.xyz) * sign(tc));
    float trj = Ts[JET_STAR] < 0.0 ? T : Ts[JET_STAR];
    float pulse = 0.84 + 0.29 * sin(aa * 82. - uTime * 2.4);
    col += uJetC * (body * pulse * 28.0 + knot * 2.4) * smoothstep(0., .04, sc) * uJetOn * uBright * mix(trj, 1.0, 0.3);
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
  if (museum || level === 'low') return { steps: 22, oct: 2, rim: false };
  if (level === 'medium') return { steps: 32, oct: 3, rim: true };
  return { steps: 42, oct: 4, rim: true };
}

export class NebulaView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;
  private readonly body = new THREE.Group();
  private readonly cluster: StarClusters;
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
    this.cluster = nursery(p, this.museum);
    this.cluster.setQuality(opts.quality);
    this.body.add(this.mesh, this.cluster.points);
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
    this.cluster.reveal(smooth(band(t, 0.43, 0.94)));
    this.mesh.visible = t > 0.001;
  }

  setContainment(_radius: number | null): void {
    // The cloud is bounded by its own soft sphere (well inside any orb).
  }

  setSunDirection(_dir: THREE.Vector3): void {
    // Self-luminous.
  }

  setQuality(level: QualityLevel): void {
    this.cluster.setQuality(level);
    const next = this.defines(level);
    const cur = this.material.defines;
    if (Object.entries(next).every(([k, v]) => cur[k] === v)) return;
    this.material.defines = next;
    this.material.needsUpdate = true;
  }

  qualityProbeObjects(level: QualityLevel): { objects: THREE.Object3D[]; dispose(): void } | null {
    const next = this.defines(level);
    const cur = this.material.defines;
    if (Object.entries(next).every(([k, v]) => cur[k] === v)) return null;
    const mat = new THREE.ShaderMaterial({
      name: this.material.name, vertexShader: VERT, fragmentShader: this.material.fragmentShader,
      uniforms: this.u, side: THREE.BackSide, transparent: true,
    });
    mat.defines = next;
    mat.needsUpdate = true;
    return {
      objects: [new THREE.Mesh(this.mesh.geometry, mat)],
      dispose: () => mat.dispose(),
    };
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
    this.cluster.dispose();
    this.material.dispose();
    releaseNoise3D();
  }
}
