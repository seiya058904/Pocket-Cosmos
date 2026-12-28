import { Rng, mixSeed } from '../../core/rng';
import type { BuiltBody } from '../../cosmos/archetypes';
import type { Grade } from '../../cosmos/spec';

/*
 * Render parameters and deterministic builders for the anomaly archetypes. Everything here
 * is plain data (JSON-serialisable, no Three.js) so `measure()` can run in Node.
 * Colours are linear RGB.
 */

export type Vec3 = [number, number, number];

// ------------------------------------------------------------------------------------------------
// Black hole

export interface BlackHoleCompanion {
  /** Orbit radius (body units), inclination (rad), phase (rad), period (s). */
  orbit: number;
  incl: number;
  phase: number;
  period: number;
  /** Star radius (body units) and colour. */
  radius: number;
  color: Vec3;
}

export interface BlackHoleParams {
  kind: 'blackhole';
  /** Enables the structured accretion profile. Older specimens keep their original disc. */
  accretionProfile?: 1;
  variant: 'classic' | 'hot' | 'ember' | 'exotic' | 'quasar' | 'wormhole';
  /** Flavour for the appraisal. */
  massSolar: number;
  eddington: number;
  /** Event horizon radius, disc inner edge and outer radius (body units). */
  rs: number;
  discIn: number;
  discOut: number;
  /** Disc frame tilt (rad) relative to the body frame. */
  tiltX: number;
  tiltZ: number;
  /** Colour temperature 0 (deep amber) … 1 (blue-white). */
  temp: number;
  /** Multiplicative tint of the disc palette (1,1,1 = blackbody). */
  tint: Vec3;
  /** Disc brightness, thickness (corona), turbulence contrast, spiral arms, Doppler strength. */
  bright: number;
  thick: number;
  turb: number;
  arms: number;
  beaming: number;
  /** Rotation sense of the disc. */
  spin: 1 | -1;
  /** Relativistic jets: brightness (0 = none), length (body units, unconstrained), colour. */
  jets: number;
  jetLength: number;
  jetColor: Vec3;
  companion: BlackHoleCompanion | null;
  /** Background galaxy lensed into an Einstein ring (offset angle in rad, colour, brightness). */
  lensedGalaxy: { offset: number; angle: number; color: Vec3; bright: number } | null;
  /** 0..1 extra quasar luminosity (glow halo, white-hot disc). */
  quasar: number;
  /** Wormhole: the far sky seen through the throat. */
  wormhole: { skyA: Vec3; skyB: Vec3; rot: Vec3 } | null;
  /** Noise domain offset. */
  noise: Vec3;
}

// ------------------------------------------------------------------------------------------------
// Shattered planet

export interface ShatteredParams {
  kind: 'shattered';
  /** Resolves the fracture-wall material and the larger craters on new specimens. */
  fractureProfile?: 1;
  variant: 'terran' | 'desert' | 'ice' | 'volcanic' | 'crystal';
  /** Seeds the fracture layout and terrain. */
  genSeed: number;
  chunks: number;
  /** Unit vector towards the impact (smaller fragments there, they fly further). */
  impact: Vec3;
  /** How far the fragments have flown (frozen mid-explosion), body units. */
  spread: number;
  /** Radius of the exposed core. */
  coreR: number;
  coreColor: Vec3;
  coreHot: Vec3;
  coreBright: number;
  /** Crust palette and sea level of the (dried) oceans. */
  crustLow: Vec3;
  crustHigh: Vec3;
  seabed: Vec3;
  rock: Vec3;
  ice: Vec3;
  seaLevel: number;
  iceCaps: number;
  /** Strata bands from crust to deep mantle. */
  strataA: Vec3;
  strataB: Vec3;
  strataC: Vec3;
  /** Crack glow / hot fracture colour. */
  glow: Vec3;
  crystal: number;
  fossil: number;
  embers: number;
  ring: { inner: number; outer: number; tiltX: number; tiltZ: number; rocks: number; dust: number } | null;
  /** Count of loose rocks drifting around the fragments. */
  rubble: number;
  radiusKm: number;
  massEarths: number;
}

// ------------------------------------------------------------------------------------------------
// Nebula

export interface NebulaStar {
  p: Vec3;
  c: Vec3;
  lum: number;
}

export interface NebulaParams {
  kind: 'nebula';
  /** A density-field morphology stored with the specimen. Older clouds keep their original field. */
  morphology?: 'bubble' | 'pillars' | 'filaments' | 'bipolar' | 'arcs';
  variant: 'emission' | 'hubble' | 'violet' | 'emerald' | 'rose';
  /** Main emission (Hα-like), high-ionisation core (OIII-like), reflection, dust tint, rims. */
  cA: Vec3;
  cB: Vec3;
  cC: Vec3;
  cDust: Vec3;
  cRim: Vec3;
  density: number;
  dust: number;
  warp: number;
  freq: number;
  aniso: Vec3;
  offset: Vec3;
  swirl: number;
  cavity: number;
  pillars: number;
  reflection: number;
  brightness: number;
  stars: NebulaStar[];
  jets: { star: number; dir: Vec3; length: number; color: Vec3 } | null;
  massSolar: number;
  radiusLy: number;
}

export interface ProtoDiscGap {
  r: number;
  width: number;
  phase: number;
  speed: number;
  planetSize: number;
}

export interface ProtoDiscParams {
  kind: 'protodisc';
  variant: 'alma_rings' | 'spiral_arms' | 'bipolar_birth';
  starTemp: number;
  starColor: Vec3;
  dustA: Vec3;
  dustB: Vec3;
  jetColor: Vec3;
  discIn: number;
  discOut: number;
  flare: number;
  tiltX: number;
  tiltZ: number;
  spiralArms: number;
  gapCount: number;
  gaps: ProtoDiscGap[];
  jetStrength: number;
  jetLen: number;
  brightness: number;
  noise: Vec3;
  massSolar: number;
  radiusAu: number;
}

export interface CometParams {
  kind: 'comet';
  seed: number;
  variant: 'contact' | 'needle' | 'sundiver' | 'splinter';
  /** Half axes, neck radius factor and shear define the resolved solid. */
  axes: Vec3;
  waist: number;
  shear: number;
  ice: number;
  tilt: number;
  phase: number;
  spin: number;
  tail: number;
  bend: number;
  fan: number;
  gas: Vec3;
  ion: Vec3;
  dust: Vec3;
  pits: { u: number; v: number; width: number; depth: number; jet: number }[];
  fragments: { offset: Vec3; size: number; speed: number }[];
  radiusKm: number;
  density: number;
  tempK: number;
}

export interface GalaxyParams {
  kind: 'galaxy';
  variant: 'grand' | 'barred' | 'cartwheel' | 'tidal';
  seed: number;
  arms: number;
  winding: number;
  bar: number;
  phase: number;
  spin: number;
  tiltX: number;
  tiltZ: number;
  height: number;
  dust: number;
  activity: number;
  offset: Vec3;
  bulge: Vec3;
  disc: Vec3;
  knots: Vec3;
  radiusLy: number;
  stars: number;
}

export type AnomalyParams = BlackHoleParams | ShatteredParams | NebulaParams | ProtoDiscParams | CometParams | GalaxyParams;

// ------------------------------------------------------------------------------------------------
// helpers

const srgb = (hex: number): Vec3 => {
  const f = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [f(((hex >> 16) & 255) / 255), f(((hex >> 8) & 255) / 255), f((hex & 255) / 255)];
};
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const rv = (v: Vec3, d = 4): Vec3 => [round(v[0], d), round(v[1], d), round(v[2], d)];
const mixv = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scalev = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

function weighted<T>(rng: Rng, items: ReadonlyArray<readonly [T, number]>): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let x = rng.next() * total;
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[items.length - 1][0];
}

/** How many optional traits a grade usually gets. */
const traitBudget = (rng: Rng, grade: Grade) => (grade <= 2 ? rng.int(0, 1) : grade === 3 ? rng.int(1, 2) : rng.int(2, 3));

/** Pick up to n distinct trait ids from weighted candidates. */
function pickTraits(rng: Rng, n: number, pool: Array<[string, number]>): string[] {
  const out: string[] = [];
  const left = pool.filter(([, w]) => w > 0);
  while (out.length < n && left.length) {
    const id = weighted(rng, left);
    out.push(id);
    left.splice(
      left.findIndex(([x]) => x === id),
      1,
    );
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// builders

export function buildBlackHole(seed: number, grade: Grade): BuiltBody {
  const rng = new Rng(mixSeed(seed, 0xb1ac0e));
  // The two showpieces are rolled first: a quasar (always with jets) or a wormhole (no disc to
  // blaze, no jets); the remaining trait budget is filled from what fits with them.
  const budget = traitBudget(rng, grade);
  const special = weighted(rng, [
    ['none', 1],
    ['quasar', grade >= 4 ? 0.3 : 0],
    ['wormhole', grade >= 4 ? 0.16 : grade === 3 ? 0.07 : 0],
  ] as const);
  const traits: string[] = special === 'quasar' ? ['quasar', 'jets'] : special === 'wormhole' ? ['wormhole'] : [];
  traits.push(
    ...pickTraits(rng, Math.max(special === 'none' ? 0 : 1, budget - traits.length), [
      ['jets', special === 'none' ? 3 : 0],
      ['companion', 2.4],
      ['einstein_ring', 2.2],
      ['blazing_disc', special === 'none' ? 2 : 0],
    ]),
  );

  const has = (id: string) => traits.includes(id);
  const variant: BlackHoleParams['variant'] = has('wormhole')
    ? 'wormhole'
    : has('quasar')
      ? 'quasar'
      : weighted(rng, [
          ['classic', 5],
          ['hot', 3],
          ['ember', 2.4],
          ['exotic', grade >= 3 ? 1.6 : 0.6],
        ] as const);

  const rs = rng.range(0.33, 0.39);
  const spinIn = rng.range(2.35, 3.2);
  let discOut = rng.range(2.25, 2.75) + (grade >= 4 ? 0.2 : 0);
  let temp = rng.range(0.25, 0.55);
  let tint: Vec3 = [1, 1, 1];
  let bright = rng.range(0.9, 1.2);
  let thick = rng.chance(0.25) ? rng.range(0.45, 0.85) : rng.range(0.05, 0.3);
  let turb = rng.range(0.55, 1);
  if (variant === 'hot') {
    temp = rng.range(0.68, 0.9);
    bright *= 1.1;
  } else if (variant === 'ember') {
    temp = rng.range(0.0, 0.18);
    thick = Math.max(thick, rng.range(0.35, 0.7));
    bright *= 0.95;
  } else if (variant === 'exotic') {
    temp = rng.range(0.35, 0.7);
    tint = rng.pick<Vec3>([
      [1.15, 0.55, 1.35],
      [0.55, 1.05, 1.35],
      [1.3, 0.62, 0.78],
      [0.7, 1.25, 0.95],
    ]);
  } else if (variant === 'quasar') {
    temp = rng.range(0.8, 1);
    bright *= 1.35;
    thick = Math.max(thick, 0.5);
    discOut += 0.15;
  }
  if (has('blazing_disc')) {
    temp = Math.min(1, temp + 0.3);
    bright *= 1.45;
  }
  if (variant === 'wormhole') {
    bright = 0.35;
    thick = 0.15;
    discOut = rng.range(1.9, 2.2);
  }

  const jets = has('jets') ? (variant === 'quasar' ? rng.range(1.6, 2.1) : rng.range(0.9, 1.3)) : 0;
  const jetLength = jets > 0 ? discOut * rng.range(1.5, 1.9) : 0;
  const jetColor: Vec3 = variant === 'exotic' ? rv(mixv([0.55, 0.7, 1], tint, 0.5)) : rng.pick<Vec3>([
    [0.5, 0.68, 1.0],
    [0.62, 0.58, 1.0],
    [0.45, 0.85, 1.0],
  ]);

  const companion: BlackHoleCompanion | null = has('companion')
    ? {
        orbit: discOut * rng.range(1.08, 1.22),
        incl: rng.range(-0.35, 0.35),
        phase: rng.range(0, Math.PI * 2),
        period: rng.range(70, 120),
        radius: rng.range(0.11, 0.16),
        color: rng.pick<Vec3>([
          [1.0, 0.78, 0.5],
          [0.7, 0.82, 1.0],
          [1.0, 0.55, 0.32],
          [1.0, 0.95, 0.85],
        ]),
      }
    : null;

  const lensedGalaxy = has('einstein_ring')
    ? {
        offset: rng.range(0.004, 0.02),
        angle: rng.range(0, Math.PI * 2),
        color: rng.pick<Vec3>([
          [1.0, 0.86, 0.62],
          [0.75, 0.85, 1.0],
          [1.0, 0.7, 0.85],
        ]),
        bright: rng.range(1.4, 2.0),
      }
    : null;

  const wormhole =
    variant === 'wormhole'
      ? {
          skyA: rng.pick<Vec3>([
            [0.25, 0.65, 1.0],
            [1.0, 0.45, 0.25],
            [0.45, 1.0, 0.6],
            [0.95, 0.4, 1.0],
          ]),
          skyB: rng.pick<Vec3>([
            [1.0, 0.85, 0.5],
            [0.4, 0.5, 1.0],
            [1.0, 0.5, 0.7],
          ]),
          rot: rv([rng.range(-3, 3), rng.range(-3, 3), rng.range(-3, 3)]),
        }
      : null;

  const massSolar =
    variant === 'quasar'
      ? 10 ** rng.range(8.3, 9.8)
      : grade >= 4
        ? 10 ** rng.range(6, 9)
        : grade === 3
          ? 10 ** rng.range(2.5, 6.5)
          : 10 ** rng.range(0.75, 2);
  const params: BlackHoleParams = {
    kind: 'blackhole',
    accretionProfile: 1,
    variant,
    massSolar: Number(massSolar.toPrecision(3)),
    eddington: round(variant === 'quasar' ? rng.range(0.6, 1) : rng.range(0.03, 0.3), 3),
    rs: round(rs),
    discIn: round(rs * spinIn),
    discOut: round(discOut),
    // Biased so the usual camera views (10–15° above the stage plane) see the disc close to edge-on.
    tiltX: round(rng.range(-0.2, 0.1)),
    tiltZ: round(rng.range(-0.06, 0.16)),
    temp: round(temp),
    tint: rv(tint),
    bright: round(bright),
    thick: round(thick),
    turb: round(turb),
    arms: rng.pick([0, 2, 2, 3, 4]),
    beaming: round(rng.range(0.55, 0.95)),
    spin: rng.chance(0.5) ? 1 : -1,
    jets: round(jets),
    jetLength: round(jetLength),
    jetColor: rv(jetColor),
    companion: companion && { ...companion, orbit: round(companion.orbit), incl: round(companion.incl), phase: round(companion.phase), period: round(companion.period, 1), radius: round(companion.radius), color: rv(companion.color) },
    lensedGalaxy: lensedGalaxy && { ...lensedGalaxy, offset: round(lensedGalaxy.offset), angle: round(lensedGalaxy.angle), bright: round(lensedGalaxy.bright), color: rv(lensedGalaxy.color) },
    quasar: variant === 'quasar' ? round(rng.range(0.7, 1)) : 0,
    wormhole,
    noise: rv([rng.range(0, 1), rng.range(0, 1), rng.range(0, 1)]),
  };
  return { render: params as unknown as Record<string, unknown>, traits, civ: 0 };
}

const SHATTER_PALETTES: Record<ShatteredParams['variant'], { low: number; high: number; seabed: number; rock: number; ice: number; a: number; b: number; c: number; glow: number; core: number; hot: number }> = {
  terran: { low: 0x5d7a3a, high: 0x8a6a48, seabed: 0xa89272, rock: 0x5f5852, ice: 0xe9f0f6, a: 0x6a5546, b: 0x8c4c31, c: 0xbf5a2c, glow: 0xff6a1e, core: 0xff7a1a, hot: 0xffe0a0 },
  desert: { low: 0xc4884a, high: 0x8f5636, seabed: 0xd2b283, rock: 0x6c4a37, ice: 0xf2ece2, a: 0x7a4b34, b: 0xa1462a, c: 0xd8652a, glow: 0xff7a26, core: 0xff8a2a, hot: 0xfff0b0 },
  ice: { low: 0xcfe1ef, high: 0xa3bacd, seabed: 0xe9f1f8, rock: 0x56616d, ice: 0xf6fbff, a: 0x5e6c7a, b: 0x544e6b, c: 0xa8506a, glow: 0xff6a3c, core: 0xff6040, hot: 0xffd8c0 },
  volcanic: { low: 0x34302f, high: 0x47403c, seabed: 0x5c4b40, rock: 0x231f1f, ice: 0x9a9090, a: 0x3a2b27, b: 0x6e2b1d, c: 0xc63c14, glow: 0xff4a10, core: 0xff5010, hot: 0xffc080 },
  crystal: { low: 0x9d90c8, high: 0xbcb4e0, seabed: 0xe0daf4, rock: 0x5d527a, ice: 0xf4f0ff, a: 0x3f3866, b: 0x4d4c90, c: 0x58b8e8, glow: 0x7af0ff, core: 0x8ff6ff, hot: 0xf4ffff },
};

export function buildShattered(seed: number, grade: Grade): BuiltBody {
  const rng = new Rng(mixSeed(seed, 0x5a77e2));
  const traits = pickTraits(rng, Math.max(1, traitBudget(rng, grade)), [
    ['molten_core', 3],
    ['debris_ring', 3],
    ['embers', 1.6],
    ['fossil_sea', 1.4],
    ['crystal_heart', grade >= 3 ? 1.1 : 0.25],
  ]);
  const has = (id: string) => traits.includes(id);
  const variant: ShatteredParams['variant'] = has('crystal_heart')
    ? 'crystal'
    : weighted(rng, [
        ['terran', 4],
        ['desert', 3],
        ['ice', 2.5],
        ['volcanic', 2.5],
      ] as const);
  // Crystal hearts don't burn; dried seas need a world that had seas.
  if (variant === 'crystal' && has('molten_core')) traits.splice(traits.indexOf('molten_core'), 1);
  if (variant === 'volcanic' && has('fossil_sea')) traits.splice(traits.indexOf('fossil_sea'), 1);
  const pal = SHATTER_PALETTES[variant];
  const molten = has('molten_core');
  const ring = has('debris_ring');
  const spread = rng.range(0.42, 0.6) + (grade >= 4 ? 0.06 : 0);
  const ringInner = 1 + spread * 1.35 + rng.range(0.05, 0.2);
  const params: ShatteredParams = {
    kind: 'shattered',
    fractureProfile: 1,
    variant,
    genSeed: mixSeed(seed, 0x9e3779b1) >>> 0,
    chunks: rng.int(11, 15) + (grade >= 3 ? 2 : 0) + (grade >= 4 ? 2 : 0),
    impact: rv(rng.unitVector()),
    spread: round(spread),
    coreR: round(molten ? rng.range(0.4, 0.46) : rng.range(0.32, 0.38)),
    coreColor: rv(srgb(pal.core)),
    coreHot: rv(srgb(pal.hot)),
    coreBright: round(molten ? rng.range(2.6, 3.4) : rng.range(1.5, 2)),
    crustLow: rv(srgb(pal.low)),
    crustHigh: rv(srgb(pal.high)),
    seabed: rv(srgb(pal.seabed)),
    rock: rv(srgb(pal.rock)),
    ice: rv(srgb(pal.ice)),
    seaLevel: round(has('fossil_sea') ? rng.range(0.0, 0.12) : rng.range(-0.35, -0.15)),
    iceCaps: round(variant === 'ice' ? rng.range(0.6, 1) : variant === 'volcanic' || variant === 'desert' ? 0 : rng.range(0, 0.5)),
    strataA: rv(srgb(pal.a)),
    strataB: rv(srgb(pal.b)),
    strataC: rv(srgb(pal.c)),
    glow: rv(srgb(pal.glow)),
    crystal: variant === 'crystal' ? 1 : 0,
    fossil: has('fossil_sea') ? 1 : 0,
    embers: has('embers') ? 1 : 0,
    ring: ring
      ? {
          inner: round(ringInner),
          outer: round(ringInner + rng.range(0.45, 0.7)),
          tiltX: round(rng.range(-0.45, 0.45)),
          tiltZ: round(rng.range(-0.3, 0.3)),
          rocks: rng.int(700, 1100),
          dust: round(rng.range(0.6, 1)),
        }
      : null,
    rubble: rng.int(60, 110),
    radiusKm: Math.round(rng.range(2600, 7800)),
    massEarths: round(rng.range(0.15, 1.6), 3),
  };
  return { render: params as unknown as Record<string, unknown>, traits, civ: 0 };
}

const NEBULA_PALETTES: Record<NebulaParams['variant'], { a: number; b: number; c: number; dust: number; rim: number }> = {
  emission: { a: 0xff4f78, b: 0x3fe6d6, c: 0x5c8cff, dust: 0x24130f, rim: 0xffc29a },
  hubble: { a: 0xffa83a, b: 0x2fd2ff, c: 0x4d7bff, dust: 0x1e140c, rim: 0xffe6b8 },
  violet: { a: 0xe048d8, b: 0x5aa8ff, c: 0x7a7cff, dust: 0x1a0f22, rim: 0xffc8ff },
  emerald: { a: 0x1fae74, b: 0x5fc8e8, c: 0x4a8cff, dust: 0x0c1a16, rim: 0xffeaa0 },
  rose: { a: 0xff6f8f, b: 0xb59bff, c: 0x6fa0ff, dust: 0x22121a, rim: 0xffd6c8 },
};

const STAR_COLORS: Vec3[] = [
  [0.62, 0.74, 1.0],
  [0.78, 0.86, 1.0],
  [1.0, 0.97, 0.92],
  [0.7, 0.8, 1.0],
  [1.0, 0.86, 0.7],
];

export function buildNebula(seed: number, grade: Grade): BuiltBody {
  const rng = new Rng(mixSeed(seed, 0x4eb01a));
  const traits = pickTraits(rng, Math.max(1, traitBudget(rng, grade)), [
    ['young_stars', 3],
    ['pillars', 3],
    ['hh_jets', 1.8],
    ['wind_cavity', 2],
    ['reflection', 1.8],
  ]);
  const has = (id: string) => traits.includes(id);
  const variant = weighted(rng, [
    ['emission', 4],
    ['hubble', 3],
    ['violet', 2],
    ['rose', 2],
    ['emerald', grade >= 3 ? 1.4 : 0.6],
  ] as const);
  const pal = NEBULA_PALETTES[variant];

  // The main (most luminous) star sits near the middle; the rest scatter around it.
  const nStars = has('young_stars') ? rng.int(6, 8) : rng.int(3, 4);
  const stars: NebulaStar[] = [];
  for (let i = 0; i < nStars; i++) {
    const v = rng.unitVector();
    const r = i === 0 ? rng.range(0.0, 0.18) : rng.range(0.22, 0.62);
    const lum = i === 0 ? rng.range(1.6, 2.2) * (has('young_stars') ? 1.2 : 1) : rng.range(0.35, 1.0);
    stars.push({ p: rv([v[0] * r, v[1] * r * 0.8, v[2] * r]), c: rv(rng.pick(STAR_COLORS)), lum: round(lum) });
  }
  const jets = has('hh_jets')
    ? {
        star: Math.min(nStars - 1, 1),
        dir: rv(rng.unitVector()),
        length: round(rng.range(0.5, 0.75)),
        color: rv(srgb(rng.pick([0xff7aa8, 0x9fd8ff, 0xffd08a]))),
      }
    : null;

  const params: NebulaParams = {
    kind: 'nebula',
    morphology: ({ emission: 'bubble', hubble: 'pillars', violet: 'filaments', emerald: 'bipolar', rose: 'arcs' } as const)[variant],
    variant,
    cA: rv(srgb(pal.a)),
    cB: rv(srgb(pal.b)),
    cC: rv(srgb(pal.c)),
    cDust: rv(srgb(pal.dust)),
    cRim: rv(srgb(pal.rim)),
    density: round(rng.range(0.85, 1.15)),
    dust: round(has('pillars') ? rng.range(0.75, 1) : rng.range(0.3, 0.7)),
    warp: round(rng.range(0.6, 1.1)),
    freq: round(rng.range(0.85, 1.2)),
    aniso: rv([rng.range(0.9, 1.15), rng.range(0.85, 1.25), rng.range(0.9, 1.15)]),
    offset: rv([rng.range(0, 1), rng.range(0, 1), rng.range(0, 1)]),
    swirl: round(rng.range(0.6, 1.2) * (rng.chance(0.5) ? 1 : -1)),
    cavity: round(has('wind_cavity') ? rng.range(0.32, 0.42) : rng.range(0.1, 0.16)),
    pillars: has('pillars') ? 1 : 0,
    reflection: round(has('reflection') ? 1 : rng.range(0.1, 0.3)),
    brightness: round(rng.range(0.9, 1.15) * (grade >= 4 ? 1.1 : 1)),
    stars,
    jets,
    massSolar: Math.round(10 ** rng.range(2.2, 4.2)),
    radiusLy: round(rng.range(0.6, 3.5), 2),
  };
  return { render: params as unknown as Record<string, unknown>, traits, civ: 0 };
}

const PROTODISC_PALETTES: Record<ProtoDiscParams['variant'], { star: number; a: number; b: number; jet: number }> = {
  alma_rings: { star: 0xffe8c2, a: 0xffa652, b: 0x7c2d1e, jet: 0x86c8ff },
  spiral_arms: { star: 0xd8ecff, a: 0xf0c27a, b: 0x4e3a78, jet: 0xa4b8ff },
  bipolar_birth: { star: 0xe6f2ff, a: 0xff9258, b: 0x5c2440, jet: 0x6ce8ff },
};

export function buildGalaxy(seed: number, grade: Grade): BuiltBody {
  const rng = new Rng(mixSeed(seed, 0xee197));
  const variant = weighted(rng, [
    ['grand', 4], ['barred', 3], ['cartwheel', 1.65], ['tidal', grade > 2 ? 2.2 : 1],
  ] as const);
  const traits = [({ grand: 'grand_design', barred: 'stellar_bar', cartwheel: 'ringburst', tidal: 'tidal_bridge' })[variant]];
  const burst = rng.chance(.13 + .12 * grade) || variant === 'cartwheel';
  if (burst) traits.push('starburst');
  const [old, young, hii] = rng.pick([
    [0xffcc89, 0x75bcff, 0xff5267], [0xffd5a1, 0x7a93ff, 0xff428d],
    [0xffe2b5, 0x66deee, 0xff8174], [0xffb981, 0xab90ff, 0xff6674],
  ]);
  const radiusLy = rng.int(210, 940) * 100;
  const p: GalaxyParams = {
    kind: 'galaxy', variant, seed: seed >>> 0,
    arms: variant === 'grand' ? rng.pick([2, 2, 3, 4]) : variant === 'cartwheel' ? rng.int(11, 17) : 2,
    winding: round((variant === 'barred' ? rng.range(2.1, 3.15) : rng.range(2.5, 4.35)) * (rng.chance(.5) ? 1 : -1)),
    bar: variant === 'barred' ? round(rng.range(.255,.391)) : 0,
    phase: round(rng.range(-Math.PI,Math.PI)),
    spin: round(rng.range(.021,.058)),
    tiltX: round(rng.range(.29,.58)), tiltZ: round(rng.range(-.42,.29)),
    height: round(rng.range(.83,1.32)), dust: round(rng.range(.72,1.41)),
    activity: round(burst ? rng.range(.85,1.46) : rng.range(.18,.47)),
    offset: rv([rng.next(), rng.next(), rng.next()]),
    bulge: rv(srgb(old)), disc: rv(srgb(young)), knots: rv(srgb(hii)),
    radiusLy,
    stars: Math.round(radiusLy ** 2 * rng.range(25,135) / 1e8) * 1e8,
  };
  return { render: p as unknown as Record<string, unknown>, traits, civ: 0 };
}

export function buildComet(seed: number, grade: Grade): BuiltBody {
  const rng = new Rng(mixSeed(seed, 0xcc46e1));
  const variant = weighted(rng, [
    ['contact', 3], ['needle', 2], ['sundiver', 2], ['splinter', grade > 2 ? 2.4 : 1],
  ] as const);
  const traits: string[] = ['ion_tail'];
  if (variant === 'contact') traits.push('double_lobe');
  if (variant === 'splinter') traits.push('comet_train');
  const active = variant === 'sundiver' || rng.chance(.22 + grade * .13);
  if (active) traits.push('ice_geysers');
  const jets = active ? rng.int(5,9) : 0;
  const hot = variant === 'sundiver';
  const ice = round(hot ? rng.range(.09, .21) : rng.range(.25, .58));
  const axes: Vec3 = variant === 'needle' ? [.845,.218,.246]
    : variant === 'contact' ? [.756,.41,.39] : hot ? [.52,.416,.39] : [.564,.355,.413];
  const p: CometParams = {
    kind: 'comet', seed: seed >>> 0, variant, axes,
    waist: round(variant === 'contact' ? rng.range(.51,.63) : rng.range(.045,.24)),
    shear: round(rng.range(-.115,.121)),
    ice,
    tilt: round(rng.range(-.73,.73)),
    phase: round(rng.range(-.73,.73)),
    spin: round(rng.range(.087,.175) * (rng.chance(.5) ? 1 : -1)),
    tail: round(rng.range(3.57,4.32)),
    bend: round(rng.range(.74,1.31) * (rng.chance(.5) ? 1 : -1)),
    fan: round(hot ? rng.range(1.27,1.58) : variant === 'needle' ? .58 : rng.range(.81,1.13)),
    gas: rv(srgb(hot ? 0xffbe6c : rng.pick([0x73ffd3,0x53e7ff,0x68ffb1]))),
    ion: rv(srgb(rng.pick([0x5484ff,0x77c8ff,0x7e8bff,0x55bbff]))),
    dust: rv(srgb(hot ? 0xff8d42 : rng.pick([0xffcc93,0xffd8a7,0xffb873]))),
    pits: Array.from({ length: rng.int(19,28) }, (_, i) => ({
      u: round(rng.range(.14,.86)), v: round(rng.range(0, 2 * Math.PI)),
      width: round(rng.range(.082,.235)), depth: round(rng.range(.053,.164)),
      jet: i < jets ? round(rng.range(.45,1.05)) : 0,
    })),
    fragments: [], radiusKm: rng.int(3,41), density: rng.int(342,780), tempK: rng.int(hot ? 470 : 125, hot ? 715 : 229),
  };
  if (variant === 'splinter') {
    p.fragments = Array.from({ length: rng.int(4,7) }, (_, i) => ({
      offset: rv([.84 + i * .248, rng.range(-.34,.37), rng.range(-.28,.28)]),
      size: round(rng.range(.084,.16) / (1.+.22*i)), speed: round(rng.range(.16,.44)),
    }));
  }
  return { render: p as unknown as Record<string, unknown>, traits, civ: 0 };
}

export function buildProtoDisc(seed: number, grade: Grade): BuiltBody {
  const rng = new Rng(mixSeed(seed, 0x970d15));
  const traits = pickTraits(rng, Math.max(1, traitBudget(rng, grade)), [
    ['protoplanets', 3.4],
    ['spiral_wake', 2.4],
    ['hh_jets', 2.2],
    ['alma_gaps', 2.6],
  ]);
  const has = (id: string) => traits.includes(id);
  const variant = weighted(rng, [
    ['alma_rings', 3.5],
    ['spiral_arms', 2.5],
    ['bipolar_birth', grade >= 3 ? 2.6 : 1.4],
  ] as const);
  const pal = PROTODISC_PALETTES[variant];

  const discIn = round(rng.range(0.18, 0.24));
  const discOut = round(rng.range(1.16, 1.32));
  const gapCount = variant === 'alma_rings' ? 3 : variant === 'spiral_arms' ? 1 : 2;
  const gaps: ProtoDiscGap[] = [];
  for (let i = 0; i < gapCount; i++) {
    const frac = (i + 0.55) / (gapCount + 0.35);
    const r = round(discIn + (discOut - discIn) * (0.24 + frac * 0.62));
    gaps.push({
      r,
      width: round(variant === 'alma_rings' ? rng.range(0.055, 0.085) : rng.range(0.045, 0.072)),
      phase: round(rng.range(0, Math.PI * 2)),
      speed: round(0.42 / Math.pow(r, 1.35)),
      planetSize: round((has('protoplanets') ? 1.25 : 0.92) * rng.range(0.028, 0.044)),
    });
  }
  const spiralArms = variant === 'spiral_arms' ? 2 : has('spiral_wake') ? 3 : 0;
  const jetStrength = variant === 'bipolar_birth' ? round(rng.range(0.92, 1.25)) : has('hh_jets') ? round(rng.range(0.45, 0.72)) : 0;

  const params: ProtoDiscParams = {
    kind: 'protodisc',
    variant,
    starTemp: Math.round(variant === 'alma_rings' ? rng.range(4200, 5600) : rng.range(6200, 9400)),
    starColor: rv(srgb(pal.star)),
    dustA: rv(srgb(pal.a)),
    dustB: rv(srgb(pal.b)),
    jetColor: rv(srgb(pal.jet)),
    discIn,
    discOut,
    flare: round(rng.range(0.12, 0.18)),
    tiltX: round(rng.range(0.54, 0.86) * (rng.chance(0.5) ? 1 : -1)),
    tiltZ: round(rng.range(-0.32, 0.32)),
    spiralArms,
    gapCount,
    gaps,
    jetStrength,
    jetLen: round(rng.range(1.22, 1.38)),
    brightness: round(rng.range(0.95, 1.18) * (grade >= 4 ? 1.1 : 1)),
    noise: rv([rng.range(0, 1), rng.range(0, 1), rng.range(0, 1)]),
    massSolar: round(rng.range(0.8, 3.4), 2),
    radiusAu: Math.round(rng.range(65, 240)),
  };
  return { render: params as unknown as Record<string, unknown>, traits, civ: 0 };
}

export { mixv, scalev };
