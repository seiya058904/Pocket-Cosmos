import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appraise } from '../src/cosmos/appraisal';
import { Game } from '../src/cosmos/game';
import { GameSystemsKit } from '../src/cosmos/gameKit';
import { newSave, SAVE_VERSION } from '../src/save/schema';
import { acquireSaveWriter, MemoryStorage, SAVE_KEY, SaveStore, decodeSlot, encodeSlot, parseSaveText } from '../src/save/store';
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

test('an exhausted slot sequence preserves the specimen and never reports a stale write as saved', () => {
  const save = newSave(1, 1, [3, 0, 0, 0], 20);
  for (const seq of [1e23, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1]) {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY + '.a', encodeSlot(JSON.stringify(save), seq));
    const store = new SaveStore({ storage, onWarning: quiet });
    assert.equal(store.load().data?.balance, 20);
    if (seq < Number.MAX_SAFE_INTEGER) {
      store.save({ ...save, balance: 40 }, true);
      assert.equal(new SaveStore({ storage, onWarning: quiet }).load().data?.balance, 40);
    }
    store.save({ ...save, balance: 90 });
    assert.equal(store.flush(), false);
    assert.equal(store.status, 'blocked');
    assert.equal(storage.getItem(SAVE_KEY + '.a'), encodeSlot(JSON.stringify(save), seq));
  }
});

test('a corrupted pointer alone cannot exhaust the sequence of a healthy save', () => {
  const storage = new MemoryStorage();
  const save = newSave(1, 1, [3, 0, 0, 0], 20);
  storage.setItem(SAVE_KEY + '.a', encodeSlot(JSON.stringify(save), 9));
  storage.setItem(SAVE_KEY, JSON.stringify({ slot: 'b', seq: Number.MAX_SAFE_INTEGER }));
  const store = new SaveStore({ storage, onWarning: quiet });
  assert.equal(store.load().data?.balance, 20);
  store.save({ ...save, balance: 90 }, true);
  assert.equal(new SaveStore({ storage, onWarning: quiet }).load().data?.balance, 90);
});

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

test('a stale store refuses to replace a newer save or clear it', () => {
  const storage = new MemoryStorage();
  const warnings: string[] = [];
  const primary = new SaveStore({ storage, onWarning: quiet });
  const secondary = new SaveStore({ storage, onWarning: (w) => warnings.push(w.code) });
  const current = newSave(7, 1, [3, 0, 0, 0], 0);
  primary.save(current, true);
  assert.equal(secondary.load().data?.balance, 0);

  primary.save({ ...current, balance: 120 }, true);
  const before = storage.keys().map((key) => [key, storage.getItem(key)]);
  secondary.save({ ...current, balance: 42 });
  assert.equal(secondary.flush(), false);
  assert.equal(secondary.flush(), false);
  secondary.clear();
  assert.equal(secondary.persistent, false);
  assert.deepEqual(warnings, ['conflict']);
  assert.deepEqual(storage.keys().map((key) => [key, storage.getItem(key)]), before);
  assert.equal(new SaveStore({ storage }).load().data?.balance, 120);
});

test('a read-only store can recover a save without writing or removing shared data', () => {
  const storage = new MemoryStorage();
  const current = newSave(7, 1, [3, 0, 0, 0], 120);
  storage.setItem(`${SAVE_KEY}.a`, encodeSlot(JSON.stringify(current), 1));
  storage.setItem(`${SAVE_KEY}.b`, 'damaged');
  storage.setItem(SAVE_KEY, JSON.stringify({ slot: 'b', seq: 2 }));
  storage.setItem(`${SAVE_KEY}.corrupt`, 'existing backup');
  const snapshot = () => storage.keys().map((key) => [key, storage.getItem(key)]);
  const before = snapshot();
  const store = new SaveStore({ storage, readOnly: true, onWarning: quiet });
  const player = new Game({ catalog, store });
  assert.equal(player.balance, current.balance);
  assert.equal(player.loadInfo?.recovered, true);
  assert.equal(player.persistent, false);

  player.openPod(0);
  player.flush();
  assert.equal(player.importSave(JSON.stringify(current)).ok, false);
  assert.equal(player.reset(), false);
  assert.ok(parseSaveText(player.exportSave()).ok);
  store.clear();
  assert.deepEqual(snapshot(), before);
});

test('an unavailable lock API keeps compatibility, but a failed request cannot grant write access', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  assert.equal(await acquireSaveWriter(), true);
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { locks: { request: () => Promise.reject(new Error('lock denied')) } },
  });
  assert.equal(await acquireSaveWriter(), false);
});

test('a store detects a same-sequence slot replacement', () => {
  const storage = new MemoryStorage();
  const warnings: string[] = [];
  const store = new SaveStore({ storage, onWarning: (w) => warnings.push(w.code) });
  const current = newSave(7, 1, [3, 0, 0, 0], 0);
  store.save(current, true);
  const key = SAVE_KEY + '.a';
  const slot = decodeSlot(storage.getItem(key));
  assert.ok(slot.ok);
  const replacement = encodeSlot(JSON.stringify({ ...current, balance: 120 }), slot.seq);
  storage.setItem(key, replacement);
  store.save({ ...current, balance: 42 });
  assert.equal(store.flush(), false);
  assert.equal(storage.getItem(key), replacement);
  assert.deepEqual(warnings, ['conflict']);
});

test('unreadable slots prevent writes until they can be checked again', () => {
  class FlakyStorage extends MemoryStorage {
    unreadable = false;
    override getItem(key: string): string | null {
      if (this.unreadable) throw new Error('blocked');
      return super.getItem(key);
    }
  }
  const storage = new FlakyStorage();
  const warnings: string[] = [];
  const store = new SaveStore({ storage, onWarning: (w) => warnings.push(w.code) });
  const current = newSave(7, 1, [3, 0, 0, 0], 0);
  store.save(current, true);
  storage.unreadable = true;
  store.save({ ...current, balance: 42 });
  assert.equal(store.flush(), false);
  assert.deepEqual(warnings, ['write-failed']);
  storage.unreadable = false;
  assert.equal(new SaveStore({ storage }).load().data?.balance, 0);
  assert.equal(store.flush(), true);
  assert.equal(new SaveStore({ storage }).load().data?.balance, 42);
});

test('quota retry preserves a slot another store wrote after the first check', () => {
  class ContendedStorage extends MemoryStorage {
    replacement: string | null = null;
    override setItem(key: string, value: string): void {
      if (this.replacement && key === SAVE_KEY + '.b') {
        super.setItem(key, this.replacement);
        this.replacement = null;
        throw new Error('quota');
      }
      super.setItem(key, value);
    }
  }
  const storage = new ContendedStorage();
  const warnings: string[] = [];
  const store = new SaveStore({ storage, onWarning: (w) => warnings.push(w.code) });
  const current = newSave(7, 1, [3, 0, 0, 0], 0);
  store.save(current, true);
  const replacement = encodeSlot(JSON.stringify({ ...current, balance: 120 }), 2);
  storage.replacement = replacement;
  store.save({ ...current, balance: 42 });
  assert.equal(store.flush(), false);
  assert.equal(storage.getItem(SAVE_KEY + '.b'), replacement);
  assert.deepEqual(warnings, ['conflict']);
  assert.equal(new SaveStore({ storage }).load().data?.balance, 120);
});

test('blocked import and reset preserve the running game and the newer browser save', () => {
  const storage = new MemoryStorage();
  const active = newGame(storage);
  active.openPod(0);
  const stale = newGame(storage);
  const staleKit = new GameSystemsKit(stale);
  const before = stale.exportSave();
  // Appraise and sell the pending discovery in the active tab.
  const pending = active.pending!;
  active.setAppraisal(appraise(pending.spec, stubFeatures(pending.spec)));
  active.sell();
  const backup = newGame(new MemoryStorage(), 9).exportSave();
  assert.equal(staleKit.importSave(backup), 'storage');
  assert.equal(staleKit.resetSave(), false);
  assert.deepEqual(parseSaveText(stale.exportSave()), parseSaveText(before));
  assert.deepEqual(newGame(storage).state, active.state);
});

test('preview is detached and a confirmed import leaves the previous slot recoverable', () => {
  const storage = new MemoryStorage();
  const game = newGame(storage);
  const kit = new GameSystemsKit(game);
  const source = newGame(new MemoryStorage(), 42);
  const body = source.openPod(0);
  const backup = source.exportSave();
  const readDisk = () => storage.keys().map(k => [k, storage.getItem(k)]);
  const disk = readDisk();
  assert.equal(kit.previewImport('bad json'), null);
  const preview = kit.previewImport(backup)!;
  assert.equal(preview.current.discovered, 0);
  assert.equal(preview.backup.discovered, 1);
  assert.equal(preview.backup.pending, body.spec.name);
  assert.equal(game.pending, null);
  assert.deepEqual(readDisk(), disk);
  assert.equal(kit.importSave(backup), 'ok');
  assert.equal(newGame(storage).pending?.id, body.id);
  const { slot } = JSON.parse(storage.getItem(SAVE_KEY)!);
  storage.setItem(`${SAVE_KEY}.${slot}`, 'damaged');
  const recovered = newGame(storage);
  assert.equal(recovered.state.masterSeed, 1234);
  assert.equal(recovered.pending, null);
});

test('a failing status display cannot split the running and persisted game during import', () => {
  const storage = new MemoryStorage();
  const store = new SaveStore({ storage, onStatus: () => { throw new Error('broken display'); } });
  const game = new Game({ catalog, store, seed: () => 1 });
  const source = newGame(new MemoryStorage(), 2);
  assert.equal(game.importSave(source.exportSave()).ok, true);
  assert.equal(game.state.masterSeed, 2);
  assert.deepEqual(newGame(storage).state, game.state);
});

test('save status clears on a successful retry without replaying a rejected import', () => {
  class Intermittent extends MemoryStorage {
    full = false;
    override setItem(key: string, value: string) {
      if (this.full) throw new Error('quota');
      super.setItem(key, value);
    }
  }
  const storage = new Intermittent();
  const statuses: string[] = [];
  const store = new SaveStore({ storage, onWarning: quiet, onStatus: s => statuses.push(s) });
  const game = new Game({ catalog, store, seed: () => 123 });
  storage.full = true;
  const other = newGame(new MemoryStorage(), 456).exportSave();
  assert.equal(game.importSave(other).ok, false);
  assert.equal(statuses.at(-1), 'ready', 'no unsaved gameplay yet');
  const body = game.openPod(0);
  assert.equal(statuses.at(-1), 'unsaved');
  assert.equal(game.importSave(other).ok, false);
  assert.equal(game.flush(), false);
  assert.equal(statuses.at(-1), 'unsaved');
  storage.full = false;
  assert.equal(game.flush(), true);
  assert.equal(statuses.at(-1), 'ready');
  const restored = newGame(storage);
  assert.equal(restored.state.masterSeed, 123);
  assert.equal(restored.pending?.id, body.id);
});

test('import and reset only succeed once the replacement survives reload', () => {
  class QuotaStorage extends MemoryStorage {
    full = false;
    override setItem(key: string, value: string): void {
      if (this.full) throw new Error('quota');
      super.setItem(key, value);
    }
  }
  const storage = new QuotaStorage();
  const game = newGame(storage);
  const kit = new GameSystemsKit(game);
  game.openPod(0);
  const before = parseSaveText(game.exportSave());
  const source = newGame(new MemoryStorage(), 9);
  const backup = source.exportSave();
  storage.full = true;
  assert.equal(kit.importSave(backup), 'storage');
  assert.equal(kit.resetSave(), false);
  assert.deepEqual(parseSaveText(game.exportSave()), before);
  assert.deepEqual(newGame(storage).state, game.state);

  storage.full = false;
  assert.equal(kit.importSave('bad json'), 'invalid');
  assert.equal(kit.importSave(backup), 'ok');
  assert.equal(newGame(storage).state.masterSeed, source.state.masterSeed);
  assert.equal(kit.resetSave(), true);
  assert.deepEqual(newGame(storage).state, game.state);
  assert.equal(storage.keys().filter((key) => key.startsWith(SAVE_KEY + '.')).length, 1);
});

test('unrelated files and truncated backups cannot replace the running or persisted game', () => {
  const storage = new MemoryStorage();
  const g = newGame(storage);
  const first = g.openPod(0);
  const unrelated = { app: 'unrelated-app', version: 2, entries: [1, 2, 3] };
  const markerless = { version: 2 };
  const notLegacy = { version: 1, seed: 1234 };
  const truncated = { app: g.state.app, version: g.state.version };
  const texts = [
    JSON.stringify(unrelated),
    JSON.stringify(markerless),
    JSON.stringify(notLegacy),
    JSON.stringify(truncated),
    JSON.stringify({ app: 'pocketcosmos', kind: 'backup', data: unrelated }),
    JSON.stringify({ app: 'pocketcosmos', kind: 'backup', data: truncated }),
    encodeSlot(JSON.stringify(unrelated), 1),
    encodeSlot(JSON.stringify(truncated), 1),
  ];
  for (const text of texts) assert.deepEqual(g.importSave(text), { ok: false, error: 'not-a-save' });
  assert.equal(g.pending?.id, first.id);
  assert.equal(newGame(storage).pending?.id, first.id);
  const slot = encodeSlot(JSON.stringify(g.state), 10);
  const parsed = parseSaveText(slot);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data, g.state);
});

test('quota-full storage still loads the existing save', (t) => {
  const storage = new MemoryStorage();
  const g = newGame(storage);
  const p = g.openPod(0);
  const getter = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const browserStorage = {
    getItem: (key: string) => storage.getItem(key),
    setItem: () => { throw new Error('quota'); },
    removeItem: () => {},
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: browserStorage });
  t.after(() => {
    if (getter) Object.defineProperty(globalThis, 'localStorage', getter);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const restored = new Game({ catalog, store: new SaveStore({ onWarning: quiet }), seed: () => 7 });
  assert.equal(restored.pending?.id, p.id);
  assert.equal(restored.discovered, 1);
  assert.deepEqual(restored.state, g.state);
});

test('a failed corrupt backup leaves both original slots intact', () => {
  for (const recovered of [false, true]) {
    class QuotaStorage extends MemoryStorage {
      override setItem(): void { throw new Error('QuotaExceededError'); }
      seed(key: string, value: string): void { super.setItem(key, value); }
    }
    const storage = new QuotaStorage();
    const previous = newSave(8, 1, [3, 0, 0, 0], 160);
    storage.seed(`${SAVE_KEY}.a`, recovered ? encodeSlot(JSON.stringify(previous), 1) : 'damaged-a');
    storage.seed(`${SAVE_KEY}.b`, 'damaged-b');
    storage.seed(SAVE_KEY, JSON.stringify({ slot: 'b', seq: 2 }));
    const slots = storage.keys().map((key) => [key, storage.getItem(key)]);
    const game = newGame(storage);
    assert.equal(game.balance, recovered ? previous.balance : 0);
    assert.equal(game.persistent, false);
    assert.ok(game.loadInfo?.warnings.some((warning) => warning.message.includes('仍保留')));
    game.openPod(0);
    game.flush();
    assert.deepEqual(storage.keys().map((key) => [key, storage.getItem(key)]), slots);
  }
});

test('damaged appraisal arrays recover without losing the saved value or the usable readings', () => {
  const storage = new MemoryStorage();
  const game = newGame(storage);
  const first = game.openPod(0);
  const kept = appraise(first.spec, stubFeatures(first.spec));
  game.setAppraisal(kept);
  game.collect();
  const second = game.openPod(0);
  const pending = appraise(second.spec, stubFeatures(second.spec));
  game.setAppraisal(pending);
  const damaged = {
    ...game.state,
    collection: game.state.collection.map((item) => ({
      ...item,
      appraisal: { ...kept, value: 7200, minerals: { ...kept.minerals, resources: null } },
    })),
    pending: { ...game.pending!, appraisal: { ...pending, value: 8900, traits: [null] } },
  };
  const kit = new GameSystemsKit(game);
  assert.equal(kit.importSave(JSON.stringify(damaged)), 'ok');
  const reloaded = new GameSystemsKit(newGame(storage));
  const [entry] = reloaded.collection();
  assert.equal(entry.id, first.id);
  assert.equal(entry.value, 7200);
  assert.equal(entry.appraisal!.minerals, kept.minerals.score);
  assert.equal(entry.appraisal!.energy, kept.energy.score);
  assert.equal(reloaded.pending()?.spec.id, second.id);
  assert.equal(reloaded.pending()?.appraisal?.value, 8900);
  assert.equal(reloaded.pending()?.appraisal?.ecology, pending.ecology.score);
});
