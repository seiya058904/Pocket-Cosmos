import { h, icon, ICONS, svgEl } from './dom';
import { reducedMotion } from './motion';

export const GRADE_NAMES = ['凡品', '良品', '珍品', '绝品', '孤品'] as const;
/** The single character carved into the appraisal seal. */
export const GRADE_CHARS = ['凡', '良', '珍', '绝', '孤'] as const;
/** The single source of the grade accents (the 3D effects read these; CSS gets --g0..--g4). */
export const GRADE_COLORS = ['#a9b6c6', '#86d4b4', '#78a8ff', '#b991ff', '#f2c46d'] as const;
/** Seal ink. */
export const CINNABAR = '#cf4436';

/** Publish the palette constants to CSS custom properties (called once at startup). */
export function applyPalette(root: HTMLElement = document.documentElement): void {
  GRADE_COLORS.forEach((c, i) => root.style.setProperty(`--g${i}`, c));
  root.style.setProperty('--cinnabar', CINNABAR);
}

export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function stardustAmount(n: number, cls = ''): HTMLElement {
  const el = h('span', { class: `stardust num ${cls}` });
  el.append(icon(ICONS.dust, 'glyph'), h('span', { class: 'amount-text', text: formatNumber(n) }));
  return el;
}

let sealId = 0;

/**
 * The appraisal seal: a cinnabar square seal with the grade character, carved and inked
 * (an SVG turbulence mask gives the uneven ink of a real impression).
 */
export function createSeal(grade: number): SVGSVGElement {
  const id = `seal-ink-${++sealId}`;
  const svg = svgEl('svg', { viewBox: '0 0 100 100', class: 'seal', role: 'img', 'aria-label': `鉴定：${GRADE_NAMES[grade] ?? ''}` });
  const filter = svgEl(
    'filter',
    { id, x: '-10%', y: '-10%', width: '120%', height: '120%' },
    // Sparse speckles of missing ink, not an all-over grain.
    svgEl('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.32', numOctaves: 2, seed: 7 + grade * 13, result: 'n' }),
    svgEl('feColorMatrix', { in: 'n', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5 3.35', result: 'm' }),
    svgEl('feComposite', { in: 'SourceGraphic', in2: 'm', operator: 'in' }),
  );
  const defs = svgEl('defs', {}, filter);
  const ink = svgEl('g', { filter: `url(#${id})`, fill: CINNABAR, class: 'ink' });
  // Outer border carved as a slightly irregular square frame.
  ink.append(
    svgEl('path', {
      d: 'M7 9 Q6 6 9 6 L91 7 Q94 7 94 10 L93 91 Q93 94 90 94 L10 93 Q6 93 7 90 Z M15 15 L85 14.5 L85.5 85 L14.5 85.5 Z',
      'fill-rule': 'evenodd',
    }),
  );
  const ch = svgEl('text', {
    x: 50,
    y: 52,
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    'font-size': 58,
    'font-family': "'STKaiti','KaiTi','Kaiti SC','Songti SC','SimSun',serif",
    'font-weight': 700,
  });
  ch.textContent = GRADE_CHARS[grade] ?? '';
  ink.append(ch);
  svg.append(defs, ink);
  return svg;
}

/**
 * A small instrument dial (a 220° arc with ticks and a needle). `set(v)` animates to v in 0..100.
 */
export class Dial {
  readonly el: HTMLElement;
  private readonly fill: SVGPathElement;
  private readonly needle: SVGLineElement;
  private readonly valueEl: HTMLElement;
  private value = 0;
  private raf = 0;
  private static readonly SWEEP = 220;
  private static readonly R = 26;

  constructor(caption: string) {
    const svg = svgEl('svg', { viewBox: '-37 -32 74 52' });
    const ticks = svgEl('g', { class: 'ticks' });
    for (let i = 0; i <= 10; i++) {
      const a = this.angle(i / 10);
      const r0 = Dial.R + 5;
      const r1 = Dial.R + (i % 5 === 0 ? 9 : 7);
      ticks.append(svgEl('line', { x1: Math.cos(a) * r0, y1: Math.sin(a) * r0, x2: Math.cos(a) * r1, y2: Math.sin(a) * r1 }));
    }
    svg.append(svgEl('path', { class: 'track', d: this.arc(0, 1) }), ticks);
    this.fill = svgEl('path', { class: 'fill', d: this.arc(0, 0.0001) });
    this.needle = svgEl('line', { class: 'needle', x1: 0, y1: 0, x2: 0, y2: 0 });
    svg.append(this.fill, this.needle, svgEl('circle', { cx: 0, cy: 0, r: 2, fill: 'currentColor' }));
    this.valueEl = h('span', { class: 'value num', text: '0' });
    this.el = h('div', { class: 'dial' }, svg, this.valueEl, h('span', { class: 'caption', text: caption }));
    this.draw(0);
  }

  private angle(t: number): number {
    const start = 90 + (360 - Dial.SWEEP) / 2;
    return ((start + Dial.SWEEP * t) * Math.PI) / 180;
  }

  private arc(t0: number, t1: number): string {
    const a0 = this.angle(t0);
    const a1 = this.angle(t1);
    const r = Dial.R;
    const large = (t1 - t0) * Dial.SWEEP > 180 ? 1 : 0;
    return `M ${Math.cos(a0) * r} ${Math.sin(a0) * r} A ${r} ${r} 0 ${large} 1 ${Math.cos(a1) * r} ${Math.sin(a1) * r}`;
  }

  private draw(v: number): void {
    const t = Math.max(0.0001, Math.min(1, v / 100));
    this.fill.setAttribute('d', this.arc(0, t));
    const a = this.angle(t);
    this.needle.setAttribute('x2', String(Math.cos(a) * (Dial.R - 6)));
    this.needle.setAttribute('y2', String(Math.sin(a) * (Dial.R - 6)));
    this.valueEl.textContent = String(Math.round(v));
  }

  /** Not applicable to this body: an empty, dimmed dial that reads 无. */
  setNA(na: boolean): void {
    this.el.classList.toggle('na', na);
    if (na) {
      cancelAnimationFrame(this.raf);
      this.value = 0;
      this.draw(0);
      this.valueEl.textContent = '无';
    }
  }

  /** Sweep to v (0..100) over `ms`; `onTick` fires as the needle passes each 10. */
  set(v: number, ms = 900, onTick?: (step: number) => void): void {
    cancelAnimationFrame(this.raf);
    const from = this.value;
    const to = Math.max(0, Math.min(100, v));
    this.value = to;
    if (ms <= 0 || reducedMotion()) {
      this.draw(to);
      return;
    }
    const t0 = performance.now();
    let lastStep = Math.floor(from / 10);
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - Math.pow(1 - p, 4);
      const cur = from + (to - from) * e;
      this.draw(cur);
      const s = Math.floor(cur / 10);
      if (s !== lastStep) {
        lastStep = s;
        onTick?.(s);
      }
      if (p < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
}

/** Count a number up in an element (tabular digits), calling onTick at most ~30 times. */
export function countUp(el: HTMLElement, to: number, ms: number, onTick?: () => void): () => void {
  if (ms <= 0 || reducedMotion()) {
    el.textContent = formatNumber(to);
    onTick?.();
    return () => {};
  }
  const t0 = performance.now();
  let raf = 0;
  let lastTick = 0;
  const step = () => {
    const p = Math.min(1, (performance.now() - t0) / ms);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = formatNumber(to * e);
    const now = performance.now();
    if (onTick && now - lastTick > 45 && p < 1) {
      lastTick = now;
      onTick();
    }
    if (p < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
