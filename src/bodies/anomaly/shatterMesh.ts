import * as THREE from 'three';
import { Simplex3 } from '../../core/noise';
import { Rng } from '../../core/rng';
import type { ShatteredParams } from './params';

/*
 * Fracture geometry for the shattered planet: the sphere of directions is split into a spherical
 * Voronoi diagram (cells smaller towards the impact); every cell becomes a solid wedge of the
 * planet between its own inner radius and the cratered crust: crust on the outside, two-sided
 * rock walls along the cell edges, a hot inner face towards the core. All pieces of a chunk share
 * their rims exactly, so the solids are watertight. Deterministic from `genSeed`.
 */

export interface ChunkInfo {
  /** Cell centre direction. */
  dir: THREE.Vector3;
  /** Inner radius of the wedge. */
  rin: number;
  /** Final offset at full break-up (body units). */
  fly: THREE.Vector3;
  /** Tumble axis and angle at full break-up, slow drift speed (rad/s). */
  axis: THREE.Vector3;
  angle: number;
  drift: number;
  /** 0..1: how early this chunk breaks away (impact side first). */
  delay: number;
  /** A point on the crust (anchor), body units, unexploded. */
  surface: THREE.Vector3;
}

export interface ShatterBuild {
  geometry: THREE.BufferGeometry;
  chunks: ChunkInfo[];
  /** Crust height function used for the crust (body units above radius 1). */
  relief: number;
}

const RELIEF = 0.035;

/** Crust elevation in -1..1 at a unit direction (continents + ridges). */
export function crustElevation(noise: Simplex3, d: THREE.Vector3): number {
  const c = noise.fbm(d.x * 1.3, d.y * 1.3, d.z * 1.3, 4);
  const m = noise.ridged(d.x * 3.1 + 7.1, d.y * 3.1, d.z * 3.1, 3);
  return THREE.MathUtils.clamp(c * 1.25 + (m - 0.5) * 0.35 * Math.max(0, c + 0.2), -1, 1);
}

export function buildShatter(p: ShatteredParams, museum: boolean): ShatterBuild {
  const rng = new Rng(p.genSeed);
  const noise = new Simplex3(new Rng(p.genSeed ^ 0x51f15e).next);
  const impact = new THREE.Vector3(...p.impact).normalize();
  const seeds = placeSeeds(rng, p.chunks, impact);
  const cells = sphericalVoronoi(seeds);
  const M = museum ? 4 : 8;
  const R = museum ? 2 : 5;

  const pos: number[] = [];
  const nor: number[] = [];
  const info: number[] = [];
  const idx: number[] = [];
  const chunks: ChunkInfo[] = [];
  const sea = p.seaLevel;

  const craterRng = new Rng(p.genSeed ^ 0xc8a7e12);
  const craterCount = { terran: 6, desert: 9, ice: 4, volcanic: 6, crystal: 3 }[p.variant];
  const craters = p.fractureProfile ? Array.from({ length: craterCount }, () => ({
    axis: new THREE.Vector3(...craterRng.unitVector()),
    rim: 1 - Math.cos(craterRng.range(0.095, 0.22)),
    depth: craterRng.range(0.15, 0.45),
  })) : [];
  const elevOf = (d: THREE.Vector3) => {
    let elevation = crustElevation(noise, d);
    for (const crater of craters) {
      const t = (1 - d.dot(crater.axis)) / crater.rim;
      if (t >= 1.45) continue;
      const floor = 1 - THREE.MathUtils.smoothstep(t, 0.1, 0.95);
      const lip = 1 - THREE.MathUtils.smoothstep(Math.abs(t - 0.95), 0, 0.5);
      elevation += crater.depth * (0.34 * lip - floor);
    }
    return elevation;
  };
  const outerR = (d: THREE.Vector3) => {
    const e = elevOf(d);
    // Dried seas are flat basins below the old shoreline.
    const h = e < sea ? sea - 0.12 - (sea - e) * 0.15 : e;
    return 1 + h * RELIEF;
  };

  cells.forEach((poly, ci) => {
    const s = seeds[ci];
    const near = Math.max(0, s.dot(impact));
    // Massive wedges reaching down close to the core.
    const rin = p.coreR * rng.range(1.06, 1.3);
    const piece = new Piece(pos, nor, info, idx, ci);
    const nE = poly.length;
    // Edge planes (through the origin), normals pointing out of the cell.
    const edgeN = poly.map((v, k) => {
      const n = new THREE.Vector3().crossVectors(v, poly[(k + 1) % nE]).normalize();
      if (n.dot(s) > 0) n.negate();
      return n;
    });
    const edgeDist = (d: THREE.Vector3) => {
      let m = 1;
      for (const n of edgeN) m = Math.min(m, Math.abs(d.dot(n)));
      return m;
    };

    // --- crust (fan of subdivided spherical triangles; shared vertices so normals are smooth)
    const crust = piece.begin(0);
    const tmp = new THREE.Vector3();
    for (let k = 0; k < nE; k++) {
      const a = poly[k];
      const b = poly[(k + 1) % nE];
      // Row i runs from the centre (i = 0) to the edge (i = M) with i + 1 points from spoke a to spoke b.
      const grid: number[][] = [];
      for (let i = 0; i <= M; i++) {
        const row: number[] = [];
        for (let j = 0; j <= i; j++) {
          tmp.copy(a).lerp(b, i === 0 ? 0 : j / i);
          const d = s.clone().multiplyScalar(1 - i / M).addScaledVector(tmp, i / M).normalize();
          row.push(crust.vertex(d.clone().multiplyScalar(outerR(d)), 0, edgeDist(d), elevOf(d)));
        }
        grid.push(row);
      }
      for (let i = 0; i < M; i++) {
        for (let j = 0; j <= i; j++) {
          crust.tri(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1]);
          if (j < i) crust.tri(grid[i][j], grid[i + 1][j + 1], grid[i][j + 1]);
        }
      }
    }
    crust.smoothNormals();

    // --- inner face towards the core (reversed winding)
    const inner = piece.begin(2);
    {
      const c0 = inner.vertex(s.clone().multiplyScalar(rin), -1, 1, 0);
      for (let k = 0; k < nE; k++) {
        const a = poly[k];
        const b = poly[(k + 1) % nE];
        let prev = -1;
        for (let j = 0; j <= M; j++) {
          const d = a.clone().lerp(b, j / M).normalize();
          const vi = inner.vertex(d.multiplyScalar(rin), -1, 1, 0);
          if (prev >= 0) inner.tri(c0, vi, prev);
          prev = vi;
        }
      }
      inner.radialNormals(-1);
    }

    // --- walls along each cell edge: rock strata between the inner face and the crust rim
    for (let k = 0; k < nE; k++) {
      const a = poly[k];
      const b = poly[(k + 1) % nE];
      const wall = piece.begin(1);
      const n = edgeN[k];
      const grid: number[][] = [];
      for (let j = 0; j <= M; j++) {
        const d = a.clone().lerp(b, j / M).normalize();
        const ro = outerR(d);
        const row: number[] = [];
        for (let q = 0; q <= R; q++) {
          const f = q / R;
          const r = rin + (ro - rin) * f;
          const v = d.clone().multiplyScalar(r);
          // Rough fracture: displaced along the wall normal, pinned at the wall's rims.
          const pin = Math.sin((Math.PI * j) / M) * Math.sin(Math.PI * f);
          v.addScaledVector(n, noise.fbm(v.x * 4.3 + 3.1, v.y * 4.3, v.z * 4.3, 3) * 0.045 * pin * (0.4 + r));
          row.push(wall.vertex(v, 1, f, 0));
        }
        grid.push(row);
      }
      for (let j = 0; j < M; j++) {
        for (let q = 0; q < R; q++) {
          wall.tri(grid[j][q], grid[j + 1][q], grid[j + 1][q + 1]);
          wall.tri(grid[j][q], grid[j + 1][q + 1], grid[j][q + 1]);
        }
      }
      wall.smoothNormals(n);
    }

    // --- motion: impact-side chunks are smaller, break first and fly further, tumbling more
    const fly = s.clone().multiplyScalar(0.8).add(new THREE.Vector3(...rng.unitVector()).multiplyScalar(0.25)).normalize();
    const dist = p.spread * rng.range(0.7, 1.05) * (1 + 0.7 * near);
    const surf = s.clone().multiplyScalar(outerR(s));
    chunks.push({
      dir: s.clone(),
      rin,
      fly: fly.multiplyScalar(dist),
      axis: new THREE.Vector3(...rng.unitVector()),
      angle: rng.range(0.35, 0.85) * (1 + 0.8 * near) * (rng.chance(0.5) ? 1 : -1),
      drift: rng.range(0.006, 0.02) * (rng.chance(0.5) ? 1 : -1),
      delay: (1 - (s.dot(impact) + 1) / 2) * 0.35 + rng.range(0, 0.06),
      surface: surf,
    });
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4));
  geometry.setIndex(idx);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1 + p.spread * 2.2 + 0.2);
  return { geometry, chunks, relief: RELIEF };
}

/** Seeds on the unit sphere by dart throwing; denser (smaller chunks) towards the impact. */
function placeSeeds(rng: Rng, n: number, impact: THREE.Vector3): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  let minA = 1.95 / Math.sqrt(n);
  let tries = 0;
  while (out.length < n) {
    const c = new THREE.Vector3(...rng.unitVector());
    // Pull a share of the darts towards the impact.
    if (rng.chance(0.3)) c.lerp(impact, rng.range(0.3, 0.75)).normalize();
    const near = Math.max(0, c.dot(impact));
    const need = minA * (1 - 0.45 * near * near);
    let ok = true;
    for (const o of out) {
      if (o.angleTo(c) < need) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(c);
    if (++tries % 400 === 0) minA *= 0.92;
  }
  return out;
}

/** Spherical Voronoi cells (vertex loops, counter-clockwise seen from outside) via the convex hull. */
function sphericalVoronoi(seeds: THREE.Vector3[]): THREE.Vector3[][] {
  const n = seeds.length;
  const faces: Array<{ a: number; b: number; c: number; v: THREE.Vector3 }> = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        e1.subVectors(seeds[j], seeds[i]);
        e2.subVectors(seeds[k], seeds[i]);
        const nn = new THREE.Vector3().crossVectors(e1, e2);
        if (nn.lengthSq() < 1e-14) continue;
        if (nn.dot(seeds[i]) < 0) nn.negate();
        const d0 = nn.dot(seeds[i]);
        let hull = true;
        for (let m = 0; m < n && hull; m++) {
          if (m === i || m === j || m === k) continue;
          if (nn.dot(seeds[m]) > d0 + 1e-9) hull = false;
        }
        if (hull) faces.push({ a: i, b: j, c: k, v: nn.normalize() });
      }
    }
  }
  return seeds.map((s, i) => {
    const t1 = new THREE.Vector3(Math.abs(s.x) < 0.9 ? 1 : 0, Math.abs(s.x) < 0.9 ? 0 : 1, 0).cross(s).normalize();
    const t2 = new THREE.Vector3().crossVectors(s, t1);
    const verts = faces.filter((f) => f.a === i || f.b === i || f.c === i).map((f) => f.v);
    // Merge near-duplicate vertices (four co-circular seeds give two identical hull faces).
    const uniq: THREE.Vector3[] = [];
    for (const v of verts) if (!uniq.some((u) => u.distanceToSquared(v) < 1e-10)) uniq.push(v);
    uniq.sort((u, w) => Math.atan2(u.dot(t2), u.dot(t1)) - Math.atan2(w.dot(t2), w.dot(t1)));
    // Seen from outside with (t1, t2, s) right-handed, increasing angle is counter-clockwise.
    void t1;
    return uniq;
  });
}

/** Accumulates one chunk's pieces into the shared arrays. */
class Piece {
  constructor(
    private readonly pos: number[],
    private readonly nor: number[],
    private readonly info: number[],
    private readonly idx: number[],
    private readonly chunk: number,
  ) {}

  begin(kind: number): Builder {
    return new Builder(this.pos, this.nor, this.info, this.idx, this.chunk, kind);
  }
}

class Builder {
  private readonly start: number;
  private readonly firstIdx: number;
  private readonly map = new Map<string, number>();

  constructor(
    private readonly pos: number[],
    private readonly nor: number[],
    private readonly info: number[],
    private readonly idx: number[],
    private readonly chunk: number,
    private readonly kind: number,
  ) {
    this.start = pos.length / 3;
    this.firstIdx = idx.length;
  }

  /** Adds (or reuses) a vertex; `side` is unused for now, `a`/`b` are kind-specific values. */
  vertex(v: THREE.Vector3, _side: number, a: number, b: number): number {
    const key = `${Math.round(v.x * 1e6)},${Math.round(v.y * 1e6)},${Math.round(v.z * 1e6)}`;
    const hit = this.map.get(key);
    if (hit !== undefined) return hit;
    const i = this.pos.length / 3;
    this.pos.push(v.x, v.y, v.z);
    this.nor.push(0, 0, 0);
    this.info.push(this.chunk, this.kind, a, b);
    this.map.set(key, i);
    return i;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Area-weighted vertex normals; `hint` (if given) orients them. */
  smoothNormals(hint?: THREE.Vector3): void {
    const P = this.pos;
    const N = this.nor;
    for (let t = this.firstIdx; t < this.idx.length; t += 3) {
      const a = this.idx[t] * 3;
      const b = this.idx[t + 1] * 3;
      const c = this.idx[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const o of [a, b, c]) {
        N[o] += nx;
        N[o + 1] += ny;
        N[o + 2] += nz;
      }
    }
    for (let i = this.start; i < P.length / 3; i++) {
      const o = i * 3;
      let l = Math.hypot(N[o], N[o + 1], N[o + 2]);
      if (l < 1e-12) {
        if (hint) {
          N[o] = hint.x;
          N[o + 1] = hint.y;
          N[o + 2] = hint.z;
        }
        continue;
      }
      if (hint && N[o] * hint.x + N[o + 1] * hint.y + N[o + 2] * hint.z < 0) l = -l;
      N[o] /= l;
      N[o + 1] /= l;
      N[o + 2] /= l;
    }
  }

  /** Normals along ±position (spherical faces). */
  radialNormals(sign: number): void {
    const P = this.pos;
    const N = this.nor;
    for (let i = this.start; i < P.length / 3; i++) {
      const o = i * 3;
      const l = Math.hypot(P[o], P[o + 1], P[o + 2]) || 1;
      N[o] = (P[o] / l) * sign;
      N[o + 1] = (P[o + 1] / l) * sign;
      N[o + 2] = (P[o + 2] / l) * sign;
    }
  }
}
