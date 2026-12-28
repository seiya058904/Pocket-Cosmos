import * as THREE from 'three';
import { Rng, mixSeed } from '../core/rng';

const ROCKS = 6400;
const DUST = 49152;

interface RingLight {
  uTime: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
}

/** Stratify in optical depth, then shuffle within each group of 256 samples.
 * Every density tier has the same large gaps as the saved ring profile.
 * Radial coordinates are normalised, so the same data also fits narrow rings. */
export function sampleRing(seed: number, profile: Uint8Array, count: number, grains: boolean) {
  const rng = new Rng(mixSeed(seed, grains ? 0x62656c74 : 0x72696e67));
  const n = profile.length / 4;
  const cdf = new Float32Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const density = profile[i * 4 + 3] / 255;
    total += density * (grains ? 1 : density);
    cdf[i] = total;
  }
  const coords = new Float32Array(count * 4);
  const tint = new Uint8Array(count * 4);
  if (!total) return { coords, tint };
  const work = new Uint8Array(256);
  for (let i = 0; i < count; i++) {
    const k = i & 255;
    if (k === 0) {
      for (let j = 0; j < work.length; j++) {
        const other = rng.int(0, j);
        work[j] = work[other];
        work[other] = j;
      }
    }
    const sample = (work[k] + rng.next()) * (total / 256);
    let lo = 0, hi = n - 1;
    while (hi > lo) {
      const mid = (hi + lo) >> 1;
      if (cdf[mid] <= sample) lo = mid + 1;
      else hi = mid;
    }
    const id = 4 * i;
    const large = rng.next() ** 5;
    coords[id] = (lo + rng.next()) / n;
    coords[id + 1] = rng.next() * 2 * Math.PI;
    coords[id + 2] = (rng.next() * 2 - 1) * (0.004 + 0.022 * rng.next() ** 5);
    coords[id + 3] = grains ? 0.00018 + large * 0.00114 : 0.00125 + 0.0057 * large;
    tint[id] = profile[lo * 4];
    tint[id + 1] = profile[lo * 4 + 1];
    tint[id + 2] = profile[lo * 4 + 2];
    tint[id + 3] = Math.floor(rng.next() * 256);
  }
  return { coords, tint };
}

const VERT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec2 uBounds;
uniform float uTime;
uniform float uSpread;
uniform float uHeight;
attribute vec4 aOrbital;
attribute vec4 aIce;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vPos;
varying vec3 vLight;

mat2 turn(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c,s,-s,c);
}

void main() {
  float key = aIce.w;
  float r = mix(uBounds.x, uBounds.y, aOrbital.x);
  float phase = aOrbital.y + (uTime * 0.128 - 1.82 * (1. - uSpread)) * inversesqrt(r*r*r);
  float y = aOrbital.z * sin(phase * 2. + 47. * key) + (1. - uSpread) * aOrbital.z * 10.;
  vec3 local = vec3(r * cos(phase), y, r * sin(phase));
  vec3 world = (modelMatrix * vec4(local,1.)).xyz;
  float scale = length(modelMatrix[0].xyz);
  float dist = length(cameraPosition - world) / scale;
  float grow = smoothstep(0.1, 0.97, uSpread);
  // Crop to a sphere around the observer. Dissolve at the camera and at
  // the outer edge of the high-resolution area, before switching off.
  float visibility = (1. - smoothstep(0.92, 2.86, dist)) * smoothstep(0.018,0.065,dist);
  float radius = aOrbital.w * grow * visibility;
  if (radius < 0.000015) {
    gl_Position = vec4(2.,2.,2.,1.);
    gl_PointSize = 1.;
    return;
  }
  vec3 inward = modelMatrix[3].xyz - world;
  float along = max(0.,dot(inward,uSunDir));
  float eclipse = smoothstep(0.98,1.02,length(inward - along * uSunDir) / scale);
  vec3 colour = mix(pow(aIce.rgb, vec3(2.2)), vec3(0.64,0.82,1.),0.03 + 0.37 * key * key);
  colour *= 0.29 + 0.98 * fract(key * 57.41);
  vec3 ringNormal = normalize(modelMatrix[1].xyz);
  float litSide = dot(uSunDir,ringNormal) * y;
  float exposed = smoothstep(-0.004,-0.0001,litSide);
  vLight = uSunColor * (0.047 + eclipse * (0.17 + 0.69 * exposed));
  vColor = colour;
#ifdef GRAIN
  gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
  float pixels = uHeight * radius * scale * projectionMatrix[1][1] / max(0.0001, gl_Position.w);
  gl_PointSize = clamp(pixels, 1.66, 8.);
  float glint = max(0.,sin(uTime * (0.5 + key) + key * 823.));
  glint *= glint;
  vColor *= vLight * min(1.,pixels * pixels * 0.58) * (0.84 + pow(glint, 7.) * 3.1);
#else
  float roll = (0.17 + key * 0.74) * uTime + aOrbital.y * 27.;
  vec3 p = position;
  float chip = fract(dot(p,vec3(13.12,27.8,-7.9)) + 31.79 * key);
  p *= vec3(1.21, 0.43 + 0.48 * key, 0.68) * (0.57 + 0.71 * chip);
  p.xy = turn(roll) * p.xy;
  p.yz = turn(key * 75.1 + phase) * p.yz;
  vNormal = normalize(mat3(modelMatrix) * p);
  vPos = world + mat3(modelMatrix) * p * radius;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos,1.);
#endif
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
varying vec3 vNormal;
varying vec3 vPos;
varying vec3 vColor;
varying vec3 vLight;
void main() {
#ifdef GRAIN
  vec2 xy = gl_PointCoord * 2. - 1.;
  float shape = exp(-dot(xy,xy) * 4.18);
  gl_FragColor = vec4(vColor, shape * 0.67);
#else
  vec3 plane = normalize(cross(dFdx(vPos),dFdy(vPos)));
  vec3 n = normalize(mix(plane,vNormal,0.31));
  vec3 V = normalize(cameraPosition - vPos);
  float frost = pow(1. - clamp(dot(n,V),0.,1.),3.);
  float spec = pow(max(0.,dot(normalize(V + uSunDir),n)),26.);
  float diffuse = 0.091 + max(0.,dot(n,uSunDir));
  vec3 ice = vColor * (diffuse + vec3(0.26,0.53,0.84) * frost * 0.47);
  gl_FragColor = vec4((ice + spec * 0.78) * vLight,1.);
#endif
}
`;

// An indexed icosahedron needs only twelve vertex invocations per stone.
function facets(): THREE.InstancedBufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, 0);
  const src = ico.getAttribute('position');
  const pos: number[] = [];
  const ids = new Map<string, number>();
  const index: number[] = [];
  for (let i = 0; i < src.count; i++) {
    const p = [src.getX(i), src.getY(i), src.getZ(i)];
    const key = p.join();
    if (!ids.has(key)) {
      ids.set(key, ids.size);
      pos.push(...p);
    }
    index.push(ids.get(key)!);
  }
  ico.dispose();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(index);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return geo;
}

/** Two draws in the near field, none in the museum or when the camera is far away. */
export class RingSwarm {
  readonly root = new THREE.Group();
  private readonly blocks: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly dust: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(
    seed: number, inner: number, outer: number, profile: Uint8Array, light: RingLight, spread: THREE.IUniform<number>,
  ) {
    const height = { value: 1 };
    const uniforms = {
      uSunDir: light.uSunDir, uSunColor: light.uSunColor, uTime: light.uTime, uSpread: spread, uHeight: height,
      uBounds: { value: new THREE.Vector2(inner, outer) },
    };
    const params = { uniforms, vertexShader: VERT, fragmentShader: FRAG };
    const big = sampleRing(seed, profile, ROCKS, false);
    const shape = facets();
    shape.setAttribute('aOrbital', new THREE.InstancedBufferAttribute(big.coords, 4));
    shape.setAttribute('aIce', new THREE.InstancedBufferAttribute(big.tint, 4, true));
    this.blocks = new THREE.Mesh(shape, new THREE.ShaderMaterial({ ...params, name: 'RingIce' }));
    const tiny = sampleRing(seed, profile, DUST, true);
    const grains = new THREE.BufferGeometry();
    const orbital = new THREE.BufferAttribute(tiny.coords, 4);
    grains.setAttribute('position', orbital);
    grains.setAttribute('aOrbital', orbital);
    grains.setAttribute('aIce', new THREE.BufferAttribute(tiny.tint, 4, true));
    this.dust = new THREE.Points(grains, new THREE.ShaderMaterial({
      ...params, name: 'RingGrains', defines: { GRAIN: 1 },
      depthWrite: false, transparent: true, blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }));
    this.dust.renderOrder = 6;
    const size = new THREE.Vector2();
    this.dust.onBeforeRender = renderer => { height.value = renderer.getDrawingBufferSize(size).y; };
    this.blocks.frustumCulled = this.dust.frustumCulled = false;
    this.root.name = 'RingSwarm';
    this.root.add(this.blocks, this.dust);
  }

  update(distance: number, outer: number, reveal: number, octaves: number): void {
    this.root.visible = reveal > 0.1 && distance < outer + 2.9;
    if (!this.root.visible) return;
    const budget = octaves >= 5 ? 1 : octaves >= 4 ? 0.55 : 0.22;
    this.blocks.geometry.instanceCount = Math.floor(ROCKS * budget);
    this.dust.geometry.setDrawRange(0, Math.floor(DUST * budget));
  }

  dispose(): void {
    this.root.removeFromParent();
    this.blocks.geometry.dispose();
    this.blocks.material.dispose();
    this.dust.geometry.dispose();
    this.dust.material.dispose();
  }
}
