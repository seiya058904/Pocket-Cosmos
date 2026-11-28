/**
 * Voices and instruments. A Voice owns every node it creates, starts from silence, ends on its
 * own schedule and is disconnected by the engine once it is over; stealing fades its output
 * instead of cutting it. Instruments (bell, glass, pad, choir, noise, thump, grains) build one
 * voice each and only ever automate their own parameters, so nothing is re-automated mid-flight.
 */
import type { AudioEngine } from './AudioEngine';
import type { NoiseColor } from './impulse';

export interface Dest {
  dry: AudioNode;
  wet: AudioNode;
}

export interface VoiceOpts {
  gain?: number;
  pan?: number;
  send?: number;
}

/** e^-6.9 ≈ −60 dB: where an exponential decay hands over to a short linear fade to zero. */
const FLOOR = 6.9;

export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

export class Voice {
  readonly out: GainNode;
  readonly panner: StereoPannerNode;
  end: number;
  stolen = false;
  disposed = false;
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(
    readonly eng: AudioEngine,
    readonly group: number,
    readonly t0: number,
    dest: Dest,
    o: VoiceOpts,
  ) {
    const ctx = eng.context;
    this.end = t0;
    this.out = this.track(ctx.createGain());
    this.out.gain.value = o.gain ?? 1;
    this.panner = this.track(ctx.createStereoPanner());
    this.panner.pan.value = clamp(o.pan ?? 0, -1, 1);
    this.out.connect(this.panner);
    this.panner.connect(dest.dry);
    const s = o.send ?? 0;
    if (s > 0) {
      const send = this.track(ctx.createGain());
      send.gain.value = s;
      this.panner.connect(send);
      send.connect(dest.wet);
    }
  }

  track<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    this.eng.liveNodes++;
    return n;
  }

  gain(v = 0): GainNode {
    const g = this.track(this.eng.context.createGain());
    g.gain.value = v;
    return g;
  }

  filter(type: BiquadFilterType, freq: number, q = 0.707): BiquadFilterNode {
    const f = this.track(this.eng.context.createBiquadFilter());
    f.type = type;
    f.frequency.value = clamp(freq, 10, this.eng.context.sampleRate * 0.45);
    f.Q.value = q;
    return f;
  }

  pan(p = 0): StereoPannerNode {
    const n = this.track(this.eng.context.createStereoPanner());
    n.pan.value = clamp(p, -1, 1);
    return n;
  }

  osc(type: OscillatorType, freq: number, start: number, stop: number, detune = 0): OscillatorNode {
    const o = this.track(this.eng.context.createOscillator());
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    o.start(start);
    this.stopAt(o, stop);
    return o;
  }

  noise(color: NoiseColor, start: number, stop: number, rate = 1): AudioBufferSourceNode {
    const s = this.track(this.eng.context.createBufferSource());
    const buf = this.eng.noise(color);
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(start, this.eng.rng() * (buf.duration - 0.2));
    this.stopAt(s, stop);
    return s;
  }

  private stopAt(s: AudioScheduledSourceNode, stop: number): void {
    s.stop(stop);
    this.sources.push(s);
    if (stop > this.end) this.end = stop;
  }

  /** Fade the whole voice out from `at` (never a cut) and stop it. */
  kill(at: number, fade = 0.03): void {
    if (this.stolen || this.disposed) return;
    this.stolen = true;
    const t = Math.max(at, this.eng.context.currentTime);
    if (t >= this.end) return;
    const g = this.out.gain;
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + fade);
    const stop = t + fade + 0.01;
    for (const s of this.sources) {
      try {
        s.stop(stop);
      } catch {
        /* already stopped */
      }
    }
    if (stop < this.end) this.end = stop;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.eng.liveNodes -= this.nodes.length;
    this.nodes.length = 0;
    this.sources.length = 0;
  }
}

// ------------------------------------------------------------------ envelopes

/** Linear attack from silence, exponential decay to −60 dB, then 20 ms to exactly 0; returns the end. */
export function pluck(p: AudioParam, t: number, peak: number, attack: number, tau: number): number {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + attack);
  p.setTargetAtTime(0, t + attack, tau);
  const end = t + attack + tau * FLOOR;
  p.setValueAtTime(peak * Math.exp(-FLOOR), end);
  p.linearRampToValueAtTime(0, end + 0.02);
  return end + 0.02;
}

/** Drive `p` along shape(u) for `dur` seconds; shapes start and end at 0. */
export function curve(p: AudioParam, t: number, dur: number, peak: number, shape: (u: number) => number, points = 0): number {
  const n = points || Math.max(24, Math.min(720, Math.ceil(dur * 90)));
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = peak * shape(i / (n - 1));
  p.setValueCurveAtTime(c, t, dur);
  return t + dur;
}

/** Smooth 0 → 1 (sin²). */
export const ease = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x));

/** S-curve attack, hold, exponential-ish release that lands exactly on 0. */
export function asr(a: number, h: number, r: number, k = 4): (u: number) => number {
  const total = Math.max(1e-6, a + h + r);
  const ua = a / total;
  const uh = (a + h) / total;
  return (u) => {
    if (u < ua) return ease(u / ua);
    if (u <= uh) return 1;
    const x = (u - uh) / Math.max(1e-6, 1 - uh);
    return x >= 1 ? 0 : Math.exp(-k * x) * (1 - x);
  };
}

/** sin(πu)^p: a breath that rises and falls. */
export const arch = (p = 1) => (u: number): number => Math.pow(Math.max(0, Math.sin(Math.PI * u)), p);

/** Rise as u^p to a peak at `peakAt` (0..1), then fall smoothly to 0. */
export function rise(p: number, peakAt: number, k = 5): (u: number) => number {
  return (u) => {
    if (u <= peakAt) return Math.pow(u / peakAt, p);
    const x = (u - peakAt) / Math.max(1e-6, 1 - peakAt);
    return x >= 1 ? 0 : Math.exp(-k * x) * (1 - x);
  };
}

// ------------------------------------------------------------------ instruments

/** [frequency ratio, gain, decay scale, beat Hz]. */
export type PartialDef = readonly [number, number, number, number?];

export const CELESTA: readonly PartialDef[] = [[1, 1, 1], [2, 0.2, 0.42], [3.01, 0.05, 0.22], [4.17, 0.025, 0.12]];
export const GLASS_BELL: readonly PartialDef[] = [[1, 1, 1, 0.7], [2.32, 0.16, 0.42], [4.25, 0.06, 0.2], [6.63, 0.025, 0.09]];
export const BOWL: readonly PartialDef[] = [[1, 1, 1, 0.9], [2.71, 0.3, 0.62, 1.6], [5.15, 0.1, 0.32], [8.43, 0.035, 0.16]];
export const GRAIN: readonly PartialDef[] = [[1, 1, 1], [2.76, 0.12, 0.3]];
export const BRASS: readonly PartialDef[] = [[1, 1, 1], [2.01, 0.45, 0.66], [2.93, 0.22, 0.4], [4.07, 0.1, 0.22]];

export interface Common {
  level: number;
  pan?: number;
  send?: number;
  dest?: Dest;
}

export interface BellOpts extends Common {
  tau: number;
  partials?: readonly PartialDef[];
  attack?: number;
}

export function bell(e: AudioEngine, t: number, freq: number, o: BellOpts): Voice {
  const v = e.voice(t, o.dest ?? e.bus('sfx'), { gain: o.level, pan: o.pan, send: o.send ?? 0.3 });
  const nyq = e.context.sampleRate * 0.45;
  const a = o.attack ?? 0.003;
  for (const [r, g, ts, beat] of o.partials ?? CELESTA) {
    const f = freq * r;
    if (f + (beat ?? 0) >= nyq) continue;
    const amp = v.gain(0);
    const stop = pluck(amp.gain, t, beat ? g * 0.5 : g, a, o.tau * ts);
    v.osc('sine', f, t, stop).connect(amp);
    if (beat) v.osc('sine', f + beat, t, stop).connect(amp);
    amp.connect(v.out);
  }
  return v;
}

export interface GlassOpts extends Common {
  attack: number;
  hold: number;
  release: number;
  beat?: number;
  harm?: number;
  /** Bowed-rim friction amount (0..1). */
  bow?: number;
  /** Glide by this many semitones over `glideTime`. */
  glide?: number;
  glideTime?: number;
}

/** Glass harmonica: a beating pair of sines, a touch of octave, optional bow friction. */
export function glass(e: AudioEngine, t: number, freq: number, o: GlassOpts): Voice {
  const v = e.voice(t, o.dest ?? e.bus('sfx'), { gain: o.level, pan: o.pan, send: o.send ?? 0.5 });
  const nyq = e.context.sampleRate * 0.45;
  const dur = o.attack + o.hold + o.release;
  const stop = t + dur + 0.02;
  const amp = v.gain(0);
  curve(amp.gain, t, dur, 1, asr(o.attack, o.hold, o.release, 3.2));
  const half = v.gain(0.5);
  const beat = o.beat ?? 1.1;
  const oscs = [v.osc('sine', freq, t, stop), v.osc('sine', freq + beat, t, stop)];
  for (const x of oscs) x.connect(half);
  half.connect(amp);
  const h = o.harm ?? 0.1;
  if (h > 0 && freq * 2.1 < nyq) {
    const hg = v.gain(h);
    const o2 = v.osc('sine', freq * 2, t, stop);
    o2.connect(hg);
    hg.connect(amp);
    oscs.push(o2);
  }
  let bp: BiquadFilterNode | null = null;
  if (o.bow) {
    const src = v.noise('white', t, stop);
    bp = v.filter('bandpass', freq, 36);
    const bg = v.gain(o.bow * 7);
    src.connect(bp);
    bp.connect(bg);
    bg.connect(amp);
  }
  if (o.glide) {
    const gt = t + (o.glideTime ?? dur * 0.6);
    for (const x of oscs) {
      x.detune.setValueAtTime(0, t);
      x.detune.linearRampToValueAtTime(o.glide * 100, gt);
    }
    if (bp) {
      bp.detune.setValueAtTime(0, t);
      bp.detune.linearRampToValueAtTime(o.glide * 100, gt);
    }
  }
  amp.connect(v.out);
  return v;
}

export interface PadOpts extends Common {
  attack: number;
  hold: number;
  release: number;
  cutoff: number;
  /** Cutoff targets as [seconds after start, Hz], approached smoothly. */
  path?: readonly (readonly [number, number])[];
  waves?: readonly OscillatorType[];
  /** Detune spread in cents across the stack. */
  spread?: number;
  /** Random detune drift in cents (slow, analog-like). */
  drift?: number;
  q?: number;
  /** Vibrato depth in cents (string-like swells). */
  vibrato?: number;
}

/** Detuned oscillator stack through a slowly moving low-pass. */
export function pad(e: AudioEngine, t: number, freq: number, o: PadOpts): Voice {
  const v = e.voice(t, o.dest ?? e.bus('music'), { gain: o.level, pan: o.pan, send: o.send ?? 0.5 });
  const dur = o.attack + o.hold + o.release;
  const stop = t + dur + 0.05;
  const lp = v.filter('lowpass', o.cutoff * 0.5, o.q ?? 0.5);
  lp.frequency.setValueAtTime(o.cutoff * 0.5, t);
  lp.frequency.setTargetAtTime(o.cutoff, t, Math.max(0.03, o.attack / 2.5));
  for (const [dt, f] of o.path ?? []) if (dt > 0 && dt < dur) lp.frequency.setTargetAtTime(f, t + dt, 1.8);
  const amp = v.gain(0);
  const waves = o.waves ?? ['sawtooth', 'sawtooth', 'triangle'];
  curve(amp.gain, t, dur, 1 / waves.length, asr(o.attack, o.hold, o.release));
  const spread = o.spread ?? 7;
  let vib: GainNode | null = null;
  if (o.vibrato) {
    const lfo = v.osc('sine', 4.4 + e.rng() * 0.9, t, stop);
    vib = v.gain(0);
    vib.gain.setValueAtTime(0, t);
    vib.gain.linearRampToValueAtTime(o.vibrato, t + Math.min(1.5, dur * 0.4));
    lfo.connect(vib);
  }
  waves.forEach((w, i) => {
    const det = waves.length === 1 ? 0 : (i / (waves.length - 1) - 0.5) * 2 * spread;
    const osc = v.osc(w, freq, t, stop, det);
    if (o.drift) for (let k = 1; k * 3.5 < dur; k++) osc.detune.setTargetAtTime(det + (e.rng() - 0.5) * o.drift, t + k * 3.5, 1.5);
    if (vib) vib.connect(osc.detune);
    osc.connect(lp);
  });
  lp.connect(amp);
  amp.connect(v.out);
  return v;
}

export type Vowel = 'a' | 'o' | 'u';
const VOWELS: Record<Vowel, readonly (readonly [number, number, number])[]> = {
  a: [[730, 1, 6], [1090, 0.55, 7], [2440, 0.18, 9]],
  o: [[480, 1, 6], [820, 0.45, 7], [2600, 0.1, 9]],
  u: [[340, 1, 6], [720, 0.3, 7], [2500, 0.06, 9]],
};

export interface ChoirOpts extends Common {
  attack: number;
  hold: number;
  release: number;
  vowel?: Vowel;
  vibrato?: number;
}

/** Two detuned saws with a delayed vibrato through three vowel formants. */
export function choir(e: AudioEngine, t: number, freq: number, o: ChoirOpts): Voice {
  const v = e.voice(t, o.dest ?? e.bus('sfx'), { gain: o.level, pan: o.pan, send: o.send ?? 0.6 });
  const dur = o.attack + o.hold + o.release;
  const stop = t + dur + 0.05;
  const src = v.gain(0.5);
  const s1 = v.osc('sawtooth', freq, t, stop, -8);
  const s2 = v.osc('sawtooth', freq, t, stop, 7);
  const lfo = v.osc('sine', 4.6 + e.rng() * 0.8, t, stop);
  const depth = v.gain(0);
  depth.gain.setValueAtTime(0, t);
  depth.gain.linearRampToValueAtTime(o.vibrato ?? 11, t + Math.min(1.2, dur * 0.5));
  lfo.connect(depth);
  depth.connect(s1.detune);
  depth.connect(s2.detune);
  s1.connect(src);
  s2.connect(src);
  const amp = v.gain(0);
  curve(amp.gain, t, dur, 1, asr(o.attack, o.hold, o.release));
  for (const [f, g, q] of VOWELS[o.vowel ?? 'a']) {
    const bp = v.filter('bandpass', f, q);
    const fg = v.gain(g * 2.4);
    src.connect(bp);
    bp.connect(fg);
    fg.connect(amp);
  }
  amp.connect(v.out);
  return v;
}

export interface NoiseOpts extends Common {
  color: NoiseColor;
  type?: BiquadFilterType;
  freq: number;
  q?: number;
  /** Exponential frequency ramps as [u (0..1 of dur), Hz]. */
  sweep?: readonly (readonly [number, number])[];
  shape: (u: number) => number;
  rate?: number;
  /** Extra high-pass (Hz). */
  hp?: number;
}

export interface NoiseLayer {
  v: Voice;
  filter: BiquadFilterNode;
  amp: GainNode;
}

export function noiseLayer(e: AudioEngine, t: number, dur: number, o: NoiseOpts): NoiseLayer {
  const v = e.voice(t, o.dest ?? e.bus('sfx'), { gain: o.level, pan: o.pan, send: o.send ?? 0.2 });
  const src = v.noise(o.color, t, t + dur + 0.02, o.rate ?? 1);
  const f = v.filter(o.type ?? 'bandpass', o.freq, o.q ?? 0.8);
  if (o.sweep) {
    const nyq = e.context.sampleRate * 0.45;
    f.frequency.setValueAtTime(clamp(o.freq, 10, nyq), t);
    for (const [u, fr] of o.sweep) f.frequency.exponentialRampToValueAtTime(clamp(fr, 10, nyq), t + u * dur);
  }
  let last: AudioNode = f;
  if (o.hp) {
    const h = v.filter('highpass', o.hp, 0.7);
    f.connect(h);
    last = h;
  }
  const amp = v.gain(0);
  curve(amp.gain, t, dur, 1, o.shape);
  src.connect(f);
  last.connect(amp);
  amp.connect(v.out);
  return { v, filter: f, amp };
}

export interface ThumpOpts extends Common {
  f0: number;
  f1: number;
  drop: number;
  tau: number;
  attack?: number;
  /** Low-passed noise body (0..1). */
  noise?: number;
  noiseCut?: number;
}

/** A felt, low impact: a sine falling in pitch plus an optional muffled noise body. */
export function thump(e: AudioEngine, t: number, o: ThumpOpts): Voice {
  const v = e.voice(t, o.dest ?? e.bus('sfx'), { gain: o.level, pan: o.pan, send: o.send ?? 0.15 });
  const amp = v.gain(0);
  const stop = pluck(amp.gain, t, 1, o.attack ?? 0.004, o.tau);
  const osc = v.osc('sine', o.f0, t, stop);
  osc.frequency.setValueAtTime(o.f0, t);
  osc.frequency.exponentialRampToValueAtTime(o.f1, t + o.drop);
  osc.connect(amp);
  amp.connect(v.out);
  if (o.noise) {
    const src = v.noise('brown', t, t + o.tau * 3.6);
    const lp = v.filter('lowpass', o.noiseCut ?? 260, 0.7);
    const ng = v.gain(0);
    pluck(ng.gain, t, o.noise, 0.003, o.tau * 0.35);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(v.out);
  }
  return v;
}

export interface GrainOpts extends Common {
  /** Oscillators re-used for the grains (bounds the node count). */
  pool: number;
  /** Grains per second at u (0..1 of the duration). */
  rate: (u: number) => number;
  freq: (u: number, r: () => number) => number;
  amp?: (u: number) => number;
  len: readonly [number, number];
  panAt: (u: number, r: () => number) => number;
  wave?: OscillatorType;
  /** Level of an inharmonic glint partial (×2.76). */
  glint?: number;
  attack?: number;
}

/**
 * Granular sparkle from a fixed pool of oscillators: each grain re-tunes and re-pans a free
 * oscillator while it is silent, so any density costs the same handful of nodes.
 */
export function grains(e: AudioEngine, t: number, dur: number, o: GrainOpts): Voice {
  const v = e.voice(t, o.dest ?? e.bus('sfx'), { gain: o.level, send: o.send ?? 0.35 });
  const r = e.rng;
  const stop = t + dur + o.len[1] + 0.05;
  const nyq = e.context.sampleRate * 0.45;
  const pool: { osc: OscillatorNode; glint: OscillatorNode | null; g: GainNode; p: StereoPannerNode; free: number }[] = [];
  for (let i = 0; i < o.pool; i++) {
    const g = v.gain(0);
    const p = v.pan(0);
    const osc = v.osc(o.wave ?? 'sine', 1000, t, stop);
    osc.connect(g);
    let glint: OscillatorNode | null = null;
    if (o.glint) {
      glint = v.osc('sine', 2760, t, stop);
      const gg = v.gain(o.glint);
      glint.connect(gg);
      gg.connect(g);
    }
    g.connect(p);
    p.connect(v.out);
    pool.push({ osc, glint, g, p, free: t });
  }
  const att = o.attack ?? 0.003;
  let gt = t + 0.004;
  while (gt < t + dur) {
    const u = (gt - t) / dur;
    let m = pool[0];
    for (const x of pool) if (x.free < m.free) m = x;
    if (m.free <= gt) {
      const len = Math.max(att * 3, o.len[0] + (o.len[1] - o.len[0]) * r());
      const f = clamp(o.freq(u, r), 40, o.glint ? nyq / 2.8 : nyq);
      const a = (o.amp ? o.amp(u) : 1) * (0.45 + 0.55 * r());
      m.osc.frequency.setValueAtTime(f, gt);
      m.glint?.frequency.setValueAtTime(f * 2.76, gt);
      m.p.pan.setValueAtTime(clamp(o.panAt(u, r), -1, 1), gt);
      m.g.gain.setValueAtTime(0, gt);
      m.g.gain.linearRampToValueAtTime(a, gt + att);
      m.g.gain.linearRampToValueAtTime(a * 0.3, gt + att + (len - att) * 0.3);
      m.g.gain.linearRampToValueAtTime(0, gt + len);
      m.free = gt + len + 0.004;
    }
    gt += Math.max(0.006, -Math.log(1 - r() * 0.999) / Math.max(0.5, o.rate(u)));
  }
  return v;
}
