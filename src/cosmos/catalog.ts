import type { BodyFamily } from '../bodies/BodyView';
import { loadAllFamilies, type ArchetypeDef, type FamilyModule, type TraitDef } from './archetypes';
import type { ArchetypeId } from './spec';

/**
 * The set of bodies the game can currently produce: every loaded family that declares at least
 * one valid archetype. Rolls, the codex and the simulation all read from this, so families can
 * land (or break) independently without touching game code.
 */
export interface Catalog {
  /** Families with at least one usable archetype, in load order. */
  readonly families: readonly FamilyModule[];
  readonly archetypes: readonly ArchetypeDef[];
  archetype(id: string): ArchetypeDef | undefined;
  family(family: BodyFamily): FamilyModule | undefined;
  /** Traits declared by a family (used by the appraisal). */
  traitsOf(family: BodyFamily): readonly TraitDef[];
  /** Look a trait up, preferring the given family's declaration. */
  trait(id: string, family?: BodyFamily): TraitDef | undefined;
  /** Archetypes per family (for codex completion). */
  archetypesOf(family: BodyFamily): readonly ArchetypeDef[];
}

function validArchetype(def: ArchetypeDef, family: BodyFamily): boolean {
  const w = def.gradeWeights;
  return (
    !!def &&
    typeof def.id === 'string' &&
    def.family === family &&
    typeof def.build === 'function' &&
    Array.isArray(w) &&
    w.length === 5 &&
    w.every((x) => Number.isFinite(x) && x >= 0) &&
    w.some((x) => x > 0)
  );
}

export function createCatalog(modules: readonly FamilyModule[]): Catalog {
  const families: FamilyModule[] = [];
  const archetypes: ArchetypeDef[] = [];
  const byId = new Map<string, ArchetypeDef>();
  const byFamily = new Map<BodyFamily, FamilyModule>();
  const archByFamily = new Map<BodyFamily, ArchetypeDef[]>();
  const traitsByFamily = new Map<BodyFamily, Map<string, TraitDef>>();
  const allTraits = new Map<string, TraitDef>();

  for (const mod of modules) {
    if (!mod || byFamily.has(mod.family)) continue;
    const usable: ArchetypeDef[] = [];
    for (const def of mod.archetypes ?? []) {
      if (!validArchetype(def, mod.family)) {
        console.warn(`Skipping invalid archetype in family "${mod.family}"`, def?.id);
        continue;
      }
      if (byId.has(def.id)) continue;
      usable.push(def);
    }
    if (usable.length === 0) continue; // placeholder family: nothing to roll yet
    families.push(mod);
    byFamily.set(mod.family, mod);
    archByFamily.set(mod.family, usable);
    for (const def of usable) {
      archetypes.push(def);
      byId.set(def.id, def);
    }
    const traits = new Map<string, TraitDef>();
    for (const t of mod.traits ?? []) {
      if (!t || typeof t.id !== 'string') continue;
      traits.set(t.id, t);
      if (!allTraits.has(t.id)) allTraits.set(t.id, t);
    }
    traitsByFamily.set(mod.family, traits);
  }

  return {
    families,
    archetypes,
    archetype: (id: string) => byId.get(id as ArchetypeId),
    family: (f: BodyFamily) => byFamily.get(f),
    traitsOf: (f: BodyFamily) => [...(traitsByFamily.get(f)?.values() ?? [])],
    trait: (id: string, f?: BodyFamily) => (f ? traitsByFamily.get(f)?.get(id) : undefined) ?? allTraits.get(id),
    archetypesOf: (f: BodyFamily) => archByFamily.get(f) ?? [],
  };
}

/** Load every family that loads (failures and empty placeholders are skipped). */
export async function loadCatalog(): Promise<Catalog> {
  return createCatalog(await loadAllFamilies());
}
