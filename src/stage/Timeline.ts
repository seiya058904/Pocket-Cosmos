/**
 * Scrubbable timelines for the game's sequences. Tweens are pure functions of the timeline's
 * time, so a sequence can be sped up (tap to hurry), skipped to the end, or scrubbed in the lab,
 * and always lands in the same state. Events fire once when time passes them going forward.
 */

export type Ease = (t: number) => number;

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

export const ease = {
  linear: (t: number) => t,
  inQuad: (t: number) => t * t,
  outQuad: (t: number) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t: number) => t * t * t,
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outQuart: (t: number) => 1 - Math.pow(1 - t, 4),
  outQuint: (t: number) => 1 - Math.pow(1 - t, 5),
  inOutQuint: (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2),
  inExpo: (t: number) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  outExpo: (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutExpo: (t: number) =>
    t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2,
  inSine: (t: number) => 1 - Math.cos((t * Math.PI) / 2),
  outSine: (t: number) => Math.sin((t * Math.PI) / 2),
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  /** Overshoot then settle (k ≈ 1.2–2). */
  outBack: (t: number, k = 1.70158) => 1 + (k + 1) * Math.pow(t - 1, 3) + k * Math.pow(t - 1, 2),
  /** Damped spring settle, for small UI feedback. */
  outSpring: (t: number) => 1 - Math.exp(-6.5 * t) * Math.cos(9.5 * t),
} satisfies Record<string, Ease | ((t: number, k?: number) => number)>;

/**
 * Motion tokens, shared with ui.css (`--dur-*`, `--ease-*`; tests/motion-tokens.test.ts keeps
 * them identical). Durations in seconds; exits run at EXIT_SCALE of the matching entrance.
 */
export const DUR = { instant: 0.12, quick: 0.2, base: 0.32, slow: 0.48, scene: 0.72 } as const;
export const EXIT_SCALE = 0.7;

/** Cubic-bezier control points of the easing tokens. */
export const EASE_CURVES = {
  /** expo-out: arrivals and most UI changes. */
  standard: [0.16, 1, 0.3, 1],
  /** quint-out: hero arrivals (cards, titles, sheets). */
  emphasized: [0.22, 1, 0.36, 1],
  /** Fast response followed by a quiet settle on exit. */
  exit: [0.3, 0.65, 0.8, 1],
  /** sine in-out: camera moves and continuous changes. */
  inout: [0.37, 0, 0.63, 1],
  /** small overshoot: press release and tiny feedback only. */
  spring: [0.34, 1.56, 0.64, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;

export type MotionEase = keyof typeof EASE_CURVES;

/** A CSS cubic-bezier as an easing function (Newton iterations on x, then y). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (u: number) => ((ax * u + bx) * u + cx) * u;
  const dx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i++) {
      const err = sx(u) - t;
      if (Math.abs(err) < 1e-6) break;
      const d = dx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= err / d;
    }
    // Bisection fallback for flat regions.
    if (Math.abs(sx(u) - t) > 1e-4) {
      let lo = 0;
      let hi = 1;
      u = t;
      for (let i = 0; i < 30; i++) {
        if (sx(u) < t) lo = u;
        else hi = u;
        u = (lo + hi) / 2;
      }
    }
    return ((ay * u + by) * u + cy) * u;
  };
}

/** The easing tokens as functions (identical curves to the CSS tokens). */
export const motion: Record<MotionEase, Ease> = {
  standard: cubicBezier(...EASE_CURVES.standard),
  emphasized: cubicBezier(...EASE_CURVES.emphasized),
  exit: cubicBezier(...EASE_CURVES.exit),
  inout: cubicBezier(...EASE_CURVES.inout),
  spring: cubicBezier(...EASE_CURVES.spring),
};

/** The easing token as a CSS string (for the Web Animations API). */
export function cssEase(name: MotionEase): string {
  return `cubic-bezier(${EASE_CURVES[name].join(', ')})`;
}

/** Map t from [a, b] to [0, 1] (clamped). */
export function span(t: number, a: number, b: number): number {
  return clamp01((t - a) / Math.max(1e-6, b - a));
}

/** A bump 0→1→0 over [a, b] with smooth ends. */
export function pulse(t: number, a: number, b: number): number {
  const x = span(t, a, b);
  return Math.sin(Math.PI * x);
}

interface TweenTrack {
  start: number;
  duration: number;
  fn: (p: number) => void;
  ease: Ease;
  /** Last value written, to avoid redundant calls. */
  last: number;
}

interface TimelineEvent {
  at: number;
  fn: () => void;
  fired: boolean;
}

export class Timeline {
  time = 0;
  /** Playback speed multiplier (the player can hurry a sequence). */
  speed = 1;
  private readonly tweens: TweenTrack[] = [];
  private readonly events: TimelineEvent[] = [];
  private readonly frames: Array<(t: number, dt: number) => void> = [];
  private readonly gates: Array<{ at: number; open: () => boolean }> = [];
  private end = 0;
  private finished = false;
  onFinish: (() => void) | null = null;

  get duration(): number {
    return this.end;
  }

  get done(): boolean {
    return this.finished;
  }

  /** Drive fn(easedProgress) between start and start + duration. */
  tween(start: number, duration: number, fn: (p: number) => void, e: Ease = ease.inOutSine): this {
    this.tweens.push({ start, duration: Math.max(1e-6, duration), fn, ease: e, last: Number.NaN });
    this.end = Math.max(this.end, start + duration);
    return this;
  }

  /** Fire fn once when the timeline passes `at`. */
  at(at: number, fn: () => void): this {
    this.events.push({ at, fn, fired: false });
    this.events.sort((a, b) => a.at - b.at);
    this.end = Math.max(this.end, at);
    return this;
  }

  /** Called every update with the timeline time (for continuous effects that aren't tweens). */
  every(fn: (t: number, dt: number) => void): this {
    this.frames.push(fn);
    return this;
  }

  /**
   * Hold the timeline at `at` until `open()` is true (e.g. wait for a body to finish generating
   * without delaying everything before that point).
   */
  gate(at: number, open: () => boolean): this {
    this.gates.push({ at, open });
    this.end = Math.max(this.end, at);
    return this;
  }

  /** True while a gate is holding the timeline. */
  get waiting(): boolean {
    return this.gates.some((g) => Math.abs(this.time - g.at) < 1e-6 && !g.open());
  }

  /** Extend the timeline's length without adding work (a held pause at the end). */
  hold(until: number): this {
    this.end = Math.max(this.end, until);
    return this;
  }

  /** Advance by real seconds (scaled by speed). Returns true when finished. */
  update(dt: number): boolean {
    if (this.finished) return true;
    const scaled = dt * this.speed;
    let next = this.time + scaled;
    for (const g of this.gates) if (this.time <= g.at && next > g.at && !g.open()) next = g.at;
    this.seek(next, next - this.time);
    if (this.time >= this.end) {
      this.finished = true;
      this.onFinish?.();
    }
    return this.finished;
  }

  /** Jump to time t, applying all tweens; events between the old and new time fire if moving forward. */
  seek(t: number, dt = 0): void {
    const prev = this.time;
    this.time = Math.max(0, Math.min(t, this.end));
    for (const tw of this.tweens) {
      const p = clamp01((this.time - tw.start) / tw.duration);
      // Skip tracks that haven't started and were never touched, so later tracks own their targets.
      if (this.time < tw.start && Number.isNaN(tw.last)) continue;
      if (p === tw.last) continue;
      tw.last = p;
      tw.fn(tw.ease(p));
    }
    if (this.time >= prev) {
      for (const ev of this.events) {
        if (!ev.fired && ev.at <= this.time) {
          ev.fired = true;
          ev.fn();
        }
      }
    }
    for (const f of this.frames) f(this.time, dt);
  }

  /**
   * Stop where it is without applying the end state (a newer sequence takes over from the current
   * values, so nothing snaps). Remaining events don't fire; onFinish is called with cancelled.
   */
  cancel(): void {
    if (this.finished) return;
    this.finished = true;
    this.cancelled = true;
    this.onFinish?.();
  }

  /** True when the timeline was stopped by cancel() rather than reaching its end. */
  cancelled = false;

  /** Run to the end immediately (fires remaining events). */
  finish(): void {
    if (this.finished) return;
    this.seek(this.end, 0);
    this.finished = true;
    this.onFinish?.();
  }
}
