import { NOISE_GLSL } from '../../render/shaders/noise';

// The first three octaves use the original specimen's simplex field. Both the
// vertex displacement and the coast in the fragment program use this map.
export const HABITAT_FIELD = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uNoiseOff;
uniform highp sampler3D uWeatherNoise;
uniform float uSea;
uniform float uWater;
uniform float uDetail;
uniform int uTerrainPattern;
vec4 cellsAt(vec3 q) {
  return textureLod(uWeatherNoise, q, 0.);
}
float continent(vec3 p, float fw) {
  float a = .5 * snoise(p) * (1. - smoothstep(.25, .6, fw));
  a += .25 * snoise(p * 2.03) * (1. - smoothstep(.25, .6, fw * 2.03));
  a += .125 * snoise(p * 4.1209) * (1. - smoothstep(.25, .6, fw * 4.1209));
  return a;
}
vec2 habitat(vec3 q, float a, float v, float fw) {
  float h = continent(q, fw);
#ifdef DISC
  float wet = continent(q * .65 + 11.4, fw * .65);
#else
  float wet = continent(q * .7 + 17.3, fw * .7);
  if (uTerrainPattern == 1) {
    float canal = abs(sin(a * 18. + .65 * sin(v * 3.1415927)));
    h -= .23 * (1. - smoothstep(.07, .26, canal));
  } else if (uTerrainPattern == 2) {
    h += .17 * (1. - abs(sin(a * 24. + v * 2.5 + wet * 2.)));
  } else if (uTerrainPattern == 3) {
    h = .6 * h + .32 * continent(q * 2.2, fw * 2.2);
  } else if (uTerrainPattern == 4) {
    float rift = abs(sin(a * 11. + 3.6 * v + wet * 6.));
    h -= .28 * (1. - smoothstep(.06, .32, rift));
  }
  h += smoothstep(.72, .98, abs(v)) * .55;
#endif
  return vec2(h, wet);
}
float relief(vec3 pos, float a, float v) {
#ifdef DISC
  vec3 q = vec3(pos.x, 0., pos.z) * 2.1 + uNoiseOff;
  float h = habitat(q, a, v, .0).x;
  h += .38 * (1. - smoothstep(.14, .3, v + .06*h)) + .24 * smoothstep(.68,.86, v + .07*h);
  float border = smoothstep(.07, .14, min(v, 1. - v));
#else
  float h = habitat(pos * 2.2 + uNoiseOff, a, v, .0).x;
  float border = 1. - smoothstep(.85, 1., abs(v));
#endif
  return .047 * uWater * border * max(0., h - uSea - .048);
}
`;

// Shared materials for both the inside of a habitat ring and the stepped disc.
// Coordinates are in body units. Track the projected detail size across both
// axes, including the near-horizontal view from a low flying ship.
export const HABITAT_LAND = /* glsl */ `
vec4 crags(vec3 q, float fw) {
  vec4 base = cellsAt(q * .74);
  vec4 ridge = cellsAt(q * 1.54 + .31 * base.bra);
  vec4 grain = cellsAt(q * 3.67 + .51 * ridge.arg);
  vec4 moss = cellsAt(q * 11.7 + .48 * grain.bga);
  float coarse = aaKeep(fw * 8.);
  float fine = aaKeep(fw * 24.) * uDetail;
  float micro = aaKeep(fw * 76.) * uDetail;
  return vec4(
    coarse * (.18 * (base.r - .5) + .09 * (ridge.g - .5))
      + fine * .057 * (grain.b - .5) + micro * .017 * (moss.g - .5),
    (base.b - .5) * coarse + (grain.g - .5) * fine,
    (ridge.b - .5) * coarse + (grain.a - .5) * fine + (moss.r - .5) * micro,
    (1. - abs(2.*ridge.r-1.)) * (.4 + grain.b) * fine
  );
}

vec3 reliefNormal(vec3 n, vec3 wp, float reliefH) {
  vec3 dpdx = dFdx(wp);
  vec3 dpdy = dFdy(wp);
  vec3 r1 = cross(dpdy, n);
  vec3 r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = (dFdx(reliefH) * r1 + dFdy(reliefH) * r2) * uScale;
  return normalize(n - sign(det) * grad / max(abs(det), .00000000001));
}

float climate(vec3 p, float fw) {
  vec4 front = cellsAt(p * .21);
  vec4 wisps = cellsAt(p * .62 + front.gra * .39);
  vec4 spray = cellsAt(p * 1.8 + wisps.gbr * .46);
  vec4 curl = cellsAt(p * 4.3 + spray.gbr * .43);
  float h = .42 + .77 * (front.r - .5) + .43 * (front.b - .5);
  h += .346 * (wisps.g - .52) * aaKeep(fw * 4.);
  h += ((spray.a - .51) * .31 + (curl.b - .48) * .23) * aaKeep(fw * 16.) * uDetail;
  return h;
}

// Concentrate settlements along river deltas, with independently filtered
// windows, blocks, roads and commuter lights that merge into districts at scale.
vec3 settlements(vec3 P, vec2 uv, float h, float sea, float land, float fw) {
  vec4 coast = cellsAt(P * 1.27 + vec3(.158, .13, .5));
  float access = exp(-abs(h - sea - .026) * 14.);
  vec4 density = cellsAt(P * 3.37 + .47 * coast.rga);
  float people = smoothstep(.48,.79, coast.r + .42 * (coast.a - .5) + .22 * access + .46 * (density.r - .5));
  float area = land * (.01 + people * people) * (.24 + .85 * access) * (1. - smoothstep(.27,.55,h - sea));
  // Separate ward orientation, common transit line, curved access roads.
  vec2 trunk = uv * vec2(18., 21.) + coast.ag * 1.43;
  vec2 grid = uv * vec2(165.,182.) + 1.4 * coast.ba + 1.7 * density.gb;
  vec2 diagonal = mat2(.7071,.7071,-.7071,.7071) * grid;
  float ward = smoothstep(.42, .57, coast.g);
  float highway = max(aaLines(trunk.x, .011), aaLines(trunk.y, .014));
  float local = mix(max(aaLines(grid.x, .024), aaLines(grid.y, .038)),
    max(aaLines(diagonal.x, .024), aaLines(diagonal.y, .038)), ward);
  float blocks = hash12(floor(grid));
  float lamps = smoothstep(.26, .98, hash12(floor(grid * 2.)));
  float windows = mix(.17, lamps * blocks * 1.32, aaKeep(fw * 122.));
  float commuter = aaLines(trunk.x * .44 - uTime * .2, .05) * aaLines(trunk.y, .025);
  return area * (vec3(1., .49, .14) * (.035 + 3.44 * windows + 1.38 * local)
    + vec3(.43, .87, 1.) * (1.52 * highway + 4.7 * commuter));
}
`;
