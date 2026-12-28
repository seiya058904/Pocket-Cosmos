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

// Keep the V4 fingerprint independent of future additions to the catalogue.
const v4Ids = [
  'verdant', 'ocean', 'glacier', 'lava', 'desert', 'crystal', 'barren', 'xeno', 'ecumenopolis', 'eyeball',
  'jovian', 'icegiant', 'exoticgiant', 'hotjupiter', 'roguegiant',
  'reddwarf', 'yellowdwarf', 'bluegiant', 'whitedwarf', 'pulsar', 'binary',
  'dyson', 'ringworld', 'alderson',
  'blackhole', 'shattered', 'nebula', 'protodisc',
];

const v5Ids = ['skyisles','tempest','magnetar','cylinder','comet','galaxy'];

test('every archetype builds a finite, deterministic, serializable specification', async () => {
  const families = await loadAllFamilies();
  assert.deepEqual(families.map((family) => family.family), FAMILIES);
  const ids = families.flatMap(family => family.archetypes.map(a => a.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.filter(id => v4Ids.includes(id)), v4Ids);
  assert.deepEqual(ids.filter(id => !v4Ids.includes(id)),v5Ids);
  assert.equal(new Set(families.flatMap(family=>family.traits.map(t=>t.id))).size,88);
  const additions = createHash('sha256');
  const fingerprint = createHash('sha256');
  for (const family of families) for (const archetype of family.archetypes) for (const grade of GRADES) {
    for (const seed of [7, 101]) {
      const spec = buildSpec(archetype, seed, grade);
      if (v4Ids.includes(archetype.id)) fingerprint.update(JSON.stringify(spec));
      else additions.update(JSON.stringify(spec));
      for (const trait of spec.traits) assert.ok(family.traits.some(t=>t.id===trait),spec.id+' '+trait);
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
  assert.equal(additions.digest('hex'), 'a53a0666502651831371bfbfa9715857fc6b6ffb42f6920d214273c0df15adcb');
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

test('new specimens keep their saved layout and independent appraisal across import and repair', async () => {
  const catalog = await loadCatalog();
  const collection: CollectionItem[] = [];
  const expected: BodySpec[] = [];
  const damage = { tempest: 'cells', magnetar: 'magnetar', cylinder: 'sectors', comet: 'pits', galaxy: 'arms' };
  for (const [kind, field] of Object.entries(damage)) {
    const def = catalog.archetype(kind)!;
    const original = buildSpec(def, 7, 3);
    const family = catalog.family(def.family)!;
    const appraisal = appraise(original, await family.measure(original), catalog.traitsOf(def.family));
    // Another valid layout stands in for a generator from an earlier release.
    const custom = buildSpec(def, 101, 3).render;
    const broken = structuredClone(custom);
    const params = def.family === 'anomaly' ? broken : broken[def.family] as Record<string, unknown>;
    delete params[field];
    for (const render of [custom, broken]) {
      const index = collection.length;
      const id = 'specimen-' + index;
      const spec = { ...original, id, render };
      collection.push({ id, index, spec, appraisal: { ...appraisal, value: 2897 }, tier: 0, acquiredAt: 2, discoveredAt: 1 });
      expected.push({ ...spec, render: render === custom ? custom : original.render });
    }
  }
  const storage = new MemoryStorage();
  const load = () => new Game({ catalog, store: new SaveStore({ storage, onWarning: () => {} }) });
  const data = { ...newSave(7, 1, [3, 0, 0, 0], 0), collection };
  const result = load().importSave(exportSaveText(data));
  assert.ok(result.ok);
  assert.equal(result.repairs.filter(repair => repair.startsWith('render restored')).length, 5);
  const museum = new Map(load().museum.map(item => [item.id, item]));
  for (const item of collection) {
    assert.deepEqual(museum.get(item.id)?.spec, expected[item.index], item.id);
    assert.deepEqual(museum.get(item.id)?.appraisal, item.appraisal, item.id);
  }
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
