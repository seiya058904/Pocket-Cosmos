import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FAMILIES, loadAllFamilies } from '../src/cosmos/archetypes';
import { appraise } from '../src/cosmos/appraisal';
import { loadCatalog } from '../src/cosmos/catalog';
import { Game } from '../src/cosmos/game';
import { newSave, type CollectionItem } from '../src/save/schema';
import { exportSaveText, MemoryStorage, SaveStore } from '../src/save/store';
import { buildSpec } from '../src/cosmos/buildSpec';
import type { BodyFeatures } from '../src/cosmos/features';
import { GRADES, type BodySpec } from '../src/cosmos/spec';
import { generateTerrain } from '../src/planet/generator';
import { sanitizeParams, shapeParamsOf } from '../src/planet/params';

const golden = JSON.parse(readFileSync(new URL('./fixtures/legacy-bodies.json', import.meta.url), 'utf8')) as {
  meshFrequency: number;
  bodies: { spec: BodySpec; measure: BodyFeatures; meshSha256?: string }[];
};

test('all legacy body specifications keep their original measurement and terrain', async () => {
  assert.equal(golden.bodies.length, 23);
  const families = new Map((await loadAllFamilies()).map((family) => [family.family, family]));
  for (const { spec, measure, meshSha256 } of golden.bodies) {
    const family = families.get(spec.family);
    assert.ok(family, spec.family);
    assert.ok(family.archetypes.some((archetype) => archetype.id === spec.archetype), spec.archetype);
    assert.deepEqual(await family.measure(spec), measure, spec.archetype);
    if (meshSha256) {
      const shape = shapeParamsOf(sanitizeParams((spec.render as { planet: object }).planet), golden.meshFrequency);
      const { mesh } = generateTerrain(shape, false, golden.meshFrequency);
      const hash = createHash('sha256');
      for (const values of [mesh.positions, mesh.normals, mesh.data, mesh.ao, mesh.indices]) {
        if (values) hash.update(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
      }
      assert.equal(hash.digest('hex'), meshSha256, spec.archetype);
    }
  }
});

test('every archetype builds a finite, deterministic, serializable specification', async () => {
  const families = await loadAllFamilies();
  assert.deepEqual(families.map((family) => family.family), FAMILIES);
  assert.equal(families.flatMap((family) => family.archetypes).length, 23);
  for (const family of families) for (const archetype of family.archetypes) for (const grade of GRADES) {
    for (const seed of [7, 101]) {
      const spec = buildSpec(archetype, seed, grade);
      const copy = JSON.parse(JSON.stringify(spec)) as BodySpec;
      assert.deepEqual(copy, spec, spec.id);
      assert.deepEqual(copy, buildSpec(archetype, seed, grade), spec.id);
      const features = await family.measure(spec);
      const { extra, ...base } = features;
      for (const [key, value] of [...Object.entries(base), ...Object.entries(extra ?? {})]) {
        assert.ok(Number.isFinite(value), `${spec.id}.${key}`);
      }
      assert.deepEqual(await family.measure(copy), features, spec.id);
    }
  }
});

test('imports recover missing non-terrestrial renders while retaining identity and appraisal', async () => {
  const catalog = await loadCatalog();
  const legacy = golden.bodies.filter(({ spec }) => spec.family !== 'terrestrial');
  const collection = legacy.map(({ spec, measure }, index) => ({
    id: spec.id,
    index,
    spec,
    appraisal: appraise(spec, measure, catalog.traitsOf(spec.family)),
    tier: 0,
    acquiredAt: 2,
    discoveredAt: 1,
  } satisfies CollectionItem));
  const storage = new MemoryStorage();
  const makeGame = () => new Game({ catalog, store: new SaveStore({ storage, onWarning: () => {} }) });
  const g = makeGame();
  const baseline = newSave(7, 1, [3, 0, 0, 0], 0);
  const intact = { ...baseline, collection };
  assert.ok(g.importSave(exportSaveText(intact)).ok);
  assert.deepEqual(makeGame().museum.map((item) => item.spec), collection.map((item) => item.spec));

  const broken = { ...baseline, collection: collection.map((item) => ({ ...item, spec: { ...item.spec, render: {} } })) };
  const result = g.importSave(exportSaveText(broken));
  assert.ok(result.ok);
  assert.equal(result.repairs.filter((repair) => repair.startsWith('render restored')).length, collection.length);
  const restored = new Map(makeGame().museum.map((item) => [item.id, item]));
  for (const item of collection) {
    const actual = restored.get(item.id);
    const archetype = catalog.archetype(item.spec.archetype);
    assert.ok(actual && archetype);
    assert.deepEqual(actual.appraisal, item.appraisal, item.id);
    assert.deepEqual(actual.spec, {
      ...item.spec,
      render: archetype.build(item.spec.seed, item.spec.grade).render,
    }, item.id);
  }

  const jovian = collection.find((item) => item.spec.archetype === 'jovian')!;
  const v1 = {
    version: 1,
    seed: 8,
    stardust: 72,
    pods: { near: 2 },
    discovered: 5,
    pending: { tier: 0, at: 1, spec: { ...jovian.spec, render: null }, appraisal: jovian.appraisal },
    museum: [],
  };
  assert.ok(g.importSave(JSON.stringify(v1)).ok);
  const pending = makeGame().pending;
  assert.ok(pending);
  assert.deepEqual(pending.appraisal, jovian.appraisal);
  assert.deepEqual(pending.spec, restored.get(jovian.id)?.spec);
});
