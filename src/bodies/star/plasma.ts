/** Granulation lives on the advecting photosphere. The RGB gradient field
 * separates the cell motion from the slower differential rotation below. */
export const PLASMA_GLSL = /* glsl */ `
vec3 convection(vec3 p, vec3 sheared, float speed, float footprint, vec3 phase, float rope) {
  float cells = uGranScale * footprint;
  float resolved = 1. - smoothstep(0.026, 0.49, cells);
  if (resolved < 0.001) return vec3(0.);
  vec3 base = mix(p, sheared, uFlow.y * 0.71) + uSeedOff * 0.027;
  vec3 wind = phase * 0.18;
  vec3 w = textureLod(uWeatherNoise, base * 2.78 + wind,0.).rgb - 0.5;
  vec3 curl = textureLod(uWeatherNoise, base.zxy * 5.67 + w * 0.54 - wind * 1.16,0.).rgb - 0.5;
  vec3 granule = base * (uGranScale * 0.161) + w * 0.32 + curl * 0.086;
  vec3 drift = vec3(0.006, 0.013, -0.009) * speed;
  vec4 cellsA = textureLod(uCells, granule + drift, 0.);
  vec4 cellsB = textureLod(uCells, granule.yzx * 2.37 - drift + 0.078 * w, 0.);
  // Bright hot updrafts inside each granule, narrow intergranular
  // downflows and much smaller beads riding the magnetic network.
  float gate = 1. - smoothstep(0.06,0.24,cells);
  float centre = 1. - smoothstep(0.15,0.56,cellsA.r + 0.09 * curl.r);
  float dark = 1. - smoothstep(0.006,0.115,cellsA.g);
  float bright = smoothstep(0.52,0.86,cellsA.b + 0.27 * w.r + 0.15 * rope);
  float beads = gate * (1. - smoothstep(0.075,0.34,cellsB.r)) * smoothstep(0.32,0.87,cellsB.a);
  float surface = centre * (0.38 + cellsA.a * 0.71) - dark * 0.72 + (beads - 0.07) * 0.89;
  float edge = exp(-abs(curl.b + w.r - rope * 0.071) * 18.) * (0.69 + curl.g);
  return vec3(surface - 0.12, bright * (0.72 * centre + 0.66 * beads), edge - 0.11) * resolved;
}
`;
