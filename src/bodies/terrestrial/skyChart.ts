import { mixSeed, Rng } from '../../core/rng';
import type { Grade } from '../../cosmos/spec';

export const SKY_STYLES = ['cloud_forest','blossom_falls','opal_roots','hanging_gardens'] as const;
export type SkyStyle = typeof SKY_STYLES[number];

/** Stored independently of the surface terrain. The cliff, fall and forest
 * all use this same frozen orientation and base radius in the spin frame. */
export interface SkyIsland {
  dir: [number,number,number];
  seed: number;
  radius: number;
  base: number;
  turn: number;
  depth: number;
  streams: number;
}

export interface SkyChart {
  style: SkyStyle;
  islands: SkyIsland[];
}

const fixed = (x: number) => Math.round(x*1e6)/1e6;
const tau = Math.PI*2;

export function buildSkyChart(seed: number, grade: Grade, style: SkyStyle): SkyChart {
  const rng = new Rng(mixSeed(seed,0x18ab));
  const count = (style === 'opal_roots' ? 19 : style === 'blossom_falls' ? 12 : 15) + grade;
  const islands: SkyIsland[] = [];
  // The first island has an outflow facing the arrival path. Select
  // later sites by maximum angular separation, not latitude bands.
  for (let i=0;i<count;i++) {
    const radius = i===0 ? .163 : i<=3 ? rng.range(.115,.144) : rng.range(.052,.112);
    let best = -Infinity;
    let dir: SkyIsland['dir'] = [0,0,1];
    for (let j=0;j<(i===0 ? 1 : 21);j++) {
      const y = i===0 ? rng.range(.24,.45) : rng.range(-.978,.978);
      const lon = i===0 ? rng.range(.04,.46) : rng.range(-Math.PI,Math.PI);
      const c = Math.sqrt(1-y*y);
      const x = Math.sin(lon)*c, z = Math.cos(lon)*c;
      let gap = 5;
      for (const it of islands) {
        const p = it.dir;
        const d = 2*(1.-p[0]*x-p[1]*y-p[2]*z);
        gap = Math.min(gap,d-(radius+it.radius)**2);
      }
      if (gap < best) continue;
      best = gap;
      dir = [fixed(x),fixed(y),fixed(z)];
    }
    const base = i===0 ? 1.265 : rng.range(1.178,1.281);
    const depth = Math.min(base-1.084,radius*rng.range(.71,1.38));
    islands.push({dir,seed:mixSeed(seed,0x2ca+i),radius:fixed(radius),base:fixed(base),
      turn:fixed(i===0 ? Math.PI : rng.range(0,tau)),depth:fixed(depth),
      streams: i===0 || style==='blossom_falls' ? rng.int(2,3) : rng.chance(.23) ? 0 : 1 });
  }
  return {style,islands};
}

/** Includes the tallest tree, crystal, rooftop and the curvature of the rim. */
export const skyCeiling = (isle: SkyIsland): number => isle.base + isle.radius*.82;

export function skyRadius(chart: SkyChart): number {
  return chart.islands.reduce((top,island)=>Math.max(top,skyCeiling(island)),1);
}

export function isSkyChart(value: unknown): value is SkyChart {
  const chart = value as SkyChart | null;
  if (!chart || !SKY_STYLES.includes(chart.style) || !Array.isArray(chart.islands)
      || !chart.islands.length || chart.islands.length > 48) return false;
  const inRange = (n: number,lo: number,hi: number) => Number.isFinite(n) && n>=lo && n<=hi;
  return chart.islands.every(s => s && Array.isArray(s.dir) && s.dir.length===3 && s.dir.every(Number.isFinite)
    && inRange(Math.hypot(...s.dir),.999,1.001) && Number.isInteger(s.seed) && inRange(s.seed,0,0xffffffff)
    && inRange(s.radius,.01,.32) && inRange(s.base,1.07,1.45) && inRange(s.depth,.01,.42)
    && Number.isFinite(s.turn) && Number.isInteger(s.streams) && inRange(s.streams,0,6));
}
