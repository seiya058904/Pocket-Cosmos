/**
 * Pocket Cosmos: notable surface points of a generated world (highest peak, largest crater,
 * densest forest, largest settlement, a lava field…), found in the terrain worker right after
 * prop placement. The appraisal pins its attributes on these. Pure TypeScript, DOM-free.
 *
 * Positions are planet-local (the PlanetView `spin` frame) in planet units: `dir` is a unit
 * direction and `radius` the distance of the surface point from the centre.
 */
import { Rng, mixSeed } from '../core/rng';
import type { MeshData } from './generator';
import { sizeFrequencyFactor, type PlanetParams } from './params';
import { sampleSurface, type PropKind, type PropPlacement, type SurfaceHit } from './props';

export interface Landmark {
  dir: [number, number, number];
  radius: number;
  /** Size of the feature (crater radius in rad, trees or houses counted, height…), for ranking. */
  weight: number;
}

export type LandmarkKind = 'peak' | 'crater' | 'forest' | 'village' | 'lava' | 'volcano' | 'crystal' | 'ruin' | 'ice' | 'flora' | 'city' | 'reef' | 'sky';

export type Landmarks = Partial<Record<LandmarkKind, Landmark>>;

const TREE_KINDS: readonly PropKind[] = ['conifer', 'broadleaf', 'jungle', 'palm', 'cactus'];

function surfacePoint(mesh: MeshData, d: [number, number, number], fallbackR: number, weight: number): Landmark {
  const hit: SurfaceHit = { radius: fallbackR, height: 0, nx: 0, ny: 0, nz: 0 };
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  const dir: [number, number, number] = [d[0] / l, d[1] / l, d[2] / l];
  const ok = sampleSurface(mesh, dir[0], dir[1], dir[2], hit);
  return { dir, radius: ok ? hit.radius : fallbackR, weight };
}

/** The cube-map cell (6 × n × n) a direction falls into. */
function cellOf(x: number, y: number, z: number, n: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let f: number;
  let u: number;
  let v: number;
  if (ax >= ay && ax >= az) {
    f = x >= 0 ? 0 : 1;
    u = y / ax;
    v = z / ax;
  } else if (ay >= az) {
    f = y >= 0 ? 2 : 3;
    u = x / ay;
    v = z / ay;
  } else {
    f = z >= 0 ? 4 : 5;
    u = x / az;
    v = y / az;
  }
  const iu = Math.min(n - 1, Math.max(0, Math.floor((u + 1) * 0.5 * n)));
  const iv = Math.min(n - 1, Math.max(0, Math.floor((v + 1) * 0.5 * n)));
  return (f * n + iv) * n + iu;
}

/** Densest cluster of the given prop kinds: the centroid of the busiest cube-map cell. */
function densest(placement: PropPlacement, kinds: readonly PropKind[], n: number): Landmark | undefined {
  const cells = 6 * n * n;
  const count = new Float32Array(cells);
  const sum = new Float32Array(cells * 3);
  for (const set of placement.sets) {
    if (!kinds.includes(set.kind)) continue;
    for (let i = 0; i < set.count; i++) {
      const x = set.positions[i * 3];
      const y = set.positions[i * 3 + 1];
      const z = set.positions[i * 3 + 2];
      const c = cellOf(x, y, z, n);
      count[c] += 1;
      sum[c * 3] += x;
      sum[c * 3 + 1] += y;
      sum[c * 3 + 2] += z;
    }
  }
  let best = -1;
  for (let c = 0; c < cells; c++) if (count[c] > 0 && (best < 0 || count[c] > count[best])) best = c;
  if (best < 0 || count[best] < 3) return undefined;
  const k = 1 / count[best];
  const x = sum[best * 3] * k;
  const y = sum[best * 3 + 1] * k;
  const z = sum[best * 3 + 2] * k;
  const r = Math.hypot(x, y, z) || 1;
  return { dir: [x / r, y / r, z / r], radius: r, weight: count[best] };
}

/** The single largest instance of some prop kinds (by scale). */
function largest(placement: PropPlacement, kinds: readonly PropKind[]): Landmark | undefined {
  let out: Landmark | undefined;
  for (const set of placement.sets) {
    if (!kinds.includes(set.kind)) continue;
    for (let i = 0; i < set.count; i++) {
      const s = set.scales[i];
      if (out && s <= out.weight) continue;
      const x = set.positions[i * 3];
      const y = set.positions[i * 3 + 1];
      const z = set.positions[i * 3 + 2];
      const r = Math.hypot(x, y, z) || 1;
      out = { dir: [x / r, y / r, z / r], radius: r, weight: s };
    }
  }
  return out;
}

/** Replays the crater catalogue (same stream as generator.applyCraters) and returns the biggest. */
function largestCrater(p: PlanetParams): { dir: [number, number, number]; radius: number } | null {
  if (p.craters <= 0.001) return null;
  const rng = new Rng(mixSeed(p.seed, 0xc4a7e5));
  const sizeScale = 1 / Math.pow(sizeFrequencyFactor(p.size), 0.7);
  const count = Math.round(Math.pow(p.craters, 1.4) * 260) + 3;
  let best: { dir: [number, number, number]; radius: number } | null = null;
  for (let i = 0; i < count; i++) {
    const dir = rng.unitVector();
    const radius = (0.025 + Math.pow(rng.next(), 3.2) * 0.3) * sizeScale;
    rng.next(); // floor depth
    if (!best || radius > best.radius) best = { dir, radius };
  }
  return best;
}

export function findLandmarks(mesh: MeshData, placement: PropPlacement | null, p: PlanetParams, relief: number): Landmarks {
  const out: Landmarks = {};
  const D = mesh.data;
  const P = mesh.positions;
  const V = P.length / 3;
  let hi = -1;
  let lo = -1;
  for (let v = 0; v < V; v++) {
    if (hi < 0 || D[v * 4] > D[hi * 4]) hi = v;
    if (lo < 0 || D[v * 4] < D[lo * 4]) lo = v;
  }
  if (hi >= 0) {
    const r = Math.hypot(P[hi * 3], P[hi * 3 + 1], P[hi * 3 + 2]) || 1;
    out.peak = { dir: [P[hi * 3] / r, P[hi * 3 + 1] / r, P[hi * 3 + 2] / r], radius: r, weight: D[hi * 4] };
  }
  const crater = largestCrater(p);
  if (crater) out.crater = surfacePoint(mesh, crater.dir, 1, crater.radius);
  if (p.liquid === 'lava' && lo >= 0) {
    // Deepest point of the lava sea, on its surface.
    const r = Math.hypot(P[lo * 3], P[lo * 3 + 1], P[lo * 3 + 2]) || 1;
    out.lava = { dir: [P[lo * 3] / r, P[lo * 3 + 1] / r, P[lo * 3 + 2] / r], radius: 1 + p.seaLevel * relief, weight: p.seaLevel - D[lo * 4] };
  }
  if (placement) {
    const forest = densest(placement, TREE_KINDS, 10);
    if (forest) out.forest = forest;
    // Largest settlement: the village with the most houses within its radius.
    let bestVillage: Landmark | undefined;
    for (const v of placement.villages) {
      let houses = 0;
      const r2 = (v.radius * 1.1) ** 2;
      for (const set of placement.sets) {
        if (set.kind !== 'house' && set.kind !== 'tower' && set.kind !== 'building') continue;
        for (let i = 0; i < set.count; i++) {
          const x = set.positions[i * 3];
          const y = set.positions[i * 3 + 1];
          const z = set.positions[i * 3 + 2];
          const l = Math.hypot(x, y, z) || 1;
          const dx = x / l - v.dir[0];
          const dy = y / l - v.dir[1];
          const dz = z / l - v.dir[2];
          if (dx * dx + dy * dy + dz * dz < r2) houses++;
        }
      }
      if (!bestVillage || houses > bestVillage.weight) bestVillage = { ...surfacePoint(mesh, v.dir, 1, houses) };
    }
    if (bestVillage) out.village = bestVillage;
    const volcano = largest(placement, ['volcano']);
    if (volcano) out.volcano = volcano;
    const crystal = densest(placement, ['crystal'], 8) ?? largest(placement, ['crystal']);
    if (crystal) out.crystal = crystal;
    const ruin = largest(placement, ['ruin']);
    if (ruin) out.ruin = ruin;
    const ice = densest(placement, ['ice'], 8) ?? largest(placement, ['ice']);
    if (ice) out.ice = ice;
    const flora = densest(placement, ['alien'], 10);
    if (flora) out.flora = flora;
    const city = densest(placement, ['building'], 8);
    if (city) out.city = city;
  }
  if (p.liquid === 'water') {
    // A shallow-water point (reefs, glowing shores), preferably near the other landmarks.
    const ref = out.village ?? out.forest ?? out.peak;
    let best = -1;
    let bestDot = -2;
    for (let v = 0; v < V; v++) {
      const depth = p.seaLevel - D[v * 4];
      if (depth < 0.008 || depth > 0.05) continue;
      const r = Math.hypot(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]) || 1;
      const dot = ref ? (P[v * 3] * ref.dir[0] + P[v * 3 + 1] * ref.dir[1] + P[v * 3 + 2] * ref.dir[2]) / r : 0;
      if (dot > bestDot) {
        bestDot = dot;
        best = v;
      }
    }
    if (best >= 0) {
      const r = Math.hypot(P[best * 3], P[best * 3 + 1], P[best * 3 + 2]) || 1;
      out.reef = { dir: [P[best * 3] / r, P[best * 3 + 1] / r, P[best * 3 + 2] / r], radius: 1 + p.seaLevel * relief, weight: 1 };
    }
  }
  return out;
}
