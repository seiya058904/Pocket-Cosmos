import * as THREE from 'three';
import type { OrbVisual } from './Museum';

const VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uTint;
uniform float uForm;
varying vec3 vN;
varying vec3 vV;
void main() {
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
  vec3 col = uTint * (0.04 + f * 0.9) * uForm;
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Interim stand-in for the glass orb: a faint additive fresnel shell. */
export class SimpleOrb implements OrbVisual {
  readonly object: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;

  constructor(tint = new THREE.Color(0.75, 0.82, 1)) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: tint }, uForm: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.object = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.mat);
    this.object.renderOrder = 20;
  }

  setRadius(r: number): void {
    this.object.scale.setScalar(r);
  }

  setForm(t: number): void {
    this.mat.uniforms.uForm.value = t;
    this.object.visible = t > 0.001;
  }

  update(): void {}

  dispose(): void {
    this.object.geometry.dispose();
    this.mat.dispose();
  }
}
