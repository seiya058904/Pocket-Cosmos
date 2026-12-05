/* Shared GLSL for the anomaly shaders (ray-marched volumes, lensed skies, molten surfaces). */

/** Bounding-sphere vertex shader: passes the object-space position (= body frame) to the march. */
export const MARCH_VERT = /* glsl */ `
varying vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const COMMON_GLSL = /* glsl */ `
uniform highp sampler3D uNoise;

// Interleaved gradient noise: a stable screen-space dither for ray-march start offsets.
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Tileable gradient noise from the shared 3D texture: 8 features per unit, values in [0, 1].
// Explicit LOD 0 avoids gradient computation inside raymarch loops (silencing D3D11 X3595 warnings).
float tnoise(vec3 p) { return textureLod(uNoise, p, 0.0).r; }
vec4 tnoise4(vec3 p) { return textureLod(uNoise, p, 0.0); }

float tfbm(vec3 p, int oct) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    s += a * textureLod(uNoise, p, 0.0).r;
    n += a;
    p = p * 2.07 + vec3(0.131, 0.217, 0.073);
    a *= 0.5;
  }
  return s / n;
}

// Ray / sphere (centre at origin): (tNear, tFar) or (1, -1) when missed.
vec2 sphereHit(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float h = b * b - c;
  if (h <= 0.0) return vec2(1.0, -1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

// Smooth erf approximation (max error ~1e-3), for integrating Gaussians along segments.
float erfa(float x) {
  float a = abs(x);
  float t = 1.0 / (1.0 + 0.47047 * a);
  float y = 1.0 - (0.3480242 * t - 0.0958798 * t * t + 0.7478556 * t * t * t) * exp(-a * a);
  return sign(x) * y;
}

// Integral over s in [0, 1] of exp(-((y0 + (y1 - y0) s) / h)^2).
float gaussSeg(float y0, float y1, float h) {
  float d = y1 - y0;
  if (abs(d) < 1e-3 * h) return exp(-(y0 * y0) / (h * h));
  return 0.886227 * h / d * (erfa(y1 / h) - erfa(y0 / h));
}

// Deep red → amber → white → blue-white, k in [0, 4].
vec3 heatRamp(float k) {
  k = clamp(k, 0.0, 4.0);
  vec3 c0 = vec3(0.30, 0.025, 0.004);
  vec3 c1 = vec3(1.00, 0.20, 0.025);
  vec3 c2 = vec3(1.00, 0.52, 0.16);
  vec3 c3 = vec3(1.00, 0.86, 0.68);
  vec3 c4 = vec3(0.60, 0.74, 1.00);
  if (k < 1.0) return mix(c0, c1, k);
  if (k < 2.0) return mix(c1, c2, k - 1.0);
  if (k < 3.0) return mix(c2, c3, k - 2.0);
  return mix(c3, c4, k - 3.0);
}

// A procedural star field over directions (cube-face cells), matching the stage's background
// stars in density and brightness. fp = direction footprint of one pixel (radians).
vec3 starField(vec3 d, float fp) {
  vec3 a = abs(d);
  vec2 uv;
  float face;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = d.x > 0.0 ? 0.0 : 1.0; }
  else if (a.y >= a.z) { uv = d.xz / a.y; face = d.y > 0.0 ? 2.0 : 3.0; }
  else { uv = d.xy / a.z; face = d.z > 0.0 ? 4.0 : 5.0; }
  const float GRID = 30.0;
  vec2 g = uv * GRID;
  vec2 cell = floor(g);
  vec2 f = g - cell;
  vec3 h = hash33(vec3(cell, face * 17.0 + 3.0));
  if (h.z > 0.56) return vec3(0.0);
  vec3 h2 = hash33(vec3(cell.yx + 41.0, face * 5.0 + 11.0));
  vec2 sp = 0.2 + 0.6 * h.xy;
  vec2 dd = f - sp;
  float mag = pow(h2.x, 7.0);
  // Star radius in cell units; at least ~0.7 px so faint stars don't shimmer.
  float r0 = 0.022 + 0.05 * mag;
  float px = fp * GRID * 0.62;
  float r = max(r0, px);
  float k = (r0 * r0) / (r * r);
  float core = exp(-dot(dd, dd) / (r * r)) * k;
  vec3 tint = mix(vec3(1.0, 0.72, 0.52), vec3(0.68, 0.78, 1.0), h2.y);
  tint = mix(tint, vec3(1.0, 0.97, 0.92), 0.45);
  return tint * core * (0.35 + 2.6 * mag);
}
`;
