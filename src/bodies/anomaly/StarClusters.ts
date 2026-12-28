import * as THREE from 'three';
import { Rng } from '../../core/rng';
import type { QualityLevel } from '../../render/quality';
import type { NebulaParams } from './params';

/**
 * Dilute knots of fainter sources. Draw before the gas so its absorption
 * attenuates the knots, without adding sources to every integration step.
 * The main illuminating stars are still integrated at their actual depth.
 */
export function nursery(p: NebulaParams, museum: boolean): StarClusters {
  const rng = new Rng(Math.floor(p.offset[2] * 0x100000000));
  const n = museum ? 384 : 3072;
  const field = new StarClusters(n);
  const point = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const star = rng.pick(p.stars);
    const spread = rng.chance(0.45) ? 0.34 : rng.range(0.025, 0.094);
    point.set(...star.p).add(new THREE.Vector3(rng.normal(), rng.normal(), rng.normal()).multiplyScalar(spread));
    const fade = 1 - THREE.MathUtils.smoothstep(point.length(), 0.58, 1.08);
    const mag = rng.next() ** 7;
    const temp = rng.next();
    tint.setRGB(1.0 - 0.55 * temp, 0.36 + 0.34 * temp, 0.18 + 0.95 * temp);
    tint.multiplyScalar((0.035 + mag * 1.34) * fade * (spread < 0.1 ? 0.64 : 1.0));
    field.put(i, point.x, point.y, point.z, tint, 0.001 + mag * 0.002);
  }
  return field;
}

export class StarClusters {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly xyz: THREE.BufferAttribute;
  private readonly light: THREE.BufferAttribute;
  private readonly count: number;

  constructor(n: number, activity = 0) {
    this.count = n;
    const geo = new THREE.BufferGeometry();
    this.xyz = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    this.light = new THREE.BufferAttribute(new Float32Array(n * 4), 4);
    geo.setAttribute('position', this.xyz);
    geo.setAttribute('aLight', this.light);
    const mat = new THREE.ShaderMaterial({
      name: 'StarClusters',
      defines: activity > 0 ? { BRIGHT_STARS: 1 } : {},
      uniforms: { uHeight: { value: 1 }, uGain: { value: 1 }, uTime: { value: 0 }, uActivity: { value: activity } },
      vertexShader: /* glsl */ `
        attribute vec4 aLight;
        uniform float uHeight;
        uniform float uGain;
        #ifdef BRIGHT_STARS
        uniform float uTime;
        uniform float uActivity;
        varying vec3 vStar;
        #endif
        varying vec3 vLight;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.);
          gl_Position = projectionMatrix * mv;
          float perspective = length(modelViewMatrix[0].xyz) / max(.0001, -mv.z);
          float diameter = aLight.w * perspective * uHeight * projectionMatrix[1].y;
          gl_PointSize = clamp(1.9 + diameter, 3.2, 21.);
          vLight = aLight.rgb * uGain * smoothstep(0., .14, diameter)
            * (1. - smoothstep(13., 46., diameter));
          #ifdef BRIGHT_STARS
          // A handful of very young stellar associations brighten in
          // succession. The light echo moves out as the core recedes.
          float age = mod(uTime*.212 - float(gl_VertexID)*1.057, 24.);
          float event = float(gl_VertexID < 21) * smoothstep(.55,.85,uActivity);
          float peak = smoothstep(.0,.114,age)*(1.-smoothstep(.112,.743,age))*event;
          float halo = (1.-smoothstep(.22,.91,age))*event*smoothstep(.0,.173,age);
          float size = gl_PointSize;
          gl_PointSize = clamp(size*2.1 + halo*37.,4.,94.);
          vStar = vec3(gl_PointSize/size,age,halo);
          vLight *= 1.+peak*8.7;
          #endif
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vLight;
        #ifdef BRIGHT_STARS
        varying vec3 vStar;
        #endif
        void main() {
          vec2 p = gl_PointCoord - .5;
          #ifdef BRIGHT_STARS
          float radius = length(p);
          p *= vStar.x;
          #endif
          float r2 = dot(p, p);
          float profile = exp(-r2 * 42.) + .084 * exp(-r2 * 15.);
          #ifdef BRIGHT_STARS
          vec2 a = abs(p);
          profile += .34 * exp(-min(a.x,a.y)*31.-length(a)*4.91);
          float d = radius - .46*sqrt(vStar.y);
          profile += .055*vStar.z*exp(-2751.*d*d);
          #endif
          gl_FragColor = vec4(vLight * profile, 0.);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.renderOrder = -1;
    this.points.onBeforeRender = (r) => {
      mat.uniforms.uHeight.value = r.getRenderTarget()?.height ?? r.domElement.height;
    };
  }

  put(i: number, x: number, y: number, z: number, c: THREE.Color, width: number): void {
    this.xyz.setXYZ(i, x, y, z);
    this.light.setXYZW(i, c.r, c.g, c.b, width);
  }

  reveal(gain: number): void {
    this.points.visible = gain > 0.001;
    this.points.material.uniforms.uGain.value = gain;
  }

  setQuality(level: QualityLevel): void {
    const fraction = level === 'low' ? 0.33 : level === 'medium' ? 0.66 : 1;
    this.points.geometry.setDrawRange(0, Math.floor(this.count * fraction));
  }

  dispose(): void {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
