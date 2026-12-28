/**
 * The collectible glass orb (drawn in the post-process glass pass) and its museum stand.
 *
 * The orb refracts the HDR scene behind it in screen space (barely in the middle so the body stays
 * crisp, strongly at the rim with a little dispersion), occludes itself against the scene depth by
 * hand, reflects a soft procedural studio with a faint thin film, and carries a crisp key-light
 * glint. Back faces are drawn first (fainter), then front faces. `setForm` and `setOpen` are pure
 * functions of t for the sealing and taking-out ceremonies.
 */
import * as THREE from 'three';
import { GLASS_LAYER, type GlassUniforms } from '../render/PostFX';
import { saturate } from './palette';

const ORB_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjDir;
varying float vViewZ;
varying float vProjR;
void main() {
  vObjDir = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * position);
  vec4 mv = viewMatrix * wp;
  vViewZ = mv.z;
  gl_Position = projectionMatrix * mv;
  // Projected radius in units of the screen height, so refraction reads the same at any size.
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vProjR = length(modelMatrix[0].xyz) * projectionMatrix[1][1] * 0.5 / max(-c.z, 1e-3);
}
`;

const ORB_FRAG = /* glsl */ `
#include <packing>
#define PI 3.14159265359
#define TAU 6.28318530718
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uNear;
uniform float uFar;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uLightColor;
uniform vec3 uTint;
uniform float uForm;
uniform float uOpen;
uniform float uTime;
uniform float uRefract;
uniform float uFrontFace;
uniform float uSeed;
uniform float uGlow;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjDir;
varying float vViewZ;
varying float vProjR;

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
// A line of constant pixel half-width around d = 0.
float pxLine(float d, float fw, float px) {
  return 1.0 - smoothstep(px * fw, (px + 1.0) * fw, abs(d));
}

// Soft studio in space: a rounded key softbox towards the key light, a cool strip opposite,
// a faint overhead dome over deep indigo. softbox scales the key softbox (0 on the inner back
// wall, where it reads as a grey slab hanging behind the body).
vec3 studio(vec3 R, float softbox) {
  vec3 k = normalize(uKeyDir);
  vec3 col = mix(vec3(0.003, 0.004, 0.007), vec3(0.014, 0.017, 0.026), smoothstep(-0.4, 0.9, R.y));
  vec3 kx = normalize(cross(vec3(0.0, 1.0, 0.0), k));
  vec3 ky = cross(k, kx);
  float dk = dot(R, k);
  if (dk > 0.05 && softbox > 0.0) {
    vec2 p = vec2(dot(R, kx), dot(R, ky)) / dk;
    vec2 q = abs(p - vec2(0.0, 0.08)) - vec2(0.28, 0.4);
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.12;
    float box = 1.0 - smoothstep(-0.05, 0.1, sd);
    col += uKeyColor * 0.55 * softbox * box * (0.7 + 0.3 * (1.0 - smoothstep(-0.5, 0.5, p.y)));
  }
  vec3 s = normalize(vec3(-k.x, 0.3, -k.z));
  vec3 sx = normalize(cross(vec3(0.0, 1.0, 0.0), s));
  vec3 sy = cross(s, sx);
  float ds = dot(R, s);
  if (ds > 0.05) {
    vec2 p = vec2(dot(R, sx), dot(R, sy)) / ds;
    float strip = (1.0 - smoothstep(0.03, 0.085, abs(p.x))) * (1.0 - smoothstep(0.45, 0.8, abs(p.y)));
    col += vec3(0.5, 0.62, 0.95) * 0.85 * strip;
  }
  col += vec3(0.04, 0.045, 0.06) * pow(max(R.y, 0.0), 4.0);
  return col;
}

vec3 thinFilm(float cosI, float d) {
  float n = 1.4;
  float cosT = sqrt(max(0.0, 1.0 - (1.0 - cosI * cosI) / (n * n)));
  vec3 ph = TAU * (2.0 * n * d * cosT) / vec3(640.0, 540.0, 450.0);
  return 0.5 + 0.5 * cos(ph);
}

void main() {
  // Manual occlusion against the scene (the glass pass has no depth buffer).
  vec2 suv = gl_FragCoord.xy / uResolution;
  float sceneZ = perspectiveDepthToViewZ(texture2D(tDepth, suv).x, uNear, uFar);
  if (sceneZ > vViewZ + max(0.003, -vViewZ * 0.002)) discard;

  bool front = uFrontFace > 0.5;
  vec3 n = normalize(vObjDir);
  // A closed exhibit needs neither the traverse of the seal nor the motes of opening glass.
  float cover = 1.0;
  float lights = 0.0;
  if (uForm < 1.0 || uOpen > 0.0) {
    float lat = n.y;
    float alat = abs(lat);
    float fw = max(fwidth(lat), 1e-5);

    // A ring traces the equator, then the glass grows towards both poles.
    float ringT = smoothstep(0.0, 0.2, uForm);
    float grow = smoothstep(0.17, 0.86, uForm);
    grow = grow * grow * (3.0 - 2.0 * grow);
    float edgeS = sin(grow * PI * 0.5);
    float az = fract(0.5 - atan(n.z, n.x) / TAU);
    float formCover = uForm >= 1.0 ? 1.0 : (grow > 0.0 ? 1.0 - smoothstep(edgeS - fw, edgeS + fw, alat) : 0.0);
    float headOffset = (ringT - az) * 14.0;
    float head = exp(-headOffset * headOffset) * (1.0 - step(1.0, ringT));
    float ring = pxLine(lat, fw, 0.7) * step(az, ringT) * (1.0 - smoothstep(0.0, 0.25, grow)) * (0.8 + 1.6 * head);
    float growing = step(1e-4, grow) * (1.0 - smoothstep(0.8, 0.95, edgeS));
    float edge = pxLine(alat - edgeS, fw, 0.6) * growing;
    float fresh = (1.0 - smoothstep(0.0, 0.22, edgeS - alat)) * formCover * growing;
    float sparkle = fresh * pow(vnoise(n * 64.0 + vec3(uTime * 1.7, 0.0, uSeed)), 10.0) * 9.0;

    cover = formCover;
    lights = ring + edge + sparkle;
    if (uOpen > 0.0) {
      // The glass breaks into light as it retracts from the top.
      float openE = uOpen * uOpen * (3.0 - 2.0 * uOpen);
      float top = 1.0 - 2.06 * openE;
      float nb = (vnoise(n * 14.0 + vec3(0.0, uTime * 0.6, uSeed)) - 0.5) * 0.035;
      cover *= 1.0 - smoothstep(top - fw, top + fw, lat + nb);
      float opening = step(1e-4, uOpen) * (1.0 - step(1.0, uOpen));
      float openEdge = pxLine(lat + nb - top, fw, 1.1) * opening;
      float above = lat + nb - top;
      float motes = opening * (1.0 - smoothstep(0.0, 0.16, above)) * step(0.0, above)
                  * pow(vnoise(n * 70.0 + vec3(0.0, -uTime * 2.5, uSeed)), 9.0) * 6.0;
      lights += openEdge + motes;
    }
    lights = min(lights, 2.2);
    if (cover <= 0.001 && lights <= 0.001) discard;
  }

  // --- glass
  vec3 Nw = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = front ? Nw : -Nw;
  float NdV = clamp(dot(N, V), 0.0, 1.0);
  float rim = 1.0 - NdV;
  float F = 0.04 + 0.96 * pow(rim, 5.0);
  vec3 R = reflect(-V, N);
  float film = 300.0 + 280.0 * vnoise(n * 2.2 + vec3(uSeed, uTime * 0.02, 0.0));
  // The key light usually sits near the camera, so its softbox would reflect right over the body:
  // keep it to the curved outer band, where it reads as glass rather than a smudge.
  vec3 refl = studio(R, front ? smoothstep(0.35, 0.75, rim) : 0.0) * F * mix(vec3(1.0), thinFilm(NdV, film) * 1.6, 0.18);
  vec3 H = normalize(normalize(uKeyDir) + V);
  float NdH = max(dot(N, H), 0.0);
  // A small, crisp point: bright enough to sparkle, never enough to bloom over the body.
  vec3 spec = uKeyColor * (pow(NdH, 4000.0) * 1.5 + pow(NdH, 600.0) * 0.05);

  // Broad, split softbox reflections fade over the curved outer glass.
  // Keep small highlights away from the body so moons remain legible.
  vec3 Nv = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  float phi = atan(Nv.y, Nv.x + 1.e-6);
  float ribbon = exp(-pow(abs((rim - .446) * 15.), 2.)) + .57*exp(-pow(abs((rim - .565) * 39.), 2.));
  float box = smoothstep(.43,.89,sin(phi*2. - 2.91)) * (.18 + .82*smoothstep(-.54,.53,Nv.y));
  if (front) {
    spec *= .027 + .973 * smoothstep(.26, .71, rim);
    refl += ribbon * box * vec3(.126,.157,.216);
  }
  float T = 1.0 - F;
  vec3 innerGlow = uLightColor * pow(rim, 3.3) * 0.063 * uGlow;
  // Light caught in the glass thickness right at the silhouette: what makes small orbs read as glass.
  vec3 edgeLine = vec3(0.85, 0.9, 1.0) * smoothstep(0.82, 0.97, rim) * (0.16 + 0.5 * F) * uGlow;

  // Premultiplied output: dst * (1 - a) + src. The middle keeps the crisp scene underneath.
  vec3 src;
  float keep;
  float glint = 0.0;
  if (front) {
    // Screen-space refraction: near zero in the middle, strong at the rim, slight dispersion.
    float bend = uRefract * vProjR * (0.01 + 0.34 * rim * rim * rim);
    vec2 off = Nv.xy * bend * vec2(uResolution.y / uResolution.x, 1.0);
    float disp = 0.035 * rim * rim;
    vec3 refr = vec3(
      texture2D(tScene, suv - off * (1.0 + disp)).r,
      texture2D(tScene, suv - off).g,
      texture2D(tScene, suv - off * (1.0 - disp)).b);
    float replace = smoothstep(0.18, 0.85, rim);
    src = refr * uTint * replace * T + refl + spec + innerGlow + edgeLine;
    keep = (1.0 - replace) * T;
    if (uForm > 0.86 && uForm < 1.0) {
      // The glint only sweeps across the front face as the sphere closes.
      float gT = smoothstep(0.86, 1.0, uForm);
      float band = dot(Nv.xy, normalize(vec2(1.0, 0.55)));
      float glintOffset = (band - mix(-1.25, 1.25, gT)) / 0.04;
      glint = exp(-glintOffset * glintOffset) * sin(gT * PI) * cover * 0.35;
    }
  } else {
    src = refl * 0.5 + spec * 0.011 + innerGlow * 0.6;
    keep = 1.0 - F * 0.5;
  }
  src = min(src, vec3(4.0)) * cover;
  float alpha = (1.0 - keep) * cover;

  vec3 light = uLightColor * lights + vec3(1.0, 0.97, 0.92) * glint;
  gl_FragColor = vec4(src + light * (front ? 1.0 : 0.55), alpha);
}
`;

export interface GlassOrbOptions {
  radius?: number;
  /** 'museum' uses a lighter sphere. Default 'hero'. */
  detail?: 'hero' | 'museum';
  /** Varies the film and shimmer pattern between orbs. */
  seed?: number;
}

interface OrbUniforms {
  [name: string]: THREE.IUniform;
  uNear: THREE.IUniform<number>;
  uFar: THREE.IUniform<number>;
  uKeyDir: THREE.IUniform<THREE.Vector3>;
  uKeyColor: THREE.IUniform<THREE.Color>;
  uLightColor: THREE.IUniform<THREE.Color>;
  uTint: THREE.IUniform<THREE.Color>;
  uForm: THREE.IUniform<number>;
  uOpen: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uRefract: THREE.IUniform<number>;
  uSeed: THREE.IUniform<number>;
  uGlow: THREE.IUniform<number>;
}

const SEAL_LIGHT = new THREE.Color(1.0, 0.9, 0.74).multiplyScalar(1.9);

/**
 * A glass orb on GLASS_LAYER. Position `group` at the orb centre. While any orb is visible the
 * stage must render the glass pass: `stage.setGlassVisible(orbs.some((o) => o.visible))`.
 */
const sharedOrbGeo: Partial<Record<'hero' | 'museum', THREE.SphereGeometry>> = {};
function getOrbGeometry(detail: 'hero' | 'museum'): THREE.SphereGeometry {
  let g = sharedOrbGeo[detail];
  if (!g) {
    g = new THREE.SphereGeometry(1, detail === 'museum' ? 72 : 128, detail === 'museum' ? 48 : 96);
    sharedOrbGeo[detail] = g;
  }
  return g;
}

export class GlassOrb {
  readonly group = new THREE.Group();
  readonly uniforms: OrbUniforms;
  private readonly geometry: THREE.SphereGeometry;
  private readonly backMat: THREE.ShaderMaterial;
  private readonly frontMat: THREE.ShaderMaterial;
  private readonly back: THREE.Mesh;
  private readonly front: THREE.Mesh;
  private radiusValue: number;
  private readonly lightBase = SEAL_LIGHT.clone();

  constructor(glass: GlassUniforms, opts: GlassOrbOptions = {}) {
    this.radiusValue = opts.radius ?? 1;
    const detail = opts.detail === 'museum' ? 'museum' : 'hero';
    this.geometry = getOrbGeometry(detail);
    this.uniforms = {
      uNear: { value: 0.05 },
      uFar: { value: 3000 },
      uKeyDir: { value: new THREE.Vector3(0.62, 0.3, 0.72).normalize() },
      uKeyColor: { value: new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(2.4) },
      uLightColor: { value: SEAL_LIGHT.clone() },
      uTint: { value: new THREE.Color(0.93, 0.965, 1.0) },
      uForm: { value: 1 },
      uOpen: { value: 0 },
      uTime: { value: 0 },
      uRefract: { value: 1 },
      uSeed: { value: ((opts.seed ?? 0) * 17.31) % 97 },
      uGlow: { value: 1 },
    };
    const make = (front: boolean) =>
      new THREE.ShaderMaterial({
        name: front ? 'GlassOrbFront' : 'GlassOrbBack',
        uniforms: { ...glass, ...this.uniforms, uFrontFace: { value: front ? 1 : 0 } },
        vertexShader: ORB_VERT,
        fragmentShader: ORB_FRAG,
        side: front ? THREE.FrontSide : THREE.BackSide,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
      });
    this.backMat = make(false);
    this.frontMat = make(true);
    // Same position and geometry, so the transparent sort keeps creation order: back, then front.
    this.back = new THREE.Mesh(this.geometry, this.backMat);
    this.front = new THREE.Mesh(this.geometry, this.frontMat);
    for (const m of [this.back, this.front]) {
      m.layers.set(GLASS_LAYER);
      m.onBeforeRender = this.syncCamera;
      this.group.add(m);
    }
    this.group.name = 'GlassOrb';
    this.setRadius(this.radiusValue);
    this.applyVisibility();
  }

  private readonly syncCamera = (_r: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera) => {
    const cam = camera as THREE.PerspectiveCamera;
    if (cam.isPerspectiveCamera) {
      this.uniforms.uNear.value = cam.near;
      this.uniforms.uFar.value = cam.far;
    }
  };

  get radius(): number {
    return this.radiusValue;
  }

  /** True while any glass or seal light is drawn (feed into `stage.setGlassVisible`). */
  get visible(): boolean {
    return this.group.visible && this.front.visible;
  }

  setRadius(r: number): void {
    this.radiusValue = Math.max(1e-3, r);
    this.back.scale.setScalar(this.radiusValue);
    this.front.scale.setScalar(this.radiusValue);
  }

  /** 0..1 sealing: equator ring of light, glass grows to the poles, a closing glint. */
  setForm(t: number): void {
    this.uniforms.uForm.value = saturate(t);
    this.applyVisibility();
  }

  /** 0..1 taking out: the glass parts at the top and retracts, dissolving into light. */
  setOpen(t: number): void {
    this.uniforms.uOpen.value = saturate(t);
    this.applyVisibility();
  }

  /** Key light (world direction, normalised by the orb) and its HDR colour, e.g. stage.sunDir/sunColor. */
  setKeyLight(dir: THREE.Vector3, color?: THREE.Color): void {
    this.uniforms.uKeyDir.value.copy(dir).normalize();
    if (color) this.uniforms.uKeyColor.value.copy(color);
  }

  /** Tint the sealing light (ring, edges, inner rim) towards an accent colour. */
  setAccent(color: THREE.Color | null, amount = 0.5): void {
    const c = this.uniforms.uLightColor.value.copy(this.lightBase);
    if (color) c.lerp(_tmpColor.copy(color).multiplyScalar(this.lightBase.r), saturate(amount));
  }

  /** Refraction strength (1 = default) and inner rim glow (1 = default). */
  setLook(refract: number, glow = 1): void {
    this.uniforms.uRefract.value = refract;
    this.uniforms.uGlow.value = glow;
  }

  update(time: number, _dt = 0): void {
    this.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.group.removeFromParent();
    // Sphere geometry is shared per detail tier; only dispose per-instance shader materials.
    this.backMat.dispose();
    this.frontMat.dispose();
  }

  private applyVisibility(): void {
    const u = this.uniforms;
    const on = u.uForm.value > 0 && u.uOpen.value < 1;
    this.back.visible = on;
    this.front.visible = on;
  }
}

const _tmpColor = new THREE.Color();

export interface OrbStandOptions {
  /** Radius of the orb it holds. */
  radius?: number;
  /** Gap between the plinth's underside and the plaque anchor, in orb radii (default 0.06). */
  anchorGap?: number;
  detail?: 'hero' | 'museum';
}

/**
 * A delicate brass armillary holder: a cradle ring, three slender prongs that curl up to touch the
 * glass, and a tiny round plinth. Built for a unit orb and scaled by the radius; place `group` at
 * the orb centre. `anchor` sits just below the plinth (plaque labels hang from it, never over the base).
 */
function mergeStaticParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const p of parts) {
    totalVerts += p.attributes.position.count;
    totalIdx += p.index ? p.index.count : p.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3).fill(1);
  const idx = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);
  let vOff = 0;
  let iOff = 0;
  for (const p of parts) {
    const pa = p.attributes.position;
    const na = p.attributes.normal;
    pos.set(pa.array as Float32Array, vOff * 3);
    norm.set(na.array as Float32Array, vOff * 3);
    if (p.userData.alloy) {
      for (let i = 0; i < pa.count; i++) colors.set(p.userData.alloy, 3 * (vOff + i));
    }
    if (p.index) {
      const ia = p.index.array;
      for (let i = 0; i < ia.length; i++) idx[iOff + i] = ia[i] + vOff;
      iOff += ia.length;
    } else {
      for (let i = 0; i < pa.count; i++) idx[iOff + i] = vOff + i;
      iOff += pa.count;
    }
    vOff += pa.count;
    p.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  merged.computeBoundingSphere();
  return merged;
}

const sharedStandGeo: Partial<Record<'hero' | 'museum', THREE.BufferGeometry>> = {};
let sharedMuseumStandMat: THREE.MeshPhysicalMaterial | null = null;

function createStandBrassMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: '#c9a35e',
    vertexColors: true,
    metalness: 1,
    roughness: 0.3,
    clearcoat: 0.35,
    clearcoatRoughness: 0.18,
  });
}

// The graduated meridian sits behind the specimen. The bearings, machined
// edges, index marks and blue-black enamel share the stand's single draw.
function addMeridian(parts: THREE.BufferGeometry[]): void {
  const alloy = [0.064, 0.14, 0.28];
  const palladium = [.87, 1.23, 2.8];
  const plate = (g: THREE.BufferGeometry, tint?: number[]) => {
    if (tint) g.userData.alloy = tint;
    parts.push(g);
  };
  const z = -.186;
  const turn = Math.PI * 2;
  plate(new THREE.RingGeometry(1.085, 1.157, 160).translate(0,0,z), alloy);
  plate(new THREE.TorusGeometry(1.084, .008, 6, 160).translate(0,0,z));
  plate(new THREE.TorusGeometry(1.157, .010, 7, 160).translate(0,0,z));
  // A fine interrupted scale. Long hour marks resolve even on small screens.
  for (let i = 0; i < 96; i++) {
    const a = i * turn / 96;
    const major = i % 8 === 0, half = i % 4 === 0;
    const width = major ? .016 : half ? .009 : .0052;
    const mark = new THREE.RingGeometry(major ? 1.096 : half ? 1.112 : 1.126, 1.146, 3, 1, a - width/2, width);
    plate(mark.translate(0, 0, z + .002), major ? palladium : undefined);
    if (!major) continue;
    const x = 1.185*Math.cos(a), y = 1.185*Math.sin(a);
    const diamond = new THREE.OctahedronGeometry(1).scale(.046,.023,.017).rotateZ(a);
    plate(diamond.translate(x,y,z));
    if (i % 24) continue;
    // Settings for the polar stones, with a pair of slender bowed braces.
    plate(new THREE.TorusGeometry(.047,.008,6,20).translate(x,y,z+.014));
    plate(new THREE.IcosahedronGeometry(.037,0).translate(x,y,z+.013),palladium);
    for (const sign of [-1,1]) {
      const path = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(1.188,sign*.042,z),new THREE.Vector3(1.203,sign*.177,z+.035),
        new THREE.Vector3(1.101,sign*.35,z));
      plate(new THREE.TubeGeometry(path,13,.0065,5).rotateZ(a));
    }
  }
  // A bearing at the glass equator and a brass collar above the plinth.
  for (const sign of [-1,1]) {
    plate(new THREE.CylinderGeometry(.039,.039,.103,12).rotateZ(Math.PI/2).translate(1.041*sign,0,z));
    plate(new THREE.SphereGeometry(.036,12,8).translate(sign*.991,0,z),palladium);
  }
  plate(new THREE.CylinderGeometry(.07,.107,.087,24).translate(0,-1.166,-.123),alloy);
  plate(new THREE.CylinderGeometry(.104,.118,.093,24).translate(0,-1.147,0));
  for (const y of [-1.112,-1.164,-1.202,-1.247,-1.294]) {
    plate(new THREE.TorusGeometry(y < -1.28 ? .262 : y < -1.24 ? .181 : .122,.009,5,44)
      .rotateX(Math.PI/2).translate(0,y,0), y < -1.24 ? palladium : undefined);
  }
}

function getStandGeometry(detail: 'hero' | 'museum'): THREE.BufferGeometry {
  const existing = sharedStandGeo[detail];
  if (existing) return existing;
  const museum = detail === 'museum';
  const tubeSeg = museum ? 24 : 64;
  const radial = museum ? 5 : 8;
  const ringSeg = museum ? 64 : 160;
  const parts: THREE.BufferGeometry[] = [];
  if (museum) addMeridian(parts);
  // Cradle ring just outside the glass at latitude −52°.
  const ringLat = (-52 * Math.PI) / 180;
  const ringR = Math.cos(ringLat) * 1.018;
  const ringY = Math.sin(ringLat) * 1.018;
  const ring = new THREE.TorusGeometry(ringR, 0.014, radial, ringSeg);
  ring.rotateX(Math.PI / 2);
  ring.translate(0, ringY, 0);
  parts.push(ring);
  // A finer second ring for the armillary feel.
  const ring2 = new THREE.TorusGeometry(ringR * 0.97, 0.0045, radial, ringSeg);
  ring2.rotateX(Math.PI / 2);
  ring2.translate(0, ringY - 0.035, 0);
  parts.push(ring2);
  // The museum ring provides the rear support. Keep the glass clear.
  // Three prongs: from the plinth, out and up through the ring, curling in to touch the glass.
  for (let i = 0; i < (museum ? 2 : 3); i++) {
    const a = museum ? (i === 0 ? .31 : Math.PI - .31) : Math.PI * 0.5 + (i / 3) * Math.PI * 2 + Math.PI / 3;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const at = (r: number, y: number) => dir.clone().multiplyScalar(r).setY(y);
    const tipLat = (-26 * Math.PI) / 180;
    const tipPos = at(Math.cos(tipLat) * 1.022, Math.sin(tipLat) * 1.022);
    const ringPos = at(ringR, ringY);
    const curve = new THREE.CatmullRomCurve3([
      at(0.11, -1.185),
      at(0.24, -1.1),
      at(0.44, -0.97),
      ringPos,
      tipPos,
    ]);
    parts.push(new THREE.TubeGeometry(curve, tubeSeg, 0.0105, radial, false));
    const bead = new THREE.SphereGeometry(0.02, museum ? 10 : 16, museum ? 8 : 12);
    bead.translate(tipPos.x, tipPos.y, tipPos.z);
    parts.push(bead);
    const knot = new THREE.SphereGeometry(0.016, museum ? 10 : 16, museum ? 8 : 12);
    knot.translate(ringPos.x, ringPos.y, ringPos.z);
    parts.push(knot);
  }
  // Plinth.
  const plinth: Array<[number, number]> = [
    [0, -1.3],
    [0.24, -1.3],
    [0.265, -1.292],
    [0.27, -1.276],
    [0.255, -1.262],
    [0.17, -1.245],
    [0.135, -1.222],
    [0.122, -1.198],
    [0.126, -1.186],
    [0.09, -1.18],
    [0, -1.178],
  ];
  parts.push(new THREE.LatheGeometry(plinth.map(([r, y]) => new THREE.Vector2(r, y)), museum ? 32 : 72));
  if (museum) parts[parts.length - 1].userData.alloy = [.18,.286,.41];
  const merged = mergeStaticParts(parts);
  sharedStandGeo[detail] = merged;
  return merged;
}

export class OrbStand {
  readonly group = new THREE.Group();
  readonly anchor = new THREE.Object3D();
  readonly material: THREE.MeshPhysicalMaterial;
  private readonly sharedMat: boolean;

  constructor(opts: OrbStandOptions = {}) {
    const detail = opts.detail === 'museum' ? 'museum' : 'hero';
    if (detail === 'museum') {
      sharedMuseumStandMat ??= createStandBrassMaterial();
      this.material = sharedMuseumStandMat;
      this.sharedMat = true;
    } else {
      this.material = createStandBrassMaterial();
      this.sharedMat = false;
    }
    this.group.name = 'OrbStand';
    // All static parts are merged into one shared draw per stand.
    this.group.add(new THREE.Mesh(getStandGeometry(detail), this.material));
    this.group.add(this.anchor);
    this.setAnchorGap(opts.anchorGap ?? 0.06);
    this.setRadius(opts.radius ?? 1);
  }

  setRadius(r: number): void {
    this.group.scale.setScalar(Math.max(1e-3, r));
  }

  /** Lowest point of the stand below the orb centre, in orb radii. */
  static readonly BASE_DEPTH = 1.3;

  /** Move the plaque anchor `gap` orb radii below the plinth's underside. */
  setAnchorGap(gap: number): void {
    this.anchor.position.set(0, -(OrbStand.BASE_DEPTH + Math.max(0, gap)), 0);
  }

  /** World position of the plaque anchor (top-centre of the label). */
  anchorWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    this.anchor.updateWorldMatrix(true, false);
    return target.setFromMatrixPosition(this.anchor.matrixWorld);
  }

  dispose(): void {
    this.group.removeFromParent();
    if (!this.sharedMat) this.material.dispose();
  }
}
