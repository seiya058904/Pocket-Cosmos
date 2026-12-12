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
  assert.equal(families.flatMap((family) => family.archetypes).length, 28);
  const fingerprint = createHash('sha256');
  for (const family of families) for (const archetype of family.archetypes) for (const grade of GRADES) {
    for (const seed of [7, 101]) {
      const spec = buildSpec(archetype, seed, grade);
      fingerprint.update(JSON.stringify(spec));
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
  assert.equal(fingerprint.digest('hex'), '459bc850b404b86deaf01e050c692cfd340b89ddd87cfbf3f3baad709d5dbd7d');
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

test('partially damaged render geometry recovers while older usable layouts stay intact', async () => {
  const catalog = await loadCatalog();
  const legacy = (id: string) => golden.bodies.find(({ spec }) => spec.archetype === id)!;
  const sample = (id: string, index: number, render: BodySpec['render']) => {
    const source = legacy(id);
    const spec = { ...source.spec, id: 'import-' + index, render };
    return {
      id: spec.id,
      index,
      spec,
      appraisal: appraise(spec, source.measure, catalog.traitsOf(spec.family)),
      tier: 0,
      acquiredAt: 2,
      discoveredAt: 1,
    } satisfies CollectionItem;
  };
  const giant = legacy('jovian').spec.render.giant as Record<string, unknown>;
  const star = legacy('yellowdwarf').spec.render.star as Record<string, unknown>;
  const dyson = legacy('dyson').spec.render.structure as Record<string, unknown>;
  const ring = legacy('ringworld').spec.render.structure as Record<string, unknown>;
  const fractured = legacy('shattered').spec.render;
  const cloud = legacy('nebula').spec.render;
  const planet = legacy('lava').spec.render.planet as Record<string, unknown>;
  const invalid = [
    sample('jovian', 0, { giant: { ...giant, companionClouds: {} } }),
    sample('jovian', 1, { giant: { ...giant, waveK: 5 } }),
    sample('shattered', 2, { ...fractured, chunks: 0 }),
    sample('nebula', 3, { ...cloud, stars: [] }),
    sample('lava', 4, {}),
    sample('yellowdwarf', 5, { star: { ...star, arcs: [{ lat: 1, lon: 2, span: 0.2, angle: 0, height: 1, width: 1, strands: 1e9, kind: 0 }] } }),
    sample('dyson', 6, { structure: { ...dyson, engine: { dir: null } } }),
    sample('ringworld', 7, { structure: { ...ring, segments: 0 } }),
    sample('blackhole', 8, { ...legacy('blackhole').spec.render, wormhole: {} }),
  ];
  const numericCases = [
    ['jovian', 'tilt'],
    ['yellowdwarf', 'brightness'],
    ['dyson', 'completion'],
    ['ringworld', 'tilt'],
    ['blackhole', 'bright'],
    ['shattered', 'spread'],
    ['nebula', 'density'],
  ] as const;
  for (const [id, key] of numericCases) {
    const { family, render } = legacy(id).spec;
    const numeric = { ...(family === 'anomaly' ? render : render[family] as Record<string, unknown>) };
    delete numeric[key];
    invalid.push(sample(id, invalid.length + 20, family === 'anomaly' ? numeric : { [family]: numeric }));
  }
  const customMaterial = sample('dyson', 12, { structure: {
    ...dyson, palette: { ...dyson.palette as Record<string, unknown>, name: 'toString' },
  } });
  const intact = [
    customMaterial,
    sample('jovian', 9, { giant: { ...giant, companionClouds: null, waveK: null } }),
    sample('lava', 10, { params: planet }),
    sample('lava', 11, planet),
  ];
  const data = { ...newSave(7, 1, [3, 0, 0, 0], 0), collection: [...invalid, ...intact] };
  const storage = new MemoryStorage();
  const makeGame = () => new Game({ catalog, store: new SaveStore({ storage, onWarning: () => {} }) });
  const g = makeGame();
  const result = g.importSave(exportSaveText(data));
  assert.ok(result.ok);
  assert.equal(result.repairs.filter((repair) => repair.startsWith('render restored')).length, invalid.length);
  const restored = new Map(makeGame().museum.map((item) => [item.id, item]));
  for (const item of invalid) {
    const archetype = catalog.archetype(item.spec.archetype)!;
    const render = archetype.build(item.spec.seed, item.spec.grade).render;
    assert.deepEqual(restored.get(item.id)?.spec, { ...item.spec, render }, item.id);
    assert.deepEqual(restored.get(item.id)?.appraisal, item.appraisal, item.id);
  }
  for (const item of intact) assert.deepEqual(restored.get(item.id)?.spec, item.spec, item.id);
  const family = catalog.family('structure')!;
  const view = family.createView(restored.get(customMaterial.id)!.spec, { quality: 'low', role: 'museum' });
  try {
    await view.ready;
    assert.ok(Number.isFinite(view.extent));
  } finally {
    view.dispose();
  }
});
