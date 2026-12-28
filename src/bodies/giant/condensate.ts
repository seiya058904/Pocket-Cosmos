/** Local cloud structure above the zonal band profile. The functions run in
 * gas-giant object space. Close cloud tops are integrated toward the deck. */
export const CONDENSATE_GLSL = /* glsl */ `
// Satellite vortices in a circumpolar jet. Work in the nearest sector, with
// the displacement compactly supported inside that sector. The polar
// hexagon (where present) has its own characteristic jet.
vec3 polarRolls(vec3 p, out float wall) {
  wall = 0.;
  if (abs(p.y) < 0.92 || uPolarCap > 0. || (p.y > 0. && uHex > 0.)) return p;
  float dir = sign(p.y);
  float sectors = 5. + floor(fract(uSeedOff.x * 0.24 + dir * 0.39) * 4.);
  float arc = 2. * PI / sectors;
  float a = uTime * 0.021 * dir + uSeedOff.z;
  float theta = floor((lonOf(p) - a) / arc + 0.5) * arc + a;
  vec2 axis = vec2(cos(theta), sin(theta));
  vec2 side = vec2(-axis.y, axis.x);
  float center = 0.215 + 0.014 * cos(3. * theta + uSeedOff.z) + 0.01 * cos(theta);
  float size = 0.72 * center * sin(arc * 0.5);
  vec2 uv = vec2(dot(p.xz, axis) - center, dot(p.xz, side)) / size;
  float r = length(uv);
  float k = 1. - smoothstep(0., 1.27, r);
  float turn = k * dir * (3.6 + 0.33 * sin(uTime * 0.34 + theta)) * uStormAmt;
  vec2 xy = mat2(cos(turn),sin(turn),-sin(turn),cos(turn)) * uv;
  p.xz = axis * (center + size * xy.x) + side * (size * xy.y);
  float f = r + 0.19 * xy.x;
  wall = uStormAmt * (smoothstep(0.08, 0.26, f) - smoothstep(0.38, 0.82, f) - 0.49 * k);
  return normalize(p);
}

// Filaments in the free jet. Fine ripples and shadows ride regions of folded
// gas, with a mix of sheared and nearly isotropic roughness at the cloud top.
vec3 filaments(vec3 p, vec3 pt, float n, float fp, float shear) {
  float aa = 1. - smoothstep(0.003, 0.015, fp);
  vec3 base = p + uSeedOff * 0.031;
  vec3 wind = vec3(-0.008, 0.002, 0.004) * uTime;
  vec3 w = textureLod(uWeatherNoise, base * 2.54 + wind, 0.).rgb - 0.5;
  vec3 q = pt * vec3(2.6, 6.4, 2.6) + 0.3 * w + wind * 1.45;
  vec3 arrival = q * 1.51 + vec3(0.12, 0.057, -0.124) * n;
  vec3 mid = textureLod(uWeatherNoise, arrival, 0.).rgb - 0.5;
  mid *= 1. - smoothstep(0.017, 0.072, length(fwidth(arrival)));
  if (aa < 0.001) return vec3(0.);
  vec3 micro = textureLod(uWeatherNoise, base * 11.95 + 0.37 * w + wind * 3.1, 0.).rgb - 0.5;
  float detail = 1. - smoothstep(0.0015, 0.0072, fp);
  float eddy = (w.g * 0.25 + mid.r * 1.15 + mid.g * 0.67) * 0.89;
  float thread = 1. - smoothstep(0.009, 0.094 + 0.096 * (1. - detail), abs(eddy - 0.18 * n));
  float plume = smoothstep(0.09, 0.52, w.b + mid.b * 0.73 + micro.r * detail * 0.63);
  if (uDetailBoost > 0. && detail > 0.) {
    vec3 high = textureLod(uWeatherNoise, base.yzx * 37.5 + micro * 0.38 + wind * 5.15, 0.).rgb - 0.5;
    micro.r += high.g * uDetailBoost * 0.65 * (1. - smoothstep(0.00049, 0.0018, fp));
  }
  return vec3(eddy + micro.r * detail * 0.64, thread * (0.18 + shear), plume) * aa * uBandAmt;
}
#if OCTAVES >= 4
// Sparse upper condensation, detached from the optically thick belts. At a
// low altitude the view through the towers has a different parallax from
// the shadow they cast on the deck. No second screen-sized draw is needed.
float topHeight(vec3 p, vec3 wind, out vec3 carve) {
  vec3 seed = p + 0.014 * uSeedOff;
  vec3 low = textureLod(uWeatherNoise, seed * vec3(1.83,3.72,1.83) + wind, 0.).rgb - 0.5;
  vec3 wisp = textureLod(uWeatherNoise, seed * 6.42 + low * 0.28 + wind * 1.9, 0.).rgb - 0.5;
  carve = low * 0.23 + wisp * 0.18;
  return 0.31 + 1.47 * low.r + 1.24 * wisp.g + 0.63 * low.g;
}

vec3 convectiveClouds(vec3 deck, vec3 albedo, vec3 p, vec3 V, float mu, float ndl, float wall, float shadow, float fp) {
  float proximity = smoothstep(0.22, 0.93, uDetailBoost) * (1. - smoothstep(0.003, 0.012, fp)) * uBandAmt;
  if (proximity < 0.005) return deck;
  vec3 L = uToLocal * uSunDir;
  vec3 D = uToLocal * V;
  const float height = 0.014;
  float span = sqrt(mu * mu + height * (2. + height)) - mu;
  vec3 wind = vec3(0.009, -0.002, 0.0057) * uTime;
  float sunny = smoothstep(-0.08,0.46,ndl) * shadow;
  float offset = min(wall * 0.26, 0.33);
  vec3 warp;
  float hShadow = topHeight(p + L * (0.0067 / max(ndl,0.22)), wind, warp);
  float dim = smoothstep(0.53, 0.96, hShadow + offset);
  deck *= 1. - sunny * dim * 0.49 * proximity;
#if OCTAVES >= 5
  int steps = 8 + int(smoothstep(0.019, 0.11, span) * 13.);
#else
  int steps = 5 + int(smoothstep(0.019, 0.11, span) * 5.);
#endif
  float ds = span / float(steps);
  float phase = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 q = p + D * (span - ds * (0.5 + (phase - 0.5) * 0.29));
  float trans = 1.;
  vec3 top = vec3(0.);
  vec3 white = mix(vec3(0.96,0.93,0.87), uHazeCol, 0.26);
  vec3 tint = mix(sqrt(max(vec3(0.), albedo)), white, 0.56);
  float forward = pow(max(dot(-D, L), 0.), 7.);
  vec3 sky = tint * (0.029 + 0.24 * max(0., ndl)) * (1. - 0.66 * uRogue);
  vec3 light = uSunColor * tint * sunny * (0.65 + 0.35 * max(0., ndl) + 0.28 * forward) * (1. - 0.7 * uRogue);
#ifdef TEMPEST
  sky *= .25;
  light *= .35;
#endif
  for (int i = 0; i < 21; i++) {
    if (i >= steps || trans < 0.04) break;
    vec3 x = q;
    q -= D * ds;
    float h = clamp((length(x) - 1.) / height, 0., 1.);
    vec3 carve;
    float ceiling = topHeight(x, wind, carve) + offset;
    if (ceiling < 0.22 || h > ceiling + 0.16) continue;
    vec3 pos = x + 0.008 * uSeedOff;
    float erosion = textureLod(uCells, pos * 13.6 + carve + wind * 2.4, 0.).r - 0.33;
#if OCTAVES >= 5
    erosion += (textureLod(uWeatherNoise, pos * 32.7 + carve * 3.1 + wind * 4.3, 0.).b - 0.5) * 0.42;
#endif
    float thick = min(ceiling, 1.01) - h - 0.67 * erosion;
    float fog = smoothstep(0.39, 0.85, ceiling) * smoothstep(0., 0.34, thick) * smoothstep(0.05, 0.24, h);
    if (fog < 0.016) continue;
    float a = 1. - exp(-fog * ds * 193.);
    float over = topHeight(x + 0.008 * L, wind, warp);
    float escape = exp(-2.48 * max(0., over - h - 0.47 * ndl) - 1.57 * max(thick - 0.09, 0.));
    vec3 lightHere = sky + light * (0.17 + 0.94 * escape);
    lightHere += deck * min(1., uThermal) * 0.47;
#ifdef TEMPEST
    lightHere += deck*.42;
#endif
    top += trans * a * lightHere;
    trans *= 1. - a;
  }
  return mix(deck, top + trans * deck, proximity);
}
#endif
`;
