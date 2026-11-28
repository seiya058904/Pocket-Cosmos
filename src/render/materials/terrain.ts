/*
 * Adapted from Tiny Planet for Pocket Cosmos: scale-aware (planet-unit lighting), formation
 * time-lapse (magma, cooling crust, rising relief, spreading life), separate water line while oceans
 * flood, seeded city-light and lava patterns, lights that flicker on. See NOTICE.md.
 */
import * as THREE from 'three';
import { COMMON_GLSL } from '../shaders/common';
import { NOISE_GLSL } from '../shaders/noise';
import type { QualityDefines } from '../quality';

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
  vWorldNormal = normalize(mat3(modelMatrix) * nrm);
  vLocalPos = position;
  vData = aData;
  vAO = aAO;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${NOISE_GLSL}
${COMMON_GLSL}

uniform sampler2D uBiomeLUT;
uniform float uLapse;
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

// Incandescence: dark red → orange → yellow-white (h in 0..1), linear HDR-ready.
vec3 heatColor(float h) {
  return vec3(1.0, 0.22, 0.03) * smoothstep(0.0, 0.35, h)
       + vec3(0.0, 0.48, 0.1) * smoothstep(0.3, 0.75, h)
       + vec3(0.0, 0.25, 0.5) * smoothstep(0.7, 1.0, h);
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

#ifndef MOON
// Village squares (packed earth) and the patchwork of fields around them.
// Returns the blend weight; ground receives the colour.
float villageGround(vec3 dir, vec3 grass, float nd, out vec3 ground) {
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
    float w = max(field, plaza);
    if (w > best) {
      best = w;
      ground = mix(crop, earth, plaza);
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
  vec3 up = normalize(vWorldPos - uPlanetCenter);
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
  // Extra micro detail fades in as the camera gets close.
  float boost = clamp(uDetailBoost, 0.0, 1.0);
  if (boost > 0.0) n2 = mix(n2, n2 * 0.7 + snoise(np * 8.1 - 3.0) * 0.45, boost);
#endif
  float nd = n1 * 0.65 + n2 * 0.35;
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
  vec3 cityLight = vec3(0.0);
  vec3 featEmit = vec3(0.0);

#ifdef MOON
  float mare = vData.z;
  albedo = uMoonColor * 0.62 * mix(1.0, 0.45, mare) * (0.85 + 0.3 * (n1 * 0.5 + 0.5));
  albedo *= 1.0 + vData.w * 0.4;
#else
  float h = vData.x;
  // Climate follows the final sea level; shores, seabed and caustics follow the water line
  // (the two only differ while the oceans flood in during the formation).
  float landElev = h - uSeaLevel;
  elev = h - uWaterLevel;
  underwater = uHasOcean > 0.5 && elev < 0.0;
  temp = vData.y + uTempOffset - max(landElev, 0.0) * uLapse;
  moist = clamp(vData.z + uHumidOffset, 0.0, 1.0);

  vec2 lutUV = vec2(clamp(moist + nd * 0.06, 0.01, 0.99), clamp(temp + nd * 0.04, 0.01, 0.99));
  albedo = texture2D(uBiomeLUT, lutUV).rgb;
  albedo *= 0.9 + 0.2 * (n2 * 0.5 + 0.5);

  // Bare rock on steep slopes and mountain ridges.
  rockAmt = max(smoothstep(0.09, 0.2, slope + nd * 0.03), smoothstep(0.35, 0.85, vData.w + nd * 0.12));

  if (uVillageCount > 0 && elev > 0.0 && uCivOn > 0.0) {
    vec3 ground;
    float vg = villageGround(dir, albedo, nd, ground);
    // Fields need farmland: not too dry, cold or steep.
    vg *= smoothstep(0.08, 0.16, moist) * smoothstep(0.2, 0.3, temp) * (1.0 - smoothstep(0.12, 0.22, slope));
    albedo = mix(albedo, ground, vg * (1.0 - rockAmt) * uCivOn);
  }
  albedo = mix(albedo, uRockColor * (0.85 + 0.3 * (n1 * 0.5 + 0.5)), rockAmt);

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

  // --- Pocket Cosmos surface features (each skipped when its amount is 0) ---
  if (!underwater) {
    if (uDunes > 0.0) {
      float sandy = smoothstep(0.5, 0.64, temp) * (1.0 - smoothstep(0.16, 0.36, moist)) * (1.0 - rockAmt) * (1.0 - snow) * uDunes;
      if (sandy > 0.01) {
        float warpD = snoise(dir * 2.7 + uSeedOffset * 0.13);
        float crest = 1.0 - abs(snoise(dir * vec3(5.0, 12.0, 5.0) * (uDetailFreq / 21.0) + uSeedOffset * 0.21 + warpD * 0.7));
        float big = pow(crest, 3.0);
        float ripple = sin(dot(dir, vec3(0.83, 0.21, 0.52)) * 240.0 * (uDetailFreq / 21.0) + warpD * 9.0 + snoise(dir * 23.0) * 2.0);
        albedo *= 1.0 + sandy * (0.22 * big - 0.08 + 0.05 * ripple);
        featBump += sandy * (big * 0.0045 + ripple * 0.0005);
      }
    }
    if (uCrystal > 0.0) {
      crystalAmt = uCrystal * (0.5 + 0.5 * max(rockAmt, smoothstep(0.04, 0.25, landElev))) * (1.0 - snow * 0.6);
      vec3 cid;
      vec2 vd = voronoi3(dir * uDetailFreq * 0.42 + uSeedOffset * 0.05, cid);
      vec3 hc = hash33(cid + 7.0);
      vec3 facet = uCrystalColor * (0.3 + 1.0 * hc.x);
      facet = mix(facet, facet.gbr, hc.y * 0.3);
      // Dark seams between facets.
      facet *= 0.55 + 0.45 * smoothstep(0.0, 0.2, vd.y - vd.x);
      albedo = mix(albedo, facet, crystalAmt);
      facetTilt = (hc - 0.5) * 0.9 * crystalAmt;
      featEmit += uGlowColor * (1.0 - smoothstep(0.0, 0.06, vd.y - vd.x)) * crystalAmt * (0.5 + 0.3 * sin(uTime * 1.1 + hc.z * 6.0));
    }
    if (uCity > 0.0) {
      cityMask = uCity * (1.0 - snow) * (1.0 - smoothstep(0.32, 0.6, landElev)) * (1.0 - rockAmt * 0.6) * smoothstep(0.004, 0.02, elev);
      if (cityMask > 0.01) {
        vec3 ad = abs(dir);
        vec2 uv = ad.x > ad.y && ad.x > ad.z ? dir.yz / ad.x : (ad.y > ad.z ? dir.xz / ad.y : dir.xy / ad.z);
        vec2 g = uv * uCityFreq;
        vec2 cell = floor(g);
        vec2 f = fract(g);
        float hb = hash12(cell + uSeedOffset.xy);
        float street = 1.0 - smoothstep(0.07, 0.11, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
        vec2 G = fract(uv * uCityFreq * 0.125);
        float hwy = 1.0 - smoothstep(0.014, 0.024, min(min(G.x, 1.0 - G.x), min(G.y, 1.0 - G.y)));
        float park = step(hb, 0.06 + 0.12 * smoothstep(0.3, 0.8, moist));
        vec3 roof = mix(vec3(0.2, 0.21, 0.23), vec3(0.42, 0.4, 0.37), hash12(cell * 1.7 + 3.1));
        roof = mix(roof, uSandColor * 0.5, 0.15);
        float px = length(fwidth(g));
        float detail = clamp(1.6 - px * 2.2, 0.0, 1.0);
        vec3 ground = mix(roof * (0.75 + 0.5 * hb), albedo * 0.9, park);
        ground = mix(ground, vec3(0.13, 0.13, 0.15), max(street, hwy));
        ground = mix(mix(vec3(0.24, 0.235, 0.23), albedo, 0.12), ground, detail);
        albedo = mix(albedo, ground, cityMask);
        featBump += cityMask * detail * (1.0 - max(street, hwy)) * (1.0 - park) * (0.0003 + 0.0011 * hb);
        float lit = step(0.22, hb) * (1.0 - park) * (0.45 + 0.55 * hash12(floor(g * 4.0) + 1.3));
        cityLight = uCityColor * lit * (1.0 - street) * 0.8 + vec3(1.0, 0.82, 0.55) * hwy * 1.7 + uCityColor * street * 0.3;
        cityLight = mix(uCityColor * 0.5, cityLight, detail) * cityMask;
      }
    }
    if (uVolcanism > 0.0) {
      float region = smoothstep(-0.15, 0.4, snoise(dir * 2.2 + uSeedOffset.yzx * 0.15));
      float f1 = 1.0 - abs(snoise(dir * 15.0 + uSeedOffset * 0.6));
      float f2 = 1.0 - abs(snoise(dir * 39.0 - uSeedOffset * 0.3));
      float vg = (smoothstep(0.935, 0.995, f1) + 0.5 * smoothstep(0.95, 0.995, f2)) * region * uVolcanism * (1.0 - snow);
      albedo *= 1.0 - 0.5 * region * uVolcanism;
      featEmit += vec3(1.0, 0.3, 0.05) * vg * (1.9 + 0.6 * sin(uTime * 1.2 + f1 * 9.0));
    }
  }

  if (underwater) {
    albedo = mix(uSandColor * 0.9, uSeabedColor, smoothstep(0.0, 0.3, -elev));
    snow = 0.0;
#ifndef FLAT_SHADED
    // Caustics: sunlight focused by the waves dances over the shallow seabed.
    vec3 cp = vLocalPos * 70.0;
    float t = uTime * 0.5;
    float c1 = 1.0 - abs(snoise(cp + vec3(t * 0.31, -t * 0.22, t * 0.17)));
    float c2 = 1.0 - abs(snoise(cp * 1.31 + vec3(-t * 0.27, t * 0.33, -t * 0.12) + 7.1));
    float visible = clamp(2.0 - length(fwidth(cp)) * 2.5, 0.0, 1.0);
    caustic = pow(c1 * c2, 3.0) * exp(elev * 16.0) * visible;
#endif
    if (uReefs > 0.0) {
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
  albedo = mix(albedo, uSnowColor, snow);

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
  // Moons are small on screen: low-frequency bump only, to avoid aliasing.
  float bump = n1 * uDetailBump;
#else
  float bump = (n1 * 0.6 + n2 * 0.4) * uDetailBump * (underwater ? 0.3 : 1.0) * (1.0 - snow * 0.5) + featBump;
#endif
  N = perturbNormal(P, N, bump);
#endif
  // Crystal facets each lean their own way and catch the sun.
  if (crystalAmt > 0.0) N = normalize(N + facetTilt);

  // --- lighting ---
  vec3 L = uSunDir;
  float sunDot = dot(up, L);
  float dayMask = smoothstep(-0.07, 0.12, sunDot);
  float shadow = ringShadow(P) * moonShadow(P);
#ifdef MOON
  shadow *= sphereShadow(P, uPlanetCenter, uPlanetRadius, 0.01);
  dayMask = smoothstep(-0.02, 0.06, sunDot);
#else
  shadow *= sunShadowMap(vWorldPos, normalize(vWorldNormal));
#ifndef FLAT_SHADED
  shadow *= cloudShadow(P);
#endif
#endif
  vec3 sunLight = uSunColor * sunTransmittance(P) * dayMask * shadow;
  float diff = max(dot(N, L), 0.0);
  vec3 ambient = uAmbient * (0.12 + 0.88 * smoothstep(-0.25, 0.5, sunDot));
#ifdef MOON
  // Planetshine: faint light reflected from the planet onto the moon's night side.
  vec3 toPlanet = normalize(uPlanetCenter - P);
  ambient = uAmbient * 0.25 + vec3(0.03, 0.045, 0.07) * max(dot(N, toPlanet), 0.0);
#endif
#ifdef MOON
  vec3 sky = vec3(0.0);
#else
  vec3 sky = skyLight(N, up, sunDot);
#endif
  // Baked cavity occlusion: darker valleys, slightly brighter ridges.
  vec3 col = albedo * (sunLight * diff * mix(1.0, vAO, 0.45) + (ambient + sky) * vAO);

  vec3 V = normalize(camP - P);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 40.0) * (0.22 * snow + 0.03) + pow(max(dot(N, H), 0.0), 90.0) * (wet * 0.5 + crystalAmt * 0.55);
  col += sunLight * spec;
  col += albedo * sunLight * caustic * 1.6;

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
      * (1.0 - smoothstep(0.08, 0.5, elev));
    if (habit > 0.01) {
      // Pocket Cosmos: the cluster layout follows the seed (upstream used a fixed offset).
      float cluster = smoothstep(0.0, 0.6, snoise(dir * 4.5 + uSeedOffset) * 0.6 + snoise(dir * 11.0 + uSeedOffset.zxy * 0.7) * 0.4 + uCityLights * 0.35 - 0.15);
      float dots = pow(max(snoise(dir * 90.0), 0.0), 2.2) + 0.6 * pow(max(snoise(dir * 230.0 + 5.0), 0.0), 2.5);
      col += uCityColor * habit * cluster * dots * night * uCityLights * 9.0 * lightsOn(dir);
    }
  }
  if (uCivLights > 0.0 && uVillageCount > 0 && night > 0.001 && !underwater) {
    // Towns and cities spill light into their surroundings.
    float near = 0.0;
    for (int i = 0; i < 16; i++) {
      if (i >= uVillageCount) break;
      float d = length(dir - uVillages[i].xyz) / uVillages[i].w;
      near = max(near, 1.0 - smoothstep(0.15, 2.6, d));
    }
    if (near > 0.0) {
      float dots = pow(max(snoise(dir * 120.0 + uSeedOffset), 0.0), 1.5) + 0.5 * pow(max(snoise(dir * 310.0), 0.0), 2.0);
      col += uCityColor * near * near * dots * night * uCivLights * 7.0 * (1.0 - snow * 0.8) * lightsOn(dir);
    }
  }
  if (cityMask > 0.0 && night > 0.001) col += cityLight * night * 2.2 * lightsOn(dir);
  col += featEmit;
  if (uLava > 0.001) {
    float nearLava = 1.0 - smoothstep(0.0, 0.22, elev);
    float crack = 1.0 - abs(snoise(dir * 34.0 + uSeedOffset * 0.37 + vec3(0.0, uTime * 0.01, 0.0)));
    float glow = smoothstep(0.9, 0.995, crack) * nearLava;
    col += uLavaColor * glow * uLava * 1.4;
  }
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
    uLapse: { value: 0.45 },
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
