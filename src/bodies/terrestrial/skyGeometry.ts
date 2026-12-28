import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { mixSeed, Rng } from '../../core/rng';
import { Builder, type V3 } from '../../render/propGeometry';
import type { SkyChart, SkyIsland, SkyStyle } from './skyChart';

const TAU = Math.PI*2;
const { sin,cos } = Math;
const ROCK = 0, GRASS = 1, CRYSTAL = 2, WOOD = 3, LEAF = 4, TIP = 5, ROOF = 6, LAMP = 7, GOLD = 8;
const polar = (a: number, d: number, y: number): V3 => [d*cos(a),y,d*sin(a)];

/** The same tangent frame is used by stream beds, forests and falling mist. */
function islandFrame(isle: SkyIsland): THREE.Matrix4 {
  const up = new THREE.Vector3(...isle.dir).normalize();
  const east = new THREE.Vector3(0,1,0).cross(up);
  if (east.lengthSq()<1e-8) east.set(1,0,0);
  east.normalize();
  const south = new THREE.Vector3().crossVectors(east,up);
  const rot = new THREE.Matrix4().makeBasis(east,up,south);
  rot.setPosition(up.multiplyScalar(isle.base));
  return rot.scale(new THREE.Vector3().setScalar(isle.radius));
}

function rim(a: number, phase: number): number {
  return .901+.077*cos(a*3+phase)+.052*sin(a*5-phase)+.052*sin(a*8+phase)+.024*cos(a*13);
}

function bend(d: number, s: SkyIsland): number {
  const k = (s.seed%257)*.02447;
  return (.324*sin(d*6.17+k)+.087*sin(d*13.6-k))*(1.-smoothstep(.59,.879,d));
}

function spring(s: SkyIsland): number {
  return s.streams>1 ? .228+.073*sin(s.seed*.01) : .17;
}

function course(s: SkyIsland, index: number): number {
  const jitter = index ? .28*sin(index*5+s.seed*.11) : 0;
  return s.turn+TAU*index/s.streams+jitter;
}

function river(a: number, d: number, isle: SkyIsland): number {
  if (!isle.streams) return 1;
  const phi = a-bend(d,isle);
  let bank = d-spring(isle);
  for (let i=0;i<isle.streams;i++) bank = Math.min(bank,d*2*Math.abs(sin((phi-course(isle,i))*.5)));
  return bank;
}

function height(a: number, d: number, isle: SkyIsland): number {
  const phase = isle.turn;
  const valley = smoothstep(.062,.198,river(a,d,isle));
  const h = .131+.055*sin(a*3+phase+d*5)+.034*sin(a*6-d*9)+.029*cos(a*11+phase);
  return -.036 + (.083+h*smoothstep(.06,.56,d))*valley*(1-.46*smoothstep(.69,.986,d));
}

/** The cliff bands share vertices around the perimeter. Store the seam
 * twice only where the grass and rock have different materials. */
class CliffBands {
  private readonly pos: number[] = [];
  private readonly index: number[] = [];
  private readonly shade: number[] = [];
  private readonly part: number[] = [];

  band(points: V3[], part: number, b: Builder): number {
    const start = this.part.length;
    for (const p of points) {
      const v = b.xf(p);
      this.pos.push(...v);
      this.shade.push(b.ao(v));
      this.part.push(part);
    }
    return start;
  }

  link(prev: number, next: number, n: number, last: boolean, first: boolean): void {
    for (let j=0;j<n;j++) {
      const k = (j+1)%n;
      if (!last) this.index.push(prev+(first ? 0 : j),next+j,next+k);
      if (!first) this.index.push(prev+j,next+(last ? 0 : k),prev+k);
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.pos,3));
    geo.setAttribute('aAO',new THREE.Float32BufferAttribute(this.shade,1));
    geo.setAttribute('aPart',new THREE.Float32BufferAttribute(this.part,1));
    geo.setAttribute('aSway',new THREE.BufferAttribute(new Float32Array(this.part.length),1));
    geo.setIndex(this.index);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

function massif(b: Builder, bands: CliffBands, s: SkyIsland, style: SkyStyle, detail: boolean): void {
  const n = detail ? (s.radius>.11 ? 68 : 44) : 13;
  const tilt = s.turn;
  const depth = s.depth/s.radius;
  const ring = (make: (angle: number)=>V3) => Array.from({length:n},(_,j)=>make(j*TAU/n));
  let prev: V3[] = [[0,-depth,0]];
  let from = bands.band(prev,ROCK,b);
  let surface = ROCK;
  const join = (cur: V3[], part: number) => {
    if (surface!==part) from = bands.band(prev,part,b);
    const next = bands.band(cur,part,b);
    bands.link(from,next,n,cur.length===1,prev.length===1);
    prev = cur;
    surface = part;
    from = next;
  };
  const levels = detail
    ? [[.31,-.819],[.396,-.7],[.538,-.683],[.558,-.595],[.68,-.525],[.724,-.35],[.913,-.28],[.984,-.16]]
    : [[.52,-.64],[.9,-.25]];
  for (const [k,y] of levels) {
    join(ring(a=>{
      const shelf = .034*sin(a*6-tilt+y*3)+.03*sin(a*16+tilt);
      const cut = .046*sin(a*13+tilt)+.038*sin(a*5-y*6);
      return polar(a,k*(rim(a,tilt)+shelf),depth*(y+cut*.54));
    }),ROCK);
  }
  join(ring(a=>polar(a,rim(a,tilt),height(a,rim(a,tilt),s))),ROCK);
  const rings = detail ? 11 : 3;
  for (let j=rings-1;j>0;j--) {
    join(ring(a=>{
      const d = rim(a,tilt)*j/rings;
      // Match the waterway curvature before tessellation. A straight
      // radial grid can otherwise bridge a tight meander on a low LOD.
      const phi = a+bend(d,s)*(1.-smoothstep(.79,.97,j/rings));
      return polar(phi,d,height(phi,d,s));
    }),GRASS);
  }
  join([[0,height(0,0,s),0]],GRASS);
  const rng = new Rng(mixSeed(s.seed,0xabc));
  for (let i=0;i<(detail ? 19 : 4);i++) {
    const a = rng.range(0,TAU);
    const d = rng.range(.28,.83);
    const root = style==='opal_roots' && i%3!==1;
    const top = -.057*depth;
    const bottom = Math.max(-depth*1.12,-depth*(1.13-d*.7)*rng.range(.63,1.27));
    const width = rng.range(.045,.151);
    b.frustum(polar(a,d,top),polar(a,d*.875,bottom),width,root ? 0 : width*.25,5,root ? CRYSTAL : ROCK);
    if (detail && !root && d>.52) {
      const v = polar(a,d*1.049,-.08);
      const end = polar(a,d*1.06,bottom-.155);
      b.frustum(v,end,.011,.002,3,LEAF,0,false);
      for (let j=0;j<5;j++) {
        const y = v[1]+(end[1]-v[1])*(j+1)*.164;
        b.frustum([end[0],y,end[2]],[end[0]+.047*(j%2 ? 1 : -1),y-.048,end[2]],.021,0,3,LEAF);
      }
    }
  }
  // Fractured columns, fallen blocks and levitating shards break up
  // the silhouette independently of the altitude-band noise.
  if (detail) for (let i=0;i<15;i++) {
    const a = rng.range(0,TAU);
    const d = rim(a,tilt);
    if (river(a,d,s)<.17) continue;
    const h = height(a,d,s);
    const w = rng.range(.033,.091);
    b.frustum(polar(a,d-.096,h-.001),polar(a,d-.03,-depth*rng.range(.19,.43)),w,w*1.23,5,ROCK,a*.22);
    if (i%4===0) {
      const y = rng.range(-.54,.098)*depth;
      b.frustum(polar(a,d+.169,y),polar(a,d+.20,y-w*2.),w*.72,0,4,style==='opal_roots'? CRYSTAL : ROCK);
    }
  }
}

/** One stream runs over the carved floor, projects past the cliff lip
 * and lands on the true ocean sphere. It follows the same frame at every LOD. */
class Watercourses {
  readonly position: number[] = [];
  readonly flow: number[] = [];
  readonly indices: number[] = [];
  readonly spray: number[] = [];
  readonly motion: number[] = [];
  readonly tmp = new THREE.Vector3();

  drop(m: THREE.Matrix4, p: V3, phase: number, scale: number, style: number): void {
    this.tmp.set(...p).applyMatrix4(m);
    this.spray.push(this.tmp.x,this.tmp.y,this.tmp.z);
    this.motion.push(phase,scale,style);
  }

  lake(s: SkyIsland, m: THREE.Matrix4, detail: boolean): void {
    const n = detail ? 24 : 9;
    const c = this.position.length/3;
    const r = spring(s)+.137;
    const put = (x: number,z: number) => {
      this.tmp.set(x,.005,z).applyMatrix4(m);
      this.position.push(this.tmp.x,this.tmp.y,this.tmp.z);
      this.flow.push(x/r,z/r,-1);
    };
    put(0,0);
    for (let i=0;i<n;i++) {
      put(r*cos(i*TAU/n),r*sin(i*TAU/n));
      this.indices.push(c,c+i+1,c+(i+1)%n+1);
    }
  }

  // A shallow, curved patch follows the sea-level sphere at each outlet.
  // The depth buffer clips patches where a stream reaches dry ground.
  impact(point: THREE.Vector3, width: number, sea: number, phase: number): void {
    const n = 20;
    const start = this.position.length/3;
    const up = point.normalize();
    const axis = Math.abs(up.y)<.92 ? new THREE.Vector3(0,1,0) : new THREE.Vector3(1,0,0);
    const east = axis.cross(up).normalize();
    const south = new THREE.Vector3().crossVectors(east,up);
    const push = (x: number,z: number) => {
      this.tmp.copy(up).multiplyScalar(sea).addScaledVector(east,width*x)
        .addScaledVector(south,width*z).setLength(sea+.0024);
      this.position.push(this.tmp.x,this.tmp.y,this.tmp.z);
      this.flow.push(x,z,-2-phase);
    };
    push(0,0);
    for (let ring=0; ring<4; ring++) for (let i=0; i<n; i++) {
      const a=TAU*i/n, d=(ring+1)*.25;
      push(d*cos(a),d*sin(a));
      const x=start+1+ring*n+i, y=start+1+ring*n+(i+1)%n;
      if (!ring) this.indices.push(start,x,y);
      else this.indices.push(x-n,x,y,y,y-n,x-n);
    }
  }

  stream(s: SkyIsland, m: THREE.Matrix4, angle: number, sea: number, detail: boolean): void {
    const nx = detail ? 10 : 2;
    const nt = detail ? 27 : 6;
    const edge = rim(angle,s.turn);
    const lip = edge-.031;
    const run = lip+.239;
    const floor = (Math.sqrt(sea*sea-(run*s.radius)**2)-s.base)/s.radius;
    const phase = (s.seed%171)/171+(angle<0 ? (angle%TAU)+TAU : angle);
    const rows = detail ? 19 : 5;
    const pool = spring(s)+.012;
    for (let j=-rows;j<=nt;j++) {
      const t = j<=0 ? j/rows : j/nt;
      const k = Math.max(t,0);
      const d = t<0 ? lip+(lip-pool)*t : lip+.239*k;
      const theta = angle+bend(d,s);
      const h = .016-.023*k+floor*k*k;
      const spread = t<0 ? .161+.023*sin(phase+9.42*d) : .141-.083*k+.111*k*k*k;
      for (let i=0;i<=nx;i++) {
        const x = i*2/nx-1;
        const along = d+.026*sin(x*6.49+phase)*k+.011*k*sin(k*17.+x*5.);
        const across = x*spread+.063*k*k*sin(phase);
        const idx = this.position.length/3;
        this.tmp.set(cos(theta)*along-sin(theta)*across,h-.004*x*x,sin(theta)*along+cos(theta)*across)
          .applyMatrix4(m);
        this.position.push(this.tmp.x,this.tmp.y,this.tmp.z);
        this.flow.push(x,t,phase);
        if(i>0 && j>-rows) this.indices.push(idx-nx-2,idx-1,idx,idx,idx-nx-1,idx-nx-2);
      }
    }
    if (detail) {
      const center = new THREE.Vector3().fromArray(this.position,this.position.length-(nx/2+1)*3);
      this.impact(center,.527*s.radius,sea,phase);
      for (let i=0;i<48;i++) {
        const t = (i*17%48)/48;
        this.drop(m,polar(angle,run,floor+.058),phase+t,s.radius,i%4 ? 0 : 1);
      }
      for (let i=0;i<24;i++) {
        const k = i/24;
        this.drop(m,polar(angle,lip+k*.238,.017-.026*k+floor*k*k),phase+k,s.radius,2);
      }
    }
  }

  ribbon(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.position,3));
    geo.setAttribute('aFlow',new THREE.Float32BufferAttribute(this.flow,3));
    geo.setIndex(this.indices);
    return geo;
  }

  mist(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.spray,3));
    geo.setAttribute('aTrail',new THREE.Float32BufferAttribute(this.motion,3));
    return geo;
  }
}

/** Tiled upturned roofs. Each eave has a ridge, a thinner rolled edge
 * and a separate line of paper lanterns below the projecting corners. */
function pavilion(detail: boolean): THREE.BufferGeometry {
  const b = new Builder(917);
  const n = detail ? 16 : 8;
  b.frustum([0,-.117,0],[0,.096,0],.179,.161,8,ROCK);
  for (let j=0;j<3;j++) {
    const y = .083+.123*j;
    const w = .236-.038*j;
    b.frustum([0,y,0],[0,y+.108,0],w*.56,w*.49,8,WOOD);
    b.frustum([0,y+.012,0],[0,y+.081,0],w*.58,w*.58,8,LAMP);
    const curve = (i: number) => .032*Math.pow(.5+.5*cos(4*TAU*i/n),2);
    const corner = (i: number,k: number,h: number): V3 => polar(TAU*i/n,w*k,y+h+curve(i)*k*k);
    for(let i=0;i<n;i++) {
      b.quad(corner(i,1,.067),corner(i,.46,.147),corner(i+1,.46,.147),corner(i+1,1,.067),ROOF);
      if (!detail) continue;
      b.quad(corner(i,1,.051),corner(i,1,.067),corner(i+1,1,.067),corner(i+1,1,.051),GOLD);
      if(i%2===0) b.frustum(corner(i,.594,.001),corner(i,.594,.09),.009,.007,4,WOOD);
      if(i%4===0) {
        b.frustum(corner(i,.924,.041),corner(i,.924,.093),.003,.003,3,GOLD);
        b.frustum(corner(i,.924,.009),corner(i,.924,.044),.012,.014,6,LAMP);
      }
    }
  }
  b.frustum([0,.452,0],[0,.612,0],.053,0,6,GOLD);
  return b.build();
}

function treeTemplate(style: SkyStyle, detail: boolean): THREE.BufferGeometry {
  const b = new Builder(717);
  const rng = new Rng(6227);
  b.sway = ([,y]) => Math.max(0,y)**2;
  b.ao = ([,y]) => .48+.52*smoothstep(.15,.89,y);
  if (style==='opal_roots') {
    for(let i=0;i<3;i++) {
      const a = i*TAU/3;
      const h = i ? .49+i*.12 : .91;
      const base = polar(a,.118,-.126);
      const mid = polar(a,.237,h*.68);
      b.frustum(base,mid,.112,.121,5,CRYSTAL,a);
      b.frustum(mid,polar(a,.279,h),.127,0,5,TIP,a);
    }
    return b.build();
  }
  b.frustum([0,-.179,0],[0,.689,0],.083,.036,detail ? 6 : 4,WOOD);
  if (style==='cloud_forest') {
    if (detail) {
      b.tier(.21,.346,.478,7,LEAF,rng.next,0);
      b.tier(.44,.288,.424,7,LEAF,rng.next,.21);
      b.tier(.648,.183,.414,6,TIP,rng.next,.07);
    } else b.frustum([0,.24,0],[0,1.,0],.392,0,5,LEAF);
  } else {
    for(let i=0;i<(detail ? 4 : 1);i++) {
      const a = i*TAU/3;
      const middle = i===0;
      const h = middle ? .781 : .45+i*.081;
      const d = middle ? 0 : .258;
      if(!middle) b.frustum([0,.31,0],polar(a,d,h),.04,.021,4,WOOD);
      b.blob(polar(a,d,h),middle ? .339 : .244,[1.07,.778,1],.16,913+i,middle ? TIP : LEAF,detail && middle ? 1 : 0);
    }
  }
  return b.build();
}

function instances(template: THREE.BufferGeometry, matrices: THREE.Matrix4[], mat: THREE.Material): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(template,mat,matrices.length);
  for(let i=0;i<matrices.length;i++) mesh.setMatrixAt(i,matrices[i]);
  mesh.computeBoundingSphere();
  return mesh;
}

export async function skyGeometry(chart: SkyChart, sea: number, detail: boolean, mat: THREE.Material,
  cancelled?: ()=>boolean) {
  const bands = new CliffBands();
  let start = performance.now();
  const b = new Builder(123);
  const water = new Watercourses();
  const temples: THREE.Matrix4[] = [];
  const trees: THREE.Matrix4[] = [];
  const temp = new THREE.Vector3();
  const xf = (m: THREE.Matrix4,p: V3): V3 => temp.set(...p).applyMatrix4(m).toArray();
  for (const s of chart.islands) {
    // Let input, animation and the terrain responses run between sites.
    if (cancelled && performance.now()-start > 2.65) {
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      if (cancelled()) return null;
      start = performance.now();
    }
    const m = islandFrame(s);
    b.xf = p=>xf(m,p);
    b.ao = v=>.57+.43*smoothstep(s.base-s.depth,s.base+s.radius*.16,Math.hypot(...v));
    b.facet = .092;
    massif(b,bands,s,chart.style,detail);
    const rng = new Rng(mixSeed(s.seed,0x819));
    const temple = chart.style==='hanging_gardens';
    const az = s.turn + Math.PI/Math.max(1,s.streams);
    const site = polar(az,.484,height(az,.484,s)-.025);
    if (temple) temples.push(m.clone().multiply(new THREE.Matrix4().makeTranslation(...site))
      .multiply(new THREE.Matrix4().makeRotationY(az)).multiply(new THREE.Matrix4().makeScale(.86,.86,.86)));
    if (s.streams) water.lake(s,m,detail);
    for(let j=0;j<s.streams;j++) water.stream(s,m,course(s,j),sea,detail);
    const count = detail ? Math.round(21+s.radius*183) : 5;
    for(let j=0;j<count;j++) {
      const a = rng.range(0,TAU);
      const d = Math.sqrt(rng.next())*.84;
      if (river(a,d,s)<.135 || d>rim(a,s.turn)-.083) continue;
      const h = height(a,d,s);
      const p = polar(a,d,h-.037);
      if (temple && Math.hypot(p[0]-site[0],p[2]-site[2])<.272) continue;
      const size = rng.range(.165,.416)*(1.-.32*d);
      trees.push(m.clone().multiply(new THREE.Matrix4().makeTranslation(...p))
        .multiply(new THREE.Matrix4().makeRotationY(rng.range(0,TAU)))
        .multiply(new THREE.Matrix4().makeScale(size,size,size)));
      if (detail && chart.style==='blossom_falls') {
        for (let k=0;k<3;k++) water.drop(m,[p[0],p[1]+.71*size,p[2]],rng.next(),s.radius,3);
      }
    }
  }
  // Randomise the retained prefix once, so distant detail changes density
  // on every island equally. The saved layout remains untouched.
  const rng = new Rng(428);
  for (let i=trees.length-1;i>0;i--) {
    const j = rng.int(0,i);
    [trees[i],trees[j]] = [trees[j],trees[i]];
  }
  return {
    mass: new THREE.Mesh(bands.build(),mat),
    crags: new THREE.Mesh(b.build(),mat),
    forest: instances(treeTemplate(chart.style,detail),trees,mat),
    temples: temples.length ? instances(pavilion(detail),temples,mat) : null,
    water: water.ribbon(), mist: detail ? water.mist() : null,
  };
}
