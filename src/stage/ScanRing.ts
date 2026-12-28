import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// A thin luminous band (the ring's cross-section) with a soft wake behind it.
const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uTime;
varying vec2 vUv;
void main() {
  float v = vUv.y;
  float offset = (v - 0.5) * 18.0;
  float core = exp(-offset * offset);
  float wake = smoothstep(0.0, 0.5, v) * (1.0 - smoothstep(0.5, 0.56, v)) * 0.18;
  float dash = 0.75 + 0.25 * step(0.5, fract(vUv.x * 96.0 - uTime * 0.6));
  vec3 col = uColor * (core * 2.4 * dash + wake);
  gl_FragColor = vec4(col * uIntensity, 1.0);
}
`;

/**
 * The appraisal scanner: a ring of light that sweeps a body from pole to pole.
 * `set(t)` places it (0 = north pole, 1 = south pole); the radius follows the sphere.
 */
export class ScanRing {
  readonly object: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private radius = 1;

  constructor() {
    // A short cylinder band (open ended): uv.y runs across the band.
    const geo = new THREE.CylinderGeometry(1, 1, 0.06, 160, 1, true);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0.85, 0.74, 0.5) }, uIntensity: { value: 0 }, uTime: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.object = new THREE.Mesh(geo, this.mat);
    this.object.renderOrder = 30;
    this.object.visible = false;
  }

  setColor(c: THREE.ColorRepresentation): void {
    (this.mat.uniforms.uColor.value as THREE.Color).set(c);
  }

  /** Sweep position t (0..1) over a sphere of `radius` centred on the parent origin. */
  set(t: number, radius: number, intensity: number): void {
    this.radius = radius;
    const y = (1 - 2 * t) * radius * 1.02;
    const r = Math.sqrt(Math.max(0, radius * radius * 1.06 - y * y));
    this.object.position.set(0, y, 0);
    this.object.scale.set(Math.max(r, 1e-3), radius, Math.max(r, 1e-3));
    this.mat.uniforms.uIntensity.value = intensity;
    this.object.visible = intensity > 0.001 && r > 0.01;
  }

  update(time: number): void {
    this.mat.uniforms.uTime.value = time;
  }

  get sphereRadius(): number {
    return this.radius;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.mat.dispose();
  }
}
