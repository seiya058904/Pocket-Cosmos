import type { BodyFamily } from '../bodies/BodyView';
import { Rng, mixSeed } from '../core/rng';
import type { ArchetypeDef } from './archetypes';
import { buildSpec } from './buildSpec';
import type { Catalog } from './catalog';
import { bodyName, catalogueCode } from './names';
import { PODS, drawGrade, effectiveOdds, nextPity, type PodTier } from './pods';
import type { BodySpec, Grade } from './spec';

/**
 * Rolling a discovery: tier → grade (with the hidden luck meter) → archetype → body → identity.
 * Fully deterministic per save: the roll seed is mix(save master seed, discovery index), so a
 * reload (or an imported backup) replays exactly the same body for the same opening.
 */

const SALT_GRADE = 0x6a7de1;
const SALT_ARCHETYPE = 0xa7c4e3;
const SALT_BODY = 0xb0d1e5;
const SALT_NAME = 0x7a3e51;

export function rollSeedFor(masterSeed: number, index: number): number {
  return mixSeed(masterSeed >>> 0, index >>> 0);
}

export interface RollContext {
  catalog: Catalog;
  /** The save's master seed. */
  masterSeed: number;
  /** 0-based discovery index (the save's discovery counter before this opening). */
  index: number;
  tier: PodTier;
  /** Luck meter per tier: consecutive openings without ≥珍品. */
  pity: readonly number[];
  /** Names already used in this save (for uniqueness). */
  isNameTaken?: (name: string) => boolean;
}

export interface RollOutcome {
  spec: BodySpec;
  tier: PodTier;
  index: number;
  rollSeed: number;
  /** Grade drawn from the odds (before falling back to a grade some loaded archetype has). */
  rolledGrade: Grade;
  grade: Grade;
  /** Luck meter after this opening. */
  pity: number[];
  /** The guarantee forced ≥珍品. */
  pityForced: boolean;
  /** Probability the soft luck meter added to ≥珍品 for this opening. */
  luckBoost: number;
}

export interface WeightedArchetype {
  def: ArchetypeDef;
  weight: number;
}

/** Mean total grade weight of a family's archetypes: normalises families with many or few archetypes. */
function familyNorms(catalog: Catalog): Map<BodyFamily, number> {
  const out = new Map<BodyFamily, number>();
  for (const fam of catalog.families) {
    let total = 0;
    for (const def of catalog.archetypesOf(fam.family)) for (const w of def.gradeWeights) total += w;
    out.set(fam.family, total / 5);
  }
  return out;
}

const normCache = new WeakMap<Catalog, Map<BodyFamily, number>>();

/**
 * Archetype weights for a tier and grade: the pod's family share × the archetype's tier bias ×
 * its grade weight, with each family's weights normalised by their mean so that a family's share
 * of a pod doesn't depend on how many archetypes it declares or the scale of its weights.
 */
export function archetypeWeights(catalog: Catalog, tier: PodTier, grade: Grade): WeightedArchetype[] {
  let norms = normCache.get(catalog);
  if (!norms) {
    norms = familyNorms(catalog);
    normCache.set(catalog, norms);
  }
  const pod = PODS[tier];
  const out: WeightedArchetype[] = [];
  for (const def of catalog.archetypes) {
    const share = pod.families[def.family] ?? 0;
    const bias = pod.archetypes[def.id] ?? 1;
    const norm = norms.get(def.family) ?? 0;
    const w = norm > 0 ? (share * bias * def.gradeWeights[grade]) / norm : 0;
    if (w > 0 && Number.isFinite(w)) out.push({ def, weight: w });
  }
  return out;
}

/**
 * Candidates for a grade, falling back when nothing loaded can appear at it: first the same grade
 * ignoring the pod's family shares, then the nearest lower grade, then the nearest higher one.
 */
export function candidatesFor(catalog: Catalog, tier: PodTier, grade: Grade): { grade: Grade; list: WeightedArchetype[] } {
  const order: Grade[] = [grade];
  for (let g = grade - 1; g >= 0; g--) order.push(g as Grade);
  for (let g = grade + 1; g <= 4; g++) order.push(g as Grade);
  for (const g of order) {
    const list = archetypeWeights(catalog, tier, g);
    if (list.length > 0) return { grade: g, list };
    // Outside the pod's usual pool, but better than nothing (e.g. only one family loaded).
    const any = catalog.archetypes.filter((d) => d.gradeWeights[g] > 0).map((def) => ({ def, weight: def.gradeWeights[g] }));
    if (any.length > 0) return { grade: g, list: any };
  }
  return { grade, list: [] };
}

function pickWeighted(list: readonly WeightedArchetype[], u: number): number {
  let total = 0;
  for (const c of list) total += c.weight;
  let x = u * total;
  for (let i = 0; i < list.length; i++) {
    x -= list[i].weight;
    if (x < 0) return i;
  }
  return list.length - 1;
}

/** Roll one discovery. Throws only if no loaded archetype can be built. */
export function rollBody(ctx: RollContext): RollOutcome {
  const { catalog, tier } = ctx;
  if (catalog.archetypes.length === 0) throw new Error('no body archetypes are loaded');
  const rollSeed = rollSeedFor(ctx.masterSeed, ctx.index);
  const luck = Math.max(0, Math.floor(ctx.pity[tier] ?? 0));

  const draw = effectiveOdds(tier, luck);
  const rolledGrade = drawGrade(draw.odds, new Rng(mixSeed(rollSeed, SALT_GRADE)).next());
  const { grade, list } = candidatesFor(catalog, tier, rolledGrade);

  const pickRng = new Rng(mixSeed(rollSeed, SALT_ARCHETYPE));
  const bodySeed = mixSeed(rollSeed, SALT_BODY);
  const pool = [...list];
  const code = catalogueCode(ctx.index);
  let spec: BodySpec | null = null;
  while (pool.length > 0 && !spec) {
    const i = pickWeighted(pool, pickRng.next());
    const def = pool[i].def;
    try {
      const built = buildSpec(def, bodySeed, grade, { id: `b${ctx.index + 1}-${bodySeed.toString(36)}`, code });
      // Round-trip through JSON so the in-memory body is exactly what a reload will see.
      spec = JSON.parse(JSON.stringify(built)) as BodySpec;
    } catch (err) {
      console.error(`Archetype "${def.id}" failed to build; trying another`, err);
      pool.splice(i, 1);
    }
  }
  if (!spec) throw new Error('every candidate archetype failed to build');

  spec.name = bodyName(spec.archetype, spec.family, mixSeed(rollSeed, SALT_NAME), ctx.isNameTaken);
  return {
    spec,
    tier,
    index: ctx.index,
    rollSeed,
    rolledGrade,
    grade: spec.grade,
    pity: nextPity(ctx.pity, tier, spec.grade),
    pityForced: draw.forced,
    luckBoost: draw.boost,
  };
}
