import type { BodyFamily } from '../bodies/BodyView';
import type { Appraisal } from '../cosmos/appraisal';
import type { RewardGrant } from '../cosmos/economy';
import type { PodTier } from '../cosmos/pods';
import type { ArchetypeId, BodySpec, Grade } from '../cosmos/spec';

/**
 * The persisted game state (one JSON document). Bump SAVE_VERSION for any breaking change and add
 * a migration in migrate.ts; additive optional fields only need repair defaults.
 * Bodies are stored fully resolved (spec + appraisal snapshot), never re-rolled or re-appraised.
 */

export const SAVE_VERSION = 2;
export const SAVE_APP = 'pocketcosmos';

export type Quad = [number, number, number, number];
export type Quint = [number, number, number, number, number];

/** A body discovered but not yet sealed or sold (待处置). Saved the moment the pod opens. */
export interface PendingDiscovery {
  /** Same as spec.id. */
  id: string;
  /** 0-based discovery index (its catalogue number − 1). */
  index: number;
  tier: PodTier;
  spec: BodySpec;
  openedAt: number;
  /** Whether the hidden luck meter forced ≥珍品. */
  pityForced: boolean;
  /** How the opening was paid for. */
  paid: 'pod' | 'stardust';
  /** Set once (the snapshot is never recomputed). */
  appraisal: Appraisal | null;
  appraisedAt: number | null;
}

/** A body sealed in a glass orb in the museum. */
export interface CollectionItem {
  id: string;
  index: number;
  tier: PodTier;
  spec: BodySpec;
  appraisal: Appraisal;
  discoveredAt: number;
  acquiredAt: number;
}

export type Fate = 'pending' | 'kept' | 'sold';

/** Compact record of every discovery (sold bodies keep only this). */
export interface HistoryEntry {
  id: string;
  index: number;
  code: string;
  name: string;
  archetype: ArchetypeId;
  family: BodyFamily;
  grade: Grade;
  tier: PodTier;
  seed: number;
  at: number;
  fate: Fate;
  /** Appraised value, once known. */
  value?: number;
  keptAt?: number;
  soldAt?: number;
  /** Sold out of the museum (rather than straight after the appraisal). */
  soldFromMuseum?: boolean;
}

export interface CodexState {
  archetypes: Record<string, { count: number; best: Grade; firstAt: number }>;
  traits: Record<string, { count: number; firstAt: number }>;
  /** Bodies discovered per grade. */
  grades: Quint;
}

export interface RewardEntry {
  /** Stable reward id, e.g. museum:5, codex:arch:3, codex:family:star, rescue:12. */
  id: string;
  grant: RewardGrant;
  at: number;
}

export interface RewardsState {
  /** Earned but not yet claimed. */
  available: RewardEntry[];
  /** Ids already claimed (milestones are granted once per save). */
  claimed: string[];
}

export interface Stats {
  opened: Quad;
  bought: Quad;
  /** Pods received for free (start, rewards, rescue). */
  gifted: Quad;
  sold: number;
  kept: number;
  /** Stardust earned from sales. */
  earned: number;
  /** Stardust received from rewards. */
  rewarded: number;
  /** Stardust spent on pods. */
  spent: number;
  bestValue: number;
  bestId: string | null;
  pityForced: number;
  rescues: number;
}

export interface SaveData {
  app: typeof SAVE_APP;
  version: typeof SAVE_VERSION;
  createdAt: number;
  updatedAt: number;
  /** Seed of every roll in this save (with the discovery index). */
  masterSeed: number;
  /** Stardust ✦ (integer ≥ 0). */
  balance: number;
  /** Owned (free or prepaid) pods per tier. */
  pods: Quad;
  /** Bodies discovered = exploration experience = next discovery index. */
  discovered: number;
  /** Highest tier whose unlock the player has been notified of. */
  unlockedSeen: number;
  /** Luck meter (星运) per tier: openings since the last ≥珍品. */
  pity: Quad;
  pending: PendingDiscovery | null;
  collection: CollectionItem[];
  history: HistoryEntry[];
  codex: CodexState;
  rewards: RewardsState;
  stats: Stats;
  /** Small UI preferences (settings, last museum filter…). */
  prefs: Record<string, string | number | boolean>;
}

export function emptyStats(): Stats {
  return {
    opened: [0, 0, 0, 0],
    bought: [0, 0, 0, 0],
    gifted: [0, 0, 0, 0],
    sold: 0,
    kept: 0,
    earned: 0,
    rewarded: 0,
    spent: 0,
    bestValue: 0,
    bestId: null,
    pityForced: 0,
    rescues: 0,
  };
}

export function emptyCodex(): CodexState {
  return { archetypes: {}, traits: {}, grades: [0, 0, 0, 0, 0] };
}

/** A brand-new save. */
export function newSave(masterSeed: number, now: number, pods: Quad, balance: number): SaveData {
  const stats = emptyStats();
  stats.gifted = [...pods] as Quad;
  return {
    app: SAVE_APP,
    version: SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    masterSeed: masterSeed >>> 0,
    balance: Math.max(0, Math.floor(balance)),
    pods: [...pods] as Quad,
    discovered: 0,
    unlockedSeen: 0,
    pity: [0, 0, 0, 0],
    pending: null,
    collection: [],
    history: [],
    codex: emptyCodex(),
    rewards: { available: [], claimed: [] },
    stats,
    prefs: {},
  };
}
