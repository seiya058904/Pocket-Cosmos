import { OPTICAL_DEPTH_GLSL } from '../opticalDepth';
import { WEATHER_GLSL } from './weather';

/**
 * Adapted for Pocket Cosmos: scale-aware planet units, shadow-map fade. See NOTICE.md.
 * Shared GLSL: uniforms common to all planet materials plus helpers for atmospheric
 * transmittance, cloud density, and shadows from clouds, rings, moons and the planet.
 * Requires VOLUME_NOISE_GLSL to be included first.
 */
export const COMMON_GLSL = /* glsl */ `
#define PI 3.14159265359

uniform float uTime;
uniform float uDetailBoost;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uSkyLight;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
// Pocket Cosmos: the body may be drawn at any uniform scale. Radii, scale heights, moon and ring
// uniforms stay in planet units (radius 1 at scale 1); world positions are converted first.
uniform float uBodyScale;
uniform mat3 uSurfaceFrame;
vec3 toPlanetUnits(vec3 worldPos) {
  return uPlanetCenter + (worldPos - uPlanetCenter) / uBodyScale;
}

// atmosphere
uniform float uAtmoOn;
uniform float uAtmoInner;
uniform float uAtmoOuter;
uniform vec3 uBetaR;
uniform vec3 uBetaM;
uniform float uScaleR;
uniform float uScaleM;

// climate
uniform float uSeaLevel;
uniform float uHasOcean;
uniform float uTempOffset;
uniform float uHumidOffset;
uniform float uSnowLine;
// Pocket Cosmos: the current water line (differs from uSeaLevel only while oceans flood in during
// the formation), a per-seed offset for large-scale patterns, and the night-lights progress.
uniform float uWaterLevel;
uniform vec3 uSeedOffset;
uniform float uLightsOn;
uniform float uTidalLock;

// clouds
uniform float uCloudRadius;
uniform mat4 uCloudInvMatrix;
uniform float uCloudCoverage;
uniform float uCloudScale;
uniform float uCloudTime;
uniform float uCloudOpacity;
uniform float uCloudShadow;
uniform vec3 uCloudOffset;
uniform vec4 uStorms[4];
// Pocket Cosmos: one giant cyclone (xyz = cloud-local direction, w = strength × hemisphere; 0 = none).
uniform vec4 uGreatStorm;

// rings
uniform float uRingOn;
uniform vec3 uRingNormal;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uRingOpacity;
uniform sampler2D uRingTex;

// moons (xyz = world position, w = radius)
uniform int uMoonCount;
uniform vec4 uMoons[4];

vec2 raySphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float cc = dot(oc, oc) - r * r;
  float h = b * b - cc;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

${OPTICAL_DEPTH_GLSL}

// Sunlight colour filter after travelling through the atmosphere to point p.
vec3 sunTransmittance(vec3 p) {
  if (uAtmoOn < 0.5) return vec3(1.0);
  vec3 rel = p - uPlanetCenter;
  float r = length(rel);
  float thickness = uAtmoOuter - uAtmoInner;
  if (thickness <= 1e-5) return vec3(1.0);
  if (r < uAtmoOuter) {
    float layer = shellLayer(thickness / max(uAtmoInner, 1e-4));
    float mu = dot(rel, uSunDir) / max(r, 1e-6);
    vec2 path = solarDepth(max(r, uAtmoInner), uAtmoInner, thickness, layer, mu);
    return exp2(-1.44269504 * (uBetaR * path.x + uBetaM * 1.1 * path.y));
  }
  vec2 t = raySphere(p, uSunDir, uPlanetCenter, uAtmoOuter);
  float t0 = max(t.x, 0.0);
  float t1 = t.y;
  if (t1 <= t0) return vec3(1.0);
  float stepLen = (t1 - t0) / float(SUN_STEPS);
  float odR = 0.0;
  float odM = 0.0;
  for (int i = 0; i < SUN_STEPS; i++) {
    vec3 s = rel + uSunDir * (t0 + stepLen * (float(i) + 0.5));
    float h = max(length(s) - uAtmoInner, 0.0);
    odR += exp(-h / uScaleR);
    odM += exp(-h / uScaleM);
  }
  return exp(-(uBetaR * odR + uBetaM * 1.1 * odM) * stepLen);
}

// Sun shadow map (terrain, props and puffy clouds), sampled with hardware PCF.
// n is the geometric normal of the receiving surface.
#if defined(SUN_SHADOWS) && SUN_SHADOWS > 0
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
// x: one texel in uv, y: one texel in world units
uniform vec2 uShadowTexel;
// 0 = map not drawn this frame (not the stage's hero, or mid-formation) … 1 = fully used.
uniform float uShadowOn;
// p is a WORLD position: the map is rendered in world space.
float sunShadowMap(vec3 p, vec3 n) {
  if (uShadowOn <= 0.0) return 1.0;
  float ndl = dot(n, uSunDir);
  // Surfaces turned (almost) away from the sun get no direct light anyway, and there the depth
  // comparisons are unreliable: they would sparkle as the planet turns. Fade the map out.
  float use = smoothstep(0.0, 0.15, ndl);
  if (use <= 0.0) return 1.0;
  // Push the lookup off the surface, further at grazing angles.
  float offset = uShadowTexel.y * (1.0 + 2.5 * (1.0 - ndl));
  vec4 sc = uShadowMatrix * vec4(p + n * offset, 1.0);
  vec3 c = sc.xyz * 0.5 + 0.5;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float z = c.z - 0.0004;
  float o = uShadowTexel.x;
  // Four neighbouring linear comparisons cover five texels per axis,
  // with weights (1-f, 1, 1, 1, f) for sub-texel offset f. Pair the
  // shoulders and use one centre tap. This retains the box filter with
  // nine lookups instead of sixteen on hardware with bilinear PCF.
  vec2 grid = c.xy / o;
  vec2 f = fract(grid);
  vec2 lo = 2.0 - f, hi = 1.0 + f;
  vec2 mid = (floor(grid) + .5) * o;
  vec2 a = mid + (-2.0 + 1.0 / lo) * o;
  vec2 b = mid + (1.0 + f / hi) * o;
  vec3 col = vec3(lo.x, 1., hi.x);
  vec3 row = vec3(lo.y, 1., hi.y);
  vec3 shadow;
  shadow.x = dot(col, vec3(textureLod(uShadowMap,vec3(a, z),0.),
                           textureLod(uShadowMap,vec3(mid.x, a.y, z),0.),
                           textureLod(uShadowMap,vec3(b.x, a.y, z),0.)));
  shadow.y = dot(col, vec3(textureLod(uShadowMap,vec3(a.x, mid.y, z),0.),
                           textureLod(uShadowMap,vec3(mid, z),0.),
                           textureLod(uShadowMap,vec3(b.x, mid.y, z),0.)));
  shadow.z = dot(col, vec3(textureLod(uShadowMap,vec3(a.x, b.y, z),0.),
                           textureLod(uShadowMap,vec3(mid.x, b.y, z),0.),
                           textureLod(uShadowMap,vec3(b, z),0.)));
  return mix(1.0, dot(row, shadow) / 16.0, use * uShadowOn);
}
#else
float sunShadowMap(vec3 p, vec3 n) {
  return 1.0;
}
#endif

// Light from the sky dome: strongest on surfaces facing up, fading out through twilight.
vec3 skyLight(vec3 N, vec3 up, float sunDot) {
  float day = smoothstep(-0.18, 0.3, sunDot);
  return uSkyLight * day * (0.55 + 0.45 * dot(N, up));
}

// Bounded microfacet highlight for painted mineral surfaces. Fade at the
// horizon and keep sub-pixel peaks out of the highlight's energy budget.
float boundedSunSpecular(vec3 N, vec3 V, vec3 L, float rough, float f0) {
  float lit = max(dot(N, L), 0.0);
  float facing = max(dot(N, V), 0.0);
  vec3 bisector = L + V;
  float lens = dot(bisector, bisector);
  if (lit <= 0.0 || facing <= 0.0 || lens < 1.0e-5) return 0.0;
  vec3 H = bisector * inversesqrt(lens);
  float nh = max(dot(N, H), 0.0);
  float vh = clamp(dot(V, H), 0.0, 1.0);
  float alpha = rough * rough;
  float a2 = alpha * alpha;
  float de = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / max(PI * de * de, 0.0025);
  float F = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
  float visibility = 0.25 / ((lit * (1.0 - alpha * 0.5) + alpha * 0.5)
                           * (facing * (1.0 - alpha * 0.5) + alpha * 0.5));
  return min(0.32, D * F * visibility * lit) * smoothstep(0.0, 0.18, facing);
}

// Soft shadow from a sphere (c, r) for a point p lit along uSunDir.
float sphereShadow(vec3 p, vec3 c, float r, float softness) {
  vec3 oc = c - p;
  float tca = dot(oc, uSunDir);
  if (tca <= 0.0) return 1.0;
  float d = sqrt(max(dot(oc, oc) - tca * tca, 0.0));
  float pen = softness + tca * 0.012;
  return smoothstep(r - pen, r + pen, d);
}

float moonShadow(vec3 p) {
  float s = 1.0;
  for (int i = 0; i < 4; i++) {
    if (i >= uMoonCount) break;
    // Points on the moon itself must not be shadowed by its own bounding sphere.
    if (distance(p, uMoons[i].xyz) < uMoons[i].w * 1.35) continue;
    s *= mix(0.08, 1.0, sphereShadow(p, uMoons[i].xyz, uMoons[i].w, 0.004));
  }
  return s;
}

float ringShadow(vec3 p) {
  if (uRingOn < 0.5) return 1.0;
  float denom = dot(uSunDir, uRingNormal);
  if (abs(denom) < 1e-4) return 1.0;
  float t = dot(uPlanetCenter - p, uRingNormal) / denom;
  if (t <= 0.0) return 1.0;
  vec3 hit = p + uSunDir * t;
  float u = (length(hit - uPlanetCenter) - uRingInner) / (uRingOuter - uRingInner);
  if (u < 0.0 || u > 1.0) return 1.0;
  return 1.0 - texture2D(uRingTex, vec2(u, 0.5)).a * uRingOpacity * 0.85;
}

vec3 rotateAxis(vec3 p, vec3 axis, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return p * c + cross(axis, p) * s + axis * dot(axis, p) * (1.0 - c);
}

${WEATHER_GLSL}

// Face normal from screen-space derivatives, robust for (nearly) edge-on triangles.
vec3 faceNormal(vec3 worldPos, vec3 fallback) {
  vec3 c = cross(dFdx(worldPos), dFdy(worldPos));
  float len = length(c);
  if (len < 1e-12) return fallback;
  c /= len;
  return dot(c, fallback) < 0.0 ? -c : c;
}

float cloudShadow(vec3 p) {
#if CLOUD_SHADOWS == 0
  return 1.0;
#else
  if (uCloudShadow <= 0.001 || uCloudCoverage <= 0.001) return 1.0;
  vec2 t = raySphere(p, uSunDir, uPlanetCenter, uCloudRadius);
  if (t.y <= 0.0) return 1.0;
  vec3 hit = p + uSunDir * t.y;
  vec3 local = normalize((uCloudInvMatrix * vec4(hit, 1.0)).xyz);
  float cover = uWeatherMapped ? weatherSample(local).r : weatherAt(local, SHADOW_OCTAVES).r;
  return 1.0 - smoothstep(0.02, 0.89, cover) * uCloudShadow * uCloudOpacity * 0.89;
#endif
}

// Bump mapping without tangents (Mikkelsen 2010), height in world units.
vec3 perturbNormal(vec3 pos, vec3 n, float height) {
  vec3 dpdx = dFdx(pos);
  vec3 dpdy = dFdy(pos);
  vec3 r1 = cross(dpdy, n);
  vec3 r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  float dhx = dFdx(height);
  float dhy = dFdy(height);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  // A discontinuous material mask or a grazing triangle must not turn
  // the normal through a right angle. Limit the slope continuously.
  float bound = sqrt(det * det + 1.44 * dot(grad, grad));
  return bound > 1.e-12 ? normalize(n - grad / bound) : n;
}
`;
