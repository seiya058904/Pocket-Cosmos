/* Adapted for Pocket Cosmos: scale-aware (planet-unit lighting), formation and new surface features. See NOTICE.md. */
import * as THREE from 'three';
import { RING_OPTICS_GLSL } from '../shaders/ringOptics';
import { COMMON_GLSL } from '../shaders/common';
import { VOLUME_NOISE_GLSL } from '../shaders/noise';
import type { QualityDefines } from '../quality';

const VERT = /* glsl */ `
uniform float uRingInner;
uniform float uRingOuter;
attribute float aT;
attribute float aAngle;
centroid varying vec3 vWorldPos;
centroid varying vec2 vLocal;

void main() {
  float r = mix(uRingInner - 0.02, uRingOuter + 0.02, aT);
  vec3 p = vec3(cos(aAngle) * r, 0.0, sin(aAngle) * r);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vLocal = p.xz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
${COMMON_GLSL}
${RING_OPTICS_GLSL}

uniform float uFrontPass;
// Formation: 0 = a thin dust band at mid radius … 1 = the full ring system.
uniform float uRingSpread;

centroid varying vec3 vWorldPos;
centroid varying vec2 vLocal;

void main() {
  float r = length(vLocal);
  float u = (r - uRingInner) / (uRingOuter - uRingInner);
  if (u < 0.0 || u > 1.0) discard;

  // Split rendering into a back half (drawn before clouds) and a front half (after).
  float fragDist = length(vWorldPos - cameraPosition);
  float centerDist = length(uPlanetCenter - cameraPosition);
  bool isFront = fragDist < centerDist;
  if ((uFrontPass > 0.5) != isFront) discard;

  vec4 tex = texture2D(uRingTex, vec2(u, 0.5));
  float density = tex.a * uRingOpacity;
  if (uRingSpread < 1.0) {
    // The rings spread out of a sparkling dust band.
    float w = uRingSpread * 0.56;
    density *= 1.0 - smoothstep(w, w + 0.06, abs(u - 0.5));
    float sparkle = snoise(vec3(vLocal * 90.0, uTime * 0.6));
    density *= mix(1.0, 0.55 + 0.9 * max(sparkle, 0.0), 1.0 - uRingSpread);
  }
  if (density < 0.003) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 P = toPlanetUnits(vWorldPos);
  float shadow = sphereShadow(P, uPlanetCenter, uPlanetRadius, 0.012) * moonShadow(P);
  vec3 sunLight = uSunColor * sunTransmittance(P) * shadow;

  vec3 fill = uAmbient * 0.43 + vec3(0.029,0.043,0.068) / (r*r);
  gl_FragColor = scatterRing(vLocal, r, u, uSeedOffset.x, uRingSpread, 0.8,
                             uRingNormal, V, sunLight, fill, tex.rgb, density);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// The opaque HDR buffer starts with alpha = 1. A foreground ring leaves
// its transmittance in that channel so the atmosphere pass does not haze
// the entire ring at the silhouette. Back ring arcs keep standard blending.
export const RING_BLEND = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  forceSinglePass: true,
} as const;

export function createRingMaterial(
  shared: Record<string, THREE.IUniform>,
  quality: QualityDefines,
  frontPass: boolean,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    ...(frontPass ? RING_BLEND : {}),
    name: frontPass ? 'RingFrontMaterial' : 'RingBackMaterial',
    uniforms: { ...shared, uFrontPass: { value: frontPass ? 1 : 0 }, uRingSpread: { value: 1 } },
    defines: { ...quality },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Annulus with per-vertex (t, angle) attributes; radii are applied in the vertex shader. */
export function createRingGeometry(segments = 256): THREE.BufferGeometry {
  const count = (segments + 1) * 2;
  const t = new Float32Array(count);
  const angle = new Float32Array(count);
  const pos = new Float32Array(count * 3);
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (let k = 0; k < 2; k++) {
      const idx = i * 2 + k;
      t[idx] = k;
      angle[idx] = a;
      const r = k === 0 ? 1 : 3;
      pos[idx * 3] = Math.cos(a) * r;
      pos[idx * 3 + 2] = Math.sin(a) * r;
    }
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    index.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  g.setAttribute('aAngle', new THREE.BufferAttribute(angle, 1));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 5);
  return g;
}
