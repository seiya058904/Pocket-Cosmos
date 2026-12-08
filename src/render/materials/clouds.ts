/* Adapted for Pocket Cosmos: scale-aware (planet-unit lighting), formation and new surface features. See NOTICE.md. */
import * as THREE from 'three';
import { COMMON_GLSL } from '../shaders/common';
import { NOISE_GLSL } from '../shaders/noise';
import type { QualityDefines } from '../quality';

const VERT = /* glsl */ `
uniform float uRadius;
varying vec3 vWorldPos;
varying vec3 vLocalDir;
#ifdef FLAT_SHADED
flat varying vec3 vFaceDir;
#endif

void main() {
  vec3 dir = normalize(position);
  vec4 wp = modelMatrix * vec4(dir * uRadius, 1.0);
  vWorldPos = wp.xyz;
  vLocalDir = dir;
#ifdef FLAT_SHADED
  vFaceDir = dir;
#endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${NOISE_GLSL}
${COMMON_GLSL}

uniform float uRadius;
uniform vec3 uCloudColor;
uniform float uCirrus;
uniform float uLayerOpacity;
uniform float uIridescence;
uniform float uNearFade;

varying vec3 vWorldPos;
varying vec3 vLocalDir;
#ifdef FLAT_SHADED
flat varying vec3 vFaceDir;
#endif

void main() {
#ifdef FLAT_SHADED
  // One density sample per triangle: chunky, toy-like clouds.
  vec3 dir = normalize(vFaceDir);
#else
  vec3 dir = normalize(vLocalDir);
#endif
#ifdef CIRRUS
  // Sparse, high streaks stretched along the wind (east-west), only in some regions.
  float lat = abs(dir.y);
  if (lat >= 0.98) discard;
  vec3 q = dir * uCloudScale * 0.8 + uCloudOffset * 1.3;
  float region = smoothstep(0.1, 0.6, snoise(q * 0.5 + 31.0) * 0.5 + 0.5 + (uCirrus - 0.5) * 0.6);
  if (region < 0.004) discard;
  vec3 w = vec3(snoise(q * 1.1 + vec3(uCloudTime * 0.5, 0.0, 0.0)), snoise(q * 1.1 + 7.0), snoise(q * 1.1 - 3.0));
  float n = fbm((q + w * 0.35) * vec3(1.4, 6.0, 1.4), 4);
  float d = smoothstep(0.58, 0.85, n * 0.5 + 0.5 + uCirrus * 0.12) * region * (1.0 - smoothstep(0.6, 0.98, lat));
  d *= 0.4 + 0.6 * uCirrus;
  float dSmooth = d;
#else
  vec2 dd = cloudFieldDual(dir, CLOUD_OCTAVES, uDetailBoost);
  float d = dd.x;
  float dSmooth = dd.y;
#endif
#ifdef FLAT_SHADED
  d = step(0.35, d);
  dSmooth = d;
#endif
  if (d < 0.004) discard;

  vec3 P = toPlanetUnits(vWorldPos);
  vec3 camP = toPlanetUnits(cameraPosition);
  vec3 up = normalize(vWorldPos - uPlanetCenter);
  // Thin wisps are lit almost flat (light diffuses through them); thick clouds get relief.
  float thickness = smoothstep(0.15, 0.85, d);
  vec3 N = up;
#if defined(FLAT_SHADED)
  N = faceNormal(vWorldPos, up);
  thickness = 0.6;
#elif !defined(CIRRUS)
  N = normalize(mix(up, perturbNormal(P, up, dSmooth * 0.016), thickness));
#endif
  vec3 L = uSunDir;
  float sunDot = dot(up, L);
  float dayMask = smoothstep(-0.2, 0.1, sunDot);
  vec3 sunLight = dayMask > 0.001
    ? uSunColor * sunTransmittance(P) * dayMask * ringShadow(P) * moonShadow(P)
    : vec3(0.0);
  float wrap = smoothstep(-0.2, 0.6, sunDot);
  float diff = mix(0.55, 0.25, thickness) * wrap + max(dot(N, L), 0.0) * mix(0.45, 0.75, thickness);
  float thick = mix(1.0, 0.78, smoothstep(0.6, 1.0, d));
#if !defined(FLAT_SHADED) && !defined(CIRRUS) && CLOUD_OCTAVES > 4
  if (d > 0.06 && dayMask > 0.05) {
    vec3 localLight = normalize(mat3(uCloudInvMatrix) * L);
    vec3 tangent = localLight - dir * dot(localLight, dir);
    float len = length(tangent);
    if (len > 0.01) {
      float stepLen = mix(0.020, 0.042, 1.0 - clamp(sunDot, 0.0, 1.0));
      float ahead = cloudFieldDual(normalize(dir + tangent * (stepLen / len)), 2, 0.0).y;
      thick *= 1.0 - clamp((ahead - dSmooth * 0.34) * (0.34 + thickness * 0.16), 0.0, 0.4);
    }
  }
#endif
  vec3 ambient = uAmbient * (0.15 + 0.85 * smoothstep(-0.3, 0.5, sunDot));
  vec3 col = uCloudColor * 0.82 * (sunLight * diff * thick + ambient * 0.6);

  vec3 V = normalize(camP - P);
  float camDist = distance(camP, P);
  float nearAlpha = 1.0;
  if (uNearFade > 0.0) {
    nearAlpha = smoothstep(uNearFade * 0.32, uNearFade * 1.15, camDist);
    // Soften grazing intersections and gently open a misty viewing window right below the scout craft.
    float altGap = abs(length(camP - toPlanetUnits(uPlanetCenter)) - uRadius);
    float shellSoft = smoothstep(0.004, 0.055, altGap + abs(dot(up, V)) * 0.08);
    float underWindow = mix(0.28, 1.0, smoothstep(uNearFade * 0.65, uNearFade * 1.85, camDist));
    nearAlpha *= mix(0.22, 1.0, shellSoft) * underWindow;
    if (nearAlpha < 0.004) discard;
  }
  if (!gl_FrontFacing) {
    // Underside of clouds seen from low altitude: soft sky bounce and warm sun transmission.
    col = mix(col, uCloudColor * (sunLight * (0.28 + 0.34 * max(sunDot, 0.0)) + ambient * 0.95), 0.55);
  }
  if (dayMask > 0.001) {
    float fwd = pow(max(dot(-V, L), 0.0), 6.0) * (1.0 - d * 0.7);
    col += sunLight * fwd * 0.68;
  }

  if (uIridescence > 0.0) {
    // Subtle stratospheric nacreous sheen (tamed at grazing angles to prevent neon rainbow blowout).
    float ndv = abs(dot(N, V));
    vec3 irid = 0.5 + 0.5 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + d * 1.9 + ndv * 1.2 + uCloudTime * 1.6));
    float edge = (1.0 - smoothstep(0.22, 0.78, d)) * dayMask * smoothstep(0.08, 0.45, ndv);
    col = mix(col, col * mix(vec3(1.0), irid * 1.24, 0.65), uIridescence * edge * 0.68);
  }
  col = min(col, vec3(1.85));
  gl_FragColor = vec4(col, clamp(d * uCloudOpacity * uLayerOpacity * nearAlpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createCloudMaterial(
  shared: Record<string, THREE.IUniform>,
  quality: QualityDefines,
  opts: { cirrus: boolean },
): THREE.ShaderMaterial {
  const defines: Record<string, string | number | boolean> = { ...quality };
  if (opts.cirrus) defines.CIRRUS = '';
  return new THREE.ShaderMaterial({
    name: opts.cirrus ? 'CirrusMaterial' : 'CloudMaterial',
    uniforms: {
      ...shared,
      uRadius: { value: 1.07 },
      uCloudColor: { value: new THREE.Color(1, 1, 1) },
      uCirrus: { value: 0.3 },
      uLayerOpacity: { value: 1 },
      uIridescence: { value: 0 },
      uNearFade: { value: 0 },
    },
    defines,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
