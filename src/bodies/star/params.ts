/**
 * Stars: render parameters, deterministic builders and measurements. Pure TypeScript (no DOM,
 * no Three) so `measure()` and the builders also run in Node.
 */
import { Rng, mixSeed } from '../../core/rng';
import type { BodyFeatures } from '../../cosmos/features';
import { emptyFeatures } from '../../cosmos/features';
import type { Grade } from '../../cosmos/spec';

export type StarKind = 'reddwarf' | 'yellowdwarf' | 'bluegiant' | 'whitedwarf' | 'pulsar' | 'binary' | 'magnetar';

export interface StarSpot {
  /** Degrees. */
  lat: number;
  lon: number;
  /** Penumbra radius, radians. */
  size: number;
}

/** A prominence (kind 0) or an arcade of coronal loops (kind 1) rooted on the surface. */
export interface StarArc {
  lat: number;
  lon: number;
  /** Angular distance between the footpoints, radians. */
  span: number;
  /** Orientation of the footpoint line, radians. */
  angle: number;
  /** Apex height in star radii. */
  height: number;
  width: number;
  strands: number;
  kind: 0 | 1;
}

export interface StarCompanion {
  tempK: number;
  /** Radius in body units. */
  size: number;
  orbit: number;
  speed: number;
  phase: number;
  incl: number;
}

export interface StarNebula {
  morphology?: 'ring' | 'catseye' | 'bipolar';
  radius: number;
  /** Bipolar lobes (0 round … 1.5 hourglass) and the pinched waist. */
  lobes: number;
  waist: number;
  axisTilt: number;
  axisAz: number;
  inner: string;
  mid: string;
  outer: string;
  halo: string;
  filaments: number;
  knots: number;
  seed: number;
}

export interface StarPulsar {
  /** Rotation period of the beams, seconds. */
  period: number;
  /** Angle between magnetic and spin axes, degrees. */
  magTilt: number;
  beamLen: number;
  beamWidth: number;
  beamColor: string;
  fieldLines: number;
  fieldColor: string;
  torus: number;
  torusColor: string;
  /** Period of visible plasma packets, seconds; old specimens use a steady beam. */
  packetPeriod?: number;
}

export interface StarBinary {
  variant: 'roche_stream' | 'contact_twins' | 'eclipse_pair';
  /** Centre-to-centre separation in body units. */
  sep: number;
  /** Secondary star radius in body units. */
  r2: number;
  kind2: 'reddwarf' | 'yellowdwarf' | 'bluegiant' | 'whitedwarf';
  temp2: number;
  colorTemp2: number;
  brightness2: number;
  coronaColor2: string;
  speed: number;
  phase: number;
  incl: number;
  /** Roche-lobe mass-transfer plasma stream strength (0..1). */
  stream: number;
  streamColor: string;
  /** Circumbinary glowing plasma torus strength (0..1). */
  haloRing: number;
  haloColor: string;
}

export interface MagnetarParams {
  variant: 'dipole' | 'braided' | 'crossed';
  /** Obliquity in radians, separately from the star's axial tilt. */
  obliquity: number;
  twist: number;
  loops: number;
  period: number;
  phase: number;
  height: number;
  ice: string;
  fire: string;
  seismic: number;
}

export interface StarRender {
  kind: StarKind;
  seed: number;
  tempK: number;
  /** Temperature used for the colour (stylised: dwarfs read warmer than their physics). */
  colorTemp: number;
  /** Photosphere radius in body units (1 for ordinary stars; tiny for compact stars). */
  radius: number;
  /** HDR level at the centre of the disc. */
  brightness: number;
  saturation: number;
  granScale: number;
  granAmt: number;
  limbDark: number;
  spin: number;
  /** Spin-axis tilt towards the viewer, degrees. */
  tilt: number;
  spots: StarSpot[];
  faculae: number;
  corona: number;
  /** Corona size in star radii. */
  coronaSize: number;
  streamers: number;
  coronaColor: string;
  arcs: StarArc[];
  arcColor: string;
  /** Flares per minute-ish rate (0 = none). */
  flares: number;
  companion: StarCompanion | null;
  nebula: StarNebula | null;
  pulsar: StarPulsar | null;
  magnetar?: MagnetarParams;
  jets: number;
  jetColor: string;
  magstorm: number;
  lumSolar: number;
  radiusKm: number;
  massEarths: number;
  /** Red-dwarf active latitudes, curved solar streamers and expanding giant winds. */
  activityBelt?: number;
  streamerBend?: number;
  windShells?: number;
  /** Binary star system companion & mass-transfer geometry (absent on single stars). */
  binary?: StarBinary | null;
}

export const STAR_TRAIT_IDS = ['flare', 'prominence', 'starspots', 'streamers', 'magstorm', 'companion', 'nebula', 'bipolar', 'knots', 'jets', 'windtorus', 'roche_stream', 'flux_rope', 'starquake', 'multipole', 'twisted_field'] as const;
export type StarTrait = (typeof STAR_TRAIT_IDS)[number];

const CANDIDATES: Record<StarKind, [StarTrait, number, Grade][]> = {
  reddwarf: [['flare', 3.5, 0], ['starspots', 3, 0], ['prominence', 1.5, 0], ['magstorm', 1.5, 1], ['companion', 1.4, 1]],
  yellowdwarf: [['starspots', 2.5, 0], ['prominence', 2.6, 0], ['flare', 2, 0], ['streamers', 1.6, 0], ['magstorm', 1.2, 1], ['companion', 1.5, 1]],
  bluegiant: [['streamers', 3, 0], ['prominence', 2.2, 0], ['flare', 1.5, 0], ['companion', 2, 0], ['magstorm', 1, 2]],
  whitedwarf: [['bipolar', 2.2, 1], ['knots', 1.8, 1], ['jets', 1.4, 2], ['companion', 1.3, 2]],
  pulsar: [['windtorus', 3, 0], ['jets', 3, 0], ['magstorm', 2, 0], ['companion', 1, 2]],
  magnetar: [['starquake', 3.3, 0], ['magstorm', 2.1, 0]],
  binary: [['roche_stream', 3.4, 0], ['flare', 2.2, 0], ['prominence', 2.0, 0], ['streamers', 2.0, 0], ['magstorm', 1.4, 1], ['jets', 1.2, 2]],
};

function pickTraits(rng: Rng, kind: StarKind, grade: Grade): StarTrait[] {
  const counts: [number, number][] = [[0, 1], [1, 1], [1, 2], [2, 3], [3, 4]];
  let [lo, hi] = counts[grade];
  const out: StarTrait[] = [];
  if (kind === 'whitedwarf' || kind === 'magnetar') {
    out.push(kind === 'whitedwarf' ? 'nebula' : 'flux_rope');
    lo = Math.max(0, lo - 1);
    hi = Math.max(0, hi - 1);
  }
  const n = rng.int(lo, hi);
  const pool = CANDIDATES[kind].filter(([, , g]) => g <= grade).map(([t, w]) => ({ t, w }));
  let picked = 0;
  while (picked < n && pool.length) {
    const total = pool.reduce((s, c) => s + c.w, 0);
    let x = rng.next() * total;
    let i = 0;
    for (; i < pool.length - 1; i++) {
      x -= pool[i].w;
      if (x <= 0) break;
    }
    out.push(pool[i].t);
    pool.splice(i, 1);
    picked++;
  }
  return out;
}

const SALT: Record<StarKind, number> = { reddwarf: 0x5d01, yellowdwarf: 0x5d02, bluegiant: 0x5d03, whitedwarf: 0x5d04, pulsar: 0x5d05, binary: 0x5d06, magnetar: 0x5d07 };
const SUN_T = 5772;
const R_SUN_KM = 696000;
const M_SUN_EARTHS = 333000;

const NEBULA_PALETTES: [string, string, string, string][] = [
  ['#4ad8ff', '#5af0a0', '#ff5a3a', '#ff2a4a'],
  ['#6ae0ff', '#a0ffd0', '#ff8a5a', '#d02a6a'],
  ['#5ab8ff', '#4af0c8', '#ffb04a', '#ff4a2a'],
  ['#9af0ff', '#c8a0ff', '#ff6aa8', '#ff3a5a'],
  ['#40ffd8', '#8af06a', '#ff4a4a', '#b02060'],
];

/** Deterministic star for (kind, seed, grade). */
export function buildStar(kind: StarKind, seed: number, grade: Grade): { render: StarRender; traits: StarTrait[] } {
  const rng = new Rng(mixSeed(seed, SALT[kind]));
  const traits = pickTraits(new Rng(mixSeed(seed, SALT[kind] + 11)), kind, grade);
  const has = (t: StarTrait) => traits.includes(t);
  const g01 = grade / 4;

  const r: StarRender = {
    kind,
    seed: seed >>> 0,
    tempK: 5800,
    colorTemp: 5800,
    radius: 1,
    brightness: 2.6,
    saturation: 1.15,
    granScale: 24,
    granAmt: 0.25,
    limbDark: 0.62,
    spin: rng.range(0.02, 0.045),
    tilt: rng.range(8, 22),
    spots: [],
    faculae: 0.5,
    corona: 1,
    coronaSize: 2.2,
    streamers: 0.45,
    coronaColor: '#ffe8c8',
    arcs: [],
    arcColor: '#ff7a5a',
    flares: 0,
    companion: null,
    nebula: null,
    pulsar: null,
    jets: 0,
    jetColor: '#9fd0ff',
    magstorm: 0,
    lumSolar: 1,
    radiusKm: R_SUN_KM,
    massEarths: M_SUN_EARTHS,
  };

  let rSun = 1;
  let mSun = 1;
  switch (kind) {
    case 'reddwarf':
      r.tempK = Math.round(rng.range(2700, 3800));
      rSun = rng.range(0.12, 0.6);
      mSun = rSun * rng.range(0.85, 1.05);
      r.colorTemp = r.tempK * 0.74;
      r.brightness = rng.range(1.45, 1.65);
      r.saturation = 1.6;
      r.granScale = rng.range(18, 24);
      r.granAmt = 0.26;
      r.limbDark = 0.72;
      r.coronaSize = rng.range(1.6, 1.8);
      r.streamers = 0.25;
      r.corona = 0.45;
      r.coronaColor = '#ffb08a';
      r.arcColor = '#ff4a2a';
      r.faculae = 0.3;
      break;
    case 'yellowdwarf':
      r.tempK = Math.round(rng.range(5100, 6300));
      rSun = rng.range(0.85, 1.25);
      mSun = Math.pow(rSun, 1.25) * rng.range(0.95, 1.05);
      r.colorTemp = r.tempK * 0.66;
      r.brightness = rng.range(1.45, 1.6);
      r.saturation = 1.65;
      r.granScale = rng.range(34, 44);
      r.granAmt = 0.26;
      r.limbDark = 0.64;
      r.coronaSize = rng.range(1.9, 2.2);
      r.streamers = 0.45;
      r.corona = 0.4;
      r.coronaColor = '#fff0d8';
      r.arcColor = '#ff6a4a';
      break;
    case 'bluegiant':
      r.tempK = Math.round(rng.range(15000, 32000));
      rSun = rng.range(5, 14);
      mSun = rng.range(8, 30);
      r.colorTemp = r.tempK;
      r.brightness = rng.range(1.7, 1.85);
      r.saturation = 1.9;
      r.granScale = rng.range(48, 56);
      r.granAmt = 0.14;
      r.limbDark = 0.5;
      r.coronaSize = rng.range(2.2, 2.6);
      r.streamers = 0.75;
      r.corona = 0.6;
      r.coronaColor = '#bcd8ff';
      r.arcColor = '#9a8aff';
      r.spin = rng.range(0.04, 0.07);
      break;
    case 'whitedwarf':
      r.tempK = Math.round(rng.range(30000, 110000));
      rSun = rng.range(0.009, 0.02);
      mSun = rng.range(0.5, 1.2);
      r.colorTemp = r.tempK;
      r.radius = rng.range(0.055, 0.075);
      r.brightness = 5.5;
      r.saturation = 0.55;
      r.granAmt = 0;
      r.limbDark = 0.3;
      r.coronaSize = 5;
      r.streamers = 0;
      r.corona = 1.2;
      r.coronaColor = '#dcecff';
      break;
    case 'magnetar': {
      const variant = rng.pick(['dipole', 'braided', 'crossed'] as const);
      if (variant === 'crossed') traits.push('multipole');
      if (variant === 'braided') traits.push('twisted_field');
      const [ice,fire] = rng.pick([
        ['#49e5ff','#ec367e'], ['#a4a1ff','#ff7328'],
        ['#53fece','#8145fb'], ['#64a4ff','#ff3951'],
      ]);
      r.tempK = Math.round(rng.range(1760000, 5730000));
      rSun = rng.range(10,14) / R_SUN_KM;
      mSun = rng.range(1.29,2.08);
      r.radius = rng.range(.346,.412);
      r.spin = rng.range(.135,.248);
      r.tilt = rng.range(-24,35);
      r.colorTemp = 22000;
      r.brightness = 2.3;
      r.granAmt = 0;
      r.coronaSize = 3.3;
      r.streamers = .26;
      r.corona = .76;
      r.coronaColor = ice;
      r.magstorm = has('magstorm') ? 1 : 0;
      r.magnetar = {
        variant, ice, fire, obliquity: rng.range(.28,.84),
        twist: (variant === 'braided' ? rng.range(2.4,3.55) : rng.range(.28,1.14)) * (rng.chance(.5) ? -1 : 1),
        loops: (variant === 'crossed' ? 8 : 5) + rng.int(0,2) + r.magstorm * 2,
        period: rng.range(6.17,10.1), phase: rng.range(0,Math.PI*2),
        height: rng.range(.99,1.16), seismic: has('starquake') ? rng.range(.81,1.19) : 0,
      };
      break;
    }
    case 'pulsar':
      r.tempK = Math.round(rng.range(600000, 1200000));
      rSun = rng.range(10, 14) / R_SUN_KM;
      mSun = rng.range(1.2, 2.1);
      r.colorTemp = 26000;
      r.radius = rng.range(0.06, 0.08);
      r.brightness = 6;
      r.saturation = 0.8;
      r.granAmt = 0;
      r.limbDark = 0.2;
      r.coronaSize = 6;
      r.streamers = 0;
      r.corona = 1.4;
      r.coronaColor = '#cfe0ff';
      r.tilt = 0;
      break;
    case 'binary': {
      const variant = rng.pick(['roche_stream', 'contact_twins', 'eclipse_pair'] as const);
      const bluePrimary = variant !== 'contact_twins' || rng.chance(0.5);
      r.tempK = Math.round(bluePrimary ? rng.range(14500, 26000) : rng.range(5400, 6600));
      rSun = bluePrimary ? rng.range(3.6, 8.5) : rng.range(1.0, 1.8);
      mSun = bluePrimary ? rng.range(5, 16) : rng.range(1.1, 2.2);
      r.colorTemp = bluePrimary ? r.tempK : r.tempK * 0.68;
      r.radius = variant === 'contact_twins' ? rng.range(0.45, 0.50) : rng.range(0.42, 0.50);
      r.brightness = bluePrimary ? rng.range(1.65, 1.8) : rng.range(1.45, 1.6);
      r.saturation = bluePrimary ? 1.85 : 1.65;
      r.granScale = bluePrimary ? rng.range(36, 44) : rng.range(28, 36);
      r.granAmt = bluePrimary ? 0.16 : 0.25;
      r.limbDark = bluePrimary ? 0.52 : 0.66;
      r.coronaSize = rng.range(2.0, 2.35);
      r.streamers = 0.55;
      r.corona = 0.52;
      r.coronaColor = bluePrimary ? '#b8d8ff' : '#ffecd0';
      r.arcColor = bluePrimary ? '#9aa4ff' : '#ff6844';
      r.spin = rng.range(0.05, 0.08);
      r.tilt = rng.range(18, 34);
      const kind2: StarBinary['kind2'] = variant === 'contact_twins'
        ? (bluePrimary ? 'yellowdwarf' : 'reddwarf')
        : (rng.chance(0.65) ? 'reddwarf' : 'yellowdwarf');
      const temp2 = Math.round(kind2 === 'reddwarf' ? rng.range(2900, 3800) : rng.range(4800, 6000));
      const r2 = variant === 'contact_twins' ? rng.range(0.39, 0.44) : rng.range(0.28, 0.36);
      const sep = variant === 'contact_twins'
        ? (r.radius + r2) * rng.range(0.90, 0.96)
        : variant === 'roche_stream'
          ? rng.range(1.14, 1.28)
          : rng.range(1.24, 1.38);
      const stream = variant === 'roche_stream' ? rng.range(0.86, 1.0) : variant === 'contact_twins' ? rng.range(0.52, 0.72) : (has('roche_stream') ? 0.45 : 0);
      const haloRing = variant === 'eclipse_pair' ? rng.range(0.75, 1.0) : (has('streamers') ? 0.35 : 0);
      r.binary = {
        variant,
        sep: Math.round(sep * 1000) / 1000,
        r2: Math.round(r2 * 1000) / 1000,
        kind2,
        temp2,
        colorTemp2: kind2 === 'reddwarf' ? temp2 * 0.74 : temp2 * 0.68,
        brightness2: kind2 === 'reddwarf' ? 1.55 : 1.5,
        coronaColor2: kind2 === 'reddwarf' ? '#ff9668' : '#ffe8c2',
        speed: rng.range(0.22, 0.36),
        phase: rng.range(0.35, 0.95),
        incl: rng.range(14, 28) * (rng.chance(0.5) ? 1 : -1),
        stream: Math.round(stream * 1000) / 1000,
        streamColor: bluePrimary ? '#ffad68' : '#ff7c52',
        haloRing: Math.round(haloRing * 1000) / 1000,
        haloColor: bluePrimary ? '#8fc4ff' : '#ffb478',
      };
      if (has('jets')) r.jets = 0.85;
      r.jetColor = bluePrimary ? '#a6d6ff' : '#ffd29a';
      break;
    }
  }
  r.radiusKm = Math.round(rSun * R_SUN_KM);
  r.massEarths = Math.round(mSun * M_SUN_EARTHS);
  r.lumSolar = Math.round(rSun * rSun * Math.pow(r.tempK / SUN_T, 4) * 1e4) / 1e4;

  // Spots (and active regions, where faculae, loops and flares live).
  const ordinary = kind === 'reddwarf' || kind === 'yellowdwarf' || kind === 'bluegiant' || kind === 'binary';
  if (ordinary && kind !== 'bluegiant') {
    const big = kind === 'reddwarf';
    const count = has('starspots') ? rng.int(5, 8) : rng.int(big ? 1 : 0, big ? 3 : 2);
    let regionLat = rng.range(10, 32) * (rng.chance(0.5) ? 1 : -1);
    let regionLon = rng.range(0, 360);
    for (let i = 0; i < count; i++) {
      if (i % 3 === 0 && i > 0) {
        regionLat = rng.range(8, 35) * (rng.chance(0.5) ? 1 : -1);
        regionLon = rng.range(0, 360);
      }
      const size = (big ? rng.range(0.1, 0.2) : rng.range(0.045, 0.09)) * (i % 3 === 0 ? 1.3 : 0.8) * (has('starspots') ? 1.15 : 1);
      r.spots.push({ lat: regionLat + rng.range(-5, 5), lon: regionLon + rng.range(-12, 12), size });
    }
    r.faculae = 0.4 + 0.4 * (has('starspots') ? 1 : 0);
  }

  // Prominences and loop arcades.
  const arcAt = (lat: number, lon: number, kind01: 0 | 1, scaleH: number) => {
    const loops = kind01 === 1;
    r.arcs.push({
      lat,
      lon,
      span: loops ? rng.range(0.08, 0.16) : rng.range(0.14, 0.3),
      angle: rng.range(0, Math.PI),
      height: (loops ? rng.range(0.06, 0.12) : rng.range(0.14, 0.3)) * scaleH,
      width: loops ? rng.range(0.006, 0.01) : rng.range(0.012, 0.022),
      strands: loops ? rng.int(5, 7) : rng.int(3, 5),
      kind: kind01,
    });
  };
  if (has('prominence') && ordinary) {
    const n = rng.int(3, 4) + (grade >= 3 ? 1 : 0);
    const lon0 = rng.range(0, 360);
    for (let i = 0; i < n; i++) arcAt(rng.range(-40, 40), lon0 + (360 / n) * i + rng.range(-20, 20), 0, kind === 'bluegiant' ? 1.25 : 1);
  }
  if (has('magstorm') && ordinary) {
    r.magstorm = 1;
    const n = Math.min(3, Math.max(1, Math.ceil(r.spots.length / 3)));
    for (let i = 0; i < n; i++) {
      const s = r.spots[i * 3];
      if (s) arcAt(s.lat, s.lon, 1, 1);
      else arcAt(rng.range(-30, 30), rng.range(0, 360), 1, 1);
    }
  }
  if (r.arcs.length > 7) r.arcs.length = 7;

  if (has('flare')) r.flares = kind === 'reddwarf' ? rng.range(0.8, 1) : rng.range(0.5, 0.8);
  if (has('streamers')) {
    r.streamers = Math.min(1.2, r.streamers + 0.45);
    r.coronaSize += 0.35;
  }
  if (has('companion')) {
    const hotter = kind === 'reddwarf' || kind === 'whitedwarf' || kind === 'pulsar';
    r.companion = {
      tempK: kind === 'reddwarf' ? rng.range(4800, 6200) : kind === 'bluegiant' ? rng.range(6500, 9000) : hotter ? rng.range(3000, 4300) : rng.range(3000, 4000),
      size: kind === 'whitedwarf' || kind === 'pulsar' ? rng.range(0.16, 0.22) : rng.range(0.16, 0.26),
      orbit: kind === 'whitedwarf' ? rng.range(1.55, 1.8) : kind === 'pulsar' ? rng.range(1.45, 1.7) : rng.range(2.4, 2.9),
      speed: rng.range(0.12, 0.2),
      phase: rng.range(0, Math.PI * 2),
      incl: rng.range(0.12, 0.35) * (rng.chance(0.5) ? 1 : -1),
    };
  }

  if (kind === 'whitedwarf') {
    const pal = rng.pick(NEBULA_PALETTES);
    const bipolar = has('bipolar');
    r.nebula = {
      radius: rng.range(1.0, 1.15),
      lobes: bipolar ? rng.range(0.85, 1.2) : rng.range(0.15, 0.45),
      waist: bipolar ? rng.range(0.35, 0.55) : rng.range(0, 0.15),
      axisTilt: rng.range(20, 60),
      axisAz: rng.range(-60, 60),
      inner: pal[0],
      mid: pal[1],
      outer: pal[2],
      halo: pal[3],
      filaments: 0.6 + 0.4 * g01,
      knots: has('knots') ? 1 : 0.15,
      seed: mixSeed(seed, 0x4eb1) % 1000,
    };
    if (has('jets')) r.jets = 1;
    r.jetColor = pal[0];
  }
  if (kind === 'pulsar') {
    r.pulsar = {
      period: rng.range(1.4, 2.4),
      magTilt: rng.range(35, 55),
      beamLen: rng.range(2.2, 2.6),
      beamWidth: rng.range(0.09, 0.13),
      beamColor: rng.pick(['#bfe0ff', '#d0c8ff', '#a8f0ff']),
      fieldLines: has('magstorm') ? 1 : 0.45,
      fieldColor: rng.pick(['#8ab8ff', '#b08aff', '#7ae0ff']),
      torus: has('windtorus') ? 1 : 0,
      torusColor: rng.pick(['#9ab8ff', '#c8a0ff', '#8ae8ff']),
    };
    r.magstorm = has('magstorm') ? 1 : 0;
    if (has('jets')) r.jets = 1;
    r.jetColor = '#a8d8ff';
  }
  addStarStructure(r, seed, has('bipolar'));
  return { render: r, traits };
}

function addStarStructure(r: StarRender, seed: number, bipolar: boolean): void {
  const rng = new Rng(mixSeed(seed, SALT[r.kind] + 0x64));
  switch (r.kind) {
    case 'reddwarf':
      r.activityBelt = rng.range(0.55, 0.85);
      break;
    case 'yellowdwarf':
      r.granScale *= 1.12;
      r.streamerBend = rng.range(0.75, 1.15);
      break;
    case 'bluegiant':
      r.windShells = rng.range(0.70, 0.95);
      break;
    case 'whitedwarf': {
      const neb = r.nebula!;
      neb.morphology = bipolar ? 'bipolar' : rng.chance(0.5) ? 'ring' : 'catseye';
      if (neb.morphology === 'ring') {
        neb.axisTilt = rng.range(22, 46);
        neb.axisAz = rng.range(-18, 18);
        neb.lobes = rng.range(0.04, 0.17);
        neb.waist = 0;
        [neb.inner, neb.mid, neb.outer, neb.halo] = ['#97f6ff', '#3ea8d6', '#cfab70', '#bd655b'];
      } else if (neb.morphology === 'catseye') {
        neb.axisTilt = rng.range(26, 52);
        neb.axisAz = rng.range(-45, 45);
        neb.lobes = rng.range(0.34, 0.52);
        neb.waist = rng.range(0.12, 0.2);
        [neb.inner, neb.mid, neb.outer, neb.halo] = ['#b9e6fd', '#a597e1', '#535eb5', '#db7893'];
      } else {
        neb.lobes = rng.range(0.92, 1.22);
        neb.waist = rng.range(0.48, 0.56);
        [neb.inner, neb.mid, neb.outer, neb.halo] = ['#ffdfab', '#78d0b2', '#e78455', '#872e6c'];
      }
      break;
    }
    case 'pulsar':
      r.pulsar!.packetPeriod = rng.range(0.90, 1.2);
      break;
  }
}

/** One translucent shell of a planetary nebula (colours as [hex, multiplier]). */
export interface NebulaShellDef {
  R: number;
  lobe: number;
  waist: number;
  noise: number;
  a: [string, number];
  b: [string, number];
  density: number;
  fil: number;
  knots: number;
  rim: number;
  delay: number;
  /** Only drawn for hero bodies. */
  heroOnly: boolean;
  flatten?: number;
  petals?: number;
}

/** The nebula's shells, inside out: teal OIII core, green/amber middle, red H-alpha rim, faint halo. */
export function nebulaShells(neb: StarNebula): NebulaShellDef[] {
  const L = neb.lobes;
  const W = neb.waist;
  const F = neb.filaments;
  if (neb.morphology === 'ring') {
    return [
      { R: 0.25, lobe: 0, waist: 0, noise: 0.06, a: [neb.inner, 0.7], b: [neb.mid, 0.45], density: 0.15, fil: 0.08, knots: 0, rim: 0.1, delay: 0, heroOnly: false, flatten: 0.68 },
      { R: 0.68, lobe: L, waist: 0, noise: 0.09, a: [neb.inner, 0.9], b: [neb.mid, 0.9], density: 0.40, fil: 0.3 * F, knots: neb.knots, rim: 0.05, delay: 0.05, heroOnly: false, flatten: 0.32 },
      { R: 0.92, lobe: 0, waist: 0, noise: 0.075, a: [neb.outer, 1], b: [neb.halo, 0.75], density: 0.31, fil: 0.32 * F, knots: neb.knots * 0.35, rim: 0.06, delay: 0.12, heroOnly: false, flatten: 0.27 },
      { R: 1.12, lobe: 0, waist: 0, noise: 0.075, a: [neb.halo, 0.45], b: [neb.outer, 0.32], density: 0.15, fil: 0.15, knots: 0, rim: 0.15, delay: 0.18, heroOnly: true, flatten: 0.45 },
    ];
  }
  const catseye = neb.morphology === 'catseye';
  return [
    { R: 0.36, lobe: L * 0.3, waist: 0, noise: 0.04, a: [neb.inner, 0.8], b: [neb.inner, 0.5], density: 0.4, fil: 0.1, knots: 0, rim: 0.6, delay: 0, heroOnly: false },
    { R: 0.62, lobe: L * 0.6, waist: W * 0.5, noise: 0.05, a: [neb.inner, 0.7], b: [neb.mid, 0.8], density: 0.3, fil: 0.26 * F, knots: neb.knots * 0.6, rim: 0.3, delay: 0.04, heroOnly: false, petals: catseye ? 0.22 : 0 },
    { R: 0.85, lobe: L * 0.85, waist: W, noise: 0.055, a: [neb.mid, 0.8], b: [neb.outer, 0.8], density: 0.24, fil: 0.36 * F, knots: neb.knots * 0.3, rim: 0.12, delay: 0.08, heroOnly: false, petals: catseye ? -0.14 : 0 },
    { R: 1.0, lobe: L, waist: W, noise: 0.06, a: [neb.outer, 0.85], b: [neb.halo, 0.85], density: 0.22, fil: 0.42 * F, knots: 0, rim: 0.05, delay: 0.12, heroOnly: false },
    { R: 1.07, lobe: L * 0.92, waist: W * 0.5, noise: 0.08, a: [neb.halo, 0.6], b: [neb.outer, 0.4], density: 0.09, fil: 0.12, knots: 0, rim: 0.25, delay: 0.16, heroOnly: true },
  ];
}

/** Largest radius any nebula shell reaches (lobe tips and noise included), body units. */
export function nebulaMaxRadius(neb: StarNebula): number {
  let m = 0;
  // Conservatively bound new shells, including the petal and noise offsets. Legacy specimens
  // keep their original framing as well as their shape.
  const noisePeak = neb.morphology ? 0.93 : 0.85;
  for (const s of nebulaShells(neb)) m = Math.max(m, s.R * neb.radius * (1 + 1.6 * s.lobe + Math.abs(s.petals ?? 0)) * (1 + noisePeak * s.noise));
  return m;
}

/** Body units that frame the star (corona, nebula, binary pair or beams). */
export function starExtent(r: StarRender): number {
  if (r.nebula) return nebulaMaxRadius(r.nebula);
  if (r.magnetar) return r.magnetar.height * 1.12;
  if (r.pulsar) return Math.max(r.pulsar.beamLen * 0.82, r.pulsar.torus > 0 ? 1.25 : 0);
  if (r.binary) {
    const b = r.binary;
    const reach = b.sep * 0.68 + Math.max(r.radius, b.r2) * 1.18;
    return Math.max(reach, b.haloRing > 0 ? 1.46 : 0);
  }
  return 1.35 + 0.18 * r.streamers;
}

export function measureStar(r: StarRender): BodyFeatures {
  const f = emptyFeatures();
  f.radiusKm = r.radiusKm;
  f.massEarths = r.massEarths;
  f.temperatureK = r.tempK;
  f.luminosity = r.lumSolar;
  f.volcanism = Math.min(1, r.flares * 0.6 + r.magstorm * 0.25 + r.arcs.length * 0.05 + (r.binary?.stream ?? 0) * 0.25);
  const exotic: Record<StarKind, number> = { reddwarf: 0.05, yellowdwarf: 0.04, bluegiant: 0.18, whitedwarf: 0.62, pulsar: 0.92, binary: 0.54, magnetar: 0.94 };
  f.exotic = Math.min(1, exotic[r.kind] + r.jets * 0.05 + r.magstorm * 0.04 + (r.companion ? 0.04 : 0) + (r.binary?.stream ? 0.08 : 0));
  if (r.magnetar) {
    f.exotic = Math.min(1, f.exotic + .044 * r.magnetar.seismic);
    f.extra = { fluxLoops: r.magnetar.loops, quakePeriod: r.magnetar.seismic > 0 ? r.magnetar.period : 0 };
  }
  f.moons = 0;
  f.gasReserve = r.kind === 'whitedwarf' || r.kind === 'pulsar' || r.kind === 'magnetar' ? 0.05 : Math.min(1, 0.4 + Math.log10(Math.max(r.massEarths / M_SUN_EARTHS, 0.05)) * 0.3 + 0.3);
  return f;
}
