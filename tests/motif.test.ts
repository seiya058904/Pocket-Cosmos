import assert from 'node:assert/strict';
import test from 'node:test';
import { compose } from '../src/audio/motif';
import { chordPcs, CHORDS, tonesIn, type ChordName } from '../src/audio/tuning';
import { loadAllFamilies } from '../src/cosmos/archetypes';

test('specimen tunes repeat on return and fit the chord walk including replies', async () => {
  const voices = new Set<string>();
  for (const family of await loadAllFamilies()) for (const { id: archetype } of family.archetypes) {
    for (const seed of [0, 7, 0xffffffff]) {
      const tune = compose({ archetype, seed });
      voices.add(tune.voice);
      assert.deepEqual(compose({ archetype, seed }), tune);
      assert.notDeepEqual(compose({ archetype, seed: seed + 1 }), tune);
      for (const name of Object.keys(CHORDS) as ChordName[]) {
        const pool = tonesIn(chordPcs(name), tune.lo, tune.lo + 24);
        let prev = -1;
        for (const note of tune.notes) {
          assert.ok(note.time > prev && note.time < 5.5);
          prev = note.time;
          assert.ok(Math.abs(note.pan) <= .5);
          assert.ok(pool[note.degree] && pool[5 - note.degree]);
        }
      }
    }
  }
  assert.equal(voices.size, 8);
});
