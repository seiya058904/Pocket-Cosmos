import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { COMMON_GLSL } from './shaders/common';
import { VOLUME_NOISE_GLSL } from './shaders/noise';
import type { SharedUniforms } from './PlanetView';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
${COMMON_GLSL}
varying vec2 vUv;
void main() {
  gl_FragColor = weatherAt(weatherDirection(vUv), 4);
}
`;

/** A probe only needs the program, the live map also binds the planet uniforms. */
export function weatherMaterial(uniforms?: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'Weather',
    defines: { SUN_STEPS: 1, CLOUD_SHADOWS: 0 },
    uniforms: uniforms ?? {},
    vertexShader: VERT, fragmentShader: FRAG,
    depthTest: false, depthWrite: false,
    toneMapped: false,
  });
}

/**
 * A single octahedral weather map per active stratified globe. Rotate its
 * reference frame at display rate. Only the slower pressure field needs
 * refreshing. Water, land, props and the cloud marcher see the same fronts.
 */
export class WeatherMap {
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly target: THREE.WebGLRenderTarget;
  private bakedOn?: THREE.WebGLRenderer['properties'];
  private lastClock = -Infinity;
  private lastCover = -1;
  private readonly localSun = new THREE.Vector3();
  private readonly temp = new THREE.Vector3();

  constructor(private readonly uniforms: SharedUniforms, size: number) {
    this.target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    this.target.texture.name = 'Weather';
    this.material = weatherMaterial(uniforms);
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer: THREE.WebGLRenderer, size: number): void {
    const u = this.uniforms;
    const clock = u.uCloudTime.value;
    const sun = this.temp.copy(u.uSunDir.value).transformDirection(u.uCloudInvMatrix.value);
    if (this.bakedOn === renderer.properties && this.target.width === size && u.uWeatherMapped.value && Math.abs(clock - this.lastClock) < 0.00029
      && this.lastCover === u.uCloudCoverage.value
      && (!u.uTidalLock.value || sun.distanceToSquared(this.localSun) < 0.000004)) return;
    this.target.setSize(size, size);
    const prev = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.target);
      this.quad.render(renderer);
    } finally {
      renderer.setRenderTarget(prev);
    }
    u.uWeatherMap.value = this.target.texture;
    u.uWeatherMapped.value = true;
    this.localSun.copy(sun);
    this.lastCover = u.uCloudCoverage.value;
    this.lastClock = clock;
    this.bakedOn = renderer.properties;
  }

  dispose(): void {
    this.uniforms.uWeatherMapped.value = false;
    this.uniforms.uWeatherMap.value = null;
    this.material.dispose();
    this.quad.dispose();
    this.target.dispose();
  }
}
