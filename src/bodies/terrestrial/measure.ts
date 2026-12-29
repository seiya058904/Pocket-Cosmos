import { isSkyChart } from './skyChart';
import { clamp, smoothstep } from '../../core/math';
import { Rng, mixSeed } from '../../core/rng';
import { emptyFeatures, type BodyFeatures } from '../../cosmos/features';
import type { BodySpec } from '../../cosmos/spec';
import { generateTerrain } from '../../planet/generator';
import { buildIcosphere } from '../../planet/icosphere';
import { effectiveHeightScale, propScale, sanitizeParams, shapeParamsOf, sizeFrequencyFactor, type PlanetParams } from '../../planet/params';
import { placeProps, type PropPlacement } from '../../planet/props';

/**
 * Terrestrial measurements for the appraisal (docs/research/upstream-generation.md §8.5): a
 * canonical smooth mesh at a fixed frequency and a fixed prop budget, so results never depend on
 * the player's quality settings; one area-weighted pass over the mesh for surface fractions;
 * the crater catalogue replayed without the mesh. In the browser it runs in its own worker
 * (measureWorker.ts); in Node (simulation, tests) it runs directly.
 *
 * Parameters are read defensively: unknown or missing values fall back to defaults, and optional
 * parameters other workstreams may add (crystals, volcanism, city cover…) are picked up by name.
 */

export const MEASURE_VERSION = 1;
/** Canonical icosphere frequency for measurements (≈70 ms on desktop). */
export const MEASURE_FREQUENCY = 64;
/** Canonical prop budget (quality-independent). */
export const MEASURE_PROP_BUDGET = 6000;

type Raw = Record<string, unknown>;

const isObject = (x: unknown): x is Raw => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The planet parameters a terrestrial spec renders with (tolerates older/newer render layouts). */
export function planetParamsOf(spec: Pick<BodySpec, 'render' | 'seed'>): { params: PlanetParams; raw: Raw } {
  const render = isObject(spec.render) ? spec.render : {};
  const raw = isObject(render.planet) ? render.planet : isObject(render.params) ? render.params : render;
  const params = sanitizeParams(raw);
  if (typeof raw.seed !== 'number') params.seed = spec.seed >>> 0;
  return { params, raw };
}

/** First finite number among candidate keys (for parameters that may or may not exist yet). */
function optional(raw: Raw, keys: readonly string[], fallback = 0): number {
  for (const k of keys) {
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return fallback;
}

// --- Prop kinds ----------------------------------------------------------------------------------

type PropClass = 'tree' | 'shrub' | 'rock' | 'structure' | 'crystal' | 'volcano' | 'ruin' | 'flora' | 'ice';

/** Classify a prop kind by name, so kinds added later are counted without code changes. */
const PROP_CLASSES: ReadonlyArray<readonly [RegExp, PropClass]> = [
  [/^(conifer|broadleaf|jungle|palm|cactus)$|tree/, 'tree'],
  [/bush|shrub|grass/, 'shrub'],
  [/crystal|shard|geode|quartz/, 'crystal'],
  [/volcan|vent|caldera|geyser/, 'volcano'],
  [/ruin|relic|monolith/, 'ruin'],
  [/flora|fung|mushroom|xeno|alien|coral|kelp|reef|bloom/, 'flora'],
  [/^ice|glacier|serac|icicle/, 'ice'],
  [/house|tower|chapel|city|spire|sky|arcology|block|dome|habitat|building|factory|port/, 'structure'],
  [/rock|boulder|stone/, 'rock'],
];

export function propClass(kind: string): PropClass | null {
  for (const [re, cls] of PROP_CLASSES) if (re.test(kind)) return cls;
  return null;
}

interface PropCounts {
  byKind: Map<string, number>;
  byClass: Record<PropClass, number>;
  villages: number;
}

function countProps(placement: PropPlacement | null): PropCounts {
  const byClass: Record<PropClass, number> = { tree: 0, shrub: 0, rock: 0, structure: 0, crystal: 0, volcano: 0, ruin: 0, flora: 0, ice: 0 };
  const byKind = new Map<string, number>();
  if (placement) {
    for (const set of placement.sets) {
      const kind = String(set.kind);
      const n = Math.max(0, set.count | 0);
      byKind.set(kind, (byKind.get(kind) ?? 0) + n);
      const cls = propClass(kind);
      if (cls) byClass[cls] += n;
    }
  }
  return { byKind, byClass, villages: placement?.villages?.length ?? 0 };
}

// --- Geometry helpers ----------------------------------------------------------------------------

const areaCache = new Map<number, Float64Array>();

/** Each vertex's share of the sphere (⅓ of its adjacent triangles' areas), normalised to sum 1. */
function vertexWeights(frequency: number): Float64Array {
  const cached = areaCache.get(frequency);
  if (cached) return cached;
  const topo = buildIcosphere(frequency);
  const d = topo.directions;
  const idx = topo.indices;
  const w = new Float64Array(topo.vertexCount);
  let total = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3;
    const b = idx[t + 1] * 3;
    const c = idx[t + 2] * 3;
    const ux = d[b] - d[a];
    const uy = d[b + 1] - d[a + 1];
    const uz = d[b + 2] - d[a + 2];
    const vx = d[c] - d[a];
    const vy = d[c + 1] - d[a + 1];
    const vz = d[c + 2] - d[a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    w[idx[t]] += area / 3;
    w[idx[t + 1]] += area / 3;
    w[idx[t + 2]] += area / 3;
    total += area;
  }
  for (let v = 0; v < w.length; v++) w[v] /= total;
  areaCache.set(frequency, w);
  return w;
}

/** Whittaker anchors, mirroring planet/biomes.ts (names only matter for counting biomes). */
const BIOME_ANCHORS: ReadonlyArray<{ t: number; m: number; key: Biome }> = [
  { t: 0.2, m: 0.25, key: 'tundra' },
  { t: 0.3, m: 0.78, key: 'taiga' },
  { t: 0.42, m: 0.05, key: 'tundra' },
  { t: 0.55, m: 0.32, key: 'grass' },
  { t: 0.56, m: 0.72, key: 'forest' },
  { t: 0.72, m: 0.55, key: 'forest' },
  { t: 0.88, m: 0.06, key: 'desert' },
  { t: 0.68, m: 0.1, key: 'desert' },
  { t: 0.83, m: 0.36, key: 'savanna' },
  { t: 0.9, m: 0.84, key: 'jungle' },
];
type Biome = 'tundra' | 'taiga' | 'grass' | 'forest' | 'desert' | 'savanna' | 'jungle';
const BIOMES: readonly Biome[] = ['tundra', 'taiga', 'grass', 'forest', 'desert', 'savanna', 'jungle'];
/** How vegetated each climate biome looks when life is present. */
const VEGETATION: Readonly<Record<Biome, number>> = { tundra: 0.3, taiga: 0.9, grass: 0.75, forest: 1, desert: 0.05, savanna: 0.55, jungle: 1 };

function biomeOf(temp: number, moist: number): Biome {
  const score: Record<Biome, number> = { tundra: 0, taiga: 0, grass: 0, forest: 0, desert: 0, savanna: 0, jungle: 0 };
  for (const a of BIOME_ANCHORS) {
    const dt = temp - a.t;
    const dm = (moist - a.m) * 0.85;
    score[a.key] += Math.exp(-38 * (dt * dt + dm * dm));
  }
  let best: Biome = 'tundra';
  for (const b of BIOMES) if (score[b] > score[best]) best = b;
  return best;
}

/** Replay of the generator's crater catalogue (same stream and draw order as applyCraters). */
export function craterCatalog(seed: number, craters: number, size: number): Array<{ radius: number }> {
  if (craters <= 0.001) return [];
  const rng = new Rng(mixSeed(seed, 0xc4a7e5));
  const sizeScale = 1 / Math.pow(sizeFrequencyFactor(size), 0.7);
  const count = Math.round(Math.pow(craters, 1.4) * 260) + 3;
  const out: Array<{ radius: number }> = [];
  for (let i = 0; i < count; i++) {
    rng.unitVector();
    const radius = (0.025 + Math.pow(rng.next(), 3.2) * 0.3) * sizeScale;
    rng.range(-0.7, -0.35);
    out.push({ radius });
  }
  return out;
}

const sat = (x: number, k = 1.6) => 1 - Math.exp(-Math.max(0, x) * k);
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

// --- Measurement ---------------------------------------------------------------------------------

/** Measure a terrestrial body from its planet parameters (synchronous; ~100–200 ms). */
export function measurePlanet(params: PlanetParams, raw: Raw = {}): BodyFeatures {
  const p = params;
  const hasLiquid = p.liquid !== 'none';
  const shape = { ...shapeParamsOf(p, 1024), lowPoly: false };
  const terrain = generateTerrain(shape, false, MEASURE_FREQUENCY);
  const mesh = terrain.mesh;
  let placement: PropPlacement | null = null;
  try {
    placement = placeProps(mesh, p, MEASURE_PROP_BUDGET);
  } catch (err) {
    console.warn('measure: prop placement failed; measuring without props', err);
  }
  const props = countProps(placement);

  const freq = terrain.frequency;
  const topo = buildIcosphere(freq);
  const dirs = topo.directions;
  const weights = vertexWeights(freq);
  const data = mesh.data;
  const normals = mesh.normals;
  const V = topo.vertexCount;

  let ocean = 0;
  let lava = 0;
  let seaIce = 0;
  let land = 0;
  let snow = 0;
  let rock = 0;
  let beach = 0;
  let mountain = 0;
  let habit = 0;
  let tempAll = 0;
  let maxLand = -Infinity;
  const biome: Record<Biome, number> = { tundra: 0, taiga: 0, grass: 0, forest: 0, desert: 0, savanna: 0, jungle: 0 };

  const tidalLock = p.tidalLock ?? 0;
  for (let v = 0; v < V; v++) {
    const a = weights[v];
    const h = data[v * 4];
    let t0 = data[v * 4 + 1];
    let m0 = data[v * 4 + 2];
    const rk = data[v * 4 + 3];
    if (tidalLock > 0.001) {
      const sub = dirs[v * 3];
      const eyeT = clamp(0.56 + sub * 0.64, -0.25, 1.18);
      t0 = t0 + (eyeT - t0) * tidalLock;
      const twilightWet = Math.exp(-Math.pow((sub - 0.16) / 0.32, 2)) * 0.48 - smoothstep(0.60, 0.94, sub) * 0.44;
      m0 = clamp(m0 + twilightWet * tidalLock, 0, 1);
    }
    tempAll += a * (t0 + p.temperature);
    const rawElev = h - p.seaLevel;
    if (hasLiquid && rawElev < 0) {
      if (p.liquid === 'lava') lava += a;
      else {
        ocean += a;
        if (t0 + p.temperature < p.snowLine - 0.035) seaIce += a;
      }
      continue;
    }
    const elev = hasLiquid ? rawElev : Math.max(rawElev, 0.05);
    land += a;
    if (h > maxLand) maxLand = h;
    const slope = 1 - (normals[v * 3] * dirs[v * 3] + normals[v * 3 + 1] * dirs[v * 3 + 1] + normals[v * 3 + 2] * dirs[v * 3 + 2]);
    const temp = t0 + p.temperature - Math.max(elev, 0) * 0.45;
    const moist = clamp(m0 + p.humidity, 0, 1);
    const rockAmt = Math.max(smoothstep(0.09, 0.2, slope), smoothstep(0.35, 0.85, rk));
    const snowAmt = (1 - smoothstep(p.snowLine - 0.025, p.snowLine + 0.025, temp)) * (1 - 0.8 * smoothstep(0.22, 0.5, slope));
    const beachAmt = hasLiquid ? (1 - smoothstep(0.012, 0.045, elev)) * (1 - 0.7 * rockAmt) : 0;
    habit +=
      a *
      smoothstep(0.3, 0.46, temp) *
      (1 - smoothstep(0.92, 1.05, temp)) *
      smoothstep(0.14, 0.34, moist) *
      (1 - snowAmt) *
      (1 - 0.85 * rockAmt) *
      (1 - smoothstep(0.08, 0.5, elev));
    if (rk > 0.3) mountain += a;
    if (snowAmt > 0.5) snow += a;
    else if (rockAmt > 0.5) rock += a;
    else if (beachAmt > 0.5) beach += a;
    else biome[biomeOf(temp, moist)] += a;
  }

  // Life needs air and water: biome names alone come from climate (an airless rock still has a
  // "savanna" band), so living features are gated on the parameters that make them visible.
  const air = smoothstep(0.02, 0.3, p.atmoDensity);
  const wet = p.liquid === 'water' ? 1 : p.liquid === 'none' ? 0.35 : 0;
  const lifeGate = air * wet;

  const scale = propScale(p.size);
  const landSr = Math.max(1e-6, land * 4 * Math.PI);
  const trees = props.byClass.tree + props.byClass.flora;
  const treeDensity = (trees * scale * scale) / landSr;
  let climateVeg = 0;
  for (const b of BIOMES) climateVeg += biome[b] * VEGETATION[b];
  const vegetation = Math.min(land, lifeGate * climateVeg * (0.85 + 0.3 * sat(treeDensity, 2)));

  let biomeCount = 0;
  for (const b of BIOMES) if (biome[b] >= 0.012) biomeCount++;
  if (ocean >= 0.05 && p.liquid === 'water') biomeCount++;
  const biodiversity = lifeGate * clamp((biomeCount - 1) / 7, 0, 1);

  const thick = 1 - 0.5 * smoothstep(2, 3, p.atmoDensity);
  const habitability = p.liquid === 'water' ? clamp(habit / 0.22, 0, 1) * smoothstep(0.02, 0.35, p.atmoDensity) * thick : 0;

  const relief = effectiveHeightScale(shape);
  const reliefPct = land > 0 ? Math.max(0, maxLand - (hasLiquid ? p.seaLevel : terrain.minHeight)) * relief * 100 : 0;

  const catalog = craterCatalog(p.seed, p.craters, p.size);
  let coverage = 0;
  let bigCraters = 0;
  for (const c of catalog) {
    coverage += (1 - Math.cos(Math.min(c.radius, Math.PI))) / 2;
    if (c.radius > 0.15) bigCraters++;
  }

  const volcanoParam = optional(raw, ['volcanism', 'volcanoes', 'volcanic', 'lavaFlows']);
  const volcanism = clamp(sat(lava, 2.4) + 0.5 * sat(props.byClass.volcano / 12) + 0.6 * volcanoParam, 0, 1);
  const crystalParam = optional(raw, ['crystals', 'crystal', 'crystalFields']);
  const crystals = clamp(sat(props.byClass.crystal / 120) + 0.8 * crystalParam, 0, 1);

  const structures = props.byClass.structure;
  const urban = optional(raw, ['cityCover', 'urban', 'city', 'cityDensity', 'ecumenopolis']);
  const litArea = p.cityLights > 0.001 ? p.cityLights * habit : 0;
  const settlements = props.villages + optional(raw, ['cities', 'settlements']);
  const artifice = clamp(0.35 * sat(litArea / 0.1) + 0.002 * structures + 0.03 * props.byClass.ruin + urban, 0, 1);

  const iceFraction = Math.min(1, snow + seaIce);
  const rings = p.rings > 0.001 ? clamp(p.rings * (0.5 + (0.5 * (p.ringOuter - p.ringInner)) / 2.6), 0, 1) : 0;

  // Physical flavour, consistent with size and climate (and stable per seed).
  // Tiny diorama worlds read as 袖珍/小型, full-size planets as 中型/巨型 with the odd giant.
  const jitter = Math.exp(new Rng(mixSeed(p.seed, 0x5ca1e)).normal(0, 0.16));
  const radiusKm = Math.round((1600 * Math.pow(7200 / 1600, clamp(p.size, 0, 1)) * jitter) / 10) * 10;
  const density = 1 - 0.4 * iceFraction - 0.15 * ocean + 0.12 * volcanism + 0.05 * crystals;
  const massEarths = Math.pow(radiusKm / 6371, 3) * Math.max(0.3, density);
  const temperatureK = Math.round(Math.max(30, 175 + 205 * tempAll + 520 * lava));

  const f = emptyFeatures();
  f.radiusKm = radiusKm;
  f.massEarths = Math.round(massEarths * 1000) / 1000;
  f.temperatureK = temperatureK;
  f.oceanFraction = r4(ocean);
  f.landFraction = r4(land);
  f.iceFraction = r4(iceFraction);
  f.vegetation = r4(vegetation);
  f.biodiversity = r4(biodiversity);
  f.habitability = r4(habitability);
  f.relief = r4(clamp(reliefPct / 14, 0, 1));
  f.craters = r4(sat(coverage, 1.2));
  f.volcanism = r4(volcanism);
  f.crystals = r4(crystals);
  f.atmosphere = r4(clamp(p.atmoDensity / 2, 0, 1));
  f.clouds = r4(clamp(p.cloudCoverage * p.cloudOpacity, 0, 1));
  f.settlements = settlements;
  f.artifice = r4(artifice);
  f.luminosity = 0;
  f.gasReserve = 0;
  f.exotic = r4(clamp(optional(raw, ['exotic', 'anomaly']), 0, 1));
  f.rings = r4(rings);
  f.moons = Math.max(0, Math.round(p.moons));
  f.extra = {
    trees,
    rocks: props.byClass.rock,
    houses: props.byKind.get('house') ?? 0,
    towers: props.byKind.get('tower') ?? 0,
    structures,
    villages: props.villages,
    volcanoes: props.byClass.volcano,
    crystalProps: props.byClass.crystal,
    ruins: props.byClass.ruin,
    flora: props.byClass.flora,
    iceProps: props.byClass.ice,
    craterCount: catalog.length,
    bigCraters,
    reliefPct: r4(reliefPct),
    mountainFraction: r4(mountain),
    rockFraction: r4(rock),
    snowFraction: r4(snow),
    seaIceFraction: r4(seaIce),
    beachFraction: r4(beach),
    lavaFraction: r4(lava),
    desertFraction: r4(biome.desert),
    biomes: biomeCount,
    habitableRaw: r4(habit),
    litArea: r4(litArea),
    treeDensity: r4(treeDensity),
  };
  return f;
}

/** Measure from a spec's render data (what the worker runs). */
export function measureRender(render: unknown, seed: number): BodyFeatures {
  const { params, raw } = planetParamsOf({ render: (isObject(render) ? render : {}) as Record<string, unknown>, seed });
  const f = measurePlanet(params, raw);
  if (isObject(render) && isSkyChart(render.sky)) {
    const { style, islands } = render.sky;
    f.exotic = r4(Math.min(1,.43+islands.length*.01));
    f.extra = { ...f.extra, islands: islands.length, falls: islands.reduce((s,i)=>s+i.streams,0) };
    if (style === 'hanging_gardens') {
      f.artifice = Math.max(.18,f.artifice);
      f.settlements += islands.length;
    }
  }
  return f;
}

// --- Worker client -------------------------------------------------------------------------------

export interface MeasureJob {
  id: number;
  render: unknown;
  seed: number;
}

export interface MeasureJobResult {
  id: number;
  ok: boolean;
  features?: BodyFeatures;
  error?: string;
}

// The canonical mesh normally finishes far sooner, including on mobile. A dead worker
// should fall back instead of holding the playing sequence at its appraisal gate forever.
const MEASURE_WORKER_TIMEOUT = 15_000;
const FEATURE_KEYS = Object.keys(emptyFeatures()) as Array<keyof BodyFeatures>;

function completeFeatures(value: unknown): boolean {
  return isObject(value) && FEATURE_KEYS.every((key) => Number.isFinite(value[key]))
    && (value.extra === undefined || (isObject(value.extra) && Object.values(value.extra).every(Number.isFinite)));
}
let worker: Worker | null = null;
let workerBroken = false;
let nextJob = 1;
const inflight = new Map<number, {
  resolve: (f: BodyFeatures) => void;
  reject: (e: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}>();

function failWorker(w: Worker, reason: unknown): void {
  if (worker !== w) return;
  worker = null;
  workerBroken = true;
  w.onmessage = null;
  w.onerror = null;
  w.onmessageerror = null;
  w.terminate();
  const err = reason instanceof Error ? reason : new Error(String(reason));
  for (const job of inflight.values()) {
    clearTimeout(job.timeout);
    job.reject(err);
  }
  inflight.clear();
}

function measureWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL('./measureWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<MeasureJobResult>) => {
      if (worker !== w) return;
      if (!data || typeof data.id !== 'number' || typeof data.ok !== 'boolean') {
        failWorker(w, 'Invalid measurement worker response');
        return;
      }
      const job = inflight.get(data.id);
      if (!job) return;
      if (data.ok && !completeFeatures(data.features)) {
        failWorker(w, 'Incomplete measurement worker response');
        return;
      }
      inflight.delete(data.id);
      clearTimeout(job.timeout);
      if (data.ok && data.features) job.resolve(data.features);
      else job.reject(new Error(data.error ?? 'measurement failed'));
    };
    w.onerror = (e) => {
      e.preventDefault();
      failWorker(w, e.message);
    };
    w.onmessageerror = () => failWorker(w, 'Could not read the measurement worker response');
    worker = w;
    return w;
  } catch (err) {
    console.warn('Measure worker unavailable; measuring on the main thread', err);
    workerBroken = true;
    return null;
  }
}

function inBrowser(): boolean {
  return typeof Worker !== 'undefined' && typeof window !== 'undefined';
}

/** Pre-spawn the browser measurement worker behind the loader so the first opening does not stall on worker boot. */
export function warmMeasureWorker(): void {
  if (inBrowser()) measureWorker();
}

/**
 * The terrestrial family's `measure`: deterministic and quality-independent. Browser: in a worker
 * (falls back to the main thread if workers fail). Node: directly.
 */
export async function measureTerrestrial(spec: BodySpec): Promise<BodyFeatures> {
  if (inBrowser()) {
    const w = measureWorker();
    if (w) {
      try {
        return await new Promise<BodyFeatures>((resolve, reject) => {
          const id = nextJob++;
          const timeout = setTimeout(() => failWorker(w, 'Measurement worker timed out'), MEASURE_WORKER_TIMEOUT);
          inflight.set(id, { resolve, reject, timeout });
          try {
            w.postMessage({ id, render: spec.render, seed: spec.seed } satisfies MeasureJob);
          } catch (err) {
            failWorker(w, err);
          }
        });
      } catch (err) {
        console.warn('Worker measurement failed; retrying on the main thread', err);
      }
    }
  }
  return measureRender(spec.render, spec.seed);
}
