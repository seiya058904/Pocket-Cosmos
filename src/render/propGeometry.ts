/**
 * Adapted for Pocket Cosmos: new parts (glow, crystal, ice, smoke, metal, bone) and models
 * (volcanoes, crystals, ice, alien flora, ruins, civilisation buildings, tribal huts). See NOTICE.md.
 *
 * Low-poly, flat-shaded prop models built procedurally. Object space: +Y is up, the base sits at
 * y = 0, the front faces +Z and a tree is roughly 1 unit tall (instances scale them).
 *
 * Vertex attributes besides position and normal:
 *   aPart  colour source (see PART)
 *   aAO    baked ambient occlusion, with a little per-facet variation for the low-poly look
 *   aSway  how far the vertex moves in the wind (0 = rigid)
 */
import * as THREE from 'three';
import { PROP_VARIANTS, type PropKind, type PropSet } from '../planet/props';

export const PART = {
  /** fixed wood colour: doors, window frames, coconuts */
  wood: 0,
  /** per-instance colour: foliage, roofs, shutters, rocks, cacti */
  tint: 1,
  /** per-instance secondary colour: house walls */
  wall: 2,
  /** glass; glows at night */
  window: 3,
  cloud: 4,
  /** per-instance secondary colour: tree trunks */
  trunk: 5,
  /** fixed stone colour: foundations, chimneys, steps */
  stone: 6,
  /** fixed accent colour: blossoms */
  accent: 7,
  /** Pocket Cosmos: emissive in the per-instance secondary colour (lava, glowing flora) */
  glow: 8,
  /** iridescent crystal: per-instance colour, inner light in the secondary colour */
  crystal: 9,
  /** glacier ice: per-instance colour, bright translucent rims */
  ice: 10,
  /** light metal: rockets, antennas, tanks, dome ribs */
  metal: 12,
  /** Glazed floors, divided into rooms in the material. */
  facade: 13,
  /** pale organic colour: alien stalks and spots */
  bone: 14,
  beacon: 15,
  basalt: 16,
  magma: 17,
  hedge: 18,
  sandstone: 19,
  inlay: 20,
} as const;

/** Fixed colours of the untinted parts (sRGB hex). */
export const PROP_COLORS = {
  wood: '#6b4a33',
  wall: '#f1e4cb',
  window: '#2c3a4d',
  windowGlow: '#ffb85c',
  stone: '#8f8a82',
  accent: '#ff9db8',
  metal: '#d9dde2',
  bone: '#eadfcb',
} as const;

export type V3 = [number, number, number];
type VertexFn = (p: V3) => number;
type Side = '+x' | '-x' | '+z' | '-z';

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** Small deterministic random generator for model jitter. */
function rand(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects flat-shaded triangles with the attributes the prop material reads (see the header). */
export class Builder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly prt: number[] = [];
  private readonly occ: number[] = [];
  private readonly swy: number[] = [];
  private readonly facetRnd: () => number;
  /** Ambient occlusion as a function of (model-space) vertex position. */
  ao: VertexFn = () => 1;
  /** Wind sway as a function of vertex position. */
  sway: VertexFn = () => 0;
  /** Random brightness variation per facet (±). */
  facet = 0.05;
  /** Transform applied to every vertex (e.g. to build a part rotated). */
  xf: (p: V3) => V3 = (p) => p;
  /** Per-vertex normals for the next primitives (smooth shading); null = flat faces. */
  normalFn: ((p: V3) => V3) | null = null;

  constructor(seed: number) {
    this.facetRnd = rand(seed * 977 + 13);
  }

  tri(a: V3, b: V3, c: V3, part: number, twoSided = false, ao?: V3): void {
    this.emit(this.xf(a), this.xf(b), this.xf(c), part, ao);
    if (twoSided) this.emit(this.xf(a), this.xf(c), this.xf(b), part, ao && [ao[0], ao[2], ao[1]]);
  }

  private emit(a: V3, b: V3, c: V3, part: number, ao?: V3): void {
    const n = cross(sub(b, a), sub(c, a));
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-12) return;
    const shade = 1 + (this.facetRnd() * 2 - 1) * this.facet;
    [a, b, c].forEach((v, k) => {
      this.pos.push(v[0], v[1], v[2]);
      const vn = this.normalFn ? this.normalFn(v) : mul(n, 1 / l);
      this.nor.push(vn[0], vn[1], vn[2]);
      this.prt.push(part);
      this.occ.push((ao ? ao[k] : this.ao(v)) * shade);
      this.swy.push(this.sway(v));
    });
  }

  quad(a: V3, b: V3, c: V3, d: V3, part: number, twoSided = false): void {
    this.tri(a, b, c, part, twoSided);
    this.tri(a, c, d, part, twoSided);
  }

  /** Frustum (a cone when r1 = 0) between two points, with outward-facing sides. */
  frustum(p0: V3, p1: V3, r0: number, r1: number, sides: number, part: number, phase = 0, caps = true): void {
    const axis = unit(sub(p1, p0));
    const t1 = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const t2 = cross(t1, axis);
    const ring = (c: V3, r: number): V3[] =>
      Array.from({ length: sides }, (_, i) => {
        const a = phase + (i / sides) * Math.PI * 2;
        return add(c, add(mul(t1, Math.cos(a) * r), mul(t2, Math.sin(a) * r)));
      });
    const bottom = ring(p0, r0);
    const top = r1 > 1e-6 ? ring(p1, r1) : null;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (top) this.quad(bottom[j], bottom[i], top[i], top[j], part);
      else this.tri(bottom[j], bottom[i], p1, part);
    }
    if (!caps) return;
    for (let i = 1; i < sides - 1; i++) this.tri(bottom[0], bottom[i + 1], bottom[i], part);
    if (top) for (let i = 1; i < sides - 1; i++) this.tri(top[0], top[i], top[i + 1], part);
  }

  /** Conifer tier: a star-shaped cone with drooping tips and a hollow underside. */
  tier(y: number, r: number, h: number, points: number, part: number, rnd: () => number, phase: number): void {
    const apex: V3 = [(rnd() - 0.5) * 0.03, y + h, (rnd() - 0.5) * 0.03];
    const rim: V3[] = [];
    const n = points * 2;
    for (let i = 0; i < n; i++) {
      const a = phase + (i / n) * Math.PI * 2;
      const tip = i % 2 === 0;
      const rr = r * (tip ? 0.95 + rnd() * 0.15 : 0.7 + rnd() * 0.08);
      rim.push([Math.cos(a) * rr, y + (tip ? -0.035 : 0.01) * (r / 0.4) + (rnd() - 0.5) * 0.02, Math.sin(a) * rr]);
    }
    const under: V3 = [0, y + h * 0.2, 0];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.tri(rim[j], rim[i], apex, part, false, [0.66, 0.66, 1]);
      this.tri(under, rim[j], rim[i], part, false, [0.3, 0.45, 0.45]);
    }
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, part: number): void {
    const p = (x: number, y: number, z: number): V3 => [x, y, z];
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), part); // +z
    this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), part); // -z
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), part); // +x
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), part); // -x
    this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), part); // top
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), part); // bottom
  }

  /** Flat rectangle `e` in front of an axis-aligned wall; `c` is its centre along the wall. */
  panel(side: Side, plane: number, c: number, hw: number, y0: number, y1: number, part: number, e = 0.006): void {
    const q = plane + e;
    switch (side) {
      case '+x':
        this.quad([q, y0, c + hw], [q, y0, c - hw], [q, y1, c - hw], [q, y1, c + hw], part);
        break;
      case '-x':
        this.quad([-q, y0, c - hw], [-q, y0, c + hw], [-q, y1, c + hw], [-q, y1, c - hw], part);
        break;
      case '+z':
        this.quad([c - hw, y0, q], [c + hw, y0, q], [c + hw, y1, q], [c - hw, y1, q], part);
        break;
      case '-z':
        this.quad([c + hw, y0, -q], [c - hw, y0, -q], [c - hw, y1, -q], [c + hw, y1, -q], part);
        break;
    }
  }

  /** Low-poly blob: an icosahedron with deterministic vertex jitter. */
  blob(c: V3, r: number, s: V3, jitter: number, seed: number, part: number, detail = 0): void {
    const ico = new THREE.IcosahedronGeometry(1, detail);
    const pos = ico.getAttribute('position') as THREE.BufferAttribute;
    const jit = (x: number, y: number, z: number): number => {
      const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
      return (h - Math.floor(h)) * 2 - 1;
    };
    const tf = (i: number): V3 => {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const k = 1 + jit(Math.round(x * 1e3), Math.round(y * 1e3), Math.round(z * 1e3)) * jitter;
      return [c[0] + x * r * s[0] * k, c[1] + y * r * s[1] * k, c[2] + z * r * s[2] * k];
    };
    for (let i = 0; i < pos.count; i += 3) this.tri(tf(i), tf(i + 1), tf(i + 2), part);
    ico.dispose();
  }

  /** Palm frond: a drooping, keeled leaf, visible from both sides. */
  frond(base: V3, angle: number, len: number, width: number, droop: number, rise: number, segs: number, part: number): void {
    const d: V3 = [Math.cos(angle), 0, Math.sin(angle)];
    const side: V3 = [-Math.sin(angle), 0, Math.cos(angle)];
    const center = (t: number): V3 => add(base, [d[0] * len * t, rise * t - droop * t * t, d[2] * len * t]);
    const edges = (t: number): [V3, V3] => {
      const w = width * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.9));
      const c = center(t);
      return [add(c, add(mul(side, w), [0, -w * 0.45, 0])), add(c, add(mul(side, -w), [0, -w * 0.45, 0]))];
    };
    let pc = center(0);
    let [pl, pr] = edges(0);
    for (let k = 1; k <= segs; k++) {
      const t = k / segs;
      const c = center(t);
      const [l, r] = edges(t);
      this.quad(pc, pl, l, c, part, true);
      this.quad(pc, c, r, pr, part, true);
      pc = c;
      pl = l;
      pr = r;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.prt, 1));
    g.setAttribute('aAO', new THREE.Float32BufferAttribute(this.occ, 1));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.swy, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// --- shared helpers -------------------------------------------------------------------------

const heightAO = (y0: number, y1: number, low: number): VertexFn => (p) => low + (1 - low) * smooth(y0, y1, p[1]);
/** Trunks barely move; the sway grows with height and matches the crown where they meet. */
const trunkSway = (top: number): VertexFn => (p) => 0.3 * (Math.max(0, p[1]) / top) ** 2;
const crownSway = (y0: number, y1: number): VertexFn => (p) => 0.3 + 0.7 * smooth(y0, y1, p[1]);

/** Gable roof with thickness: ridge along x at `ridge`, eaves at ±oz, overhanging to ±ox. */
function gableRoof(b: Builder, ox: number, oz: number, eave: number, ridge: number, t: number): void {
  const e = eave;
  const r = ridge;
  const part = PART.tint;
  b.ao = () => 1;
  b.quad([-ox, e, oz], [ox, e, oz], [ox, r, 0], [-ox, r, 0], part);
  b.quad([ox, e, -oz], [-ox, e, -oz], [-ox, r, 0], [ox, r, 0], part);
  b.ao = () => 0.42;
  b.quad([-ox, r - t, 0], [ox, r - t, 0], [ox, e - t, oz], [-ox, e - t, oz], part);
  b.quad([ox, r - t, 0], [-ox, r - t, 0], [-ox, e - t, -oz], [ox, e - t, -oz], part);
  b.ao = () => 0.82;
  b.quad([-ox, e - t, oz], [ox, e - t, oz], [ox, e, oz], [-ox, e, oz], part);
  b.quad([ox, e - t, -oz], [-ox, e - t, -oz], [-ox, e, -oz], [ox, e, -oz], part);
  b.quad([ox, e - t, oz], [ox, r - t, 0], [ox, r, 0], [ox, e, oz], part);
  b.quad([ox, r - t, 0], [ox, e - t, -oz], [ox, e, -oz], [ox, r, 0], part);
  b.quad([-ox, r - t, 0], [-ox, e - t, oz], [-ox, e, oz], [-ox, r, 0], part);
  b.quad([-ox, e - t, -oz], [-ox, r - t, 0], [-ox, r, 0], [-ox, e, -oz], part);
  // Ridge cap.
  b.ao = () => 0.9;
  b.box(-ox - 0.006, ox + 0.006, r - 0.012, r + 0.018, -0.022, 0.022, part);
}

/** Window with glass, a wooden frame and muntins, optional shutters in the roof colour. */
function windowAt(b: Builder, side: Side, plane: number, c: number, y0: number, y1: number, hw: number, shutters: boolean): void {
  b.ao = () => 0.95;
  b.panel(side, plane, c, hw, y0, y1, PART.window, 0.006);
  const f = 0.016;
  b.panel(side, plane, c, hw + f, y1, y1 + f, PART.wood, 0.01);
  b.panel(side, plane, c, hw + f, y0 - f, y0, PART.wood, 0.01);
  b.panel(side, plane, c - hw - f / 2, f / 2, y0, y1, PART.wood, 0.01);
  b.panel(side, plane, c + hw + f / 2, f / 2, y0, y1, PART.wood, 0.01);
  b.panel(side, plane, c, 0.0055, y0, y1, PART.wood, 0.009);
  b.panel(side, plane, c, hw, (y0 + y1) / 2 - 0.0055, (y0 + y1) / 2 + 0.0055, PART.wood, 0.009);
  if (shutters) {
    const sw = hw * 0.5;
    b.ao = () => 0.9;
    b.panel(side, plane, c - hw - f - sw - 0.004, sw, y0 - 0.006, y1 + 0.006, PART.tint, 0.008);
    b.panel(side, plane, c + hw + f + sw + 0.004, sw, y0 - 0.006, y1 + 0.006, PART.tint, 0.008);
  }
}

interface HouseSpec {
  w: number;
  d: number;
  h: number;
  ridge: number;
  door: number;
  /** Window x positions per floor on the front (+z) and back walls. */
  front: number[][];
  back: number[][];
  sideWindows: boolean;
  chimney: [number, number] | null;
  shutters: boolean;
}

const FLOORS: Array<[number, number]> = [
  [0.17, 0.3],
  [0.48, 0.61],
];

// Placements anchor at the centre of each footprint. Extend the footing
// below grade so downhill corners still meet the slope at flight scale.
const FOOTING_Y = -0.22;

function house(spec: HouseSpec, seed: number): THREE.BufferGeometry {
  const b = new Builder(seed);
  const { w, d, h, ridge } = spec;
  b.facet = 0.03;
  // Stone foundation and walls, darker towards the ground.
  b.ao = (p) => 0.62 + 0.38 * smooth(0, 0.2, p[1]);
  b.box(-w - 0.014, w + 0.014, FOOTING_Y, 0.07, -d - 0.014, d + 0.014, PART.stone);
  b.box(-w, w, 0.07, h, -d, d, PART.wall);
  b.ao = () => 0.97;
  b.tri([w, h, d], [w, h, -d], [w, ridge - 0.03, 0], PART.wall);
  b.tri([-w, h, -d], [-w, h, d], [-w, ridge - 0.03, 0], PART.wall);
  const ox = w + 0.07;
  const oz = d + 0.09;
  const eave = h - 0.045;
  gableRoof(b, ox, oz, eave, ridge, 0.035);
  if (spec.chimney) {
    const [cx, cz] = spec.chimney;
    const roofY = eave + (ridge - eave) * (1 - Math.abs(cz) / oz);
    b.ao = (p) => 0.72 + 0.28 * smooth(roofY, roofY + 0.2, p[1]);
    b.box(cx - 0.05, cx + 0.05, roofY - 0.08, ridge + 0.1, cz - 0.05, cz + 0.05, PART.stone);
    b.box(cx - 0.064, cx + 0.064, ridge + 0.1, ridge + 0.13, cz - 0.064, cz + 0.064, PART.stone);
  }
  // Door with a stone frame and step.
  b.ao = () => 0.92;
  b.panel('+z', d, spec.door, 0.066, 0.07, 0.31, PART.wood, 0.008);
  b.panel('+z', d, spec.door, 0.088, 0.31, 0.335, PART.stone, 0.011);
  b.panel('+z', d, spec.door - 0.077, 0.011, 0.07, 0.31, PART.stone, 0.011);
  b.panel('+z', d, spec.door + 0.077, 0.011, 0.07, 0.31, PART.stone, 0.011);
  b.ao = (p) => 0.7 + 0.3 * smooth(0, 0.07, p[1]);
  b.box(spec.door - 0.1, spec.door + 0.1, FOOTING_Y, 0.05, d, d + 0.065, PART.stone);
  spec.front.forEach((xs, floor) => {
    for (const x of xs) windowAt(b, '+z', d, x, FLOORS[floor][0], FLOORS[floor][1], 0.055, spec.shutters);
  });
  spec.back.forEach((xs, floor) => {
    for (const x of xs) windowAt(b, '-z', d, x, FLOORS[floor][0], FLOORS[floor][1], 0.055, spec.shutters);
  });
  if (spec.sideWindows) {
    for (let floor = 0; floor < spec.front.length; floor++) {
      windowAt(b, '+x', w, 0, FLOORS[floor][0], FLOORS[floor][1], 0.05, false);
      windowAt(b, '-x', w, 0, FLOORS[floor][0], FLOORS[floor][1], 0.05, false);
    }
  }
  return b.build();
}

// --- models ---------------------------------------------------------------------------------

function conifer(variant: number): THREE.BufferGeometry {
  const b = new Builder(101 + variant);
  const rnd = rand(7 + variant * 31);
  const tall = variant === 1;
  const trunkTop = tall ? 0.42 : 0.24;
  b.ao = heightAO(0, 0.3, 0.6);
  b.sway = trunkSway(trunkTop);
  b.frustum([0, 0, 0], [0, trunkTop + 0.06, 0], 0.07, 0.05, 6, PART.trunk);
  b.sway = crownSway(0.1, 1.15);
  const tiers: Array<[number, number, number]> = tall
    ? [
        [0.36, 0.42, 0.31],
        [0.57, 0.38, 0.24],
        [0.77, 0.36, 0.16],
      ]
    : [
        [0.13, 0.44, 0.46],
        [0.33, 0.4, 0.38],
        [0.53, 0.37, 0.29],
        [0.73, 0.35, 0.19],
      ];
  tiers.forEach(([y, h, r], i) => b.tier(y, r, h, 6, PART.tint, rnd, i * 0.55));
  return b.build();
}

function broadleaf(variant: number): THREE.BufferGeometry {
  const b = new Builder(201 + variant);
  if (variant === 0) {
    // Round, oak-like crown.
    b.ao = heightAO(0, 0.45, 0.55);
    b.sway = trunkSway(0.46);
    b.frustum([0, 0, 0], [0, 0.46, 0], 0.085, 0.058, 6, PART.trunk);
    b.frustum([0, 0.3, 0], [0.15, 0.5, 0.06], 0.034, 0.02, 5, PART.trunk, 0, false);
    b.frustum([0, 0.33, 0], [-0.13, 0.52, -0.08], 0.03, 0.018, 5, PART.trunk, 0, false);
    b.ao = heightAO(0.42, 1.0, 0.45);
    b.sway = crownSway(0.4, 1.0);
    b.blob([0, 0.72, 0], 0.33, [1, 0.88, 1], 0.1, 1, PART.tint, 1);
    b.blob([0.21, 0.58, 0.1], 0.21, [1, 0.9, 1], 0.14, 2, PART.tint);
    b.blob([-0.2, 0.6, -0.11], 0.22, [1, 0.9, 1], 0.14, 3, PART.tint);
    b.blob([0.02, 0.9, -0.05], 0.19, [1, 0.9, 1], 0.14, 4, PART.tint);
    b.blob([-0.06, 0.56, 0.2], 0.18, [1, 0.9, 1], 0.14, 5, PART.tint);
  } else if (variant === 1) {
    // Slender birch/poplar.
    b.ao = heightAO(0, 0.5, 0.6);
    b.sway = trunkSway(0.6);
    b.frustum([0, 0, 0], [0, 0.6, 0], 0.052, 0.034, 6, PART.trunk);
    b.ao = heightAO(0.45, 1.15, 0.45);
    b.sway = crownSway(0.45, 1.15);
    b.blob([0, 0.8, 0], 0.22, [1, 1.6, 1], 0.1, 6, PART.tint, 1);
    b.blob([0.08, 0.57, 0.05], 0.15, [1, 1.1, 1], 0.14, 7, PART.tint);
  } else {
    // Low, wide fruit tree.
    b.ao = heightAO(0, 0.3, 0.55);
    b.sway = trunkSway(0.3);
    b.frustum([0, 0, 0], [0, 0.3, 0], 0.075, 0.058, 6, PART.trunk);
    b.frustum([0, 0.22, 0], [0.17, 0.36, -0.04], 0.03, 0.02, 5, PART.trunk, 0, false);
    b.frustum([0, 0.24, 0], [-0.14, 0.37, 0.09], 0.03, 0.02, 5, PART.trunk, 0, false);
    b.ao = heightAO(0.3, 0.75, 0.45);
    b.sway = crownSway(0.3, 0.75);
    b.blob([0, 0.5, 0], 0.3, [1.2, 0.72, 1.2], 0.1, 8, PART.tint, 1);
    b.blob([0.21, 0.44, -0.12], 0.19, [1, 0.85, 1], 0.14, 9, PART.tint);
    b.blob([-0.18, 0.46, 0.14], 0.19, [1, 0.85, 1], 0.14, 10, PART.tint);
  }
  return b.build();
}

function jungle(variant: number): THREE.BufferGeometry {
  const b = new Builder(301 + variant);
  const top = variant === 0 ? 0.66 : 0.88;
  b.ao = heightAO(0, 0.5, 0.55);
  b.sway = trunkSway(top);
  b.frustum([0, 0, 0], [0, top, 0], 0.066, 0.045, 6, PART.trunk);
  // Buttress roots.
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.4;
    b.frustum([Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14], [0, 0.22, 0], 0.03, 0.012, 4, PART.trunk, 0, false);
  }
  b.ao = heightAO(0.55, 1.0, 0.42);
  b.sway = crownSway(0.5, 1.0);
  if (variant === 0) {
    b.blob([0, 0.78, 0], 0.42, [1, 0.4, 1], 0.12, 11, PART.tint, 1);
    b.blob([0.1, 0.9, -0.05], 0.26, [1, 0.5, 1], 0.12, 12, PART.tint);
    b.blob([-0.2, 0.72, 0.12], 0.22, [1, 0.5, 1], 0.12, 13, PART.tint);
  } else {
    // Two canopy layers.
    b.frustum([0, 0.5, 0], [0.2, 0.62, 0.05], 0.03, 0.02, 5, PART.trunk, 0, false);
    b.blob([0.2, 0.64, 0.05], 0.24, [1, 0.42, 1], 0.12, 14, PART.tint);
    b.blob([0, 0.94, 0], 0.36, [1, 0.38, 1], 0.12, 15, PART.tint, 1);
  }
  return b.build();
}

function palm(variant: number): THREE.BufferGeometry {
  const b = new Builder(401 + variant);
  const rnd = rand(41 + variant);
  const lean = variant === 0 ? 0.22 : -0.16;
  const height = variant === 0 ? 0.92 : 1.02;
  const pt = (t: number): V3 => [lean * t * t, height * t, lean * 0.3 * t * t];
  const segs = 6;
  b.ao = heightAO(0, 0.4, 0.65);
  b.sway = (p) => 0.35 * (Math.max(0, p[1]) / height) ** 2;
  for (let k = 0; k < segs; k++) {
    const r0 = 0.06 - 0.022 * (k / segs);
    const r1 = 0.06 - 0.022 * ((k + 1) / segs);
    b.frustum(pt(k / segs), pt((k + 1) / segs), r0 * 1.12, r1 * 0.94, 6, PART.trunk);
  }
  const top = pt(1);
  b.sway = (p) => 0.35 + 1.5 * Math.hypot(p[0] - top[0], p[2] - top[2]);
  b.ao = (p) => 0.55 + 0.45 * smooth(top[1] - 0.3, top[1] + 0.05, p[1]);
  const fronds = variant === 0 ? 8 : 7;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rnd() * 0.35;
    b.frond(add(top, [0, 0.012, 0]), a, 0.44 + rnd() * 0.1, 0.085, 0.36 + rnd() * 0.12, 0.13, 4, PART.tint);
  }
  b.ao = () => 0.8;
  b.sway = () => 0.35;
  for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + 0.3;
    b.blob(add(top, [Math.cos(a) * 0.045, -0.05, Math.sin(a) * 0.045]), 0.04, [1, 1, 1], 0.05, 20 + k, PART.wood);
  }
  return b.build();
}

function cactus(variant: number): THREE.BufferGeometry {
  const b = new Builder(501 + variant);
  b.facet = 0.04;
  if (variant === 0) {
    // Saguaro.
    b.ao = heightAO(0, 0.3, 0.6);
    b.frustum([0, 0, 0], [0, 0.78, 0], 0.13, 0.12, 8, PART.tint);
    b.frustum([0, 0.78, 0], [0, 0.9, 0], 0.12, 0.05, 8, PART.tint);
    b.frustum([-0.1, 0.36, 0], [-0.28, 0.4, 0], 0.06, 0.06, 6, PART.tint);
    b.frustum([-0.28, 0.35, 0], [-0.28, 0.64, 0], 0.065, 0.055, 6, PART.tint);
    b.frustum([-0.28, 0.64, 0], [-0.28, 0.69, 0], 0.055, 0.025, 6, PART.tint);
    b.frustum([0.1, 0.48, 0], [0.25, 0.52, 0], 0.055, 0.055, 6, PART.tint);
    b.frustum([0.25, 0.47, 0], [0.25, 0.73, 0], 0.06, 0.05, 6, PART.tint);
    b.frustum([0.25, 0.73, 0], [0.25, 0.78, 0], 0.05, 0.022, 6, PART.tint);
  } else {
    // Barrel cactus with blossoms.
    b.ao = heightAO(0, 0.3, 0.55);
    b.blob([0, 0.22, 0], 0.26, [1, 0.95, 1], 0.06, 30, PART.tint, 1);
    b.ao = () => 1;
    b.blob([0.03, 0.47, 0], 0.065, [1, 0.6, 1], 0.1, 31, PART.accent);
    b.blob([-0.1, 0.43, 0.06], 0.05, [1, 0.6, 1], 0.1, 32, PART.accent);
  }
  return b.build();
}

function bush(variant: number): THREE.BufferGeometry {
  const b = new Builder(601 + variant);
  b.ao = heightAO(0, 0.38, 0.45);
  b.sway = (p) => 0.25 * smooth(0, 0.4, p[1]);
  if (variant === 0) {
    b.blob([0, 0.2, 0], 0.26, [1.15, 0.8, 1.15], 0.12, 40, PART.tint, 1);
    b.blob([0.19, 0.14, 0.08], 0.17, [1, 0.85, 1], 0.14, 41, PART.tint);
    b.blob([-0.17, 0.15, -0.07], 0.18, [1, 0.85, 1], 0.14, 42, PART.tint);
  } else {
    // Flowering bush.
    b.blob([0, 0.18, 0], 0.27, [1.25, 0.72, 1.25], 0.12, 43, PART.tint, 1);
    b.ao = () => 1;
    b.blob([0, 0.375, 0], 0.035, [1, 1, 1], 0.1, 50, PART.accent);
    for (let k = 0; k < 6; k++) {
      const a = k * 1.05 + 0.3;
      b.blob([Math.cos(a) * 0.17, 0.345, Math.sin(a) * 0.17], 0.033, [1, 1, 1], 0.1, 51 + k, PART.accent);
    }
  }
  return b.build();
}

function rock(variant: number): THREE.BufferGeometry {
  const b = new Builder(701 + variant);
  b.facet = 0.08;
  b.ao = heightAO(0, 0.3, 0.5);
  if (variant === 0) {
    b.blob([0, 0.2, 0], 0.5, [1, 0.62, 0.85], 0.2, 60, PART.tint, 1);
  } else if (variant === 1) {
    b.blob([0, 0.17, 0], 0.4, [1, 0.68, 0.9], 0.18, 61, PART.tint);
    b.blob([0.33, 0.1, 0.13], 0.22, [1, 0.75, 0.9], 0.2, 62, PART.tint);
    b.blob([-0.26, 0.08, -0.2], 0.18, [1, 0.8, 1], 0.2, 63, PART.tint);
  } else {
    b.ao = heightAO(0, 0.5, 0.5);
    b.blob([0, 0.36, 0], 0.3, [0.62, 1.45, 0.55], 0.15, 64, PART.tint);
  }
  return b.build();
}

function houseVariant(variant: number): THREE.BufferGeometry {
  switch (variant) {
    case 1:
      // Long house.
      return house(
        {
          w: 0.56,
          d: 0.27,
          h: 0.4,
          ridge: 0.75,
          door: -0.12,
          front: [[-0.38, 0.13, 0.41]],
          back: [[-0.3, 0, 0.3]],
          sideWindows: true,
          chimney: [0.4, 0.08],
          shutters: true,
        },
        811,
      );
    case 2:
      // Two-storey town house.
      return house(
        {
          w: 0.33,
          d: 0.3,
          h: 0.74,
          ridge: 1.12,
          door: 0,
          front: [
            [-0.19, 0.19],
            [-0.17, 0.17],
          ],
          back: [
            [-0.17, 0.17],
            [-0.17, 0.17],
          ],
          sideWindows: true,
          chimney: [-0.13, 0.1],
          shutters: false,
        },
        812,
      );
    default:
      // Cottage.
      return house(
        {
          w: 0.36,
          d: 0.27,
          h: 0.42,
          ridge: 0.78,
          door: -0.18,
          front: [[0.19]],
          back: [[-0.19, 0.19]],
          sideWindows: true,
          chimney: [0.17, -0.09],
          shutters: true,
        },
        810,
      );
  }
}

/** Village chapel: a nave with a gable roof and a front tower with a pointed spire. */
function tower(): THREE.BufferGeometry {
  const b = new Builder(901);
  b.facet = 0.03;
  const w = 0.24;
  const back = -0.55;
  const front = 0.1;
  const h = 0.46;
  const ridge = 0.82;
  b.ao = (p) => 0.62 + 0.38 * smooth(0, 0.2, p[1]);
  b.box(-w - 0.014, w + 0.014, FOOTING_Y, 0.07, back - 0.014, front, PART.stone);
  b.box(-w, w, 0.07, h, back, front, PART.wall);
  b.ao = () => 0.97;
  b.tri([w, h, back], [-w, h, back], [0, ridge - 0.03, back], PART.wall);
  // Nave roof: built with its ridge along x, then turned so it runs along z.
  const zc = (back + front) / 2;
  b.xf = (p) => [p[2], p[1], zc - p[0]];
  gableRoof(b, (front - back) / 2 + 0.03, w + 0.07, h - 0.045, ridge, 0.035);
  b.xf = (p) => p;
  for (const z of [-0.42, -0.2]) {
    windowAt(b, '+x', w, z, 0.17, 0.36, 0.04, false);
    windowAt(b, '-x', w, z, 0.17, 0.36, 0.04, false);
  }
  // Tower and spire.
  const tw = 0.19;
  const tz = 0.29;
  const top = 1.08;
  b.ao = (p) => 0.62 + 0.38 * smooth(0, 0.2, p[1]);
  b.box(-tw - 0.016, tw + 0.016, FOOTING_Y, 0.08, tz - tw - 0.016, tz + tw + 0.016, PART.stone);
  b.box(-tw, tw, 0.08, top, tz - tw, tz + tw, PART.wall);
  b.ao = () => 0.95;
  b.box(-tw - 0.02, tw + 0.02, top - 0.03, top + 0.01, tz - tw - 0.02, tz + tw + 0.02, PART.stone);
  b.frustum([0, top + 0.01, tz], [0, 1.76, tz], (tw + 0.04) * Math.SQRT2, 0, 4, PART.tint, Math.PI / 4);
  b.box(-0.008, 0.008, 1.74, 1.86, tz - 0.008, tz + 0.008, PART.wood);
  b.box(-0.03, 0.03, 1.8, 1.815, tz - 0.008, tz + 0.008, PART.wood);
  b.panel('+z', tz + tw, 0, 0.068, 0.08, 0.32, PART.wood, 0.008);
  b.panel('+z', tz + tw, 0, 0.09, 0.32, 0.345, PART.stone, 0.011);
  b.ao = (p) => 0.7 + 0.3 * smooth(0, 0.07, p[1]);
  b.box(-0.1, 0.1, FOOTING_Y, 0.05, tz + tw, tz + tw + 0.065, PART.stone);
  windowAt(b, '+z', tz + tw, 0, 0.78, 0.94, 0.045, false);
  windowAt(b, '+x', tw, tz, 0.78, 0.94, 0.045, false);
  windowAt(b, '-x', tw, tz, 0.78, 0.94, 0.045, false);
  return b.build();
}


// --- Pocket Cosmos models -----------------------------------------------------------------------

/** Surface of revolution through [radius, y] rings (bottom to top), radii jittered per vertex. */
function lathe(b: Builder, profile: Array<[number, number]>, sides: number, part: number, rnd: () => number, jitter: number, inward = false, phase = 0): void {
  const rings = profile.map(([r, y], k) =>
    Array.from({ length: sides }, (_, i): V3 => {
      const a = phase + (i / sides) * Math.PI * 2;
      const j = r > 1e-6 ? 1 + (rnd() * 2 - 1) * jitter : 1;
      const yj = k > 0 && k < profile.length - 1 ? y + (rnd() - 0.5) * jitter * 0.25 : y;
      return [Math.cos(a) * r * j, yj, Math.sin(a) * r * j];
    }),
  );
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const bi = rings[k][i];
      const bj = rings[k][j];
      const ti = rings[k + 1][i];
      const tj = rings[k + 1][j];
      if (inward) b.quad(bi, bj, tj, ti, part);
      else b.quad(bj, bi, ti, tj, part);
    }
  }
}

/** A crystal: hexagonal prism with a pointed tip, from base along dir. */
function shard(b: Builder, base: V3, dir: V3, len: number, r: number, part: number, sides = 6, phase = 0): void {
  const d = unit(dir);
  const mid = add(base, mul(d, len * 0.72));
  const tip = add(base, mul(d, len));
  b.frustum(base, mid, r * 0.9, r, sides, part, phase, false);
  b.frustum(mid, tip, r, 0, sides, part, phase, false);
}

function hut(): THREE.BufferGeometry {
  const b = new Builder(813);
  const rnd = rand(813);
  b.facet = 0.05;
  b.ao = heightAO(0, 0.25, 0.6);
  lathe(b, [[0.34, FOOTING_Y], [0.345, 0.17], [0.33, 0.34]], 10, PART.wall, rnd, 0.03);
  b.ao = () => 0.95;
  b.panel('+z', 0.33, 0, 0.075, 0, 0.24, PART.wood, 0.015);
  // Thatch in two layers, with a ragged eave.
  b.ao = (p) => 0.62 + 0.38 * smooth(0.3, 0.6, p[1]);
  lathe(b, [[0.5, 0.27], [0.41, 0.42], [0.25, 0.6], [0.0, 0.84]], 10, PART.tint, rnd, 0.06);
  b.ao = () => 0.5;
  lathe(b, [[0.32, 0.33], [0.5, 0.27]], 10, PART.tint, rnd, 0.0, true);
  b.ao = () => 0.9;
  b.frustum([0, 0.8, 0], [0.02, 0.95, 0.01], 0.025, 0.012, 4, PART.wood);
  return b.build();
}

function volcano(variant: number): THREE.BufferGeometry {
  const b = new Builder(1101 + variant);
  const rnd = rand(1101 + variant * 17);
  const shield = variant === 1;
  b.facet = 0.056;
  b.ao = (p) => 0.53 + 0.47 * smooth(-0.05, shield ? 0.33 : 0.64, p[1]);
  // Each course shares a ring with the next, including the lip of the
  // crater. This avoids holes between independently jittered frustums.
  const profile = shield
    ? [[0.63, -0.77], [1.035, -0.41], [1.13, -0.113], [1.04, 0.045], [0.84, 0.143], [0.75, 0.204], [0.60, 0.25],
      [0.48, 0.301], [0.32, 0.343], [0.24, 0.382], [0.166, 0.356], [0.141, 0.323]]
    : [[0.58, -0.80], [0.94, -0.421], [1.05, -0.142], [0.96, 0.04], [0.78, 0.146], [0.67, 0.227], [0.55, 0.35],
      [0.48, 0.392], [0.393, 0.516], [0.33, 0.578], [0.268, 0.672], [0.227, 0.724],
      [0.186, 0.688], [0.138, 0.599]];
  const n = 36;
  const ridges = Array.from({ length: n }, () => rnd() - 0.5);
  let prev: V3[] = [];
  for (let k = 0; k < profile.length; k++) {
    const [r, y] = profile[k];
    const inner = k >= profile.length - 2;
    const ring = ridges.map((j, i): V3 => {
      const a = (i / n) * 2 * Math.PI + Math.sin(k * 0.58) * 0.062;
      const groove = j * (inner ? 0.08 : 0.18) + Math.cos(a * 5. + y * 3.) * 0.053;
      const radius = r * (1 + groove + (rnd() - 0.5) * 0.058);
      const h = y + (k === profile.length - 1 ? 0 : ((rnd() - 0.5) * 0.046 + j * 0.039) * (shield ? 0.42 : 1));
      return [Math.cos(a) * radius, h, Math.sin(a) * radius * (shield ? 0.83 : 1)];
    });
    if (prev.length) {
      const part = k === profile.length - 1 ? PART.magma : PART.basalt;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        b.quad(prev[j], prev[i], ring[i], ring[j], part);
      }
    }
    prev = ring;
  }
  const pool: V3 = [0, profile[profile.length - 1][1], 0];
  for (let i = 0; i < n; i++) b.tri(prev[(i + 1) % n], prev[i], pool, PART.magma);
  // Loose basalt on the lower apron and a few broken spines above it.
  for (let i = 0; i < 27; i++) {
    const k = 3 + Math.floor(rnd() * (profile.length - 7));
    const [r, y] = profile[k];
    const a = rnd() * Math.PI * 2;
    const p: V3 = [r * Math.cos(a), y - 0.026, r * Math.sin(a) * (shield ? 0.83 : 1)];
    b.blob(p, 0.038 + rnd() * 0.058, [1, 0.76 + rnd(), 0.91], 0.29, 298 + i, PART.basalt);
  }
  return b.build();
}

function crystal(variant: number): THREE.BufferGeometry {
  const b = new Builder(1201 + variant);
  const rnd = rand(1201 + variant * 13);
  b.facet = 0.16;
  b.ao = (p) => 0.55 + 0.45 * smooth(0, 0.6, p[1]);
  if (variant === 0) {
    // Spire cluster.
    shard(b, [0, -0.05, 0], [0.04, 1, 0.02], 1.25, 0.13, PART.crystal);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + rnd() * 0.5;
      const lean = 0.35 + rnd() * 0.35;
      const base: V3 = [Math.cos(a) * 0.12, -0.04, Math.sin(a) * 0.12];
      shard(b, base, [Math.cos(a) * lean, 1, Math.sin(a) * lean], 0.45 + rnd() * 0.45, 0.06 + rnd() * 0.04, PART.crystal, 6, rnd());
    }
  } else if (variant === 1) {
    // Low geode cluster on a rock.
    b.ao = heightAO(0, 0.2, 0.5);
    b.blob([0, 0.06, 0], 0.32, [1.3, 0.45, 1.1], 0.2, 1211, PART.stone);
    b.ao = (p) => 0.6 + 0.4 * smooth(0, 0.4, p[1]);
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + rnd() * 0.6;
      const rr = 0.08 + rnd() * 0.22;
      const lean = 0.3 + rnd() * 0.8;
      shard(b, [Math.cos(a) * rr, 0.08, Math.sin(a) * rr * 0.85], [Math.cos(a) * lean, 1, Math.sin(a) * lean], 0.25 + rnd() * 0.3, 0.045 + rnd() * 0.03, PART.crystal, 5, rnd());
    }
  } else {
    // One great shard with two companions.
    shard(b, [0, -0.08, 0], [0.12, 1, -0.06], 1.9, 0.19, PART.crystal);
    shard(b, [0.14, -0.04, 0.08], [0.55, 1, 0.3], 0.7, 0.09, PART.crystal, 6, 0.4);
    shard(b, [-0.12, -0.04, -0.06], [-0.5, 1, -0.25], 0.55, 0.08, PART.crystal, 6, 1.1);
  }
  return b.build();
}

function ice(variant: number): THREE.BufferGeometry {
  const b = new Builder(1301 + variant);
  const rnd = rand(1301 + variant * 7);
  b.facet = 0.1;
  if (variant === 0) {
    // Seracs: leaning, broken blades of glacier ice.
    b.ao = (p) => 0.6 + 0.4 * smooth(0, 0.7, p[1]);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + rnd() * 0.8;
      const rr = k === 0 ? 0 : 0.14 + rnd() * 0.14;
      const h = k === 0 ? 1.15 : 0.45 + rnd() * 0.45;
      const base: V3 = [Math.cos(a) * rr, -0.05, Math.sin(a) * rr];
      const top: V3 = [base[0] + (rnd() - 0.5) * 0.18, h, base[2] + (rnd() - 0.5) * 0.18];
      b.frustum(base, top, 0.11 + rnd() * 0.05, 0.02 + rnd() * 0.03, 4, PART.ice, rnd() * 3);
    }
  } else {
    // Tabular iceberg: most of it hidden below the waterline (the placement sinks it).
    b.ao = (p) => 0.55 + 0.45 * smooth(0.2, 0.45, p[1]);
    lathe(b, [[0.42, 0.0], [0.52, 0.22], [0.5, 0.36], [0.44, 0.42], [0.0, 0.44]], 9, PART.ice, rnd, 0.14);
    b.frustum([0.12, 0.4, 0.05], [0.16, 0.62, 0.02], 0.12, 0.03, 4, PART.ice, 0.3);
  }
  return b.build();
}

function alien(variant: number): THREE.BufferGeometry {
  const b = new Builder(1401 + variant);
  const rnd = rand(1401 + variant * 29);
  b.facet = 0.05;
  if (variant === 0) {
    // Mushroom tree: pale stalk, broad spotted cap with a glowing underside.
    b.ao = heightAO(0, 0.5, 0.6);
    b.sway = trunkSway(0.6);
    b.frustum([0, 0, 0], [0.04, 0.33, 0], 0.085, 0.06, 7, PART.bone);
    b.frustum([0.04, 0.33, 0], [0.0, 0.6, 0.02], 0.06, 0.05, 7, PART.bone);
    b.sway = crownSway(0.5, 0.8);
    b.ao = () => 1;
    b.frustum([0, 0.6, 0.02], [0, 0.56, 0.02], 0.4, 0.07, 12, PART.glow, 0, false);
    b.ao = heightAO(0.55, 0.8, 0.7);
    b.blob([0, 0.66, 0.02], 0.42, [1, 0.38, 1], 0.07, 1411, PART.tint, 1);
    b.ao = () => 1;
    for (let k = 0; k < 5; k++) {
      const a = k * 1.3 + 0.4;
      const rr = 0.12 + (k % 2) * 0.13;
      b.blob([Math.cos(a) * rr, 0.79 - rr * 0.35, Math.sin(a) * rr + 0.02], 0.04, [1, 0.5, 1], 0.1, 1420 + k, PART.bone);
    }
  } else if (variant === 1) {
    // Glow-bulb plant: bent stems ending in luminous pods.
    b.ao = heightAO(0, 0.3, 0.55);
    b.sway = (p) => 0.1 + 0.5 * smooth(0, 0.7, p[1]);
    for (let k = 0; k < 4; k++) b.frond([0, 0.02, 0], k * 1.57 + 0.3, 0.26, 0.06, 0.12, 0.08, 3, PART.tint);
    for (let k = 0; k < 4; k++) {
      const a = k * 1.65 + rnd() * 0.6;
      const h = 0.45 + rnd() * 0.35;
      const lean = 0.08 + rnd() * 0.12;
      const mid: V3 = [Math.cos(a) * lean * 0.6, h * 0.55, Math.sin(a) * lean * 0.6];
      const top: V3 = [Math.cos(a) * lean, h, Math.sin(a) * lean];
      b.frustum([0, 0, 0], mid, 0.022, 0.016, 5, PART.tint, 0, false);
      b.frustum(mid, top, 0.016, 0.01, 5, PART.tint, 0, false);
      b.ao = () => 1;
      b.blob(add(top, [0, 0.05, 0]), 0.075 + rnd() * 0.04, [1, 1.25, 1], 0.1, 1430 + k, PART.glow, 0);
      b.ao = heightAO(0, 0.3, 0.55);
    }
  } else if (variant === 2) {
    // Coral tree: knobbly branching limbs with glowing tips.
    b.ao = heightAO(0, 0.6, 0.55);
    b.sway = trunkSway(0.5);
    b.frustum([0, 0, 0], [0, 0.4, 0], 0.08, 0.06, 6, PART.tint);
    b.sway = crownSway(0.35, 0.95);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + rnd() * 0.4;
      const p0: V3 = [0, 0.32 + rnd() * 0.1, 0];
      const p1: V3 = [Math.cos(a) * 0.2, 0.58 + rnd() * 0.1, Math.sin(a) * 0.2];
      const p2: V3 = [Math.cos(a + 0.3) * 0.3, 0.82 + rnd() * 0.15, Math.sin(a + 0.3) * 0.3];
      b.frustum(p0, p1, 0.05, 0.04, 5, PART.tint, 0, false);
      b.frustum(p1, p2, 0.04, 0.026, 5, PART.tint, 0, false);
      b.ao = () => 1;
      b.blob(p2, 0.05, [1, 1, 1], 0.15, 1440 + k, PART.glow, 0);
      b.blob(p1, 0.055, [1, 1, 1], 0.15, 1450 + k, PART.tint, 0);
      b.ao = heightAO(0, 0.6, 0.55);
    }
  } else {
    // Spiral fan: a curled fiddlehead over broad fan leaves.
    b.ao = heightAO(0, 0.4, 0.55);
    b.sway = (p) => 0.1 + 0.6 * smooth(0, 0.8, p[1]);
    for (let k = 0; k < 5; k++) b.frond([0, 0.03, 0], k * 1.26 + 0.2, 0.42, 0.11, 0.2, 0.22, 4, PART.tint);
    const pts: V3[] = [];
    for (let s = 0; s <= 10; s++) {
      const t = s / 10;
      const ang = t * 3.6;
      const rad = 0.16 * (1 - t * 0.75);
      pts.push([Math.sin(ang) * rad, 0.05 + 0.75 * Math.min(1, t * 1.4) + Math.cos(ang) * rad * 0.6 - 0.1 * t, 0]);
    }
    for (let s = 0; s < 10; s++) b.frustum(pts[s], pts[s + 1], 0.035 * (1 - s * 0.06), 0.035 * (1 - (s + 1) * 0.06), 5, s > 7 ? PART.glow : PART.bone, 0, false);
  }
  return b.build();
}

function ruin(variant: number): THREE.BufferGeometry {
  const b = new Builder(1501 + variant);
  const rnd = rand(1501 + variant * 11);
  b.facet = 0.07;
  if (variant === 0) {
    // A sun court with processional stairways on each side. Seats, stairs,
    // carved courses and the upper arcade share the same platform pitch.
    const steps = 5;
    const pitch = 0.132;
    for (let k = 0; k < steps; k++) {
      const w = 0.605 - k * 0.097;
      const y = k * pitch;
      b.ao = p => 0.45 + 0.51 * smooth(y, y + pitch, p[1]);
      b.box(-w, w, y - (k === 0 ? 0.25 : 0), y + 0.11, -w, w, PART.sandstone);
      const lip = w + 0.016;
      b.ao = () => 0.92;
      b.box(-lip, lip, y + 0.11, y + pitch, -lip, lip, PART.tint);
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        const cx = x * (w - 0.02), cz = z * (w - 0.02);
        b.box(cx - 0.036, cx + 0.036, y, y + pitch + 0.014, cz - 0.036, cz + 0.036, PART.sandstone);
      }
    }
    const top = steps * pitch;
    b.box(-0.15, 0.15, top, top + 0.03, -0.15, 0.15, PART.sandstone);
    for (let side = 0; side < 4; side++) {
      const a = side * Math.PI * 0.5;
      const c = Math.cos(a), s = Math.sin(a);
      b.xf = ([x, y, z]) => [x * c + z * s, y, z * c - x * s];
      for (let k = 0; k < steps * 3; k++) {
        const z = 0.743 - k * 0.036, y = k * (pitch / 3);
        b.ao = p => 0.58 + 0.37 * smooth(y, y + 0.036, p[1]);
        b.box(-0.084, 0.084, y - 0.12, y + 0.044, z - 0.036, z + 0.001, PART.sandstone);
      }
      for (const x of [-0.097, 0.097]) {
        b.ao = () => 0.78;
        b.frustum([x, 0.011, 0.768], [x, top + 0.01, 0.211], 0.029, 0.023, 4, PART.tint, Math.PI * 0.25);
        b.box(x - 0.031, x + 0.031, -0.081, 0.104, 0.72, 0.806, PART.sandstone);
      }
      for (let k = 0; k < 2; k++) {
        const x = k ? 0.058 : 0.134;
        b.frustum([x, top + 0.029, 0.134], [x, top + 0.189, 0.134], 0.024, 0.021, 6, PART.sandstone);
      }
      b.panel('+z', 0.075, 0, 0.046, top + 0.05, top + 0.146, PART.inlay, 0.001);
      b.xf = p => p;
    }
    b.ao = () => 0.61;
    b.box(-0.075, 0.075, top + 0.03, top + 0.186, -0.075, 0.075, PART.stone);
    b.ao = () => 0.91;
    b.box(-0.182, 0.182, top + 0.18, top + 0.213, -0.182, 0.182, PART.sandstone);
    b.box(-0.131, 0.131, top + 0.213, top + 0.241, -0.131, 0.131, PART.tint);
    shard(b, [0, top + 0.239, 0], [0, 1, 0], 0.126, 0.046, PART.inlay, 4);
    // A few fallen blocks.
    for (let k = 0; k < 4; k++) {
      const a = rnd() * 6.28;
      const r = 0.7 + rnd() * 0.15;
      const s = 0.04 + rnd() * 0.04;
      b.ao = () => 0.8;
      b.box(Math.cos(a) * r - s, Math.cos(a) * r + s, -0.02, s * 1.2, Math.sin(a) * r - s, Math.sin(a) * r + s, PART.wall);
    }
  } else if (variant === 1) {
    // Broken colonnade on a platform.
    b.ao = heightAO(0, 0.1, 0.6);
    b.box(-0.62, 0.62, -0.04, 0.07, -0.32, 0.32, PART.stone);
    b.box(-0.55, 0.55, 0.07, 0.11, -0.26, 0.26, PART.stone);
    const heights = [0.82, 0.82, 0.46, 0.82, 0.3, 0.82];
    heights.forEach((h, k) => {
      const x = -0.45 + (k % 3) * 0.45;
      const z = k < 3 ? -0.18 : 0.18;
      const hh = k <= 1 ? 0.82 : h * (0.95 + rnd() * 0.1);
      b.ao = (p) => 0.65 + 0.35 * smooth(0.1, 0.6, p[1]);
      b.frustum([x, 0.1, z], [x, 0.1 + hh, z], 0.06, 0.052, 12, PART.sandstone);
      b.frustum([x, 0.102, z], [x, 0.17, z], 0.083, 0.069, 8, PART.tint);
      for (let y = 0.251; y < hh + 0.08; y += 0.186)
        b.frustum([x, y, z], [x, y + 0.012, z], 0.062, 0.062, 10, PART.tint);
      b.ao = () => 0.95;
      if (h > 0.8) b.box(x - 0.075, x + 0.075, 0.1 + hh, 0.1 + hh + 0.04, z - 0.075, z + 0.075, PART.wall);
      else b.blob([x, 0.1 + hh, z], 0.06, [1, 0.6, 1], 0.25, 1510 + k, PART.tint);
    });
    // An architrave over two columns, and a fallen drum.
    b.ao = () => 0.9;
    b.box(-0.52, 0.05, 0.96, 1.03, -0.25, -0.11, PART.wall);
    b.ao = heightAO(0, 0.1, 0.7);
    b.frustum([0.25, 0.16, 0.36], [0.62, 0.13, 0.44], 0.055, 0.055, 8, PART.wall);
    b.blob([0.0, 0.11, 0.0], 0.12, [1.6, 0.35, 1.1], 0.2, 1520, PART.tint);
  } else {
    // Ring of standing stones with two trilithons and an altar.
    const n = 9;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const r = 0.55;
      const h = 0.5 + rnd() * 0.3;
      const w = 0.07 + rnd() * 0.03;
      const tilt = (rnd() - 0.5) * 0.08;
      b.ao = (p) => 0.6 + 0.4 * smooth(0, h, p[1]);
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      b.xf = (p) => {
        // Face the stone towards the centre.
        const ca = Math.cos(-a);
        const sa = Math.sin(-a);
        const x = p[0] + tilt * p[1];
        return [cx + x * ca - p[2] * sa, p[1], cz + x * sa + p[2] * ca];
      };
      b.box(-0.04, 0.04, -0.104, h, -w, w, PART.sandstone);
      for (let j = 0; j < 3; j++) {
        const y = 0.18 + 0.105 * j;
        b.panel('+x', 0.04, 0, 0.018 + 0.011 * j, y, y + 0.027, PART.inlay, 0.003);
      }
      if (k % 4 === 0) {
        b.box(-0.05, 0.05, h, h + 0.08, -w * 2.6, w * 0.4, PART.wall);
      }
      b.xf = (p) => p;
    }
    b.ao = heightAO(0, 0.15, 0.7);
    b.box(-0.14, 0.14, -0.02, 0.1, -0.08, 0.08, PART.stone);
    b.blob([0.25, 0.02, -0.1], 0.1, [1.4, 0.4, 1], 0.2, 1530, PART.tint);
  }
  return b.build();
}

/** Window bands on all four walls of a box, one per floor. */
function floorBands(b: Builder, w: number, d: number, y0: number, y1: number, floorH: number, inset: number): void {
  b.ao = () => 0.95;
  for (let y = y0; y + floorH * 0.55 < y1; y += floorH) {
    for (const face of ['+z', '-z', '+x', '-x'] as const) {
      const z = face[1] === 'z';
      b.panel(face, z ? d : w, 0, (z ? w : d) - inset, y + floorH * 0.17, y + floorH * 0.79, PART.facade, 0.005);
    }
  }
}

function piers(b: Builder, w: number, d: number, y0: number, y1: number): void {
  const r = 0.011;
  for (const x of [w - 0.014, -w + 0.014]) {
    for (const z of [d - 0.014, -d + 0.014]) {
      b.box(x - r * 2, x + r * 2, y0, y1, z - r * 2, z + r * 2, PART.metal);
    }
  }
}

function building(variant: number): THREE.BufferGeometry {
  const b = new Builder(1601 + variant);
  b.facet = 0.025;
  switch (variant) {
    case 0: {
      // Apartment block with a roof garden box and a water tank.
      const w = 0.3;
      const d = 0.24;
      const h = 0.92;
      b.ao = (p) => 0.62 + 0.38 * smooth(0, 0.25, p[1]);
      b.box(-w - 0.015, w + 0.015, FOOTING_Y, 0.08, -d - 0.015, d + 0.015, PART.stone);
      b.box(-w, w, 0.08, h, -d, d, PART.wall);
      floorBands(b, w, d, 0.1, h, 0.19, 0.04);
      piers(b, w, d, 0.075, h);
      // A recessed entrance and projecting sunshades.
      b.panel('+z', d, 0., 0.061, 0.025, 0.26, PART.window, 0.009);
      b.box(-0.116, 0.116, 0.263, 0.28, d, d + 0.091, PART.tint);
      for (let i = 1; i < 4; i++) {
        const y = 0.105 + i * 0.19;
        const x = i % 2 ? -0.134 : 0.134;
        b.box(x - 0.113, x + 0.113, y, y + 0.016, d, d + 0.068, PART.metal);
        b.box(x - 0.112, x + 0.112, y + 0.016, y + 0.044, d + 0.055, d + 0.07, PART.tint);
      }
      b.ao = () => 0.9;
      b.box(-w - 0.01, w + 0.01, h, h + 0.035, -d - 0.01, d + 0.01, PART.stone);
      b.box(-0.12, 0.08, h + 0.035, h + 0.13, -0.1, 0.06, PART.tint);
      b.frustum([0.17, h + 0.035, 0.1], [0.17, h + 0.14, 0.1], 0.05, 0.05, 7, PART.metal);
      b.box(-0.255, -0.17, h + 0.034, h + 0.065, -0.162, 0.154, PART.wall);
      for (let k = 0; k < 4; k++) b.blob([-0.21, h + 0.069, -0.12 + 0.08 * k], 0.038, [1, 1.12, 1], 0.06, 98 + k, PART.hedge);
      break;
    }
    case 1: {
      // Skyscraper: podium, a tower with a setback, a crown and a spire.
      const w = 0.17;
      const h1 = 1.45;
      const h2 = 2.05;
      b.ao = (p) => 0.6 + 0.4 * smooth(0, 0.3, p[1]);
      b.box(-0.3, 0.3, FOOTING_Y, 0.14, -0.26, 0.26, PART.stone);
      b.box(-w, w, 0.14, h1, -w, w, PART.wall);
      floorBands(b, w, w, 0.18, h1, 0.11, 0.025);
      piers(b, w, w, 0.14, h1);
      for (const y of [0.164, 0.705, 1.252, h1]) {
        b.box(-w - 0.021, w + 0.021, y - 0.016, y + 0.006, -w - 0.021, w + 0.021, PART.tint);
      }
      b.box(-0.065, 0.065, 0.12, 0.472, w + 0.01, w + 0.046, PART.window);
      b.box(-0.12, 0.12, 0.48, 0.5, w, w + 0.098, PART.metal);
      b.ao = () => 0.95;
      b.box(-w * 0.74, w * 0.74, h1, h2, -w * 0.74, w * 0.74, PART.wall);
      floorBands(b, w * 0.74, w * 0.74, h1 + 0.03, h2, 0.11, 0.02);
      piers(b, w * 0.74, w * 0.74, h1, h2);
      b.frustum([0, h2 + 0.05, 0], [0, h2 + 0.16, 0], 0.107, 0.048, 8, PART.metal);
      b.blob([0, h2 + 0.314, 0], 0.019, [1, 1.28, 1], 0, 117, PART.beacon);
      b.box(-w * 0.8, w * 0.8, h2, h2 + 0.05, -w * 0.8, w * 0.8, PART.tint);
      b.frustum([0, h2 + 0.05, 0], [0, h2 + 0.32, 0], 0.025, 0.006, 4, PART.metal);
      break;
    }
    case 2: {
      // Glass dome on a ring of stone, with metal ribs.
      const r = 0.58;
      b.ao = heightAO(0, 0.1, 0.65);
      b.frustum([0, FOOTING_Y, 0], [0, 0.07, 0], r + 0.05, r + 0.03, 16, PART.stone);
      const rings = 5;
      const segs = 16;
      const pt = (i: number, k: number): V3 => {
        const lat = (k / rings) * Math.PI * 0.5;
        const a = (i / segs) * Math.PI * 2;
        return [Math.cos(a) * Math.cos(lat) * r, 0.07 + Math.sin(lat) * r * 0.8, Math.sin(a) * Math.cos(lat) * r];
      };
      b.ao = () => 1;
      b.normalFn = (p) => unit([p[0], (p[1] - 0.07) / 0.64, p[2]]);
      for (let k = 0; k < rings; k++) {
        for (let i = 0; i < segs; i++) b.quad(pt(i + 1, k), pt(i, k), pt(i, k + 1), pt(i + 1, k + 1), PART.window);
      }
      b.normalFn = null;
      b.ao = () => 0.9;
      for (let i = 0; i < segs; i += 2) {
        for (let k = 0; k < rings; k++) b.frustum(pt(i, k), pt(i, k + 1), 0.012, 0.012, 3, PART.metal, 0, false);
      }
      b.box(-0.08, 0.08, 0.07, 0.22, r - 0.02, r + 0.12, PART.stone);
      break;
    }
    case 3: {
      // Spaceport: pad, gantry and a rocket ready to launch.
      b.ao = heightAO(0, 0.06, 0.75);
      b.frustum([0, FOOTING_Y, 0], [0, 0.05, 0], 0.72, 0.7, 16, PART.stone);
      b.ao = () => 1;
      b.frustum([0, 0.05, 0], [0, 0.052, 0], 0.5, 0.46, 16, PART.tint, 0, true);
      // Rocket.
      b.ao = (p) => 0.7 + 0.3 * smooth(0.05, 0.6, p[1]);
      b.frustum([0, 0.05, 0], [0, 1.05, 0], 0.085, 0.085, 10, PART.metal);
      b.frustum([0, 1.05, 0], [0, 1.38, 0], 0.085, 0, 10, PART.tint);
      b.frustum([0, 0.6, 0], [0, 0.66, 0], 0.088, 0.088, 10, PART.tint, 0, false);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        b.tri([ca * 0.08, 0.05, sa * 0.08], [ca * 0.2, 0.05, sa * 0.2], [ca * 0.08, 0.32, sa * 0.08], PART.tint, true);
      }
      // Gantry.
      b.ao = heightAO(0, 0.3, 0.6);
      for (const x of [0.22, 0.32]) {
        for (const z of [-0.053, 0.053]) b.box(x - 0.011, x + 0.011, 0.05, 1.15, z - 0.011, z + 0.011, PART.metal);
      }
      for (let k = 0; k < 6; k++) {
        const y = 0.06 + k * 0.18;
        b.box(0.2, 0.34, y, y + 0.014, -0.072, 0.072, PART.tint);
        for (const z of [-0.053, 0.053]) {
          const x = k % 2 ? 0.22 : 0.32;
          b.frustum([x, y, z], [0.54 - x, y + 0.18, z], 0.008, 0.008, 3, PART.metal, 0, false);
        }
      }
      b.blob([0.27, 1.17, 0], 0.03, [1, 1, 1], 0, 166, PART.beacon);
      for (let y = 0.25; y < 1.1; y += 0.22) b.box(0.08, 0.22, y, y + 0.03, -0.02, 0.02, PART.metal);
      b.box(-0.6, -0.34, 0.05, 0.24, -0.5, -0.26, PART.wall);
      b.box(-0.62, -0.32, 0.24, 0.27, -0.52, -0.24, PART.tint);
      break;
    }
    case 5: {
      // Courtyard apartment with three stepped terraces, a lift and a pergola.
      b.ao = heightAO(0, 0.4, 0.5);
      b.box(-0.32, 0.32, FOOTING_Y, 0.086, -0.23, 0.23, PART.stone);
      for (let k = 0; k < 3; k++) {
        const y = 0.086 + k * 0.21;
        const w = 0.31 - 0.05 * k, d = 0.23 - 0.025 * k;
        b.box(-w, w, y, y + 0.19, -d, d, PART.wall);
        floorBands(b, w, d, y, y + 0.19, 0.19, 0.022);
        b.box(-w - 0.024, w + 0.024, y + 0.19, y + 0.21, -d - 0.024, d + 0.024, PART.metal);
        b.box(-w, -w + 0.089, y + 0.21, y + 0.247, d - 0.028, d + 0.015, PART.hedge);
      }
      b.box(-0.301, -0.211, 0.08, 0.82, -0.122, 0.067, PART.tint);
      for (let x = -0.15; x < 0.18; x += 0.061)
        b.box(x, x + 0.022, 0.787, 0.803, -0.152, 0.125, PART.wood);
      for (const x of [-0.139, 0.165]) {
        for (const z of [-0.124, 0.107]) b.box(x - 0.008, x + 0.008, 0.71, 0.79, z - 0.008, z + 0.008, PART.wood);
      }
      break;
    }
    case 6: {
      // Observatory. A glass rotunda with wider viewing galleries.
      b.ao = heightAO(0, 0.43, 0.6);
      b.frustum([0, FOOTING_Y, 0], [0, 0.155, 0], 0.313, 0.23, 10, PART.stone);
      for (let i = 0; i < 11; i++) {
        const y = 0.155 + i * 0.116;
        const r = i > 7 ? 0.223 : 0.169;
        b.frustum([0, y, 0], [0, y + 0.029, 0], r + 0.014, r + 0.024, 10, PART.metal, 0, i === 8);
        b.frustum([0, y + 0.029, 0], [0, y + 0.116, 0], r, r, 10, PART.facade, 0, false);
      }
      b.frustum([0, 1.431, 0], [0, 1.497, 0], 0.253, 0.211, 10, PART.tint);
      b.frustum([0, 1.497, 0], [0, 1.584, 0], 0.111, 0.074, 10, PART.window);
      b.frustum([0, 1.58, 0], [0, 1.705, 0], 0.011, 0.009, 4, PART.metal);
      b.blob([0, 1.708, 0], 0.018, [1, 1, 1], 0, 35, PART.beacon);
      break;
    }
    case 7: {
      // Offset twin towers connected by a planted skybridge.
      b.ao = heightAO(0, 0.42, 0.58);
      b.box(-0.239, 0.239, FOOTING_Y, 0.154, -0.202, 0.202, PART.stone);
      for (const k of [-1, 1]) {
        const h = k > 0 ? 1.93 : 1.36;
        b.xf = ([x, y, z]) => [x + k * 0.119, y, z + k * 0.034];
        b.box(-0.085, 0.085, 0.154, h, -0.133, 0.133, PART.wall);
        floorBands(b, 0.085, 0.133, 0.177, h, 0.11, 0.013);
        b.box(-0.092, 0.092, h, h + 0.038, -0.14, 0.14, PART.tint);
        b.box(-0.074, 0.074, h + 0.036, h + 0.068, -0.11, 0.11, PART.hedge);
        b.box(-0.009, 0.009, 0.15, h + 0.038, 0.129, 0.149, PART.metal);
      }
      b.xf = p => p;
      b.box(-0.174, 0.173, 0.875, 0.967, -0.141, 0.14, PART.window);
      b.box(-0.184, 0.182, 0.965, 1.011, -0.149, 0.148, PART.metal);
      b.box(-0.149, 0.149, 1.012, 1.043, 0.117, 0.144, PART.hedge);
      break;
    }
    default: {
      // Factory: saw-tooth hall, two chimneys trailing smoke, a storage tank.
      b.ao = (p) => 0.62 + 0.38 * smooth(0, 0.2, p[1]);
      b.box(-0.45, 0.45, FOOTING_Y, 0.32, -0.26, 0.26, PART.wall);
      b.ao = () => 0.95;
      for (let k = 0; k < 4; k++) {
        const x0 = -0.45 + k * 0.225;
        b.quad([x0, 0.32, 0.26], [x0, 0.32, -0.26], [x0 + 0.225, 0.47, -0.26], [x0 + 0.225, 0.47, 0.26], PART.tint, true);
        b.quad([x0 + 0.225, 0.32, -0.26], [x0 + 0.225, 0.32, 0.26], [x0 + 0.225, 0.47, 0.26], [x0 + 0.225, 0.47, -0.26], PART.window, true);
      }
      floorBands(b, 0.45, 0.26, 0.06, 0.3, 0.22, 0.06);
      b.ao = heightAO(0, 0.4, 0.6);
      for (const x of [-0.3, -0.12]) {
        b.frustum([x, FOOTING_Y, -0.34], [x, 1.05, -0.34], 0.06, 0.045, 8, PART.tint);
        b.frustum([x, 0.95, -0.34], [x, 1.0, -0.34], 0.05, 0.05, 8, PART.stone, 0, false);
      }
      b.ao = heightAO(0, 0.3, 0.65);
      b.frustum([0.32, FOOTING_Y, -0.38], [0.32, 0.36, -0.38], 0.13, 0.13, 10, PART.metal);
      b.frustum([0.32, 0.36, -0.38], [0.32, 0.42, -0.38], 0.13, 0.0, 10, PART.metal);
    }
  }
  return b.build();
}

/**
 * One segment of an orbital ring (civilisation stage 5): +Z runs along the ring, +Y is the ring's
 * normal, +X points away from the planet. Length 1; instances are scaled to the segment length.
 */
export function orbitalSegmentGeometry(): THREE.BufferGeometry {
  const b = new Builder(1701);
  b.facet = 0.03;
  b.ao = () => 0.85;
  b.box(-0.1, 0.1, -0.045, 0.045, -0.505, 0.505, PART.metal);
  b.ao = (p) => 0.7 + 0.3 * smooth(0.04, 0.16, p[1]);
  b.box(-0.075, 0.075, 0.045, 0.15, -0.34, 0.34, PART.wall);
  b.box(-0.05, 0.05, -0.13, -0.045, -0.2, 0.2, PART.wall);
  floorBands(b, 0.075, 0.34, 0.05, 0.15, 0.1, 0.03);
  b.ao = () => 0.95;
  // Solar wings on both sides.
  for (const s of [1, -1]) {
    b.quad([s * 0.1, 0, -0.4], [s * 0.1, 0, 0.4], [s * 0.52, 0, 0.4], [s * 0.52, 0, -0.4], PART.tint, true);
    b.box(s > 0 ? 0.1 : -0.52, s > 0 ? 0.52 : -0.1, -0.012, 0.012, -0.02, 0.02, PART.metal);
  }
  return b.build();
}

/** A small satellite: a body, two solar wings and a dish. */
export function satelliteGeometry(): THREE.BufferGeometry {
  const b = new Builder(1711);
  b.facet = 0.04;
  b.ao = () => 0.9;
  b.box(-0.18, 0.18, -0.18, 0.18, -0.25, 0.25, PART.wall);
  b.panel('+z', 0.25, 0, 0.1, -0.08, 0.08, PART.window, 0.006);
  for (const s of [1, -1]) {
    b.box(s > 0 ? 0.18 : -0.3, s > 0 ? 0.3 : -0.18, -0.02, 0.02, -0.02, 0.02, PART.metal);
    b.quad([s * 0.3, 0, -0.22], [s * 0.3, 0, 0.22], [s * 1.0, 0, 0.22], [s * 1.0, 0, -0.22], PART.tint, true);
  }
  b.frustum([0, 0.18, 0], [0, 0.26, 0], 0.03, 0.03, 5, PART.metal);
  b.frustum([0, 0.26, 0], [0, 0.36, 0], 0.05, 0.22, 10, PART.metal, 0, false);
  return b.build();
}

/** A cumulus puff: overlapping, smooth-shaded blobs with a flatter base. Y is the planet's radial direction. */
export function cloudPuffGeometry(): THREE.BufferGeometry {
  const b = new Builder(1001);
  b.facet = 0;
  const lobes: Array<[V3, number, V3]> = [
    [[0, 0.02, 0], 0.42, [1, 0.66, 0.82]],
    [[0.42, -0.04, 0.08], 0.3, [1, 0.62, 0.86]],
    [[-0.4, -0.05, -0.06], 0.32, [1, 0.6, 0.8]],
    [[0.1, 0.14, -0.2], 0.26, [1, 0.66, 1]],
    [[-0.12, 0.12, 0.2], 0.22, [1, 0.7, 1]],
  ];
  lobes.forEach(([c, r, s], i) => {
    // Normals of the ellipsoid: soft, rounded shading on a low-poly silhouette.
    b.normalFn = (p) => unit([(p[0] - c[0]) / (s[0] * s[0]), (p[1] - c[1]) / (s[1] * s[1]), (p[2] - c[2]) / (s[2] * s[2])]);
    // Darker, flatter undersides.
    b.ao = (p) => 0.62 + 0.38 * smooth(-0.22, 0.2, p[1]);
    b.blob(c, r, s, 0.06, 11 + i, PART.cloud, 1);
  });
  b.normalFn = null;
  return b.build();
}

/** Cosmetic subtypes only. Never change variant selection in saved layouts,
 * measurement, collision or the independent worker generator. */
export function modelCount(kind: PropKind): number {
  return kind === 'building' ? 8 : PROP_VARIANTS[kind];
}

export function modelIndex(set: PropSet, index: number): number {
  const variant = Math.min(PROP_VARIANTS[set.kind] - 1, set.variants[index]);
  if (set.kind !== 'building' || variant > 1) return variant;
  const hash = Math.abs(Math.imul(Math.round(set.positions[3 * index] * 8192), 0x45d9f3b));
  if (!variant) return hash % 5 < 2 ? 5 : 0;
  return [1, 6, 7, 1, 6, 7, 1][hash % 7];
}

export function propGeometry(kind: PropKind, variant: number): THREE.BufferGeometry {
  const v = Math.max(0, Math.min(modelCount(kind) - 1, variant));
  switch (kind) {
    case 'conifer':
      return conifer(v);
    case 'broadleaf':
      return broadleaf(v);
    case 'jungle':
      return jungle(v);
    case 'palm':
      return palm(v);
    case 'cactus':
      return cactus(v);
    case 'bush':
      return bush(v);
    case 'rock':
      return rock(v);
    case 'house':
      return v === 3 ? hut() : houseVariant(v);
    case 'tower':
      return tower();
    case 'volcano':
      return volcano(v);
    case 'crystal':
      return crystal(v);
    case 'ice':
      return ice(v);
    case 'alien':
      return alien(v);
    case 'ruin':
      return ruin(v);
    case 'building':
      return building(v);
  }
}

/** Footprint ellipse of each model variant for its contact shadow: x radius, z radius, z centre, ground height. */
const SHADOW_SHAPE: Record<PropKind, ReadonlyArray<readonly [number, number, number, number]>> = {
  conifer: [
    [0.46, 0.46, 0, 0.065],
    [0.34, 0.34, 0, 0.065],
  ],
  broadleaf: [
    [0.48, 0.48, 0, 0.065],
    [0.3, 0.3, 0, 0.065],
    [0.5, 0.5, 0, 0.065],
  ],
  jungle: [
    [0.5, 0.5, 0, 0.065],
    [0.45, 0.45, 0, 0.065],
  ],
  palm: [
    [0.42, 0.42, 0, 0.065],
    [0.42, 0.42, 0, 0.065],
  ],
  cactus: [
    [0.32, 0.3, 0, 0.065],
    [0.3, 0.3, 0, 0.065],
  ],
  bush: [
    [0.42, 0.4, 0, 0.065],
    [0.4, 0.4, 0, 0.065],
  ],
  rock: [
    [0.55, 0.45, 0, 0.155],
    [0.6, 0.45, 0, 0.155],
    [0.3, 0.28, 0, 0.155],
  ],
  house: [
    [0.62, 0.5, 0, 0.045],
    [0.82, 0.5, 0, 0.045],
    [0.55, 0.52, 0, 0.045],
    [0.5, 0.5, 0, 0.045],
  ],
  tower: [[0.42, 0.72, -0.06, 0.045]],
  volcano: [
    [1.05, 1.05, 0, 0.11],
    [1.15, 1.15, 0, 0.11],
  ],
  crystal: [
    [0.32, 0.32, 0, 0.1],
    [0.45, 0.4, 0, 0.1],
    [0.3, 0.3, 0, 0.1],
  ],
  ice: [
    [0.35, 0.35, 0, 0.08],
    [0.55, 0.55, 0, 0.3],
  ],
  alien: [
    [0.45, 0.45, 0, 0.065],
    [0.3, 0.3, 0, 0.065],
    [0.4, 0.4, 0, 0.065],
    [0.42, 0.42, 0, 0.065],
  ],
  ruin: [
    [0.72, 0.72, 0, 0.05],
    [0.68, 0.4, 0, 0.05],
    [0.66, 0.66, 0, 0.05],
  ],
  building: [
    [0.42, 0.36, 0, 0.04],
    [0.36, 0.32, 0, 0.04],
    [0.66, 0.66, 0, 0.04],
    [0.78, 0.78, 0, 0.04],
    [0.55, 0.42, -0.06, 0.03],
    [0.42, 0.36, 0, 0.04],
    [0.35, 0.35, 0, 0.04],
    [0.34, 0.32, 0, 0.04],
  ],
};

/** Soft disc on the ground under a prop (aShade: 1 in the middle, 0 at the rim). */
export function shadowGeometry(kind: PropKind, variant: number): THREE.BufferGeometry {
  const shapes = SHADOW_SHAPE[kind];
  const [rx, rz, cz, y] = shapes[Math.min(shapes.length - 1, variant)];
  const segments = 12;
  const pos = [0, y, cz];
  const shade = [1];
  const idx: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pos.push(Math.cos(a) * rx, y, cz + Math.sin(a) * rz);
    shade.push(0);
    idx.push(0, 1 + ((i + 1) % segments), 1 + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(shade, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Instance transform: model +Y along the set's up, +Z along its forward, uniform scale. */
export function propMatrix(set: PropSet, i: number, out: THREE.Matrix4): THREE.Matrix4 {
  const s = set.scales[i];
  const ux = set.ups[i * 3];
  const uy = set.ups[i * 3 + 1];
  const uz = set.ups[i * 3 + 2];
  const fx = set.forwards[i * 3];
  const fy = set.forwards[i * 3 + 1];
  const fz = set.forwards[i * 3 + 2];
  // X = up × forward keeps the basis right-handed.
  const xx = uy * fz - uz * fy;
  const xy = uz * fx - ux * fz;
  const xz = ux * fy - uy * fx;
  return out.set(
    xx * s, ux * s, fx * s, set.positions[i * 3],
    xy * s, uy * s, fy * s, set.positions[i * 3 + 1],
    xz * s, uz * s, fz * s, set.positions[i * 3 + 2],
    0, 0, 0, 1,
  );
}

/** Geometry restricted to one colour part (used to export separate materials). */
export function geometryPart(g: THREE.BufferGeometry, part: number): THREE.BufferGeometry | null {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  const parts = g.getAttribute('aPart') as THREE.BufferAttribute;
  const P: number[] = [];
  const N: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    if (parts.getX(i) !== part) continue;
    for (let k = 0; k < 3; k++) {
      P.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
      N.push(nor.getX(i + k), nor.getY(i + k), nor.getZ(i + k));
    }
  }
  if (P.length === 0) return null;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  return out;
}
