/**
 * Every sound effect, as a patch over the instruments in synth.ts. Each patch opens one group
 * (`e.begin(kind, cap)`: beyond `cap` live instances of a kind the oldest fades out), builds its
 * voices from silence and lets them end on their own. Durations arrive already scaled by the
 * engine (setTimeScale / hurry). Struck notes go through `hz()`, which nudges them off a clash
 * with whatever chord the music is playing at that moment; stingers and ceremony chords are
 * written in D, the key of the birth drone they sit on.
 */
import type { AudioEngine, Grade, UiSound } from './AudioEngine';
import { birthPlan } from '../fx/timeline';
import {
  arch,
  asr,
  bell,
  BOWL,
  BRASS,
  CELESTA,
  choir,
  clamp,
  curve,
  ease,
  glass,
  GLASS_BELL,
  GRAIN,
  grains,
  noiseLayer,
  pad,
  rise,
  thump,
  type Dest,
  type PartialDef,
} from './synth';
import { fitPitch, mtof, PENTA, pent, tonesIn } from './tuning';

const PURE: readonly PartialDef[] = [[1, 1, 1]];
const TAP: readonly PartialDef[] = [[1, 1, 1], [2.76, 0.12, 0.3]];
const COIN: readonly PartialDef[] = [[1, 1, 1], [2.76, 0.16, 0.35], [5.4, 0.04, 0.15]];
const MUTED: readonly PartialDef[] = [[1, 1, 1], [2, 0.22, 0.45], [3, 0.06, 0.25]];

/** Frequency of MIDI note `m`, nudged off a clash with the music sounding at `t`. */
function hz(e: AudioEngine, m: number, t: number): number {
  return mtof(fitPitch(m, e.harmony(t)));
}

/** Pentatonic chord tones of the music at `t` in [lo, hi] (D major when nothing plays). */
function harmonyTones(e: AudioEngine, t: number, lo: number, hi: number): number[] {
  const h = e.harmony(t) ?? [0, 4, 7];
  const sweet = h.filter((pc) => PENTA.includes(pc));
  return tonesIn(sweet.length >= 2 ? sweet : h, lo, hi);
}

const fx = (e: AudioEngine): Dest => e.bus('sfx');
const pick = <T>(e: AudioEngine, xs: readonly T[]): T => xs[Math.floor(e.rng() * xs.length) % xs.length];

// ------------------------------------------------------------------ UI

export function ui(e: AudioEngine, kind: UiSound): void {
  const t = e.now();
  const d = e.bus('ui');
  const r = e.rng;
  switch (kind) {
    case 'hover':
      if (!e.allow('ui.hover', 0.08)) return;
      e.begin('ui.hover', 2);
      bell(e, t, hz(e, pent(12), t), { partials: PURE, level: 0.022, tau: 0.02, attack: 0.004, send: 0.05, dest: d });
      return;
    case 'tap':
      if (!e.allow('ui.tap', 0.035)) return;
      e.begin('ui.tap', 4);
      bell(e, t, hz(e, pent(r() < 0.5 ? 9 : 10), t), { partials: TAP, level: 0.055, tau: 0.04, attack: 0.0015, send: 0.06, dest: d });
      bell(e, t, hz(e, pent(5), t), { partials: PURE, level: 0.03, tau: 0.03, attack: 0.002, send: 0, dest: d });
      return;
    case 'toggle':
      e.begin('ui.toggle', 3);
      bell(e, t, hz(e, pent(9), t), { partials: TAP, level: 0.045, tau: 0.035, attack: 0.0015, send: 0.08, pan: -0.1, dest: d });
      bell(e, t + 0.05, hz(e, pent(11), t), { partials: TAP, level: 0.05, tau: 0.05, attack: 0.0015, send: 0.1, pan: 0.1, dest: d });
      return;
    case 'back':
      e.begin('ui.back', 3);
      bell(e, t, hz(e, pent(8), t), { partials: TAP, level: 0.05, tau: 0.06, attack: 0.002, send: 0.1, dest: d });
      bell(e, t + 0.065, hz(e, pent(6), t), { partials: TAP, level: 0.045, tau: 0.09, attack: 0.002, send: 0.12, dest: d });
      return;
    case 'confirm':
      e.begin('ui.confirm', 3);
      [5, 8, 10].forEach((n, i) =>
        bell(e, t + i * 0.065, hz(e, pent(n), t), { partials: CELESTA, level: [0.036, 0.036, 0.024][i], tau: 0.22 + i * 0.08, attack: 0.002, send: 0.22, pan: (i - 1) * 0.15, dest: d }),
      );
      return;
    case 'error':
      e.begin('ui.error', 2);
      bell(e, t, mtof(pent(2)), { partials: MUTED, level: 0.07, tau: 0.08, attack: 0.004, send: 0.08, dest: d });
      bell(e, t + 0.1, mtof(pent(0)), { partials: MUTED, level: 0.07, tau: 0.12, attack: 0.004, send: 0.1, dest: d });
      return;
    case 'notification':
      e.begin('ui.note', 2);
      bell(e, t, hz(e, pent(9), t), { partials: GLASS_BELL, level: 0.036, tau: 0.8, send: 0.4, pan: -0.15, dest: d });
      bell(e, t + 0.11, hz(e, pent(12), t), { partials: GLASS_BELL, level: 0.03, tau: 1.0, send: 0.45, pan: 0.15, dest: d });
      return;
  }
}

// ------------------------------------------------------------------ pod

/** Anticipation riser; rarer grades tremble faster, shimmer, rumble; 孤品 drops into silence. */
export function podCharge(e: AudioEngine, dur: number, g: Grade, speed = 1): void {
  e.lastGrade = g;
  const t = e.now();
  const d = fx(e);
  e.begin('riser', 2);
  const unique = g === 4;
  const peak = unique ? dur * 0.8 : dur;
  const rel = unique ? dur * 0.11 : Math.min(0.45, dur * 0.55);
  const len = peak + rel;
  noiseLayer(e, t, len, {
    color: 'pink', type: 'bandpass', freq: 260, q: 1.1,
    sweep: [[peak / len, 1600 + 450 * g], [1, 1200]],
    shape: rise(2.2, peak / len, 7), level: 0.05 + 0.012 * g, send: 0.35, dest: d,
  });
  // An open fifth bowed on glass, rising an octave.
  for (const [m, level, pan] of [[50, 0.06, -0.25], [57, 0.045, 0.25]] as const) {
    glass(e, t, mtof(m), {
      attack: peak * 0.92, hold: peak * 0.08, release: rel, glide: 12, glideTime: peak,
      beat: 1.5 + g * 1.4, harm: 0.08 + 0.04 * g, bow: 0.25 + 0.05 * g,
      level: level * (1 + 0.15 * g), pan, send: 0.4, dest: d,
    });
  }
  // The grade hint: high glints, denser and higher for rarer finds.
  if (g >= 1) {
    const s = peak * 0.35;
    grains(e, t + s, peak - s, {
      pool: 4 + g, glint: 0.2, len: [0.04, 0.1], level: 0.022 + 0.008 * g, send: 0.55, dest: d,
      rate: (u) => (4 + 6 * g) * (0.3 + 0.7 * u),
      freq: (u, rr) => mtof(pent(10 + Math.floor(rr() * (2 + g)) + Math.floor(u * 2))),
      amp: (u) => ease(u * 1.5),
      panAt: (u, rr) => (rr() * 2 - 1) * (0.3 + 0.5 * u),
    });
  }
  // 绝品 / 孤品: the pod trembles.
  if (g >= 3) {
    noiseLayer(e, t, len, { color: 'brown', type: 'lowpass', freq: 140, q: 0.9, shape: rise(1.6, peak / len, 6), level: 0.16, send: 0.1, dest: d });
    pad(e, t, mtof(38), { attack: peak * 0.9, hold: peak * 0.1, release: rel, cutoff: 200, waves: ['sine', 'triangle'], level: 0.12, send: 0.1, dest: d });
  }
  // Recover at the latch even in a quick show, before the petals unfold.
  if (unique) {
    const plan = birthPlan(g, speed);
    const dark = plan.darkness!;
    const onset = Math.max(0, dur - (plan.charge.end - dark.start));
    const attack = 0.25 / speed;
    e.duck(t + onset, 0.02, attack, plan.open.start - dark.start - attack, 0.6 / speed, true);
  }
}

/** The latch: a soft mechanical tick and a crystalline ping. */
export function podUnlock(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('unlock', 2);
  thump(e, t, { f0: 210, f1: 130, drop: 0.035, tau: 0.045, noise: 0.6, noiseCut: 2400, level: 0.12, send: 0.1, dest: d });
  bell(e, t + 0.002, mtof(pent(15)), { partials: GRAIN, level: 0.05, tau: 0.045, attack: 0.001, send: 0.2, pan: -0.15, dest: d });
  bell(e, t + 0.038, hz(e, pent(13), t), { partials: GLASS_BELL, level: 0.07, tau: 0.45, attack: 0.0015, send: 0.5, pan: 0.15, dest: d });
}

/** Petals opening: an airy stereo whoosh and a rising arpeggio, richer per grade. */
export function podBloom(e: AudioEngine, g: Grade, speed = 1): void {
  const t = e.now();
  const d = fx(e);
  const r = e.rng;
  e.begin('bloom', 2);
  // Flow cues the bloom just after the latch. The petals spread until
  // the dust breaks free, over the same arc at every playback speed.
  const plan = birthPlan(g, speed);
  const start = plan.open.start + 0.05 / speed;
  const dur = plan.open.end - start;
  const burst = plan.burst.start - start;
  const peak = burst / dur;
  for (const side of [-1, 1]) {
    const n = noiseLayer(e, t, dur, {
      color: 'pink', type: 'bandpass', freq: 450, q: 0.8,
      sweep: [[peak, 2650 + 260 * g], [1, 1100]],
      shape: rise(1.3, peak, 3.2), level: 0.045, send: 0.45, dest: d,
    });
    n.v.panner.pan.setValueAtTime(side * 0.1, t);
    n.v.panner.pan.linearRampToValueAtTime(side * 0.74, t + burst);
    n.v.panner.pan.linearRampToValueAtTime(side * 0.46, t + dur);
  }
  const steps = [5, 7, 8, 10, 11, 13, 14, 15].slice(0, 4 + g);
  steps.forEach((n, i) => {
    const progress = i / (steps.length - 1);
    const at = t + burst * (0.14 + 0.82 * Math.pow(progress, 0.86) + r() * 0.018);
    bell(e, at, mtof(pent(n)), {
      partials: GLASS_BELL, level: 0.055 * (1 - i * 0.06), tau: (0.7 + 0.1 * g) / Math.sqrt(speed), attack: 0.003,
      send: 0.55, pan: (i % 2 ? 1 : -1) * (0.2 + 0.05 * i), dest: d,
    });
  });
  if (g >= 2) glass(e, t + burst * 0.4, mtof(pent(10)), {
    attack: burst * 0.6, hold: dur * 0.21, release: 1.6 / Math.sqrt(speed),
    beat: 1.2, harm: 0.12, level: 0.03 + 0.01 * g, send: 0.7, dest: d,
  });
}

// ------------------------------------------------------------------ stardust

/** Sparkling grains and a wind band circling the listener. */
export function dustSwirl(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  const g = e.lastGrade;
  e.begin('swirl', 2);
  const turns = Math.max(1, dur / 1.7);
  grains(e, t, dur, {
    pool: 10, glint: 0.2, len: [0.035, 0.11], level: 0.095 + 0.01 * g, send: 0.5, dest: d,
    rate: (u) => (12 + 5 * g) * ease(Math.min(1, u / 0.18)) * (1 - 0.35 * u) + 2,
    freq: (_u, rr) => mtof(pent(10 + Math.floor(rr() * 6) + (g >= 3 ? 1 : 0))),
    amp: (u) => ease(Math.min(1, u / 0.15)) * (1 - 0.5 * u * u),
    panAt: (u, rr) => Math.sin(2 * Math.PI * turns * u) * 0.75 + (rr() - 0.5) * 0.3,
  });
  const n = noiseLayer(e, t, dur, {
    color: 'pink', type: 'bandpass', freq: 700, q: 1.2, sweep: [[0.45, 2100], [1, 1100]],
    shape: asr(0.25, 0.35, 0.4, 3), level: 0.13, send: 0.45, dest: d,
  });
  curve(n.v.panner.pan, t, dur, 0.6, (u) => Math.cos(2 * Math.PI * turns * u));
  // The disc itself: a faint open fifth on glass, slowly beating.
  for (const [m, pan] of [[74, -0.3], [81, 0.3]] as const) {
    glass(e, t, mtof(m), { attack: dur * 0.4, hold: dur * 0.2, release: dur * 0.4, beat: 0.6, harm: 0.05, level: 0.03, pan, send: 0.7, dest: d });
  }
}

/**
 * The inward rush: noise from both sides converging, a bowed tone and accelerating grains,
 * peaking at 0.8 of the duration (where the flow ignites the protobody; ignite() is the thump).
 */
export function dustCondense(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  e.begin('condense', 2);
  const peak = 0.8;
  for (const side of [-1, 1]) {
    const n = noiseLayer(e, t, dur, {
      color: 'pink', type: 'bandpass', freq: 500, q: 0.7, sweep: [[peak, 4800], [1, 700]],
      shape: rise(2.6, peak, 9), level: 0.075, send: 0.3, dest: d,
    });
    n.v.panner.pan.setValueAtTime(side * 0.75, t);
    n.v.panner.pan.linearRampToValueAtTime(0, t + dur * peak);
  }
  glass(e, t, mtof(50), {
    attack: dur * peak * 0.95, hold: dur * peak * 0.05, release: 0.12, glide: 12, glideTime: dur * peak,
    beat: 3, harm: 0.15, bow: 0.35, level: 0.06, send: 0.3, dest: d,
  });
  grains(e, t, dur * peak, {
    pool: 8, glint: 0.15, len: [0.025, 0.07], level: 0.04, send: 0.4, dest: d,
    rate: (u) => 6 + 44 * u * u,
    freq: (u, rr) => mtof(pent(9 + Math.floor(u * 6) + Math.floor(rr() * 2))),
    amp: (u) => 0.4 + 0.6 * u,
    panAt: (u, rr) => (rr() * 2 - 1) * 0.9 * (1 - u),
  });
}

// ------------------------------------------------------------------ birth

/** The protobody forms: a deep thump, a molten swell, and a flash of light per grade. */
export function ignite(e: AudioEngine, g: Grade): void {
  const t = e.now();
  const d = fx(e);
  const r = e.rng;
  e.begin('ignite', 2);
  // A whisper for common finds, a real impact only for 绝品 / 孤品 (always under the stinger).
  const k = [0.41, 0.43, 0.44, 0.47, 0.53][g];
  thump(e, t, { f0: 96, f1: 38, drop: 0.32, tau: 0.42 + 0.12 * g, noise: 0.35, noiseCut: 240, level: k * (0.32 + 0.09 * g), send: 0.25, dest: d });
  for (const [m, level] of [[38, 0.1], [45, 0.07], [50, 0.06]] as const) {
    pad(e, t, mtof(m), {
      attack: 0.06, hold: 0.25 + 0.1 * g, release: 2.2 + 0.5 * g, cutoff: 1400, path: [[0.4, 500], [1.6, 260]],
      waves: ['sawtooth', 'triangle'], spread: 8, level: k * level * (1 + 0.2 * g), send: 0.35, dest: d,
    });
  }
  const glints = [[86], [86, 93], [86, 93, 98], [81, 86, 93, 98], [74, 81, 88, 95, 102]][g];
  glints.forEach((m, i) =>
    bell(e, t + 0.02 + i * 0.035, mtof(m), {
      partials: GLASS_BELL, level: (0.04 + 0.01 * g) * (1 - i * 0.08), tau: 0.9 + 0.15 * g, attack: 0.002,
      send: 0.6, pan: (r() - 0.5) * 0.8, dest: d,
    }),
  );
  if (g >= 3) {
    e.duck(t, 0.5, 0.1, 1.2, 2);
    grains(e, t + 0.05, 1.4 + 0.4 * (g - 3), {
      pool: 8, glint: 0.25, len: [0.05, 0.14], level: 0.035, send: 0.65, dest: d,
      rate: (u) => 34 * Math.pow(1 - u, 1.4) + 3,
      freq: (_u, rr) => mtof(g === 4 ? pick(e, [86, 88, 90, 92, 93, 95, 98]) : pent(10 + Math.floor(rr() * 6))),
      amp: (u) => 1 - u,
      panAt: (u, rr) => (rr() * 2 - 1) * (0.4 + 0.5 * u),
    });
  }
  if (g === 4) thump(e, t + 0.03, { f0: 55, f1: 27, drop: 0.6, tau: 1.4, noise: 0.2, noiseCut: 140, level: 0.22, send: 0.3, dest: d });
}

/** Crackle and hiss thinning out, settling into a calm low fifth. */
export function cool(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  e.begin('cool', 2);
  grains(e, t, dur * 0.85, {
    pool: 6, len: [0.003, 0.011], attack: 0.0012, level: 0.05, send: 0.25, dest: d,
    rate: (u) => 2 + 34 * Math.pow(1 - u, 1.6),
    freq: (_u, rr) => 2200 + rr() * 5200,
    amp: (u) => Math.pow(1 - u, 1.1),
    panAt: (_u, rr) => (rr() * 2 - 1) * 0.8,
  });
  noiseLayer(e, t, dur, { color: 'white', type: 'highpass', freq: 5200, q: 0.5, sweep: [[1, 2400]], shape: rise(0.6, 0.06, 2.8), level: 0.035, send: 0.25, dest: d });
  for (const [m, level, pan] of [[50, 0.05, -0.2], [57, 0.035, 0.2]] as const) {
    pad(e, t + dur * 0.25, mtof(m), { attack: dur * 0.35, hold: dur * 0.15, release: dur * 0.5, cutoff: 600, waves: ['triangle', 'sine'], spread: 5, level, pan, send: 0.5, dest: d });
  }
}

/**
 * The payoff. 凡品 a single chime; 良品 a rising fifth; 珍品 a chord with a string swell; 绝品 a
 * formant choir, shimmer and a low boom; 孤品 a held beat of silence, then stacked fifths from D
 * (the whole lydian collection) with octave glass shimmer and a long tail.
 */
export function stinger(e: AudioEngine, g: Grade): void {
  const t0 = e.now();
  const d = fx(e);
  e.begin('stinger', 2);
  if (g === 0) {
    bell(e, t0, mtof(81), { partials: GLASS_BELL, level: 0.2, tau: 1.6, send: 0.55, dest: d });
    bell(e, t0, mtof(69), { partials: PURE, level: 0.05, tau: 1.1, send: 0.5, dest: d });
    return;
  }
  if (g === 1) {
    bell(e, t0, mtof(74), { partials: GLASS_BELL, level: 0.17, tau: 1.6, send: 0.55, pan: -0.15, dest: d });
    bell(e, t0 + 0.16, mtof(81), { partials: GLASS_BELL, level: 0.19, tau: 2.0, send: 0.6, pan: 0.15, dest: d });
    bell(e, t0 + 0.16, mtof(69), { partials: PURE, level: 0.05, tau: 1.4, send: 0.5, dest: d });
    return;
  }
  if (g === 2) {
    [74, 78, 81, 86].forEach((m, i) =>
      bell(e, t0 + i * 0.07, mtof(m), { partials: GLASS_BELL, level: [0.19, 0.14, 0.15, 0.1][i], tau: 2 + 0.2 * i, send: 0.6, pan: (i - 1.5) * 0.25, dest: d }),
    );
    for (const [m, pan] of [[62, -0.35], [69, 0.35], [76, -0.1], [78, 0.15]] as const) {
      pad(e, t0 + 0.05, mtof(m), {
        attack: 0.7, hold: 0.9, release: 2.6, cutoff: 1500, path: [[0.7, 2400], [2.2, 1100]],
        waves: ['sawtooth', 'sawtooth'], spread: 10, vibrato: 9, level: 0.065, pan, send: 0.6, dest: d,
      });
    }
    return;
  }
  if (g === 3) {
    e.duck(t0, 0.5, 0.4, 2.5, 3);
    thump(e, t0, { f0: 70, f1: 34, drop: 0.7, tau: 1.1, noise: 0.3, noiseCut: 180, level: 0.42, send: 0.35, dest: d });
    for (const [m, vowel, pan] of [[62, 'o', -0.3], [69, 'a', 0.3], [78, 'a', 0]] as const) {
      choir(e, t0 + 0.05, mtof(m), { attack: 0.8, hold: 1.4, release: 3.2, vowel, vibrato: 10, level: 0.083, pan, send: 0.7, dest: d });
    }
    for (const [m, pan] of [[50, -0.2], [57, 0.2]] as const) {
      pad(e, t0, mtof(m), { attack: 0.5, hold: 1.6, release: 3, cutoff: 700, waves: ['sawtooth', 'triangle'], spread: 8, level: 0.07, pan, send: 0.5, dest: d });
    }
    [74, 81, 88].forEach((m, i) => bell(e, t0 + 0.04 + i * 0.09, mtof(m), { partials: GLASS_BELL, level: 0.13 - i * 0.024, tau: 2.4, send: 0.65, pan: (i - 1) * 0.35, dest: d }));
    grains(e, t0 + 0.3, 2.8, {
      pool: 8, glint: 0.25, len: [0.06, 0.16], level: 0.035, send: 0.7, dest: d,
      rate: (u) => 18 * Math.pow(1 - u, 0.8) + 2,
      freq: (_u, rr) => mtof(pent(10 + Math.floor(rr() * 6))),
      amp: (u) => ease(Math.min(1, u * 5)) * (1 - u),
      panAt: (_u, rr) => (rr() * 2 - 1) * 0.85,
    });
    return;
  }
  // 孤品: a held breath (bed and reverb fall silent), then the prismatic chord.
  const gap = 0.5;
  e.duck(t0, 0.03, 0.12, gap - 0.1, 0.15, true);
  const t = t0 + gap;
  e.duck(t, 0.35, 0.3, 5, 5);
  thump(e, t, { f0: 60, f1: 29, drop: 0.9, tau: 1.6, noise: 0.25, noiseCut: 150, level: 0.42, send: 0.4, dest: d });
  // Stacked fifths: D2 A2 | E3 B3 (choir) | F#4 C#5 (strings) | G#5 + D6 A6 glass shimmer.
  for (const [m, pan] of [[38, -0.1], [45, 0.1]] as const) {
    pad(e, t, mtof(m), { attack: 0.3, hold: 2.2, release: 5, cutoff: 600, path: [[1.2, 1600], [4, 500]], waves: ['sawtooth', 'triangle'], spread: 8, level: 0.1, pan, send: 0.55, dest: d });
  }
  for (const [m, vowel, pan] of [[52, 'o', -0.35], [59, 'a', 0.35]] as const) {
    choir(e, t + 0.05, mtof(m), { attack: 0.6, hold: 2.2, release: 4.5, vowel, vibrato: 9, level: 0.1, pan, send: 0.75, dest: d });
  }
  for (const [m, pan] of [[66, -0.25], [73, 0.25]] as const) {
    pad(e, t + 0.1, mtof(m), { attack: 0.6, hold: 2, release: 4.5, cutoff: 1800, path: [[1.5, 2800], [4, 1200]], waves: ['sawtooth', 'sawtooth'], spread: 12, vibrato: 8, level: 0.06, pan, send: 0.7, dest: d });
  }
  for (const [m, pan, beat] of [[80, 0, 0.7], [86, -0.5, 1.3], [93, 0.5, 1.9]] as const) {
    glass(e, t + 0.25, mtof(m), { attack: 0.5, hold: 2.2, release: 5.5, beat, harm: 0.08, level: 0.04, pan, send: 0.85, dest: d });
  }
  [74, 81, 88, 95, 90, 98].forEach((m, i) =>
    bell(e, t + 0.03 + i * 0.065, mtof(m), { partials: GLASS_BELL, level: 0.13 * (1 - i * 0.1), tau: 2.6, send: 0.75, pan: Math.sin(i * 2.1) * 0.6, dest: d }),
  );
  grains(e, t + 0.4, 4.2, {
    pool: 10, glint: 0.3, len: [0.06, 0.18], level: 0.04, send: 0.8, dest: d,
    rate: (u) => 22 * Math.pow(1 - u, 0.9) + 2,
    freq: (_u, rr) => mtof([86, 88, 90, 92, 93, 95, 98, 100][Math.floor(rr() * 8)]),
    amp: (u) => ease(Math.min(1, u * 6)) * (1 - u),
    panAt: (u, rr) => (rr() * 2 - 1) * (0.5 + 0.45 * u),
  });
}

// ------------------------------------------------------------------ appraisal

/** The scan ring: a bowed glass tone gliding up a fifth and a narrow noise band crossing. */
export function scan(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  e.begin('scan', 2);
  glass(e, t, mtof(69), { attack: dur * 0.35, hold: dur * 0.3, release: dur * 0.35 + 0.4, glide: 7, glideTime: dur, beat: 0.9, harm: 0.14, bow: 0.2, level: 0.07, send: 0.5, dest: d });
  const n = noiseLayer(e, t, dur, { color: 'pink', type: 'bandpass', freq: 800, q: 5, sweep: [[1, 3600]], shape: arch(1.3), level: 0.06, send: 0.4, dest: d });
  n.v.panner.pan.setValueAtTime(-0.6, t);
  n.v.panner.pan.linearRampToValueAtTime(0.6, t + dur);
}

/** An attribute appears: successive indices climb the pentatonic scale. */
export function tick(e: AudioEngine, index: number): void {
  if (!e.allow('tick', 0.03)) return;
  const t = e.now();
  e.begin('tick', 6);
  const i = Math.min(index, 9);
  bell(e, t, hz(e, pent(7 + i), t), { partials: GRAIN, level: 0.075 - i * 0.003, tau: 0.2, attack: 0.002, send: 0.35, pan: clamp(-0.3 + i * 0.07, -0.5, 0.5), dest: fx(e) });
}

/** One value-count tick: a tiny, very soft grain. */
export function countTick(e: AudioEngine): void {
  if (!e.allow('countTick', 0.04)) return;
  const t = e.now();
  e.begin('countTick', 3);
  bell(e, t, hz(e, pent(12 + Math.floor(e.rng() * 3)), t), { partials: PURE, level: 0.022, tau: 0.028, attack: 0.0015, send: 0.12, pan: (e.rng() - 0.5) * 0.5, dest: fx(e) });
}

/** A whole count-up: soft grains slowing down (ease-out) while their pitch climbs. */
export function count(e: AudioEngine, dur: number): void {
  const t = e.now();
  const h = e.harmony(t);
  e.begin('count', 2);
  grains(e, t, dur, {
    pool: 4, len: [0.015, 0.04], attack: 0.0015, level: 0.035, send: 0.15, dest: fx(e),
    rate: (u) => 4 + 26 * Math.pow(1 - u, 2),
    freq: (u, rr) => mtof(fitPitch(pent(9 + Math.floor(u * 5) + (rr() < 0.3 ? 1 : 0)), h)),
    amp: (u) => 1 - 0.5 * u,
    panAt: (_u, rr) => (rr() - 0.5) * 0.6,
  });
}

/** The grade seal lands: a felt thump and a bell, richer per grade; resolves the music. */
export function seal(e: AudioEngine, g: Grade): void {
  const t = e.now();
  const d = fx(e);
  e.begin('seal', 2);
  thump(e, t, { f0: 150, f1: 62, drop: 0.08, tau: 0.16 + 0.03 * g, noise: 0.55, noiseCut: 650, level: 0.26 + 0.04 * g, send: 0.2, dest: d });
  bell(e, t + 0.01, mtof(74), { partials: BOWL, level: 0.12 + 0.02 * g, tau: 1.4 + 0.3 * g, send: 0.5, dest: d });
  if (g >= 1) bell(e, t + 0.03, mtof(81), { partials: GLASS_BELL, level: 0.07, tau: 1.6, send: 0.55, pan: 0.2, dest: d });
  if (g >= 2) bell(e, t + 0.06, mtof(90), { partials: GLASS_BELL, level: 0.05, tau: 1.8, send: 0.6, pan: -0.2, dest: d });
  if (g >= 3) {
    bell(e, t + 0.02, mtof(62), { partials: BOWL, level: 0.08, tau: 2.6, send: 0.5, dest: d });
    grains(e, t + 0.08, 1.6, {
      pool: 6, glint: 0.25, len: [0.05, 0.12], level: 0.025, send: 0.65, dest: d,
      rate: (u) => 16 * (1 - u) + 2,
      freq: (_u, rr) => mtof(pent(11 + Math.floor(rr() * 5))),
      amp: (u) => 1 - u,
      panAt: (_u, rr) => (rr() * 2 - 1) * 0.8,
    });
  }
  if (g === 4) {
    thump(e, t + 0.02, { f0: 58, f1: 30, drop: 0.5, tau: 1.0, level: 0.2, send: 0.3, dest: d });
    bell(e, t + 0.09, mtof(88), { partials: GLASS_BELL, level: 0.05, tau: 2.2, send: 0.7, pan: 0.35, dest: d });
    bell(e, t + 0.12, mtof(95), { partials: GLASS_BELL, level: 0.035, tau: 2.2, send: 0.7, pan: -0.35, dest: d });
  }
  e.resolve();
}

// ------------------------------------------------------------------ sealing into glass

/** A ring of light drawn round the orb: a singing rim rising a fourth, circling in stereo. */
export function glassTrace(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  e.begin('trace', 2);
  const attack = Math.min(0.12, dur * 0.23);
  const v = glass(e, t, mtof(81), { attack, hold: dur - attack, release: 0.9, glide: 5, glideTime: dur, beat: 1.6, harm: 0.15, bow: 0.35, level: 0.09, send: 0.6, dest: d });
  // The bowed rim and its sparks follow the same circuit, leaving a
  // centred tail as the two edges grow out towards the poles.
  const rim = (u: number) => Math.sin(2 * Math.PI * ease(u));
  curve(v.panner.pan, t, dur, 0.52, rim, 96);
  grains(e, t, dur, {
    pool: 3, len: [0.04, 0.1], level: 0.02, send: 0.6, dest: d,
    rate: () => 12,
    freq: (u, rr) => mtof(pent(13 + Math.floor(rr() * 3) + Math.floor(u * 2))),
    amp: (u) => ease(u * 4) * ease((1 - u) * 5),
    panAt: (u, rr) => rim(u) * 0.58 + (rr() - 0.5) * 0.16,
  });
}

/** Glass growing over the body: a bowed fifth swelling and crystalline grains spreading out. */
export function glassGrow(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  e.begin('grow', 2);
  glass(e, t, mtof(74), { attack: dur * 0.35, hold: dur * 0.4, release: 1.2, bow: 0.4, beat: 0.8, harm: 0.1, level: 0.08, pan: -0.15, send: 0.6, dest: d });
  glass(e, t + dur * 0.11, mtof(81), { attack: dur * 0.5, hold: dur * 0.25, release: 1.3, bow: 0.3, beat: 1.1, harm: 0.08, level: 0.06, pan: 0.15, send: 0.6, dest: d });
  grains(e, t, dur, {
    pool: 6, glint: 0.25, len: [0.03, 0.09], level: 0.05, send: 0.5, dest: d,
    rate: (u) => 8 + 30 * u,
    freq: (_u, rr) => mtof(pent(12 + Math.floor(rr() * 5))),
    amp: (u) => (0.3 + 0.7 * u) * ease((1 - u) * 6),
    panAt: (u, rr) => (rr() * 2 - 1) * (0.14 + 0.67 * Math.sin(Math.PI * u)),
  });
}

/** The orb seals: a clear glass bell over a soft singing-bowl body. */
export function glassChime(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('chime', 3);
  bell(e, t, hz(e, 86, t), { partials: GLASS_BELL, level: 0.18, tau: 1.72, send: 0.65, dest: d });
  bell(e, t + 0.02, hz(e, 81, t), { partials: GLASS_BELL, level: 0.11, tau: 1.56, send: 0.68, pan: -0.26, dest: d });
  bell(e, t + 0.05, hz(e, 90, t), { partials: GLASS_BELL, level: 0.055, tau: 1.06, send: 0.67, pan: 0.32, dest: d });
  bell(e, t, hz(e, 62, t), { partials: BOWL, level: 0.064, tau: 2.1, send: 0.5, dest: d });
}

/** The orb settles on its stand: a soft wooden touch and a brass resonance. */
export function orbPlace(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('place', 3);
  thump(e, t, { f0: 320, f1: 210, drop: 0.03, tau: 0.045, noise: 0.6, noiseCut: 1200, level: 0.12, send: 0.2, dest: d });
  bell(e, t + 0.004, hz(e, 57, t), { partials: BRASS, level: 0.05, tau: 0.9, attack: 0.004, send: 0.5, dest: d });
  bell(e, t + 0.01, hz(e, 86, t), { partials: GLASS_BELL, level: 0.035, tau: 0.9, send: 0.6, pan: 0.2, dest: d });
}

// ------------------------------------------------------------------ selling

/** The body lets go: grains falling down the scale, an airy band, a sinking glass tone. */
export function dissolve(e: AudioEngine, dur: number): void {
  const t = e.now();
  const d = fx(e);
  const h = e.harmony(t);
  e.begin('dissolve', 2);
  grains(e, t, dur, {
    pool: 8, glint: 0.15, len: [0.04, 0.12], level: 0.06, send: 0.55, dest: d,
    rate: (u) => (u < 0.15 ? 34 * (u / 0.15) : 34 * Math.pow(1 - u, 0.8)) + 4,
    freq: (u, rr) => mtof(fitPitch(pent(16 - Math.floor(u * 9) + Math.floor(rr() * 3)), h)),
    amp: (u) => 1 - 0.6 * u,
    panAt: (u, rr) => (rr() * 2 - 1) * (0.3 + 0.6 * u),
  });
  noiseLayer(e, t, dur, { color: 'pink', type: 'bandpass', freq: 4500, q: 0.9, sweep: [[1, 900]], shape: rise(1.2, 0.2, 3), level: 0.05, send: 0.5, dest: d });
  glass(e, t, hz(e, 78, t), { attack: 0.6, hold: dur * 0.5, release: 1.5, glide: -4, glideTime: dur * 0.9, beat: 0.9, harm: 0.08, bow: 0.15, level: 0.05, send: 0.6, dest: d });
}

/** A stardust payout tick: a tiny glass grain whose pitch walks slowly upward. */
export function coin(e: AudioEngine, index: number): void {
  if (!e.allow('coin', 0.02)) return;
  const t = e.now();
  const r = e.rng;
  e.begin('coin', 8);
  const step = 7 + (Math.floor(index / 3) % 7) + (r() < 0.25 ? 1 : 0);
  const f = hz(e, pent(step), t) * Math.pow(2, (r() - 0.5) * 0.01);
  bell(e, t, f, { partials: COIN, level: 0.05 * (0.8 + 0.4 * r()), tau: 0.09 + r() * 0.05, attack: 0.0018, send: 0.3, pan: (r() - 0.5) * 0.7, dest: fx(e) });
}

/** The balance has landed: a soft arpeggio of the music's own chord and a warm swell. */
export function payoutEnd(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('payout', 2);
  const up = harmonyTones(e, t, 74, 88).slice(0, 4);
  up.forEach((m, i) => bell(e, t + i * 0.06, mtof(m), { partials: GLASS_BELL, level: 0.09 - i * 0.012, tau: 1.6, send: 0.55, pan: (i - 1.5) * 0.2, dest: d }));
  const low = harmonyTones(e, t, 62, 72).slice(0, 2);
  low.forEach((m, i) => pad(e, t, mtof(m), { attack: 0.25, hold: 0.3, release: 1.8, cutoff: 1400, waves: ['triangle', 'sawtooth'], spread: 6, level: 0.05, pan: i ? 0.2 : -0.2, send: 0.5, dest: d }));
}

// ------------------------------------------------------------------ camera and museum

/** A camera move: a soft filtered-air swell drifting across. */
export function whoosh(e: AudioEngine, intensity: number, dur: number): void {
  const t = e.now();
  const d = fx(e);
  e.begin('whoosh', 3);
  const n = noiseLayer(e, t, dur, {
    color: 'pink', type: 'bandpass', freq: 250, q: 0.8, sweep: [[0.5, 900 + 1600 * intensity], [1, 350]],
    shape: arch(1.6), level: 0.06 + 0.14 * intensity, send: 0.35, dest: d,
  });
  n.v.panner.pan.setValueAtTime(-0.35, t);
  n.v.panner.pan.linearRampToValueAtTime(0.35, t + dur);
  noiseLayer(e, t, dur, { color: 'brown', type: 'lowpass', freq: 300, shape: arch(2), level: 0.08 * intensity, send: 0.2, dest: d });
}

export function museumEnter(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('museum', 2);
  const tones = harmonyTones(e, t + 0.5, 74, 90);
  [tones[0], tones[Math.min(2, tones.length - 1)], tones[tones.length - 1]].forEach((m, i) =>
    glass(e, t + i * 0.25, mtof(m), { attack: 0.5, hold: 0.6, release: 3.5, beat: 0.8 + 0.3 * i, harm: 0.08, bow: 0.1, level: 0.023, pan: (i - 1) * 0.4, send: 0.85, dest: d }),
  );
}

export function museumExit(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('museum', 2);
  glass(e, t, hz(e, 81, t), { attack: 0.3, hold: 0.3, release: 2.2, beat: 1, harm: 0.08, level: 0.045, pan: 0.2, send: 0.8, dest: d });
  glass(e, t + 0.3, hz(e, 74, t), { attack: 0.3, hold: 0.3, release: 2.6, beat: 0.8, harm: 0.08, level: 0.045, pan: -0.2, send: 0.8, dest: d });
}

/** An orb comes to the front: one soft glass tone in the music's chord. */
export function orbFocus(e: AudioEngine): void {
  if (!e.allow('focus', 0.12)) return;
  const t = e.now();
  e.begin('focus', 3);
  const m = pick(e, harmonyTones(e, t, 81, 93));
  glass(e, t, mtof(m), { attack: 0.06, hold: 0.15, release: 1.8, beat: 1.2, harm: 0.1, level: 0.05, pan: (e.rng() - 0.5) * 0.4, send: 0.7, dest: fx(e) });
}

// ------------------------------------------------------------------ progress

/** A new pod tier: a restrained celesta arpeggio in D over a warm Dmaj9 swell. */
export function unlockFanfare(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('fanfare', 2);
  e.duck(t, 0.45, 0.3, 2.2, 3);
  [74, 78, 81, 86, 88].forEach((m, i) => bell(e, t + i * 0.11, mtof(m), { partials: CELESTA, level: 0.11 - i * 0.01, tau: 1.4, send: 0.55, pan: (i - 2) * 0.2, dest: d }));
  bell(e, t + 0.6, mtof(93), { partials: GLASS_BELL, level: 0.06, tau: 2.4, send: 0.7, dest: d });
  for (const [m, pan] of [[62, -0.3], [69, 0.3], [76, -0.1], [78, 0.1]] as const) {
    pad(e, t + 0.05, mtof(m), { attack: 0.4, hold: 0.8, release: 2.4, cutoff: 1600, waves: ['sawtooth', 'triangle'], spread: 8, level: 0.05, pan, send: 0.6, dest: d });
  }
  pad(e, t, mtof(50), { attack: 0.5, hold: 0.8, release: 2.4, cutoff: 400, waves: ['sine'], level: 0.06, send: 0.3, dest: d });
}

/** A milestone reward: a glass pair and a short shimmer. */
export function milestone(e: AudioEngine): void {
  const t = e.now();
  const d = fx(e);
  e.begin('milestone', 2);
  bell(e, t, hz(e, 83, t), { partials: GLASS_BELL, level: 0.1, tau: 1.8, send: 0.6, pan: -0.15, dest: d });
  bell(e, t + 0.12, hz(e, 90, t), { partials: GLASS_BELL, level: 0.07, tau: 2, send: 0.65, pan: 0.15, dest: d });
  grains(e, t + 0.1, 1.2, {
    pool: 5, glint: 0.2, len: [0.04, 0.1], level: 0.03, send: 0.6, dest: d,
    rate: (u) => 14 * (1 - u) + 2,
    freq: (_u, rr) => mtof(pent(11 + Math.floor(rr() * 5))),
    amp: (u) => 1 - u,
    panAt: (_u, rr) => (rr() * 2 - 1) * 0.7,
  });
}
