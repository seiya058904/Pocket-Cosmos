import type { BodyFamily } from '../bodies/BodyView';
import { CALIBRATION } from './calibration';
import type { PodTier } from './pods';

/**
 * Economy tuning: body values, rewards and the starting state. Pod prices, odds and unlocks live
 * in pods.ts. Every number here is exercised by `node scripts/sim/economy.ts`; the resulting
 * tables are in docs/GAME-SYSTEMS.md. All stardust amounts are integers.
 */

/** Base value ✦ by grade 凡/良/珍/绝/孤, before provenance, attribute factors and trait multipliers. */
export const GRADE_BASE: readonly [number, number, number, number, number] = [105, 190, 300, 750, 2300];

/**
 * Provenance (出处) multiplier by the pod tier a body was charted from: bodies from deeper space
 * carry the prestige of where they were found. This keeps each tier's expected value tied to its
 * price whichever families are loaded (pods 近域/深空/星海/奇点).
 */
export const PROVENANCE: readonly [number, number, number, number] = [1, 2.1, 4.05, 6.5];

/** Attribute keys that feed the value. */
export type ValueAttribute = 'ecology' | 'civilization' | 'minerals' | 'energy' | 'scale';
export const VALUE_ATTRIBUTES: readonly ValueAttribute[] = ['ecology', 'civilization', 'minerals', 'energy', 'scale'];

/**
 * How much each attribute matters for a family's value (weights sum to 1). A star is judged by
 * its energy, a living world by its ecology; that is what keeps families on one value scale.
 */
export const FAMILY_WEIGHTS: Readonly<Record<BodyFamily, Readonly<Record<ValueAttribute, number>>>> = {
  terrestrial: { ecology: 0.34, civilization: 0.2, minerals: 0.24, energy: 0.12, scale: 0.1 },
  giant: { ecology: 0, civilization: 0.05, minerals: 0.3, energy: 0.45, scale: 0.2 },
  star: { ecology: 0, civilization: 0.05, minerals: 0.15, energy: 0.6, scale: 0.2 },
  structure: { ecology: 0.1, civilization: 0.45, minerals: 0.05, energy: 0.3, scale: 0.1 },
  anomaly: { ecology: 0, civilization: 0.05, minerals: 0.35, energy: 0.45, scale: 0.15 },
};
export const DEFAULT_WEIGHTS: Readonly<Record<ValueAttribute, number>> = { ecology: 0.2, civilization: 0.2, minerals: 0.2, energy: 0.2, scale: 0.2 };

/**
 * Typical attribute score (0..1) per family: a body exactly as good as its family's average gets
 * no attribute bonus or penalty. Measured by the simulation (`--write-calibration`) so that new
 * families land on the same scale without hand tuning; until then a neutral default applies.
 */
export function attributeCenter(family: BodyFamily, attr: ValueAttribute): number {
  return CALIBRATION.centers[family]?.[attr] ?? DEFAULT_CENTER;
}
export const DEFAULT_CENTER = 0.35;

/** Value change per unit of (score − centre), times the attribute's weight. */
export const ATTRIBUTE_SPREAD = 2;
/** Bounds of the combined attribute factor. */
export const ATTRIBUTE_MUL_RANGE: readonly [number, number] = [0.7, 1.5];
/** Bounds of the combined trait multiplier (and of any single trait). */
export const TRAIT_MUL_RANGE: readonly [number, number] = [0.5, 4];
export const SINGLE_TRAIT_RANGE: readonly [number, number] = [0.5, 3];

/** Round to a tidy price: 1 below 200, 5 below 2,000, 10 below 20,000, 50 above. */
export function niceRound(x: number): number {
  if (!Number.isFinite(x) || x <= 1) return 1;
  const step = x < 200 ? 1 : x < 2000 ? 5 : x < 20000 ? 10 : 50;
  return Math.max(1, Math.round(x / step) * step);
}

// --- Starting state and rewards ------------------------------------------------------------------

export type PodCounts = [number, number, number, number];

export interface RewardGrant {
  /** Free pods per tier. */
  pods?: Partial<Record<PodTier, number>>;
  stardust?: number;
}

export interface Milestone {
  /** Stable id stored in saves: never renumber. */
  id: string;
  count: number;
  grant: RewardGrant;
}

export const START_PODS: PodCounts = [3, 0, 0, 0];
export const START_BALANCE = 0;

/** Museum milestones: items currently on display. */
export const MUSEUM_MILESTONES: readonly Milestone[] = [
  { id: 'museum:5', count: 5, grant: { pods: { 1: 2 } } },
  { id: 'museum:10', count: 10, grant: { pods: { 1: 1, 2: 1 } } },
  { id: 'museum:20', count: 20, grant: { pods: { 3: 1 } } },
  { id: 'museum:40', count: 40, grant: { pods: { 3: 2 } } },
];

/** Codex: distinct archetypes discovered. */
export const CODEX_ARCHETYPE_MILESTONES: readonly Milestone[] = [
  { id: 'codex:arch:3', count: 3, grant: { pods: { 0: 2 } } },
  { id: 'codex:arch:6', count: 6, grant: { pods: { 1: 1 } } },
  { id: 'codex:arch:10', count: 10, grant: { pods: { 2: 1 } } },
  { id: 'codex:arch:15', count: 15, grant: { pods: { 1: 1, 2: 1 } } },
  { id: 'codex:arch:20', count: 20, grant: { pods: { 3: 1 } } },
];

/** Codex: distinct traits seen. */
export const CODEX_TRAIT_MILESTONES: readonly Milestone[] = [
  { id: 'codex:trait:5', count: 5, grant: { stardust: 300 } },
  { id: 'codex:trait:10', count: 10, grant: { pods: { 1: 1 } } },
  { id: 'codex:trait:20', count: 20, grant: { pods: { 2: 1 } } },
  { id: 'codex:trait:30', count: 30, grant: { pods: { 3: 1 } } },
];

/** Codex: every archetype of a family discovered (families with at least 2 archetypes). */
export const FAMILY_COMPLETE_GRANT: Readonly<Record<BodyFamily, RewardGrant>> = {
  terrestrial: { pods: { 2: 1 } },
  giant: { pods: { 2: 1 } },
  star: { pods: { 3: 1 } },
  structure: { pods: { 3: 1 } },
  anomaly: { pods: { 3: 1 } },
};

/** Soft-lock rescue: when a player can't continue, they get this pod (tier 0). */
export const RESCUE_TIER: PodTier = 0;

/** Sold bodies kept in the history list (oldest compact records are dropped beyond this). */
export const HISTORY_LIMIT = 20000;
