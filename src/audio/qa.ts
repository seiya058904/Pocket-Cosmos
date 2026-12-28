/**
 * Numeric QA for the sound world (we cannot listen, so we measure): render any script into an
 * OfflineAudioContext through the real engine and report peak, RMS, momentary loudness, duration
 * of non-silence, NaN/Infinity, clipping, DC offset, clicks (sample-to-sample jumps far above
 * their local level) and node/voice counts. Used by audio-lab.html and the headless runner.
 */
import { birthPlan, sellPlan, type Segment } from '../fx/timeline';
import { AudioEngine, type EngineStats, type Grade, type Mood } from './AudioEngine';

export type At = (t: number, fn: () => void) => void;
export type Script = (e: AudioEngine, at: At) => void;

export interface QaCase {
  name: string;
  group: string;
  seconds: number;
  script: Script;
}

export interface Metrics {
  name: string;
  group: string;
  seconds: number;
  peakDb: number;
  /** RMS over the non-silent span. */
  rmsDb: number;
  /** Loudest 400 ms window (RMS). */
  momentaryDb: number;
  /** Loudest 400 ms window, K-weighted (BS.1770 momentary loudness, LUFS): what balancing uses. */
  lufsM: number;
  /** Seconds between the first and last sample above −80 dBFS. */
  activeS: number;
  nan: number;
  clip: number;
  dcDb: number;
  clicks: number;
  clickRatio: number;
  /** Seconds the 10 ms envelope stays within 30 dB of the peak (the perceived length). */
  bodyS: number;
  /** Peak of the last 50 ms (the sound has ended when this is very low). */
  endDb: number;
  nodesPeak: number;
  nodesEnd: number;
  voicesPeak: number;
  renderMs: number;
}

export interface Rendered {
  buffer: AudioBuffer;
  stats: (EngineStats & { t: number })[];
  ms: number;
}

const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -200);

/** Render `script` through a fresh engine (default settings, fixed seed). */
export async function render(seconds: number, script: Script, sampleRate = 48000, seed = 7): Promise<Rendered> {
  const length = Math.ceil(seconds * sampleRate);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate });
  const e = new AudioEngine({ context: ctx, seed, persist: false, listen: false });
  const q = 128 / sampleRate;
  const slots = new Map<number, (() => void)[]>();
  const at: At = (t, fn) => {
    const k = Math.max(1, Math.round(t / q));
    if (k * q >= seconds) return;
    let s = slots.get(k);
    if (!s) slots.set(k, (s = []));
    s.push(fn);
  };
  script(e, at);
  const stats: (EngineStats & { t: number })[] = [];
  for (let t = 0.1; t < seconds; t += 0.1) at(t, () => {
    e.pump();
    stats.push({ ...e.stats(), t: ctx.currentTime });
  });
  for (const [k, fns] of slots) {
    void ctx.suspend(k * q).then(() => {
      for (const f of fns) {
        try {
          f();
        } catch (err) {
          console.error('[qa]', err);
        }
      }
      void ctx.resume();
    });
  }
  const t0 = performance.now();
  const buffer = await ctx.startRendering();
  const ms = performance.now() - t0;
  e.dispose();
  return { buffer, stats, ms };
}

export function analyze(name: string, group: string, r: Rendered): Metrics {
  const b = r.buffer;
  const sr = b.sampleRate;
  const chans = [b.getChannelData(0), b.getChannelData(1)];
  const n = b.length;
  let peak = 0, nan = 0, clip = 0, first = n, last = -1;
  let dc = 0;
  for (const x of chans) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = x[i];
      if (!Number.isFinite(v)) {
        nan++;
        continue;
      }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a > 0.99) clip++;
      if (a > 1e-4) {
        if (i < first) first = i;
        if (i > last) last = i;
      }
      sum += v;
    }
    dc = Math.max(dc, Math.abs(sum / n));
  }
  let sq = 0, cnt = 0;
  if (last > first) for (const x of chans) for (let i = first; i <= last; i++) {
    const v = x[i];
    if (Number.isFinite(v)) {
      sq += v * v;
      cnt++;
    }
  }
  // Momentary loudness: loudest 400 ms window, hop 100 ms (plain and K-weighted).
  const w = Math.round(0.4 * sr), hop = Math.round(0.1 * sr);
  const kw = chans.map((x) => kWeight(x, sr));
  let mom = 0, momK = 0;
  for (let s = 0; s + w <= n; s += hop) {
    let e = 0, k = 0;
    for (let c = 0; c < 2; c++) {
      const x = chans[c], y = kw[c];
      for (let i = s; i < s + w; i++) {
        e += x[i] * x[i];
        k += y[i] * y[i];
      }
    }
    mom = Math.max(mom, e / (2 * w));
    momK = Math.max(momK, k / w);
  }
  const ck = chans.map((x) => clicks(x, sr));
  const bw = Math.round(0.01 * sr);
  let body = 0;
  for (let s = 0; s + bw <= n; s += bw) {
    let m = 0;
    for (const x of chans) for (let i = s; i < s + bw; i++) m = Math.max(m, Math.abs(x[i]));
    if (m > peak * 0.0316) body += bw;
  }
  let end = 0;
  for (const x of chans) for (let i = Math.max(0, n - Math.round(0.05 * sr)); i < n; i++) end = Math.max(end, Math.abs(x[i]));
  const nodes = r.stats.map((s) => s.liveNodes);
  return {
    name,
    group,
    seconds: n / sr,
    peakDb: db(peak),
    rmsDb: db(Math.sqrt(sq / Math.max(1, cnt))),
    momentaryDb: db(Math.sqrt(mom)),
    lufsM: momK > 0 ? -0.691 + 10 * Math.log10(momK) : -200,
    activeS: last > first ? (last - first) / sr : 0,
    bodyS: body / sr,
    nan,
    clip,
    dcDb: db(dc),
    clicks: ck[0].count + ck[1].count,
    clickRatio: Math.max(ck[0].ratio, ck[1].ratio),
    endDb: db(end),
    nodesPeak: nodes.length ? Math.max(...nodes) : 0,
    nodesEnd: nodes.length ? nodes[nodes.length - 1] : 0,
    voicesPeak: r.stats.length ? Math.max(...r.stats.map((s) => s.voices)) : 0,
    renderMs: r.ms,
  };
}

/** BS.1770 K-weighting (pre-filter shelf + RLB high-pass), coefficients for 48 kHz. */
function kWeight(x: Float32Array, sr: number): Float32Array {
  const y = new Float32Array(x.length);
  if (sr !== 48000) {
    y.set(x);
    return y;
  }
  const stages = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621],
  ];
  let src: Float32Array = x;
  for (const [b0, b1, b2, a1, a2] of stages) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = o;
      y[i] = o;
    }
    src = y;
  }
  return y;
}

/**
 * A click is a sample-to-sample jump more than 10× the RMS of the jumps around it (±4 ms) and
 * above −54 dBFS. Smooth tones stay under ~1.5×, noise under ~4×; a hard onset of a 440 Hz sine
 * scores ~30.
 */
function clicks(x: Float32Array, sr: number): { count: number; ratio: number } {
  const n = x.length;
  const ps = new Float64Array(n + 1);
  for (let i = 1; i < n; i++) {
    const d = x[i] - x[i - 1];
    ps[i + 1] = ps[i] + d * d;
  }
  ps[1] = 0;
  const w = Math.round(0.004 * sr);
  let count = 0, ratio = 0, lastHit = -1e9;
  for (let i = 1; i < n; i++) {
    const a = Math.abs(x[i] - x[i - 1]);
    if (a < 2e-3) continue;
    const lo = Math.max(1, i - w), hi = Math.min(n, i + w + 1);
    const e = ps[hi] - ps[lo] - a * a;
    const rms = Math.sqrt(Math.max(0, e) / Math.max(1, hi - lo - 1));
    const q = a / (rms + 1e-5);
    if (q > ratio) ratio = q;
    if (q > 10 && i - lastHit > w) {
      count++;
      lastHit = i;
    }
  }
  return { count, ratio };
}

// ------------------------------------------------------------------ sequences (mirroring Flow)

const len = (s: Segment) => s.end - s.start;

/** The birth → appraisal → seal sequence exactly as src/stage/Flow.ts calls it. */
export function birthSequence(g: Grade): { seconds: number; script: Script } {
  const plan = birthPlan(g);
  const ignite = plan.reveal.start;
  const formLen = Math.max(len(plan.reveal), g >= 4 ? 5.4 : g >= 3 ? 4.8 : 4.2);
  const ap = ignite + formLen + 1.4;
  const sealAt = ap + 0.6 + 2.6 + 0.3;
  return {
    seconds: sealAt + 7,
    script: (e, at) => {
      at(0.2, () => {
        e.setMood('birth');
        e.podCharge(len(plan.charge), g);
      });
      const o = 0.2;
      at(o + plan.open.start, () => e.podUnlock());
      at(o + plan.open.start + 0.05, () => e.podBloom());
      at(o + plan.burst.start, () => e.dustSwirl(plan.condense.start - plan.burst.start));
      at(o + plan.condense.start, () => e.dustCondense(len(plan.condense)));
      at(o + ignite, () => e.ignite(g));
      at(o + ignite + 0.2, () => e.cool(formLen));
      at(o + ignite + formLen - 0.4, () => e.stinger(g));
      at(o + ap, () => e.setMood('appraisal'));
      at(o + ap + 0.6, () => e.scan(2.6));
      for (let i = 0; i < 7; i++) at(o + ap + 0.75 + (i * 2.6) / 7, () => e.tick(i));
      at(o + sealAt, () => e.seal(g));
    },
  };
}

/** Sealing into glass and flying to the museum (Flow.collect). */
export const sealSequence: Script = (e, at) => {
  at(0.2, () => e.setMood('appraisal'));
  at(0.3, () => e.resolve());
  const o = 1.5;
  at(o + 0.4, () => e.glassTrace(1));
  at(o + 1.2, () => e.glassGrow(1.4));
  at(o + 2.6, () => e.glassChime());
  at(o + 3.1, () => {
    e.whoosh(0.6, 2.4);
    e.setMood('museum');
    e.museumEnter();
  });
  at(o + 5.8, () => e.orbPlace());
};

/** Selling: dissolve, ~14 packets arriving, the payout chord (Flow.sell). */
export const sellSequence: Script = (e, at) => {
  at(0.2, () => e.setMood('observatory'));
  const arrivals = Array.from({ length: 14 }, (_, i) => 0.32 + 0.6 * Math.pow(i / 13, 0.85));
  const plan = sellPlan(arrivals);
  const o = 3;
  at(o + 0.05, () => e.dissolve(plan.stream.end));
  plan.arrivals.forEach((t, i) => at(o + t, () => e.coin(i)));
  at(o + plan.arrivals[plan.arrivals.length - 1] + 0.15, () => e.payoutEnd());
};

// ------------------------------------------------------------------ cases

const G: Grade[] = [0, 1, 2, 3, 4];
const one = (name: string, group: string, seconds: number, fn: (e: AudioEngine) => void): QaCase => ({
  name,
  group,
  seconds,
  script: (e, at) => at(0.2, () => fn(e)),
});
const moodCase = (m: Mood, seconds = 20, extra?: Script): QaCase => ({
  name: `mood.${m}`,
  group: 'music',
  seconds,
  script: (e, at) => {
    at(0.1, () => e.setMood(m, 3));
    extra?.(e, at);
  },
});

export function cases(): QaCase[] {
  const out: QaCase[] = [];
  for (const k of ['hover', 'tap', 'toggle', 'back', 'confirm', 'error', 'notification'] as const) out.push(one(`ui.${k}`, 'ui', 2.5, (e) => e.ui(k)));
  for (const g of G) out.push(one(`pod.charge.g${g}`, 'pod', 5, (e) => e.podCharge(len(birthPlan(g).charge), g)));
  out.push(one('pod.unlock', 'pod', 3, (e) => e.podUnlock()));
  for (const g of G) out.push(one(`pod.bloom.g${g}`, 'pod', 5, (e) => {
    e.lastGrade = g;
    e.podBloom();
  }));
  out.push(one('dust.swirl', 'dust', 7, (e) => e.dustSwirl(3.2)));
  out.push(one('dust.condense', 'dust', 6, (e) => e.dustCondense(2.4)));
  for (const g of G) out.push(one(`birth.ignite.g${g}`, 'birth', 7, (e) => e.ignite(g)));
  out.push(one('birth.cool', 'birth', 9, (e) => e.cool(4.5)));
  for (const g of G) out.push(one(`birth.stinger.g${g}`, 'stinger', 11, (e) => e.stinger(g)));
  out.push(one('appraisal.scan', 'appraisal', 6, (e) => e.scan(2.6)));
  out.push({ name: 'appraisal.ticks', group: 'appraisal', seconds: 5, script: (e, at) => { for (let i = 0; i < 8; i++) at(0.2 + i * 0.37, () => e.tick(i)); } });
  out.push({ name: 'appraisal.countTicks', group: 'appraisal', seconds: 3, script: (e, at) => { for (let i = 0; i < 25; i++) at(0.2 + i * 0.045, () => e.countTick()); } });
  out.push(one('appraisal.count', 'appraisal', 3.5, (e) => e.count(1.1)));
  for (const g of G) out.push(one(`appraisal.seal.g${g}`, 'appraisal', 7, (e) => e.seal(g)));
  out.push(one('glass.trace', 'glass', 5, (e) => e.glassTrace(1)));
  out.push(one('glass.grow', 'glass', 6, (e) => e.glassGrow(1.4)));
  out.push(one('glass.chime', 'glass', 8, (e) => e.glassChime()));
  out.push(one('glass.place', 'glass', 5, (e) => e.orbPlace()));
  out.push(one('sell.dissolve', 'sell', 8, (e) => e.dissolve(3.6)));
  out.push({ name: 'sell.coins', group: 'sell', seconds: 4, script: (e, at) => { for (let i = 0; i < 14; i++) at(0.2 + i * 0.115, () => e.coin(i)); } });
  out.push({ name: 'sell.coins40hz', group: 'sell', seconds: 4, script: (e, at) => { for (let i = 0; i < 60; i++) at(0.2 + i * 0.025, () => e.coin(i)); } });
  out.push(one('sell.payoutEnd', 'sell', 5, (e) => e.payoutEnd()));
  out.push(one('camera.whoosh.0.6', 'camera', 5, (e) => e.whoosh(0.6, 2.4)));
  out.push(one('camera.whoosh.1', 'camera', 5, (e) => e.whoosh(1, 2)));
  out.push(one('museum.enter', 'camera', 7, (e) => e.museumEnter()));
  out.push(one('museum.exit', 'camera', 6, (e) => e.museumExit()));
  out.push(one('museum.orbFocus', 'camera', 4, (e) => e.orbFocus()));
  out.push(one('progress.fanfare', 'progress', 7, (e) => e.unlockFanfare()));
  out.push(one('progress.milestone', 'progress', 6, (e) => e.milestone()));
  // Detector self-test: a bare oscillator switched on and off with no envelope MUST show clicks.
  out.push({ name: 'selftest.hardcut', group: 'selftest', seconds: 1.5, script: (e, at) => at(0.2, () => {
    // Cosine phase, so the onset jumps straight to the peak; a non-integer length cuts mid-cycle.
    const o = e.context.createOscillator();
    o.setPeriodicWave(e.context.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
    const g = e.context.createGain();
    g.gain.value = 0.2;
    o.frequency.value = 440;
    o.connect(g);
    g.connect(e.bus('sfx').dry);
    o.start(e.now());
    o.stop(e.now() + 0.50137);
  }) });
  out.push(moodCase('observatory'));
  out.push(moodCase('museum'));
  out.push(moodCase('appraisal', 20, (e, at) => at(6, () => e.resolve())));
  out.push(moodCase('birth'));
  out.push({ name: 'mood.crossfade', group: 'music', seconds: 30, script: (e, at) => {
    at(0.1, () => e.setMood('observatory'));
    at(8, () => e.setMood('museum'));
    at(16, () => e.setMood('appraisal'));
    at(20, () => e.resolve());
    at(23, () => e.setMood('silence'));
  } });
  for (const g of G) {
    const s = birthSequence(g);
    out.push({ name: `seq.birth.g${g}`, group: 'sequence', seconds: s.seconds, script: s.script });
  }
  out.push({ name: 'seq.seal', group: 'sequence', seconds: 14, script: sealSequence });
  out.push({ name: 'seq.sell', group: 'sequence', seconds: 12, script: sellSequence });
  for (const archetype of ['skyisles', 'ocean', 'comet', 'lava', 'binary', 'magnetar', 'cylinder', 'galaxy'] as const) {
    out.push({ name: `score.${archetype}`, group: 'score', seconds: 21, script: (e, at) => {
      const subject = { archetype, seed: 73 };
      at(.1, () => e.setMood('appraisal', 1.5, subject));
      at(1.2, () => e.resolve());
      at(8, () => e.setMood('explore', 2.2, subject));
      at(16, () => e.setMood('silence', 1.25));
    } });
  }
  out.push({ name: 'flight.passes', group: 'flight', seconds: 10, script: (e, at) => {
    const surfaces = ['water', undefined, 'lava', 'cloud', 'hull'] as const;
    for (let i = 0; i < 150; i++) {
      at(.1 + i / 20, () => e.setFlightSound({
        speed: .79, boost: .52, altitude: .06, bank: Math.sin(i * .17),
        atmospheric: .78, surface: surfaces[Math.floor(i / 30)],
      }));
    }
    at(7.6, () => e.setFlightSound(null));
  } });
  return out;
}

/** Run cases (all by default), one after another. */
export async function runQa(filter?: (c: QaCase) => boolean, onResult?: (m: Metrics) => void): Promise<Metrics[]> {
  const out: Metrics[] = [];
  for (const c of cases()) {
    if (filter && !filter(c)) continue;
    const m = analyze(c.name, c.group, await render(c.seconds, c.script));
    out.push(m);
    onResult?.(m);
  }
  return out;
}

// ------------------------------------------------------------------ long session

export interface SessionReport {
  seconds: number;
  coins: number;
  events: number;
  maxNodes: number;
  maxVoices: number;
  maxGroups: number;
  maxLayers: number;
  endNodes: number;
  endVoices: number;
  endGroups: number;
  nodesAt72: number;
  settledAt: number | null;
  /** liveNodes sampled every 5 s. */
  trace: number[];
  metrics: Metrics;
}

/** 60 s of abuse: 600 coins (40/s and 200/s), mood switching every 4 s, random effects; then 24 s to include the longest bell tails. */
export async function longSession(): Promise<SessionReport> {
  let coins = 0, events = 0;
  const moods: Mood[] = ['observatory', 'birth', 'appraisal', 'museum', 'observatory', 'silence'];
  const script: Script = (e, at) => {
    let k = 0;
    for (let t = 0.2; t < 60; t += 4) {
      const m = moods[k++ % moods.length];
      at(t, () => e.setMood(m));
      if (m === 'appraisal') at(t + 1.5, () => e.resolve());
    }
    for (let i = 0; i < 300; i++) at(5 + i * 0.025, () => (coins++, e.coin(i)));
    for (let i = 0; i < 300; i++) at(30 + i * 0.005, () => (coins++, e.coin(i)));
    const fx: ((e: AudioEngine, i: number) => void)[] = [
      (e) => e.ui('tap'), (e) => e.ui('hover'), (e, i) => e.tick(i % 9), (e) => e.countTick(), (e) => e.glassChime(),
      (e) => e.whoosh(0.7, 2), (e, i) => e.stinger((i % 5) as Grade), (e, i) => e.seal((i % 5) as Grade), (e) => e.podUnlock(),
      (e, i) => e.podCharge(1.2, (i % 5) as Grade), (e) => e.dustSwirl(3), (e) => e.dissolve(3), (e) => e.orbFocus(), (e) => e.count(1.1),
    ];
    let i = 0;
    for (let t = 0.5; t < 60; t += 0.3) {
      const n = i++;
      at(t, () => (events++, fx[n % fx.length](e, n)));
    }
    at(60, () => e.setMood('silence', 2));
  };
  const r = await render(84, script);
  const s = r.stats;
  const end = s[s.length - 1];
  return {
    seconds: 84,
    nodesAt72: s.find(x => x.t >= 71.89)!.liveNodes,
    settledAt: s.find(x => x.t >= 60 && !x.liveNodes && !x.groups && !x.voices)?.t ?? null,
    coins,
    events,
    maxNodes: Math.max(...s.map((x) => x.liveNodes)),
    maxVoices: Math.max(...s.map((x) => x.voices)),
    maxGroups: Math.max(...s.map((x) => x.groups)),
    maxLayers: Math.max(...s.map((x) => x.layers)),
    endNodes: end.liveNodes,
    endVoices: end.voices,
    endGroups: end.groups,
    trace: s.filter((_, i) => i % 50 === 49).map((x) => x.liveNodes),
    metrics: analyze('session.long', 'session', r),
  };
}
