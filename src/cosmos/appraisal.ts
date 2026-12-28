import type { AnchorTopic, BodyFamily } from '../bodies/BodyView';
import type { TraitDef } from './archetypes';
import {
  ATTRIBUTE_MUL_RANGE,
  ATTRIBUTE_SPREAD,
  DEFAULT_WEIGHTS,
  FAMILY_WEIGHTS,
  GRADE_BASE,
  PROVENANCE,
  SINGLE_TRAIT_RANGE,
  TRAIT_MUL_RANGE,
  VALUE_ATTRIBUTES,
  attributeCenter,
  niceRound,
  type ValueAttribute,
} from './economy';
import { emptyFeatures, type BodyFeatures } from './features';
import { PODS, isPodTier, type PodTier } from './pods';
import type { BodySpec, Grade } from './spec';

/**
 * The appraisal (鉴定): turns a body's measured features, grade, civilisation and traits into the
 * attributes on the appraisal card and a value in stardust. Pure and deterministic; every number
 * keeps the terms that produced it (for the card's pins and the value breakdown). The result is a
 * snapshot: it is stored with the body and never recomputed for saved bodies.
 */

export const APPRAISAL_VERSION = 1;

export const GRADE_NAMES = ['凡品', '良品', '珍品', '绝品', '孤品'] as const;
export const CIV_STAGES = ['无', '部落', '农耕', '工业', '行星', '轨道', '恒星'] as const;
export const SCALE_CLASSES = ['袖珍', '小型', '中型', '巨型', '超巨'] as const;
export const ATTRIBUTE_LABELS: Readonly<Record<ValueAttribute | 'traits' | 'value', string>> = {
  scale: '规模',
  ecology: '生态',
  civilization: '文明',
  minerals: '矿产',
  energy: '能源',
  traits: '特质',
  value: '估值',
};

/** Kardashev-like range per civilisation stage. */
const CIV_K: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.1, 0.3],
  [0.3, 0.5],
  [0.55, 0.8],
  [0.85, 1.1],
  [1.15, 1.5],
  [1.55, 2],
];

/** Radius range (km) that spans 袖珍 … 超巨 for each family (log scale). */
const SCALE_RANGE_KM: Readonly<Record<BodyFamily, readonly [number, number]>> = {
  terrestrial: [1500, 16000],
  giant: [18000, 120000],
  star: [5000, 3e7],
  structure: [5000, 3e8],
  anomaly: [10, 1e13],
};
const SCALE_BREAKS = [0.2, 0.45, 0.66, 0.86];

// --- Types -----------------------------------------------------------------------------------------

/** One input to an attribute, kept so the UI can say where a number came from. */
export interface AttributeTerm {
  /** Short Chinese label, e.g. 植被. */
  label: string;
  /** The BodyFeatures field (or extra key) it reads. */
  feature: string;
  /** Display string for the measured value, e.g. 31%. */
  shown: string;
  /** Share of the attribute's raw score contributed by this term. */
  contribution: number;
}

export interface ScoreAttribute {
  /** 0..100 */
  score: number;
  topic: AnchorTopic;
  /** e.g. 植被 31% · 宜居 64 */
  detail: string;
  terms: AttributeTerm[];
}

export interface ScaleAttribute {
  className: (typeof SCALE_CLASSES)[number];
  km: number;
  massEarths: number;
  temperatureK: number;
  /** e.g. 袖珍 · 3,400 km */
  text: string;
  /** Position within the family's size range, 0..1. */
  position: number;
  topic: AnchorTopic;
  detail: string;
}

export interface CivilizationAttribute {
  /** 0..6 */
  stage: number;
  name: (typeof CIV_STAGES)[number];
  /** Kardashev-like index 0.0..2.0 (two decimals). */
  k: number;
  topic: AnchorTopic;
  detail: string;
}

export interface Resource {
  id: string;
  name: string;
  /** How strongly the body shows it, 0..1. */
  presence: number;
}

export interface MineralAttribute extends ScoreAttribute {
  /** Up to two notable resources the body actually has. */
  resources: Resource[];
}

export interface AppraisedTrait {
  id: string;
  name: string;
  desc: string;
  valueMul: number;
  topic: AnchorTopic;
}

export interface ValueFactor {
  key: ValueAttribute;
  label: string;
  /** Attribute score 0..1 that went in, and the family's typical score it is compared with. */
  score: number;
  center: number;
  weight: number;
  /** Signed contribution to the attribute factor, as a fraction (0.08 = +8%). */
  pct: number;
}

export interface ValueBreakdown {
  grade: Grade;
  gradeName: string;
  base: number;
  /** Pod tier the body came from and its provenance multiplier. */
  provenance: { tier: PodTier; name: string; mul: number };
  factors: ValueFactor[];
  /** 1 + Σ pct, clamped. */
  attributeMul: number;
  traits: Array<{ id: string; name: string; mul: number }>;
  traitMul: number;
  /** base × provenance × attributeMul × traitMul before rounding. */
  raw: number;
  total: number;
}

export interface Appraisal {
  v: typeof APPRAISAL_VERSION;
  bodyId: string;
  family: BodyFamily;
  grade: Grade;
  scale: ScaleAttribute;
  ecology: ScoreAttribute;
  civilization: CivilizationAttribute;
  minerals: MineralAttribute;
  energy: ScoreAttribute;
  traits: AppraisedTrait[];
  /** Value in stardust ✦ (integer). */
  value: number;
  breakdown: ValueBreakdown;
  /** The (rounded) features this appraisal was computed from. */
  features: BodyFeatures;
}

/** One row of the appraisal card, in display order. */
export interface AppraisalRow {
  key: ValueAttribute | 'traits' | 'value';
  label: string;
  text: string;
  score?: number;
  topic: AnchorTopic;
  detail: string;
  trait?: string;
}

// --- Helpers ---------------------------------------------------------------------------------------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Soft saturation: 0 → 0, 1 → ~0.8, ∞ → 1. */
const sat = (x: number, k = 1.6) => 1 - Math.exp(-Math.max(0, x) * k);
const pct = (x: number) => `${Math.round(clamp01(x) * 100)}%`;
const round = (x: number, d: number) => {
  const m = 10 ** d;
  return Math.round(x * m) / m;
};

export function groupDigits(n: number): string {
  const s = String(Math.round(Math.abs(n)));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return (n < 0 ? '-' : '') + out;
}

const AU_KM = 1.496e8;
const LY_KM = 9.4607e12;

/** Radius for display: km with thousands separators, AU or light-years for enormous things. */
export function formatKm(km: number): string {
  if (km >= LY_KM * 1000) return `${groupDigits(sig3(km / LY_KM))} 光年`;
  if (km >= LY_KM * 0.05) return `${round(km / LY_KM, km >= LY_KM * 10 ? 0 : 1)} 光年`;
  if (km >= AU_KM * 0.2) return `${round(km / AU_KM, km >= AU_KM * 10 ? 0 : 2)} AU`;
  return `${groupDigits(km)} km`;
}

/** Round to 3 significant digits (km values on the card). */
function sig3(x: number): number {
  if (x <= 0 || !Number.isFinite(x)) return 0;
  const e = Math.floor(Math.log10(x)) - 2;
  const m = 10 ** e;
  return e >= 0 ? Math.round(x / m) * m : round(x, -e);
}

const COUNT_FIELDS = new Set(['settlements', 'moons', 'radiusKm', 'massEarths', 'temperatureK', 'luminosity']);

/** Clean and round features (4 decimals) so a stored snapshot reproduces the same appraisal. */
export function normalizeFeatures(raw: Partial<BodyFeatures> | null | undefined): BodyFeatures {
  const out = emptyFeatures();
  const src = (raw ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(out) as Array<keyof BodyFeatures>) {
    if (key === 'extra') continue;
    const v = src[key];
    let x = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    if (x < 0) x = 0;
    if (!COUNT_FIELDS.has(key)) x = Math.min(1, x);
    (out as unknown as Record<string, number>)[key] = key === 'radiusKm' || key === 'temperatureK' ? Math.round(x) : round(x, 4);
  }
  const extra = src.extra;
  if (extra && typeof extra === 'object') {
    const e: Record<string, number> = {};
    for (const [k, v] of Object.entries(extra as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) e[k] = round(v, 4);
    if (Object.keys(e).length > 0) out.extra = e;
  }
  return out;
}

function detailOf(terms: AttributeTerm[], fallback: string): string {
  const top = terms.filter((t) => t.contribution > 0.004).sort((a, b) => b.contribution - a.contribution).slice(0, 2);
  return top.length > 0 ? top.map((t) => `${t.label} ${t.shown}`.trim()).join(' · ') : fallback;
}

function scoreAttribute(topic: AnchorTopic, terms: AttributeTerm[], k: number, fallback: string): ScoreAttribute {
  let rawSum = 0;
  for (const t of terms) rawSum += t.contribution;
  const score = Math.round(sat(rawSum, k) * 100);
  const total = rawSum > 0 ? rawSum : 1;
  for (const t of terms) t.contribution = round(t.contribution / total, 3);
  return { score, topic, detail: detailOf(terms, fallback), terms };
}

const ex = (f: BodyFeatures, key: string): number | undefined => {
  const v = f.extra?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

/** 0 for bodies without a solid surface, 1 for rocky ones. */
const solidity = (f: BodyFeatures) => clamp01((f.landFraction + f.oceanFraction + f.iceFraction) * 1.5);

/** Exposed, unvegetated land (deserts, rock, regolith). */
const barrenLand = (f: BodyFeatures) => Math.max(0, f.landFraction - f.vegetation);

const lumIndex = (f: BodyFeatures) => (f.luminosity > 0 ? clamp01((Math.log10(f.luminosity) + 3) / 8) : 0);

// --- Attributes ------------------------------------------------------------------------------------

function scaleOf(spec: BodySpec, f: BodyFeatures): ScaleAttribute {
  const [lo, hi] = SCALE_RANGE_KM[spec.family] ?? [1500, 16000];
  const km = sig3(f.radiusKm);
  const position = km > 0 ? round(clamp01(Math.log(km / lo) / Math.log(hi / lo)), 3) : 0;
  let cls = 0;
  while (cls < SCALE_BREAKS.length && position >= SCALE_BREAKS[cls]) cls++;
  const className = SCALE_CLASSES[cls];
  const mass = f.massEarths;
  const stars = spec.archetype === 'galaxy' ? ex(f, 'stars') : undefined;
  const kg = spec.archetype === 'comet' || spec.archetype === 'cylinder' ? ex(f, 'massKg') : undefined;
  let massText = '';
  if (kg) massText = kg >= 1e15 ? `${sig3(kg / 1e15)} 万亿吨` : `${sig3(kg / 1e11)} 亿吨`;
  else if (stars) massText = `${sig3(mass / (332946 * 1e8))} 亿 M☉`;
  else if (mass > 0) massText = mass >= 1000 ? `${groupDigits(mass)} M⊕` : `${round(mass, mass < 10 ? 2 : 0)} M⊕`;
  const tempText = f.temperatureK > 0 ? `${groupDigits(f.temperatureK)} K` : '';
  return {
    className,
    km,
    massEarths: round(mass, 4),
    temperatureK: f.temperatureK,
    text: km > 0 ? `${className} · ${formatKm(km)}` : className,
    position,
    topic: 'scale',
    detail: [stars && `恒星 ${groupDigits(stars / 1e8)} 亿颗`, massText && `质量 ${massText}`, tempText && `温度 ${tempText}`].filter(Boolean).join(' · ') || '尺度未测',
  };
}

function ecologyOf(f: BodyFeatures): ScoreAttribute {
  const air = clamp01(f.atmosphere * 4);
  const water = f.oceanFraction > 0 ? clamp01(1 - Math.abs(f.oceanFraction - 0.6) / 0.6) * air : 0;
  const biomes = ex(f, 'biomes');
  const terms: AttributeTerm[] = [
    { label: '植被', feature: 'vegetation', shown: pct(f.vegetation), contribution: 0.42 * clamp01(f.vegetation / 0.35) },
    { label: '宜居', feature: 'habitability', shown: String(Math.round(f.habitability * 100)), contribution: 0.32 * f.habitability },
    { label: '群系', feature: 'biodiversity', shown: biomes !== undefined ? String(Math.round(biomes)) : pct(f.biodiversity), contribution: 0.18 * f.biodiversity },
    { label: '水体', feature: 'oceanFraction', shown: pct(f.oceanFraction), contribution: 0.1 * water },
  ];
  return scoreAttribute('ecology', terms, 1.9, '无生命迹象');
}

function civilizationOf(spec: BodySpec, f: BodyFeatures): CivilizationAttribute {
  let stage = Math.max(0, Math.min(6, Math.round(Number.isFinite(spec.civ) ? spec.civ : 0)));
  // Visible settlements on a body declared uncivilised still count as a first stage.
  if (stage === 0 && (f.settlements > 0 || f.artifice > 0.02)) stage = 1;
  const [lo, hi] = CIV_K[stage];
  const refine = clamp01(0.55 * sat(f.settlements / 8, 1.2) + 0.45 * f.artifice);
  const k = round(lo + (hi - lo) * refine, 2);
  const parts: string[] = [];
  if (f.settlements > 0) parts.push(`聚落 ${groupDigits(f.settlements)}`);
  if (f.artifice > 0.005) parts.push(`人工 ${pct(f.artifice)}`);
  const structures = ex(f, 'structures');
  if (parts.length < 2 && structures !== undefined && structures > 0) parts.push(`建筑 ${groupDigits(structures)}`);
  return {
    stage,
    name: CIV_STAGES[stage],
    k,
    topic: 'civilization',
    detail: parts.length > 0 ? parts.join(' · ') : stage > 0 ? '文明迹象隐微' : '无文明迹象',
  };
}

interface ResourceDef {
  id: string;
  name: string;
  presence(f: BodyFeatures): number;
}

/** Notable resources and how a body shows them. Extend freely: ids are stored in saves. */
export const RESOURCES: readonly ResourceDef[] = [
  { id: 'iron', name: '铁', presence: (f) => solidity(f) * (0.55 * f.relief + 0.45 * barrenLand(f) + 0.2 * f.volcanism) },
  { id: 'copper', name: '铜', presence: (f) => solidity(f) * (0.65 * f.volcanism + 0.25 * f.relief) * (f.oceanFraction > 0.05 ? 1.1 : 0.8) },
  { id: 'titanium', name: '钛', presence: (f) => solidity(f) * f.craters * (1 - 0.7 * f.atmosphere) * 1.15 },
  { id: 'rare-earth', name: '稀土', presence: (f) => solidity(f) * (0.5 * f.volcanism * f.relief + 0.45 * f.crystals + 0.3 * f.craters * f.relief) },
  { id: 'platinum', name: '铂', presence: (f) => solidity(f) * f.craters * (0.4 + f.relief) * 0.9 },
  { id: 'crystal', name: '晶石', presence: (f) => 1.3 * f.crystals },
  { id: 'ice', name: '冰晶', presence: (f) => 1.5 * f.iceFraction },
  { id: 'helium-3', name: '氦-3', presence: (f) => Math.max(0.95 * f.gasReserve, solidity(f) * f.craters * (1 - f.atmosphere) * 0.8) },
  { id: 'deuterium', name: '重氢', presence: (f) => Math.max(0.6 * f.oceanFraction, 0.8 * f.gasReserve, 0.45 * lumIndex(f)) },
  { id: 'exotic-matter', name: '奇异物质', presence: (f) => 1.5 * f.exotic },
];
const RESOURCE_MIN = 0.12;

function mineralsOf(f: BodyFeatures): MineralAttribute {
  const reliefPct = ex(f, 'reliefPct');
  const craterCount = ex(f, 'craterCount');
  const terms: AttributeTerm[] = [
    { label: '山地', feature: 'relief', shown: reliefPct !== undefined ? `起伏 ${round(reliefPct, 1)}%` : pct(f.relief), contribution: 0.34 * f.relief },
    { label: '陨坑', feature: 'craters', shown: craterCount !== undefined ? groupDigits(craterCount) : pct(f.craters), contribution: 0.24 * f.craters },
    { label: '晶体', feature: 'crystals', shown: pct(f.crystals), contribution: 0.42 * f.crystals },
    { label: '火山', feature: 'volcanism', shown: pct(f.volcanism), contribution: 0.22 * f.volcanism },
    { label: '裸岩', feature: 'landFraction', shown: pct(barrenLand(f)), contribution: 0.16 * barrenLand(f) * solidity(f) },
    { label: '冰层', feature: 'iceFraction', shown: pct(f.iceFraction), contribution: 0.12 * f.iceFraction },
    { label: '气体', feature: 'gasReserve', shown: pct(f.gasReserve), contribution: 0.34 * f.gasReserve },
    { label: '奇异', feature: 'exotic', shown: pct(f.exotic), contribution: 0.45 * f.exotic },
    { label: '星环', feature: 'rings', shown: pct(f.rings), contribution: 0.08 * f.rings },
  ];
  const attr = scoreAttribute('minerals', terms, 2.2, '矿藏贫瘠');
  const resources = RESOURCES.map((r) => ({ id: r.id, name: r.name, presence: round(clamp01(r.presence(f)), 3) }))
    .filter((r) => r.presence >= RESOURCE_MIN)
    .sort((a, b) => b.presence - a.presence || (a.id < b.id ? -1 : 1))
    .slice(0, 2);
  return { ...attr, resources };
}

function energyOf(f: BodyFeatures): ScoreAttribute {
  const lum = lumIndex(f);
  const terms: AttributeTerm[] = [
    { label: '光度', feature: 'luminosity', shown: f.luminosity > 0 ? `${f.luminosity >= 100 ? groupDigits(f.luminosity) : round(f.luminosity, 2)} L☉` : '', contribution: 1.05 * lum },
    { label: '地热', feature: 'volcanism', shown: pct(f.volcanism), contribution: 0.55 * f.volcanism },
    { label: '气体', feature: 'gasReserve', shown: pct(f.gasReserve), contribution: 0.7 * f.gasReserve },
    { label: '奇异', feature: 'exotic', shown: pct(f.exotic), contribution: 0.85 * f.exotic },
    { label: '风能', feature: 'clouds', shown: pct(f.clouds), contribution: 0.16 * f.clouds * clamp01(f.atmosphere * 2) },
    { label: '潮汐', feature: 'moons', shown: f.moons > 0 ? `卫星 ${Math.round(f.moons)}` : '', contribution: 0.05 * Math.min(4, f.moons) },
    { label: '巨构', feature: 'artifice', shown: pct(f.artifice), contribution: 0.3 * f.artifice * lum },
  ];
  return scoreAttribute('energy', terms, 1.8, '能量沉寂');
}

function traitsOf(spec: BodySpec, defs: readonly TraitDef[]): AppraisedTrait[] {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const out: AppraisedTrait[] = [];
  for (const id of spec.traits ?? []) {
    if (typeof id !== 'string' || out.some((t) => t.id === id)) continue;
    const def = byId.get(id);
    const mul = def && Number.isFinite(def.valueMul) ? Math.min(SINGLE_TRAIT_RANGE[1], Math.max(SINGLE_TRAIT_RANGE[0], def.valueMul)) : 1;
    out.push({ id, name: def?.name ?? id, desc: def?.desc ?? '', valueMul: round(mul, 3), topic: def?.topic ?? 'trait' });
  }
  return out;
}

// --- Appraise --------------------------------------------------------------------------------------

/**
 * Appraise a body. `traitDefs` are the declarations of its family's traits (unknown ids are kept
 * with a neutral multiplier). Deterministic: the same inputs always give the same appraisal.
 */
export function appraise(spec: BodySpec, features: Partial<BodyFeatures>, traitDefs: readonly TraitDef[] = [], opts: { tier?: PodTier } = {}): Appraisal {
  const tier: PodTier = isPodTier(opts.tier) ? opts.tier : 0;
  const f = normalizeFeatures(features);
  const g = Math.round(Number(spec.grade));
  const grade = (Number.isFinite(g) ? Math.max(0, Math.min(4, g)) : 0) as Grade;
  const scale = scaleOf(spec, f);
  const ecology = ecologyOf(f);
  const civilization = civilizationOf(spec, f);
  const minerals = mineralsOf(f);
  const energy = energyOf(f);
  const traits = traitsOf(spec, traitDefs);

  const scores: Record<ValueAttribute, number> = {
    ecology: ecology.score / 100,
    civilization: civilization.k / 2,
    minerals: minerals.score / 100,
    energy: energy.score / 100,
    scale: scale.position,
  };
  const weights = FAMILY_WEIGHTS[spec.family] ?? DEFAULT_WEIGHTS;
  const factors: ValueFactor[] = [];
  let sum = 0;
  for (const key of VALUE_ATTRIBUTES) {
    const weight = weights[key] ?? 0;
    if (weight <= 0) continue;
    const center = attributeCenter(spec.family, key);
    const p = round(ATTRIBUTE_SPREAD * weight * (scores[key] - center), 4);
    sum += p;
    factors.push({ key, label: ATTRIBUTE_LABELS[key], score: round(scores[key], 3), center: round(center, 3), weight, pct: p });
  }
  const attributeMul = round(Math.min(ATTRIBUTE_MUL_RANGE[1], Math.max(ATTRIBUTE_MUL_RANGE[0], 1 + sum)), 4);
  let traitMul = 1;
  for (const t of traits) traitMul *= t.valueMul;
  traitMul = round(Math.min(TRAIT_MUL_RANGE[1], Math.max(TRAIT_MUL_RANGE[0], traitMul)), 4);
  const base = GRADE_BASE[grade];
  const provenance = { tier, name: PODS[tier].name, mul: PROVENANCE[tier] };
  const raw = round(base * provenance.mul * attributeMul * traitMul, 2);
  const value = niceRound(raw);

  return {
    v: APPRAISAL_VERSION,
    bodyId: spec.id,
    family: spec.family,
    grade,
    scale,
    ecology,
    civilization,
    minerals,
    energy,
    traits,
    value,
    breakdown: {
      grade,
      gradeName: GRADE_NAMES[grade],
      base,
      provenance,
      factors,
      attributeMul,
      traits: traits.map((t) => ({ id: t.id, name: t.name, mul: t.valueMul })),
      traitMul,
      raw,
      total: value,
    },
    features: f,
  };
}

/** The appraisal card's rows in display order (规模, 生态, 文明, 矿产, 能源, 特质…, 估值). */
export function appraisalRows(a: Appraisal): AppraisalRow[] {
  const rows: AppraisalRow[] = [
    { key: 'scale', label: ATTRIBUTE_LABELS.scale, text: a.scale.text, topic: a.scale.topic, detail: a.scale.detail },
    { key: 'ecology', label: ATTRIBUTE_LABELS.ecology, text: String(a.ecology.score), score: a.ecology.score, topic: a.ecology.topic, detail: a.ecology.detail },
    {
      key: 'civilization',
      label: ATTRIBUTE_LABELS.civilization,
      text: `${a.civilization.name} · K ${a.civilization.k.toFixed(1)}`,
      score: Math.round(a.civilization.k * 50),
      topic: a.civilization.topic,
      detail: a.civilization.detail,
    },
    {
      key: 'minerals',
      label: ATTRIBUTE_LABELS.minerals,
      text: [String(a.minerals.score), ...a.minerals.resources.map((r) => r.name)].join(' · '),
      score: a.minerals.score,
      topic: a.minerals.topic,
      detail: a.minerals.detail,
    },
    { key: 'energy', label: ATTRIBUTE_LABELS.energy, text: String(a.energy.score), score: a.energy.score, topic: a.energy.topic, detail: a.energy.detail },
  ];
  for (const t of a.traits) rows.push({ key: 'traits', label: t.name, text: t.name, topic: t.topic, detail: t.desc, trait: t.id });
  rows.push({ key: 'value', label: ATTRIBUTE_LABELS.value, text: `✦ ${groupDigits(a.value)}`, score: a.value, topic: 'scale', detail: valueExplanation(a) });
  return rows;
}

/** One-line explanation of the value, e.g. 良品 ✦185 · 生态 +6% · 矿产 −3% · 星环 ×1.15. */
export function valueExplanation(a: Appraisal): string {
  const b = a.breakdown;
  const parts = [`${b.gradeName} ✦${groupDigits(b.base)}`];
  if (b.provenance && b.provenance.mul !== 1) parts.push(`出处${b.provenance.name} ×${b.provenance.mul}`);
  for (const f of b.factors) {
    const p = Math.round(f.pct * 100);
    if (p !== 0) parts.push(`${f.label} ${p > 0 ? '+' : '−'}${Math.abs(p)}%`);
  }
  for (const t of b.traits) if (t.mul !== 1) parts.push(`${t.name} ×${t.mul}`);
  return parts.join(' · ');
}
