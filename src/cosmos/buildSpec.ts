import type { ArchetypeDef } from './archetypes';
import type { BodySpec, Grade } from './spec';

/** Build a full spec for an archetype (identity fields can be filled in by the caller). */
export function buildSpec(def: ArchetypeDef, seed: number, grade: Grade, identity: Partial<Pick<BodySpec, 'id' | 'name' | 'code'>> = {}): BodySpec {
  const built = def.build(seed >>> 0, grade);
  return {
    v: 1,
    id: identity.id ?? `${def.id}-${(seed >>> 0).toString(36)}-${grade}`,
    seed: seed >>> 0,
    archetype: def.id,
    family: def.family,
    grade,
    name: identity.name ?? '',
    code: identity.code ?? '',
    traits: built.traits,
    civ: built.civ,
    render: built.render,
  };
}
