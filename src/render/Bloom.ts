import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { QualityLevel } from './quality';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uStep;
uniform bool uExtract;

vec3 sampleLight(vec2 p) {
  vec3 c = max(texture2D(tSource, p).rgb, 0.0);
  if (!uExtract) return c;
  // Smooth highlight selection before averaging preserves subpixel filaments.
  // A small contribution from the peak channel keeps blue plasma luminous.
  float power = dot(c, vec3(0.16, 0.54, 0.05)) + 0.25 * max(c.r, max(c.g, c.b));
  float glow = 0.018 * smoothstep(0.08, 0.75, power) + 0.87 * smoothstep(1.26, 3.35, power);
  return c * glow / (1.0 + power * 0.014);
}

void main() {
  vec2 d = uStep;
  vec2 e = vec2(d.x, -d.y);
  vec3 box = sampleLight(vUv - d) + sampleLight(vUv + d) + sampleLight(vUv - e) + sampleLight(vUv + e);
  gl_FragColor = vec4(uExtract ? box * 0.25 : box * 0.125 + sampleLight(vUv) * 0.5, 1.0);
}
`;

const UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uStep;
void main() {
  // A ring of bilinear taps suppresses axial streaks around the brightest stars.
  vec2 x = vec2(uStep.x, 0.0);
  vec2 y = vec2(0.0, uStep.y);
  vec3 light = texture2D(tSource, vUv + x).rgb + texture2D(tSource, vUv - x).rgb
             + texture2D(tSource, vUv + y).rgb + texture2D(tSource, vUv - y).rgb;
  vec2 d = (x + y) * 0.5;
  vec2 e = (x - y) * 0.5;
  light += 2.0 * (texture2D(tSource, vUv + d).rgb + texture2D(tSource, vUv - d).rgb
                + texture2D(tSource, vUv + e).rgb + texture2D(tSource, vUv - e).rgb);
  gl_FragColor = vec4(light * (0.94 / 12.0), 1.0);
}
`;

/** Downsample once per level, then accumulate wide to narrow into the same targets.
 * The final pass adds the light directly. No full-size copy or second MSAA resolve. */
export class Bloom {
  private readonly levels: THREE.WebGLRenderTarget[];
  private count = 6;
  private readonly source = { value: null as THREE.Texture | null };
  private readonly step = { value: new THREE.Vector2() };
  private readonly extract = { value: true };
  private readonly down = new THREE.ShaderMaterial({
    name: 'BloomDown', depthWrite: false, depthTest: false,
    uniforms: { tSource: this.source, uStep: this.step, uExtract: this.extract },
    vertexShader: VERT, fragmentShader: DOWN,
  });
  private readonly up = new THREE.ShaderMaterial({
    name: 'BloomUp', depthWrite: false, depthTest: false, transparent: true, blending: THREE.AdditiveBlending,
    uniforms: { tSource: this.source, uStep: this.step },
    vertexShader: VERT, fragmentShader: UP,
  });
  private readonly quad = new FullScreenQuad(this.down);
  strength = 0.55;

  constructor(renderer: THREE.WebGLRenderer) {
    // sampleLight clamps negative values and both passes write alpha 1.
    // Only this additive pyramid can safely use unsigned packed radiance.
    const packed = renderer.extensions.has('EXT_color_buffer_float');
    this.levels = Array.from({ length: 6 }, () => new THREE.WebGLRenderTarget(1, 1, {
      format: packed ? THREE.RGBFormat : THREE.RGBAFormat,
      type: packed ? THREE.UnsignedInt101111Type : THREE.HalfFloatType,
      depthBuffer: false,
    }));
  }

  setSize(width: number, height: number, level: QualityLevel): void {
    const ratio = level === 'high' ? 0.5 : level === 'medium' ? 0.375 : 0.25;
    this.count = level === 'high' ? 6 : 5;
    for (const [i, target] of this.levels.entries()) {
      target.setSize(Math.max(1, Math.round(width * ratio / (1 << i))), Math.max(1, Math.round(height * ratio / (1 << i))));
    }
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.WebGLRenderTarget): THREE.Texture | null {
    if (this.strength <= 0.001) return null;
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      this.quad.material = this.down;
      let input = scene;
      for (let i = 0; i < this.count; i++) {
        const dst = this.levels[i];
        this.extract.value = i === 0;
        this.source.value = input.texture;
        if (i === 0) this.step.value.set(0.25 / dst.width, 0.25 / dst.height);
        else this.step.value.set(1 / input.width, 1 / input.height);
        renderer.setRenderTarget(dst);
        this.quad.render(renderer);
        input = dst;
      }
      this.quad.material = this.up;
      for (let i = this.count - 2; i >= 0; i--) {
        this.source.value = input.texture;
        this.step.value.set(1.25 / input.width, 1.25 / input.height);
        input = this.levels[i];
        renderer.setRenderTarget(input);
        this.quad.render(renderer);
      }
      return input.texture;
    } finally {
      renderer.autoClear = clear;
    }
  }

  releaseTargets(): void {
    for (const target of this.levels) target.dispose();
  }

  dispose(): void {
    this.releaseTargets();
    this.down.dispose();
    this.up.dispose();
    this.quad.dispose();
  }
}
