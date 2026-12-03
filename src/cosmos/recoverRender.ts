import type { SaveData } from '../save/schema';
import type { Catalog } from './catalog';
import type { BodySpec } from './spec';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objects(value: unknown): boolean {
  return Array.isArray(value) && value.every(record);
}

function palette(value: unknown, count: number): boolean {
  return Array.isArray(value) && value.length >= count && value.every((color) => typeof color === 'string');
}

function vector(value: unknown): boolean {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function star(value: unknown): boolean {
  return record(value) && typeof value.kind === 'string' && Number.isFinite(value.radius)
    && objects(value.spots) && objects(value.arcs) && typeof value.coronaColor === 'string';
}

function hasResolvedRender({ family, archetype, render }: BodySpec): boolean {
  if (family === 'terrestrial') return true;
  const value = family === 'anomaly' ? render : render[family];
  if (!record(value) || value.kind !== archetype) return false;
  if (family === 'giant') {
    return palette(value.light, 1) && palette(value.dark, 1) && typeof value.polar === 'string'
      && objects(value.storms) && objects(value.moons) && Number.isFinite(value.radiusKm);
  }
  if (family === 'star') return star(value);
  if (family === 'structure') {
    if (!star(value.star) || (value.displayStar != null && !star(value.displayStar))
      || !record(value.palette) || typeof value.palette.frame !== 'string'
      || !objects(value.docks) || !Number.isFinite(value.radius)) return false;
    if (archetype === 'dyson') {
      return typeof value.variant === 'string' && objects(value.rings) && objects(value.sails)
        && vector(value.growFrom) && Number.isFinite(value.freq);
    }
    return archetype === 'ringworld' && palette(value.colors, 6)
      && vector(value.noiseOff) && Number.isInteger(value.segments);
  }
  if (archetype === 'blackhole') {
    return Number.isFinite(value.rs) && Number.isFinite(value.discOut)
      && vector(value.tint) && vector(value.noise) && vector(value.jetColor);
  }
  if (archetype === 'shattered') {
    const vectors = ['impact', 'coreColor', 'coreHot', 'crustLow', 'crustHigh', 'seabed',
      'rock', 'ice', 'strataA', 'strataB', 'strataC', 'glow'];
    return Number.isInteger(value.chunks) && vectors.every((key) => vector(value[key]));
  }
  if (archetype === 'nebula') {
    return ['cA', 'cB', 'cC', 'cDust', 'cRim', 'aniso', 'offset'].every((key) => vector(value[key]))
      && Array.isArray(value.stars)
      && value.stars.every((entry) => record(entry) && vector(entry.p) && vector(entry.c) && Number.isFinite(entry.lum));
  }
  return false;
}

/** Recover a missing render from its original seed without replacing the saved specimen. */
export function recoverSavedRenders(catalog: Catalog, data: SaveData, repairs: string[]): void {
  const specimens = data.pending ? [...data.collection, data.pending] : data.collection;
  for (const { spec } of specimens) {
    if (hasResolvedRender(spec)) continue;
    const archetype = catalog.archetype(spec.archetype);
    if (!archetype || archetype.family !== spec.family) continue;
    const { render } = archetype.build(spec.seed >>> 0, spec.grade);
    if (!hasResolvedRender({ ...spec, render })) continue;
    spec.render = render;
    repairs.push('render restored for ' + (spec.code || spec.id));
  }
}
