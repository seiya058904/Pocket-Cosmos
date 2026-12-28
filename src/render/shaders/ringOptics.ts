/** Common polar ring optics for terrestrial and giant bodies. The saved
 * optical profile controls the broad divisions. Avoid longitude wrapping
 * the texture and filter radial waves with the radial footprint, which can
 * be tiny even at a grazing intersection with the plane. */
export const RING_OPTICS_GLSL = /* glsl */ `
vec4 scatterRing(vec2 position, float radius, float radial, float seed, float spread, float structure,
                 vec3 normal, vec3 view, vec3 direct, vec3 fill, vec3 pigment, float density) {
  float dr = length(vec2(dFdx(radial), dFdy(radial)));
  float px = length(fwidth(position));
  float nl = dot(normal, uSunDir);
  float nv = dot(normal, view);
  float cosSight = abs(nv);
  float incidence = 0.29 + 0.71 * sqrt(abs(nl));
  float litSide = smoothstep(-0.027,0.027,nl * nv);
  float forward = max(0., dot(-view,uSunDir));
  float narrow = 1. - smoothstep(0.00075,0.0029,dr);
  float resolved = 1. - smoothstep(0.012,0.037,px);
  float grain = 1.;
  float spokes = 0.;
  vec2 axis = position / radius;
  float phi = atan(axis.y, axis.x);
  // Broad radial spokes drift separately from local Keplerian wakes.
  float azimuth = phi - uTime * 0.028;
  vec2 ray = vec2(cos(azimuth), sin(azimuth));
  vec3 dust = textureLod(uWeatherNoise, vec3(ray * 1.91, seed + uTime * 0.013), 0.).rgb;
  float spokeBand = smoothstep(0.14,0.43,radial) * (1. - smoothstep(0.7,0.93,radial));
  spokes = smoothstep(0.48,0.77,dust.b + dust.r * 0.12) * spokeBand * resolved * spread * structure;
  density *= 1. + spokes * 0.36;
  pigment *= 1. + spokes * (0.33 - 0.64 * litSide);
  // A train of steadily shorter density waves and narrow braided ringlets.
  float wave = 3. * phi - 0.068 * uTime + seed;
  float train = sin(wave + radial * (257. + radial * 121.)) * (1. - smoothstep(0.003, 0.014, dr));
  float striae = sin(wave * 3. + radial * 1673. + train * 0.9) * narrow;
  float knots = 1. - smoothstep(0.00032,0.00162,px);
  density *= 1. + spread * (0.112 * train + 0.073 * striae);
  pigment *= 1. + 0.064 * train + 0.046 * striae;
  if (resolved > 0.) {
    // Bounded differential shear. Never stretch texels indefinitely while
    // a collector leaves the viewer open.
    float rate = 0.128 * inversesqrt(radius * radius * radius);
    float t = phi - uTime * 0.052 + (0.052 - rate) * 4. * sin(uTime * 0.25);
    vec2 q = radius * vec2(cos(t), sin(t));
    vec3 straw = textureLod(uWeatherNoise, vec3(q * 7.2, seed), 0.).rgb - 0.5;
    float wakes = straw.g + 0.37 * straw.r;
    float details = 1. - smoothstep(0.0018, 0.0074, px);
    grain += wakes * (0.108 + 0.153 * narrow) * resolved;
    if (details > 0.) {
      vec4 grains = textureLod(uWeatherNoise, vec3(q * 24.8 + straw.rg * 0.37, seed + 0.781), 0.);
      float powder = (grains.r + grains.b - 1.) * 1.48;
      if (knots > 0.) powder += (textureLod(uWeatherNoise, vec3(q * 94.,seed),0.).b - 0.5) * 2.3 * knots;
      grain += powder * details * (0.148 + 0.128 * abs(train));
    }
    density *= clamp(0.4 + grain * 0.6, 0.34, 1.5);
  }
  // The slant optical path is longer at low elevation. Thin layers are
  // backlit, and the planet adds a little indirect light on the dark side.
  float tau = clamp(density,0.,1.5);
  float path = tau * (1.04 + 0.65 * (1. - cosSight)) * (1. - 0.19 * knots);
  float alpha = 1. - exp(-path);
  float through = mix((0.14 + 0.81 * exp(-3.84 * tau)), 1., litSide);
  float scatter = pow(forward,7.) * 1.45 * exp(-tau * 1.67);
  vec3 ice = pigment * (1.02 + 0.15 * tau) * clamp(grain, 0.31, 1.82);
  ice *= direct * (incidence * through + scatter) + fill;
  return vec4(ice, alpha);
}
`;
