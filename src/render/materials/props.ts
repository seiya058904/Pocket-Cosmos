/* Adapted for Pocket Cosmos: scale-aware (planet-unit lighting), formation and new surface features. See NOTICE.md. */
import * as THREE from 'three';
import { COMMON_GLSL } from '../shaders/common';
import { VOLUME_NOISE_GLSL } from '../shaders/noise';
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
#ifndef PUFF
varying vec3 vModel;
varying vec3 vModelNormal;
varying vec3 vLocalView;
flat varying float vInstance;
#endif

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
  vInstance = ih;
  vModel = position;
  vModelNormal = normal;
  vLocalView = transpose(mat3(modelMatrix) * mat3(instanceMatrix)) * (cameraPosition - wp.xyz);
#endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
${COMMON_GLSL}

uniform vec3 uWoodColor;
uniform vec3 uWindowColor;
uniform vec3 uWindowGlow;
uniform vec3 uStoneColor;
uniform vec3 uAccentColor;
uniform vec3 uPuffColor;
uniform vec3 uMetalColor;
uniform vec3 uBoneColor;
uniform vec3 uVolcanoHeat;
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
#ifndef PUFF
varying vec3 vModel;
varying vec3 vModelNormal;
varying vec3 vLocalView;
flat varying float vInstance;
#endif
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
  ambient += vec3(0.014, 0.024, 0.055) * (1. - smoothstep(-0.21, 0.04, sunDot)) * uAtmoOn;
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
  else if (part == 3 || part == 13) base = uWindowColor;
  else if (part == 6) base = uStoneColor;
  else if (part == 8) base = vTint2 * 0.3;
  else if (part == 9 || part == 10) base = vTint;
  else if (part == 12) base = uMetalColor;
  else if (part == 14) base = uBoneColor;
  else if (part == 16) base = vTint;
  else if (part == 19) base = vTint2 * vec3(0.95, 0.77, 0.61);
  else if (part == 18) base = vec3(0.055, 0.218, 0.094);
  else base = uAccentColor;

  float ao = vAO * mix(0.62, 1.0, smoothstep(0.0, 0.3, vHeight));
  float footprint = length(fwidth(vModel));
  float detail = 1. - smoothstep(0.054, 0.18, footprint);
  vec3 model = vModel + vInstance * 8.;
  if (vFoliage > 0.5) {
    // Coloured clusters within each canopy, darker waxy leaves at its
    // base, lime or amber edges where the sun can transmit through.
    vec4 leaves = textureLod(uCells, model * vec3(1.6, 2.8, 1.6), 0.);
    float grain = smoothstep(0.22, 0.52, leaves.r + 0.19 * leaves.b);
    float crown = smoothstep(0.21, 1.1, vHeight);
    base *= mix(vec3(0.52, 0.66, 0.63), vec3(0.97, 0.94, 0.88), crown);
    base *= 0.89 + (leaves.b * 0.45 - grain * 0.25) * detail;
    base += vec3(0.074, 0.051, 0.004) * crown * leaves.a * detail;
  } else if (part == 2) {
    // Cool enamel and warm masonry in alternate neighbourhoods.
    base *= mix(vec3(0.77, 0.85, 0.94), vec3(1., 0.89, 0.73), vInstance);
    float joints = abs(fract(vHeight * 23.) - 0.5);
    base *= 1. - 0.11 * (1. - smoothstep(0.028, 0.083, joints)) * (1. - smoothstep(0.005, 0.024, footprint));
  } else if (part == 19) {
    float axis = abs(vModelNormal.x) > abs(vModelNormal.z) ? vModel.z : vModel.x;
    vec2 stone = vec2(axis * 7.4, vHeight * 15.1515);
    stone.x += floor(stone.y) * 0.5;
    float block = hash12(floor(stone) + vInstance * 42.);
    vec2 edge = abs(fract(stone) - 0.5);
    float mortar = smoothstep(0.436, 0.49, max(edge.x, edge.y));
    float dust = textureLod(uWeatherNoise, model * 5.6, 0.).r;
    base *= (0.6 + 0.48 * block - 0.32 * mortar * detail + 0.43 * (dust - 0.5));
  } else if (part == 5 || part == 0) {
    float bark = textureLod(uWeatherNoise, model * vec3(3.1, 0.36, 3.1), 0.).b;
    base *= 0.96 + (bark - 0.5) * 1.03 * detail;
  } else if (part == 6 || part == 1) {
    vec2 mineral = textureLod(uWeatherNoise, model * vec3(1.4, 2.4, 1.4), 0.).rg - 0.5;
    base *= 0.91 + detail * (0.31 * mineral.r + 0.39 * mineral.g);
  }
  float NdotL = dot(N, L);
  float diff = max(NdotL, 0.0);
  // Foliage scatters light around the crown: softer wrap and light shining through the leaves.
  if (vFoliage > 0.5) diff = diff * 0.8 + 0.2 * smoothstep(-0.5, 0.5, NdotL);
  vec3 col = base * (sunLight * diff * mix(0.7, 1.0, ao) + (sky + ambient) * ao);
  vec3 H = normalize(L + V);
  if (vFoliage > 0.5) {
    float through = pow(max(dot(-V, L), 0.0), 3.0) * 0.5 + 0.1 * smoothstep(-0.2, 0.5, -NdotL);
    col += base * base * 1.04 * sunLight * through * ao;
  } else if (part == 1) {
    // A faint sheen on roofs, rocks and cacti.
    col += sunLight * pow(max(dot(N, H), 0.0), 24.0) * 0.05;
  }
  float glowNight = 1.0 - smoothstep(-0.2, 0.1, sunDot);
  if (part == 8) {
    // Glow bulbs and mushroom gills. Each colony has a separate pulse.
    float pulse = 0.77 + 0.23 * sin(uTime * 1.6 + vHeight * 7.0 + vInstance * 13.0);
    float veins = textureLod(uCells, model * 1.3, 0.).g;
    pulse *= 0.62 + 0.84 * smoothstep(0.0, 0.26, veins);
    col += vTint2 * (1.2 + 2.0 * glowNight) * pulse;
  } else if (part == 9) {
    // Trace short refracted chords through a mineral inclusion field in
    // model space. Inclusions slide behind the cuts as the camera orbits.
    vec3 internal = refract(-normalize(vLocalView), normalize(vModelNormal), 0.654);
    float ndv = clamp(dot(N, V), 0., 1.);
    float fres = pow(1. - ndv, 3.);
    vec3 ray = model + internal * 0.057;
    vec3 dye = 0.5 + 0.5 * cos(6.28318 * (vec3(0., 0.33, 0.67) + ndv * 0.84 + ray.y * 0.78 + vInstance));
    vec3 axis = vec3(ray.x - ray.y * 0.22, ray.y, ray.z + ray.y * 0.17);
    vec3 prism = textureLod(uCells, axis * vec3(1.42, 0.247, 1.03), 0.).rgb;
    vec3 seam = textureLod(uCells, (ray + internal * 0.113) * 3.82, 0.).rgb;
    float inclusion = (1. - smoothstep(0.023, 0.068, seam.g)) * detail;
    float glow = smoothstep(0.2, 0.64, prism.r) * (0.45 + 0.55 * prism.b);
    float flash = (1. - smoothstep(0.006, 0.032, abs(prism.g - 0.052))) * prism.b;
    vec3 tint = mix(base * base * 0.65, base * 0.94 + 0.11 * dye, glow * 0.81 + 0.12);
    col = tint * (sunLight * (0.18 + diff * 0.39) + (sky + ambient) * ao);
    vec3 reflected = reflect(-V, N);
    float band = smoothstep(-0.23, 0.09, dot(reflected, up));
    vec3 scatter = mix(vTint2, vec3(0.8, 0.97, 1.), 0.148);
    col += scatter * (0.027 + 0.22 * glow + 0.61 * fres + 0.24 * flash + 0.079 * inclusion)
         * (0.43 + glowNight * 0.68 + vHeight * 0.39);
    col += sunLight * (mix(dye, vec3(1.), 0.36) * (0.093 * band + 0.24 * fres)
         + pow(max(dot(N, H), 0.0), 124.) * 1.63);
  } else if (part == 10) {
    float ndv = clamp(dot(N, V), 0., 1.);
    vec3 veil = textureLod(uWeatherNoise, model * vec3(1.12, 2.58, 0.91), 0.).rgb - 0.5;
    vec3 seams = textureLod(uCells, model * vec3(1.32, 0.66, 1.25) + veil * 0.13, 0.).rgb;
    float line = abs(sin(vHeight * 17. + 1.7 * veil.y + vModel.x * 3.65));
    float bands = (1. - smoothstep(0., 0.16, line)) * detail;
    float fractures = 1. - smoothstep(0.01, 0.084, seams.g);
    float ice = smoothstep(0.12, 0.85, 1. - vHeight + 0.45 * veil.r - vModelNormal.y * 0.56);
    col *= mix(vec3(0.98), vec3(0.22, 0.63, 0.88), ice * (0.56 + 0.56 * seams.r));
    col += vec3(0.046, 0.21, 0.29) * (0.56 * fractures + 0.39 * bands) * (0.37 + dayMask);
    col += sunLight * vec3(0.55, 0.82, 1.0) * pow(max(dot(-V, L), 0.0), 3.0) * 0.45;
    col += sunLight * pow(max(dot(N, H), 0.0), 60.0) * 0.6;
    col += (sky + ambient) * vec3(0.6, 0.85, 1.0) * pow(1.0 - ndv, 3.0) * 0.9;
  } else if (part == 16 || part == 17) {
    vec3 churn = textureLod(uWeatherNoise, model * 0.72, 0.).rgb - 0.5;
    vec3 q = model + 0.045 * churn;
    vec4 rock = textureLod(uCells, q * 1.02, 0.);
    vec3 broken = textureLod(uCells, q * 5.77, 0.).rgb;
    float a = atan(vModel.z, vModel.x);
    float radius = length(vModel.xz);
    float phase = a * 3. + 0.38 * sin(a * 7. + radius * 8.) + 0.97 * churn.r + 0.45 * churn.b;
    float channels = abs(sin(phase));
    float crack = 1. - smoothstep(0.01, 0.094, rock.g + 0.04 * churn.b);
    float lava = 1. - smoothstep(0.024, 0.21, channels * (0.36 + 1.76 * radius));
    float flow = 0.63 + 0.26 * sin(radius * 22. - uTime * 2.36 + rock.b * 2.) + 0.39 * churn.b;
    float pressure = 1. - smoothstep(0.26, 1., radius);
    float heat = (lava * 0.93 + crack * 0.42 + exp(-channels * 6.) * 0.13) * pressure * flow;
    if (part == 17) {
      float boiling = textureLod(uWeatherNoise, q * 2.3 - vec3(0., 0.12 * uTime, 0.), 0.).r;
      heat = 0.21 + boiling * 1.07 + 0.46 * crack;
    }
    float grain = 0.68 + 0.44 * rock.b + 0.59 * (broken.r - 0.42) * detail;
    col *= grain * (1. - 0.39 * crack) * mix(0.33, 0.89, smoothstep(-0.18, 0.53, vHeight));
    col += uVolcanoHeat * (0.094 * pressure * pressure + 1.73 * heat)
         + sqrt(uVolcanoHeat) * vec3(1., 1.18, 0.77) * (heat * heat * 1.78);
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
  if (part == 13) {
    vec3 face = abs(vModelNormal);
    float axis = face.x > face.z ? vModel.z : vModel.x;
    float depth = abs(face.x > face.z ? vModel.x : vModel.z);
    float level = vHeight * (depth < 0.21 ? 9.09091 : 5.26316);
    float colIndex = axis * (depth < 0.21 ? 16.7 : 12.2) + 0.5;
    vec2 room = vec2(floor(colIndex), floor(level - 0.33)) + vec2(73., 3.71) * vInstance;
    float lit = hash12(room);
    float roomTone = hash12(room.yx + 7.);
    float reveal = 1. - smoothstep(0.018, 0.076, footprint);
    float mullion = abs(fract(colIndex) - 0.5);
    float glass = 1. - smoothstep(0.343, 0.417, mullion);
    float blind = 1. - smoothstep(0., 0.27, abs(fract(colIndex) - 0.28));
    vec3 skyPane = mix(vec3(0.18, 0.34, 0.51), vec3(0.075, 0.14, 0.26), vInstance);
    float skyRef = smoothstep(-0.34, 0.83, dot(reflect(-V, N), up));
    vec3 window = skyPane * (0.23 + 0.66 * skyRef + 0.32 * roomTone);
    window *= (sunLight * (0.16 + 0.45 * diff) + sky + 1.3 * ambient);
    window += sunLight * boundedSunSpecular(N, V, L, 0.32, 0.18);
    float night = 1. - smoothstep(-0.17, 0.25, sunDot);
    vec3 warm = mix(vec3(1.12, 0.48, 0.185), vec3(1.15, 0.892, 0.52), roomTone);
    vec3 bulb = roomTone > 0.81 ? vec3(0.36, 0.78, 1.12) : warm;
    float signal = smoothstep(0.25, 0.75, lit) * (0.47 + 0.66 * roomTone);
    float lamp = mix(0.35, signal * (1. - 0.31 * blind), reveal);
    window += bulb * lamp * night * vLight * 1.28;
    vec3 post = vTint2 * (sunLight * 0.62 * diff + (sky + ambient) * ao + night * vec3(.052, .023, .015));
    col = mix(post, window, mix(0.86, glass, reveal));
  } else if (part == 20) {
    float pattern = 0.7 + 0.3 * sin(uTime * 1.2 + vHeight * 16.);
    col = vec3(0.034, 0.53, 0.63) * (sunLight * diff * 0.63 + (0.21 + glowNight * 0.94) * pattern);
  } else if (part == 15) {
    float wink = 0.5 + 0.5 * sin(uTime * 3.7 + vInstance * 6.28);
    col = vec3(1., 0.091, 0.018) * (0.39 + 3.7 * smoothstep(0.72, 0.98, wink));
  } else if (part == 3) {
    // Glass reflects the sky and catches the sun; lights warm up gracefully at twilight.
    float fres = 0.06 + 0.94 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    col = mix(col, sky * 1.35 + ambient, fres * 0.82);
    col += sunLight * pow(max(dot(N, H), 0.0), 140.0) * 0.95;
    float night = 1.0 - smoothstep(-0.16, 0.14, sunDot);
    col = mix(col, uWindowGlow * (0.72 + vInstance * 1.29), night * vLight);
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
      uMetalColor: { value: new THREE.Color(PROP_COLORS.metal) },
      uBoneColor: { value: new THREE.Color(PROP_COLORS.bone) },
      uVolcanoHeat: { value: new THREE.Color(1., 0.092, 0.018) },
    },
    defines,
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
}
