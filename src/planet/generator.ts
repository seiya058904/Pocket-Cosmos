/**
 * Deterministic planet terrain generator. Pure TypeScript with no DOM / Three.js dependency,
 * so it can run in a Web Worker, in Node, or inside a game at runtime.
 */
import { clamp, lerp, smoothMax, smoothMin, smoothstep } from '../core/math';
import { Simplex3 } from '../core/noise';
import { Rng, mixSeed } from '../core/rng';
import { cavityOcclusion } from './ao';
import { buildIcosphere, buildNeighbors } from './icosphere';
import { effectiveHeightScale, sizeFrequencyFactor, terrainFrequency, type ShapeParams } from './params';

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** Per vertex: x = height (terrain units), y = base temperature, z = moisture, w = rockiness. */
  data: Float32Array;
  /** Per vertex ambient occlusion from surface cavity (≈0.5 in deep valleys … ≈1.08 on ridges). */
  ao: Float32Array;
  /** null for non-indexed (flat shaded) meshes. */
  indices: Uint32Array | null;
}

export type HeightFieldSize = 128 | 256 | 512;

export interface HeightField {
  size: HeightFieldSize;
  /** +X, -X, +Y, -Y, +Z, -Z. R = signed height; G = rockiness. */
  faces: Uint16Array[];
}

export interface TerrainResult {
  heightField?: HeightField;
  mesh: MeshData;
  frequency: number;
  vertexCount: number;
  minHeight: number;
  maxHeight: number;
  landFraction: number;
}

export interface MoonResult {
  mesh: MeshData;
  /** Multiplier on the global moon size. */
  sizeFactor: number;
  /** 0..1 value used to spread orbit radii. */
  orbitFactor: number;
  inclination: number;
  node: number;
  phase: number;
  speedFactor: number;
}

/** Arc length of one icosphere edge at frequency 1. */
const ICO_EDGE_ARC = 1.1071487;

export function generateTerrain(s: ShapeParams, preview = false, frequencyOverride?: number): TerrainResult {
  let freq = frequencyOverride ?? terrainFrequency(s);
  if (preview && !s.lowPoly) freq = Math.min(freq, 56);
  const topo = buildIcosphere(freq);
  const V = topo.vertexCount;
  const dirs = topo.directions;

  const heights = new Float32Array(V);
  const rock = new Float32Array(V);
  const { fill, nTemp, nMoist, sf } = createHeightSampler(s);
  fill(dirs, heights, rock);

  // --- Climate --------------------------------------------------------------------------
  const temps = new Float32Array(V);
  const moist = new Float32Array(V);
  for (let v = 0; v < V; v++) {
    const x = dirs[v * 3];
    const y = dirs[v * 3 + 1];
    const z = dirs[v * 3 + 2];
    const lat = Math.asin(clamp(y, -1, 1));
    const tf = 2.2 * sf;
    const mfq = 1.7 * sf;
    temps[v] = 1 - Math.pow(Math.abs(y), 1.6) + nTemp.fbm(x * tf, y * tf, z * tf, 2) * 0.14;
    // Wet equator, dry subtropics (~30°), wet mid-latitudes, dry poles (Hadley/Ferrel cells).
    moist[v] = 0.5 + nMoist.fbm(x * mfq + 11, y * mfq, z * mfq, 3) * 0.95 + 0.12 * Math.cos(6 * lat);
  }

  // Coast proximity → moisture (continental interiors are drier).
  const neighbors = buildNeighbors(V, topo.indices);
  const coast = coastDistance(V, neighbors, heights, s.seaLevel, s.hasOcean, ICO_EDGE_ARC / freq);
  const ao = cavityOcclusion(heights, neighbors, freq);
  let landCount = 0;
  let minH = Infinity;
  let maxH = -Infinity;
  for (let v = 0; v < V; v++) {
    const near = s.hasOcean ? 1 - smoothstep(0, 0.42, coast[v]) : 0;
    moist[v] = clamp(moist[v] + 0.26 * near - 0.11, 0, 1);
    const h = heights[v];
    if (h > s.seaLevel || !s.hasOcean) landCount++;
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }

  // --- Mesh -----------------------------------------------------------------------------
  const positions = new Float32Array(V * 3);
  const data = new Float32Array(V * 4);
  const relief = effectiveHeightScale(s);
  for (let v = 0; v < V; v++) {
    const r = 1 + heights[v] * relief;
    positions[v * 3] = dirs[v * 3] * r;
    positions[v * 3 + 1] = dirs[v * 3 + 1] * r;
    positions[v * 3 + 2] = dirs[v * 3 + 2] * r;
    data[v * 4] = heights[v];
    data[v * 4 + 1] = temps[v];
    data[v * 4 + 2] = moist[v];
    data[v * 4 + 3] = rock[v];
  }

  const mesh = s.lowPoly
    ? toFlatMesh(positions, data, ao, topo.indices)
    : { positions, normals: computeNormals(positions, topo.indices, V), data, ao, indices: topo.indices.slice() };

  return {
    mesh,
    frequency: freq,
    vertexCount: mesh.positions.length / 3,
    minHeight: minH,
    maxHeight: maxH,
    landFraction: landCount / V,
  };
}

function createHeightSampler(s: ShapeParams) {
  const rng = new Rng(mixSeed(s.seed, 0x7e11a));
  const mk = () => new Simplex3(rng.next);
  const nWarpX = mk();
  const nWarpY = mk();
  const nWarpZ = mk();
  const nCont = mk();
  const nRidge = mk();
  const nMask = mk();
  const nHill = mk();
  const nTemp = mk();
  const nMoist = mk();


  // Tiny worlds: every feature frequency scales down, so continents and hills are huge.
  const sf = sizeFrequencyFactor(s.size);
  const cf = s.continentScale * sf;
  const warpAmt = s.warp * 0.45;
  const wf = (1.1 + s.continentScale * 0.6) * sf;
  const mf = s.mountainScale * 1.4 * sf;
  const maskF = 1.3 * sf;
  const hillF = 7 * sf;
  const hillAmt = 0.24 * s.roughness;
  const mare = s.mareBasins ?? 0;
  const shelf = s.hasOcean ? (s.oceanShelves ?? 0) : 0;
  // A separate stream leaves the preexisting mesh and climate noise unchanged.
  const nMare = mare > 0 ? new Simplex3(new Rng(mixSeed(s.seed, 0x6d617265)).next) : null;
  const glacial = s.glacialRelief ?? 0;
  const nGlacial = glacial > 0 ? new Simplex3(new Rng(mixSeed(s.seed, 0x696365)).next) : null;
  const volcanic = s.calderaRelief ?? 0;
  const mineral = s.crystalRelief ?? 0;
  const rVolcano = new Rng(mixSeed(s.seed, 0x63616c64));
  const volcanoes = volcanic > 0 ? Array.from({ length: 9 }, () => ({
    direction: rVolcano.unitVector(),
    radius: rVolcano.range(0.07, 0.16) / Math.sqrt(sf),
    summit: rVolcano.range(0.31, 0.68),
  })) : [];
  const rMineral = new Rng(mixSeed(s.seed, 0x63727973));
  const mineralCells = mineral > 0 ? Array.from({ length: 36 }, () => ({
    direction: rMineral.unitVector(),
    hardness: rMineral.range(0.45, 1),
  })) : [];

  function fill(dirs: Float32Array, heights: Float32Array, rock: Float32Array, face?: number): void {
    const V = heights.length;
    for (let v = 0; v < V; v++) {
      const x = dirs[v * 3];
      const y = dirs[v * 3 + 1];
      const z = dirs[v * 3 + 2];

      // Domain warp gives continents organic, swirly coastlines.
      let qx = x;
      let qy = y;
      let qz = z;
      if (warpAmt > 0) {
        qx += warpAmt * nWarpX.fbm(x * wf, y * wf, z * wf, 2);
        qy += warpAmt * nWarpY.fbm(x * wf, y * wf, z * wf, 2);
        qz += warpAmt * nWarpZ.fbm(x * wf, y * wf, z * wf, 2);
      }

      // Continents (roughly normal distribution, std ≈ 0.48), with flattened abyssal plains.
      let c = nCont.fbm(qx * cf, qy * cf, qz * cf, 6, 2.0, 0.5) * 2.2;
      c = smoothMax(c, -0.85, 0.35);
      const land = c > 0 ? c * 0.6 : c;

      // Mountain ranges: ridged noise, localised by a low-frequency mask, only inland.
      const inland = smoothstep(-0.04, 0.32, c);
      let mtn = 0;
      if (inland > 0 && s.mountainHeight > 0) {
        const rangeMask = smoothstep(-0.25, 0.3, nMask.fbm(x * maskF + 3.1, y * maskF - 1.7, z * maskF, 2));
        if (rangeMask > 0) {
          const r = nRidge.ridged(qx * mf, qy * mf, qz * mf, 5);
          mtn = Math.pow(r, 2.4) * 1.35 * rangeMask * inland * s.mountainHeight;
        }
      }

      // Hills and small-scale relief.
      const hills = hillAmt > 0 ? nHill.fbm(x * hillF, y * hillF, z * hillF, 4, 2.1, 0.5) * hillAmt * (0.35 + 0.65 * inland) : 0;

      let h = land + mtn + hills;
      if (nMare) {
        const field = nMare.fbm(x * 1.8, y * 1.8, z * 1.8, 3);
        const basin = smoothstep(0.08, 0.3, field);
        h = lerp(h, -0.33 + 0.09 * field, basin * mare);
      }
      if (shelf > 0 && h < s.seaLevel) {
        const depth = s.seaLevel - h;
        const step = Math.min(depth * 0.5, 0.08);
        const abyss = smoothstep(0.18, 0.55, depth);
        h = s.seaLevel - lerp(depth, lerp(step, depth + 0.14, abyss), shelf);
      }
      let lithology = mtn * 1.1;
      if (nGlacial) {
        const ice = smoothstep(0.12, 0.67, Math.abs(y) + Math.max(0, h) * 0.36);
        const fold = nGlacial.fbm(x * 4.1, y * 1.2, z * 4.1, 3);
        const channel = 1 - smoothstep(0.02, 0.16, Math.abs(fold));
        const bank = smoothstep(0.045, 0.15, Math.abs(fold)) * (1 - smoothstep(0.19, 0.31, Math.abs(fold)));
        h += glacial * ice * (bank * 0.11 - channel * 0.12);
        lithology += glacial * ice * bank * 0.45;
      }
      for (const { direction: [cx, cy, cz], radius, summit } of volcanoes) {
        const angle = 2 - 2 * (x * cx + y * cy + z * cz);
        if (angle >= radius * radius) continue;
        const t = Math.sqrt(Math.max(0, angle)) / radius;
        const cone = Math.pow(1 - t, 1.6);
        const crater = 1 - smoothstep(0.06, 0.28, t);
        const rise = volcanic * summit * (cone - 0.82 * crater);
        h += rise;
        lithology += volcanic * cone * 0.7;
      }
      if (mineralCells.length > 0) {
        let first = -2;
        let second = -2;
        let hardness = 0;
        for (const { direction: [cx, cy, cz], hardness: cellHardness } of mineralCells) {
          const near = x * cx + y * cy + z * cz;
          if (near > first) {
            second = first;
            first = near;
            hardness = cellHardness;
          } else if (near > second) {
            second = near;
          }
        }
        // A recessed seam tapers neighboring planes together.
        const edge = smoothstep(0, 0.048, first - second);
        const tier = h / 0.14;
        const lower = Math.floor(tier);
        const terrace = (lower + smoothstep(0.44, 0.56, tier - lower)) * 0.14;
        h = lerp(h, terrace, mineral * edge * hardness) + mineral * hardness * edge * 0.13;
        lithology += mineral * edge * hardness * 0.55;
      }
      heights[v] = h;
      rock[v] = clamp(lithology, 0, 1);
    }

    if (s.craters > 0.001) applyCraters(dirs, V, heights, rock, s.craters, new Rng(mixSeed(s.seed, 0xc4a7e5)), 1 / Math.pow(sf, 0.7), face);

    if (s.terraces > 0.001) {
      const step = 0.12;
      for (let v = 0; v < V; v++) {
        const h = heights[v];
        const t = h / step;
        const fl = Math.floor(t);
        const stepped = (fl + smoothstep(0.38, 0.62, t - fl)) * step;
        heights[v] = lerp(h, stepped, s.terraces);
      }
    }
  }
  return { fill, nTemp, nMoist, sf };
}

/** Sample the same analytic relief as the mesh, with coincident samples along every cube edge. */
export function bakeHeightField(s: ShapeParams, size: HeightFieldSize): HeightField {
  return { size, faces: sampleFaces(s, size, 0, 6) };
}

/** Independent worker slice. The full bake reuses scratch arrays across faces. */
export function bakeHeightFace(s: ShapeParams, size: HeightFieldSize, face: number): Uint16Array {
  if (!Number.isInteger(face) || face < 0 || face >= 6) throw new RangeError('Invalid cube face');
  return sampleFaces(s, size, face, face + 1)[0];
}

function sampleFaces(s: ShapeParams, size: HeightFieldSize, first: number, end: number): Uint16Array[] {
  const { fill } = createHeightSampler(s);
  const count = size * size;
  const dirs = new Float32Array(count * 3);
  const heights = new Float32Array(count);
  const rocks = new Float32Array(count);
  const faces: Uint16Array[] = [];
  for (let face = first; face < end; face++) {
    for (let y = 0; y < size; y++) {
      const t = (2 * y - (size - 1)) / (size - 1);
      for (let x = 0; x < size; x++) {
        const u = (2 * x - (size - 1)) / (size - 1);
        const scale = 1 / Math.sqrt(1 + u * u + t * t);
        const i = (y * size + x) * 3;
        // OpenGL cubemap lookup basis, with row 0 uploaded at t = -1.
        switch (face) {
          case 0: dirs[i] = scale; dirs[i + 1] = -t * scale; dirs[i + 2] = -u * scale; break;
          case 1: dirs[i] = -scale; dirs[i + 1] = -t * scale; dirs[i + 2] = u * scale; break;
          case 2: dirs[i] = u * scale; dirs[i + 1] = scale; dirs[i + 2] = t * scale; break;
          case 3: dirs[i] = u * scale; dirs[i + 1] = -scale; dirs[i + 2] = -t * scale; break;
          case 4: dirs[i] = u * scale; dirs[i + 1] = -t * scale; dirs[i + 2] = scale; break;
          case 5: dirs[i] = -u * scale; dirs[i + 1] = -t * scale; dirs[i + 2] = -scale; break;
        }
      }
    }

    fill(dirs, heights, rocks, face);
    const values = new Uint16Array(count * 2);
    for (let i = 0; i < count; i++) {
      values[i * 2] = halfBits(heights[i]);
      values[i * 2 + 1] = halfBits(rocks[i]);
    }
    faces.push(values);
  }
  return faces;
}

const floatScratch = new Float32Array(1);
const floatBits = new Uint32Array(floatScratch.buffer);

/** Pack float32 into binary16, round to nearest even, including subnormals. */
function halfBits(value: number): number {
  floatScratch[0] = value;
  const bits = floatBits[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 0xff) - 127 + 15;
  const mantissa = bits & 0x7fffff;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    const shift = 14 - exponent;
    const fraction = mantissa | 0x800000;
    const rounded = fraction + (1 << (shift - 1)) - 1 + ((fraction >>> shift) & 1);
    return sign | (rounded >>> shift);
  }
  if (exponent >= 31) return sign | 0x7c00;
  return sign | ((exponent << 10) + ((mantissa + 0xfff + ((mantissa >>> 13) & 1)) >>> 13));
}

function applyCraters(
  dirs: Float32Array,
  V: number,
  heights: Float32Array,
  rock: Float32Array,
  amount: number,
  rng: Rng,
  sizeScale = 1,
  face?: number,
): void {
  const count = Math.round(Math.pow(amount, 1.4) * 260) + 3;
  const cx = new Float32Array(count);
  const cy = new Float32Array(count);
  const cz = new Float32Array(count);
  const cr = new Float32Array(count);
  const cosMax = new Float32Array(count);
  const floor = new Float32Array(count);
  const axis = face === undefined ? -1 : face >> 1;
  const axisSign = face === undefined || face % 2 === 0 ? 1 : -1;
  const faceCornerAngle = Math.acos(1 / Math.sqrt(3));
  let active = 0;
  for (let i = 0; i < count; i++) {
    const [x, y, z] = rng.unitVector();
    // Many small craters, a few big ones.
    const r = (0.025 + Math.pow(rng.next(), 3.2) * 0.3) * sizeScale;
    const craterFloor = rng.range(-0.7, -0.35);
    const craterAngle = Math.min(r * 1.9, Math.PI);
    if (axis >= 0) {
      const centerDot = axisSign * (axis === 0 ? x : axis === 1 ? y : z);
      // Any point on this face is within faceCornerAngle of its center.
      // Craters that cannot reach the face never enter its dense sampling loop.
      if (centerDot < Math.cos(Math.min(faceCornerAngle + craterAngle, Math.PI)) - 1e-6) continue;
    }
    cx[active] = x;
    cy[active] = y;
    cz[active] = z;
    cr[active] = r;
    cosMax[active] = Math.cos(craterAngle);
    floor[active] = craterFloor;
    active++;
  }
  const rimWidth = 0.75;
  const rimSteep = 0.45;
  const k = 0.3;
  for (let v = 0; v < V; v++) {
    const x = dirs[v * 3];
    const y = dirs[v * 3 + 1];
    const z = dirs[v * 3 + 2];
    let dh = 0;
    let rk = 0;
    for (let i = 0; i < active; i++) {
      const d = x * cx[i] + y * cy[i] + z * cz[i];
      if (d < cosMax[i]) continue;
      const r = cr[i];
      const t = Math.sqrt(Math.max(0, 2 - 2 * d)) / r;
      const cavity = t * t - 1;
      const rimX = Math.min(t - 1 - rimWidth, 0);
      const rim = rimSteep * rimX * rimX;
      let shape = smoothMax(cavity, floor[i], k);
      shape = smoothMin(shape, rim, k);
      dh += shape * (0.12 + r * 1.6);
      rk = Math.max(rk, 1 - smoothstep(0.7, 1.35, t));
    }
    // Overlapping craters should not dig arbitrarily deep.
    heights[v] += smoothMax(dh, -0.9, 0.3);
    rock[v] = Math.max(rock[v], rk * 0.6);
  }
}

/** Geodesic-ish distance (radians) from each vertex to the nearest ocean vertex, via BFS. */
function coastDistance(
  V: number,
  nb: Int32Array,
  heights: Float32Array,
  seaLevel: number,
  hasOcean: boolean,
  hop: number,
): Float32Array {
  const dist = new Float32Array(V).fill(1e6);
  if (!hasOcean) return dist;
  // Integer hop counts with a visited check: every vertex is enqueued exactly once.
  const hops = new Int32Array(V).fill(-1);
  const queue = new Int32Array(V);
  let head = 0;
  let tail = 0;
  for (let v = 0; v < V; v++) {
    if (heights[v] <= seaLevel) {
      hops[v] = 0;
      queue[tail++] = v;
    }
  }
  while (head < tail) {
    const v = queue[head++];
    const next = hops[v] + 1;
    for (let k = 0; k < 6; k++) {
      const n = nb[v * 6 + k];
      if (n < 0) break;
      if (hops[n] < 0) {
        hops[n] = next;
        queue[tail++] = n;
      }
    }
  }
  for (let v = 0; v < V; v++) if (hops[v] >= 0) dist[v] = hops[v] * hop;
  return dist;
}

export function computeNormals(positions: Float32Array, indices: Uint32Array, V: number): Float32Array {
  const n = new Float32Array(V * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
    n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
    n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
  }
  for (let i = 0; i < V; i++) {
    const x = n[i * 3];
    const y = n[i * 3 + 1];
    const z = n[i * 3 + 2];
    const len = Math.hypot(x, y, z) || 1;
    n[i * 3] = x / len;
    n[i * 3 + 1] = y / len;
    n[i * 3 + 2] = z / len;
  }
  return n;
}

/** Convert an indexed mesh into a non-indexed, flat-shaded one with per-face attributes. */
function toFlatMesh(positions: Float32Array, data: Float32Array, ao: Float32Array, indices: Uint32Array): MeshData {
  const T = indices.length / 3;
  const pos = new Float32Array(T * 9);
  const nor = new Float32Array(T * 9);
  const dat = new Float32Array(T * 12);
  const occ = new Float32Array(T * 3);
  for (let t = 0; t < T; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
    const bx = positions[ib * 3], by = positions[ib * 3 + 1], bz = positions[ib * 3 + 2];
    const cx = positions[ic * 3], cy = positions[ic * 3 + 1], cz = positions[ic * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const o = t * 9;
    pos[o] = ax; pos[o + 1] = ay; pos[o + 2] = az;
    pos[o + 3] = bx; pos[o + 4] = by; pos[o + 5] = bz;
    pos[o + 6] = cx; pos[o + 7] = cy; pos[o + 8] = cz;
    for (let k = 0; k < 3; k++) {
      nor[o + k * 3] = nx;
      nor[o + k * 3 + 1] = ny;
      nor[o + k * 3 + 2] = nz;
    }
    for (let c = 0; c < 4; c++) {
      const avg = (data[ia * 4 + c] + data[ib * 4 + c] + data[ic * 4 + c]) / 3;
      dat[t * 12 + c] = avg;
      dat[t * 12 + 4 + c] = avg;
      dat[t * 12 + 8 + c] = avg;
    }
    const faceAo = (ao[ia] + ao[ib] + ao[ic]) / 3;
    occ[t * 3] = faceAo;
    occ[t * 3 + 1] = faceAo;
    occ[t * 3 + 2] = faceAo;
  }
  return { positions: pos, normals: nor, data: dat, ao: occ, indices: null };
}

// --- Moons --------------------------------------------------------------------------------

export function generateMoons(seed: number, count: number, lowPoly: boolean): MoonResult[] {
  const out: MoonResult[] = [];
  for (let i = 0; i < count; i++) out.push(generateMoon(seed, i, lowPoly));
  return out;
}

function generateMoon(seed: number, index: number, lowPoly: boolean): MoonResult {
  const rng = new Rng(mixSeed(seed, 0x300 + index * 7919));
  const freq = lowPoly ? 6 : 40;
  const topo = buildIcosphere(freq);
  const V = topo.vertexCount;
  const dirs = topo.directions;
  const nBase = new Simplex3(rng.next);
  const nMare = new Simplex3(rng.next);
  const heights = new Float32Array(V);
  const rock = new Float32Array(V);
  const bumpiness = rng.range(0.15, 0.4);
  for (let v = 0; v < V; v++) {
    const x = dirs[v * 3];
    const y = dirs[v * 3 + 1];
    const z = dirs[v * 3 + 2];
    heights[v] = nBase.fbm(x * 1.6, y * 1.6, z * 1.6, 4) * bumpiness;
  }
  applyCraters(dirs, V, heights, rock, rng.range(0.45, 0.85), rng);
  const positions = new Float32Array(V * 3);
  const data = new Float32Array(V * 4);
  const reliefScale = 0.09;
  for (let v = 0; v < V; v++) {
    const x = dirs[v * 3];
    const y = dirs[v * 3 + 1];
    const z = dirs[v * 3 + 2];
    const r = 1 + heights[v] * reliefScale;
    positions[v * 3] = x * r;
    positions[v * 3 + 1] = y * r;
    positions[v * 3 + 2] = z * r;
    data[v * 4] = heights[v];
    data[v * 4 + 1] = 0;
    data[v * 4 + 2] = smoothstep(-0.1, 0.35, nMare.fbm(x * 1.2, y * 1.2, z * 1.2, 3)); // dark "maria"
    data[v * 4 + 3] = rock[v];
  }
  const ao = cavityOcclusion(heights, buildNeighbors(V, topo.indices), freq * 1.5);
  const mesh = lowPoly
    ? toFlatMesh(positions, data, ao, topo.indices)
    : { positions, normals: computeNormals(positions, topo.indices, V), data, ao, indices: topo.indices.slice() };
  return {
    mesh,
    sizeFactor: rng.range(0.65, 1.25),
    orbitFactor: rng.next(),
    inclination: rng.range(-0.3, 0.3),
    node: rng.range(0, Math.PI * 2),
    phase: rng.range(0, Math.PI * 2),
    speedFactor: rng.range(0.8, 1.2) * (rng.chance(0.15) ? -1 : 1),
  };
}
