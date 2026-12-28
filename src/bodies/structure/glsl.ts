/**
 * GLSL for megastructures. Every material shares one uniform block per view (see SharedUniforms
 * in common.ts): key light, the central star as a point light, body scale and viewport height
 * (for screen-size-aware thin geometry). Positions are in the structure frame (body units).
 */
import { NOISE_GLSL } from '../../render/shaders/noise';
import { HABITAT_FIELD, HABITAT_LAND } from './habitat';

export const COMMON = /* glsl */ `
uniform float uTime;
uniform float uReveal;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uStarPos;
uniform vec3 uStarColor;
uniform float uStarPower;
uniform float uScale;
uniform float uPxH;
float sat(float x) { return clamp(x, 0.0, 1.0); }
vec3 rotAxis(vec3 v, vec3 k, float a) {
  float c = cos(a);
  float s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}
float hash11(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
vec2 dir2(vec2 p) { float l = length(p); return l > 1e-4 ? p / l : vec2(1.0, 0.0); }
`;

/** Footprint-aware pattern helpers (fragment only: fwidth). */
const AA = /* glsl */ `
// Antialiased grid lines: ~1 within half-width w (in cells) of every integer of x; where the
// cells get finer than a pixel the lines fade to their mean coverage instead of moiré.
float aaLines(float x, float w) {
  float fw = max(fwidth(x), .00001);
  float d = abs(fract(x + 0.5) - 0.5);
  float l = 1.0 - smoothstep(w - fw * 0.75, w + fw * 0.75, d);
  return mix(l, 2.0 * w, smoothstep(0.35, 0.8, fw));
}
// 1 while a pattern of frequency f (per unit of x) is resolved, 0 once it's finer than a pixel.
float aaKeep(float fw) { return 1.0 - smoothstep(0.3, 0.65, fw); }
`;

/** Lighting helpers (fragment). n, v are world-space unit vectors. */
export const LIGHT = /* glsl */ `
${AA}
vec3 fillLight(vec3 n) {
  return vec3(0.05, 0.055, 0.09) * (0.65 + 0.35 * n.y) + vec3(0.02, 0.015, 0.012);
}
// Toy key light: wrapped diffuse, a soft broad highlight and a tight one.
vec3 keyLit(vec3 albedo, vec3 n, vec3 v, float shin, float spec) {
  float ndl = dot(n, uSunDir);
  float diff = sat(ndl * 0.8 + 0.2);
  diff = diff * diff;
  vec3 h = normalize(uSunDir + v);
  float nh = sat(dot(n, h));
  float s = (pow(nh, shin) + 0.05 * pow(nh, shin * 0.15)) * spec * sat(ndl * 4.0);
  return albedo * (uSunColor * diff + fillLight(n)) + uSunColor * s;
}
// The central star as a point light (inner faces glow).
float starIncidence(vec3 n, vec3 wp) {
  vec3 L = normalize(uStarPos - wp);
  return sat(dot(n, L));
}

// --- precision-craft materials (jewellery / horology) ---
uniform vec4 uMatF; // frame: metal, roughness, brushed, patina
uniform vec4 uMatG; // glass: kind, pattern, veining, -
// Specular anti-aliasing: where the normal turns within a pixel the lobe widens (and dims), so
// tiny glints don't sparkle at museum size.
float aaShin(vec3 n, float shin) {
  vec3 dn = fwidth(n);
  return shin / (1.0 + shin * dot(dn, dn) * 1.5);
}
// A jeweller's studio: a big soft box around the key light, a cool strip light, and dark space.
vec3 studioEnv(vec3 R, float rough) {
  float k = dot(R, uSunDir);
  float box = smoothstep(mix(0.82, 0.25, rough), 1.0, k);
  float sw = mix(0.07, 0.3, rough);
  float st = (R.y + 0.2) / sw;
  float strip = exp(-st * st);
  vec3 sky = vec3(0.05, 0.058, 0.09) * (0.6 + 0.4 * R.y);
  return uSunColor * box * 0.42 + vec3(0.55, 0.66, 0.9) * strip * mix(0.32, 0.12, rough) + sky;
}
// Frame metal or ceramic. T: brushing direction (world), used when the material is brushed.
vec3 frameLit(vec3 alb, vec3 n, vec3 v, vec3 T) {
  float metal = uMatF.x;
  float rough = uMatF.y;
  float ndl = dot(n, uSunDir);
  float diff = sat(ndl * 0.8 + 0.2);
  diff *= diff;
  float nv = sat(dot(n, v));
  vec3 h = normalize(uSunDir + v);
  float shin = aaShin(n, mix(1200.0, 40.0, rough));
  float lobe = pow(sat(dot(n, h)), shin) * (shin + 8.0) / 90.0;
  if (uMatF.z > 0.0) {
    // Brushed: the highlight stretches across the grain (Kajiya-Kay).
    float th = dot(T, h);
    float an = pow(sqrt(max(0.0, 1.0 - th * th)), shin * 0.18) * 0.9;
    lobe = mix(lobe, an, uMatF.z * 0.75);
  }
  lobe *= sat(ndl * 4.0);
  vec3 F0 = mix(vec3(0.045), alb, metal);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - nv, 5.0) * (1.0 - 0.6 * rough);
  vec3 env = studioEnv(reflect(-v, n), rough);
  // Metals keep a little diffuse so they never read as black holes in the shade (toy charm).
  vec3 dif = alb * mix(1.0, 0.32, metal) * (uSunColor * diff + fillLight(n));
  // Ceramic glaze: a clear coat over the body.
  return dif * (1.0 - F * (1.0 - metal)) + F * (uSunColor * lobe + env);
}
`;

/** Engraved pressure hull with doors, recesses, warning lights and transit tubes. */
export const ENGRAVING = /* glsl */ `
vec3 plate(vec2 uv, vec3 base, vec3 trim, vec3 lamps, float clock) {
  float mask = aaKeep(max(fwidth(uv.x), fwidth(uv.y)));
  float wide = aaKeep(length(fwidth(uv * 4.)));
  vec2 f = fract(uv);
  vec2 wall = abs(f - .5);
  vec2 grid = floor(uv);
  float tone = hash11(grid.x * 9.53 + grid.y * 3.81);
  float edge = max(aaLines(uv.x, .024), aaLines(uv.y, .061));
  float bevel = max(aaLines(uv.x - .033, .01), aaLines(uv.y + .083, .021));
  float well = max(wall.x * 1.91, wall.y * 2.31);
  float recessed = smoothstep(.69, .78, well);
  float rim = smoothstep(.59, .78, well) - smoothstep(.78, .93, well);
  float service = aaLines(uv.y + .59, .112) * (1. - smoothstep(.21,.3,wall.x));
  float wire = aaLines(uv.y * 3., .042);
  float bolts = aaLines(uv.x * 2. + .18, .044) * aaLines(uv.y + .74, .054);
  float louver = aaLines(uv.x * 14. + .47, .13) * service;
  float tube = aaLines(uv.y + .31, .08);
  float link = aaLines(uv.x * 11., .33) * tube;
  float windowLight = smoothstep(.25, .62, hash11(floor(uv.x * 11.) + 64. * grid.y));
  float convoy = aaLines(uv.x * .18 - clock, .072) * aaLines(uv.y + .32, .045);
  vec3 wallColor = base * mix(.49, 1.23, tone);
  wallColor *= (.76 + .24 * recessed - .13 * wire - .36 * service + .34 * louver);
  wallColor += trim * (.069 * rim + .38 * bolts);
  vec3 col = mix(base * .78, wallColor, mask);
  col *= 1. - .78 * edge;
  col += trim * (.276 * bevel + .028 * tube);
  col += lamps * (.88 * link * mix(.22, windowLight * windowLight, wide) + convoy * 2.) * (.32 + .78 * mask);
  return col;
}
`;

// --- Thin lines (struts, orbits, blueprints, beams) -----------------------------------------------
// One instanced quad per segment: x along (0..1), y across (-1..1). The quad faces the camera and
// never gets thinner than uMinPx pixels; below that its coverage fades instead (no shimmer).
export const LINE_VERT = /* glsl */ `
${COMMON}
attribute vec3 aA;
attribute vec3 aB;
attribute vec4 aInfo; // birth, duration, width multiplier, random
#ifdef ORBIT
attribute vec4 aAxis; // rotation axis, angular speed
#endif
uniform float uWidth;
uniform float uMinPx;
uniform float uDelay;
uniform float uMaxR;
varying float vAcross;
varying float vAlong;
varying float vCov;
varying float vGrow;
varying float vRnd;
varying vec3 vSide;
varying vec3 vToCam;
varying vec3 vWorld;
void main() {
  float g = sat((uReveal - aInfo.x - uDelay) / max(aInfo.y, 1e-4));
  if (g <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 A = aA;
  vec3 B = mix(aA, aB, g);
#ifdef ORBIT
  float ra = uTime * aAxis.w;
  A = rotAxis(A, aAxis.xyz, ra);
  B = rotAxis(B, aAxis.xyz, ra);
#endif
  vec3 wA = (modelMatrix * vec4(A, 1.0)).xyz;
  vec3 wB = (modelMatrix * vec4(B, 1.0)).xyz;
  vec3 ax = wB - wA;
  float L = length(ax);
  ax = L > 1e-7 ? ax / L : vec3(0.0, 1.0, 0.0);
  vec3 wp = mix(wA, wB, position.x);
  vec3 toC = cameraPosition - wp;
  float d = length(toC);
  toC /= d;
  vec3 side = cross(ax, toC);
  float sl = length(side);
  side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
  float px = 2.0 * d / (projectionMatrix[1][1] * uPxH);
  float wWorld = uWidth * aInfo.z * uScale;
  float w = max(wWorld, px * uMinPx);
  vCov = wWorld / w;
  wp += side * position.y * w * 0.5 + ax * (position.x * 2.0 - 1.0) * min(w * 0.5, L * 0.5);
  vAcross = position.y;
  vAlong = position.x;
  vGrow = g;
  vRnd = aInfo.w;
  vSide = side;
  vToCam = toC;
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

export const LINE_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
uniform vec3 uColor;
uniform vec3 uGlow;
uniform float uIntensity;
uniform float uFade;
varying float vAcross;
varying float vAlong;
varying float vCov;
varying float vGrow;
varying float vRnd;
varying vec3 vSide;
varying vec3 vToCam;
varying vec3 vWorld;
void main() {
  float x = vAcross;
  float e = max(fwidth(x), 1e-4);
  float cover = sat((1.0 - abs(x)) / (e * 1.5)) * vCov * uFade;
#ifdef LIT
  vec3 n = normalize(vSide * x + vToCam * sqrt(max(0.0, 1.0 - x * x)));
  vec3 col = frameLit(uColor, n, vToCam, normalize(cross(vSide, vToCam)));
  col += uColor * uStarColor * uStarPower * starIncidence(n, vWorld) * 0.9;
  // The growing tip glows like a weld.
  float tip = step(vGrow, 0.999) * smoothstep(0.7, 1.0, vAlong);
  col += uGlow * tip * 4.0;
  gl_FragColor = vec4(col, cover);
#else
  float prof = exp(-x * x * 3.0);
  float a = prof * cover;
#ifdef DASH
  a *= 0.35 + 0.65 * step(0.5, fract(vAlong * 6.0 + vRnd * 7.0 - uTime * 0.4));
#endif
  float tip = step(vGrow, 0.999) * smoothstep(0.8, 1.0, vAlong);
  gl_FragColor = vec4(uColor * uIntensity * a * (1.0 + 3.0 * tip), 1.0);
#endif
}
`;

// --- Glow sprites (node lights, beacons, drone lamps) ---------------------------------------------
export const SPRITE_VERT = /* glsl */ `
${COMMON}
attribute vec3 aPos;
attribute vec4 aInfo; // birth, size, random, brightness
uniform float uMinPx;
uniform float uDelay;
uniform float uDur;
varying vec2 vP;
varying float vI;
void main() {
  float g = sat((uReveal - aInfo.x - uDelay) / uDur);
  if (g <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
  float d = length(mv.xyz);
  float px = 2.0 * d / (projectionMatrix[1][1] * uPxH);
  float wSize = aInfo.y * uScale;
  float size = max(wSize, px * uMinPx);
  float k = wSize / size;
  float tw = 0.78 + 0.22 * sin(uTime * (0.7 + aInfo.z * 1.9) + aInfo.z * 40.0);
  // Ignition pop, then a steady twinkle.
  float q = (g - 0.35) * 5.0;
  vI = aInfo.w * k * k * tw * (1.0 + 2.5 * exp(-q * q));
  vP = position.xy;
  mv.xyz += normalize(-mv.xyz) * size * 0.8;
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
}
`;

export const SPRITE_FRAG = /* glsl */ `
uniform vec3 uColor;
varying vec2 vP;
varying float vI;
void main() {
  float r2 = dot(vP, vP);
  if (r2 > 1.0) discard;
  float g = exp(-r2 * 7.0) + 0.6 * exp(-r2 * 40.0);
  gl_FragColor = vec4(uColor * g * vI, 1.0);
}
`;

// --- Geodesic panels (lattice / shell) ---------------------------------------------------------------
// aCell: cell centre (unit) + birth; aPanel: part, random, local u, local v.
// Parts: 0 frame rim, 1 collector glass, 2 inner face, 3 side wall.
export const PANEL_VERT = /* glsl */ `
${COMMON}
attribute vec4 aCell;
attribute vec4 aPanel;
attribute float aBorder;
uniform float uRadius;
uniform float uDur;
varying vec3 vWorld;
varying vec3 vN;
varying vec4 vPanel;
varying float vBorder;
varying float vFlash;
varying float vSeed;
varying vec3 vT1;
varying vec3 vT2;
void main() {
  float p = sat((uReveal - aCell.w) / uDur);
  vec3 c = aCell.xyz;
  vec3 ct1 = normalize(cross(c, abs(c.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vT1 = normalize(mat3(modelMatrix) * ct1);
  vT2 = normalize(mat3(modelMatrix) * cross(c, ct1));
  vec3 pos = position;
  vec3 nrm = normal;
  if (p < 1.0) {
    float q = 1.0 - p;
    float qq = q * q;
    vec3 t1 = normalize(cross(c, abs(c.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 local = pos - c * uRadius;
    float sgn = aPanel.y > 0.5 ? 1.0 : -1.0;
    float tumble = qq * 2.4 * sgn;
    float spin = qq * 2.0 * sgn;
    local = rotAxis(rotAxis(local, t1, tumble), c, spin) * mix(1.0, 0.6, q);
    nrm = rotAxis(rotAxis(nrm, t1, tumble), c, spin);
    vec3 drift = rotAxis(t1, c, aPanel.y * 6.283) * qq * 0.35;
    pos = c * uRadius * (1.0 + qq * 0.85) + drift + local;
    if (p <= 0.0) pos = c * uRadius * 3.0;
  }
  float fq = (uReveal - aCell.w - uDur) / 0.012;
  vFlash = exp(-fq * fq);
  vPanel = aPanel;
  vBorder = aBorder;
  vSeed = hash11(dot(c, vec3(17.0, 59.0, 113.0)));
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * nrm);
  gl_Position = projectionMatrix * viewMatrix * wp;
  if (p <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const PANEL_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${ENGRAVING}
uniform vec3 uFrame;
uniform vec3 uPanel;
uniform vec3 uSheen;
uniform vec3 uInner;
uniform vec3 uGlow;
uniform float uLights;
varying vec3 vWorld;
varying vec3 vN;
varying vec4 vPanel;
varying float vBorder;
varying float vFlash;
varying float vSeed;
varying vec3 vT1;
varying vec3 vT2;
void main() {
  vec3 n = normalize(vN);
  float fsgn = gl_FrontFacing ? 1.0 : -1.0;
  n *= fsgn;
  vec3 v = normalize(cameraPosition - vWorld);
  int part = int(vPanel.x + 0.5);
  vec2 uv = vPanel.zw;
  vec3 T1 = normalize(vT1) * fsgn;
  vec3 T2 = normalize(vT2);
  vec3 col;
  float ndl = dot(n, uSunDir);
  float r = length(uv);
  float ang = atan(uv.y, uv.x);
  float fpx = max(length(fwidth(uv)), 1e-5); // uv units per pixel
  if (part == 1) {
    // Collector glass: each palette is its own craft (enamel, plique-à-jour, mirror, gem).
    float kind = uMatG.x;
    float pat = uMatG.y;
    vec2 slope = vec2(0.0);
    float thick = 0.5;
    vec2 dir = uv / max(r, 1e-4);
    if (pat > 1.5 && pat < 2.5) {
      // Guilloché: engine-turned waves under the enamel.
      float f = 80.0;
      float ph = r * f + 0.9 * sin(ang * 12.0 + r * 5.0);
      float keep = aaKeep(fpx * f * 0.6);
      thick = 0.5 + 0.35 * sin(ph) * keep;
      slope = dir * cos(ph) * 0.22 * keep;
    } else if (pat > 2.5) {
      // Sunburst: rays from the centre, like a watch dial.
      float f = 40.0;
      float keep = aaKeep(fpx * f / max(r, 0.04) * 0.5) * smoothstep(0.02, 0.08, r);
      float ph = ang * f;
      thick = 0.5 + 0.5 * sin(ph) * keep;
      slope = vec2(-dir.y, dir.x) * cos(ph) * 0.22 * keep;
    }
    if (kind > 2.5) {
      // Faceted gem: a flat table and two rings of crown facets, constant per facet.
      float sec = floor(ang / 1.0471976 + 0.5) * 1.0471976 + (r > 0.42 ? 0.5236 : 0.0);
      vec2 fd = vec2(cos(sec), sin(sec));
      slope = fd * (step(0.2, r) * 0.32 + step(0.42, r) * 0.3);
      thick = 0.55 - 0.3 * step(0.2, r);
    }
    vec3 np = normalize(n - (T1 * slope.x + T2 * slope.y) * fsgn);
    float nv = sat(dot(np, v));
    vec3 R = reflect(-v, np);
    float mirror = step(1.5, kind) * step(kind, 2.5);
    float rough = mix(0.1, 0.0, mirror);
    float F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
    F = mix(F, 0.12 + 0.88 * pow(1.0 - nv, 4.0), mirror);
    float shin = aaShin(np, mix(500.0, 2400.0, mirror));
    vec3 h = normalize(uSunDir + v);
    float glint = pow(sat(dot(np, h)), shin) * (shin + 8.0) / 93.0 * sat(ndl * 4.0);
    glint /= 1.0 + glint * .18;
    vec3 body = uPanel * (0.8 + 0.3 * vSeed);
    if (uMatG.z > 0.0) {
      // Jade: soft clouded veins.
      float vein = sin(uv.x * 5.0 + 1.6 * sin(uv.y * 6.0 + vSeed * 20.0) + vSeed * 9.0);
      body *= 0.85 + 0.35 * smoothstep(0.2, 1.0, vein) * uMatG.z;
    }
    float d = sat(ndl * 0.8 + 0.2);
    vec3 dif = body * (uSunColor * d * d * mix(0.6, 0.12, mirror) + fillLight(np));
    col = dif * (1.0 - F) + F * (studioEnv(R, rough) + uSunColor * glint);
    if (kind > 0.5 && kind < 1.5) {
      // Plique-à-jour: the star shines through the coloured glass from inside.
      float trans = sat(dot(-n, normalize(uStarPos - vWorld)));
      vec3 tint = pow(body / max(max(body.r, max(body.g, body.b)), 1e-3), vec3(1.2 + 1.4 * thick));
      col += tint * max(body.r, max(body.g, body.b)) * 2.2 * uStarColor * uStarPower * trans * (0.45 + 0.55 * nv) * (1.0 - F);
    }
    if (kind > 2.5) {
      // Gem fire: each facet catches the key light with its own colour.
      vec3 fire = 0.5 + 0.5 * cos(6.283 * (dot(np, h) * 3.0 + vec3(0.0, 0.33, 0.67)));
      col += mix(uSheen, fire, 0.4) * pow(sat(dot(np, h)), aaShin(np, 60.0)) * 0.5 * sat(ndl * 3.0);
      col += uPanel * uStarColor * uStarPower * 0.35 * thick;
    }
    if (pat > 0.5 && pat < 1.5) {
      // Lapis: sparse golden pyrite flecks; at museum size they melt into a faint warm cast.
      vec2 fc = uv * 26.0 + vSeed * 17.0;
      vec2 fi = floor(fc);
      float fh = hash11(fi.x * 31.0 + fi.y * 7.0 + vSeed * 3.1);
      float dot1 = (1.0 - smoothstep(0.05, 0.22, length(fract(fc) - 0.5))) * step(0.82, fh);
      float keep = aaKeep(fpx * 26.0 * 0.5);
      vec3 gold = vec3(1.0, 0.76, 0.36);
      float sparkle = 0.25 + 1.6 * pow(sat(dot(np, h)), 40.0);
      col = mix(col, gold * (0.25 * d + 0.08 + sparkle * 0.6), dot1 * keep);
      col += gold * 0.03 * (1.0 - keep);
    }
    // Recessed enamel and a double inlaid perimeter. A few cells carry
    // apertures with a stepped iris and fine radial teeth.
    float border = vBorder;
    float keep = aaKeep(fwidth(border) * 2.0);
    float gutter = smoothstep(0.65, 1.0, border);
    float inlay = aaLines((border - 0.84) * 1.06, 0.018);
    float radial = aaLines(ang * 5.72958, 0.08);
    col *= 1.15 - 0.86 * gutter;
    col += uSheen * (F * 0.35 + 0.08 * (1.0 - gutter));
    col += uFrame * keep * (inlay * 0.5 + radial * smoothstep(0.85, 0.97, border) * 0.28);
    // A mesh of cells sits under each curved glass cap. View-angle
    // parallax moves the buried etchings independently from the lead frame.
    vec2 offset = vec2(dot(v,T1), dot(v,T2)) * (.024 / (.42 + nv));
    vec2 lens = (uv - offset) * 5.8;
    float panes = max(aaLines(lens.x, .019), aaLines(lens.y * 1.85, .027));
    float bank = hash11(floor(lens.x) * 5.3 + floor(lens.y * 1.85) * 43.1 + vSeed * 19.);
    float strong = aaKeep(fpx * 7.);
    vec3 dispersion = .5 + .5 * cos(6.283 * (vec3(.02,.42,.8) + nv * 1.8 + .13 * bank));
    float copper = max(aaLines(lens.x * .5 + .041, .009), aaLines(lens.y * .4625, .01));
    float ribs = aaLines(ang * 1.90986 + .07 * sin(24. * r), .018);
    float print = (1. - gutter) * (.48 + .42 * vPanel.y) * strong;
    col *= 1. + ((bank - .5)*.49 - .82 * panes) * print;
    col += print * (.115 * dispersion * (.25 + bank) + .44 * copper * uFrame + .114 * uGlow * ribs);
    float counter = aaLines(r * 3.7 + .17*uTime + vSeed, .047) * radial;
    col += uGlow * print * counter * uLights * .56;
    float dial = smoothstep(0.68, 0.74, vPanel.y) * keep;
    float iris = 1.0 - smoothstep(0.34, 0.38, r);
    float gear = aaLines(r * 6.0 + 0.16, 0.065);
    vec3 socket = uPanel * 0.14 + uFrame * (gear * 0.46 + 0.12 * radial);
    socket += uGlow * (1.0 - smoothstep(0.04, 0.11, r)) * uLights;
    col = mix(col, socket, dial * iris);
    // Habitat lights on the night side (faded out once the light grid is finer than a pixel).
    float dark = sat(-ndl * 2.0 + 0.2);
    vec2 lg = uv * 7.0 + 9.0;
    float on = step(0.9, hash11(floor(lg.x) * 13.0 + floor(lg.y) * 7.0 + vSeed * 91.0));
    float dotm = (1.0 - smoothstep(0.12, 0.32, length(fract(lg) - 0.5))) * aaKeep(fpx * 7.0 * 0.5);
    col += uGlow * on * dotm * dark * uLights * 2.2 * (0.75 + 0.25 * sin(uTime * 0.9 + vSeed * 30.0));
  } else if (part == 2) {
    // Inner face: a sunburst-finished dial lit by the star, with ribs.
    float ribs = 0.86 + 0.14 * smoothstep(0.2, 0.8, abs(sin(ang * 3.0)));
    float inc = starIncidence(n, vWorld);
    float centre = 1.0 - 0.55 * smoothstep(0.2, 1.0, r);
    float face = 0.45 + 0.55 * sat(dot(n, v));
    vec3 warm = mix(uInner, vec3(dot(uInner, vec3(0.33))), 0.25);
    col = warm * uStarColor * uStarPower * (0.25 + 0.6 * inc) * ribs * centre * face;
    // Radial brushing catches the star in a streak across the face.
    vec3 Tr = normalize(T1 * dir2(uv).x + T2 * dir2(uv).y);
    vec3 Ls = normalize(uStarPos - vWorld);
    vec3 hs = normalize(Ls + v);
    float th = dot(Tr, hs);
    col += uInner * uStarColor * uStarPower * pow(sqrt(max(0.0, 1.0 - th * th)), 60.0) * 0.36 * inc;
    float tracks = aaLines(r * 5. + .06, .07);
    float sunburst = aaLines(ang * 2.86479, .059);
    float blades = aaLines(ang*1.90986 + r * .48, .034);
    float bank = smoothstep(.04,.15,r) * (1.-smoothstep(.47,.63,r));
    float grooves = aaLines(r * 19., .086) * aaKeep(fpx * 14.);
    float hub = 1. - smoothstep(.08,.123,r);
    float mask = sat(.81 * bank + .13 * blades);
    vec3 cell = mix(uPanel, vec3(.05,.083,.134), .52) * (.65 + .62 * dot(n,v));
    cell *= (1. - .62 * grooves) * (.61 + .31 * cos(ang * 12. + 4. * r));
    cell += uStarColor * (blades * .268 + .046 + .16 * sunburst * inc) * uStarPower;
    col = mix(col * .78, cell, mask);
    col *= .92 - .27 * tracks - .24 * sunburst;
    col += uGlow * (hub * .87 + tracks * .53 * (sunburst + .16) + .066 * blades) * uLights;
  } else if (part > 3) {
    vec3 tc = normalize(T1 * -uv.y + T2 * uv.x + 1.e-5);
    float ribs = aaLines(ang * 1.90986, .074);
    col = frameLit(uFrame * .7, n, v, tc);
    col *= .8 - .45 * ribs;
    col += uStarColor * uFrame * starIncidence(n, vWorld) * uStarPower * .42;
    if (part == 5) col += uGlow * uLights * (.83 - .67 * ribs);
  } else {
    // Frame rim and walls: the palette's metal or ceramic; brushing runs around each cell.
    vec3 Tc = normalize(T1 * -uv.y + T2 * uv.x + 1e-5);
    vec3 alb = uFrame * (part == 3 ? 0.7 : 1.0);
    if (uMatF.w > 0.0) {
      // Verdigris settles on the inner bevels and the walls.
      float rec = part == 3 ? 1.0 : 1.0 - smoothstep(0.5, 0.62, r);
      alb = mix(alb, vec3(0.16, 0.42, 0.36), rec * 0.75 * uMatF.w);
    }
    float keep = aaKeep(fwidth(vBorder) * 0.68);
    float bevel = smoothstep(0.58, 0.99, vBorder) - (1.0 - smoothstep(0.0, 0.32, vBorder));
    float groove = 1.0 - smoothstep(0.035, 0.14, abs(vBorder - 0.66));
    vec3 radial = normalize(T1 * uv.x + T2 * uv.y + 1e-5);
    vec3 face = normalize(n + (part == 0 ? 0.72 * keep * bevel : 0.0) * radial);
    col = frameLit(alb, face, v, Tc);
    if (part == 0) {
      col *= mix(.82, max(.05, .42 + .7 * smoothstep(.05, .39, vBorder) - .85 * groove), keep);
      float clasp = aaLines(ang * 1.90986 + .5, .085);
      float trace = aaLines(vBorder * 2. + .31, .064) * clasp;
      col *= 1. - .45 * clasp;
      col += uGlow * trace * uLights * keep * .86;
    }
    col += alb * uStarColor * uStarPower * starIncidence(n, vWorld) * 0.78;
  }
  col += uGlow * vFlash * 2.2;
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- Swarm collectors ----------------------------------------------------------------------------------
// Model: a hexagonal mirror in its local xy plane, +z = away from the star. Parts: 0 back, 1 mirror, 2 frame.
export const COLLECTOR_VERT = /* glsl */ `
${COMMON}
attribute float aPart;
attribute vec3 aU;
attribute vec3 aV;
attribute vec4 aOrb; // phase, speed, birth, random
attribute vec4 aRack; // slot half-pitch, span, hub, tracking tilt
uniform float uDur;
varying vec3 vWorld;
varying vec3 vN;
varying float vPart;
varying vec3 vPlate;
varying float vFlash;
varying float vRnd;
varying float vPx;
void main() {
  float p = sat((uReveal - aOrb.z) / uDur);
  if (p <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float a = aOrb.x + uTime * aOrb.y;
  vec3 c = cos(a) * aU + sin(a) * aV;
  vec3 nr = normalize(c);
  vec3 along = normalize(-sin(a) * aU + cos(a) * aV);
  // Adjacent louvers track together. Keep the varying cant small enough
  // for the concentric equatorial banks to clear one another.
  float tilt = aRack.w * 0.19 + (aOrb.w - 0.5) * 0.04;
  nr = rotAxis(nr, along, tilt);
  vec3 t2 = cross(nr, along);
  float grow = smoothstep(0.0, 0.32, p);
  float d = distance(cameraPosition, (modelMatrix * vec4(c, 1.0)).xyz);
  vPx = aRack.x * uScale * projectionMatrix[1][1] * uPxH / max(d, 1e-5);
  vPlate = vec3(position.xy, aRack.z);
  vec3 lp = position * vec3(aRack.x * 0.98, aRack.y, 0.014 + 0.008 * aRack.z) * grow;
  vec3 pos = c + along * lp.x + t2 * lp.y + nr * lp.z;
  vec3 nl = along * (normal.x * aRack.y) + t2 * (normal.y * aRack.x) + nr * normal.z;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * nl);
  vPart = aPart;
  vRnd = aOrb.w;
  float fq = (p - 0.3) * 4.0;
  vFlash = exp(-fq * fq);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const COLLECTOR_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
uniform vec3 uFrame;
uniform vec3 uPanel;
uniform vec3 uSheen;
uniform vec3 uInner;
uniform vec3 uGlow;
varying vec3 vWorld;
varying vec3 vN;
varying float vPart;
varying vec3 vPlate;
varying float vFlash;
varying float vRnd;
varying float vPx;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vWorld);
  int part = int(vPart + 0.5);
  vec3 col;
  vec2 uv = abs(vPlate.xy);
  float big = smoothstep(1.0, 5.0, vPx);
  float ribs = aaLines(vPlate.y * 5.0, 0.064);
  float rim = smoothstep(0.78, 0.91, uv.y);
  float bus = 1.0 - smoothstep(0.11, 0.20, uv.y);
  float seam = smoothstep(0.78, 0.95, uv.x) * big;
  vec3 metal = frameLit(uFrame, n, v, normalize(cross(n, v) + 1e-4));
  metal += uFrame * 0.12 + uStarColor * 0.23 * starIncidence(n, vWorld);
  float hub = vPlate.z;
  float inset = smoothstep(0.38, 0.5, uv.x) * (1.0 - smoothstep(0.62, 0.76, uv.x));
  metal *= mix(0.83, 1.02 - 0.72 * inset - 0.37 * seam, big);
  if (part < 2) {
    vec3 enamel = keyLit(uPanel * (0.55 + 0.21 * vRnd), n, v, mix(24.0, 145.0, big), 0.42);
    enamel += uSheen * (0.12 + 0.38 * pow(1.0 - sat(dot(n, v)), 3.0));
    if (part == 1) enamel = mix(enamel, uInner * uStarColor * uStarPower, 0.43);
    float well = smoothstep(0.14, 0.42, uv.y) * (1.0 - smoothstep(0.64, 0.91, uv.y));
    enamel *= (0.36 + 0.82 * well) * (1.0 - 0.52 * uv.x * big);
    enamel += uSheen * well * big * pow(max(0.,1.0 - uv.x), 4.0) * 0.26;
    float cells = max(aaLines(vPlate.x * 12., .062), aaLines(vPlate.y * 18., .048));
    enamel *= 1. - .55 * cells * big;
    enamel += uGlow * aaLines(vPlate.y * 2. + uTime * .27 + vRnd, .038) * well * .174 * big;
    float frame = max(max(rim, bus), max(seam, hub));
    col = mix(enamel * (1.0 - 0.36 * ribs), metal, frame);
    col += uGlow * (rim * 0.28 + hub * bus * 0.85);
  } else {
    col = metal;
    if (part == 3) {
      float fillet = 1.0 - smoothstep(0.025, 0.072, uv.y);
      col = mix(metal, 0.09 * metal + uGlow * (0.08 + hub * 1.3), fillet * big);
    }
  }
  col += uGlow * vFlash * 3.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- Light shafts leaking out of open cells -----------------------------------------------------------
export const SHAFT_VERT = /* glsl */ `
${COMMON}
attribute float aT;
uniform float uLen;
varying float vT;
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vec3 dir = normalize(position);
  vec3 pos = dir * (length(position) + aT * uLen);
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vT = aT;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const SHAFT_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uColor;
uniform float uAmt;
varying float vT;
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vec3 v = normalize(cameraPosition - vWorld);
  float edge = pow(sat(abs(dot(normalize(vN), v))), 1.75);
  float along = pow(sat(1.0 - vT), 2.0);
  float flick = 0.88 + 0.12 * sin(uTime * 1.3 + vT * 6.0);
  gl_FragColor = vec4(uColor * uStarColor * uAmt * edge * along * flick * 0.46, 1.0);
}
`;

// --- Low-poly kit parts (docks, drones, emitters, mirrors, shadow squares) -----------------------------
// Builder geometry (aPart, aAO). Parts: 0 frame metal, 1 panel, 2 glow, 3 dark metal, 4 white hull,
// 5 warm window, 6 mirror (reflects the star), 7 inner glow (star-lit).
export const KIT_VERT = /* glsl */ `
${COMMON}
attribute float aPart;
attribute float aAO;
#ifdef PYLON
uniform float uBuild;
#endif
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vN;
varying float vPart;
varying float vAO;
void main() {
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
  vLocal = position;
#ifdef PYLON
  lp.y *= uBuild;
#endif
#ifdef USE_INSTANCING
  lp = instanceMatrix * lp;
  mat3 im = mat3(instanceMatrix);
  vec3 scale2 = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  ln = im * (ln / max(scale2, vec3(1.e-9)));
#endif
  vec4 wp = modelMatrix * lp;
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * ln);
  vPart = aPart;
  vAO = aAO;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const KIT_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${ENGRAVING}
varying vec3 vLocal;
uniform vec3 uFrame;
uniform vec3 uPanel;
uniform vec3 uGlow;
uniform vec3 uInner;
uniform float uGlowAmt;
uniform float uFade;
varying vec3 vWorld;
varying vec3 vN;
varying float vPart;
varying float vAO;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWorld);
  int part = int(vPart + 0.5);
  vec3 col;
  float starInc = starIncidence(n, vWorld);
  if (part == 2) col = uGlow * 2.6 * uGlowAmt;
  else if (part == 5) col = vec3(1.0, 0.72, 0.42) * 1.9 * uGlowAmt;
  else if (part == 6) {
    float fres = pow(1.0 - sat(dot(n, v)), 2.0);
    col = uStarColor * uStarPower * (0.12 + 0.55 * starInc) * mix(vec3(1.0), uInner, 0.75) + uFrame * fres * 0.25;
  } else if (part == 7) col = uInner * uStarColor * uStarPower * (0.35 + 1.35 * starInc);
  else {
    vec3 alb = part == 1 ? uPanel : part == 3 ? mix(vec3(0.06, 0.065, 0.085), uFrame, 0.24) : part == 4 ? vec3(0.84, 0.82, 0.78) : uFrame;
    float shin = part == 1 ? 180.0 : 55.0;
    if (part == 0) col = frameLit(alb * vAO, n, v, normalize(cross(n, vec3(0.0, 1.0, 0.0)) + 1e-4));
    else col = keyLit(alb * vAO, n, v, aaShin(n, shin), part == 1 ? 2.4 : part == 3 ? 0.55 : 0.75);
    float rim = pow(1.0 - sat(dot(n, v)), 3.2);
    col += alb * uStarColor * uStarPower * (starInc * 0.58 + rim * 0.24);
    vec2 uv = vLocal.xy + vLocal.z * vec2(.18, .65);
    if (part == 1) {
      // Individual photovoltaic banks under the cover glass. Dual bus bars
      // pick up the star along the moving shadow squares and dock wings.
      vec2 cell = uv * vec2(12., 21.);
      float lines = max(aaLines(cell.x, .042), aaLines(cell.y, .065));
      float collector = aaLines(cell.x / 4., .024);
      float a = aaKeep(length(fwidth(cell)));
      float facet = hash11(floor(cell.x)*79. + floor(cell.y));
      vec3 interference = .5 + .5 * cos(6.28 * (dot(n,v) + vec3(.16, .54, .85) + .048 * facet * a));
#ifdef PYLON
      interference = mix(uFrame, vec3(.17, .23, .32), .63);
#endif
      col *= (1. - .9 * lines) * (.62 + .39 * a * facet);
      col += (.26 + .74 * a) * (collector * uFrame * .68 + interference * (.095 + .095 * rim));
      col += uGlow * uGlowAmt * .33 * collector * aaLines(cell.y * .3 + uTime * .57, .091);
    } else if (part != 3) {
      col = plate(uv * 7., col, uFrame, uGlow * uGlowAmt * .55, uTime * .25);
    }
  }
  gl_FragColor = vec4(col * uFade, 1.0);
}
`;

// --- Beams and plumes (camera-facing, additive) --------------------------------------------------------
// One quad from the base (y = 0) to the tip (y = 1) of a unit beam along +Y in the mesh frame.
export const BEAM_VERT = /* glsl */ `
${COMMON}
uniform float uLen;
uniform float uW0;
uniform float uW1;
varying float vAcross;
varying float vAlong;
varying float vW;
void main() {
  vec3 wA = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 wB = (modelMatrix * vec4(0.0, uLen, 0.0, 1.0)).xyz;
  vec3 ax = normalize(wB - wA);
  vec3 wp = mix(wA, wB, position.x);
  vec3 toC = normalize(cameraPosition - wp);
  vec3 side = cross(ax, toC);
  float sl = length(side);
  side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
  float w = mix(uW0, uW1, position.x) * uScale;
  // Looking down the beam: widen a little so it reads as a disc of light.
  float ls = sat(1.0 - sl);
  w *= 1.0 + 1.5 * ls * ls * ls * ls;
  wp += side * position.y * w;
  vAcross = position.y;
  vAlong = position.x;
  vW = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

export const BEAM_FRAG = /* glsl */ `
${COMMON}
${NOISE_GLSL}
uniform vec3 uColor;
uniform float uAmt;
uniform float uFlow;
uniform float uTurb;
uniform float uCut;
varying float vAcross;
varying float vAlong;
void main() {
  float x = vAcross;
  float core = exp(-x * x * 26.0);
  float halo = exp(-x * x * 3.5);
  float s = vAlong;
  float pulses = 0.75 + 0.25 * sin(s * 40.0 - uTime * uFlow * 6.0);
  float turb = 1.0;
  if (uTurb > 0.0) {
    float nz = snoise(vec3(x * 2.0, s * 6.0 - uTime * uFlow, 0.5));
    float shock = .52 + .38 * cos(53. * s + 4. * nz - uTime * uFlow * 3.);
    float edge = abs(x) - .24 * shock - .14;
    halo += uTurb * (1. + nz) * exp(-edge * edge * 230.) * 1.31;
    core *= 1. + uTurb * (.57 * nz + .48 * shock);
    turb = 1.0 + uTurb * nz;
    halo *= 0.8 + 0.4 * sat(nz + 0.5);
  }
  float fade = smoothstep(0.0, 0.03, s) * (1.0 - smoothstep(0.55, 1.0, s)) * (1.0 - smoothstep(uCut * 0.85, uCut, s));
  vec3 col = uColor * (core * 2.0 * pulses + halo * 0.45 * turb) + vec3(1.0) * core * 0.6 * pulses;
  gl_FragColor = vec4(col * uAmt * fade, 1.0);
}
`;

// --- Solar sails (thin iridescent membranes) -----------------------------------------------------------
export const SAIL_VERT = /* glsl */ `
${COMMON}
attribute vec2 aUv;
attribute float aBirth;
uniform float uDur;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
varying float vP;
void main() {
  float p = sat((uReveal - aBirth) / uDur);
  vec3 pos = position;
  // Unfurl from the hub, then billow gently.
  float k = smoothstep(0.0, 1.0, p);
  pos.xy *= k;
  float bil = sin(3.14159 * aUv.x) * sin(3.14159 * aUv.y);
  pos.z += bil * (0.018 + 0.006 * sin(uTime * 0.8 + aBirth * 50.0 + aUv.x * 3.0)) * k;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = aUv;
  vP = p;
  gl_Position = projectionMatrix * viewMatrix * wp;
  if (p <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const SAIL_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
uniform vec3 uFrame;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
varying float vP;
void main() {
  // Facet normals of the billowed membrane, so a glint ripples across it instead of flashing whole.
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(n, normalize(vN)) < 0.0) n = -n;
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWorld);
  float nv = sat(dot(n, v));
  // Thin-film interference: hue shifts with the viewing angle across the membrane.
  float ph = nv * 5.0 + vUv.x * 1.3 + vUv.y * 0.9;
  vec3 film = 0.5 + 0.5 * cos(6.283 * (ph + vec3(0.0, 0.33, 0.67)));
  float warp = aaLines((vUv.x + vUv.y) * 13., .074);
  float weft = aaLines((vUv.x - vUv.y) * 13., .057);
  vec3 base = mix(vec3(0.75, 0.78, 0.85), film, 0.49) * (1. - .22 * (warp + weft));
  vec3 col = keyLit(base * 0.55, n, v, 90.0, 0.7);
  col += mix(vec3(1.0), film, 0.45) * uStarColor * uStarPower * (0.3 + 0.45 * starIncidence(n, vWorld));
  float seams = max(aaLines(vUv.x * 4.0, 0.035), aaLines(vUv.y * 4.0, 0.035));
  col = mix(col, keyLit(uFrame, n, v, 40.0, 0.8), seams * 0.6);
  float edge = smoothstep(0.0, 0.035, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  col = mix(keyLit(uFrame, n, v, 40.0, 0.8) + uFrame * 0.25, col, edge);
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- Construction drones --------------------------------------------------------------------------
// Each drone circles a work point C = cos(a)·U + sin(a)·V (a = a0 + t·speed; V = 0 for a fixed
// point); the line variant draws its flickering welding beam to C.
const DRONE_PATH = /* glsl */ `
attribute vec3 aU;
attribute vec3 aV;
attribute vec4 aD; // a0, speed, loop radius, random
uniform float uAmt;
vec3 droneCenter() {
  float a = aD.x + uTime * aD.y;
  return cos(a) * aU + sin(a) * aV;
}
vec3 droneAt(vec3 C) {
  vec3 n = normalize(C);
  vec3 t1 = normalize(cross(n, abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(n, t1);
  float th = uTime * (0.9 + aD.w * 1.4) + aD.w * 40.0;
  float r = aD.z * (0.75 + 0.35 * sin(uTime * 0.6 + aD.w * 13.0));
  return C + (cos(th) * t1 + sin(th) * t2) * r + n * (0.03 + 0.02 * sin(uTime * 1.1 + aD.w * 7.0));
}
float beamOn() {
  return step(0.45, fract(uTime * (0.35 + 0.3 * aD.w) + aD.w * 3.7));
}
`;

export const DRONE_SPRITE_VERT = /* glsl */ `
${COMMON}
${DRONE_PATH}
uniform float uMinPx;
uniform float uSize;
uniform float uSpark;
varying vec2 vP;
varying float vI;
void main() {
  if (uAmt <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 C = droneCenter();
  // uSpark: 0 = the drone lamp, 1 = welding sparks at the work point.
  vec3 P = uSpark > 0.5 ? C + normalize(C) * 0.004 : droneAt(C);
  vec4 mv = modelViewMatrix * vec4(P, 1.0);
  float d = length(mv.xyz);
  float px = 2.0 * d / (projectionMatrix[1][1] * uPxH);
  float wSize = uSize * uScale;
  float size = max(wSize, px * uMinPx);
  float k = wSize / size;
  float flick = uSpark > 0.5 ? beamOn() * (0.5 + 0.5 * fract(sin(floor(uTime * 24.0) + aD.w * 91.0) * 437.5)) : 1.0;
  vI = uAmt * k * k * flick;
  vP = position.xy;
  mv.xyz += normalize(-mv.xyz) * size;
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
}
`;

export const DRONE_LINE_VERT = /* glsl */ `
${COMMON}
${DRONE_PATH}
uniform float uWidth;
uniform float uMinPx;
varying float vAcross;
varying float vAlong;
varying float vCov;
varying float vGrow;
varying float vRnd;
varying vec3 vSide;
varying vec3 vToCam;
varying vec3 vWorld;
void main() {
  float on = beamOn() * step(0.001, uAmt);
  if (on <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 C = droneCenter();
  vec3 wA = (modelMatrix * vec4(droneAt(C), 1.0)).xyz;
  vec3 wB = (modelMatrix * vec4(C, 1.0)).xyz;
  vec3 ax = wB - wA;
  float L = max(length(ax), 1e-6);
  ax /= L;
  vec3 wp = mix(wA, wB, position.x);
  vec3 toC = cameraPosition - wp;
  float d = length(toC);
  toC /= d;
  vec3 side = cross(ax, toC);
  float sl = length(side);
  side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
  float px = 2.0 * d / (projectionMatrix[1][1] * uPxH);
  float wWorld = uWidth * uScale;
  float w = max(wWorld, px * uMinPx);
  vCov = wWorld / w * uAmt;
  wp += side * position.y * w * 0.5;
  vAcross = position.y;
  vAlong = position.x;
  vGrow = 1.0;
  vRnd = aD.w;
  vSide = side;
  vToCam = toC;
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

// --- Ringworld -----------------------------------------------------------------------------------------
// Ribbon around +Y in the ring frame. aSeg: segment birth, segment centre angle, part, across (-1..1);
// aAng: angle along the ring (atan2(z, x)). Segments fly in and lock with a flash.
export const RING_VERT = /* glsl */ `
${COMMON}
#if HABITAT
${HABITAT_FIELD}
#endif
attribute vec4 aSeg;
attribute float aAng;
uniform float uSegDur;
uniform float uRingR;
varying vec3 vWorld;
varying vec3 vN;
varying float vU;
varying float vV;
varying float vPart;
varying float vFlash;
varying float vSegU;
void main() {
  float p = sat((uReveal - aSeg.x) / uSegDur);
  vec3 pos = position;
  vec3 nrm = normal;
#if HABITAT
  pos += normal * relief(pos, aAng, aSeg.w);
#endif
  if (p < 1.0) {
    float q = 1.0 - p;
    float qq = q * q;
    float a = aSeg.y;
    vec3 radial = vec3(cos(a), 0.0, sin(a));
    vec3 tang = vec3(-sin(a), 0.0, cos(a));
    vec3 c = radial * uRingR;
    vec3 local = rotAxis(pos - c, tang, qq * 1.4);
    nrm = rotAxis(nrm, tang, qq * 1.4);
    pos = c + radial * qq * 0.9 + vec3(0.0, qq * 0.5 * (fract(a * 3.7) > 0.5 ? 1.0 : -1.0), 0.0) + local * (0.6 + 0.4 * p);
  }
  float fq = (uReveal - aSeg.x - uSegDur) / 0.01;
  vFlash = exp(-fq * fq);
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * nrm);
  vU = aAng;
  vV = aSeg.w;
  vPart = aSeg.z;
  vSegU = aSeg.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
  if (p <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const RING_SHADOW = /* glsl */ `
uniform vec4 uSq; // count, half angle, angular offset (ring frame), on
// 1 inside a shadow square's shadow (soft penumbra), 0 in daylight.
float squareShadow(float u, out float dusk) {
  dusk = 0.0;
  if (uSq.w < 0.01) return 0.0;
  float period = 6.2831853 / uSq.x;
  float d = mod(u - uSq.z + period * 0.5, period) - period * 0.5;
  float e = abs(d);
  float soft = 0.05;
  float sh = 1.0 - smoothstep(uSq.y - soft, uSq.y + soft, e);
  float dq = (e - uSq.y) / 0.06;
  dusk = exp(-dq * dq) * uSq.w;
  return sh * uSq.w;
}
`;

export const RING_SURF_FRAG = /* glsl */ `
${COMMON}
${RING_SHADOW}
${AA}
${HABITAT_FIELD}
${HABITAT_LAND}
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;
uniform vec3 uC5;
uniform float uRingR;
uniform float uRingW;
uniform float uCloud;
uniform float uLife;
uniform float uCities;
uniform float uGreen;
uniform float uClouds;
uniform float uLights;
uniform float uSegs;
uniform vec3 uGlow;
varying vec3 vWorld;
varying vec3 vN;
varying float vU;
varying float vV;
varying float vPart;
varying float vFlash;
varying float vSegU;

void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 P = vec3(cos(vU) * uRingR, vV * uRingW * 0.5, sin(vU) * uRingR);
  float fw = length(fwidth(P)) * 2.2;
  vec3 Q = P * 2.2 + uNoiseOff;
  vec2 heights = habitat(Q, vU, vV, fw);
  vec4 fine = crags(Q, fw);
  float h = heights.x + fine.x;
  float wet = heights.y;
  float edge = abs(vV);
  float sea = mix(-1.2, uSea, uWater);
  float edgeWidth = clamp(.6 * fwidth(h), .004, .08);
  float land = smoothstep(sea - edgeWidth, sea + edgeWidth, h);
  float depth = sat((sea - h) * 3.2);
  vec3 shallowShelf = mix(uC1, vec3(0.28, 0.82, 0.88), 0.28);
  vec3 ocean = mix(shallowShelf, uC0, smoothstep(0.0, 0.65, depth));
  // Bare ring floor (before terraforming): plated metal with seams.
  vec2 g = vec2(vU * uSegs * 4.0 / 6.2831853, vV * 5.0);
  float seam = max(aaLines(g.x, 0.04), aaLines(g.y, 0.04));
  vec3 bare = mix(vec3(0.34, 0.32, 0.3), vec3(0.2, 0.19, 0.18), seam) * (0.9 + 0.1 * h);
  float hl = sat((h - sea) * 1.6);
  vec3 lowland = mix(uC2, uC3, smoothstep(-0.25, 0.35, wet));
  vec3 soil = mix(vec3(0.42, 0.33, 0.24), uC4, smoothstep(0.1, 0.6, hl));
  vec3 green = mix(lowland, uC4, smoothstep(0.35, 0.75, hl));
  float life = uGreen * uLife * (1.0 - smoothstep(0.55, 0.9, hl));
  vec3 ground = mix(soil, green, sat(life * 1.35));
  // Fields: a faint patchwork where life and civilisation meet.
  vec2 fc = floor(vec2(vU * 900.0 / 6.2831853, vV * 14.0) + 0.5);
  float patchv = fract(sin(dot(fc, vec2(12.9898, 78.233))) * 43758.5453);
  ground *= 1.0 + (patchv - 0.5) * 0.16 * life * (1.0 - smoothstep(0.004, 0.012, fw));
  vec3 snow = vec3(0.90, 0.94, 0.98);
  ground = mix(ground, snow, smoothstep(0.62, 0.8, h) * smoothstep(0.7, 0.95, edge) * uWater);
  float rock = smoothstep(.1, .62, hl + .46 * fine.y);
  ground *= (.74 + .84 * fine.z + .44 * rock + .22 * fine.w) * (1. - .21 * edge);
  ocean *= .84 + .46 * fine.y;
  float surf = 1. - smoothstep(.0, .052 + edgeWidth, abs(h - sea));
  vec3 terra = mix(ocean, ground, land) + vec3(.42, .57, .63) * surf * (.42 + fine.y);
  vec3 alb = mix(bare, terra, smoothstep(0.0, 0.25, uWater));

  // Clouds drift along the ring; they shade the ground below.
  vec3 C = vec3(cos(vU - uTime * 0.012) * uRingR, vV * uRingW * 0.5, sin(vU - uTime * 0.012) * uRingR) * 3.4 + uNoiseOff.zxy;
  float cf = climate(C, fw * 1.5);
  float cover = smoothstep(.62 - uCloud, .91 - uCloud, cf) * uClouds * (1. - smoothstep(.85, 1., edge));
  vec3 mount = reliefNormal(n, vWorld, .038 * max(.0, h - sea) + .0027 * (fine.w + fine.z));
  vec3 wave = reliefNormal(n, vWorld, .002 * fine.y + .001 * cellsAt(Q * 4.5 + .063 * uTime).r);

  // Starlight from the axis; shadow squares cut it into crisp night bands with luminous amber dusk edges.
  float dusk;
  float night = squareShadow(vU, dusk);
  vec3 L = normalize(uStarPos - vWorld);
  float inc = (.24 + .76 * sat(dot(mount, L))) * (.74 + .48 * sat(dot(mount, uSunDir)));
  inc = mix(1., inc, land * uWater);
  vec3 sunlit = uStarColor * mix(1.0, 0.59, cover) * inc * 1.17;
  vec3 col = alb * sunlit * (1.0 - 0.92 * night) * uStarPower;
  // Subtle sunlit ocean glint on inner ring seas.
  vec3 H = normalize(L + v);
  float glint = .21 * pow(sat(dot(wave,H)),28.) + 1.54 * pow(sat(dot(wave,H)), 370.);
  col += uStarColor * glint * (1. - land) * (1. - cover) * (1. - night) * uWater * uStarPower;
  col += vec3(.16,.31,.46) * pow(1. - sat(dot(wave, v)), 3.) * uWater * (1.-land) * (1.-night);
  col += alb * vec3(1.0, 0.48, 0.22) * dusk * 0.52 * uStarPower;
  col = mix(col, vec3(0.96, 0.98, 1.0) * uStarColor * (1.0 - 0.88 * night) * 1.08 * uStarPower + vec3(1.0, 0.54, 0.26) * dusk * 0.36, cover * 0.84);
  // Night lights: cities on land, harbour chains along the coasts.
  if (uCities > 0.0) {
    vec2 map = vec2(vU * 2.14, vV * uRingW * .5);
    vec3 city = settlements(Q, map, h, sea, land, fw);
    col += city * night * (1. - cover * .78) * uCities * uLights;
  }
  // Air: luminous sky-blue atmosphere haze along grazing angles and inner retaining walls.
  float graze = 1.0 - sat(dot(n, v));
  float rimAir = smoothstep(0.65, 1.0, edge);
  col *= 1. - .44 * rimAir;
  col += vec3(0.26, 0.53, 1.0) * (graze * graze * graze * 0.36 + rimAir * 0.125) * uWater * uStarPower * (1.0 - 0.88 * night);
  // Segment seams glint as they lock.
  float sd = abs(mod(vU - vSegU + 3.14159265, 6.2831853) - 3.14159265);
  col += uGlow * vFlash * (0.5 + 3.5 * (1.0 - smoothstep(0.0, 0.01, sd * uRingR - 0.06)));
  gl_FragColor = vec4(col, 1.0);
}
`;

// Hull parts: 0 outer hull, 1 wall inner face, 2 wall top, 3 wall outer face.
export const RING_HULL_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${ENGRAVING}
${RING_SHADOW}
uniform vec3 uFrame;
uniform vec3 uGlow;
uniform vec3 uInner;
uniform float uSegs;
uniform float uLights;
uniform float uRingR;
varying vec3 vWorld;
varying vec3 vN;
varying float vU;
varying float vV;
varying float vPart;
varying float vFlash;
varying float vSegU;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWorld);
  int part = int(vPart + 0.5);
  float segU = vU * uSegs / 6.2831853;
  float seg = abs(fract(segU) * 2.0 - 1.0);
  vec3 col;
  if (part == 0) {
    // Outer hull: precision-ribbed metallic plating, chamfered spine, and running lights.
    float ribs = aaLines(segU * 6.0, 0.065);
    float subRib = aaLines(segU * 24.0, 0.035);
    float spine = 1.0 - smoothstep(0.08, 0.14, abs(vV));
    float plateTone = 0.88 + 0.20 * hash11(floor(segU * 6.0) * 19.3 + floor(vV * 3.0) * 7.1);
    vec3 alb = uFrame * plateTone * (1.0 - 0.24 * ribs - 0.08 * subRib) * (1.0 - 0.22 * spine);
    col = frameLit(alb * 1.12, n, v, normalize(cross(n, vec3(0.0, 1.0, 0.0)) + 1e-4));
    float lamp = aaLines(segU * 3.0 + 0.035, 0.035) * (1.0 - smoothstep(0.0, 0.3, abs(abs(vV) - 0.55)));
    // Recess the service track between two polished rails. At grazing
    // angles the fasteners merge into the average colour of the metal.
    float rail = aaLines(vV * 0.76 + 0.5, 0.032);
    float track = 1.0 - smoothstep(0.32, 0.41, abs(vV));
    float lock = aaLines(segU, 0.085);
    col *= 0.73 - 0.54 * track + 0.30 * lock;
    col += uFrame * (rail * (0.24 + 0.48 * lock) + spine * 0.11);
    col = plate(vec2(segU * 2., vV * 5.), col + uFrame * .07, uFrame, uGlow * uLights, uTime * .23);
    float diagonals = aaLines(segU * 3. + abs(vV) * 1.65, .027);
    col += uFrame * (track * diagonals * .27 + rail * .21);
    col += uGlow * (lamp * 1.25 + lock * track * 0.16) * uLights;
  } else if (part == 1) {
    // Inner wall face: catches the starlight raking across the floor.
    float dusk;
    float night = squareShadow(vU, dusk);
    float inc = starIncidence(n, vWorld);
    vec3 alb = mix(uFrame * 0.78, vec3(0.68, 0.64, 0.60), 0.45);
    col = keyLit(alb * 0.65, n, v, 38.0, 0.42);
    col += alb * uStarColor * uStarPower * (0.42 + 1.05 * inc) * (1.0 - 0.85 * night);
    float arch = aaLines(segU * 7. + .5 * abs(vV - .57), .07);
    float seal = aaLines(vV + .18, .08);
    float shade = .52 + .22 * vV + .31 * arch - .33 * seal;
    col = plate(vec2(segU * 5., vV * 3.), col * shade, uFrame, uGlow * uLights, -.34 * uTime);
    col += uGlow * uLights * .64 * seal * (.16 + .84 * night);
  } else if (part == 2) {
    // Wall top: a bright brass lip with port lights.
    col = frameLit(uFrame * 1.24, n, v, normalize(cross(n, vec3(0.0, 1.0, 0.0)) + 1e-4));
    float port = aaLines(segU * 8.0 + 0.55, 0.05);
    col += uGlow * port * uLights * 2.2;
  } else {
    // Recessed sockets on both rims, closed off by the segment caps.
    float channel = aaLines(vV + 0.5, 0.26);
    float rail = aaLines(vV, 0.14);
    float bridge = aaLines(segU, 0.085);
    float marker = aaLines(segU * 3.0, 0.06);
    col = frameLit(uFrame, n, v, normalize(cross(n, vec3(0.0, 1.0, 0.0)) + 1e-4));
    col *= 0.76 - 0.62 * channel + 0.38 * bridge;
    col += uFrame * (0.32 * rail + 0.16 * bridge);
    col = plate(vec2(segU * 3., vV * 3.), col, uFrame, uGlow * uLights, .36 * uTime);
    float bridge2 = aaLines(segU * 5. + abs(vV-.5) * 1.6, .054);
    col += uFrame * .25 * channel * bridge2;
    col += uGlow * channel * marker * uLights * 0.66;
  }
  col *= 0.92 + 0.08 * aaLines(segU, 0.012);
  col += uGlow * vFlash * 1.2;
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- Alderson Disc -------------------------------------------------------------------------------------
// Wide concentric-zone habitable megastructure disc around a gently bobbing central star.
export const DISC_MEGA_VERT = /* glsl */ `
${COMMON}
#if HABITAT
${HABITAT_FIELD}
#endif
varying vec2 vAssembly;
attribute vec4 aMeta; // birth, radial norm (0..1), angle (rad), part (0 surface, 1 rim/wall)
uniform float uInnerR;
uniform float uOuterR;
varying vec3 vWorld;
varying vec3 vN;
varying vec4 vMeta;
varying float vFlash;
void main() {
  float p = sat((uReveal - aMeta.x) / 0.10);
  vec3 pos = position;
  vAssembly = vec2(uReveal - aMeta.x, position.y);
#if HABITAT
  if (aMeta.w < .5) pos += normal * relief(pos, aMeta.z, aMeta.y);
#endif
  if (p < 1.0) {
    float q = 1.0 - p;
    float r = length(pos.xz);
    vec2 dir = r > 1e-4 ? pos.xz / r : vec2(1.0, 0.0);
    float targetR = mix(uInnerR * 0.92, r, smoothstep(0.0, 1.0, p));
    pos.xz = dir * targetR;
    pos.y += q * q * 0.22 * (pos.y >= 0.0 ? 1.0 : -1.0);
  }
  float fq = (uReveal - aMeta.x - 0.10) / 0.014;
  vFlash = exp(-fq * fq);
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vMeta = aMeta;
  gl_Position = projectionMatrix * viewMatrix * wp;
  // Adjacent rows can be at different stages of assembly. Clip per
  // fragment instead of stretching half-born faces to a screen corner.
}
`;

export const DISC_MEGA_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${ENGRAVING}
${HABITAT_FIELD}
${HABITAT_LAND}
varying vec2 vAssembly;
uniform vec3 uC0; // deep sea
uniform vec3 uC1; // shallow sea
uniform vec3 uC2; // lush green
uniform vec3 uC3; // inner arid gold
uniform vec3 uC4; // outer glacial frost
uniform vec3 uC5; // cloud
uniform vec3 uFrame;
uniform vec3 uGlow;
uniform vec3 uSheen;
uniform float uInnerR;
uniform float uOuterR;
uniform float uRibs;
uniform float uTiers;
uniform float uPrism;
uniform float uCloud;
uniform float uLife;
uniform float uCities;
uniform float uGreen;
uniform float uClouds;
uniform float uLights;
varying vec3 vWorld;
varying vec3 vN;
varying vec4 vMeta;
varying float vFlash;

void main() {
  if (vAssembly.x <= .0) discard;
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWorld);
  float rn = clamp(vMeta.y, 0.0, 1.0);
  float ang = vMeta.z;
  float part = vMeta.w;
  float ribU = ang * uRibs / 6.2831853;

  if (part > 0.5) {
    // Gilded inner/outer retaining walls and outer metallic bevel rim.
    float panels = aaLines(ribU * 4.0, 0.055);
    float seam = aaLines(ribU, 0.025);
    vec3 alb = uFrame * (1.0 - 0.18 * panels) * (part > 1.5 ? 1.18 : 0.88);
    vec3 col = frameLit(alb, n, v, normalize(cross(n, vec3(0.0, 1.0, 0.0)) + 1e-4));
    col += alb * uStarColor * uStarPower * starIncidence(n, vWorld) * 0.75;
    float h = vAssembly.y;
    float slot = 1. - smoothstep(.014, .022, abs(h));
    float gasket = aaLines(h * 14., .084);
    float truss = aaLines(ribU * 12. + abs(h) * 7., .05);
    col *= (.68 - .53 * slot - .38 * gasket) * (1. - .29 * truss);
    col = plate(vec2(ribU * 9., h * 31.), col, uFrame, uGlow * uLights, .32 * uTime);
    col += uGlow * uLights * (.4 * seam + .58 * truss * slot + .04 * gasket);
    col += uFrame * truss * (.18 + slot * .19);
    col += uGlow * vFlash * 1.6;
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  float r = mix(uInnerR, uOuterR, rn);
  vec3 P = vec3(cos(ang) * r, 0.0, sin(ang) * r);
  float fw = length(fwidth(P)) * 2.1;
  vec3 Q = P * 2.1 + uNoiseOff;
  vec2 heights = habitat(Q, ang, rn, fw);
  vec4 fine = crags(Q, fw);
  float h = heights.x + fine.x;
  float wet = heights.y;

  // Three concentric climate zones across the disc radius:
  // inner sun-scorched arid/solar terrace -> lush habitable ocean & continent belt -> outer glacial frost rim.
  float innerArid = 1.0 - smoothstep(0.14, 0.30, rn + h * 0.06);
  float outerFrost = smoothstep(0.68, 0.86, rn + h * 0.07);
  float sea = mix(-1.2, uSea, uWater);
  // Keep inner & outer edges mostly solid continental shelves / ice shelves.
  float hZone = h + innerArid * 0.38 + outerFrost * 0.24;
  float edgeWidth = clamp(.6 * fwidth(hZone), .004, .08);
  float land = smoothstep(sea - edgeWidth, sea + edgeWidth, hZone);
  float depth = sat((sea - hZone) * 3.0);
  vec3 shallow = mix(uC1, vec3(0.32, 0.88, 0.92), 0.25 + 0.22 * uPrism);
  vec3 ocean = mix(shallow, uC0, smoothstep(0.0, 0.68, depth));

  // Bare metallic deck beneath terraforming reveal.
  float grid = max(aaLines(ribU * 6.0, 0.045), aaLines(rn * 18.0, 0.04));
  vec3 bare = mix(uFrame * 0.45, uFrame * 0.25, grid);

  vec3 lush = mix(uC2, mix(uC2, vec3(0.16, 0.46, 0.24), 0.55), smoothstep(-0.2, 0.45, wet));
  vec3 soil = mix(uC3 * 0.72, lush, sat(uGreen * uLife * 1.25));
  vec3 ground = mix(soil, uC3, innerArid);
  ground = mix(ground, uC4, outerFrost * 0.92);
  // Ice freezes outer coastal water into turquoise sea ice.
  vec3 frozenSea = mix(uC4 * 0.88, shallow * 0.95, 0.25);
  vec3 waterCol = mix(ocean, frozenSea, outerFrost * 0.88);
  ground *= .72 + .81 * fine.z + .31 * fine.w;
  waterCol *= .87 + .52 * fine.y;
  float surf = 1. - smoothstep(.0, .05 + edgeWidth, abs(hZone - sea));
  vec3 terra = mix(waterCol, ground, land) + vec3(.28,.51,.52) * surf * (.39 + fine.y);
  vec3 alb = mix(bare, terra, smoothstep(0.0, 0.28, uWater));

  // Ornate radial astrolabe meridian ribs & concentric tier conduits.
  float ribMask = aaLines(ribU, 0.022);
  float tierRing = uTiers > 1.5 ? max(aaLines(rn * 3.0, 0.022), aaLines(rn * 3.0 + 0.03, 0.010)) : aaLines(rn * 2.0, 0.014);
  float metalMask = sat(max(ribMask * (0.45 + 0.55 * (1.0 - smoothstep(0.18, 0.88, rn))), tierRing * 0.75));
  if (uPrism > 0.5 && rn < 0.22) {
    // Solar collector mirror facets in the hot inner zone of prism_disc variant.
    float mirrorGrid = max(aaLines(ribU * 6.0, 0.06), aaLines(rn * 32.0, 0.06));
    float mirrorZone = 1.0 - smoothstep(0.14, 0.22, rn);
    metalMask = max(metalMask, mirrorZone * (0.65 + 0.35 * mirrorGrid));
  }

  // Graduated inner and outer rims. Broad sectors catch the light as
  // a unit, while embedded marks keep their angular spacing on both faces.
  float margin = min(rn, 1.0 - rn);
  float band = 1.0 - smoothstep(0.065, 0.082, margin);
  float ticks = aaLines(ribU * 8.0, 0.08) * (1.0 - smoothstep(0.03, 0.05, margin));
  float raised = aaLines(ribU, 0.042);
  float joint = aaLines(margin * 6.0 + 0.61, 0.043);
  metalMask = max(metalMask, band);
  // Swirling zonal weather clouds across the habitable belt.
  vec3 C = vec3(cos(ang - uTime * 0.018) * r, 0.0, sin(ang - uTime * 0.018) * r) * 3.0 + uNoiseOff.zxy;
  float cf = climate(C, fw * 1.4);
  float beltMask = smoothstep(0.12, 0.26, rn) * (1.0 - smoothstep(0.76, 0.94, rn));
  float cover = smoothstep(0.61 - uCloud, 0.94 - uCloud, cf) * uClouds * beltMask * (1.0 - metalMask * 0.8);

  // Illumination from the gently bobbing central star + soft studio key light so both faces stay sculpted.
  vec3 toStar = uStarPos - vWorld;
  float dStar = length(toStar);
  vec3 Ls = toStar / max(dStar, 1e-4);
  float starDot = dot(n, Ls);
  float grazing = smoothstep(-0.08, 0.35, starDot);
  float radialFall = 1.0 / (0.52 + dStar * dStar * 0.30);
  vec3 mount = reliefNormal(n, vWorld, .044 * max(.0, hZone - sea) + .0027 * (fine.w + fine.z));
  vec3 wave = reliefNormal(n, vWorld, .002 * fine.y + .001 * cellsAt(Q * 4.5 + .065 * uTime).r);
  float keyDiff = sat(dot(mount, uSunDir) * 0.53 + 0.47);
  vec3 starLight = uStarColor * (0.24 + 0.86 * grazing) * radialFall * uStarPower;
  float shadeSlope = mix(1., .47 + .84 * sat(dot(mount, Ls) + .38), land * uWater);
  vec3 col = alb * (starLight * shadeSlope + uSunColor * keyDiff * 0.26 + fillLight(mount));
  col *= (1. - cover * .37);

  // Sunlit specular glint on habitable seas and inner solar mirrors.
  vec3 Hs = normalize(Ls + v);
  float seaSpec = (.5 * pow(sat(dot(wave, Hs)), 30.) + 3.2 * pow(sat(dot(wave, Hs)), 275.)) * (1.0 - land) * (1.0 - outerFrost) * (1.0 - cover) * uWater;
  col += uStarColor * seaSpec * 0.48 * grazing * uStarPower;
  // Blend cloud deck.
  vec3 cloudLit = uC5 * (starLight * 0.92 + uSunColor * keyDiff * 0.28 + fillLight(n));
  col = mix(col, cloudLit, cover * 0.68);
  float shade = aaLines(ribU + 0.04, 0.044) + aaLines(rn * (uTiers > 1.5 ? 3.0 : 2.0) - 0.033, 0.035);
  col *= (1.0 - 0.41 * sat(shade)) * (0.68 + 0.23 * smoothstep(0.05, 0.27, margin));
  col *= mix(1.0, 0.7 + 0.40 * sin(ang + 0.45), 0.48);

  // Blend gilded astrolabe ribs & glowing tier conduits.
  if (metalMask > 0.01) {
    vec3 ribCol = frameLit(uFrame * 1.15, n, v, normalize(cross(n, vec3(0.0, 1.0, 0.0)) + 1e-4));
    ribCol += uFrame * uStarColor * uStarPower * (0.25 + 0.65 * grazing) * radialFall;
    if (uPrism > 0.5 && rn < 0.22) ribCol += uSheen * (0.25 + 0.5 * pow(sat(dot(n, Hs)), 16.0));
    vec3 bronze = mix(uFrame, vec3(0.84, 0.52, 0.21), 0.39);
    vec3 scale = bronze * (0.065 + 0.65 * joint + 0.22 * ticks + 0.42 * raised);
    ribCol = mix(ribCol * 0.37, scale, band);
    float rib = max(aaLines(ribU, .004), aaLines(rn * (uTiers > 1.5 ? 3. : 2.), .0036));
    float joints = aaLines(rn * 37., .048) * ribMask + aaLines(ribU * 13., .067) * tierRing;
    ribCol = plate(vec2(ribU * 12., rn * 41.), ribCol, uFrame * .65, uGlow * uLights, .2 * uTime);
    ribCol *= 1. - .45 * joints;
    ribCol += uFrame * joints * .21 + rib * uGlow * uLights * .48;
    col = mix(col, ribCol, metalMask);
    float conduit = (aaLines(ribU, 0.008) + tierRing * 0.85) * uLights;
    col += uGlow * conduit * 0.16;
  }

  // Luminous metropolis arcs along habitable coasts when grazing twilight falls over this face.
  float dusk = 1.0 - smoothstep(-0.02, 0.38, starDot);
  if (uCities > 0.0) {
    vec3 city = settlements(Q, P.xz, hZone, sea, land, fw);
    col += city * (1. - cover * .74) * (1. - metalMask) * uCities * uLights * beltMask * (.08 + 1.28 * dusk);
  }

  // Thin sapphire atmospheric sheen over the habitable belt.
  float grazeV = 1.0 - sat(dot(n, v));
  col += vec3(0.34, 0.66, 1.0) * pow(grazeV, 3.0) * 0.24 * beltMask * uWater * uStarPower;
  col += uGlow * vFlash * 1.8;
  gl_FragColor = vec4(col, 1.0);
}
`;
