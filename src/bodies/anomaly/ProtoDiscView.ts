import * as THREE from 'three';
import type { QualityLevel } from '../../render/quality';
import type { AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { COMMON_GLSL } from './glsl';
import { acquireNoise3D, releaseNoise3D } from './noise3d';
import type { ProtoDiscParams } from './params';
import { band, ease, smooth } from './reveal';

/*
 * Protoplanetary disc (ALMA / JWST aesthetic): a flared 3D volumetric dust & gas accretion disc
 * ray-marched around a blazing T-Tauri protostar, with dark equatorial self-shadowing, carved
 * planetary gaps, orbiting incandescent protoplanets raising spiral wakes, and optional bipolar
 * Herbig-Haro protostellar jets.
 */

const R_HULL = 1.44;
const MAX_GAPS = 3;

const VERT = /* glsl */ `
uniform float uHull;
varying vec3 vLocal;
void main() {
  vLocal = position * uHull;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.0);
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uCamLocal;
uniform float uR;
uniform float uDiscIn;
uniform float uDiscOut;
uniform float uFlare;
uniform vec3 uStarCol;
uniform vec3 uDustA;
uniform vec3 uDustB;
uniform vec3 uJetCol;
uniform float uSpiralArms;
uniform int uGapCount;
uniform vec4 uGaps[${MAX_GAPS}]; // r, width, phase, speed
uniform float uPlanetSize[${MAX_GAPS}];
uniform float uJetStr;
uniform float uJetLen;
uniform float uBright;
uniform vec3 uNoiseOff;
uniform float uTime;
uniform float uFlatten;
uniform float uIgnite;
uniform float uGapsOn;
uniform float uAlpha;
uniform float uMaxR;
uniform float uFootprint;
uniform vec3 uRight;
uniform vec3 uUp;
varying vec3 vLocal;

void main() {
  vec3 ro = uCamLocal;
  vec3 rd = normalize(vLocal - ro);
  vec2 h = sphereHit(ro, rd, uR);
  if (h.y <= 0.0) discard;
  float t0 = max(h.x, 0.0);
  float t1 = h.y;
  float dt = (t1 - t0) / float(STEPS);
  // Depth of the thin settled layer through the flared envelope.
  float pitch = abs(rd.y);
  float mid = -ro.y / (rd.y < 0.0 ? -max(pitch, 0.001) : max(pitch, 0.001));
  float t = t0 + dt * 0.5;

  vec3 col = vec3(0.0);
  float T = 1.0;
  float transmission = 1.0;

  // Star ray intersection parameter along view ray (for proper front-disc occlusion).
  float tStar = dot(-ro, rd);
  float TStar = tStar < t0 ? 1.0 : -1.0;

  // Precompute current protoplanet positions in disc-local space.
  vec3 plPos[${MAX_GAPS}];
  float tPl[${MAX_GAPS}];
  float TPl[${MAX_GAPS}];
  for (int k = 0; k < ${MAX_GAPS}; k++) {
    if (k < uGapCount) {
      float a = uGaps[k].z + uTime * uGaps[k].w;
      plPos[k] = vec3(cos(a) * uGaps[k].x, 0.0, sin(a) * uGaps[k].x);
      tPl[k] = dot(plPos[k] - ro, rd);
      TPl[k] = tPl[k] < t0 ? 1.0 : -1.0;
    } else {
      plPos[k] = vec3(9.0);
      tPl[k] = -1.0;
      TPl[k] = 1.0;
    }
  }

  float flareScale = mix(uFlare * 2.4, uFlare, uFlatten);
  float contLim = min(uMaxR, uR);

  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * t;
    float r = length(p.xz);
    float thick = 0.022 + flareScale * pow(max(r, 0.05), 1.32);
    float ay = abs(p.y);

    if (ay < thick * 3.1 && r > uDiscIn * 0.72 && r < min(uDiscOut * 1.08, contLim)) {
      float vert = exp(-(ay * ay) / (thick * thick));
      float innerEdge = smoothstep(uDiscIn * 0.78, uDiscIn * 1.12, r);
      float outerEdge = 1.0 - smoothstep(uDiscOut * 0.74, min(uDiscOut * 1.04, contLim), r);
      float ang = atan(p.z, p.x);
      float lr = log(max(r / uDiscIn, 0.6));
      // Differential Keplerian shear (explicit textureLod avoids D3D11 X3595 gradient-in-loop warning).
      float spinA = ang - uTime * 0.14 - 1.9 * lr;
      vec3 q = vec3(cos(spinA) * r * 0.9, p.y * 3.2, sin(spinA) * r * 0.9) + uNoiseOff;
      vec4 nz = textureLod(uNoise, q * 1.45, 0.0);
      float fineRings = 0.68 + 0.32 * sin(r * 24.0 + (nz.x - 0.5) * 2.6);
      float spiral = 1.0;
      if (uSpiralArms > 0.5) {
        float sp = 0.5 + 0.5 * cos(uSpiralArms * (ang - uTime * 0.14) + 7.2 * lr + (nz.y - 0.5) * 1.8);
        spiral = 0.46 + 0.92 * pow(sp, 1.8);
      }

      // Carved planetary clearing gaps + bright dusty pressure-bump rims + trailing wake arcs.
      float gapMul = 1.0;
      float rimBoost = 0.0;
      for (int k = 0; k < ${MAX_GAPS}; k++) {
        if (k >= uGapCount) break;
        float dr = abs(r - uGaps[k].x);
        float gw = uGaps[k].y;
        float clear = 1.0 - smoothstep(gw * 0.35, gw * 1.12, dr);
        gapMul *= 1.0 - clear * 0.92 * uGapsOn;
        float edgeBump = exp(-pow((dr - gw * 1.25) / (gw * 0.55), 2.0));
        rimBoost += edgeBump * 0.85 * uGapsOn;
        // Faint hot gas wake trailing behind each accreting protoplanet.
        float pAng = uGaps[k].z + uTime * uGaps[k].w;
        float dPhi = mod(pAng - ang + 6.2831853, 6.2831853);
        float wake = exp(-dPhi * 1.9) * exp(-(dr * dr) / (gw * gw * 0.5)) * smoothstep(0.0, 0.15, dPhi);
        rimBoost += wake * 1.35 * uGapsOn;
      }

      float rho = 0.76 * vert * innerEdge * outerEdge * (0.45 + 0.75 * nz.x) * fineRings * spiral * (gapMul + rimBoost * 0.28);
      if (rho > 0.002) {
        // Flared radiative transfer: top/bottom disc skin catches intense protostellar light; dense midplane is dark.
        float skin = smoothstep(0.18, 1.35, ay / max(thick, 0.01));
        float radialHeat = pow(max(r / uDiscIn, 1.0), -1.25);
        float temp = clamp(radialHeat * 1.18 + rimBoost * 0.28 + skin * 0.22, 0.0, 1.0);
        vec3 dustCol = mix(uDustB, uDustA, smoothstep(0.05, 0.68, temp));
        dustCol = mix(dustCol, mix(uStarCol, vec3(1.0, 0.96, 0.88), 0.4), smoothstep(0.68, 1.0, temp) * 0.62);
        // Dark midplane absorption core vs glowing flared surface skin.
        float litSkin = mix(0.28, 1.42, skin) * (0.60 + 1.02 * radialHeat) + rimBoost * 0.92;
        vec3 em = dustCol * rho * litSkin * uBright * (0.35 + 1.35 * uIgnite);
        float midExt = mix(5.8, 1.6, skin);
        float sig = rho * midExt * 2.1;
        float a = exp(-sig * dt);
        col += T * em * (sig > 1e-4 ? (1.0 - a) / sig : dt);
        transmission *= exp(-sig * clamp(mid - t + 0.5 * dt, 0.0, dt));
        T *= a;
      }
    }

    // Record transmittance at protostar and protoplanet depths.
    if (TStar < 0.0 && tStar < t + dt * 0.5) TStar = T;
    for (int k = 0; k < ${MAX_GAPS}; k++) {
      if (k < uGapCount && TPl[k] < 0.0 && tPl[k] < t + dt * 0.5) TPl[k] = T;
    }
    t += dt;
    if (T < 0.015) break;
  }

  // Settled dust in the mid-plane. Integrate the narrow pressure ridges
  // analytically at the crossing, behind the nearer half of the diffuse gas.
  vec3 plane = ro + rd * mid;
  float radius = length(plane.xz);
  if (pitch > 0.06 && mid > 0.0 && radius > uDiscIn * 0.8 && radius < contLim) {
    float lr = log(radius / uDiscIn);
    float a = atan(plane.z, plane.x);
    float px = mid * uFootprint / pitch;
    float resolve = 1.0 - smoothstep(0.008, 0.04, px);
    float turn = a - 0.14 * uTime;
    vec3 uv = vec3(cos(turn), sin(turn), radius * 2.65) + uNoiseOff;
    vec4 cloud = tnoise4(uv * vec3(0.32, 0.32, 1.0));
    float grain = tnoise(uv * vec3(1.54, 1.54, 2.68));
    float arm = uSpiralArms > 0.5 ? cos(uSpiralArms * turn + 7.2 * lr + (cloud.r - 0.5)) : 0.0;
    float lanes = 0.5 + 0.5 * cos(radius * 64.0 + 2.0 * cloud.r + arm);
    float fine = mix(0.5, grain, 1.0 - smoothstep(0.004, 0.014, px));
    float dust = mix(0.5, 0.06 + lanes * 0.36 + cloud.b * fine, resolve);
    float thread = 0.5 + 0.5 * cos(200.0 * radius + 8.0 * sin(radius * 11.0 + 0.5 * arm) + 3.7 * cloud.g + 2.5 * arm + 1.2 * fine);
    float silk = 1.0 - smoothstep(0.003, 0.014, px);
    dust *= 1.0 + silk * (thread * thread - 0.375) * (0.26 + 1.42 * cloud.a);
    float wakeLight = 0.0;
    float clear = 1.0;
    float rim = 0.0;
    for (int k = 0; k < ${MAX_GAPS}; ++k) {
      if (k >= uGapCount) break;
      float dr = (radius - uGaps[k].x) / uGaps[k].y;
      float angle = uGaps[k].z + uTime * uGaps[k].w - a;
      float wake = cos(angle + 0.68 * dr);
      // A leading and a trailing shock curl out of the gap at the planet.
      float wakePhase = angle + dr * (0.26 + 0.42 * abs(dr)) + 0.08 * (fine - 0.5);
      float shock = (1.0 - cos(wakePhase)) / (0.002 + px * 1.65);
      wakeLight += exp(-shock - 0.7 * dr * dr) * resolve;
      float d = abs(dr + 0.12 * wake + 0.28 * (cloud.r - 0.5));
      float w = 0.18 + min(0.7, px / uGaps[k].y);
      clear *= smoothstep(0.74 - w, 0.74 + w, d);
      float ridge = (d - 1.13) / w;
      rim += exp(-ridge * ridge) * (0.6 + 0.52 * wake) * (0.18 / w);
    }
    float fade = smoothstep(0.06, 0.36, pitch) * smoothstep(0.8 * uDiscIn, 1.14 * uDiscIn, radius)
      * (1.0 - smoothstep(0.8 * uDiscOut, min(uDiscOut, contLim), radius)) * uFlatten;
    vec3 ice = mix(uDustB, uStarCol, 0.32);
    vec3 tint = mix(ice, uDustA, clamp(1.16 - radius + 0.42 * arm + 0.45 * rim, 0.0, 1.0));
    float grains = dust * clear * (0.52 + arm * 0.46) + rim * (0.24 + 0.6 * cloud.g);
    col *= 1.0 - fade * uGapsOn * (1.0 - clear) * 0.6;
    col += (tint * grains + mix(uDustA, uStarCol, 0.48) * wakeLight * 0.78) * transmission * uBright * fade * uGapsOn;
  }

  // Central T-Tauri protostar with warm dusty glow & crisp diffraction glints.
  if (tStar > 0.0) {
    float trS = TStar < 0.0 ? T : TStar;
    vec3 off = ro + rd * tStar;
    float d2 = dot(off, off);
    float px = tStar * uFootprint;
    float rCore = max(0.034, 1.6 * px);
    float core = exp(-d2 / (rCore * rCore)) * 2.8;
    float halo = (0.012 / (d2 + 0.012) - 0.012 / (uR * uR + 0.012)) * 0.26 * step(d2, uR * uR);
    float u = dot(off, uRight);
    float v = dot(off, uUp);
    float sw = max(px * 0.9, 0.0022);
    float spikes = (exp(-abs(u) / 0.24) * exp(-v * v / (sw * sw)) + exp(-abs(v) / 0.24) * exp(-u * u / (sw * sw))) * 0.55;
    vec3 sCol = mix(uStarCol, vec3(1.0), 0.55) * core + uStarCol * (halo + spikes);
    col += sCol * (0.35 + 1.55 * uIgnite) * mix(trS, 1.0, 0.18);
  }

  // Incandescent accreting protoplanets orbiting inside their carved lanes.
  if (uGapsOn > 0.01) {
    for (int k = 0; k < ${MAX_GAPS}; k++) {
      if (k >= uGapCount || tPl[k] <= 0.0) continue;
      float trP = TPl[k] < 0.0 ? T : TPl[k];
      vec3 off = ro + rd * tPl[k] - plPos[k];
      float d2 = dot(off, off);
      float rad = max(uPlanetSize[k] * 0.55, tPl[k] * uFootprint * 1.1);
      float discP = exp(-d2 / (rad * rad)) * 2.6;
      float auraP = exp(-d2 / (rad * rad * 8.5)) * 0.55;
      vec3 pCol = mix(vec3(1.0, 0.52, 0.18), vec3(1.0, 0.94, 0.78), clamp(discP * 0.5, 0.0, 1.0));
      col += pCol * (discP + auraP) * uGapsOn * uBright * mix(trP, 1.0, 0.22);
    }
  }

  // Bipolar Herbig-Haro protostellar jets along local ±Y.
  if (uJetStr > 0.01) {
    float b = rd.y;
    float d = dot(rd, ro);
    float e = ro.y;
    float denom = max(1.0 - b * b, 1e-4);
    float sc = (b * e - d) / denom;
    float tc = (e - b * d) / denom;
    float ay = abs(tc);
    float jLim = min(uJetLen, contLim * 0.96);
    if (sc > 0.0 && ay > 0.06 && ay < jLim) {
      vec3 closest = ro + rd * sc;
      float dist = length(closest.xz);
      float w = 0.014 + ay * 0.045;
      float wCore = w * 0.36;
      float spine = exp(-dist * dist / (wCore * wCore));
      float sheath = exp(-dist * dist / (w * w)) * 0.45;
      float along = smoothstep(0.06, 0.18, ay) * (1.0 - smoothstep(jLim * 0.45, jLim, ay)) / (1.0 + ay * 0.7);
      float flow = 0.65 + 0.55 * sin(ay * 18.0 - uTime * 3.4);
      float trJ = TStar < 0.0 ? T : TStar;
      vec3 jCol = mix(uJetCol, vec3(0.95, 0.98, 1.0), 0.55) * spine + uJetCol * sheath;
      col += jCol * along * flow * uJetStr * 1.45 * uIgnite * mix(trJ, 1.0, 0.45);
    }
  }

  float peak = max(col.r, max(col.g, col.b));
  col /= 1.0 + max(0.0, peak - 2.4) * 0.18;
  float alpha = clamp(1.0 - T + min(peak, 1.0) * 0.65, 0.0, 1.0);
  gl_FragColor = vec4(min(col, vec3(32.0)) * uAlpha, alpha * uAlpha);
}
`;

function stepsOf(level: QualityLevel, museum: boolean): number {
  if (museum || level === 'low') return 18;
  if (level === 'medium') return 26;
  return 34;
}

export class ProtoDiscView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;

  private readonly p: ProtoDiscParams;
  private readonly traits: readonly string[];
  private readonly museum: boolean;
  private readonly body = new THREE.Group();
  private readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly noise: THREE.Data3DTexture;
  private readonly emissionColor: THREE.Color;
  private readonly emissionOut: BodyEmission;
  private readonly inv = new THREE.Matrix4();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly anchorDefs: { topic: BodyAnchor['topic']; trait?: string; local: THREE.Vector3 }[] = [];
  private readonly anchorList: BodyAnchor[] = [];
  private readonly tmpV = new THREE.Vector3();
  private reveal = 1;
  private time = 0;

  constructor(p: ProtoDiscParams, opts: { quality: QualityLevel; role: 'hero' | 'museum'; traits: readonly string[] }) {
    this.p = p;
    this.traits = opts.traits;
    this.museum = opts.role === 'museum';
    this.extent = Math.max(p.discOut, p.jetStrength > 0 ? p.jetLen * 0.88 : 0);
    this.noise = acquireNoise3D();
    this.root.name = 'Anomaly:protodisc';
    this.root.add(this.body);
    this.body.rotation.set(p.tiltX, 0, p.tiltZ);

    const gaps = Array.from({ length: MAX_GAPS }, (_, i) => {
      const g = p.gaps[i];
      return g ? new THREE.Vector4(g.r, g.width, g.phase, g.speed) : new THREE.Vector4(9, 0.05, 0, 0);
    });
    const sizes = Array.from({ length: MAX_GAPS }, (_, i) => p.gaps[i]?.planetSize ?? 0);

    this.mat = new THREE.ShaderMaterial({
      name: 'ProtoDisc',
      vertexShader: VERT,
      fragmentShader: FRAG,
      defines: { STEPS: stepsOf(opts.quality, this.museum) },
      uniforms: {
        uHull: { value: R_HULL },
        uCamLocal: { value: new THREE.Vector3(0, 0, 5) },
        uR: { value: R_HULL },
        uDiscIn: { value: p.discIn },
        uDiscOut: { value: p.discOut },
        uFlare: { value: p.flare },
        uStarCol: { value: new THREE.Color(...p.starColor) },
        uDustA: { value: new THREE.Color(...p.dustA) },
        uDustB: { value: new THREE.Color(...p.dustB) },
        uJetCol: { value: new THREE.Color(...p.jetColor) },
        uSpiralArms: { value: p.spiralArms },
        uGapCount: { value: Math.min(MAX_GAPS, p.gaps.length) },
        uGaps: { value: gaps },
        uPlanetSize: { value: sizes },
        uJetStr: { value: p.jetStrength },
        uJetLen: { value: p.jetLen },
        uBright: { value: p.brightness },
        uNoiseOff: { value: new THREE.Vector3(...p.noise) },
        uNoise: { value: this.noise },
        uTime: { value: 0 },
        uFlatten: { value: 1 },
        uIgnite: { value: 1 },
        uGapsOn: { value: 1 },
        uAlpha: { value: 1 },
        uMaxR: { value: R_HULL },
        uFootprint: { value: 0.002 },
        uRight: { value: new THREE.Vector3(1, 0, 0) },
        uUp: { value: new THREE.Vector3(0, 1, 0) },
      },
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.BackSide,
    });

    this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), this.mat);
    this.mesh.name = 'ProtoDiscHull';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.onBeforeRender = (renderer, _scene, camera) => this.beforeRender(renderer, camera as THREE.PerspectiveCamera);
    this.body.add(this.mesh);

    this.emissionColor = new THREE.Color(...p.dustA).lerp(new THREE.Color(...p.starColor), 0.45);
    this.emissionOut = { color: this.emissionColor, intensity: 0 };
    this.buildAnchors();
    this.setReveal(1);
  }

  private beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    this.inv.copy(this.mesh.matrixWorld).invert();
    (this.mat.uniforms.uCamLocal.value as THREE.Vector3).copy(camera.position).applyMatrix4(this.inv);
    this.right.set(1, 0, 0).applyQuaternion(camera.quaternion).transformDirection(this.inv).normalize();
    this.up.set(0, 1, 0).applyQuaternion(camera.quaternion).transformDirection(this.inv).normalize();
    (this.mat.uniforms.uRight.value as THREE.Vector3).copy(this.right);
    (this.mat.uniforms.uUp.value as THREE.Vector3).copy(this.up);
    const sz = renderer.getDrawingBufferSize(this.tmpV as unknown as THREE.Vector2);
    const h = Math.max(sz.y, 1);
    const fov = ((camera.fov ?? 45) * Math.PI) / 180;
    this.mat.uniforms.uFootprint.value = (2 * Math.tan(fov * 0.5)) / h;
  }

  setScale(scale: number): void {
    this.body.scale.setScalar(scale);
  }

  setReveal(t: number): void {
    this.reveal = Math.max(0, Math.min(1, t));
    this.body.visible = this.reveal > 0.001;
    const u = this.mat.uniforms;
    u.uAlpha.value = smooth(band(this.reveal, 0, 0.14));
    u.uFlatten.value = ease(band(this.reveal, 0.08, 0.62));
    u.uIgnite.value = ease(band(this.reveal, 0.22, 0.72));
    u.uGapsOn.value = ease(band(this.reveal, 0.52, 0.96));
    u.uJetStr.value = this.p.jetStrength * ease(band(this.reveal, 0.62, 0.98));
  }

  setContainment(radius: number | null): void {
    const lim = radius !== null && radius > 0 ? Math.min(R_HULL, radius * 0.95) : R_HULL;
    this.mat.uniforms.uMaxR.value = lim;
  }

  setSunDirection(_dir: THREE.Vector3): void {
    // Illuminated internally by the central T-Tauri protostar.
  }

  setQuality(level: QualityLevel): void {
    const steps = stepsOf(level, this.museum);
    if (this.mat.defines.STEPS !== steps) {
      this.mat.defines.STEPS = steps;
      this.mat.needsUpdate = true;
    }
  }

  qualityProbeObjects(level: QualityLevel): { objects: THREE.Object3D[]; dispose(): void } | null {
    const steps = stepsOf(level, this.museum);
    if (this.mat.defines.STEPS === steps) return null;
    const mat = this.mat.clone();
    mat.defines = { ...this.mat.defines, STEPS: steps };
    mat.needsUpdate = true;
    return {
      objects: [new THREE.Mesh(this.mesh.geometry, mat)],
      dispose: () => mat.dispose(),
    };
  }

  update(time: number, _dt: number, _camera: THREE.PerspectiveCamera): void {
    this.time = time;
    this.mat.uniforms.uTime.value = time;
  }

  atmosphere(): AtmosphereSource | null {
    return null;
  }

  emission(): BodyEmission | null {
    const lit = ease(band(this.reveal, 0.2, 0.7));
    this.emissionOut.intensity = 6.5 * this.p.brightness * lit;
    return this.emissionOut;
  }

  private buildAnchors(): void {
    const add = (topic: BodyAnchor['topic'], x: number, y: number, z: number, trait?: string) => {
      this.anchorDefs.push({ topic, trait, local: new THREE.Vector3(x, y, z) });
      this.anchorList.push({ topic, trait, position: [0, 0, 0] });
    };
    const p = this.p;
    add('energy', 0, 0, 0);
    add('scale', p.discOut * 0.85, 0, 0);
    if (this.traits.includes('protoplanets') && p.gaps.length) {
      const g = p.gaps[0];
      add('trait', Math.cos(g.phase) * g.r, 0, Math.sin(g.phase) * g.r, 'protoplanets');
    }
    if (this.traits.includes('alma_gaps') && p.gaps.length) {
      add('trait', p.gaps[p.gaps.length - 1].r, 0, 0, 'alma_gaps');
    }
    if (this.traits.includes('spiral_wake')) add('trait', 0, 0, p.discOut * 0.55, 'spiral_wake');
    if (this.traits.includes('hh_jets') && p.jetStrength > 0) add('trait', 0, p.jetLen * 0.65, 0, 'hh_jets');
  }

  orbitalPlane(normal: THREE.Vector3): number {
    this.body.updateWorldMatrix(true, false);
    normal.set(0, 1, 0).transformDirection(this.body.matrixWorld);
    return this.extent;
  }

  anchors(): BodyAnchor[] {
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < this.anchorDefs.length; i++) {
      const d = this.anchorDefs[i];
      const v = this.tmpV.copy(d.local);
      if (d.trait === 'protoplanets' && this.p.gaps.length) {
        const g = this.p.gaps[0];
        const a = g.phase + this.time * g.speed;
        v.set(Math.cos(a) * g.r, 0, Math.sin(a) * g.r);
      }
      v.applyMatrix4(this.body.matrixWorld);
      this.root.worldToLocal(v);
      const pos = this.anchorList[i].position;
      pos[0] = v.x;
      pos[1] = v.y;
      pos[2] = v.z;
    }
    return this.anchorList;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.mesh.geometry.dispose();
    this.mat.dispose();
    releaseNoise3D();
  }
}
