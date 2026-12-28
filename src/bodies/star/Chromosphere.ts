import * as THREE from 'three';
import { Rng, mixSeed } from '../../core/rng';
import type { QualityLevel } from '../../render/quality';

// Short radial jets and a co-moving fan of ejected material. Both use real
// depths. Their ribbons turn edge-on to the sphere and taper away from it.
const VERT = /* glsl */ `
uniform float uTime, uRadius, uGrow, uMaxH, uEruption;
uniform vec4 uFlare;
attribute vec4 aJet;
attribute vec2 aRoll;
centroid varying vec2 vUv;
centroid varying float vAmp;
centroid varying float vHeat;

void main() {
  float seed = aJet.w;
  float s = position.y;
  float t = uTime * (0.31 + 0.16 * aRoll.y) + seed * 196.;
  float cycle = 0.5 + 0.5 * sin(t * 2.41);
  vec3 axis = aJet.xyz;
  float size = 0.48 + 0.69 * cycle;
  float width = (0.0012 + aRoll.x * 0.0021) * size;
  float rise = s * (0.011 + 0.037 * seed * seed) * size;
  float h = rise;
  float amp = 0.46 * size * uGrow;
  bool plume = aRoll.x < 0.;
  if (plume) {
    // Angular cohorts share a launch site and drift apart with altitude.
    float rope = floor(-aRoll.x);
    float phase = rope * 2.4;
    float age = (uEruption - aRoll.y * 0.26) * (1.24 + seed * 0.33 + 0.16 * sin(phase));
    float progress = clamp(age, 0., 1.);
    float alive = smoothstep(0.,0.29,age) * (1. - smoothstep(0.58,1.,age));
    float layer = 0.5 + 0.5 * aJet.z;
    vec3 radial = normalize(uFlare.xyz);
    vec3 across = normalize(cross(radial, vec3(0.,1.,0.)));
    vec3 sideways = cross(across,radial);
    float offset = (1. - s) * (0.065 + 0.14 * layer);
    float front = max(0.,progress - offset);
    float angle = phase + 1.81 * front + 0.29 * aJet.x;
    float wave = sin(7. * front + phase);
    float spread = 0.057 + front * (0.155 + layer * 0.123 + 0.13 * wave);
    axis = normalize(radial + (across * cos(angle) + sideways * sin(angle)) * spread
      + across * (0.17 * front * front));
    width = 0.0075 * (1.18 - progress);
    h = (0.88 + 0.21 * sin(phase + 0.72) + 0.17 * aJet.y) * front * (1.4 - front * (0.46 + 0.49 * seed));
    amp = alive * (0.036 + 0.55 * layer * layer) * uGrow * smoothstep(0.,0.26,h);
  }
  vec3 N = normalize(mat3(modelMatrix) * axis);
  float radius = uRadius * length(modelMatrix[0].xyz);
  vec3 center = modelMatrix[3].xyz;
  vec3 V = normalize(cameraPosition - center - N * radius);
  float mu = dot(N,V);
  float visible = plume ? smoothstep(-0.87,0.22,mu) : (1. - smoothstep(0.06,0.54,abs(mu)));
  if (!plume && amp * visible < 0.001) {
    gl_Position = vec4(2.,2.,2.,1.);
    return;
  }
  vec3 side = normalize(cross(N,V) + vec3(0.00001));
  float lean = plume ? 0. : rise * (sin(t * 0.41 + seed * 31.52) * 0.39 + 0.27 * sin(N.y * 26. + t * 0.09));
  vec3 p = center + radius * (N * (0.997 + min(h, uMaxH) * uGrow) +
    side * (position.x * width * (1. - 0.65 * s) + lean * s));
  gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
  vUv = position.xy;
  vAmp = amp * visible * (plume ? 1. : 0.47 + 0.58 * aRoll.x);
  if (!plume) vAmp *= 1. - smoothstep(0.015,0.32,mu);
  vHeat = plume ? 1. - uEruption : cycle;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uBase, uTip;
centroid varying vec2 vUv;
centroid varying float vAmp;
centroid varying float vHeat;
void main() {
  float s = clamp(vUv.y,0.,1.);
  float shape = exp(-vUv.x*vUv.x * 4.) * smoothstep(0.,0.29,s) * (1. - smoothstep(0.31,1.,s));
  vec3 tint = mix(uBase,uTip,clamp(0.3 + 0.62 * vHeat - 0.27 * s,0.,1.));
  gl_FragColor = vec4(tint * shape * clamp(vAmp,0.,1.), 1.);
}
`;

const BUDGET = { low: 4800, medium: 10400, high: 18000 };
const EJECTA = 896;

export class Chromosphere {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly eruption = { value: -1 };
  private readonly hasFlares: boolean;

  constructor(seed: number, quality: QualityLevel, flares: boolean,
              photo: THREE.ShaderMaterial, arcs: THREE.ShaderMaterial) {
    this.hasFlares = flares;
    const rng = new Rng(mixSeed(seed, 0x6a657473));
    const count = BUDGET.high + (flares ? EJECTA : 0);
    const jets = new Float32Array(4 * count);
    const roll = new Float32Array(2 * count);
    for (let i = 0; i < count; i++) {
      jets.set(rng.unitVector(), 4 * i);
      jets[i * 4 + 3] = rng.next();
      roll[i * 2] = flares && i < EJECTA ? -1 - i % 9 : rng.next();
      roll[i * 2 + 1] = rng.next();
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1,0,0, 1,0,0, -1,0.5,0, 1,0.5,0, -1,1,0, 1,1,0],3));
    g.setIndex([0,1,2, 2,1,3, 2,3,4, 4,3,5]);
    g.setAttribute('aJet', new THREE.InstancedBufferAttribute(jets, 4));
    g.setAttribute('aRoll', new THREE.InstancedBufferAttribute(roll, 2));
    const u = photo.uniforms;
    const mat = new THREE.ShaderMaterial({
      name: 'StellarJets',
      uniforms: {
        uTime: u.uTime, uRadius: u.uRadius, uGrow: arcs.uniforms.uGrow,
        uMaxH: arcs.uniforms.uMaxH, uFlare: u.uFlare, uEruption: this.eruption,
        uBase: u.uColMid, uTip: u.uColHot,
      },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'Chromosphere';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.setQuality(quality);
  }

  setQuality(quality: QualityLevel): void {
    this.mesh.geometry.instanceCount = BUDGET[quality] + (this.hasFlares ? EJECTA : 0);
  }

  setEruption(age: number): void {
    this.eruption.value = age >= 0 && age <= 1 ? age : -1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
