/*
 * Adapted from Tiny Planet for Pocket Cosmos: scale-aware (planet-unit lighting), formation
 * time-lapse (magma, cooling crust, rising relief, spreading life), separate water line while oceans
 * flood, seeded city-light and lava patterns, lights that flicker on. See NOTICE.md.
 */
import * as THREE from 'three';
import { COMMON_GLSL } from '../shaders/common';
import { VOLUME_NOISE_GLSL } from '../shaders/noise';
import { HEIGHT_FIELD_GLSL } from '../shaders/heightField';
import type { QualityDefines } from '../quality';

const VERDANT_SURFACE = 1;
const GLACIER_SURFACE = 2;
const CRYSTAL_SURFACE = 3;
const DESERT_SURFACE = 4;
export const SPECIMEN_SURFACES: ReadonlyMap<string, number> = new Map([
  ['verdant', VERDANT_SURFACE], ['glacier', GLACIER_SURFACE],
  ['crystal', CRYSTAL_SURFACE], ['desert', DESERT_SURFACE],
]);

const VERT = /* glsl */ `
attribute vec4 aData;
attribute float aAO;
// Formation: 0 = smooth sphere at uRiseBase, 1 = the generated relief.
uniform float uRise;
uniform float uRiseBase;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec4 vData;
varying float vAO;
#ifdef MOON
varying vec3 vMoonOffset;
#endif

void main() {
  vec3 pos = position;
  vec3 nrm = normal;
  if (uRise < 1.0) {
    vec3 d = normalize(position);
    pos = d * mix(uRiseBase, length(position), uRise);
    nrm = normalize(mix(d, normal, uRise));
  }
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
#ifdef MOON
  vMoonOffset = mat3(modelMatrix) * pos;
#endif
  vWorldNormal = normalize(mat3(modelMatrix) * nrm);
  vLocalPos = position;
  vData = aData;
  vAO = aAO;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
${COMMON_GLSL}
${HEIGHT_FIELD_GLSL}

uniform sampler2D uBiomeLUT;
uniform float uHeightFieldRelief;
uniform float uRise;
#ifdef HEIGHT_FIELD
uniform highp sampler2DArray uMicroTerrain;

float materialGrain(vec3 dir, float layer, float boost) {
  vec3 w = pow(abs(dir), vec3(4.0));
  w /= dot(w, vec3(1.0));
  vec3 p1 = dir * 15.2;
  float g1 = dot(w, vec3(texture(uMicroTerrain, vec3(p1.yz, layer)).r,
                         texture(uMicroTerrain, vec3(p1.xz, layer)).r,
                         texture(uMicroTerrain, vec3(p1.xy, layer)).r)) - 0.5;
  if (boost <= 0.32) return g1;
  vec3 p2 = dir.zxy * 51.4;
  // Permute the projection weights too. Otherwise the fine grain
  // collapses into parallel lines near each principal axis.
  float g2 = dot(w.zxy, vec3(texture(uMicroTerrain, vec3(p2.yz, layer)).r,
                             texture(uMicroTerrain, vec3(p2.xz, layer)).r,
                             texture(uMicroTerrain, vec3(p2.xy, layer)).r)) - 0.5;
  float hi = smoothstep(0.32, 0.85, boost);
  return mix(g1, g1 * 0.68 + g2 * 0.32, hi);
}
#endif
uniform float uLapse;
uniform float uMareBasins;
uniform float uImpacts;
uniform float uGlacialRelief;
#ifdef SPECIMEN_SURFACE
uniform int uSpecimenSurface;
#endif
uniform float uAlienFlora;
uniform vec3 uSnowColor;
uniform vec3 uRockColor;
uniform vec3 uSandColor;
uniform vec3 uSeabedColor;
uniform float uDetailBump;
uniform float uDetailFreq;
uniform float uCityLights;
uniform vec3 uCityColor;
uniform float uLava;
uniform vec3 uLavaColor;
uniform vec3 uMagmaBase;
uniform vec3 uMoonColor;
uniform vec4 uVillages[16];
uniform int uVillageCount;
// Formation (uFormOn = 0 once the world is finished, which skips all of it).
uniform float uFormOn;
// x: cooling front 0..1, y: crack heat 1..0, z: weathering 0..1, w: life 0..1
uniform vec4 uForm;
uniform float uFormGlow;
uniform vec3 uFormDir;
uniform float uCivOn;
uniform float uMoonHeat;
// Surface features (0 = off).
uniform float uCrystal;
uniform vec3 uCrystalColor;
uniform vec3 uGlowColor;
uniform float uDunes;
uniform float uVolcanism;
uniform float uCity;
uniform float uCityFreq;
uniform float uCivLights;
uniform float uReefs;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec4 vData;
varying float vAO;
#ifdef MOON
varying vec3 vMoonOffset;
uniform mat4 modelMatrix;
#endif

// Incandescence: dark red → orange → yellow-white (h in 0..1), linear HDR-ready.
vec3 heatColor(float h) {
  return vec3(1.0, 0.22, 0.03) * smoothstep(0.0, 0.35, h)
       + vec3(0.0, 0.48, 0.1) * smoothstep(0.3, 0.75, h)
       + vec3(0.0, 0.25, 0.5) * smoothstep(0.7, 1.0, h);
}

// Combine orthogonal projections with smooth weights: roads never jump to a
// new coordinate system at a cube edge, and grazing projections vanish.
vec4 cityPattern(vec2 g, vec2 seed) {
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float hb = hash12(cell + seed);
  float pixel = length(fwidth(g));
  float blockEdge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  vec2 district = fract(g * 0.125);
  float districtEdge = min(min(district.x, 1.0 - district.x), min(district.y, 1.0 - district.y));
  float street = 1.0 - smoothstep(0.06, 0.09 + min(0.08, pixel), blockEdge);
  float arterial = 1.0 - smoothstep(0.012, 0.022 + min(0.01, pixel * 0.125), districtEdge);
  float detail = clamp(1.6 - pixel * 2.2, 0.0, 1.0);
  // Break the large luminous grid into districts, narrow lanes and
  // moving pinpoints. Merge into amber transit lines below pixel scale.
  vec2 offset = min(district, 1. - district);
  bool roadX = offset.y < offset.x;
  vec2 lane = roadX ? g.xy : g.yx;
  float track = abs(fract(lane.y * 0.125 + 0.5) - 0.5) * 8.;
  float flow = lane.x + uTime * (roadX ? 1.17 : -0.93) + 42. * hash12(floor(g / 8.));
  float beam = 1. - smoothstep(0.007, 0.076, abs(fract(flow * 0.38) - 0.5));
  float strip = smoothstep(0.009, 0.042, track) * (1. - smoothstep(0.058, 0.106 + pixel * 0.41, track));
  float lamp = strip * (0.17 + 0.83 * beam);
  float quarter = hash12(floor(g * vec2(0.51, 0.33)) + seed);
  float avenue = arterial * (0.068 + 0.082 * quarter);
  float traffic = mix(avenue, lamp, 1. - smoothstep(0.076, 0.22, pixel));
  return vec4(mix(0.5, hb, detail), max(street, arterial) * detail, arterial * detail, traffic * detail);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.103, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Cellular noise: x = distance to the nearest feature point, y = to the second nearest.
vec2 voronoi3(vec3 x, out vec3 cellId) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  float d1 = 8.0;
  float d2 = 8.0;
  cellId = i;
  for (int k = -1; k <= 1; k++) {
    for (int j = -1; j <= 1; j++) {
      for (int l = -1; l <= 1; l++) {
        vec3 g = vec3(float(l), float(j), float(k));
        vec3 r = g + hash33(i + g) - f;
        float d = dot(r, r);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          cellId = i + g;
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
  }
  return vec2(sqrt(d1), sqrt(d2));
}

// Small secondary impacts stay in the material, below the flight mesh's
// sampling interval. Keep the entire rim inside a single cell so the
// projected bowls stay circular at sub-texel distances even in a dive.
vec2 impactField(vec3 p, float cutoff, out vec3 gradient) {
  vec3 f = p * 8.;
  vec3 i = floor(f);
  vec3 h = hash33(i);
  float size = 0.126 + 0.113 * fract(h.x * 31. + h.y * 43.);
  vec3 offset = fract(f) - (0.343 + 0.314 * h);
  float d = length(offset) / size;
  float site = smoothstep(cutoff - 0.09, cutoff + 0.02, fract(h.y * 29. + h.z * 51.));
  float bowl = 1. - smoothstep(0.24, 0.98, d);
  float lip = 1. - smoothstep(0., 0.28, abs(d - 1.));
  float ejecta = 1. - smoothstep(1.03, 1.42, d);
  // Differentiate the cubic bowl and crest in the local frame. Screen
  // derivatives of narrow rims leave paired pixels along the terminator.
  float t = clamp((d - .24) / .74, 0., 1.);
  float k = clamp(abs(d - 1.) / .28, 0., 1.);
  float slope = t*(1.-t)/.74 - .35*sign(d-1.)*k*(1.-k)/.28;
  gradient = offset * (48. * site * slope / max(.00001,d * size));
  return vec2((0.35 * lip - bowl) * size, -0.51 * bowl + 0.11 * ejecta + 0.23 * lip) * site;
}

#ifndef MOON
vec2 impact(vec3 p, float cutoff) {
  vec3 unused;
  return impactField(p, cutoff, unused);
}

// Village squares (packed earth) and the patchwork of fields around them.
// Returns the blend weight; ground receives the colour.
float villageGround(vec3 dir, vec3 grass, float nd, out vec3 ground, out float streetLights) {
  float footprint = length(fwidth(dir));
  streetLights = 0.;
  float best = 0.0;
  ground = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uVillageCount) break;
    vec4 v = uVillages[i];
    float R = v.w;
    float d = length(dir - v.xyz);
    if (d > R * 1.9) continue;
    vec3 t1 = normalize(cross(v.xyz, abs(v.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 t2 = cross(v.xyz, t1);
    float a = float(i) * 1.7;
    vec2 uv = mat2(cos(a), -sin(a), sin(a), cos(a)) * vec2(dot(dir, t1), dot(dir, t2)) / R;
    float dn = d / R + nd * 0.25;
    float plaza = 1.0 - smoothstep(0.42, 0.62, dn);
    vec2 g = uv * vec2(2.3, 3.2);
    vec2 cell = floor(g);
    vec2 f = fract(g);
    float r = hash13(vec3(cell, float(i) * 7.3 + 1.0));
    float ring = smoothstep(0.85, 1.0, dn) * (1.0 - smoothstep(1.3 + r * 0.25, 1.5 + r * 0.25, dn));
    float field = ring * step(0.2, r);
    vec3 crop;
    if (r < 0.46) crop = mix(grass, vec3(0.62, 0.5, 0.17), 0.8);
    else if (r < 0.66) crop = mix(grass, vec3(0.3, 0.55, 0.12), 0.6);
    else if (r < 0.86) crop = vec3(0.3, 0.21, 0.13);
    else crop = vec3(0.78, 0.66, 0.08);
    // Furrows and hedgerows fade out before they get too small to see.
    vec2 fw = fwidth(g);
    float px = max(max(fw.x, fw.y), 1e-5);
    float furrow = sin((r > 0.55 ? f.x : f.y) * 42.0) * 0.09 * clamp(1.0 - px * 30.0, 0.0, 1.0);
    float edgeDist = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
    float hedge = (1.0 - smoothstep(0.025, 0.055, edgeDist)) * clamp(1.0 - px * 8.0, 0.0, 1.0);
    crop = mix(crop * (1.0 + furrow), grass * 0.55, hedge * 0.75);
    vec3 earth = vec3(0.42, 0.33, 0.22) * (0.92 + 0.16 * nd);
    vec3 district = mix(crop, earth, plaza);
    float w = max(field, plaza);
    if (uCivLights > 0.) {
      // Houses face the centre. A ring road and tree-lined avenues follow
      // that same local frame. Both the paving and its lamps use these UVs.
      float radius = d / R;
      float grid = max(0.0005, footprint / R);
      float lane = min(abs(uv.x), abs(uv.y));
      lane = min(lane, abs(abs(uv.x) - abs(uv.y)) * 0.707);
      float loop = min(abs(radius - 0.72), abs(radius - 0.285));
      float dist = min(loop, lane);
      float city = (1. - smoothstep(0.91, 1.52, radius)) * smoothstep(0.05, 0.42, uCivLights);
      float resolve = 1. - smoothstep(0.019, 0.075, grid);
      float road = (1. - smoothstep(0.033, 0.042 + grid * 0.44, dist)) * city;
      vec3 paving = mix(vec3(0.18, 0.145, 0.101), vec3(0.064, 0.082, 0.108), uCivLights);
      float path = 1. - smoothstep(0.002, 0.004 + grid * 0.5, dist);
      float dash = smoothstep(0.04, 0.22 + grid, abs(fract(radius * 14.) - 0.5)) * resolve;
      paving *= 0.8 + 0.21 * r + nd * 0.19;
      paving += vec3(0.43, 0.41, 0.31) * path * dash;
      district = mix(district, paving, road * (0.36 + 0.64 * resolve));
      w = max(w, road);
      float pitch = loop < lane ? dot(uv, vec2(5.6, 8.3)) : radius * 8.;
      float point = length(vec2(abs(dist - 0.044), abs(fract(pitch + 0.21) - 0.5) * 0.118));
      float lamp = exp(-point * 44.) * 0.29 + (1. - smoothstep(0.004, 0.012 + grid * 0.4, point)) * 0.91;
      float glow = exp(-dist * 11.) * 0.054;
      float far = (0.038 + 0.042 * r + 0.085 * glow) * (0.41 + 0.59 * plaza);
      float spill = mix(far, lamp + glow, resolve);
      streetLights = max(streetLights, city * spill * uCivLights);
    }
    if (w > best) {
      best = w;
      ground = district;
    }
  }
  return best;
}

// Warm light from the windows falling on the ground around each village (0..1).
float villageGlow(vec3 dir) {
  float g = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= uVillageCount) break;
    float d = length(dir - uVillages[i].xyz) / uVillages[i].w;
    g = max(g, 1.0 - smoothstep(0.1, 0.75, d));
  }
  return g;
}

// Formation: lights come on district by district, flickering as they catch.
float lightsOn(vec3 dir) {
  if (uLightsOn >= 1.0) return 1.0;
  float cell = hash13(floor(dir * 23.0) + 11.0) * 0.85;
  float on = smoothstep(cell, cell + 0.06, uLightsOn);
  float settle = smoothstep(cell + 0.06, cell + 0.16, uLightsOn);
  float flick = step(0.35, fract(sin(uTime * 31.0 + cell * 197.0) * 4375.85));
  return on * mix(flick, 1.0, settle);
}
#endif

void main() {
  vec3 P = toPlanetUnits(vWorldPos);
  vec3 camP = toPlanetUnits(cameraPosition);
#ifdef MOON
  // Use the satellite's own horizon for the terminator. Its orbit only
  // determines when the primary eclipses it, never which face is lit.
  vec3 up = normalize(vMoonOffset);
#else
  vec3 up = normalize(vWorldPos - uPlanetCenter);
#endif
  vec3 dir = normalize(vLocalPos);

#ifdef FLAT_SHADED
  // Low-poly meshes carry per-face normals already.
  vec3 N = normalize(vWorldNormal);
  float n1 = 0.0;
  float n2 = 0.0;
#else
  vec3 N = normalize(vWorldNormal);
#ifdef MOON
  // Moons are small on screen: much lower detail frequency to avoid aliasing.
  vec3 np = vLocalPos * 5.0;
#else
  vec3 np = vLocalPos * uDetailFreq;
#endif
  float n1 = snoise(np);
  float n2 = snoise(np * 2.9 + 13.0);
  // Extra micro detail fades in as the camera gets close (height-field worlds use 256^2 multi-octave micro-terrain).
  float boost = clamp(uDetailBoost, 0.0, 1.0);
#ifndef HEIGHT_FIELD
  if (boost > 0.0) n2 = mix(n2, n2 * 0.72 + snoise(np * 6.8 - 3.0) * 0.42, boost);
#endif
#endif
  float nd = n1 * 0.65 + n2 * 0.35;
  vec2 relief = vData.xw;
#ifdef HEIGHT_FIELD
  relief = sampleHeightField(dir);
  // Recover the radial surface gradient in a camera-independent frame.
  // Differentiating a residual against interpolated triangle heights would
  // leave the coarse triangle edges visible across smoothly lit slopes.
  float footprint = length(fwidth(dir));
  float correction = 1. - smoothstep(0.0025, 0.009, footprint);
  if (correction > 0.) {
    float stepSize = 1.23 * (1. - uHeightFieldInset);
    vec3 e = vec3(stepSize, 0., 0.);
    vec3 slope3 = vec3(
      sampleHeightField(dir + e.xyy).x - sampleHeightField(dir - e.xyy).x,
      sampleHeightField(dir + e.yxy).x - sampleHeightField(dir - e.yxy).x,
      sampleHeightField(dir + e.yyx).x - sampleHeightField(dir - e.yyx).x
    ) * (uHeightFieldRelief * uRise / (2. * stepSize));
    vec3 tangent = slope3 - dir * dot(dir, slope3);
    vec3 refined = normalize(uSurfaceFrame * (dir - tangent));
    N = normalize(mix(N, refined, 0.81 * correction));
  }
#endif
  float slope = 1.0 - max(dot(N, up), 0.0);

  vec3 albedo;
  float snow = 0.0;
  float rockAmt = 0.0;
  bool underwater = false;
  float temp = 0.0;
  float moist = 0.0;
  float elev = 0.0;
  float wet = 0.0;
  float caustic = 0.0;
  vec3 formGlow = vec3(0.0);
  float featBump = 0.0;
  float crystalAmt = 0.0;
  vec3 facetTilt = vec3(0.0);
  float cityMask = 0.0;
  float streetLights = 0.;
  vec3 cityLight = vec3(0.0);
  vec3 featEmit = vec3(0.0);

#ifdef MOON
  float mare = vData.z;
  albedo = uMoonColor * 0.60 * mix(1.04, 0.36, mare) * (0.80 + 0.38 * (n1 * 0.5 + 0.5));
  albedo *= 0.92 + vData.w * 0.55;
#ifndef FLAT_SHADED
  float pixel = length(fwidth(dir));
  float detail = 1. - smoothstep(.013, .063, pixel);
  if (detail > .001) {
    vec3 p = dir + uSeedOffset*.019 + .042*vData.z;
    vec3 stones = textureLod(uWeatherNoise, p * 3.57, 0.).rgb - .5;
    vec3 grad;
    vec2 craters = impactField(p*.66, .21, grad);
    grad *= .66;
    float near = 1. - smoothstep(.004,.018,pixel);
    if (near > 0.) {
      vec3 extra;
      craters += impactField(p.zxy * 1.91 + .046*stones, .24, extra) * vec2(.33, .92) * near;
      grad += extra.yzx * (.33 * 1.91 * near);
      stones += (textureLod(uWeatherNoise, p.yzx * 9.4, 0.).zxy - .5) * near * .62;
    }
    albedo *= 1. + detail * (craters.y + .36 * stones.x + .57 * stones.z + .12*n2);
    grad -= dir * dot(grad,dir);
    vec3 worldSlope = mat3(modelMatrix) * grad / max(length(modelMatrix[0].xyz),1.e-6);
    N = normalize(N - .031 * detail * worldSlope);
    featBump = detail * (.00054 * stones.y + .00065 * n2);
  }
#endif
#else
  float h = relief.x;
  // Climate follows the final sea level; shores, seabed and caustics follow the water line
  // (the two only differ while the oceans flood in during the formation).
  float landElev = h - uSeaLevel;
  elev = h - uWaterLevel;
  underwater = uHasOcean > 0.5 && elev < 0.0;
  temp = vData.y + uTempOffset - max(landElev, 0.0) * uLapse;
  moist = clamp(vData.z + uHumidOffset, 0.0, 1.0);
  if (uTidalLock > 0.001) {
    // Tidally locked eyeball climate: scorching substellar eye -> lush emerald twilight ring -> frozen night hemisphere.
    float sub = dot(up, uSunDir);
    float eyeTemp = clamp(0.62 + sub * 0.66, -0.28, 1.22) + uTempOffset - max(landElev, 0.0) * uLapse;
    temp = mix(temp, eyeTemp, uTidalLock);
    // Moisture concentrates along the temperate twilight ring; substellar centre dries into an arid/scorched eye.
    float temperate = (sub - 0.20) / 0.34;
    float twilightWet = exp(-temperate * temperate) * 0.54 - smoothstep(0.62, 0.94, sub) * 0.48;
    moist = clamp(moist + twilightWet * uTidalLock, 0.0, 1.0);
  }

  // --- Pocket Cosmos surface features (skip land biome/feature work on underwater seabed) ---
  if (!underwater) {
    vec2 lutUV = vec2(clamp(moist + nd * 0.06, 0.01, 0.99), clamp(temp + nd * 0.04, 0.01, 0.99));
    albedo = texture2D(uBiomeLUT, lutUV).rgb;
    albedo *= 0.9 + 0.2 * (n2 * 0.5 + 0.5);

    // Bare rock on steep slopes and mountain ridges.
    rockAmt = max(smoothstep(0.09, 0.2, slope + nd * 0.03), smoothstep(0.35, 0.85, relief.y + nd * 0.12));

    if (uVillageCount > 0 && elev > 0.0 && uCivOn > 0.0) {
      vec3 ground;
      float vg = villageGround(dir, albedo, nd, ground, streetLights);
      // Fields need farmland: not too dry, cold or steep.
      vg *= smoothstep(0.08, 0.16, moist) * smoothstep(0.2, 0.3, temp) * (1.0 - smoothstep(0.12, 0.22, slope));
      albedo = mix(albedo, ground, vg * (1.0 - rockAmt) * uCivOn);
    }
    albedo = mix(albedo, uRockColor * (0.85 + 0.3 * (n1 * 0.5 + 0.5)), rockAmt);
    if (uMareBasins > 0.001) {
      // Dry regolith from dark basaltic maria to bright ejecta, tempered against chalky close-up clipping.
      float lowland = (1.0 - smoothstep(-0.38, -0.18, h)) * (1.0 - smoothstep(0.012, 0.07, slope));
      float ejecta = smoothstep(0.1, 0.58, relief.y) * (0.55 + 0.25 * n1);
      vec3 regolith = mix(uSandColor * 0.76, uRockColor * 0.48, lowland);
      regolith = mix(regolith, uSandColor * 0.96, ejecta);
      regolith /= (vec3(1.0) + max(regolith - vec3(0.62), vec3(0.0)) * 0.55);
      albedo = mix(albedo, regolith * (0.90 + 0.18 * n2), uMareBasins);
    }

#ifndef FLAT_SHADED
    if (uImpacts > 0.02) {
      vec3 p = dir + uSeedOffset * 0.018;
      float px = length(fwidth(dir));
      float close = 1. - smoothstep(0.0012, 0.0043, px);
      vec2 craters = impact(p * 3.46, 0.61);
      vec3 debris = textureLod(uWeatherNoise, p * 9.13, 0.).rgb - 0.5;
      if (close > 0.) {
        vec2 small = impact(p.yzx * 11.83 + 0.097 * debris, 0.46);
        craters += small * vec2(0.38, 0.81) * close;
        float grit = 1. - smoothstep(0.0003, 0.0014, px);
        if (grit > 0.) craters += impact(p.zxy * 36.4, 0.57) * vec2(0.098, 0.53) * grit;
      }
      float fresh = uImpacts * (0.75 + 0.36 * debris.g) * (1. - 0.71 * rockAmt);
      albedo *= 1. + fresh * (craters.y + 0.33 * debris.r + 0.27 * debris.g);
      featBump += (craters.x * 0.0091 + 0.00063 * debris.b) * fresh;
    }
#endif
    if (uHasOcean > 0.5) {
#ifdef FLAT_SHADED
      float beach = 1.0 - smoothstep(0.0, 0.02, elev);
#else
      float beach = 1.0 - smoothstep(0.012, 0.045, elev + nd * 0.012);
#endif
      albedo = mix(albedo, uSandColor, beach * (1.0 - rockAmt * 0.7));
      // Wet, darker sand just above the waterline.
      wet = (1.0 - smoothstep(0.0, 0.014, elev + nd * 0.004)) * step(0.0, elev) * (1.0 - rockAmt);
      albedo *= 1.0 - 0.3 * wet;
    }

    snow = 1.0 - smoothstep(uSnowLine - 0.025, uSnowLine + 0.025, temp + nd * 0.04);
    snow *= 1.0 - smoothstep(0.22, 0.5, slope) * 0.8;
#ifdef SPECIMEN_SURFACE
    if (uSpecimenSurface == ${VERDANT_SURFACE}) {
      // Humid, gentle slopes keep living forest patches even on the copper autumn worlds.
      float canopy = smoothstep(0.20, 0.52, moist + 0.08 * n1) * smoothstep(0.23, 0.44, temp);
      vec3 forest = albedo * vec3(0.48, 0.68, 0.42) + vec3(0.012, 0.064, 0.019);
      albedo = mix(albedo, forest, canopy * (1.0 - rockAmt) * 0.76);
    }
    if (uSpecimenSurface == ${GLACIER_SURFACE}) {
      // Frost shelves connect the white caps to cold exposed rock and leave warm valleys visible.
      float shelf = (1.0 - smoothstep(uSnowLine - 0.01, uSnowLine + 0.16, temp + nd * 0.045)) * (1.0 - 0.62 * rockAmt);
      snow = max(snow, shelf * 0.88);
      albedo = mix(albedo, albedo * vec3(0.55, 0.77, 0.95) + vec3(0.014, 0.029, 0.045), 0.68);
    }
#endif
    if (uDunes > 0.0) {
      float sandy = smoothstep(0.5, 0.64, temp) * (1.0 - smoothstep(0.16, 0.36, moist)) * (1.0 - rockAmt) * (1.0 - snow) * uDunes;
      if (sandy > 0.01) {
        float warpD = snoise(dir * 2.7 + uSeedOffset * 0.13);
        float crest = 1.0 - abs(snoise(dir * vec3(5.0, 12.0, 5.0) * (uDetailFreq / 21.0) + uSeedOffset * 0.21 + warpD * 0.7));
        float big = pow(crest, 3.0);
        vec3 wind = normalize(vec3(0.83, 0.21, 0.52) + uSeedOffset * 0.012);
        float span = dot(dir, wind);
        float bend = snoise(dir * 8.7 + uSeedOffset * 0.17);
        float bed = span + warpD * 0.16 + bend * 0.052;
        float size = uDetailFreq / 21.0;
        float ridge = bed * 62.1 * size + crest * 1.73;
        float windfall = smoothstep(-0.49, 0.29, cos(ridge));
        float trough = sin(ridge) * 0.5 + 0.5;
        // Long slip faces catch ochre shadows. Short ripples follow the
        // prevailing wind and die away where sand settles in the lee.
        float deposit = smoothstep(-0.32, 0.38, 0.61 * bend + n1 - 0.43 * n2);
        float phase = (span + 0.088 * warpD + 0.024 * bend) * 252. * size + 1.61 * n1;
        float ripple = sin(phase) * (1. - smoothstep(0.85, 2.2, fwidth(phase)));
        float fine = phase * 4.16 + 1.45 * n2 - 3.7 * bend;
        float etch = (0.34 + 0.66 * deposit) * (0.46 + 0.54 * windfall);
        float line = sin(fine) * (1. - smoothstep(0.59, 2.07, fwidth(fine))) * etch;
        albedo *= 1. + sandy * (0.22 * big - 0.09 + 0.068 * ripple * (1. - deposit));
        albedo *= mix(vec3(1.), vec3(0.77, 0.55, 0.42), sandy * trough * (1. - windfall));
        albedo += uSandColor * (0.11 * windfall + line * 0.061) * sandy;
        featBump += sandy * (big * 0.0045 + ripple * 0.00052 + trough * 0.0058 + line * 0.000127);
      }
    }
    if (uDunes > 0.04 && rockAmt > 0.04) {
      float saw = sin(h * 63. + 2.71 * n1 + 0.67 * n2);
      float bedding = smoothstep(0.38, 0.87, saw) * rockAmt * uDunes;
      albedo *= mix(vec3(1.), vec3(0.95, 0.71, 0.58), bedding);
      featBump += 0.00048 * bedding;
    }
    if (uCrystal > 0.0) {
#ifdef SPECIMEN_SURFACE
      bool gemstone = uSpecimenSurface == ${CRYSTAL_SURFACE};
      if (gemstone) snow *= 0.24;
#endif
      crystalAmt = uCrystal * (0.5 + 0.5 * max(rockAmt, smoothstep(0.04, 0.25, landElev))) * (1.0 - snow * 0.6);
#ifdef SPECIMEN_SURFACE
      if (gemstone) crystalAmt = max(crystalAmt, 0.56 + 0.18 * rockAmt);
      if (uSpecimenSurface == ${DESERT_SURFACE}) crystalAmt *= 0.52; // Crystal outcrops remain distinct against desert sand.
#endif
      vec3 cid;
#ifdef SPECIMEN_SURFACE
      vec2 vd = voronoi3(dir * uDetailFreq * (gemstone ? 0.27 : 0.42) + uSeedOffset * 0.05, cid);
#else
      vec2 vd = voronoi3(dir * uDetailFreq * 0.42 + uSeedOffset * 0.05, cid);
#endif
      vec3 hc = hash33(cid + 7.0);
#ifdef SPECIMEN_SURFACE
      vec3 facet = uCrystalColor * (gemstone ? 0.22 + 0.80 * hc.x : 0.32 + 0.95 * hc.x);
#else
      vec3 facet = uCrystalColor * (0.32 + 0.95 * hc.x);
#endif
      // Subtle prismatic facet dispersion and deep crystalline step shadows (avoid neon spiderweb seams).
      facet = mix(facet, mix(facet.gbr, uGlowColor, 0.22), hc.y * 0.28);
      float seamEdge = smoothstep(0.0, 0.18, vd.y - vd.x);
      facet *= 0.48 + 0.52 * seamEdge;
      albedo = mix(albedo, facet, crystalAmt);
      // Cell orientation belongs to the specimen. Keep a facet attached
      // to the rotating body even when the sun or camera is stationary.
      facetTilt = (uSurfaceFrame * (hc - 0.5)) * (1.05 * crystalAmt / uBodyScale);
      float innerVein = (1.0 - smoothstep(0.0, 0.045, vd.y - vd.x)) * smoothstep(0.32, 0.85, hc.z);
      float innerCore = pow(max(1.0 - vd.x * 1.25, 0.0), 2.5) * smoothstep(0.45, 0.9, hc.x);
      featEmit += mix(uGlowColor, uCrystalColor, 0.35) * (innerVein * 0.34 + innerCore * 0.24) * crystalAmt * (0.65 + 0.25 * sin(uTime * 1.0 + hc.z * 6.0));
    }
    if (uCity > 0.0) {
      cityMask = uCity * (1.0 - snow) * (1.0 - smoothstep(0.30, 0.58, landElev)) * (1.0 - rockAmt * 0.62) * smoothstep(0.004, 0.022, elev);
      if (cityMask > 0.01) {
        vec3 w = pow(abs(dir), vec3(6.0));
        w /= dot(w, vec3(1.0));
        vec4 cityGrid = cityPattern(dir.yz * uCityFreq, uSeedOffset.xy) * w.x
                    + cityPattern(dir.zx * uCityFreq, uSeedOffset.yz) * w.y
                    + cityPattern(dir.xy * uCityFreq, uSeedOffset.zx) * w.z;
        float hb = cityGrid.x;
        float street = cityGrid.y;
        float arterial = cityGrid.z;
        // Metropolitan hierarchy: dense luminous cores & coastal hubs tapering into quieter suburbs.
        float metro = smoothstep(-0.34, 0.54, snoise(dir * 5.2 + uSeedOffset * 0.45) * 0.65 + snoise(dir * 13.0 - uSeedOffset * 0.3) * 0.35);
        float coastHub = (1.0 - smoothstep(0.01, 0.16, landElev)) * uHasOcean;
        float density = clamp(0.28 + 0.72 * metro + 0.35 * coastHub, 0.0, 1.15);
        float park = 1.0 - smoothstep(0.07, 0.22 + 0.18 * moist + 0.12 * (1.0 - metro), hb);
        vec3 roof = mix(vec3(0.11, 0.13, 0.17), vec3(0.28, 0.29, 0.32), hb);
        roof = mix(roof, uSandColor * 0.36, 0.16);
        vec3 ground = mix(roof, albedo * 0.78, park);
        ground = mix(ground, vec3(0.045, 0.055, 0.082), street);
        albedo = mix(albedo, ground, cityMask);
        featBump += cityMask * (1.0 - street) * (1.0 - park) * (0.00045 + 0.00095 * hb * density);
        float lit = (0.24 + 0.76 * hb * hb) * (1.0 - park) * density;
        vec3 warmHub = mix(uCityColor, vec3(1.0, 0.90, 0.72), 0.35 * metro);
        float close = 1. - smoothstep(0.045, 0.28, length(fwidth(dir)) * uCityFreq);
        float roofGlow = mix(0.32, 0.050, close) * lit * (1. - street * 0.91);
        float spine = (0.065 * arterial + cityGrid.a * 1.49) * (0.42 + 0.74 * density);
        vec3 traffic = mix(vec3(1., 0.76, 0.51), uCityColor, 0.41);
        cityLight = (warmHub * (roofGlow + street * 0.038) + traffic * spine) * cityMask;
      }
    }
    if (uAlienFlora > 0.0) {
      // Sculpted alien biosphere: velvet-shaded canopies with clustered bioluminescent fungal veins in humid basins.
      float root = snoise(dir * 8.2 + uSeedOffset * 0.1);
      float basin = smoothstep(-0.15, 0.55, snoise(dir * 3.4 - uSeedOffset * 0.21));
      float trace = abs(root + 0.20 * snoise(dir * 26.0 - uSeedOffset * 0.13));
      float width = max(0.010, fwidth(trace));
      float filaments = (1.0 - smoothstep(width * 0.8, width * 2.4, trace)) * (0.30 + 0.70 * basin);
      float coverage = smoothstep(0.26, 0.64, moist) * (1.0 - rockAmt * 0.65) * (1.0 - snow);
      float strata = smoothstep(-0.35, 0.5, sin(h * 18.0 + root * 3.8));
      float canopy = coverage * uAlienFlora;
      // Temper neon saturation into deeper organic twilight tones so continents look botanical, not candy-painted.
      float lumA = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
      vec3 mutedAlb = mix(vec3(lumA), albedo, 0.74) * (0.82 + 0.18 * basin);
      vec3 upper = mix(mutedAlb, uSandColor * 0.58, strata * 0.42);
      albedo = mix(mutedAlb, upper * (0.72 + root * 0.20), canopy * 0.82);
      float shade = 1.0 - smoothstep(-0.08, 0.24, dot(up, uSunDir));
      float breathe = 0.82 + 0.18 * sin(uTime * 0.9 + basin * 5.0 + root * 3.0);
      vec3 bioCol = mix(uGlowColor, mix(uGlowColor, vec3(0.45, 0.92, 0.88), 0.35), 0.35);
      featEmit += bioCol * filaments * canopy * (0.04 + shade * 0.36) * breathe;
      featBump += filaments * canopy * 0.0012;
    }
    if (uVolcanism + uLava > 0.0) {
      // Old faults stay fixed in the basalt. Hot branches light up in
      // succession from the coast, with a cool vitreous border.
      vec3 p = dir + uSeedOffset * 0.028;
      vec3 warp = textureLod(uWeatherNoise, p * 0.84, 0.).rgb - 0.5;
      vec3 q = p + 0.052 * warp;
      vec3 grit = textureLod(uWeatherNoise, q * 7.7, 0.).rgb - 0.5;
      q += 0.0042 * grit;
      vec4 slab = textureLod(uCells, q * 1.27, 0.);
      vec4 chips = textureLod(uCells, q.zxy * 5.8 + 0.1 * warp, 0.);
      float coast = uLava * (1. - smoothstep(0., 0.23, elev));
      float activeZone = smoothstep(-0.04, 0.20, warp.r + 0.084 * coast + 0.72 * warp.b);
      float activity = min(1., uVolcanism + coast) * (0.17 + 0.83 * activeZone);
      float phase = sin(uTime * 0.88 - elev * 38. + warp.y * 15. + slab.a * 1.2);
      float gap = slab.g + 0.044 * grit.g - 0.021 * phase;
      float split = (1. - smoothstep(0.016, 0.068, gap)) * (0.41 + 0.74 * chips.a);
      float branch = (1. - smoothstep(0.017, 0.077, chips.g)) * smoothstep(0.31, 0.82, slab.z + 0.34 * n2);
      float heat = clamp((split + 0.46 * branch) * activity * (1. - snow), 0., 1.);
      albedo *= 1. - 0.51 * activity + 0.32 * (slab.a - 0.5) * uLava;
      vec3 hot = mix(vec3(1., 0.17, 0.015), uMagmaBase, uLava);
      vec3 core = mix(vec3(1., 0.64, 0.14), uLavaColor, uLava);
      featEmit += mix(hot, core, smoothstep(0.40, 0.98, heat)) * (heat * 1.63 + heat * heat * 0.84);
      featEmit += hot * (0.04 * activity + 0.12 * coast * coast) * (0.81 + 0.32 * n1);
      featBump += 0.00155 * (slab.g + 0.34 * chips.g - 0.32 * heat) * activity;
    }
  } else {
    albedo = mix(uSandColor * 0.9, uSeabedColor, smoothstep(0.0, 0.3, -elev));
    snow = 0.0;
#ifndef FLAT_SHADED
    // Caustics: sunlight focused by the waves dances over the sunlit shallow seabed.
    if (elev > -0.25 && dot(up, uSunDir) > -0.07) {
      vec3 cp = vLocalPos * 70.0;
      float t = uTime * 0.5;
      float c1 = 1.0 - abs(snoise(cp + vec3(t * 0.31, -t * 0.22, t * 0.17)));
      float c2 = 1.0 - abs(snoise(cp * 1.31 + vec3(-t * 0.27, t * 0.33, -t * 0.12) + 7.1));
      float visible = clamp(2.0 - length(fwidth(cp)) * 2.5, 0.0, 1.0);
      caustic = pow(c1 * c2, 3.0) * exp(elev * 16.0) * visible;
    }
#endif
    if (uReefs > 0.0 && elev > -0.09) {
      // Coral reefs ring the shallows.
      float depthR = -elev;
      float band = smoothstep(0.002, 0.01, depthR) * (1.0 - smoothstep(0.035, 0.085, depthR));
      float heads = smoothstep(0.42, 0.72, snoise(dir * 52.0 + uSeedOffset * 0.4) * 0.5 + 0.5 + snoise(dir * 140.0) * 0.18);
      float hue = snoise(dir * 8.0 + uSeedOffset * 0.2) * 0.5 + 0.5;
      vec3 coral = hue < 0.33 ? vec3(1.0, 0.36, 0.42) : hue < 0.66 ? vec3(1.0, 0.55, 0.2) : vec3(0.58, 0.32, 0.9);
      coral = mix(coral, vec3(0.2, 0.85, 0.7), step(0.78, fract(hue * 7.0)));
      albedo = mix(albedo, coral, band * mix(0.35, 1.0, heads) * uReefs);
    }
  }
  if (snow > 0.001) {
    vec3 snowColor = uSnowColor * 0.90;
    if (uGlacialRelief > 0.001) {
      float pressure = relief.y * (0.7 + 0.3 * n1);
      float ridge = smoothstep(0.12, 0.44, pressure + n2 * 0.10);
      float crevasse = 1.0 - smoothstep(0.0, 0.09, abs(snoise(dir * 24.0 + uSeedOffset * 0.25)));
      vec3 blueIce = snowColor * vec3(0.42, 0.74, 0.96);
      vec3 deepCrevasse = snowColor * vec3(0.22, 0.56, 0.84);
      snowColor = mix(snowColor * (0.86 + 0.12 * n2), blueIce, ridge * 0.82 * uGlacialRelief);
      snowColor = mix(snowColor, deepCrevasse, crevasse * 0.42 * uGlacialRelief);
    }
    albedo = mix(albedo, snowColor, snow);
  }

  if (uFormOn > 0.5) {
    // Where the young crust has formed: 0 where the front starts (uFormDir), 1 on the far side.
    float fn = snoise(dir * 2.1 + uSeedOffset * 0.05) * 0.55 + snoise(dir * 5.3 - uSeedOffset * 0.07) * 0.3;
    float along = clamp((1.0 - dot(dir, uFormDir)) * 0.5 + fn * 0.16, 0.0, 1.0);
    float front = uForm.x * 1.3 - 0.15;
    float crust = smoothstep(along - 0.035, along + 0.035, front);
    float age = clamp((front - along) * 2.2, 0.0, 1.0);
    // Churning magma ocean: dark convection cells between bright, flowing veins.
    float flow = uTime * 0.12;
    float m1 = fbm(dir * 2.6 + vec3(flow, -flow * 0.6, flow * 0.35) + uSeedOffset * 0.1, 4);
    float veins = pow(1.0 - abs(snoise(dir * 5.5 + vec3(0.0, flow * 1.3, flow * 0.4) + uSeedOffset * 0.07)), 6.0);
    float heat = clamp(0.36 - 0.5 * m1 + 0.6 * veins, 0.0, 1.0);
    vec3 magma = heatColor(heat) * (0.3 + 2.4 * heat * heat) * uFormGlow;
    // Fresh crust: dark basalt split by glowing cracks that cool and close.
    float k1 = 1.0 - abs(snoise(dir * 7.5 + uSeedOffset * 0.31));
    float k2 = 1.0 - abs(snoise(dir * 17.0 - uSeedOffset * 0.17));
    float cracks = smoothstep(0.88, 0.97, k1) + 0.35 * smoothstep(0.92, 0.985, k2);
    float crackHeat = cracks * uForm.y * (1.0 - 0.75 * age);
    vec3 basalt = vec3(0.05, 0.044, 0.041) * (0.75 + 0.5 * (n1 * 0.5 + 0.5));
    vec3 mineral = mix(uRockColor, uSandColor, 0.3 + 0.2 * n2) * 0.8;
    vec3 bare = mix(basalt, mineral, uForm.z * smoothstep(0.2, 1.0, age));
    // Life and the final palette spread outwards from the wet lowlands.
    float key = clamp(0.62 - moist * 0.45 + max(landElev, 0.0) * 0.6 + fn * 0.22, 0.0, 1.0);
    float alive = smoothstep(key - 0.08, key + 0.08, uForm.w * 1.2 - 0.1);
    albedo = mix(basalt * 0.5, mix(bare, albedo, alive), crust);
    featEmit *= alive * crust;
    cityLight *= alive;
    featBump *= alive;
    snow *= alive * crust;
    wet *= alive;
    caustic *= alive;
    // The open magma is fully emissive; the cooling front and the cracks glow.
    float rim = 1.0 - smoothstep(0.0, 0.045, abs(front - along));
    formGlow = magma * (1.0 - crust) + heatColor(0.55) * (crackHeat * 1.8 + rim * 1.4 * step(front, 1.1)) * crust;
  }
#endif

#ifndef FLAT_SHADED
#ifdef MOON
  float bump = (n1 * uDetailBump + featBump) * length(vMoonOffset) / uBodyScale;
#else
  float bump = (n1 * 0.6 + n2 * 0.4) * uDetailBump * (underwater ? 0.3 : 1.0) * (1.0 - snow * 0.5) + featBump;
#ifdef HEIGHT_FIELD
  if (boost > 0.0) {
    // Fade grain near boundaries between materials, where changing array layers
    // would otherwise create a fine discontinuity in the derived normal.
    float layer = 2.0;
    float strength = 1.0;
    // A polished crystal should carry minute inclusions, not the
    // parallel sand or sediment ridges of its surrounding biome.
    if (crystalAmt > 0.5) { layer = 3.0; strength = 0.41 * smoothstep(0.50, 0.56, crystalAmt); }
    else if (uAtmoOn < 0.5) layer = 4.0;
    else if (snow > 0.5) { layer = 3.0; strength = smoothstep(0.5, 0.7, snow); }
    else if (rockAmt > 0.5) { layer = 0.0; strength = smoothstep(0.5, 0.7, rockAmt); }
    else if (moist < 0.27 || underwater) { layer = 1.0; strength = underwater ? 0.3 : 1.0 - smoothstep(0.18, 0.27, moist); }
    else strength = smoothstep(0.27, 0.34, moist) * (1.0 - smoothstep(0.32, 0.5, rockAmt));
    if (crystalAmt <= 0.5) strength *= 1. - smoothstep(0.4, 0.5, crystalAmt);
    strength *= (snow > 0.5) ? 1.0 : 1.0 - smoothstep(0.32, 0.5, snow);
    float micro = materialGrain(dir, layer, boost) * strength * boost * uRise;
    bump += micro * 0.00021;
    albedo *= 1.0 + micro * 0.27;
  }
#endif
  // The waterline separates two materials. Match their relief before
  // differentiating height so adjacent pixels do not form a dark seam.
  if (uHasOcean > 0.5) bump = mix((n1 * 0.6 + n2 * 0.4) * uDetailBump * 0.3, bump, smoothstep(0., 0.009, abs(elev)));
#endif
  N = perturbNormal(P, N, bump);
#endif
  // Crystal facets each lean their own way and catch the sun.
  if (crystalAmt > 0.0) N = normalize(N + facetTilt);

  // --- lighting ---
  vec3 L = uSunDir;
  float sunDot = dot(up, L);
#ifdef MOON
  float dayMask = smoothstep(-0.02, 0.06, sunDot);
#else
  float dayMask = smoothstep(-0.07, 0.12, sunDot);
#endif
  vec3 sunLight = vec3(0.0);
  if (dayMask > 0.001) {
    float shadow = ringShadow(P) * moonShadow(P);
#ifdef MOON
    shadow *= sphereShadow(P, uPlanetCenter, uPlanetRadius, 0.01);
#else
    shadow *= sunShadowMap(vWorldPos, normalize(vWorldNormal));
#ifndef FLAT_SHADED
    shadow *= cloudShadow(P);
#endif
#endif
    sunLight = uSunColor * sunTransmittance(P) * dayMask * shadow;
#ifndef MOON
    // Subtle golden-amber twilight scatter along the planetary terminator when an atmosphere is present.
    float twilight = dayMask * (1.0 - smoothstep(0.08, 0.36, sunDot)) * uAtmoOn;
    sunLight *= mix(vec3(1.0), vec3(1.16, 0.88, 0.66), twilight * 0.45);
#endif
  }
  float diff = max(dot(N, L), 0.0);
  vec3 ambient = uAmbient * (0.12 + 0.88 * smoothstep(-0.25, 0.5, sunDot));
  ambient += vec3(0.009, 0.017, 0.042) * (1. - dayMask) * uAtmoOn;
#ifdef MOON
  vec3 toPlanet = uPlanetCenter - P;
  float area = clamp(uPlanetRadius*uPlanetRadius / max(dot(toPlanet,toPlanet),1.e-4),0.,1.);
  toPlanet = normalize(toPlanet);
  float phase = .5 - .5 * dot(toPlanet,L);
  vec3 bounce = mix(vec3(.08,.15,.31), uSkyLight * 1.4, .34);
  ambient = vec3(.022,.036,.069) + bounce * area * (.29 + 1.82*phase)
            * max(0., .18 + .82*dot(N,toPlanet));
  vec3 sky = vec3(0.0);
#else
  vec3 sky = skyLight(N, up, sunDot);
#endif
  if (uMareBasins > 0.001 && dayMask > 0.001) {
    // Bounded single-scattering term for the porous regolith. Keep the
    // terminator dim so grazing angles do not become a specular rim.
    float angle = max(dot(N, normalize(camP - P)), 0.0);
    float regolithDiffuse = 1.15 * diff / max(0.52, diff + angle);
    diff = mix(diff, regolithDiffuse, uMareBasins * 0.52);
  }
  // Baked cavity occlusion: darker valleys, slightly brighter ridges.
  vec3 col = albedo * (sunLight * diff * mix(1.0, vAO, 0.45) + (ambient + sky) * vAO);

  vec3 V = normalize(camP - P);
  vec3 H = normalize(L + V);
  if (dayMask > 0.001) {
#if !defined(MOON) && !defined(FLAT_SHADED)
    float rough = mix(0.76, 0.56, max(rockAmt * 0.5, snow * 0.75));
    rough = mix(rough, 0.28, max(wet, crystalAmt));
    float spec = boundedSunSpecular(N, V, L, rough, 0.024 + 0.055 * crystalAmt);
    if (crystalAmt > 0.0) {
      // Faceted gemstone iridescent specular fire.
      vec3 prism = 0.5 + 0.5 * cos(6.28318 * (dot(N, H) * 2.4 + vec3(0.0, 0.33, 0.67)));
      col += sunLight * mix(uCrystalColor, prism, 0.45) * spec * crystalAmt * 1.45;
    }
#else
    float spec = pow(max(dot(N, H), 0.0), 40.0) * (0.22 * snow + 0.03) + pow(max(dot(N, H), 0.0), 90.0) * (wet * 0.5 + crystalAmt * 0.55);
#endif
    col += sunLight * spec;
    col += albedo * sunLight * caustic * 1.6;
  }

#ifdef MOON
  // Formation: a freshly condensed moon still glows.
  if (uMoonHeat > 0.0) {
    float mh = 0.5 + 0.5 * snoise(vLocalPos * 3.0 + vec3(0.0, uTime * 0.2, 0.0));
    vec3 glow = heatColor(clamp(uMoonHeat * (0.55 + 0.5 * mh), 0.0, 1.0)) * (0.5 + 3.5 * uMoonHeat * uMoonHeat);
    col = mix(col, col * 0.3 + glow, smoothstep(0.0, 0.5, uMoonHeat));
  }
#else
  // Snow glitters when you get close.
  if (snow > 0.5 && uDetailBoost > 0.0) {
    float g = step(0.9975, hash13(floor(vLocalPos * 1400.0)));
    col += sunLight * g * (snow - 0.5) * 2.0 * min(uDetailBoost, 1.0) * (0.5 + pow(max(dot(N, H), 0.0), 8.0) * 2.0);
  }
  float night = 1.0 - smoothstep(-0.16, 0.05, sunDot);
  if (uVillageCount > 0 && night > 0.001 && !underwater && uLightsOn > 0.0) {
    float glow = villageGlow(dir);
    col += albedo * vec3(1.0, 0.58, 0.26) * glow * glow * night * 0.09 * lightsOn(dir);
  }
  if (uCityLights > 0.001 && !underwater && night > 0.001 && uLightsOn > 0.0) {
    float habit = smoothstep(0.3, 0.46, temp) * (1.0 - smoothstep(0.92, 1.05, temp))
      * smoothstep(0.14, 0.34, moist) * (1.0 - snow) * (1.0 - rockAmt * 0.85)
      * (1.0 - smoothstep(0.08, 0.46, elev));
    if (habit > 0.01) {
      // Coastal & lowland metropolitan clusters linked by faint arterial highways (avoids uniform polka dots).
      float coast = uHasOcean > 0.5 ? (1.0 - smoothstep(0.0, 0.14, elev)) * 0.52 : 0.0;
      float macro = snoise(dir * 5.0 + uSeedOffset) * 0.58 + snoise(dir * 12.5 + uSeedOffset.zxy * 0.7) * 0.42;
      float cluster = smoothstep(0.10, 0.72, macro + coast + uCityLights * 0.25 - 0.18);
      float cores = pow(max(snoise(dir * 68.0 + uSeedOffset * 0.3), 0.0), 3.0);
      float suburbs = pow(max(snoise(dir * 175.0 + 5.0), 0.0), 2.8) * 0.48;
      float hw = (1.0 - smoothstep(0.0, 0.055, abs(snoise(dir * 24.0 - uSeedOffset * 0.2)))) * smoothstep(0.02, 0.45, macro + coast) * 0.16;
      vec3 cCol = mix(uCityColor * vec3(1.0, 0.76, 0.52), mix(uCityColor, vec3(1.0, 0.95, 0.86), 0.4), clamp(cores * 2.2, 0.0, 1.0));
      // Distant clusters merge into city glow. At street scale the
      // buildings, road grid and lamps take over instead of giant dots.
      float scale = smoothstep(0.00055, 0.0038, length(fwidth(dir)));
      float light = (cluster * (cores * 1.12 + suburbs) + hw) * (0.26 + 3.46 * scale);
      col += cCol * habit * light * night * uCityLights * lightsOn(dir);
    }
  }
  if (streetLights > 0. && night > 0.001) {
    col += mix(uCityColor, vec3(1., 0.66, 0.29), 0.36) * streetLights * night * (1. - snow * 0.48) * lightsOn(dir);
  }
  if (cityMask > 0.0) {
    float cPeak = max(cityLight.r, max(cityLight.g, cityLight.b));
    vec3 softCity = cityLight / (1.0 + cPeak * 0.42);
    // Keep subtle arterial/beacon shimmer even in twilight shadows so ecumenopolis skylines read alive.
    float cityGlow = max(night * 1.53, (1.0 - smoothstep(-0.08, 0.42, sunDot)) * 0.28);
    col += softCity * cityGlow * lightsOn(dir);
  }
  col += featEmit;
  col += formGlow;
#endif

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createTerrainMaterial(
  shared: Record<string, THREE.IUniform>,
  quality: QualityDefines,
  opts: { flat: boolean; moon: boolean },
): THREE.ShaderMaterial {
  const uniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uBiomeLUT: { value: null },
    uMicroTerrain: { value: null },
    uLapse: { value: 0.45 },
    uMareBasins: { value: 0 },
    uImpacts: { value: 0 },
    uGlacialRelief: { value: 0 },
    uSpecimenSurface: { value: 0 },
    uAlienFlora: { value: 0 },
    uSnowColor: { value: new THREE.Color() },
    uRockColor: { value: new THREE.Color() },
    uSandColor: { value: new THREE.Color() },
    uSeabedColor: { value: new THREE.Color() },
    uDetailBump: { value: 0.0025 },
    uDetailFreq: { value: 21 },
    uCityLights: { value: 0 },
    uCityColor: { value: new THREE.Color() },
    uLava: { value: 0 },
    uLavaColor: { value: new THREE.Color() },
    uMagmaBase: { value: new THREE.Color() },
    uMoonColor: { value: new THREE.Color() },
    uVillages: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) },
    uVillageCount: { value: 0 },
    uFormOn: { value: 0 },
    uForm: { value: new THREE.Vector4(1, 0, 1, 1) },
    uFormGlow: { value: 1 },
    uFormDir: { value: new THREE.Vector3(0, 1, 0) },
    uRise: { value: 1 },
    uRiseBase: { value: 1 },
    uCivOn: { value: 1 },
    uMoonHeat: { value: 0 },
    uCrystal: { value: 0 },
    uCrystalColor: { value: new THREE.Color() },
    uGlowColor: { value: new THREE.Color() },
    uDunes: { value: 0 },
    uVolcanism: { value: 0 },
    uCity: { value: 0 },
    uCityFreq: { value: 120 },
    uCivLights: { value: 0 },
    uReefs: { value: 0 },
  };
  const defines: Record<string, string | number | boolean> = { ...quality };
  if (opts.flat) defines.FLAT_SHADED = '';
  if (opts.moon) defines.MOON = '';
  return new THREE.ShaderMaterial({
    name: opts.moon ? 'MoonMaterial' : 'TerrainMaterial',
    uniforms,
    defines,
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
}
