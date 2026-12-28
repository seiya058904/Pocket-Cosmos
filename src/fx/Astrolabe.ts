import * as THREE from 'three';
import { Rng } from '../core/rng';
import { smoothstep } from './palette';

// A graduated plate behind the hinged capsule. All line widths are in pod
// units, softened over one projected pixel. Separate the two moving scales
// so they can counter-rotate and align when the mechanism unlocks.
const DIAL = /* glsl */ `
uniform float uTime;
uniform float uCharge;
uniform float uAlpha;
uniform vec3 uTint;
varying vec2 vDial;
const float TURN = 6.28318530718;

float stroke(float d, float w, float aa) {
  float s = max(w, aa);
  return (1.0 - smoothstep(s - aa, s + aa, abs(d))) * (w / s);
}

void main() {
  float r = length(vDial);
  float phi = atan(vDial.y, vDial.x + 1.e-7) / TURN;
  float aa = max(0.0005, length(fwidth(vDial)) * 0.52);
  float wind = uTime * 0.004 + uCharge * 0.085;
  float division = abs(fract((phi - wind) * 12. + 0.5) - 0.5);
  float marks = abs(fract((phi - wind) * 120. + 0.5) - 0.5);
  float cursor = abs(fract((phi + wind * 0.55) * 4. + 0.5) - 0.5);
  // Gaps for index stones and quadrant vanes.
  float longTick = 1. - smoothstep(0.03, 0.05, division);
  float tick = stroke(marks * 0.047, mix(0.0011, 0.0022, longTick), aa);
  float scale = tick * smoothstep(0.861 - longTick * 0.02, 0.867 - longTick * 0.02, r)
                     * (1. - smoothstep(0.88, 0.885, r));
  float vane = cursor * 1.52 + abs(r - 0.99) * 0.46;
  float gem = division * 0.47 + abs(r - 0.92) * 0.46;
  float brass = scale * (0.19 + 0.40 * longTick)
        + stroke(r - 0.899, 0.0015, aa) * 0.43
        + stroke(r - 0.92, 0.0020, aa) * 0.62 * smoothstep(0.050, 0.065, division)
        + stroke(gem - 0.012, 0.0026, aa) * 0.82
        + stroke(r - 0.99, 0.0015, aa) * (1. - smoothstep(0.10, 0.22, cursor)) * 0.70
        + stroke(vane - 0.024, 0.0021, aa) * 0.95;
  float moon = (phi - uTime * 0.008) * TURN;
  vec2 orb = vec2(sin(moon), cos(moon) - 1.0) * 0.78;
  orb.y += r - 0.78;
  float eclipse = length(orb);
  float silver = stroke(r - 0.78, 0.0012, aa) * (0.15 + 0.1 * cos(moon * 3.))
      + stroke(eclipse - 0.024, 0.0018, aa) * 0.84
      + 2.2 * exp(-eclipse * 94.) + 1.52 * exp(-gem * 160.)
      + 1.5 * exp(-vane * 130.);
  // Starlight across the brass, with low, diffuse light behind the capsule.
  float light = 0.6 + 0.36 * sin(3.1 - TURN * phi * 2. + uTime * 0.23);
  float haze = exp(-r * r * 6.0) * 0.24 + exp(-abs(r - 0.82) * 15.) * 0.012;
  vec3 color = vec3(1.,0.67,0.30) * brass * light + uTint * (silver + haze * (1. + 3. * uCharge));
  gl_FragColor = vec4(color * uAlpha, 1.);
}
`;

const MOTES = /* glsl */ `
uniform float uTime;
uniform float uCharge;
attribute vec3 orbit;
varying float vFire;
varying float vKind;
void main() {
  float phase = position.x;
  float radius = position.y;
  float kind = position.z;
  float a = phase + uTime * orbit.y + uCharge * (0.8 + kind * 0.75);
  float h = orbit.x + 0.18 * sin(uTime * 0.26 + phase);
  float x = cos(a);
  float y = sin(a);
  vec3 d = vec3(x, y * cos(h), y * sin(h));
  d.xy = mat2(cos(phase), sin(phase), -sin(phase), cos(phase)) * d.xy;
  float charge = smoothstep(0., 1., uCharge * (0.85 + 0.3 * kind));
  vec4 mv = modelViewMatrix * vec4(d * mix(radius, 0.24, charge), 1.);
  gl_Position = projectionMatrix * mv;
  float wave = 0.5 + 0.5 * sin(uTime * (0.72 + kind) + orbit.z * 145.);
  vFire = (0.04 + 0.72 * wave * wave) * (0.22 + 1.28 * orbit.z) * (1.0 + charge);
  vKind = kind;
  gl_PointSize = clamp((3.2 + 8.4 * orbit.z * orbit.z) * (1. + charge * 0.5) * 5.0 / -mv.z, 1., 23.);
}
`;

/** Two transparent draws. The plate is behind the shell, sparks orbit in true depth. */
export class Astrolabe {
  private readonly dial: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly motes: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly time = { value: 0 };
  private readonly charge = { value: 0 };
  private readonly alpha = { value: 1 };

  constructor(parent: THREE.Object3D, tint: THREE.Color, count: number) {
    const style = {
      uniforms: { uTint: { value: tint }, uTime: this.time, uAlpha: this.alpha, uCharge: this.charge },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    };
    this.dial = new THREE.Mesh(new THREE.PlaneGeometry(2.24, 2.24), new THREE.ShaderMaterial({
      ...style, name: 'Astrolabe',
      vertexShader: `
        varying vec2 vDial;
        void main() {
          vDial = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: DIAL,
    }));
    this.dial.position.set(0, -0.094, -0.585);
    const rng = new Rng(0x254320);
    const position = new Float32Array(count * 3);
    const orbit = new Float32Array(count * 3);
    for (let i = 0; i < position.length; i += 3) {
      position[i] = rng.next() * Math.PI * 2;
      position[i + 1] = 0.54 + 1.6 * rng.next() ** 2;
      position[i + 2] = rng.next();
      orbit[i] = (rng.next() - 0.5) * Math.PI;
      orbit[i + 1] = (0.016 + rng.next() * 0.08) * (rng.next() < 0.5 ? -1 : 1);
      orbit[i + 2] = rng.next() ** 3;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('orbit', new THREE.BufferAttribute(orbit, 3));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2.15);
    this.motes = new THREE.Points(geometry, new THREE.ShaderMaterial({
      ...style, name: 'SeedLights', vertexShader: MOTES, fragmentShader: `
        uniform float uAlpha;
        uniform vec3 uTint;
        varying float vFire;
        varying float vKind;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float r2 = dot(uv, uv);
          float g = exp(-r2 * 30.) * 0.42 + exp(-r2 * 140.) * 2.1;
          gl_FragColor = vec4(mix(vec3(1.,0.56,0.18), uTint, vKind) * g * uAlpha * vFire, 1.);
        }`,
    }));
    parent.add(this.dial, this.motes);
  }

  update(time: number, charge: number, open: number, depart: number): void {
    this.time.value = time;
    this.charge.value = charge;
    this.alpha.value = (1 - smoothstep(0.04, 0.32, open)) * (1 - smoothstep(0, 0.25, depart));
    this.dial.visible = this.motes.visible = this.alpha.value > 0.001;
    this.dial.rotation.set(-0.16 + 0.06 * Math.sin(time * 0.17), 0.11 * Math.sin(time * 0.2), 0.06);
    this.dial.scale.setScalar(1 - 0.1 * charge + open * 0.32);
  }

  dispose(): void {
    this.dial.geometry.dispose();
    this.dial.material.dispose();
    this.motes.geometry.dispose();
    this.motes.material.dispose();
  }
}
