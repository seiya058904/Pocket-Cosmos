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

vec4 volumeCloud(vec3 view, vec3 up, vec3 sunLight, float daylight, float sunDot) {
  mat3 rot = mat3(uCloudInvMatrix);
  vec3 eye = rot * (toPlanetUnits(cameraPosition) - uPlanetCenter);
  vec3 ray = -(rot * view);
  vec3 light = rot * uSunDir;
  const float shell = 0.035;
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
  float bias = mix(0.17, 0.69, smoothstep(0.026, 0.142, span));
  vec3 samplePos = eye + ray * (start + ds * (0.5 + bias * (noise - 0.5)));
  float transmission = 1.;
  vec3 L = vec3(0.);
  vec3 wind = vec3(-0.0031, 0.0023, 0.0008) * uTime;
  float facing = max(dot(ray, light), 0.);
  float horizon = 1. - smoothstep(-0.11, 0.28, sunDot);
  float forward = pow(facing, 8.) * 0.5 + pow(facing, 44.) * 0.82;
  vec3 sunlight = sunLight * 0.62 * mix(vec3(1.), vec3(1.11, 0.61, 0.39), horizon * 0.74);
  vec3 ambient = (uAmbient * 0.32 + uSkyLight * 0.59 + vec3(0.108, 0.165, 0.262)) *
                 (0.045 + 0.95 * smoothstep(-0.27, 0.49, sunDot));
  vec3 midnight = vec3(0.003, 0.006, 0.014) * (1. - daylight);
  float sunStep = 0.014 + 0.022 * (1. - clamp(sunDot, 0., 1.));
  for (int i = 0; i < 32; ++i) {
    if (i >= steps || transmission < 0.024) break;
    vec3 x = samplePos;
    samplePos += ray * ds;
    vec4 weather = weatherSample(x);
    if (weather.r < 0.014) continue;
    float h = clamp((length(x) - inner) / shell, 0., 1.);
    float base = 0.27 - 0.22 * weather.r;
    float top = 0.33 + 0.67 * weather.g;
    if (h > top + 0.06 || h < base - 0.075) continue;
    // Turbulence advects the internal structure independently of the
    // larger moving pressure field. Worley erosion scallops the sunlit rim.
    vec3 p = x + uCloudOffset * 0.055;
    vec3 w = textureLod(uWeatherNoise, p * 5.7 + wind, 0.).rgb - 0.5;
    float puff = 0.47 - textureLod(uCells, p * 8.81 + 0.39 * w - wind * 1.75, 0.).r;
    float billow = w.r + 0.56 * w.b + 0.82 * puff;
#if CLOUD_OCTAVES >= 5
    if (detail > 0.) billow += (0.46 - textureLod(uCells, p * 28.7 + w + wind, 0.).r) * (0.55 * detail * (1. - smoothstep(0.003, 0.008, ds)));
#endif
    float profile = smoothstep(base - 0.075, base + 0.17, h)
                  * (1. - smoothstep(top - 0.31, top + 0.06, h));
    float density = max(0., weather.r * profile + billow * 0.48 - 0.152)
                  * smoothstep(0.0, 0.45, weather.r);
    if (density < 0.008) continue;
    float opacity = 1. - exp(-density * ds * 133.);
    float shade = 1.;
    if (daylight > 0.01) {
      vec4 sunward = weatherSample(x + light * sunStep);
      float over = max(0., 0.33 + sunward.g * 0.67 - h - sunDot * (sunStep / shell));
      float roof = max(0., top - h);
      float optical = over * (2.73 + horizon * 1.7) * sunward.r + roof * 2.45 * weather.r + density * 0.79;
      shade = exp(-optical) * 0.93 + 0.07;
    }
    float powder = 1. - exp(-density * 3.6);
    float elevation = 0.53 + 0.41 * smoothstep(0.0, 0.82, sunDot);
    vec3 source = sunlight * (shade * (elevation + forward + 0.32 * powder) + 0.13 * elevation)
                + ambient * (0.56 + 0.63 * h) + midnight;
    if (weather.a > 0.19) source += vec3(0.72, 0.76, 1.24) * chargeLight(x, weather.a) * (0.8 - 0.54 * daylight);
    L += source * (transmission * opacity);
    transmission *= (1. - opacity);
  }
  float a = 1. - transmission;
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
