/**
 * Which cells of a geodesic Dyson structure are built, in what order they assemble, and where the
 * construction front is. Pure and deterministic (shared by the view and by `measure()`).
 */
import { Rng, mixSeed } from '../../core/rng';
import { geodesic, type Geodesic, type V3 } from './geodesic';
import type { DysonRender } from './params';

export interface DysonLayout {
  geo: Geodesic;
  /** 1 = the cell carries a panel. */
  built: Uint8Array;
  /** Assembly order (0 first) among built cells; -1 for open cells. */
  rank: Int32Array;
  builtCount: number;
  /** 1 = strut exists (else it is still a blueprint). */
  strutBuilt: Uint8Array;
  /** Open cells where the construction front works next (closest first). */
  frontier: number[];
  /** Open cells forced by traits (engine nozzle, beam and lifting poles). */
  forced: Uint8Array;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a: V3, b: V3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

const cache = new Map<string, DysonLayout>();

export function dysonLayout(r: DysonRender, construction: boolean): DysonLayout {
  const key = `${r.seed}:${r.variant}:${r.freq}:${r.completion}:${r.windows}:${construction ? 1 : 0}:${r.engine ? r.engine.dir.join(',') : ''}:${r.beam?.poles ?? 0}:${r.starlift}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const geo = geodesic(r.freq);
  const C = geo.cells.length;
  const rng = new Rng(mixSeed(r.seed, 0x6e0));
  const forced = new Uint8Array(C);
  const openNear = (dir: V3, max: number) => geo.cells.forEach((c, i) => {
    if (angle(c, dir) < max) forced[i] = 1;
  });
  if (r.engine) openNear(r.engine.dir, 0.36);
  if (r.beam) {
    openNear([0, 1, 0], 0.2);
    if (r.beam.poles === 2) openNear([0, -1, 0], 0.2);
  }
  if (r.starlift) {
    openNear([0, 1, 0], 0.26);
    openNear([0, -1, 0], 0.26);
  }

  // Openness: high = stays open longest.
  const open = new Float64Array(C);
  if (r.variant === 'shell') {
    const centres: V3[] = [];
    for (let i = 0; i < r.windows; i++) centres.push(geo.cells[rng.int(0, C - 1)]);
    geo.cells.forEach((c, i) => {
      const d = Math.min(...centres.map((w) => angle(c, w)));
      open[i] = -d + rng.range(0, 0.06);
    });
  } else {
    const waves = Array.from({ length: 3 }, () => {
      const k = rng.range(3.5, 6);
      const lat = rng.range(-1.2, 1.2);
      const lon = rng.range(0, Math.PI * 2);
      return { k: [Math.cos(lat) * Math.cos(lon) * k, Math.sin(lat) * k, Math.cos(lat) * Math.sin(lon) * k] as V3, p: rng.range(0, Math.PI * 2) };
    });
    geo.cells.forEach((c, i) => {
      const n = waves.reduce((s, w, j) => s + Math.sin(dot(c, w.k) + w.p) * [0.5, 0.3, 0.2][j], 0);
      open[i] = (angle(c, r.growFrom) / Math.PI) * 0.3 + n * 0.55 + rng.range(0, 0.15);
    });
  }
  const order = Array.from({ length: C }, (_, i) => i).sort((a, b) => (forced[a] - forced[b]) || open[a] - open[b]);
  const target = Math.round(C * r.completion);
  const built = new Uint8Array(C);
  const rank = new Int32Array(C).fill(-1);
  let builtCount = 0;
  for (const i of order) {
    if (builtCount >= target || forced[i]) break;
    built[i] = 1;
    builtCount++;
  }
  // Assembly order: outward from where construction started.
  const builtIdx = order.filter((i) => built[i]);
  builtIdx.sort((a, b) => angle(geo.cells[a], r.growFrom) - angle(geo.cells[b], r.growFrom));
  builtIdx.forEach((i, k) => (rank[i] = k));

  const openOrder = order.filter((i) => !built[i] && !forced[i]);
  const frontier = openOrder.slice(0, Math.min(openOrder.length, r.variant === 'shell' ? 10 : 16));

  // The frame runs ahead of the panels; under construction it stops a little beyond the front.
  const strutBuilt = new Uint8Array(geo.struts.length).fill(1);
  if (construction && r.variant !== 'shell') {
    const frameCells = new Uint8Array(C);
    order.slice(0, Math.min(C, builtCount + Math.round(C * 0.14))).forEach((i) => (frameCells[i] = 1));
    geo.strutCells.forEach(([a, b], s) => (strutBuilt[s] = frameCells[a] || frameCells[b] ? 1 : 0));
  }

  const out: DysonLayout = { geo, built, rank, builtCount, strutBuilt, frontier, forced };
  cache.set(key, out);
  return out;
}
