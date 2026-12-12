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
uniform float uDetailBoost;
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
// Cloud-height relief and the cloud-top sheen (pearlescent on exotic giants).
uniform float uRelief;
uniform float uSheen;
uniform vec3 uSheenCol;
// Exotic jets: band edges meander (shape 0) or fold into chevrons (shape 1).
uniform float uWaveAmp;
uniform float uWaveShape;
uniform vec2 uWaveK;
// Hot Jupiters: silicate cloud decks on the day side; ice giants: bright polar hood.
uniform float uSilicate;
uniform vec3 uSilicateCol;
uniform float uPolarCap;
uniform vec3 uPolarCapCol;
uniform float uRogue;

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
// lo: the two coarsest octaves alone (a smooth cloud-height field for the relief).
float flowNoise(vec3 q, vec3 off, float fp, out float lo) {
  vec3 s = q * vec3(1.0, uStretch, 1.0) * uNoiseScale + off;
  vec3 w = vec3(snoise(s * 0.5), snoise(s * 0.5 + vec3(17.1, 3.3, -9.2)), snoise(s * 0.5 + vec3(-5.4, 11.8, 2.1)));
  s += w * uWarp;
  float sum = 0.0;
  lo = 0.0;
  float amp = 0.5;
  float freq = uNoiseScale * sqrt(uStretch) * fp;
  // The compressed ice bands need the true footprint after latitude stretch and wind warping.
  // The isotropic estimate misses the high frequencies at an oblique limb.
  if (uPolarCap > 0.0) freq = max(freq, length(fwidth(s)));
  for (int i = 0; i < OCTAVES; i++) {
    // Higher octaves have exactly zero weight beyond the cutoff.
    if (freq >= 0.6) {
      if (i < 2) lo = sum;
      break;
    }
    sum += amp * (1.0 - smoothstep(0.25, 0.6, freq)) * snoise(s);
    if (i == 1) lo = sum;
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
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float mu = clamp(dot(N, V), 0.0, 1.0);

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
  // bands never accumulates; each cycle draws a fresh region of noise. The cycle phase varies
  // smoothly over the globe so the cross-fade never pulses the whole disc at once, and sin²
  // weights (a constant sum) keep the detail level steady.
  float lonP = lonOf(pt);
  float po = 0.31 * sin(latT * 7.0 + uSeedOff.x) + (1.0 - pol) * (0.19 * sin(latT * 3.0 + lonP + uSeedOff.y) + 0.12 * sin(lonP * 2.0 - latT * 5.0));
  float ph = uTime / uPeriod + po;
  float fa = fract(ph);
  float fb = fract(ph + 0.5);
  float sa = sin(PI * fa);
  float wa = sa * sa;
  float wb = 1.0 - wa;
  vec3 offA = uSeedOff + hash31(floor(ph)) * 37.0;
  vec3 offB = uSeedOff + hash31(floor(ph + 0.5) + 11.0) * 37.0;
  float slide = w * uFlowOffset;
  float la;
  float lb;
  float na = flowNoise(rotY(pt, w * fa * uPeriod + slide), offA, fp, la);
  float nb = flowNoise(rotY(pt, w * fb * uPeriod + slide), offB, fp, lb);
  float nk = inversesqrt(wa * wa + wb * wb);
  float n = (na * wa + nb * wb) * nk;
  float nLo = (la * wa + lb * wb) * nk;
  // Keep the broad ice-giant bands at the edge, where fine veils would break into stripes.
  float iceLimb = uPolarCap > 0.0 ? 1.0 - smoothstep(0.12, 0.55, mu) : 0.0;
  n = mix(n, nLo, iceLimb);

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

  if (uWaveAmp > 0.0) {
    // Two wave trains with integer wavenumbers (seamless in longitude), alternating by latitude
    // so neighbouring jets fold differently; each drifts with its own jet.
    float x1 = uWaveK.x * lonP + uTime * 0.03 + uSeedOff.z;
    float x2 = uWaveK.y * lonP - uTime * 0.022 + uSeedOff.x;
    float tri1 = abs(fract(x1 / (2.0 * PI)) - 0.5) * 4.0 - 1.0;
    float tri2 = abs(fract(x2 / (2.0 * PI)) - 0.5) * 4.0 - 1.0;
    float w1 = mix(sin(x1), tri1, uWaveShape);
    float w2 = mix(sin(x2 + n * 1.5), tri2, uWaveShape);
    float m = smoothstep(-0.35, 0.35, sin(latT * 9.0 + uSeedOff.y));
    float env = (1.0 - pol) * smoothstep(0.02, 0.12, abs(latT)) * uBandAmt;
    latL += uWaveAmp * mix(w1, w2, m) * env;
  }

  float amp = uTurb * (0.32 + 0.78 * shear + 0.8 * pol) * uBandAmt;
  // Subtle Kelvin-Helmholtz fluid eddies along high-shear jet boundaries break flat painted stripes.
  float khEddy = shear * sin(lonP * 11.0 + latL * 18.0 + n * 4.5 + uTime * 0.04) * 0.014 * uBandAmt * (1.0 - pol);
  float v = (latL + n * amp + khEddy) / PI + 0.5;
  vec4 band = texture(uBandTex, vec2(v, 0.5), (1.0 - uBandAmt) * 6.0 + 0.7 * iceLimb);
  float fineWisp = 0.0;
  if (uDetailBoost > 0.01) {
    fineWisp = snoise(pt * vec3(11.0, 26.0 * max(1.0, uStretch * 0.45), 11.0) + vec3(n * 2.2, 0.0, uTime * 0.025) + uSeedOff)
      * uDetailBoost * (1.0 - iceLimb) * (1.0 - smoothstep(0.015, 0.055, fp));
  }
  vec3 albedo = band.rgb * (1.0 + uDetail * (n * 0.26 + fineWisp * 0.12) * uBandAmt);

  // Fold condensate along shear boundaries. Both the curl and its fine striae
  // ride the advected deck, with no longitude seam or independent noise clock.
  float front = nLo * 2.8 + n * 1.65 + shear * 0.7;
  float veil = 1.0 - smoothstep(0.14, 0.68, fwidth(front));
  float fold = smoothstep(0.24, 0.94, shear + abs(nLo) * 0.6);
  float crest = 1.0 - smoothstep(0.06, 0.46, abs(front - 0.72));
  float jet = fold * veil * uBandAmt * (1.0 - iceLimb);
  albedo *= 1.0 + jet * (0.18 * nLo - 0.085 * sin(front * 4.0));
  albedo = mix(albedo, vec3(0.92, 0.96, 1.0), jet * crest * (0.075 + 0.085 * uPolarCap));

  if (uFestoon > 0.0) {
    float dl = (latT - uFestoonLat) / 0.05;
    float wave = sin(lonOf(pt) * 13.0 + uFestoonShift + dl * 1.3 + n * 2.6);
    float fest = smoothstep(0.3, 0.95, wave) * exp(-dl * dl) * uFestoon * uBandAmt;
    albedo = mix(albedo, uFestoonCol, fest * 0.6);
  }
  if (uCirrus > 0.0) {
    // Wind-sheared high-altitude methane cirrus wisps.
    float streak = snoise(pt * vec3(5.0, 34.0, 5.0) + vec3(n * 1.6, 0.0, 0.0) + uSeedOff);
    float c = smoothstep(0.28, 0.68, n * 0.65 + 0.42 * streak) * band.a;
    albedo = mix(albedo, uCirrusCol, c * uCirrus * uBandAmt * 0.78);
  }
  albedo = mix(albedo, uHexCol, hexLine * 0.6);

  // Cloud-top height: zones and eddy crests stand high, belts sit deep (used for relief and sheen).
  float belt = texture(uWindTex, vec2(v, 0.5)).b;
  float hgt = (nLo * 0.95 + (0.5 - belt) * 0.65) * uBandAmt;

  if (uSilicate > 0.0) {
    // Silicate clouds: bright, lumpy decks that condense in the cooler zones.
    // They condense away from the furnace (the cooler western day side) and burn off near it.
    float cool = 1.0 - 0.85 * smoothstep(-0.1, 0.75, dot(normalize(vWorldNormal), uHotDir));
    float sil = smoothstep(0.1, 0.5, n + (0.5 - belt) * 0.5 + 0.25 * snoise(pt * vec3(4.0, 12.0, 4.0) + uSeedOff)) * cool;
    albedo = mix(albedo, uSilicateCol * (0.85 + 0.3 * n), sil * uSilicate * uBandAmt);
    hgt += sil * 0.5 * uSilicate;
  }
  if (uPolarCap > 0.0) {
    // Controlled translucent polar hood with deep azure methane limb tint (prevents flat white polar blowout).
    float ay = abs(pt.y) + nLo * 0.025;
    float cap = smoothstep(0.81, 0.95, ay);
    float collarDist = (ay - 0.84) / 0.036;
    float collar = exp(-collarDist * collarDist);
    vec3 hood = uPolarCapCol * (0.64 + 0.14 * nLo);
    albedo = mix(albedo, hood, (cap * 0.38 + collar * 0.22) * uPolarCap * uBandAmt);
    // Subtle deep methane absorption enriches ice-giant blues near the limb.
    albedo = mix(albedo, albedo * vec3(0.68, 0.90, 1.12), (1.0 - mu) * 0.38 * uPolarCap);
    hgt += (cap * 0.26 + collar * 0.36) * uPolarCap;
  }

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
      float comp = exp(-dot(q, q) * 2.5) * a;
      albedo = mix(albedo, vec3(0.96, 0.98, 1.0), comp * 0.8);
      hgt += comp * 1.2 - core * a * 0.6;
    } else if (sb.z > 0.5) {
      float core = 1.0 - smoothstep(0.72, 1.0, rr);
      float collar = smoothstep(0.8, 1.0, rr) * (1.0 - smoothstep(1.0, 1.22, rr));
      float hollow = smoothstep(1.05, 1.3, rr) * (1.0 - smoothstep(1.45, 1.95, rr));
      albedo = mix(albedo, albedo * 1.08 + vec3(0.05), hollow * a * 0.5);
      albedo *= 1.0 - collar * a * 0.3;
      vec3 inner = sc * (0.78 + 0.45 * (n * 0.5 + 0.5)) * (0.92 + 0.2 * (1.0 - smoothstep(0.0, 0.7, r)));
      albedo = mix(albedo, inner, core * a * 0.92);
      hgt += (core * (0.9 - 0.5 * r) - collar * 0.4) * a;
    } else {
      float core = 1.0 - smoothstep(0.5, 1.0, rr);
      float rim = smoothstep(0.85, 1.0, rr) * (1.0 - smoothstep(1.0, 1.25, rr));
      albedo *= 1.0 - rim * a * 0.22;
      albedo = mix(albedo, sc, core * a * 0.85);
      hgt += core * a * 0.8;
    }

    // Differential rotation in the storm's moving east/north frame.
    // Integral arm counts meet across atan's branch cut. Fade below pixel scale.
    float resolved = 1.0 - smoothstep(0.045, 0.22, fp / st.w);
    if (resolved > 0.0 && r < 1.65 && r > 0.001) {
      float major = step(0.5, sb.z);
      float spin = sign(sb.y);
      float phase = atan(uv.y, uv.x) * (2.0 + major)
        + spin * (log(1.0 + r * r * 5.0) * (3.8 + abs(sb.y)) - uTime * 0.65)
        + n * 1.7;
      float envelope = a * resolved * (1.0 - smoothstep(0.8, 1.65, r));
      float arms = smoothstep(0.12, 0.9, sin(phase) + nLo * 0.45)
        * smoothstep(0.14, 0.42, r);
      float eye = 1.0 - smoothstep(0.09, 0.29, rr);
      float wall = 1.0 - smoothstep(0.015, 0.145, abs(rr - 0.32));
      float ridge = (arms * 0.65 + wall * 0.7) * envelope;
      albedo *= 1.0 - envelope * (0.14 + eye * 0.56) * (0.4 + 0.6 * major);
      albedo = mix(albedo, mix(sc, vec3(1.0, 0.94, 0.83), 0.62), ridge * (0.25 + 0.24 * major));
      hgt += ridge * 0.68 - eye * envelope * 0.86;
    }
  }

  // Lighting: soft wrapped terminator, warm twilight band, limb darkening and a thin bright haze.
  vec3 L = uSunDir;
  float ndl = dot(N, L);
  // Screen-space bump from the cloud-height field: storms and zones read in relief close up.
  // It fades out at small sizes, where per-pixel derivatives would only add shimmer.
  float relief = uRelief * (1.0 - smoothstep(0.012, 0.04, fp));
  // Ice belts read as smooth haze. Strong derivative normals turn narrow veils into a comb.
  if (uPolarCap > 0.0) relief *= 0.22;
  relief *= 1.0 - smoothstep(0.035, 0.16, fwidth(nLo));
  vec3 Nb = N;
  if (uRelief > 0.0) {
    vec3 dpx = dFdx(vWorldPos);
    vec3 dpy = dFdy(vWorldPos);
    vec3 r1 = cross(dpy, N);
    vec3 r2 = cross(N, dpx);
    float det = dot(dpx, r1);
    // Only the smooth large-scale height is differentiated (sharp band edges would alias).
    vec3 grad = sign(det) * (dFdx(nLo) * r1 + dFdy(nLo) * r2);
    Nb = normalize(max(abs(det), 1e-8) * N - grad * relief * 0.012 * uScale);
  }
  float ndlB = dot(Nb, L);
  float wrap = clamp((ndl + 0.14) / 1.14, 0.0, 1.0);
  float diffuse = mix(max(ndl, 0.0), wrap * wrap * (3.0 - 2.0 * wrap), 0.45);
  float limb = mix(1.0, 0.3 + 0.7 * pow(mu, 0.6), uLimbDark);
  vec3 tint = mix(uTermCol, vec3(1.0), smoothstep(-0.05, 0.42, ndl));
  float shadow = ringShadow(vWorldPos) * moonShadow(vWorldPos);
  vec3 sun = uSunColor * shadow;
  // Relief: crests catch the light and troughs fall into shade, strongest towards the terminator.
  diffuse *= clamp(1.0 + (ndlB - ndl) * 1.85, 0.66, 1.34);
  // Towards the terminator high decks stay lit while deep belts sink into shadow first.
  float graze = 1.0 - smoothstep(0.0, 0.62, ndl);
  diffuse *= clamp(1.0 + hgt * graze * 0.52 * uRelief, 0.58, 1.38);
  vec3 col = albedo * sun * tint * diffuse * limb * mix(1.0, 0.42, uRogue);
  col += albedo * mix(vec3(0.010, 0.011, 0.016), vec3(0.032, 0.038, 0.072), uRogue);
  // Cloud-top sheen: high, bright tops glint on the sun side; exotic giants add subtle pearlescent depth.
  vec3 H = normalize(L + V);
  float top = smoothstep(-0.18, 0.62, hgt);
  float spec = pow(max(dot(Nb, H), 0.0), 20.0) * smoothstep(0.0, 0.25, ndl);
  vec3 pearl = mix(vec3(1.0), uSheenCol, smoothstep(0.25, 0.92, 1.0 - mu));
  col += sun * pearl * spec * top * (uRelief * 0.08 + uSheen * 0.9) * (0.4 + 0.6 * top);
  col += uSheenCol * sun * uSheen * 0.18 * pow(1.0 - mu, 2.4) * top * smoothstep(-0.1, 0.4, ndl);
  // A thin bright haze right at the limb (a crisp edge, not a blur).
  float hz = pow(1.0 - mu, 5.0) * smoothstep(-0.25, 0.4, ndl);
  col += uHazeCol * sun * hz * uHazeAmt * 0.6;
  if (uRogue > 0.001) {
    // Cool interstellar starlight rim scattering frames the dark rogue cloud deck cleanly against deep space.
    col += uHazeCol * (pow(1.0 - mu, 2.6) * 0.58 + pow(1.0 - mu, 7.0) * 0.65) * uHazeAmt * uRogue;
  }

  if (uThermal > 0.0) {
    // A dark, low-albedo day side: the light that matters here is the planet's own heat.
    col *= 1.0 - uSilicate * 0.32 * min(uThermal, 1.0);
    float night = 1.0 - smoothstep(-0.3, 0.3, ndl);
    float lum = dot(albedo, vec3(0.3, 0.55, 0.15));
    float crack = pow(max(1.0 - abs(n * 1.45), 0.0), 3.2);
    if (uRogue > 0.001) {
      // Rogue giant: dark velvet indigo/obsidian cloud tops parted ONLY by narrow glowing deep-atmosphere rifts.
      float deepBelt = smoothstep(0.06, 0.54, -hgt);
      float rift = deepBelt * smoothstep(-0.08, 0.65, n * 0.7 + crack * 0.65);
      float coreVein = deepBelt * pow(crack, 2.2) * smoothstep(-0.1, 0.5, n);
      vec3 deepCol = uNightGlow * (0.42 * rift + 0.55 * coreVein);
      vec3 hotCore = mix(uNightGlow, vec3(1.0, 0.82, 0.52), 0.55) * coreVein * 0.85;
      col += (deepCol + hotCore) * uThermal * (0.48 + 0.52 * mu);
    } else {
      // Hot Jupiter: substellar furnace + night-side thermal glow.
      float em = (0.24 + 0.76 * (1.0 - smoothstep(0.05, 0.38, lum))) * (0.42 + 0.58 * smoothstep(-0.65, 0.68, n) + 0.35 * crack);
      vec3 glow = uNightGlow * em * (0.1 + 0.9 * night);
      float hd = max(dot(N, uHotDir), 0.0);
      float hs = pow(hd, 5.0);
      glow += mix(uNightGlow, vec3(1.0, 0.86, 0.62), 0.55) * hs * 0.95 * (0.76 + 0.24 * n);
      float furnace = pow(hd, 5.5) * (0.22 + 0.78 * smoothstep(-0.28, 0.45, -hgt)) * (0.65 + 0.35 * n + 0.28 * crack);
      glow += uSilicate * (vec3(1.0, 0.40, 0.10) * furnace * 2.9 + vec3(1.0, 0.82, 0.56) * pow(hd, 22.0) * 3.1);
      col += glow * uThermal * (0.55 + 0.45 * mu);
    }
  }
  if (uLightning > 0.0) {
    float night = max(1.0 - smoothstep(-0.25, 0.02, ndl), uRogue * 0.85);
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
uniform float uAzimuthDetail;
uniform float uRingSeed;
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
  if (uAzimuthDetail > 0.0) {
    // Wide, independently drifting spokes and a spiral density wave. Fade each before it aliases.
    vec2 dir = vLocal / max(r, 1e-4);
    float phi = atan(dir.y, abs(dir.x) + abs(dir.y) > 1e-6 ? dir.x : 1.0);
    float fade = 1.0 - smoothstep(0.016, 0.075, px);
    float spoke = smoothstep(0.25, 0.75, snoise(vec3(dir * 8.0, uRingSeed + uTime * 0.045)));
    float radial = smoothstep(0.2, 0.45, u) * (1.0 - smoothstep(0.72, 0.97, u));
    float wave = sin(2.0 * phi + 38.0 * u - uTime * 0.15 + uRingSeed);
    float clumps = smoothstep(-0.25, 0.7, snoise(vec3(dir * 14.0, u * 13.0 + uRingSeed)));
    density *= 1.0 + fade * rv * uAzimuthDetail * (radial * 0.52 * spoke + 0.16 * wave + 0.25 * clumps - 0.24);
  }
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
  if (vInfo.w > 0.0) {
    // Analytic impact bowls and ejecta, fixed to the moon. Keep just the larger craters visible
    // from a distance with footprint-based filtering.
    vec3 p = normalize(vLocal);
    float detail = 1.0 - smoothstep(0.035, 0.17, length(fwidth(vLocal)));
    if (detail > 0.0) {
      float shade = 0.0;
      for (int i = 0; i < 6; ++i) {
        float k = float(i) + vInfo.x * 0.31;
        float a = k * 2.39996;
        float y = fract(k * 0.381966 + 0.28) * 1.8 - 0.9;
        float ring = sqrt(max(0.0, 1.0 - y * y));
        vec3 c = vec3(cos(a) * ring, y, sin(a) * ring);
        float radius = mix(0.13, 0.30, fract(k * 0.618034 + 0.12));
        float d = length(p - c) / radius;
        float bowl = 1.0 - smoothstep(0.42, 0.92, d);
        float rim = smoothstep(0.73, 0.94, d) * (1.0 - smoothstep(0.96, 1.24, d));
        vec3 dir = (p - c) / radius;
        // Use a fixed regolith contrast in the far shadow, and asymmetric light on the wall.
        shade += -0.43 * bowl + rim * (0.28 + 0.36 * dot(dir, vec3(0.70, 0.42, 0.58)));
      }
      albedo *= 1.0 + clamp(shade, -0.55, 0.55) * detail * vInfo.w;
    }
  }
  float ndl = dot(N, uSunDir);
  vec3 oc = uCenter - vWorldPos;
  float tca = dot(oc, uSunDir);
  float sh = 1.0;
  if (tca > 0.0) sh = smoothstep(0.96, 1.04, sqrt(max(dot(oc, oc) - tca * tca, 0.0)) / uScale);
  float diff = smoothstep(-0.04, 0.22, ndl) * 0.26 + max(ndl, 0.0) * 0.74;
  vec3 col = albedo * uSunColor * diff * 0.90 * sh;
  col += albedo * (0.042 * max(dot(N, normalize(oc)), 0.0) + 0.005);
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
  // Seamless periodic polar coordinates + gossamer vertical magnetic rays (no chunky eyebrows).
  float phi = vUV.x * 6.283185307;
  vec2 ring = vec2(cos(phi), sin(phi));
  float t = uTime;
  float aa = clamp(1.5 - fwidth(vUV.x) * 140.0, 0.0, 1.0);
  float r1 = 0.5 + 0.5 * snoise(vec3(ring * 6.0, t * 0.26));
  float r2 = 0.5 + 0.5 * snoise(vec3(ring * 18.0 + 4.0, t * 0.62));
  float rays = pow(0.30 + 0.70 * r1 * mix(0.85, 0.42 + 0.58 * r2, aa), 1.85);
  float curtain = smoothstep(-0.28, 0.64, snoise(vec3(ring * 2.2 + 9.0, t * 0.09)));
  // MSAA can extrapolate varyings past the triangle: keep pow() bases non-negative.
  float v = clamp(vUV.y, 0.0, 1.0);
  float fall = pow(1.0 - v, 2.35) * smoothstep(0.0, 0.20, v);
  vec3 up = normalize(vWorldPos - uCenter);
  float night = 1.0 - smoothstep(-0.35, 0.1, dot(up, uSunDir));
  vec3 col = mix(uColA, uColB, smoothstep(0.22, 0.86, v));
  float a = rays * curtain * fall * mix(0.36, 1.05, night) * uAmt * 1.22;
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
  float w = mix(0.58, uWidth, pow(s, 0.78));
  float rho = length(xz) / w;
  float core = exp(-rho * rho * 3.4);
  // Swept limb-sheared bow sheath gives the escaping atmosphere crisp hydrodynamic structure.
  float sheath = exp(-pow((rho - 0.62) / 0.24, 2.0)) * 0.55;
  float env = core + sheath;
  float along = smoothstep(0.72, 1.16, y) * (1.0 - smoothstep(0.20, 1.0, s));
  // Most samples miss the plume: skip the noise there.
  if (env * along < 0.003) return 0.0;
  float n = snoise(vec3(xz / w * 1.35, y * 0.85 - uTime * 0.34));
  float n2 = snoise(vec3(xz / w * 2.8 + 5.0, y * 2.1 - uTime * 0.58));
  float fil = pow(max(1.0 - abs(n + 0.35 * n2), 0.0), 2.8);
  float cont = 1.0 - smoothstep(uMaxR * 0.8, uMaxR, length(q));
  float streaks = smoothstep(0.10, 0.88, (n * 0.5 + 0.5) * 0.55 + fil * 0.72);
  return env * (0.14 + 1.18 * streaks) * along * cont;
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
  vec3 ionTail = mix(uColB, vec3(0.56, 0.78, 1.0), 0.42);
  for (int i = 0; i < STEPS; i++) {
    vec3 q = ro + rd * (tEnter + dt * (float(i) + jitter));
    float d = tailDensity(q);
    float s = clamp((q.y - 1.0) / (uLen - 1.0), 0.0, 1.0);
    sum += mix(uColA, ionTail, smoothstep(0.04, 0.68, s)) * d;
  }
  gl_FragColor = vec4(sum * dt * uAmt * 1.12, 1.0);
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
