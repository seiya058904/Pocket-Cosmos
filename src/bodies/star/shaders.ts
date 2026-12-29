/**
 * GLSL for stars: sheared plasma, magnetic footprints, co-rotating wind envelopes with
 * streamers, plasma arcs (prominences, loop arcades, flare loops), planetary-nebula shells,
 * pulsar beams, magnetic field lines and the wind-nebula torus. Object-space throughout.
 */
import { PLASMA_GLSL } from './plasma';
import { NOISE_GLSL, VOLUME_NOISE_GLSL } from '../../render/shaders/noise';

export const MAX_SPOTS = 8;
export const FLARE_ARC = 7;
export const FAN_COUNT = 9;
export const MAX_ARCS = FLARE_ARC + 1 + FAN_COUNT;

export const PHOTO_VERT = /* glsl */ `
uniform float uRadius;
uniform vec4 uTide;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vLocal = position;
  // The lobe follows the line of centres independently of surface rotation.
  // Only the facing hemisphere expands. Differentiate the radial shape
  // along the unit sphere for a continuous, tide-corrected limb normal.
  float facing = max(0.,dot(position,uTide.xyz));
  float k = uTide.w * facing * facing;
  float bulge = 1. + k * facing;
  vec3 normalTide = position * bulge - (uTide.xyz - position * facing) * (3. * k);
  vec4 wp = modelMatrix * vec4(position * uRadius * bulge,1.);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normalTide);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * Photosphere. Colour comes from a heat ramp (cool limb and lanes → mid → hot granule centres)
 * rather than brightness alone: ACES flattens bright luminance contrast, but the hue shift
 * between orange lanes and white-gold granules (and the deep, redder limb) survives it.
 */
export const PHOTO_FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
uniform float uTime;
uniform float uBright;
uniform vec3 uColHot;
uniform vec3 uColMid;
uniform vec3 uColCool;
uniform vec2 uFlow;
uniform vec4 uTide;
uniform vec4 uImpact;
uniform vec3 uReflection;
uniform vec4 uRoots[${FAN_COUNT}];
uniform int uFanCount;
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
#if COMPACT
uniform vec4 uCompact; // beam pole in world space and apparent angular size
#endif
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${PLASMA_GLSL}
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

#if COMPACT
  // Unresolved at a distance. Resolve surface emission during a close pass.
  vec3 q = p;
  float mott = 0.6 * snoise(p * 5.0 + uSeedOff) + 0.3 * snoise(p * 11.0 - uSeedOff);
  float net = 0.0;
  float I = 1.0 + 0.06 * mott;
  float heat = 0.60 + 0.08 * mott;
#else
  float red = uFlow.x;
  float blue = uFlow.y;
  float t = uTime * (0.042 + 0.014 * red);
  vec3 q = p;
  float a = p.y * (0.12 + 1.25 * blue) + 0.09 * sin(p.y * 6.0 + uSeedOff.z);
  q.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.xz;
  vec3 x = q * (5.6 - 1.2 * red) + uSeedOff;
  float mott = snoise(p * 1.5 + uSeedOff);
  vec3 phase = sin(uSeedOff + t * vec3(0.6, -0.4, 0.7));
  // Cascade of alternating shears. Each fold stretches all finer folds that follow it.
  float veil = 0.0;
  float net = 0.0;
  float amp = 0.52;
  for (int j = 0; j < 3 + 2 * GRAN; ++j) {
    x += (0.86 - red * 0.22) * sin(x.yzx + phase) - 0.61 * cos(x.zxy - phase);
    float resolve = 1.0 - smoothstep(0.25, 1.2, length(fwidth(x)));
    if (resolve > 0.001) {
      float h = snoise(x * 0.44);
      veil += amp * h * resolve;
      net += amp * (exp(-abs(h) * 8.0) - 0.2) * resolve;
    }
    x = x.yzx * 1.78 + 7.31;
    amp *= 0.73;
  }
  float grainW = 1.0 - smoothstep(0.14, 0.7, fp * uGranScale);
  float grain = grainW > 0.001 ? snoise(p * uGranScale * 1.32 + uSeedOff + phase) * grainW : 0.0;
  vec3 gas = vec3(0.);
#if GRAN
  gas = convection(p, q, uTime, fp, phase, net);
#endif
  float rolled = 0.511 + mott * 0.179 + veil * (0.44 + 0.12 * blue) + net * 0.46;
  float fire = rolled + grain * 0.076 + gas.x * (0.116 - 0.073 * blue) + gas.y * 0.085 + gas.z * 0.093;
  float I = mix(1.0, 0.25 + 1.65 * fire * fire, min(1.0, cellK));
  float heat = mix(0.6, fire, min(1.0, cellK));
  I *= max(0.35, 1. + gas.x * 0.165 + gas.y * 0.15);
  if (uActivityBelt > 0.0) {
    // Clumped plage and dark lanes track two active latitudes on the cooler red dwarf.
    float lat = abs(p.y + 0.09 * mott);
    float belt = smoothstep(0.12, 0.26, lat) * (1.0 - smoothstep(0.42, 0.59, lat));
    float activity = smoothstep(0.03, 0.5, mott + 0.14 * sin(uTime * 0.32 + p.z * 7.0));
    I *= 1.0 + (0.52 * activity - 0.21) * belt * uActivityBelt;
    heat += (0.3 * activity - 0.08) * belt * uActivityBelt;
  }
  // The loops land on a broken ring of plage around a cool centre.
  for (int i = 0; i < ${FAN_COUNT}; ++i) {
    if (i >= uFanCount) break;
    vec3 delta = p - uRoots[i].xyz;
    float radius = uRoots[i].w;
    float d2 = dot(delta, delta) / (radius * radius);
    if (d2 > 5.0) continue;
    float line = exp(-abs(d2 - 0.84 + veil * 0.78) * 3.0);
    float plage = line * (0.65 + net + grain * 0.4);
    I = I * (1.0 - 0.48 * exp(-d2 * 2.0)) + 0.98 * plage;
    heat += 0.43 * plage - 0.23 * exp(-d2 * 2.0);
  }
#endif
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
    float wob = (fil - 0.5) * 0.22 + (fil2 - 0.5) * 0.118;
    float pen = 1.0 - smoothstep(0.86, 1.05, dist + wob);
    float umb = 1.0 - smoothstep(0.34, 0.52, dist + wob * 0.55);
    I *= mix(1.0, 0.33 + 0.56 * fil2, pen);
    I *= mix(1.0, 0.18, umb);
    heat -= 0.32 * pen + 0.36 * umb;
    float bridge = exp(-abs(sq.x - wob - 0.15 * sin(6. * sq.y + uTime * 0.09)) * 21.);
    heat += bridge * umb * 0.51;
    I += bridge * umb * 0.54 + 0.16 * smoothstep(0.51, 0.97,fil) * pen;
    float fd = (dist - 1.75) / 0.72;
    fac += exp(-fd * fd) * 1.15;
  }
  // Faculae: the network and the plage around active regions shine near the limb.
  // Network faculae are patchy (broken by the mottling), and only show close to the limb.
  fac = fac * 0.9 + max(net, 0.0) * smoothstep(-0.15, 0.45, mott) * uFaculae * 0.9;
  float limbW = pow(1.0 - mu, 2.6) * smoothstep(0.0, 0.1, mu);
  I *= 1.0 + fac * limbW * 1.5;
  heat += fac * limbW * 0.5;

  // Limb darkening with a colour shift: a whiter, hotter centre and a deeper, redder limb.
#if COMPACT
  float ld = 0.16 + 0.84 * pow(mu, 0.46 + 0.64 * uLimbDark);
  heat *= 0.40 + 0.60 * sqrt(mu);
#else
  float ld = 0.08 + 1.18 * pow(mu, 1.1 + uLimbDark);
  heat *= 0.31 + 0.69 * mu;
#endif
  vec3 col = heatRamp(clamp(heat, 0.0, 1.0)) * max(0.01, I) * ld * uBright;
#if COMPACT
  if (uCompact.w > 0.) {
    float polar = abs(dot(N,uCompact.xyz));
    float beacon = step(.5,dot(uCompact.xyz,uCompact.xyz));
    // Flow follows the magnetic latitude on a pulsar. A white dwarf
    // has a quieter, pearl-coloured envelope with fine mottled cells.
    vec3 h = p*3.56 + uSeedOff;
    vec3 shear = (textureLod(uWeatherNoise,(h+.048*uTime)/8.,0.).xyz-.5)*2.35;
    vec3 plume = p*(5.4+.7*beacon) + shear*.82;
    plume.y *= 1.+.95*beacon;
    plume.y += polar*.86 + .15*sin(uTime*.73);
    vec3 small = (textureLod(uWeatherNoise,(plume+uSeedOff)/8.,0.).xyz-.5)*2.;
    float ripple = snoise(1.63*plume + small + uSeedOff);
    float fine = snoise(3.37*plume-small-uSeedOff)*(1.-smoothstep(.28,1.15,fp*24.));
    float heatMap = smoothstep(-.92,.99,
      mott*.57 + small.z*.49 + .27*ripple + .158*fine + .39*polar - .20*beacon);
    vec3 ice = mix(vec3(.36,.08,.18),vec3(.035,.014,.183),beacon);
    vec3 haze = mix(vec3(.53,.65,1.05),vec3(.032,.334,1.11),beacon);
    vec3 crust = mix(ice,haze,smoothstep(.015,.68,heatMap));
    crust = mix(crust,vec3(1.54,1.72,1.97),smoothstep(.42,1.,heatMap));
    float arc = abs(polar - (.84+.057*small.x+.023*ripple));
    vec3 cap = vec3(.81,1.3,2.)*exp(-43.*(1.-polar))*3.4;
    cap += vec3(.28,1.33,2.3)*exp(-32.*arc);
    vec3 resolved = (crust*(.055+.93*mu*mu)+cap)*(.9+.17*mott);
    resolved += pow(1.-mu,4.7)*haze*.83;
    // Separate the compact core from a bright wind or nebula in a
    // medium shot. Leave the close-up crust and distant point alone.
    float focus = smoothstep(.65,.89,uCompact.w) * (1. - smoothstep(.93,1.,uCompact.w));
    float centre = mu*mu*mu;
    float limb = (1.-mu)*(1.-mu);
    resolved += mix(vec3(1.,1.03,1.16),vec3(.68,1.,1.21),beacon)
      * focus * (.43*centre*centre + .52*limb*limb);
    col = mix(col,resolved,uCompact.w);
  }
#else
  // Roll off extreme highlights before tone mapping to keep the fine
  // granulation visible even through flares and small, bright companions.
  col /= 1. + 0.154 * max(0., dot(col,vec3(0.27,0.65,0.08)) - 0.81);
#endif
  // Thin chromospheric spicule rim right at the grazing horizon for active convective stars.
  float spiculeW = pow(1.0 - mu, 5.5) * smoothstep(0.0, 0.08, mu);
  float spicule = spiculeW > 0.0005 ? spiculeW * (0.65 + 0.35 * snoise(q * 18.0 + uTime * 0.08)) : 0.0;
  col += mix(uColCool, uColMid, 0.85) * spicule * 1.3 * cellK * uBright;

  vec3 fq = (p - uFlare.xyz) / 0.06;
  float fl = uFlare.w * exp(-dot(fq, fq));
  col += mix(uColMid,vec3(1.0, 0.95, 0.88),0.67) * fl * (2.4 + 0.76 * mott);
  if (uTide.w > 0.) {
    float side = max(0.,dot(p,uTide.xyz));
    float tide = 1.27 * uTide.w * side * side;
    vec3 d = (p - uImpact.xyz) * 6.1;
    float hot = uImpact.w * exp(-dot(d,d)) * (1.22 + 0.38*sin(5.6*uTime) + mott);
    col += uReflection * tide * (1.12 + 0.51*mott) + vec3(1.,0.56,0.24)*hot*1.58;
    col += vec3(1.,0.62,0.25)*uTide.w*exp(-abs(side - 0.83 + 0.1*mott)*18.)*2.6;
  }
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

// The back of the envelope bounds the rays even when flying inside the corona.
// Work in rotating stellar coordinates, in units of the photosphere radius.
export const WIND_VERT = /* glsl */ `
uniform float uStarR;
uniform float uSize;
varying vec3 vRay;
varying vec3 vEye;
void main() {
  vec3 local = position * uSize;
  vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz / uStarR;
  vRay = local / uStarR - vEye;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.0);
}
`;

export const WIND_FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
uniform vec3 uColor;
uniform float uTime, uIntensity, uStreamers, uSeed, uMaxR, uSize, uStarR;
uniform float uWindShells, uStreamerBend;
varying vec3 vRay;
varying vec3 vEye;
void main() {
  vec3 ray = normalize(vRay);
  vec3 tangent = vEye - min(dot(vEye, ray), 0.0) * ray;
  float r = length(tangent);
  float x = max(0.0, r - 1.0);
  float edge = min(uSize / uStarR, uMaxR);
  float fade = 1.0 - smoothstep(edge * 0.66, edge, r);
  if (fade <= 0.0005 || uIntensity <= 0.0005) discard;
  vec3 d = tangent / max(0.001, r);
  float clock = uSeed + uTime * 0.014;
  // A twisted fan of rays narrows into radial hairlines at its base.
  float fan = snoise(d * 2.2 + clock);
  vec3 drift = cross(d, vec3(0.0, 1.0, 0.0)) * (0.12 + 0.26 * uStreamerBend);
  vec3 q = d + x * drift + vec3(0.048 * fan);
  float spray = snoise(q * 9.0 - clock + x * 0.23);
  float hair = snoise(q * 32.0 + clock + x * 0.75);
  float plume = smoothstep(-0.45, 0.72, fan + spray * 0.5);
  float stream = (0.16 + plume) * (0.6 + 0.43 * spray + 0.26 * hair);
  // Outward-moving condensations catch the light along individual streamers.
  float loft = (snoise(q * 17.6 + (x * 2.52 - uTime * 0.14)) * 0.59 + hair * 0.39);
  float fibres = exp(-abs(loft) * 9.3) * smoothstep(-0.42,0.65,spray);
  float f = exp(-x * 4.66) * stream * (uStreamers + 0.22) * (0.81 + 1.54 * fibres);
  float lip = exp(-x * 47.0) * (0.87 + 0.74 * hair + 0.43 * plume);
  float glow = 0.22 * exp(-x * 5.0) + 0.06 * exp(-x * 1.8);
  if (uWindShells > 0.0) {
    float wave = snoise(q * 3.7 + x * 2.0 - uTime * 0.12);
    f += uWindShells * exp(-abs(wave + 0.2 * spray) * 6.0 - x * 2.8) * plume * 0.8;
  }
  // Near the star the envelope spans the sky. Keep its dark lanes open.
  float sky = smoothstep(1.1, 3.6, length(vEye));
  glow *= mix(0.32, 1.0, sky);
  f *= mix(0.64, 1.0, sky);
  vec3 chroma = uColor * uColor * mix(vec3(1.04,0.79,0.64),vec3(0.78,0.96,1.06),smoothstep(0.,0.26,uColor.b - uColor.r));
  gl_FragColor = vec4((uColor * glow + chroma * (f + lip)) * fade * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const CORONA_FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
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
  float edge = min(uMaxR, vEdge);
  float fade = 1.0 - smoothstep(edge * 0.72, edge, r);
  if (fade <= 0.0005 || uIntensity <= 0.0005) discard;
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
  vec3 tint = uColor;
  if (uWindShells > 0.0) {
    // Swept asymmetric ionized stellar-wind filaments & bow-shocks (replaces periodic radar rings).
    float swirl = x * 1.15;
    float cs = cos(swirl);
    float sn = sin(swirl);
    vec2 wDir = mat2(cs, -sn, sn, cs) * dir;
    float wA = snoise(vec3(wDir * 2.35, uSeed * 1.3 + x * 1.65 - uTime * 0.14));
    float wB = snoise(vec3(wDir * 5.8, uSeed * 2.1 + x * 2.4 - uTime * 0.22));
    float filament = pow(max(1.0 - abs(wA + 0.38 * wB), 0.0), 4.5);
    float plume = smoothstep(-0.08, 0.72, s1 * 0.65 + wA * 0.55);
    float windMask = smoothstep(0.03, 0.22, x) * exp(-x * 2.05);
    float shock = smoothstep(0.42, 0.85, snoise(vec3(wDir * 1.4, uSeed + x * 0.9 - uTime * 0.09))) * filament;
    stream += uWindShells * (filament * plume * 0.48 + shock * 0.42) * windMask;
    // Slight chromatic ionization shift from hot cyan-white inner wind to deep electric blue outer wisps.
    tint = mix(uColor, uColor * vec3(0.76, 0.88, 1.18), smoothstep(0.08, 0.65, x) * 0.65);
  }
  gl_FragColor = vec4(tint * (glow + stream) * uIntensity * fade, 1.0);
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
  float h = uArcA[i].w * (kind == 2.0 ? 1.0 : uGrow);

  vec3 side = normalize(cross(A, B) + vec3(1e-5));
  float arch = max(sin(PI * s), 0.0);
  float family = 0.5 + 0.5 * strand;
  float hs = mix(0.42, 1.0, family) + 0.18 * seed;
  // Flared, skewed fans: the outer loops span both poles and the inner
  // strands drain towards the neutral line. Adjacent loops twist in phase.
  float span = 0.5 - 0.5 * cos(PI*s) * (0.72 + 0.28 * hs);
  float wave = sin(5.0 * s + uTime * 0.22 + float(i) + strand);
  float spread = h * (strand * 0.38 * cos(PI * s) + arch * (0.28 * wave + 0.34 * (seed - 0.5)));
  float roll = 11.2 * s - uTime * 0.47 + seed * 3.8;
  float curl = arch * (0.031 * sin(roll) + 0.097 * cos(s * 4.0 + strand * 1.4 - uTime * 0.33));
  spread += h * 0.086 * arch * sin(roll + strand);
  vec3 base = normalize(mix(A, B, span + curl) + side * spread);
  float apex = pow(arch, 0.92) * (1.0 + 0.11 * wave + 0.06 * sin(s * 15.0 + seed * 6.28 + uTime * 0.43));
  return base * (1.0 + softCap(h * hs * apex, uMaxH)) * uRadius;
}

void main() {
  int i = int(aArc.x + 0.5);
  vec3 p = arcPoint(i, aS, aArc.y, aArc.z);
  vec3 p2 = arcPoint(i, min(1.,aS + 0.012), aArc.y, aArc.z);
  vec3 p1 = arcPoint(i, max(0.,aS - 0.012), aArc.y, aArc.z);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vec3 T = normalize(mat3(modelMatrix) * (p2 - p1) + vec3(1e-6));
  vec3 V = normalize(cameraPosition - wp.xyz);
  vec3 sideW = normalize(cross(T, V) + vec3(1e-6));
  float scale = length(modelMatrix[0].xyz);
  // Prominences are broad soft sheets; loop arcades and flare loops are finer.
  float kindW = uArcC[i].y == 2.0 ? 1.28 : 0.98;
  float width = uArcB[i].w * kindW * uRadius * scale * (0.55 + 0.45 * sin(PI * aS));
  wp.xyz += sideW * aSide * width * smoothstep(0.,0.34,length(cross(T,V)));
  vUv = vec2(aS, aSide);
  vI = uArcC[i].x * (uArcC[i].y == 2.0 ? 1.0 : uGrow);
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
${VOLUME_NOISE_GLSL}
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
  // Striated, sinuous magnetic plasma curtains: hotter white-gold core, deeper H-alpha rose fringes.
  float dist = abs(s - 0.5);
  float slip = dist * 11.8 - uTime * (0.52 + 0.39 * vSeed);
  float twist = snoise(vec3(s * 5.8 + 0.09 * uTime,vSeed * 4.2 + v * 1.83,0.04 * uTime));
  float dv = v + 0.072 * twist;
  float thread = 0.5 + 0.5 * snoise(vec3(s * 4.4 - uTime * 0.075, dv * 4.2, vSeed * 13.0));
  float knots = 0.5 + 0.5 * snoise(vec3(slip, vSeed * 7.0, 0.5 + dv * 1.1));
  float filament = snoise(vec3(slip * 2.1, dv * 7.1, 13.2 * vSeed));
  float micro = smoothstep(-0.24,0.72,filament + knots - 0.41);
  float prof = (0.39 * exp(-dv * dv * 4.) + 0.78 * exp(-dv * dv * 32.)) * (0.64 + 0.78 * micro);
  float coreProf = exp(-dv * dv * 11.5);
  float drain = smoothstep(0.18, 0.88, thread * 0.72 + knots * 0.48);
  float foot = 0.85 + 1.05 * (exp(-s * 11.0) + exp(-(1.0 - s) * 11.0));
  float apexFade = 0.78 + 0.22 * sin(3.14159265 * s);
  vec3 col = mix(uColor * vec3(1.05, 0.72, 0.65), mix(uColor, vec3(1.0, 0.93, 0.80), 0.55), coreProf * (0.45 + 0.55 * knots));
  // Loops run a little hotter than prominences; flare loops are white-hot only at their feet.
  if (vKind > 0.5 && vKind < 2.5) col = mix(col, vec3(1.0, 0.92, 0.85) * 1.45, vKind > 1.5 ? 0.25 + 0.55 * (exp(-s * 8.0) + exp(-(1.0 - s) * 8.0)) : 0.28);
  float anchor = smoothstep(0.,0.026,min(s,1.-s));
  float a = prof * (0.03 + 0.97 * drain) * (0.18 + 0.82 * anchor) * foot * apexFade * vI * mix(1.0, 0.49, clamp(vDisk,0.,1.));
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
${VOLUME_NOISE_GLSL}
uniform float uFlatten;
uniform float uRadialSeed;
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
  // Gas has stretched radially since ejection. Share an angular field between
  // the nested surfaces so channels carved into one layer continue through
  // the next, with denser knots at their sunward ends.
  vec3 V = normalize(cameraPosition - vWorld);
  float facing = dot(normalize(vN), V);
  float ndv = min(abs(facing), 1.);
  vec3 dir = normalize(vObj + vec3(1e-5));
  float drift = uTime * 0.014;
  float R = length(vObj);
  float waisted = max(0.,1.-abs(dir.y));
  float ring = 1.-smoothstep(0.3,0.76,uFlatten);
  vec3 polar = dir * (2.82 + 1.5 * waisted) + uRadialSeed;
  vec3 shift = textureLod(uWeatherNoise,(polar + drift)*0.133,0.).xyz - 0.5;
  vec3 ray = polar + 0.34 * shift;
  float spoke = snoise(ray * 2.1 - drift);
  float fire = snoise(ray * 5.2 + vec3(0.,0.,drift*0.44));
  float veil = smoothstep(-0.44,0.7,spoke*0.83 + fire*0.57);
  vec3 q = vObj * 2.25 + uSeed + shift * 0.49;
  vec3 warp = textureLod(uWeatherNoise,q*0.17 + drift*0.065,0.).gba - 0.5;
  q += warp * 0.96;
  float n = 0.64*snoise(q + drift) + 0.35*snoise(q * 2.31 - 2.47 - drift*0.69);
  vec3 folded = vec3(q.x,q.y*0.57,q.z) + 0.09*dir*fire;
  float sheet = snoise(folded*1.84 - drift*0.65);
  float crest = snoise(folded*4.7 + drift);
  float fil = exp(-abs(sheet + crest*0.27)*8.3);
  float wisps = exp(-abs(crest)*8.);
  float holes = smoothstep(-0.4,0.53,n + 0.49*veil - 0.22);
  float fog = holes * (0.21 + veil) * (1.26 + 0.55*n);
  float knot = 0.;
  if (uOctaves > 2.5) {
    vec3 seeds = textureLod(uCells,(ray*3.84 + shift*0.76)*0.125,0.).rgb;
    float bud = exp(-seeds.x*seeds.x*62.);
    float lace = textureLod(uWeatherNoise,(q + crest*0.042)*2.17,0.).b - 0.5;
    fil *= 0.76 + 0.89*lace + 0.51*wisps;
    wisps += 0.81*exp(-abs(lace)*21.) * (0.68 + 0.76*fire);
    knot = (bud * (0.51 + 2.45*seeds.z) + smoothstep(0.61,0.94,crest + 0.31*fire) * 0.51) * holes;
  }
  // H-alpha / OIII fronts wrap around the polar caps. Wash out the last
  // grazing fragments to avoid an opaque outline at shell tangencies.
  float front = exp(-abs(dir.y)*3.41)*ring;
  float edge = smoothstep(0.,0.585,ndv + 0.265*n + 0.07*fire);
  float rim = edge * (uRimBase*0.59 + 1.13 * pow(max(0.,1.-ndv),1.46));
  float band = smoothstep(0.25,0.92,abs(dir.y));
  rim += ring*edge * (0.28 + 0.61*front)*(1.-band);
  rim *= (0.75 + 0.48*smoothstep(0.,0.63,veil))*smoothstep(0.,0.29,ndv);
  float ripple = sin(R*56. + dir.y*4. + sheet*2.3 - drift*8.);
  float lace = 0.72 + 0.38*wisps + 0.35*ripple;
  float dens = uDensity * (0.011 + fog*0.95)*lace +
    (fil*2.43 + wisps*0.85)*holes*uFil*(0.7 + 0.62*veil) + knot*uKnots*2.67;
  // Cleared channels cut through all shells in the same directions.
  // Dense gas collects at their boundaries and attenuates the receding
  // side, leaving separate, overlapping fronts in the additive pass.
  float channel = shift.z + 0.73*shift.x + 0.15*spoke + 0.093*fire;
  float gas = smoothstep(-0.24,0.11,channel);
  float lip = 1. - smoothstep(0.012,0.13,abs(channel - 0.024 + 0.037*sheet));
  float rear = 1. - smoothstep(-0.51,0.03,facing);
  dens *= (0.22 + 0.84*gas + 0.39*lip) * (1. - rear * (0.14 + 0.24*gas));
  float mixK = clamp(0.32 + n*0.63 + 0.33*veil - 0.32*fil + 0.24*front,0.,1.);
  vec3 col = mix(uColA,uColB,mixK);
  col += (fil*0.44 + wisps*0.23) * mix(uColA,vec3(0.79,0.88,1.),0.23) * uFil;
  col += knot*uKnots * mix(uColA,vec3(1.,0.94,0.85),0.55);
  gl_FragColor = vec4(col * dens * rim * uFade,1.);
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
${VOLUME_NOISE_GLSL}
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
  vec3 closest = ro + rd * sc;
  float w = uW0 + h * uSpread;
  float path = min(w * 1.77 / sqrt(denom), uLen) / w;
  // Resolve a narrow hot spine even when the broad sheath is viewed
  // obliquely. The cross section is perpendicular to both ray and axis.
  vec2 right = vec2(-rd.z,rd.x) * inversesqrt(denom);
  float x = dot(right,closest.xz)/w;
  float flow = uTime * uFlow;
  float zh = h * 11. - flow * 1.15;
  float turns = zh + 0.52 * sin(zh*1.52);
  float roll = dot(right,vec2(cos(turns),sin(turns)));
  vec3 bend = textureLod(uWeatherNoise,vec3(zh*0.057,1.7,flow*0.03),0.).xyz - 0.5;
  float core = x + roll * 0.067 + bend.x * 0.113;
  float spine = exp(-core * core * 118.) * min(path, 8.0);
  float offset = abs(x + 0.53*bend.y) - 0.38 + 0.28*roll;
  float strand = exp(-offset*offset*110.);
  float sheath = exp(-x*x*1.45) * min(path, 7.0);
  float along = smoothstep(0.0, 0.05 * uLen, h) * (1.0 - smoothstep(0.44 * uLen, uLen, h)) / (1.0 + h * 0.72);
  float curl = snoise(vec3(zh*0.43,x*1.48 + bend.y*2.,roll));
  float lace = snoise(vec3(zh*0.86,x*3.66 + curl,roll*3.));
  float n = (0.78 + 0.28 * curl + 0.33*bend.z);
  if (uPacketPeriod > 0.0) {
    float phase = (uTime - h * 0.62) / uPacketPeriod;
    float packet = 0.5 + 0.5 * cos(6.2831853 * phase);
    n *= 0.58 + 0.92 * packet * packet * packet;
  }
  float cont = 1.0 - smoothstep(uMaxR * 0.78, uMaxR, h);
  vec3 beamCol = uColor * uColor * sheath * (0.27 + 0.16*strand + 0.14*curl + 0.093*lace)
    + mix(uColor, vec3(0.95, 0.98, 1.0), 0.45) * spine * 1.2;
  gl_FragColor = vec4(beamCol * along * n * uAmt * cont, 1.0);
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
  float s = clamp(vUv.x,0.,1.);
  float bend = 0.24*sin(s*16. + vSeed*12. + uTime*0.92);
  float v = vUv.y + bend;
  float prof = exp(-v*v*32.) + 0.18*exp(-v*v*3.9);
  float front = s*1.4 - uTime*0.59 + vSeed;
  float pulse = exp(-abs(fract(front)-0.5)*16.);
  float shower = 0.5 + 0.5*sin(s*29. - 2.2*uTime + 17.*vSeed);
  shower *= (0.81 + 0.34*sin(s*16. + uTime*1.4 + vSeed*31.));
  float strands = exp(-abs(v + 0.46*shower + 0.14)*18.);
  float ends = smoothstep(0.,0.19,min(s,1.-s));
  float streak = (0.021 + pulse*1.63 + 0.32*shower*shower) * (prof + 0.68*strands);
  gl_FragColor = vec4(uColor * streak * ends * uAmt, 1.0);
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

/** Short, optically thin integration inside the wind's equatorial bounds.
 * The outer torus boils slowly; faster compression waves run through it.
 * Off-axis brightness follows the direction of the outflow. */
export const TORUS_FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
varying vec3 vLocal;
varying vec3 vCamLocal;
uniform vec3 uColor;
uniform float uAmt;
uniform float uTime;
uniform float uMaxR;
uniform float uSeed;
uniform int uSteps;
uniform vec3 uBounds;

void main() {
  if (uAmt < 0.001) discard;
  vec3 ray = vCamLocal - vLocal;
  vec3 rd = normalize(ray);
  vec3 span = (uBounds - sign(rd) * vLocal) / max(abs(rd),vec3(1e-6));
  float d = min(length(ray),min(min(span.x,span.z),span.y));
  // Keep spacing continuous when the adaptive count crosses an integer.
  // A partial final interval carries only its own share of the emission.
  float steps = max(5., float(uSteps) * clamp(d*0.51 + 0.32,0.,1.));
  int n = int(ceil(steps));
  float dx = max(0.,d) / steps;
  float sampleAt = 0.45 + 0.10 * hash12(gl_FragCoord.xy);
  vec3 flux = vec3(0.);
  vec3 nearColor = mix(uColor,vec3(0.77,0.92,1.0),0.46);
  vec3 farColor = mix(uColor*uColor,uColor.brg,0.14);
  for (int i = 0; i < 25; i++) {
    if (i >= n) break;
    float fraction = min(1., steps - float(i));
    vec3 p = vLocal + rd * (dx * (float(i) + fraction * sampleAt));
    float r = length(p.xz);
    if (r < 1.25 && r < uMaxR && r > 0.083 && abs(p.y) < 0.15 + 0.63*max(r - 0.37,0.)) {
      vec2 dir = p.xz/r;
      vec3 q = vec3(1.35*dir,2.1*r - 0.19*uTime) + uSeed;
      vec3 warp = textureLod(uWeatherNoise,q*0.17,0.).xyz - 0.5;
      float front = r + 0.064*warp.x + 0.029*warp.z;
      float y = p.y + 0.19*warp.y*r;
      vec3 flow = vec3(dir*2.73 + warp.xz,front*6.5 - uTime*0.65);
      vec4 cloud = textureLod(uWeatherNoise,(flow + y*vec3(2.,3.,5.7))*0.125,0.);
      vec3 micro = uSteps < 9 ? cloud.yzw :
        textureLod(uWeatherNoise,(2.35*flow + cloud.xyz*0.93 + y*6.)*0.125,0.).xyz;
      float veil = smoothstep(0.25,0.89,0.52*cloud.x + 0.76*micro.r + 0.43*warp.y);
      float shock = front - 0.421 + 0.032*(cloud.y-0.5);
      float rim = exp(-940.*shock*shock) + 0.36*exp(-182.*shock*shock);
      float outer = front - 0.79 + 0.06*cloud.w;
      float fil = front*40. - uTime*4.2 + cloud.x*2.03 + micro.g*1.12;
      // When one march step straddles a narrow compression wave the
      // point sample flickers. Keep its first harmonic and mean energy.
      float radial = dot(rd.xz,dir);
      float width = abs(radial)*dx;
      float s = sin(fil);
      float filtered = 0.14 + 0.12*(1. - 2.*s*s)*(1.-smoothstep(0.027,0.079,width));
      float wisp = mix(exp(-abs(s)*4.85),filtered,smoothstep(0.004,0.045,width)) * (0.29 + 1.57*cloud.z);
      float crease = exp(-abs(cloud.g - 0.62 + (micro.r - 0.5) * 0.47)*22.);
      float torus = exp(-outer*outer*17.7);
      float height = 0.041 + 0.085*torus;
      float lat = y/height;
      float halo = exp(-0.93*lat*lat);
      float core = exp(-y*y*335.);
      float speed = 1. + 0.82*radial;
      float dens = (0.095 + veil*(0.42 + micro.z*0.77)) * speed;
      vec3 gas = farColor * torus * (0.039 + 0.82*wisp + 0.61*crease*veil + 0.36*veil*veil) * halo;
      gas += nearColor * (rim*(0.17 + 0.79*cloud.y + 0.91*crease) + 0.63*wisp*(1.-smoothstep(0.37,0.87,r))) * core;
      float fade = (1.-smoothstep(1.,1.25,r)) * (1.-smoothstep(uMaxR*0.8,uMaxR,r));
      flux += gas * fade * dens * fraction;
    }
  }
  gl_FragColor = vec4(flux * (uAmt * dx * 7.3),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** A pair of unequal tidal wakes, stationary in the binary's rotating frame. */
export const BINARY_RING_FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
uniform vec3 uOrbit; // primary's orbital radius / separation, angular speed, initial phase
uniform vec3 uColor;
uniform vec3 uCompanion;
uniform float uAmt;
uniform float uTime;
uniform float uMaxR;
uniform float uInner;
uniform float uOuter;
centroid varying vec2 vLocal;
void main() {
  float r = length(vLocal);
  float t = clamp((r - uInner) / (uOuter - uInner), 0.0, 1.0);
  vec2 dir = vLocal / max(0.001, r);
  // The less massive star carves a larger cavity. Wind a two-lobed front
  // through a slightly eccentric ring without an angular seam at the meridian.
  float bias = 0.5 - uOrbit.x;
  float d = t + dir.x * bias * 0.33;
  float a = 0.3 + d * (4.1 + uOrbit.z) + d * d * 1.6;
  vec2 wave = mat2(cos(a), -sin(a), sin(a), cos(a)) * dir;
  float tick = uTime * uOrbit.y;
  float kink = snoise(vec3(wave * 2.3, 5.0 * d + uOrbit.z - tick * 0.15));
  float crest = wave.y + 0.09 * kink;
  float arm = exp(-abs(crest) * 5.4);
  float lane = d + 0.034 * kink - 0.022 * wave.x;
  float motion = tick * 0.41 + 8.0 * lane;
  vec2 drift = mat2(cos(motion), -sin(motion), sin(motion), cos(motion)) * dir;
  float cloud = snoise(vec3(drift * 4.0, lane * 15.0));
  float vein = lane + 0.009 * cloud;
  float strands = 1.0 - smoothstep(0.003, 0.024, fwidth(vein));
  float fine = 0.5 + 0.5 * sin(vein * 224.0 + 3.3 * cloud);
  float filaments = mix(0.62, 0.28 + 1.3 * fine * fine, strands);
  // Differential shear stretches jets of hot gas into short turbulent wakes.
  float foam = snoise(vec3(drift * 8.1,32.5 * lane - tick * 0.35) + cloud * 0.49);
  float ember = smoothstep(0.16,0.84,foam + 0.41*cloud);
  float dust = exp(-abs(lane - 0.54) * 4.6) * (0.225 + 0.21*cloud + 0.77*ember);
  float rim = exp(-abs(lane - 0.27) * 42.0) * (0.58 + 0.42 * dir.x);
  float stream = (0.29 + 1.37 * arm) * filaments * (0.53 + 0.46*cloud + 0.87*ember);
  float edge = smoothstep(0.0, 0.24, t) * (1.0 - smoothstep(0.63, 1.0, t));
  float cap = 1.0 - smoothstep(uMaxR * 0.8, uMaxR, r);
  vec3 tint = mix(uColor, uCompanion, smoothstep(0.21, 0.98, -dir.x) * 0.82);
  vec3 lit = mix(tint, vec3(1.0, 0.94, 0.87), arm * 0.53);
  gl_FragColor = vec4((tint * dust + lit * (stream + rim)) * edge * cap * uAmt, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Coriolis-curved Roche-lobe mass-transfer plasma stream connecting a binary star pair. */
export const STREAM_VERT = /* glsl */ `
attribute float aS;
attribute float aSide;
attribute float aStrand;
uniform vec3 uP0;
uniform vec3 uP1;
uniform vec3 uP2;
uniform float uWidth;
uniform float uTime;
uniform float uGrow;
centroid varying vec2 vUv;
flat varying float vStrand;
vec3 bezier(float t) {
  float u = 1.0 - t;
  return u * u * uP0 + 2.0 * u * t * uP1 + t * t * uP2;
}
void main() {
  float s = aS * uGrow;
  vec3 p = bezier(s);
  vec3 T = normalize(mix(uP1 - uP0, uP2 - uP1, s) + vec3(1e-5));
  vec3 across = normalize(cross(T, vec3(0.0, 1.0, 0.0)) + vec3(0.0, 1e-4, 0.0));
  // An elliptical bundle pinches at the saddle, then fans open before impact.
  float arch = sin(3.14159265 * aS);
  float spread = uWidth * arch * (0.94 - 0.52 * exp(-60.0 * (s - 0.32) * (s - 0.32)));
  float ripple = sin(aStrand * 24.0 + 9.0 * s - 1.3 * uTime);
  spread *= 0.68 + 0.21 * sin(aStrand * 17.32) + 0.13 * ripple;
  float twist = aStrand * 2.63 + s * 3.7 + 0.29 * sin(5.0 * s - 0.67 * uTime) + 0.18 * ripple;
  p += spread * (across * cos(twist) + cross(across, T) * sin(twist) * 0.71);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vec3 Tw = normalize(mat3(modelMatrix) * T + vec3(1e-6));
  vec3 V = normalize(cameraPosition - wp.xyz);
  vec3 sideW = normalize(cross(Tw, V) + vec3(1e-6));
  float scale = length(modelMatrix[0].xyz);
  float w = uWidth * scale * (0.45 + 0.55 * arch) * (1.0 - 0.35 * aS);
  wp.xyz += sideW * aSide * w;
  vUv = vec2(aS, aSide);
  vStrand = aStrand;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const STREAM_FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
uniform vec3 uColA;
uniform vec3 uColB;
uniform float uAmt;
uniform float uTime;
centroid varying vec2 vUv;
flat varying float vStrand;
void main() {
  if (uAmt <= 0.001) discard;
  float s = clamp(vUv.x, 0.0, 1.0);
  float v = clamp(vUv.y, -1.0, 1.0);
  float beam = v - 0.075 * sin(16.0 * s - 2.4 * uTime + vStrand * 4.0);
  float width = 0.055 + min(0.46, 0.58 * fwidth(beam));
  float core = exp(-beam * beam / (width * width)) * (0.097 / width);
  float veil = exp(-v * v * 4.5);
  float flow = s * (6.4 - 2.2 * s) - uTime * 0.69;
  float packet = snoise(vec3(flow, v * 1.4, vStrand * 8.0));
  float ends = smoothstep(0.0, 0.1, s) * smoothstep(0.0, 0.045, 1.0 - s);
  vec3 col = mix(uColA, uColB, smoothstep(0.21, 0.86, s));
  float fiber = snoise(vec3(flow * 3.29, v * 4.7 + packet * 0.38, vStrand * 4.52));
  float slip = v - 0.42*packet;
  float a = (0.018*veil + 0.36*core + 0.063*exp(-slip*slip*36.)) *
    max(0.09,0.85 + 0.85*packet + 0.41*fiber) * ends * uAmt;
  gl_FragColor = vec4(col * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
