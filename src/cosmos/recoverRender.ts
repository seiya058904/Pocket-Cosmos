import { DEFAULT_PARAMS } from '../planet/params';
import type { SaveData } from '../save/schema';
import type { Catalog } from './catalog';
import type { BodySpec } from './spec';

type Shape = Record<string, unknown>;

function record(value: unknown): value is Shape {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objects(value: unknown, check: (shape: Shape) => boolean): boolean {
  return Array.isArray(value) && value.every((shape) => record(shape) && check(shape));
}

function optional(value: unknown, check: (shape: Shape) => boolean): boolean {
  return value == null || (record(value) && check(value));
}

function palette(value: unknown, count: number): boolean {
  return Array.isArray(value) && value.length >= count && value.every((color) => typeof color === 'string');
}

function vector(value: unknown, size = 3): boolean {
  return Array.isArray(value) && value.length === size && value.every(Number.isFinite);
}

function finite(shape: Shape, keys: readonly string[]): boolean {
  return keys.every((key) => Number.isFinite(shape[key]));
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function count(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function planet(render: Shape): boolean {
  // The renderer accepts a resolved planet, a prototype params wrapper, or flat saved params.
  const params = record(render.planet) ? render.planet : record(render.params) ? render.params : render;
  if (Number.isFinite(params.size)) return true;
  const defaults = DEFAULT_PARAMS as unknown as Shape;
  return Object.entries(params).some(([key, value]) => {
    if (key === 'name' || key === 'seed' || key === 'preset' || !Object.hasOwn(defaults, key)) return false;
    return typeof value === 'number' ? Number.isFinite(value) && typeof defaults[key] === 'number'
      : typeof value === typeof defaults[key];
  });
}

function orbit(shape: Shape): boolean {
  return positive(shape.inner) && positive(shape.outer) && shape.outer > shape.inner;
}

function storm(shape: Shape): boolean {
  return finite(shape, ['lat', 'lon', 'size', 'aspect', 'twist', 'kind', 'drift']) && typeof shape.color === 'string';
}

function giant(value: Shape): boolean {
  return palette(value.light, 1) && palette(value.dark, 1) && typeof value.polar === 'string'
    && positive(value.radiusKm) && objects(value.storms, storm)
    && (value.companionClouds == null || objects(value.companionClouds, storm))
    && (value.waveK == null || vector(value.waveK, 2))
    && objects(value.moons, (m) => positive(m.size) && positive(m.orbit) && finite(m, ['speed', 'phase', 'incl', 'node', 'icy']))
    && optional(value.rings, (r) => orbit(r) && finite(r, ['opacity', 'seed', 'narrow']));
}

function star(value: unknown): boolean {
  return record(value) && typeof value.kind === 'string' && positive(value.radius) && positive(value.tempK)
    && objects(value.spots, (s) => finite(s, ['lat', 'lon', 'size']))
    && objects(value.arcs, (a) => count(a.strands, 1, 16) && finite(a, ['lat', 'lon', 'span', 'angle', 'height', 'width', 'kind']))
    && typeof value.coronaColor === 'string'
    && optional(value.companion, (c) => positive(c.size) && positive(c.orbit) && finite(c, ['tempK', 'speed', 'phase', 'incl']))
    && optional(value.nebula, (n) => positive(n.radius) && finite(n, ['lobes', 'waist', 'axisTilt', 'axisAz']))
    && optional(value.pulsar, (p) => positive(p.period) && finite(p, ['magTilt', 'beamLen', 'beamWidth', 'fieldLines', 'torus']));
}

function structure(value: Shape): boolean {
  if (!star(value.star) || (value.displayStar != null && !star(value.displayStar))
    || !record(value.palette) || typeof value.palette.frame !== 'string'
    || !objects(value.docks, (d) => finite(d, ['lon', 'lat', 'size']))
    || !positive(value.starScale) || !positive(value.radius) || !count(value.drones, 0, 256)
    || !optional(value.engine, (e) => vector(e.dir) && finite(e, ['mirrorAngle', 'plumeLen']))) return false;
  if (value.kind === 'dyson') {
    const variant = value.variant;
    return (variant === 'swarm' || variant === 'lattice' || variant === 'shell')
      && (variant !== 'swarm' || (Array.isArray(value.rings) && value.rings.length > 0 && value.rings.length <= 32))
      && objects(value.rings, (r) => positive(r.radius) && count(r.slots, 1, 1024) && count(r.fill, 0, r.slots)
        && finite(r, ['incl', 'node', 'speed', 'phase']))
      && objects(value.sails, (s) => count(s.shape, 0, 2) && finite(s, ['lon', 'lat', 'size', 'roll']))
      && vector(value.growFrom) && count(value.freq, 1, 16);
  }
  return value.kind === 'ringworld' && palette(value.colors, 6) && vector(value.noiseOff)
    && positive(value.width) && count(value.segments, 3, 128) && count(value.built, 0, value.segments)
    && optional(value.shadow, (s) => count(s.count, 1, 32) && finite(s, ['radius', 'halfAngle', 'height', 'speed', 'phase']));
}

function anomaly(value: Shape): boolean {
  if (value.kind === 'blackhole') {
    return orbit({ inner: value.discIn, outer: value.discOut }) && positive(value.rs)
      && vector(value.tint) && vector(value.noise) && vector(value.jetColor)
      && optional(value.companion, (c) => positive(c.orbit) && positive(c.radius) && positive(c.period) && vector(c.color) && finite(c, ['incl', 'phase']))
      && optional(value.lensedGalaxy, (g) => vector(g.color) && finite(g, ['offset', 'angle', 'bright']))
      && optional(value.wormhole, (w) => vector(w.rot) && vector(w.skyA) && vector(w.skyB));
  }
  if (value.kind === 'shattered') {
    const vectors = ['impact', 'coreColor', 'coreHot', 'crustLow', 'crustHigh', 'seabed',
      'rock', 'ice', 'strataA', 'strataB', 'strataC', 'glow'];
    return count(value.chunks, 4, 24) && count(value.rubble, 0, 256) && positive(value.coreR)
      && vectors.every((key) => vector(value[key]))
      && optional(value.ring, (r) => orbit(r) && count(r.rocks, 0, 2048) && finite(r, ['tiltX', 'tiltZ', 'dust']));
  }
  if (value.kind === 'nebula') {
    const stars = value.stars;
    return ['cA', 'cB', 'cC', 'cDust', 'cRim', 'aniso', 'offset'].every((key) => vector(value[key]))
      && Array.isArray(stars) && stars.length > 0 && stars.length <= 16
      && objects(stars, (s) => vector(s.p) && vector(s.c) && positive(s.lum))
      && optional(value.jets, (j) => count(j.star, 0, stars.length - 1) && vector(j.dir) && vector(j.color) && positive(j.length));
  }
  return false;
}

function hasResolvedRender({ family, archetype, render }: BodySpec): boolean {
  if (family === 'terrestrial') return planet(render);
  const value = family === 'anomaly' ? render : render[family];
  if (!record(value) || value.kind !== archetype) return false;
  if (family === 'giant') return giant(value);
  if (family === 'star') return star(value);
  if (family === 'structure') return structure(value);
  return anomaly(value);
}

/** Recover damaged render geometry from its original seed without replacing the saved specimen. */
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
