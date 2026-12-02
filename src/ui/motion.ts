import { cssEase, DUR, EXIT_SCALE, type MotionEase } from '../stage/Timeline';

/**
 * Reduced motion, live: follows the system setting (prefers-reduced-motion) as it changes.
 * CSS handles the chrome; script reads `reducedMotion()` to calm camera flights, shakes, flashes,
 * prism/aberration bursts and count-ups.
 */
const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

export function reducedMotion(): boolean {
  return !!query?.matches;
}

/**
 * Animate an element with the motion tokens (Web Animations API; a new call on the same element
 * replaces the running one, so it is interruptible). Reduced motion keeps only the fade.
 */
export function animateIn(el: Element, from: Keyframe, dur: keyof typeof DUR = 'base', easing: MotionEase = 'standard'): Animation | null {
  if (typeof (el as HTMLElement).animate !== 'function') return null;
  const start: Keyframe = reducedMotion() ? { opacity: from.opacity ?? 0 } : from;
  for (const a of el.getAnimations()) a.cancel();
  return (el as HTMLElement).animate([start, {}], { duration: DUR[dur] * 1000, easing: cssEase(easing) });
}

/** Exit duration (ms) for a token. */
export function exitMs(dur: keyof typeof DUR = 'base'): number {
  return DUR[dur] * EXIT_SCALE * 1000;
}
