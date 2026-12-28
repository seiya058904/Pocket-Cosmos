/**
 * Terrestrial archetype generators: deterministic build(seed, grade) → planet parameters, traits
 * and civilisation stage. Each archetype has several sub-variants (rarer ones at higher grades),
 * harmonious palettes derived from one hue per world, sizes from tiny dioramas to large planets,
 * and grade-dependent richness (more traits, higher civilisation, more spectacular features).
 */
import { clamp, hexToSrgb, hslToHex } from '../../core/math';
import { Rng, mixSeed } from '../../core/rng';
import type { BuiltBody } from '../../cosmos/archetypes';
import type { ArchetypeId, Grade } from '../../cosmos/spec';
import { planetName } from '../../planet/names';
import { DEFAULT_PARAMS, sanitizeParams, type PlanetParams } from '../../planet/params';
import { buildSkyChart, type SkyStyle } from './skyChart';

type P = PlanetParams;
type Weights = Array<[string, number]>;

export interface WorldCtx {
  rng: Rng;
  grade: Grade;
  p: P;
  traits: string[];
  variant: string;
}

// --- colour helpers -------------------------------------------------------------------------------

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToSrgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

const hsl = (h: number, s: number, l: number): string => hslToHex(h, clamp(s, 0, 1), clamp(l, 0, 1));

/** Shift a colour in HSL (degrees, multiplicative saturation, additive lightness). */
function shift(hex: string, dh: number, sMul = 1, dl = 0): string {
  const [h, s, l] = toHsl(hex);
  return hsl(h + dh, s * sMul, l + dl);
}

const BIOME_KEYS = ['cTundra', 'cTaiga', 'cGrass', 'cForest', 'cDesert', 'cSavanna', 'cJungle'] as const;

/** Rotate the biome palette (and optionally sand/rock/sea) by one hue offset: stays harmonious. */
function hueShift(p: P, dh: number, keys: readonly (keyof P)[] = BIOME_KEYS): void {
  for (const k of keys) (p as unknown as Record<string, string>)[k as string] = shift(p[k] as string, dh);
}

function pick(rng: Rng, weights: Weights): string {
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let r = rng.next() * total;
  for (const [id, w] of weights) {
    r -= w;
    if (r <= 0) return id;
  }
  return weights[weights.length - 1][0];
}

/** World size: tiny dioramas (big props, chunky relief) … large planets. */
function pickSize(rng: Rng, tiny: number, small: number, large: number): number {
  const k = pick(rng, [
    ['t', tiny],
    ['s', small],
    ['l', large],
  ]);
  return k === 't' ? rng.range(0, 0.12) : k === 's' ? rng.range(0.22, 0.5) : rng.range(0.62, 1);
}

function start(arch: ArchetypeId, seed: number, grade: Grade, salt: number): WorldCtx {
  const rng = new Rng(mixSeed(seed, salt));
  const p: P = {
    ...DEFAULT_PARAMS,
    seed,
    name: planetName(seed),
    preset: arch,
    moons: 0,
    aurora: 0,
    cityLights: 0,
    rings: 0,
  };
  p.axialTilt = rng.chance(0.08) ? rng.range(40, 75) : rng.range(4, 30);
  p.spinSpeed = rng.range(0.16, 0.32);
  p.sunAzimuth = rng.range(52, 78);
  p.sunElevation = rng.range(4, 22);
  p.continentScale *= rng.range(0.75, 1.3);
  p.mountainHeight *= rng.range(0.75, 1.25);
  p.mountainScale *= rng.range(0.75, 1.3);
  p.roughness *= rng.range(0.8, 1.2);
  p.warp *= rng.range(0.7, 1.4);
  p.cloudScale *= rng.range(0.85, 1.2);
  p.cloudStorms = rng.range(0.15, 0.85);
  return { rng, grade, p, traits: [], variant: '' };
}

/** Tiny worlds get chunkier relief and puffy clouds; large ones a cloud layer. */
function shapeBySize(c: WorldCtx, size: number, puffsBelow = 0.35): void {
  const { p, rng } = c;
  p.size = size;
  p.heightScale = size < 0.15 ? rng.range(0.058, 0.076) : size < 0.55 ? rng.range(0.045, 0.06) : rng.range(0.036, 0.05);
  if (size < puffsBelow) {
    p.cloudStyle = 'puffs';
    p.cloudAltitude = rng.range(0.15, 0.18);
    p.cloudCoverage = rng.range(0.32, 0.48);
  } else {
    p.cloudStyle = 'layer';
    p.cloudCoverage = rng.range(0.38, 0.55);
  }
}

/** One or no moon by default (more come only with the moon traits). */
function defaultMoons(c: WorldCtx, chance = 0.5): void {
  if (c.rng.chance(chance)) {
    c.p.moons = 1;
    c.p.moonSize = c.rng.range(0.1, 0.2);
  }
}

// --- civilisation -------------------------------------------------------------------------------

const CIV_ROOF = ['#c8573c', '#c8573c', '#c8573c', '#9a4a3a', '#5a6878', '#46566a'];
const CIV_LIGHT = ['#ffb04f', '#ffb04f', '#ffb04f', '#ffb85c', '#ffd9a0', '#cfe8ff'];

/** Settlements by stage: tribal huts → villages → towns → cities → orbital civilisation. */
export function applyCiv(c: WorldCtx, civ: number): number {
  const p = c.p;
  p.civ = civ;
  if (civ <= 0) {
    p.houses = 0;
    p.cityLights = 0;
    p.orbital = 0;
    return 0;
  }
  p.houses = [0, 0.32, 0.55, 0.68, 0.82, 0.92][civ];
  p.cityLights = civ >= 4 ? 0.7 : civ === 3 ? 0.35 : 0;
  p.orbital = civ >= 5 ? 1 : 0;
  p.cRoof = shift(CIV_ROOF[civ], c.rng.range(-12, 12));
  p.cCity = CIV_LIGHT[civ];
  return civ;
}

/** Civilisation stage from a per-grade weight table. */
function rollCiv(c: WorldCtx, table: ReadonlyArray<ReadonlyArray<[number, number]>>): number {
  const row = table[c.grade];
  const total = row.reduce((s, [, w]) => s + w, 0);
  let r = c.rng.next() * total;
  for (const [civ, w] of row) {
    r -= w;
    if (r <= 0) return civ;
  }
  return row[row.length - 1][0];
}

// --- traits -------------------------------------------------------------------------------------

const hasWater = (p: P) => p.liquid === 'water' && p.seaLevel > -0.25;
const hasLand = (p: P) => p.liquid === 'none' || p.seaLevel < 0.5;

/** Make a trait visible on the body; false if it cannot be (then it is not awarded). */
const TRAIT_APPLY: Record<string, (c: WorldCtx) => boolean> = {
  rings(c) {
    const { p, rng } = c;
    p.rings = rng.range(0.6, 0.92);
    p.ringInner = rng.range(1.38, 1.62);
    p.ringOuter = p.ringInner + rng.range(0.55, 1.05) + (c.grade >= 3 ? 0.2 : 0);
    const icy = p.temperature < -0.2 || rng.chance(0.25);
    p.cRing1 = icy ? shift('#dfe9f2', rng.range(-15, 15)) : shift(p.cSand, rng.range(-18, 18), 0.65, 0.04);
    p.cRing2 = icy ? shift('#9fb2c8', rng.range(-20, 20)) : shift(p.cRock, rng.range(-25, 25), 0.8);
    return true;
  },
  twin_moons(c) {
    c.p.moons = 2;
    c.p.moonSize = c.rng.range(0.1, 0.17);
    return true;
  },
  moon_swarm(c) {
    c.p.moons = c.grade >= 3 || c.rng.chance(0.5) ? 4 : 3;
    c.p.moonSize = c.rng.range(0.08, 0.13);
    return true;
  },
  aurora(c) {
    if (c.p.atmoDensity < 0.3) return false;
    c.p.aurora = c.rng.range(0.9, 1);
    c.p.cAurora = c.rng.pick(['#36ffa0', '#5dffb0', '#ff4fd8', '#7f9bff', '#3dffe0']);
    return true;
  },
  biolume(c) {
    if (!hasWater(c.p)) return false;
    c.p.shoreGlow = 1;
    c.p.oceanGlow = c.rng.range(0.18, 0.32);
    c.p.cGlow = c.rng.pick(['#3dfff0', '#5dffb0', '#7fb8ff', '#c07bff']);
    return true;
  },
  volcanoes(c) {
    if (!hasLand(c.p)) return false;
    c.p.volcanoes = Math.max(c.p.volcanoes, c.rng.range(0.55, 0.9));
    c.p.volcanism = Math.max(c.p.volcanism, c.rng.range(0.15, 0.35));
    return true;
  },
  crystals(c) {
    if (!hasLand(c.p)) return false;
    c.p.crystals = Math.max(c.p.crystals, c.rng.range(0.5, 0.85));
    if (c.p.preset !== 'crystal') {
      c.p.cCrystal = c.rng.pick(['#b48cff', '#8fe8ff', '#7dffb5', '#ff9be0']);
      c.p.cGlow = shift(c.p.cCrystal, 25, 1.1, 0.08);
    }
    return true;
  },
  ruins(c) {
    if (!hasLand(c.p)) return false;
    c.p.ruins = c.rng.range(0.55, 1);
    return true;
  },
  cyclone(c) {
    const p = c.p;
    if (p.atmoDensity < 0.4) return false;
    p.cloudStyle = 'layer';
    p.cloudCoverage = Math.max(p.cloudCoverage, 0.42);
    p.cloudOpacity = Math.max(p.cloudOpacity, 0.85);
    p.cloudStorms = Math.max(p.cloudStorms, 0.6);
    p.greatStorm = 1;
    return true;
  },
  iris_clouds(c) {
    const p = c.p;
    if (p.atmoDensity < 0.4) return false;
    p.cloudStyle = 'layer';
    p.cloudCoverage = Math.max(p.cloudCoverage, 0.42);
    p.cirrus = Math.max(p.cirrus, 0.35);
    p.iridescence = c.rng.range(0.85, 1);
    return true;
  },
  reefs(c) {
    if (!hasWater(c.p) || c.p.temperature < -0.15) return false;
    c.p.reefs = 1;
    c.p.oceanClarity = Math.max(c.p.oceanClarity, 0.8);
    return true;
  },
  glow_flora(c) {
    if (!hasLand(c.p) || c.p.trees < 0.3) return false;
    c.p.alienFlora = Math.max(c.p.alienFlora, c.rng.range(0.35, 0.6));
    if (c.p.preset !== 'xeno') c.p.cGlow = c.rng.pick(['#7fffd0', '#9dff6a', '#ff7ae6', '#7fd8ff']);
    return true;
  },
  ice_spires(c) {
    if (c.p.temperature > -0.1) return false;
    c.p.iceSpires = Math.max(c.p.iceSpires, c.rng.range(0.8, 1));
    return true;
  },
};

const TRAIT_COUNT: ReadonlyArray<(rng: Rng) => number> = [
  (r) => (r.chance(0.3) ? 1 : 0),
  () => 1,
  (r) => (r.chance(0.5) ? 2 : 1),
  (r) => (r.chance(0.5) ? 3 : 2),
  (r) => (r.chance(0.5) ? 4 : 3),
];

/** Award traits from a weighted pool (already-forced traits count towards the total). */
function rollTraits(c: WorldCtx, pool: Weights): void {
  const want = TRAIT_COUNT[c.grade](c.rng);
  const left = pool.filter(([id]) => !c.traits.includes(id));
  // Moon traits exclude each other.
  while (c.traits.length < want && left.length > 0) {
    const id = pick(c.rng, left);
    left.splice(left.findIndex(([x]) => x === id), 1);
    if ((id === 'twin_moons' && c.traits.includes('moon_swarm')) || (id === 'moon_swarm' && c.traits.includes('twin_moons'))) continue;
    if (TRAIT_APPLY[id]?.(c)) c.traits.push(id);
  }
}

function force(c: WorldCtx, id: string): void {
  if (!c.traits.includes(id) && TRAIT_APPLY[id]?.(c)) c.traits.push(id);
}

function finish(c: WorldCtx): BuiltBody {
  const civ = Math.round(c.p.civ);
  return { render: { planet: sanitizeParams(c.p), variant: c.variant }, traits: c.traits, civ };
}

/** Variant table with a minimum grade per entry. */
function pickVariant(c: WorldCtx, table: Array<[string, number, number?]>): string {
  return pick(
    c.rng,
    table.filter(([, , g]) => (g ?? 0) <= c.grade).map(([id, w]) => [id, w]),
  );
}

// --- archetypes ---------------------------------------------------------------------------------

const VERDANT_CIV: Array<Array<[number, number]>> = [
  [[0, 3], [1, 3], [2, 3]],
  [[1, 2], [2, 4], [3, 1]],
  [[1, 1], [2, 3], [3, 3]],
  [[2, 1], [3, 3], [4, 2]],
  [[3, 1], [4, 3], [5, 3]],
];

export function buildVerdant(seed: number, grade: Grade): BuiltBody {
  const c = start('verdant', seed, grade, 0x7e4d);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['temperate', 5],
    ['diorama', 3.5],
    ['tropical', 3],
    ['savanna', 2],
    ['autumn', 2],
    ['highland', 2],
    ['toybox', 0.8],
    ['blossom', 1.6, 2],
  ]);
  Object.assign(p, {
    cGrass: '#7cc95a',
    cForest: '#3f9a3f',
    cTaiga: '#2e7048',
    cJungle: '#2f8a3a',
    cSavanna: '#b9c060',
    cDesert: '#e6cf8a',
    cTundra: '#9fb08a',
    cSand: '#f3e2ae',
    cRock: '#9a8f86',
    cShallow: '#4fe0f0',
    cDeep: '#2a6fd0',
  });
  const v = c.variant;
  shapeBySize(c, v === 'diorama' || v === 'toybox' ? rng.range(0, 0.1) : v === 'blossom' ? rng.range(0, 0.4) : pickSize(rng, 3, 3, 4));
  p.seaLevel = rng.range(0.0, 0.14);
  p.temperature = rng.range(-0.04, 0.1);
  p.humidity = rng.range(0.05, 0.25);
  p.snowLine = rng.range(0.08, 0.13);
  p.trees = rng.range(0.7, 0.9);
  p.rocks = rng.range(0.2, 0.35);
  p.foam = 0.8;
  if (v === 'tropical') {
    Object.assign(p, { cJungle: '#1f8a3c', cForest: '#2fa04a', cGrass: '#8fd15a', cSand: '#fff0c4', cShallow: '#3ff0e0', cDeep: '#1b5fc4' });
    p.temperature = rng.range(0.2, 0.3);
    p.humidity = rng.range(0.28, 0.4);
    p.seaLevel = rng.range(0.12, 0.24);
    p.oceanClarity = 0.85;
    p.snowLine = 0.02;
  } else if (v === 'savanna') {
    Object.assign(p, { cGrass: '#c9c25a', cSavanna: '#d8b25a', cForest: '#7a9a3a', cJungle: '#5f8a30', cDesert: '#e8c27a' });
    p.temperature = rng.range(0.22, 0.32);
    p.humidity = rng.range(-0.2, -0.08);
    p.trees = rng.range(0.45, 0.6);
    p.cSky = '#6a9cff';
  } else if (v === 'autumn') {
    Object.assign(p, { cForest: '#c8641e', cGrass: '#cfa43c', cTaiga: '#9a3a22', cJungle: '#b8501e', cSavanna: '#c8a050', cTundra: '#a89a78' });
    p.temperature = rng.range(-0.06, 0.02);
    p.trees = rng.range(0.8, 0.95);
  } else if (v === 'highland') {
    p.mountainHeight = rng.range(1.2, 1.5);
    p.mountainScale = rng.range(1.9, 2.6);
    p.terraces = rng.range(0.2, 0.45);
    p.heightScale *= 1.3;
    p.snowLine = rng.range(0.15, 0.2);
    p.seaLevel = rng.range(-0.08, 0.04);
  } else if (v === 'toybox') {
    p.lowPoly = true;
    p.detail = rng.range(0.18, 0.28);
    p.heightScale = 0.07;
    p.waves = 0;
    p.foam = 0.3;
    p.cloudStyle = 'layer';
    p.cloudCoverage = 0.3;
  } else if (v === 'blossom') {
    Object.assign(p, { cForest: '#ef8fbf', cGrass: '#a3d97a', cJungle: '#e07aa8', cTaiga: '#c86a9a', cSavanna: '#e9c4d6', cSand: '#fbe8e0' });
    p.cSky = '#8a9bff';
    p.cShallow = '#6fe8f0';
  }
  if (v === 'autumn') {
    p.terraces = Math.max(p.terraces, 0.34);
    p.roughness = Math.max(p.roughness, 0.65);
  } else if (v === 'blossom') {
    p.oceanShelves = 0.52;
    p.trees = Math.max(p.trees, 0.86);
    p.cloudStyle = 'puffs';
  }
  if (v !== 'blossom') hueShift(p, rng.normal(0, 6));
  defaultMoons(c);
  const civ = applyCiv(c, rollCiv(c, VERDANT_CIV));
  if (civ >= 4) p.trees *= 0.8;
  rollTraits(c, [
    ['rings', 3],
    ['twin_moons', 3],
    ['moon_swarm', 1.5],
    ['aurora', 2],
    ['biolume', 1],
    ['ruins', 2],
    ['cyclone', 1],
    ['iris_clouds', 1.5],
    ['reefs', 1.5],
    ['glow_flora', 0.8],
    ['volcanoes', 0.8],
    ['crystals', 0.6],
  ]);
  return finish(c);
}

export function buildOcean(seed: number, grade: Grade): BuiltBody {
  const c = start('ocean', seed, grade, 0x0ce4);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['archipelago', 5],
    ['atoll', 3],
    ['storm', 2],
    ['pelagic', 2, 1],
    ['glowsea', 2, 2],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 3, 3, 4));
  const sea = rng.range(185, 200);
  Object.assign(p, {
    cJungle: '#2f9a4a',
    cForest: '#3fae4f',
    cGrass: '#8fd15a',
    cSavanna: '#c9cf6a',
    cSand: '#fff0c4',
    cRock: '#a69a8c',
    cShallow: hsl(sea - 10, 0.82, 0.58),
    cDeep: hsl(sea + 22, 0.82, 0.24),
  });
  p.seaLevel = rng.range(0.3, 0.4);
  p.continentScale = rng.range(1.6, 2.3);
  p.warp = rng.range(0.7, 1.1);
  p.mountainHeight = rng.range(0.35, 0.6);
  p.temperature = rng.range(0.1, 0.25);
  p.humidity = rng.range(0.25, 0.4);
  p.snowLine = 0.04;
  p.oceanClarity = rng.range(0.72, 0.9);
  p.oceanShelves = v === 'atoll' ? 0.92 : v === 'pelagic' ? 0.42 : 0.68;
  p.foam = 0.9;
  p.trees = rng.range(0.75, 0.9);
  p.rocks = 0.2;
  if (v === 'atoll') {
    p.seaLevel = rng.range(0.36, 0.44);
    p.craters = rng.range(0.3, 0.45);
    p.mountainHeight = 0.25;
    p.oceanClarity = 0.92;
    p.cShallow = hsl(sea - 18, 0.85, 0.62);
  } else if (v === 'storm') {
    p.cloudStyle = 'layer';
    p.cloudCoverage = rng.range(0.6, 0.7);
    p.cloudStorms = rng.range(0.8, 1);
    p.waves = 1;
    p.cDeep = hsl(sea + 28, 0.7, 0.16);
    p.cShallow = hsl(sea, 0.55, 0.45);
  } else if (v === 'pelagic') {
    p.seaLevel = rng.range(0.6, 0.78);
    p.size = Math.max(p.size, 0.5);
    p.cloudStyle = 'layer';
  } else if (v === 'glowsea') {
    p.cDeep = hsl(sea + 30, 0.85, 0.11);
    p.cShallow = hsl(sea - 5, 0.6, 0.36);
  }
  hueShift(p, rng.normal(0, 5));
  defaultMoons(c, 0.55);
  applyCiv(
    c,
    rollCiv(c, [
      [[0, 4], [1, 3], [2, 2]],
      [[1, 3], [2, 3]],
      [[1, 1], [2, 3], [3, 2]],
      [[2, 2], [3, 3], [4, 1]],
      [[3, 2], [4, 3], [5, 1]],
    ]),
  );
  if (v === 'atoll') force(c, 'reefs');
  if (v === 'glowsea') force(c, 'biolume');
  rollTraits(c, [
    ['reefs', 3],
    ['biolume', 2],
    ['cyclone', v === 'storm' ? 6 : 1.5],
    ['iris_clouds', 1.5],
    ['twin_moons', 3],
    ['moon_swarm', 1.5],
    ['rings', 2.5],
    ['aurora', 1],
    ['ruins', 0.6],
  ]);
  return finish(c);
}

export function buildGlacier(seed: number, grade: Grade): BuiltBody {
  const c = start('glacier', seed, grade, 0x91ac);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['frozensea', 4],
    ['iceshelf', 3],
    ['thaw', 3],
    ['snowglobe', 3],
    ['crystalice', 1.2, 2],
  ]);
  const v = c.variant;
  shapeBySize(c, v === 'snowglobe' ? rng.range(0, 0.1) : pickSize(rng, 2, 3, 4));
  Object.assign(p, {
    cShallow: '#7fd6e6',
    cDeep: '#1b4b7a',
    cTundra: '#a9b7b5',
    cTaiga: '#3f6f5a',
    cGrass: '#9fb58a',
    cForest: '#4f7d6a',
    cDesert: '#d8d2c4',
    cSavanna: '#bfc0a6',
    cJungle: '#3f6f5a',
    cRock: '#6f7a88',
    cSand: '#dfe6ea',
    cSnow: '#f4f9ff',
    cSky: '#7fb8ff',
    cirrus: 0.3,
  });
  p.mountainHeight = rng.range(0.8, 1.2);
  p.trees = rng.range(0.3, 0.5);
  p.rocks = 0.3;
  p.glacialRelief = v === 'iceshelf' ? 0.86 : v === 'snowglobe' ? 0.25 : v === 'thaw' ? 0.38 : 0.62;
  if (v === 'frozensea') {
    p.temperature = rng.range(-0.44, -0.36);
    p.snowLine = rng.range(0.28, 0.33);
    p.seaLevel = rng.range(0.12, 0.2);
    p.iceSpires = rng.range(0.4, 0.6);
    p.trees = 0.25;
  } else if (v === 'iceshelf') {
    p.temperature = rng.range(-0.34, -0.28);
    p.snowLine = rng.range(0.22, 0.26);
    p.seaLevel = rng.range(0.0, 0.06);
    p.mountainHeight = rng.range(1.0, 1.3);
    p.iceSpires = rng.range(0.3, 0.5);
  } else if (v === 'thaw') {
    p.temperature = rng.range(-0.18, -0.12);
    p.snowLine = rng.range(0.13, 0.16);
    p.seaLevel = rng.range(0.05, 0.12);
    p.iceSpires = rng.range(0.4, 0.6);
    p.trees = rng.range(0.65, 0.8);
  } else if (v === 'snowglobe') {
    p.temperature = rng.range(-0.32, -0.26);
    p.snowLine = 0.3;
    p.trees = rng.range(0.85, 0.95);
    Object.assign(p, { cTaiga: '#2e6048', cForest: '#3a6a4a', cTundra: '#c8d6d8' });
  } else {
    p.temperature = -0.4;
    p.snowLine = 0.3;
    p.seaLevel = 0.12;
    p.crystalTerrain = 0.3;
    p.crystals = 0.45;
    p.cCrystal = '#bff4ff';
    p.cGlow = '#7fe8ff';
  }
  hueShift(p, rng.normal(0, 8), [...BIOME_KEYS, 'cShallow', 'cDeep', 'cSky']);
  defaultMoons(c);
  applyCiv(
    c,
    v === 'crystalice'
      ? 0
      : rollCiv(c, [
          [[0, 5], [1, 2], [2, 1]],
          [[0, 2], [1, 3], [2, 2]],
          [[1, 2], [2, 3], [3, 1]],
          [[2, 3], [3, 2]],
          [[2, 2], [3, 2], [4, 1]],
        ]),
  );
  rollTraits(c, [
    ['aurora', 4],
    ['rings', 2.5],
    ['twin_moons', 2],
    ['moon_swarm', 1],
    ['ice_spires', 2],
    ['crystals', 1],
    ['ruins', 0.8],
    ['iris_clouds', 1],
    ['cyclone', 0.6],
  ]);
  return finish(c);
}

const LAVA_DARK = {
  cTundra: '#2b2522',
  cTaiga: '#231e1c',
  cGrass: '#3a2f2a',
  cForest: '#2a2320',
  cDesert: '#4a3a30',
  cSavanna: '#3d322a',
  cJungle: '#2e2622',
  cRock: '#1c1817',
  cSand: '#3b2a22',
  cSnow: '#5b4c45',
};

export function buildLava(seed: number, grade: Grade): BuiltBody {
  const c = start('lava', seed, grade, 0x1a7a);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['islands', 4],
    ['magmasea', 3],
    ['crust', 3],
    ['obsidian', 1.2, 2],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 2, 3, 4), 0.2);
  Object.assign(p, LAVA_DARK, {
    liquid: 'lava',
    cShallow: '#ffcf3a',
    cDeep: '#ff3d00',
    atmoDensity: rng.range(0.9, 1.2),
    cSky: '#ff6a3d',
    haze: 0.8,
    cHaze: '#ff9a5a',
    cloudStyle: 'layer',
    cloudCoverage: rng.range(0.22, 0.36),
    cloudOpacity: 0.8,
    cCloud: '#6a5a54',
    cirrus: 0,
    cloudShadows: 0.5,
    snowLine: 0,
    temperature: 0.35,
    mountainHeight: rng.range(0.9, 1.25),
    mountainScale: rng.range(2.0, 2.8),
    roughness: 0.75,
    warp: rng.range(0.8, 1.2),
    craters: rng.range(0.1, 0.3),
    rocks: 0.35,
  } as Partial<P>);
  p.calderaRelief = v === 'islands' ? 0.9 : v === 'magmasea' ? 0.55 : v === 'crust' ? 0.72 : 0.45;
  if (v === 'islands') {
    p.seaLevel = rng.range(0.02, 0.12);
    p.volcanoes = rng.range(0.55, 0.8);
    p.volcanism = 0.25;
  } else if (v === 'magmasea') {
    p.seaLevel = rng.range(0.26, 0.4);
    p.volcanoes = 0.35;
    p.cShallow = '#fff07a';
  } else if (v === 'crust') {
    p.seaLevel = rng.range(-0.28, -0.16);
    p.volcanism = rng.range(0.75, 0.95);
    p.volcanoes = 0.35;
    p.atmoDensity = 0.6;
    p.cRock = '#241a17';
  } else {
    // Obsidian glass and exotic, cooler-burning lava.
    const hot = rng.pick([['#ff8af0', '#9a1fff'], ['#8ff8ff', '#1f6bff'], ['#b0ff6a', '#1fa83a']]);
    p.cShallow = hot[0];
    p.cDeep = hot[1];
    p.seaLevel = rng.range(0.05, 0.15);
    p.crystals = 0.5;
    p.cCrystal = '#2a2236';
    p.cGlow = hot[0];
    p.cSky = shift(hot[1], 0, 0.6, 0.2);
    p.cHaze = shift(hot[0], 0, 0.6, 0.1);
    p.volcanoes = 0.4;
  }
  p.cRing1 = '#6a5048';
  defaultMoons(c, 0.4);
  applyCiv(c, 0);
  rollTraits(c, [
    ['twin_moons', 2],
    ['moon_swarm', 1.5],
    ['rings', 2],
    ['crystals', v === 'obsidian' ? 0 : 1.2],
    ['cyclone', 0.8],
  ]);
  return finish(c);
}

export function buildDesert(seed: number, grade: Grade): BuiltBody {
  const c = start('desert', seed, grade, 0xde5e);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['dunes', 4],
    ['mesa', 3],
    ['oasis', 3],
    ['saltflat', 1.5],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 2, 3, 4), 0.25);
  Object.assign(p, {
    cDesert: '#e6a85c',
    cSavanna: '#d29a55',
    cGrass: '#c9a35a',
    cForest: '#a7894a',
    cJungle: '#8f7a3f',
    cTundra: '#cfae7e',
    cTaiga: '#b0905a',
    cRock: '#a0604a',
    cSand: '#efcf96',
    cSnow: '#fff3e6',
    cShallow: '#2fc4a8',
    cDeep: '#14566a',
    atmoDensity: rng.range(0.6, 0.85),
    atmoHeight: 0.18,
    cSky: '#e8a46a',
    haze: 0.6,
    cHaze: '#ffd9a8',
    cloudCoverage: rng.range(0.04, 0.12),
    cirrus: 0.15,
    cCloud: '#fff1e0',
    temperature: rng.range(0.3, 0.4),
    humidity: rng.range(-0.62, -0.48),
    snowLine: 0.02,
    trees: 0.25,
    rocks: 0.12,
  } as Partial<P>);
  p.cloudStyle = 'layer';
  if (v === 'dunes') {
    p.liquid = 'none';
    p.seaLevel = -0.3;
    p.dunes = rng.range(0.8, 1);
    p.mountainHeight = rng.range(0.4, 0.7);
  } else if (v === 'mesa') {
    p.liquid = 'none';
    p.seaLevel = -0.2;
    p.terraces = rng.range(0.6, 0.85);
    p.mountainHeight = rng.range(1.0, 1.3);
    p.mountainScale = rng.range(2.1, 2.7);
    p.craters = rng.range(0.05, 0.12);
    p.dunes = 0.4;
    Object.assign(p, { cDesert: '#c1623a', cSavanna: '#b5572f', cGrass: '#a65a3a', cForest: '#8a4a33', cTundra: '#9a6a55', cTaiga: '#7a4a3a', cJungle: '#7a3f2a', cRock: '#7a3a26', cSand: '#d9875a' });
    p.cSky = '#e8b07a';
  } else if (v === 'oasis') {
    p.seaLevel = rng.range(-0.3, -0.18);
    p.humidity = rng.range(-0.42, -0.32);
    p.dunes = rng.range(0.5, 0.7);
    p.trees = 0.7;
    p.cJungle = '#3f8a3a';
    p.cGrass = '#a9b85a';
  } else {
    p.liquid = 'none';
    p.seaLevel = -0.3;
    p.heightScale *= 0.6;
    p.mountainHeight = 0.35;
    p.dunes = 0.35;
    Object.assign(p, { cDesert: '#f2e6dc', cSavanna: '#e8d4cc', cGrass: '#ddd0c4', cTundra: '#eadfd6', cSand: '#fbf3ec', cRock: '#b89a9a' });
    p.cSky = '#f0c0d0';
    p.cHaze = '#fff0f4';
  }
  hueShift(p, rng.normal(0, 7), [...BIOME_KEYS, 'cRock', 'cSand']);
  defaultMoons(c, 0.5);
  applyCiv(
    c,
    rollCiv(c, [
      [[0, 5], [1, 2], [2, 1]],
      [[0, 2], [1, 2], [2, 2]],
      [[1, 2], [2, 2], [3, 1]],
      [[2, 2], [3, 2], [4, 1]],
      [[3, 2], [4, 2]],
    ]),
  );
  rollTraits(c, [
    ['ruins', 4],
    ['twin_moons', 3],
    ['rings', 2],
    ['cyclone', 0.8],
    ['crystals', 1.2],
    ['volcanoes', 0.8],
    ['moon_swarm', 1],
  ]);
  return finish(c);
}

export function buildBarren(seed: number, grade: Grade): BuiltBody {
  const c = start('barren', seed, grade, 0xba22);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['lunar', 5],
    ['rust', 3],
    ['icemoon', 2],
    ['sulfur', 1.2, 1],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 3, 4, 2));
  const grey = rng.range(20, 45);
  const warm = rng.range(0.02, 0.1);
  Object.assign(p, {
    liquid: 'none',
    seaLevel: -0.3,
    heightScale: rng.range(0.032, 0.045),
    craters: rng.range(0.65, 0.95),
    mountainHeight: rng.range(0.2, 0.4),
    roughness: 0.7,
    continentScale: 0.8,
    warp: 0.3,
    temperature: 0.2,
    snowLine: 0,
    cTundra: hsl(grey, warm, 0.52),
    cTaiga: hsl(grey, warm, 0.45),
    cGrass: hsl(grey, warm, 0.58),
    cForest: hsl(grey, warm, 0.42),
    cDesert: hsl(grey, warm, 0.66),
    cSavanna: hsl(grey, warm, 0.6),
    cJungle: hsl(grey, warm, 0.4),
    cRock: hsl(grey, warm, 0.35),
    cSand: hsl(grey, warm, 0.62),
    cSnow: '#d8d4cf',
    atmoDensity: 0,
    cloudCoverage: 0,
    cirrus: 0,
    rocks: 0.45,
    sunIntensity: 1.15,
  } as Partial<P>);
  p.mareBasins = v === 'lunar' ? 0.95 : 0;
  if (v === 'rust') {
    Object.assign(p, { cDesert: '#c1623a', cSavanna: '#b5572f', cGrass: '#a65a3a', cForest: '#8a4a33', cTundra: '#9a6a55', cTaiga: '#7a4a3a', cJungle: '#7a3f2a', cRock: '#5e3426', cSand: '#d9875a', cSnow: '#fff4ec' });
    p.craters = rng.range(0.3, 0.5);
    p.mountainHeight = 0.9;
    p.temperature = 0.05;
    p.humidity = -0.4;
    p.snowLine = 0.14;
    p.atmoDensity = 0.4;
    p.atmoHeight = 0.15;
    p.cSky = '#e8b07a';
    p.haze = 0.75;
    p.cHaze = '#ffc89a';
    p.cloudCoverage = 0.05;
    p.cloudStyle = 'layer';
  } else if (v === 'icemoon') {
    Object.assign(p, { cTundra: '#c8d4dc', cTaiga: '#aebccc', cGrass: '#d8e2ea', cForest: '#9fb0c2', cDesert: '#e8eef2', cSavanna: '#dce4ea', cJungle: '#a8b8c8', cRock: '#7d8a98', cSand: '#e2e8ee', cSnow: '#f6fbff' });
    p.craters = rng.range(0.25, 0.45);
    p.temperature = -0.2;
    p.snowLine = 0.2;
    p.volcanism = 0;
  } else if (v === 'sulfur') {
    Object.assign(p, { cTundra: '#d8b84a', cTaiga: '#a87a2a', cGrass: '#e8d06a', cForest: '#b8862a', cDesert: '#f2e27a', cSavanna: '#e2c25a', cJungle: '#8a5a22', cRock: '#5a3a22', cSand: '#f0e09a' });
    p.craters = 0.05;
    p.volcanoes = rng.range(0.45, 0.7);
    p.volcanism = rng.range(0.4, 0.6);
    p.atmoDensity = 0.15;
    p.cSky = '#ffd27a';
  }
  defaultMoons(c, 0.3);
  applyCiv(c, 0);
  rollTraits(c, [
    ['twin_moons', 2],
    ['moon_swarm', 1],
    ['rings', 2.5],
    ['crystals', 2],
    ['ruins', 1.5],
    ['volcanoes', v === 'sulfur' ? 0 : 1],
  ]);
  return finish(c);
}

const CRYSTAL_THEMES: Record<string, { crystal: string; glow: string; land: number; sea: [string, string]; sky: string }> = {
  amethyst: { crystal: '#b48cff', glow: '#ff7ae6', land: 275, sea: ['#ff9be0', '#5a1f8a'], sky: '#c08cff' },
  prism: { crystal: '#c8f6ff', glow: '#7fffff', land: 200, sea: ['#9ff4ff', '#1f5a8a'], sky: '#8fd8ff' },
  emerald: { crystal: '#5dffa8', glow: '#c8ff5a', land: 150, sea: ['#5affd8', '#0a4a5a'], sky: '#9affd0' },
  obsidian: { crystal: '#3a2a4a', glow: '#ff5a2a', land: 300, sea: ['#ff9a3a', '#ff3d00'], sky: '#ff8a5a' },
};

export function buildCrystal(seed: number, grade: Grade): BuiltBody {
  const c = start('crystal', seed, grade, 0xc495);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['amethyst', 3],
    ['prism', 2],
    ['emerald', 2],
    ['obsidian', 1.5, 2],
  ]);
  const v = c.variant;
  const th = CRYSTAL_THEMES[v];
  shapeBySize(c, pickSize(rng, 3, 3, 3), 0.3);
  const h = th.land + rng.normal(0, 8);
  Object.assign(p, {
    cTundra: hsl(h, 0.12, 0.5),
    cTaiga: hsl(h, 0.16, 0.36),
    cGrass: hsl(h + 15, 0.2, 0.56),
    cForest: hsl(h - 10, 0.2, 0.42),
    cDesert: hsl(h + 30, 0.18, 0.68),
    cSavanna: hsl(h + 20, 0.18, 0.6),
    cJungle: hsl(h - 15, 0.2, 0.34),
    cRock: hsl(h + 180, 0.08, 0.3),
    cSand: hsl(h + 40, 0.22, 0.76),
    cCrystal: shift(th.crystal, rng.normal(0, 10)),
    cGlow: th.glow,
    cShallow: th.sea[0],
    cDeep: th.sea[1],
    cSky: th.sky,
    crystalTerrain: rng.range(0.65, 0.9),
    crystals: rng.range(0.55, 0.8),
    seaLevel: rng.range(-0.28, -0.08),
    mountainHeight: rng.range(0.9, 1.3),
    mountainScale: rng.range(2.0, 2.8),
    terraces: rng.range(0.0, 0.3),
    trees: 0,
    rocks: 0.25,
    cloudCoverage: rng.range(0.2, 0.35),
    humidity: -0.1,
  } as Partial<P>);
  p.crystalRelief = v === 'prism' ? 0.92 : v === 'obsidian' ? 0.52 : v === 'emerald' ? 0.71 : 0.8;
  if (v === 'prism') {
    p.temperature = -0.25;
    p.snowLine = 0.2;
  } else if (v === 'obsidian') {
    p.liquid = 'lava';
    p.cTundra = '#2a2430';
    p.cRock = '#151218';
    p.cSand = '#2e2632';
    p.haze = 0.6;
    p.cHaze = '#ffaa7a';
  }
  defaultMoons(c, 0.5);
  applyCiv(c, 0);
  rollTraits(c, [
    ['rings', 3],
    ['aurora', 2],
    ['moon_swarm', 1.5],
    ['twin_moons', 2],
    ['iris_clouds', 1.5],
    ['biolume', 1],
  ]);
  return finish(c);
}

export function buildXeno(seed: number, grade: Grade): BuiltBody {
  const c = start('xeno', seed, grade, 0x3e40);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['violet', 3],
    ['glowcap', 3],
    ['coral', 2],
    ['pastel', 2],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 4, 3, 2));
  const h = v === 'violet' ? rng.range(270, 300) : v === 'glowcap' ? rng.range(200, 235) : v === 'coral' ? rng.range(345, 375) : rng.range(300, 330);
  const s = v === 'pastel' ? 0.45 : rng.range(0.45, 0.7);
  const L = v === 'pastel' ? 0.16 : 0;
  Object.assign(p, {
    cJungle: hsl(h, s, 0.26 + L),
    cForest: hsl(h + 12, s, 0.34 + L),
    cGrass: hsl(h + 28, s, 0.5 + L),
    cTaiga: hsl(h - 18, s * 0.8, 0.28 + L),
    cTundra: hsl(h - 35, s * 0.4, 0.55),
    cSavanna: hsl(h + 45, s * 0.9, 0.56),
    cDesert: hsl(h + 62, s * 0.7, 0.7),
    cSand: hsl(h + 70, s * 0.5, 0.84),
    cRock: hsl(h + 180, 0.15, 0.38),
    cShallow: hsl(h + 165, 0.75, 0.56),
    cDeep: hsl(h + 178, 0.8, 0.18),
    cSky: hsl(h + rng.range(110, 160), 0.8, 0.62),
    cGlow: hsl(h + rng.range(120, 170), 1, 0.68),
    cCloud: hsl(h + 20, 0.35, 0.94),
    alienFlora: rng.range(0.75, 1),
    trees: rng.range(0.8, 0.92),
    rocks: 0.25,
    oceanGlow: rng.range(0.15, 0.3),
    warp: rng.range(1.0, 1.4),
    mountainScale: rng.range(2.2, 3),
    seaLevel: rng.range(0.04, 0.16),
    humidity: rng.range(0.15, 0.3),
    temperature: rng.range(0.08, 0.2),
  } as Partial<P>);
  if (v === 'glowcap') {
    p.humidity = 0.38;
    p.shoreGlow = 0.6;
  } else if (v === 'coral') {
    p.oceanShelves = 0.84;
    p.reefs = Math.max(p.reefs, 0.72);
    p.seaLevel = Math.max(p.seaLevel, 0.14);
  } else if (v === 'violet') {
    p.mountainHeight = Math.max(p.mountainHeight, 0.9);
    p.terraces = Math.max(p.terraces, 0.42);
  } else if (v === 'pastel') {
    p.heightScale *= 0.8;
    p.terraces = 0.3;
    p.cShallow = hsl(h + 20, 0.8, 0.8);
    p.cDeep = hsl(h - 20, 0.55, 0.45);
  }
  defaultMoons(c, 0.6);
  applyCiv(
    c,
    rollCiv(c, [
      [[0, 4], [1, 1]],
      [[0, 3], [1, 2]],
      [[0, 2], [1, 2], [2, 1]],
      [[1, 2], [2, 2]],
      [[1, 1], [2, 2], [3, 1]],
    ]),
  );
  if (v === 'glowcap') force(c, 'glow_flora');
  rollTraits(c, [
    ['biolume', 3],
    ['aurora', 2.5],
    ['rings', 2.5],
    ['moon_swarm', 2],
    ['twin_moons', 2],
    ['iris_clouds', 2],
    ['ruins', 1.5],
    ['crystals', 1],
    ['glow_flora', 1.5],
  ]);
  return finish(c);
}

export function buildEcumenopolis(seed: number, grade: Grade): BuiltBody {
  const c = start('ecumenopolis', seed, grade, 0xec0e);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['metropolis', 3],
    ['garden', 2, 3],
    ['neon', 1.5, 3],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 2, 3, 4), 0.25);
  Object.assign(p, {
    cTundra: '#8a8c88',
    cTaiga: '#5e6a5e',
    cGrass: '#7f9a6a',
    cForest: '#5a7a52',
    cDesert: '#b8ae9c',
    cSavanna: '#a8a088',
    cJungle: '#4e6e4a',
    cRock: '#6a6c70',
    cSand: '#c8c0b0',
    cShallow: '#3fa8b8',
    cDeep: '#0e3050',
    city: rng.range(0.85, 1),
    trees: 0.25,
    rocks: 0.1,
    seaLevel: rng.range(0.0, 0.12),
    mountainHeight: rng.range(0.5, 0.8),
    haze: 0.5,
    cHaze: '#e0d8c8',
    cSky: '#8fa8d8',
    cloudCoverage: rng.range(0.2, 0.32),
  } as Partial<P>);
  if (v === 'garden') {
    p.city = rng.range(0.55, 0.7);
    p.cityGridScale = 0.68;
    p.trees = 0.6;
    p.cGrass = '#8fc06a';
    p.cForest = '#4f9a4a';
  } else if (v === 'neon') {
    p.cityGridScale = 1.55;
    Object.assign(p, { cRock: '#3a3448', cSand: '#6a6078', cGrass: '#5a5a6e', cForest: '#3e3e52', cTundra: '#5a5868', cSky: '#9a6aff', cDeep: '#140a3a', cShallow: '#5a3aaa' });
  }
  const civ = applyCiv(c, grade >= 4 || (grade === 3 && rng.chance(0.4)) ? 5 : 4);
  p.cityLights = 0.9;
  p.cCity = v === 'neon' ? rng.pick(['#7ff7ff', '#ff6ad8']) : v === 'garden' ? '#ffe6b8' : civ >= 5 ? '#ffe0b0' : '#ffc27a';
  rollTraits(c, [
    ['rings', 2],
    ['moon_swarm', 1.5],
    ['twin_moons', 2],
    ['iris_clouds', 0.8],
    ['cyclone', 0.3],
  ]);
  return finish(c);
}

/** A second habitable level above a low, misty archipelago. */
export function buildSkyIsles(seed: number, grade: Grade): BuiltBody {
  const c = start('skyisles',seed,grade,0x157e);
  const { rng,p } = c;
  const style = c.variant = pickVariant(c,[
    ['cloud_forest',4], ['blossom_falls',3], ['opal_roots',2.67], ['hanging_gardens',2.2,2],
  ]) as SkyStyle;
  const opal = style==='opal_roots';
  const bloom = style==='blossom_falls';
  const temple = style==='hanging_gardens';
  shapeBySize(c,rng.range(.19,.38));
  const hue = rng.range(177,210);
  Object.assign(p,{
    axialTilt:rng.range(8,21), spinSpeed:rng.range(.12,.18),
    seaLevel:rng.range(.269,.341), temperature:rng.range(.108,.169), humidity:.31,
    heightScale:.043, mountainHeight:.36, continentScale:1.83, terraces:temple ? .62 : .24,
    oceanShelves:bloom ? .93 : .64, oceanClarity:.81, shoreGlow:opal ? .68 : .26,
    trees:.67, rocks:.21, crystals:opal ? .54 : 0, crystalTerrain:opal ? .69 : 0,
    cJungle:opal ? '#4a75a4' : '#277265', cGrass:bloom ? '#bbd882' : '#7cb877',
    cForest:bloom ? '#c98ea9' : '#357b6a', cTaiga:'#21534d', cSand:'#f6d6af',
    cRock:opal ? '#645791' : '#777072', cSnow:'#fff7eb', cDesert:'#d2bd86',
    cShallow:hsl(hue-9,.74,.53), cDeep:hsl(hue+17,.82,.19), cGlow:opal ? '#f28dff' : '#5bffdb',
    cSky:opal ? '#9789fa' : '#5a9ee9', cHaze:bloom ? '#ffc8bc' : '#aceafb', cCloud:'#faf6ff',
    atmoDensity:.77, atmoHeight:.202, haze:.32, cloudOpacity:.74, cloudSpeed:.74,
    cloudStyle:temple || style==='cloud_forest' ? 'puffs' : 'layer', cloudAltitude:.097,
    cloudCoverage:bloom ? .336 : .21, cloudScale:2.49, cloudStorms:.42, cirrus:.14,
  });
  c.traits.push('skyfalls',({
    cloud_forest:'cloud_pines', blossom_falls:'blossom_rain', opal_roots:'prism_roots', hanging_gardens:'sky_temples',
  } as const)[style]);
  if (temple) applyCiv(c,rng.int(2,3));
  else applyCiv(c,0);
  defaultMoons(c,.24);
  rollTraits(c,[['iris_clouds',2],['aurora',1.8],['twin_moons',1.15],['reefs',.92]]);
  const body = finish(c);
  body.render.sky = buildSkyChart(seed,grade,style);
  return body;
}

export function buildEyeball(seed: number, grade: Grade): BuiltBody {
  const c = start('eyeball', seed, grade, 0xe7eba1);
  const { p, rng } = c;
  c.variant = pickVariant(c, [
    ['sea_eye', 3],
    ['hot_eye', 3],
    ['frost_eye', 2, 2],
  ]);
  const v = c.variant;
  shapeBySize(c, pickSize(rng, 2, 4, 3), 0.25);
  const hue = v === 'hot_eye' ? rng.range(14, 38) : v === 'frost_eye' ? rng.range(175, 215) : rng.range(115, 158);
  Object.assign(p, {
    cSnow: '#e4f2ff',
    cTundra: hsl(hue - 20, 0.16, 0.56),
    cTaiga: hsl(hue - 6, 0.34, 0.30),
    cForest: hsl(hue + 2, 0.48, 0.28),
    cGrass: hsl(hue + 14, 0.46, 0.42),
    cSavanna: hsl(34 + rng.normal(0, 8), 0.54, 0.52),
    cDesert: hsl(22 + rng.normal(0, 8), 0.66, 0.56),
    cJungle: hsl(hue - 8, 0.52, 0.22),
    cRock: '#5e534c',
    cSand: '#dfc092',
    cShallow: v === 'hot_eye' ? '#36b5a8' : '#26c8d8',
    cDeep: v === 'frost_eye' ? '#07224d' : '#0a2f6e',
    cSky: v === 'hot_eye' ? '#e88b5a' : '#64a2ff',
    cHaze: v === 'hot_eye' ? '#ffd2a8' : '#d8ecff',
    cCloud: '#f8fbff',
    tidalLock: v === 'sea_eye' ? 1 : v === 'hot_eye' ? 0.92 : 0.85,
    spinSpeed: 0,
    axialTilt: rng.range(2, 9),
    seaLevel: v === 'sea_eye' ? rng.range(0.14, 0.26) : v === 'hot_eye' ? rng.range(-0.18, -0.04) : rng.range(0.02, 0.12),
    temperature: v === 'hot_eye' ? 0.08 : v === 'frost_eye' ? -0.14 : -0.02,
    humidity: v === 'hot_eye' ? -0.05 : 0.12,
    snowLine: v === 'frost_eye' ? 0.36 : 0.24,
    glacialRelief: v === 'frost_eye' ? 0.72 : 0.42,
    dunes: v === 'hot_eye' ? 0.82 : 0.15,
    iceSpires: v === 'frost_eye' ? 0.65 : 0.2,
    cloudCoverage: v === 'sea_eye' ? rng.range(0.48, 0.62) : rng.range(0.28, 0.44),
    cloudStorms: v === 'sea_eye' ? 0.82 : 0.35,
    greatStorm: v === 'sea_eye' ? 0.85 : 0.25,
    cirrus: rng.range(0.25, 0.5),
    atmoDensity: rng.range(0.95, 1.35),
    haze: v === 'hot_eye' ? 0.52 : 0.3,
    trees: v === 'hot_eye' ? 0.35 : 0.55,
    rocks: 0.3,
    aurora: rng.range(0.35, 0.7),
    cAurora: v === 'hot_eye' ? '#ff7ad9' : '#40ffb8',
  } as Partial<P>);
  defaultMoons(c, 0.4);
  applyCiv(
    c,
    rollCiv(c, [
      [[0, 4], [1, 1]],
      [[0, 3], [1, 2], [2, 1]],
      [[0, 2], [1, 2], [2, 2], [3, 1]],
      [[1, 1], [2, 2], [3, 2], [4, 1]],
      [[2, 1], [3, 2], [4, 2], [5, 1]],
    ]),
  );
  if (v === 'hot_eye') p.volcanism = Math.max(p.volcanism, 0.35);
  rollTraits(c, [
    ['aurora', 3],
    ['cyclone', 2.5],
    ['rings', 2],
    ['reefs', 1.8],
    ['biolume', 1.6],
    ['iris_clouds', 1.5],
    ['twin_moons', 1.4],
    ['ruins', 1.4],
  ]);
  return finish(c);
}
