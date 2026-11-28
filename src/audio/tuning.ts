/**
 * One key for the whole game: D. Harmony lives in D lydian (the raised fourth, G#, gives the
 * observatory its floating brightness); chimes, ticks and grains use D major pentatonic, so
 * anything struck over any chord of the music stays consonant.
 */

/** MIDI number of D4. */
export const D4 = 62;

/** Semitones above D. */
export const PENTA: readonly number[] = [0, 2, 4, 7, 9];
export const LYDIAN: readonly number[] = [0, 2, 4, 6, 7, 9, 11];

export function mtof(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function degree(scale: readonly number[], n: number, base: number): number {
  const len = scale.length;
  const i = Math.round(n);
  const o = Math.floor(i / len);
  return base + 12 * o + scale[i - o * len];
}

/** MIDI note of the n-th D major pentatonic degree above `base` (a D); n may be negative. */
export const pent = (n: number, base = D4): number => degree(PENTA, n, base);
/** MIDI note of the n-th D lydian degree above `base`. */
export const lyd = (n: number, base = D4): number => degree(LYDIAN, n, base);
/** Frequency of the n-th pentatonic degree above D4. */
export const pentHz = (n: number): number => mtof(pent(n));

export type ChordName = 'I' | 'II' | 'iii' | 'V' | 'vi' | 'sus';

export interface Chord {
  /** Bass pitch class, semitones above D. */
  bass: number;
  /** Upper-structure pitch classes, semitones above D. */
  tones: readonly number[];
}

export const CHORDS: Record<ChordName, Chord> = {
  I: { bass: 0, tones: [0, 4, 7, 11, 2] }, // Dmaj9
  II: { bass: 0, tones: [2, 6, 9, 4] }, // E/D, the lydian colour chord
  iii: { bass: 4, tones: [4, 7, 11, 2] }, // F#m7
  V: { bass: 7, tones: [7, 11, 2, 9] }, // A add9
  vi: { bass: 9, tones: [9, 0, 4, 11] }, // Bm add9
  sus: { bass: 0, tones: [2, 7, 9] }, // Esus4/D: suspended, waiting for the verdict
};

/** Weighted random walk between chords (never a cadence formula, never the same loop twice). */
const WALK: Record<ChordName, readonly (readonly [ChordName, number])[]> = {
  I: [['II', 3], ['vi', 2.5], ['V', 2], ['iii', 1.5]],
  II: [['I', 5], ['iii', 2], ['vi', 2]],
  iii: [['vi', 3], ['V', 2.5], ['I', 2]],
  V: [['I', 4], ['vi', 2.5], ['II', 1.5]],
  vi: [['iii', 2], ['V', 2.5], ['II', 2], ['I', 2.5]],
  sus: [['I', 1]],
};

export function nextChord(from: ChordName, rnd: () => number): ChordName {
  const opts = WALK[from];
  let total = 0;
  for (const [, w] of opts) total += w;
  let x = rnd() * total;
  for (const [c, w] of opts) {
    x -= w;
    if (x <= 0) return c;
  }
  return opts[opts.length - 1][0];
}

/**
 * Place pitch classes near `center` (MIDI) inside [lo, hi], at least a whole step apart, so pads
 * glide between chords with small steps instead of jumping.
 */
export function voiceChord(tones: readonly number[], center: number, lo: number, hi: number): number[] {
  let out: number[] = [];
  for (const pc of tones) {
    let m = D4 + pc;
    while (m < center - 6) m += 12;
    while (m > center + 6) m -= 12;
    while (m < lo) m += 12;
    while (m > hi) m -= 12;
    out.push(m);
  }
  for (let pass = 0; pass < 3; pass++) {
    out = [...new Set(out)].sort((a, b) => a - b);
    for (let i = 1; i < out.length; i++) {
      if (out[i] - out[i - 1] >= 2) continue;
      if (out[i] + 12 <= hi) out[i] += 12;
      else if (out[i - 1] - 12 >= lo) out[i - 1] -= 12;
      else out.splice(i, 1);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Pitch classes of a chord (semitones above D), bass included. */
export function chordPcs(name: ChordName): number[] {
  const c = CHORDS[name];
  return [...new Set([c.bass, ...c.tones])];
}

/** Pitch class of MIDI note `m`, in semitones above D. */
export const pcOf = (m: number): number => (((Math.round(m) - D4) % 12) + 12) % 12;

/** MIDI notes in [lo, hi] whose pitch class is in `pcs`. */
export function tonesIn(pcs: readonly number[], lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let m = Math.ceil(lo); m <= hi; m++) if (pcs.includes(pcOf(m))) out.push(m);
  return out;
}

/**
 * Nudge `m` off a semitone clash with the sounding chord (pitch classes above D) onto the nearest
 * scale or chord tone that fits: an A struck over the lydian E/D becomes a B, a D over F#m7 an E.
 */
export function fitPitch(m: number, chord: readonly number[] | null): number {
  if (!chord) return m;
  const ok = (x: number) => {
    const pc = pcOf(x);
    if (chord.includes(pc)) return true;
    for (const c of chord) {
      const d = (pc - c + 12) % 12;
      if (d === 1 || d === 11) return false;
    }
    return true;
  };
  if (ok(m)) return m;
  for (const d of [2, -2, 1, -1, 3, -3]) {
    const x = m + d;
    if (ok(x) && (PENTA.includes(pcOf(x)) || chord.includes(pcOf(x)))) return x;
  }
  return m;
}
