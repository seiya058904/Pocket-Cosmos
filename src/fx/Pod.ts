/**
 * The exploration pod (探索舱): a lotus-bud capsule of hinged shell petals around a luminous core,
 * with a cap, a calyx foot and a halo. Four tiers differ in silhouette, materials and inlay.
 *
 * Everything you see is a pure function of (tier, time, turn, charge, open, depart, grade hint), so a
 * sequence can scrub any of them forwards or backwards. All geometry is procedural.
 */
import * as THREE from 'three';
import { Astrolabe } from './Astrolabe';
import { easeInCubic, easeInOutSine, easeOutBack, easeOutCubic, gradeAccent, saturate, smoothstep } from './palette';

export type PodTier = 0 | 1 | 2 | 3;
export const POD_TIER_NAMES = ['近域', '深空', '星海', '奇点'] as const;

type CapKind = 'knob' | 'spire' | 'crown' | 'crystal';
type HaloKind = 'ring' | 'beads' | 'armillary' | 'shards';

interface ShellShape {
  count: number;
  /** Hinge height and tip height (pod units; the core sits at the origin). */
  y0: number;
  y1: number;
  /** Belly radius, hinge ring radius. */
  radius: number;
  base: number;
  /** Profile exponents: belly < 1 lowers the widest point, fullness < 1 makes it rounder. */
  belly: number;
  fullness: number;
  /** Outward pillow of each petal across its width (fraction of the radius). */
  lobe: number;
  thickness: number;
  /** Half width of the seam between petals. */
  gap: number;
  segU: number;
  segV: number;
  edgeSeg: number;
}

interface TierStyle {
  shell: ShellShape;
  faceted: boolean;
  /** Bloom angles (radians) of the outer shell petals and of the inner luminous corolla. */
  openAngle: number;
  innerOpen: number;
  shellMat: THREE.MeshPhysicalMaterialParameters;
  corollaMat: THREE.MeshPhysicalMaterialParameters;
  trimMat: THREE.MeshPhysicalMaterialParameters;
  seam: string;
  core: string;
  inlay: string;
  inlayMetal: number;
  inlayRough: number;
  seamGlow: number;
  corollaGlow: number;
  coreIntensity: number;
  cap: CapKind;
  halo: HaloKind;
  darkCore: boolean;
}

const TIERS: readonly TierStyle[] = [
  // 0 近域 — pearl, blue cloisonné, a single gilt ring.
  {
    shell: { count: 6, y0: -0.44, y1: 0.6, radius: 0.35, base: 0.11, belly: 0.84, fullness: 0.95, lobe: 0.08, thickness: 0.03, gap: 0.0042, segU: 16, segV: 44, edgeSeg: 6 },
    faceted: false,
    openAngle: 1.32,
    innerOpen: 0.62,
    shellMat: {
      color: '#ccd4e2', roughness: 0.32, metalness: 0.17, clearcoat: 0.86, clearcoatRoughness: 0.12,
      sheen: 0.55, sheenColor: '#9fb8f0', sheenRoughness: 0.35,
      iridescence: 0.35, iridescenceIOR: 1.32, iridescenceThicknessRange: [180, 420], specularIntensity: 0.75,
    },
    corollaMat: { color: '#eef3ff', roughness: 0.55, metalness: 0, sheen: 0.5, sheenColor: '#c4d6ff' },
    trimMat: { color: '#efbc6c', roughness: 0.29, metalness: 0.91, clearcoat: 0.4, clearcoatRoughness: 0.1 },
    seam: '#5fcfff',
    core: '#cfe2ff',
    inlay: '#db9d53',
    inlayMetal: 0.7,
    inlayRough: 0.28,
    seamGlow: 2.2,
    corollaGlow: 0.7,
    coreIntensity: 5,
    cap: 'knob',
    halo: 'ring',
    darkCore: false,
  },
  // 1 深空 — dark anodised titanium, teal graduations and beads.
  {
    shell: { count: 8, y0: -0.46, y1: 0.7, radius: 0.32, base: 0.1, belly: 0.8, fullness: 0.92, lobe: 0.055, thickness: 0.026, gap: 0.0038, segU: 14, segV: 44, edgeSeg: 6 },
    faceted: false,
    openAngle: 1.28,
    innerOpen: 0.6,
    shellMat: {
      color: '#425c6d', roughness: 0.38, metalness: 0.87, clearcoat: 0.6, clearcoatRoughness: 0.14,
      iridescence: 0.4, iridescenceIOR: 1.7, iridescenceThicknessRange: [320, 520],
    },
    corollaMat: { color: '#d8fff8', roughness: 0.5, metalness: 0, sheen: 0.4, sheenColor: '#8ff8ea' },
    trimMat: { color: '#454b55', roughness: 0.24, metalness: 1, clearcoat: 0.5, clearcoatRoughness: 0.12 },
    seam: '#3cefd9',
    core: '#a8fff2',
    inlay: '#79acb6',
    inlayMetal: 0.4,
    inlayRough: 0.5,
    seamGlow: 1.7,
    corollaGlow: 0.75,
    coreIntensity: 5.5,
    cap: 'spire',
    halo: 'beads',
    darkCore: false,
  },
  // 2 星海 — lapis/obsidian with gold inlay and amethyst light, armillary rings.
  {
    shell: { count: 8, y0: -0.45, y1: 0.66, radius: 0.36, base: 0.11, belly: 0.82, fullness: 0.95, lobe: 0.1, thickness: 0.028, gap: 0.0042, segU: 16, segV: 46, edgeSeg: 6 },
    faceted: false,
    openAngle: 1.36,
    innerOpen: 0.66,
    shellMat: { color: '#1a2a68', roughness: 0.24, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 1 },
    corollaMat: { color: '#f1e8ff', roughness: 0.5, metalness: 0, sheen: 0.6, sheenColor: '#d2b8ff' },
    trimMat: { color: '#e6bb6a', roughness: 0.22, metalness: 1, clearcoat: 0.3, clearcoatRoughness: 0.1 },
    seam: '#b78eff',
    core: '#e2cfff',
    inlay: '#f0c672',
    inlayMetal: 1,
    inlayRough: 0.2,
    seamGlow: 2.4,
    corollaGlow: 0.8,
    coreIntensity: 6,
    cap: 'crown',
    halo: 'armillary',
    darkCore: false,
  },
  // 3 奇点 — faceted prismatic crystal around a dark core, orbiting shards.
  {
    shell: { count: 7, y0: -0.48, y1: 0.78, radius: 0.31, base: 0.09, belly: 0.78, fullness: 0.85, lobe: 0.04, thickness: 0.034, gap: 0.0052, segU: 4, segV: 12, edgeSeg: 2 },
    faceted: true,
    openAngle: 1.3,
    innerOpen: 0.6,
    shellMat: {
      color: '#444173', roughness: 0.25, metalness: 0.34, clearcoat: 0.66, clearcoatRoughness: 0.13,
      iridescence: 0.85, iridescenceIOR: 2.1, iridescenceThicknessRange: [300, 1100], specularIntensity: 0.68,
    },
    corollaMat: { color: '#f4f0ff', roughness: 0.3, metalness: 0, iridescence: 0.8, iridescenceIOR: 1.8 },
    trimMat: { color: '#1b1c24', roughness: 0.14, metalness: 0.7, clearcoat: 1, clearcoatRoughness: 0.04, iridescence: 0.6, iridescenceIOR: 1.8 },
    seam: '#e6dcff',
    core: '#c8b2ff',
    inlay: '#ada6ff',
    inlayMetal: 0.62,
    inlayRough: 0.1,
    seamGlow: 2.2,
    corollaGlow: 0.7,
    coreIntensity: 5,
    cap: 'crystal',
    halo: 'shards',
    darkCore: true,
  },
];

// ---------------------------------------------------------------------------------------------
// Shaders

const POD_VERT_PARS = /* glsl */ `
attribute float aFace;
attribute float aWidth;
uniform mat4 uPodInv;
varying vec2 vFxUv;
varying float vFxFace;
varying float vFxWidth;
varying vec3 vFxPod;
varying vec3 vFxPodN;
`;

const POD_VERT_MAIN = /* glsl */ `
vFxUv = uv;
vFxFace = aFace;
vFxWidth = aWidth;
vec4 fxWorld = modelMatrix * vec4(transformed, 1.0);
vFxPod = (uPodInv * fxWorld).xyz;
vFxPodN = mat3(uPodInv) * (mat3(modelMatrix) * objectNormal);
`;

const POD_FRAG_PARS = /* glsl */ `
uniform vec3 uSeamColor;
uniform float uSeamGlow;
uniform vec3 uCoreColor;
uniform float uCoreLight;
uniform float uCorolla;
uniform float uDissolve;
uniform vec3 uDissolveColor;
uniform vec2 uDissolveRange;
uniform float uTime;
uniform vec3 uInlayColor;
uniform float uInlayMetal;
uniform float uInlayRough;
varying vec2 vFxUv;
varying float vFxFace;
varying float vFxWidth;
varying vec3 vFxPod;
varying vec3 vFxPodN;

float fxHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float fxNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(fxHash(i), fxHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(fxHash(i + vec3(0.0, 1.0, 0.0)), fxHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(fxHash(i + vec3(0.0, 0.0, 1.0)), fxHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(fxHash(i + vec3(0.0, 1.0, 1.0)), fxHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
// Anti-aliased line of half width w (world units) at distance d.
float fxLine(float d, float w) {
  float aa = max(fwidth(d), 1e-5);
  return 1.0 - smoothstep(w - aa, w + aa, abs(d));
}
float fxLineAA(float d, float w, float aa) {
  aa = max(aa, 1e-5);
  return 1.0 - smoothstep(w - aa, w + aa, abs(d));
}
vec3 fxHue(float h) {
  return clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}
`;

// Dissolve from the top down into light (depart).
const POD_FRAG_DISSOLVE = /* glsl */ `
float fxBurn = 0.0;
if (uDissolve > 0.0) {
  float fxH = (vFxPod.y - uDissolveRange.x) / (uDissolveRange.y - uDissolveRange.x);
  float fxN = fxNoise(vFxPod * 16.0) * 0.65 + fxNoise(vFxPod * 43.0) * 0.35;
  float fxField = fxH + (fxN - 0.5) * 0.38;
  float fxThresh = 1.22 - uDissolve * 1.6;
  if (fxField > fxThresh) discard;
  fxBurn = 1.0 - smoothstep(0.0, 0.05, fxThresh - fxField);
}
`;

const POD_FRAG_COLOR = /* glsl */ `
float fxInlay = 0.0;
float fxGlow = 0.0;
vec3 fxGlowColor = uSeamColor;
#if FX_PATTERN == 1
  float fxOuter = smoothstep(0.55, 0.95, vFxFace);
  float fxEdge = 1.0 - smoothstep(0.0, 0.75, abs(vFxFace));
  float fxU = vFxUv.x;
  float fxV = vFxUv.y;
  float fxDEdge = min(fxU, 1.0 - fxU) * vFxWidth;
  float fxDMid = (fxU - 0.5) * vFxWidth;
  float fxAlong = smoothstep(0.03, 0.09, fxV) * (1.0 - smoothstep(0.83, 0.92, fxV));
  float fxL = fxV * 1.1;
  vec2 fxP = vec2(fxDMid, fxL - 0.435);
  vec2 fxA = abs(fxP);
  // Curved bezels around a deep enamel pool. Each tier has its own cut.
  float fxRound = length(fxP);
  float fxBezel;
  #if FX_TIER == 0
    fxBezel = length(fxP * vec2(1., 0.72)) + 0.28 * fxA.x - 0.082;
    float fxBorder = fxLine(fxDEdge - 0.02, 0.0058) * fxAlong;
    float fxFlute = fxLine(fxDEdge - 0.037, 0.0018) * fxAlong;
    float fxStem = fxLine(fxDMid, 0.003) * fxAlong;
    float fxCrown = fxLine(fxA.x + fxA.y * 0.425 - 0.084, 0.003);
    float fxThroat = fxLine(fxA.x + abs(fxA.y - 0.232) * 0.51, 0.014);
    float fxFlank = 1. - smoothstep(0.005, 0.019, fxDEdge);
    float fxFoot = 1. - smoothstep(0., 0.012, fxV + fxA.x * 0.62 - 0.116);
    float fxTop = smoothstep(0.743, 0.757, fxV - fxA.x);
    vec3 fxInk = vec3(0.009, 0.046, 0.111);
    float fxFade = 0.35 + 0.65 * smoothstep(0.02, 0.53, fxV);
    diffuseColor.rgb = mix(diffuseColor.rgb * fxFade, fxInk,
        fxOuter * max(max(fxFoot, fxTop), fxFlank * 0.91));
    fxInlay = max(max(fxBorder, fxFlute), max(fxStem, max(fxCrown, fxThroat))) * fxOuter;
    fxGlow = fxEdge * 0.92 + fxOuter * (fxThroat * 0.48 + fxFlank * 0.08);
  #elif FX_TIER == 1
    fxBezel = max(fxA.x, dot(fxA, vec2(0.5, 0.53))) - 0.064;
    float fxBorder = fxLine(fxDEdge - 0.021, 0.0017) * fxOuter * fxAlong;
    float fxSpine = fxLine(fxDMid, 0.0015) * fxOuter * smoothstep(0.12, 0.22, fxV) * (1.0 - smoothstep(0.66, 0.8, fxV));
    float fxTick = fxLineAA((fract(fxL / 0.042) - 0.5) * 0.042, 0.0011, fwidth(fxL)) * step(0.006, fxDEdge) * step(fxDEdge, 0.016) * fxOuter * fxAlong;
    fxInlay = max(fxBorder, max(fxSpine, fxTick));
    fxGlow = fxBorder * 0.35 + fxSpine * 0.5 + fxTick * 0.22 + fxEdge * 0.8;
  #elif FX_TIER == 2
    fxBezel = fxA.x + fxA.y * 0.43 - 0.066;
    float fxBorder = fxLine(fxDEdge - 0.027, 0.0036) * fxOuter * fxAlong;
    float fxInner = fxLine(fxDEdge - 0.039, 0.0013) * fxOuter * fxAlong;
    float fxVineMask = smoothstep(0.14, 0.24, fxV) * (1.0 - smoothstep(0.7, 0.82, fxV));
    float fxWave = 0.02 * abs(sin(fxL * 30.0));
    float fxVine = fxLine(abs(fxDMid) - fxWave, 0.0015) * fxOuter * fxVineMask;
    vec3 fxCell = vFxPod * 150.0;
    vec3 fxCf = fract(fxCell) - 0.5;
    float fxFleck = step(0.972, fxHash(floor(fxCell))) * (1.0 - smoothstep(0.22, 0.42, length(fxCf))) * fxOuter;
    fxInlay = max(fxBorder, max(fxVine, fxFleck * 0.85));
    fxGlow = fxInner * 1.2 + fxEdge;
  #else
    fxBezel = max(fxA.x * 0.85 + fxA.y * 0.28, fxA.y * 0.51) - 0.061;
    float fxBorder = fxLine(fxDEdge - 0.022, 0.0015) * fxOuter * fxAlong;
    float fxSpine = fxLine(fxDMid, 0.0013) * fxOuter * fxAlong;
    fxGlow = (fxBorder + fxSpine) * 0.8 + fxEdge;
    fxGlowColor = uSeamColor * (0.45 + 0.75 * fxHue(fxV * 0.9 + fxU * 0.35 + uTime * 0.04));
  #endif
  float fxCut = (1. - smoothstep(-0.005, 0.001, fxBezel)) * fxOuter;
  float fxBraid = max(fxLine(fxBezel, 0.0052), fxLine(fxBezel - 0.012, 0.0015));
  float fxPulse = 0.5 + 0.5 * sin(1.75 * uTime - fxL * 13.);
  float fxPhase = uTime * 0.44;
  vec2 fxOrbit = mat2(cos(fxPhase), sin(fxPhase), -sin(fxPhase), cos(fxPhase)) * fxP;
  float fxOrbitD = length(fxOrbit * vec2(1.,2.4));
  float fxMoon = length(fxOrbit - vec2(0.045,0.));
  float fxStarD = sqrt(fxA.x) + sqrt(fxA.y * 0.54);
  float fxStar = 1. - smoothstep(0.16, 0.207, fxStarD);
  float fxGem = exp(-60. * fxRound);
  float fxWire = fxLine(fxOrbitD - 0.045, 0.0026) * 0.65 + fxLine(fxMoon, 0.0064);
  vec3 fxGlass = vec3(0.004, 0.012, 0.04) + uSeamColor * (0.013 + 0.25 * fxGem);
  diffuseColor.rgb = mix(diffuseColor.rgb, fxGlass, fxCut);
  fxInlay = clamp(max(fxInlay * (1. - fxCut), fxOuter * fxBraid), 0., 1.);
  diffuseColor.rgb = mix(diffuseColor.rgb, uInlayColor, fxInlay);
  fxGlow = mix(fxGlow * (0.86 + 0.26 * fxPulse),
     0.72 * fxWire + fxStar * (1.5 + fxPulse) + 0.38 * fxGem, fxCut);
  fxGlow += fxLine(fxBezel + 0.010, 0.0017) * fxOuter * 0.24;
#elif FX_PATTERN == 2
  float fxEdgeC = 1.0 - smoothstep(0.0, 0.8, abs(vFxFace));
  fxGlow = (0.3 + 0.7 * (1.0 - smoothstep(0.0, 0.9, vFxUv.y))) * (0.55 + 0.45 * fxEdgeC);
#elif FX_PATTERN == 3
  fxGlow = 1.0;
#endif
`;

const POD_FRAG_PBR = /* glsl */ `
#if FX_PATTERN == 1
  metalnessFactor = mix(mix(metalnessFactor, 0.40, fxCut), uInlayMetal, fxInlay);
  roughnessFactor = mix(mix(roughnessFactor, 0.21, fxCut), uInlayRough, fxInlay);
#endif
`;

const POD_FRAG_EMISSIVE = /* glsl */ `
#if FX_PATTERN == 2
  totalEmissiveRadiance += uSeamColor * uCorolla * fxGlow;
#elif FX_PATTERN == 3
  totalEmissiveRadiance += uSeamColor * uSeamGlow * 1.5;
#else
  totalEmissiveRadiance += fxGlowColor * uSeamGlow * fxGlow;
  #if FX_PATTERN == 1
    // Catch the bevel where the key light misses the recessed metal.
    totalEmissiveRadiance += uInlayColor * fxInlay * (0.10 + 0.19 * fxPulse);
  #endif
#endif
{
  // Light from the core on surfaces that face it (the inside of the petals once they open).
  vec3 fxLc = -vFxPod;
  float fxD2 = max(dot(fxLc, fxLc), 1e-6);
  float fxNdL = max(dot(normalize(vFxPodN), fxLc * inversesqrt(fxD2)), 0.0);
  totalEmissiveRadiance += uCoreColor * uCoreLight * (0.25 + 0.75 * diffuseColor.rgb) * fxNdL / (1.0 + fxD2 * 40.0);
}
totalEmissiveRadiance += uDissolveColor * fxBurn;
`;

const CORE_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const CORE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uDark;
varying vec3 vN;
varying vec3 vV;
void main() {
  float f = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
  vec3 hot = mix(uColor, vec3(1.0), 0.7);
  vec3 bright = mix(uColor * 0.7, hot, pow(f, 1.4)) * uIntensity;
  // The singularity's core: a black sphere with a thin hot photon ring.
  float rim = pow(1.0 - f, 3.0);
  vec3 dark = uColor * (rim * 2.4 + pow(1.0 - f, 12.0) * 6.0) * uIntensity * 0.5;
  gl_FragColor = vec4(mix(bright, dark, uDark), 1.0);
}
`;

const GLOW_VERT = /* glsl */ `
uniform float uSize;
varying vec2 vUv;
void main() {
  float s = length(modelMatrix[0].xyz);
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize * s;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy * 2.0;
}
`;

const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uDark;
varying vec2 vUv;
void main() {
  float d = length(vUv);
  if (d >= 1.0) discard;
  float g = exp(-d * d * 14.0) * 0.8 + exp(-d * 5.0) * 0.22;
  float ringD = (d - 0.2) / 0.05;
  float ring = exp(-ringD * ringD) * 0.7 + exp(-d * 4.0) * 0.12;
  g = mix(g, ring, uDark);
  gl_FragColor = vec4(uColor * g * uIntensity * (1.0 - d * d), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
// Geometry

interface PetalSpec {
  count: number;
  y0: number;
  y1: number;
  radiusAt: (s: number) => number;
  thicknessAt: (s: number) => number;
  lobe: number;
  gap: number;
  segU: number;
  segV: number;
  edgeSeg: number;
}

function shellRadius(sh: ShellShape, s: number): number {
  const p = Math.pow(saturate(s), sh.belly);
  const bell = Math.pow(Math.max(Math.sin(Math.PI * p), 0), sh.fullness);
  return sh.base * (1 - s) * (1 - s) + sh.radius * bell;
}

function shellThickness(sh: ShellShape, s: number): number {
  const r = shellRadius(sh, s);
  return sh.thickness * (0.5 + 0.5 * smoothstep(0, 0.12, s)) * (1 - 0.8 * smoothstep(0.8, 1, s)) * Math.min(1, r / 0.05);
}

/**
 * One petal centred on azimuth 0 (+x), spanning 2π/count minus the seams. Its cross-section is a
 * stadium (two curved faces joined by round edges), so edges catch a fine highlight and the seam
 * glow lives on them. Attributes: uv (across, along), aFace (+1 outer, −1 inner, between on the
 * edges) and aWidth (the face width at that height, for world-space inlay lines).
 */
function buildPetal(spec: PetalSpec): THREE.BufferGeometry {
  const { count, segU, segV, edgeSeg: E } = spec;
  const K = 2 * (segU + 1) + 2 * (E - 1);
  const positions: number[] = [];
  const uvs: number[] = [];
  const faces: number[] = [];
  const widths: number[] = [];
  const centres: number[] = [];
  const halfSpan = Math.PI / count;
  for (let j = 0; j <= segV; j++) {
    const s = j / segV;
    const y = spec.y0 + (spec.y1 - spec.y0) * s;
    const r = Math.max(spec.radiusAt(s), 1e-4);
    const th = Math.max(spec.thicknessAt(s), 1e-5);
    const gapA = Math.min(spec.gap / r, halfSpan * 0.45);
    const edgeA = Math.min((th * 0.5) / r, halfSpan * 0.35);
    const phiE = Math.max(halfSpan - gapA - edgeA, 1e-4);
    const width = 2 * phiE * r;
    const push = (x: number, yy: number, z: number, u: number, f: number) => {
      positions.push(x, yy, z);
      uvs.push(u, s);
      faces.push(f);
      widths.push(width);
    };
    const face = (u: number, side: number) => {
      const phi = -phiE + 2 * phiE * u;
      const rr = r + side * th * 0.5 + spec.lobe * r * Math.sin(Math.PI * u);
      push(rr * Math.cos(phi), y, rr * Math.sin(phi), u, side);
    };
    const edge = (phiC: number, dir: number, b: number, u: number) => {
      const rx = Math.cos(phiC);
      const rz = Math.sin(phiC);
      const tx = -Math.sin(phiC) * dir;
      const tz = Math.cos(phiC) * dir;
      const h = th * 0.5;
      push(r * rx + h * (Math.cos(b) * rx + Math.sin(b) * tx), y, r * rz + h * (Math.cos(b) * rz + Math.sin(b) * tz), u, Math.cos(b));
    };
    for (let i = 0; i <= segU; i++) face(i / segU, 1);
    for (let k = 1; k < E; k++) edge(phiE, 1, (k / E) * Math.PI, 1);
    for (let i = segU; i >= 0; i--) face(i / segU, -1);
    for (let k = 1; k < E; k++) edge(-phiE, -1, Math.PI - (k / E) * Math.PI, 0);
    centres.push(r * (1 + spec.lobe * 0.6), y, 0);
  }
  const index: number[] = [];
  for (let j = 0; j < segV; j++) {
    for (let k = 0; k < K; k++) {
      const a = j * K + k;
      const b = j * K + ((k + 1) % K);
      const c = (j + 1) * K + k;
      const d = (j + 1) * K + ((k + 1) % K);
      index.push(a, c, b, b, c, d);
    }
  }
  // End caps with their own vertices so they shade flat.
  const cap = (j: number, top: boolean) => {
    const base = positions.length / 3;
    positions.push(centres[j * 3], centres[j * 3 + 1], centres[j * 3 + 2]);
    uvs.push(0.5, j / segV);
    faces.push(0);
    widths.push(widths[j * K]);
    for (let k = 0; k < K; k++) {
      const v = j * K + k;
      positions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      uvs.push(uvs[v * 2], uvs[v * 2 + 1]);
      faces.push(0);
      widths.push(widths[v]);
    }
    for (let k = 0; k < K; k++) {
      const a = base + 1 + k;
      const b = base + 1 + ((k + 1) % K);
      if (top) index.push(base, b, a);
      else index.push(base, a, b);
    }
  };
  cap(0, false);
  cap(segV, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aFace', new THREE.Float32BufferAttribute(faces, 1));
  g.setAttribute('aWidth', new THREE.Float32BufferAttribute(widths, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Solid parts drawn with the shell material read as outer faces (no seam glow). */
function markOuter<T extends THREE.BufferGeometry>(g: T): T {
  const n = g.getAttribute('position').count;
  g.setAttribute('aFace', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute('aWidth', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
  return g;
}

function lathe(points: Array<[number, number]>, segments: number): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

// ---------------------------------------------------------------------------------------------

interface PodUniforms {
  [name: string]: THREE.IUniform;
  uSeamColor: THREE.IUniform<THREE.Color>;
  uSeamGlow: THREE.IUniform<number>;
  uCoreColor: THREE.IUniform<THREE.Color>;
  uCoreLight: THREE.IUniform<number>;
  uCorolla: THREE.IUniform<number>;
  uDissolve: THREE.IUniform<number>;
  uDissolveColor: THREE.IUniform<THREE.Color>;
  uDissolveRange: THREE.IUniform<THREE.Vector2>;
  uTime: THREE.IUniform<number>;
  uPodInv: THREE.IUniform<THREE.Matrix4>;
  uInlayColor: THREE.IUniform<THREE.Color>;
  uInlayMetal: THREE.IUniform<number>;
  uInlayRough: THREE.IUniform<number>;
}

/** Pattern ids used by the material patch. */
const PATTERN = { trim: 0, shell: 1, corolla: 2, jewel: 3 } as const;

interface Hinged {
  hinge: THREE.Object3D;
  index: number;
}

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

export interface PodOptions {
  /** 'low' drops sheen/iridescence for phones. Default 'high'. */
  quality?: 'low' | 'medium' | 'high';
}

/**
 * The exploration pod. Add `group` to the scene and position it; call `update(time, dt)` every
 * frame (it is an `Animated`), and drive the ceremony with the setters, each a pure function.
 */
class PodVisual {
  readonly group = new THREE.Group();
  tier: PodTier;
  private readonly float = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly astrolabe: Astrolabe;
  private matrixFrame = -1;
  private readonly quality: 'low' | 'medium' | 'high';
  private style!: TierStyle;
  private outer: Hinged[] = [];
  private inner: Hinged[] = [];
  private cap!: THREE.Object3D;
  private capY = 0;
  private halo!: THREE.Group;
  private haloParts: THREE.Object3D[] = [];
  private core!: THREE.Mesh;
  private glow!: THREE.Mesh;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private coreMat!: THREE.ShaderMaterial;
  private glowMat!: THREE.ShaderMaterial;
  private readonly uniforms: PodUniforms = {
    uSeamColor: { value: new THREE.Color() },
    uSeamGlow: { value: 1 },
    uCoreColor: { value: new THREE.Color() },
    uCoreLight: { value: 0 },
    uCorolla: { value: 0 },
    uDissolve: { value: 0 },
    uDissolveColor: { value: new THREE.Color() },
    uDissolveRange: { value: new THREE.Vector2(-0.6, 0.75) },
    uTime: { value: 0 },
    uPodInv: { value: new THREE.Matrix4() },
    uInlayColor: { value: new THREE.Color() },
    uInlayMetal: { value: 0 },
    uInlayRough: { value: 0.3 },
  };
  private readonly seamBase = new THREE.Color();
  private readonly coreBase = new THREE.Color();

  private time = 0;
  private charge = 0;
  private openT = 0;
  private departT = 0;
  private hintGrade = 0;
  private hintStrength = 0;

  constructor(tier: PodTier = 0, opts: PodOptions = {}) {
    this.quality = opts.quality ?? 'high';
    this.tier = tier;
    this.group.name = 'Pod';
    this.group.add(this.float);
    this.float.add(this.spin);
    this.astrolabe = new Astrolabe(this.float, this.uniforms.uSeamColor.value, this.quality === 'low' ? 92 : 236);
    this.build();
    this.apply();
  }

  /** Approximate radius of the closed pod incl. halo, in pod units (for framing). */
  get extent(): number {
    return 1.04;
  }

  /** World position of the core (the stardust origin). */
  coreWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    this.spin.updateWorldMatrix(true, false);
    return target.setFromMatrixPosition(this.spin.matrixWorld);
  }

  /** Idle life: float, slow spin, breathing seams. `time` in seconds. */
  update(time: number, turn = 0): void {
    this.time = time;
    this.apply(turn);
  }

  /** 0..1 anticipation: seams brighten, the shell trembles and the petals strain. */
  setCharge(t: number): void {
    this.charge = saturate(t);
  }

  /** 0..1 the petals unlock and bloom open with a staggered overshoot; the core grows. */
  setOpen(t: number): void {
    this.openT = saturate(t);
  }

  /** 0..1 after releasing the dust the pod folds, sinks and dissolves into light. */
  setDepart(t: number): void {
    this.departT = saturate(t);
  }

  /** Tint the core and seam light towards a grade accent (0..4); strength 0..1. */
  setGradeHint(grade: number, strength: number): void {
    this.hintGrade = Math.max(0, Math.min(4, Math.round(grade)));
    this.hintStrength = saturate(strength);
  }

  dispose(): void {
    this.astrolabe.dispose();
    this.clear();
    this.group.removeFromParent();
  }

  // -------------------------------------------------------------------------------------------

  private clear(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.spin.clear();
    this.outer = [];
    this.inner = [];
    this.haloParts = [];
  }

  private track<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private physical(params: THREE.MeshPhysicalMaterialParameters, pattern: number): THREE.MeshPhysicalMaterial {
    const p = { ...params };
    if (this.quality === 'low') {
      delete p.sheen;
      delete p.iridescence;
      p.clearcoat = Math.min(p.clearcoat ?? 0, 0.5);
    }
    const m = new THREE.MeshPhysicalMaterial(p);
    if (this.style.faceted && pattern === PATTERN.shell) m.flatShading = true;
    m.defines = { ...(m.defines ?? {}), FX_PATTERN: pattern, FX_TIER: pattern === PATTERN.shell ? this.tier : 0 };
    const u = this.uniforms;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${POD_VERT_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${POD_VERT_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${POD_FRAG_PARS}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${POD_FRAG_DISSOLVE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${POD_FRAG_COLOR}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${POD_FRAG_PBR}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${POD_FRAG_EMISSIVE}`);
    };
    // THREE already includes the tier define and all enabled physical lobes.
    // Identical jewels and trim on other tiers share the linked program.
    m.customProgramCacheKey = () => 'pocket-pod';
    this.materials.push(m);
    return m;
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D): THREE.Mesh {
    const m = new THREE.Mesh(this.track(geometry), material);
    // Keep the pod-space transform current for the shader at draw time (the lead may move us).
    m.onBeforeRender = this.syncPodMatrix;
    parent.add(m);
    return m;
  }

  private readonly syncPodMatrix = (renderer: THREE.WebGLRenderer) => {
    if (this.matrixFrame === renderer.info.render.frame) return;
    this.matrixFrame = renderer.info.render.frame;
    this.uniforms.uPodInv.value.copy(this.spin.matrixWorld).invert();
  };

  private build(): void {
    const st = TIERS[this.tier];
    this.style = st;
    const sh = st.shell;
    const u = this.uniforms;
    this.seamBase.set(st.seam);
    this.coreBase.set(st.core);
    u.uInlayColor.value.set(st.inlay);
    u.uInlayMetal.value = st.inlayMetal;
    u.uInlayRough.value = st.inlayRough;
    u.uDissolveRange.value.set(sh.y0 - 0.22, sh.y1 + 0.2);

    const shellMat = this.physical(st.shellMat, PATTERN.shell);
    const corollaMat = this.physical(st.corollaMat, PATTERN.corolla);
    const trimMat = this.physical(st.trimMat, PATTERN.trim);
    const jewelMat = this.physical({ color: '#ffffff', roughness: 0.2, metalness: 0, clearcoat: 1 }, PATTERN.jewel);

    // --- outer shell petals
    const shellGeo = this.track(
      buildPetal({
        count: sh.count,
        y0: sh.y0,
        y1: sh.y1,
        radiusAt: (s) => shellRadius(sh, s),
        thicknessAt: (s) => shellThickness(sh, s),
        lobe: sh.lobe,
        gap: sh.gap,
        segU: sh.segU,
        segV: sh.segV,
        edgeSeg: sh.edgeSeg,
      }),
    );
    // --- inner luminous corolla: follows the inside of the shell with a clearance, ends lower
    const cy0 = sh.y0 + 0.02;
    const cy1 = sh.y1 - (sh.y1 - sh.y0) * 0.24;
    const cLobe = sh.lobe * 0.6;
    const cThick = (s: number) => sh.thickness * 0.6 * (1 - 0.7 * smoothstep(0.75, 1, s));
    const corollaRadius = (s: number) => {
      const y = cy0 + (cy1 - cy0) * s;
      const so = (y - sh.y0) / (sh.y1 - sh.y0);
      const ro = shellRadius(sh, so) - shellThickness(sh, so) * 0.5 - 0.014 - cThick(s) * 0.5;
      return Math.max(1e-4, (ro / (1 + cLobe)) * Math.sqrt(Math.max(0, 1 - Math.pow(s, 5))));
    };
    const corollaGeo = this.track(
      buildPetal({
        count: sh.count,
        y0: cy0,
        y1: cy1,
        radiusAt: corollaRadius,
        thicknessAt: cThick,
        lobe: cLobe,
        gap: sh.gap * 2.5,
        segU: Math.max(4, Math.round(sh.segU * 0.6)),
        segV: Math.max(8, Math.round(sh.segV * 0.6)),
        edgeSeg: Math.max(2, sh.edgeSeg - 2),
      }),
    );
    const corollaBase = corollaRadius(0);

    const addRing = (geo: THREE.BufferGeometry, mat: THREE.Material, list: Hinged[], hingeR: number, hingeY: number, offset: number) => {
      for (let i = 0; i < sh.count; i++) {
        const pivot = new THREE.Object3D();
        pivot.rotation.y = -((i / sh.count) * Math.PI * 2 + offset);
        const hinge = new THREE.Object3D();
        hinge.position.set(hingeR, hingeY, 0);
        pivot.add(hinge);
        const m = this.mesh(geo, mat, hinge);
        // Shared geometry: only track it once.
        this.geometries.pop();
        m.position.set(-hingeR, -hingeY, 0);
        this.spin.add(pivot);
        list.push({ hinge, index: i });
      }
    };
    addRing(shellGeo, shellMat, this.outer, shellRadius(sh, 0), sh.y0, 0);
    addRing(corollaGeo, corollaMat, this.inner, corollaBase, cy0, Math.PI / sh.count);

    // --- calyx foot under the hinges
    const b = sh.base;
    const y0 = sh.y0;
    const tail = this.tier === 1 ? 0.3 : this.tier === 3 ? 0.27 : 0.21;
    const footPts: Array<[number, number]> = [
      [0.0, y0 - tail],
      [0.006, y0 - tail + 0.008],
      [0.012, y0 - tail + 0.04],
      [0.024, y0 - tail * 0.55],
      [b * 0.5, y0 - 0.075],
      [b * 0.85, y0 - 0.04],
      [b + 0.014, y0 - 0.014],
      [b + 0.016, y0 + 0.002],
      [b - 0.006, y0 + 0.006],
      [0.0, y0 + 0.004],
    ];
    const segs = this.quality === 'low' ? 40 : 72;
    this.mesh(lathe(footPts, this.style.faceted ? 7 : segs), trimMat, this.spin);
    // Fine band where the petals hinge.
    const band = this.mesh(new THREE.TorusGeometry(b + 0.014, 0.0045, 8, segs), trimMat, this.spin);
    band.rotation.x = Math.PI / 2;
    band.position.y = y0 - 0.006;

    // --- cap over the converging tips
    this.cap = new THREE.Group();
    this.spin.add(this.cap);
    let sCap = 0.97;
    for (let s = 0.85; s < 1; s += 0.002) {
      if (shellRadius(sh, s) < 0.055) {
        sCap = s;
        break;
      }
    }
    this.capY = sh.y0 + (sh.y1 - sh.y0) * sCap;
    this.cap.position.y = this.capY;
    switch (st.cap) {
      case 'knob':
        this.mesh(lathe([[0, -0.012], [0.05, -0.008], [0.066, 0.012], [0.058, 0.036], [0.034, 0.056], [0.012, 0.066], [0, 0.068]], segs), trimMat, this.cap);
        this.mesh(new THREE.SphereGeometry(0.014, 16, 12), jewelMat, this.cap).position.y = 0.074;
        break;
      case 'spire':
        this.mesh(lathe([[0, -0.012], [0.056, -0.008], [0.06, 0.01], [0.034, 0.03], [0.014, 0.08], [0.005, 0.17], [0, 0.19]], segs), trimMat, this.cap);
        this.mesh(new THREE.TorusGeometry(0.03, 0.004, 8, 32), jewelMat, this.cap).rotation.x = Math.PI / 2;
        break;
      case 'crown': {
        this.mesh(lathe([[0, -0.012], [0.062, -0.008], [0.07, 0.01], [0.046, 0.028], [0.022, 0.052], [0.012, 0.07], [0, 0.074]], segs), trimMat, this.cap);
        this.mesh(new THREE.SphereGeometry(0.022, 20, 14), jewelMat, this.cap).position.y = 0.094;
        const ring = this.mesh(new THREE.TorusGeometry(0.034, 0.0035, 8, 40), trimMat, this.cap);
        ring.position.y = 0.094;
        break;
      }
      case 'crystal': {
        const crystal = this.mesh(markOuter(new THREE.OctahedronGeometry(0.05, 0)), shellMat, this.cap);
        crystal.scale.set(1, 2.6, 1);
        crystal.position.y = 0.09;
        break;
      }
    }

    // --- halo
    this.halo = new THREE.Group();
    this.spin.add(this.halo);
    const hr = 0.584;
    switch (st.halo) {
      case 'ring': {
        // Spin the stones in the ring's plane. Tilting the torus itself around
        // its local Y axis would flip it through the capsule every half-turn.
        const orbit = new THREE.Group();
        orbit.rotation.x = 0.40;
        this.halo.add(orbit);
        const ring = this.mesh(new THREE.TorusGeometry(hr, 0.0045, 8, 180), trimMat, orbit);
        ring.rotation.x = Math.PI / 2;
        for (const sign of [-1, 1]) {
          const bead = this.mesh(new THREE.OctahedronGeometry(0.017), jewelMat, orbit);
          bead.scale.set(1.15, 1.75, 1.15);
          bead.position.x = sign * hr;
        }
        this.haloParts.push(orbit);
        break;
      }
      case 'beads': {
        const tilt = new THREE.Group();
        tilt.rotation.x = 0.36;
        this.halo.add(tilt);
        const ring = this.mesh(new THREE.TorusGeometry(hr, 0.0036, 6, 180), trimMat, tilt);
        ring.rotation.x = Math.PI / 2;
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          const bead = this.mesh(new THREE.SphereGeometry(0.016, 16, 12), jewelMat, tilt);
          bead.position.set(Math.cos(a) * hr, 0, Math.sin(a) * hr);
        }
        this.haloParts.push(tilt);
        break;
      }
      case 'armillary': {
        for (let i = 0; i < 2; i++) {
          const tilt = new THREE.Group();
          tilt.rotation.set(i === 0 ? 0.42 : -0.3, 0, i === 0 ? 0.12 : -0.2);
          this.halo.add(tilt);
          const ring = this.mesh(new THREE.TorusGeometry(i === 0 ? hr : hr * 0.93, 0.0034, 6, 180), trimMat, tilt);
          ring.rotation.x = Math.PI / 2;
          const bead = this.mesh(new THREE.SphereGeometry(0.012, 14, 10), jewelMat, tilt);
          bead.position.set(i === 0 ? hr : -hr * 0.93, 0, 0);
          this.haloParts.push(tilt);
        }
        break;
      }
      case 'shards': {
        const tilt = new THREE.Group();
        tilt.rotation.x = 0.4;
        this.halo.add(tilt);
        const shardGeo = this.track(markOuter(new THREE.OctahedronGeometry(0.022, 0)));
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          const shard = new THREE.Mesh(shardGeo, i % 3 === 0 ? jewelMat : shellMat);
          shard.onBeforeRender = this.syncPodMatrix;
          shard.position.set(Math.cos(a) * hr, Math.sin(a * 3) * 0.02, Math.sin(a) * hr);
          shard.scale.set(0.7, 1.9 + 0.5 * Math.sin(i * 2.3), 0.7);
          shard.rotation.set(0.3 * i, a, 0.4);
          tilt.add(shard);
        }
        this.haloParts.push(tilt);
        break;
      }
    }

    // --- core and its glow
    this.coreMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color() }, uIntensity: { value: 1 }, uDark: { value: st.darkCore ? 1 : 0 } },
      vertexShader: CORE_VERT,
      fragmentShader: CORE_FRAG,
    });
    this.materials.push(this.coreMat);
    this.core = this.mesh(new THREE.SphereGeometry(0.15, 40, 28), this.coreMat, this.spin);
    this.glowMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color() }, uIntensity: { value: 1 }, uSize: { value: 1 }, uDark: { value: st.darkCore ? 1 : 0 } },
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.materials.push(this.glowMat);
    this.glow = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1, 1)), this.glowMat);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 5;
    this.spin.add(this.glow);
  }

  /** Every visible property from the current parameters (pure). */
  private apply(turn = 0): void {
    const st = this.style;
    const t = this.time;
    const charge = this.charge;
    const open = this.openT;
    const depart = this.departT;
    const u = this.uniforms;
    u.uTime.value = t;

    const fold = easeInOutSine(smoothstep(0, 0.55, depart));
    const sink = easeInCubic(smoothstep(0.05, 1, depart));
    const dissolve = smoothstep(0.28, 1, depart);
    const openedCore = easeOutCubic(smoothstep(0.12, 0.7, open));

    // Float, tremble (charge) and sink (depart).
    const bob = Math.sin(t * 0.9) * 0.028;
    const tremble = charge * charge * (1 - smoothstep(0.1, 0.35, open)) * 0.0042;
    this.float.position.set(
      Math.sin(t * 53.0) * tremble,
      bob + Math.sin(t * 61.0 + 1.3) * tremble - sink * 0.75,
      Math.sin(t * 47.0 + 2.1) * tremble,
    );
    this.float.rotation.set(0.035 * Math.sin(t * 0.6), 0, 0.028 * Math.sin(t * 0.7 + 1.0));
    this.float.scale.setScalar(1 - 0.32 * smoothstep(0.2, 1, depart));
    this.spin.rotation.y = turn + t * 0.112 + (this.tier === 0 ? 0.30 : 0.0);

    // Petals: a staggered wave around the bud with a small overshoot; they fold again on depart.
    const n = st.shell.count;
    for (const p of this.outer) {
      const start = 0.08 + 0.22 * (p.index / n);
      const local = saturate((open - start) / 0.56);
      const strain = charge * (0.028 + 0.01 * Math.sin(t * 23.0 + p.index * 2.1)) * (1 - local);
      const a = st.openAngle * easeOutBack(local, 0.85) + strain;
      p.hinge.rotation.z = -(a * (1 - fold) + fold * 0.05);
    }
    for (const p of this.inner) {
      const start = 0.26 + 0.2 * (p.index / n);
      const local = saturate((open - start) / 0.56);
      const a = st.innerOpen * easeOutBack(local, 0.7) + charge * 0.012 * (1 - local);
      p.hinge.rotation.z = -(a * (1 - fold) + fold * 0.02);
    }

    // Cap lifts off on unlock and melts into the light.
    const lift = easeOutCubic(smoothstep(0.02, 0.36, open));
    const capGone = smoothstep(0.16, 0.42, open) * (1 - fold);
    this.cap.position.y = this.capY + 0.12 * lift * (1 - fold) + charge * 0.004 * Math.sin(t * 37.0);
    this.cap.rotation.y = lift * 1.4;
    const capS = 1 - capGone;
    this.cap.scale.setScalar(Math.max(capS, 1e-3));
    this.cap.visible = capS > 0.002;

    // Halo widens as the bloom opens, folds away on depart.
    this.halo.rotation.y = t * 0.14 + 0.66 - turn * 0.78;
    this.halo.rotation.z = 0.12 * Math.sin(t * 0.43);
    const haloS = (1 + 0.28 * openedCore) * (1 - 0.45 * fold);
    this.halo.scale.setScalar(haloS);
    this.haloParts.forEach((h, i) => {
      h.rotation.y = (i % 2 === 0 ? 1 : -1) * (t * 0.42 + charge * 1.84);
    });

    // Colours: tier light pulled towards the grade accent (孤品 shimmers through the spectrum).
    const accent = gradeAccent(this.hintGrade, _c1);
    if (this.hintGrade === 4) accent.lerp(_c2.setHSL((t * 0.09) % 1, 0.75, 0.62), 0.55);
    u.uSeamColor.value.copy(this.seamBase).lerp(accent, this.hintStrength);
    u.uCoreColor.value.copy(this.coreBase).lerp(accent, this.hintStrength * 0.85);
    u.uDissolveColor.value.copy(u.uSeamColor.value).multiplyScalar(2.6);

    // Light levels.
    const breath = 0.82 + 0.18 * Math.sin(t * 1.4);
    const unlockFlash = Math.sin(Math.PI * smoothstep(0, 0.16, open));
    const fade = 1 - smoothstep(0, 0.4, depart);
    // Charge and bloom don't stack: once open, the light belongs to the core.
    const charged = charge * (1 - openedCore);
    u.uSeamGlow.value = st.seamGlow * breath * (1 + 2.4 * Math.pow(charged, 1.5) + 1.2 * unlockFlash) * (0.5 + 0.5 * fade);
    u.uCorolla.value = st.corollaGlow * (0.3 + 0.8 * charged + 0.85 * openedCore) * fade;
    u.uCoreLight.value = 1.7 * openedCore * fade;
    u.uDissolve.value = dissolve;

    const coreI = st.coreIntensity * (0.3 + 0.5 * charged + 0.8 * openedCore) * breath * (0.2 + 0.8 * fade);
    const coreS = (0.62 + 0.38 * openedCore) * (1 - 0.5 * fold) * (1 - dissolve);
    this.core.scale.setScalar(Math.max(coreS, 1e-3));
    this.core.visible = coreS > 0.002;
    const cu = this.coreMat.uniforms;
    (cu.uColor.value as THREE.Color).copy(u.uCoreColor.value);
    cu.uIntensity.value = coreI;
    const gu = this.glowMat.uniforms;
    (gu.uColor.value as THREE.Color).copy(u.uCoreColor.value);
    gu.uIntensity.value = (0.06 + 0.25 * charged + 0.3 * openedCore) * fade * (st.darkCore ? 2.2 : 1);
    gu.uSize.value = 0.5 + 0.15 * charged + 0.45 * openedCore;

    this.group.visible = depart < 0.999;
    this.astrolabe.update(t, charged, open, depart);
  }
}

/** The four tiers share a stable scene anchor and are prepared before any selection changes. */
export class Pod {
  readonly group = new THREE.Group();
  private readonly tiers: readonly PodVisual[];
  readonly compileObjects: readonly THREE.Object3D[];
  private active: PodVisual;
  private time = 0;
  private charge = 0;
  private open = 0;
  private depart = 0;
  private grade = 0;
  private strength = 0;
  private swap = 1;
  private swapDir = 1;
  private entryScale = 1;
  private turn = 0;

  constructor(tier: PodTier = 0, opts: PodOptions = {}) {
    this.tiers = ([0, 1, 2, 3] as const).map((value) => new PodVisual(value, opts));
    this.compileObjects = this.tiers.map((model) => model.group);
    this.active = this.tiers[tier];
    for (const model of this.tiers) model.group.visible = model === this.active;
    this.group.add(...this.compileObjects);
  }

  get tier(): PodTier { return this.active.tier; }
  get extent(): number { return this.active.extent; }

  setTier(tier: PodTier, animate = false, dir = 1): void {
    if (tier === this.tier) return;
    const scale = this.active.group.scale.x;
    this.active.group.visible = false;
    this.active.group.position.x = 0;
    this.active.group.rotation.y = 0;
    this.active.group.scale.setScalar(1);
    this.active = this.tiers[tier];
    this.swap = animate ? 0 : 1;
    this.swapDir = dir >= 0 ? 1 : -1;
    this.entryScale = animate ? Math.min(scale, 0.90) : 1;
    this.active.group.scale.setScalar(this.entryScale);
    this.active.group.position.x = animate ? this.swapDir * 0.28 : 0;
    this.active.group.rotation.y = animate ? this.swapDir * 0.34 : 0;
    this.active.setCharge(this.charge);
    this.active.setOpen(this.open);
    this.active.setDepart(this.depart);
    this.active.setGradeHint(this.grade, this.strength);
    this.active.update(this.time, this.turn);
  }

  update(time: number, dt = 0, turn = 0): void {
    this.time = time;
    this.turn = turn;
    if (this.swap < 1) {
      this.swap = Math.min(1, this.swap + dt / 0.26);
      const k = easeOutCubic(this.swap);
      this.active.group.scale.setScalar(this.entryScale + (1 - this.entryScale) * k);
      this.active.group.position.x = this.swapDir * 0.28 * (1 - k);
      this.active.group.rotation.y = this.swapDir * 0.34 * (1 - k);
    }
    this.active.update(time, turn);
  }

  setCharge(t: number): void { this.charge = t; this.active.setCharge(t); }
  setOpen(t: number): void { this.open = t; this.active.setOpen(t); }
  setDepart(t: number): void { this.depart = t; this.active.setDepart(t); }
  setGradeHint(grade: number, strength: number): void {
    this.grade = grade;
    this.strength = strength;
    this.active.setGradeHint(grade, strength);
  }

  coreWorldPosition(target?: THREE.Vector3): THREE.Vector3 { return this.active.coreWorldPosition(target); }

  dispose(): void {
    for (const model of this.tiers) model.dispose();
    this.group.removeFromParent();
  }
}
