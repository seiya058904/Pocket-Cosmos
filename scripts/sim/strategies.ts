import type { Appraisal } from '../../src/cosmos/appraisal';
import type { Game } from '../../src/cosmos/game';
import { POD_TIERS, type PodTier } from '../../src/cosmos/pods';
import type { BodySpec } from '../../src/cosmos/spec';

/** A simulated player's keep/sell policy. Buying is shared: see chooseTier. */
export interface Strategy {
  id: string;
  name: string;
  keep(game: Game, spec: BodySpec, a: Appraisal): boolean;
  /** Museum id to sell after keeping this body (collector upgrades). */
  replaces?(game: Game, spec: BodySpec, a: Appraisal): string | null;
}

const bestOf = (game: Game, archetype: string) => {
  let best: { id: string; value: number } | null = null;
  for (const it of game.museum) if (it.spec.archetype === archetype && (!best || it.appraisal.value > best.value)) best = { id: it.id, value: it.appraisal.value };
  return best;
};

export const STRATEGIES: readonly Strategy[] = [
  { id: 'sell-all', name: 'Sell everything', keep: () => false },
  {
    id: 'typical',
    name: 'Sells most (keeps the first 绝品+ of each kind)',
    keep: (game, spec) => spec.grade >= 3 && !game.museum.some((m) => m.spec.archetype === spec.archetype && m.spec.grade >= spec.grade),
  },
  { id: 'keep-rare', name: 'Keeps every ≥珍品', keep: (_g, spec) => spec.grade >= 2 },
  {
    id: 'collector',
    name: 'Collector (best of each archetype)',
    keep: (game, spec, a) => (bestOf(game, spec.archetype)?.value ?? -1) < a.value,
    replaces: (game, spec) => bestOf(game, spec.archetype)?.id ?? null,
  },
  { id: 'keep-all', name: 'Keeps everything possible', keep: () => true },
];

/** Owned pods first (highest tier), then the highest tier the player can pay for. */
export function chooseTier(game: Game): PodTier | null {
  for (let i = POD_TIERS.length - 1; i >= 0; i--) if (game.podsOwned(POD_TIERS[i]) > 0 && game.canOpen(POD_TIERS[i])) return POD_TIERS[i];
  for (let i = POD_TIERS.length - 1; i >= 0; i--) if (game.canOpen(POD_TIERS[i])) return POD_TIERS[i];
  return null;
}
