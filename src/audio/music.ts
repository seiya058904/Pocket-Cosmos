/**
 * Generative music. One MoodLayer per mood; the engine crossfades layers. A layer owns a small
 * fader bus (music + ambience, dry + wet) and a few tracks that schedule notes ahead of time (the
 * engine pumps them every 100 ms with 1.5 s of lookahead). Harmony is a seeded random walk over
 * D-lydian chords (tuning.ts); melodic fragments only use the sounding chord's tones, and the
 * engine's sound effects read the same harmony (`chordAt`) so nothing struck ever clashes.
 */
import type { AudioEngine, Mood } from './AudioEngine';
import { compose, type Instrument, type Motif, type Subject } from './motif';
import { asr, bell, BOWL, CELESTA, clamp, curve, glass, GLASS_BELL, noiseLayer, pad, type Dest, type PartialDef, type Voice } from './synth';
import { chordPcs, CHORDS, mtof, nextChord, tonesIn, voiceChord, type ChordName } from './tuning';

/** A track schedules one event at `t` and returns the seconds until its next event. */
type Track = (L: MoodLayer, t: number) => number;

export interface MoodDef {
  /** Fader level of the whole layer. */
  level: number;
  /** First chord of the walk. */
  start: ChordName;
  /** Fixed harmony (pitch classes) for moods without a chord walk. */
  harmony?: readonly number[];
  /** [name, first event (s after the layer starts), scheduler]. */
  tracks: readonly (readonly [string, number, Track])[];
}

interface PadStyle {
  /** Per-chord level (divided by √notes). */
  level: number;
  /** MIDI range of the upper voices. */
  lo: number;
  hi: number;
  attack: number;
  release: number;
  /** Seconds the chord holds into the next one's attack. */
  overlap: number;
  cutoff: readonly [number, number];
  waves: readonly OscillatorType[];
  spread: number;
  drift: number;
  send: number;
  /** Bass voice level (0 = none). */
  bass: number;
  /** Stereo spread of the voicing. */
  width: number;
  vibrato?: number;
}

/** The appraisal suspension resolves by itself after this long (e.g. an instant re-appraisal). */
const AUTO_RESOLVE = 9;

export class MoodLayer {
  readonly music: Dest;
  readonly amb: Dest;
  readonly born: number;
  resolved = false;
  readonly motif?: Motif;
  phrase = 0;
  private readonly def: MoodDef;
  private readonly faders: GainNode[];
  private readonly next: number[];
  private marks: { t: number; pcs: readonly number[] }[] = [];
  private mine: { v: Voice; part: string }[] = [];
  private prev: ChordName | null = null;
  private center = 66;
  private last = 0;
  private retired = false;
  private disposed = false;

  constructor(
    readonly e: AudioEngine,
    readonly mood: Mood,
    now: number,
    fade: number,
    subject?: Subject,
  ) {
    this.def = MOODS[mood]!;
    if (subject) this.motif = compose(subject);
    const ctx = e.context;
    const fader = (to: AudioNode): GainNode => {
      const g = ctx.createGain();
      // Intrinsic 0 too: a retire in the same instant must never fall back to unity.
      g.gain.value = 0;
      g.gain.setValueAtTime(0, now);
      g.gain.setTargetAtTime(this.def.level, now, Math.max(0.05, fade / 4));
      g.connect(to);
      return g;
    };
    const mb = e.bus('music');
    const ab = e.bus('ambience');
    const md = fader(mb.dry), mw = fader(mb.wet), ad = fader(ab.dry), aw = fader(ab.wet);
    this.music = { dry: md, wet: mw };
    this.amb = { dry: ad, wet: aw };
    this.faders = [md, mw, ad, aw];
    e.liveNodes += this.faders.length;
    this.born = now;
    this.next = this.def.tracks.map(([, first]) => now + first);
    if (this.def.harmony) this.mark(now, this.def.harmony);
  }

  // ------------------------------------------------------------------ engine interface

  pump(until: number): void {
    if (this.retired || this.disposed) return;
    const now = this.e.now();
    if (this.mood === 'appraisal' && !this.resolved && now > this.born + AUTO_RESOLVE) this.resolve(now);
    const tracks = this.def.tracks;
    for (let i = 0; i < tracks.length; i++) {
      // After a stall (throttled timers), pick up from now instead of piling up the past.
      if (this.next[i] < now - 0.25) this.next[i] = now + 0.05;
      for (let n = 0; this.next[i] < until && n < 16; n++) this.next[i] += Math.max(0.25, tracks[i][2](this, this.next[i]));
    }
    if (this.mine.length > 32) this.mine = this.mine.filter((k) => !k.v.disposed);
  }

  /** Resolve the appraisal suspension into the tonic. */
  resolve(now: number): void {
    if (this.mood !== 'appraisal' || this.resolved || this.retired) return;
    this.resolved = true;
    // Let go of the suspension (notes scheduled ahead never start) and bloom into Dmaj9.
    for (const k of this.mine) if (k.part === 'sus') k.v.kill(now, k.v.t0 > now + 0.03 ? 0.02 : 2.4);
    this.marks = this.marks.filter((m) => m.t <= now);
    this.prev = 'I';
    this.mark(now, chordPcs('I'));
    const len = 13;
    this.chord(now, 'I', len, RES_PAD, 'chord', 0.35);
    const i = this.def.tracks.findIndex(([n]) => n === 'chords');
    if (i >= 0) this.next[i] = now + len;
    if (this.motif) {
      const bells = this.def.tracks.findIndex(([n]) => n === 'bells');
      if (bells >= 0) this.next[bells] = now + 1.74;
    }
  }

  retire(now: number, fade: number): void {
    if (this.retired) return;
    if (this.mood === 'appraisal' && !this.resolved) this.resolve(now);
    this.retired = true;
    for (const g of this.faders) {
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0, now, Math.max(0.05, fade / 4));
    }
    for (const k of this.mine) if (k.v.t0 > now + 0.03) k.v.kill(now, 0.02);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const g of this.faders) {
      try {
        g.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.e.liveNodes -= this.faders.length;
    this.mine = [];
  }

  /** Pitch classes sounding at `t` (bass included), or null before the first chord. */
  chordAt(t: number): readonly number[] | null {
    let pcs: readonly number[] | null = this.marks[0]?.pcs ?? null;
    for (const m of this.marks) if (m.t <= t + 0.05) pcs = m.pcs;
    return pcs;
  }

  // ------------------------------------------------------------------ helpers for tracks

  keep(part: string, v: Voice): Voice {
    this.mine.push({ v, part });
    return v;
  }

  mark(t: number, pcs: readonly number[]): void {
    this.marks.push({ t, pcs });
    if (this.marks.length > 6) this.marks.shift();
  }

  /** Advance the chord walk at `t`. */
  step(t: number): ChordName {
    const name = this.prev ? nextChord(this.prev, this.e.rng) : this.def.start;
    this.prev = name;
    this.mark(t, chordPcs(name));
    return name;
  }

  /** MIDI chord tones in [lo, hi] at `t`. */
  tonesAt(t: number, lo: number, hi: number): number[] {
    return tonesIn(this.chordAt(t) ?? [0, 4, 7], lo, hi);
  }

  /** A voice-led pad chord of `len` seconds (plus its overlap and release). */
  chord(t: number, name: ChordName, len: number, s: PadStyle, part = 'chord', attackScale = 1): void {
    const e = this.e;
    const r = e.rng;
    const ch = CHORDS[name];
    this.center = clamp(this.center + (r() - 0.5) * 4, s.lo + 5, s.hi - 5);
    const notes = voiceChord(ch.tones, this.center, s.lo, s.hi);
    e.begin(`${this.mood}.${part}`, 3, this);
    const hold = Math.max(0.5, len - s.attack + s.overlap);
    const per = s.level / Math.sqrt(Math.max(1, notes.length));
    const cut = s.cutoff[0] + r() * (s.cutoff[1] - s.cutoff[0]);
    notes.forEach((m, i) => {
      const pan = notes.length > 1 ? (i / (notes.length - 1) - 0.5) * s.width + (r() - 0.5) * 0.15 : 0;
      // Upper voices sit a little lower in level so the voicing stays warm.
      const tilt = 1 - 0.12 * (i / Math.max(1, notes.length - 1));
      this.keep(
        part,
        pad(e, t + r() * 0.6, mtof(m), {
          level: per * tilt * (0.85 + 0.3 * r()),
          attack: s.attack * attackScale * (0.8 + 0.4 * r()),
          hold,
          release: s.release * (0.85 + 0.3 * r()),
          cutoff: cut * (0.9 + 0.2 * r()),
          path: [
            [len * 0.45, cut * 1.35],
            [len * 0.9, cut * 0.85],
          ],
          waves: s.waves,
          spread: s.spread,
          drift: s.drift,
          vibrato: s.vibrato,
          send: s.send,
          pan,
          dest: this.music,
        }),
      );
    });
    if (s.bass > 0) {
      let b = 38 + ch.bass;
      if (b > 45) b -= 12;
      this.keep(
        part,
        pad(e, t, mtof(b), {
          level: s.bass,
          attack: s.attack * attackScale * 1.2,
          hold,
          release: s.release,
          cutoff: 300,
          waves: ['triangle', 'sine'],
          spread: 4,
          drift: 3,
          send: s.send * 0.5,
          dest: this.music,
        }),
      );
    }
  }

  /** A chord tone near the previous one (melodic continuity). */
  near(pool: readonly number[]): number {
    const r = this.e.rng;
    if (!pool.length) return 74;
    let best = pool[Math.floor(r() * pool.length)];
    if (this.last) {
      const close = pool.filter((m) => Math.abs(m - this.last) <= 5 && m !== this.last);
      if (close.length && r() < 0.75) best = close[Math.floor(r() * close.length)];
    }
    this.last = best;
    return best;
  }
}

// ------------------------------------------------------------------ tracks

function chords(style: PadStyle, len: readonly [number, number]): Track {
  return (L, t) => {
    const name = L.step(t);
    const d = len[0] + L.e.rng() * (len[1] - len[0]);
    L.chord(t, name, d, style, 'chord', t - L.born < 0.5 ? 0.6 : 1);
    return d;
  };
}

interface FragmentStyle {
  every: readonly [number, number];
  lo: number;
  hi: number;
  level: number;
  tau: number;
  send: number;
  notes: readonly [number, number];
  gap: readonly [number, number];
}

const mallets: Record<Exclude<Instrument, 'bow' | 'reed'>, {
  partials: readonly PartialDef[]; tau: number; attack: number; gain: number;
}> = {
  tide: { partials: [[1, 1, 1, .42], [2.01, .24, .36], [3.99, .08, .24]], tau: 1.26, attack: .048, gain: 1.18 },
  frost: { partials: GLASS_BELL, tau: 1.5, attack: .011, gain: .87 },
  ember: { partials: BOWL, tau: 1.05, attack: .026, gain: 1.26 },
  solar: { partials: [[1, 1, 1], [2, .35, .85, .51], [3, .14, .52], [4.01, .07, .41]], tau: 1.4, attack: .19, gain: 1.06 },
  pulse: { partials: [[1, 1, 1], [1.997, .37, .51], [4, .07, .26]], tau: .29, attack: .016, gain: 1.15 },
  clock: { partials: [[1, 1, 1], [2.76, .2, .52], [5.4, .11, .27], [8.9, .03, .13]], tau: .58, attack: .005, gain: 1.06 },
};

/** Re-state the identifying phrase over the live chord walk. Alternate calls and replies. */
function playMotif(L: MoodLayer, t: number, motif: Motif, o: FragmentStyle): number {
  const { voice, lo, notes } = motif;
  const answer = L.phrase++ % 2 !== 0;
  const e = L.e;
  const pool = L.tonesAt(t, lo, lo + 24);
  e.begin(`${L.mood}.motif`, 3, L);
  for (const [i, note] of notes.entries()) {
    if ((answer && i === 0) || !pool.length) continue;
    const at = t + note.time * (answer ? 1.12 : 1);
    const position = answer ? 5 - note.degree : note.degree;
    const hz = mtof(pool[clamp(position, 0, pool.length - 1)]);
    const tail = i === notes.length - 1;
    const common = {
      level: o.level * note.accent * (answer ? .8 : 1),
      pan: answer ? -note.pan : note.pan, send: o.send, dest: L.music,
    };
    if (voice === 'bow' || voice === 'reed') {
      const bowed = voice === 'bow';
      const bend = (answer ? -1 : 1) * (bowed ? .18 : .08);
      L.keep('motif', glass(e, at, hz * 2 ** (-bend / 12), {
        ...common, attack: bowed ? .62 : .13, hold: bowed ? .49 : .18, release: tail ? 3.7 : bowed ? 2.2 : 1.08,
        beat: bowed ? .45 : .22, harm: bowed ? .17 : .26, bow: bowed ? .08 : .032,
        glide: bend, glideTime: bowed ? 1 : .22,
      }));
    } else {
      const a = mallets[voice];
      L.keep('motif', bell(e, at, hz, {
        ...common, level: common.level * a.gain, partials: a.partials, attack: a.attack, tau: a.tau * (tail ? 1.46 : 1),
      }));
    }
  }
  return o.every[0] + e.rng() * (o.every[1] - o.every[0]);
}

/** Sparse celesta fragments: 2–5 chord tones, rubato, mostly stepwise. */
function fragments(o: FragmentStyle): Track {
  return (L, t) => {
    if (L.motif) {
      if (L.mood === 'appraisal' && !L.resolved) return 1;
      return playMotif(L, t, L.motif, o);
    }
    const e = L.e;
    const r = e.rng;
    const pool = L.tonesAt(t, o.lo, o.hi);
    if (pool.length >= 2) {
      e.begin(`${L.mood}.bell`, 3, L);
      const n = o.notes[0] + Math.floor(r() * (o.notes[1] - o.notes[0] + 1));
      let i = pool.indexOf(L.near(pool));
      const dir = r() < 0.6 ? 1 : -1;
      let at = t;
      for (let k = 0; k < n; k++) {
        const lastNote = k === n - 1;
        L.keep(
          'bell',
          bell(e, at, mtof(pool[i]), {
            partials: CELESTA,
            level: o.level * (k === 0 ? 1 : 0.7 + 0.25 * r()),
            tau: o.tau * (0.8 + 0.4 * r()) * (lastNote ? 1.5 : 1),
            attack: 0.004,
            send: o.send,
            pan: (r() - 0.5) * 0.9,
            dest: L.music,
          }),
        );
        at += o.gap[0] + r() * (o.gap[1] - o.gap[0]) + (k === n - 2 ? 0.15 : 0);
        i += (r() < 0.8 ? dir : -dir) * (r() < 0.7 ? 1 : 2);
        if (i < 0) i = 1;
        if (i >= pool.length) i = pool.length - 2;
      }
    }
    return o.every[0] + r() * (o.every[1] - o.every[0]);
  };
}

interface GlassStyle {
  every: readonly [number, number];
  lo: number;
  hi: number;
  level: number;
  pair: number;
}

/** Glass-harmonica notes with long tails (the museum). */
function glassNotes(o: GlassStyle): Track {
  return (L, t) => {
    const e = L.e;
    const r = e.rng;
    const pool = L.tonesAt(t, o.lo, o.hi);
    e.begin(`${L.mood}.glass`, 4, L);
    const m = L.near(pool);
    const opts = () => ({
      attack: 0.9 + r() * 0.9,
      hold: 0.6 + r() * 1.8,
      release: 3.5 + r() * 2.5,
      beat: 0.45 + r() * 0.9,
      harm: 0.07,
      bow: r() < 0.3 ? 0.12 : 0,
      send: 0.85,
      pan: (r() - 0.5) * 1.1,
      dest: L.music,
    });
    L.keep('glass', glass(e, t, mtof(m), { level: o.level * (0.8 + 0.3 * r()), ...opts() }));
    if (r() < o.pair) {
      const other = pool.filter((x) => x !== m && Math.abs(x - m) <= 9);
      if (other.length) L.keep('glass', glass(e, t + 0.5 + r() * 0.9, mtof(other[Math.floor(r() * other.length)]), { level: o.level * 0.7, ...opts() }));
    }
    return o.every[0] + r() * (o.every[1] - o.every[0]);
  };
}

/** Slow sub swells on the chord's bass. */
function sub(every: readonly [number, number], level: number): Track {
  return (L, t) => {
    const e = L.e;
    const r = e.rng;
    const pcs = L.chordAt(t);
    let b = 38 + (pcs ? pcs[0] : 0);
    if (b > 44) b -= 12;
    e.begin(`${L.mood}.sub`, 2, L);
    L.keep(
      'sub',
      pad(e, t, mtof(b), { level, attack: 5 + r() * 3, hold: 1 + r() * 3, release: 6 + r() * 3, cutoff: 240, waves: ['sine'], spread: 0, send: 0.15, dest: L.music }),
    );
    return every[0] + r() * (every[1] - every[0]);
  };
}

/** Filtered-noise space wind on the ambience bus, drifting across the stereo field. */
function wind(level: number, freq: readonly [number, number], len: number, every: number): Track {
  return (L, t) => {
    const e = L.e;
    const r = e.rng;
    const f = freq[0] + r() * (freq[1] - freq[0]);
    e.begin(`${L.mood}.wind`, 3, L);
    const n = noiseLayer(e, t, len, {
      color: 'pink',
      type: 'bandpass',
      freq: f,
      q: 0.6 + r() * 0.5,
      sweep: [
        [0.35, f * (1.3 + r() * 0.5)],
        [0.7, f * (0.7 + r() * 0.3)],
        [1, f],
      ],
      shape: asr(0.38, 0.24, 0.38, 2.5),
      level,
      send: 0.5,
      dest: L.amb,
    });
    const ph = r() * Math.PI * 2;
    curve(n.v.panner.pan, t, len, 0.55, (u) => Math.sin(ph + u * Math.PI * 1.4), 64);
    L.keep('wind', n.v);
    return every * (0.85 + 0.3 * r());
  };
}

/** The birth bed: a low D drone (open fifths), breathing through its filter. */
const drone: Track = (L, t) => {
  const e = L.e;
  const r = e.rng;
  const first = t - L.born < 0.5;
  e.begin('birth.drone', 3, L);
  const len = 12 + r() * 2;
  const att = first ? 2 : 5;
  const parts = [
    [38, 0.12, -0.15],
    [45, 0.075, 0.2],
    [50, 0.05, -0.05],
  ] as const;
  for (const [m, level, pan] of parts) {
    L.keep(
      'drone',
      pad(e, t, mtof(m), {
        level,
        attack: att,
        hold: len - att + 1.5,
        release: 6,
        cutoff: 340 + r() * 120,
        path: [
          [3, 540],
          [7, 300],
          [11, 470],
        ],
        waves: ['triangle', 'sawtooth'],
        spread: 6,
        drift: 5,
        send: 0.45,
        pan,
        dest: L.music,
      }),
    );
  }
  return len;
};

/** A faint glass halo high above the drone. */
const halo: Track = (L, t) => {
  const e = L.e;
  const r = e.rng;
  e.begin('birth.halo', 2, L);
  const m = [81, 86, 88, 93][Math.floor(r() * 4)];
  L.keep(
    'halo',
    glass(e, t, mtof(m), { attack: 2.5, hold: 1.5 + r() * 2, release: 4, beat: 0.4 + r() * 0.5, harm: 0.04, level: 0.016, pan: (r() - 0.5) * 0.8, send: 0.85, dest: L.music }),
  );
  return 6 + r() * 5;
};

/** Appraisal: hold the suspension (re-voiced every 8 s) until resolved, then walk gently. */
const appraisalChords: Track = (L, t) => {
  const e = L.e;
  if (!L.resolved) {
    L.mark(t, chordPcs('sus'));
    L.chord(t, 'sus', 8, SUS_PAD, 'sus', t - L.born < 0.5 ? 0.5 : 1);
    e.begin('appraisal.halo', 2, L);
    L.keep('sus', glass(e, t + 0.4, mtof(88), { attack: 2.5, hold: 5, release: 3.5, beat: 0.3, harm: 0.04, level: 0.018, pan: 0.25, send: 0.8, dest: L.music }));
    return 8;
  }
  const name = L.step(t);
  const d = 12 + e.rng() * 6;
  L.chord(t, name, d, RES_PAD);
  return d;
};

// ------------------------------------------------------------------ moods

const OBS_PAD: PadStyle = {
  level: 0.15, lo: 57, hi: 79, attack: 5, release: 6.5, overlap: 1.5, cutoff: [650, 1100],
  waves: ['sawtooth', 'triangle', 'sawtooth'], spread: 9, drift: 6, send: 0.55, bass: 0.06, width: 0.9,
};
const MUSEUM_PAD: PadStyle = {
  level: 0.1, lo: 55, hi: 76, attack: 7, release: 8, overlap: 2, cutoff: [420, 700],
  waves: ['triangle', 'sawtooth', 'triangle'], spread: 7, drift: 5, send: 0.8, bass: 0.045, width: 1,
};
const SUS_PAD: PadStyle = {
  level: 0.12, lo: 62, hi: 83, attack: 2.4, release: 4, overlap: 2, cutoff: [1300, 1700],
  waves: ['sawtooth', 'sawtooth', 'triangle'], spread: 11, drift: 4, send: 0.6, bass: 0.05, width: 0.8,
};
const RES_PAD: PadStyle = {
  level: 0.12, lo: 57, hi: 79, attack: 4, release: 6, overlap: 1.5, cutoff: [800, 1200],
  waves: ['sawtooth', 'triangle', 'sawtooth'], spread: 8, drift: 5, send: 0.6, bass: 0.055, width: 0.9,
};
const EXPLORE_PAD: PadStyle = {
  level: 0.11, lo: 57, hi: 81, attack: 4.5, release: 6.5, overlap: 1.8, cutoff: [580, 1080],
  waves: ['triangle', 'sawtooth', 'triangle'], spread: 8, drift: 5, send: 0.72, bass: 0.048, width: 0.95,
};

export const MOODS: Partial<Record<Mood, MoodDef>> = {
  observatory: {
    level: 0.72,
    start: 'I',
    tracks: [
      ['chords', 0, chords(OBS_PAD, [10, 16])],
      ['bells', 3.5, fragments({ every: [7, 16], lo: 74, hi: 90, level: 0.05, tau: 1.3, send: 0.7, notes: [2, 5], gap: [0.26, 0.55] })],
      ['sub', 7, sub([16, 30], 0.08)],
      ['wind', 0, wind(0.05, [380, 800], 28, 18)],
    ],
  },
  museum: {
    level: 0.88,
    start: 'vi',
    tracks: [
      ['chords', 0, chords(MUSEUM_PAD, [14, 22])],
      ['glass', 1.5, glassNotes({ every: [3.5, 8], lo: 69, hi: 88, level: 0.032, pair: 0.3 })],
      ['sub', 12, sub([24, 40], 0.06)],
      ['wind', 0, wind(0.032, [300, 620], 30, 20)],
    ],
  },
  appraisal: {
    level: 0.85,
    start: 'I',
    tracks: [
      ['chords', 0, appraisalChords],
      ['bells', 9, fragments({ every: [9, 16], lo: 76, hi: 90, level: 0.04, tau: 1.2, send: 0.7, notes: [2, 4], gap: [0.3, 0.6] })],
      ['wind', 0, wind(0.03, [500, 900], 26, 17)],
    ],
  },
  explore: {
    level: 0.76,
    start: 'II',
    tracks: [
      ['chords', 0, chords(EXPLORE_PAD, [11, 17])],
      ['bells', 2.5, fragments({ every: [6, 13], lo: 76, hi: 93, level: 0.036, tau: 1.5, send: 0.78, notes: [2, 4], gap: [0.3, 0.65] })],
      ['sub', 9, sub([18, 32], 0.055)],
    ],
  },
  birth: {
    level: 0.7,
    start: 'I',
    harmony: [0, 7],
    tracks: [
      ['drone', 0, drone],
      ['halo', 4, halo],
    ],
  },
};
