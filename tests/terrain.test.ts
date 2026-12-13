import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { runTerrainJob } from '../src/bodies/terrestrial/terrainWorker';
import { buildBarren, buildOcean } from '../src/bodies/terrestrial/worlds';
import { bakeHeightField, generateTerrain } from '../src/planet/generator';
import { attachSurfaceIndex, sampleSurface, surfaceIndex } from '../src/planet/props';
import { decodeParams, encodeParams } from '../src/planet/share';
import { sanitizeParams, shapeParamsOf, type PlanetParams } from '../src/planet/params';

const planetFrom = (build: typeof buildBarren) => (build(7, 2).render as { planet: PlanetParams }).planet;

test('terrain specifications without new relief controls keep the historical mesh bytes', () => {
  const fixtures = [
    [buildBarren, 'bd5fc8845e4899cbb3a4b73d4ce158c2adca6d2ecd72803094ffdcb2197c3150'],
    [buildOcean, 'b000b656a68020560967729ad74d285c4868fa3893a0b0ba4e5b2133afbb4554'],
  ] as const;
  for (const [build, expected] of fixtures) {
    const original = { ...planetFrom(build) };
    delete original.mareBasins;
    delete original.oceanShelves;
    const shape = shapeParamsOf(sanitizeParams(original), 123);
    const terrain = generateTerrain(shape, false, 36);
    const { positions, normals, data, ao, indices } = terrain.mesh;
    const hash = createHash('sha256');
    for (const array of [positions, normals, data, ao, indices]) {
      if (array) hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
    }
    assert.equal(hash.digest('hex'), expected);
    assert.equal(terrain.heightField, undefined);
    assert.notDeepEqual(generateTerrain(shapeParamsOf(planetFrom(build), 123), false, 36).mesh.positions, positions);
  }
});

test('share links round-trip new relief without changing a preset-only link', () => {
  const barren = planetFrom(buildBarren);
  assert.equal(decodeParams(encodeParams(barren))?.mareBasins, barren.mareBasins);
  const original = { ...barren };
  delete original.mareBasins;
  assert.equal(encodeParams(original), encodeParams({ ...original, mareBasins: 0 }));
});

test('cube edges and corners have identical interleaved height and rock texels', () => {
  const size = 128;
  const { faces } = bakeHeightField(shapeParamsOf(planetFrom(buildBarren), 123), size);
  const edges = new Map<string, number>();
  const n = size - 1;
  const directions = [
    (u: number, t: number) => [n, -t, -u],
    (u: number, t: number) => [-n, -t, u],
    (u: number, t: number) => [u, n, t],
    (u: number, t: number) => [u, -n, -t],
    (u: number, t: number) => [u, -t, n],
    (u: number, t: number) => [-u, -t, -n],
  ];
  assert.equal(faces.length, directions.length);
  faces.forEach((data, face) => {
    assert.equal(data.length, size * size * 2);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (x > 0 && x < n && y > 0 && y < n) continue;
        const key = directions[face](2 * x - n, 2 * y - n).join(',');
        const i = (y * size + x) * 2;
        const value = data[i] * 0x10000 + data[i + 1];
        if (edges.has(key)) assert.equal(value, edges.get(key), key);
        else edges.set(key, value);
      }
    }
  });
  assert.equal(edges.size, 12 * (size - 2) + 8);
});

test('the worker transfers each cube face only for smooth rendered terrain', () => {
  const planet = planetFrom(buildOcean);
  const shape = shapeParamsOf(planet, 123);
  const job = {
    id: 1,
    shape,
    terrain: true,
    moons: false,
    preview: false,
    frequency: 8,
    props: { params: planet, maxInstances: 0, heightFieldSize: 128 as const },
  };
  const buffers: Transferable[] = [];
  const field = runTerrainJob(job, buffers).terrain?.heightField;
  assert.equal(field?.faces.length, 6);
  for (const face of field.faces) assert.ok(buffers.includes(face.buffer));
  const flat = runTerrainJob({ ...job, shape: { ...shape, lowPoly: true } }, []);
  assert.equal(flat.terrain?.heightField, undefined);
});

test('flight reuses transferred hero triangles with bit-identical surface hits', () => {
  const params = planetFrom(buildOcean);
  const transfer: Transferable[] = [];
  const job = { id: 1, shape: shapeParamsOf(params, 24), terrain: true, moons: false, preview: false, frequency: 24,
    props: { params, maxInstances: 50, flight: true } };
  const result = runTerrainJob(job, transfer);
  const mesh = result.terrain!.mesh;
  const expected = { radius: 0, height: 0, nx: 0, ny: 0, nz: 0 };
  assert.ok(sampleSurface(mesh, 1, 0.2, 0.3, expected));
  const copy = structuredClone(result, { transfer });
  assert.equal(result.flightIndex!.items.byteLength, 0);
  const received = copy.terrain!.mesh;
  attachSurfaceIndex(received, copy.flightIndex!);
  assert.equal(surfaceIndex(received).items, copy.flightIndex!.items);
  const actual = { ...expected, radius: 0 };
  assert.ok(sampleSurface(received, 1, 0.2, 0.3, actual));
  assert.deepEqual(actual, expected);
  assert.equal(runTerrainJob({ ...job, props: { ...job.props, flight: false } }, []).flightIndex, undefined);
});
