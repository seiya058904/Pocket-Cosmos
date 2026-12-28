import * as THREE from 'three';
import { VOLUME_NOISE_GLSL } from '../shaders/noise';

const VERT = /* glsl */ `
attribute vec3 aUV;
// Angular slope of the base oval and radial span of this curtain.
attribute vec2 aSlope;
uniform float uTime;
centroid varying vec3 vUV;
varying float vPole;
centroid varying vec3 vWorldPos;
centroid varying vec3 vNormal;
void main() {
  vUV = aUV;
  // Bend the field lines poleward. An oscillating fold moves around each
  // oval, with a slower, higher ribbon trailing the lower curtain.
  float phi = aUV.x * 6.283185307;
  float dir = sign(position.y);
  vPole = dir;
  float phase = aUV.z * 1.68 + dir * 2.72;
  float fold = 5. * phi + phase + uTime * .34;
  float ripple = 12. * phi - uTime * .63 + 1.85 * sin(fold);
  float fringe = 31. * phi - uTime * 1.28;
  float tilt = .019*sin(fold) + .013*sin(ripple) + .003*sin(fringe) - .029*aUV.y;
  float dTilt = .095*cos(fold) + .013*cos(ripple)*(12.+9.25*cos(fold)) + .093*cos(fringe);
  float r = length(position);
  vec3 radial = normalize(vec3(position.x,0.,position.z));
  vec3 wind = radial - vec3(0.,.33 * dir,0.);
  vec3 p = position + wind * tilt;
  vec3 unit = normalize(p);
  // Differentiate the moving fold at the vertices. Screen derivatives
  // of a single triangle expose hard vertical facets in a low pass.
  vec3 around = vec3(-p.z,0.,p.x) + wind * dTilt
    + (radial*abs(position.y)-vec3(0.,length(position.xz)*dir,0.))*aSlope.x;
  vec3 along = aSlope.y * position / r - .029*wind;
  around -= dot(around,unit)*unit;
  along = aSlope.y * unit + (along-dot(along,unit)*unit) * r / length(p);
  vNormal = mat3(modelMatrix) * normalize(cross(around,along));
  p = unit * r;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${VOLUME_NOISE_GLSL}
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uPlanetCenter;
uniform float uAurora;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uDay;
centroid varying vec3 vUV;
varying float vPole;
centroid varying vec3 vWorldPos;
centroid varying vec3 vNormal;
void main() {
  float v = clamp(vUV.y, 0., 1.);
  float t = uTime + vUV.z * 7.;
  float hemi = vPole;
  float phi = vUV.x * 6.283185307 + t * 0.032 + 0.009 * sin(4. * v + t) + hemi * 0.54;
  vec2 ring = vec2(cos(phi),sin(phi));
  vec3 light = textureLod(uWeatherNoise, vec3(ring * 0.65, t * 0.032), 0.).rgb;
  float px = fwidth(vUV.x);
  float fine = 1. - smoothstep(0.0022, 0.008, px);
  float knots = snoise(vec3(ring * 5.2, t * 0.25));
  float beams = snoise(vec3(ring * 21.4, t * 0.62));
  float arc = smoothstep(0.25, 0.63, light.g + 0.13 * knots);
  float traces = textureLod(uWeatherNoise, vec3(ring * 14.9, t * 0.29), 0.).g - 0.5;
  float rays = max(0., 0.55 + knots * 0.39 + beams * 0.38 * fine + traces * 0.86 * (1. - smoothstep(0.0004, 0.002, px)));
  float altitude = (v - 0.168 - 0.093 * light.r) * 13.;
  float core = exp(-altitude * altitude);
  float veil = smoothstep(0.,0.2,v) * (1. - smoothstep(0.19, 0.81 + light.r * 0.19, v));
  // A single folded sheet should lose intensity at its silhouette, where
  // the front and back meet. This removes a hard doubled stripe in a dive.
  vec3 normal = normalize(vNormal);
  float facing = abs(dot(normal, normalize(cameraPosition - vWorldPos)));
  float fade = (0.076 + 0.92 * arc) * (0.74 * veil * rays + core * 0.35) * smoothstep(0., 0.33, facing);
  vec3 up = normalize(vWorldPos - uPlanetCenter);
  float night = 1. - smoothstep(-0.46,0.32,dot(up, uSunDir));
  vec3 col = mix(uColorA, uColorB, smoothstep(0.24,0.8,v + 0.13 * knots));
  col += vec3(0.26,0.82,0.86) * (0.42 * core + max(0., rays - 0.56) * 0.37);
  float a = fade * mix(uDay,1.12,night) * uAurora * mix(1.,0.52,vUV.z);
  gl_FragColor = vec4(col * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createAuroraMaterial(shared: Record<string, THREE.IUniform>, day = 0.12): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'AuroraMaterial',
    uniforms: {
      uTime: shared.uTime,
      uWeatherNoise: shared.uWeatherNoise,
      uDay: { value: day },
      uSunDir: shared.uSunDir,
      uPlanetCenter: shared.uPlanetCenter,
      uAurora: { value: 0 },
      uColorA: { value: new THREE.Color() },
      uColorB: { value: new THREE.Color() },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
}

/** A doubled oval around each magnetic pole. */
export function createAuroraGeometry(seed: number, segments = 224, giant = false): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const slopes: number[] = [];
  let base = 0;
  for (const pole of [1, -1]) for (let layer = 0; layer < 2; layer++) {
    const bottom = (giant ? 1.004 : 1.03) + 0.006 * layer;
    const top = (giant ? 1.125 : 1.19) + 0.023 * layer;
    const ph = ((Math.imul(seed, 0x9e3779b1) >>> 0) / 0x100000000) * Math.PI * 2 + pole + 0.12 * layer;
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const phi = u * Math.PI * 2;
      const colat = (giant ? 0.29 : 0.33) + 0.073 * layer + 0.064 * Math.sin(phi + ph) + 0.04 * Math.sin(3 * phi + ph * 7) + 0.025 * Math.sin(7 * phi + ph * 3);
      const slope = .064*Math.cos(phi+ph) + .12*Math.cos(3*phi+ph*7) + .175*Math.cos(7*phi+ph*3);
      slopes.push(slope,top-bottom,slope,top-bottom);
      const dx = Math.sin(colat) * Math.cos(phi);
      const dy = Math.cos(colat) * pole;
      const dz = Math.sin(colat) * Math.sin(phi);
      positions.push(dx * bottom, dy * bottom, dz * bottom, dx * top, dy * top, dz * top);
      uvs.push(u, 0, layer, u, 1, layer);
    }
    for (let i = 0; i < segments; i++) {
      const a = base + i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    base += (segments + 1) * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('aUV', new THREE.Float32BufferAttribute(uvs, 3));
  g.setAttribute('aSlope', new THREE.Float32BufferAttribute(slopes, 2));
  g.setIndex(index);
  return g;
}
