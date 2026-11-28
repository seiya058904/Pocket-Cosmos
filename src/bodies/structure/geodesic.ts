/**
 * Geodesic shell topology (pure math, no Three): an icosahedron subdivided at frequency f, read
 * as its dual. Cells (12 pentagons + hexagons) sit on the subdivided vertices, nodes on the
 * triangle centroids and struts on the dual edges, so struts frame the cells exactly.
 */

export type V3 = [number, number, number];

export interface Geodesic {
  /** Unit cell centres. */
  cells: V3[];
  /** For each cell, its corner nodes in angular order. */
  corners: number[][];
  /** Unit node positions. */
  nodes: V3[];
  /** Struts as node index pairs, and the two cells each strut separates. */
  struts: [number, number][];
  strutCells: [number, number][];
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

const cache = new Map<number, Geodesic>();

export function geodesic(freq: number): Geodesic {
  const f = Math.max(1, Math.round(freq));
  const hit = cache.get(f);
  if (hit) return hit;
  const t = (1 + Math.sqrt(5)) / 2;
  const ico: V3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => norm(v as V3));
  const faces: V3[] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  const cells: V3[] = [];
  const index = new Map<string, number>();
  const vid = (p: V3): number => {
    const n = norm(p);
    const k = `${Math.round(n[0] * 1e5)},${Math.round(n[1] * 1e5)},${Math.round(n[2] * 1e5)}`;
    let i = index.get(k);
    if (i === undefined) {
      i = cells.length;
      cells.push(n);
      index.set(k, i);
    }
    return i;
  };
  const tris: [number, number, number][] = [];
  for (const [ia, ib, ic] of faces) {
    const a = ico[ia];
    const b = ico[ib];
    const c = ico[ic];
    const at = (i: number, j: number) => vid([a[0] + ((b[0] - a[0]) * i + (c[0] - a[0]) * j) / f, a[1] + ((b[1] - a[1]) * i + (c[1] - a[1]) * j) / f, a[2] + ((b[2] - a[2]) * i + (c[2] - a[2]) * j) / f]);
    for (let i = 0; i < f; i++) {
      for (let j = 0; j + i < f; j++) {
        tris.push([at(i, j), at(i + 1, j), at(i, j + 1)]);
        if (i + j < f - 1) tris.push([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
      }
    }
  }

  const nodes: V3[] = tris.map(([a, b, c]) => norm([cells[a][0] + cells[b][0] + cells[c][0], cells[a][1] + cells[b][1] + cells[c][1], cells[a][2] + cells[b][2] + cells[c][2]]));
  const edges = new Map<string, number[]>();
  const around: number[][] = cells.map(() => []);
  tris.forEach((tri, ti) => {
    for (let k = 0; k < 3; k++) {
      const u = tri[k];
      const v = tri[(k + 1) % 3];
      around[u].push(ti);
      const key = u < v ? `${u},${v}` : `${v},${u}`;
      const e = edges.get(key);
      if (e) e.push(ti);
      else edges.set(key, [ti]);
    }
  });
  const struts: [number, number][] = [];
  const strutCells: [number, number][] = [];
  for (const [key, ts] of edges) {
    if (ts.length !== 2) continue;
    const [u, v] = key.split(',').map(Number);
    struts.push([ts[0], ts[1]]);
    strutCells.push([u, v]);
  }

  // Order each cell's corners by angle in its tangent plane.
  const corners = around.map((ts, ci) => {
    const c = cells[ci];
    const ref: V3 = Math.abs(c[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const t1 = norm([ref[1] * c[2] - ref[2] * c[1], ref[2] * c[0] - ref[0] * c[2], ref[0] * c[1] - ref[1] * c[0]]);
    const t2: V3 = [c[1] * t1[2] - c[2] * t1[1], c[2] * t1[0] - c[0] * t1[2], c[0] * t1[1] - c[1] * t1[0]];
    const uniq = [...new Set(ts)];
    return uniq
      .map((ti) => {
        const n = nodes[ti];
        return { ti, a: Math.atan2(n[0] * t2[0] + n[1] * t2[1] + n[2] * t2[2], n[0] * t1[0] + n[1] * t1[1] + n[2] * t1[2]) };
      })
      .sort((x, y) => x.a - y.a)
      .map((x) => x.ti);
  });

  const g: Geodesic = { cells, corners, nodes, struts, strutCells };
  cache.set(f, g);
  return g;
}
