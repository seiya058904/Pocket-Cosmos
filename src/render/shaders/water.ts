// A sphere has no global UV frame. All phases are in the spinning body's
// local coordinates and the slope is projected onto its tangent plane.
export const SWELL_GLSL = /* glsl */ `
vec4 swellPhase(vec3 p, float seconds) {
  return vec4(dot(p, vec3(29.1, 14.2, -17.5)),
              dot(p, vec3(43.8, -36.5, -12.4)),
              dot(p, vec3(68.2, -10.5, 34.8)),
              dot(p, vec3(22.1, 29.3, -83.1))) -
         seconds * vec4(0.68, 0.85, 0.98, 1.07);
}
`;

export const WATER_GLSL = /* glsl */ `

// Independent, carried ripple bands. A texture contains four decorrelated
// gradient fields. Explicit band limits also work when the view is oblique.
vec3 waveBand(vec3 p, vec3 drift, float k) {
  vec3 q = p * (k / 8.) + drift;
  vec3 w = textureLod(uWeatherNoise, q, 0.).rgb - 0.5;
  return w * vec3(0.96, 0.63, 1.22);
}

vec3 seaNormal(vec3 dir, float footprint, float amplitude, out float crest, out float resolve) {
  vec3 p = dir + uSeedOffset * 0.13;
  vec4 phase = swellPhase(p, uTime);
  vec4 slope = cos(phase);
  vec3 g = vec3(0.82, 0.40, -0.49) * slope.x + vec3(0.75, -0.63, -0.21) * slope.y
         + vec3(0.88, -0.14, 0.45) * slope.z + vec3(0.24, 0.32, -0.92) * slope.w;
  vec3 drift = vec3(-0.037, 0.008, 0.011) * uTime;
  vec3 chop = waveBand(p, drift * 0.64, 23.);
  vec3 rough = waveBand(p.zxy, drift.yzx, 57.).yzx;
  float a = 1.0 - smoothstep(0.0016, 0.005, footprint);
  vec3 fine = a > 0.0 ? waveBand(p * vec3(1.16, 0.72, 1.38), drift * 1.65, 131.) : vec3(0.0);
  resolve = 1.0 - smoothstep(0.00034, 0.0017, footprint);
  vec3 spectrum = 0.036 * g + 0.31 * chop + 0.34 * rough + 0.38 * fine * a;
  float wavelet = 0.;
#if CLOUD_OCTAVES >= 4
  if (resolve > 0.0) {
    vec3 small = waveBand(p.yzx + 0.00078 * fine, drift.zxy * 2.4, 338.).zxy;
    spectrum += small * (0.32 * resolve);
    // The short trains bend around longer swells. Their slope and
    // height agree so the bright side stays attached to a moving crest.
    vec3 wind = normalize(vec3(0.83, -0.22, -0.51) + uSeedOffset * 0.005
                          + uOpenOceanFlow * vec3(-0.18, 0.63, -0.29));
    float train = dot(p, wind) * 1280. - 3.98 * uTime + 13. * rough.y + 7.1 * fine.z + 2.1 * small.x;
    float gust = smoothstep(-0.14, 0.23, chop.x + rough.z * 0.52 + fine.y - 0.73 * small.z) * resolve;
    spectrum += wind * (0.079 * gust * cos(train));
    wavelet = 0.195 * gust * sin(train);
    #if CLOUD_OCTAVES > 4
      float capillary = 1. - smoothstep(0.00014, 0.00055, footprint);
      if (capillary > 0.)
        spectrum += waveBand(p, drift * 4.1, 880.) * (0.24 * capillary);
    #endif
  }
#endif
  float height = dot(sin(phase), vec4(0.36, 0.27, 0.22, 0.15));
  crest = height + dot(chop, dir) * 0.58 + rough.y * 0.67 + fine.x * 0.48 * a + wavelet;
  float sharp = 1.0 + 0.6 * smoothstep(0.18, 0.78, crest);
  vec3 tangent = spectrum - dir * dot(dir, spectrum);
  float fade = 1. - smoothstep(0.004, 0.015, footprint);
  return normalize(uSurfaceFrame * (dir - tangent * amplitude * fade * sharp));
}

// Use a finite solar highlight. Unresolved wave slope broadens the glint,
// keeping its average energy visible as individual crests go subpixel.
float sunGlitter(vec3 n, vec3 v, vec3 l, float wind, float resolve) {
  vec3 h = v + l;
  h *= inversesqrt(max(1.e-6, dot(h,h)));
  float nh = clamp(dot(n, h), 0., 1.);
  float nv = clamp(dot(n, v), 0., 1.);
  float vh = clamp(dot(v, h), 0., 1.);
  float rough = mix(0.034, 0.121, 1.0 - resolve) * (0.50 + wind);
  float k = rough * rough;
  float d = 1.0 - nh * nh + k;
  float weight = 0.022 + 0.73 * pow(1.0 - vh, 5.0);
  float spec = weight * k * 0.082 / (d * d * (0.28 + 0.72 * nv));
  return 3.8 * spec / (3.8 + spec) * smoothstep(-0.07, 0.16, dot(n, l));
}

// Eddies of suspended sediment and plankton. Stretch the flow along the
// currents and roll their outer edges into fine filaments.
vec3 seaTint(vec3 dir, float depth, vec3 water, float shelf, float flow, out float filament) {
  vec3 p = dir * 4.3 + uSeedOffset * 0.34;
  vec3 eddy = textureLod(uWeatherNoise, p * 0.14 + vec3(uTime * 0.0007, 0., 0.), 0.).rgb - 0.5;
  vec3 channels = textureLod(uWeatherNoise, (p + 1.8 * eddy) * vec3(0.27, 0.64, 0.28), 0.).rgb;
  float drift = dot(channels, vec3(0.69,0.22,0.09));
  float front = 0.48 - drift + 0.053 * eddy.y;
  vec3 rip = textureLod(uWeatherNoise, p * 1.13 + 0.25 * channels, 0.).rgb;
  front += dot(rip.xy - 0.5, vec2(0.052, 0.037));
  filament = exp(-abs(front) * 36.) * smoothstep(0.30, 0.73, channels.b) * (0.37 + 0.83 * rip.z);
  float shoal = smoothstep(0.10, 0.45, depth);
  float gather = smoothstep(-0.01, 0.33, eddy.x + channels.b * 0.37);
  float wash = gather * (smoothstep(0.42, 0.71, drift) * 0.39 + filament * 0.76);
  float pigment = dot(uShallow, vec3(0.21, 0.72, 0.07));
  float ink = mix(0.76, 1.06, channels.g * 0.71 + rip.r * 0.29);
  vec3 bright = mix(uShallow, vec3(pigment), 0.16);
  vec3 waterTint = water * mix(1., ink * 0.81, shoal) * mix(0.82, 1.08, channels.r);
  vec3 caustic = mix(waterTint, bright, min(0.56, wash * shoal * (0.040 + flow * 0.31)));
  return caustic + (water + uShallow) * shelf * filament * 0.22;
}

// Rafts ride a slow convection current. Fine clinker cools first, leaving
// uninterrupted hot edges where two rafts are pulling apart.
vec3 caldera(vec3 dir, vec3 up, vec3 P, vec3 V, float depth, float footprint, vec3 light, vec3 ambient) {
  vec3 p = dir + uSeedOffset * 0.017;
  vec3 t = vec3(0.0032, -0.0014, 0.0008) * uTime;
  vec3 a = textureLod(uWeatherNoise, p * 0.75 - t, 0.).rgb - 0.5;
  vec3 q = p + 0.103 * a + t;
  vec3 b = textureLod(uWeatherNoise, q.zxy * 2.81 + t.zyx, 0.).rgb - 0.5;
  vec3 c = textureLod(uWeatherNoise, q.yzx * 8.27 + 0.22 * b - 1.8 * t, 0.).rgb - 0.5;
  vec3 uv = q + 0.023 * b + 0.0052 * c;
  vec4 plate = textureLod(uCells, uv * 1.39, 0.);
  vec4 clinker = textureLod(uCells, uv.yzx * 5.93 + b * 0.13, 0.);
  float near = 1.0 - smoothstep(0.0014, 0.0053, footprint);
  float sand = 0.;
  if (near > 0.) {
    vec3 r = textureLod(uWeatherNoise, uv * vec3(27., 33., 17.) + 0.16 * c + t * 3., 0.).rgb;
    sand = (r.r + r.g - 1.) * near;
    float fine = 1. - smoothstep(0.0003, 0.0012, footprint);
    if (fine > 0.) sand += (textureLod(uCells, uv * 31. + c * 0.29, 0.).r - 0.42) * fine;
  }
  float coast = 1. - smoothstep(0., 0.085, depth);
  float vents = smoothstep(-0.14, 0.29, a.x - a.y * 0.49 + b.r * 0.36);
  float shear = (1. - smoothstep(0.026, 0.113, plate.g)) * (0.43 + 0.5 * plate.b + 0.16 * b.y);
  float split = (1. - smoothstep(0.014, 0.092, clinker.g)) * (0.39 + 0.61 * near);
  float cycle = sin(plate.a * 5.9 + a.z * 9.0 + uTime * 0.77);
  float melt = 0.1 + 0.48 * vents + 0.35 * shear + 0.13 * coast - plate.g * 0.52
             + 0.045 * cycle + 0.32 * b.g + 0.22 * c.r - 0.19 * clinker.g + 0.19 * sand;
  float glow = smoothstep(0.23, 0.69, melt + 0.13 * split);
  float core = smoothstep(0.48, 0.98, melt + 0.24 * split);
  float vein = split * smoothstep(0.12, 0.59, melt + clinker.a * 0.36);
  float heat = min(1.0, core * 0.94 + 0.14 * vein);
  vec3 hot = mix(uDeep * vec3(0.78, 0.28, 0.05), uShallow * vec3(1.22, 0.85, 0.58), heat * heat);
  hot *= glow * (1.45 + heat * 1.24) + vein * 0.55 + max(0., melt) * 0.16;
  vec3 rock = vec3(0.031, 0.022, 0.027) * (0.67 + 0.45 * plate.a + b.b + 0.8 * sand);
  float h = (0.0018 * plate.g + 0.00056 * clinker.g + 0.00047 * sand - 0.0011 * melt) * (1. - 0.75 * glow);
  vec3 normal = perturbNormal(P, up, h);
  float shine = boundedSunSpecular(normal, V, uSunDir, 0.48, 0.073);
  float nl = clamp(dot(normal, uSunDir), 0., 1.);
  return hot + rock * (light * nl + ambient) + light * shine * (0.26 + 0.43 * glow);
}

vec3 packIce(vec3 dir, vec3 up, vec3 P, vec3 V, float footprint, vec3 light, vec3 ambient) {
  vec3 p = dir + uSeedOffset * 0.072;
  vec3 shear = textureLod(uWeatherNoise, p * 1.43, 0.).rgb - 0.5;
  vec3 q = p + shear * 0.018;
  vec4 raft = textureLod(uCells, q * vec3(1.49, 2.66, 1.1), 0.);
  vec4 cracks = textureLod(uCells, q.zxy * 5.83 + 0.18 * shear, 0.);
  float near = 1. - smoothstep(0.00087, 0.0047, footprint);
  vec3 snow = textureLod(uWeatherNoise, p * vec3(7., 15., 8.) + shear * 0.44, 0.).rgb - 0.5;
  float grain = 0.;
  if (near > 0.)
    grain = near * (textureLod(uWeatherNoise, q * vec3(41., 107., 48.), 0.).b - 0.5);
  float edge = raft.g + 0.032 * snow.x + 0.013 * grain;
  float seam = (1. - smoothstep(0.014, 0.085, edge)) * (0.52 + 0.48 * raft.a);
  float ridges = (1. - smoothstep(0.01, 0.072, abs(edge - 0.087))) * (0.6 + 0.62 * snow.b);
  float splits = (1. - smoothstep(0.018, 0.096, cracks.g)) * (0.18 + 0.82 * near);
  float frost = smoothstep(0.23, 0.88, raft.b + snow.r * 0.44 + shear.g);
  vec3 color = mix(vec3(0.48, 0.76, 0.84), vec3(0.89, 0.95, 0.99), frost) * uIceColor;
  vec3 blue = uIceColor * vec3(0.028, 0.38, 0.56);
  color = mix(color, blue, clamp(seam + splits * 0.39 * (1. - frost), 0., 1.));
  color *= 0.91 + 0.14 * ridges + 0.093 * grain + snow.y * 0.13;
  float h = 0.0017 * raft.g + 0.00048 * ridges - 0.00052 * seam
          + 0.00021 * grain + 0.00052 * cracks.g + 0.00064 * snow.g;
  vec3 normal = perturbNormal(P, up, h);
  float rim = 1. - clamp(dot(up, V), 0., 1.);
  float polish = boundedSunSpecular(normal, V, uSunDir, 0.29 + 0.3 * frost, 0.09);
  vec3 scatter = vec3(0.09, 0.24, 0.31) * rim * rim * (0.23 + 0.84 * seam + 0.38 * ridges);
  return color * (light * (0.22 + 0.78 * max(dot(normal, uSunDir), 0.0)) + ambient)
       + light * (polish * 0.64 + scatter);
}
`;
