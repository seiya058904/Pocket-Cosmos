import * as THREE from 'three';
import { VOLUME_NOISE_GLSL } from '../shaders/noise';
import { COMMON_GLSL } from '../shaders/common';
import type { QualityDefines } from '../quality';

// A single convex bound per floating cloud. X is the long axis, Y points
// away from the ground. Keep the frame local so a puff travels with the wind.
const FRAME = /* glsl */ `
const vec3 radii = vec3(0.90, 0.46, 0.61);
const vec3 center = vec3(0., 0.044, 0.);
varying vec3 vPos;
flat varying vec3 vEye;
flat varying vec3 vLight;
flat varying vec3 vWorld;
flat varying vec3 vId;
flat varying vec2 vWind;
flat varying float vSize;
`;

const VERT = /* glsl */ `
${FRAME}
uniform float uGrow;
uniform vec3 uSunDir;
void main() {
  mat4 frame = modelMatrix * instanceMatrix;
  float scale = length(frame[0].xyz);
  mat3 toLocal = transpose(mat3(frame)) / max(scale, 0.00001);
  vId = fract(instanceMatrix[3].xyz * vec3(7.13, 12.19, 11.72) + 0.25);
  // The cloud belt orbits about Y, but each bank has its own heading.
  vec3 east = vec3(instanceMatrix[3].z, 0., -instanceMatrix[3].x);
  vec2 wind = (transpose(mat3(instanceMatrix)) * east).xz;
  vWind = wind / max(length(wind), 0.00001);
  float birth = vId.z * 0.68;
  float growth = smoothstep(birth, birth + 0.32, uGrow);
  vSize = scale * growth;
  vWorld = frame[3].xyz;
  vPos = position;
  vEye = toLocal * (cameraPosition - vWorld) / max(vSize, 0.00001);
  vLight = toLocal * uSunDir;
  gl_Position = projectionMatrix * viewMatrix * frame * vec4((position * radii + center) * growth, 1.);
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
${COMMON_GLSL}
${FRAME}
uniform vec3 uPuffColor;
uniform float uNearFade;

// Squat banks and tall turrets share the same shadow footprint. The
// shoulder in the lee of each turret is lower and stretches downwind.
float bank(vec3 p) {
  p.xz -= vWind * (p.y + 0.11) * (0.09 + 0.27 * vId.x);
  vec3 core = p - vec3(0.35 * vId.x - 0.175, 0.012 + 0.11 * vId.y, 0.18 * vId.z - 0.09);
  float tower = length(core * vec3(0.84, 1.39 - 0.48 * vId.y, 0.94)) - (0.266 + vId.z * 0.103);
  float side = 2. * smoothstep(-0.10, 0.10, p.x) - 1.;
  float lift = 0.5 - side * (0.34 * vWind.x + 0.3 * (vId.z - 0.5));
  vec3 wing = vec3(abs(p.x) - (0.47 - 0.11 * lift), p.y + 0.103 - 0.143 * lift,
                   p.z - (vId.y - 0.5) * side * 0.23);
  float raft = length(wing * vec3(0.64 + 0.18 * lift, 1.38 - 0.32 * lift, 0.95)) - (0.207 + 0.126 * lift);
  float k = max(0.138 - abs(tower - raft), 0.);
  return max(-0.173 - p.y, min(tower, raft) - k * k * 1.81);
}

void main() {
  vec3 eye = (vEye - center) / radii;
  vec3 ray = normalize(vPos - eye);
  vec2 hit = raySphere(eye, ray, vec3(0.), 1.);
  hit.x = max(0., hit.x);
  float span = hit.y - hit.x;
  if (span <= 0.) discard;
  float d = hit.x * length(ray * radii) * vSize / uBodyScale;
  float fade = uNearFade > 0. ? smoothstep(uNearFade * 0.32, uNearFade * 1.05, d) : 1.;
  if (fade < 0.003) discard;
  vec3 P = toPlanetUnits(vWorld);
  float mu = vLight.y;
  float day = smoothstep(-0.22, 0.13, mu);
  float sunset = 1. - smoothstep(-0.12, 0.31, mu);
  vec3 key = uSunColor * sunTransmittance(P) * day * ringShadow(P) * moonShadow(P);
  key *= mix(vec3(1.), vec3(1.22, 0.61, 0.30), sunset * 0.79);
  vec3 fill = (uAmbient + uSkyLight + vec3(0.091, 0.123, 0.185)) * (0.042 + 0.93 * day);
  float sunward = pow(max(dot(normalize(ray * radii), vLight), 0.), 7.);
  float near = 1. - smoothstep(0.36, 2.1, d);
#if CLOUD_OCTAVES >= 5
  int steps = 10 + int(6. * near);
#else
  int steps = 7 + int(4. * near);
#endif
  vec3 drift = -vec3(vWind.x, 0.33 + 0.32 * vId.y, vWind.y) * (0.006 * uTime + 5. * uCloudTime);
  // A small interleaved offset hides ray slices without the regular
  // diagonal screen pattern becoming visible in close silhouettes.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float ds = span / float(steps);
  vec3 delta = ray * radii * ds;
  float extinction = length(delta) * 12.5;
  vec3 pos = center + (eye + ray * hit.x) * radii + delta * (0.5 + (jitter - 0.5) * mix(0.31, 0.15, near));
  vec3 acc = vec3(0.);
  float trans = 1.;
  for (int i = 0; i < 16; ++i) {
    if (i >= steps || trans < 0.017) break;
    vec3 p = pos;
    pos += delta;
    float dist = bank(p);
    if (dist > 0.126) continue;
    vec3 w = textureLod(uWeatherNoise, p * 0.37 + vId + drift, 0.).rgb - 0.5;
    float cell = textureLod(uCells, p * 0.63 + vId.zxy + 0.16 * w + drift * 1.31, 0.).r;
    float billow = w.x * 0.19 + w.z * 0.095 + (cell - 0.42) * 0.245;
    float field = dist + billow;
    if (near > 0.) field += (textureLod(uCells, p * 1.59 + drift * 2.4 + vId * 0.63 + w * 0.21, 0.).r - 0.42) * near * 0.104;
    float density = smoothstep(-0.045, 0.071, -field) * (1. - smoothstep(0.68, 0.98, length((p - center) / radii)));
    if (density < 0.01) continue;
    // Estimate the thickness towards the sun, retaining the broad folds
    // of this sample. Thin edges transmit warm light over a cool base.
    float cover = 0.122 - bank(p + vLight * 0.17) - 0.53 * billow;
    float lower = 1. - smoothstep(-0.2, 0.23, p.y);
    float direct = exp(-max(0., cover) * 10.3 - lower * 0.53);
    float rim = (1. - density) * (0.31 + 0.64 * sunward);
    float scatter = 0.035 + (0.60 + 0.36 * sunward + 0.26 * max(mu, 0.)) * direct;
    vec3 source = key * (scatter + vec3(1., 0.81, 0.56) * rim * direct)
                + fill * (0.78 - 0.41 * lower);
    float alpha = 1. - exp(-density * extinction);
    acc += source * trans * alpha;
    trans *= 1. - alpha;
  }
  if (trans > 0.993) discard;
  vec3 col = acc * uPuffColor / (1. - trans);
  gl_FragColor = vec4(col, (1. - trans) * fade * uCloudOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createCumulusMaterial(shared: Record<string, THREE.IUniform>, quality: QualityDefines): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'Cumulus', uniforms: shared, defines: { ...quality },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false,
  });
}
