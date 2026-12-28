import { newSave } from '../../src/save/schema.ts';
import { exportSaveText } from '../../src/save/store.ts';
import { loadCatalog } from '../../src/cosmos/catalog.ts';
import { measureAndAppraise } from '../../src/cosmos/game.ts';
import { buildSpec } from '../../src/cosmos/buildSpec.ts';

// The same serialized identities, terrain and appraisal go through the import
// path on every build. No dependency on how many random openings a wallet buys.
export async function museumFixture(arches, count = arches.length) {
  const catalog = await loadCatalog();
  const save = newSave(31, 1, [3,1,1,1], 0);
  const specimens = [];
  for (const [i,id] of arches.entries()) {
    const spec = buildSpec(catalog.archetype(id), 72 + i, i % 5);
    specimens.push({ ...spec, appraisal: await measureAndAppraise(catalog, spec, 3) });
  }
  for (let i = 0; i < count; i++) {
    const { appraisal, ...source } = specimens[i % specimens.length];
    const code = 'PC-' + String(i + 1).padStart(4, '0');
    const name = i === 1 ? '流萤映雪' : catalog.archetype(source.archetype).name;
    const spec = { ...source, name, id: 'gallery-' + i, code };
    save.collection.push({ id: spec.id, index: i, tier: 3, spec, appraisal, discoveredAt: i + 1, acquiredAt: i + 1 });
  }
  save.discovered = save.stats.kept = count;
  save.unlockedSeen = 3;
  return exportSaveText(save);
}
