// A common angular coordinate system for the weather pass and its consumers.
// The octahedron avoids longitude seams and spending most texels on the poles.
export const WEATHER_GLSL = /* glsl */ `
uniform sampler2D uWeatherMap;
uniform bool uWeatherMapped;
vec2 foldOct(vec2 p) {
  return (1. - abs(p.yx)) * (step(vec2(0.), p) * 2. - 1.);
}
vec2 weatherUV(vec3 p) {
  p /= dot(abs(p), vec3(1.));
  return 0.5 * (p.z >= 0. ? p.xy : foldOct(p.xy)) + 0.5;
}
vec3 weatherDirection(vec2 uv) {
  vec2 p = 2. * uv - 1.;
  vec3 d = vec3(p, 1. - dot(abs(p), vec2(1.)));
  if (d.z < 0.) d.xy = foldOct(p);
  return normalize(d);
}

// Condensate, cloud top, convection and storm charge. Spiral the synoptic
// field but leave smaller cumulus intact to avoid stretching clouds into
// smooth, solid ribbons around a vortex.
vec4 weatherAt(vec3 dir, int octaves) {
  vec3 p = dir;
  float front = 0.;
  float storm = 0.;
  for (int i = 0; i < 4; i++) {
    vec4 st = uStorms[i];
    if (st.w == 0.) continue;
    float d = max(0., 1. - dot(dir, st.xyz));
    float k = exp(-d * 38.);
    if (k < 0.001) continue;
    p = rotateAxis(p, st.xyz, st.w * k * (1.76 + 0.18 * sin(uCloudTime * 17. + float(i))));
    float charge = abs(st.w) * (k - exp(-d * 750.));
    front += charge * 0.22;
    storm += charge;
  }
  if (uGreatStorm.w != 0.) {
    float d = max(0., 1. - dot(dir, uGreatStorm.xyz));
    float k = exp(-d * 7.5);
    p = rotateAxis(p, uGreatStorm.xyz, uGreatStorm.w * k * (4.3 + 0.29 * sin(uCloudTime * 28.)));
    float r = sqrt(d);
    float wall = (r - 0.081) * 32.;
    front += abs(uGreatStorm.w) * (k * 0.155 + 0.12 * exp(-wall * wall) - exp(-d * 458.) * 0.86);
    storm += abs(uGreatStorm.w) * (k - exp(-d * 458.));
  }
  vec3 q = p * uCloudScale + uCloudOffset;
  vec3 warp = textureLod(uWeatherNoise, q * 0.13 + vec3(0., uCloudTime * 0.21, 0.), 0.).rgb - 0.5;
  q += warp * 0.92;
  float systems = snoise(q * 0.42 + vec3(3.3, uCloudTime * 0.5, -1.7));
  float lat2 = p.y * p.y;
  float bands = 1. - lat2 * (18. - lat2 * (48. - lat2 * 32.)); // cos(6 * latitude)
  float base = 0.455 + systems * 0.145 + 0.068 * bands + front + clamp((uCloudCoverage - 0.5) * 0.72, -0.31, 0.147);
  if (uTidalLock > 0.001) {
    float sub = dot(dir, mat3(uCloudInvMatrix) * uSunDir);
    float ring = (sub - 0.52) / 0.28;
    base += (exp(-ring * ring) * 0.166 - (1. - smoothstep(-0.55, -0.05, sub)) * 0.26) * uTidalLock;
  }
  if (base <= -0.03) return vec4(0.);
  vec3 fp = q * vec3(1.32, 1.93, 1.32);
  float swell = snoise(fp) * 0.27 + snoise(fp * 2.03 + 14.2) * 0.135;
  float coarse = base + swell;
  if (coarse <= 0.325) return vec4(0.);
  float air = coarse;
  if (octaves >= 3) air += snoise(fp * 4.13 + 3.) * 0.068;
  if (octaves >= 4) air += snoise(fp * 8.16 - 9.) * 0.037;
  // Erode the ridges in the original, non-swirled frame.
  vec3 cells = dir * (2.27 + uCloudScale * 0.56) + uCloudOffset * 0.27;
  vec3 puff = textureLod(uCells, cells + 0.18 * warp + uCloudTime * 0.48, 0.).rgb;
  float towers = clamp(0.5 + systems * 0.45 + storm * 0.36 + (puff.b - 0.5) * 0.46, 0., 1.);
  air += (0.445 - puff.r) * (0.33 + min(storm, 1.) * 0.25);
  float cloud = smoothstep(0.49, 0.799, air);
  float height = clamp(0.12 + (air - 0.47) * 1.66 + towers * 0.18 + 0.47 * (0.42 - puff.r), 0.04, 1.);
  return vec4(cloud, height, towers, min(storm, 1.));
}

vec4 weatherSample(vec3 p) {
  return textureLod(uWeatherMap, weatherUV(p), 0.);
}
`;
