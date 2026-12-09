# Pocket Cosmos — Audio

Every sound in the game is synthesized with the WebAudio API at run time: no audio files, no
dependencies. The direction is soft, crystalline, warm and spacious: glass harmonica, celesta,
singing bowls, bowed glass, gently detuned analog pads, filtered-noise wind and a deep but soft
sub. There are no square waves, chiptune, arcade coins or hard transients.

| File | Role |
|---|---|
| `src/audio/AudioEngine.ts` | Context, unlock, settings, mix graph, reverb, voice groups, public API |
| `src/audio/synth.ts` | `Voice` (owns and frees its nodes) and the instruments: `bell`, `glass`, `pad`, `choir`, `noiseLayer`, `thump`, `grains` |
| `src/audio/music.ts` | Generative moods (`MoodLayer`, `MOODS`) |
| `src/audio/sfx.ts` | Every sound effect |
| `src/audio/tuning.ts` | Key, scales, chords, chord walk, voicing, `fitPitch` |
| `src/audio/impulse.ts` | Seeded noise buffers, space impulse response, soft-limit curve |
| `src/audio/audioKit.ts` | `createAudioKit()`: the game's `AudioKit` (src/stage/kits.ts) backed by the engine |
| `src/audio/qa.ts` | Offline rendering and measurement, sequences that mirror `Flow.ts` |
| `audio-lab.html`, `src/audio/lab.ts` | Dev harness: every sound/grade/mood, the mix, the QA table |

## Wiring

```ts
import { createAudioKit } from './audio/audioKit';
const audio = createAudioKit(); // replaces `new SilentAudio()` in main.ts
```

`prepare()` runs under the loader. It generates the reverb impulse and noise loops and attempts
to create a dormant 48 kHz `AudioContext`. The first user gesture builds the mix graph, resumes
the context and starts the requested mood. If the browser requires a gesture to construct the
context, the gesture also creates it. Sound calls before activation stay silent. Errors are
caught and logged as `[audio]` warnings in development builds.

`AudioKit` mapping notes:

- `tick(index)`: `index ≥ 0` is a label row or dial step, a pentatonic tick that rises with the
  index. `index < 0` is a value count tick: extra soft and rate limited.
- `mood('museum')` from another mood also plays `museumEnter` (soft rising glass). Going from
  `museum` to `observatory` plays `museumExit`.
- Optional extras on the returned object (not in `AudioKit`): `hurry()`, `setTimeScale(speed)`,
  `orbFocus()`, `milestone()`, `notify()`, `setFlightSound(state)`, `engine`.

## Engine API

`AudioEngine.shared()` is the game's singleton. `new AudioEngine({ context, seed, persist, listen })`
renders into any context, for example an `OfflineAudioContext` for tests; call `pump()` as it
advances. In real time, `pump()` runs every 100 ms with 1.5 s of music lookahead.

| Area | Calls |
|---|---|
| Lifecycle | `prepare()`, `unlock()`, `unlocked`, `dispose()`, `stats()` |
| Settings | `setMuted(b)`, `isMuted()`, `setVolume('master'\|'music'\|'sfx', v)`, `getVolume(k)`, `setVolumes(m, mu, s)`, `getSettings()`, persisted in `localStorage['pocketcosmos.audio']`. Volumes map through v², so the slider feels even. |
| Music | `setMood('observatory'\|'birth'\|'appraisal'\|'museum'\|'explore'\|'silence', fadeSeconds?)`, `resolve()`, `mood` |
| Timing | `setTimeScale(speed)` divides every duration (2 for 简洁演出). `hurry(speed = 3.2)` fades the running timed sounds and speeds up later cues. |
| UI | `ui('tap'\|'hover'\|'toggle'\|'back'\|'confirm'\|'error'\|'notification')` |
| Pod | `podCharge(seconds, grade)`, `podUnlock()`, `podBloom()` (uses the grade of the last charge) |
| Stardust | `dustSwirl(seconds)`, `dustCondense(seconds)` (the rush peaks at 0.8 of `seconds`, where the flow ignites) |
| Birth | `ignite(grade)`, `cool(seconds)`, `stinger(grade)` |
| Appraisal | `scan(seconds)`, `tick(index)`, `countTick()`, `count(seconds)`, `seal(grade)` (also resolves the music) |
| Glass | `glassTrace(seconds)`, `glassGrow(seconds)`, `glassChime()`, `orbPlace()` |
| Sell | `dissolve(seconds)`, `coin(index)` (up to ~40/s), `payoutEnd()` |
| Camera / museum | `whoosh(intensity 0..1, seconds)`, `museumEnter()`, `museumExit()`, `orbFocus()` |
| Flight | `setFlightSound({ speed, boost, altitude, atmospheric } \| null)` — continuous twin-harmonic ion-drive hum + atmospheric pink-noise slipstream routed through `sfx`, rate-limited (~45 ms) and cleanly faded/disposed on `null`. |
| Progress | `unlockFanfare()`, `milestone()` |

Grades are 0 凡品 … 4 孤品 and are clamped and rounded. Durations are clamped to sane ranges.
Non-finite numbers fall back to defaults.

### Example: the birth sequence, synced to the animation

This mirrors `Flow.birth` and the reference pacing in `src/fx/timeline.ts`. Times are seconds
from the start of the sequence.

```ts
const plan = birthPlan(g);
const len = (s: Segment) => s.end - s.start;
const ignite = plan.reveal.start;                      // ≈ 0.8 of the condense phase
const formLen = Math.max(len(plan.reveal), g >= 4 ? 5.4 : g >= 3 ? 4.8 : 4.2);
audio.mood('birth');                                   // low D drone bed
audio.podCharge(len(plan.charge), g);                  // t = 0: riser; 孤品 drops into silence
tl.at(plan.open.start, () => audio.podUnlock());       // latch tick + crystalline ping
tl.at(plan.open.start + 0.05, () => audio.podBloom()); // petals: stereo air + rising arpeggio
tl.at(plan.burst.start, () => audio.dustSwirl(plan.condense.start - plan.burst.start));
tl.at(plan.condense.start, () => audio.dustCondense(len(plan.condense)));
tl.at(ignite, () => audio.ignite(g));                  // the thump the rush falls into
tl.at(ignite + 0.2, () => audio.cool(formLen));        // crackle and hiss settling
tl.at(ignite + formLen - 0.4, () => audio.stinger(g)); // payoff, just before the title
// appraisal: mood('appraisal'), scan(2.6) at +0.6, tick(i) per row, seal(g) at +3.5
```

The thump is placed in `ignite` rather than at the end of `dustCondense`. The flow can hold
at the ignition gate while the body finishes building, and the impact must land on the visual
ignition, not on a fixed clock.

## Musical design

- **Key**: D throughout. Harmony lives in **D lydian**: the raised fourth, G#, gives the
  observatory its floating brightness. Chimes, ticks, grains and coins use **D major
  pentatonic** (D E F# A B).
- **Chords** (`tuning.ts`): I = Dmaj9, II = E/D (the lydian colour chord), iii = F#m7,
  V = A add9, vi = Bm add9, sus = Esus4/D. A weighted random walk (seeded) moves between
  them and never follows a cadence formula. `voiceChord` keeps voices near a slowly drifting
  centre and at least a whole step apart, so pads glide between chords.
- **Harmony-aware effects**: the music publishes the chord sounding at any moment
  (`engine.harmony(t)`). Struck notes go through `fitPitch`, which nudges a note off a
  semitone clash with the chord (an A over E/D becomes a B; a D over F#m7 or A becomes an E).
  Chord-shaped effects (`payoutEnd`, `museumEnter`, `orbFocus`) play the music's own
  pentatonic chord tones. Stingers and ceremony chords are written in D, the key of the birth
  drone they sit on, and `unlockFanfare` ducks the bed while it plays.
- **Moods**:
  - `observatory`: voice-led pad chords, 10–16 s each. Each voice is two detuned saws and a
    triangle through a slowly moving low-pass, with analog drift and a soft bass voice. Sparse
    celesta fragments (2–5 chord tones, rubato, mostly stepwise) arrive every 7–16 s. Sine sub
    swells come every 16–30 s, and pink-noise space wind drifts across the stereo field.
  - `museum`: darker, softer pads (14–22 s, starting on vi), glass-harmonica notes with long
    tails every 3.5–8 s (sometimes a pair), rarer sub swells and lighter wind. More reverb.
  - `appraisal`: a suspended, brighter Esus4/D pad with a faint high E glass halo, re-voiced
    every 8 s. `resolve()` (called by `seal`), the next mood change, or 9 s without a seal
    blooms it into Dmaj9. After that it walks gently.
  - `explore`: an open D-lydian pad starting on `II` (11–17 s chords), sparse celesta fragments
    (6–13 s), and gentle sub swells (18–32 s), leaving headroom for the ion-drive and slipstream
    flight rig.
  - `birth`: a low D–A–D drone (triangle and saw through a breathing ~300–540 Hz low-pass)
    with an occasional faint glass halo high above. The sequence sounds layer on top.
  - `silence`: every layer fades out.
  - Crossfades (default, s): observatory 4, birth 2.4, appraisal 2.6, museum 4, explore 2.2, silence 2.5.
- **Grade escalation of the payoff (`stinger`)**: 0 is one glass chime (A5). 1 is a rising
  fifth (D5 → A5). 2 is a D major chord in bells and a vibrato string swell. 3 is a
  formant-filtered choir (D4 "o", A4 "a", F#5 "a") with pad, bells, shimmer grains and a low
  boom, ducking the bed. 4 is a 0.5 s beat in which the bed and every reverb tail drop
  silent, then the prismatic chord: stacked fifths from D (D2 A2 · E3 B3 choir · F#4 C#5
  strings · G#5 D6 A6 beating glass, which together are the whole lydian collection), a bell
  cascade, octave shimmer and a long tail. `podCharge` escalates the same way (faster tremble,
  denser and higher glints, a rumble for 绝品/孤品). For 孤品 it ends in silence exactly as the
  screen goes dark.

## Mix and routing

```
voice → panner ─┬─ dry ─→ bus dry ─┐
                └─ send ─→ bus wet ─→ reverb (HP 140 Hz → convolver → duck → ×0.62) ─┐
bus dry ────────────────────────────────────────────────────────────────────────────┴→ HP 22 Hz
  → compressor (−14 dB, 3:1, knee 12) → trim (cancels make-up) → soft limiter (ceiling 0.97) → master
```

- **Buses**: `music` and `ambience` share a bed stage that can **duck** (stingers, fanfare, the
  孤品 silence) and fades out when the tab is hidden (the context suspends after 1.8 s hidden
  and resumes and fades back in when visible). `sfx` and `ui` go straight to the master.
  Music and ambience follow the music volume; sfx and ui follow the sfx volume.
- **Reverb**: one shared convolver with a generated, seeded 5.2 s impulse response. Three
  noise bands decay at their own rates (lows 4.8 s, mids 3.7 s, highs 1.25 s with a slow
  twinkle). The onset is smooth instead of a first reflection, and there is a faint
  sympathetic halo tuned to D pentatonic so tails shimmer in key. Each voice sets its own send.
- **Stereo**: every voice has a panner. Noise layers are stereo (decorrelated). Swirl, trace,
  condense and whoosh move in space.

## Voice management

- A **group** is one sound instance (one `begin(kind, cap)`), and its **voices** each own
  their nodes. Beyond `cap` live groups of a kind, the oldest fades out over 40 ms and is
  stolen.
- Envelopes start from 0 and never jump. Plucks ramp linearly in, decay exponentially to
  −60 dB, then ramp linearly to exactly 0 over 20 ms. Shaped envelopes use value curves that
  start and end at 0. Stealing and mood retirement use ramps, and sources stop only after the
  gain reaches 0.
- Nodes are disconnected as soon as a voice is over (`pump`, every 100 ms). Mood layers
  disconnect after their crossfade, and notes they had scheduled ahead are cancelled before
  they start.
- Caps (live groups per kind): ui.tap 4, ui.hover 2, ui.toggle 3, ui.back 3, ui.confirm 3,
  ui.error 2, ui.note 2; riser, unlock, bloom, swirl, condense, ignite, cool, stinger, scan,
  count, seal, trace, grow, dissolve, payout, museum, fanfare, milestone 2; chime 3, place 3,
  focus 3, whoosh 3, countTick 3; tick 6; coin 8. Music, per mood: chord or sus 3, bell 3,
  glass 4, sub 2, wind 3, drone 3, halo 2.
- Rate limits (minimum gap): hover 80 ms, tap 35 ms, tick 30 ms, countTick 40 ms, coin 20 ms,
  orbFocus 120 ms.

## QA (offline, measured)

Open `audio-lab.html` on the dev server and press **Run all cases** / **Long session**, or
automate it through `window.audioLab.runAll()` / `runSession()`. Each case renders through a
fresh engine (default settings: master 0.8, music 0.7, sfx 0.9; seed 7; 48 kHz stereo) into an
`OfflineAudioContext`. Timed calls are made at `suspend()` points, exactly as the game calls
them.

The columns:

- **peak**: sample peak (dBFS).
- **LUFS-M**: loudest 400 ms window, K-weighted per BS.1770. This is the column the mix is
  balanced on.
- **rms**: RMS over the non-silent span.
- **body**: seconds within 30 dB of the peak.
- **act**: seconds above −80 dBFS, reverb tail included.
- **clk**: clicks, meaning sample-to-sample jumps more than 10× the RMS of the jumps within
  ±4 ms and above −54 dBFS. **jump×** is the largest such ratio. Smooth tones stay under
  ~1.5× and noise under ~5×.
- **nodes↑ / voices↑**: peak live nodes and voices.

Every case reports 0 NaN/Infinity, 0 samples over 0.99 and DC below −87 dBFS.
`selftest.hardcut` is a bare cosine oscillator switched on and off with no envelope, and it
**must** show clicks; it shows 4, at 33.8×, which proves the detector works.

| case | peak dBFS | LUFS-M | rms dB | body s | act s | clk | jump× | nodes↑ | voices↑ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ui.hover | −43.5 | −57.5 | −63.3 | 0.10 | 0.57 | 0 | 0.0 | 5 | 1 |
| ui.tap | −31.7 | −47.4 | −55.3 | 0.17 | 1.27 | 0 | 2.2 | 11 | 2 |
| ui.toggle | −33.8 | −45.4 | −55.1 | 0.67 | 1.65 | 0 | 2.0 | 14 | 2 |
| ui.back | −33.6 | −44.1 | −54.0 | 0.89 | 2.18 | 0 | 1.9 | 14 | 2 |
| ui.confirm | −32.6 | −40.2 | −49.6 | 2.02 | 2.29 | 0 | 2.8 | 33 | 3 |
| ui.error | −31.5 | −39.8 | −49.5 | 1.03 | 2.27 | 0 | 0.0 | 18 | 2 |
| ui.notification | −31.7 | −37.4 | −46.4 | 2.30 | 2.29 | 0 | 2.7 | 24 | 2 |
| pod.charge.g0 | −23.7 | −31.9 | −43.1 | 2.43 | 4.73 | 0 | 3.6 | 30 | 3 |
| pod.charge.g1 | −21.1 | −29.8 | −40.6 | 2.49 | 4.77 | 0 | 3.7 | 58 | 4 |
| pod.charge.g2 | −19.1 | −28.4 | −38.9 | 2.71 | 4.76 | 0 | 3.8 | 63 | 4 |
| pod.charge.g3 | −15.6 | −24.9 | −34.0 | 3.20 | 4.75 | 0 | 4.0 | 81 | 6 |
| pod.charge.g4 | −15.1 | −25.3 | −36.3 | 1.39 | 4.77 | 0 | 3.8 | 86 | 6 |
| pod.unlock | −21.5 | −32.7 | −44.5 | 1.31 | 2.79 | 0 | 2.8 | 27 | 3 |
| pod.bloom.g0 | −24.8 | −32.5 | −42.9 | 3.21 | 4.76 | 0 | 3.8 | 60 | 6 |
| pod.bloom.g1 | −23.7 | −31.4 | −41.5 | 3.44 | 4.76 | 0 | 3.6 | 72 | 7 |
| pod.bloom.g2 | −22.7 | −29.8 | −39.4 | 3.77 | 4.76 | 0 | 3.6 | 93 | 9 |
| pod.bloom.g3 | −21.3 | −29.3 | −38.7 | 4.09 | 4.76 | 0 | 3.6 | 105 | 10 |
| pod.bloom.g4 | −21.0 | −28.9 | −38.2 | 4.49 | 4.76 | 0 | 3.7 | 117 | 11 |
| dust.swirl | −23.0 | −30.9 | −41.5 | 4.07 | 6.13 | 0 | 4.0 | 77 | 4 |
| dust.condense | −25.2 | −32.9 | −44.0 | 3.25 | 5.73 | 0 | 4.1 | 67 | 4 |
| birth.ignite.g0 | −21.2 | −29.7 | −39.5 | 2.19 | 4.84 | 0 | 3.2 | 41 | 5 |
| birth.ignite.g1 | −17.4 | −26.3 | −36.9 | 2.67 | 6.35 | 0 | 2.8 | 53 | 6 |
| birth.ignite.g2 | −15.1 | −24.0 | −34.5 | 3.18 | 6.79 | 0 | 3.3 | 65 | 7 |
| birth.ignite.g3 | −14.6 | −22.1 | −31.8 | 3.65 | 6.79 | 0 | 4.0 | 120 | 9 |
| birth.ignite.g4 | −11.0 | −20.6 | −28.2 | 4.81 | 6.79 | 0 | 3.6 | 140 | 11 |
| birth.cool | −29.3 | −34.4 | −43.1 | 5.93 | 7.39 | 0 | 4.3 | 41 | 4 |
| birth.stinger.g0 | −20.6 | −24.9 | −37.9 | 6.12 | 10.79 | 0 | 2.7 | 17 | 2 |
| birth.stinger.g1 | −17.3 | −22.6 | −34.1 | 7.09 | 10.79 | 0 | 3.0 | 29 | 3 |
| birth.stinger.g2 | −13.2 | −20.9 | −31.0 | 7.94 | 10.79 | 0 | 3.6 | 84 | 8 |
| birth.stinger.g3 | −11.9 | −19.4 | −28.2 | 7.35 | 10.79 | 0 | 3.6 | 146 | 10 |
| birth.stinger.g4 | −11.1 | −19.2 | −26.4 | 8.55 | 10.29 | 0 | 3.9 | 222 | 17 |
| appraisal.scan | −23.6 | −30.1 | −40.4 | 3.47 | 5.68 | 0 | 3.0 | 18 | 2 |
| appraisal.ticks | −27.7 | −36.2 | −42.7 | 3.85 | 4.79 | 0 | 2.8 | 35 | 5 |
| appraisal.countTicks | −40.2 | −45.9 | −54.6 | 1.86 | 2.68 | 0 | 2.2 | 35 | 7 |
| appraisal.count | −37.4 | −51.0 | −60.2 | 1.16 | 2.16 | 0 | 0.0 | 15 | 1 |
| appraisal.seal.g0 | −15.3 | −25.9 | −37.2 | 3.70 | 6.79 | 0 | 3.1 | 21 | 2 |
| appraisal.seal.g1 | −14.2 | −23.9 | −34.7 | 4.73 | 6.79 | 0 | 3.3 | 33 | 3 |
| appraisal.seal.g2 | −13.3 | −22.5 | −33.1 | 5.47 | 6.79 | 0 | 3.3 | 45 | 4 |
| appraisal.seal.g3 | −12.6 | −21.3 | −31.4 | 6.36 | 6.79 | 0 | 3.3 | 91 | 6 |
| appraisal.seal.g4 | −11.8 | −20.3 | −29.4 | 6.80 | 6.79 | 0 | 3.5 | 120 | 9 |
| glass.trace | −18.4 | −25.7 | −35.6 | 2.91 | 4.79 | 0 | 2.9 | 24 | 2 |
| glass.grow | −19.7 | −25.5 | −36.0 | 3.06 | 4.99 | 0 | 3.5 | 57 | 3 |
| glass.chime | −16.0 | −22.4 | −32.2 | 7.80 | 7.79 | 0 | 3.1 | 49 | 4 |
| glass.place | −22.9 | −32.6 | −43.2 | 3.13 | 4.79 | 0 | 3.0 | 31 | 3 |
| sell.dissolve | −23.5 | −30.9 | −40.4 | 4.25 | 6.46 | 0 | 4.0 | 61 | 3 |
| sell.coins | −30.3 | −37.8 | −45.1 | 2.96 | 3.79 | 0 | 3.1 | 90 | 10 |
| sell.coins40hz | −23.6 | −30.6 | −38.8 | 2.94 | 3.79 | 0 | 3.5 | 135 | 15 |
| sell.payoutEnd | −19.0 | −27.0 | −35.4 | 4.80 | 4.79 | 0 | 3.4 | 62 | 6 |
| camera.whoosh.0.6 | −28.4 | −36.5 | −46.5 | 3.10 | 4.76 | 0 | 3.8 | 12 | 2 |
| camera.whoosh.1 | −25.1 | −33.1 | −43.9 | 2.82 | 4.77 | 0 | 4.1 | 12 | 2 |
| museum.enter | −26.4 | −31.2 | −41.5 | 4.30 | 5.76 | 0 | 2.7 | 36 | 3 |
| museum.exit | −31.3 | −36.3 | −44.1 | 3.63 | 4.76 | 0 | 2.3 | 18 | 2 |
| museum.orbFocus | −34.6 | −38.1 | −48.2 | 2.66 | 3.72 | 0 | 1.7 | 9 | 1 |
| progress.fanfare | −13.2 | −21.6 | −30.4 | 5.89 | 6.79 | 0 | 3.5 | 101 | 11 |
| progress.milestone | −21.6 | −27.1 | −37.0 | 5.80 | 5.79 | 0 | 2.9 | 52 | 3 |
| selftest.hardcut | −20.9 | −21.6 | −24.3 | 0.52 | 0.54 | 4 | 33.8 | 0 | 0 |
| mood.observatory | −26.3 | −34.2 | −39.2 | 18.96 | 19.53 | 0 | 4.1 | 179 | 20 |
| mood.museum | −26.4 | −34.8 | −39.9 | 18.64 | 19.35 | 0 | 3.1 | 121 | 15 |
| mood.appraisal | −25.2 | −34.5 | −40.2 | 19.42 | 19.68 | 0 | 4.3 | 157 | 18 |
| mood.birth | −29.6 | −37.2 | −41.0 | 19.37 | 19.70 | 0 | 0.0 | 64 | 8 |
| mood.crossfade | −26.5 | −34.3 | −41.4 | 24.42 | 26.81 | 0 | 3.9 | 146 | 18 |
| seq.birth.g0 | −16.4 | −25.3 | −34.7 | 20.32 | 20.51 | 0 | 4.5 | 238 | 23 |
| seq.birth.g1 | −14.3 | −22.6 | −32.6 | 21.66 | 21.86 | 0 | 4.5 | 255 | 26 |
| seq.birth.g2 | −12.7 | −20.9 | −30.8 | 22.71 | 22.98 | 0 | 4.2 | 269 | 30 |
| seq.birth.g3 | −11.6 | −19.4 | −29.1 | 25.72 | 26.05 | 0 | 4.4 | 365 | 36 |
| seq.birth.g4 | −10.9 | −19.1 | −27.7 | 26.52 | 28.15 | 0 | 4.3 | 566 | 51 |
| seq.seal | −15.5 | −22.0 | −31.7 | 12.82 | 13.57 | 0 | 3.9 | 256 | 26 |
| seq.sell | −18.8 | −27.1 | −35.5 | 10.28 | 11.41 | 0 | 4.3 | 271 | 26 |

**Long session** (`longSession()`, 72 s simulated): 600 `coin()` calls (300 at 40/s and 300 at
200/s), a mood switch every 4 s through all five moods, 199 random effects (stingers, seals,
charges, swirls, dissolves, ticks, UI…), then 12 s of silence. Live nodes sampled every 5 s:
418, 643, 852, 770, 624, 585, 741, 733, 519, 563, 774, 826, 280, 207. Peak 1014 live nodes / 86 voices / 35 groups / 3 layers; at the end 98 nodes / 8 voices. There is no upward drift, and only the last bells' tails
remain at the end. 0 NaN, 0 clipping, 0 clicks, peak −9.3 dBFS.

**Real context** (headless Chromium, trusted click): the context unlocks and runs. Observatory,
a 孤品 stinger and 20 coins then peak at 323 live nodes; 6 s after switching to the museum the
count is 237 (23 static nodes).

**Loudness ladder** (LUFS-M): hover −57; tap/toggle/back −47 to −44; confirm −40; music beds
−35 to −34 (birth drone −37); whoosh, coins, orbFocus −38 to −33; sequence effects (charge,
bloom, swirl, condense, scan, dissolve, glass) −33 to −25; ceremony (seal, chime, payout,
fanfare) −27 to −20; ignite −30 → −21 by grade, always below the stinger of the same grade;
stingers −25 → −19.

## Known limitations and integration notes

- `Flow.hurry()` speeds up the timeline, but `AudioKit` has no hurry. If the flow calls the
  kit's optional `hurry()`, timed sounds fade instead of running at their original length.
  With 简洁演出 the timeline runs at ×2 but durations are passed unscaled. Calling
  `setTimeScale(settings.quickShows ? 2 : 1)` fixes that.
- `orbFocus`, `milestone` and `notification` have no call sites in the flow yet. Natural hooks
  are `museumStep`, reward notices and toasts. `unlockFanfare` needs a caller when a new pod
  tier unlocks.
- The master glue compressor holds the very loudest moments, so stinger 3 → 4 escalates
  through richness, the silence beat and duration more than through loudness.
- Long glass tails (τ up to 2.6 s) keep a few voices alive for up to ~18 s after a stinger or
  chime (bounded by caps).
- Offline rendering speed suggests a modest real-time cost (observatory: 20 s rendered in
  ~2.6 s offline, including suspend overhead). Real-time CPU was not profiled on low-end
  mobile.
