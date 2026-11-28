/**
 * Suggested timings for the effect ceremonies, as pure samplers (time in seconds → every control).
 * The lead composes the real sequences (camera, audio, UI); these are the reference pacing used by
 * the fx lab and documented in docs/FX.md.
 */
import { clampGrade, easeInOutSine, saturate } from './palette';

export interface Segment {
  start: number;
  end: number;
}

export interface BirthPlan {
  grade: number;
  /** Total length until the dust has handed over to the formed body. */
  duration: number;
  charge: Segment;
  open: Segment;
  burst: Segment;
  disc: Segment;
  depart: Segment;
  condense: Segment;
  /** When the body's setReveal(0 → 1) should run (protobody cools into the body). */
  reveal: Segment;
  /** Dust opacity 1 → 0 while the body takes over. */
  dustFade: Segment;
  /** 孤品: a beat of silence and darkness before the burst (scene fade 0 → 1 → 0). */
  darkness: Segment | null;
}

export interface BirthSample {
  charge: number;
  open: number;
  burst: number;
  disc: number;
  depart: number;
  condense: number;
  reveal: number;
  dustOpacity: number;
  /** 0..1 darkness for postFX.transition.fade (孤品 only). */
  darkness: number;
  /** Grade-hint strength for the pod (rises through the charge). */
  hint: number;
}

const seg = (start: number, length: number): Segment => ({ start, end: start + length });
const progress = (s: Segment, t: number) => saturate((t - s.start) / Math.max(1e-6, s.end - s.start));

/**
 * Reference pacing per grade (DESIGN.md §8): commons are brisk, 绝品 trembles longer and orbits
 * slowly, 孤品 holds a beat of darkness before a long, prismatic burst. `speed` > 1 accelerates
 * everything (tap to speed up ×3, or the 简洁演出 setting).
 */
export function birthPlan(grade: number, speed = 1): BirthPlan {
  const g = clampGrade(grade);
  // Base pacing (珍品) and per-grade stretches.
  const k = [0.66, 0.8, 0.92, 1.0, 1.08][g];
  const chargeLen = [0.8, 1.0, 1.2, 1.9, 1.6][g];
  const discHold = [0.0, 0.3, 0.5, 1.4, 1.6][g];
  const dark = g === 4 ? 1.1 : 0;

  const charge = seg(0, chargeLen);
  const darkness = g === 4 ? seg(charge.end - 0.2, dark + 0.4) : null;
  const openStart = charge.end - 0.15 + dark;
  const open = seg(openStart, 1.7 * k);
  const burst = seg(openStart + 0.75 * k, 2.5 * k);
  const disc = seg(burst.start + 0.9 * k, 2.6 * k + discHold);
  const depart = seg(burst.start + 1.5 * k, 2.2 * k);
  const condense = seg(disc.end - 0.25 * k, 2.6 * k + (g >= 3 ? 0.4 : 0));
  const reveal = seg(condense.end - 0.55 * k, 2.6 * k);
  const dustFade = seg(condense.end - 0.25 * k, 1.1 * k);
  const plan: BirthPlan = { grade: g, duration: Math.max(reveal.end, dustFade.end), charge, open, burst, disc, depart, condense, reveal, dustFade, darkness };
  if (speed !== 1) {
    const s = 1 / Math.max(0.05, speed);
    for (const key of ['charge', 'open', 'burst', 'disc', 'depart', 'condense', 'reveal', 'dustFade', 'darkness'] as const) {
      const v = plan[key];
      if (v) {
        v.start *= s;
        v.end *= s;
      }
    }
    plan.duration *= s;
  }
  return plan;
}

export function sampleBirth(plan: BirthPlan, t: number, out: Partial<BirthSample> = {}): BirthSample {
  const o = out as BirthSample;
  o.charge = easeInOutSine(progress(plan.charge, t));
  o.open = progress(plan.open, t);
  o.burst = progress(plan.burst, t);
  o.disc = progress(plan.disc, t);
  o.depart = progress(plan.depart, t);
  o.condense = progress(plan.condense, t);
  o.reveal = progress(plan.reveal, t);
  o.dustOpacity = 1 - easeInOutSine(progress(plan.dustFade, t));
  o.hint = easeInOutSine(progress(plan.charge, t)) * 0.85;
  if (plan.darkness) {
    const d = progress(plan.darkness, t);
    o.darkness = Math.sin(Math.PI * d) * 0.92;
  } else {
    o.darkness = 0;
  }
  return o;
}

export interface SellPlan {
  duration: number;
  dissolve: Segment;
  stream: Segment;
  /** Seconds (from the start of the sale) at which each stream packet arrives. */
  arrivals: number[];
}

/**
 * Selling: the body lets go rim-first, then the dust streams to the balance. Pass the stardust's
 * `streamArrivals()` to get tick times in seconds.
 */
export function sellPlan(streamArrivals: readonly number[], speed = 1): SellPlan {
  const s = 1 / Math.max(0.05, speed);
  const dissolve = { start: 0, end: 1.7 * s };
  const stream = { start: 0.7 * s, end: 3.6 * s };
  const arrivals = streamArrivals.map((u) => stream.start + u * (stream.end - stream.start));
  return { duration: stream.end + 0.2 * s, dissolve, stream, arrivals };
}
