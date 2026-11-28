import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appraisalRows, appraise, formatKm, valueExplanation } from '../src/cosmos/appraisal';
import { PROVENANCE } from '../src/cosmos/economy';
import { emptyFeatures } from '../src/cosmos/features';
import type { PodTier } from '../src/cosmos/pods';
import { rollBody } from '../src/cosmos/roll';
import type { Grade } from '../src/cosmos/spec';
import { stubCatalog, stubFeatures } from './helpers';

const catalog = stubCatalog();

test('appraisal is deterministic and reproducible from its own snapshot', () => {
  for (let i = 0; i < 200; i++) {
    const { spec, tier } = rollBody({ catalog, masterSeed: 99, index: i, tier: (i % 4) as PodTier, pity: [0, 0, 0, 0] });
    const traits = catalog.traitsOf(spec.family);
    const a = appraise(spec, stubFeatures(spec), traits, { tier });
    assert.deepEqual(a, appraise(spec, stubFeatures(spec), traits, { tier }));
    assert.deepEqual(a, appraise(spec, a.features, traits, { tier }), 'stored features reproduce the appraisal');
    assert.ok(Number.isInteger(a.value) && a.value > 0);
    assert.ok(a.minerals.resources.length <= 2);
    for (const s of [a.ecology.score, a.minerals.score, a.energy.score]) assert.ok(s >= 0 && s <= 100);
    assert.ok(a.civilization.k >= 0 && a.civilization.k <= 2);
    assert.equal(a.breakdown.provenance.mul, PROVENANCE[tier]);
    assert.ok(appraisalRows(a).length >= 6);
    assert.ok(valueExplanation(a).startsWith(a.breakdown.gradeName));
  }
});

test('value grows with grade and bad features are tolerated', () => {
  const base = rollBody({ catalog, masterSeed: 5, index: 0, tier: 0, pity: [0, 0, 0, 0] }).spec;
  const values = [0, 1, 2, 3, 4].map((g) => appraise({ ...base, grade: g as Grade, traits: [] }, emptyFeatures()).value);
  for (let g = 1; g < 5; g++) assert.ok(values[g] > values[g - 1], `${values}`);
  const odd = appraise(base, { radiusKm: NaN, vegetation: -3, habitability: 9 });
  assert.ok(Number.isFinite(odd.value) && odd.ecology.score <= 100);
});

test('formatting', () => {
  assert.equal(formatKm(3400), '3,400 km');
  assert.match(formatKm(1.5e8), /AU$/);
});
