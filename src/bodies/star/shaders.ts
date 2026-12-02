/**
 * GLSL for stars: convecting photosphere (granules, supergranulation, spots, faculae), a camera-facing corona with
 * streamers, plasma arcs (prominences, loop arcades, flare loops), planetary-nebula shells,
 * pulsar beams, magnetic field lines and the wind-nebula torus. Object-space throughout.
 */
import { NOISE_GLSL } from '../../render/shaders/noise';

export const MAX_SPOTS = 8;
export const MAX_ARCS = 8;
export const FLARE_ARC = MAX_ARCS - 1;

export const PHOTO_VERT = /* glsl */ `
uniform float uRadius;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position * uRadius, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * Photosphere. Colour comes from a heat ramp (cool limb and lanes → mid → hot granule centres)
 * rather than brightness alone: ACES flattens bright luminance contrast, but the hue shift
 * between orange lanes and white-gold granules (and the deep, redder limb) survives it.
 */
export const PHOTO_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform float uTime;
uniform float uBright;
uniform vec3 uColHot;
uniform vec3 uColMid;
uniform vec3 uColCool;
uniform float uGranScale;
uniform float uGranAmt;
uniform float uLimbDark;
uniform float uFaculae;
uniform float uActivityBelt;
uniform vec4 uSpots[${MAX_SPOTS}];
uniform int uSpotCount;
uniform vec4 uFlare;
uniform vec3 uSeedOff;
uniform float uHot;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Distances to the nearest and second-nearest moving cell centres.
vec2 voronoi(vec3 x, float t) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int k = -1; k <= 1; k++)
  for (int j = -1; j <= 1; j++)
  for (int l = -1; l <= 1; l++) {
    vec3 g = vec3(float(l), float(j), float(k));
    vec3 h = hash33(i + g);
    vec3 o = 0.5 + 0.42 * sin(t * (0.6 + h.zxy * 0.8) + 6.2831 * h);
    vec3 r = g + o - f;
    float d = dot(r, r);
    if (d < d1) {
      d2 = d1;
      d1 = d;
    } else if (d < d2) {
      d2 = d;
    }
  }
  return vec2(sqrt(d1), sqrt(d2));
}

vec3 heatRamp(float h) {
  return h < 0.5 ? mix(uColCool, uColMid, h * 2.0) : mix(uColMid, uColHot, min(h * 2.0 - 1.0, 1.0));
}

void main() {
  vec3 p = normalize(vLocal);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float mu = clamp(dot(N, V), 0.0, 1.0);
  float fp = length(fwidth(vLocal));
  float cellK = clamp(uGranAmt / 0.26, 0.0, 1.3);

  // A slow, large-scale churning flow warps where the cells sit.
  vec3 q = p + 0.07 * vec3(
    snoise(p * 1.9 + uSeedOff + uTime * 0.012),
    snoise(p * 1.9 + uSeedOff.yzx + 17.0 - uTime * 0.010),
    snoise(p * 1.9 + uSeedOff.zxy - 9.0 + uTime * 0.011));
  // Mottling: cheap, and carries the texture at museum size.
  float mott = snoise(q * 5.0 + uSeedOff) * 0.6 + snoise(q * 11.0 - uSeedOff) * 0.3;

  // Granules (~0.1 in the dark lanes … ~1.1 at the bright centres) inside a coarser
  // supergranulation network whose magnetic lanes host the faculae.
  float gran = 0.55;
  float net;
  float sgc = 0.5;
#if GRAN > 0
  vec2 vs = voronoi(q * uGranScale * 0.19 + uSeedOff * 0.7, uTime * 0.04);
  net = 1.0 - smoothstep(0.0, 0.3, vs.y - vs.x);
  sgc = 1.0 - vs.x;
  float gAA = 1.0 - smoothstep(0.12, 0.42, fp * uGranScale);
  if (gAA > 0.0) {
    vec2 v = voronoi(q * uGranScale + uSeedOff, uTime * 0.3);
    float lanes = smoothstep(0.0, 0.42, v.y - v.x);
    gran = mix(0.55, (0.3 + 0.7 * lanes) * (1.1 - 0.75 * v.x), gAA);
  }
#else
  // A single coarse noise evaluation survives minification without the hero Voronoi loop.
  float museumCells = snoise(p * clamp(uGranScale * 0.36, 5.0, 12.0) + uSeedOff * 2.0);
  net = smoothstep(0.62, 0.9, museumCells * 0.5 + 0.5);
  float museumAA = 1.0 - smoothstep(0.025, 0.12, fp);
  gran += 0.22 * museumCells * museumAA;
  sgc = 0.5 + 0.18 * museumCells * museumAA;
#endif
  float cell = (gran - 0.55) * cellK;
  // Supergranules and mottling carry the structure at small sizes, where granules average out.
  float I = 1.0 + 0.75 * cell + 0.1 * mott * (0.5 + 0.5 * cellK) + 0.2 * (sgc - 0.5) * cellK;
  float heat = 0.62 + 0.55 * cell + 0.07 * mott + 0.14 * (sgc - 0.5) * cellK;

  if (uActivityBelt > 0.0) {
    // Clumped plage and dark lanes track two active latitudes on the cooler red dwarf.
    float lat = abs(p.y + 0.09 * mott);
    float belt = smoothstep(0.12, 0.26, lat) * (1.0 - smoothstep(0.42, 0.59, lat));
    float activity = smoothstep(0.03, 0.5, mott + 0.14 * sin(uTime * 0.32 + p.z * 7.0));
    I *= 1.0 + (0.52 * activity - 0.21) * belt * uActivityBelt;
    heat += (0.3 * activity - 0.08) * belt * uActivityBelt;
  }
  float fac = 0.0;
  for (int i = 0; i < ${MAX_SPOTS}; i++) {
    if (i >= uSpotCount) break;
    vec4 s = uSpots[i];
    vec3 d = p - s.xyz;
    float dist = length(d) / s.w;
    if (dist > 3.2) continue;
    vec3 t1 = normalize(cross(s.xyz, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
    vec3 t2 = cross(s.xyz, t1);
    vec2 sq = vec2(dot(d, t1), dot(d, t2)) / s.w;
    float ang = atan(sq.y, abs(sq.x) + abs(sq.y) > 1e-6 ? sq.x : 1.0);
    float fil = snoise(vec3(cos(ang) * 3.0, sin(ang) * 3.0, dist * 1.5 + float(i) * 3.1)) * 0.5 + 0.5;
    float fil2 = snoise(vec3(cos(ang) * 9.0, sin(ang) * 9.0, float(i) * 1.7 + dist)) * 0.5 + 0.5;
    float wob = (fil - 0.5) * 0.16;
    float pen = 1.0 - smoothstep(0.88, 1.04, dist + wob);
    float umb = 1.0 - smoothstep(0.36, 0.5, dist + wob * 0.5);
    I *= mix(1.0, 0.55 + 0.25 * fil2, pen);
    I *= mix(1.0, 0.3, umb);
    heat -= 0.3 * pen + 0.3 * umb;
    float fd = (dist - 1.9) / 0.8;
    fac += exp(-fd * fd);
  }
  // Faculae: the network and the plage around active regions shine near the limb.
  // Network faculae are patchy (broken by the mottling), and only show close to the limb.
  fac = fac * 0.9 + net * smoothstep(-0.15, 0.45, mott) * uFaculae * 0.9;
  float limbW = pow(1.0 - mu, 2.6) * smoothstep(0.0, 0.1, mu);
  I *= 1.0 + fac * limbW * 1.5;
  heat += fac * limbW * 0.5;

  // Limb darkening with a colour shift: a whiter, hotter centre and a deeper, redder limb.
  float ld = 0.2 + 0.8 * pow(mu, 0.45 + 0.6 * uLimbDark);
  heat *= 0.45 + 0.55 * sqrt(mu);
  vec3 col = heatRamp(clamp(heat, 0.0, 1.0)) * I * ld * uBright;

  vec3 fq = (p - uFlare.xyz) / 0.06;
  float fl = uFlare.w * exp(-dot(fq, fq));
  col += vec3(1.0, 0.95, 0.88) * fl * 5.0;
  // Newborn: hotter and whiter, but the big convection cells stay readable (no flat white disc).
  vec3 hotCol = vec3(0.93, 0.96, 1.0) * uBright * 0.9 * (0.62 + 0.38 * mu) * (0.55 + 0.9 * smoothstep(-0.5, 0.7, mott));
  col = mix(col, hotCol, uHot);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Camera-facing quad centred on the star; coordinates in units of the star's apparent radius. */
export const BILLBOARD_VERT = /* glsl */ `
uniform float uSize;
uniform float uStarR;
uniform float uIntensity;
varying vec2 vP;
/** |vP| at the quad's edge: fades must finish inside it or the square shows. */
varying float vEdge;
void main() {
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  // Zero-area (nothing rasterised) while switched off.
  float s = length(modelMatrix[0].xyz) * step(1e-5, uIntensity);
  float R = max(uStarR * s, 1e-5);
  float D = max(length(c.xyz), R * 1.01);
  float rs = R / sqrt(max(1.0 - (R * R) / (D * D), 1e-4));
  c.xy += position.xy * uSize * s;
  vP = position.xy * uSize * s / rs;
  vEdge = uSize * s / rs;
  gl_Position = projectionMatrix * c;
}
`;

export const CORONA_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uColor;
uniform float uIntensity;
uniform float uStreamers;
uniform float uTime;
uniform float uSeed;
uniform float uMaxR;
uniform float uSpread;
uniform float uStreamerBend;
uniform float uWindShells;
varying vec2 vP;
varying float vEdge;
void main() {
  float r = length(vP);
  float x = max(r - 1.0, 0.0) / uSpread;
  vec2 dir = vP / max(r, 1e-4);
  float glow = exp(-x * 12.0) * 0.55 + exp(-x * 3.2) * 0.16 + 0.03 / (1.0 + x * x * 8.0);
  vec2 rayDir = dir;
  if (uStreamerBend > 0.0) {
    float bend = uStreamerBend * x * (0.48 * dir.x + 0.24 * dir.y + 0.18);
    float co = cos(bend);
    float si = sin(bend);
    rayDir = mat2(co, -si, si, co) * dir;
  }
  float s1 = snoise(vec3(rayDir * 1.8, uSeed + uTime * 0.012 + x * 0.25));
  float s2 = snoise(vec3(rayDir * 5.5, uSeed * 1.7 - uTime * 0.02 + x * 0.5));
  float s3 = snoise(vec3(rayDir * 13.0, uSeed * 2.3 + uTime * 0.03 + x * 0.9));
  float rays = smoothstep(-0.25, 0.9, s1) * 0.7 + smoothstep(0.0, 0.9, s2) * 0.35 + smoothstep(0.3, 0.9, s3) * 0.12;
  float stream = rays * (exp(-x * 1.8) * 0.5 + exp(-x * 6.0) * 0.35) * uStreamers;
  if (uWindShells > 0.0) {
    // Patchy compression fronts in the wind: drift outwards and disperse at the shell edge.
    float phase = x * 4.3 - uTime * 0.24 + 0.15 * s2 + 0.08 * s3;
    float ridge = 0.5 + 0.5 * cos(6.2831853 * phase);
    float px = fwidth(phase);
    float knots = smoothstep(-0.4, 0.55, s1 + 0.5 * s2);
    stream += uWindShells * pow(ridge, 6.0) * knots * smoothstep(0.04, 0.24, x) * exp(-x * 1.9) * (1.0 - smoothstep(0.08, 0.42, px));
  }
  float edge = min(uMaxR, vEdge);
  float fade = 1.0 - smoothstep(edge * 0.72, edge, r);
  gl_FragColor = vec4(uColor * (glow + stream) * uIntensity * fade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Soft radial glow (birth dust, ignition flash, compact-star halos, companion glow). */
export const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform vec4 uProfile;
uniform float uMaxR;
varying vec2 vP;
varying float vEdge;
void main() {
  float r = length(vP);
  float g = exp(-r * r * uProfile.x) * uProfile.y + exp(-r * uProfile.z) * uProfile.w;
  float edge = min(uMaxR, vEdge);
  g *= 1.0 - smoothstep(edge * 0.7, edge, r);
  gl_FragColor = vec4(uColor * g * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const ARC_VERT = /* glsl */ `
#define PI 3.14159265359
attribute float aS;
attribute float aSide;
attribute vec3 aArc;
uniform vec4 uArcA[${MAX_ARCS}];
uniform vec4 uArcB[${MAX_ARCS}];
uniform vec4 uArcC[${MAX_ARCS}];
uniform float uTime;
uniform float uRadius;
uniform float uGrow;
uniform float uMaxH;
centroid varying vec2 vUv;
flat varying float vI;
flat varying float vSeed;
centroid varying float vDisk;
flat varying float vKind;

// Smooth ceiling (C1): unchanged below 0.75·m, then eases into m (keeps arcs inside the glass).
float softCap(float x, float m) {
  float k = max(0.25 * m, 1e-4);
  float a = m - k;
  return x <= a ? x : m - k * exp(-(x - a) / k);
}

vec3 arcPoint(int i, float s, float strand, float seed) {
  vec3 A = uArcA[i].xyz;
  vec3 B = uArcB[i].xyz;
  float kind = uArcC[i].y;
  bool loops = kind > 0.5 && kind < 1.5;
  float h = uArcA[i].w * (kind > 1.5 ? 1.0 : uGrow);
  vec3 base = normalize(mix(A, B, s));
  vec3 side = normalize(cross(A, B) + vec3(1e-5));
  float arch = max(sin(PI * s), 0.0);
  float hs = loops ? (0.55 + 0.45 * (strand * 0.5 + 0.5)) : (1.0 + 0.14 * strand);
  float sway = sin(uTime * 0.35 + seed * 6.28 + s * 4.0) * 0.012 * arch;
  float spread = strand * uArcB[i].w * (loops ? 7.0 : 2.4) + sway;
  vec3 lateral = side * spread * (loops ? 1.0 : arch);
  vec3 twist = base * strand * 0.015 * sin(PI * s * 2.0 + seed * 3.0);
  return (base * (1.0 + softCap(h * hs * pow(arch, 0.85), uMaxH)) + lateral + twist) * uRadius;
}

void main() {
  int i = int(aArc.x + 0.5);
  vec3 p = arcPoint(i, aS, aArc.y, aArc.z);
  vec3 p2 = arcPoint(i, aS + 0.01, aArc.y, aArc.z);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vec3 T = normalize(mat3(modelMatrix) * (p2 - p) + vec3(1e-6));
  vec3 V = normalize(cameraPosition - wp.xyz);
  vec3 sideW = normalize(cross(T, V) + vec3(1e-6));
  float scale = length(modelMatrix[0].xyz);
  // Prominences are broad soft sheets; loop arcades and flare loops are finer.
  float kindW = uArcC[i].y < 0.5 ? 3.4 : uArcC[i].y < 1.5 ? 3.6 : 2.2;
  float width = uArcB[i].w * kindW * uRadius * scale * (0.55 + 0.45 * sin(PI * aS));
  wp.xyz += sideW * aSide * width;
  vUv = vec2(aS, aSide);
  vI = uArcC[i].x;
  vSeed = aArc.z;
  vKind = uArcC[i].y;
  vec3 c = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toP = wp.xyz - c;
  vec3 camDir = normalize(cameraPosition - c);
  float along = dot(toP, camDir);
  float perp = length(toP - camDir * along);
  vDisk = along > 0.0 ? 1.0 - smoothstep(0.95, 1.05, perp / (uRadius * scale)) : 0.0;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ARC_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uColor;
uniform float uTime;
centroid varying vec2 vUv;
flat varying float vI;
flat varying float vSeed;
centroid varying float vDisk;
flat varying float vKind;
void main() {
  if (vI <= 0.001) discard;
  // Sliver triangles (ribbons seen edge-on) can extrapolate varyings wildly: keep them in range.
  float v = clamp(vUv.y, -1.0, 1.0);
  float s = clamp(vUv.x, 0.0, 1.0);
  // Soft glowing plasma: a gaussian ribbon threaded with slowly draining streaks and knots.
  float prof = exp(-v * v * 1.7);
  float thread = 0.5 + 0.5 * snoise(vec3(s * 2.6 - uTime * 0.06, v * 1.8, vSeed * 13.0));
  float knots = 0.55 + 0.45 * snoise(vec3(s * 10.0 - uTime * 0.3, vSeed * 7.0, 0.5 + v * 0.7));
  float foot = 1.0 + 0.9 * (exp(-s * 12.0) + exp(-(1.0 - s) * 12.0));
  vec3 col = uColor;
  // Loops run a little hotter than prominences; flare loops are white-hot only at their feet.
  if (vKind > 0.5) col = mix(col, vec3(1.0, 0.92, 0.85) * 1.5, vKind > 1.5 ? 0.25 + 0.5 * (exp(-s * 8.0) + exp(-(1.0 - s) * 8.0)) : 0.3);
  float a = prof * (0.3 + 0.7 * thread * knots) * foot * vI * mix(1.0, 0.25, vDisk);
  gl_FragColor = vec4(col * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const SHELL_VERT = /* glsl */ `
${NOISE_GLSL}
uniform float uR;
uniform float uLobe;
uniform float uWaist;
uniform vec3 uAxis;
uniform float uNoiseAmp;
uniform float uFlatten;
uniform float uPetals;
uniform float uSeed;
uniform float uGrow;
centroid varying vec3 vObj;
centroid varying vec3 vN;
centroid varying vec3 vWorld;

float shellR(vec3 d) {
  float c = dot(d, uAxis);
  float lobes = 1.0 + uLobe * c * c * (1.0 + 0.6 * abs(c)) - uWaist * exp(-c * c * 9.0);
  float n = snoise(d * 1.25 + uSeed) * 0.8 + snoise(d * 2.8 - uSeed) * 0.12;
  float petals = uPetals * (d.x * d.x - d.z * d.z) * (0.4 + 0.6 * abs(c));
  return uR * uGrow * max(lobes + petals, 0.2) * (1.0 + uNoiseAmp * n);
}

vec3 shellPoint(vec3 d) {
  return d * shellR(d) * vec3(1.0, uFlatten, 1.0);
}

void main() {
  vec3 d = normalize(position);
  vec3 t1 = normalize(cross(d, abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(d, t1);
  float e = 0.02;
  vec3 d1 = normalize(d + t1 * e);
  vec3 d2 = normalize(d + t2 * e);
  vec3 P = shellPoint(d);
  vec3 n = normalize(cross(shellPoint(d1) - P, shellPoint(d2) - P));
  if (dot(n, d) < 0.0) n = -n;
  vObj = P / (max(uR * uGrow, 1e-3) * vec3(1.0, uFlatten, 1.0));
  vec4 wp = modelMatrix * vec4(P, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const SHELL_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uColA;
uniform vec3 uColB;
uniform float uDensity;
uniform float uFil;
uniform float uKnots;
uniform float uSeed;
uniform float uTime;
uniform float uFade;
uniform float uOctaves;
uniform float uRimBase;
centroid varying vec3 vObj;
centroid varying vec3 vN;
centroid varying vec3 vWorld;
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = min(abs(dot(normalize(vN), V)), 1.0);
  // A thin glowing shell is brightest where we look along it (near its silhouette).
  float limb = smoothstep(0.0, 0.28, ndv) * (uRimBase + (1.0 - uRimBase) * pow(1.0 - ndv, 2.2)) * 1.3;
  vec3 q = vObj * 2.0 + uSeed;
  float drift = uTime * 0.006;
  float n1 = snoise(q + drift) * 0.55 + snoise(q * 2.1 + 3.0) * 0.3;
  if (uOctaves > 2.5) n1 += snoise(q * 4.4 - 2.0) * 0.18;
  float fil = pow(max(1.0 - abs(snoise(q * 1.5 + 7.0 - drift)), 0.0), 6.0);
  float fil2 = pow(max(1.0 - abs(snoise(q * 3.3 - 5.0)), 0.0), 8.0);
  float knot = smoothstep(0.62, 0.86, snoise(q * 5.0 - 4.0)) * smoothstep(0.1, 0.5, n1 * 0.5 + 0.5);
  float dens = uDensity * (0.35 + 0.65 * smoothstep(-0.6, 0.8, n1)) + (fil + fil2 * 0.6) * uFil + knot * uKnots;
  vec3 col = mix(uColA, uColB, smoothstep(-0.5, 0.6, n1));
  col += knot * uKnots * vec3(0.6, 0.5, 0.4);
  gl_FragColor = vec4(col * dens * limb * uFade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const BEAM_VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vCamLocal;
void main() {
  vLocal = position;
  vCamLocal = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** A soft light beam along local +y, integrated analytically along the view ray. */
export const BEAM_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform float uLen;
uniform float uSpread;
uniform float uW0;
uniform vec3 uColor;
uniform float uAmt;
uniform float uTime;
uniform float uFlow;
uniform float uPacketPeriod;
uniform float uMaxR;
varying vec3 vLocal;
varying vec3 vCamLocal;
void main() {
  vec3 ro = vCamLocal;
  vec3 rd = normalize(vLocal - vCamLocal);
  float b = rd.y;
  float d = dot(rd, ro);
  float e = ro.y;
  float denom = max(1.0 - b * b, 1e-4);
  float sc = (b * e - d) / denom;
  float tc = (e - b * d) / denom;
  if (sc < 0.0) discard;
  float h = clamp(tc, 0.0, uLen);
  float dist = length(ro + rd * sc - vec3(0.0, tc, 0.0));
  float w = uW0 + h * uSpread;
  float path = min(w * 1.77 / sqrt(denom), uLen) / w;
  float core = exp(-dist * dist / (w * w)) * min(path, 14.0);
  float along = smoothstep(0.0, 0.1 * uLen, h) * (1.0 - smoothstep(0.3 * uLen, uLen, h)) / (1.0 + h * 1.2);
  float n = 0.72 + 0.28 * snoise(vec3(h * 1.6 - uTime * uFlow * 0.5, dist / w * 0.5, 1.0));
  if (uPacketPeriod > 0.0) {
    float phase = (uTime - h * 0.62) / uPacketPeriod;
    float packet = 0.5 + 0.5 * cos(6.2831853 * phase);
    n *= 0.62 + 0.82 * packet * packet * packet;
  }
  float cont = 1.0 - smoothstep(uMaxR * 0.78, uMaxR, h);
  gl_FragColor = vec4(uColor * core * along * n * uAmt * cont, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const LINE_VERT = /* glsl */ `
attribute vec3 aTangent;
attribute float aSide;
attribute float aS;
attribute float aSeed;
uniform float uWidth;
centroid varying vec2 vUv;
flat varying float vSeed;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 T = normalize(mat3(modelMatrix) * aTangent + vec3(1e-6));
  vec3 V = normalize(cameraPosition - wp.xyz);
  vec3 side = normalize(cross(T, V) + vec3(1e-6));
  wp.xyz += side * aSide * uWidth * length(modelMatrix[0].xyz);
  vUv = vec2(aS, aSide);
  vSeed = aSeed;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const LINE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAmt;
uniform float uTime;
centroid varying vec2 vUv;
flat varying float vSeed;
void main() {
  float prof = exp(-vUv.y * vUv.y * 3.5);
  float pulse = pow(fract(vUv.x * 2.0 - uTime * 0.5 + vSeed), 6.0) * 1.6;
  float ends = smoothstep(0.0, 0.06, vUv.x) * smoothstep(0.0, 0.06, 1.0 - vUv.x);
  gl_FragColor = vec4(uColor * prof * (0.3 + pulse) * ends * uAmt, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const DISC_VERT = /* glsl */ `
uniform float uInner;
uniform float uOuter;
attribute float aT;
attribute float aAngle;
centroid varying vec2 vLocal;
void main() {
  float r = mix(uInner, uOuter, aT);
  vec3 p = vec3(cos(aAngle) * r, 0.0, sin(aAngle) * r);
  vLocal = p.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

/** Pulsar wind nebula: an equatorial torus with wisps rippling outwards. */
export const TORUS_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform float uR1;
uniform float uR2;
uniform vec3 uColor;
uniform float uAmt;
uniform float uTime;
uniform float uMaxR;
centroid varying vec2 vLocal;
void main() {
  float r = length(vLocal);
  if (!(r <= 1.3)) discard;
  float d1 = (r - uR1) / (0.07 * uR2);
  float d2 = (r - uR2) / (0.2 * uR2);
  float ring1 = exp(-d1 * d1);
  float ring2 = exp(-d2 * d2) * 0.4;
  float wisps = 0.0;
  for (int k = 0; k < 3; k++) {
    float ph = fract(uTime * 0.05 + float(k) / 3.0);
    float rk = mix(uR1 * 0.6, uR2 * 1.15, ph);
    float dk = (r - rk) / (0.03 * uR2);
    wisps += exp(-dk * dk) * 0.55 * (1.0 - ph) * smoothstep(0.0, 0.15, ph);
  }
  float n = snoise(vec3(vLocal * 3.0 / uR2, uTime * 0.04)) * 0.5 + 0.5;
  float glow = exp(-r / uR2 * 2.5) * 0.3;
  float cont = 1.0 - smoothstep(uMaxR * 0.8, uMaxR, r);
  gl_FragColor = vec4(uColor * (ring1 + ring2 + wisps + glow) * (0.45 + 0.9 * n) * uAmt * cont, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
