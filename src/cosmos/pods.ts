import type { BodyFamily } from '../bodies/BodyView';
import type { ArchetypeId, Grade } from './spec';

/**
 * Exploration pods (探索舱): what they cost, when they unlock, their grade odds, which families and
 * archetypes they reach, and the hidden luck meter (星运) that softens bad streaks.
 * Every number here is a tuning knob for `scripts/sim/economy.ts`; see docs/GAME-SYSTEMS.md.
 */

export type PodTier = 0 | 1 | 2 | 3;
export const POD_TIERS: readonly PodTier[] = [0, 1, 2, 3];

/** Probability of each grade 凡/良/珍/绝/孤 (sums to 1). */
export type GradeOdds = readonly [number, number, number, number, number];

/** The grade the luck meter guarantees: 珍品 or better. */
export const RARE_GRADE: Grade = 2;

export interface PityRule {
  /** The Nth consecutive opening of this tier without a ≥珍品 body is forced to ≥珍品. */
  guarantee: number;
  /** Openings after which the ≥珍品 chance starts creeping up… */
  softStart: number;
  /** …by this much (absolute probability) per further opening without one. */
  softStep: number;
}

export interface PodDef {
  tier: PodTier;
  key: 'near' | 'deep' | 'stellar' | 'singularity';
  /** Short Chinese name (UI label), e.g. 近域. */
  name: string;
  /** Full name, e.g. 近域探索舱. */
  fullName: string;
  nameEn: string;
  desc: string;
  /** Price in stardust ✦. */
  price: number;
  /** Bodies discovered (exploration experience) needed before this tier can be bought. */
  unlockAt: number;
  odds: GradeOdds;
  pity: PityRule;
  /** Relative share of each family in this pod's pool (0 = never). Missing families are skipped. */
  families: Readonly<Record<BodyFamily, number>>;
  /** Per-archetype multipliers on top of the family share (default 1, 0 = never from this tier). */
  archetypes: Readonly<Partial<Record<ArchetypeId, number>>>;
}

/** Archetype biases per tier [近域, 深空, 星海, 奇点]: exclusive or deep-space-only archetypes. */
const ARCHETYPE_BIAS: Partial<Record<ArchetypeId, readonly [number, number, number, number]>> = {
  barren: [1.2, 0.8, 0.5, 0.3],
  xeno: [0.5, 1, 1.25, 1.25],
  crystal: [0.5, 1, 1.25, 1.25],
  ecumenopolis: [0, 0.35, 1, 1.5],
  eyeball: [0.65, 1.15, 1.1, 0.9],
  hotjupiter: [0.3, 1, 1.1, 1],
  exoticgiant: [0, 0.8, 1.2, 1.2],
  roguegiant: [0, 0.75, 1.15, 1.2],
  whitedwarf: [0, 0, 0.8, 1],
  bluegiant: [0, 0, 0.7, 1.2],
  pulsar: [0, 0, 0.4, 1.3],
  binary: [0, 0, 0.95, 1.15],
  dyson: [0, 0, 0.25, 1],
  ringworld: [0, 0, 0.25, 1],
  alderson: [0, 0, 0.22, 1.05],
  blackhole: [0, 0, 0.15, 1.3],
  shattered: [0, 0.5, 1, 1],
  nebula: [0, 0, 0.6, 1],
  protodisc: [0, 0.25, 0.85, 1.15],
  skyisles: [0.72, 1, 1.08, 1.2],
  tempest: [0.56, 1.05, 1.1, 1.1],
  magnetar: [0, 0, 0.72, 1.17],
  cylinder: [0, 0, 0.35, 1.08],
  comet: [0, 1.8, 1.15, 0.84],
  galaxy: [0, 0, 0.34, 1.36],
};

function archetypeBias(tier: PodTier): Partial<Record<ArchetypeId, number>> {
  const out: Partial<Record<ArchetypeId, number>> = {};
  for (const [id, row] of Object.entries(ARCHETYPE_BIAS) as Array<[ArchetypeId, readonly number[]]>) out[id] = row[tier];
  return out;
}

export const PODS: readonly PodDef[] = [
  {
    tier: 0,
    key: 'near',
    name: '近域',
    fullName: '近域探索舱',
    nameEn: 'Near Field',
    desc: '近地星域的寻常天体，偶有惊喜',
    price: 120,
    unlockAt: 0,
    odds: [0.72, 0.24, 0.033, 0.0062, 0.0008],
    pity: { guarantee: 20, softStart: 14, softStep: 0.03 },
    families: { terrestrial: 1, giant: 0.25, star: 0, structure: 0, anomaly: 0 },
    archetypes: archetypeBias(0),
  },
  {
    tier: 1,
    key: 'deep',
    name: '深空',
    fullName: '深空探索舱',
    nameEn: 'Deep Space',
    desc: '更远的星域，巨行星与稀有世界',
    price: 450,
    unlockAt: 6,
    odds: [0.4, 0.38, 0.16, 0.05, 0.01],
    pity: { guarantee: 8, softStart: 4, softStep: 0.06 },
    families: { terrestrial: 1, giant: 0.8, star: 0, structure: 0, anomaly: 0.05 },
    archetypes: archetypeBias(1),
  },
  {
    tier: 2,
    key: 'stellar',
    name: '星海',
    fullName: '星海探索舱',
    nameEn: 'Stellar Sea',
    desc: '恒星与高等文明的疆域',
    price: 1500,
    unlockAt: 18,
    odds: [0.16, 0.36, 0.32, 0.13, 0.03],
    pity: { guarantee: 5, softStart: 2, softStep: 0.08 },
    families: { terrestrial: 0.7, giant: 0.8, star: 1, structure: 0.08, anomaly: 0.15 },
    archetypes: archetypeBias(2),
  },
  {
    tier: 3,
    key: 'singularity',
    name: '奇点',
    fullName: '奇点探索舱',
    nameEn: 'Singularity',
    desc: '巨构与异常天体',
    price: 5000,
    unlockAt: 40,
    odds: [0.03, 0.17, 0.42, 0.29, 0.09],
    pity: { guarantee: 3, softStart: 1, softStep: 0.1 },
    families: { terrestrial: 0.35, giant: 0.5, star: 0.8, structure: 1, anomaly: 1 },
    archetypes: archetypeBias(3),
  },
];

export function isPodTier(x: unknown): x is PodTier {
  return x === 0 || x === 1 || x === 2 || x === 3;
}

export function podDef(tier: PodTier): PodDef {
  return PODS[tier];
}

/** The tiers a player with this much exploration experience may buy. */
export function unlockedTiers(discovered: number): PodTier[] {
  return POD_TIERS.filter((t) => discovered >= PODS[t].unlockAt);
}

export interface GradeDraw {
  /** Effective probability of each grade for this opening. */
  odds: [number, number, number, number, number];
  /** True when the guarantee forced ≥珍品. */
  forced: boolean;
  /** Absolute probability added to ≥珍品 by the soft luck meter (0 if none). */
  boost: number;
}

/**
 * Grade odds for the next opening of `tier`, given `luck` = consecutive openings of that tier
 * without a ≥珍品 body so far. Soft pity moves probability from 凡/良 to 珍/绝/孤 proportionally.
 */
export function effectiveOdds(tier: PodTier, luck: number): GradeDraw {
  const def = PODS[tier];
  const base = def.odds;
  const rareBase = base[2] + base[3] + base[4];
  const n = Math.max(0, Math.floor(luck)) + 1; // position of this opening in the dry streak
  if (rareBase <= 0) return { odds: [base[0], base[1], base[2], base[3], base[4]], forced: false, boost: 0 };
  if (n >= def.pity.guarantee || rareBase >= 1) {
    return { odds: [0, 0, base[2] / rareBase, base[3] / rareBase, base[4] / rareBase], forced: n >= def.pity.guarantee, boost: 1 - rareBase };
  }
  const boost = Math.max(0, n - def.pity.softStart) * def.pity.softStep;
  const rare = Math.min(1, rareBase + boost);
  const kr = rare / rareBase;
  const kc = (1 - rare) / (1 - rareBase);
  return { odds: [base[0] * kc, base[1] * kc, base[2] * kr, base[3] * kr, base[4] * kr], forced: false, boost: rare - rareBase };
}

/** Pick a grade from odds with one uniform draw u ∈ [0, 1). */
export function drawGrade(odds: readonly number[], u: number): Grade {
  let acc = 0;
  for (let g = 0; g < 5; g++) {
    acc += odds[g];
    if (u < acc) return g as Grade;
  }
  for (let g = 4; g >= 0; g--) if (odds[g] > 0) return g as Grade;
  return 0;
}

/** Luck meter after an opening: reset on ≥珍品, otherwise one more dry opening for that tier. */
export function nextPity(pity: readonly number[], tier: PodTier, grade: Grade): number[] {
  const out = POD_TIERS.map((t) => Math.max(0, Math.floor(pity[t] ?? 0)));
  out[tier] = grade >= RARE_GRADE ? 0 : out[tier] + 1;
  return out;
}

/**
 * Long-run share of ≥珍品 openings at a tier including pity (exact, via the dry-streak Markov
 * chain): 1 / expected streak length.
 */
export function effectiveRareRate(tier: PodTier): number {
  let survive = 1;
  let expected = 0;
  for (let luck = 0; luck < 1000; luck++) {
    const d = effectiveOdds(tier, luck);
    const pRare = d.odds[2] + d.odds[3] + d.odds[4];
    expected += survive;
    survive *= 1 - pRare;
    if (survive < 1e-12) break;
  }
  return 1 / expected;
}
