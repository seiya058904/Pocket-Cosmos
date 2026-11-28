/**
 * GLSL for gas and ice giants: banded cloud deck with zonal flow and vortices, rings, moons,
 * polar aurora, the escaping-atmosphere tail of hot Jupiters and a soft birth glow.
 * Everything is written in object space so bodies render correctly at any scale and position.
 */
import { NOISE_GLSL } from '../../render/shaders/noise';

export const MAX_STORMS = 8;
export const MAX_MOONS = 4;

export const PLANET_VERT = /* glsl */ `
uniform float uRadius;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position * uRadius, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const PLANET_FRAG = /* glsl */ `
${NOISE_GLSL}
#define PI 3.14159265359
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCenter;
uniform float uScale;
uniform sampler2D uBandTex;
uniform sampler2D uWindTex;
uniform float uWind;
uniform float uPeriod;
uniform float uTurb;
uniform float uWarp;
uniform float uStretch;
uniform float uNoiseScale;
uniform float uDetail;
uniform vec3 uSeedOff;
uniform float uBandAmt;
uniform float uFlowOffset;
uniform float uStormAmt;
uniform float uStormSpin;
uniform float uGlow;
uniform vec3 uGlowColor;
uniform vec4 uStorms[${MAX_STORMS}];
uniform vec4 uStormB[${MAX_STORMS}];
uniform vec3 uStormCol[${MAX_STORMS}];
uniform int uStormCount;
uniform float uFestoon;
uniform float uFestoonLat;
uniform float uFestoonShift;
uniform vec3 uFestoonCol;
uniform float uCirrus;
uniform vec3 uCirrusCol;
uniform float uHex;
uniform float uHexRot;
uniform vec3 uHexCol;
uniform float uLightning;
uniform vec3 uLightningCol;
uniform float uThermal;
uniform vec3 uNightGlow;
uniform vec3 uHotDir;
uniform vec3 uHazeCol;
uniform float uHazeAmt;
uniform float uLimbDark;
uniform vec3 uTermCol;
uniform float uRingOn;
uniform vec3 uRingNormal;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uRingOpacity;
uniform sampler2D uRingTex;
uniform vec4 uMoons[${MAX_MOONS}];
uniform int uMoonCount;

varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

vec3 rotY(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

// Longitude that stays defined at the poles (atan(0, 0) is undefined on some GPUs).
float lonOf(vec3 p) {
  return atan(p.z, abs(p.x) + abs(p.z) > 1e-7 ? p.x : 1.0);
}

vec3 hash31(float n) {
  return fract(sin(vec3(n, n + 1.7, n + 3.1)) * vec3(43758.5453, 22578.1459, 19642.349));
}

// Storm-local elliptical coordinates (x east, y north) in units of the storm's size.
vec2 stormUV(vec3 p, vec4 st, float aspect, out float h, out vec3 e, out vec3 n) {
  vec3 c = st.xyz;
  e = normalize(vec3(c.z, 0.0, -c.x) + vec3(1e-4, 0.0, 0.0));
  n = cross(c, e);
  h = dot(p, c);
  return vec2(dot(p, e) / (st.w * aspect), dot(p, n) / st.w);
}

// A vortex winds the cloud deck into a spiral around its centre (elliptical streamlines).
vec3 swirl(vec3 p, vec4 st, vec4 sb, float spin) {
  float h;
  vec3 e;
  vec3 n;
  vec2 uv = stormUV(p, st, sb.x, h, e, n);
  if (h < 0.0) return p;
  float k = exp(-dot(uv, uv) * 0.8);
  float a = (sb.y * uStormAmt + spin) * k;
  float ca = cos(a);
  float sa = sin(a);
  vec2 v = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
  return normalize(st.xyz * h + e * (v.x * st.w * sb.x) + n * (v.y * st.w));
}

// Domain-warped, zonally stretched turbulence; octaves fade out before they alias.
float flowNoise(vec3 q, vec3 off, float fp) {
  vec3 s = q * vec3(1.0, uStretch, 1.0) * uNoiseScale + off;
  vec3 w = vec3(snoise(s * 0.5), snoise(s * 0.5 + vec3(17.1, 3.3, -9.2)), snoise(s * 0.5 + vec3(-5.4, 11.8, 2.1)));
  s += w * uWarp;
  float sum = 0.0;
  float amp = 0.5;
  float freq = uNoiseScale * sqrt(uStretch) * fp;
  for (int i = 0; i < OCTAVES; i++) {
    sum += amp * (1.0 - smoothstep(0.25, 0.6, freq)) * snoise(s);
    s = s * 2.03 + vec3(1.7, -3.1, 2.3);
    amp *= 0.55;
    freq *= 2.03;
  }
  return sum;
}

float ringShadow(vec3 P) {
  if (uRingOn < 0.5) return 1.0;
  float denom = dot(uSunDir, uRingNormal);
  if (abs(denom) < 1e-4) return 1.0;
  float t = dot(uCenter - P, uRingNormal) / denom;
  if (t <= 0.0) return 1.0;
  vec3 hit = P + uSunDir * t;
  float u = (length(hit - uCenter) / uScale - uRingInner) / (uRingOuter - uRingInner);
  if (u < 0.0 || u > 1.0) return 1.0;
  return 1.0 - textureLod(uRingTex, vec2(u, 0.5), 2.0).a * uRingOpacity * 0.8;
}

float moonShadow(vec3 P) {
  float s = 1.0;
  for (int i = 0; i < ${MAX_MOONS}; i++) {
    if (i >= uMoonCount) break;
    vec4 m = uMoons[i];
    vec3 oc = m.xyz - P;
    float tca = dot(oc, uSunDir);
    if (tca <= 0.0) continue;
    float d = sqrt(max(dot(oc, oc) - tca * tca, 0.0));
    float pen = m.w * 0.3 + tca * 0.015;
    s *= mix(0.1, 1.0, smoothstep(m.w - pen, m.w + pen, d));
  }
  return s;
}

// Night-side lightning: sparse cells flash on their own deterministic rhythm.
float lightning(vec3 p) {
  float lat = asin(clamp(p.y, -1.0, 1.0));
  if (abs(lat) > 1.15) return 0.0;
  vec2 g = vec2(lonOf(p) * 7.0, lat * 8.0);
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float h = hash12(cell + uSeedOff.xy);
  if (h > 0.26) return 0.0;
  vec2 c = vec2(0.3) + 0.4 * vec2(hash12(cell + 3.1), hash12(cell + 7.7));
  vec2 d = (f - c) * vec2(1.0, 0.9);
  float period = 1.4 + 4.0 * hash12(cell + 1.3);
  float age = mod(uTime + h * 97.0, period);
  float flash = exp(-age * 7.0) * (0.55 + 0.45 * step(0.5, fract(age * 17.0))) + 0.7 * exp(-abs(age - 0.24) * 22.0);
  float r2 = dot(d, d);
  return flash * (exp(-r2 * 40.0) * 0.9 + exp(-r2 * 500.0) * 2.5);
}

void main() {
  vec3 p = normalize(vLocal);
  float fp = length(fwidth(vLocal));

  // Vortices wind the bands around them (they spin up during the birth).
  vec3 pt = p;
  for (int i = 0; i < ${MAX_STORMS}; i++) {
    if (i >= uStormCount) break;
    pt = swirl(pt, uStorms[i], uStormB[i], uStormSpin * sign(uStormB[i].y));
  }

  float latT = asin(clamp(pt.y, -1.0, 1.0));
  vec4 wind = texture(uWindTex, vec2(latT / PI + 0.5, 0.5));
  float w = (wind.r * 2.0 - 1.0) * uWind;
  float shear = wind.g;
  float pol = smoothstep(0.55, 0.95, abs(pt.y));

  // Zonal flow: two advected layers half a cycle apart, cross-faded, so the shear between the
  // bands never accumulates; each cycle draws a fresh region of noise.
  float ph = uTime / uPeriod;
  float fa = fract(ph);
  float fb = fract(ph + 0.5);
  float wa = 1.0 - abs(2.0 * fa - 1.0);
  float wb = 1.0 - wa;
  vec3 offA = uSeedOff + hash31(floor(ph)) * 37.0;
  vec3 offB = uSeedOff + hash31(floor(ph + 0.5) + 11.0) * 37.0;
  float slide = w * uFlowOffset;
  float na = flowNoise(rotY(pt, w * fa * uPeriod + slide), offA, fp);
  float nb = flowNoise(rotY(pt, w * fb * uPeriod + slide), offB, fp);
  float n = (na * wa + nb * wb) * inversesqrt(wa * wa + wb * wb);

  // Polar hexagon: the polar jet's contours become hexagonal.
  float latL = latT;
  float hexLine = 0.0;
  if (uHex > 0.0 && pt.y > 0.55) {
    float rho = acos(clamp(pt.y, -1.0, 1.0));
    float th = lonOf(pt) + uHexRot;
    float seg = mod(th, PI / 3.0) - PI / 6.0;
    float hexD = rho * cos(seg);
    float wgt = (1.0 - smoothstep(0.3, 0.52, rho)) * uHex * uBandAmt;
    latL = mix(latL, PI * 0.5 - hexD * 1.06, wgt);
    float hx = (hexD - 0.235 + n * 0.006) / 0.016;
    hexLine = exp(-hx * hx) * wgt;
  }

  float amp = uTurb * (0.3 + 0.7 * shear + 0.8 * pol) * uBandAmt;
  float v = (latL + n * amp) / PI + 0.5;
  vec4 band = texture(uBandTex, vec2(v, 0.5), (1.0 - uBandAmt) * 6.0);
  vec3 albedo = band.rgb * (1.0 + uDetail * n * 0.22 * uBandAmt);

  if (uFestoon > 0.0) {
    float dl = (latT - uFestoonLat) / 0.05;
    float wave = sin(lonOf(pt) * 13.0 + uFestoonShift + dl * 1.3 + n * 2.6);
    float fest = smoothstep(0.3, 0.95, wave) * exp(-dl * dl) * uFestoon * uBandAmt;
    albedo = mix(albedo, uFestoonCol, fest * 0.6);
  }
  if (uCirrus > 0.0) {
    float c = smoothstep(0.2, 0.62, n + 0.25 * snoise(pt * vec3(7.0, 26.0, 7.0) + uSeedOff)) * band.a;
    albedo = mix(albedo, uCirrusCol, c * uCirrus * uBandAmt * 0.85);
  }
  albedo = mix(albedo, uHexCol, hexLine * 0.6);

  // Storm cores, collars and companion clouds.
  for (int i = 0; i < ${MAX_STORMS}; i++) {
    if (i >= uStormCount) break;
    vec4 st = uStorms[i];
    vec4 sb = uStormB[i];
    float h;
    vec3 e;
    vec3 nn;
    vec2 uv = stormUV(p, st, sb.x, h, e, nn);
    if (h < 0.0) continue;
    float r = length(uv);
    if (r > 2.2) continue;
    float a = sb.w * uStormAmt;
    vec3 sc = uStormCol[i];
    float rr = r + n * 0.12;
    if (sb.z > 1.5) {
      float core = 1.0 - smoothstep(0.45, 1.0, rr);
      albedo = mix(albedo, sc * (0.85 + 0.3 * n), core * a * 0.9);
      vec2 q = uv - vec2(0.2, 1.1 * sign(st.y));
      q *= vec2(0.75, 2.2);
      albedo = mix(albedo, vec3(0.96, 0.98, 1.0), exp(-dot(q, q) * 2.5) * a * 0.8);
    } else if (sb.z > 0.5) {
      float core = 1.0 - smoothstep(0.72, 1.0, rr);
      float collar = smoothstep(0.8, 1.0, rr) * (1.0 - smoothstep(1.0, 1.22, rr));
      float hollow = smoothstep(1.05, 1.3, rr) * (1.0 - smoothstep(1.45, 1.95, rr));
      albedo = mix(albedo, albedo * 1.08 + vec3(0.05), hollow * a * 0.5);
      albedo *= 1.0 - collar * a * 0.3;
      vec3 inner = sc * (0.78 + 0.45 * (n * 0.5 + 0.5)) * (0.92 + 0.2 * (1.0 - smoothstep(0.0, 0.7, r)));
      albedo = mix(albedo, inner, core * a * 0.92);
    } else {
      float core = 1.0 - smoothstep(0.5, 1.0, rr);
      float rim = smoothstep(0.85, 1.0, rr) * (1.0 - smoothstep(1.0, 1.25, rr));
      albedo *= 1.0 - rim * a * 0.22;
      albedo = mix(albedo, sc, core * a * 0.85);
    }
  }

  // Lighting: soft wrapped terminator, warm twilight band, limb darkening and a thin bright haze.
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = uSunDir;
  float ndl = dot(N, L);
  float mu = clamp(dot(N, V), 0.0, 1.0);
  float wrap = clamp((ndl + 0.14) / 1.14, 0.0, 1.0);
  float diffuse = mix(max(ndl, 0.0), wrap * wrap * (3.0 - 2.0 * wrap), 0.45);
  float limb = mix(1.0, 0.3 + 0.7 * pow(mu, 0.6), uLimbDark);
  vec3 tint = mix(uTermCol, vec3(1.0), smoothstep(-0.05, 0.42, ndl));
  float shadow = ringShadow(vWorldPos) * moonShadow(vWorldPos);
  vec3 sun = uSunColor * shadow;
  vec3 col = albedo * sun * tint * diffuse * limb;
  col += albedo * vec3(0.010, 0.011, 0.016);
  // A thin bright haze right at the limb (a crisp edge, not a blur).
  float hz = pow(1.0 - mu, 5.0) * smoothstep(-0.25, 0.4, ndl);
  col += uHazeCol * sun * hz * uHazeAmt * 0.6;

  if (uThermal > 0.0) {
    float night = 1.0 - smoothstep(-0.3, 0.3, ndl);
    float lum = dot(albedo, vec3(0.3, 0.55, 0.15));
    // Deep belts glow hottest; the glow breaks up with the cloud structure instead of a flat red half.
    float em = (0.3 + 0.7 * (1.0 - smoothstep(0.05, 0.4, lum))) * (0.5 + 0.5 * smoothstep(-0.7, 0.7, n));
    vec3 glow = uNightGlow * em * (0.1 + 0.9 * night);
    float hs = pow(max(dot(N, uHotDir), 0.0), 5.0);
    glow += mix(uNightGlow, vec3(1.0, 0.86, 0.62), 0.55) * hs * 0.9 * (0.8 + 0.2 * n);
    col += glow * uThermal * (0.55 + 0.45 * mu);
  }
  if (uLightning > 0.0) {
    float night = 1.0 - smoothstep(-0.25, 0.02, ndl);
    if (night > 0.0) col += uLightningCol * lightning(p) * night * uLightning;
  }

  col = mix(col, uGlowColor * (0.7 + 0.8 * sqrt(mu)), uGlow);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const RING_VERT = /* glsl */ `
uniform float uInner;
uniform float uOuter;
attribute float aT;
attribute float aAngle;
centroid varying vec3 vWorldPos;
centroid varying vec2 vLocal;
void main() {
  float r = mix(uInner - 0.02, uOuter + 0.02, aT);
  vec3 p = vec3(cos(aAngle) * r, 0.0, sin(aAngle) * r);
  vLocal = p.xz;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const RING_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCenter;
uniform float uScale;
uniform vec3 uNormal;
uniform float uInner;
uniform float uOuter;
uniform float uOpacity;
uniform float uReveal;
uniform float uTexSize;
uniform sampler2D uTex;
centroid varying vec3 vWorldPos;
centroid varying vec2 vLocal;
void main() {
  float r = length(vLocal);
  float u = (r - uInner) / (uOuter - uInner);
  // NaN-safe (comparisons with NaN are false, so it is discarded too).
  if (!(u >= -0.01 && u <= 1.01)) discard;
  float rv = uReveal;
  // Birth: a diffuse dust disc spreads from the middle and settles into sharp ringlets.
  float spread = mix(0.06, 0.8, rv);
  float mask = 1.0 - smoothstep(spread * 0.55, spread, abs(u - 0.55));
  float lodAuto = log2(max(length(fwidth(vLocal)) / (uOuter - uInner) * uTexSize, 1.0));
  float lod = max(lodAuto, (1.0 - smoothstep(0.35, 1.0, rv)) * 6.0);
  vec4 tex = textureLod(uTex, vec2(clamp(u, 0.0, 1.0), 0.5), lod);
  float px = length(fwidth(vLocal));
  float dustAA = clamp(1.0 - px * 30.0, 0.0, 1.0);
  float dust = (1.0 - rv) * (0.5 + 0.5 * snoise(vec3(vLocal * 14.0, uTime * 0.25))) * dustAA;
  float density = (tex.a + dust * 0.35) * mask * uOpacity * smoothstep(0.0, 0.3, rv);
  if (density < 0.002) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = uSunDir;
  vec3 oc = uCenter - vWorldPos;
  float tca = dot(oc, L);
  float lit = 1.0;
  if (tca > 0.0) {
    float d = sqrt(max(dot(oc, oc) - tca * tca, 0.0)) / uScale;
    lit = smoothstep(0.975, 1.025, d);
  }
  float nl = dot(uNormal, L);
  float nv = dot(uNormal, V);
  float sameSide = step(0.0, nl * nv);
  float incidence = 0.3 + 0.7 * sqrt(abs(nl));
  float through = mix(0.1 + 0.6 * (1.0 - min(tex.a * 1.3, 1.0)), 1.0, sameSide);
  float fwd = pow(max(dot(-V, L), 0.0), 5.0) * 1.6 * (1.0 - tex.a * 0.7);
  vec3 col = tex.rgb * uSunColor * lit * (incidence * through + fwd) * 0.85;
  col += tex.rgb * 0.008;
  float grain = 1.0 + 0.07 * snoise(vec3(vLocal * 60.0, 2.0)) * clamp(1.0 - px * 90.0, 0.0, 1.0);
  gl_FragColor = vec4(col * grain, clamp(density, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const MOON_VERT = /* glsl */ `
attribute vec3 aColor;
attribute vec4 aInfo;
varying vec3 vWorldPos;
varying vec3 vN;
varying vec3 vLocal;
varying vec3 vColor;
varying vec4 vInfo;
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
#endif
  vec4 wp = m * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vN = normalize(mat3(m) * position);
  vLocal = position;
  vColor = aColor;
  vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const MOON_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCenter;
uniform float uScale;
varying vec3 vWorldPos;
varying vec3 vN;
varying vec3 vLocal;
varying vec3 vColor;
varying vec4 vInfo;
void main() {
  vec3 N = normalize(vN);
  vec3 q = vLocal * 2.2 + vInfo.x;
  float n = snoise(q) * 0.5 + snoise(q * 2.3) * 0.25;
  float crater = smoothstep(0.45, 0.75, snoise(q * 1.7 + 4.0));
  vec3 albedo = vColor * (0.8 + 0.3 * n) * (1.0 - 0.28 * crater * (1.0 - vInfo.y));
  albedo = mix(albedo, albedo * vec3(0.88, 0.95, 1.06) * 1.08, vInfo.y * smoothstep(0.2, 0.6, snoise(q * vec3(0.6, 4.0, 0.6))));
  float ndl = dot(N, uSunDir);
  vec3 oc = uCenter - vWorldPos;
  float tca = dot(oc, uSunDir);
  float sh = 1.0;
  if (tca > 0.0) sh = smoothstep(0.96, 1.04, sqrt(max(dot(oc, oc) - tca * tca, 0.0)) / uScale);
  float diff = smoothstep(-0.05, 0.25, ndl) * 0.35 + max(ndl, 0.0) * 0.65;
  vec3 col = albedo * uSunColor * diff * 0.85 * sh;
  col += albedo * (0.035 * max(dot(N, normalize(oc)), 0.0) + 0.006);
  col += vec3(1.0, 0.72, 0.42) * vInfo.z * 2.2 * (0.6 + 0.4 * n);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const AURORA_VERT = /* glsl */ `
attribute vec2 aUV;
centroid varying vec2 vUV;
centroid varying vec3 vWorldPos;
void main() {
  vUV = aUV;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const AURORA_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCenter;
uniform float uAmt;
uniform vec3 uColA;
uniform vec3 uColB;
centroid varying vec2 vUV;
centroid varying vec3 vWorldPos;
void main() {
  float x = vUV.x * 120.0;
  float t = uTime;
  float aa = clamp(1.5 - fwidth(x) * 1.2, 0.0, 1.0);
  float rays = 0.72 + 0.28 * snoise(vec3(x * 0.22, t * 0.3, 0.0));
  rays *= mix(1.0, 0.82 + 0.18 * snoise(vec3(x * 1.1, t * 0.7, 4.0)), aa);
  float curtain = smoothstep(-0.45, 0.6, snoise(vec3(vUV.x * 9.0, t * 0.1, 9.0)));
  // MSAA can extrapolate varyings past the triangle: keep pow() bases non-negative.
  float v = clamp(vUV.y, 0.0, 1.0);
  float fall = pow(1.0 - v, 1.8) * smoothstep(0.0, 0.12, v);
  vec3 up = normalize(vWorldPos - uCenter);
  float night = 1.0 - smoothstep(-0.35, 0.1, dot(up, uSunDir));
  vec3 col = mix(uColA, uColB, smoothstep(0.2, 0.85, v));
  float a = rays * curtain * fall * mix(0.5, 1.1, night) * uAmt * 1.6;
  gl_FragColor = vec4(col * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const TAIL_VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vCamLocal;
void main() {
  vLocal = position;
  vCamLocal = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const TAIL_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform float uTime;
uniform float uLen;
uniform float uWidth;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uBend;
uniform float uAmt;
uniform float uMaxR;
uniform vec3 uColA;
uniform vec3 uColB;
varying vec3 vLocal;
varying vec3 vCamLocal;

float tailDensity(vec3 q) {
  float y = q.y;
  vec2 xz = q.xz - vec2(uBend * y * y / uLen, 0.0);
  float s = clamp((y - 1.0) / (uLen - 1.0), 0.0, 1.0);
  float w = mix(0.62, uWidth, pow(s, 0.8));
  float rho = length(xz) / w;
  float core = exp(-rho * rho * 3.2);
  float along = smoothstep(0.55, 1.15, y) * (1.0 - smoothstep(0.25, 1.0, s));
  // Most samples miss the plume: skip the noise there.
  if (core * along < 0.003) return 0.0;
  float n = snoise(vec3(xz / w * 0.9, y * 0.9 - uTime * 0.3)) * 0.5 + 0.5;
  float n2 = snoise(vec3(xz / w * 1.8 + 5.0, y * 2.0 - uTime * 0.5)) * 0.5 + 0.5;
  float cont = 1.0 - smoothstep(uMaxR * 0.8, uMaxR, length(q));
  float streaks = smoothstep(0.15, 0.9, n * (0.65 + 0.35 * n2));
  return core * (0.25 + 1.0 * streaks) * along * cont;
}

void main() {
  vec3 ro = vCamLocal;
  vec3 rd = normalize(vLocal - vCamLocal);
  vec3 bmin = uBoxMin;
  vec3 bmax = uBoxMax;
  vec3 t0 = (bmin - ro) / rd;
  vec3 t1 = (bmax - ro) / rd;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tEnter = max(max(max(tmin.x, tmin.y), tmin.z), 0.0);
  float tExit = min(min(tmax.x, tmax.y), tmax.z);
  // The planet hides the tail behind it.
  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.0;
  float hh = b * b - c;
  if (hh > 0.0) {
    float tp = -b - sqrt(hh);
    if (tp > 0.0) tExit = min(tExit, tp);
  }
  if (tExit <= tEnter) discard;
  float dt = (tExit - tEnter) / float(STEPS);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    vec3 q = ro + rd * (tEnter + dt * (float(i) + jitter));
    float d = tailDensity(q);
    float s = clamp((q.y - 1.0) / (uLen - 1.0), 0.0, 1.0);
    sum += mix(uColA, uColB, smoothstep(0.0, 0.6, s)) * d;
  }
  gl_FragColor = vec4(sum * dt * uAmt, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const GLOW_VERT = /* glsl */ `
uniform float uSize;
uniform float uIntensity;
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  // Zero-area (nothing rasterised) while switched off.
  c.xy += position.xy * uSize * length(modelMatrix[0].xyz) * step(1e-5, uIntensity);
  gl_Position = projectionMatrix * c;
}
`;

export const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  float g = exp(-r * r * 5.0) * 0.8 + exp(-r * 6.0) * 0.45;
  g *= 1.0 - smoothstep(0.75, 1.0, r);
  gl_FragColor = vec4(uColor * g * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
