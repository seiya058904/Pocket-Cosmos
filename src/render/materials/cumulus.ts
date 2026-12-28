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

// Smoothly join a rising tower and a pair of lower drifting lobes.
float bank(vec3 p) {
  vec3 core = p - vec3(vId.x * 0.23 - 0.115, 0.035 + 0.090 * vId.y, vId.y * 0.22 - 0.11);
  vec3 wing = p - vec3(p.x > 0. ? 0.425 : -0.425, -0.028, 0.034 * sign(p.x));
  float tower = length(core * vec3(0.84, 1.03, 0.98)) - (0.295 + vId.z * 0.084);
  float raft = length(wing * vec3(0.81, 1.26, 0.92)) - (0.247 + 0.062 * vId.y);
  float k = max(0.147 - abs(tower - raft), 0.);
  return max(-0.18 - p.y, min(tower, raft) - k * k * 1.70);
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
  vec3 drift = vec3(-0.029, -0.011, 0.008) * uTime;
  float jitter = fract(dot(gl_FragCoord.xy, vec2(0.75487767, 0.56984029)));
  float ds = span / float(steps);
  vec3 delta = ray * radii * ds;
  vec3 pos = center + (eye + ray * hit.x) * radii + delta * (0.18 + 0.64 * jitter);
  vec3 acc = vec3(0.);
  float trans = 1.;
  for (int i = 0; i < 16; ++i) {
    if (i >= steps || trans < 0.017) break;
    vec3 p = pos;
    pos += delta;
    float dist = bank(p);
    if (dist > 0.126) continue;
    vec3 w = textureLod(uWeatherNoise, p * 0.39 + vId + drift, 0.).rgb - 0.5;
    float cell = textureLod(uCells, p * 0.71 + vId.zxy + 0.23 * w + drift * 0.72, 0.).r;
    float field = dist + w.x * 0.178 + w.z * 0.071 + (cell - 0.41) * 0.21;
    if (near > 0.) field += (textureLod(uCells, p * 2.45 - drift + vId * 0.63 + w * 0.52, 0.).r - 0.43) * near * 0.092;
    float density = smoothstep(-0.072, 0.117, -field) * (1. - smoothstep(0.63, 0.99, length((p - center) / radii)));
    if (density < 0.01) continue;
    float optical = max(0., 0.135 - bank(p + vLight * 0.15) - w.z * 0.074) * 6.3 + max(0., 0.15 - p.y) * 1.27;
    float scatter = 0.074 + (0.53 + 0.35 * sunward + 0.24 * max(mu, 0.)) * exp(-optical);
    float sky = 0.25 + 0.55 * smoothstep(-0.21, 0.24, p.y);
    vec3 source = key * scatter + fill * sky;
    float alpha = 1. - exp(-density * ds * 7.2);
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
