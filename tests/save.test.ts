import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appraise } from '../src/cosmos/appraisal';
import { Game } from '../src/cosmos/game';
import { SAVE_VERSION } from '../src/save/schema';
import { MemoryStorage, SAVE_KEY, SaveStore, decodeSlot, parseSaveText } from '../src/save/store';
import type { SaveV1 } from '../src/save/migrate';
import { stubCatalog, stubFeatures } from './helpers';

const catalog = stubCatalog();
const quiet = () => {};

/** Plays n openings: keeps ≥珍品 while it can afford to, sells the rest, sells museum pieces when stuck. */
function play(game: Game, n: number): void {
  for (let i = 0; i < n; i++) {
    while (!game.canOpen(0) && !game.canOpen(1) && game.museum.length > 0) game.sellFromMuseum(game.museum[0].id);
    const tier = game.canOpen(1) ? 1 : 0;
    if (!game.canOpen(tier)) break;
    const p = game.openPod(tier);
    game.setAppraisal(appraise(p.spec, stubFeatures(p.spec), catalog.traitsOf(p.spec.family), { tier }));
    if (p.spec.grade >= 2 && game.balance >= 240) game.collect();
    else game.sell();
  }
}

/** Make sure a 近域 pod can be opened (selling museum pieces if needed). */
function openable(g: Game): 0 {
  while (!g.canOpen(0) && g.museum.length > 0) g.sellFromMuseum(g.museum[0].id);
  assert.ok(g.canOpen(0), 'test setup: can open');
  return 0;
}

function newGame(storage: MemoryStorage, seed = 1234): Game {
  let t = 1_700_000_000_000;
  return new Game({ catalog, store: new SaveStore({ storage, onWarning: quiet }), now: () => (t += 1000), seed: () => seed, autoClaim: true });
}

test('save round-trip: a reload sees exactly the same game', () => {
  const storage = new MemoryStorage();
  const g1 = newGame(storage);
  play(g1, 25);
  g1.openPod(openable(g1)); // leave a pending discovery: it must survive the reload
  g1.flush();
  const g2 = newGame(storage, 999);
  assert.deepEqual(g2.state, g1.state);
  assert.equal(g2.pending?.spec.name, g1.pending?.spec.name);
  assert.equal(g2.loadInfo?.recovered, false);
});

test('a reload cannot re-roll: the same opening gives the same body', () => {
  const storage = new MemoryStorage();
  const g1 = newGame(storage);
  const before = g1.exportSave();
  const p1 = g1.openPod(0).spec;
  const g2 = newGame(new MemoryStorage());
  assert.ok(g2.importSave(before).ok);
  assert.deepEqual(g2.openPod(0).spec, p1);
});

test('corrupt newest slot falls back to the other slot (bad JSON and bad checksum)', () => {
  for (const damage of ['json', 'checksum'] as const) {
    const storage = new MemoryStorage();
    const g1 = newGame(storage);
    play(g1, 3);
    g1.flush();
    const good = g1.state.discovered;
    g1.openPod(openable(g1)); // newer write into the other slot
    g1.flush();
    const ptr = JSON.parse(storage.getItem(SAVE_KEY)!);
    const key = `${SAVE_KEY}.${ptr.slot}`;
    const text = storage.getItem(key)!;
    const nl = text.indexOf('\n');
    storage.setItem(key, damage === 'json' ? text.slice(0, nl + 1) + '{"broken":' + text.slice(nl + 12) : text.replace('"balance":', '"balance": '));
    assert.equal(decodeSlot(storage.getItem(key)).ok, false);
    const g2 = newGame(storage);
    assert.equal(g2.loadInfo?.recovered, true, damage);
    assert.equal(g2.state.discovered, good, damage);
    assert.ok(storage.getItem(`${SAVE_KEY}.corrupt`), 'damaged copy kept aside');
  }
});

test('unreadable storage starts fresh without throwing; private mode keeps playing in memory', () => {
  const storage = new MemoryStorage();
  storage.setItem(`${SAVE_KEY}.a`, 'garbage');
  storage.setItem(`${SAVE_KEY}.b`, 'PCSAVE 2 1 zzz 3\n{}}');
  const g = newGame(storage);
  assert.equal(g.state.discovered, 0);
  const failing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
  const warnings: string[] = [];
  const store = new SaveStore({ storage: failing, onWarning: (w) => warnings.push(w.code) });
  const game = new Game({ catalog, store, seed: () => 7 });
  play(game, 2);
  assert.ok(warnings.includes('quota'));
  assert.ok(game.warnings.some((w) => w.code === 'quota'));
  assert.ok(game.discovered >= 1);
});

test('migration from version 1 (prototype layout)', () => {
  const g = newGame(new MemoryStorage());
  play(g, 12);
  const items = g.museum;
  const v1: SaveV1 = {
    version: 1,
    seed: 4242,
    stardust: 777,
    pods: { near: 2, deep: 1 },
    discovered: 12,
    luck: [3, 1, 0, 0],
    museum: items.map((it) => ({ spec: it.spec, appraisal: it.appraisal, at: it.acquiredAt, tier: it.tier })),
    pending: null,
    sold: [{ id: 'x1', name: '旧名', code: 'PC-0001', archetype: 'verdant', grade: 0, value: 90, at: 1 }],
  };
  const r = parseSaveText(JSON.stringify(v1));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.migratedFrom, 1);
  assert.equal(r.data.version, SAVE_VERSION);
  assert.equal(r.data.balance, 777);
  assert.deepEqual(r.data.pods, [2, 1, 0, 0]);
  assert.equal(r.data.collection.length, items.length);
  assert.ok(r.data.history.some((h) => h.fate === 'sold' && h.name === '旧名'));
  assert.ok(r.data.discovered >= 12);
  assert.ok(Object.keys(r.data.codex.archetypes).length > 0, 'codex rebuilt');
});

test('repair: broken records are fixed or dropped, never crash', () => {
  const g = newGame(new MemoryStorage());
  play(g, 15);
  const p = g.openPod(openable(g));
  g.setAppraisal(appraise(p.spec, stubFeatures(p.spec)));
  g.collect();
  const data = JSON.parse(JSON.stringify(g.state));
  data.balance = -50.5;
  data.pods = [1, 'x'];
  assert.ok(data.collection.length > 0, 'test setup: museum has items');
  data.collection[0].appraisal = { broken: true, features: data.collection[0].appraisal.features };
  data.collection.push({ spec: { nope: true } });
  data.discovered = 0;
  const r = parseSaveText(JSON.stringify(data));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.data.balance, 0);
  assert.deepEqual(r.data.pods, [1, 0, 0, 0]);
  assert.ok(r.data.discovered >= r.data.history.length);
  assert.ok(r.data.collection.every((c) => Number.isInteger(c.appraisal.value)));
  assert.ok(r.repairs.length >= 3);
});

test('export/import round trip and checksum rejection', () => {
  const g = newGame(new MemoryStorage());
  play(g, 8);
  const text = g.exportSave();
  const r = parseSaveText(text);
  assert.ok(r.ok && JSON.stringify(r.data) === JSON.stringify(g.state));
  const tampered = text.replace(/"balance": ?\d+/, '"balance": 999999');
  assert.deepEqual(parseSaveText(tampered), { ok: false, error: 'checksum' });
  assert.equal(parseSaveText('not json').ok, false);
  assert.equal(parseSaveText(JSON.stringify({ version: 99 })).ok, false);
});
