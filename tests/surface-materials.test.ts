import assert from 'node:assert/strict';
import test from 'node:test';
import { InstancedMesh, Vector3 } from 'three';
import { DEFAULT_PARAMS, effectiveHeightScale, shapeParamsOf } from '../src/planet/params';
import { generateTerrain } from '../src/planet/generator';
import { PlanetView } from '../src/render/PlanetView';
import { qualitySettings } from '../src/render/quality';
import { Rng } from '../src/core/rng';
import { placePuffs, PROP_KINDS, PROP_VARIANTS, type PropSet } from '../src/planet/props';
import { acquireCellular } from '../src/render/cellular';
import { modelCount, modelIndex, propGeometry, shadowGeometry } from '../src/render/propGeometry';

test('terrain culling uses the worker peak and contains every smooth and faceted vertex', () => {
  const view = new PlanetView(qualitySettings('high').defines);
  const position = new Vector3();
  for (const lowPoly of [false, true]) {
    const params = { ...DEFAULT_PARAMS, lowPoly };
    const shape = shapeParamsOf(params, 48);
    const terrain = generateTerrain(shape, false, 48);
    view.applyParams(params);
    view.setTerrain(terrain, effectiveHeightScale(shape), lowPoly);
    const { boundingSphere: sphere, attributes } = view.terrain.geometry;
    assert.ok(sphere && sphere.center.lengthSq() === 0);
    for (let i = 0; i < attributes.position.count; i++) {
      assert.ok(sphere.containsPoint(position.fromBufferAttribute(attributes.position, i)));
    }
  }
  view.dispose();
});

test('quality probes cover the live instance colour variants without owning the live buffers', () => {
  const view = new PlanetView(qualitySettings('high').defines);
  const params = { ...DEFAULT_PARAMS, cloudStyle: 'puffs' as const, cloudCoverage: .72, cloudOpacity: 1 };
  view.applyParams(params);
  const rock = placePuffs(params, 1);
  assert.ok(rock.count > 0);
  view.setProps({ sets: [rock], villages: [] });
  const probe = view.createQualityProbe(qualitySettings('medium').defines);
  assert.ok(probe);
  const variants = new Set<string>();
  for (const mesh of probe.objects) {
    if (!(mesh instanceof InstancedMesh)) continue;
    let source: InstancedMesh | undefined;
    view.root.traverse(o => {
      if (o instanceof InstancedMesh && o.geometry === mesh.geometry) source = o;
    });
    assert.ok(source);
    assert.equal(Boolean(mesh.instanceColor), Boolean(source.instanceColor));
    assert.notEqual(mesh.instanceMatrix, source.instanceMatrix);
    if (source.instanceColor) {
      assert.notEqual(mesh.instanceColor, source.instanceColor);
      variants.add(mesh.material.name);
    }
  }
  assert.ok(variants.has('PropMaterial') && variants.has('CloudPuffMaterial') && variants.has('Cumulus'));
  probe.dispose();
  view.dispose();
});

test('each cosmetic model and its footprint have complete finite vertex data', () => {
  for (const kind of PROP_KINDS) {
    assert.ok(modelCount(kind) >= PROP_VARIANTS[kind]);
    for (let v = 0; v < modelCount(kind); v++) {
      const model = propGeometry(kind, v);
      const shadow = shadowGeometry(kind, v);
      for (const geometry of [model, shadow]) {
        const count = geometry.getAttribute('position').count;
        assert.ok(count >= 3);
        for (const [name, attr] of Object.entries(geometry.attributes)) {
          assert.equal(attr.count, count, `${kind}[${v}].${name}`);
          assert.ok(attr.array.every(Number.isFinite), `${kind}[${v}].${name}`);
        }
        if (geometry.index) assert.ok(geometry.index.array.every(i => i < count));
        geometry.computeBoundingBox();
        assert.ok(geometry.boundingBox!.max.y > 0);
      }
      if (kind === 'volcano') assert.ok(model.boundingBox!.max.y <= 0.96, 'volcano exceeds flight clearance');
      model.dispose();
      shadow.dispose();
    }
  }
});

test('city subtypes are stable per placement and preserve the five saved building roles', () => {
  const count = 256;
  const rng = new Rng(42);
  const set: PropSet = {
    kind: 'building', count, positions: Float32Array.from({ length: 3 * count }, () => rng.next() * 2 - 1),
    variants: Uint8Array.from({ length: count }, (_, i) => i % 5),
    ups: new Float32Array(), forwards: new Float32Array(), scales: new Float32Array(),
    colors: new Float32Array(), colors2: new Float32Array(), births: new Float32Array(),
  };
  const copy = structuredClone(set);
  const indices = new Set<number>();
  for (let i = 0; i < count; i++) {
    const v = modelIndex(set, i);
    assert.equal(v, modelIndex(copy, i));
    assert.equal([0, 1, 2, 3, 4, 0, 1, 1][v], i % 5);
    indices.add(v);
  }
  assert.equal(indices.size, modelCount('building'));
  assert.deepEqual(set, copy);
});

test('settlement footings meet a downhill grade on all sides of the placement', () => {
  for (const kind of ['house', 'tower', 'building'] as const) {
    for (let variant = 0; variant < modelCount(kind); variant++) {
      const model = propGeometry(kind, variant);
      const pos = model.getAttribute('position');
      let sides = 0;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        const radius = Math.hypot(x, z);
        // A 1:4 grade through the placement centre. Ignore internal
        // vertices and check that the base reaches below it in every quadrant.
        if (radius > 0.17 && pos.getY(i) <= -radius * 0.25) {
          sides |= 1 << (Number(x > 0) + 2 * Number(z > 0));
        }
      }
      assert.equal(sides, 15, `${kind}[${variant}]`);
      model.dispose();
    }
  }
});

test('tiled cellular volume matches a brute force periodic nearest-pair search at faces, edges and corners', () => {
  const texture = acquireCellular();
  assert.equal(texture, acquireCellular());
  const { data, width } = texture.image;
  assert.ok(data instanceof Uint8Array);
  assert.equal(data.byteLength, 1024 ** 2);
  const rng = new Rng(0x63727573);
  const sites = Array.from({ length: 512 }, (_, i) => {
    const pos = [i % 8, (i >> 3) % 8, i >> 6].map(c => (c + 0.09 + rng.next() * 0.82) * 8);
    return { pos, a: Math.floor(rng.next() * 256), b: Math.floor(rng.next() * 256) };
  });
  for (const x of [0, 1, 7, 20, 63]) for (const y of [0, 17, 32, 62, 63]) for (const z of [0, 4, 15, 56, 63]) {
    const distances = sites.map(({ pos, a, b }) => {
      const delta = [x, y, z].map((axis, k) => Math.abs(axis + 0.5 - pos[k]));
      return { d: Math.min(10, Math.hypot(...delta.map(t => Math.min(t, width - t)))), a, b };
    }).sort((a, b) => a.d - b.d);
    const [first, second] = distances;
    const base = 4 * (x + width * (y + width * z));
    assert.equal(data[base], Math.round(first.d * 25.5));
    assert.equal(data[base + 1], Math.round((second.d - first.d) * 25.5));
    if (first.d < 10) assert.deepEqual(Array.from(data.slice(base + 2, base + 4)), [first.a, first.b]);
  }
});
