/**
 * Megastructures: render parameters, deterministic builders and measurements. Pure TypeScript
 * (no DOM, no Three) so `measure()` and the builders also run in Node.
 *
 * Body units: a Dyson structure's shell has radius 1; a ringworld's ribbon has radius ≈ 2–2.3.
 * The central star is a real star render (see ../star/params) drawn at `starScale` body units.
 */
import { Rng, mixSeed } from '../../core/rng';
import type { BodyFeatures } from '../../cosmos/features';
import { emptyFeatures } from '../../cosmos/features';
import type { Grade } from '../../cosmos/spec';
import { buildStar, type StarKind, type StarRender } from '../star/params';
import { dysonLayout } from './layout';

export type DysonVariant = 'swarm' | 'lattice' | 'shell';
export type RingBiome = 'garden' | 'arid' | 'archipelago' | 'alien';
export type AldersonVariant = 'astrolabe' | 'tiered' | 'prism_disc';

export const STRUCTURE_TRAIT_IDS = ['construction', 'docks', 'engine', 'beam', 'sails', 'starlift', 'shadowsq', 'biosphere', 'cities', 'axial_rail', 'counterspin', 'sun_wings'] as const;
export type StructureTrait = (typeof STRUCTURE_TRAIT_IDS)[number];

/** Metal/glass colours of a structure (hex strings, linear-ish art colours). */
export interface StructurePalette {
  name: string;
  /** Struts, frames, hull. */
  frame: string;
  /** Collector glass / panel face. */
  panel: string;
  /** Interference sheen on the glass. */
  sheen: string;
  /** Warm glow of faces lit by the star from inside. */
  inner: string;
  /** Node lights, beacons. */
  glow: string;
}

export const PALETTES: readonly StructurePalette[] = [
  { name: 'gilt-lapis', frame: '#e0ad58', panel: '#1c2f70', sheen: '#5d8ff0', inner: '#ffb466', glow: '#ffd98c' },
  { name: 'porcelain-jade', frame: '#d6cbb4', panel: '#17665c', sheen: '#6fe8c4', inner: '#ffbf78', glow: '#bff4ff' },
  { name: 'copper-obsidian', frame: '#d0824e', panel: '#1b1822', sheen: '#9a64c8', inner: '#ff9a52', glow: '#ffb878' },
  { name: 'silver-amethyst', frame: '#bcc3d0', panel: '#3b2470', sheen: '#b58cff', inner: '#ffc8a0', glow: '#e6d2ff' },
  // Garnet glass with a rose-gold sheen (a saturated pink read as candy, not as precious glass).
  { name: 'ivory-rose', frame: '#dcc39a', panel: '#3a1424', sheen: '#c98a96', inner: '#ffc08a', glow: '#ffd6e6' },
  { name: 'bronze-teal', frame: '#c09254', panel: '#0f4656', sheen: '#58d6e6', inner: '#ffb870', glow: '#a8f0ff' },
  { name: 'platinum-sapphire', frame: '#c9d0dc', panel: '#102a72', sheen: '#7aa8ff', inner: '#ffd2a0', glow: '#cfe0ff' },
];

/** One orbital ring of a Dyson swarm. Angles in radians. */
export interface SwarmRing {
  incl: number;
  node: number;
  radius: number;
  /** Collector slots on the full ring (hero detail); `fill` of them are built. */
  slots: number;
  fill: number;
  /** Angular speed, rad/s. */
  speed: number;
  phase: number;
}

export interface TraitEngine {
  /** Direction of the thrust plume (unit vector, structure frame); the mirror sits opposite. */
  dir: [number, number, number];
  mirrorAngle: number;
  plumeLen: number;
}

export interface TraitBeam {
  /** 1 = one pole only, 2 = both poles. */
  poles: 1 | 2;
  /** Which pole a single beam leaves from (+1 north, -1 south). */
  side?: 1 | -1;
  length: number;
  color: string;
}

export interface TraitDock {
  /** Longitude/latitude (radians) of the station in the structure frame. */
  lon: number;
  lat: number;
  size: number;
}

export interface TraitSail {
  lon: number;
  lat: number;
  size: number;
  /** Shape: 0 kite, 1 hexagon, 2 square. */
  shape: number;
  roll: number;
}

export interface DysonRender {
  kind: 'dyson';
  variant: DysonVariant;
  seed: number;
  star: StarRender;
  displayStar?: StarRender;
  /** Photosphere radius in body units. */
  starScale: number;
  /** Structure radius (shell) in body units. */
  radius: number;
  /** Built fraction 0..1 (panels for lattice/shell, collectors for a swarm). */
  completion: number;
  /** Geodesic frequency (lattice/shell): cells = 10·f² + 2. */
  freq: number;
  /** Where assembly starts (unit vector, structure frame). */
  growFrom: [number, number, number];
  /** Shell: number of open windows. */
  windows: number;
  rings: SwarmRing[];
  palette: StructurePalette;
  /** Axis tilt (degrees) and spin (rad/s) of the frame. */
  tilt: number;
  spin: number;
  engine: TraitEngine | null;
  beam: TraitBeam | null;
  docks: TraitDock[];
  sails: TraitSail[];
  /** Construction drones (0 = finished). */
  drones: number;
  /** Star-lifting streams (0 = none). */
  starlift: number;
  radiusKm: number;
  massEarths: number;
  surfaceK: number;
}

export interface ShadowSquares {
  count: number;
  /** Orbit radius (body units). */
  radius: number;
  /** Angular half-width of each square (radians). */
  halfAngle: number;
  /** Height along the axis (body units). */
  height: number;
  /** Angular speed relative to the ring (rad/s). */
  speed: number;
  phase: number;
}

export interface RingworldRender {
  kind: 'ringworld';
  seed: number;
  star: StarRender;
  displayStar?: StarRender;
  starScale: number;
  /** Ribbon radius, width (along the axis) and rim wall height, body units. */
  radius: number;
  width: number;
  wallH: number;
  /** Assembly segments around the ring. */
  segments: number;
  /** Built segments (all unless under construction). */
  built: number;
  tilt: number;
  /** Ribbon rotation, rad/s. */
  spin: number;
  biome: RingBiome;
  surfacePattern?: 'canals' | 'ridges' | 'islands' | 'rifts';
  /** Surface colours: deep sea, shallow sea, lowland, upland, highland, cloud. */
  colors: [string, string, string, string, string, string];
  /** 0..1 land threshold. */
  seaLevel: number;
  cloudCover: number;
  /** Lushness 0..1 (biosphere trait pushes it up). */
  life: number;
  /** City lights on the night bands 0..1. */
  cities: number;
  /** Noise offset so every ring has its own continents. */
  noiseOff: [number, number, number];
  shadow: ShadowSquares | null;
  palette: StructurePalette;
  engine: TraitEngine | null;
  beam: TraitBeam | null;
  docks: TraitDock[];
  drones: number;
  radiusKm: number;
  massEarths: number;
  surfaceK: number;
}

export interface AldersonRender {
  kind: 'alderson';
  variant: AldersonVariant;
  seed: number;
  star: StarRender;
  displayStar?: StarRender;
  starScale: number;
  /** Outer disc radius, inner cutout radius, platter thickness, rim wall height (body units). */
  radius: number;
  innerR: number;
  thickness: number;
  wallH: number;
  /** Number of gilded radial meridian ribs and stepped concentric tiers. */
  ribs: number;
  tiers: number;
  /** Vertical bob amplitude and speed (rad/s) of the central star. */
  bobAmp: number;
  bobSpeed: number;
  tilt: number;
  spin: number;
  /** Surface colours: deep sea, shallow sea, lush land, arid inner zone, outer frost, cloud. */
  colors: [string, string, string, string, string, string];
  seaLevel: number;
  cloudCover: number;
  life: number;
  cities: number;
  noiseOff: [number, number, number];
  palette: StructurePalette;
  engine: TraitEngine | null;
  beam: TraitBeam | null;
  docks: TraitDock[];
  drones: number;
  radiusKm: number;
  massEarths: number;
  surfaceK: number;
}

export interface CylinderRender {
  kind: 'cylinder';
  variant: 'garden' | 'twins' | 'heliostat';
  seed: number;
  palette: StructurePalette;
  radius: number;
  half: number;
  offset: number;
  sectors: number;
  aperture: number;
  ribs: number;
  spin: number;
  phase: number;
  roll: number;
  yaw: number;
  wing: number;
  cities: number;
  life: number;
  rivers: number;
  noiseOff: [number,number,number];
  radiusKm: number;
  massKg: number;
  surfaceK: number;
}

export type StructureRender = DysonRender | RingworldRender | AldersonRender | CylinderRender;

const AU_KM = 1.496e8;

const TRAIT_COUNTS: [number, number][] = [
  [1, 1],
  [1, 2],
  [1, 2],
  [2, 3],
  [3, 4],
];

/** Weighted draw without replacement. */
function pickWeighted<T>(rng: Rng, pool: { t: T; w: number }[], n: number): T[] {
  const out: T[] = [];
  const p = pool.slice();
  while (out.length < n && p.length) {
    const total = p.reduce((s, c) => s + c.w, 0);
    let x = rng.next() * total;
    let i = 0;
    for (; i < p.length - 1; i++) {
      x -= p[i].w;
      if (x <= 0) break;
    }
    out.push(p[i].t);
    p.splice(i, 1);
  }
  return out;
}

function pickStarKind(rng: Rng, weights: [number, number, number]): StarKind {
  const kinds: StarKind[] = ['reddwarf', 'yellowdwarf', 'bluegiant'];
  return pickWeighted(rng, kinds.map((t, i) => ({ t, w: weights[i] })), 1)[0];
}

/** A tame central star: the star's own render, without companions or nebulae that would collide with the structure. */
function centralStar(seed: number, grade: Grade, kind: StarKind): StarRender {
  const { render } = buildStar(kind, mixSeed(seed, 0x57a2), Math.min(grade, 2) as Grade);
  render.companion = null;
  render.nebula = null;
  render.pulsar = null;
  render.jets = 0;
  // Long streamers would poke through the shell: keep the corona compact.
  render.streamers = Math.min(render.streamers, 0.5);
  render.coronaSize = Math.min(render.coronaSize, 2.1);
  // Seen through a lattice of panels a hot star would wash everything out.
  if (kind === 'bluegiant') render.brightness *= 0.8;
  if (kind === 'whitedwarf') render.brightness *= 0.75;
  return render;
}

function withCompactStar(seed: number, grade: Grade): { displayStar?: StarRender } {
  if (grade !== 4 || !new Rng(mixSeed(seed, 0xc04f)).chance(0.25)) return {};
  return { displayStar: centralStar(seed, grade, 'whitedwarf') };
}

function unitVec(rng: Rng, latMax = Math.PI / 2): [number, number, number] {
  const lat = rng.range(-latMax, latMax);
  const lon = rng.range(0, Math.PI * 2);
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
}

function engineOf(rng: Rng, len: number): TraitEngine {
  const a = rng.range(0, Math.PI * 2);
  const el = rng.range(-0.25, 0.25);
  return { dir: [Math.cos(el) * Math.cos(a), Math.sin(el), Math.cos(el) * Math.sin(a)], mirrorAngle: rng.range(0.6, 0.78), plumeLen: len };
}

function docksOf(rng: Rng, n: number, size: number): TraitDock[] {
  const out: TraitDock[] = [];
  const lon0 = rng.range(0, Math.PI * 2);
  for (let i = 0; i < n; i++) out.push({ lon: lon0 + (i / n) * Math.PI * 2 + rng.range(-0.3, 0.3), lat: rng.range(-0.12, 0.12), size: size * rng.range(0.85, 1.15) });
  return out;
}

const BEAM_COLORS = ['#a8d8ff', '#c8b0ff', '#ffe2a8', '#9af0e0'];

// --- Dyson -----------------------------------------------------------------------------------------

export function buildDyson(seed: number, grade: Grade): { render: DysonRender; traits: StructureTrait[] } {
  const g = Math.max(2, grade) as 2 | 3 | 4;
  const rng = new Rng(mixSeed(seed, 0xd750));
  const variantW: Record<2 | 3 | 4, [number, number, number]> = { 2: [0.55, 0.45, 0], 3: [0.32, 0.46, 0.22], 4: [0.22, 0.33, 0.45] };
  const variant = pickWeighted(rng, (['swarm', 'lattice', 'shell'] as DysonVariant[]).map((t, i) => ({ t, w: variantW[g][i] })), 1)[0];
  const starKind = pickStarKind(rng, [0.3, 0.5, 0.2]);
  const star = centralStar(seed, grade, starKind);

  // Traits.
  const trng = new Rng(mixSeed(seed, 0xd751));
  const [lo, hi] = TRAIT_COUNTS[grade];
  const pool: { t: StructureTrait; w: number }[] = [
    { t: 'construction', w: variant === 'shell' ? 0.6 : 2 },
    { t: 'docks', w: 2 },
    { t: 'sails', w: 1.6 },
    { t: 'beam', w: 1.5 },
    { t: 'starlift', w: variant === 'shell' ? 0.5 : 1.4 },
  ];
  if (g >= 3) pool.push({ t: 'engine', w: 1.4 });
  const traits = pickWeighted(trng, pool, trng.int(lo, hi));
  const has = (t: StructureTrait) => traits.includes(t);

  const ranges: Record<DysonVariant, Record<2 | 3 | 4, [number, number]>> = {
    swarm: { 2: [0.35, 0.55], 3: [0.55, 0.8], 4: [0.78, 1] },
    lattice: { 2: [0.22, 0.4], 3: [0.38, 0.62], 4: [0.55, 0.78] },
    shell: { 2: [0.8, 0.86], 3: [0.82, 0.9], 4: [0.88, 0.96] },
  };
  let completion = rng.range(...ranges[variant][g]);
  if (has('construction')) completion *= variant === 'shell' ? 0.92 : 0.8;

  const r: DysonRender = {
    kind: 'dyson',
    variant,
    seed: seed >>> 0,
    star,
    ...withCompactStar(seed, grade),
    starScale: variant === 'swarm' ? rng.range(0.3, 0.36) : rng.range(0.34, 0.42),
    radius: 1,
    completion: Math.round(completion * 1000) / 1000,
    freq: variant === 'shell' ? rng.int(5, 6) : rng.int(4, 6),
    growFrom: unitVec(rng, 1.0),
    windows: variant === 'shell' ? rng.int(3, 6) : 0,
    rings: [],
    palette: rng.pick(PALETTES),
    tilt: rng.range(8, 24),
    spin: rng.range(0.025, 0.05) * (rng.chance(0.5) ? 1 : -1),
    engine: null,
    beam: null,
    docks: [],
    sails: [],
    drones: 0,
    starlift: 0,
    radiusKm: 0,
    massEarths: 0,
    surfaceK: 0,
  };

  // Swarm: an armillary of orbits — a dense equatorial belt plus meridian rings through the poles.
  if (variant === 'swarm') {
    const ring = (incl: number, node: number, radius: number, density: number) => {
      const slots = Math.round((radius * 2 * Math.PI) / (0.021 / density));
      r.rings.push({
        incl,
        node,
        radius,
        slots,
        fill: Math.round(slots * Math.min(1, completion * rng.range(0.85, 1.15))),
        speed: (0.16 / Math.pow(radius, 1.5)) * rng.range(0.9, 1.1) * (rng.chance(0.25) ? -1 : 1),
        phase: rng.range(0, Math.PI * 2),
      });
    };
    const beltIncl = rng.range(0, 0.08);
    const beltNode = rng.range(0, Math.PI * 2);
    const belts = g >= 4 ? 3 : 2;
    for (let i = 0; i < belts + 1; i++) ring(beltIncl, beltNode, 0.88 + i * 0.055, 1.15);
    const meridians = rng.int(3, 4) + (g - 2);
    const lon0 = rng.range(0, Math.PI);
    for (let i = 0; i < meridians; i++) ring(Math.PI / 2 + rng.range(-0.06, 0.06), lon0 + (i / meridians) * Math.PI, 0.94 + (i % 2) * 0.05 + rng.range(-0.01, 0.01), 0.85);
  }

  if (has('engine')) r.engine = engineOf(rng, rng.range(2.2, 2.8));
  if (has('beam')) r.beam = { poles: rng.chance(0.6) ? 2 : 1, length: rng.range(2.4, 3.0), color: rng.pick(BEAM_COLORS) };
  if (has('docks')) r.docks = docksOf(rng, rng.int(2, 3), rng.range(0.11, 0.14)).map((d) => ({ ...d, lat: d.lat * 0.5 }));
  if (has('sails')) {
    const n = rng.int(5, 8);
    const lon0 = rng.range(0, Math.PI * 2);
    for (let i = 0; i < n; i++) {
      r.sails.push({ lon: lon0 + (i / n) * Math.PI * 2 + rng.range(-0.2, 0.2), lat: rng.range(-0.75, 0.75), size: rng.range(0.13, 0.18), shape: rng.int(0, 2), roll: rng.range(0, Math.PI) });
    }
  }
  if (has('construction')) r.drones = variant === 'swarm' ? rng.int(28, 40) : rng.int(36, 56);
  if (has('starlift')) r.starlift = rng.int(2, 3);

  const shellAU = rng.range(0.55, 1.6) * (starKind === 'bluegiant' ? 2.2 : starKind === 'reddwarf' ? 0.35 : 1);
  r.radiusKm = Math.round(shellAU * AU_KM);
  // Material in Earth masses: a fraction of a Jupiter for the swarm up to several for the shell.
  const massBase = variant === 'swarm' ? 40 : variant === 'lattice' ? 220 : 900;
  r.massEarths = Math.round(massBase * shellAU * shellAU * (0.3 + r.completion) * rng.range(0.8, 1.25));
  r.surfaceK = Math.round(rng.range(260, 420));
  return { render: r, traits };
}

// --- Ringworld -------------------------------------------------------------------------------------

const BIOMES: Record<RingBiome, [string, string, string, string, string, string]> = {
  garden: ['#0c3a7a', '#1f84bd', '#3b8f2a', '#78a634', '#b9a273', '#f4f6fa'],
  arid: ['#16496a', '#2f97a6', '#c8964f', '#a6653a', '#e3c79a', '#fbf1e2'],
  archipelago: ['#0a3772', '#17b0cc', '#46a838', '#dccb88', '#5e9246', '#f2f7fb'],
  alien: ['#2a1d66', '#4a6fd0', '#8a4cb0', '#d0659a', '#e8c0e0', '#f6eefa'],
};

export function buildRingworld(seed: number, grade: Grade): { render: RingworldRender; traits: StructureTrait[] } {
  const g = Math.max(2, grade) as 2 | 3 | 4;
  const rng = new Rng(mixSeed(seed, 0x5a10));
  const starKind = pickStarKind(rng, [0.25, 0.6, 0.15]);
  const star = centralStar(seed, grade, starKind);

  const trng = new Rng(mixSeed(seed, 0x5a11));
  const [lo, hi] = TRAIT_COUNTS[grade];
  const n = trng.int(lo, hi);
  const traits: StructureTrait[] = [];
  if (trng.chance(0.75)) traits.push('shadowsq');
  const pool: { t: StructureTrait; w: number }[] = [
    { t: 'biosphere', w: 2 },
    { t: 'docks', w: 1.6 },
    { t: 'construction', w: 1.2 },
    { t: 'beam', w: 1.1 },
  ];
  if (traits.includes('shadowsq')) pool.push({ t: 'cities', w: 1.8 });
  if (g >= 3) pool.push({ t: 'engine', w: 1.1 });
  traits.push(...pickWeighted(trng, pool, Math.max(0, n - traits.length)));
  const has = (t: StructureTrait) => traits.includes(t);

  const biome = has('biosphere') ? rng.pick<RingBiome>(['garden', 'archipelago', 'garden', 'alien']) : rng.pick<RingBiome>(['garden', 'arid', 'archipelago', 'alien', 'arid']);
  const radius = rng.range(2.0, 2.25);
  const segments = rng.pick([36, 40, 48]);
  const r: RingworldRender = {
    kind: 'ringworld',
    seed: seed >>> 0,
    star,
    ...withCompactStar(seed, grade),
    starScale: rng.range(0.36, 0.44),
    radius,
    width: rng.range(0.5, 0.62),
    wallH: rng.range(0.06, 0.085),
    segments,
    built: has('construction') ? segments - rng.int(5, 8) : segments,
    tilt: rng.range(36, 44) * (rng.chance(0.5) ? 1 : -1),
    spin: rng.range(0.03, 0.05),
    biome,
    surfacePattern: ({ garden: 'canals', arid: 'ridges', archipelago: 'islands', alien: 'rifts' } as const)[biome],
    colors: BIOMES[biome],
    seaLevel: biome === 'archipelago' ? rng.range(0.6, 0.68) : biome === 'arid' ? rng.range(0.3, 0.4) : rng.range(0.45, 0.55),
    cloudCover: has('biosphere') ? rng.range(0.34, 0.44) : rng.range(0.18, 0.3),
    life: has('biosphere') ? rng.range(0.85, 1) : biome === 'arid' ? rng.range(0.25, 0.4) : rng.range(0.5, 0.7),
    cities: has('cities') ? rng.range(0.75, 1) : 0,
    noiseOff: [rng.range(-50, 50), rng.range(-50, 50), rng.range(-50, 50)],
    shadow: null,
    palette: rng.pick(PALETTES),
    engine: null,
    beam: null,
    docks: [],
    drones: 0,
    radiusKm: 0,
    massEarths: 0,
    surfaceK: 0,
  };
  if (has('shadowsq')) {
    const count = rng.int(5, 9);
    const sr = rng.range(1.12, 1.3);
    r.shadow = {
      count,
      radius: sr,
      halfAngle: (Math.PI / count) * rng.range(0.38, 0.5),
      height: (r.width * sr) / radius + 0.05,
      speed: rng.range(0.1, 0.16),
      phase: rng.range(0, Math.PI * 2),
    };
  }
  if (has('engine')) {
    const e = engineOf(rng, rng.range(2.4, 3));
    // The thrust leaves along the ring's axis, so the ribbon never shadows it.
    e.dir = [0, rng.chance(0.5) ? 1 : -1, 0];
    r.engine = e;
  }
  if (has('beam')) {
    r.beam = { poles: rng.chance(0.5) ? 2 : 1, length: rng.range(2.4, 3.0), color: rng.pick(BEAM_COLORS) };
    // Engine plume and power beam share the axis: the beam leaves from the other pole.
    if (r.engine) r.beam = { ...r.beam, poles: 1, side: r.engine.dir[1] > 0 ? -1 : 1 };
  }
  if (has('docks')) r.docks = docksOf(rng, rng.int(2, 4), rng.range(0.15, 0.19));
  if (has('construction')) r.drones = rng.int(30, 44);

  const ringAU = rng.range(0.85, 1.15) * (starKind === 'bluegiant' ? 2.5 : starKind === 'reddwarf' ? 0.4 : 1);
  r.radiusKm = Math.round(ringAU * AU_KM);
  r.massEarths = Math.round(rng.range(250, 420) * ringAU * (r.built / r.segments));
  r.surfaceK = Math.round(biome === 'arid' ? rng.range(300, 325) : rng.range(282, 298));
  return { render: r, traits };
}

// --- Alderson Disc --------------------------------------------------------------------------------

const ALDERSON_COLORS: Record<AldersonVariant, [string, string, string, string, string, string]> = {
  astrolabe: ['#0c346e', '#26b0c4', '#2e884a', '#d8a65a', '#dceeff', '#ffffff'],
  tiered: ['#122e66', '#30a4c8', '#3e8c56', '#c88c4c', '#d0e4f8', '#f6fbff'],
  prism_disc: ['#162468', '#42d0dc', '#2a8a78', '#e6b872', '#e4f4ff', '#f2f8ff'],
};

export function buildAlderson(seed: number, grade: Grade): { render: AldersonRender; traits: StructureTrait[] } {
  const g = Math.max(2, grade) as 2 | 3 | 4;
  const rng = new Rng(mixSeed(seed, 0xa1de));
  const variant = pickWeighted(
    rng,
    [
      { t: 'astrolabe' as AldersonVariant, w: 3 },
      { t: 'tiered' as AldersonVariant, w: 2.4 },
      { t: 'prism_disc' as AldersonVariant, w: g >= 3 ? 2.2 : 1.0 },
    ],
    1,
  )[0];
  const starKind = pickStarKind(rng, [0.22, 0.56, 0.22]);
  const star = centralStar(seed, grade, starKind);

  const trng = new Rng(mixSeed(seed, 0xa1df));
  const [lo, hi] = TRAIT_COUNTS[grade];
  const pool: { t: StructureTrait; w: number }[] = [
    { t: 'biosphere', w: 2.8 },
    { t: 'cities', w: 2.4 },
    { t: 'docks', w: 2.0 },
    { t: 'beam', w: 1.8 },
    { t: 'construction', w: 1.0 },
  ];
  if (g >= 3) pool.push({ t: 'engine', w: 1.2 });
  const traits = pickWeighted(trng, pool, trng.int(lo, hi));
  const has = (t: StructureTrait) => traits.includes(t);

  const radius = rng.range(1.95, 2.15);
  const innerR = variant === 'prism_disc' ? rng.range(0.74, 0.84) : rng.range(0.56, 0.66);
  const ribs = variant === 'astrolabe' ? rng.int(12, 18) : variant === 'prism_disc' ? rng.int(8, 12) : rng.int(6, 8);
  const tiers = variant === 'tiered' ? 3 : 1;

  const r: AldersonRender = {
    kind: 'alderson',
    variant,
    seed: seed >>> 0,
    star,
    ...withCompactStar(seed, grade),
    starScale: rng.range(0.28, 0.34),
    radius: Math.round(radius * 1000) / 1000,
    innerR: Math.round(innerR * 1000) / 1000,
    thickness: 0.048,
    wallH: 0.075,
    ribs,
    tiers,
    bobAmp: rng.range(0.22, 0.36),
    bobSpeed: rng.range(0.45, 0.72),
    tilt: rng.range(28, 42) * (rng.chance(0.5) ? 1 : -1),
    spin: rng.range(0.032, 0.056) * (rng.chance(0.5) ? 1 : -1),
    colors: ALDERSON_COLORS[variant],
    seaLevel: rng.range(0.42, 0.56),
    cloudCover: rng.range(0.32, 0.56),
    life: has('biosphere') ? rng.range(0.84, 1) : rng.range(0.52, 0.78),
    cities: has('cities') ? rng.range(0.78, 1) : rng.range(0.25, 0.52),
    noiseOff: [rng.range(-40, 40), rng.range(-40, 40), rng.range(-40, 40)],
    palette: rng.pick(PALETTES),
    engine: null,
    beam: null,
    docks: [],
    drones: has('construction') ? rng.int(24, 38) : 0,
    radiusKm: 0,
    massEarths: 0,
    surfaceK: 0,
  };
  if (has('engine')) {
    const e = engineOf(rng, rng.range(2.2, 2.8));
    e.dir = [0, rng.chance(0.5) ? 1 : -1, 0];
    r.engine = e;
  }
  if (has('beam')) {
    r.beam = { poles: rng.chance(0.5) ? 2 : 1, length: rng.range(2.2, 2.8), color: rng.pick(BEAM_COLORS) };
    if (r.engine) r.beam = { ...r.beam, poles: 1, side: r.engine.dir[1] > 0 ? -1 : 1 };
  }
  if (has('docks')) r.docks = docksOf(rng, rng.int(2, 4), rng.range(0.14, 0.18));

  const discAU = rng.range(1.2, 1.8) * (starKind === 'bluegiant' ? 2.1 : starKind === 'reddwarf' ? 0.5 : 1);
  r.radiusKm = Math.round(discAU * AU_KM);
  r.massEarths = Math.round(rng.range(4800, 9200) * discAU);
  r.surfaceK = Math.round(rng.range(284, 304));
  return { render: r, traits };
}

// --- Shared ----------------------------------------------------------------------------------------

/** A rotating colony illuminated from outside, without a captive star. */
export function buildCylinder(seed: number, grade: Grade): { render: CylinderRender; traits: StructureTrait[] } {
  const rng = new Rng(mixSeed(seed, 0xc711));
  const variant = rng.pick(['garden','twins','heliostat'] as const);
  const twins = variant === 'twins';
  const wing = variant === 'heliostat' ? rng.range(.31,.49) : 0;
  const radius = twins ? .267 : rng.range(.391,.461);
  const half = rng.range(.74,.886);
  const radiusKm = rng.int(18,75);
  const sectors = variant === 'garden' ? 3 : twins ? 3 : 5;
  const life = variant === 'garden' ? 1 : rng.range(.55,.86);
  const cities = rng.chance(grade >= 3 ? .63 : .37) ? rng.range(.72,.96) : rng.range(.23,.54);
  const traits: StructureTrait[] = ['axial_rail'];
  if (twins) traits.push('counterspin');
  if (wing) traits.push('sun_wings');
  if (life > .83) traits.push('biosphere');
  if (cities > .68) traits.push('cities');
  const r: CylinderRender = {
    kind: 'cylinder', variant, seed: seed >>> 0, palette: { ...rng.pick(PALETTES) },
    radius, half, offset: twins ? .368 : 0, sectors,
    aperture: rng.range(.42,.51), ribs: rng.int(5,8),
    spin: rng.range(.093,.184), phase: rng.range(0,Math.PI*2),
    roll: rng.range(-1.39,-1.03), yaw: rng.range(-.642,-.334), wing,
    cities, life, rivers: rng.range(.15,.29), noiseOff: [rng.next(),rng.next(),rng.next()],
    radiusKm, massKg: Math.round(4*Math.PI*(radiusKm*1000)**2*half/radius * rng.range(2.8e4,6.1e4) * (twins ? 2 : 1)),
    surfaceK: rng.int(284,302),
  };
  return { render: r, traits };
}

/** Body units that frame the whole structure (beams and plumes may reach beyond, faded). */
export function structureExtent(r: StructureRender): number {
  if (r.kind === 'cylinder') return Math.hypot(r.half+.18,r.radius+r.offset+r.wing*.48);
  if (r.kind === 'ringworld' || r.kind === 'alderson') return r.radius + (r.docks.length ? 0.17 : 0.08);
  let e = r.variant === 'swarm' ? Math.max(...r.rings.map((x) => x.radius), 1) + 0.06 : r.radius + 0.06;
  if (r.docks.length) e = Math.max(e, 1.24 + r.docks[0].size);
  if (r.sails.length) e = Math.max(e, 1.36);
  return e;
}

/** Cells of a geodesic shell of frequency f (12 pentagons + hexagons). */
export function geodesicCells(f: number): number {
  return 10 * f * f + 2;
}

/** Built panels (lattice/shell) or collectors (swarm): what the appraisal counts. */
export function structureCount(r: DysonRender): number {
  if (r.variant === 'swarm') return r.rings.reduce((s, x) => s + x.fill, 0);
  return dysonLayout(r, false).builtCount;
}

export function measureStructure(r: StructureRender): BodyFeatures {
  const f = emptyFeatures();
  if (r.kind === 'cylinder') {
    const n = r.offset ? 2 : 1;
    f.radiusKm = r.radiusKm;
    f.massEarths = r.massKg/5.9722e24;
    f.temperatureK = r.surfaceK;
    f.artifice = 1;
    f.atmosphere = .72;
    f.landFraction = 1-r.rivers;
    f.oceanFraction = r.rivers;
    f.vegetation = (1-r.rivers)*r.life;
    f.biodiversity = r.life*.81;
    f.habitability = .79+.21*r.life;
    f.settlements = Math.round(r.cities * n * r.sectors * r.ribs * 2);
    f.exotic = r.wing ? .62 : r.offset ? .56 : .41;
    f.luminosity = r.wing ? .006 : .002;
    f.extra = { massKg: r.massKg, structures: n*r.sectors*(r.ribs+2), chambers: n };
    return f;
  }
  const s = r.star;
  f.radiusKm = r.radiusKm;
  f.massEarths = r.massEarths + s.massEarths;
  f.temperatureK = r.surfaceK;
  f.luminosity = s.lumSolar;
  f.gasReserve = Math.min(1, 0.35 + Math.log10(Math.max(s.massEarths / 333000, 0.05)) * 0.3 + 0.25);
  f.volcanism = 0;
  const extra: Record<string, number> = {
    starRadiusKm: s.radiusKm,
    starTemperatureK: s.tempK,
  };
  if (r.kind === 'dyson') {
    const built = structureCount(r);
    f.artifice = Math.min(1, r.completion);
    f.settlements = Math.round(built * (r.variant === 'swarm' ? 0.4 : 6) + r.docks.length * 120);
    f.exotic = Math.min(1, 0.12 + (r.engine ? 0.22 : 0) + (r.beam ? 0.12 : 0) + (r.starlift ? 0.1 : 0));
    f.atmosphere = 0;
    f.moons = 0;
    extra.structures = built;
    extra.completion = r.completion;
    extra.capture = Math.round(r.completion * (r.variant === 'swarm' ? 0.55 : r.variant === 'lattice' ? 0.8 : 0.97) * 1000) / 1000;
    if (r.variant !== 'swarm') {
      extra.cells = geodesicCells(r.freq);
      extra.struts = 30 * r.freq * r.freq;
      extra.nodes = 20 * r.freq * r.freq;
    } else extra.rings = r.rings.length;
    if (r.docks.length) extra.docks = r.docks.length;
    if (r.sails.length) extra.sails = r.sails.length;
    if (r.drones) extra.drones = r.drones;
  } else if (r.kind === 'alderson') {
    f.artifice = 0.98;
    const land = 1 - r.seaLevel;
    f.oceanFraction = Math.round(r.seaLevel * 0.72 * 1000) / 1000;
    f.landFraction = Math.round(land * 0.85 * 1000) / 1000;
    f.iceFraction = 0.22;
    f.vegetation = Math.round(land * r.life * 0.78 * 1000) / 1000;
    f.biodiversity = Math.round((0.42 + 0.52 * r.life) * 1000) / 1000;
    f.habitability = Math.round(0.84 * (0.72 + 0.28 * r.life) * 1000) / 1000;
    f.atmosphere = 0.9;
    f.clouds = Math.round(r.cloudCover * 1000) / 1000;
    f.relief = r.tiers > 1 ? 0.45 : 0.28;
    f.settlements = Math.round(4200 + 52000 * r.cities + 6500 * r.life);
    f.exotic = Math.min(1, 0.22 + (r.engine ? 0.22 : 0) + (r.beam ? 0.12 : 0) + (r.tiers > 1 ? 0.08 : 0));
    f.moons = 0;
    extra.structures = r.ribs * r.tiers;
    extra.ribs = r.ribs;
    extra.tiers = r.tiers;
    if (r.docks.length) extra.docks = r.docks.length;
    if (r.drones) extra.drones = r.drones;
  } else {
    const builtFrac = r.built / r.segments;
    f.artifice = Math.round(builtFrac * 0.96 * 1000) / 1000;
    const land = 1 - r.seaLevel;
    f.oceanFraction = Math.round(r.seaLevel * 0.9 * 1000) / 1000;
    f.landFraction = Math.round(land * 1000) / 1000;
    f.vegetation = Math.round(land * r.life * 0.85 * 1000) / 1000;
    f.biodiversity = Math.round((0.35 + 0.55 * r.life) * 1000) / 1000;
    f.habitability = Math.round((r.biome === 'arid' ? 0.55 : 0.78) * (0.7 + 0.3 * r.life) * 1000) / 1000;
    f.atmosphere = 0.85;
    f.clouds = Math.round(r.cloudCover * 1000) / 1000;
    f.relief = 0.25;
    f.settlements = Math.round(2400 + 36000 * r.cities + 4000 * r.life * builtFrac);
    f.exotic = Math.min(1, 0.1 + (r.engine ? 0.22 : 0) + (r.beam ? 0.12 : 0));
    f.moons = 0;
    extra.structures = r.built;
    extra.segments = r.segments;
    if (r.shadow) extra.shadowSquares = r.shadow.count;
    if (r.docks.length) extra.docks = r.docks.length;
    if (r.drones) extra.drones = r.drones;
  }
  f.extra = extra;
  return f;
}
