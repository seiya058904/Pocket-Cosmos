/**
 * The game's AudioKit (src/stage/kits.ts) backed by the synthesized AudioEngine. Swap it in for
 * `SilentAudio` in main.ts: `const audio = createAudioKit();`. Every call is safe before the
 * first gesture (silent no-ops; the requested mood starts on unlock).
 *
 * Mapping notes:
 * - `tick(index)`: index ≥ 0 is an appraisal row / dial step (rising pentatonic tick); index < 0
 *   is a value count tick (extra soft, rate limited).
 * - `mood('museum')` from another mood also plays the soft museum-entry glass; leaving the museum
 *   for the observatory plays the exit pair.
 * - Extras beyond AudioKit (optional for the flow): `hurry()` when the player taps to speed a
 *   sequence up (fades the running timed sounds), `setTimeScale(2)` for 简洁演出, `orbFocus()`
 *   when the museum brings an orb to the front, `milestone()`, `notify()`.
 */
import type { AudioKit } from '../stage/kits';
import { AudioEngine, type Mood } from './AudioEngine';

export interface SynthAudioKit extends AudioKit {
  readonly engine: AudioEngine;
  hurry(): void;
  setTimeScale(speed: number): void;
  orbFocus(): void;
  milestone(): void;
  notify(): void;
  setFlightSound(state: { speed: number; boost: number; altitude: number; atmospheric: number; presence?: number } | null): void;
}

export function createAudioKit(engine: AudioEngine = AudioEngine.shared()): SynthAudioKit {
  let current: Mood = engine.mood;
  return {
    engine,
    prepare: () => engine.prepare(),
    unlock: () => engine.unlock(),
    setMuted: (m) => engine.setMuted(m),
    muted: () => engine.isMuted(),
    setVolumes: (master, music, sfx) => engine.setVolumes(master, music, sfx),
    mood: (m) => {
      const prev = current;
      current = m;
      engine.setMood(m);
      if (m === prev) return;
      if (m === 'museum') engine.museumEnter();
      else if (prev === 'museum' && m === 'observatory') engine.museumExit();
    },
    ui: (kind) => engine.ui(kind),
    podCharge: (seconds, grade) => engine.podCharge(seconds, grade),
    podUnlock: () => engine.podUnlock(),
    podBloom: () => engine.podBloom(),
    dustSwirl: (seconds) => engine.dustSwirl(seconds),
    dustCondense: (seconds) => engine.dustCondense(seconds),
    ignite: (grade) => engine.ignite(grade),
    cool: (seconds) => engine.cool(seconds),
    stinger: (grade) => engine.stinger(grade),
    scan: (seconds) => engine.scan(seconds),
    tick: (index) => (index < 0 ? engine.countTick() : engine.tick(index)),
    seal: (grade) => engine.seal(grade),
    glassTrace: (seconds) => engine.glassTrace(seconds),
    glassGrow: (seconds) => engine.glassGrow(seconds),
    glassChime: () => engine.glassChime(),
    orbPlace: () => engine.orbPlace(),
    dissolve: (seconds) => engine.dissolve(seconds),
    coin: (index) => engine.coin(index),
    payoutEnd: () => engine.payoutEnd(),
    whoosh: (intensity, seconds) => engine.whoosh(intensity, seconds),
    unlockFanfare: () => engine.unlockFanfare(),
    hurry: () => engine.hurry(),
    setTimeScale: (speed) => engine.setTimeScale(speed),
    orbFocus: () => engine.orbFocus(),
    milestone: () => engine.milestone(),
    notify: () => engine.ui('notification'),
    setFlightSound: (state) => engine.setFlightSound(state),
  };
}
