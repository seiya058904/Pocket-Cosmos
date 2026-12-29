import * as THREE from 'three';

// All terrestrial and giant atmospheres use these two exponential profiles.
// Store their optical path lengths in units of shell thickness, independent of
// colour, density, position, scale and equipment. At 64 × 32 × 12 this is 96 KiB.
export const RAYLEIGH_HEIGHT = 0.26;
export const MIE_HEIGHT = 0.11;
const SUN = 64;
const ALT = 32;
const SHELLS = 12;
const SAMPLES = 20;
const MIN_RATIO = 0.02;
const RATIO_SPAN = 32;

/** Tabulate directions from the local grazing ray up to the zenith. More samples
 * near the horizon and the surface keep thin shells stable even during accretion. */
export function makeOpticalDepth(): THREE.Data3DTexture {
  const data = new Uint16Array(SUN * ALT * SHELLS * 2);
  let write = 0;
  for (let z = 0; z < SHELLS; z++) {
    const ground = 1 / (MIN_RATIO * RATIO_SPAN ** (z / (SHELLS - 1)));
    const top = ground + 1;
    for (let y = 0; y < ALT; y++) {
      const r = ground + (y / (ALT - 1)) ** 2;
      const grazing = -Math.sqrt(Math.max(0, 1 - (ground / r) ** 2));
      for (let x = 0; x < SUN; x++) {
        const mu = grazing + (1 - grazing) * (x / (SUN - 1)) ** 2;
        const b = r * mu;
        const step = (Math.sqrt(Math.max(0, b * b + top * top - r * r)) - b) / SAMPLES;
        let ray = 0;
        let mie = 0;
        for (let j = 0; j < SAMPLES; j++) {
          const s = (j + 0.5) * step;
          const h = Math.sqrt(r * r + s * (s + 2 * b)) - ground;
          ray += Math.exp(-h / RAYLEIGH_HEIGHT);
          mie += Math.exp(-h / MIE_HEIGHT);
        }
        data[write++] = THREE.DataUtils.toHalfFloat(ray * step);
        data[write++] = THREE.DataUtils.toHalfFloat(mie * step);
      }
    }
  }
  const texture = new THREE.Data3DTexture(data, SUN, ALT, SHELLS);
  texture.format = THREE.RGFormat;
  texture.type = THREE.HalfFloatType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

let sharedOpticalDepth: THREE.Data3DTexture | null = null;

/** Session-wide 96 KiB optical-depth table shared by the atmosphere pass and planet shaders. */
export function acquireOpticalDepth(): THREE.Data3DTexture {
  if (!sharedOpticalDepth) sharedOpticalDepth = makeOpticalDepth();
  return sharedOpticalDepth;
}

export const OPTICAL_DEPTH_GLSL = /* glsl */ `
uniform highp sampler3D tOpticalDepth;
float shellLayer(float ratio) {
  return clamp(log2(ratio * ${(1 / MIN_RATIO).toFixed(1)}) / ${Math.log2(RATIO_SPAN).toFixed(1)}, 0.0, 1.0);
}
vec2 solarDepth(float radius, float ground, float thickness, float layer, float mu) {
  float grazing = -sqrt(max(0.0, 1.0 - (ground * ground) / (radius * radius)));
  vec2 st = sqrt(clamp(vec2((mu - grazing) / (1.0 - grazing), (radius - ground) / thickness), 0.0, 1.0));
  const vec3 dims = vec3(${SUN}.0, ${ALT}.0, ${SHELLS}.0);
  vec3 uv = (vec3(st, layer) * (dims - 1.0) + 0.5) / dims;
  return textureLod(tOpticalDepth, uv, 0.0).rg * thickness;
}
`;
