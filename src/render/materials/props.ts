/* Adapted for Pocket Cosmos: scale-aware (planet-unit lighting), formation and new surface features. See NOTICE.md. */
import * as THREE from 'three';
import { COMMON_GLSL } from '../shaders/common';
import { NOISE_GLSL } from '../shaders/noise';
import { PROP_COLORS } from '../propGeometry';
import type { QualityDefines } from '../quality';

const VERT = /* glsl */ `
attribute float aPart;
attribute float aAO;
attribute float aSway;
#ifndef PUFF
attribute vec3 aTint2;
// Formation: when this instance starts to grow (0..0.75 of the growth phase).
attribute float aBirth;
#endif
uniform float uTime;
uniform float uWind;
// Formation: 0 = nothing grown … 1 = everything at full size (skips the growth code).
uniform float uGrow;
uniform float uLightsOn;
varying vec3 vWorldPos;
varying float vLight;
varying vec3 vNormal;
varying float vPart;
varying float vAO;
varying float vHeight;
varying float vFoliage;
varying vec3 vTint;
varying vec3 vTint2;

// Ease-out with a small overshoot: props pop up and settle.
float growth(float birth) {
  float k = clamp((uGrow - birth) / 0.25, 0.0, 1.0) - 1.0;
  return 1.0 + 2.2 * k * k * k + 1.2 * k * k;
}

void main() {
  vec3 pos = position;
  // Wind: each instance sways with its own phase; tips move more than trunks (aSway).
  vec3 ip = instanceMatrix[3].xyz;
  float phase = dot(ip, vec3(31.7, 17.9, 23.3)) * 9.0;
  float t = uTime;
  vec2 gust = vec2(sin(t * 1.7 + phase) + 0.4 * sin(t * 3.3 + phase * 1.7), cos(t * 1.3 + phase * 0.8));
  gust *= 0.6 + 0.4 * sin(t * 0.35 + phase * 0.1);
  pos.xz += gust * aSway * uWind;

  float ih = fract(sin(dot(ip, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  if (uGrow < 1.0) {
#ifdef PUFF
    float birth = ih * 0.75;
#else
    float birth = aBirth;
#endif
    pos *= growth(birth);
  }
  // Windows light up house by house as night lights come on (with a brief flicker).
  vLight = 1.0;
  if (uLightsOn < 1.0) {
    float h2 = fract(ih * 7.31 + 0.17) * 0.85;
    float on = smoothstep(h2, h2 + 0.05, uLightsOn);
    float flick = step(0.35, fract(sin(uTime * 29.0 + h2 * 151.0) * 4375.85));
    vLight = on * mix(flick, 1.0, smoothstep(h2 + 0.05, h2 + 0.13, uLightsOn));
  }

  vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vPart = aPart;
  vAO = aAO;
  vHeight = position.y;
  vFoliage = step(0.5, aPart) * step(aPart, 1.5) * step(0.01, aSway);
#ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
#else
  vTint = vec3(1.0);
#endif
#ifdef PUFF
  vTint2 = vec3(1.0);
#else
  vTint2 = aTint2;
#endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${NOISE_GLSL}
${COMMON_GLSL}

uniform vec3 uWoodColor;
uniform vec3 uWindowColor;
uniform vec3 uWindowGlow;
uniform vec3 uStoneColor;
uniform vec3 uAccentColor;
uniform vec3 uPuffColor;
uniform vec3 uSmokeColor;
uniform vec3 uMetalColor;
uniform vec3 uBoneColor;
// Puffs closer to the camera than this dissolve (screen-door), so a camera flying among the
// clouds can see past them. 0 = off.
uniform float uNearFade;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vPart;
varying float vAO;
varying float vHeight;
varying float vFoliage;
varying vec3 vTint;
varying vec3 vTint2;
varying float vLight;

void main() {
  vec3 N = normalize(vNormal);
  vec3 P = toPlanetUnits(vWorldPos);
  vec3 camP = toPlanetUnits(cameraPosition);
  vec3 up = normalize(vWorldPos - uPlanetCenter);
  vec3 L = uSunDir;
  vec3 V = normalize(camP - P);
  float sunDot = dot(up, L);
  vec3 ambient = uAmbient * (0.15 + 0.85 * smoothstep(-0.25, 0.5, sunDot));
  // Sky light: bright from above, dimmer bounce from below.
  vec3 sky = skyLight(N, up, sunDot);

#ifdef PUFF
  // Puffy clouds: bright, softly wrapped light, lit a little past the terminator.
  float dayMask = smoothstep(-0.1, 0.12, sunDot);
  // Puffs cast sun shadows but don't sample the shadow map themselves: they drift between
  // shadow-map updates, which would make self-shadowing flicker.
  vec3 sunLight = uSunColor * sunTransmittance(P) * dayMask * ringShadow(P) * moonShadow(P);
  float wrap = max(dot(N, L), 0.0) * 0.6 + 0.4 * smoothstep(-0.4, 0.8, dot(N, L));
  // Shading fades out towards the terminator so twilight puffs stay soft.
  float diff = mix(0.45, wrap, smoothstep(0.0, 0.3, sunDot));
  float ao = vAO;
  vec3 col = uPuffColor * 0.78 * (sunLight * diff * mix(0.75, 1.0, ao) + (sky * 0.8 + ambient * 1.4) * ao);
  // Stay below the bloom threshold: thin, bright cloud edges would otherwise glow and flicker.
  col = min(col, vec3(1.7));
  if (uNearFade > 0.0) {
    float keep = smoothstep(uNearFade * 0.52, uNearFade, distance(camP, P));
    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (dither >= keep) discard;
  }
#else
#ifdef ORBITAL
  // In orbit: lit unless the planet itself is in the way.
  float dayMask = sphereShadow(P, uPlanetCenter, uPlanetRadius, 0.012);
  float shadow = moonShadow(P);
#else
  float dayMask = smoothstep(-0.07, 0.12, sunDot);
  float shadow = ringShadow(P) * moonShadow(P) * cloudShadow(P) * sunShadowMap(vWorldPos, N);
#endif
  vec3 sunLight = uSunColor * sunTransmittance(P) * dayMask * shadow;

  int part = int(vPart + 0.5);
  vec3 base;
  if (part == 0) base = uWoodColor;
  else if (part == 1) base = vTint;
  else if (part == 2 || part == 5) base = vTint2;
  else if (part == 3) base = uWindowColor;
  else if (part == 6) base = uStoneColor;
  else if (part == 8) base = vTint2 * 0.3;
  else if (part == 9 || part == 10) base = vTint;
  else if (part == 11) base = uSmokeColor;
  else if (part == 12) base = uMetalColor;
  else if (part == 14) base = uBoneColor;
  else base = uAccentColor;

  float ao = vAO * mix(0.62, 1.0, smoothstep(0.0, 0.3, vHeight));
  float NdotL = dot(N, L);
  float diff = max(NdotL, 0.0);
  // Foliage scatters light around the crown: softer wrap and light shining through the leaves.
  if (vFoliage > 0.5) diff = diff * 0.8 + 0.2 * smoothstep(-0.5, 0.5, NdotL);
  vec3 col = base * (sunLight * diff * mix(0.7, 1.0, ao) + (sky + ambient) * ao);
  vec3 H = normalize(L + V);
  if (vFoliage > 0.5) {
    float through = pow(max(dot(-V, L), 0.0), 3.0) * 0.5 + 0.1 * smoothstep(-0.2, 0.5, -NdotL);
    col += base * base * 1.6 * sunLight * through * ao;
  } else if (part == 1) {
    // A faint sheen on roofs, rocks and cacti.
    col += sunLight * pow(max(dot(N, H), 0.0), 24.0) * 0.05;
  }
  float glowNight = 1.0 - smoothstep(-0.2, 0.1, sunDot);
  if (part == 8) {
    // Lava, glow bulbs, mushroom gills: emissive, brightest at night, gently pulsing.
    float pulse = 0.85 + 0.15 * sin(uTime * 1.6 + vHeight * 7.0 + vTint.r * 13.0);
    col += vTint2 * (1.2 + 2.0 * glowNight) * pulse;
  } else if (part == 9) {
    // Crystal: deep faceted gemstone refraction, subtle spectral dispersion and glowing heart.
    float ndv = max(dot(N, V), 0.0);
    float fres = pow(1.0 - ndv, 2.6);
    vec3 irid = 0.5 + 0.5 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + ndv * 1.45 + vHeight * 0.9));
    vec3 deepCore = base * base * 0.75;
    col = mix(deepCore * (sunLight * (0.35 + 0.65 * diff) + (sky + ambient) * 0.8), col * mix(vec3(1.0), irid * 1.45, 0.55), 0.42 + 0.58 * fres);
    col += sunLight * pow(max(dot(N, H), 0.0), 110.0) * 1.45;
    col += vTint2 * (0.18 + 0.76 * glowNight) * (0.32 + 0.68 * fres) * (0.45 + 0.55 * smoothstep(0.0, 1.15, vHeight));
  } else if (part == 10) {
    // Ice: bright rims, light shining through thin edges, a crisp glint.
    float ndv = max(dot(N, V), 0.0);
    col += sunLight * vec3(0.55, 0.82, 1.0) * pow(max(dot(-V, L), 0.0), 3.0) * 0.45;
    col += sunLight * pow(max(dot(N, H), 0.0), 60.0) * 0.6;
    col += (sky + ambient) * vec3(0.6, 0.85, 1.0) * pow(1.0 - ndv, 3.0) * 0.9;
  } else if (part == 11) {
    // Smoke and ash: soft wrapped light, warmed from below by the crater.
    col = base * (sunLight * (0.3 + 0.7 * smoothstep(-0.4, 0.9, NdotL)) + (sky + ambient) * 1.3) * ao;
    col += vec3(1.0, 0.36, 0.08) * (1.0 - smoothstep(0.75, 1.15, vHeight)) * 0.25 * (0.4 + glowNight);
  } else if (part == 12) {
    // Architectural & orbital steel: darker podium base, cool specular crown.
    col *= mix(0.74, 1.06, smoothstep(0.0, 0.85, vHeight));
    col += sunLight * pow(max(dot(N, H), 0.0), 64.0) * 0.55;
  }
  if (part == 0 || part == 2 || part == 6) {
    // Grounded architectural podium shadow & warm dusk window spill on facades.
    if (part == 2) col *= mix(0.78, 1.04, smoothstep(0.0, 0.75, vHeight));
    float dusk = 1.0 - smoothstep(-0.18, 0.12, sunDot);
    col += base * vec3(1.0, 0.58, 0.26) * dusk * 0.08 * vLight;
  }
  if (part == 3) {
    // Glass reflects the sky and catches the sun; lights warm up gracefully at twilight.
    float fres = 0.06 + 0.94 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    col = mix(col, sky * 1.35 + ambient, fres * 0.82);
    col += sunLight * pow(max(dot(N, H), 0.0), 140.0) * 0.95;
    float night = 1.0 - smoothstep(-0.16, 0.14, sunDot);
    col = mix(col, uWindowGlow * 2.55, night * vLight);
  }
#endif

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SHADOW_VERT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uPlanetCenter;
uniform float uOffset;
uniform float uGrow;
attribute float aShade;
attribute float aBirth;
varying float vShade;
varying float vDay;

void main() {
  mat4 m = modelMatrix * instanceMatrix;
  vec3 base = (m * vec4(0.0, position.y, 0.0, 1.0)).xyz;
  vec3 lp = position;
  if (uGrow < 1.0) {
    // The disc grows with its prop (same easing as the prop material).
    float k = clamp((uGrow - aBirth) / 0.25, 0.0, 1.0) - 1.0;
    float g = 1.0 + 2.2 * k * k * k + 1.2 * k * k;
    lp.xz *= g;
  }
  vec4 wp = m * vec4(lp, 1.0);
  vec3 up = normalize(base - uPlanetCenter);
  float sunDot = dot(up, uSunDir);
  // The shadow falls away from the sun, further when the sun is low.
  float s = length(m[0].xyz);
  wp.xyz -= (uSunDir - up * sunDot) * s * uOffset;
  vDay = smoothstep(-0.02, 0.3, sunDot);
  vShade = aShade;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHADOW_FRAG = /* glsl */ `
uniform float uStrength;
varying float vShade;
varying float vDay;

void main() {
  gl_FragColor = vec4(0.0, 0.0, 0.0, smoothstep(0.0, 0.4, vShade) * uStrength * (0.35 + 0.65 * vDay));
}
`;

/**
 * Contact shadows under props: soft dark discs, nudged away from the sun. With a sun shadow map
 * they only add a little ambient occlusion where props meet the ground.
 */
export function createPropShadowMaterial(shared: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'PropShadowMaterial',
    uniforms: {
      uSunDir: shared.uSunDir,
      uPlanetCenter: shared.uPlanetCenter,
      uStrength: { value: 0.75 },
      uOffset: { value: 0.35 },
      uGrow: { value: 1 },
    },
    vertexShader: SHADOW_VERT,
    fragmentShader: SHADOW_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
}

export function createPropMaterial(
  shared: Record<string, THREE.IUniform>,
  quality: QualityDefines,
  opts: { puff: boolean; orbital?: boolean },
): THREE.ShaderMaterial {
  const defines: Record<string, string | number | boolean> = { ...quality };
  if (opts.puff) defines.PUFF = '';
  if (opts.orbital) defines.ORBITAL = '';
  return new THREE.ShaderMaterial({
    name: opts.puff ? 'CloudPuffMaterial' : opts.orbital ? 'OrbitalMaterial' : 'PropMaterial',
    uniforms: {
      ...shared,
      uWind: { value: 0.02 },
      uWoodColor: { value: new THREE.Color(PROP_COLORS.wood) },
      uWindowColor: { value: new THREE.Color(PROP_COLORS.window) },
      uWindowGlow: { value: new THREE.Color(PROP_COLORS.windowGlow) },
      uStoneColor: { value: new THREE.Color(PROP_COLORS.stone) },
      uAccentColor: { value: new THREE.Color(PROP_COLORS.accent) },
      uPuffColor: { value: new THREE.Color('#ffffff') },
      uNearFade: { value: 0 },
      uGrow: { value: 1 },
      uSmokeColor: { value: new THREE.Color(PROP_COLORS.smoke) },
      uMetalColor: { value: new THREE.Color(PROP_COLORS.metal) },
      uBoneColor: { value: new THREE.Color(PROP_COLORS.bone) },
    },
    defines,
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
}
