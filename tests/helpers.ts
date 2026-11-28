import { Rng } from '../src/core/rng';
import type { ArchetypeDef, FamilyModule } from '../src/cosmos/archetypes';
import { createCatalog, type Catalog } from '../src/cosmos/catalog';
import { emptyFeatures, type BodyFeatures } from '../src/cosmos/features';
import type { ArchetypeId, BodySpec } from '../src/cosmos/spec';
import type { BodyFamily } from '../src/bodies/BodyView';

/** Small, fast, stable stand-in families (unit tests must not depend on other workstreams). */
function arch(id: ArchetypeId, family: BodyFamily, gradeWeights: ArchetypeDef['gradeWeights']): ArchetypeDef {
  return {
    id,
    family,
    name: id,
    nameEn: id,
    blurb: '',
    gradeWeights,
    build(seed, grade) {
      const r = new Rng(seed);
      return { render: { seed, size: r.next(), lush: r.next() }, traits: grade >= 3 ? ['shiny'] : r.chance(0.2) ? ['rings'] : [], civ: Math.min(6, grade + (r.chance(0.3) ? 1 : 0)) };
    },
  };
}

export function stubFeatures(spec: BodySpec): BodyFeatures {
  const r = new Rng(spec.seed ^ 0x5eed);
  const f = emptyFeatures();
  f.radiusKm = Math.round(1500 + r.next() * 9000);
  f.temperatureK = 200 + Math.round(r.next() * 150);
  f.oceanFraction = r.next() * 0.7;
  f.landFraction = 1 - f.oceanFraction;
  f.vegetation = r.next() * f.landFraction;
  f.habitability = r.next();
  f.biodiversity = r.next();
  f.relief = r.next();
  f.craters = r.next() * 0.5;
  f.atmosphere = r.next();
  f.settlements = r.int(0, 6);
  f.moons = r.int(0, 3);
  return f;
}

function family(f: BodyFamily, archetypes: ArchetypeDef[]): FamilyModule {
  return {
    family: f,
    archetypes,
    traits: [
      { id: 'shiny', name: '闪耀', desc: '测试特质', valueMul: 1.2 },
      { id: 'rings', name: '星环', desc: '测试星环', valueMul: 1.1 },
    ],
    createView() {
      throw new Error('no views in tests');
    },
    async measure(spec) {
      return stubFeatures(spec);
    },
  };
}

export function stubCatalog(): Catalog {
  return createCatalog([
    family('terrestrial', [arch('verdant', 'terrestrial', [5, 4, 3, 2, 1]), arch('ocean', 'terrestrial', [4, 4, 3, 2, 1]), arch('lava', 'terrestrial', [3, 3, 2, 1, 0])]),
    family('giant', []), // an empty placeholder family must be skipped
    family('star', [arch('yellowdwarf', 'star', [0, 0, 1, 1, 1])]),
  ]);
}
