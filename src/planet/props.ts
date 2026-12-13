/**
 * Adapted for Pocket Cosmos (birth times for the formation, new kinds and settlements by
 * civilisation stage; runs inside the terrain worker). See NOTICE.md.
 *
 * Surface props (trees, rocks, villages) placed on the terrain by climate and biome.
 * Pure TypeScript and deterministic per seed. Samples are random directions from the planet
 * centre, so props land in the same places on any mesh resolution (preview, full quality or
 * a GLB export); only their height follows the mesh surface.
 */
import { clamp, hexToLinear, lerp, smoothstep } from '../core/math';
import { Simplex3 } from '../core/noise';
import { Rng, mixSeed } from '../core/rng';
import { effectiveHeightScale, propScale, type PlanetParams } from './params';

export type PropKind =
  | 'conifer'
  | 'broadleaf'
  | 'jungle'
  | 'palm'
  | 'cactus'
  | 'bush'
  | 'rock'
  | 'house'
  | 'tower'
  // Pocket Cosmos
  | 'volcano'
  | 'crystal'
  | 'ice'
  | 'alien'
  | 'ruin'
  | 'building';
export const PROP_KINDS: readonly PropKind[] = [
  'conifer',
  'broadleaf',
  'jungle',
  'palm',
  'cactus',
  'bush',
  'rock',
  'house',
  'tower',
  'volcano',
  'crystal',
  'ice',
  'alien',
  'ruin',
  'building',
];
/** Number of model variants per kind (see render/propGeometry.ts). */
export const PROP_VARIANTS: Readonly<Record<PropKind, number>> = {
  conifer: 2,
  broadleaf: 3,
  jungle: 2,
  palm: 2,
  cactus: 2,
  bush: 2,
  rock: 3,
  // 0 cottage, 1 long house, 2 town house, 3 tribal round hut
  house: 4,
  tower: 1,
  // 0 stratovolcano with an ash plume, 1 low shield volcano with lava streams
  volcano: 2,
  // 0 spire cluster, 1 wide geode cluster, 2 single great shard
  crystal: 3,
  // 0 serac spires, 1 floating iceberg
  ice: 2,
  // 0 mushroom tree, 1 glow-bulb plant, 2 coral tree, 3 spiral fan
  alien: 4,
  // 0 stepped pyramid, 1 broken colonnade, 2 monolith ring
  ruin: 3,
  // 0 apartment block, 1 skyscraper, 2 glass dome, 3 spaceport, 4 factory
  building: 5,
};

export interface PropSet {
  kind: PropKind;
  count: number;
  /** Planet-local positions (xyz). */
  positions: Float32Array;
  /** Unit "up" vectors (xyz): the model's +Y. */
  ups: Float32Array;
  /** Unit "forward" vectors (xyz), perpendicular to up: the model's +Z. */
  forwards: Float32Array;
  /** Uniform scale (planet radii). */
  scales: Float32Array;
  /** Linear RGB tint (foliage, rock or roof colour). */
  colors: Float32Array;
  /** Linear RGB secondary tint (trunk or wall colour). */
  colors2: Float32Array;
  /** Model variant per instance. */
  variants: Uint8Array;
  /**
   * Pocket Cosmos: when each instance starts growing during the formation, as a fraction of the
   * growth phase (0..0.75; rocks first, then forests, then settlements from their centres out).
   */
  births: Float32Array;
}

/** A village: its square sits at `dir` (planet-local unit vector); fields reach about 1.5 × radius. */
export interface VillageSite {
  dir: [number, number, number];
  /** Radius of the built-up area (planet radii). */
  radius: number;
}

export interface PropPlacement {
  sets: PropSet[];
  villages: VillageSite[];
}

export interface SurfaceMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** height, base temperature, moisture, rockiness */
  data: Float32Array;
  indices: Uint32Array | null;
}

type RGB = [number, number, number];

const LAPSE = 0.45;

interface Sample {
  /** surface point */
  x: number;
  y: number;
  z: number;
  /** radial unit vector */
  rx: number;
  ry: number;
  rz: number;
  /** surface normal */
  nx: number;
  ny: number;
  nz: number;
  height: number;
  baseTemp: number;
  baseMoist: number;
  rock: number;
  slope: number;
  /** forest patch noise */
  forest: number;
  /** Per-sample random seed, so one changed decision doesn't reshuffle everything after it. */
  seed: number;
  // Derived from the climate parameters (see derive()).
  elev: number;
  temp: number;
  moist: number;
}

// --- Direction → triangle lookup --------------------------------------------------------------

/** Cube faces: dominant axis, sign and the two axes used for the gnomonic (u, v) projection. */
const FACES: ReadonlyArray<readonly [axis: number, sign: number, u: number, v: number]> = [
  [0, 1, 1, 2],
  [0, -1, 1, 2],
  [1, 1, 0, 2],
  [1, -1, 0, 2],
  [2, 1, 0, 1],
  [2, -1, 0, 1],
];

export interface SurfaceIndex {
  n: number;
  start: Uint32Array;
  items: Uint32Array;
}

/**
 * Finds the mesh triangle hit by a ray from the planet centre. Triangles are bucketed on a
 * cube-map grid; a triangle goes into every face whose hemisphere holds all its vertices,
 * so a lookup only has to test one cell.
 */
class TriangleLocator {
  private readonly m: SurfaceMesh;
  private readonly n: number;
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;
  // Result of the last successful locate().
  ia = 0;
  ib = 0;
  ic = 0;
  wa = 0;
  wb = 0;
  wc = 0;

  index(): SurfaceIndex {
    return { n: this.n, start: this.start, items: this.items };
  }

  constructor(m: SurfaceMesh, index?: SurfaceIndex) {
    this.m = m;
    if (index) {
      this.n = index.n;
      this.start = index.start;
      this.items = index.items;
      return;
    }
    const T = triangleCount(m);
    const n = (this.n = Math.max(2, Math.min(160, Math.round(Math.sqrt(T / 30)))));
    const cells = 6 * n * n;
    const counts = new Uint32Array(cells);
    this.visitCells(T, (cell) => counts[cell]++);
    const start = new Uint32Array(cells + 1);
    for (let c = 0; c < cells; c++) start[c + 1] = start[c] + counts[c];
    const items = new Uint32Array(start[cells]);
    const fill = start.slice(0, cells);
    this.visitCells(T, (cell, t) => {
      items[fill[cell]++] = t;
    });
    this.start = start;
    this.items = items;
  }

  private visitCells(T: number, visit: (cell: number, t: number) => void): void {
    const P = this.m.positions;
    const I = this.m.indices;
    const n = this.n;
    const toCell = (w: number) => Math.min(n - 1, Math.max(0, Math.floor((w + 1) * 0.5 * n)));
    for (let t = 0; t < T; t++) {
      const a = (I ? I[t * 3] : t * 3) * 3;
      const b = (I ? I[t * 3 + 1] : t * 3 + 1) * 3;
      const c = (I ? I[t * 3 + 2] : t * 3 + 2) * 3;
      for (let f = 0; f < 6; f++) {
        const [axis, sign, ua, va] = FACES[f];
        const ma = P[a + axis] * sign;
        const mb = P[b + axis] * sign;
        const mc = P[c + axis] * sign;
        if (ma <= 1e-6 || mb <= 1e-6 || mc <= 1e-6) continue;
        const u0 = P[a + ua] / ma, u1 = P[b + ua] / mb, u2 = P[c + ua] / mc;
        const v0 = P[a + va] / ma, v1 = P[b + va] / mb, v2 = P[c + va] / mc;
        const uMin = Math.min(u0, u1, u2), uMax = Math.max(u0, u1, u2);
        const vMin = Math.min(v0, v1, v2), vMax = Math.max(v0, v1, v2);
        if (uMin > 1 || uMax < -1 || vMin > 1 || vMax < -1) continue;
        const iu0 = toCell(uMin), iu1 = toCell(uMax);
        const iv0 = toCell(vMin), iv1 = toCell(vMax);
        for (let iv = iv0; iv <= iv1; iv++) {
          for (let iu = iu0; iu <= iu1; iu++) visit((f * n + iv) * n + iu, t);
        }
      }
    }
  }

  /**
   * Locate the triangle under direction d; fills ia/ib/ic and barycentric weights.
   * @param exhaustive when the grid cell misses (numerical corner cases), test every triangle
   */
  locate(dx: number, dy: number, dz: number, exhaustive = true): boolean {
    const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
    let f: number;
    if (ax >= ay && ax >= az) f = dx >= 0 ? 0 : 1;
    else if (ay >= az) f = dy >= 0 ? 2 : 3;
    else f = dz >= 0 ? 4 : 5;
    const [axis, sign, ua, va] = FACES[f];
    const d = [dx, dy, dz];
    const major = d[axis] * sign;
    const n = this.n;
    const iu = Math.min(n - 1, Math.max(0, Math.floor((d[ua] / major + 1) * 0.5 * n)));
    const iv = Math.min(n - 1, Math.max(0, Math.floor((d[va] / major + 1) * 0.5 * n)));
    const cell = (f * n + iv) * n + iu;
    for (let k = this.start[cell]; k < this.start[cell + 1]; k++) {
      if (this.test(this.items[k], dx, dy, dz)) return true;
    }
    if (!exhaustive) return false;
    // Numerical corner cases: fall back to testing every triangle.
    const T = triangleCount(this.m);
    for (let t = 0; t < T; t++) if (this.test(t, dx, dy, dz)) return true;
    return false;
  }

  private test(t: number, dx: number, dy: number, dz: number): boolean {
    const P = this.m.positions;
    const I = this.m.indices;
    const ia = I ? I[t * 3] : t * 3;
    const ib = I ? I[t * 3 + 1] : t * 3 + 1;
    const ic = I ? I[t * 3 + 2] : t * 3 + 2;
    const ax = P[ia * 3], ay = P[ia * 3 + 1], az = P[ia * 3 + 2];
    if (ax * dx + ay * dy + az * dz <= 0) return false;
    const bx = P[ib * 3], by = P[ib * 3 + 1], bz = P[ib * 3 + 2];
    const cx = P[ic * 3], cy = P[ic * 3 + 1], cz = P[ic * 3 + 2];
    // Triple products d·(A×B), d·(B×C), d·(C×A) are proportional to the barycentric weights.
    const sAB = dx * (ay * bz - az * by) + dy * (az * bx - ax * bz) + dz * (ax * by - ay * bx);
    const sBC = dx * (by * cz - bz * cy) + dy * (bz * cx - bx * cz) + dz * (bx * cy - by * cx);
    const sCA = dx * (cy * az - cz * ay) + dy * (cz * ax - cx * az) + dz * (cx * ay - cy * ax);
    const e = 1e-12;
    const inside = (sAB >= -e && sBC >= -e && sCA >= -e) || (sAB <= e && sBC <= e && sCA <= e);
    const sum = sAB + sBC + sCA;
    if (!inside || Math.abs(sum) < 1e-18) return false;
    this.ia = ia;
    this.ib = ib;
    this.ic = ic;
    this.wa = sBC / sum;
    this.wb = sCA / sum;
    this.wc = sAB / sum;
    return true;
  }
}

function triangleCount(m: SurfaceMesh): number {
  return m.indices ? m.indices.length / 3 : m.positions.length / 9;
}

const locators = new WeakMap<Float32Array, TriangleLocator>();

function locatorFor(m: SurfaceMesh): TriangleLocator {
  let loc = locators.get(m.positions);
  if (!loc) {
    loc = new TriangleLocator(m);
    locators.set(m.positions, loc);
  }
  return loc;
}

// Transfer the worker's existing acceleration grid with the hero mesh.
// Rebuilding both passes on the main thread stalls the first flight.
export function surfaceIndex(mesh: SurfaceMesh): SurfaceIndex {
  return locatorFor(mesh).index();
}

export function attachSurfaceIndex(mesh: SurfaceMesh, index: SurfaceIndex): void {
  const { n, start, items } = index;
  if (Number.isInteger(n) && n >= 2 && n <= 160 && start instanceof Uint32Array
    && start.length === 6 * n * n + 1 && items instanceof Uint32Array && items.length === start[start.length - 1]) {
    locators.set(mesh.positions, new TriangleLocator(mesh, index));
  }
}

/** Where a ray from the planet centre meets the terrain mesh. */
export interface SurfaceHit {
  /** Distance of the surface from the planet centre (planet radii). */
  radius: number;
  /** Terrain height in terrain units (as in MeshData.data.x; compare with the sea level). */
  height: number;
  /** Interpolated unit surface normal. */
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Sample the terrain surface under direction d (any length, planet-local) into `out`. Shares the
 * cached triangle grid with prop placement, so it is cheap enough for per-frame game queries
 * (collision, terrain following). Returns false in the rare case the grid lookup misses.
 */
export function sampleSurface(m: SurfaceMesh, dx: number, dy: number, dz: number, out: SurfaceHit): boolean {
  const loc = locatorFor(m);
  if (!loc.locate(dx, dy, dz, false)) return false;
  const { ia, ib, ic, wa, wb, wc } = loc;
  const P = m.positions;
  const N = m.normals;
  const x = P[ia * 3] * wa + P[ib * 3] * wb + P[ic * 3] * wc;
  const y = P[ia * 3 + 1] * wa + P[ib * 3 + 1] * wb + P[ic * 3 + 1] * wc;
  const z = P[ia * 3 + 2] * wa + P[ib * 3 + 2] * wb + P[ic * 3 + 2] * wc;
  const nx = N[ia * 3] * wa + N[ib * 3] * wb + N[ic * 3] * wc;
  const ny = N[ia * 3 + 1] * wa + N[ib * 3 + 1] * wb + N[ic * 3 + 1] * wc;
  const nz = N[ia * 3 + 2] * wa + N[ib * 3 + 2] * wb + N[ic * 3 + 2] * wc;
  const nl = Math.hypot(nx, ny, nz) || 1;
  out.radius = Math.hypot(x, y, z);
  out.height = m.data[ia * 4] * wa + m.data[ib * 4] * wb + m.data[ic * 4] * wc;
  out.nx = nx / nl;
  out.ny = ny / nl;
  out.nz = nz / nl;
  return true;
}

/** Surface sample under a direction (unit vector), or null if the ray missed (never on a closed mesh). */
function sampleAt(m: SurfaceMesh, loc: TriangleLocator, dx: number, dy: number, dz: number): Sample | null {
  if (!loc.locate(dx, dy, dz)) return null;
  const { ia, ib, ic, wa, wb, wc } = loc;
  const P = m.positions;
  const N = m.normals;
  const D = m.data;
  const x = P[ia * 3] * wa + P[ib * 3] * wb + P[ic * 3] * wc;
  const y = P[ia * 3 + 1] * wa + P[ib * 3 + 1] * wb + P[ic * 3 + 1] * wc;
  const z = P[ia * 3 + 2] * wa + P[ib * 3 + 2] * wb + P[ic * 3 + 2] * wc;
  let nx = N[ia * 3] * wa + N[ib * 3] * wb + N[ic * 3] * wc;
  let ny = N[ia * 3 + 1] * wa + N[ib * 3 + 1] * wb + N[ic * 3 + 1] * wc;
  let nz = N[ia * 3 + 2] * wa + N[ib * 3 + 2] * wb + N[ic * 3 + 2] * wc;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  return {
    x,
    y,
    z,
    rx: dx,
    ry: dy,
    rz: dz,
    nx,
    ny,
    nz,
    height: D[ia * 4] * wa + D[ib * 4] * wb + D[ic * 4] * wc,
    baseTemp: D[ia * 4 + 1] * wa + D[ib * 4 + 1] * wb + D[ic * 4 + 1] * wc,
    baseMoist: D[ia * 4 + 2] * wa + D[ib * 4 + 2] * wb + D[ic * 4 + 2] * wc,
    rock: D[ia * 4 + 3] * wa + D[ib * 4 + 3] * wb + D[ic * 4 + 3] * wc,
    slope: 1 - Math.max(0, nx * dx + ny * dy + nz * dz),
    forest: 0,
    seed: 0,
    elev: 0,
    temp: 0,
    moist: 0,
  };
}

/** Apply the climate sliders (cheap; lets sea level / temperature drags skip resampling). */
function derive(s: Sample, p: PlanetParams, hasOcean: boolean): Sample {
  s.elev = hasOcean ? s.height - p.seaLevel : Math.max(s.height - p.seaLevel, 0.05);
  s.temp = s.baseTemp + p.temperature - Math.max(s.elev, 0) * LAPSE;
  s.moist = clamp(s.baseMoist + p.humidity, 0, 1);
  return s;
}

/** Uniform random direction inside a spherical cap of the given angular radius. */
function capDirection(rng: Rng, c: Sample, angle: number): RGB {
  const cosT = 1 - rng.next() * (1 - Math.cos(angle));
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = rng.next() * Math.PI * 2;
  const [t1, t2] = tangentFrame(c.rx, c.ry, c.rz);
  const a = Math.cos(phi) * sinT;
  const b = Math.sin(phi) * sinT;
  return [
    c.rx * cosT + t1[0] * a + t2[0] * b,
    c.ry * cosT + t1[1] * a + t2[1] * b,
    c.rz * cosT + t1[2] * a + t2[2] * b,
  ];
}

/** Two unit tangents perpendicular to a unit vector u (and to each other). */
function tangentFrame(ux: number, uy: number, uz: number): [RGB, RGB] {
  // t1 = normalize(u × ref) with ref = +Y, or +X near the poles; t2 = u × t1
  const polar = Math.abs(uy) >= 0.9;
  let ax = polar ? 0 : -uz;
  let ay = polar ? uz : 0;
  let az = polar ? -uy : ux;
  const l = Math.hypot(ax, ay, az) || 1;
  ax /= l;
  ay /= l;
  az /= l;
  return [
    [ax, ay, az],
    [uy * az - uz * ay, uz * ax - ux * az, ux * ay - uy * ax],
  ];
}

interface PoolCache {
  key: string;
  pool: Sample[];
}
const pools = new WeakMap<Float32Array, PoolCache>();

/** Candidate surface samples (cached per mesh, seed and world size). */
function samplePool(m: SurfaceMesh, p: PlanetParams, count: number): Sample[] {
  const key = `${p.seed}|${p.size}|${count}`;
  const cached = pools.get(m.positions);
  if (cached && cached.key === key) return cached.pool;
  const loc = locatorFor(m);
  const rng = new Rng(mixSeed(p.seed, 0x7ee6));
  const forest = new Simplex3(new Rng(mixSeed(p.seed, 0xf0e5)).next);
  // Forest patches: a few big ones on tiny worlds, many small ones on large worlds.
  const ff = lerp(2.2, 6, p.size);
  const pool: Sample[] = [];
  for (let i = 0; i < count; i++) {
    const [dx, dy, dz] = rng.unitVector();
    const seed = (rng.next() * 4294967296) >>> 0;
    const s = sampleAt(m, loc, dx, dy, dz);
    if (!s) continue;
    s.forest = forest.fbm(dx * ff, dy * ff, dz * ff, 3);
    s.seed = seed;
    pool.push(s);
  }
  pools.set(m.positions, { key, pool });
  return pool;
}

/** Spatial hash for minimum-distance checks between props. */
class SpacingGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly pts: number[] = [];
  private readonly cell: number;

  constructor(cell: number) {
    this.cell = cell;
  }

  private key(ix: number, iy: number, iz: number): number {
    return ((ix + 512) * 1024 + (iy + 512)) * 1024 + (iz + 512);
  }

  isFree(x: number, y: number, z: number, minDist: number): boolean {
    const c = this.cell;
    const ix = Math.floor(x / c);
    const iy = Math.floor(y / c);
    const iz = Math.floor(z / c);
    const r = Math.ceil(minDist / c);
    const md2 = minDist * minDist;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          const list = this.cells.get(this.key(ix + dx, iy + dy, iz + dz));
          if (!list) continue;
          for (const i of list) {
            const ex = this.pts[i * 4] - x;
            const ey = this.pts[i * 4 + 1] - y;
            const ez = this.pts[i * 4 + 2] - z;
            const need = Math.max(minDist, this.pts[i * 4 + 3]);
            if (ex * ex + ey * ey + ez * ez < Math.max(md2, need * need)) return false;
          }
        }
      }
    }
    return true;
  }

  add(x: number, y: number, z: number, radius: number): void {
    const c = this.cell;
    const k = this.key(Math.floor(x / c), Math.floor(y / c), Math.floor(z / c));
    const idx = this.pts.length / 4;
    this.pts.push(x, y, z, radius);
    const list = this.cells.get(k);
    if (list) list.push(idx);
    else this.cells.set(k, [idx]);
  }
}

interface PushOptions {
  /** 0 = stand along the planet radius, 1 = along the surface normal */
  upMix: number;
  /** how far to push the model into the ground (fraction of its scale) */
  sink: number;
  scale: number;
  color: RGB;
  /** secondary colour: trunk or walls */
  color2?: RGB;
  variant?: number;
  /** rotation about up (radians); with `face`, a deviation from facing that point */
  angle: number;
  /** optional point the model's front (+Z) turns towards */
  face?: Sample;
  /** formation birth time (see PropSet.births) */
  birth?: number;
}

class SetBuilder {
  private readonly pos: number[] = [];
  private readonly up: number[] = [];
  private readonly fwd: number[] = [];
  private readonly scl: number[] = [];
  private readonly col: number[] = [];
  private readonly col2: number[] = [];
  private readonly vars: number[] = [];
  private readonly brt: number[] = [];
  readonly kind: PropKind;

  constructor(kind: PropKind) {
    this.kind = kind;
  }

  get count(): number {
    return this.scl.length;
  }

  push(s: Sample, o: PushOptions): void {
    let ux = s.rx + (s.nx - s.rx) * o.upMix;
    let uy = s.ry + (s.ny - s.ry) * o.upMix;
    let uz = s.rz + (s.nz - s.rz) * o.upMix;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    let fl = 0;
    if (o.face) {
      fx = o.face.x - s.x;
      fy = o.face.y - s.y;
      fz = o.face.z - s.z;
      const d = fx * ux + fy * uy + fz * uz;
      fx -= d * ux;
      fy -= d * uy;
      fz -= d * uz;
      fl = Math.hypot(fx, fy, fz);
    }
    if (fl < 1e-9) {
      [[fx, fy, fz]] = tangentFrame(ux, uy, uz);
      fl = 1;
    }
    fx /= fl;
    fy /= fl;
    fz /= fl;
    // Rotate about up: f' = f cos a + (up × f) sin a
    const ca = Math.cos(o.angle);
    const sa = Math.sin(o.angle);
    const cx = uy * fz - uz * fy;
    const cy = uz * fx - ux * fz;
    const cz = ux * fy - uy * fx;
    const sink = o.sink * o.scale;
    this.pos.push(s.x - ux * sink, s.y - uy * sink, s.z - uz * sink);
    this.up.push(ux, uy, uz);
    this.fwd.push(fx * ca + cx * sa, fy * ca + cy * sa, fz * ca + cz * sa);
    this.scl.push(o.scale);
    this.col.push(o.color[0], o.color[1], o.color[2]);
    const c2 = o.color2 ?? o.color;
    this.col2.push(c2[0], c2[1], c2[2]);
    this.vars.push(o.variant ?? 0);
    this.brt.push(Math.min(0.75, Math.max(0, o.birth ?? 0)));
  }

  build(): PropSet {
    return {
      kind: this.kind,
      count: this.scl.length,
      positions: new Float32Array(this.pos),
      ups: new Float32Array(this.up),
      forwards: new Float32Array(this.fwd),
      scales: new Float32Array(this.scl),
      colors: new Float32Array(this.col),
      colors2: new Float32Array(this.col2),
      variants: new Uint8Array(this.vars),
      births: new Float32Array(this.brt),
    };
  }
}

function vary(c: RGB, rng: Rng, amount: number): RGB {
  const k = 1 + (rng.next() * 2 - 1) * amount;
  const hue = (rng.next() * 2 - 1) * amount * 0.35;
  return [c[0] * k * (1 + hue), c[1] * k, c[2] * k * (1 - hue)];
}

function mix3(a: RGB, b: RGB, t: number): RGB {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Deterministic 0..1 value from a sample seed (no RNG draws, so placement is unchanged). */
function hashUnit(seed: number, salt: number): number {
  return mixSeed(seed, salt) / 4294967296;
}

function dist2(a: Sample, b: Sample): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
}

const TRUNK = {
  brown: hexToLinear('#5e4330'),
  dark: hexToLinear('#4b3527'),
  birch: hexToLinear('#ddd6c8'),
  palm: hexToLinear('#8f6e4c'),
  jungle: hexToLinear('#6b5946'),
};
/** House wall colours: creams, white, sand, pale blue-grey, pale pink, pale yellow. */
const WALLS = ['#f1e4cb', '#f7f3ea', '#ecd7b4', '#e2e7e9', '#f2dccd', '#efe3b8'].map(hexToLinear);
const CHAPEL_WALL = hexToLinear('#ece8df');
/** Modern facades: concrete, limestone, steel greys. */
const FACADES = ['#e4e6ea', '#cfd4da', '#ebe4d6', '#bcc6d0', '#f2efe8', '#d8d0c4'].map(hexToLinear);
const THATCH = hexToLinear('#b8975a');
const MUD = hexToLinear('#9c7650');
const STONE = hexToLinear('#b9ab92');
const LAVA_GLOW = hexToLinear('#ff6a1c');

/**
 * Place props on a terrain mesh.
 * @param maxInstances total budget across all prop kinds (quality dependent)
 */
export function placeProps(mesh: SurfaceMesh, p: PlanetParams, maxInstances: number): PropPlacement {
  const builders = new Map<PropKind, SetBuilder>(PROP_KINDS.map((k) => [k, new SetBuilder(k)]));
  const villages: Sample[] = [];
  const result = (radius = 0): PropPlacement => ({
    sets: PROP_KINDS.map((k) => builders.get(k)!.build()),
    villages: villages.map((v) => ({ dir: [v.rx, v.ry, v.rz], radius })),
  });
  const extras = p.volcanoes + p.crystals + p.iceSpires + p.ruins + p.city;
  if (p.trees + p.rocks + p.houses + extras <= 0.001 || mesh.positions.length === 0) return result();

  const hasOcean = p.liquid !== 'none';
  const scale = propScale(p.size);
  // Enough candidates to fill dense forests at this prop size.
  const poolSize = Math.min(42000, Math.max(3000, Math.round((4 * Math.PI * 1.3) / (scale * scale))));
  const pool = samplePool(mesh, p, poolSize);
  for (const s of pool) derive(s, p, hasOcean);

  const glow = hexToLinear(p.cGlow);
  const colors = {
    taiga: hexToLinear(p.cTaiga),
    forest: hexToLinear(p.cForest),
    grass: hexToLinear(p.cGrass),
    jungle: hexToLinear(p.cJungle),
    savanna: hexToLinear(p.cSavanna),
    rock: hexToLinear(p.cRock),
    snow: hexToLinear(p.cSnow),
    roof: hexToLinear(p.cRoof),
  };

  const grid = new SpacingGrid(scale * 0.6);
  let budget = maxInstances;
  const isLand = (s: Sample, margin: number) => !hasOcean || s.elev > margin;

  // --- Villages: houses packed around a chapel, filled from the centre outwards -------------
  // Pocket Cosmos: the civilisation stage turns villages into huts, towns or cities.
  const civ = Math.round(p.civ);
  const cityR = civ >= 4 ? 1.55 : civ === 3 ? 1.25 : civ === 1 ? 0.75 : 1;
  const villageR = scale * (2.6 + 2.4 * p.houses) * cityR;
  const buildings = builders.get('building')!;
  if (p.houses > 0.001) {
    const wanted = Math.max(1, Math.round(p.houses * lerp(5, 14, p.size) * (civ >= 4 ? 1.25 : 1)));
    for (const s of pool) {
      if (villages.length >= wanted) break;
      if (!isLand(s, 0.03) || s.slope > 0.1 || s.rock > 0.35 || s.elev > 0.45) continue;
      if (villages.some((v) => dist2(v, s) < (villageR * 3.2) ** 2)) continue;
      villages.push(s);
    }
    const loc = locatorFor(mesh);
    const houses = builders.get('house')!;
    const towers = builders.get('tower')!;
    villages.forEach((v, vi) => {
      const vr = new Rng(mixSeed(v.seed, 0x7111));
      const base = 5 + Math.round((6 + vr.next() * 10) * p.houses);
      const target = civ >= 3 ? Math.round(base * (civ >= 4 ? 2.1 : 1.6)) : civ === 1 ? Math.max(4, Math.round(base * 0.7)) : base;
      if (target >= 8 && budget > 0 && civ !== 1 && civ < 4) {
        const ts = scale * 1.05;
        grid.add(v.x, v.y, v.z, ts * 0.8);
        towers.push(v, {
          upMix: 0.15,
          sink: 0.04,
          scale: ts,
          color: vary(colors.roof, vr, 0.08),
          color2: CHAPEL_WALL,
          angle: vr.next() * Math.PI * 2,
          birth: 0.42 + 0.04 * hashUnit(v.seed, 0xb1),
        });
        budget--;
      }
      // Candidates nearest the centre first; the jitter keeps the edge of town ragged.
      const cands: Array<{ s: Sample; d: number }> = [];
      for (let i = 0; i < 40 + target * 14; i++) {
        const [dx, dy, dz] = capDirection(vr, v, villageR);
        const jitter = 0.7 + 0.6 * vr.next();
        const seed = (vr.next() * 4294967296) >>> 0;
        const s = sampleAt(mesh, loc, dx, dy, dz);
        if (!s) continue;
        s.seed = seed;
        cands.push({ s: derive(s, p, hasOcean), d: Math.sqrt(dist2(s, v)) * jitter });
      }
      cands.sort((a, b) => a.d - b.d);
      let placed = 0;
      for (const { s, d } of cands) {
        if (placed >= target || budget <= 0) break;
        if (!isLand(s, 0.025) || s.slope > 0.16 || s.rock > 0.5) continue;
        const r = new Rng(s.seed);
        // Town houses near the square, long houses and cottages further out.
        const pick = r.next();
        const birth = 0.45 + 0.26 * Math.min(1, d / villageR) + 0.03 * hashUnit(s.seed, 0xb2);
        if (civ >= 3 && d < villageR * (civ >= 4 ? 0.62 : 0.4)) {
          // Town and city cores: apartment blocks, and skyscrapers at the heart of cities.
          const tall = civ >= 4 && d < villageR * (0.32 + 0.12 * pick);
          const bs = scale * (tall ? 0.85 + r.next() * 0.35 : 0.8 + r.next() * 0.25);
          const room = bs * (tall ? 0.62 : 0.8);
          if (!grid.isFree(s.x, s.y, s.z, room)) continue;
          grid.add(s.x, s.y, s.z, room);
          buildings.push(s, {
            upMix: 0.1,
            sink: 0.04,
            scale: bs,
            color: vary(tall ? mix3(colors.roof, [0.08, 0.16, 0.24], 0.65) : colors.roof, r, 0.1),
            color2: vary(FACADES[Math.floor(r.next() * FACADES.length)], r, 0.03),
            variant: tall ? 1 : 0,
            angle: (r.next() - 0.5) * 0.5,
            face: v,
            birth,
          });
          placed++;
          budget--;
          continue;
        }
        if (civ === 1) {
          // Tribal round huts with thatched roofs.
          const hs = scale * (0.7 + r.next() * 0.25);
          if (!grid.isFree(s.x, s.y, s.z, hs * 0.75)) continue;
          grid.add(s.x, s.y, s.z, hs * 0.75);
          houses.push(s, {
            upMix: 0.25,
            sink: 0.04,
            scale: hs,
            color: vary(THATCH, r, 0.1),
            color2: vary(MUD, r, 0.08),
            variant: 3,
            angle: r.next() * Math.PI * 2,
            birth,
          });
          placed++;
          budget--;
          continue;
        }
        const variant = d < villageR * 0.45 && pick < (civ >= 3 ? 0.75 : 0.45) ? 2 : pick < 0.3 ? 1 : 0;
        const hs = scale * (0.8 + r.next() * 0.3);
        const room = hs * (variant === 1 ? 1.12 : 0.9);
        if (!grid.isFree(s.x, s.y, s.z, room)) continue;
        grid.add(s.x, s.y, s.z, room);
        // Front doors face the village square.
        houses.push(s, {
          upMix: 0.25,
          sink: 0.04,
          scale: hs,
          color: vary(colors.roof, r, 0.12),
          color2: vary(WALLS[Math.floor(r.next() * WALLS.length)], r, 0.04),
          variant,
          angle: (r.next() - 0.5) * 0.8,
          face: v,
          birth,
        });
        placed++;
        budget--;
      }
      // Landmarks of the stage at the edge of town: a factory (industrial), domes and, in the
      // largest city, a spaceport (orbital).
      if (civ >= 3 && budget > 0) {
        const er = new Rng(mixSeed(v.seed, 0x7112));
        const extras: Array<{ variant: number; size: number; at: number }> = [];
        if (civ === 3) extras.push({ variant: 4, size: 1.15, at: 0.75 });
        if (civ >= 5) {
          extras.push({ variant: 2, size: 1.25, at: 0.7 }, { variant: 2, size: 0.95, at: 0.85 });
          if (vi === 0) extras.push({ variant: 3, size: 1.5, at: 1.05 });
        }
        for (const ex of extras) {
          for (let tries = 0; tries < 24; tries++) {
            const [dx, dy, dz] = capDirection(er, v, villageR * ex.at);
            const s = sampleAt(mesh, loc, dx, dy, dz);
            if (!s) continue;
            derive(s, p, hasOcean);
            if (!isLand(s, 0.03) || s.slope > 0.12) continue;
            const bs = scale * ex.size;
            if (!grid.isFree(s.x, s.y, s.z, bs * 0.9)) continue;
            grid.add(s.x, s.y, s.z, bs * 0.9);
            buildings.push(s, {
              upMix: 0.1,
              sink: 0.03,
              scale: bs,
              color: vary(ex.variant === 3 ? hexToLinear('#d8dde4') : colors.roof, er, 0.06),
              color2: vary(FACADES[er.int(0, FACADES.length - 1)], er, 0.03),
              variant: ex.variant,
              angle: er.next() * Math.PI * 2,
              birth: 0.62 + 0.1 * er.next(),
            });
            budget--;
            break;
          }
        }
      }
    });
  }
  const nearVillage = (s: Sample, k: number) => villages.some((v) => dist2(v, s) < (villageR * k) ** 2);

  // --- Trees ---------------------------------------------------------------------------------
  if (p.trees > 0.001) {
    for (const s of pool) {
      if (budget <= 0) break;
      if (!isLand(s, 0.012)) continue;
      // The village itself is clear; its fields keep only the odd tree.
      if (nearVillage(s, 0.85)) continue;
      const rng = new Rng(s.seed);
      if (nearVillage(s, 1.55) && rng.next() > 0.1) continue;
      const snowy = s.temp < p.snowLine + 0.02;
      const f = s.forest;
      let kind: PropKind;
      let prob: number;
      let variant = 0;
      // Palms line warm coasts, beaches included.
      const warmCoast = hasOcean && s.elev < 0.075 && s.temp > 0.72 && s.moist > 0.18 && !snowy;
      if (warmCoast && rng.next() < 0.75) {
        kind = 'palm';
        prob = p.trees * 0.65 * (1 - smoothstep(0.2, 0.32, s.slope));
        variant = rng.next() < 0.5 ? 0 : 1;
      } else {
        if (s.elev < 0.035 && hasOcean) continue;
        const wet = smoothstep(0.1, 0.6, s.moist);
        prob = smoothstep(0.02, 0.3, f + (s.moist - 0.45) * 0.7) * (0.2 + 0.8 * wet) * p.trees * 1.25;
        prob *= 1 - smoothstep(0.2, 0.36, s.slope);
        prob *= 1 - smoothstep(0.45, 0.85, s.rock);
        if (snowy) prob *= 0.45;
        const pick = rng.next();
        if (s.temp < 0.4 || (s.temp < 0.5 && f > 0.25)) {
          kind = 'conifer';
          variant = s.temp > 0.32 ? (pick < 0.6 ? 1 : 0) : pick < 0.2 ? 1 : 0;
        } else if (s.temp > 0.74 && s.moist > 0.5) {
          kind = 'jungle';
          variant = pick < 0.6 ? 0 : 1;
        } else if (s.temp > 0.68 && s.moist < 0.24) {
          kind = 'cactus';
          prob = p.trees * 0.18 * (1 - smoothstep(0.24, 0.32, s.slope));
          variant = pick < 0.7 ? 0 : 1;
        } else {
          kind = 'broadleaf';
          const birch = s.temp < 0.52 ? 0.4 : 0.18;
          variant = pick < birch ? 1 : pick < 0.86 ? 0 : 2;
        }
      }
      if (rng.next() > prob) continue;
      // Pocket Cosmos: alien flora takes over part of the vegetation.
      if (p.alienFlora > 0.001 && kind !== 'cactus' && hashUnit(s.seed, 0xa1) < p.alienFlora) {
        const h = hashUnit(s.seed, 0xa2);
        kind = 'alien';
        variant = s.elev < 0.09 && hasOcean && h < 0.6 ? 1 : s.moist > 0.55 ? (h < 0.55 ? 0 : 2) : h < 0.35 ? 1 : 3;
      }

      const sizeJitter = 0.75 + rng.next() * 0.5;
      const kindScale = kind === 'jungle' ? 1.15 : kind === 'cactus' ? 0.75 : kind === 'palm' ? 1.05 : kind === 'alien' ? 1.15 : 1;
      const ts = scale * sizeJitter * kindScale;
      const spacing = ts * (kind === 'cactus' ? 0.9 : kind === 'palm' ? 0.4 : 0.42);
      if (!grid.isFree(s.x, s.y, s.z, spacing)) continue;
      grid.add(s.x, s.y, s.z, spacing);

      let color: RGB;
      let trunk = TRUNK.brown;
      if (kind === 'conifer') {
        color = vary(colors.taiga, rng, 0.14);
        trunk = TRUNK.dark;
      } else if (kind === 'jungle') {
        color = vary(colors.jungle, rng, 0.14);
        trunk = TRUNK.jungle;
      } else if (kind === 'palm') {
        color = vary(mix3(colors.jungle, colors.grass, 0.45), rng, 0.12);
        trunk = TRUNK.palm;
      } else if (kind === 'cactus') {
        color = vary(mix3(colors.grass, colors.savanna, 0.35), rng, 0.1);
      } else if (kind === 'alien') {
        const pick2 = hashUnit(s.seed, 0xa3);
        color = vary(pick2 < 0.5 ? mix3(colors.jungle, colors.grass, 0.35) : mix3(colors.forest, colors.savanna, 0.3), rng, 0.18);
        trunk = mix3(colors.savanna, [0.85, 0.82, 0.78], 0.5);
      } else {
        color = vary(mix3(colors.forest, colors.grass, rng.next() * 0.25), rng, 0.16);
        if (variant === 1) {
          // Birches: lighter, yellower leaves on pale trunks.
          color = mix3(color, colors.grass, 0.35);
          trunk = TRUNK.birch;
        }
      }
      if (snowy) color = mix3(color, colors.snow, 0.5);
      builders.get(kind)!.push(s, {
        upMix: kind === 'cactus' ? 0.15 : 0.3,
        sink: 0.06,
        scale: ts,
        color,
        color2: kind === 'alien' && (variant === 1 || variant === 0) ? glow : vary(trunk, rng, 0.08),
        variant,
        angle: rng.next() * Math.PI * 2,
        // Forests spread out from the wettest ground.
        birth: kind === 'palm'
          ? 0.12 + 0.2 * hashUnit(s.seed, 0xb3)
          : 0.06 + 0.34 * (1 - smoothstep(0.15, 0.85, s.moist)) + 0.14 * hashUnit(s.seed, 0xb3),
      });
      budget--;
    }
  }

  // --- Rocks ---------------------------------------------------------------------------------
  if (p.rocks > 0.001) {
    const rocks = builders.get('rock')!;
    for (let i = pool.length - 1; i >= 0 && budget > 0; i--) {
      const s = pool[i];
      if (!isLand(s, -0.005) || nearVillage(s, 1.4)) continue;
      const rockRng = new Rng(mixSeed(s.seed, 0x50c4));
      const desert = (1 - smoothstep(0.1, 0.25, s.moist)) * smoothstep(0.55, 0.75, s.temp);
      const prob =
        p.rocks * (0.04 + 0.5 * smoothstep(0.3, 0.85, s.rock) + 0.4 * smoothstep(0.12, 0.3, s.slope) + 0.3 * desert);
      if (rockRng.next() > prob * 0.6) continue;
      const pick = rockRng.next();
      const variant = pick < 0.5 ? 0 : pick < 0.82 ? 1 : 2;
      const rs = scale * (0.35 + rockRng.next() * 0.55);
      if (!grid.isFree(s.x, s.y, s.z, rs * 0.7)) continue;
      grid.add(s.x, s.y, s.z, rs * 0.7);
      rocks.push(s, {
        upMix: 0.7,
        sink: 0.15,
        scale: rs,
        color: vary(colors.rock, rockRng, 0.18),
        variant,
        angle: rockRng.next() * Math.PI * 2,
        birth: 0.18 * hashUnit(s.seed, 0xb4),
      });
      budget--;
    }
  }

  // --- Bushes: forest edges and meadows --------------------------------------------------------
  if (p.trees > 0.001) {
    const bushes = builders.get('bush')!;
    for (const s of pool) {
      if (budget <= 0) break;
      if (!isLand(s, 0.04) || nearVillage(s, 0.75)) continue;
      // Not in tundra or deserts.
      if (s.temp < 0.25 || (s.temp > 0.68 && s.moist < 0.24)) continue;
      const r = new Rng(mixSeed(s.seed, 0xb005));
      const near = s.forest + (s.moist - 0.45) * 0.7;
      const wet = smoothstep(0.08, 0.5, s.moist);
      let prob = p.trees * 0.4 * smoothstep(-0.3, 0.05, near) * wet;
      if (nearVillage(s, 1.55)) prob = p.trees * 0.12 * wet;
      prob *= (1 - smoothstep(0.18, 0.32, s.slope)) * (1 - smoothstep(0.4, 0.8, s.rock));
      if (r.next() > prob) continue;
      const bs = scale * (0.38 + r.next() * 0.25);
      if (!grid.isFree(s.x, s.y, s.z, bs * 0.45)) continue;
      grid.add(s.x, s.y, s.z, bs * 0.45);
      const snowy = s.temp < p.snowLine + 0.02;
      let color = vary(mix3(colors.forest, colors.grass, 0.3 + r.next() * 0.3), r, 0.15);
      if (snowy) color = mix3(color, colors.snow, 0.5);
      bushes.push(s, {
        upMix: 0.5,
        sink: 0.06,
        scale: bs,
        color,
        variant: r.next() < 0.25 ? 1 : 0,
        angle: r.next() * Math.PI * 2,
        birth: 0.15 + 0.3 * (1 - smoothstep(0.15, 0.85, s.moist)) + 0.2 * hashUnit(s.seed, 0xb5),
      });
      budget--;
    }
  }

  // --- Pocket Cosmos passes (after the upstream ones, with their own budget) -----------------
  let extraBudget = Math.round(maxInstances * 0.6);
  // The pool is in random order already; each pass starts at its own offset.
  const salted = (salt: number): Sample[] => {
    const k = pool.length ? mixSeed(p.seed, salt) % pool.length : 0;
    return pool.slice(k).concat(pool.slice(0, k));
  };

  // Volcanoes: on the highest, rockiest ground (islands in a lava sea on lava worlds).
  if (p.volcanoes > 0.001) {
    const volc = builders.get('volcano')!;
    const want = Math.max(1, Math.round(p.volcanoes * lerp(4, 11, p.size)));
    const vs = Math.max(scale * 4.2, 0.075);
    const sites: Sample[] = [];
    const cands = pool
      .filter((s) => isLand(s, 0.02) && s.slope < 0.24 && !nearVillage(s, 1.8))
      .map((s) => ({ s, score: s.elev * 1.2 + s.rock * 0.8 + hashUnit(s.seed, 0x701) * 0.5 }))
      .sort((a, b) => b.score - a.score);
    for (const { s } of cands) {
      if (sites.length >= want || extraBudget <= 0) break;
      const sz = vs * (0.7 + 0.6 * hashUnit(s.seed, 0x702));
      if (sites.some((o) => dist2(o, s) < (sz * 3.2) ** 2)) continue;
      if (!grid.isFree(s.x, s.y, s.z, sz * 0.7)) continue;
      grid.add(s.x, s.y, s.z, sz * 0.7);
      sites.push(s);
      volc.push(s, {
        upMix: 0.15,
        sink: 0.1,
        scale: sz,
        color: vary(mix3(colors.rock, [0.06, 0.05, 0.05], 0.45), new Rng(s.seed), 0.12),
        color2: LAVA_GLOW,
        variant: hashUnit(s.seed, 0x703) < 0.72 ? 0 : 1,
        angle: hashUnit(s.seed, 0x704) * Math.PI * 2,
        birth: 0.04 * hashUnit(s.seed, 0x705),
      });
      extraBudget--;
    }
  }

  // Crystal clusters: thickest on rocky ground, in seams that follow the forest-patch noise.
  if (p.crystals > 0.001) {
    const cry = builders.get('crystal')!;
    const base = hexToLinear(p.cCrystal);
    for (const s of salted(0xc0)) {
      if (extraBudget <= 0) break;
      if (!isLand(s, 0.012) || nearVillage(s, 1.2)) continue;
      const h = hashUnit(s.seed, 0xc1);
      const seam = smoothstep(0.05, 0.45, s.forest);
      const prob = p.crystals * (0.025 + 0.35 * smoothstep(0.25, 0.75, s.rock) + 0.25 * seam + 0.12 * smoothstep(0.1, 0.3, s.slope));
      if (h > prob * 0.55) continue;
      const big = hashUnit(s.seed, 0xc2);
      const cs = scale * (0.75 + 1.7 * big * big * big);
      if (!grid.isFree(s.x, s.y, s.z, cs * 0.5)) continue;
      grid.add(s.x, s.y, s.z, cs * 0.5);
      const hueShift = (hashUnit(s.seed, 0xc3) - 0.5) * 0.5;
      cry.push(s, {
        upMix: 0.35,
        sink: 0.1,
        scale: cs,
        color: [base[0] * (1 + hueShift), base[1], base[2] * (1 - hueShift)],
        color2: glow,
        variant: big > 0.82 ? 2 : big > 0.45 ? 0 : 1,
        angle: hashUnit(s.seed, 0xc4) * Math.PI * 2,
        birth: 0.02 + 0.32 * hashUnit(s.seed, 0xc5),
      });
      extraBudget--;
    }
  }

  // Ice: serac spires on cold land and frozen seas, icebergs drifting in cold open water.
  if (p.iceSpires > 0.001) {
    const ice = builders.get('ice')!;
    const oceanR = 1 + p.seaLevel * effectiveHeightScale(p);
    const iceTint = mix3(hexToLinear(p.cSnow), [0.62, 0.85, 1.0], 0.35);
    for (const s of salted(0x1ce)) {
      if (extraBudget <= 0) break;
      const h = hashUnit(s.seed, 0x1cf);
      let variant = 0;
      let at: Sample = s;
      if (isLand(s, 0.01)) {
        if (s.temp > p.snowLine + 0.02 || nearVillage(s, 1.2)) continue;
        if (h > p.iceSpires * (0.05 + 0.3 * smoothstep(0.08, 0.3, s.slope) + 0.1 * smoothstep(0.3, 0.8, s.rock))) continue;
      } else {
        const seaTemp = s.baseTemp + p.temperature;
        if (seaTemp < p.snowLine - 0.035) {
          if (h > p.iceSpires * 0.05) continue;
        } else if (seaTemp < p.snowLine + 0.1) {
          if (h > p.iceSpires * 0.045) continue;
          variant = 1;
        } else continue;
        // On the sea surface, standing straight up.
        at = { ...s, x: s.rx * oceanR, y: s.ry * oceanR, z: s.rz * oceanR, nx: s.rx, ny: s.ry, nz: s.rz };
      }
      const is = scale * (variant === 1 ? 0.8 + 0.9 * hashUnit(s.seed, 0x1d0) : 0.7 + 1.1 * hashUnit(s.seed, 0x1d0) ** 2);
      if (!grid.isFree(at.x, at.y, at.z, is * 0.55)) continue;
      grid.add(at.x, at.y, at.z, is * 0.55);
      ice.push(at, {
        upMix: variant === 1 ? 0 : 0.3,
        sink: variant === 1 ? 0.3 : 0.08,
        scale: is,
        color: vary(iceTint, new Rng(s.seed), 0.05),
        variant,
        angle: hashUnit(s.seed, 0x1d1) * Math.PI * 2,
        birth: 0.3 * hashUnit(s.seed, 0x1d2),
      });
      extraBudget--;
    }
  }

  // Ruins of an older civilisation: pyramids in deserts, colonnades in temperate lands,
  // monolith rings elsewhere, each with a little rubble.
  if (p.ruins > 0.001) {
    const ruin = builders.get('ruin')!;
    const rubble = builders.get('rock')!;
    const want = 1 + Math.round(p.ruins * 3);
    const sites: Sample[] = [];
    for (const s of salted(0x2e1)) {
      if (sites.length >= want || extraBudget <= 0) break;
      if (!isLand(s, 0.05) || s.slope > 0.08 || s.rock > 0.4 || nearVillage(s, 2.5)) continue;
      const desert = s.temp > 0.58 && s.moist < 0.32;
      const variant = desert ? 0 : s.temp > 0.38 && s.moist >= 0.32 ? 1 : 2;
      const rs = Math.max(scale * (variant === 0 ? 2.6 : variant === 1 ? 2.0 : 2.2), 0.045) * (0.85 + 0.3 * hashUnit(s.seed, 0x2e2));
      if (sites.some((o) => dist2(o, s) < (rs * 6) ** 2)) continue;
      if (!grid.isFree(s.x, s.y, s.z, rs * 0.75)) continue;
      grid.add(s.x, s.y, s.z, rs * 0.75);
      sites.push(s);
      const rr = new Rng(mixSeed(s.seed, 0x2e3));
      ruin.push(s, {
        upMix: 0.1,
        sink: 0.05,
        scale: rs,
        color: vary(mix3(STONE, colors.grass, variant === 0 ? 0.05 : 0.35), rr, 0.06),
        color2: vary(STONE, rr, 0.05),
        variant,
        angle: rr.next() * Math.PI * 2,
        birth: 0.5 + 0.08 * rr.next(),
      });
      extraBudget--;
      for (let k = 0; k < 5; k++) {
        const [dx, dy, dz] = capDirection(rr, s, rs * 1.3);
        const q = sampleAt(mesh, locatorFor(mesh), dx, dy, dz);
        if (!q || !isLand(derive(q, p, hasOcean), 0.01)) continue;
        const qs = rs * (0.12 + 0.12 * rr.next());
        if (!grid.isFree(q.x, q.y, q.z, qs * 0.6)) continue;
        grid.add(q.x, q.y, q.z, qs * 0.6);
        rubble.push(q, { upMix: 0.6, sink: 0.2, scale: qs, color: vary(STONE, rr, 0.1), variant: rr.int(0, 2), angle: rr.next() * 6.283, birth: 0.52 + 0.1 * rr.next() });
        extraBudget--;
      }
    }
  }

  // Ecumenopolis: towers and blocks across every continent, densest in the district cores.
  if (p.city > 0.001) {
    for (const s of salted(0xc17)) {
      if (extraBudget <= 0) break;
      if (!isLand(s, 0.012) || s.slope > 0.22) continue;
      const h = hashUnit(s.seed, 0xc18);
      const core = smoothstep(-0.2, 0.55, s.forest);
      if (h > p.city * (0.05 + 0.55 * core)) continue;
      const h2 = hashUnit(s.seed, 0xc19);
      const tall = core > 0.45 && h2 < 0.55 + 0.3 * core;
      const variant = tall ? 1 : h2 > 0.97 ? 2 : 0;
      const bs = scale * (tall ? 0.8 + 0.5 * hashUnit(s.seed, 0xc1a) : 0.75 + 0.3 * hashUnit(s.seed, 0xc1a));
      const room = bs * (tall ? 0.55 : 0.75);
      if (!grid.isFree(s.x, s.y, s.z, room)) continue;
      grid.add(s.x, s.y, s.z, room);
      const rr = new Rng(s.seed);
      buildings.push(s, {
        upMix: 0.08,
        sink: 0.05,
        scale: bs,
        color: vary(tall ? mix3(colors.roof, [0.1, 0.2, 0.3], 0.6) : colors.roof, rr, 0.1),
        color2: vary(FACADES[rr.int(0, FACADES.length - 1)], rr, 0.03),
        variant,
        angle: rr.next() * Math.PI * 2,
        birth: 0.3 + 0.42 * (1 - core) + 0.03 * h2,
      });
      extraBudget--;
    }
  }

  return result(villageR);
}

/** Puffy cumulus clouds for the "puffs" cloud style: positions on the cloud shell. */
export function placePuffs(p: PlanetParams, cloudRadius: number): PropSet {
  const builder = new SetBuilder('rock');
  if (p.cloudCoverage <= 0.001) return builder.build();
  const rng = new Rng(mixSeed(p.seed, 0x9f0f));
  const noise = new Simplex3(new Rng(mixSeed(p.seed, 0x9f10)).next);
  const scale = propScale(p.size) * 2.5 * (0.7 + 0.3 * Math.min(2, p.cloudScale / 1.6));
  const target = Math.min(260, Math.round((p.cloudCoverage * 4 * Math.PI) / (scale * scale * 6)));
  const grid = new SpacingGrid(scale);
  const white: RGB = [1, 1, 1];
  for (let tries = 0; tries < target * 40 && builder.count < target; tries++) {
    const [x, y, z] = rng.unitVector();
    // Weather systems: clusters, with fewer clouds near the poles.
    const n = noise.fbm(x * 1.8, y * 1.8, z * 1.8, 2);
    if (n < 0.08 - (p.cloudCoverage - 0.5) * 0.7 + Math.abs(y) * 0.25) continue;
    const s = scale * (0.65 + rng.next() * 0.7);
    const px = x * cloudRadius;
    const py = y * cloudRadius;
    const pz = z * cloudRadius;
    if (!grid.isFree(px, py, pz, s * 0.9)) continue;
    grid.add(px, py, pz, s * 0.9);
    const sample: Sample = {
      x: px,
      y: py,
      z: pz,
      rx: x,
      ry: y,
      rz: z,
      nx: x,
      ny: y,
      nz: z,
      height: 0,
      baseTemp: 0,
      baseMoist: 0,
      rock: 0,
      slope: 0,
      forest: 0,
      seed: 0,
      elev: 0,
      temp: 0,
      moist: 0,
    };
    builder.push(sample, { upMix: 0, sink: 0, scale: s, color: white, angle: rng.next() * Math.PI * 2 });
  }
  return builder.build();
}
