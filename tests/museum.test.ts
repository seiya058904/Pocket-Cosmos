import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { CollectionEntry } from '../src/stage/kits';
import { Museum, type MuseumItem } from '../src/stage/Museum';
import type { Stage } from '../src/stage/Stage';
import { buildMuseumIndex } from '../src/ui/museumIndex';

function item(i: number): CollectionEntry {
  const id = 'case-' + i;
  const code = 'PC-' + String(i + 1).padStart(4, '0');
  return {
    id, code, kind: '冰巨星', acquiredAt: i, name: i ? '流萤映雪' : '无尘', grade: i % 5, value: 1e6-i,
    spec: { id, code, family: 'giant' },
    appraisal: { kind: '冰巨星', traits: [{ name: '星环' }], resources: ['氦'] },
  } as CollectionEntry;
}

test('museum index accepts combined terms and full-width codes without sorting the original', () => {
  const data = Object.freeze(Array.from({ length: 37 }, (_,i) => item(i)));
  const search = buildMuseumIndex(data);
  assert.deepEqual(search('ｐＣ－０００２', 0).map(x => x.id), ['case-1']);
  assert.equal(search('流萤   巨星 星环 氦', 0).length, 36);
  assert.equal(search('冰巨星 绝品', 0).length, 7);
  assert.equal(search('巨构', 0).length, 0);
  assert.equal(search('', 0)[0].id, 'case-36');
  assert.equal(search('', 1)[0].id, 'case-34');
  assert.equal(search('', 2)[0].id, 'case-0');
});

test('ten thousand entries share a bounded gallery, jump without camera travel, detach and dispose', () => {
  const items: MuseumItem[] = Array.from({ length: 10000 }, (_, i) => item(i));
  const stage = { scene: new THREE.Scene(), elapsed: 12 } as Stage;
  let live = 0;
  const gallery = new Museum(stage, () => {
    live++;
    return { object: new THREE.Group(), setRadius() {}, setForm() {}, update() {}, dispose() { live--; } };
  });
  const slot = gallery.slotWorldPositionWithCount(items.length-1, items.length);
  gallery.setItems(items, items.at(-1)!.id);
  gallery.setActive(true);
  assert.ok(gallery.slotWorldPosition(gallery.focusIndex).distanceTo(slot) < 1e-8);
  gallery.focus(42, true);
  gallery.drag(-115, 1440, .027);
  gallery.release(false);
  assert.equal(gallery.focusIndex, 42);
  gallery.focus(items.length-1,true);
  const initial = gallery.currentShot();
  for (const index of [4, 100, 5099, 9988, 387, 0, 9999]) {
    gallery.focus(index);
    assert.equal(gallery.focusedItem?.id, items[index].id);
    assert.ok(gallery.currentShot().position.distanceTo(initial.position) < 1e-8);
    assert.ok(live <= 9);
    const id = items[index].id;
    gallery.setDetached(id,true);
    gallery.forEachVisible(it => assert.notEqual(it.id,id));
    gallery.setDetached(id,false);
    const ray = new THREE.Ray(initial.position, gallery.slotWorldPosition(index).sub(initial.position).normalize());
    assert.equal(gallery.pickVisibleSlot(ray),index);
  }
  gallery.setItems(items.slice(0,50),items[21].id,true);
  assert.equal(gallery.focusIndex,21);
  // Selling a detached museum exhibit immediately disposes its slot instead of leaking it until next visit.
  const soldId = items[21].id;
  gallery.setDetached(soldId, true);
  const beforeRemove = live;
  gallery.removeItem(soldId);
  assert.equal(live, beforeRemove - 1);
  assert.equal(gallery.count, 49);
  assert.ok(!gallery.items().some((it) => it.id === soldId));
  // Deactivating mid-drag clears drag state cleanly.
  gallery.drag(-40, 1440, 0.016);
  gallery.setActive(false);
  assert.ok(live <= 5);
  gallery.setItems([]);
  assert.equal(live,0);
  gallery.dispose();
  assert.equal(stage.scene.children.length,0);
});
