import type { BodyFamily } from '../bodies/BodyView';

/**
 * Appraisal grades, from common to unique. Antique-appraisal vocabulary rather than gacha letters.
 * 0 凡品 common · 1 良品 fine · 2 珍品 rare · 3 绝品 exquisite · 4 孤品 one of a kind
 */
export type Grade = 0 | 1 | 2 | 3 | 4;
export const GRADES: readonly Grade[] = [0, 1, 2, 3, 4];

/** Every kind of celestial body the game can produce. Families own their archetypes. */
export type ArchetypeId =
  // terrestrial (PlanetView-based)
  | 'verdant'
  | 'ocean'
  | 'glacier'
  | 'lava'
  | 'desert'
  | 'crystal'
  | 'barren'
  | 'xeno'
  | 'ecumenopolis'
  | 'eyeball'
  | 'skyisles'
  // giants
  | 'jovian'
  | 'icegiant'
  | 'exoticgiant'
  | 'hotjupiter'
  | 'roguegiant'
  | 'tempest'
  // stars
  | 'reddwarf'
  | 'yellowdwarf'
  | 'bluegiant'
  | 'whitedwarf'
  | 'pulsar'
  | 'binary'
  | 'magnetar'
  // megastructures
  | 'dyson'
  | 'ringworld'
  | 'alderson'
  | 'cylinder'
  // anomalies
  | 'blackhole'
  | 'shattered'
  | 'nebula'
  | 'protodisc'
  | 'comet'
  | 'galaxy';

/**
 * A fully resolved, persistable description of one body. Everything needed to rebuild it exactly
 * is stored (not just the seed), so bodies already in a player's museum never change when the
 * generators evolve. `render` is family-specific and owned by that family's module.
 */
export interface BodySpec {
  /** Spec schema version. */
  v: 1;
  /** Unique id within a save. */
  id: string;
  seed: number;
  archetype: ArchetypeId;
  family: BodyFamily;
  grade: Grade;
  /** Generated display name (Chinese), e.g. 碧澜. */
  name: string;
  /** Catalogue designation, e.g. PC-0042. */
  code: string;
  /** Special traits, each visible on the body. */
  traits: string[];
  /** Civilisation stage 0..6 (0 none … 6 stellar). */
  civ: number;
  /** Family-specific render parameters (JSON-serialisable). */
  render: Record<string, unknown>;
}
