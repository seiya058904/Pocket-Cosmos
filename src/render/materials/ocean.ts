/* Adapted for Pocket Cosmos: scale-aware (planet-unit lighting), formation and new surface features. See NOTICE.md. */
import * as THREE from 'three';
import { COMMON_GLSL } from '../shaders/common';
import { VOLUME_NOISE_GLSL } from '../shaders/noise';
import { HEIGHT_FIELD_GLSL } from '../shaders/heightField';
import type { QualityDefines } from '../quality';
import { SWELL_GLSL, WATER_GLSL } from '../shaders/water';

const VERT = /* glsl */ `
#ifndef OCEAN_SPHERE
attribute vec4 aData;
varying vec4 vData;
#endif
uniform float uOceanRadius;
#ifdef OCEAN_SPHERE
${SWELL_GLSL}
uniform float uDetailBoost;
uniform float uWaves;
uniform float uLava;
uniform float uTime;
uniform float uSeaIceBias;
uniform float uHeightFieldRelief;
uniform vec3 uSeedOffset;
varying float vSwellLevel;
#endif
varying vec3 vWorldPos;
varying vec3 vLocalDir;

void main() {
  vec3 dir = normalize(position);
  float radius = uOceanRadius;
#ifdef OCEAN_SPHERE
  vSwellLevel = 0.;
  if (uDetailBoost > 0.42 && uWaves > 0.0 && uLava < 0.5 && uSeaIceBias >= 0.0) {
    vec4 phase = swellPhase(dir + uSeedOffset * 0.13, uTime);
    float h = dot(sin(phase), vec4(0.0010, 0.00062, 0.00046, 0.00037));
    float swell = smoothstep(0.42, 1.0, uDetailBoost) * h * uWaves;
    radius += swell;
    vSwellLevel = swell / max(0.022, uHeightFieldRelief);
  }
#endif
  vec4 wp = modelMatrix * vec4(dir * radius, 1.0);
  vWorldPos = wp.xyz;
  vLocalDir = dir;
#ifndef OCEAN_SPHERE
  vData = aData;
#endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
${COMMON_GLSL}
${HEIGHT_FIELD_GLSL}

uniform vec3 uShallow;
uniform vec3 uDeep;
uniform float uClarity;
uniform float uFoam;
uniform float uWaves;
uniform float uGlow;
uniform float uLava;
uniform vec3 uIceColor;
uniform vec3 uSkyTint;
uniform float uShoreGlow;
uniform float uOpenOceanFlow;
uniform float uSeaIceBias;
uniform vec3 uGlowColor;
${SWELL_GLSL}
${WATER_GLSL}

varying vec3 vWorldPos;
varying vec3 vLocalDir;
#ifndef OCEAN_SPHERE
varying vec4 vData;
#else
varying float vSwellLevel;
#endif

void main() {
  vec3 dir = normalize(vLocalDir);
#ifdef OCEAN_SPHERE
  // Carry the actual vertex swell to the waterline. Foam and clearance
  // must rise with a crest and recede with a trough on the same frame.
  float depth = uWaterLevel + vSwellLevel - sampleHeightField(dir).x;
  if (depth < -0.012) discard;
#elif defined(HEIGHT_FIELD)
  float meshDepth = uWaterLevel - vData.x;
  float depth = uWaterLevel - sampleHeightField(dir).x;
  // Where the two surfaces disagree let the real terrain win the depth
  // test, with a narrow overlap preventing holes along a receding coast.
  if (depth < -0.006 && meshDepth < -0.004) discard;
#else
  float depth = uWaterLevel - vData.x;
  if (depth < -0.004) discard;
#endif
  float dz = max(depth, 0.0);
  float depthSpan = fwidth(depth);
  float footprint = length(fwidth(dir));
  vec3 P = toPlanetUnits(vWorldPos);
  vec3 camP = toPlanetUnits(cameraPosition);
  vec3 up = normalize(vWorldPos - uPlanetCenter);
  vec3 V = normalize(camP - P);
  vec3 L = uSunDir;
  float sunDot = dot(up, L);
  float dayMask = smoothstep(-0.07, 0.12, sunDot);
  vec3 sunLight = vec3(0.0);
  float shadowSky = 0.0;
  if (dayMask > 0.001) {
#ifdef FLAT_SHADED
    float shadow = ringShadow(P) * moonShadow(P);
#else
    float shadow = cloudShadow(P) * ringShadow(P) * moonShadow(P);
#endif
    float occlusion = sunShadowMap(vWorldPos, up);
    shadowSky = (1. - occlusion) * dayMask * shadow * uAtmoOn;
    shadow *= occlusion;
    sunLight = uSunColor * sunTransmittance(P) * dayMask * shadow;
  }
  vec3 ambient = uAmbient * (0.12 + 0.88 * smoothstep(-0.25, 0.5, sunDot));
  float NdotL = max(sunDot, 0.0);

  if (uLava > 0.5) {
    vec3 col = caldera(dir, up, P, V, dz, footprint, sunLight, ambient);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Sea ice where it is cold (for tidally locked worlds, freezes across the anti-stellar hemisphere).
  // Evaluate before wave/flow/foam work so solid sea-ice sheets skip liquid water shading entirely.
#ifdef OCEAN_SPHERE
  float baseTemp = (1.0 - pow(abs(dir.y), 1.6)) + uTempOffset + uSeaIceBias;
  float temp = (uTidalLock <= 0.001 && baseTemp > uSnowLine + 0.16)
    ? baseTemp
    : baseTemp + snoise(dir * 2.8 + uSeedOffset * 0.17) * 0.12;
#else
  float temp = vData.y + uTempOffset + uSeaIceBias;
#endif
  if (uTidalLock > 0.001) {
    float eyeTemp = clamp(0.56 + sunDot * 0.64, -0.25, 1.18) + uTempOffset + uSeaIceBias;
    temp = mix(temp, eyeTemp, uTidalLock);
  }
  float ice = 0.0;
  if (temp < uSnowLine + 0.03) {
    float iceN = snoise(dir * 26.0) * 0.6 + snoise(dir * 70.0) * 0.4;
    ice = 1.0 - smoothstep(uSnowLine - 0.06, uSnowLine - 0.01, temp + iceN * 0.035);
  }

  vec3 N = up;
  vec3 col = vec3(0.0);
  float alpha = 1.0;
  float deepT = 1.0;

  float crest = 0.0;
  float resolvedSlope = 0.0;
  float filament = 0.0;
  if (ice < 0.999) {
#ifdef FLAT_SHADED
    N = faceNormal(vWorldPos, up);
#else
    if (uWaves > 0.001 && (dayMask > 0.001 || uGlow + uShoreGlow > 0.001)) {
      N = seaNormal(dir, footprint, uWaves, crest, resolvedSlope);
    }
#endif

    // Water body colour: absorption with depth.
#ifdef FLAT_SHADED
    // Two clean tones (coastal shelf / open sea) suit the faceted look better than gradients.
    deepT = smoothstep(0.03, 0.09, dz);
#else
    deepT = 1.0 - exp(-dz * 7.0);
#endif
    vec3 water = mix(uShallow, uDeep, deepT);
    if (uGlow > 0.001) {
      // Temper candy-bright alien sea hues into deeper jewel-toned oceans while keeping night bioluminescence vivid.
      float lumW = dot(water, vec3(0.2126, 0.7152, 0.0722));
      float satW = max(water.r, max(water.g, water.b)) - min(water.r, min(water.g, water.b));
      water = mix(water, mix(vec3(lumW * 0.86), water * 0.76, 0.72), smoothstep(0.22, 0.62, satW) * clamp(uGlow * 2.4, 0.0, 0.65));
    }
#ifndef FLAT_SHADED
    // Sand banks follow submerged contours of this mesh. Let individual
    // ridges merge into a turquoise shelf when they fall below a pixel.
    float shelf = smoothstep(0.004, 0.034, dz) * (1.0 - smoothstep(0.045, 0.155, dz));
    float bank = sin(dz * 114.0 + 1.2 * sin(dot(dir, vec3(21.0, -9.0, 13.0)) + uSeedOffset.x));
    float shoal = shelf * (0.30 + 0.16 * bank * (1.0 - smoothstep(0.009, 0.038, depthSpan)));
    water = mix(water, uShallow * vec3(0.74, 1.26, 1.15), shoal);
    water = seaTint(dir, dz, water, shelf, uOpenOceanFlow, filament);
#endif
    float waveLight = clamp(mix(NdotL, dot(N, L), 0.28 + 0.48 * resolvedSlope), 0., 1.);
    col = water * (sunLight * (0.25 + 0.75 * waveLight) + ambient + skyLight(up, up, sunDot) * 0.5);

    // Fresnel reflection of the sky: paler towards the horizon, deeper overhead; warm twilight near terminator.
    float twilight = smoothstep(-0.08, 0.12, sunDot) * (1.0 - smoothstep(0.08, 0.36, sunDot)) * uAtmoOn;
    float fres = 0.025 + 0.975 * pow(1.0 - clamp(dot(mix(up, N, 0.6 + 0.31 * resolvedSlope), V), 0.0, 1.0), 4.8);
    vec3 R = reflect(-V, N);
    float elevR = dot(R, up);
    vec3 skyCol = mix(uSkyTint, vec3(1.0, 0.72, 0.46), twilight * 0.42);
    vec3 skyRefl = skyCol * mix(1.62, 0.42, smoothstep(-0.05, 0.45, elevR)) * (dayMask * 0.69 + 0.015);
    // A broader strip of warm sky follows the sun down to the sea.
    float glancing = pow(max(0., dot(R, L)), 8.);
    skyRefl += uSunColor * mix(vec3(0.42, 0.46, 0.55), vec3(1.1, 0.43, 0.18), twilight)
               * (0.21 + twilight * 0.4) * glancing * smoothstep(-0.14, 0.08, sunDot);
#if CLOUD_OCTAVES >= 4
    // A reflected ray can sample the same weather as the sky and its shadow.
    // Suppress negative slopes on a rough sea before intersecting the shell.
    if (uWeatherMapped && uDetailBoost > 0.01 && elevR > 0.0) {
      vec3 refRay = normalize(mix(reflect(-V, up), R, 0.57));
      vec2 cloudDist = raySphere(P, refRay, uPlanetCenter, uCloudRadius);
      vec3 local = mat3(uCloudInvMatrix) * (P - uPlanetCenter + max(0., cloudDist.y) * refRay);
      float reflected = weatherSample(local).r * uCloudOpacity * min(1., uDetailBoost);
      skyRefl += sunLight * (0.42 + glancing * 0.88) * reflected * smoothstep(0., 0.18, elevR);
    }
#endif
    // Open water still receives diffuse skylight under a cloud. Keep
    // the shoreline, true night and ring eclipses out of this fill.
    col += shadowSky * deepT * (water * .32 + skyCol * .049);
    col = mix(col, skyRefl, fres * 0.79);
    // With the sun out of the reflection cone the surface should still
    // read as moving water. Light leaks through the thinner wave tops.
    float facet = dot(N - up, L - 0.65 * V);
    float back = smoothstep(0.06, 0.57, crest - 1.75 * facet);
    col *= 1. + resolvedSlope * (0.45 * facet + 0.18 * crest * uWaves);
    vec3 scatter = mix(uShallow, vec3(0.65, 0.88, 0.97), 0.25);
    col += scatter * (sunLight + skyLight(up, up, sunDot)) * (0.089 * uWaves * resolvedSlope * back);

    if (dayMask > 0.001) {
      vec3 glintTint = mix(vec3(1.0), vec3(1.35, 0.76, 0.49), twilight * 0.72);
      float shine = sunGlitter(N, V, L, uWaves, resolvedSlope);
      col += sunLight * glintTint * shine;
    }

    // Shoreline foam.
#ifdef FLAT_SHADED
    alpha = mix(0.82, 1.0, deepT);
#else
    alpha = 1.0 - exp(-dz * mix(42.0, 5.0, uClarity));
    alpha = max(alpha, fres * 0.9);
#endif
    if (uFoam > 0.001) {
#ifndef FLAT_SHADED
      // Wind tears bright flecks off the steeper crests. Resolve them only
      // at a distance where they remain stable under the moving camera.
      float spray = uFoam * uWaves * smoothstep(0.52, 0.96, crest) * resolvedSlope * resolvedSlope;
      if (spray > 0.001) {
        float lace = textureLod(uWeatherNoise, dir * 34. - vec3(uTime * 0.061, 0., 0.), 0.).g;
        spray *= smoothstep(0.2, 0.78, lace);
        col += vec3(0.67, 0.89, 0.94) * (sunLight + ambient) * spray * 0.31;
        alpha = max(alpha, 0.52 * spray);
      }
#endif
      float zone = 1.0 - smoothstep(0.0, 0.02, dz);
      if (zone > 0.0) {
        float resolved = 1.0 - smoothstep(0.003, 0.013, footprint);
        float fn = resolved > 0.0 ? snoise(dir * 140.0 + vec3(0.0, uTime * 0.25, 0.0)) * resolved : 0.0;
        float bands = sin(dz * 260.0 + uTime * 1.8 + fn * 2.2) * 0.5 + 0.5;
        float lace = smoothstep(0.64, 0.96, bands * zone + fn * 0.2) * zone;
        float waterline = 1.0 - smoothstep(0.0, 0.008, dz);
        // A crest travels toward decreasing depth. Its broken edge is
        // resolved in flight, averaged at museum scale.
        float crest = 0.5 + 0.5 * cos(dz * 460.0 + uTime * 2.1 + fn * 2.6);
        lace = mix(0.16 * zone, max(lace, smoothstep(0.76, 1.0, crest) * zone),
          resolved * (1.0 - smoothstep(0.002, 0.009, depthSpan)));
        float foam = max(lace * 0.86, waterline * (0.48 + 0.32 * fn)) * uFoam;
        vec3 foamColor = vec3(0.85, 0.91, 0.93) * (sunLight * (0.4 + 0.6 * NdotL) + ambient);
        col = mix(col, foamColor, foam);
        alpha = max(alpha, foam);
      }
    }
  }

  if (ice > 0.0) {
    vec3 iceCol = packIce(dir, up, P, V, footprint, sunLight, ambient);
    col = mix(col, iceCol, ice);
    alpha = mix(alpha, 1.0, ice);
  }

  // Optional bioluminescence (alien oceans).
  if (uGlow > 0.001) {
    float night = 1.0 - smoothstep(-0.2, 0.1, sunDot);
    float pulse = 0.75 + 0.25 * sin(uTime * 0.8 + snoise(dir * 9.0) * 4.0);
    float plankton = filament * 0.58 + smoothstep(0.29, 0.87, crest) * resolvedSlope;
    col += uShallow * uGlow * (0.11 + night * 0.89) * (1.2 - deepT + plankton) * pulse * 1.6;
  }
  if (uShoreGlow > 0.001) {
    // Bioluminescent surf: glowing wave bands along every shore, strongest at night.
    float night = 1.0 - smoothstep(-0.2, 0.1, sunDot);
    float zone = 1.0 - smoothstep(0.0, 0.05, dz);
    float fn = snoise(dir * 90.0 + vec3(0.0, uTime * 0.2, 0.0));
    float bands = smoothstep(0.35, 1.0, sin(dz * 170.0 + uTime * 1.5 + fn * 2.5) * 0.5 + 0.5);
    vec3 g = uGlowColor * zone * (0.3 + 0.7 * bands) * (0.12 + night * 0.88) * uShoreGlow * 2.6;
    col += g;
    alpha = max(alpha, clamp(dot(g, vec3(0.3, 0.5, 0.2)), 0.0, 1.0));
  }

  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createOceanMaterial(
  shared: Record<string, THREE.IUniform>,
  quality: QualityDefines,
  opts: { flat: boolean },
): THREE.ShaderMaterial {
  const defines: Record<string, string | number | boolean> = { ...quality };
  if (opts.flat) defines.FLAT_SHADED = '';
  return new THREE.ShaderMaterial({
    name: 'OceanMaterial',
    uniforms: {
      ...shared,
      uOceanRadius: { value: 1 },
      uOpenOceanFlow: { value: 0 },
      uSeaIceBias: { value: 0 },
      uShallow: { value: new THREE.Color() },
      uDeep: { value: new THREE.Color() },
      uClarity: { value: 0.6 },
      uFoam: { value: 0.6 },
      uWaves: { value: 0.5 },
      uGlow: { value: 0 },
      uLava: { value: 0 },
      uIceColor: { value: new THREE.Color(0.85, 0.92, 1.0) },
      uSkyTint: { value: new THREE.Color() },
      uShoreGlow: { value: 0 },
      uGlowColor: { value: new THREE.Color() },
    },
    defines,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: true,
  });
}
