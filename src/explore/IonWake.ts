import * as THREE from 'three';
import { reducedMotion } from '../ui/motion';

// Positions in skiff space. The fifth and fourth ribbons are condensation
// at the two turned-up wingtips, visible only under load.
const PORTS = [
  new THREE.Vector3(-.282,-.004,-.565), new THREE.Vector3(.282,-.004,-.565),
  new THREE.Vector3(0,.009,-.641),
  new THREE.Vector3(-.917,.211,-.417), new THREE.Vector3(.917,.211,-.417),
];
const LENGTH = 56;
const COUNT = PORTS.length;
const N = LENGTH * COUNT;
const STRIDE = 7; // centre, tangent, normalised age
const VERT = /* glsl */ `
attribute vec2 aBand;
attribute vec3 aTangent;
attribute float aAge;
uniform float uSize;
uniform float uBoost;
varying vec4 vBand;
void main() {
  vec4 p = modelViewMatrix*vec4(position,1.);
  vec3 f = mat3(modelViewMatrix)*aTangent;
  // Perpendicular to the direction AFTER perspective division. This
  // stays on the nozzle when the pilot banks or the camera looks down.
  vec2 t = f.xy*(-p.z) + f.z*p.xy;
  vec2 side = vec2(t.y,-t.x)*inversesqrt(max(1.e-16,dot(t,t)));
  float outer = step(1.5,aBand.y);
  float mainJet = 1.-step(.5,abs(aBand.y-1.));
  float width = mix(.093+.039*mainJet,.032,outer);
  float flare = (1.+.39*uBoost)*mix(.74,1.,smoothstep(0.,.13,aAge));
  p.xy += side*aBand.x*width*uSize*flare*(1.-.55*aAge);
  gl_Position = projectionMatrix*p;
  vBand = vec4(aBand,aAge,smoothstep(.62,2.1,-p.z/uSize));
}
`;
const FRAG = /* glsl */ `
uniform float uBoost;
varying vec4 vBand;
void main() {
  float t = vBand.z;
  float x = abs(vBand.x);
  float center = 1.-step(.5,abs(vBand.y-1.));
  float wing = step(1.5,vBand.y);
  float burn = max(uBoost,center*.85);
  vec3 hot = mix(vec3(1.,.71,.32),vec3(.13,.56,1.37),burn);
  vec3 cold = mix(vec3(.71,.3,.1),vec3(.047,.146,1.05),burn);
  vec3 c = mix(hot,cold,smoothstep(.08,.89,t));
  float core = 1.-smoothstep(.015,.42,x);
  float flame = exp(-5.*x*x)*(1.-x*x);
  float gas = mix(1.,.34*uBoost,wing);
  float a = gas*vBand.w*(1.-t)*(1.-t);
  gl_FragColor = vec4(a*(c*flame*(.85+.75*uBoost) + (c+vec3(.51,.62,.77))*core*(.91+.44*center)),1.);
}
`;

/** Single batched, depth-tested exhaust mesh in the craft's parent frame.
 * Newest points advance continuously. History uses seconds, not frames. */
export class IonWake extends THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial> {
  private readonly history = new Float32Array(N*3);
  private readonly directions = new Float32Array(LENGTH*3);
  private readonly ages = new Float32Array(LENGTH);
  private readonly stream: THREE.InterleavedBuffer;
  private readonly v = new THREE.Vector3();
  private head = 0;
  private used = 0;
  private carry = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    const stream = new THREE.InterleavedBuffer(new Float32Array(2*N*STRIDE),STRIDE);
    stream.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position',new THREE.InterleavedBufferAttribute(stream,3,0));
    g.setAttribute('aTangent',new THREE.InterleavedBufferAttribute(stream,3,3));
    g.setAttribute('aAge',new THREE.InterleavedBufferAttribute(stream,1,6));
    const band = new Float32Array(N*4);
    const indices: number[] = [];
    for (let step=0; step<LENGTH; step++) for (let jet=0; jet<COUNT; jet++) {
      const i = 2*(step*COUNT+jet);
      const kind = jet < 2 ? 0 : jet===2 ? 1 : 2;
      band.set([-1,kind,1,kind],i*2);
      if (step === LENGTH-1) continue;
      const j = i+2*COUNT;
      indices.push(i,i+1,j,j,i+1,j+1);
    }
    g.setIndex(indices);
    g.setAttribute('aBand',new THREE.BufferAttribute(band,2));
    g.setDrawRange(0,0);
    const m = new THREE.ShaderMaterial({
      name: 'IonWake', vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { uBoost:{ value:0 }, uSize:{ value:1 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, forceSinglePass: true,
    });
    super(g,m);
    this.name = 'ScoutIonWake';
    this.stream = stream;
    this.frustumCulled = false;
    this.renderOrder = 12;
  }

  reset(): void {
    this.used = this.carry = 0;
    this.geometry.setDrawRange(0,0);
  }

  update(root: THREE.Object3D, delta: number, boost: number, size: number, fwd: THREE.Vector3): void {
    if (delta <= 0) return;
    const throttle = reducedMotion() ? 0 : boost;
    this.material.uniforms.uBoost.value = throttle;
    this.material.uniforms.uSize.value = size;
    const life = .243 + throttle*.132;
    this.carry += delta;
    if (!this.used || this.carry >= 1/110) {
      this.carry %= 1/110;
      this.head = (this.head+1)%LENGTH;
      this.used = Math.min(LENGTH,this.used+1);
    }
    const h = this.head;
    this.ages[h] = 0;
    fwd.toArray(this.directions,3*h);
    for (let j=0; j<COUNT; j++) {
      this.v.copy(PORTS[j]).multiplyScalar(root.scale.x).applyQuaternion(root.quaternion).add(root.position);
      this.v.toArray(this.history,3*(h*COUNT+j));
    }
    const data = this.stream.array;
    const row = STRIDE*2*COUNT;
    for (let i=0; i<this.used; i++) {
      const k = (h-i+LENGTH)%LENGTH;
      if (i) this.ages[k] += delta;
      const t = this.ages[k]/life;
      if (t>1) { this.used = i; break; }
      const stretch = size*(.51+.76*throttle)*(1-Math.exp(-t*1.7));
      for (let j=0; j<COUNT; j++) {
        const source = 3*(k*COUNT+j);
        const d = row*i+2*STRIDE*j;
        const offset = j<3 ? stretch : 0;
        for (let a=0; a<3; a++) {
          data[d+a] = data[d+a+STRIDE] = this.history[source+a]-offset*this.directions[3*k+a];
        }
        data[d+6] = data[d+6+STRIDE] = t;
      }
    }
    for (let i=0; i<this.used; i++) {
      const prev = Math.max(0,i-1)*row;
      const next = Math.min(this.used-1,i+1)*row;
      for (let j=0; j<COUNT; j++) {
        const d = row*i+2*STRIDE*j;
        for (let a=0; a<3; a++) {
          const v = j*STRIDE*2+a;
          data[d+3+a] = data[d+3+a+STRIDE] = data[prev+v]-data[next+v];
        }
      }
    }
    this.geometry.setDrawRange(0,Math.max(0,this.used-1)*COUNT*6);
    this.stream.clearUpdateRanges();
    this.stream.addUpdateRange(0,this.used*row);
    this.stream.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
