import test from 'node:test';
import assert from 'node:assert/strict';
import { Color, Vector3, type InstancedBufferGeometry, type Mesh, type Points } from 'three';
import { sampleRing, RingSwarm } from '../src/render/RingSwarm';
import { createAuroraGeometry } from '../src/render/materials/aurora';

const divided = new Uint8Array([
  120, 160, 178, 0, 120, 160, 178, 255, 0, 0, 0, 0, 86, 93, 121, 85,
]);

test('ice and grains preserve ring divisions and colour at every density tier', () => {
  for (const dust of [false, true]) {
    const { coords, tint } = sampleRing(7, divided, 1024, dust);
    assert.deepEqual(coords, sampleRing(7, divided, 1024, dust).coords);
    assert.notDeepEqual(coords, sampleRing(8, divided, 1024, dust).coords);
    for (let k = 0; k < 4; k++) {
      let inner = 0;
      for (let i = k * 1024; i < (k + 1) * 1024; i += 4) {
        const slot = Math.floor(coords[i] * 4);
        assert.ok(slot === 1 || slot === 3);
        if (slot === 1) inner++;
        assert.equal(tint[i], divided[slot * 4]);
        assert.ok(coords[i + 3] > 0 && coords[i + 3] < 0.01);
      }
      assert.ok(Math.abs(inner - 256 * (dust ? 0.75 : 0.9)) <= 1);
    }
  }
});

test('the near ring switches off at a distance, shares mesh vertices and disposes both geometries', () => {
  const swarm = new RingSwarm(32, 1.25, 2.3, divided, {
    uSunColor: { value: new Color() }, uSunDir: { value: new Vector3(1, 0, 0) }, uTime: { value: 1 },
  }, { value: 1 });
  const [blocks, dust] = swarm.root.children as [Mesh<InstancedBufferGeometry>, Points];
  assert.equal(blocks.geometry.attributes.position.count, 12);
  swarm.update(1.8, 2.3, 0, 5);
  assert.ok(!swarm.root.visible);
  swarm.update(8, 2.3, 1, 5);
  assert.ok(!swarm.root.visible);
  let count = 0, grains = 0;
  for (const q of [3, 4, 5]) {
    swarm.update(2.7, 2.3, 1, q);
    assert.ok(swarm.root.visible);
    assert.ok(blocks.geometry.instanceCount > count);
    assert.ok(dust.geometry.drawRange.count > grains);
    count = blocks.geometry.instanceCount;
    grains = dust.geometry.drawRange.count;
  }
  assert.equal(blocks.geometry.getAttribute('aOrbital').count, count);
  assert.equal(dust.geometry.getAttribute('aIce').count, grains);
  let freed = 0;
  for (const { geometry } of [blocks, dust]) geometry.addEventListener('dispose', () => freed++);
  swarm.dispose();
  assert.equal(freed, 2);
});

test('both folded polar curtains close on each hemisphere, including the high seed range', () => {
  for (const giant of [false, true]) for (const seed of [0, 0xffffffff]) {
    const geo = createAuroraGeometry(seed, 96, giant);
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('aUV');
    const slope = geo.getAttribute('aSlope');
    assert.equal(slope.count, pos.count);
    assert.equal(pos.count, 97 * 8);
    assert.equal(uv.count, pos.count);
    for (let i = 0; i < pos.count; i += 194) {
      for (const k of [i, i + 1]) {
        assert.ok(new Vector3().fromBufferAttribute(pos, k).distanceTo(new Vector3().fromBufferAttribute(pos, k + 192)) < 1e-6);
        assert.ok(Math.abs(slope.getX(k) - slope.getX(k + 192)) < 1e-6);
        assert.equal(slope.getY(k), slope.getY(k + 192));
        assert.ok(slope.getY(k) > .1);
        assert.equal(uv.getX(k), 0);
        assert.equal(uv.getX(k + 192), 1);
      }
    }
    geo.dispose();
  }
});
