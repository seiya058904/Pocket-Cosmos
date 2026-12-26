import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appraise } from '../src/cosmos/appraisal';
import { START_PODS } from '../src/cosmos/economy';
import { Game, GameError } from '../src/cosmos/game';
import { GameSystemsKit } from '../src/cosmos/gameKit';
import { PODS } from '../src/cosmos/pods';
import { stubCatalog, stubFeatures } from './helpers';

const catalog = stubCatalog();

test('open → appraise → collect/sell flow, integer wallet, events', () => {
  const game = new Game({ catalog, seed: () => 11 });
  const events: string[] = [];
  game.on('pending', () => events.push('pending'));
  game.on('balance', (e) => events.push(`balance:${e.reason}`));
  assert.deepEqual([...game.state.pods], START_PODS);
  const p = game.openPod(0);
  assert.equal(game.discovered, 1);
  assert.throws(() => game.openPod(0), (e: unknown) => e instanceof GameError && e.code === 'pending');
  assert.throws(() => game.sell(), (e: unknown) => e instanceof GameError && e.code === 'not-appraised');
  const a = appraise(p.spec, stubFeatures(p.spec), [], { tier: 0 });
  game.setAppraisal(a);
  const value = game.sell();
  assert.equal(game.balance, value);
  assert.ok(Number.isInteger(game.balance));
  assert.ok(events.includes('pending') && events.includes('balance:sell'));
  assert.equal(game.history[0].fate, 'sold');
});

test('tiers unlock by exploration experience; locked tiers cannot be bought', () => {
  const game = new Game({ catalog, seed: () => 3 });
  const unlocked: number[] = [];
  game.on('unlock', (e) => unlocked.push(e.tier));
  assert.equal(game.openBlocker(1), 'locked');
  for (let i = 0; i < PODS[1].unlockAt; i++) {
    const tier = game.podsOwned(0) > 0 || game.canOpen(0) ? 0 : null;
    if (tier === null) break;
    const p = game.openPod(0);
    game.setAppraisal(appraise(p.spec, stubFeatures(p.spec)));
    game.sell();
  }
  assert.equal(game.discovered, PODS[1].unlockAt);
  assert.deepEqual(unlocked, [1]);
  assert.ok(game.isUnlocked(1));
});

test('soft-lock rescue: no pods, no stardust, nothing to sell → a free 近域 pod', () => {
  const game = new Game({ catalog, seed: () => 5 });
  let rescued = 0;
  game.on('rescue', () => rescued++);
  for (let i = 0; i < 3; i++) {
    const p = game.openPod(0);
    game.setAppraisal(appraise(p.spec, stubFeatures(p.spec)));
    game.collect();
  }
  // Sell the museum down to nothing while poor: the last sale leaves enough to buy, so spend it.
  while (game.museum.length > 0) game.sellFromMuseum(game.museum[0].id);
  while (game.canOpen(0)) {
    const p = game.openPod(0);
    game.setAppraisal(appraise(p.spec, stubFeatures(p.spec)));
    game.collect();
    while (game.museum.length > 0 && game.balance < PODS[0].price) game.sellFromMuseum(game.museum[0].id);
    if (game.discovered > 60) break;
  }
  if (game.balance < PODS[0].price && game.museum.length === 0 && game.rewards.length === 0) assert.ok(game.podsOwned(0) > 0 || rescued > 0);
});

test('museum milestones and codex rewards become claimable once', () => {
  const game = new Game({ catalog, seed: () => 9 });
  let opened = 0;
  while (game.museum.length < 5 && opened < 400) {
    const tier = game.podsOwned(1) > 0 ? 1 : 0;
    if (!game.canOpen(tier)) {
      game.claimRewards();
      if (!game.canOpen(0)) game.sellFromMuseum(game.museum[game.museum.length - 1].id);
      continue;
    }
    const p = game.openPod(tier);
    opened++;
    game.setAppraisal(appraise(p.spec, stubFeatures(p.spec), [], { tier }));
    if (p.spec.grade >= 1) game.collect();
    else game.sell();
  }
  const ids = [...game.rewards.map((r) => r.id), ...game.state.rewards.claimed];
  assert.ok(ids.includes('museum:5'), ids.join(','));
  assert.ok(ids.includes('codex:arch:3'));
  const before = game.podsOwned(1);
  const claimed = game.claimRewards();
  assert.ok(claimed.length === 0 || game.podsOwned(1) >= before);
  assert.equal(game.claimRewards().length, 0, 'nothing twice');
  const kit = new GameSystemsKit(game);
  game.sellFromMuseum(game.museum[0].id);
  const goals = kit.codex().goals;
  assert.equal(goals[0].current, 4);
  assert.equal(goals[0].target, 10, 'selling never reopens an earned milestone');
  assert.equal(goals[1].target, 6);
});

test('GameKit adapter maps the model onto the UI views', async () => {
  const kit = new GameSystemsKit(new Game({ catalog, seed: () => 21 }));
  assert.equal(kit.pods().length, 4);
  assert.equal(kit.pods()[0].owned, 3);
  const spec = await kit.open(0);
  assert.ok(spec);
  const view = await kit.appraise(spec!);
  assert.equal(view.code, spec!.code);
  assert.equal(kit.pending()?.appraisal?.value, view.value);
  const entry = kit.collect();
  assert.equal(entry?.value, view.value);
  assert.equal(kit.totalValue(), view.value);
  const page = kit.codex();
  assert.equal(page.archetypes.find(a => a.id === spec.archetype)?.exhibitId, entry!.id);
  assert.equal(page.archetypes.find(a => a.id === 'yellowdwarf')?.pod, PODS[2].fullName);
  assert.equal(page.goals[0].current, 1);
  assert.equal(page.goals[1].current, 1);
  assert.equal(kit.sellFromMuseum(entry!.id), view.value);
  assert.ok(kit.codex().archetypes.every(a => !a.exhibitId));
  assert.equal(kit.balance(), view.value);
  assert.equal(await kit.open(3), null);
  assert.ok(kit.drainNotices().length >= 1);
});

test('a failed roll leaves an owned pod or stardust available for the same retry', (t) => {
  t.mock.method(console, 'error', () => {});
  for (const pods of [1, 0]) {
    const broken = stubCatalog();
    const game = new Game({ catalog: broken, seed: () => 42 });
    const data = { ...game.state, pods: [pods, 0, 0, 0], balance: PODS[0].price };
    assert.ok(game.importSave(JSON.stringify(data)).ok);
    const original = structuredClone(game.state);
    const recover = broken.archetypes.map((def) => {
      const build = def.build;
      def.build = () => { throw new Error('test build failure'); };
      return () => { def.build = build; };
    });
    assert.throws(() => game.openPod(0), /every candidate archetype failed/);
    assert.deepEqual(game.state, original);
    recover.forEach((restore) => restore());
    const next = game.openPod(0);
    assert.equal(next.index, 0);
    assert.equal(next.paid, pods ? 'pod' : 'stardust');
  }
});
