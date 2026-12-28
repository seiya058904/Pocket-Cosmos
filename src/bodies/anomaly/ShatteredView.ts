import * as THREE from 'three';
import { Rng } from '../../core/rng';
import type { QualityLevel } from '../../render/quality';
import type { AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { COMMON_GLSL } from './glsl';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import { acquireCellular } from '../../render/cellular';
import type { ShatteredParams } from './params';
import { band, ease, smooth } from './reveal';
import { buildShatter, type ChunkInfo } from './shatterMesh';

/*
 * A planet broken into drifting wedges, frozen mid-explosion: cratered crust outside, rock strata
 * on the fracture walls glowing hotter towards a molten (or crystallised) core, rubble flung out
 * with the chunks, an optional debris ring and trails of embers. Every chunk is one solid of a
 * single merged mesh; per-chunk transforms come from a uniform array (one draw call).
 */

const MAX_CHUNKS = 24;

const LIGHT_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uCoreW;
uniform float uCoreRW;
uniform vec3 uCoreLight;
vec3 lightAt(vec3 wp, vec3 n, vec3 albedo, float wrap) {
  float sun = max(dot(n, uSunDir), 0.0);
  vec3 L = uCoreW - wp;
  float d = length(L);
  L /= max(d, 1e-5);
  float k = (max(dot(n, L), 0.0) * (1.0 - wrap) + wrap * 0.65) / (1.0 + d * d / (uCoreRW * uCoreRW * 6.2));
  return albedo * (vec3(1.0, 0.96, 0.9) * 2.25 * sun + uCoreLight * k * 1.28 + vec3(0.032, 0.038, 0.055));
}
`;

const CHUNK_VERT = /* glsl */ `
attribute vec4 aInfo;
uniform mat4 uChunkM[${MAX_CHUNKS}];
uniform float uGrow;
varying vec3 vOrig;
varying vec3 vN;
varying vec3 vW;
varying vec4 vInfo;
void main() {
  mat4 M = uChunkM[int(aInfo.x + 0.5)];
  vec4 bp = M * vec4(position * uGrow, 1.0);
  vec4 wp = modelMatrix * bp;
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * (mat3(M) * normal));
  vOrig = position;
  vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CHUNK_FRAG = /* glsl */ `
${COMMON_GLSL}
${LIGHT_GLSL}
uniform highp sampler3D uCells;
uniform vec3 uCrustLow;
uniform vec3 uCrustHigh;
uniform vec3 uSeabed;
uniform vec3 uRock;
uniform vec3 uIce;
uniform vec3 uStrataA;
uniform vec3 uStrataB;
uniform vec3 uStrataC;
uniform vec3 uGlow;
uniform vec3 uCoreCol;
uniform float uSeaLevel;
uniform float uIceCaps;
uniform float uFossil;
uniform float uCrystal;
uniform float uVolcanic;
uniform int uWallStyle;
uniform float uCool;
uniform float uCrack;
uniform float uHeat;
uniform float uTime;
uniform vec3 uNoiseOff;
varying vec3 vOrig;
varying vec3 vN;
varying vec3 vW;
varying vec4 vInfo;

void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW);
  float kind = vInfo.y;
  float r = length(vOrig);
  vec3 d = vOrig / max(r, 1e-4);
  vec3 albedo;
  vec3 emis = vec3(0.0);
  float shine = 0.0;
  float relief = 0.0;
  // A continuous fault field in the unbroken planet. Exposed seams
  // on the crust meet their counterparts down the fracture walls.
  vec4 fold = tnoise4(vOrig * 0.64 + uNoiseOff);
  vec3 warped = vOrig * 1.75 + 0.095 * (fold.xyz - 0.5);
  vec4 grain = tnoise4(warped * 1.8 + uNoiseOff.zxy);
  float fault = abs(tnoise(d * 0.85 + uNoiseOff + r * 0.11) - 0.5 + 0.35 * (grain.b - 0.5));
  float aa = min(0.16, fwidth(fault) * 0.65);
  float fissure = (1.0 - smoothstep(0.0, 0.021 + aa, fault)) * 0.021 / (0.021 + aa);
  vec4 bedrock = textureLod(uCells, warped * 1.08 + uNoiseOff, 0.);
  float ridge = exp(-bedrock.g*26.);
  float coverage = 1.-smoothstep(0.02,0.057,length(fwidth(vOrig)));
  float activity = smoothstep(0.27, 0.68, fold.g + (grain.r - 0.5) * 0.42);
  if (kind < 0.5) {
    // --- crust: dried seas, continents, ice caps; fracture lines glowing
    float n1 = tnoise(d * 1.4 + uNoiseOff);
    float n2 = tnoise(d * 4.6 + uNoiseOff.yzx);
    float n3 = tnoise(d * 12.0 + uNoiseOff.zxy);
    float e = vInfo.w + (n2 - 0.5) * 0.28 + (n3 - 0.5) * 0.1;
    float sl = uSeaLevel;
    float coastAA = min(0.055, fwidth(e) * 0.65);
    float land = smoothstep(sl - 0.005 - coastAA, sl + 0.02 + coastAA, e);
    // Lowlands, highlands, bare rock, snowy peaks.
    vec3 lc = mix(uCrustLow, uCrustHigh, smoothstep(sl + 0.05, sl + 0.5, e));
    lc = mix(lc, uRock, smoothstep(0.38, 0.6, e));
    lc = mix(lc, uIce, smoothstep(0.62, 0.72, e) * step(0.01, uIceCaps));
    lc *= 0.78 + 0.44 * n3;
    // Dried sea floor: darker deep basins, a pale old shoreline, polygonal mud cracks and salt.
    vec3 sc = uSeabed * mix(0.5, 1.0, smoothstep(sl - 0.55, sl - 0.04, e)) * (0.85 + 0.3 * n1);
    float mud = abs(tnoise(d * 15.0 + 3.1) - 0.5);
    float mudCrack = (1.0 - smoothstep(0.0, 0.055, mud)) * (1.0 - smoothstep(0.002, 0.009, length(fwidth(d))));
    sc = mix(sc, sc * 0.35, mudCrack * 0.9);
    sc = mix(sc, vec3(0.92, 0.91, 0.87), uFossil * smoothstep(0.6, 0.8, n2) * 0.6);
    sc = mix(sc, uSeabed * 1.35 + 0.03, smoothstep(sl - 0.05, sl, e) * 0.7);
    albedo = mix(sc, lc, land);
    float ice = smoothstep(1.0 - uIceCaps * 0.5, 1.0 - uIceCaps * 0.5 + 0.08, abs(d.y) + (n2 - 0.5) * 0.18) * step(0.01, uIceCaps);
    albedo = mix(albedo, uIce * 0.85, ice);
    shine = ice * 0.3;
    if (uWallStyle == 2) {
      float lake = smoothstep(0.49,0.76,fold.r + 0.26*(grain.x-0.5));
      albedo *= mix(vec3(0.54,0.72,0.95),vec3(0.11,0.27,0.53), lake);
      albedo += vec3(0.14,0.37,0.45)*ridge*coverage;
      shine = 0.41;
    }
    float edge = max(vInfo.z, 0.0);
    float wig = (n3 - 0.5) * 0.014;
    float crackG = exp(-max(edge + wig, 0.0) / 0.008) * uCrack * 5.0 + exp(-edge / 0.02) * uHeat * 0.6;
    float charred = 1.0 - smoothstep(0.028, 0.14, edge + (grain.g - 0.5) * 0.13 + (fold.a - 0.5) * 0.24);
    float intrusion = exp(-edge * 12.0) * smoothstep(0.27, 0.74, fold.b);
    float ash = 0.83 * charred + 0.17 * intrusion;
    albedo = mix(albedo, uRock * (0.05 + grain.a * 0.26), ash * uCool);
    float reliefField = tfbm(d * 0.66 + 0.12 * (fold.xyz - 0.5) + uNoiseOff, 3);
    relief = e * 0.044 + (reliefField - 0.5) * 0.078 + (grain.r - 0.5) * 0.01 - 0.022 * ash;
    albedo *= 0.52 + 0.78 * reliefField;
    albedo *= 0.68 + grain.r * 0.45;
    emis += uGlow * (crackG * activity + uHeat * fissure * activity * (intrusion * 5.0));
    float collapse = (1.-smoothstep(0.01,0.095,edge))*ridge*activity*coverage;
    emis += uGlow*collapse*3.1*uHeat;
    relief -= ridge*coverage*0.003;
    emis += uGlow * uVolcanic * (1.0 - smoothstep(0.0, 0.035, abs(n2 - 0.5))) * smoothstep(0.35, 0.7, n1) * 1.6 * (0.3 + uHeat);
    // The newborn planet glows like magma before it cools.
    emis += mix(uGlow, uCoreCol, 0.5) * (1.0 - uCool) * (0.5 + 1.0 * n2) * 2.2;
  } else {
    // --- fracture walls and the inner face: strata glowing hotter towards the core
    float w = (fold.r - 0.5) * 0.064 + (grain.g - 0.5) * 0.018;
    w += 0.026 * smoothstep(0.45, 0.55, fold.b);
    float rr = r + w;
    vec3 c = uRock;
    c = mix(c, uStrataA, 1.0 - smoothstep(0.925, 0.94, rr));
    c = mix(c, uStrataB, 1.0 - smoothstep(0.785, 0.8, rr));
    c = mix(c, uStrataC, 1.0 - smoothstep(0.625, 0.64, rr));
    // Pale seams between the layers and crisp geological bedding inside them.
    vec3 layerDepth = (vec3(rr) - vec3(0.93, 0.79, 0.63)) / 0.0055;
    float seam = dot(exp(-layerDepth * layerDepth), vec3(1.0));
    float bands = rr * 121.0 + 2.6 * sin(rr * 36.0 + fold.r);
    float bed = 0.67 + 0.26 * sin(bands);
    relief = 0.008 * bed + 0.017 * grain.g - 0.007 * seam - 0.005*ridge*coverage;
    c *= 0.44 + 0.83 * fold.g;
    c *= bed * (0.72 + 0.52 * tnoise(vOrig * 10.5));
    c = mix(c, uStrataA * 1.4 + 0.16, seam * 0.8);
    albedo = c * (1. - 0.66*ridge*coverage);
    float hot = 1.0 - smoothstep(0.42, 0.74, rr);
    float vein = fissure * (0.06 + 1.08 * activity) + ridge*coverage*0.41*activity*hot;
    float contact = hot * hot * (0.12 + 0.67 * activity) + seam * activity * 0.16;
    emis += mix(uGlow, uCoreCol, 0.35 * hot) * (contact + vein * (1.0 - smoothstep(0.68, 1.1, rr)) * 4.0) * uHeat;
    if (kind > 1.5) emis += mix(uGlow, uCoreCol, 0.45) * (0.14 + 1.7 * activity * grain.g) * uHeat;
    if (uWallStyle == 1) {
      // Cross-bedded sandstone slopes across the deeper radial strata.
      float sediment = sin(rr * 260.0 + 13.0 * dot(d, vec3(0.57, 0.72, 0.39)));
      albedo *= 0.67 + 0.5 * smoothstep(-0.3, 0.9, sediment);
      emis *= 0.42;
    } else if (uWallStyle == 2) {
      // Fractured ice catches daylight at grazing angles, with opaque seams inside the wall.
      float edgeLight = 1.0 - clamp(abs(dot(N, V)), 0.0, 1.0);
      float bubble = smoothstep(0.45, 0.73, tnoise(vOrig * 23.0));
      albedo = mix(uIce*vec3(0.026,0.14,0.27),uStrataA*vec3(0.24,0.51,0.79),0.26 + 0.45*bubble + 0.24*seam);
      albedo += vec3(0.096,0.21,0.29) * (ridge*0.74 + seam + 0.16*bedrock.b) * coverage;
      emis = uIce * edgeLight * edgeLight * (0.10 + 0.32 * max(dot(-N, uSunDir), 0.0));
      shine = 0.38;
      emis += vec3(0.013,0.088,0.24)*(0.47 + bedrock.a + 1.37*ridge*coverage);
    } else if (uWallStyle == 3) {
      albedo *= 0.42 + 0.58 * smoothstep(0.35, 0.65, tnoise(vOrig * 12.0));
      emis += uGlow * vein * (0.20 + 0.75 * uHeat);
    } else if (uWallStyle == 4) {
      albedo *= 0.64 + 0.63 * smoothstep(0.40, 0.60, tnoise(vOrig * 7.0 + uNoiseOff));
    } else if (uWallStyle == 5) {
      albedo *= 0.60 + 0.60 * step(0.57, tnoise(vOrig * 16.0 + uNoiseOff));
    }
    if (uCrystal > 0.5) {
      // Crystallised fracture: faceted, glassy, lit from within along the seams.
      N = normalize(cross(dFdx(vW), dFdy(vW)));
      albedo = mix(albedo*vec3(0.46,0.52,0.89),vec3(0.14,0.08,0.35),bedrock.b*0.72);
      emis += uGlow*ridge*bedrock.a*0.93;
      shine = 1.2;
      emis *= 0.6;
      emis += uGlow * vein * 1.5 * uHeat;
    }
  }
  // Reconstruct a relief normal in screen derivatives, compensating
  // for the scale of the display case. No change to the piece geometry.
  vec3 u = dFdx(vW), v = dFdy(vW);
  vec3 tx = cross(v, N), ty = cross(N, u);
  float det = dot(u, tx);
  float scale = length(u) / max(length(dFdx(vOrig)), 1e-6);
  vec3 gradient = (tx * dFdx(relief) + ty * dFdy(relief)) * scale;
  vec3 slope = sign(det) * gradient / max(abs(det), 1e-10);
  float resolved = 1.0 - smoothstep(0.005, 0.035, length(fwidth(vOrig)));
  N = normalize(N - slope * (0.59 * resolved / (1.0 + length(slope))));
  vec3 col = lightAt(vW, N, albedo, kind > 0.5 ? 0.45 : 0.0) + emis;
  if (shine > 0.0) {
    vec3 H = normalize(uSunDir + V);
    col += vec3(1.0, 0.97, 0.92) * pow(max(dot(N, H), 0.0), 48.0) * shine * 2.0;
    col += mix(uGlow, vec3(1.0), 0.4) * pow(1.0 - max(dot(N, V), 0.0), 4.0) * shine * 0.25 * uCrystal;
  }
  gl_FragColor = vec4(min(col, vec3(24.0)), 1.0);
}
`;

const CORE_VERT = /* glsl */ `
#if CRYSTAL
attribute vec3 aBarycentric;
varying vec3 vBarycentric, vEye;
#endif
varying vec3 vP;
varying vec3 vN;
varying vec3 vW;
void main() {
  vP = position;
#if CRYSTAL
  vBarycentric = aBarycentric;
  vEye = (inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz;
#endif
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CORE_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform float uTime;
uniform float uCoreBright;
uniform highp sampler3D uCells;
#if CRYSTAL
uniform float uRadius;
varying vec3 vBarycentric, vEye;
#endif
uniform float uHeat;
uniform vec3 uCoreCol;
uniform vec3 uCoreHot;
uniform vec3 uNoiseOff;
uniform vec3 uSunDir;
varying vec3 vP;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float fr = 1.0 - max(dot(N, V), 0.0);
  vec3 d = normalize(vP);
  vec3 col;
#if CRYSTAL
  // Trace a refracted chord through nested, misaligned crystal planes. The
  // inside of the gem shifts against its silhouette as the observer circles.
  vec3 Nf = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 nl = normalize(cross(dFdx(vP),dFdy(vP)));
  vec3 vin = normalize(vP - vEye);
  vec3 thru = refract(vin,nl,0.59);
  vec3 p = vP/uRadius;
  vec3 back = p + thru*max(0.08,-1.91*dot(p,thru));
  vec3 warp = tnoise4(back*0.29 + uNoiseOff).xyz - 0.5;
  vec3 prism = back + warp*0.074;
  vec4 lattice = textureLod(uCells,prism*0.48 + uNoiseOff,0.);
  vec4 sub = textureLod(uCells,prism*1.37 + lattice.r*0.077,0.);
  float fres = 1. - clamp(dot(Nf,V),0.,1.);
  float iridescence = 0.5 + 0.5*sin(2.5*uTime*0.14 + lattice.b*6. + back.z*4. + nl.x*5.);
  vec3 cold = mix(uCoreCol*uCoreCol*vec3(0.26,0.34,0.74),vec3(0.24,0.038,0.62),iridescence);
  float seam = exp(-lattice.g*24.) + 0.52*exp(-sub.g*27.);
  float crack = exp(-abs(dot(back,normalize(vec3(0.46,-0.2,1.))) + warp.z*0.23)*22.);
  float depth = max(0.,1. - length(p + thru*max(0.,-dot(p,thru))));
  float light = 0.11 + 0.68*lattice.a*lattice.a + 0.43*sub.b;
  col = cold*light + uCoreCol*light*(0.85*seam + 0.95*crack);
  vec3 width = max(fwidth(vBarycentric)*1.35, vec3(0.00001));
  vec3 edge = smoothstep(vec3(0.),width,vBarycentric);
  float bevel = 1.-min(edge.x,min(edge.y,edge.z));
  float sun = abs(dot(Nf,uSunDir));
  col += uCoreHot*(bevel*(0.09+0.64*sun*sun) + 0.68*fres*fres);
  col += uCoreHot*pow(depth,5.)*(0.6+0.84*lattice.g+seam);
  col *= uCoreBright*(0.31 + 0.32*sun);
  col += pow(max(0.,dot(reflect(-V,Nf),uSunDir)),27.) * vec3(1.7,2.4,2.7);
  col *= 0.42 + 0.58*uHeat;
#else
  // Fissures follow the same overturning current as the floating crust.
  vec4 warp = tnoise4(d*0.27 + uNoiseOff + uTime*vec3(0.019,0.,-0.007));
  vec3 q = d + 0.33*(warp.xyz-0.5);
  vec3 p = q*0.67 + uNoiseOff + vec3(0.,0.015*uTime,0.);
  vec4 flow = tnoise4(p);
  vec3 stretched = p + (flow.zyw - 0.5)*0.147;
  vec4 plate = textureLod(uCells,stretched*1.4,0.);
  vec4 pebble = textureLod(uCells,stretched*4.1,0.);
  vec4 boil = tnoise4(stretched*3.14);
  float grain = tnoise(stretched*9.6 + boil.gbr*0.41);
  float lava = 0.42*flow.r + 0.38*boil.g + 0.17*grain + 0.25*warp.y;
  float crack = exp(-plate.g*18.);
  float fine = exp(-pebble.g*29.);
  float cell = smoothstep(0.433,0.886,lava - 0.44*plate.g + 0.105*pebble.b);
  float melt = clamp(cell + (0.23*crack + 0.105*fine)*(0.34+boil.b),0.,1.);
  vec3 scoria = uCoreCol * vec3(0.043,0.012,0.024) * (0.11 + 1.3*grain);
  vec3 hot = mix(uCoreCol*vec3(1.4,0.26,0.19), uCoreHot, smoothstep(0.66,1.,melt)*lava);
  col = mix(scoria,hot*(0.26+1.34*melt*melt),melt);
  col += uCoreHot*(0.08*crack + 0.18*fine)*smoothstep(0.42,0.84,lava);
  col *= uCoreBright * 0.54 * (0.25 + 0.75*uHeat);
  col /= 1. + 0.21*max(0.,col.r - 1.);
  col = mix(col,uCoreCol*vec3(1.25,0.48,0.31),fr*fr*0.53);
  col += uCoreHot*exp(-max(0.,1.-fr)*14.)*(0.16 + 0.66*grain);
#endif
  gl_FragColor = vec4(col, 1.0);
}
`;

const GLOW_VERT = /* glsl */ `
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  float a = exp(-r * r * 9.0) * 0.9 + exp(-r * 3.5) * 0.25;
  a *= 1.0 - smoothstep(0.75, 1.0, r);
  gl_FragColor = vec4(uColor * a * 0.42, 0.0);
}
`;

const ROCK_VERT = /* glsl */ `
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iC;
uniform float uTime;
uniform float uReveal;
uniform float uRingForm;
uniform float uSpread;
uniform vec3 uRingU;
uniform vec3 uRingV;
uniform vec3 uRingN;
varying vec3 vN;
varying vec3 vW;
varying float vHot;
varying vec3 vRock;
vec3 rot(vec3 v, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}
void main() {
  vec3 center;
  float size;
  float ang;
#if RING
  // iA: start angle, radius, height, angular speed.
  float f = uRingForm;
  float rad = mix(1.05, iA.y, f * f * (3.0 - 2.0 * f));
  float a = iA.x + uTime * iA.w - (1.0 - f) * 2.5;
  center = (uRingU * cos(a) + uRingV * sin(a)) * rad * uSpread + uRingN * iA.z * mix(4.0, 1.0, f);
  size = iB.w * smoothstep(0.0, 0.25, f);
  ang = iC.y + iC.x * uTime;
  vHot = iC.w * (1.0 - f);
#else
  // iA: direction, final distance; iC.z: break-up delay.
  float s0 = 0.36 + iC.z;
  float e = clamp((uReveal - s0) / max(0.97 - s0, 0.05), 0.0, 1.0);
  float E = 1.0 - pow(1.0 - e, 3.0);
  center = iA.xyz * mix(0.92, iA.w * uSpread, E);
  size = iB.w * smoothstep(0.0, 0.08, e);
  ang = iC.y + E * 3.0 + iC.x * uTime * E;
  vHot = iC.w * (0.4 + 0.6 * (1.0 - E));
#endif
  vec3 axes = vec3(0.79,0.63,0.85) + abs(iB.xyz)*vec3(0.28,0.57,0.39);
  vec3 v = rot(position * size * axes, iB.xyz, ang);
  vRock = position + iB.xyz*5.3;
  vec4 wp = modelMatrix * vec4(center + v, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * rot(normal/axes, iB.xyz, ang));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ROCK_FRAG = /* glsl */ `
${LIGHT_GLSL}
${COMMON_GLSL}
uniform vec3 uRockCol;
uniform vec3 uGlow;
uniform float uHeat;
varying vec3 vN;
varying vec3 vW;
varying float vHot;
varying vec3 vRock;
void main() {
  vec3 N = normalize(vN);
  vec4 noise = tnoise4(vRock*0.5);
  float fleck = exp(-abs(noise.z-0.6)*12.);
  float resolve = 1. - smoothstep(0.2,0.9,length(fwidth(vRock)));
  vec3 color = uRockCol*(1. + resolve*(noise.g - 0.51 + 0.32*fleck));
  N = normalize(N + (noise.xyw - 0.5)*0.61*resolve);
  vec3 col = lightAt(vW,N,color,0.15) + uGlow * vHot * uHeat * (0.44 + fleck);
  gl_FragColor = vec4(min(col, vec3(24.0)), 1.0);
}
`;

const DUST_VERT = /* glsl */ `
varying vec3 vL;
varying vec3 vW;
void main() {
  vL = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DUST_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uSunDir;
uniform vec3 uCoreW;
uniform vec3 uCoreLight;
uniform vec3 uRingNW;
uniform float uInner;
uniform float uOuter;
uniform float uForm;
uniform float uDust;
uniform vec3 uDustCol;
uniform vec3 uNoiseOff;
varying vec3 vL;
varying vec3 vW;
void main() {
  float r = length(vL.xy);
  float x = (r - uInner) / (uOuter - uInner);
  float prof = smoothstep(-0.05, 0.25, x) * (1.0 - smoothstep(0.6, 1.05, x));
  float bands = 0.45 + 0.55 * tnoise(vec3(r * 3.1, 0.3, 0.7) + uNoiseOff);
  float clumps = 0.6 + 0.6 * tnoise(vec3(vL.xy * 1.6, 0.2) + uNoiseOff.zyx);
  float lane = tnoise(vec3(0.7, r*7., 0.5) + uNoiseOff.yzx);
  float fil = smoothstep(0.33,0.62,lane) * exp(-abs(clumps-0.95)*3.);
  float a = prof*bands*clumps*(0.42 + 0.91*fil)*uDust*uForm*0.42;
  // Translucent dust: lit from either side, warmed by the core.
  float sun = abs(dot(uRingNW, uSunDir)) * 0.7 + 0.3;
  vec3 L = uCoreW - vW;
  float dl = length(L);
  vec3 col = uDustCol * (vec3(1.0, 0.96, 0.9) * 1.4 * sun + uCoreLight * 1.5 / (1.0 + dl * dl * 1.5));
  gl_FragColor = vec4(col * a, a);
}
`;

const EMBER_VERT = /* glsl */ `
attribute vec4 iA;
attribute vec4 iB;
uniform float uReveal;
uniform float uTime;
uniform float uSpread;
uniform float uWidth;
varying float vT;
varying float vAcross;
varying float vA;
void main() {
  // iA: direction, final distance; iB: delay, trail length, flicker phase, brightness.
  float s0 = 0.38 + iB.x;
  float e = clamp((uReveal - s0) / max(0.98 - s0, 0.05), 0.0, 1.0);
  float E = 1.0 - pow(1.0 - e, 3.0);
  float age = fract(0.16*uTime*(0.7 + iB.w) + iB.z);
  float moving = smoothstep(0.74,1.,e);
  float radius = iA.w*uSpread*mix(1.,0.64 + 0.36*age,moving);
  vec3 head = iA.xyz*mix(0.95,radius,E);
  vec3 tail = head - iA.xyz * iB.y * (0.35 + 0.65 * (1.0 - E * 0.6));
  vec4 h = modelViewMatrix * vec4(head, 1.0);
  vec4 t = modelViewMatrix * vec4(tail, 1.0);
  vec4 p = mix(t, h, position.y);
  vec2 dir2 = h.xy / max(-h.z, 1e-3) - t.xy / max(-t.z, 1e-3);
  vec2 side = normalize(vec2(-dir2.y, dir2.x) + 1e-6);
  float w = uWidth * mix(0.3, 1.0, position.y);
  p.xy += side * position.x * w * length(modelMatrix[0].xyz);
  gl_Position = projectionMatrix * p;
  vT = position.y;
  vAcross = position.x;
  vA = iB.w * smoothstep(0.0, 0.05, e) * (0.65 + 0.35 * sin(uTime * 7.0 + iB.z * 6.28)) * (1.0 - 0.5 * E);
  vA *= mix(1.,smoothstep(0.,0.11,age)*(1.-smoothstep(0.78,1.,age)),moving);
}
`;

const EMBER_FRAG = /* glsl */ `
uniform vec3 uGlow;
uniform vec3 uHot;
varying float vT;
varying float vAcross;
varying float vA;
void main() {
  vec3 c = mix(uGlow, uHot, vT * vT) * (0.2 + 2.6 * vT * vT * vT);
  gl_FragColor = vec4(c * vA * exp(-vAcross*vAcross*3.8),0.);
}
`;

const STRAND_VERT = /* glsl */ `
attribute vec4 sA;
attribute vec4 sB;
uniform mat4 uChunkM[${MAX_CHUNKS}];
uniform float uCoreR;
uniform float uTime;
uniform float uShow;
varying float vY;
varying float vFacing;
void main() {
  // From the core surface to the inner face of a chunk; necks as it stretches (volume kept).
  mat4 M = uChunkM[int(sA.w + 0.5)];
  vec3 a = sA.xyz * uCoreR * 0.92;
  vec3 b = (M * vec4(sB.xyz, 1.0)).xyz;
  vec3 axis = b - a;
  float L = max(length(axis), 1e-4);
  vec3 ax = axis / L;
  vec3 t1 = normalize(cross(ax, abs(ax.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(ax, t1);
  float y = position.y + 0.5;
  float sag = sin(y * 3.14159);
  vec3 c = mix(a, b, y) + (t1 * sin(sA.w * 1.7 + uTime * 0.35) + t2 * cos(sA.w * 2.3 + uTime * 0.27)) * sag * L * 0.07;
  c += (t1 * cos(8.*y + sA.w) + t2 * sin(10.*y - uTime*0.43))*L*0.047*sag;
  float bead = sin(27.*y - uTime*1.9 + sA.w);
  float neck = sqrt(clamp(0.12 / L, 0.04, 1.0)) * (0.91 + 0.22*bead);
  float rad = sB.w * neck * (0.3 + 0.7 * pow(abs(2.0 * y - 1.0), 1.6)) * uShow;
  vec3 radial = t1 * position.x + t2 * position.z;
  vec4 wp = modelMatrix * vec4(c + radial * rad, 1.0);
  vec3 nW = normalize(mat3(modelMatrix) * radial);
  vFacing = abs(dot(nW, normalize(cameraPosition - wp.xyz)));
  vY = y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STRAND_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uGlow;
uniform vec3 uHot;
uniform float uHeat;
varying float vY;
varying float vFacing;
void main() {
  float h = (1.0 - vY) * (1.0 - vY);
  float flow = 0.5 + 0.5*sin(vY*27. - uTime*1.9);
  vec3 c = mix(uGlow*vec3(1.45,0.51,0.23), uHot, h*flow) *
    (0.76 + 1.33*h)*(0.31 + 0.75*vFacing)*(0.49 + 0.75*flow)*uHeat;
  gl_FragColor = vec4(min(c, vec3(12.0)), 1.0);
}
`;

const SHOCK_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHOCK_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uFade;
varying vec3 vN;
varying vec3 vW;
void main() {
  float f = clamp(1.0 - abs(dot(normalize(vN),normalize(cameraPosition - vW))),0.,1.);
  float rim = pow(f,3.) * 0.26 + pow(f,13.) * 0.68;
  gl_FragColor = vec4(uColor * rim * uFade, 0.0);
}
`;

function rockGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const rng = new Rng(seed);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  // Jitter each corner (shared corners move together so the rock stays closed).
  const moved = new Map<string, [number, number, number]>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let m = moved.get(key);
    if (!m) {
      const k = rng.range(0.65, 1.2);
      m = [pos.getX(i) * k * rng.range(0.8, 1.2), pos.getY(i) * k * rng.range(0.6, 1.0), pos.getZ(i) * k];
      moved.set(key, m);
    }
    pos.setXYZ(i, m[0], m[1], m[2]);
  }
  g.computeVertexNormals();
  return g;
}

export class ShatteredView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;
  private readonly body = new THREE.Group();
  private readonly p: ShatteredParams;
  private readonly museum: boolean;
  private readonly traits: readonly string[];
  private readonly chunks: ChunkInfo[];
  private readonly centroids: THREE.Vector3[];
  private readonly chunkM: THREE.Matrix4[];
  private readonly chunkMesh: THREE.Mesh;
  private readonly chunkMat: THREE.ShaderMaterial;
  private readonly core: THREE.Mesh;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly glow: THREE.Mesh;
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly rubble: THREE.Mesh;
  private readonly rubbleMat: THREE.ShaderMaterial;
  private readonly ring: THREE.Mesh | null = null;
  private readonly ringMat: THREE.ShaderMaterial | null = null;
  private readonly dust: THREE.Mesh | null = null;
  private readonly dustMat: THREE.ShaderMaterial | null = null;
  private readonly embers: THREE.Mesh | null = null;
  private readonly emberMat: THREE.ShaderMaterial | null = null;
  private readonly strands: THREE.Mesh | null = null;
  private readonly strandMat: THREE.ShaderMaterial | null = null;
  private readonly shock: THREE.Mesh;
  private readonly shockMat: THREE.ShaderMaterial;
  private readonly light: Record<string, THREE.IUniform>;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly emissionOut: BodyEmission = { color: new THREE.Color(), intensity: 0 };
  private readonly anchorList: BodyAnchor[] = [];
  private readonly anchorSrc: Array<{ chunk: number; local: THREE.Vector3 }> = [];
  private scale = 1;
  private reveal = 1;
  private spreadK = 1;
  private time = 0;
  private readonly explode: number[];
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpM = new THREE.Matrix4();

  constructor(p: ShatteredParams, opts: { quality: QualityLevel; role: 'hero' | 'museum'; traits: readonly string[] }) {
    this.p = p;
    this.museum = opts.role === 'museum' || opts.quality === 'low';
    this.traits = opts.traits;
    this.root.add(this.body);
    const noise = acquireNoise3D();
    const rng = new Rng(p.genSeed ^ 0x77aa11);

    // --- chunks
    const built = buildShatter(p, this.museum);
    this.chunks = built.chunks.slice(0, MAX_CHUNKS);
    this.centroids = this.chunks.map((c) => c.dir.clone().multiplyScalar((1 + c.rin) * 0.5));
    this.chunkM = this.chunks.map(() => new THREE.Matrix4());
    while (this.chunkM.length < MAX_CHUNKS) this.chunkM.push(new THREE.Matrix4());
    this.explode = this.chunks.map(() => 1);
    this.geometries.push(built.geometry);

    const sun = new THREE.Vector3(0.6, 0.3, 0.7).normalize();
    this.light = {
      uSunDir: { value: sun },
      uCoreW: { value: new THREE.Vector3() },
      uCoreRW: { value: p.coreR },
      uCoreLight: { value: new THREE.Vector3(...p.coreColor).multiplyScalar(p.crystal ? 1.6 : 2.2 + p.coreBright * 0.4) },
    };
    const v3 = (c: readonly number[]) => new THREE.Vector3(c[0], c[1], c[2]);
    const shared = {
      uNoise: { value: noise },
      uCells: { value: acquireCellular() },
      uTime: { value: 0 },
      uNoiseOff: { value: new THREE.Vector3(rng.next(), rng.next(), rng.next()) },
      uHeat: { value: 1 },
    };
    this.chunkMat = new THREE.ShaderMaterial({
      name: 'ShatteredChunks',
      uniforms: {
        ...this.light,
        ...shared,
        uChunkM: { value: this.chunkM },
        uGrow: { value: 1 },
        uCrustLow: { value: v3(p.crustLow) },
        uCrustHigh: { value: v3(p.crustHigh) },
        uSeabed: { value: v3(p.seabed) },
        uRock: { value: v3(p.rock) },
        uIce: { value: v3(p.ice) },
        uStrataA: { value: v3(p.strataA) },
        uStrataB: { value: v3(p.strataB) },
        uStrataC: { value: v3(p.strataC) },
        uGlow: { value: v3(p.glow) },
        uCoreCol: { value: v3(p.coreColor) },
        uSeaLevel: { value: p.seaLevel },
        uIceCaps: { value: p.iceCaps },
        uFossil: { value: p.fossil },
        uCrystal: { value: p.crystal },
        uVolcanic: { value: p.variant === 'volcanic' ? 1 : 0 },
        uWallStyle: { value: p.fractureProfile ? { terran: 4, desert: 1, ice: 2, volcanic: 3, crystal: 5 }[p.variant] : 0 },
        uCool: { value: 1 },
        uCrack: { value: 0 },
      },
      vertexShader: CHUNK_VERT,
      fragmentShader: CHUNK_FRAG,
      side: THREE.DoubleSide,
    });
    this.chunkMesh = new THREE.Mesh(built.geometry, this.chunkMat);
    this.chunkMesh.frustumCulled = false;
    this.body.add(this.chunkMesh);
    this.materials.push(this.chunkMat);

    // --- core and its glow
    const crystal = p.crystal > 0;
    const coreGeo = crystal ? new THREE.IcosahedronGeometry(p.coreR * 0.95, 1) : new THREE.IcosahedronGeometry(p.coreR, this.museum ? 3 : 13);
    if (crystal) {
      // A stretched, irregular gem.
      const pos = coreGeo.getAttribute('position') as THREE.BufferAttribute;
      const moved = new Map<string, number>();
      for (let i = 0; i < pos.count; i++) {
        const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
        let k = moved.get(key);
        if (k === undefined) {
          k = rng.range(0.85, 1.15);
          moved.set(key, k);
        }
        pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 1.35, pos.getZ(i) * k);
      }
      coreGeo.computeVertexNormals();
      // IcosahedronGeometry is unindexed. Give each face three distinct
      // barycentric corners to antialias the polished edges in the shader.
      const bary = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) bary[3 * i + i % 3] = 1;
      coreGeo.setAttribute('aBarycentric', new THREE.BufferAttribute(bary, 3));
    }
    this.geometries.push(coreGeo);
    this.coreMat = new THREE.ShaderMaterial({
      name: 'ShatteredCore',
      uniforms: {
        ...shared,
        uSunDir: this.light.uSunDir,
        uCoreBright: { value: p.coreBright },
        uRadius: { value: p.coreR },
        uCoreCol: { value: v3(p.coreColor) },
        uCoreHot: { value: v3(p.coreHot) },
      },
      defines: { CRYSTAL: crystal ? 1 : 0 },
      vertexShader: CORE_VERT,
      fragmentShader: CORE_FRAG,
    });
    this.core = new THREE.Mesh(coreGeo, this.coreMat);
    this.body.add(this.core);
    this.materials.push(this.coreMat);

    const quad = new THREE.PlaneGeometry(2, 2);
    this.geometries.push(quad);
    this.glowMat = new THREE.ShaderMaterial({
      name: 'ShatteredGlow',
      uniforms: { uSize: { value: p.coreR * 3.2 }, uColor: { value: new THREE.Vector3(...p.coreColor) } },
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
    });
    this.glow = new THREE.Mesh(quad, this.glowMat);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 2;
    this.body.add(this.glow);
    this.materials.push(this.glowMat);

    // --- molten strands stretched between the core and the fragments
    if (!crystal) {
      const cyl = new THREE.CylinderGeometry(1, 1, 1, this.museum ? 5 : 7, this.museum ? 6 : 23, true);
      const g = new THREE.InstancedBufferGeometry();
      g.index = cyl.index;
      g.setAttribute('position', cyl.getAttribute('position'));
      this.geometries.push(cyl);
      const SA: number[] = [];
      const SB: number[] = [];
      this.chunks.forEach((c, i) => {
        const k = rng.chance(0.75) ? (rng.chance(0.3) ? 2 : 1) : 0;
        for (let j = 0; j < k; j++) {
          const jit = new THREE.Vector3(...rng.unitVector()).multiplyScalar(0.18);
          const end = c.dir.clone().add(jit).normalize().multiplyScalar(c.rin * 1.01);
          const start = c.dir.clone().add(jit.multiplyScalar(1.5)).normalize();
          SA.push(start.x, start.y, start.z, i);
          SB.push(end.x, end.y, end.z, rng.range(0.022, 0.045));
        }
      });
      g.setAttribute('sA', new THREE.InstancedBufferAttribute(new Float32Array(SA), 4));
      g.setAttribute('sB', new THREE.InstancedBufferAttribute(new Float32Array(SB), 4));
      g.instanceCount = SA.length / 4;
      this.geometries.push(g);
      this.strandMat = new THREE.ShaderMaterial({
        name: 'ShatteredStrands',
        uniforms: {
          uChunkM: { value: this.chunkM },
          uCoreR: { value: p.coreR },
          uTime: shared.uTime,
          uShow: { value: 1 },
          uHeat: shared.uHeat,
          uGlow: { value: new THREE.Vector3(...p.glow) },
          uHot: { value: new THREE.Vector3(...p.coreHot) },
        },
        vertexShader: STRAND_VERT,
        fragmentShader: STRAND_FRAG,
      });
      this.strands = new THREE.Mesh(g, this.strandMat);
      this.strands.frustumCulled = false;
      this.body.add(this.strands);
      this.materials.push(this.strandMat);
    }

    // --- the shock front of the break-up (gone by the end of the birth)
    const shockGeo = new THREE.IcosahedronGeometry(1, this.museum ? 2 : 4);
    this.geometries.push(shockGeo);
    this.shockMat = new THREE.ShaderMaterial({
      name: 'ShatteredShock',
      uniforms: { uColor: { value: new THREE.Vector3(...p.coreHot).lerp(new THREE.Vector3(...p.glow), 0.4) }, uFade: { value: 0 } },
      vertexShader: SHOCK_VERT,
      fragmentShader: SHOCK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
    });
    this.shock = new THREE.Mesh(shockGeo, this.shockMat);
    this.shock.renderOrder = 4;
    this.body.add(this.shock);
    this.materials.push(this.shockMat);

    // --- rubble flung out with the chunks
    const rockGeo = rockGeometry(p.genSeed ^ 0x2b);
    this.geometries.push(rockGeo);
    const impact = new THREE.Vector3(...p.impact).normalize();
    const nRub = this.museum ? Math.min(40, p.rubble) : p.rubble;
    let rubbleReach = 0;
    {
      const g = new THREE.InstancedBufferGeometry();
      g.index = rockGeo.index;
      g.setAttribute('position', rockGeo.getAttribute('position'));
      g.setAttribute('normal', rockGeo.getAttribute('normal'));
      const A = new Float32Array(nRub * 4);
      const B = new Float32Array(nRub * 4);
      const C = new Float32Array(nRub * 4);
      const hot = p.crystal ? 0 : p.embers ? 0.5 : 0.25;
      for (let i = 0; i < nRub; i++) {
        const d = new THREE.Vector3(...rng.unitVector());
        if (rng.chance(0.45)) d.lerp(impact, rng.range(0.2, 0.6)).normalize();
        const near = Math.max(0, d.dot(impact));
        const dist = 1 + rng.range(0.25, 1.15) * (1 + 0.6 * near);
        rubbleReach = Math.max(rubbleReach, 1 + (dist - 1) * p.spread * 1.9);
        A.set([d.x, d.y, d.z, dist], i * 4);
        const ax = rng.unitVector();
        B.set([ax[0], ax[1], ax[2], rng.range(0.012, 0.045) * (rng.chance(0.12) ? 1.8 : 1)], i * 4);
        C.set([rng.range(-0.5, 0.5), rng.range(0, 6.28), (1 - (d.dot(impact) + 1) / 2) * 0.3, rng.chance(hot) ? rng.range(0.4, 1) : 0], i * 4);
      }
      g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4));
      g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
      g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4));
      g.instanceCount = nRub;
      this.geometries.push(g);
      this.rubbleMat = this.rockMaterial(false, p, shared);
      // Rubble distances are relative: centre = dir * mix(0.92, dist * spread', E) with spread' below.
      this.rubbleMat.uniforms.uSpread.value = 1;
      this.rubble = new THREE.Mesh(g, this.rubbleMat);
      this.rubble.frustumCulled = false;
      this.body.add(this.rubble);
    }
    // Rubble flies a little beyond the chunks: remap its distances to the chunk spread.
    {
      const A = (this.rubble.geometry.getAttribute('iA') as THREE.InstancedBufferAttribute).array as Float32Array;
      for (let i = 0; i < nRub; i++) A[i * 4 + 3] = 1 + (A[i * 4 + 3] - 1) * p.spread * 1.9;
    }

    // --- debris ring
    let ringReach = 0;
    if (p.ring) {
      const r = p.ring;
      ringReach = r.outer * 1.03;
      const nRing = this.museum ? Math.min(260, r.rocks) : r.rocks;
      const g = new THREE.InstancedBufferGeometry();
      g.index = rockGeo.index;
      g.setAttribute('position', rockGeo.getAttribute('position'));
      g.setAttribute('normal', rockGeo.getAttribute('normal'));
      const A = new Float32Array(nRing * 4);
      const B = new Float32Array(nRing * 4);
      const C = new Float32Array(nRing * 4);
      for (let i = 0; i < nRing; i++) {
        // Denser in the middle of the band, a few strays.
        const u = (rng.next() + rng.next() + rng.next()) / 3;
        const rad = r.inner + (r.outer - r.inner) * (rng.chance(0.9) ? u : rng.next());
        A.set([rng.range(0, Math.PI * 2), rad, rng.normal(0, 0.018), 0.09 / Math.pow(rad, 1.5)], i * 4);
        const ax = rng.unitVector();
        B.set([ax[0], ax[1], ax[2], rng.range(0.006, 0.022) * (rng.chance(0.05) ? 2 : 1)], i * 4);
        C.set([rng.range(-1, 1), rng.range(0, 6.28), 0, rng.chance(0.3) ? 1 : 0], i * 4);
      }
      g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4));
      g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
      g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4));
      g.instanceCount = nRing;
      this.geometries.push(g);
      const ringFrame = new THREE.Group();
      ringFrame.rotation.set(r.tiltX, 0, r.tiltZ);
      this.body.add(ringFrame);
      const mat = this.rockMaterial(true, p, shared);
      this.ringMat = mat;
      this.ring = new THREE.Mesh(g, mat);
      this.ring.frustumCulled = false;
      ringFrame.add(this.ring);

      const dg = new THREE.RingGeometry(r.inner * 0.92, r.outer * 1.06, this.museum ? 64 : 160, 1);
      this.geometries.push(dg);
      this.dustMat = new THREE.ShaderMaterial({
        name: 'ShatteredDust',
        uniforms: {
          ...shared,
          uSunDir: this.light.uSunDir,
          uCoreW: this.light.uCoreW,
          uCoreLight: this.light.uCoreLight,
          uRingNW: { value: new THREE.Vector3(0, 1, 0) },
          uInner: { value: r.inner },
          uOuter: { value: r.outer },
          uForm: { value: 1 },
          uDust: { value: r.dust },
          uDustCol: { value: new THREE.Vector3(...p.rock).lerp(new THREE.Vector3(...p.seabed), 0.5) },
        },
        vertexShader: DUST_VERT,
        fragmentShader: DUST_FRAG,
        forceSinglePass: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      this.dust = new THREE.Mesh(dg, this.dustMat);
      this.dust.rotation.x = -Math.PI / 2;
      this.dust.renderOrder = 1;
      ringFrame.add(this.dust);
      this.materials.push(this.dustMat);
    }

    // --- embers: glowing debris trailing fire
    if (p.embers) {
      const n = this.museum ? 24 : 70;
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const A = new Float32Array(n * 4);
      const B = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const d = new THREE.Vector3(...rng.unitVector());
        if (rng.chance(0.5)) d.lerp(impact, rng.range(0.2, 0.6)).normalize();
        A.set([d.x, d.y, d.z, 1 + rng.range(0.3, 1.3)], i * 4);
        B.set([(1 - (d.dot(impact) + 1) / 2) * 0.3, rng.range(0.15, 0.45), rng.next(), rng.range(0.5, 1.4)], i * 4);
      }
      g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4));
      g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4));
      g.instanceCount = n;
      this.geometries.push(g);
      this.emberMat = new THREE.ShaderMaterial({
        name: 'ShatteredEmbers',
        uniforms: {
          uReveal: { value: 1 },
          uTime: shared.uTime,
          uSpread: { value: p.spread * 1.6 },
          uWidth: { value: 0.012 },
          uGlow: { value: new THREE.Vector3(...p.glow) },
          uHot: { value: new THREE.Vector3(...p.coreHot) },
        },
        vertexShader: EMBER_VERT,
        fragmentShader: EMBER_FRAG,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        premultipliedAlpha: true,
      });
      this.embers = new THREE.Mesh(g, this.emberMat);
      this.embers.frustumCulled = false;
      this.embers.renderOrder = 3;
      this.body.add(this.embers);
      this.materials.push(this.emberMat);
    }

    // Visual radius: the farthest chunk, rubble, ring or embers.
    let reach = 1;
    this.chunks.forEach((c) => (reach = Math.max(reach, c.fly.length() + 1.02)));
    this.extent = Math.max(reach, Math.min(rubbleReach, reach + 0.35), ringReach, 1.2);

    this.buildAnchors();
    this.setReveal(1);
    this.update(0);
  }

  private rockMaterial(ring: boolean, p: ShatteredParams, shared: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      name: ring ? 'ShatteredRingRocks' : 'ShatteredRubble',
      uniforms: {
        ...this.light,
        uTime: shared.uTime,
        uNoise: shared.uNoise,
        uHeat: shared.uHeat,
        uReveal: { value: 1 },
        uRingForm: { value: 1 },
        uSpread: { value: 1 },
        uRingU: { value: new THREE.Vector3(1, 0, 0) },
        uRingV: { value: new THREE.Vector3(0, 0, -1) },
        uRingN: { value: new THREE.Vector3(0, 1, 0) },
        uRockCol: { value: new THREE.Vector3(...p.rock).lerp(new THREE.Vector3(...p.strataA), 0.4) },
        uGlow: { value: new THREE.Vector3(...p.glow) },
      },
      defines: { RING: ring ? 1 : 0 },
      vertexShader: ROCK_VERT,
      fragmentShader: ROCK_FRAG,
    });
    this.materials.push(m);
    return m;
  }

  setScale(scale: number): void {
    this.scale = scale;
    this.body.scale.setScalar(scale);
    this.glowMat.uniforms.uSize.value = this.p.coreR * 3.2 * scale;
    if (this.emberMat) this.emberMat.uniforms.uWidth.value = 0.012 * scale;
  }

  /**
   * Formation (pure in t): the planet condenses glowing (0–0.14) and cools (to 0.2), fracture
   * lines glow (0.16–0.36), then the chunks break away impact side first and drift apart while
   * the core flares (0.36–0.97); the debris ring gathers from the rubble (0.55–1).
   */
  setReveal(t: number): void {
    t = THREE.MathUtils.clamp(t, 0, 1);
    this.reveal = t;
    const u = this.chunkMat.uniforms;
    u.uGrow.value = THREE.MathUtils.lerp(0.55, 1, ease(band(t, 0, 0.16)));
    u.uCool.value = smooth(band(t, 0.05, 0.22));
    u.uCrack.value = smooth(band(t, 0.16, 0.36)) * (1 - 0.75 * smooth(band(t, 0.45, 0.85)));
    const heat = 0.15 + 0.85 * smooth(band(t, 0.3, 0.62));
    u.uHeat.value = heat;
    this.coreMat.uniforms.uHeat.value = heat;
    this.chunkMesh.visible = t > 0.002;
    this.core.visible = t > 0.25;
    this.glow.visible = t > 0.3;
    const cc = this.p.coreColor;
    (this.glowMat.uniforms.uColor.value as THREE.Vector3).set(cc[0], cc[1], cc[2]).multiplyScalar(smooth(band(t, 0.3, 0.65)) * (this.p.crystal ? 0.6 : 0.8));
    this.rubbleMat.uniforms.uReveal.value = t;
    this.rubble.visible = t > 0.36;
    const sh = band(t, 0.37, 0.8);
    this.shock.visible = sh > 0 && sh < 1;
    this.shock.scale.setScalar(THREE.MathUtils.lerp(0.9, Math.min(3.2, this.extent * 1.25), 1 - Math.pow(1 - sh, 2)));
    this.shockMat.uniforms.uFade.value = Math.pow(1 - sh, 1.5) * smooth(band(t, 0.36, 0.4)) * 1.6;
    if (this.strands && this.strandMat) {
      this.strands.visible = t > 0.38;
      this.strandMat.uniforms.uShow.value = smooth(band(t, 0.38, 0.5));
    }
    if (this.ringMat && this.dustMat && this.ring && this.dust) {
      const f = ease(band(t, 0.55, 1));
      this.ringMat.uniforms.uRingForm.value = f;
      this.dustMat.uniforms.uForm.value = f;
      this.ring.visible = this.dust.visible = f > 0.001;
    }
    if (this.emberMat && this.embers) {
      this.emberMat.uniforms.uReveal.value = t;
      this.embers.visible = t > 0.38;
    }
    for (let i = 0; i < this.chunks.length; i++) {
      const s0 = 0.36 + this.chunks[i].delay * 0.6;
      const e = band(t, s0, 0.97);
      this.explode[i] = 1 - Math.pow(1 - e, 3);
    }
    this.applyChunks();
  }

  setContainment(radius: number | null): void {
    // Everything already sits inside the extent; squeeze the spread only for tighter orbs.
    const c = radius ?? Infinity;
    const k = c >= this.extent ? 1 : Math.max(0.3, (c * 0.95 - 1.05) / Math.max(this.extent - 1.05, 0.05));
    this.spreadK = Math.min(1, k);
    this.rubbleMat.uniforms.uSpread.value = this.spreadK;
    if (this.ringMat) this.ringMat.uniforms.uSpread.value = Math.min(1, c / (this.extent * 1.02));
    if (this.emberMat) this.emberMat.uniforms.uSpread.value = this.p.spread * 1.6 * this.spreadK;
    this.applyChunks();
  }

  /** Per-chunk transforms: fly out along the break direction, tumble about the chunk's centroid. */
  private applyChunks(): void {
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      const E = this.explode[i];
      const ang = c.angle * E + c.drift * this.time * E;
      this.tmpQ.setFromAxisAngle(c.axis, ang);
      const m = this.chunkM[i];
      m.makeRotationFromQuaternion(this.tmpQ);
      // x' = R (x - c) + c + fly·E
      const cen = this.centroids[i];
      const rc = this.tmpV.copy(cen).applyQuaternion(this.tmpQ);
      const off = this.tmpV2.copy(cen).sub(rc).addScaledVector(c.fly, E * this.spreadK);
      m.setPosition(off);
    }
  }

  setSunDirection(dir: THREE.Vector3): void {
    (this.light.uSunDir.value as THREE.Vector3).copy(dir).normalize();
  }

  setQuality(_level: QualityLevel): void {
    // Geometry detail is fixed by role; shaders are cheap.
  }

  update(time: number): void {
    this.time = time;
    this.chunkMat.uniforms.uTime.value = time;
    this.applyChunks();
    // World-space core for the lighting.
    this.body.updateWorldMatrix(true, false);
    (this.light.uCoreW.value as THREE.Vector3).setFromMatrixPosition(this.body.matrixWorld);
    this.light.uCoreRW.value = this.p.coreR * this.scale;
    if (this.dustMat && this.dust) {
      const n = this.dustMat.uniforms.uRingNW.value as THREE.Vector3;
      this.dust.parent!.updateWorldMatrix(true, false);
      n.set(0, 1, 0).transformDirection(this.dust.parent!.matrixWorld);
    }
    this.core.rotation.y = time * 0.02;
  }

  atmosphere(): AtmosphereSource | null {
    return null;
  }

  emission(): BodyEmission | null {
    const k = smooth(band(this.reveal, 0.3, 0.65));
    if (k <= 0.001) return null;
    const cc = this.p.coreColor;
    this.emissionOut.color.setRGB(cc[0], cc[1], cc[2]);
    this.emissionOut.intensity = k * (this.p.crystal ? 0.5 : 0.35 + this.p.coreBright * 0.25);
    return this.emissionOut;
  }

  private buildAnchors(): void {
    const p = this.p;
    const add = (topic: BodyAnchor['topic'], chunk: number, local: THREE.Vector3, trait?: string) => {
      this.anchorList.push({ topic, position: [0, 0, 0], trait });
      this.anchorSrc.push({ chunk, local });
    };
    // The chunk that flies furthest shows the scale; the biggest wall shows the strata.
    let far = 0;
    this.chunks.forEach((c, i) => {
      if (c.fly.length() > this.chunks[far].fly.length()) far = i;
    });
    const near = far === 0 ? 1 : 0;
    add('energy', -1, new THREE.Vector3(0, p.coreR * 1.05, 0));
    add('scale', far, this.chunks[far].surface.clone());
    add('minerals', near, this.chunks[near].dir.clone().multiplyScalar((1 + this.chunks[near].rin) * 0.5));
    for (const id of this.traits) {
      if (id === 'molten_core' || id === 'crystal_heart') add('trait', -1, new THREE.Vector3(p.coreR * 0.7, p.coreR * 0.7, 0), id);
      else if (id === 'debris_ring' && p.ring) {
        const v = new THREE.Vector3((p.ring.inner + p.ring.outer) * 0.5, 0, 0).applyEuler(new THREE.Euler(p.ring.tiltX, 0, p.ring.tiltZ));
        add('trait', -1, v, id);
      } else if (id === 'embers') add('trait', -1, new THREE.Vector3(...p.impact).normalize().multiplyScalar(1 + p.spread), id);
      else if (id === 'fossil_sea') {
        const i = (near + 1) % this.chunks.length;
        add('trait', i, this.chunks[i].surface.clone(), id);
      }
    }
  }

  anchors(): BodyAnchor[] {
    for (let i = 0; i < this.anchorList.length; i++) {
      const src = this.anchorSrc[i];
      const v = this.tmpV.copy(src.local);
      if (src.chunk >= 0) v.applyMatrix4(this.chunkM[src.chunk]);
      v.multiplyScalar(this.scale);
      const a = this.anchorList[i];
      a.position[0] = v.x;
      a.position[1] = v.y;
      a.position[2] = v.z;
    }
    return this.anchorList;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    releaseNoise3D();
    void this.tmpM;
  }
}
