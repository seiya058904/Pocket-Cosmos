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
vec4 filaments(vec3 p, vec3 pt, float n, float fp, float shear) {
  float aa = 1. - smoothstep(0.003, 0.015, fp);
  vec3 base = p + uSeedOff * 0.031;
  vec3 wind = vec3(-0.008, 0.002, 0.004) * uTime;
  vec3 w = textureLod(uWeatherNoise, base * 2.54 + wind, 0.).rgb - 0.5;
  vec3 q = pt * vec3(2.6, 6.4, 2.6) + 0.3 * w + wind * 1.45;
  vec3 arrival = q * 1.51 + vec3(0.12, 0.057, -0.124) * n;
  vec3 mid = textureLod(uWeatherNoise, arrival, 0.).rgb - 0.5;
  mid *= 1. - smoothstep(0.017, 0.072, length(fwidth(arrival)));
  if (aa < 0.001) return vec4(0.);
  vec3 micro = textureLod(uWeatherNoise, base * 11.95 + 0.37 * w + wind * 3.1, 0.).rgb - 0.5;
  float detail = 1. - smoothstep(0.0015, 0.0072, fp);
  float eddy = (w.g * 0.25 + mid.r * 1.15 + mid.g * 0.67) * 0.89;
  float thread = 1. - smoothstep(0.009, 0.094 + 0.096 * (1. - detail), abs(eddy - 0.18 * n));
  float plume = smoothstep(0.09, 0.52, w.b + mid.b * 0.73 + micro.r * detail * 0.63);
  float close = uDetailBoost * (1. - smoothstep(0.00061, 0.0023, fp));
  float strands = 0.;
  if (close > 0.) {
    // Break the whorl into strands that follow the folded deck. Warp by
    // the coarser eddies, so their tips curl back into the parent flow.
    vec3 trace = base * vec3(19., 51., 19.) + 0.26 * micro + 0.32 * mid;
    vec3 high = textureLod(uWeatherNoise, trace + wind * 4.65, 0.).rgb - 0.5;
    float stria = high.g + 0.47 * high.b + 0.32 * micro.g;
    // Fine ridges shade the deck but must not displace the much wider
    // storm arms or thermal rifts. That causes sharp, unstable contours.
    float fringe = 1. - smoothstep(0.012, 0.18, abs(stria + 0.37 * eddy));
    micro.r += close * high.g * 0.54;
    strands = close * (0.42 * stria + (fringe - 0.33) * (0.09 + 0.17 * shear));
  }
  return vec4(eddy + micro.r * detail * 0.64, thread * (0.18 + shear), plume, strands) * aa * uBandAmt;
}
#if OCTAVES >= 4
// Sparse upper condensation, detached from the optically thick belts. At a
// low altitude the view through the towers has a different parallax from
// the shadow they cast on the deck. No second screen-sized draw is needed.
float topHeight(vec3 p, vec3 wind, out vec3 carve) {
  vec3 seed = p + 0.014 * uSeedOff;
  vec3 low = textureLod(uWeatherNoise, seed * vec3(1.83,3.72,1.83) + wind, 0.).rgb - 0.5;
  vec3 wisp = textureLod(uWeatherNoise, seed * vec3(5.3, 9.8, 5.3) + low * 0.44 + wind * 1.9, 0.).rgb - 0.5;
  carve = low * 0.23 + wisp * 0.18;
  return 0.31 + 1.47 * low.r + 1.24 * wisp.g + 0.63 * low.g;
}

vec3 convectiveClouds(vec3 deck, vec3 albedo, vec3 p, vec3 pt, float flow, vec3 V, float mu, float ndl, float wall, float shadow, float fp) {
  float proximity = smoothstep(0.22, 0.93, uDetailBoost) * (1. - smoothstep(0.003, 0.012, fp)) * uBandAmt;
  proximity *= 1. - 0.96 * smoothstep(0.16, 0.77, -wall);
  if (proximity < 0.005) return deck;
  // Bounded transport lets anvil tops follow the local vortex and zonal
  // flow without winding the entire upper deck through the eye.
  vec3 twist = pt - p;
  vec3 loft = p + twist * (0.39 * inversesqrt(1. + 152. * dot(twist, twist)));
  loft = rotY(loft, flow);
  vec3 L = uToLocal * uSunDir;
  vec3 D = uToLocal * V;
  const float height = 0.014;
  float span = sqrt(mu * mu + height * (2. + height)) - mu;
  vec3 wind = vec3(0.009, -0.002, 0.0057) * uTime;
  float sunny = smoothstep(-0.08,0.46,ndl) * shadow;
  float offset = min(wall * 0.26, 0.33);
  vec3 warp;
  if (sunny > 0.001) {
    // Use the same sheared frame for extinction, sunlight and shadows.
    float hShadow = topHeight(loft + L * (0.0067 / max(ndl,0.22)), wind, warp);
    float dim = smoothstep(0.53, 0.96, hShadow + offset);
    deck *= 1. - sunny * dim * 0.49 * proximity;
  }
#if OCTAVES >= 5
  int steps = 8 + int(smoothstep(0.019, 0.11, span) * 13.);
#else
  int steps = 5 + int(smoothstep(0.019, 0.11, span) * 5.);
#endif
  float ds = span / float(steps);
  float phase = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 q = D * (span - ds * (0.5 + (phase - 0.5) * 0.16));
  float trans = 1.;
  vec3 top = vec3(0.);
  vec3 sumPos = vec3(0.);
  vec3 white = mix(vec3(0.96,0.93,0.87), uHazeCol, 0.26);
  vec3 tint = mix(sqrt(max(vec3(0.), albedo)), white, 0.41);
  tint = mix(tint, uHazeCol * 0.31 + albedo * 0.36, uRogue);
  float forward = pow(max(dot(-D, L), 0.), 7.);
  vec3 sky = tint * (0.024 + 0.18 * max(0., ndl)) * (1. - 0.66 * uRogue);
  vec3 light = uSunColor * tint * sunny * (0.65 + 0.35 * max(0., ndl) + 0.28 * forward) * (1. - 0.7 * uRogue);
#ifdef TEMPEST
  sky *= .25;
  light *= .35;
#endif
  for (int i = 0; i < 21; i++) {
    if (i >= steps || trans < 0.04) break;
    float h = clamp((length(p + q) - 1.) / height, 0., 1.);
    vec3 x = loft + q;
    q -= D * ds;
    vec3 carve;
    float ceiling = topHeight(x, wind, carve) + offset;
    if (ceiling < 0.22 || h > ceiling + 0.16) continue;
    vec3 pos = x + 0.008 * uSeedOff;
    vec2 cell = textureLod(uCells, pos * 13.6 + carve + wind * 2.4, 0.).rg;
    float erosion = cell.r - 0.33;
    float tuft = smoothstep(0.01, 0.28, cell.g) - 0.41;
#if OCTAVES >= 5
    vec3 curls = textureLod(uWeatherNoise, pos * 32.7 + carve * 3.1 + wind * 4.3, 0.).rgb - 0.5;
    erosion += curls.b * 0.51;
    tuft += 1.19 * curls.r - 0.7 * curls.b;
#endif
    float thick = min(ceiling, 1.01) - h - 0.67 * erosion;
    float fog = smoothstep(0.39, 0.85, ceiling) * smoothstep(0., 0.34, thick) * smoothstep(0.05, 0.24, h);
    if (fog < 0.016) continue;
    float a = 1. - exp(-fog * ds * 193.);
    vec3 lightHere = sky;
    if (sunny > 0.001) {
      float over = topHeight(x + 0.008 * L, wind, warp);
      float escape = exp(-3.1 * max(0., over - h - 0.47 * ndl) - 2.47 * max(thick - 0.09, 0.));
      lightHere += light * (0.16 + 1.11 * escape) * (1. + 0.49 * tuft);
    }
    lightHere += deck * min(1., uThermal) * 0.47;
#ifdef TEMPEST
    lightHere += deck*.42;
#endif
    top += trans * a * lightHere;
    sumPos += trans * a * pos;
    trans *= 1. - a;
  }
  // Sample the fine cap once at the opacity-weighted depth. It shares
  // the parallax and wind of the top without a new sample at each step.
  float resolved = 1. - smoothstep(0.00061, 0.0024, fp);
  if (trans < 0.97 && resolved > 0.) {
    vec3 site = sumPos / (1. - trans);
    vec3 wisp = textureLod(uWeatherNoise, site * vec3(22., 49., 22.) + wind * 5.1, 0.).rgb - 0.5;
    vec2 cap = textureLod(uCells, site * vec3(42., 58., 42.) + wisp * 0.29 + wind * 6.5, 0.).rg;
    float lightCap = (0.34 - cap.r + 0.38 * cap.g) * (0.48 + 1.19 * wisp.r) + 0.69 * wisp.g - 0.27 * wisp.b;
    top *= 1. + lightCap * 0.71 * resolved * smoothstep(0.03, 0.43, 1. - trans);
  }
  return mix(deck, top + trans * deck, proximity);
}
#endif
`;
