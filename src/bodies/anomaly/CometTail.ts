import * as THREE from 'three';
import { Rng } from '../../core/rng';
import type { CometParams } from './params';
import type { Vent } from './CometNucleus';

/**
 * Solar-wind coordinates, +X downstream. Both the large-scale gas fan and
 * individual specks use this centerline. The plasma kinks propagate outward
 * while heavier dust lags behind along a curved trajectory.
 */
const STREAM = /* glsl */ `
uniform float uLength;
uniform float uBend;
uniform float uFan;
uniform float uTime;
uniform float uOn;
uniform float uExtend;
uniform float uConfine;
uniform vec3 uIon;
uniform vec3 uDust;
uniform vec3 uGas;
vec3 centerline(float t, float ion, vec2 slope) {
  float dist = t * uExtend;
  float phase = dist * 14. - uTime * 2.65;
  float travel = dist * 27. - uTime * 4.12;
  vec2 kink = vec2(sin(phase) + .45 * sin(travel), cos(phase*.84) + .7 * cos(travel)) * .026;
  float y = uBend * dist * dist * (1.42 - .21 * dist);
  vec2 path = mix(vec2(y, .16*y), kink * dist, ion);
  vec2 spread = slope * (.088 + dist * mix(.7, .23, ion) * uFan);
  return uConfine * vec3(dist * uLength * mix(.83, 1., ion), path + spread);
}
`;

export function streamerGeometry(p: CometParams, rng: Rng, museum: boolean): THREE.InstancedBufferGeometry {
  const sections = museum ? 23 : 80;
  const g = new THREE.InstancedBufferGeometry();
  const points = [];
  const index = [];
  for (let i = 0; i <= sections; i++) {
    points.push(i / sections, -1, 0, i / sections, 1, 0);
    if (i === 0) continue;
    const k = 2 * i;
    index.push(k-2,k,k+1,k-2,k+1,k-1);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setIndex(index);
  const streams: number[] = [];
  const origins: number[] = [];
  const add = (y: number, z: number, width: number, plasma: number, offset: number[] = [0,0,0], size = 1) => {
    streams.push(y,z,width,plasma);
    origins.push(...offset,size);
  };
  add(0, 0, 1, 0);
  add(0, 0, 1, 1);
  for (const frag of p.fragments) add(0, 0, .81, 1, frag.offset, frag.size * 2.05);
  for (let i = 0; i < (museum ? 16 : 64); i++) {
    const a = rng.range(0, 2*Math.PI);
    const spread = rng.range(.07,1.16);
    const plasma = i % 3 === 0 ? 1 : 0;
    let y = spread * Math.sin(a);
    if (!plasma) y += Math.sign(p.bend) * rng.range(-.22, .37);
    add(y, spread * Math.cos(a) * .73, rng.range(.038,.245), plasma);
  }
  g.setAttribute('aStream', new THREE.InstancedBufferAttribute(new Float32Array(streams),4));
  g.setAttribute('aStart', new THREE.InstancedBufferAttribute(new Float32Array(origins),4));
  g.instanceCount = streams.length / 4;
  return g;
}

export const TAIL_VERT = /* glsl */ `
${STREAM}
attribute vec4 aStream;
attribute vec4 aStart;
uniform vec3 uEye;
uniform float uFootprint;
varying vec4 vRay;
varying vec3 vShape;

vec3 origin() {
  return aStart.x > 0. ? vec3(.84 + (aStart.x - .84)*uConfine, aStart.yz) : vec3(0.);
}
vec3 stream(float t, vec2 slope, float ion) {
  vec3 p = centerline(t, ion, slope);
  float trail = t * 15. - uTime * 1.63 + slope.x * 19.;
  vec2 drift = .07 * (1. - aStream.z) * t * vec2(sin(trail*.75), cos(trail * .62));
  p.yz += drift * uExtend * uConfine;
  return origin() + p * aStart.w;
}
void main() {
  float t = position.x;
  float ion = aStream.w;
  vec3 p = stream(t, aStream.xy, ion);
  // Only the mean streamline orients the ribbon. Local turbulence can
  // reverse its projected derivative and flip a camera-facing strip.
  float slope = (1.-ion) * uBend * t * uExtend * (2.84 - .63 * t * uExtend);
  vec3 tangent = normalize(vec3(uLength * mix(.83, 1.,ion),
    aStream.xy * mix(.7,.23,ion) * uFan + vec2(slope, .16*slope)));
  vec3 eye = uEye - origin();
  vec3 lateral = cross(tangent, normalize(eye));
  float facing = length(lateral);
  lateral /= max(.003, facing);
  float width = aStream.z * aStart.w * uConfine * (.24 + t * uExtend * mix(1.54,.34,ion) * uFan);
  float px = uFootprint * length(uEye-p);
  float w = max(width, px * 2.);
  vRay = vec4(position.xy, ion, aStream.x * 3.86 + aStream.y * 8.14);
  float gain = (aStream.z > .4 ? 1. : .224) * width / w;
  vShape = vec3(gain, facing, aStream.z);
  p += lateral * position.y * w;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
}
`;

export const TAIL_FRAG = /* glsl */ `
${STREAM}
uniform highp sampler3D uNoise;
varying vec4 vRay;
varying vec3 vShape;
void main() {
  float t = vRay.x;
  float x = vRay.y;
  float ion = vRay.z;
  float phase = vRay.w;
  float wave = mix(.18, .42, ion) * uTime;
  vec4 n = texture(uNoise, vec3(t*.86 - wave*.21, x*.23, phase));
  vec4 grit = texture(uNoise, vec3(t*2.4 - wave*.62, x*2.5 + n.g*.31, phase+1.5));
  float wobble = (n.g - .5) * mix(.12,.31,ion);
  float d = x + wobble;
  float broad = vShape.z > .4 ? 1. : .36;
  float core = exp(-d*d*mix(4.5, 8., broad));
  float braid = sin(52. * d + n.r*4. + t*25. - wave * 3.);
  float silk = max(.055,.35 + .96 * (grit.r-.28) + .5 * n.a + .16 * braid);
  float pulses = 1. + ion * (.52 * cos(t*19. - uTime*3.3 + n.g*3.) - .18);
  float shade = core * silk * pulses * (.31 + .94 * n.b);
  float fade = (1. - smoothstep(.54, 1., t)) * smoothstep(.025,.19,t) / (1.+t*2.21);
  vec3 color = mix(uDust,uIon,ion);
  color = mix(color, uGas, .56 * (1. - smoothstep(.07,.4,t)));
  color = mix(color, vec3(.85,.95,1.), core * (.12 + .16 * ion) * (1. - t));
  float gain = vShape.x * (.76 + .28 * vShape.y) * mix(.48,.98,ion);
  vec3 light = color * shade * fade * gain * uOn;
  gl_FragColor = vec4(light,0.);
}
`;

/** Fine ballistic dust. Alpha is coverage-free in the HDR accumulation pass. */
export function dustGeometry(rng: Rng, n: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const samples = new Float32Array(n * 3);
  const detail = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    samples[i*3] = rng.next();
    samples[i*3+1] = rng.normal() * .76;
    samples[i*3+2] = rng.normal() * .62;
    detail[i*2] = rng.next() ** 7;
    detail[i*2+1] = rng.next();
  }
  g.setAttribute('position', new THREE.BufferAttribute(samples,3));
  g.setAttribute('aParticle', new THREE.BufferAttribute(detail,2));
  return g;
}

export const DUST_VERT = /* glsl */ `
${STREAM}
uniform float uFootprint;
attribute vec2 aParticle;
varying vec3 vColor;
void main() {
  float ion = step(.81,aParticle.y);
  float t = fract(position.x + uTime * (.028 + .074 * aParticle.y));
  vec3 p = centerline(t,ion,position.yz);
  p.yz += position.yz * .19 * uConfine;
  float mag = aParticle.x;
  vec4 view = modelViewMatrix * vec4(p,1.);
  float px = max(.0001, -view.z * uFootprint / length(modelViewMatrix[0].xyz));
  float proj = (.0015 + .006 * mag) / px;
  float fade = smoothstep(.015,.22,t) * (1. - smoothstep(.55,.94,t));
  vColor = mix(uDust,uIon,ion) * (.032 + .61*mag) * fade * uOn * min(1.,proj)
    * (1.-smoothstep(12.,35.,proj));
  gl_PointSize = clamp(1.82 + proj,2.,12.);
  gl_Position = projectionMatrix * view;
}
`;

export const DUST_FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 uv = gl_PointCoord - .5;
  gl_FragColor = vec4(vColor * exp(-dot(uv,uv) * 23.),0.);
}
`;

export function jetGeometry(vents: Vent[], rng: Rng, museum: boolean): THREE.InstancedBufferGeometry {
  const rows = 12;
  const pos: number[] = [], index: number[] = [];
  for (let i = 0; i <= rows; i++) {
    pos.push(i / rows,-1,0,i / rows,1,0);
    if (i > 0) index.push(2*i-2,2*i,2*i+1,2*i-2,2*i+1,2*i-1);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(index);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const roots: number[] = [], dirs: number[] = [];
  const n = museum ? 3 : 12;
  const dir = new THREE.Vector3();
  for (const vent of vents) for (let i = 0; i < n; i++) {
    dir.set(...rng.unitVector()).multiplyScalar(i === 0 ? 0 : .19).add(vent.normal).normalize();
    roots.push(...vent.center.toArray(), i === 0 ? .118 : rng.range(.008, .039));
    dirs.push(dir.x, dir.y, dir.z, vent.power * rng.range(.72,1.2));
  }
  g.setAttribute('aRoot', new THREE.InstancedBufferAttribute(new Float32Array(roots),4));
  g.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(dirs),4));
  g.instanceCount = roots.length / 4;
  return g;
}

export const JET_VERT = /* glsl */ `
attribute vec4 aRoot;
attribute vec4 aDir;
uniform vec3 uSun;
uniform float uExtend;
uniform float uTime;
uniform float uOn;
varying vec3 vJet;
void main() {
  float t = position.x;
  vec3 dir = normalize(mat3(modelMatrix) * aDir.xyz);
  float mu = smoothstep(-.2,.54,dot(uSun,dir));
  float pulse = sin(uTime * 2.7 - 14. * t + aDir.w * 17.);
  float dist = t * aDir.w * uExtend;
  float scale = length(modelMatrix[0].xyz);
  vec3 p = (modelMatrix * vec4(aRoot.xyz, 1.)).xyz;
  p += (dir - uSun * dist * .37) * dist * scale;
  vec3 side = cross(dir - .74 * uSun * dist, normalize(cameraPosition-p));
  side /= max(.01,length(side));
  p += position.y * side * (.11 + 2.62*t) * aRoot.w * scale;
  vJet = vec3(t,position.y,mu*uOn*(.77+.23*pulse)*(aRoot.w>.1 ? .8 : .49));
  gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
}
`;
export const JET_FRAG = /* glsl */ `
uniform vec3 uGas;
varying vec3 vJet;
void main() {
  float t = vJet.x;
  float jet = vJet.z * exp(-vJet.y * vJet.y * 6. - 4.1*t) * (1. - smoothstep(.5,1.,t));
  gl_FragColor = vec4(mix(uGas, vec3(.84,.95,1.),.55) * jet,0.);
}
`;
