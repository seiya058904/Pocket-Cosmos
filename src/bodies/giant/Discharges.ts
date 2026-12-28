import * as THREE from 'three';
import { mixSeed, Rng } from '../../core/rng';
import type { GiantRender } from './params';

const FIELDS = 8;

type Point = [number,number,number];

// The origin is a moving patch of cloud. X/Y are local tangent offsets,
// Z a height above the spherical cloud deck. Split leaders and forks share
// exact junction vertices; no full-screen flash or regenerated line soup.
function branches(r: GiantRender): THREE.InstancedBufferGeometry {
  const a: number[] = [], b: number[] = [], attr: number[] = [], profile: number[] = [];
  const rng = new Rng(mixSeed(r.seed,0xb01d));
  const path = (i: number, from: Point, to: Point, power: number, depth: number, t: number, dt: number, red: boolean) => {
    if (depth === 0) {
      a.push(...from);
      b.push(...to);
      attr.push(i, power, t, red ? 1 : 0);
      profile.push(red ? t : .56, red ? t+dt : .56);
      return;
    }
    const dx = to[0]-from[0], dy = to[1]-from[1], dz = to[2]-from[2];
    const noise = rng.normal(0,red ? .058 : .136);
    const half = rng.range(.38,.62);
    const z = from[2]+dz*half;
    const mid: Point = [
      from[0]+dx*half+dy*noise+dz*rng.normal(0,.07),
      from[1]+dy*half-dx*noise+dz*rng.normal(0,.07),
      red ? z : Math.max(.0034,z + rng.normal(0,.048)*Math.hypot(dx,dy)),
    ];
    path(i,from,mid,power,depth-1,t,dt*half,red);
    path(i,mid,to,power*.98,depth-1,t+dt*half,dt*(1-half),red);
    if (depth > 1 && power > .58 && !red && rng.chance(.52)) {
      const k = rng.range(.22,.67)*(rng.chance(.5) ? 1 : -1);
      const tip: Point = [mid[0]+dx*.31+dy*k,mid[1]+dy*.31-dx*k,rng.range(.001,.009)];
      path(i,mid,tip,power*.49,depth-1,t+dt*half,dt*.73,false);
    }
  };
  for (let i=0; i<FIELDS; i++) {
    const start: Point = [0,0,.006];
    const size = rng.range(.121,.219);
    for (let j=0; j<3; j++) {
      const az = (i*.64+j*2.24)+rng.range(-.43,.43);
      const d = size/(1+j*.49);
      path(i,start,[Math.sin(az)*d,Math.cos(az)*d,.0013],j ? .75 : 1, j ? 4 : 5,0,1,false);
    }
    if (r.sprites) {
      const h = r.sprites*rng.range(.74,1);
      for (let j=-6; j<=6; j++) {
        const z = h*rng.range(.47,.65);
        const mid: Point = [.0017*j,rng.normal(0,.0029),z];
        const tip: Point = [.0053*j,rng.normal(0,.012),h*rng.range(.81,1.)];
        const foot: Point = [j*.004,rng.normal(0,.011),h*rng.range(.018,.26)];
        const outer = Math.abs(j)>3;
        path(i,foot,mid,outer ? .37 : .51,3,0,.56,true);
        path(i,mid,tip,outer ? .37 : .56,3,.56,.44,true);
        for (let k=0;k<2;k++) {
          const end: Point = [mid[0]+rng.normal(0,.009),mid[1]+rng.normal(0,.006),h*rng.range(.69,.91)];
          path(i,mid,end,.32,2,.56,.44,true);
        }
      }
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([0,-1,0,1,-1,0,0,1,0,1,1,0],3));
  g.setIndex([0,1,2,2,1,3]);
  g.setAttribute('aStart',new THREE.InstancedBufferAttribute(new Float32Array(a),3));
  g.setAttribute('aEnd',new THREE.InstancedBufferAttribute(new Float32Array(b),3));
  g.setAttribute('aProgress',new THREE.InstancedBufferAttribute(new Float32Array(profile),2));
  g.setAttribute('aBolt',new THREE.InstancedBufferAttribute(new Float32Array(attr),4));
  g.instanceCount = attr.length/4;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(),1.15);
  return g;
}

const VERT = /* glsl */ `
uniform vec4 uBursts[${FIELDS}];
uniform vec4 uTiming[${FIELDS}];
uniform vec3 uLight;
uniform float uScale;
uniform float uPixel;
attribute vec3 aStart;
attribute vec3 aEnd;
attribute vec2 aProgress;
attribute vec4 aBolt;
varying vec3 vLight;
varying float vEdge;
vec3 lift(vec3 p, vec3 x, vec3 y, vec3 up) {
  vec3 pos = normalize(up + x*p.x + y*p.y)*(1.+p.z);
  return (modelViewMatrix*vec4(pos,1.)).xyz;
}
void main() {
  int i = int(aBolt.x+.5);
  vec4 arc = uBursts[i];
  vec4 at = uTiming[i];
  float red = aBolt.w;
  vec3 up = arc.xyz;
  vec3 e = normalize(vec3(up.z,0.,-up.x)+vec3(.0001,0.,0.));
  vec3 n = cross(up,e);
  vec3 x = (e*at.y+n*at.z)*at.w;
  vec3 y = (n*at.y-e*at.z)*at.w;
  vec3 p = lift(aStart,x,y,up);
  vec3 q = lift(aEnd,x,y,up);
  vec3 h = mix(p,q,position.x);
  vec3 across = cross(q-p,h);
  vec3 side = across*inversesqrt(max(dot(across,across),1.e-15));
  float px = max(1.e-6,-h.z*uPixel / projectionMatrix[1].y);
  float t = mix(aProgress.x,aProgress.y,position.x);
  float shape = smoothstep(0.,.51,t)*(1.-smoothstep(.64,.997,t));
  float knot = exp(-122.*(t-.56)*(t-.56));
  float radius = mix(.00227,.0016+.00187*knot,red)*uScale*aBolt.y;
  float w = max(px*1.72,radius);
  float aa = min(1.,radius/w);
  float onset = smoothstep(.073*aBolt.z,.073*aBolt.z+.039,at.x-red*.066);
  float fade = 1.-smoothstep(.45,1.46,at.x);
  vec3 sprite = mix(vec3(.46,.096,1.), vec3(1.,.05,.087),smoothstep(.0,.51,t));
  sprite *= (.49*shape+.56*knot);
  vec3 tint = mix(uLight,sprite,red);
  vEdge = position.y;
  vLight = tint*(arc.w*aBolt.y*onset*fade*(.51+.49*aa)*11.7);
  h += side*position.y*w;
  h += normalize(q-p+vec3(1.e-10))*(position.x-.5)*w*mix(.37,.107,red);
  gl_Position = projectionMatrix*vec4(h,1.);
  if (arc.w<=.001 || max(p.z,q.z) > -.002*uScale) gl_Position = vec4(0.,0.,2.,1.);
}
`;

const FRAG = /* glsl */ `
varying vec3 vLight;
varying float vEdge;
void main() {
  float d = abs(vEdge);
  float f = exp(-15.*d*d)+.18*exp(-4.3*d*d);
  gl_FragColor = vec4(vLight*f,1.);
}
`;

export class Discharges {
  readonly bursts = Array.from({length:FIELDS},()=>new THREE.Vector4(1,0,0,0));
  private readonly timing = Array.from({length:FIELDS},()=>new THREE.Vector4(0,1,0,1));
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry,THREE.ShaderMaterial>;
  private readonly screen = new THREE.Vector2();
  private readonly e = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();

  constructor(private readonly r: GiantRender, scale: THREE.IUniform<number>) {
    const mat = new THREE.ShaderMaterial({
      name: 'CloudLeaders',
      uniforms: {
        uBursts: { value: this.bursts }, uTiming: { value: this.timing },
        uLight: { value: new THREE.Color(r.lightningColor) }, uScale: scale, uPixel: { value: .002 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.mesh = new THREE.Mesh(branches(r),mat);
    this.mesh.name = 'DischargeFronts';
    this.mesh.renderOrder = 1;
    this.mesh.onBeforeRender = renderer => {
      const h = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(this.screen).y;
      mat.uniforms.uPixel.value = 2/Math.max(1,h);
    };
  }

  update(storms: THREE.Vector4[], time: number, reveal: number, calm: boolean): void {
    const r = this.r;
    const count = r.cells ?? 1;
    const slow = calm ? 0 : time;
    const period = 4.56;
    for (let i=0; i<FIELDS; i++) {
      // Revisit the primary vortex between neighbouring storm fronts.
      const index = count === 3 && i === 5 ? 0 : i%count;
      const st = storms[index];
      const t = slow+(period/FIELDS)*((i*3)%FIELDS)+.345;
      const cycle = Math.floor(t/period);
      const age = calm ? .39 : t-cycle*period;
      const az = cycle*3.88 + i*2.4 + ((r.seed%511)*.071);
      const d = st.w*(.37+.56*((i*5)%FIELDS)/FIELDS);
      const p = this.pos.set(st.x,st.y,st.z);
      this.e.set(p.z,0,-p.x).normalize();
      this.n.crossVectors(p,this.e);
      p.addScaledVector(this.e,d*Math.cos(az)*r.storms[index].aspect)
        .addScaledVector(this.n,d*Math.sin(az)).normalize();
      const pulse = calm ? .146 :
        .84*Math.exp(-((age-.216)**2)/.026) + .47*Math.exp(-((age-.54)**2)/.132)
        + .12*Math.exp(-((age-.79)**2)/.186);
      // Smooth attack and extinguish fully before relocating the next cell.
      const edge = Math.min(1,Math.max(0,age/.104),Math.max(0,(1.8-age)/.56));
      const k = pulse*edge*edge*(3-2*edge)*reveal;
      this.bursts[i].set(p.x,p.y,p.z,k);
      const rot = i*2.16+cycle*1.68;
      this.timing[i].set(age,Math.cos(rot),Math.sin(rot),.86+.21*Math.sin(az));
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
