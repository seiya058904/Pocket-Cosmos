import * as THREE from 'three';

/** Appraisal grade 0..4 (凡品 良品 珍品 绝品 孤品), see DESIGN.md §3. */
export type FxGrade = 0 | 1 | 2 | 3 | 4;

const accents: string[] = [];

export function clampGrade(grade: number): FxGrade {
  return Math.max(0, Math.min(4, Math.round(grade))) as FxGrade;
}

/** Resolve the sRGB grade accent once for the 3D effects. The CSS paint uses the same token. */
export function gradeColor(grade: number): string {
  const index = clampGrade(grade);
  if (accents[index]) return accents[index];
  if (typeof document === 'undefined') return '#ede6d6';
  const color = getComputedStyle(document.documentElement).getPropertyValue(`--g${index}`).trim();
  if (color) accents[index] = color;
  return color || '#ede6d6';
}

/** Linear-RGB accent colour of a grade. */
export function gradeAccent(grade: number, target = new THREE.Color()): THREE.Color {
  return target.set(gradeColor(grade));
}

/**
 * Stardust colours per grade (DESIGN.md §8): `a` → `b` is the per-particle variation (and, for
 * 绝品/孤品, the shift over the sequence), `hot` is the white-hot colour of fresh or compressed dust.
 */
export interface DustPalette {
  a: string;
  b: string;
  hot: string;
  /** 1 = prismatic hue shift (孤品). */
  prism: number;
  /** How far the colour travels from a to b over the sequence (0 = per-particle variation only). */
  shift: number;
  /** Spiral arms in the accretion disc. */
  arms: number;
}

export const DUST_PALETTES: readonly DustPalette[] = [
  { a: '#cddcff', b: '#a9b6c6', hot: '#ffffff', prism: 0, shift: 0, arms: 2 },
  { a: '#86d4b4', b: '#d6f2e4', hot: '#f4fff9', prism: 0, shift: 0, arms: 2 },
  { a: '#78a8ff', b: '#c4d8ff', hot: '#f2f7ff', prism: 0, shift: 0, arms: 3 },
  { a: '#b991ff', b: '#f2c46d', hot: '#fff3e6', prism: 0, shift: 1, arms: 3 },
  { a: '#f2c46d', b: '#ffe6b0', hot: '#fffaf0', prism: 1, shift: 1, arms: 4 },
];

export const saturate = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const easeOutCubic = (x: number): number => 1 - Math.pow(1 - saturate(x), 3);
export const easeInCubic = (x: number): number => Math.pow(saturate(x), 3);
export const easeInOutSine = (x: number): number => 0.5 - 0.5 * Math.cos(Math.PI * saturate(x));
/** Ease out with a small overshoot (k = 1 is the classic back ease, ~10% overshoot). */
export const easeOutBack = (x: number, k = 1): number => {
  const c1 = 1.70158 * k;
  const y = saturate(x) - 1;
  return 1 + (c1 + 1) * y * y * y + c1 * y * y;
};
