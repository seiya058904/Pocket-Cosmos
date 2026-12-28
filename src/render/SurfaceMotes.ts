import * as THREE from 'three';
import { mixSeed, Rng } from '../core/rng';
import type { PlanetParams } from '../planet/params';
import type { PropSet } from '../planet/props';
import type { SharedUniforms } from './PlanetView';
import { propMatrix } from './propGeometry';

// One instanced draw for the active specimen. A particle's site, clock and
// orbit remain in the body's reference frame. No per-frame array uploads.
const ASH = 0, EMBER = 1, STEAM = 2, SPORE = 3, SPARKLE = 4, SNOW = 5, SEED = 6;
const VERT = /* glsl */ `
attribute vec4 aSite;      // base and model scale
attribute vec4 aAxis;      // local up and species
attribute vec4 aCycle;     // age offset, speed, azimuth and reach
uniform float uTime;
uniform float uBodyScale;
uniform float uGrow;
uniform vec3 uSunDir;
uniform vec3 uGlow;
uniform vec3 uHeat;
varying vec2 vUv;
flat varying vec4 vLight;
flat varying vec3 vPhase;
flat varying float vDay;

void main() {
  vec3 up = aAxis.xyz;
  vec3 east = normalize(cross(up, abs(up.y) < 0.94 ? vec3(0., 1., 0.) : vec3(0., 0., 1.)));
  vec3 north = cross(east, up);
  int species = int(aAxis.w);
  vec4 rnd = aCycle;
  float size = aSite.w;
  vec3 site = aSite.xyz;
  float cycle = uTime * (0.19 + 0.09 * rnd.y) + rnd.x;
  float age = fract(cycle);
  float angle = rnd.z * 6.283185;
  vec3 radial = east * cos(angle) + north * sin(angle);
  float altitude = dot(normalize(mat3(modelMatrix) * up), uSunDir);
  float day = smoothstep(-0.19, 0.17, altitude);
  vDay = day;
  float off = dot(site, vec3(4.16, 5.12, 6.74));
  float eruption = smoothstep(-0.74, 0.83, sin(off + uTime * 1.9));
  vec3 p;
  vec3 colour;
  float width;
  float alpha;
  vec2 skew = vec2(0., 1.);
  float stretch = 1.;
  if (species == ${ASH} || species == ${STEAM}) {
    float loft = age * (1.12 + 0.26 * rnd.y);
    float curl = sin(rnd.x * 6.28 + uTime * 1.6 + age * 3.);
    p = up * loft + east * (0.52 * age * age + 0.051 * curl * age) +
        radial * (0.026 + age * (0.07 + 0.09 * rnd.w)) + north * sin(5. * age + off) * 0.09;
    width = (0.138 + 0.26 * age) * (0.72 + 0.56 * rnd.w);
    float hot = (1. - smoothstep(0., 0.43, age)) * (0.78 + 0.82 * eruption);
    vec3 smoke = mix(vec3(0.034, 0.028, 0.041), vec3(0.23, 0.22, 0.25), age);
    colour = smoke * (0.13 + 0.76 * day) + uHeat * hot;
    alpha = 0.76 - 0.36 * age;
    if (species == ${STEAM}) {
      colour = vec3(0.65, 0.68, 0.72) * (0.23 + 0.74 * day);
      alpha *= 0.64;
    }
  } else if (species == ${EMBER}) {
    // Ballistic arcs. Compute the pulse at ejection so acceleration stays
    // constant throughout an arc even if the vent starts another burst.
    float speed = 0.52 + 0.38 * rnd.y;
    age = fract(uTime * speed + rnd.x);
    float launch = 0.5 + 0.5 * sin(off + (uTime - age / speed) * 1.9);
    float height = 0.63 + (1. + launch * launch * 2.) * rnd.w;
    float reach = 0.187 + 0.72 * rnd.y;
    p = up * (age * (height * (1. - age) - 0.47)) + radial * (0.043 + reach * age);
    vec3 velocity = up * (height * (1. - 2. * age) - 0.47) + radial * reach;
    vec2 screen = (mat3(modelViewMatrix) * velocity).xy;
    skew = normalize(screen + vec2(1.e-6));
    stretch = 1.12 + min(3.3, length(screen) * 1.06 / uBodyScale);
    colour = mix(uHeat * 4.7, sqrt(uHeat) * 5.8, (1. - age) * 0.81);
    width = 0.0049 + rnd.z * rnd.z * 0.012;
    alpha = 0.59 + 0.41 * launch;
  } else if (species == ${SNOW}) {
    p = up * (2.45 - age * 2.56) + radial * (1.6 * rnd.w)
      + east * (age * 2.45 - 1.) + north * sin(4. * age + rnd.x * 8.) * 0.34;
    width = 0.019 + rnd.z * 0.026;
    colour = vec3(0.69, 0.94, 1.2) * (0.17 + 1.25 * day);
    alpha = 0.73;
  } else {
    float beat = 0.5 + 0.5 * sin(12.5664 * age + off);
    p = radial * (0.32 + rnd.w * 0.92) + up * (0.24 + age * 1.19 + 0.13 * beat)
      + east * cos(uTime * 0.87 + angle * 4.) * 0.25 + north * sin(uTime + angle) * 0.24;
    alpha = 0.32 + beat * beat * 0.64;
    width = 0.058 + rnd.z * 0.055;
    colour = mix(vec3(0.72, 0.96, 1.32), uGlow, 0.69) * 2.1;
    if (species == ${SPARKLE}) {
      alpha *= smoothstep(0.4, 0.98, beat);
      colour = mix(colour, vec3(1.62, 1.91, 2.34), 0.52);
    }
    if (species == ${SEED}) {
      colour = vec3(1.8, 1.21, 0.36);
      alpha *= 1. - 0.75 * day;
    }
  }
  vec4 cam = modelViewMatrix * vec4(site + size * p, 1.);
  float distanceToEye = length(cam.xyz) / uBodyScale;
  alpha *= smoothstep(0., 0.073, age) * (1. - smoothstep(0.61, 1., age));
  alpha *= smoothstep(0.023, 0.126, distanceToEye) * smoothstep(0.32, 0.96, uGrow);
  if (species > ${STEAM}) alpha *= 1. - smoothstep(0.53, 2.32, distanceToEye);
  vec2 unit = vec2(skew.y, -skew.x);
  cam.xy += (unit * position.x + skew * position.y * stretch) * width * size * uBodyScale;
  vLight = vec4(colour, alpha);
  vPhase = vec3(age, rnd.z, aAxis.w);
  vUv = position.xy;
  gl_Position = alpha < 0.002 ? vec4(2., 2., 2., 1.) : projectionMatrix * cam;
}
`;

const FRAG = /* glsl */ `
uniform highp sampler3D uWeatherNoise;
uniform highp sampler3D uCells;
uniform vec3 uSunDir;
varying vec2 vUv;
flat varying vec4 vLight;
flat varying vec3 vPhase;
flat varying float vDay;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.) discard;
  int species = int(vPhase.z);
  vec4 colour = vLight;
  if (species == ${ASH} || species == ${STEAM}) {
    vec3 n = vec3(vUv, sqrt(1. - r2));
    vec3 f = n * 0.19 + vec3(vPhase.y, -vPhase.x * 0.48, vPhase.x * 0.26);
    vec3 w = textureLod(uWeatherNoise, f, 0.).rgb - 0.5;
    float cusp = textureLod(uCells, f * 1.74 + w * 0.23, 0.).r;
    float profile = 1. - r2 * 1.21 + w.x + w.y * 0.52 - cusp * 0.32;
    vec3 light = mat3(viewMatrix) * uSunDir;
    float rim = max(0., dot(normalize(n + w), light));
    colour.rgb *= 0.68 + rim * (0.24 + vDay * 0.91) + 0.25 * w.z;
    colour.a *= smoothstep(-0.03, 0.68, profile) * (1. - r2);
  } else {
    float mask = exp(-r2 * 11.) + 0.21 * exp(-r2 * 3.5);
    if (species == ${SPARKLE}) mask += 0.62 * exp(-abs(vUv.x * vUv.y) * 61.) * (1. - r2);
    colour.a *= min(1., mask) * (1. - smoothstep(0.42, 1., r2));
  }
  if (colour.a < 0.002) discard;
  gl_FragColor = colour;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSurfaceMotes(
  params: PlanetParams,
  sets: readonly PropSet[],
  uniforms: SharedUniforms,
  growth: THREE.IUniform<number>,
): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> | null {
  const sites: number[] = [], axes: number[] = [], cycles: number[] = [];
  const matrix = new THREE.Matrix4();
  const site = new THREE.Vector3();
  const rng = new Rng(mixSeed(params.seed, 0x64726966));
  function emit(set: PropSet, i: number, species: number, count: number, height: number, scale = 1, x = 0, z = 0) {
    site.set(x, height, z).applyMatrix4(propMatrix(set, i, matrix));
    for (let n = 0; n < count; n++) {
      sites.push(site.x, site.y, site.z, set.scales[i] * scale);
      axes.push(set.ups[3 * i], set.ups[3 * i + 1], set.ups[3 * i + 2], species);
      cycles.push((n + rng.next()) / count, rng.next(), rng.next(), rng.next());
    }
  }
  for (const set of sets) {
    for (let i = 0; i < set.count; i++) {
      if (set.kind === 'volcano') {
        const shield = set.variants[i] === 1;
        const vent = shield ? 0.347 : 0.635;
        const size = shield ? 0.62 : 1;
        emit(set, i, ASH, 19, vent, size);
        emit(set, i, EMBER, 74, vent, size);
      } else if (set.kind === 'building' && set.variants[i] === 4) {
        emit(set, i, STEAM, 11, 1.055, 0.41, -0.3, -0.34);
        emit(set, i, STEAM, 10, 1.055, 0.36, -0.12, -0.34);
      }
    }
  }
  const budget = sites.length + 4 * 950;
  for (const set of sets) {
    const species = set.kind === 'ice' ? SNOW : set.kind === 'crystal' ? SPARKLE
      : set.kind === 'alien' ? SPORE : set.kind === 'broadleaf' || set.kind === 'jungle' ? SEED : -1;
    if (species < 0) continue;
    const count = species === SNOW ? 12 : species === SPORE ? 4 : 2;
    const interval = Math.max(1, Math.ceil(set.count * count / (species === SEED ? 220 : 610)));
    for (let i = 0; i < set.count && sites.length < budget; i += interval) emit(set, i, species, count, 0.);
  }
  if (!sites.length) return null;

  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = sites.length / 4;
  g.setAttribute('aSite', new THREE.InstancedBufferAttribute(new Float32Array(sites), 4));
  g.setAttribute('aAxis', new THREE.InstancedBufferAttribute(new Float32Array(axes), 4));
  g.setAttribute('aCycle', new THREE.InstancedBufferAttribute(new Float32Array(cycles), 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2.);
  const mat = new THREE.ShaderMaterial({
    name: 'SurfaceMotes', vertexShader: VERT, fragmentShader: FRAG,
    uniforms: {
      uTime: uniforms.uTime, uBodyScale: uniforms.uBodyScale, uSunDir: uniforms.uSunDir, uGrow: growth,
      uWeatherNoise: uniforms.uWeatherNoise, uCells: uniforms.uCells,
      uGlow: { value: new THREE.Color(params.cGlow) },
      uHeat: { value: new THREE.Color(params.liquid === 'lava' ? params.cDeep : '#ff540c') },
    },
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'SurfaceMotes';
  mesh.renderOrder = 2;
  return mesh;
}
