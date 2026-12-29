// March between two spherical boundaries. Front/back faces represent the
// incoming and outgoing shell intervals. A grazing ray missing the inner
// sphere is split at its closest approach, never integrated twice.
export const CLOUD_VOLUME_GLSL = /* glsl */ `
#if CLOUD_OCTAVES >= 4 && !defined(CIRRUS) && !defined(FLAT_SHADED)
float chargeLight(vec3 p, float storm) {
  if (storm < 0.19) return 0.;
  // Discharges are regional and diffuse inside a storm. Fade in and out
  // over several frames instead of flashing the entire sky.
  float phase = uTime * 0.27 + dot(uCloudOffset, vec3(0.031));
  float t = fract(phase);
  float pulse = smoothstep(0.06, 0.126, t) * (1. - smoothstep(0.13, 0.26, t));
  if (pulse < 0.001) return 0.;
  vec2 field = textureLod(uWeatherNoise, p * 1.13 + floor(phase) * 0.47, 0.).rg;
  return storm * pulse * smoothstep(0.56, 0.83, field.g - field.r * 0.17);
}

vec4 volumeCloud(vec3 view, vec3 up, vec3 worldP, float daylight, float sunDot) {
  mat3 rot = mat3(uCloudInvMatrix);
  vec3 eye = rot * (toPlanetUnits(cameraPosition) - uPlanetCenter);
  vec3 ray = -(rot * view);
  vec3 light = rot * uSunDir;
  const float shell = 0.035;
  const float invShell = 1. / shell;
  float inner = uRadius - shell * 0.5;
  vec2 outerT = raySphere(eye, ray, vec3(0.), uRadius + shell * 0.5);
  if (outerT.y < 0.) return vec4(0.);
  vec2 innerT = raySphere(eye, ray, vec3(0.), inner);
  if (innerT.y < innerT.x) innerT = vec2(-dot(eye, ray));
  float start = max(0., gl_FrontFacing ? outerT.x : innerT.y);
  float span = (gl_FrontFacing ? innerT.x : outerT.y) - start;
  if (span <= 0.) return vec4(0.);
  float grazing = smoothstep(0.044, 0.19, span);
  float detail = 1. - smoothstep(0.32, 2., start);
#if CLOUD_OCTAVES >= 5
  int steps = 9 + int(10. * grazing + (3. + 10. * grazing) * detail);
#else
  int steps = 6 + int(4. * grazing);
#endif
  float ds = span / float(steps);
  // Decouple neighbouring rays at grazing incidence. Without this the
  // quantised intervals appear as parallel slices across small clouds.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float bias = mix(0.095, 0.63, smoothstep(0.026, 0.142, span));
  vec3 samplePos = eye + ray * (start + ds * (0.5 + bias * (noise - 0.5)));
  float transmission = 1.;
  // Accumulate loop-invariant lighting weights as 4 scalars instead of live vec3 colours,
  // reducing register pressure and deferring sunTransmittance/shadow calls until after clear-sky exit.
  float sunScalAcc = 0.;
  float sunEdgeAcc = 0.;
  float ambAcc = 0.;
  float chargeAcc = 0.;
  // Rigid advection avoids accumulating shear across the poles over
  // time. Only the cloud top leans, relative to its shadow footprint.
  float angle = 0.23 * uCloudTime;
  mat2 advect = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  vec3 wind = vec3(-0.0012, 0.0016, 0.0008) * uTime;
  float facing = max(dot(ray, light), 0.);
  float horizon = 1. - smoothstep(-0.11, 0.28, sunDot);
  float forward = pow(facing, 8.) * 0.5 + pow(facing, 44.) * 0.82;
  float sunStep = 0.014 + 0.022 * (1. - clamp(sunDot, 0., 1.));
  float sunClimb = sunDot * (sunStep * invShell);
  float elevation = 0.53 + 0.41 * smoothstep(0.0, 0.82, sunDot);
  float opacityK = -1.44269504 * ds * 133.;
  float edgeK = 0.17 + 0.24 * horizon;
  float overK = 3.36 + horizon * 1.7;
#if CLOUD_OCTAVES >= 5
  float fine = detail * (1. - smoothstep(0.003, 0.008, ds));
#endif
  for (int i = 0; i < 32; ++i) {
    if (i >= steps || transmission < 0.024) break;
    vec3 x = samplePos;
    samplePos += ray * ds;
    vec4 weather = weatherSample(x);
    if (weather.r < 0.014) continue;
    float h = clamp((length(x) - inner) * invShell, 0., 1.);
    float base = 0.27 - 0.22 * weather.r;
    float top = 0.33 + 0.67 * weather.g;
    if (h > top + 0.06 || h < base - 0.075) continue;
    // Turbulence advects the internal structure independently of the
    // larger moving pressure field. Worley erosion scallops the sunlit rim.
    vec3 p = x;
    p.xz = advect * (x.xz - vec2(x.z, -x.x) * ((h - 0.45) * (0.015 - 0.011 * weather.b)));
    // Extend small billows radially, so consecutive depth samples follow
    // a plume instead of averaging unrelated noise through the whole deck.
    p *= 1. - (h - 0.5) * shell * (0.39 + 0.32 * weather.b);
    p += uCloudOffset * 0.055;
    vec3 w = textureLod(uWeatherNoise, p * 5.7 + wind, 0.).rgb - 0.5;
    float puff = 0.46 - textureLod(uCells, p * 8.81 + 0.19 * w + wind * 1.21, 0.).r;
    float billow = w.r + 0.43 * w.b + (0.84 + 0.39 * weather.b) * puff;
#if CLOUD_OCTAVES >= 5
    if (fine > 0.) {
      // tuft adds at most 0.48 * 0.86 * fine <= 0.413 * fine to billow; skip the
      // cache-heavy 33.7x 3D fetch whenever density is mathematically guaranteed < 0.008.
      float billowMax = billow + 0.413 * fine;
      float riseMax = clamp(billowMax * (0.13 + 0.18 * weather.b), -0.12, 0.09);
      float summitMax = min(top, top - 0.065 + riseMax);
      float profMax = smoothstep(base - 0.075, base + 0.145, h)
                    * (1. - smoothstep(summitMax - 0.22, summitMax + 0.06, h));
      if (weather.r * profMax + billowMax * 0.56 - 0.141 <= 0.008) continue;
      vec2 tuft = textureLod(uCells, p * 33.7 + 0.31 * w + wind * 3.2, 0.).rg;
      float crease = 1. - smoothstep(0.01, 0.13, tuft.g);
      billow += (0.48 - tuft.r - 0.094 * crease) * (0.86 * fine);
    }
#endif
    // In convective cells the ridges rise into the light and their
    // neighbours cast deeper shadows. Keep the shell boundary soft.
    float rise = clamp(billow * (0.13 + 0.18 * weather.b), -0.12, 0.09);
    float summit = min(top, top - 0.065 + rise);
    float profile = smoothstep(base - 0.075, base + 0.145, h)
                  * (1. - smoothstep(summit - 0.22, summit + 0.06, h));
    float density = max(0., weather.r * profile + billow * 0.56 - 0.141)
                  * smoothstep(0.0, 0.45, weather.r);
    if (density < 0.008) continue;
    float opacity = 1. - exp2(density * opacityK);
    float shade = 1.;
    if (daylight > 0.01) {
      vec4 sunward = weatherSample(x + light * sunStep);
      float over = max(0., 0.33 + sunward.g * 0.67 - h - sunClimb);
      float roof = max(0., summit - h);
      float fold = max(0., 0.13 - billow) * detail * weather.r;
      float optical = over * overK * sunward.r + roof * 2.87 * weather.r + density * 0.65 + fold * 1.46;
      shade = exp2(-1.44269504 * optical) * 0.95 + 0.05;
    }
    float powder = 1. - exp2(-5.1937021 * density);
    float edge = (1. - powder) * edgeK;
    float weight = transmission * opacity;
    sunScalAcc += weight * (shade * (elevation + forward + 0.41 * powder) + 0.107 * elevation);
    sunEdgeAcc += weight * (shade * edge);
    ambAcc += weight * (0.52 + 0.67 * h);
    if (weather.a > 0.19) chargeAcc += weight * chargeLight(x, weather.a);
    transmission *= (1. - opacity);
  }
  float a = 1. - transmission;
  if (a < 0.004) return vec4(0.);
  vec3 sunLight = daylight > 0.001
    ? uSunColor * sunTransmittance(worldP) * daylight * ringShadow(worldP) * moonShadow(worldP)
    : vec3(0.0);
  vec3 sunlight = sunLight * 0.62 * mix(vec3(1.), vec3(1.11, 0.61, 0.39), horizon * 0.74);
  vec3 ambient = (uAmbient * 0.32 + uSkyLight * 0.59 + vec3(0.108, 0.165, 0.262)) *
                 (0.045 + 0.95 * smoothstep(-0.27, 0.49, sunDot));
  vec3 midnight = vec3(0.003, 0.006, 0.014) * (1. - daylight);
  vec3 L = sunlight * (vec3(sunScalAcc) + sunEdgeAcc * vec3(1., 0.82, 0.61))
         + ambient * ambAcc + midnight * a
         + vec3(0.72, 0.76, 1.24) * (chargeAcc * (0.8 - 0.54 * daylight));
  vec3 c = L / max(0.001, a);
  if (uIridescence > 0.) {
    vec3 pearl = 0.5 + 0.5 * cos(6.28318 * (vec3(0., 0.33, 0.67) + a * 0.9 + dot(view, up) * 1.2 + uCloudTime * 1.6));
    c *= mix(vec3(1.), 0.6 + pearl * 0.79, uIridescence * daylight * (1. - 0.56 * a));
  }
  float clear = 1. - 0.31 * uTidalLock;
  return vec4(c * uCloudColor, a * clear * 0.91);
}
#endif
`;
