/** Small easing helpers for the formation timelines (all pure functions of t). */

/** Position of t inside [a, b], clamped to 0..1. */
export const band = (t: number, a: number, b: number): number => (t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a));

/** Smoothstep of an already normalised value. */
export const smooth = (x: number): number => x * x * (3 - 2 * x);

/** Smootherstep (zero first and second derivatives at the ends). */
export const ease = (x: number): number => x * x * x * (x * (x * 6 - 15) + 10);
