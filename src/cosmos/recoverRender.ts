import type { BlackHoleParams, CometParams, GalaxyParams, NebulaParams, ProtoDiscParams, ShatteredParams } from '../bodies/anomaly/params';
import type { GiantRender } from '../bodies/giant/params';
import type { StarRender } from '../bodies/star/params';
import type { AldersonRender, CylinderRender, DysonRender, RingworldRender } from '../bodies/structure/params';
import { buildSkyChart, isSkyChart, SKY_STYLES, type SkyStyle } from '../bodies/terrestrial/skyChart';
import { DEFAULT_PARAMS } from '../planet/params';
import type { SaveData } from '../save/schema';
import type { Catalog } from './catalog';
import type { BodySpec } from './spec';

type Shape = Record<string, unknown>;

// An added required numeric parameter must participate in save recovery. Optional
// parameters keep their renderer defaults and never invalidate a historical specimen.
type RequiredNumbers<T> = { [Key in keyof T as T[Key] extends number ? Key : never]: true };

const GIANT_NUMBERS = Object.keys({
  seed: true, bandSeed: true, eqWidth: true, bandWidth: true, polarLat: true,
  contrast: true, turbulence: true, warp: true, stretch: true, scale: true,
  detail: true, wind: true, equatorJet: true, spin: true, tilt: true,
  tiltAz: true, hazeAmt: true, limbDark: true, festoons: true, cirrus: true,
  hexagon: true, aurora: true, lightning: true, thermal: true, hotspot: true,
  escape: true, escapeLen: true, radiusKm: true, massEarths: true, tempK: true,
} satisfies RequiredNumbers<GiantRender>);

const STAR_NUMBERS = Object.keys({
  seed: true, tempK: true, colorTemp: true, radius: true, brightness: true,
  saturation: true, granScale: true, granAmt: true, limbDark: true, spin: true,
  tilt: true, faculae: true, corona: true, coronaSize: true, streamers: true,
  flares: true, jets: true, magstorm: true, lumSolar: true, radiusKm: true,
  massEarths: true,
} satisfies RequiredNumbers<StarRender>);

const CYLINDER_NUMBERS = Object.keys({
  seed: true, radius: true, half: true, offset: true, sectors: true, aperture: true,
  ribs: true, spin: true, phase: true, roll: true, yaw: true, wing: true, cities: true,
  life: true, rivers: true, radiusKm: true, massKg: true, surfaceK: true,
} satisfies RequiredNumbers<CylinderRender>);

const DYSON_NUMBERS = Object.keys({
  seed: true, starScale: true, radius: true, completion: true, freq: true,
  windows: true, tilt: true, spin: true, drones: true, starlift: true,
  radiusKm: true, massEarths: true, surfaceK: true,
} satisfies RequiredNumbers<DysonRender>);

const RINGWORLD_NUMBERS = Object.keys({
  seed: true, starScale: true, radius: true, width: true, wallH: true,
  segments: true, built: true, tilt: true, spin: true, seaLevel: true,
  cloudCover: true, life: true, cities: true, drones: true, radiusKm: true,
  massEarths: true, surfaceK: true,
} satisfies RequiredNumbers<RingworldRender>);

const ALDERSON_NUMBERS = Object.keys({
  seed: true, starScale: true, radius: true, innerR: true, thickness: true,
  wallH: true, ribs: true, tiers: true, bobAmp: true, bobSpeed: true,
  tilt: true, spin: true, seaLevel: true, cloudCover: true, life: true,
  cities: true, drones: true, radiusKm: true, massEarths: true, surfaceK: true,
} satisfies RequiredNumbers<AldersonRender>);

const BLACK_HOLE_NUMBERS = Object.keys({
  massSolar: true, eddington: true, rs: true, discIn: true, discOut: true,
  tiltX: true, tiltZ: true, temp: true, bright: true, thick: true,
  turb: true, arms: true, beaming: true, spin: true, jets: true,
  jetLength: true, quasar: true,
} satisfies RequiredNumbers<BlackHoleParams>);

const SHATTERED_NUMBERS = Object.keys({
  genSeed: true, chunks: true, spread: true, coreR: true, coreBright: true,
  seaLevel: true, iceCaps: true, crystal: true, fossil: true, embers: true,
  rubble: true, radiusKm: true, massEarths: true,
} satisfies RequiredNumbers<ShatteredParams>);

const NEBULA_NUMBERS = Object.keys({
  density: true, dust: true, warp: true, freq: true, swirl: true,
  cavity: true, pillars: true, reflection: true, brightness: true, massSolar: true,
  radiusLy: true,
} satisfies RequiredNumbers<NebulaParams>);

const GALAXY_NUMBERS = Object.keys({
  seed: true, arms: true, winding: true, bar: true, phase: true, spin: true, tiltX: true,
  tiltZ: true, height: true, dust: true, activity: true, radiusLy: true, stars: true,
} satisfies RequiredNumbers<GalaxyParams>);

const COMET_NUMBERS = Object.keys({
  seed: true, waist: true, shear: true, ice: true, tilt: true, phase: true, spin: true,
  tail: true, bend: true, fan: true, radiusKm: true, density: true, tempK: true,
} satisfies RequiredNumbers<CometParams>);

const PROTODISC_NUMBERS = Object.keys({
  starTemp: true, discIn: true, discOut: true, flare: true, tiltX: true,
  tiltZ: true, spiralArms: true, gapCount: true, jetStrength: true, jetLen: true,
  brightness: true, massSolar: true, radiusAu: true,
} satisfies RequiredNumbers<ProtoDiscParams>);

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
  return finite(value, GIANT_NUMBERS) && palette(value.light, 1) && palette(value.dark, 1) && typeof value.polar === 'string'
    && positive(value.radiusKm) && objects(value.storms, storm)
    && (value.kind !== 'tempest' || (count(value.cells,1,7) && finite(value,['sprites'])
      && (value.storms as unknown[]).length >= (value.cells as number)
      && ['maelstrom','couplet','storm_train','sprites'].includes(value.variant as string)))
    && (value.companionClouds == null || objects(value.companionClouds, storm))
    && (value.waveK == null || vector(value.waveK, 2))
    && (value.rogue == null || (typeof value.rogue === 'number' && Number.isFinite(value.rogue)))
    && (value.variant == null || typeof value.variant === 'string')
    && objects(value.moons, (m) => positive(m.size) && positive(m.orbit) && finite(m, ['speed', 'phase', 'incl', 'node', 'icy']))
    && optional(value.rings, (r) => orbit(r) && finite(r, ['opacity', 'seed', 'narrow']));
}

function star(value: unknown): boolean {
  return record(value) && typeof value.kind === 'string' && finite(value, STAR_NUMBERS) && positive(value.radius) && positive(value.tempK)
    && objects(value.spots, (s) => finite(s, ['lat', 'lon', 'size']))
    && objects(value.arcs, (a) => count(a.strands, 1, 16) && finite(a, ['lat', 'lon', 'span', 'angle', 'height', 'width', 'kind']))
    && typeof value.coronaColor === 'string'
    && optional(value.companion, (c) => positive(c.size) && positive(c.orbit) && finite(c, ['tempK', 'speed', 'phase', 'incl']))
    && optional(value.nebula, (n) => positive(n.radius) && finite(n, ['lobes', 'waist', 'axisTilt', 'axisAz']))
    && (value.kind !== 'magnetar' || record(value.magnetar))
    && optional(value.magnetar, (m) => count(m.loops, 3, 18) && positive(m.period) && positive(m.height)
      && typeof m.ice === 'string' && typeof m.fire === 'string' && finite(m, ['twist','phase','obliquity','seismic']))
    && optional(value.pulsar, (p) => positive(p.period) && finite(p, ['magTilt', 'beamLen', 'beamWidth', 'fieldLines', 'torus']))
    && optional(value.binary, (b) =>
      positive(b.sep) && positive(b.r2) && positive(b.temp2) && positive(b.colorTemp2)
      && finite(b, ['speed', 'phase', 'incl', 'stream', 'haloRing', 'brightness2'])
      && typeof b.coronaColor2 === 'string' && typeof b.streamColor === 'string' && typeof b.haloColor === 'string');
}

function structure(value: Shape): boolean {
  if (value.kind === 'cylinder') {
    const p = value.palette;
    return finite(value,CYLINDER_NUMBERS) && positive(value.radius) && positive(value.half)
      && count(value.ribs, 2, 16) && count(value.sectors, 2, 8)
      && positive(value.aperture) && value.aperture < 1 && vector(value.noiseOff)
      && record(p) && ['name','inner','frame','glow','panel','sheen'].every(k => typeof p[k] === 'string');
  }
  if (!star(value.star) || (value.displayStar != null && !star(value.displayStar))
    || !record(value.palette) || typeof value.palette.frame !== 'string'
    || !objects(value.docks, (d) => finite(d, ['lon', 'lat', 'size']))
    || !positive(value.starScale) || !positive(value.radius) || !count(value.drones, 0, 256)
    || !optional(value.engine, (e) => vector(e.dir) && finite(e, ['mirrorAngle', 'plumeLen']))) return false;
  if (value.kind === 'dyson') {
    const variant = value.variant;
    return finite(value, DYSON_NUMBERS) && (variant === 'swarm' || variant === 'lattice' || variant === 'shell')
      && (variant !== 'swarm' || (Array.isArray(value.rings) && value.rings.length > 0 && value.rings.length <= 32))
      && objects(value.rings, (r) => positive(r.radius) && count(r.slots, 1, 1024) && count(r.fill, 0, r.slots)
        && finite(r, ['incl', 'node', 'speed', 'phase']))
      && objects(value.sails, (s) => count(s.shape, 0, 2) && finite(s, ['lon', 'lat', 'size', 'roll']))
      && vector(value.growFrom) && count(value.freq, 1, 16);
  }
  if (value.kind === 'alderson') {
    return finite(value, ALDERSON_NUMBERS) && palette(value.colors, 6) && vector(value.noiseOff)
      && positive(value.innerR) && (value.radius as number) > (value.innerR as number)
      && count(value.ribs, 1, 64) && count(value.tiers, 1, 8);
  }
  return value.kind === 'ringworld' && finite(value, RINGWORLD_NUMBERS) && palette(value.colors, 6) && vector(value.noiseOff)
    && positive(value.width) && count(value.segments, 3, 128) && count(value.built, 0, value.segments)
    && optional(value.shadow, (s) => count(s.count, 1, 32) && finite(s, ['radius', 'halfAngle', 'height', 'speed', 'phase']));
}

function anomaly(value: Shape): boolean {
  if (value.kind === 'blackhole') {
    return finite(value, BLACK_HOLE_NUMBERS) && orbit({ inner: value.discIn, outer: value.discOut }) && positive(value.rs)
      && vector(value.tint) && vector(value.noise) && vector(value.jetColor)
      && optional(value.companion, (c) => positive(c.orbit) && positive(c.radius) && positive(c.period) && vector(c.color) && finite(c, ['incl', 'phase']))
      && optional(value.lensedGalaxy, (g) => vector(g.color) && finite(g, ['offset', 'angle', 'bright']))
      && optional(value.wormhole, (w) => vector(w.rot) && vector(w.skyA) && vector(w.skyB));
  }
  if (value.kind === 'shattered') {
    const vectors = ['impact', 'coreColor', 'coreHot', 'crustLow', 'crustHigh', 'seabed',
      'rock', 'ice', 'strataA', 'strataB', 'strataC', 'glow'];
    return finite(value, SHATTERED_NUMBERS) && count(value.chunks, 4, 24) && count(value.rubble, 0, 256) && positive(value.coreR)
      && vectors.every((key) => vector(value[key]))
      && optional(value.ring, (r) => orbit(r) && count(r.rocks, 0, 2048) && finite(r, ['tiltX', 'tiltZ', 'dust']));
  }
  if (value.kind === 'nebula') {
    const stars = value.stars;
    return finite(value, NEBULA_NUMBERS) && ['cA', 'cB', 'cC', 'cDust', 'cRim', 'aniso', 'offset'].every((key) => vector(value[key]))
      && Array.isArray(stars) && stars.length > 0 && stars.length <= 16
      && objects(stars, (s) => vector(s.p) && vector(s.c) && positive(s.lum))
      && optional(value.jets, (j) => count(j.star, 0, stars.length - 1) && vector(j.dir) && vector(j.color) && positive(j.length));
  }
  if (value.kind === 'galaxy') {
    return finite(value, GALAXY_NUMBERS) && count(value.arms, 1, 24) && positive(value.height)
      && ['offset', 'bulge', 'disc', 'knots'].every(key => vector(value[key]))
      && ['grand', 'barred', 'cartwheel', 'tidal'].includes(String(value.variant));
  }
  if (value.kind === 'comet') {
    return finite(value, COMET_NUMBERS) && positive(value.tail) && positive(value.fan)
      && vector(value.axes) && (value.axes as number[]).every(positive)
      && vector(value.gas) && vector(value.ion) && vector(value.dust)
      && Array.isArray(value.pits) && count(value.pits.length, 1, 48)
      && objects(value.pits, p => finite(p, ['u', 'v', 'depth', 'jet']) && positive(p.width))
      && Array.isArray(value.fragments) && value.fragments.length <= 16
      && objects(value.fragments, f => vector(f.offset) && finite(f, ['speed']) && positive(f.size));
  }
  if (value.kind === 'protodisc') {
    return finite(value, PROTODISC_NUMBERS) && orbit({ inner: value.discIn, outer: value.discOut })
      && ['starColor', 'dustA', 'dustB', 'jetColor', 'noise'].every((key) => vector(value[key]))
      && objects(value.gaps, (g) => positive(g.r) && positive(g.width) && positive(g.planetSize) && finite(g, ['phase', 'speed']));
  }
  return false;
}

function hasResolvedRender({ family, archetype, render }: BodySpec): boolean {
  if (family === 'terrestrial') return planet(render) && (archetype !== 'skyisles' || isSkyChart(render.sky));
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
    if (spec.archetype === 'skyisles') {
      // The hanging islands and the surface survive independently.
      // Preserve a custom layout even if its partner was damaged.
      const old = spec.render;
      const validSky = isSkyChart(old.sky) ? old.sky : undefined;
      const variant = old.variant as SkyStyle;
      const style = validSky?.style ?? (SKY_STYLES.includes(variant) ? variant : render.variant as SkyStyle);
      const sky = validSky ?? buildSkyChart(spec.seed,spec.grade,style);
      if (planet(old)) {
        spec.render = { ...old, sky, variant: style };
        repairs.push('islands restored for ' + (spec.code || spec.id));
        continue;
      }
      render.sky = sky;
      render.variant = style;
    }
    if (!hasResolvedRender({ ...spec, render })) continue;
    spec.render = render;
    repairs.push('render restored for ' + (spec.code || spec.id));
  }
}
