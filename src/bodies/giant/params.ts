/**
 * Gas and ice giants: render parameters, deterministic builders, band/ring profiles and
 * measurements. Pure TypeScript (no DOM, no Three) so `measure()` and the builders run in Node.
 */
import { smoothstep } from '../../core/math';
import { Simplex3 } from '../../core/noise';
import { Rng, mixSeed } from '../../core/rng';
import type { BodyFeatures } from '../../cosmos/features';
import { emptyFeatures } from '../../cosmos/features';
import type { Grade } from '../../cosmos/spec';

export type GiantKind = 'jovian' | 'icegiant' | 'exoticgiant' | 'hotjupiter' | 'roguegiant' | 'tempest';

export interface GiantStorm {
  /** Latitude / longitude of the centre, degrees. */
  lat: number;
  lon: number;
  /** North-south angular radius, radians. */
  size: number;
  /** East-west stretch (ovals are wider than tall). */
  aspect: number;
  /** Spiral twist at the centre in radians; the sign is the sense of rotation. */
  twist: number;
  /** 0 white oval, 1 great coloured spot, 2 dark spot. */
  kind: 0 | 1 | 2;
  color: string;
  /** Longitude drift, radians per second. */
  drift: number;
}

export interface GiantMoon {
  size: number;
  orbit: number;
  /** Orbital angular speed, rad/s. */
  speed: number;
  phase: number;
  /** Inclination and node of the orbit, radians. */
  incl: number;
  node: number;
  color: string;
  /** 0 rocky … 1 icy. */
  icy: number;
  /** Depth of the moon’s crater bowls, absent on legacy specimens. */
  craterRelief?: number;
}

export interface GiantRings {
  inner: number;
  outer: number;
  opacity: number;
  c1: string;
  c2: string;
  seed: number;
  /** 0 broad bright system (Saturn-like) … 1 narrow dark ringlets (Uranus-like). */
  narrow: number;
  /** Strength of the spokes, arcs and density waves around the ring. */
  azimuthDetail?: number;
}

export interface GiantRender {
  kind: GiantKind;
  seed: number;
  // bands
  light: string[];
  dark: string[];
  polar: string;
  bandSeed: number;
  /** Equatorial zone half-width and typical band width, degrees. */
  eqWidth: number;
  bandWidth: number;
  polarLat: number;
  contrast: number;
  turbulence: number;
  warp: number;
  stretch: number;
  scale: number;
  detail: number;
  /** Zonal wind scale (rad/s at the strongest jet) and the equatorial jet (signed, relative). */
  wind: number;
  equatorJet: number;
  spin: number;
  /** Obliquity and the direction the pole leans (degrees; azimuth 0 = towards the viewer). */
  tilt: number;
  tiltAz: number;
  haze: string;
  hazeAmt: number;
  limbDark: number;
  terminator: string;
  festoons: number;
  festoonColor: string;
  cirrus: number;
  storms: GiantStorm[];
  hexagon: number;
  hexColor: string;
  aurora: number;
  auroraA: string;
  auroraB: string;
  lightning: number;
  lightningColor: string;
  rings: GiantRings | null;
  moons: GiantMoon[];
  /** Hot Jupiters: night-side thermal glow, hot-spot offset east of the substellar point (deg). */
  thermal: number;
  nightGlow: string;
  hotspot: number;
  escape: number;
  escapeColor: string;
  escapeLen: number;
  /** Colour of the young, still-glowing protoplanet during the birth. */
  glow: string;
  radiusKm: number;
  massEarths: number;
  tempK: number;
  // Optional structure: absent on bodies saved before it existed, which keep their old look.
  /** Exotic jets: band-edge wave amplitude (radians of latitude), 0 meander … 1 chevron, wavenumbers. */
  waveAmp?: number;
  waveShape?: number;
  waveK?: [number, number];
  /** Pearlescent cloud-top sheen and its tint. */
  sheen?: number;
  sheenColor?: string;
  /** Hot Jupiters: day-side silicate cloud cover and its colour. */
  silicate?: number;
  silicateColor?: string;
  /** Ice giants: bright polar hood. */
  polarCap?: number;
  polarCapColor?: string;
  companionClouds?: GiantStorm[];
  cloudRelief?: number;
  /** Rogue giants: self-luminous interstellar wanderer mode (0..1) and structural variant. */
  rogue?: number;
  variant?: 'ember_drift' | 'aurora_crown' | 'brown_dwarf' | 'maelstrom' | 'couplet' | 'storm_train' | 'sprites';
  /** Number of organised thunderheads, and maximum red sprite height in radii. */
  cells?: number;
  sprites?: number;
}

interface Palette {
  light: string[];
  dark: string[];
  polar: string;
  haze: string;
  spot: string;
  festoon: string;
  ring: [string, string];
  aurora?: [string, string];
  night?: string;
  escape?: string;
}

const JOVIAN: Palette[] = [
  { light: ['#f2e6cc', '#ead7b2', '#f6efe0'], dark: ['#c4935f', '#a8653c', '#8a5233', '#b9825a'], polar: '#9a8d84', haze: '#f3dcb4', spot: '#c4583a', festoon: '#5d6f84', ring: ['#e2d2b4', '#a8977c'] },
  { light: ['#f1e2b4', '#e8d39a', '#f7edcf'], dark: ['#d0aa66', '#b98d4e', '#c7a46a', '#a98450'], polar: '#a39c7d', haze: '#f0e2b0', spot: '#d58b4e', festoon: '#8d8a74', ring: ['#ece0bc', '#b9a67e'] },
  { light: ['#f4d7b0', '#efc38f', '#fae6c8'], dark: ['#c77a43', '#9e4f2a', '#7a3a22', '#b5683a'], polar: '#8c6e63', haze: '#f6c99a', spot: '#b8432c', festoon: '#5b5f78', ring: ['#e8c49c', '#9a7a62'] },
  { light: ['#efe9df', '#e3d9c8', '#f7f3ec'], dark: ['#9b8672', '#7d6a5a', '#b39a7f', '#5e4d42'], polar: '#7f8590', haze: '#e8e4dc', spot: '#a8553e', festoon: '#4f6177', ring: ['#ddd6ca', '#8f877a'] },
];
const JOVIAN_RARE: Palette[] = [
  { light: ['#fbe9c6', '#f4d29a', '#fff4dc'], dark: ['#d9703a', '#a33a24', '#6b2a1f', '#e3a04f'], polar: '#6f5a7a', haze: '#ffd8a8', spot: '#e0442e', festoon: '#3f5a8a', ring: ['#f4dcb0', '#b07850'] },
  { light: ['#fff1d6', '#f6dcae', '#fdf6e8'], dark: ['#c25a36', '#7a2e3a', '#3d2a4a', '#e39a4a'], polar: '#3c3a6a', haze: '#ffe0b8', spot: '#ff5a3a', festoon: '#2e4f9a', ring: ['#fff0d0', '#c98a5a'] },
  { light: ['#f6ead0', '#ecd6a8', '#fff6e2'], dark: ['#b0744a', '#6a3e2e', '#d49a5a', '#45302e'], polar: '#2f4660', haze: '#ffe6c0', spot: '#d9502a', festoon: '#28507a', ring: ['#f2e2c0', '#9c7a58'] },
];
const ICE: Palette[] = [
  { light: ['#9fdfe8', '#8cd6e0', '#b6ebf0'], dark: ['#72c4d2', '#62b6c6', '#80cdd8'], polar: '#c2eef3', haze: '#b4ecf4', spot: '#24577f', festoon: '#e8fbff', ring: ['#9aa3a8', '#5d666d'] },
  { light: ['#5b8ee8', '#6c9cf0', '#86b0f6'], dark: ['#3864cc', '#2b52b3', '#4673d6'], polar: '#7ea6f0', haze: '#94bcff', spot: '#142256', festoon: '#eef6ff', ring: ['#8c95a6', '#4e5666'] },
  { light: ['#6dcfc7', '#82d9d1', '#a0e5de'], dark: ['#41a7a3', '#338e8e', '#53b5af'], polar: '#a2e7df', haze: '#9ceee5', spot: '#164650', festoon: '#f0fffd', ring: ['#9fb0ae', '#5a6a68'] },
  { light: ['#8dbcf2', '#a4cbf6', '#bddbfa'], dark: ['#689ee2', '#588fd6', '#75a9e8'], polar: '#c4ddfc', haze: '#bad8ff', spot: '#1c3470', festoon: '#ffffff', ring: ['#aab4c4', '#5c6678'] },
];
const ICE_RARE: Palette[] = [
  { light: ['#4a7fe0', '#6b9cf2', '#a9c8ff'], dark: ['#2647a8', '#1c3a94', '#3561c9'], polar: '#5d86e0', haze: '#8fb8ff', spot: '#0b1648', festoon: '#ffffff', ring: ['#c4cee8', '#56607a'] },
  { light: ['#63d3e8', '#8de6f2', '#c3f6fb'], dark: ['#2a8fb8', '#1f6f9e', '#3aa6c8'], polar: '#d8fbff', haze: '#b0f4ff', spot: '#0d3550', festoon: '#ffffff', ring: ['#d0e4ec', '#5a7a88'] },
];
const EXOTIC: Palette[] = [
  { light: ['#f8dccf', '#f3c7b5', '#fbeae2'], dark: ['#e39a8a', '#c86f6b', '#b5566a', '#d98a7a'], polar: '#9a5a7a', haze: '#ffd0c8', spot: '#7a2450', festoon: '#fff0e8', ring: ['#ffe2d6', '#c08890'], aurora: ['#7dffb0', '#ff7ad9'] },
  { light: ['#e3d4ff', '#cdb8fa', '#f1e9ff'], dark: ['#9b7be8', '#7e5bd6', '#5a3aa8', '#b89cf0'], polar: '#3d2a7a', haze: '#d8c8ff', spot: '#ffd27a', festoon: '#f6f0ff', ring: ['#efe6ff', '#8a78c0'], aurora: ['#7dfcff', '#ff8ad8'] },
  { light: ['#c8f5dc', '#a8ecc8', '#e2fbef'], dark: ['#4fc79a', '#2fae7e', '#1d7a5a', '#7fe0b0'], polar: '#155a4a', haze: '#c0ffe0', spot: '#f5e08a', festoon: '#effff6', ring: ['#e0fff0', '#6aa88e'], aurora: ['#ff9ae0', '#9ad0ff'] },
  { light: ['#ffe0d0', '#ffd0b8', '#fff0e6'], dark: ['#ff9e80', '#f2735a', '#d9534f', '#ffb89a'], polar: '#8a3a5a', haze: '#ffd8c8', spot: '#fff6d8', festoon: '#fff8f0', ring: ['#fff0e0', '#d08870'], aurora: ['#8affd8', '#c08aff'] },
];
const EXOTIC_RARE: Palette[] = [
  { light: ['#ffe6f2', '#e6f6ff', '#f3e8ff', '#e8fff2'], dark: ['#b9a4ff', '#8fd4ff', '#ffa8d4', '#9ff0c8'], polar: '#7a6aff', haze: '#f0e8ff', spot: '#ffffff', festoon: '#ffffff', ring: ['#ffffff', '#b8a8e8'], aurora: ['#a0ffd0', '#ff9ff0'] },
  // sapphire
  { light: ['#dde7ff', '#c7d6ff', '#eef3ff'], dark: ['#5a78e6', '#3a54c2', '#8aa2f2', '#2a3a96'], polar: '#1c2a78', haze: '#d4e0ff', spot: '#ffd27a', festoon: '#ffffff', ring: ['#f0f4ff', '#7f8fd6'], aurora: ['#7dffe0', '#ff9ad8'] },
  // orchid
  { light: ['#ffd6e8', '#ffc0dc', '#ffeaf3'], dark: ['#a03a9a', '#7a2a86', '#d05aa8', '#5a2a7a'], polar: '#2a1650', haze: '#ffd0f0', spot: '#7dfcff', festoon: '#ffffff', ring: ['#ffe0f0', '#9a58b0'], aurora: ['#7dfcff', '#b0ff8a'] },
  // peacock
  { light: ['#d6f6ee', '#bdeee4', '#eafcf7'], dark: ['#22a39a', '#16807c', '#38c0b0', '#d1a640'], polar: '#0e4650', haze: '#c6fff0', spot: '#ffcf6a', festoon: '#ffffff', ring: ['#e6fff8', '#5aa094'], aurora: ['#ff8ae0', '#9ad0ff'] },
];
const HOT: Palette[] = [
  { light: ['#a07a5c', '#b48a64', '#8c6c56'], dark: ['#4e3630', '#5e3e30', '#36262a', '#6a4836'], polar: '#2e2222', haze: '#ff9a5a', spot: '#22140f', festoon: '#c89a78', ring: ['#000000', '#000000'], night: '#ff3a12', escape: '#ffb47a' },
  { light: ['#b88e60', '#c89e70', '#a8805c'], dark: ['#6a3e24', '#4e2a1a', '#88502a', '#5a321e'], polar: '#36221a', haze: '#ffa860', spot: '#2e140c', festoon: '#d8b890', ring: ['#000000', '#000000'], night: '#ff5a1a', escape: '#ff9a6a' },
  { light: ['#7a625c', '#8a7064', '#6c5852'], dark: ['#32242a', '#40282e', '#4e3230', '#241a1e'], polar: '#1a1214', haze: '#ff8a70', spot: '#120a0c', festoon: '#b89888', ring: ['#000000', '#000000'], night: '#ff2a1a', escape: '#ff8ab0' },
  { light: ['#c8b49a', '#d0c0a8', '#b8a48c'], dark: ['#7a6a5a', '#5c4c44', '#8a7460', '#483a34'], polar: '#322a28', haze: '#ffc090', spot: '#241c1a', festoon: '#e4d4c0', ring: ['#000000', '#000000'], night: '#ff6a20', escape: '#9ad0ff' },
];
const ROGUE: Palette[] = [
  { light: ['#342d46', '#45385c', '#2b263d'], dark: ['#141020', '#1d152a', '#261830', '#120c1a'], polar: '#1a1a34', haze: '#7e98ff', spot: '#ff6a3a', festoon: '#8aa4ff', ring: ['#90a4c8', '#44506a'], aurora: ['#4affd0', '#b87aff'], night: '#ff4824' },
  { light: ['#28364c', '#364662', '#202b40'], dark: ['#0e1526', '#151e34', '#1d253d', '#0b101e'], polar: '#13233c', haze: '#6cd8ff', spot: '#5af0d8', festoon: '#9be8ff', ring: ['#a6c8e0', '#405a74'], aurora: ['#54ffd8', '#8a7eff'], night: '#d83878' },
  { light: ['#4a2838', '#5c3244', '#3a2030'], dark: ['#1c0e18', '#28121f', '#341624', '#140910'], polar: '#241222', haze: '#d882ff', spot: '#ffb25a', festoon: '#f09ac8', ring: ['#c89ab8', '#5a3a52'], aurora: ['#7dffea', '#ff68c8'], night: '#ff5228' },
];
const ROGUE_RARE: Palette[] = [
  { light: ['#24223c', '#342c54', '#1e1c34'], dark: ['#0b0a18', '#16122c', '#201638', '#090814'], polar: '#151434', haze: '#6ef2ff', spot: '#ff7048', festoon: '#a8e6ff', ring: ['#c8e4ff', '#4c5c88'], aurora: ['#4effd4', '#ff70e0'], night: '#ff3658' },
  { light: ['#3e2234', '#502840', '#321c2c'], dark: ['#140912', '#220e1b', '#2c1120', '#10070e'], polar: '#1e0e1e', haze: '#ff96c8', spot: '#ffd070', festoon: '#ffc0dc', ring: ['#e4b8d0', '#603850'], aurora: ['#76ffe8', '#ff9268'], night: '#ff6420' },
];

const TEMPEST: Palette[] = [
  { light: ['#5e7196','#847da2','#899ec7'], dark: ['#1b264e','#291b42','#442e5d'], polar: '#291b52', haze: '#8ea8fb', spot: '#ec7a36', festoon: '#ffab4b', ring: ['#bec8ef','#534a76'], aurora: ['#787bff','#ff354d'] },
  { light: ['#927783','#bf8c61','#cdac85'], dark: ['#2c1e37','#25182a','#582846'], polar: '#341435', haze: '#eb8e64', spot: '#ad487d', festoon: '#64f4ff', ring: ['#d0b396','#885452'], aurora: ['#58ffdc','#f55f96'] },
  { light: ['#517e8c','#729590','#717c9f'], dark: ['#14273e','#17204d','#153149'], polar: '#102758', haze: '#64b0eb', spot: '#3ad2cc', festoon: '#f9dc6c', ring: ['#88cced','#636fac'], aurora: ['#67fff8','#c87efc'] },
  { light: ['#99455c','#bd7b56','#996d89'], dark: ['#2d1128','#290e28','#562428'], polar: '#461343', haze: '#ffe694', spot: '#f48b48', festoon: '#fed160', ring: ['#eecccd','#513847'], aurora: ['#faa642','#ff6589'] },
];

const ROCKY_MOONS = ['#9a8f86', '#b5a58f', '#8a7d70', '#c8b89a', '#d8c070', '#a89888'];
const ICY_MOONS = ['#d8e4ec', '#c8d8e0', '#e8eef2', '#d0dce8'];

/** Every trait a giant can carry. */
export const GIANT_TRAIT_IDS = [
  'rings',
  'grandrings',
  'greatspot',
  'stormeye',
  'darkspot',
  'ovals',
  'moons',
  'hexagon',
  'aurora',
  'lightning',
  'cirrus',
  'tilted',
  'escape',
  'hotspot',
  'cloud_arc',
  'redsprites',
  'cyclone_pair',
  'storm_train',
] as const;
export type GiantTrait = (typeof GIANT_TRAIT_IDS)[number];

const CANDIDATES: Record<GiantKind, [GiantTrait, number, Grade][]> = {
  // [trait, weight, minimum grade]
  jovian: [['rings', 3, 0], ['grandrings', 2, 2], ['greatspot', 3.2, 0], ['ovals', 2, 0], ['moons', 2.2, 0], ['hexagon', 1.2, 3], ['aurora', 1, 2], ['lightning', 1, 1]],
  icegiant: [['rings', 2.5, 0], ['darkspot', 3, 0], ['moons', 2, 0], ['tilted', 2, 0], ['cirrus', 2.2, 0], ['aurora', 1.2, 2], ['grandrings', 0.8, 3]],
  exoticgiant: [['aurora', 3, 0], ['lightning', 2.6, 0], ['rings', 2.2, 0], ['grandrings', 1.6, 2], ['stormeye', 2.4, 0], ['hexagon', 1.6, 2], ['moons', 1.4, 0], ['ovals', 1, 0]],
  hotjupiter: [['escape', 4, 0], ['hotspot', 3, 0], ['greatspot', 1.2, 1], ['lightning', 1, 1], ['aurora', 1, 2]],
  tempest: [['aurora', 2.5, 0], ['moons', 2, 0], ['hexagon', 1.3, 2], ['rings', 0.51, 2], ['cirrus', .75, 1]],
  roguegiant: [['aurora', 3.4, 0], ['lightning', 3, 0], ['stormeye', 2.2, 0], ['rings', 2.0, 0], ['moons', 1.8, 0], ['hexagon', 1.4, 2], ['grandrings', 1.2, 3]],
};

function pickTraits(rng: Rng, kind: GiantKind, grade: Grade): GiantTrait[] {
  const counts: [number, number][] = [[0, 1], [1, 1], [1, 2], [2, 3], [3, 4]];
  const [lo, hi] = counts[grade];
  const n = rng.int(lo, hi);
  const pool = CANDIDATES[kind].filter(([, , g]) => g <= grade).map(([t, w]) => ({ t, w }));
  const out: GiantTrait[] = [];
  const exclusive: GiantTrait[][] = [['rings', 'grandrings']];
  while (out.length < n && pool.length) {
    const total = pool.reduce((s, c) => s + c.w, 0);
    let x = rng.next() * total;
    let i = 0;
    for (; i < pool.length - 1; i++) {
      x -= pool[i].w;
      if (x <= 0) break;
    }
    const t = pool[i].t;
    out.push(t);
    pool.splice(i, 1);
    for (const group of exclusive) {
      if (!group.includes(t)) continue;
      for (const other of group) {
        const k = pool.findIndex((c) => c.t === other);
        if (k >= 0) pool.splice(k, 1);
      }
    }
  }
  return out;
}

const SALT: Record<GiantKind, number> = { jovian: 0x10a1, icegiant: 0x1ce6, exoticgiant: 0xe707, hotjupiter: 0x4077, roguegiant: 0x706e, tempest: 0xd262 };

function logRange(rng: Rng, a: number, b: number): number {
  return Math.exp(rng.range(Math.log(a), Math.log(b)));
}

/** Deterministic giant for (kind, seed, grade). */
export function buildGiant(kind: GiantKind, seed: number, grade: Grade): { render: GiantRender; traits: GiantTrait[] } {
  const rng = new Rng(mixSeed(seed, SALT[kind]));
  const traits = pickTraits(new Rng(mixSeed(seed, SALT[kind] + 7)), kind, grade);
  const has = (t: GiantTrait) => traits.includes(t);
  const rare = grade >= 3 || (grade === 2 && rng.chance(0.3));
  const pools: Record<GiantKind, [Palette[], Palette[]]> = {
    jovian: [JOVIAN, JOVIAN_RARE],
    icegiant: [ICE, ICE_RARE],
    exoticgiant: [EXOTIC, EXOTIC_RARE],
    hotjupiter: [HOT, HOT],
    tempest: [TEMPEST, TEMPEST],
    roguegiant: [ROGUE, ROGUE_RARE],
  };
  const [common, special] = pools[kind];
  const pal = rng.pick(rare ? special : common);
  const g01 = grade / 4;

  const ice = kind === 'icegiant';
  const hot = kind === 'hotjupiter';
  const exotic = kind === 'exoticgiant';
  const rogue = kind === 'roguegiant';

  const r: GiantRender = {
    kind,
    seed: seed >>> 0,
    light: pal.light,
    dark: pal.dark,
    polar: pal.polar,
    bandSeed: mixSeed(seed, 0xba4d),
    eqWidth: ice ? rng.range(14, 24) : rng.range(6, 11),
    bandWidth: ice ? rng.range(11, 18) : hot ? rng.range(8, 13) : rng.range(5.5, 9.5),
    polarLat: ice ? rng.range(58, 70) : rng.range(60, 70),
    contrast: ice ? rng.range(0.45, 0.7) + 0.15 * g01 : rng.range(0.8, 1.0),
    turbulence: (ice ? rng.range(0.035, 0.05) : rng.range(0.05, 0.075)) * (1 + 0.25 * g01),
    warp: rng.range(0.55, 0.9),
    stretch: ice ? rng.range(3.5, 5) : rng.range(2.6, 3.8),
    scale: ice ? rng.range(2.6, 3.4) : rng.range(3.2, 4.4),
    detail: ice ? rng.range(0.3, 0.5) : rng.range(0.55, 0.85),
    wind: (ice ? rng.range(0.012, 0.018) : rng.range(0.014, 0.022)) * (hot ? 1.5 : 1),
    equatorJet: ice ? -rng.range(0.6, 1) : rng.range(0.5, 1),
    spin: hot ? 0 : rng.range(0.05, 0.09) * (rng.chance(0.15) ? -1 : 1),
    tilt: ice ? rng.range(14, 32) : rng.range(8, 26),
    tiltAz: rng.range(-35, 35),
    haze: pal.haze,
    hazeAmt: ice ? rng.range(0.55, 0.8) : rogue ? rng.range(0.55, 0.85) : hot ? rng.range(0.35, 0.5) : rng.range(0.25, 0.4),
    limbDark: ice ? 0.35 : rogue ? 0.45 : 0.55,
    terminator: hot ? '#ff7a40' : rogue ? '#9e70ff' : ice ? '#7ab8d8' : exotic ? '#ff9a9a' : '#e89a6a',
    festoons: kind === 'jovian' ? rng.range(0.4, 0.8) : 0,
    festoonColor: pal.festoon,
    cirrus: 0,
    storms: [],
    hexagon: 0,
    hexColor: pal.dark[pal.dark.length - 1],
    aurora: rogue ? rng.range(0.7, 1.0) : 0,
    auroraA: (pal.aurora ?? ['#7dffb0', '#ff7ad9'])[0],
    auroraB: (pal.aurora ?? ['#7dffb0', '#ff7ad9'])[1],
    lightning: rogue ? rng.range(0.7, 1.1) : 0,
    lightningColor: rogue ? '#9ce8ff' : exotic ? '#d8e8ff' : '#e8f0ff',
    rings: null,
    moons: [],
    thermal: hot ? rng.range(0.8, 1.1) : rogue ? rng.range(1.05, 1.45) : 0,
    nightGlow: pal.night ?? '#ff3a12',
    hotspot: hot ? rng.range(18, 40) : 0,
    escape: 0,
    escapeColor: pal.escape ?? '#ffb47a',
    escapeLen: 0,
    glow: hot ? '#ffb070' : rogue ? '#9a7eff' : ice ? '#bfefff' : exotic ? pal.light[0] : '#ffe2b8',
    radiusKm: 0,
    massEarths: 0,
    tempK: 0,
  };

  // Physical flavour.
  if (kind === 'jovian') {
    r.radiusKm = Math.round(rng.range(56000, 78000) * (1 + 0.05 * g01));
    r.massEarths = Math.round(logRange(rng, 90, 1300));
    r.tempK = Math.round(rng.range(105, 165));
  } else if (ice) {
    r.radiusKm = Math.round(rng.range(21500, 29000));
    r.massEarths = Math.round(rng.range(11, 24) * 10) / 10;
    r.tempK = Math.round(rng.range(48, 76));
  } else if (kind === 'tempest') {
    r.radiusKm = rng.int(43000,97000);
    r.massEarths = Math.round(logRange(rng,130,1700));
    r.tempK = rng.int(207,663);
  } else if (exotic) {
    r.radiusKm = Math.round(rng.range(45000, 96000));
    r.massEarths = Math.round(logRange(rng, 120, 2600));
    r.tempK = Math.round(rng.range(130, 420));
  } else if (rogue) {
    r.radiusKm = Math.round(rng.range(64000, 86000));
    r.massEarths = Math.round(logRange(rng, 1400, 4200));
    r.tempK = Math.round(rng.range(420, 1180));
  } else {
    r.radiusKm = Math.round(rng.range(76000, 138000));
    r.massEarths = Math.round(logRange(rng, 90, 950));
    r.tempK = Math.round(rng.range(1150, 2450));
  }

  // Storms: a few small ovals on every giant, plus the rolled great storms.
  const storms = r.storms;
  const ovalCol = ice ? '#eef8ff' : exotic ? pal.festoon : '#fbf6ec';
  const baseOvals = hot ? 0 : rng.int(ice ? 0 : 1, ice ? 1 : 2);
  const addOval = (lat: number, size: number) =>
    storms.push({ lat, lon: rng.range(0, 360), size, aspect: rng.range(1.2, 1.6), twist: (lat > 0 ? -1 : 1) * rng.range(2, 3.2), kind: 0, color: ovalCol, drift: rng.range(-0.004, 0.004) });
  for (let i = 0; i < baseOvals; i++) addOval(rng.range(25, 45) * (rng.chance(0.5) ? 1 : -1), rng.range(0.035, 0.05));
  if (has('ovals')) {
    const lat = rng.range(28, 40) * (rng.chance(0.6) ? -1 : 1);
    const n = rng.int(4, 6);
    const lon0 = rng.range(0, 360);
    for (let i = 0; i < n; i++) {
      storms.push({ lat: lat + rng.range(-2, 2), lon: lon0 + i * rng.range(26, 40), size: rng.range(0.05, 0.075), aspect: rng.range(1.3, 1.7), twist: (lat > 0 ? -1 : 1) * rng.range(2.4, 3.4), kind: 0, color: ovalCol, drift: 0.002 });
    }
  }
  if (has('greatspot') || has('stormeye')) {
    const lat = rng.range(16, 26) * (rng.chance(0.7) ? -1 : 1);
    storms.unshift({
      lat,
      lon: rng.range(0, 360),
      size: rng.range(0.13, 0.17) * (1 + 0.15 * g01),
      aspect: rng.range(1.45, 1.8),
      twist: (lat > 0 ? -1 : 1) * rng.range(3.4, 4.6),
      kind: 1,
      color: has('stormeye') ? pal.spot : rng.pick(['#c4502e', '#b8432c', '#d0603a', '#a8402a', pal.spot]),
      drift: rng.range(-0.003, 0.003),
    });
  }
  if (has('darkspot')) {
    const lat = rng.range(18, 32) * (rng.chance(0.65) ? -1 : 1);
    storms.unshift({ lat, lon: rng.range(0, 360), size: rng.range(0.11, 0.15), aspect: rng.range(1.5, 1.9), twist: (lat > 0 ? -1 : 1) * rng.range(2.6, 3.4), kind: 2, color: pal.spot, drift: rng.range(-0.004, 0.004) });
  }
  if (grade >= 3 && !hot && storms.length < 7) addOval(rng.range(-50, 50), rng.range(0.04, 0.06));
  if (storms.length > 8) storms.length = 8;

  if (has('cirrus') || (ice && rng.chance(0.35))) r.cirrus = rng.range(0.6, 1);
  if (has('hexagon')) r.hexagon = 1;
  if (has('aurora')) r.aurora = rng.range(0.8, 1.15);
  if (has('lightning')) r.lightning = rng.range(0.8, 1.2);
  if (has('tilted')) {
    r.tilt = rng.range(62, 84);
    r.tiltAz = rng.range(35, 70) * (rng.chance(0.5) ? 1 : -1);
  }
  if (has('hexagon') && !has('tilted')) {
    // Lean the north pole towards the viewer so the hexagon reads.
    r.tilt = rng.range(26, 34);
    r.tiltAz = rng.range(-15, 15);
  }
  if (has('escape')) {
    r.escape = rng.range(0.8, 1.15);
    r.escapeLen = rng.range(2.4, 3.2);
  }
  if (has('hotspot')) r.hotspot = rng.range(25, 42);
  else if (hot) r.hotspot = rng.range(8, 16);

  // Rings.
  if (has('rings') || has('grandrings')) {
    const grand = has('grandrings');
    const narrow = ice ? rng.range(0.6, 1) : grand ? 0 : rng.range(0, 0.35);
    const inner = rng.range(1.22, 1.4);
    const outer = grand ? rng.range(2.25, 2.6) : ice ? rng.range(1.75, 2.1) : rng.range(1.9, 2.3);
    r.rings = { inner, outer, opacity: grand ? rng.range(0.85, 1) : ice ? rng.range(0.45, 0.65) : rng.range(0.6, 0.85), c1: pal.ring[0], c2: pal.ring[1], seed: mixSeed(seed, 0x41a6), narrow };
  }

  // Moons.
  const moonCount = hot ? 0 : has('moons') ? rng.int(3, 5) : rng.int(0, kind === 'jovian' ? 2 : 1);
  let orbit = Math.max(r.rings ? r.rings.outer + 0.3 : 1.55, 1.55);
  for (let i = 0; i < moonCount; i++) {
    const icy = ice ? 1 : rng.chance(0.45) ? 1 : 0;
    const size = rng.range(0.045, 0.1) * (i === 0 && moonCount > 2 ? 1.25 : 1);
    orbit += size + rng.range(0.12, 0.35);
    r.moons.push({
      size,
      orbit,
      speed: (0.35 / Math.pow(orbit / 1.6, 1.5)) * rng.range(0.9, 1.1),
      phase: rng.range(0, Math.PI * 2),
      incl: rng.range(-0.08, 0.08),
      node: rng.range(0, Math.PI * 2),
      color: icy ? rng.pick(ICY_MOONS) : rng.pick(ROCKY_MOONS),
      icy,
    });
    orbit += size;
  }
  addStructure(r, kind, seed, pal, has);
  if (kind === 'tempest') buildThunderheads(r,pal,traits);
  return { render: r, traits };
}

function buildThunderheads(r: GiantRender, pal: Palette, traits: GiantTrait[]): void {
  const rng = new Rng(mixSeed(r.seed,0x96ce));
  r.variant = rng.pick(['maelstrom','couplet','storm_train','sprites'] as const);
  const pair = r.variant === 'couplet';
  const line = r.variant === 'storm_train';
  const sprites = r.variant === 'sprites';
  r.cells = pair ? 2 : line ? 7 : sprites ? 3 : 1;
  r.sprites = sprites ? rng.range(.094,.132) : 0;
  r.lightning = rng.range(.79,1.07);
  r.lightningColor = pal.festoon;
  r.glow = pal.festoon;
  r.terminator = pal.haze;
  r.hazeAmt = .62;
  // A thunderhead's crown sits above the equatorial horizon. Give
  // the double and single eyes unobstructed space above the pole.
  r.tilt = Math.min(r.tilt, pair ? 13.5 : 19.7);
  r.wind *= 1.92;
  r.stretch = line ? 4.47 : rng.range(1.4,2.34);
  r.turbulence *= line ? .84 : 1.63;
  r.cloudRelief = sprites ? 1.44 : 1.19;
  r.warp = pair ? 1.28 : 1.05;
  r.scale = rng.range(2.13,3.51);
  r.eqWidth = line ? 12 : 5;
  r.contrast = .99;
  r.spin *= .79;
  r.cirrus *= .47;
  traits.unshift('cloud_arc',sprites ? 'redsprites' : pair ? 'cyclone_pair' : line ? 'storm_train' : 'stormeye');

  const lon0 = rng.range(0,360);
  const drift = rng.range(-.009,.009);
  const lat0 = rng.range(12,21);
  const storms: GiantStorm[] = [];
  for (let i = 0; i < r.cells; i++) {
    const sign = i%2 ? -1 : 1;
    const lat = line ? 2.1 + sign*4 : pair ? lat0*sign : (i>0 ? rng.range(-29,-5) : lat0*.57);
    const lon = lon0 + (line ? i*360/r.cells : pair ? (i-.5)*28 : i*117);
    const size = line ? rng.range(.163,.236) : pair ? rng.range(.263,.334) : sprites ? rng.range(.256,.346) : rng.range(.403,.467);
    storms.push({ lat, lon, size, aspect: line ? 1.54 : rng.range(1.04,1.22),
      twist: -sign*rng.range(3.25,4.6), kind: 1, color: pair && i ? pal.festoon : pal.spot, drift });
  }
  r.storms = [...storms,...r.storms].slice(0,8);
}

const SILICATE = ['#efe0c6', '#f4e8d8', '#e6c9a2', '#e9b9a6', '#d9dde0'];

/**
 * Structure that sets the kinds apart beyond palette. Drawn from its own stream after everything
 * else, so the older fields of a given seed are unchanged.
 */
function addStructure(r: GiantRender, kind: GiantKind, seed: number, pal: Palette, has: (t: GiantTrait) => boolean): void {
  const xr = new Rng(mixSeed(seed, SALT[kind] + 0x5f));
  r.cloudRelief = kind === 'icegiant' ? 0.42 : kind === 'exoticgiant' ? 0.9 : 0.65;
  if (r.rings) r.rings.azimuthDetail = xr.range(0.65, 0.95);
  for (const moon of r.moons) moon.craterRelief = xr.range(0.5, 1.0) * (1.0 - moon.icy * 0.55);
  if (kind === 'exoticgiant') {
    // Few broad, crisp jets whose edges fold into chevrons or meanders; a pearlescent deck.
    r.eqWidth = xr.range(11, 17);
    r.bandWidth = xr.range(9, 13);
    r.turbulence *= 0.6;
    r.contrast = Math.max(r.contrast, 0.95);
    r.waveAmp = xr.range(0.035, 0.055);
    r.waveShape = xr.chance(0.55) ? xr.range(0.8, 1) : xr.range(0, 0.2);
    r.waveK = [xr.int(6, 10), xr.int(3, 6)];
    r.sheen = xr.range(0.28, 0.45);
    r.sheenColor = (pal.aurora ?? ['#7dffb0', '#ff7ad9'])[xr.int(0, 1)];
  } else if (kind === 'hotjupiter') {
    r.silicate = xr.range(0.5, 0.8);
    r.silicateColor = xr.pick(SILICATE);
  } else if (kind === 'icegiant') {
    // Never a featureless ball: a bright polar hood, and bright methane streaks when no dark spot.
    r.polarCap = has('darkspot') ? xr.range(0.42, 0.72) : xr.range(0.6, 0.95);
    r.polarCapColor = '#f2fbff';
    if (!has('darkspot')) {
      const n = xr.int(1, 2);
      r.companionClouds = [];
      for (let i = 0; i < n; i++) {
        const lat = xr.range(22, 48) * (xr.chance(0.65) ? -1 : 1);
        r.companionClouds.push({ lat, lon: xr.range(0, 360), size: xr.range(0.035, 0.05), aspect: xr.range(2.4, 3.2), twist: (lat > 0 ? -1 : 1) * xr.range(1.2, 1.8), kind: 0, color: '#f6fcff', drift: xr.range(-0.004, 0.004) });
      }
    }
  } else if (kind === 'roguegiant') {
    const v = xr.pick(['ember_drift', 'aurora_crown', 'brown_dwarf'] as const);
    r.variant = v;
    r.rogue = v === 'brown_dwarf' ? 1.0 : v === 'ember_drift' ? 0.92 : 0.85;
    r.cloudRelief = 0.85;
    r.turbulence *= 1.18;
    if (v === 'aurora_crown') {
      r.aurora = Math.max(r.aurora, xr.range(1.28, 1.55));
      r.thermal = xr.range(0.75, 0.95);
    } else if (v === 'brown_dwarf') {
      r.massEarths = Math.round(logRange(xr, 4800, 14500));
      r.tempK = Math.round(xr.range(1150, 1850));
      r.thermal = xr.range(1.48, 1.82);
      r.lightning = Math.max(r.lightning, 1.15);
    } else {
      r.thermal = xr.range(1.15, 1.38);
      r.sheen = xr.range(0.22, 0.36);
      r.sheenColor = pal.haze;
    }
  }
}

/** Body units that frame the giant (rings and haze; moons may leave it). */
export function giantExtent(r: GiantRender): number {
  let e = 1.08;
  if (r.rings) e = Math.max(e, r.rings.outer);
  if (r.escape > 0) e = Math.max(e, 1 + 0.4 * (r.escapeLen - 1));
  return e;
}

export function measureGiant(r: GiantRender): BodyFeatures {
  const f = emptyFeatures();
  const kind = r.kind;
  f.radiusKm = r.radiusKm;
  f.massEarths = r.massEarths;
  f.temperatureK = r.tempK;
  f.atmosphere = kind === 'icegiant' ? 0.85 : 1;
  f.clouds = Math.min(1, (kind === 'icegiant' ? 0.55 : kind === 'hotjupiter' ? 0.6 : 0.85) + r.cirrus * 0.2 + r.storms.length * 0.015);
  const massK = Math.min(1, Math.log10(Math.max(r.massEarths, 1)) / 3.5);
  const base = kind === 'exoticgiant' ? 0.78 : kind === 'roguegiant' ? 0.72 : kind === 'jovian' ? 0.66 : kind === 'icegiant' ? 0.5 : 0.42;
  f.gasReserve = Math.min(1, base + 0.25 * massK);
  f.iceFraction = kind === 'icegiant' ? 0.6 : 0;
  f.rings = r.rings ? Math.min(1, r.rings.opacity * (0.45 + 0.55 * Math.min(1, (r.rings.outer - r.rings.inner) / 1.1))) : 0;
  f.moons = r.moons.length;
  f.exotic = Math.min(1, (kind === 'exoticgiant' ? 0.42 : kind === 'roguegiant' ? 0.48 : kind === 'hotjupiter' ? 0.18 : 0.06) + r.aurora * 0.12 + r.lightning * 0.08 + r.hexagon * 0.15 + r.escape * 0.1);
  if (kind === 'tempest') {
    f.gasReserve = .57+.26*massK;
    f.exotic = .49+.134*r.lightning+.041*r.aurora+.43*(r.sprites ?? 0);
    f.extra = { storms: r.cells ?? 1 };
  }
  f.volcanism = kind === 'hotjupiter' || kind === 'roguegiant' ? 0.25 * r.thermal : 0;
  f.luminosity = kind === 'roguegiant' ? Math.round(r.thermal * (r.massEarths / 1000) * 1e-4 * 1e4) / 1e4 : 0;
  return f;
}

// --- profiles -----------------------------------------------------------------------------------

export const BAND_TEX = 512;

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const mix3 = (a: number[], b: number[], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * Latitude profiles, texel i ↔ latitude -90° + 180°·(i + 0.5)/BAND_TEX.
 * color: sRGB band colours, alpha = high-cloud (cirrus) mask.
 * wind: r = zonal wind (0.5 = calm), g = shear (eddy activity), b = belt-ness.
 */
export function buildBandProfile(r: GiantRender): { color: Uint8Array; wind: Uint8Array; festoonLat: number } {
  const rng = new Rng(r.bandSeed);
  const noise = new Simplex3(rng.next);
  const light = r.light.map(hexRgb);
  const dark = r.dark.map(hexRgb);
  const polar = hexRgb(r.polar);

  // Band edges for each hemisphere (degrees from the equator).
  const hemi = (): number[] => {
    const edges: number[] = [];
    let lat = r.eqWidth * rng.range(0.85, 1.15);
    edges.push(lat);
    while (lat < r.polarLat + 8) {
      lat += r.bandWidth * rng.range(0.6, 1.4) * (1 - 0.3 * (lat / 90));
      edges.push(lat);
    }
    return edges;
  };
  const north = hemi();
  const south = hemi();
  const colorsFor = (edges: number[]) =>
    edges.map((_, i) => {
      const isBelt = i % 2 === 0;
      const src = isBelt ? dark : light;
      let c = mix3(rng.pick(src), rng.pick(src), rng.next() * 0.5);
      // Some belts are faded, some zones are tinted, for variety.
      if (isBelt && rng.chance(0.25)) c = mix3(c, rng.pick(light), rng.range(0.3, 0.55));
      if (!isBelt && rng.chance(0.2)) c = mix3(c, rng.pick(dark), rng.range(0.15, 0.3));
      const k = rng.range(0.94, 1.06);
      return { c: [c[0] * k, c[1] * k, c[2] * k], soft: rng.range(0.5, 2.6), belt: isBelt ? 1 : 0 };
    });
  const eqColor = mix3(rng.pick(light), rng.pick(light), 0.5);
  const nCols = colorsFor(north);
  const sCols = colorsFor(south);
  const jetsN = north.map(() => rng.range(0.55, 1));
  const jetsS = south.map(() => rng.range(0.55, 1));
  const mean = light.reduce((s, c) => [s[0] + c[0] / light.length, s[1] + c[1] / light.length, s[2] + c[2] / light.length], [0, 0, 0]);
  const cirrusLats = [rng.range(18, 32), -rng.range(22, 40), rng.range(40, 55)];

  const color = new Uint8Array(BAND_TEX * 4);
  const wind = new Uint8Array(BAND_TEX * 4);
  const windVals = new Float32Array(BAND_TEX);
  const beltVals = new Float32Array(BAND_TEX);
  for (let i = 0; i < BAND_TEX; i++) {
    const lat = -90 + (180 * (i + 0.5)) / BAND_TEX;
    const a = Math.abs(lat);
    const edges = lat >= 0 ? north : south;
    const cols = lat >= 0 ? nCols : sCols;
    const jets = lat >= 0 ? jetsN : jetsS;
    // Colour: equatorial zone, then the band containing |lat|, blended softly at the edges.
    let c: number[] = eqColor;
    let belt = 0;
    for (let k = 0; k < edges.length; k++) {
      const t = smoothstep(edges[k] - cols[k].soft, edges[k] + cols[k].soft, a);
      if (t <= 0) break;
      c = mix3(c, cols[k].c, t);
      belt = belt + (cols[k].belt - belt) * t;
    }
    // Fine sub-bands.
    const sub = noise.fbm(lat * 0.32, 3.7, 0, 3) * 0.09 + noise.noise(lat * 1.3, 9.1, 0) * 0.04;
    c = [c[0] * (1 + sub), c[1] * (1 + sub), c[2] * (1 + sub)];
    // Polar hoods.
    const pol = smoothstep(r.polarLat - 6, r.polarLat + 10, a);
    c = mix3(c, mix3(polar, c, 0.25 + 0.15 * noise.noise(lat * 0.5, 1.1, 0)), pol * 0.85);
    c = mix3(mean, c, r.contrast);
    const o = i * 4;
    color[o] = Math.round(Math.max(0, Math.min(1, c[0])) * 255);
    color[o + 1] = Math.round(Math.max(0, Math.min(1, c[1])) * 255);
    color[o + 2] = Math.round(Math.max(0, Math.min(1, c[2])) * 255);
    let cir = 0;
    for (const cl of cirrusLats) cir = Math.max(cir, Math.exp(-(((lat - cl) / 4) ** 2)));
    color[o + 3] = Math.round(cir * 255);

    // Wind: alternating jets on the band edges plus the equatorial jet.
    let w = r.equatorJet * Math.exp(-((lat / (r.eqWidth * 1.1)) ** 2));
    for (let k = 0; k < edges.length; k++) {
      const s = k % 2 === 0 ? 1 : -1;
      w += s * jets[k] * (1 - 0.45 * (edges[k] / 90)) * Math.exp(-(((a - edges[k]) / 2.6) ** 2)) * 0.8;
    }
    if (r.kind === 'icegiant') w += 0.7 * Math.exp(-(((a - 62) / 16) ** 2));
    windVals[i] = w;
    beltVals[i] = belt;
  }
  let maxW = 1e-6;
  for (let i = 0; i < BAND_TEX; i++) maxW = Math.max(maxW, Math.abs(windVals[i]));
  let maxS = 1e-6;
  const shear = new Float32Array(BAND_TEX);
  for (let i = 0; i < BAND_TEX; i++) {
    const a = windVals[Math.max(0, i - 1)];
    const b = windVals[Math.min(BAND_TEX - 1, i + 1)];
    shear[i] = Math.abs(b - a);
    maxS = Math.max(maxS, shear[i]);
  }
  for (let i = 0; i < BAND_TEX; i++) {
    const o = i * 4;
    wind[o] = Math.round((0.5 + 0.5 * (windVals[i] / maxW)) * 255);
    wind[o + 1] = Math.round(Math.sqrt(shear[i] / maxS) * 255);
    wind[o + 2] = Math.round(beltVals[i] * 255);
    wind[o + 3] = 255;
  }
  return { color, wind, festoonLat: north[0] };
}

export const RING_TEX = 1024;

/** sRGB ring colours with alpha = optical density, u = 0 inner edge … 1 outer edge. */
export function buildRingProfile(rings: GiantRings): Uint8Array {
  const rng = new Rng(rings.seed);
  const noise = new Simplex3(rng.next);
  const c1 = hexRgb(rings.c1);
  const c2 = hexRgb(rings.c2);
  const out = new Uint8Array(RING_TEX * 4);
  // Broad structure: faint inner ring, dense main ring, a division, an outer ring, a thin edge ringlet.
  const b0 = rng.range(0.18, 0.3);
  const b1 = rng.range(0.55, 0.66);
  const gapW = rng.range(0.035, 0.07);
  const a1 = rng.range(0.88, 0.94);
  const encke = rng.range(b1 + gapW + 0.06, a1 - 0.04);
  const fRing = rng.range(0.955, 0.98);
  const narrowLines = Array.from({ length: rng.int(5, 9) }, () => ({ at: rng.range(0.05, 0.98), w: rng.range(0.003, 0.012), d: rng.range(0.5, 1) }));
  for (let i = 0; i < RING_TEX; i++) {
    const u = i / (RING_TEX - 1);
    let broad = 0.22 * smoothstep(0.0, 0.04, u) * (1 - smoothstep(b0 - 0.01, b0 + 0.01, u));
    broad += 0.95 * smoothstep(b0 - 0.012, b0 + 0.012, u) * (1 - smoothstep(b1 - 0.006, b1 + 0.004, u));
    broad += 0.06 * smoothstep(b1, b1 + 0.01, u) * (1 - smoothstep(b1 + gapW - 0.01, b1 + gapW, u));
    broad += 0.62 * smoothstep(b1 + gapW - 0.006, b1 + gapW + 0.004, u) * (1 - smoothstep(a1 - 0.006, a1 + 0.004, u));
    broad *= 1 - 0.92 * Math.exp(-(((u - encke) / 0.006) ** 2));
    broad += 0.55 * Math.exp(-(((u - fRing) / 0.005) ** 2));
    // Ringlets of many scales.
    let d = broad * (0.62 + 0.38 * (0.5 + 0.5 * noise.fbm(u * 18, 0.5, 0, 3)));
    d *= 0.82 + 0.18 * noise.noise(u * 140, 2.5, 0);
    d *= 0.9 + 0.1 * noise.noise(u * 420, 7.5, 0);
    // Narrow-ring systems: a few dark ringlets on faint dust.
    let narrow = 0.05 * (0.5 + 0.5 * noise.fbm(u * 6, 4.4, 0, 2));
    for (const l of narrowLines) narrow += l.d * Math.exp(-(((u - l.at) / l.w) ** 2));
    d = d + (Math.min(1, narrow) - d) * rings.narrow;
    d *= smoothstep(0.0, 0.03, u) * (1 - smoothstep(0.985, 1.0, u));
    d = Math.max(0, Math.min(1, d));
    const tint = Math.max(0, Math.min(1, 0.5 + 0.55 * noise.fbm(u * 3.2, 9.1, 0, 2) + 0.3 * (u - 0.5)));
    const shade = (0.86 + 0.14 * noise.noise(u * 90, 3.3, 0)) * (0.8 + 0.2 * Math.min(1, broad * 1.4 + rings.narrow));
    const o = i * 4;
    for (let k = 0; k < 3; k++) out[o + k] = Math.round(Math.max(0, Math.min(1, (c1[k] + (c2[k] - c1[k]) * tint) * shade)) * 255);
    out[o + 3] = Math.round(d * 255);
  }
  return out;
}
