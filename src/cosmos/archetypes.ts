import type { AnchorTopic, BodyFamily, BodyView } from '../bodies/BodyView';
import type { QualityLevel } from '../render/quality';
import type { BodyFeatures } from './features';
import type { ArchetypeId, BodySpec, Grade } from './spec';

/**
 * What an archetype's builder returns: everything that defines the body besides identity.
 * `render` must be JSON-serialisable and fully resolved (no re-randomising later).
 */
export interface BuiltBody {
  render: Record<string, unknown>;
  /** Trait ids (declared in the family's `traits`) that are actually visible on this body. */
  traits: string[];
  /** Civilisation stage 0..6 (0 none, 1 tribal, 2 agrarian, 3 industrial, 4 planetary, 5 orbital, 6 stellar). */
  civ: number;
}

export interface ArchetypeDef {
  id: ArchetypeId;
  family: BodyFamily;
  /** Chinese display name, e.g. 海洋世界. */
  name: string;
  /** English name, e.g. Ocean World (catalogue flavour). */
  nameEn: string;
  /** One-line Chinese description for the codex. */
  blurb: string;
  /** Relative chance of this archetype at each grade 凡/良/珍/绝/孤 (0 = never). */
  gradeWeights: readonly [number, number, number, number, number];
  /** Deterministic: the same (seed, grade) must always give the same body. */
  build(seed: number, grade: Grade): BuiltBody;
}

export interface TraitDef {
  id: string;
  /** Chinese name (2–4 characters), e.g. 星环. */
  name: string;
  /** Short Chinese description shown in the appraisal. */
  desc: string;
  /** Value multiplier contributed by this trait (e.g. 1.15). */
  valueMul: number;
  /** Which attribute the trait relates to (for pinning it on the body). */
  topic?: AnchorTopic;
}

export interface ViewOptions {
  quality: QualityLevel;
  /** Hero bodies get sun shadows and full detail; museum bodies are lighter. */
  role: 'hero' | 'museum';
}

/** One family of bodies: its archetypes, traits, renderer and measurements. */
export interface FamilyModule {
  family: BodyFamily;
  archetypes: readonly ArchetypeDef[];
  traits: readonly TraitDef[];
  createView(spec: BodySpec, opts: ViewOptions): BodyView;
  /**
   * Measurable features for the appraisal. Must be deterministic and independent of quality
   * settings (e.g. terrain measured at a fixed mesh frequency), and must run in Node too.
   */
  measure(spec: BodySpec): Promise<BodyFeatures>;
  /**
   * Optional: build shared resources once while the loader is up (browser only), so the first
   * body of this family doesn't hitch mid-animation.
   */
  prepare?(): void;
}

const LOADERS: Record<BodyFamily, () => Promise<{ default: FamilyModule }>> = {
  terrestrial: () => import('../bodies/terrestrial/family'),
  giant: () => import('../bodies/giant/family'),
  star: () => import('../bodies/star/family'),
  structure: () => import('../bodies/structure/family'),
  anomaly: () => import('../bodies/anomaly/family'),
};

const cache = new Map<BodyFamily, Promise<FamilyModule>>();

/** Load a family module (each family is its own chunk, so one broken family can't break the rest). */
export function loadFamily(family: BodyFamily): Promise<FamilyModule> {
  let p = cache.get(family);
  if (!p) {
    p = LOADERS[family]().then((m) => m.default);
    cache.set(family, p);
    p.catch(() => cache.delete(family));
  }
  return p;
}

export const FAMILIES: readonly BodyFamily[] = ['terrestrial', 'giant', 'star', 'structure', 'anomaly'];

/** Load every family that loads successfully (failures are logged and skipped). */
export async function loadAllFamilies(): Promise<FamilyModule[]> {
  const out: FamilyModule[] = [];
  // Start all chunk requests together. Keep catalogue order stable for seeded rolls.
  const results = await Promise.allSettled(FAMILIES.map(loadFamily));
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') out.push(result.value);
    else console.error(`Body family "${FAMILIES[i]}" failed to load`, result.reason);
  });
  return out;
}
