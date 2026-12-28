/**
 * Stardust (星尘): one GPU particle system for both chains of the game's visual language.
 *
 *   birth: burst (out of the pod core) → disc (tilted Keplerian spiral) → condense (onto a sphere)
 *   sell:  dissolve (off a sphere, rim first) → stream (along a curve to a world-space target)
 *
 * Every particle's position, colour and size is computed in the vertex shader from a handful of
 * uniforms, so there is no per-frame CPU work and every phase can be scrubbed both ways. Phases of
 * one chain overlap freely; setting `dissolve` or `stream` above 0 switches to the sell chain.
 */
import * as THREE from 'three';
import { Rng } from '../core/rng';
import type { QualityLevel } from '../render/quality';
import { DUST_PALETTES, clampGrade, saturate } from './palette';

export const STARDUST_COUNTS: Readonly<Record<QualityLevel, number>> = { low: 12000, medium: 30000, high: 60000 };

export interface StardustPhases {
  burst: number;
  disc: number;
  condense: number;
  dissolve: number;
  stream: number;
}

export interface StardustOptions {
  quality?: QualityLevel;
  /** Overrides the quality's particle count. */
  count?: number;
  seed?: number;
}

export interface DiscShape {
  /** Inner and outer radius of the accretion disc (object units). */
  inner: number;
  outer: number;
  /** Vertical scale of the disc (it flares outwards). */
  thickness: number;
  /** Tilt of the disc plane (radians) and the azimuth of the tilt axis. */
  tilt: number;
  tiltAzimuth: number;
  /** Arm pitch (larger winds the arms tighter). */
  twist: number;
}

export interface StreamTiming {
  /** Fraction of the stream window one particle spends travelling (0..1). */
  travel: number;
  /** Number of packets that arrive one after another (sync a tick to each). */
  packets: number;
  /** Spread of start times within a packet, as a fraction of the packet interval (0..1). */
  jitter: number;
}

const VERT = /* glsl */ `
#define TAU 6.28318530718
uniform float uTime;
uniform float uBurst;
uniform float uDisc;
uniform float uCondense;
uniform float uDissolve;
uniform float uStream;
uniform float uSell;
uniform float uRadius;
uniform vec3 uDiscShape;    // inner, outer, thickness
uniform vec2 uArms;         // count, twist
uniform mat3 uDiscBasis;
uniform vec3 uOrigin;
uniform vec3 uSellCenter;
uniform vec3 uStreamTarget;
uniform vec3 uStreamBend;
uniform vec3 uStreamTiming; // travel, packets, jitter
uniform float uSize;
uniform float uViewH;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColHot;
uniform float uShift;
uniform float uPrism;
uniform float uIntensity;
attribute vec4 aRandA;
attribute vec4 aRandB;
varying vec3 vColor;
varying float vKind;

float easeOut3(float x) { float y = 1.0 - x; return 1.0 - y * y * y; }
float smooth01(float x) { return x * x * (3.0 - 2.0 * x); }
vec3 hue(float h) { return clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
vec3 rotY(vec3 p, float a) { float c = cos(a); float s = sin(a); return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z); }
vec3 bez3(vec3 a, vec3 b, vec3 c, vec3 d, float t) {
  float u = 1.0 - t;
  return u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d;
}

void main() {
  float r0 = position.x;
  float r1 = position.y;
  float r2 = position.z;
  float r3 = aRandA.x;
  float r4 = aRandA.y;
  float r5 = aRandA.z;
  float r6 = aRandA.w;
  float r7 = aRandB.x;
  float r8 = aRandB.y;
  float r9 = aRandB.z;
  float r10 = aRandB.w;
  float r11 = fract(r0 * 91.71 + r4 * 13.37);
  float r12 = fract(r2 * 57.13 + r7 * 29.41);
  float T = uTime;
  // 0 = soft haze puff, 1 = dust grain, 2 = rare sparkle
  float kind = r1 < 0.07 ? 0.0 : (r1 > 0.993 ? 2.0 : 1.0);
  float gm = sqrt(-2.0 * log(max(r3, 1e-4)));
  float g1 = clamp(gm * cos(TAU * r4), -2.6, 2.6);
  float g2 = clamp(gm * sin(TAU * r4), -2.6, 2.6);

  vec3 world;
  float alpha;
  float heat;
  float bright;
  float colT;
  float hueAngle;
  float sizeMul = 1.0;
  float sizeDepth = -1.0;

  if (uSell < 0.5) {
    // ---------------- birth chain ----------------
    float inner = uDiscShape.x;
    float outer = uDiscShape.y;
    float rn = r0;
    float rd = mix(inner, outer, pow(rn, 1.1));
    // Keplerian-ish: inner dust orbits faster.
    float omega = min(0.62 * pow(rd, -1.5), 2.2);
    float th = r2 * TAU + omega * T;
    // Spiral arms as a density wave: dust crowds towards the arm crests without winding up.
    float arms = uArms.x;
    float pitch = uArms.y * log(rd / inner);
    float member = step(0.22, r6);
    float thd = th - member * (0.8 / arms) * sin(arms * (th - 0.18 * T - pitch));
    float arm = 0.5 + 0.5 * cos(arms * (thd - 0.18 * T - pitch));
    // Long filaments gather at the leading edge of each arm. The
    // secondary ripple travels with the dust rather than the density wave.
    float fold = sin(3.0 * thd - 2.1 * pitch + omega * T * .28);
    float crest = arm * arm * member;
    float yd = g1 * uDiscShape.z * (0.3 + 1.25 * rn) * mix(1.0, 0.6, arm * member);
    yd += uDiscShape.z * .57 * fold * (rn + .14);
    float rdd = rd * (1.0 + g2 * .03 + .026 * fold * crest);
    // The puffy cloud the burst first settles into.
    float rc = 0.1 + rd * (0.2 + 0.55 * r5);
    float yc = g2 * 0.28 * (0.4 + rn) + 0.14;
    float thc = th + 0.9 * (1.0 - rn);
    float wd = smooth01(clamp((uDisc - 0.35 * r12) / 0.65, 0.0, 1.0));
    float rm = mix(rc, rdd, wd);
    float ym = mix(yc, yd, wd);
    float thm = mix(thc, thd, wd);
    // Condense: inner dust first, spiralling in and wrapping onto the sphere.
    float cd = clamp((uCondense - 0.42 * rn * (0.75 + 0.25 * r8)) / 0.58, 0.0, 1.0);
    float ec = smooth01(cd);
    float lat = asin(clamp(2.0 * r9 - 1.0, -1.0, 1.0));
    float thf = thm + ec * (2.0 + 2.2 * rn);
    float R = uRadius * (1.0 + 0.03 * (r10 - 0.5) + (kind < 0.5 ? 0.02 : 0.0));
    float hr = mix(rm, R * cos(lat), ec);
    float hy = mix(ym, R * sin(lat), smoothstep(0.2, 1.0, cd));
    vec3 pd = vec3(cos(thf) * hr, hy, sin(thf) * hr);
    float pl = length(pd);
    if (cd > 0.0 && pl < R) pd *= R / max(pl, 1e-4);
    vec3 target = uDiscBasis * pd;
    // Burst: out of the core, up through the open petals, spiralling out to the target.
    float q = clamp((uBurst - r7 * 0.55) / 0.45, 0.0, 1.0);
    float eq = easeOut3(q);
    vec3 b0 = uOrigin + (vec3(r8, r9, r10) - 0.5) * 0.1;
    vec3 b1 = b0 + vec3(0.0, 0.75 + 0.6 * r11, 0.0);
    vec3 b2 = vec3(target.x * 0.75, target.y + 0.45 + 0.4 * r6, target.z * 0.75);
    vec3 pb = bez3(b0, b1, b2, target, eq);
    pb = rotY(pb - uOrigin, -(1.0 - eq) * (1.0 - eq) * (1.8 + 1.4 * r4)) + uOrigin;
    world = (modelMatrix * vec4(pb, 1.0)).xyz;
    alpha = smoothstep(0.0, 0.06, q);
    float core = 1.0 - smoothstep(0.0, 0.45, rd - inner);
    // Give the collapsing shell a day and night side before ignition.
    // The far side gradually disappears through the nearer dust.
    vec3 normal = normalize(target + vec3(.0001));
    float light = smoothstep(-.42,.87,dot(normal,vec3(.627,.282,.727)));
    float face = dot(normal, normalize(cameraPosition - world));
    float front = smoothstep(-.42,.28,face);
    float edge = 1. - smoothstep(.01,.32,abs(face));
    float wave = 4. * ec * (1.-ec);
    heat = (1.0 - smoothstep(0.0, 0.55, q)) * .85 + core * .66 * wd * (1. - ec)
      + wave * (.22 + .41 * crest) + ec * (.08 + .51 * light + .2 * edge);
    bright = mix(1., .39 + .58 * arm + .52 * crest * (1. + .4 * fold), wd * member)
      * (1. + 1.31 * core * wd * (1.-ec)) * (1. + wave * .5);
    bright *= mix(1., (.6 + 1.62 * light + .68 * edge) * (.38 + .86 * front), ec);
    colT = clamp(r3 * 0.55 + uShift * 0.6 - 0.12 + rn * 0.2, 0.0, 1.0);
    hueAngle = thm;
  } else {
    // ---------------- sell chain ----------------
    float z = 2.0 * r9 - 1.0;
    float ph = TAU * r10;
    float sxy = sqrt(max(0.0, 1.0 - z * z));
    vec3 dir = vec3(sxy * cos(ph), z, sxy * sin(ph));
    vec3 cW = (modelMatrix * vec4(uSellCenter, 1.0)).xyz;
    vec3 dirW = normalize(mat3(modelMatrix) * dir);
    // The rim (as seen from the camera) lets go first.
    float facing = abs(dot(dirW, normalize(cameraPosition - cW)));
    float dd = clamp((uDissolve - facing * 0.5 - r8 * 0.14) / 0.36, 0.0, 1.0);
    float ed = easeOut3(dd);
    vec3 tang = normalize(cross(vec3(0.0, 1.0, 0.0), dir) + vec3(1e-4, 0.0, 0.0));
    vec3 drift = dir * uRadius * (0.04 + 0.4 * r5 * r5) * ed + tang * uRadius * 0.3 * ed * (0.4 + r6) + vec3(0.0, 0.22, 0.0) * uRadius * ed * ed;
    vec3 turb = vec3(sin(T * 1.3 + r0 * 40.0), sin(T * 1.1 + r1 * 40.0), sin(T * 0.9 + r2 * 40.0)) * 0.045 * uRadius * ed;
    vec3 p0 = (modelMatrix * vec4(uSellCenter + dir * uRadius * (1.0 + 0.012 * g1) + drift + turb, 1.0)).xyz;
    float travel = uStreamTiming.x;
    float K = uStreamTiming.y;
    float s0 = (floor(r6 * K) + r7 * uStreamTiming.z) / K * (1.0 - travel);
    float sp = clamp((uStream - s0) / travel, 0.0, 1.0);
    float es = sp * sp * (2.0 - sp);
    vec3 p2 = uStreamTarget;
    float L = length(p2 - p0);
    vec3 ctrl = mix(p0, p2, 0.45) + uStreamBend * (0.8 + 0.4 * r8) + (vec3(r3, r4, r11) - 0.5) * L * 0.1;
    world = mix(mix(p0, ctrl, es), mix(ctrl, p2, es), es);
    alpha = smoothstep(0.0, 0.08, max(dd, sp * 6.0)) * (1.0 - step(1.0, sp));
    heat = 0.2 + 0.6 * es + 0.3 * (1.0 - smoothstep(0.0, 0.4, dd));
    bright = 1.5 + 2.2 * es;
    sizeMul = mix(1.0, 0.55, es);
    // Size by the start depth so dust doesn't balloon as it flies towards the camera.
    sizeDepth = -(viewMatrix * vec4(p0, 1.0)).z;
    colT = clamp(r3 * 0.55 + uShift * 0.45, 0.0, 1.0);
    hueAngle = ph;
  }

  vec3 base = mix(uColA, uColB, colT);
  if (uPrism > 0.0) {
    vec3 pr = hue(fract(r0 * 0.45 + hueAngle / TAU + T * 0.05)) * 0.55 + 0.45;
    base = mix(base, pr * 1.05, uPrism * (0.2 + 0.45 * uShift));
  }
  vec3 col = mix(base, uColHot, clamp(heat, 0.0, 1.0));
  float b = (0.12 + 1.15 * r5 * r5 * r5) * bright;
  // A few grains catch the light now and then.
  float tw = pow(max(0.0, sin(T * (1.3 + 2.4 * r4) + r6 * 60.0)), 36.0) * step(0.62, r9);
  b *= 1.0 + 1.6 * tw;
  if (kind < 0.5) {
    b *= 0.075;
    sizeMul *= 8.0;
  } else if (kind > 1.5) {
    b *= 2.2;
    sizeMul *= 2.3;
  }
  // No single grain may outshine the cloud (bloom would turn it into a blob).
  b = min(b, 4.0);

  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = sizeDepth > 0.0 ? sizeDepth : -mv.z;
  float px = uSize * (0.55 + 0.9 * r12 * r12) * sizeMul * uViewH * 0.5 * projectionMatrix[1][1] / max(depth, 0.05);
  // Sub-2px grains keep their energy but not their aliasing.
  float energy = 1.0;
  if (px < 2.0) {
    energy = px * px * 0.25;
    px = 2.0;
  }
  gl_PointSize = px;
  vColor = col * b * uIntensity * alpha * energy;
  vKind = kind;
  if (alpha <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
  }
}
`;

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vKind;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(c, c);
  if (d2 >= 1.0) discard;
  float a;
  if (vKind < 0.5) {
    a = exp(-d2 * 5.0) * (1.0 - d2);
  } else {
    a = (exp(-d2 * 16.0) + 0.16 * exp(-d2 * 3.5)) * (1.0 - d2);
    if (vKind > 1.5) {
      float sx = exp(-abs(c.y) * 26.0) * (1.0 - abs(c.x));
      float sy = exp(-abs(c.x) * 26.0) * (1.0 - abs(c.y));
      a += (sx + sy) * 0.35;
    }
  }
  gl_FragColor = vec4(vColor * a, 1.0);
}
`;

const REF_COUNT = 30000;
const _v2 = new THREE.Vector2();
const _m4 = new THREE.Matrix4();
const _e = new THREE.Euler();

export class Stardust {
  readonly object: THREE.Points;
  readonly count: number;
  /** When true, `update(time)` drives the swirl clock; set false and call `setTime` to scrub. */
  autoTime = true;
  readonly uniforms: { [name: string]: THREE.IUniform };
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly state: StardustPhases = { burst: 0, disc: 0, condense: 0, dissolve: 0, stream: 0 };
  private readonly disc: DiscShape = { inner: 0.14, outer: 2.6, thickness: 0.05, tilt: 0.32, tiltAzimuth: 0.4, twist: 1.35 };
  private readonly timing: StreamTiming = { travel: 0.4, packets: 14, jitter: 0.65 };
  private grade = 0;
  private shiftAmount = 0;
  private intensity = 1;
  private opacity = 1;

  constructor(opts: StardustOptions = {}) {
    this.count = Math.max(1, Math.floor(opts.count ?? STARDUST_COUNTS[opts.quality ?? 'high']));
    const n = this.count;
    const rng = new Rng((opts.seed ?? 0x5eed) >>> 0);
    const seeds = new Float32Array(n * 3);
    const randA = new Float32Array(n * 4);
    const randB = new Float32Array(n * 4);
    for (let i = 0; i < n * 3; i++) seeds[i] = rng.next();
    for (let i = 0; i < n * 4; i++) randA[i] = rng.next();
    for (let i = 0; i < n * 4; i++) randB[i] = rng.next();
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    this.geometry.setAttribute('aRandA', new THREE.BufferAttribute(randA, 4));
    this.geometry.setAttribute('aRandB', new THREE.BufferAttribute(randB, 4));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);

    this.uniforms = {
      uTime: { value: 0 },
      uBurst: { value: 0 },
      uDisc: { value: 0 },
      uCondense: { value: 0 },
      uDissolve: { value: 0 },
      uStream: { value: 0 },
      uSell: { value: 0 },
      uRadius: { value: 1 },
      uDiscShape: { value: new THREE.Vector3() },
      uArms: { value: new THREE.Vector2(2, 2.1) },
      uDiscBasis: { value: new THREE.Matrix3() },
      uOrigin: { value: new THREE.Vector3() },
      uSellCenter: { value: new THREE.Vector3() },
      uStreamTarget: { value: new THREE.Vector3(0, 2, 4) },
      uStreamBend: { value: new THREE.Vector3(0, 0.8, 0) },
      uStreamTiming: { value: new THREE.Vector3() },
      uSize: { value: 0.014 * Math.pow(REF_COUNT / n, 0.2) },
      uViewH: { value: 1080 },
      uColA: { value: new THREE.Color() },
      uColB: { value: new THREE.Color() },
      uColHot: { value: new THREE.Color() },
      uShift: { value: 0 },
      uPrism: { value: 0 },
      uIntensity: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({
      name: 'Stardust',
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.object = new THREE.Points(this.geometry, this.material);
    this.object.name = 'Stardust';
    this.object.frustumCulled = false;
    this.object.renderOrder = 4;
    this.object.onBeforeRender = (renderer) => {
      const rt = renderer.getRenderTarget();
      this.uniforms.uViewH.value = rt ? rt.height : renderer.getDrawingBufferSize(_v2).y;
    };
    this.setDiscShape({});
    this.setStreamTiming({});
    this.setGrade(0);
    this.applyPhases();
  }

  get phases(): Readonly<StardustPhases> {
    return this.state;
  }

  /** Set any subset of the phase controls (each 0..1). */
  setPhases(p: Partial<StardustPhases>): void {
    for (const k of Object.keys(p) as Array<keyof StardustPhases>) {
      const v = p[k];
      if (v !== undefined) this.state[k] = saturate(v);
    }
    this.applyPhases();
  }

  setBurst(t: number): void {
    this.setPhases({ burst: t });
  }
  setDisc(t: number): void {
    this.setPhases({ disc: t });
  }
  setCondense(t: number): void {
    this.setPhases({ condense: t });
  }
  setDissolve(t: number): void {
    this.setPhases({ dissolve: t });
  }
  setStream(t: number): void {
    this.setPhases({ stream: t });
  }

  /** Palette, arm count and colour shift from DESIGN.md §8 (孤品 is prismatic). */
  setGrade(grade: number): void {
    this.grade = clampGrade(grade);
    const p = DUST_PALETTES[this.grade];
    (this.uniforms.uColA.value as THREE.Color).set(p.a);
    (this.uniforms.uColB.value as THREE.Color).set(p.b);
    (this.uniforms.uColHot.value as THREE.Color).set(p.hot);
    this.uniforms.uPrism.value = p.prism;
    (this.uniforms.uArms.value as THREE.Vector2).x = p.arms;
    this.shiftAmount = p.shift;
    this.applyPhases();
  }

  get currentGrade(): number {
    return this.grade;
  }

  /** The swirl clock in seconds; for scrubbable sequences pass sequence-local time. */
  setTime(t: number): void {
    this.uniforms.uTime.value = t;
  }

  update(time: number, _dt = 0): void {
    if (this.autoTime) this.setTime(time);
  }

  /** Radius of the protobody (condense) and of the sold body (dissolve), object units. */
  setRadius(r: number): void {
    this.uniforms.uRadius.value = Math.max(1e-3, r);
  }

  setDiscShape(shape: Partial<DiscShape>): void {
    Object.assign(this.disc, shape);
    const d = this.disc;
    (this.uniforms.uDiscShape.value as THREE.Vector3).set(d.inner, Math.max(d.outer, d.inner + 0.01), d.thickness);
    (this.uniforms.uArms.value as THREE.Vector2).y = d.twist;
    _e.set(d.tilt, d.tiltAzimuth, 0, 'YXZ');
    (this.uniforms.uDiscBasis.value as THREE.Matrix3).setFromMatrix4(_m4.makeRotationFromEuler(_e));
  }

  /** Where the burst comes from (object space), e.g. the pod core. */
  setOrigin(v: THREE.Vector3): void {
    (this.uniforms.uOrigin.value as THREE.Vector3).copy(v);
  }

  /** Centre of the sphere that dissolves (object space). */
  setSellCenter(v: THREE.Vector3): void {
    (this.uniforms.uSellCenter.value as THREE.Vector3).copy(v);
  }

  /**
   * World-space point the stream flows to (e.g. just in front of the camera under the balance),
   * and a world-space bend added to the curve's control point (default: up).
   */
  setStreamTarget(world: THREE.Vector3, bend?: THREE.Vector3): void {
    (this.uniforms.uStreamTarget.value as THREE.Vector3).copy(world);
    if (bend) (this.uniforms.uStreamBend.value as THREE.Vector3).copy(bend);
  }

  setStreamTiming(timing: Partial<StreamTiming>): void {
    Object.assign(this.timing, timing);
    const t = this.timing;
    t.travel = Math.min(0.95, Math.max(0.05, t.travel));
    t.packets = Math.max(1, Math.round(t.packets));
    t.jitter = saturate(t.jitter);
    (this.uniforms.uStreamTiming.value as THREE.Vector3).set(t.travel, t.packets, t.jitter);
  }

  get streamTiming(): Readonly<StreamTiming> {
    return this.timing;
  }

  /** Stream value (0..1) at which the centre of each packet arrives: fire a tick at each. */
  streamArrivals(): number[] {
    const { travel, packets, jitter } = this.timing;
    return Array.from({ length: packets }, (_, k) => ((k + jitter * 0.5) / packets) * (1 - travel) + travel);
  }

  /** Fraction (0..1) of all particles that have reached the target at a stream value. */
  arrivedFraction(stream: number): number {
    const { travel, packets: K, jitter: J } = this.timing;
    const w = (J / K) * (1 - travel);
    let sum = 0;
    for (let k = 0; k < K; k++) {
      const a0 = (k / K) * (1 - travel) + travel;
      sum += w > 1e-6 ? saturate((stream - a0) / w) : stream >= a0 ? 1 : 0;
    }
    return sum / K;
  }

  /** Overall brightness (1 = default) and opacity (fade out as the body takes over). */
  setIntensity(i: number): void {
    this.intensity = Math.max(0, i);
    this.applyPhases();
  }

  setOpacity(a: number): void {
    this.opacity = saturate(a);
    this.applyPhases();
  }

  /** World-space grain size (default 0.014 at 30k particles). */
  setSize(s: number): void {
    this.uniforms.uSize.value = s * Math.pow(REF_COUNT / this.count, 0.2);
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  private applyPhases(): void {
    const s = this.state;
    const u = this.uniforms;
    u.uBurst.value = s.burst;
    u.uDisc.value = s.disc;
    u.uCondense.value = s.condense;
    u.uDissolve.value = s.dissolve;
    u.uStream.value = s.stream;
    const sell = s.dissolve > 0 || s.stream > 0;
    u.uSell.value = sell ? 1 : 0;
    // 绝品 travels amethyst → gold, 孤品 gold → prismatic over the sequence.
    const progress = sell ? saturate(s.dissolve * 0.4 + s.stream * 0.6) : saturate(s.disc * 0.45 + s.condense * 0.55);
    u.uShift.value = this.shiftAmount * progress;
    // Fewer particles each carry a little more light so every quality level reads the same.
    u.uIntensity.value = 1.6 * this.intensity * this.opacity * Math.pow(REF_COUNT / this.count, 0.6);
    this.object.visible = this.opacity > 0 && this.intensity > 0 && (sell || s.burst > 0);
  }
}
