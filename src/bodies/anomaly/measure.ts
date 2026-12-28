import { emptyFeatures, type BodyFeatures } from '../../cosmos/features';
import type { BodySpec } from '../../cosmos/spec';
import type { BlackHoleParams, CometParams, GalaxyParams, NebulaParams, ProtoDiscParams, ShatteredParams } from './params';

/*
 * Appraisal features of anomalies, derived deterministically from the render parameters only
 * (no Three.js, runs in Node). Physical numbers are consistent with what is drawn: the disc
 * temperature with its colour, the luminosity with its brightness, jets and young stars add energy.
 */

const LY_KM = 9.4607e12;
const AU_KM = 1.496e8;
const SUN_EARTHS = 332946;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function measureAnomaly(spec: BodySpec): BodyFeatures {
  const r = spec.render as unknown as { kind?: string };
  const f = emptyFeatures();
  if (r.kind === 'blackhole') measureBlackHole(r as BlackHoleParams, spec.traits, f);
  else if (r.kind === 'shattered') measureShattered(r as ShatteredParams, spec.traits, f);
  else if (r.kind === 'nebula') measureNebula(r as NebulaParams, spec.traits, f);
  else if (r.kind === 'protodisc') measureProtoDisc(r as ProtoDiscParams, spec.traits, f);
  else if (r.kind === 'galaxy') measureGalaxy(r as GalaxyParams, f);
  else if (r.kind === 'comet') measureComet(r as CometParams, f);
  return f;
}

function measureGalaxy(p: GalaxyParams, f: BodyFeatures): void {
  f.radiusKm = p.radiusLy * LY_KM;
  // Stellar component only. A population dominated by low-mass stars.
  f.massEarths = p.stars * .46 * SUN_EARTHS;
  f.luminosity = p.stars * (.21 + .34 * p.activity);
  f.gasReserve = clamp01(.37 * p.dust + .33 * p.activity);
  f.exotic = clamp01(.63 + .16 * p.activity + (p.variant === 'tidal' ? .14 : 0));
  f.extra = { stars: p.stars, radiusLy: p.radiusLy, arms: p.variant === 'cartwheel' ? 0 : p.arms };
}

function measureComet(p: CometParams, f: BodyFeatures): void {
  f.radiusKm = p.radiusKm;
  const kg = (4 * Math.PI / 3) * (1000 * p.radiusKm) ** 3 * p.density;
  f.massEarths = kg / 5.9722e24;
  f.temperatureK = p.tempK;
  f.iceFraction = p.ice;
  f.landFraction = 1 - p.ice;
  f.relief = clamp01(.51 + p.waist * .66);
  f.craters = clamp01(p.pits.length / 32);
  const jets = p.pits.filter(pit => pit.jet > 0).length;
  f.gasReserve = clamp01(.15 + p.ice * .8 + jets * .029);
  f.exotic = clamp01(.32 + p.waist * .44 + .06 * p.fragments.length + .022 * jets);
  f.extra = { fragments: p.fragments.length, pits: p.pits.length, jets, massKg: Math.round(kg) };
}

function measureBlackHole(p: BlackHoleParams, traits: readonly string[], f: BodyFeatures): void {
  const m = p.massSolar;
  f.radiusKm = 2.953 * m;
  f.massEarths = m * SUN_EARTHS;
  // Inner-disc temperature falls with mass (T ∝ M^-1/4); the drawn colour temperature follows it.
  f.temperatureK = p.variant === 'wormhole' ? 2.7 : Math.round(2.2e7 * Math.pow(m / 10, -0.25) * (0.7 + 0.6 * p.temp));
  const discs = p.variant === 'wormhole' ? 0.02 : 1;
  f.luminosity = 3.2e4 * m * p.eddington * p.bright * discs * (1 + (p.jets > 0 ? 0.3 : 0));
  f.exotic = clamp01(0.86 + (p.variant === 'wormhole' ? 0.14 : 0) + (traits.includes('einstein_ring') ? 0.05 : 0) + p.quasar * 0.06);
  f.rings = p.variant === 'wormhole' ? 0 : 1;
  f.moons = p.companion ? 1 : 0;
  f.extra = {
    discInnerRs: Math.round((p.discIn / p.rs) * 100) / 100,
    discOuterRs: Math.round((p.discOut / p.rs) * 10) / 10,
    jets: p.jets > 0 ? 1 : 0,
    companion: p.companion ? 1 : 0,
  };
}

function measureShattered(p: ShatteredParams, traits: readonly string[], f: BodyFeatures): void {
  f.radiusKm = p.radiusKm;
  f.massEarths = p.massEarths;
  f.temperatureK = Math.round(p.crystal ? 900 + p.coreBright * 300 : 2600 + p.coreBright * 700);
  // Bare rock everywhere: land, a little ice on icy worlds, oceans long gone.
  f.landFraction = 0.82 - p.iceCaps * 0.18;
  f.iceFraction = p.iceCaps * 0.18;
  f.oceanFraction = 0;
  f.relief = 0.85;
  f.craters = 0.35;
  f.volcanism = clamp01(p.crystal ? 0.15 : 0.45 + (p.coreBright - 1.5) * 0.25 + (traits.includes('embers') ? 0.12 : 0));
  f.crystals = clamp01(p.crystal ? 0.92 : 0.12 + (traits.includes('fossil_sea') ? 0.1 : 0));
  f.exotic = clamp01(0.42 + p.spread * 0.35 + (p.crystal ? 0.15 : 0));
  f.luminosity = p.crystal ? 0 : 2e-4 * p.coreBright;
  f.rings = p.ring ? 1 : 0;
  f.extra = {
    fragments: p.chunks,
    rubble: p.rubble + (p.ring ? p.ring.rocks : 0),
  };
}

function measureNebula(p: NebulaParams, traits: readonly string[], f: BodyFeatures): void {
  f.radiusKm = p.radiusLy * LY_KM;
  f.massEarths = p.massSolar * SUN_EARTHS;
  f.temperatureK = Math.round(7000 + p.brightness * 2500);
  // Young O/B stars: luminosity grows steeply with the drawn brightness.
  f.luminosity = p.stars.reduce((s, st) => s + 1.2e4 * Math.pow(st.lum, 2.2), 0);
  f.gasReserve = clamp01(0.55 + p.density * 0.3);
  f.exotic = clamp01(0.45 + (traits.includes('hh_jets') ? 0.08 : 0) + (traits.includes('pillars') ? 0.06 : 0));
  f.atmosphere = 0;
  f.extra = {
    stars: p.stars.length,
    dust: Math.round(p.dust * 100) / 100,
  };
}

function measureProtoDisc(p: ProtoDiscParams, traits: readonly string[], f: BodyFeatures): void {
  f.radiusKm = Math.round(p.radiusAu * AU_KM);
  f.massEarths = Math.round(p.massSolar * SUN_EARTHS);
  f.temperatureK = p.starTemp;
  f.luminosity = Math.round(Math.pow(p.massSolar, 2.1) * p.brightness * 6.5 * 100) / 100;
  f.gasReserve = clamp01(0.68 + p.flare * 1.4);
  f.rings = 1;
  f.moons = p.gaps.length;
  f.exotic = clamp01(0.58 + p.gaps.length * 0.06 + (p.spiralArms > 0 ? 0.08 : 0) + (p.jetStrength > 0 ? 0.1 : 0) + (traits.includes('protoplanets') ? 0.06 : 0));
  f.volcanism = clamp01(0.3 + p.gaps.length * 0.14);
  f.extra = {
    gaps: p.gaps.length,
    radiusAu: p.radiusAu,
    jets: p.jetStrength > 0 ? 1 : 0,
  };
}
