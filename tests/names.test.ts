import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyName, catalogueCode, designation, nameCharacters, romanize } from '../src/cosmos/names';
import { POD_TIERS } from '../src/cosmos/pods';
import { rollBody } from '../src/cosmos/roll';
import { stubCatalog } from './helpers';

test('names are deterministic, 2–3 characters, and romanise', () => {
  assert.equal(bodyName('ocean', 'terrestrial', 1234), bodyName('ocean', 'terrestrial', 1234));
  const kinds = ['verdant', 'lava', 'pulsar', 'nebula', 'unknown-new'];
  for (let s = 0; s < 500; s++) {
    const n = bodyName(kinds[s % kinds.length], 'terrestrial', s);
    assert.ok([...n].length >= 2 && [...n].length <= 3, n);
    assert.equal(new Set(n).size, [...n].length, `no repeated character in ${n}`);
    assert.ok(romanize(n).length >= 2, `romanize ${n}`);
  }
  for (const ch of nameCharacters()) assert.ok(romanize(ch).length > 0, `pinyin for ${ch}`);
});

test('catalogue codes and designations', () => {
  assert.equal(catalogueCode(41), 'PC-0042');
  assert.equal(catalogueCode(12345), 'PC-12346');
  assert.equal(designation('PC-0042', 'Ocean World'), 'PC-0042 · OCEAN WORLD');
});

test('no duplicate names over 10k rolls in one save', () => {
  const catalog = stubCatalog();
  const taken = new Set<string>();
  let pity = [0, 0, 0, 0];
  for (let i = 0; i < 10000; i++) {
    const r = rollBody({ catalog, masterSeed: 0xabcdef, index: i, tier: POD_TIERS[i % 4], pity, isNameTaken: (n) => taken.has(n) });
    assert.ok(!taken.has(r.spec.name), `duplicate ${r.spec.name} at ${i}`);
    taken.add(r.spec.name);
    pity = r.pity;
  }
  assert.equal(taken.size, 10000);
});
