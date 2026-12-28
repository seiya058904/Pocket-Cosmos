import * as THREE from 'three';
import { Rng, mixSeed } from '../../core/rng';
import { Builder, type V3 } from '../../render/propGeometry';
import type { CylinderRender } from './params';
import { KIT } from './parts';

const TAU = 2*Math.PI;
const point = (r: number, y: number, a: number): V3 => [r*Math.cos(a),y,r*Math.sin(a)];

/** A solid annulus, including the inner lip visible through the airlock. */
function hoop(b: Builder, inner: number, outer: number, y: number, h: number, count: number, part: number): void {
  const section = (a: number) => [
    point(outer,y-h,a),point(outer,y+h,a),point(inner,y+h,a),point(inner,y-h,a),
  ];
  let prev = section(0);
  for (let i = 1; i <= count; i++) {
    const next = section(TAU*i/count);
    for (let j = 0; j < 4; j++) b.quad(prev[j],prev[(j+1)%4],next[(j+1)%4],next[j],part);
    prev = next;
  }
}

// Curved pressure hoops, longitudinal service rails, two docking collars
// and a luminous axial transit line all share one draw for each drum.
export function cylinderHull(p: CylinderRender, hero: boolean): THREE.BufferGeometry {
  const b = new Builder(p.seed);
  const h = p.half, R = p.radius;
  const n = p.sectors * (hero ? 19 : 9);
  b.facet = .028;
  b.ao = q => Math.min(1.,.76+.34*Math.abs(q[1])/h);
  for (let k = 1; k < p.ribs; k++) {
    const y = h*(2*k/p.ribs-1);
    const t = k*2 === p.ribs ? .017 : .008;
    hoop(b,R*1.015,R*1.051,y,t,n,KIT.frame);
    if (hero) hoop(b,R*1.045,R*1.062,y,t*.34,n,KIT.dark);
  }
  const line = (a: number, r: number, w: number, part: number) =>
    b.frustum(point(r,-h,a),point(r,h,a),w,w,6,part,0,false);
  const pitch = TAU/p.sectors;
  for (let k = 0; k < p.sectors; k++) {
    for (const s of [-1,1]) {
      const a = (k+s*.5*p.aperture)*pitch;
      line(a,R*1.01,R*.037,KIT.frame);
      if (hero) {
        line(a,R*1.048,R*.011,KIT.glow);
        line(a-s*.039,R*.972,R*.014,KIT.hull);
      }
    }
    const a = (k+.5)*pitch;
    line(a,R*1.011,R*.012,KIT.dark);
    for (let i = 0; i < p.ribs; i++) {
      const y = h*(2*i/p.ribs-1);
      const q = (1.-p.aperture)*pitch*.485;
      if (hero) {
        const direction = i%2 ? 1 : -1;
        b.frustum(point(R*.997,y,a-direction*q),point(R*.997,y+2*h/p.ribs,a+direction*q),
          R*.0042,R*.0042,4,KIT.frame,0,false);
      }
    }
  }
  // The centre is a daylight tube. Two guideways carry separate trains.
  b.frustum([0,-h,0],[0,h,0],R*.039,R*.039,12,KIT.inner);
  for (const s of [-1,1]) line(s === 1 ? 0 : Math.PI,R*.164,R*.0071,KIT.dark);
  for (let i = 1; i < p.ribs; i++) {
    const y = h*(2*i/p.ribs-1);
    b.frustum([0,y-.015,0],[0,y+.015,0],R*.065,R*.065,8,KIT.hull);
    if (hero) b.frustum([0,y-.004,0],[0,y+.004,0],R*.069,R*.069,8,KIT.glow,0,false);
  }
  for (const s of [-1,1]) {
    const y = s*h;
    const ring = (r0: number,r1: number,dy: number,t: number,part: number) =>
      hoop(b,R*r0,R*r1,y+dy*s,t,n,part);
    ring(.911,1.103,.015,.041,KIT.dark);
    ring(.936,1.123,.042,.009,KIT.frame);
    ring(.72,1.057,.073,.033,KIT.hull);
    ring(.61,.91,.108,.016,KIT.frame);
    ring(.55,.69,.13,.013,KIT.dark);
    ring(.537,.612,.146,.006,KIT.glow);
    if (hero) {
      ring(1.064,1.119,-.01,.005,KIT.glow);
      ring(.7,.832,.124,.012,KIT.panel);
      ring(.574,.692,.149,.008,KIT.hull);
      ring(.92,.963,-.029,.006,KIT.window);
    }
    for (let j = 0; j < n; j++) {
      const a = TAU*j/n;
      if (j % (hero ? 4 : 3) === 0) {
        const ca = Math.cos(a), sa = Math.sin(a);
        b.xf = ([x,y,z]) => [x*ca-z*sa,y,x*sa+z*ca];
        b.box(R*1.076,R*1.166,y-.037,y+.037,-R*.066,R*.066,KIT.frame);
        b.box(R*1.161,R*1.178,y-.023,y+.023,-R*.056,R*.056,KIT.panel);
        b.xf = q => q;
      }
      if (hero && j%3 !== 0) {
        const da = TAU*.75/n;
        b.quad(point(R*.951,y+.108*s,a),point(R*1.046,y+.108*s,a),
          point(R*1.046,y+.108*s,a+da),point(R*.951,y+.108*s,a+da),j%5 ? KIT.panel : KIT.window);
      }
    }
    const hub = (z0: number,z1: number,r0: number,r1: number,part: number) =>
      b.frustum([0,y+z0*s,0],[0,y+z1*s,0],R*r0,R*r1,hero ? 18 : 9,part);
    hub(-.043,.106,.158,.231,KIT.hull);
    hub(.096,.174,.23,.176,KIT.dark);
    hub(.124,.146,.239,.239,KIT.frame);
    hub(.169,.193,.174,.143,KIT.glow);
    hub(.191,.212,.144,.096,KIT.hull);
    if (hero) {
      hub(.21,.218,.094,.081,KIT.dark);
      ring(.036,.079,.219,.003,KIT.panel);
      ring(.048,.056,.222,.002,KIT.glow);
      hub(.211,.227,.034,.024,KIT.frame);
    }
    for (let i = 0; i < 6; i++) {
      const a = TAU*i/6;
      const center = point(R*.132,y+.089*s,a);
      b.frustum(center,point(R*.74,y+.101*s,a),R*.037,R*.027,6,KIT.frame);
      if (hero) {
        b.frustum(center,point(R*.723,y+.116*s,a+.256),R*.009,R*.007,4,KIT.dark);
        b.frustum(point(R*.207,y+.106*s,a),point(R*.54,y+.121*s,a),R*.007,R*.007,4,KIT.glow);
      }
    }
  }
  return b.build();
}

/** Park strips have real openings between them. Increasing angle × axis
 * points toward the interior, so front faces always look into the cabin. */
export function cabinBands(p: CylinderRender, hero: boolean): THREE.BufferGeometry {
  const cols = hero ? 48 : 12;
  const rows = hero ? 128 : 24;
  const count = (cols+1)*(rows+1)*p.sectors;
  const vertices = new Float32Array(count*3);
  const uv = new Float32Array(count*2);
  const indices = new Uint16Array(6*cols*rows*p.sectors);
  let a = 0, k = 0;
  for (let sector = 0; sector < p.sectors; sector++) {
    for (let j = 0; j <= rows; j++) {
      const v = j/rows;
      for (let i = 0; i <= cols; i++, a++) {
        const u = i/cols;
        const phi = TAU*(sector+(u-.5)*p.aperture)/p.sectors;
        vertices.set(point(p.radius,(v*2-1)*p.half,phi),a*3);
        uv[a*2] = u;
        uv[a*2+1] = v;
        if (i === cols || j === rows) continue;
        const b = a+1, c = a+cols+1;
        indices[k++] = a;
        indices[k++] = b;
        indices[k++] = c;
        indices[k++] = c;
        indices[k++] = b;
        indices[k++] = c+1;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(vertices,3));
  geo.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  geo.setIndex(new THREE.BufferAttribute(indices,1));
  geo.computeBoundingSphere();
  return geo;
}

/** Radial towers grow inwards from the raised banks on either side of
 * each river. Prefixes stay fixed when quality or detail distance changes. */
export function districts(p: CylinderRender): THREE.InstancedBufferGeometry {
  const rng = new Rng(mixSeed(p.seed,0x6ee));
  const count = p.sectors * Math.round(162+522*p.cities);
  const layout = new Float32Array(count*4);
  const size = new Float32Array(count*3);
  const geo = new THREE.InstancedBufferGeometry();
  // Three tiers taper toward a recessed roof. Towers stand on the
  // inside of the cylinder, with a radial Y axis.
  const block = new THREE.BoxGeometry(1,1,1,1,3,1);
  const pos = block.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = y > .4 ? .69 : y > 0 ? .93 : 1;
    pos.setXYZ(i,pos.getX(i)*t,y > 0 && y < .4 ? .316 : y,pos.getZ(i)*t);
  }
  geo.setIndex(block.index);
  geo.setAttribute('position',block.getAttribute('position'));
  geo.setAttribute('normal',block.getAttribute('normal'));
  geo.setAttribute('uv',block.getAttribute('uv'));
  for (let i = 0; i < count; i++) {
    const sector = i%p.sectors;
    const bank = rng.chance(.5) ? -1 : 1;
    const town = rng.int(0,p.ribs-1);
    const phi = TAU*(sector+bank*p.aperture*rng.range(.326,.464))/p.sectors;
    const dist = rng.range(-.46,.46);
    const y = p.half*((town+.5+dist)*2/p.ribs-1);
    const r = p.radius;
    const height = r*(.024 + .157*rng.next()**3*(1.-1.78*Math.abs(dist)));
    layout.set([phi,y,height,rng.next()],4*i);
    size.set([r*rng.range(.009,.023),r*rng.range(.014,.042),rng.next()],3*i);
  }
  geo.setAttribute('aLayout',new THREE.InstancedBufferAttribute(layout,4));
  geo.setAttribute('aSize',new THREE.InstancedBufferAttribute(size,3));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(),Math.hypot(p.radius,p.half)+.01);
  return geo;
}

/** Stands of trees flank the water at the elevation sampled by BAND_VERT. */
export function groves(p: CylinderRender): THREE.InstancedBufferGeometry {
  const rng = new Rng(mixSeed(p.seed,0x331a));
  const count = Math.floor((p.offset ? 2200 : 4000)*p.life);
  const info = new Float32Array(count*4);
  const geo = new THREE.InstancedBufferGeometry();
  const tree = new THREE.ConeGeometry(1,1,5,5);
  const pos = tree.getAttribute('position');
  const heights = [.5,.041,.097,-.274,-.285,-.59];
  const radii = [0,.77,.52,1,.132,.113];
  for (let i = 0; i < pos.count; i++) {
    const row = Math.round((.5-pos.getY(i))*5);
    const factor = radii[row]*5/Math.max(1,row);
    pos.setXYZ(i,pos.getX(i)*factor,heights[row],pos.getZ(i)*factor);
  }
  tree.computeVertexNormals();
  geo.setIndex(tree.index);
  geo.setAttribute('position',tree.getAttribute('position'));
  geo.setAttribute('normal',tree.getAttribute('normal'));
  for (let i = 0; i < count; i++) {
    const u = .5+(rng.chance(.5) ? 1 : -1)*rng.range(.076,.279);
    info.set([u,rng.range(.02,.98),i%p.sectors,rng.next()],4*i);
  }
  geo.setAttribute('aGrove',new THREE.InstancedBufferAttribute(info,4));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(),Math.hypot(p.radius,p.half)+.01);
  return geo;
}

/** A yoke joins the two non-rotating hub bearings. On a single
 * heliostat cylinder, sun wings fold open from the main hull instead. */
export function bridgeGeometry(p: CylinderRender): THREE.BufferGeometry {
  const b = new Builder(p.seed+976);
  for (const s of [-1,1]) {
    const y = (p.half+.159)*s;
    const d = p.offset;
    b.box(-d,d,y-.027,y+.027,-.032,.032,KIT.hull);
    for (const side of [-1,1]) {
      b.box(-d,d,y-.007,y+.007,side*.034-.004,side*.034+.004,KIT.window);
      b.frustum([0,y,.031*side],[d*side,y-.074*s,.063*side],.006,.006,5,KIT.frame);
    }
    b.frustum([0,y-.057,0],[0,y+.057,0],.073,.073,9,KIT.dark);
    b.frustum([0,y-.012,0],[0,y+.012,0],.081,.081,12,KIT.glow);
    // A recessed docking iris on the yoke, within the drum clearance.
    const lip = (a: number, z: number, r0: number, r1: number, part: number) =>
      b.frustum([0,y+a*s,0],[0,y+z*s,0],r0,r1,24,part);
    lip(.045,.063,.078,.071,KIT.frame);
    lip(.062,.066,.062,.055,KIT.panel);
    lip(.065,.067,.044,.043,KIT.window);
    lip(.066,.071,.039,.033,KIT.dark);
    lip(.07,.073,.018,.015,KIT.frame);
    lip(-.055,-.061,.067,.061,KIT.frame);
    lip(-.06,-.064,.052,.046,KIT.panel);
    lip(-.063,-.068,.023,.017,KIT.window);
  }
  return b.build();
}

export function sunWing(p: CylinderRender): THREE.BufferGeometry {
  const b = new Builder(p.seed+1041);
  const w = p.wing, h = p.half*.841;
  for (let j = 0; j < 9; j++) {
    const y = h*(2*j/9-1);
    b.box(.018,w,y+.005,y+2*h/9-.005,-.004,.004,KIT.panel);
    b.box(0,w+.004,y-.004,y+.004,-.009,.009,KIT.frame);
    b.box(w*.05,w*.973,y+.012,y+2*h/9-.013,-.005,-.003,KIT.mirror);
    for (const x of [.33,.67]) b.box(w*x-.002,w*x+.002,y,y+2*h/9,-.008,.008,KIT.hull);
  }
  b.box(-.009,.009,-h-.022,h+.022,-.015,.015,KIT.hull);
  b.box(w-.005,w+.005,-h,h,-.007,.007,KIT.frame);
  b.box(0,w,h-.004,h+.004,-.007,.007,KIT.frame);
  return b.build();
}

export function trainGeometry(): THREE.BufferGeometry {
  const b = new Builder(823);
  for (let i = 0; i < 4; i++) {
    const y = (i-1.5)*.085;
    b.frustum([0,y-.039,0],[0,y+.039,0],.023,.023,6,KIT.hull);
    b.frustum([0,y-.027,0],[0,y+.027,0],.024,.024,6,KIT.window,0,false);
    if (i===0) b.frustum([0,y-.048,0],[0,y-.039,0],.009,.024,6,KIT.glow);
    if (i===3) b.frustum([0,y+.039,0],[0,y+.048,0],.024,.009,6,KIT.glow);
  }
  return b.build();
}
