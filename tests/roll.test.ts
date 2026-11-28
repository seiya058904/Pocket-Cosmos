import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Rng } from '../src/core/rng';
import { createCatalog } from '../src/cosmos/catalog';
import { PODS, POD_TIERS, drawGrade, effectiveOdds, effectiveRareRate, nextPity, type PodTier } from '../src/cosmos/pods';
import { archetypeWeights, rollBody } from '../src/cosmos/roll';
import { stubCatalog } from './helpers';

const catalog = stubCatalog();

test('catalog skips empty families', () => {
  assert.deepEqual(
    catalog.families.map((f) => f.family),
    ['terrestrial', 'star'],
  );
  assert.equal(catalog.archetypes.length, 4);
});

test('roll is deterministic per (master seed, index, tier, pity)', () => {
  const ctx = { catalog, masterSeed: 0xc0ffee, index: 41, tier: 1 as PodTier, pity: [0, 3, 0, 0] };
  const a = rollBody(ctx);
  assert.deepEqual(a, rollBody(ctx));
  assert.equal(a.spec.code, 'PC-0042');
  assert.notEqual(rollBody({ ...ctx, index: 42 }).spec.seed, a.spec.seed);
});

test('effective odds are distributions and the guarantee forces ≥珍品', () => {
  for (const t of POD_TIERS) {
    for (let luck = 0; luck < PODS[t].pity.guarantee + 2; luck++) {
      const d = effectiveOdds(t, luck);
      const sum = d.odds.reduce((x, y) => x + y, 0);
      assert.ok(Math.abs(sum - 1) < 1e-9, `tier ${t} luck ${luck} sums to ${sum}`);
      assert.ok(d.odds.every((p) => p >= 0));
      if (luck >= PODS[t].pity.guarantee - 1) assert.equal(d.odds[0] + d.odds[1], 0);
    }
    assert.ok(effectiveRareRate(t) >= 1 / PODS[t].pity.guarantee);
    assert.ok(effectiveRareRate(t) >= PODS[t].odds[2] + PODS[t].odds[3] + PODS[t].odds[4] - 1e-9);
  }
});

test('simulated grade frequencies match the effective rare rate (with pity)', () => {
  const rng = new Rng(7);
  for (const t of POD_TIERS) {
    let pity = [0, 0, 0, 0];
    let rare = 0;
    const n = 40000;
    for (let i = 0; i < n; i++) {
      const g = drawGrade(effectiveOdds(t, pity[t]).odds, rng.next());
      if (g >= 2) rare++;
      pity = nextPity(pity, t, g);
      assert.ok(pity[t] < PODS[t].pity.guarantee);
    }
    assert.ok(Math.abs(rare / n - effectiveRareRate(t)) < 0.012, `tier ${t}: ${rare / n} vs ${effectiveRareRate(t)}`);
  }
});

test('archetypes come only from loaded families, honouring pod biases', () => {
  assert.ok(!archetypeWeights(catalog, 0, 2).some((w) => w.def.id === 'yellowdwarf'), 'no stars from 近域');
  assert.ok(archetypeWeights(catalog, 2, 4).some((w) => w.def.id === 'yellowdwarf'));
  assert.ok(!archetypeWeights(catalog, 3, 4).some((w) => w.def.id === 'lava'), 'lava has no 孤品');
  // Nothing loaded fits the grade/pod: falls back instead of failing.
  const r = rollBody({ catalog: createCatalog([catalog.families[0]]), masterSeed: 1, index: 0, tier: 3, pity: [0, 0, 0, 2] });
  assert.ok(r.spec.archetype);
});

test('rolling with nothing loaded throws', () => {
  assert.throws(() => rollBody({ catalog: createCatalog([]), masterSeed: 1, index: 0, tier: 0, pity: [0, 0, 0, 0] }));
});
