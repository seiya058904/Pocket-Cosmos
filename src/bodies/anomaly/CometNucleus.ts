import * as THREE from 'three';
import { Simplex3 } from '../../core/noise';
import { mulberry32 } from '../../core/rng';
import type { CometParams } from './params';

type Pit = CometParams['pits'][number];

export interface Vent {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  power: number;
}

/**
 * Sweep closed, irregular cross-sections along the long axis. Unlike a
 * radial sphere, the two lobes can overhang the neck. Relief and pit
 * coordinates are continuous at the angular seam and at both end caps.
 */
export function nucleusGeometry(p: CometParams, museum: boolean): { geometry: THREE.BufferGeometry; vents: Vent[] } {
  const noise = new Simplex3(mulberry32(p.seed));
  const pits = p.pits.map((pit: Pit) => {
    const s = Math.sin(pit.u * Math.PI);
    return { ...pit, x: Math.cos(pit.u*Math.PI), y: s * Math.cos(pit.v), z: s * Math.sin(pit.v) };
  });
  const sample = (u: number, v: number, out: THREE.Vector3) => {
    const x = Math.cos(u * Math.PI);
    const radius = Math.sin(u * Math.PI);
    const y = Math.cos(v) * radius;
    const z = Math.sin(v) * radius;
    const neck = (x - .15) / .24;
    const blend = Math.exp(-neck * neck);
    const girth = (1 - blend * p.waist) * (1 - .21 * x);
    let relief = 1 + .16 * noise.noise(x*1.74, y*1.56, z*1.58)
      + .085 * noise.noise(x*4.52, y*4.1, z*4.4)
      + .033 * noise.noise(x*10.3, y*8.8, z*9.1)
      + .009 * noise.noise(x*27, y*22, z*24);
    let basin = 0;
    for (const pit of pits) {
      const dx = pit.x - x, dy = pit.y - y, dz = pit.z - z;
      const d2 = (dx*dx + dy*dy + dz*dz) / (pit.width * pit.width);
      if (d2 > 2.25) continue;
      const d = Math.sqrt(d2);
      const hole = 1 - THREE.MathUtils.smoothstep(d, .48, 1.);
      const rim = (d - 1.) * 6.8;
      relief += pit.depth * (.24 * Math.exp(-rim * rim) - hole);
      basin = Math.max(basin, hole);
    }
    const r = girth * relief;
    const shear = p.shear * Math.sin(2.75 * x);
    out.set(
      x * p.axes[0] * (.71 + .29 * relief),
      y * p.axes[1] * r + shear,
      z * p.axes[2] * r + .036 * Math.sin(x * 5.2),
    );
    return basin;
  };
  const around = museum ? 22 : 108;
  const rows = museum ? 18 : 118;
  const count = (rows - 1) * around + 2;
  const pos = new Float32Array(count * 3);
  const pit = new Float32Array(count);
  const index = new Uint16Array(6 * (rows - 1) * around);
  const point = new THREE.Vector3();
  let cursor = 0;
  const at = (j: number, i: number) => j === 0 ? 0 : j === rows ? count - 1 : (j - 1) * around + (i % around) + 1;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < around; i++) {
      const a = at(j, i);
      if (i === 0 || (j !== 0 && j !== rows)) {
        pit[a] = sample(j/rows, i*2*Math.PI/around, point);
        point.toArray(pos, a*3);
      }
      if (j === rows) continue;
      const b = at(j + 1, i), c = at(j + 1, i + 1), d = at(j, i + 1);
      if (j < rows - 1) {
        index[cursor++] = a;
        index[cursor++] = b;
        index[cursor++] = c;
      }
      if (j > 0) {
        index[cursor++] = a;
        index[cursor++] = c;
        index[cursor++] = d;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aPit', new THREE.BufferAttribute(pit, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  const vents = pits.filter(pit => pit.jet > 0).map(pit => {
    const center = new THREE.Vector3();
    sample(pit.u, pit.v, center);
    // A vent rises from the pit floor, along the broad slope of its cliff.
    const du = new THREE.Vector3();
    const dv = new THREE.Vector3();
    sample(pit.u + .024, pit.v, du);
    sample(pit.u - .024, pit.v, point);
    du.sub(point);
    sample(pit.u, pit.v + .083, dv);
    sample(pit.u, pit.v - .083, point);
    const normal = du.cross(dv.sub(point)).normalize();
    return { center, normal, power: pit.jet };
  });
  return { geometry, vents };
}

export const ROCK_VERT = /* glsl */ `
attribute float aPit;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vBasin;
void main() {
  vLocal = position;
  vBasin = aPit;
  vec4 wp = modelMatrix * vec4(position, 1.);
  vWorld = wp.xyz;
  mat3 im = mat3(modelMatrix);
  vNormal = normalize(im * (normal / max(vec3(1.e-9), vec3(dot(im[0],im[0]),dot(im[1],im[1]),dot(im[2],im[2])))));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ROCK_FRAG = /* glsl */ `
#ifdef COMET_SHADOW
uniform highp sampler2DShadow uSunDepth;
uniform mat4 uSolarView;
#endif
uniform highp sampler3D uNoise;
uniform highp sampler3D uCells;
uniform vec3 uSun;
uniform float uIce;
uniform vec3 uGas;
uniform float uOn;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vBasin;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 P = vLocal;
  float px = length(fwidth(P));
  float keep = 1. - smoothstep(.0024,.010,px);
  float micro = 1. - smoothstep(.0006,.0034,px);
  vec4 large = texture(uNoise, P * 1.38);
  vec4 lumps = texture(uCells, P * 1.7 + (large.bra - .5) * .108);
  vec4 scar = texture(uNoise, P * 3.64 + .257 * large.gbr);
  vec4 chips = mix(vec4(.5,.17,.5,.5),texture(uCells, P * 6.8 + scar.arg * .13), keep);
  vec4 grain = mix(vec4(.5),texture(uNoise, P * 14.7 + .19 * scar.gbr), micro);
  float layer = P.y * 151. + 17. * P.z + P.x * P.x * 37. + 5.3 * large.b + scar.g;
  float strata = .5 + .5 * keep * sin(layer + .63 * sin(2.5 * layer));
  float fissure = mix(.71,smoothstep(.006,.096,lumps.g + (scar.g-.5)*.077),
    1.-smoothstep(.015,.042,px));
  float ice = smoothstep(.75-uIce*.64, 1.04-uIce*.7,
    large.r + .34 * (scar.g-.5) + .25 * (grain.r-.5) + .19 * vBasin);
  float frost = smoothstep(.0,.31,chips.g) * (.42 + grain.g);
  float bump = .005 * (.34 * fissure - .63 * lumps.r + scar.a * .56)
    + keep * (.00061 * grain.r + .00051 * frost + .00127 * strata);
  vec3 dp1 = dFdx(vWorld), dp2 = dFdy(vWorld);
  vec3 R1 = cross(dp2, N), R2 = cross(N, dp1);
  float det = dot(dp1,R1);
  float scale = length(dp1) / max(.000001, length(dFdx(vLocal)));
  vec3 slope = (R1 * dFdx(bump) + R2 * dFdy(bump)) * scale;
  // Compress the normal perturbation near cliffs. The projected tangent
  // area approaches zero on grazing rays, especially across pit rims.
  vec3 tilt = sign(det) * slope / max(abs(det), 1.e-11);
  N = normalize(N - tilt * inversesqrt(1. + 2.4 * dot(tilt, tilt)));
  float light = 1.;
#ifdef COMET_SHADOW
  vec3 offset = .00146 * scale * vNormal * (1.-abs(dot(vNormal,uSun)));
  vec3 uvz = (uSolarView * vec4(vWorld+offset,1.)).xyz * .5 + .5;
  if (max(abs(uvz.x-.5),abs(uvz.y-.5)) < .499 && uvz.z < 1.) {
    uvz.z -= .00065;
    light = .25 * (textureOffset(uSunDepth,uvz,ivec2(1,0)) + textureOffset(uSunDepth,uvz,ivec2(-1,0))
      + textureOffset(uSunDepth,uvz,ivec2(0,-1)) + textureOffset(uSunDepth,uvz,ivec2(0,1)));
  }
#endif
  vec3 carbon = mix(vec3(.038,.041,.047), vec3(.31,.251,.214), large.a * .68 + .21 * strata);
  vec3 iceCol = mix(vec3(.108,.214,.28), vec3(.74,.875,.94), min(1.,.82*frost));
  vec3 mineral = mix(carbon, iceCol, ice) * (.56 + .44 * fissure) * (.67 + .64 * grain.g);
  float mu = max(.0, dot(N, uSun)) * light;
  float nv = max(.0, dot(N,V));
  float sky = .056 + .083 * vNormal.y * vNormal.y;
  vec3 diffuse = vec3(1.,.915,.76) * (1.47 * mu + .49 * mu/(mu + nv + .17));
  diffuse += sky * vec3(.39,.63,.97) + uGas * .11 * uOn;
  float glitter = pow(max(0., dot(N,normalize(uSun+V))), 86.);
  vec3 col = mineral * diffuse * (1.-.61*vBasin);
  col += light * ice * glitter * 1.22 * smoothstep(.3,.88,grain.a);
  col += uGas * (.064 * vBasin + .068 * pow(1.-min(1.,nv), 2.1)) * uOn;
  gl_FragColor = vec4(col, 1.);
}
`;
