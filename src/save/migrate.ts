import type { BodyFamily } from '../bodies/BodyView';
import { appraise, type Appraisal } from '../cosmos/appraisal';
import type { RewardGrant } from '../cosmos/economy';
import { PODS, isPodTier, type PodTier } from '../cosmos/pods';
import type { BodySpec, Grade } from '../cosmos/spec';
import {
  SAVE_APP,
  SAVE_VERSION,
  emptyCodex,
  emptyStats,
  type CodexState,
  type CollectionItem,
  type HistoryEntry,
  type PendingDiscovery,
  type Quad,
  type RewardEntry,
  type SaveData,
  type Stats,
} from './schema';

/**
 * Loading old or damaged saves: `migrateSave` upgrades any known version step by step, and
 * `repairSave` validates every field, fixing what it can (clamping numbers, dropping broken
 * records, rebuilding derived state) and reporting what it changed. Nothing here throws for bad
 * input; only data that can't be a save at all is rejected.
 */

type Raw = Record<string, unknown>;
const isObj = (x: unknown): x is Raw => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
const int = (x: unknown, fallback = 0, min = 0, max = Number.MAX_SAFE_INTEGER): number => Math.min(max, Math.max(min, Math.floor(num(x, fallback))));
const str = (x: unknown, fallback = ''): string => (typeof x === 'string' ? x : fallback);
const FAMILIES: readonly BodyFamily[] = ['terrestrial', 'giant', 'star', 'structure', 'anomaly'];
const toTier = (x: unknown): PodTier => (isPodTier(x) ? x : 0);
const toGrade = (x: unknown): Grade => int(x, 0, 0, 4) as Grade;

// --- Version 1 (pre-release prototype format) -------------------------------------------------------

/** The prototype save layout, kept so early saves (and the migration path) stay loadable. */
export interface SaveV1 {
  version: 1;
  seed: number;
  stardust: number;
  pods: { near?: number; deep?: number; stellar?: number; singularity?: number };
  discovered: number;
  luck?: number[];
  museum: Array<{ spec: BodySpec; appraisal: Appraisal; at: number; tier?: number }>;
  pending?: { spec: BodySpec; tier: number; at: number; appraisal?: Appraisal | null } | null;
  sold?: Array<{ id: string; name: string; code: string; archetype: string; family?: string; grade: number; value: number; at: number }>;
  createdAt?: number;
}

function migrateV1(v1: Raw, now: number): Raw {
  const pods = isObj(v1.pods) ? v1.pods : {};
  const museum = Array.isArray(v1.museum) ? v1.museum.filter(isObj) : [];
  const sold = Array.isArray(v1.sold) ? v1.sold.filter(isObj) : [];
  const pending = isObj(v1.pending) ? v1.pending : null;
  const indexOf = (code: unknown) => Math.max(0, parseInt(str(code).replace(/\D/g, ''), 10) - 1 || 0);
  const history: Raw[] = [];
  const collection: Raw[] = museum.map((m) => {
    const spec = isObj(m.spec) ? m.spec : {};
    const at = num(m.at, now);
    history.push({ ...historyFrom(spec, toTier(m.tier), at), fate: 'kept', value: isObj(m.appraisal) ? num(m.appraisal.value) : undefined, keptAt: at });
    return { id: spec.id, index: indexOf(spec.code), tier: toTier(m.tier), spec, appraisal: m.appraisal, discoveredAt: at, acquiredAt: at };
  });
  for (const s of sold) {
    const at = num(s.at, now);
    history.push({
      id: str(s.id),
      index: indexOf(s.code),
      code: str(s.code),
      name: str(s.name),
      archetype: str(s.archetype),
      family: str(s.family, 'terrestrial'),
      grade: toGrade(s.grade),
      tier: 0,
      seed: 0,
      at,
      fate: 'sold',
      value: int(s.value),
      soldAt: at,
    });
  }
  let pendingOut: Raw | null = null;
  if (pending && isObj(pending.spec)) {
    const spec = pending.spec;
    const at = num(pending.at, now);
    history.push({ ...historyFrom(spec, toTier(pending.tier), at), fate: 'pending' });
    pendingOut = {
      id: spec.id,
      index: indexOf(spec.code),
      tier: toTier(pending.tier),
      spec,
      openedAt: at,
      pityForced: false,
      paid: 'pod',
      appraisal: isObj(pending.appraisal) ? pending.appraisal : null,
      appraisedAt: isObj(pending.appraisal) ? at : null,
    };
  }
  history.sort((a, b) => num(a.index) - num(b.index));
  const stats = emptyStats();
  stats.kept = collection.length;
  stats.sold = sold.length;
  stats.earned = sold.reduce((acc, s) => acc + int(s.value), 0);
  return {
    app: SAVE_APP,
    version: 2,
    createdAt: num(v1.createdAt, now),
    updatedAt: now,
    masterSeed: v1.seed,
    balance: v1.stardust,
    pods: [pods.near, pods.deep, pods.stellar, pods.singularity],
    discovered: v1.discovered,
    unlockedSeen: 0,
    pity: Array.isArray(v1.luck) ? v1.luck : [0, 0, 0, 0],
    pending: pendingOut,
    collection,
    history,
    stats,
    prefs: {},
  };
}

function historyFrom(spec: Raw, tier: PodTier, at: number): Raw {
  return {
    id: str(spec.id),
    index: Math.max(0, parseInt(str(spec.code).replace(/\D/g, ''), 10) - 1 || 0),
    code: str(spec.code),
    name: str(spec.name),
    archetype: str(spec.archetype),
    family: str(spec.family, 'terrestrial'),
    grade: toGrade(spec.grade),
    tier,
    seed: int(spec.seed, 0, 0, 0xffffffff),
    at,
  };
}

/** Upgrade a parsed save of any known version to the current layout (unvalidated). */
export function migrateSave(raw: unknown, now = Date.now()): { data: Raw; from: number } | { error: string } {
  if (!isObj(raw)) return { error: 'not-an-object' };
  let data: Raw = raw;
  const from = int(raw.version, 0);
  if (from > SAVE_VERSION) return { error: 'newer-version' };
  if (from < 1) return { error: 'unknown-version' };
  if (from === 1) data = migrateV1(data, now);
  // future: if (from <= 2) data = migrateV2(data, now); …
  return { data, from };
}

// --- Validation and repair ---------------------------------------------------------------------------

export function isBodySpec(x: unknown): x is BodySpec {
  if (!isObj(x)) return false;
  return (
    x.v === 1 &&
    typeof x.id === 'string' &&
    x.id.length > 0 &&
    typeof x.seed === 'number' &&
    typeof x.archetype === 'string' &&
    FAMILIES.includes(x.family as BodyFamily) &&
    typeof x.grade === 'number' && Number.isInteger(x.grade) &&
    x.grade >= 0 &&
    x.grade <= 4 &&
    typeof x.name === 'string' &&
    typeof x.code === 'string' &&
    Array.isArray(x.traits) &&
    x.traits.every((t) => typeof t === 'string') &&
    typeof x.civ === 'number' &&
    isObj(x.render)
  );
}

function storedBodySpec(value: unknown): BodySpec | null {
  if (isBodySpec(value)) return value;
  if (isObj(value) && !isObj(value.render) && FAMILIES.includes(value.family as BodyFamily)) {
    const spec = { ...value, render: {} };
    if (isBodySpec(spec)) return spec;
  }
  return null;
}

function isSavedValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isScore(value: unknown): value is Appraisal['ecology'] {
  return isObj(value) && Number.isFinite(value.score)
    && typeof value.topic === 'string' && typeof value.detail === 'string' && Array.isArray(value.terms);
}

function isScale(value: unknown): value is Appraisal['scale'] {
  return isObj(value) && typeof value.className === 'string' && Number.isFinite(value.km)
    && typeof value.text === 'string' && typeof value.topic === 'string' && typeof value.detail === 'string';
}

function isCivilization(value: unknown): value is Appraisal['civilization'] {
  return isObj(value) && Number.isInteger(value.stage) && Number.isFinite(value.k)
    && typeof value.name === 'string' && typeof value.topic === 'string' && typeof value.detail === 'string';
}

function isResource(value: unknown): value is Appraisal['minerals']['resources'][number] {
  return isObj(value) && typeof value.id === 'string' && typeof value.name === 'string' && Number.isFinite(value.presence);
}

function isTrait(value: unknown): value is Appraisal['traits'][number] {
  return isObj(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.desc === 'string' && typeof value.topic === 'string' && Number.isFinite(value.valueMul);
}

function isBreakdown(value: unknown): value is Appraisal['breakdown'] {
  return isObj(value) && typeof value.gradeName === 'string' && Number.isFinite(value.base)
    && Array.isArray(value.factors) && value.factors.every((f) => isObj(f) && typeof f.label === 'string' && Number.isFinite(f.pct))
    && Array.isArray(value.traits) && value.traits.every((t) => isObj(t) && typeof t.name === 'string' && Number.isFinite(t.mul));
}

export function isAppraisal(x: unknown): x is Appraisal {
  if (!isObj(x) || !isObj(x.minerals)) return false;
  const resources = x.minerals.resources;
  return (
    Number.isFinite(x.v) &&
    isSavedValue(x.value) &&
    isScale(x.scale) &&
    isScore(x.ecology) &&
    isCivilization(x.civilization) &&
    isScore(x.minerals) && Array.isArray(resources) && resources.every(isResource) &&
    isScore(x.energy) &&
    Array.isArray(x.traits) && x.traits.every(isTrait) &&
    isBreakdown(x.breakdown)
  );
}

/** Re-derive damaged readings from saved features while retaining usable readings and the price. */
function salvageAppraisal(spec: BodySpec, broken: unknown, tier: PodTier): Appraisal {
  const saved = isObj(broken) ? broken : {};
  const repaired = appraise(spec, isObj(saved.features) ? saved.features : {}, [], { tier });
  if (isScale(saved.scale)) repaired.scale = saved.scale;
  if (isScore(saved.ecology)) repaired.ecology = saved.ecology;
  if (isCivilization(saved.civilization)) repaired.civilization = saved.civilization;
  if (isScore(saved.energy)) repaired.energy = saved.energy;
  if (isObj(saved.minerals)) {
    const storedResources = saved.minerals.resources;
    const resources = Array.isArray(storedResources) ? storedResources.filter(isResource) : repaired.minerals.resources;
    const score = isScore(saved.minerals) ? saved.minerals : repaired.minerals;
    repaired.minerals = { ...score, resources };
  }
  if (Array.isArray(saved.traits)) {
    if (saved.traits.every(isTrait)) repaired.traits = saved.traits;
    else {
      const traits = saved.traits.filter(isTrait);
      repaired.traits = repaired.traits.map((t) => traits.find((stored) => stored.id === t.id) ?? t);
    }
  }
  if (isSavedValue(saved.value)) repaired.value = saved.value;
  if (isBreakdown(saved.breakdown)) repaired.breakdown = { ...saved.breakdown };
  repaired.breakdown.total = repaired.value;
  return repaired;
}

function quad(x: unknown, max = Number.MAX_SAFE_INTEGER): Quad {
  const a = Array.isArray(x) ? x : [];
  return [int(a[0], 0, 0, max), int(a[1], 0, 0, max), int(a[2], 0, 0, max), int(a[3], 0, 0, max)];
}

function repairGrant(x: unknown): RewardGrant {
  const out: RewardGrant = {};
  if (isObj(x)) {
    if (isObj(x.pods)) {
      const pods: Partial<Record<PodTier, number>> = {};
      for (const t of [0, 1, 2, 3] as PodTier[]) {
        const n = int(x.pods[t], 0, 0, 99);
        if (n > 0) pods[t] = n;
      }
      if (Object.keys(pods).length > 0) out.pods = pods;
    }
    const sd = int(x.stardust, 0, 0, 1e9);
    if (sd > 0) out.stardust = sd;
  }
  return out;
}

export interface RepairResult {
  data: SaveData;
  /** Human-readable notes about what was fixed (empty for a healthy save). */
  repairs: string[];
}

/**
 * Validate a (migrated) save and repair what can be repaired. `freshSeed` supplies a master seed
 * if the stored one is missing (future rolls change, saved bodies don't).
 */
export function repairSave(input: unknown, now = Date.now(), freshSeed: () => number = () => (now * 2654435761) >>> 0): RepairResult | null {
  if (!isObj(input)) return null;
  const r = input;
  const repairs: string[] = [];
  const note = (msg: string) => repairs.push(msg);

  let masterSeed = r.masterSeed;
  if (typeof masterSeed !== 'number' || !Number.isFinite(masterSeed)) {
    masterSeed = freshSeed();
    note('master seed regenerated');
  }

  // Collection: keep valid bodies, salvage broken appraisals, drop duplicates.
  const collection: CollectionItem[] = [];
  const ids = new Set<string>();
  for (const it of Array.isArray(r.collection) ? r.collection : []) {
    const spec = isObj(it) ? storedBodySpec(it.spec) : null;
    if (!isObj(it) || !spec) {
      note('dropped an unreadable museum item');
      continue;
    }
    if (ids.has(spec.id)) {
      note(`dropped duplicate museum item ${spec.id}`);
      continue;
    }
    let appraisal = it.appraisal;
    if (!isAppraisal(appraisal)) {
      appraisal = salvageAppraisal(spec, appraisal, toTier(it.tier));
      note(`re-derived the appraisal of ${spec.code || spec.id}`);
    }
    ids.add(spec.id);
    collection.push({
      id: spec.id,
      index: int(it.index, 0),
      tier: toTier(it.tier),
      spec,
      appraisal: appraisal as Appraisal,
      discoveredAt: num(it.discoveredAt, num(it.acquiredAt, now)),
      acquiredAt: num(it.acquiredAt, now),
    });
  }

  // Pending discovery.
  let pending: PendingDiscovery | null = null;
  if (isObj(r.pending)) {
    const p = r.pending;
    const spec = storedBodySpec(p.spec);
    if (spec && !ids.has(spec.id)) {
      let appraisal: Appraisal | null = null;
      if (isAppraisal(p.appraisal)) appraisal = p.appraisal;
      else if (isObj(p.appraisal) && isSavedValue(p.appraisal.value)) {
        appraisal = salvageAppraisal(spec, p.appraisal, toTier(p.tier));
        note('pending appraisal repaired');
      } else if (p.appraisal) note('pending appraisal discarded (will be redone)');
      pending = {
        id: spec.id,
        index: int(p.index, 0),
        tier: toTier(p.tier),
        spec,
        openedAt: num(p.openedAt, now),
        pityForced: p.pityForced === true,
        paid: p.paid === 'stardust' ? 'stardust' : 'pod',
        appraisal,
        appraisedAt: appraisal ? num(p.appraisedAt, now) : null,
      };
    } else {
      note('dropped an unreadable pending discovery');
    }
  }

  // History: valid compact records; every museum item and the pending body must be present.
  const history: HistoryEntry[] = [];
  const seen = new Set<string>();
  for (const h of Array.isArray(r.history) ? r.history : []) {
    if (!isObj(h) || typeof h.id !== 'string' || !h.id || seen.has(h.id)) continue;
    const fate = h.fate === 'kept' || h.fate === 'sold' || h.fate === 'pending' ? h.fate : 'sold';
    const entry: HistoryEntry = {
      id: h.id,
      index: int(h.index, 0),
      code: str(h.code),
      name: str(h.name),
      archetype: str(h.archetype) as HistoryEntry['archetype'],
      family: (FAMILIES.includes(h.family as BodyFamily) ? h.family : 'terrestrial') as BodyFamily,
      grade: toGrade(h.grade),
      tier: toTier(h.tier),
      seed: int(h.seed, 0, 0, 0xffffffff),
      at: num(h.at, now),
      fate,
    };
    if (typeof h.value === 'number' && Number.isFinite(h.value)) entry.value = Math.max(0, Math.round(h.value));
    if (typeof h.keptAt === 'number') entry.keptAt = h.keptAt;
    if (typeof h.soldAt === 'number') entry.soldAt = h.soldAt;
    if (h.soldFromMuseum === true) entry.soldFromMuseum = true;
    seen.add(h.id);
    history.push(entry);
  }
  const byId = new Map(history.map((h) => [h.id, h]));
  const ensure = (spec: BodySpec, tier: PodTier, index: number, at: number, fate: HistoryEntry['fate'], value?: number) => {
    const h = byId.get(spec.id);
    if (h) {
      if (h.fate !== fate) {
        h.fate = fate;
        note(`history fate of ${spec.code || spec.id} corrected`);
      }
      return;
    }
    const entry: HistoryEntry = { id: spec.id, index, code: spec.code, name: spec.name, archetype: spec.archetype, family: spec.family, grade: spec.grade, tier, seed: spec.seed >>> 0, at, fate };
    if (value !== undefined) entry.value = value;
    history.push(entry);
    byId.set(entry.id, entry);
    note(`history entry restored for ${spec.code || spec.id}`);
  };
  for (const it of collection) ensure(it.spec, it.tier, it.index, it.discoveredAt, 'kept', it.appraisal.value);
  if (pending) ensure(pending.spec, pending.tier, pending.index, pending.openedAt, 'pending');
  for (const h of history) {
    const isMuseum = ids.has(h.id);
    const isPending = pending?.id === h.id;
    if (h.fate === 'kept' && !isMuseum) {
      h.fate = 'sold';
      note(`history fate of ${h.code || h.id} corrected`);
    } else if (h.fate === 'pending' && !isPending) {
      h.fate = 'sold';
      note(`stale pending record ${h.code || h.id} closed`);
    }
  }
  history.sort((a, b) => a.index - b.index || a.at - b.at);

  // Discovery counter can't be behind what exists (it would re-use roll seeds and codes).
  let maxIndex = -1;
  for (const h of history) maxIndex = Math.max(maxIndex, h.index);
  let discovered = int(r.discovered, 0);
  if (discovered < maxIndex + 1 || discovered < history.length) {
    discovered = Math.max(maxIndex + 1, history.length);
    note('discovery counter advanced past existing bodies');
  }

  // Codex: rebuild when missing; otherwise sanitise.
  let codex: CodexState = emptyCodex();
  if (isObj(r.codex) && isObj(r.codex.archetypes) && isObj(r.codex.traits)) {
    for (const [id, e] of Object.entries(r.codex.archetypes)) {
      if (isObj(e)) codex.archetypes[id] = { count: int(e.count, 1, 1), best: toGrade(e.best), firstAt: num(e.firstAt, now) };
    }
    for (const [id, e] of Object.entries(r.codex.traits)) {
      if (isObj(e)) codex.traits[id] = { count: int(e.count, 1, 1), firstAt: num(e.firstAt, now) };
    }
    const g = Array.isArray(r.codex.grades) ? r.codex.grades : [];
    codex.grades = [int(g[0]), int(g[1]), int(g[2]), int(g[3]), int(g[4])];
  } else {
    codex = rebuildCodex(history, collection, pending);
    if (history.length > 0) note('codex rebuilt from history');
  }

  // Rewards.
  const claimed = new Set<string>();
  const available: RewardEntry[] = [];
  if (isObj(r.rewards)) {
    for (const id of Array.isArray(r.rewards.claimed) ? r.rewards.claimed : []) if (typeof id === 'string') claimed.add(id);
    for (const e of Array.isArray(r.rewards.available) ? r.rewards.available : []) {
      if (!isObj(e) || typeof e.id !== 'string' || claimed.has(e.id) || available.some((a) => a.id === e.id)) continue;
      available.push({ id: e.id, grant: repairGrant(e.grant), at: num(e.at, now) });
    }
  }

  const stats = repairStats(r.stats);
  const prefs: SaveData['prefs'] = {};
  if (isObj(r.prefs)) {
    for (const [k, v] of Object.entries(r.prefs)) if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) prefs[k] = v;
  }
  const pity = quad(r.pity);
  for (const t of [0, 1, 2, 3] as PodTier[]) pity[t] = Math.min(pity[t], PODS[t].pity.guarantee - 1);

  const balance = r.balance;
  if (typeof balance !== 'number' || !Number.isFinite(balance) || balance < 0 || !Number.isInteger(balance)) note('balance repaired');

  const data: SaveData = {
    app: SAVE_APP,
    version: SAVE_VERSION,
    createdAt: num(r.createdAt, now),
    updatedAt: num(r.updatedAt, now),
    masterSeed: (masterSeed as number) >>> 0,
    balance: int(balance, 0, 0, 1e12),
    pods: quad(r.pods, 9999),
    discovered,
    unlockedSeen: int(r.unlockedSeen, 0, 0, 3),
    pity,
    pending,
    collection,
    history,
    codex,
    rewards: { available, claimed: [...claimed] },
    stats,
    prefs,
  };
  return { data, repairs };
}

function repairStats(x: unknown): Stats {
  const s = emptyStats();
  if (!isObj(x)) return s;
  s.opened = quad(x.opened);
  s.bought = quad(x.bought);
  s.gifted = quad(x.gifted);
  s.sold = int(x.sold);
  s.kept = int(x.kept);
  s.earned = int(x.earned);
  s.rewarded = int(x.rewarded);
  s.spent = int(x.spent);
  s.bestValue = int(x.bestValue);
  s.bestId = typeof x.bestId === 'string' ? x.bestId : null;
  s.pityForced = int(x.pityForced);
  s.rescues = int(x.rescues);
  return s;
}

/** Codex from the discovery history (traits come from bodies whose specs are still stored). */
export function rebuildCodex(history: readonly HistoryEntry[], collection: readonly CollectionItem[], pending: PendingDiscovery | null): CodexState {
  const codex = emptyCodex();
  for (const h of history) {
    const e = codex.archetypes[h.archetype];
    if (e) {
      e.count++;
      e.best = Math.max(e.best, h.grade) as Grade;
      e.firstAt = Math.min(e.firstAt, h.at);
    } else codex.archetypes[h.archetype] = { count: 1, best: h.grade, firstAt: h.at };
    codex.grades[h.grade]++;
  }
  const specs = [...collection.map((c) => ({ spec: c.spec, at: c.discoveredAt })), ...(pending ? [{ spec: pending.spec, at: pending.openedAt }] : [])];
  for (const { spec, at } of specs) {
    for (const t of spec.traits) {
      const e = codex.traits[t];
      if (e) e.count++;
      else codex.traits[t] = { count: 1, firstAt: at };
    }
  }
  return codex;
}
