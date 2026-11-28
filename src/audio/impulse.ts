/**
 * Generated buffers: loopable stereo noise and the shared space reverb's impulse response. Both
 * are seeded, so a session (and every offline QA render) sounds the same for the same seed.
 */
import { mulberry32 } from '../core/rng';
import { mtof } from './tuning';

export type NoiseColor = 'white' | 'pink' | 'brown';

/** Stereo noise, RMS ≈ 0.3, whose end crossfades into its start so it loops without a seam. */
export function makeNoise(ctx: BaseAudioContext, color: NoiseColor, seconds: number, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1024, Math.floor(seconds * sr));
  const x = Math.floor(0.05 * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const tmp = new Float32Array(n + x);
  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry32((seed * 7919 + ch * 104729 + color.length * 13) >>> 0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
    let mean = 0;
    for (let i = 0; i < n + x; i++) {
      const w = rnd() * 2 - 1;
      let y: number;
      if (color === 'white') y = w;
      else if (color === 'pink') {
        // Paul Kellet's refined pink filter.
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
        b6 = w * 0.115926;
      } else {
        br = (br + 0.02 * w) / 1.02;
        y = br;
      }
      tmp[i] = y;
      mean += y;
    }
    mean /= n + x;
    let sq = 0;
    for (let i = 0; i < n + x; i++) {
      tmp[i] -= mean;
      sq += tmp[i] * tmp[i];
    }
    const k = 0.3 / Math.sqrt(sq / (n + x) || 1);
    const data = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) data[i] = tmp[i] * k;
    for (let i = 0; i < x; i++) {
      const u = i / x;
      data[i] = (tmp[i] * u + tmp[n + i] * (1 - u)) * k;
    }
  }
  return buf;
}

/**
 * A long, dark, softly blooming space: decorrelated stereo noise in three bands with their own
 * decay times (lows ring longest, the top darkens fast and twinkles), a smooth onset instead of a
 * first reflection, and a faint sympathetic halo tuned to D major pentatonic so tails shimmer in
 * key. Energy is normalised to 1 per channel; the reverb return sets the level.
 */
export function makeSpaceIR(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const aLo = 1 - Math.exp((-2 * Math.PI * 380) / sr);
  const aMid = 1 - Math.exp((-2 * Math.PI * 2600) / sr);
  const rtLo = 4.8, rtMid = 3.7, rtHi = 1.25;
  const pre = 0.018, build = 0.085;
  const halo = [69, 71, 74, 76, 78, 81, 83, 86, 88];
  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry32((seed * 2654435761 + ch * 40503 + 17) >>> 0);
    const data = buf.getChannelData(ch);
    let lo = 0, mid = 0;
    const ph1 = rnd() * 6.28, ph2 = rnd() * 6.28;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = rnd() * 2 - 1;
      lo += aLo * (w - lo);
      const r1 = w - lo;
      mid += aMid * (r1 - mid);
      const hi = r1 - mid;
      const twinkle = 0.65 + 0.35 * Math.sin(t * 4.7 + ph1) * Math.sin(t * 1.9 + ph2);
      const bloom = 1 - 0.35 * Math.exp(-t / 0.12);
      let y =
        lo * Math.exp((-6.9078 * t) / rtLo) * 1.15 +
        mid * Math.exp((-6.9078 * t) / rtMid) * 0.85 * bloom +
        hi * Math.exp((-6.9078 * t) / rtHi) * 0.32 * twinkle;
      const u = (t - pre) / build;
      y *= t < pre ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
      data[i] = y;
    }
    // Sympathetic halo: slowly blooming sines in key (recursive oscillators, cheap).
    for (const m of halo) {
      const f = mtof(m) * (1 + (rnd() - 0.5) * 0.0006);
      const w = (2 * Math.PI * f) / sr;
      const c = 2 * Math.cos(w);
      const phase = rnd() * 6.28;
      let y1 = Math.sin(phase - w), y2 = Math.sin(phase - 2 * w);
      const amp = 0.016 * (0.7 + 0.6 * rnd());
      const rt = 2.8 + rnd() * 1.6;
      const start = Math.floor(pre * sr);
      for (let i = start; i < n; i++) {
        const y0 = c * y1 - y2;
        y2 = y1;
        y1 = y0;
        const t = i / sr;
        data[i] += amp * y0 * (1 - Math.exp(-(t - pre) / 0.3)) * Math.exp((-6.9078 * t) / rt);
      }
    }
    let e = 0;
    for (let i = 0; i < n; i++) e += data[i] * data[i];
    const k = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < n; i++) data[i] *= k;
    // Fade the last 60 ms to exact silence.
    const fade = Math.floor(0.06 * sr);
    for (let i = 0; i < fade; i++) data[n - 1 - i] *= i / fade;
  }
  return buf;
}

/** Transparent below ±0.75, then a tanh knee to a 0.97 ceiling (input range ±2). */
export function softLimitCurve(points = 4096): Float32Array<ArrayBuffer> {
  const c = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const s = ((i / (points - 1)) * 2 - 1) * 2;
    const a = Math.abs(s);
    const y = a < 0.75 ? a : 0.75 + 0.22 * Math.tanh((a - 0.75) / 0.22);
    c[i] = (Math.sign(s) * y) / 2;
  }
  return c;
}
