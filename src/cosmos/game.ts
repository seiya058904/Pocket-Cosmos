import type { BodyFamily } from '../bodies/BodyView';
import { randomSeed } from '../core/rng';
import { newSave, type CollectionItem, type HistoryEntry, type PendingDiscovery, type Quad, type RewardEntry, type SaveData } from '../save/schema';
import { exportSaveText, parseSaveText, type LoadResult, type SaveStore, type SaveWarning } from '../save/store';
import { appraise, type Appraisal } from './appraisal';
import type { Catalog } from './catalog';
import { recoverSavedRenders } from './recoverRender';
import {
  CODEX_ARCHETYPE_MILESTONES,
  CODEX_TRAIT_MILESTONES,
  FAMILY_COMPLETE_GRANT,
  HISTORY_LIMIT,
  MUSEUM_MILESTONES,
  RESCUE_TIER,
  START_BALANCE,
  START_PODS,
  type Milestone,
  type RewardGrant,
} from './economy';
import { PODS, POD_TIERS, isPodTier, type PodDef, type PodTier } from './pods';
import { rollBody } from './roll';
import type { BodySpec, Grade } from './spec';

/**
 * The game model the UI drives (framework-free): wallet, pods, discoveries, the museum, codex,
 * rewards and stats, persisted through a SaveStore. Every amount is an integer. State changes are
 * announced through `on(event, fn)`. Critical moments (pod opened, body appraised/collected/sold,
 * rewards claimed) are written immediately; everything else is autosaved (debounced).
 *
 * Flow: openPod(tier) → pending → (measure + appraise) → setAppraisal(a) → collect() | sell().
 */

export type GameErrorCode = 'pending' | 'locked' | 'poor' | 'no-archetypes' | 'no-pending' | 'not-appraised' | 'already-appraised' | 'not-found' | 'bad-tier' | 'mismatch';

export class GameError extends Error {
  readonly code: GameErrorCode;
  constructor(code: GameErrorCode, message: string = code) {
    super(message);
    this.code = code;
  }
}

export interface GameEvents {
  /** Anything changed (fires after the specific events below). */
  change: { reason: string };
  balance: { balance: number; delta: number; reason: 'sell' | 'buy' | 'reward' | 'import' | 'reset' };
  pods: { pods: Quad };
  /** A tier became purchasable (fires once per save). */
  unlock: { tier: PodTier };
  pending: { pending: PendingDiscovery | null };
  collect: { item: CollectionItem };
  sell: { id: string; value: number; fromMuseum: boolean };
  /** A reward became claimable. */
  reward: { reward: RewardEntry };
  claim: { rewards: RewardEntry[] };
  /** A new codex entry. */
  codex: { kind: 'archetype' | 'trait' | 'family'; id: string };
  /** Soft-lock rescue: a free pod was granted. */
  rescue: { tier: PodTier };
  warning: SaveWarning;
}

type Listener<K extends keyof GameEvents> = (e: GameEvents[K]) => void;

export interface PodStatus {
  tier: PodTier;
  def: PodDef;
  owned: number;
  unlocked: boolean;
  /** Discoveries still needed to unlock (0 when unlocked). */
  toUnlock: number;
  affordable: boolean;
  canOpen: boolean;
  /** Why it can't be opened right now (null if it can). */
  blocker: GameErrorCode | null;
}

/** Per-entry codex rows (added by the lead for the 图鉴 screen; read-only). */
export interface CodexEntries {
  archetypes: Array<{ id: string; family: BodyFamily; name: string; nameEn: string; blurb: string; seen: boolean; count: number; best: number }>;
  traits: Array<{ id: string; name: string; desc: string; seen: boolean; count: number }>;
}

export interface CodexView {
  archetypes: { seen: number; total: number };
  traits: { seen: number; total: number };
  families: Array<{ family: BodyFamily; seen: number; total: number; complete: boolean }>;
}

export interface GameOptions {
  catalog: Catalog;
  /** Persistence; omit or null for an in-memory game (simulations, tests). */
  store?: SaveStore | null;
  now?: () => number;
  /** Master seed for a new save (default: crypto random). */
  seed?: () => number;
  /** Claim rewards as soon as they are earned (default false: the UI calls claimRewards). */
  autoClaim?: boolean;
}

export class Game {
  readonly catalog: Catalog;
  /** What the store reported when this game was loaded (null for in-memory games). */
  readonly loadInfo: LoadResult | null;
  /** Storage warnings so far (also emitted as 'warning' events once listeners exist). */
  readonly warnings: SaveWarning[] = [];
  private data: SaveData;
  private readonly store: SaveStore | null;
  private readonly now: () => number;
  private readonly seedFn: () => number;
  private readonly autoClaim: boolean;
  private names = new Set<string>();
  private readonly listeners = new Map<keyof GameEvents, Set<(e: never) => void>>();

  constructor(opts: GameOptions) {
    this.catalog = opts.catalog;
    this.store = opts.store ?? null;
    this.now = opts.now ?? (() => Date.now());
    this.seedFn = opts.seed ?? randomSeed;
    this.autoClaim = opts.autoClaim ?? false;
    this.loadInfo = this.store ? this.store.load() : null;
    this.data = this.loadInfo?.data ?? this.fresh();
    if (this.loadInfo?.data) recoverSavedRenders(this.catalog, this.data, this.loadInfo.repairs);
    this.store?.onWarning((w) => {
      this.warnings.push(w);
      this.emit('warning', w);
    });
    this.reindex();
    this.checkUnlocks(true);
    this.refreshRewards();
    this.checkRescue();
    if (!this.loadInfo?.data) this.persist(true);
  }

  private fresh(): SaveData {
    return newSave(this.seedFn(), this.now(), [...START_PODS] as Quad, START_BALANCE);
  }

  private reindex(): void {
    this.names = new Set(this.data.history.map((h) => h.name));
    if (this.data.pending) this.names.add(this.data.pending.spec.name);
    for (const it of this.data.collection) this.names.add(it.spec.name);
  }

  // --- Events --------------------------------------------------------------------------------------

  /** Subscribe to an event; returns the unsubscribe function. */
  on<K extends keyof GameEvents>(type: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn as (e: never) => void);
    return () => set!.delete(fn as (e: never) => void);
  }

  private emit<K extends keyof GameEvents>(type: K, e: GameEvents[K]): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        (fn as Listener<K>)(e);
      } catch (err) {
        console.error(`game listener for "${type}" failed`, err);
      }
    }
  }

  private changed(reason: string, critical: boolean): void {
    this.persist(critical);
    this.emit('change', { reason });
  }

  private persist(critical: boolean): void {
    this.store?.save(this.data, critical);
  }

  /** Write pending changes now (e.g. before navigating away). */
  flush(): boolean {
    return this.store?.flush() ?? false;
  }

  // --- Queries -------------------------------------------------------------------------------------

  /** Read-only view of the whole save (debugging, simulations). */
  get state(): Readonly<SaveData> {
    return this.data;
  }
  get balance(): number {
    return this.data.balance;
  }
  /** Exploration experience: bodies discovered. */
  get discovered(): number {
    return this.data.discovered;
  }
  get pending(): PendingDiscovery | null {
    return this.data.pending;
  }
  /** Bodies in the museum, newest first. */
  get museum(): readonly CollectionItem[] {
    return this.data.collection;
  }
  get history(): readonly HistoryEntry[] {
    return this.data.history;
  }
  get rewards(): readonly RewardEntry[] {
    return this.data.rewards.available;
  }
  get stats(): Readonly<SaveData['stats']> {
    return this.data.stats;
  }
  get persistent(): boolean {
    return this.store?.persistent ?? false;
  }

  item(id: string): CollectionItem | undefined {
    return this.data.collection.find((c) => c.id === id);
  }

  podsOwned(tier: PodTier): number {
    return this.data.pods[tier];
  }

  isUnlocked(tier: PodTier): boolean {
    return this.data.discovered >= PODS[tier].unlockAt;
  }

  /** Total appraised value of the museum. */
  museumValue(): number {
    let v = 0;
    for (const c of this.data.collection) v += c.appraisal.value;
    return v;
  }

  /** Why `openPod(tier)` would fail right now, or null. */
  openBlocker(tier: PodTier): GameErrorCode | null {
    if (!isPodTier(tier)) return 'bad-tier';
    if (this.data.pending) return 'pending';
    if (this.catalog.archetypes.length === 0) return 'no-archetypes';
    if (this.data.pods[tier] > 0) return null; // owned pods open even before the tier unlocks
    if (!this.isUnlocked(tier)) return 'locked';
    if (this.data.balance < PODS[tier].price) return 'poor';
    return null;
  }

  canOpen(tier: PodTier): boolean {
    return this.openBlocker(tier) === null;
  }

  podStatus(tier: PodTier): PodStatus {
    const def = PODS[tier];
    const blocker = this.openBlocker(tier);
    return {
      tier,
      def,
      owned: this.data.pods[tier],
      unlocked: this.isUnlocked(tier),
      toUnlock: Math.max(0, def.unlockAt - this.data.discovered),
      affordable: this.data.balance >= def.price,
      canOpen: blocker === null,
      blocker,
    };
  }

  podStatuses(): PodStatus[] {
    return POD_TIERS.map((t) => this.podStatus(t));
  }

  /** Every archetype and trait with what the player has found so far. */
  codexEntries(): CodexEntries {
    const c = this.data.codex;
    const traits = new Map<string, { id: string; name: string; desc: string; seen: boolean; count: number }>();
    for (const fam of this.catalog.families) {
      for (const t of fam.traits) {
        if (traits.has(t.id)) continue;
        const e = c.traits[t.id];
        traits.set(t.id, { id: t.id, name: t.name, desc: t.desc, seen: !!e, count: e?.count ?? 0 });
      }
    }
    return {
      archetypes: this.catalog.archetypes.map((d) => {
        const e = c.archetypes[d.id];
        return { id: d.id, family: d.family, name: d.name, nameEn: d.nameEn, blurb: d.blurb, seen: !!e, count: e?.count ?? 0, best: e ? e.best : -1 };
      }),
      traits: [...traits.values()],
    };
  }

  codex(): CodexView {
    const fams = this.catalog.families.map((m) => {
      const defs = this.catalog.archetypesOf(m.family);
      const seen = defs.filter((d) => this.data.codex.archetypes[d.id]).length;
      return { family: m.family, seen, total: defs.length, complete: defs.length > 0 && seen === defs.length };
    });
    const traitIds = new Set(this.catalog.families.flatMap((m) => this.catalog.traitsOf(m.family).map((t) => t.id)));
    return {
      archetypes: { seen: Object.keys(this.data.codex.archetypes).length, total: this.catalog.archetypes.length },
      traits: { seen: Object.keys(this.data.codex.traits).length, total: traitIds.size },
      families: fams,
    };
  }

  getPref<T extends string | number | boolean>(key: string, fallback: T): T {
    const v = this.data.prefs[key];
    return (typeof v === typeof fallback ? v : fallback) as T;
  }

  setPref(key: string, value: string | number | boolean): void {
    this.data.prefs[key] = value;
    this.persist(false);
  }

  // --- Actions -------------------------------------------------------------------------------------

  private addBalance(delta: number, reason: GameEvents['balance']['reason']): void {
    if (delta === 0) return;
    this.data.balance = Math.max(0, Math.round(this.data.balance + delta));
    this.emit('balance', { balance: this.data.balance, delta: Math.round(delta), reason });
  }

  /** Buy pods into the inventory (the tier must be unlocked). */
  buyPod(tier: PodTier, count = 1): boolean {
    const n = Math.max(1, Math.floor(count));
    const cost = PODS[tier].price * n;
    if (!this.isUnlocked(tier) || this.data.balance < cost) return false;
    this.addBalance(-cost, 'buy');
    this.data.stats.spent += cost;
    this.data.stats.bought[tier] += n;
    this.data.pods[tier] += n;
    this.emit('pods', { pods: [...this.data.pods] as Quad });
    this.changed('buy', false);
    return true;
  }

  /**
   * Open a pod: uses an owned pod of that tier if there is one, otherwise pays its price. The
   * discovery is rolled deterministically from the save seed and saved immediately as pending.
   */
  openPod(tier: PodTier): PendingDiscovery {
    const blocker = this.openBlocker(tier);
    if (blocker) throw new GameError(blocker);
    const d = this.data;
    const roll = rollBody({ catalog: this.catalog, masterSeed: d.masterSeed, index: d.discovered, tier, pity: d.pity, isNameTaken: (n) => this.names.has(n) });
    const spec = roll.spec;
    const at = this.now();
    let paid: PendingDiscovery['paid'] = 'pod';
    if (d.pods[tier] > 0) d.pods[tier]--;
    else {
      paid = 'stardust';
      const price = PODS[tier].price;
      this.addBalance(-price, 'buy');
      d.stats.spent += price;
      d.stats.bought[tier]++;
    }
    const pending: PendingDiscovery = { id: spec.id, index: roll.index, tier, spec, openedAt: at, pityForced: roll.pityForced, paid, appraisal: null, appraisedAt: null };
    d.pending = pending;
    d.discovered++;
    d.pity = roll.pity as Quad;
    d.stats.opened[tier]++;
    if (roll.pityForced) d.stats.pityForced++;
    this.names.add(spec.name);
    d.history.push({ id: spec.id, index: roll.index, code: spec.code, name: spec.name, archetype: spec.archetype, family: spec.family, grade: spec.grade, tier, seed: spec.seed, at, fate: 'pending' });
    this.recordCodex(spec, at);
    this.emit('pods', { pods: [...d.pods] as Quad });
    this.emit('pending', { pending });
    this.checkUnlocks(false);
    this.refreshRewards();
    this.changed('open', true);
    return pending;
  }

  private recordCodex(spec: BodySpec, at: number): void {
    const c = this.data.codex;
    const e = c.archetypes[spec.archetype];
    if (e) {
      e.count++;
      e.best = Math.max(e.best, spec.grade) as Grade;
    } else {
      c.archetypes[spec.archetype] = { count: 1, best: spec.grade, firstAt: at };
      this.emit('codex', { kind: 'archetype', id: spec.archetype });
      const fam = this.catalog.archetypesOf(spec.family);
      if (fam.length >= 2 && fam.every((def) => c.archetypes[def.id])) this.emit('codex', { kind: 'family', id: spec.family });
    }
    c.grades[spec.grade]++;
    for (const t of spec.traits) {
      const te = c.traits[t];
      if (te) te.count++;
      else {
        c.traits[t] = { count: 1, firstAt: at };
        this.emit('codex', { kind: 'trait', id: t });
      }
    }
  }

  /** Store the pending body's appraisal (once; the snapshot is never recomputed). */
  setAppraisal(appraisal: Appraisal, pendingId?: string): void {
    const p = this.data.pending;
    if (!p) throw new GameError('no-pending');
    if (pendingId !== undefined && pendingId !== p.id) throw new GameError('mismatch');
    if (appraisal.bodyId !== p.spec.id) throw new GameError('mismatch', 'appraisal belongs to another body');
    if (p.appraisal) return;
    p.appraisal = appraisal;
    p.appraisedAt = this.now();
    const h = this.historyOf(p.id);
    if (h) h.value = appraisal.value;
    if (appraisal.value > this.data.stats.bestValue) {
      this.data.stats.bestValue = appraisal.value;
      this.data.stats.bestId = p.id;
    }
    this.emit('pending', { pending: p });
    this.changed('appraise', true);
  }

  private historyOf(id: string): HistoryEntry | undefined {
    const h = this.data.history;
    for (let i = h.length - 1; i >= 0; i--) if (h[i].id === id) return h[i];
    return undefined;
  }

  private appraisedPending(): PendingDiscovery & { appraisal: Appraisal } {
    const p = this.data.pending;
    if (!p) throw new GameError('no-pending');
    if (!p.appraisal) throw new GameError('not-appraised');
    return p as PendingDiscovery & { appraisal: Appraisal };
  }

  /** Seal the pending body in a glass orb: it joins the museum. */
  collect(): CollectionItem {
    const p = this.appraisedPending();
    const at = this.now();
    const item: CollectionItem = { id: p.id, index: p.index, tier: p.tier, spec: p.spec, appraisal: p.appraisal, discoveredAt: p.openedAt, acquiredAt: at };
    this.data.collection.unshift(item);
    this.data.pending = null;
    this.data.stats.kept++;
    const h = this.historyOf(p.id);
    if (h) {
      h.fate = 'kept';
      h.keptAt = at;
    }
    this.emit('collect', { item });
    this.emit('pending', { pending: null });
    this.refreshRewards();
    this.checkRescue();
    this.changed('collect', true);
    return item;
  }

  /** Sell the pending body for its appraised value. */
  sell(): number {
    const p = this.appraisedPending();
    const value = p.appraisal.value;
    this.data.pending = null;
    this.recordSale(p.id, value, false);
    this.emit('pending', { pending: null });
    return value;
  }

  /** Sell a museum piece at its appraised value. */
  sellFromMuseum(id: string): number {
    const i = this.data.collection.findIndex((c) => c.id === id);
    if (i < 0) throw new GameError('not-found');
    const [item] = this.data.collection.splice(i, 1);
    this.recordSale(item.id, item.appraisal.value, true);
    return item.appraisal.value;
  }

  private recordSale(id: string, value: number, fromMuseum: boolean): void {
    const at = this.now();
    this.addBalance(value, 'sell');
    this.data.stats.sold++;
    this.data.stats.earned += value;
    const h = this.historyOf(id);
    if (h) {
      h.fate = 'sold';
      h.value = value;
      h.soldAt = at;
      if (fromMuseum) h.soldFromMuseum = true;
    }
    this.trimHistory();
    this.emit('sell', { id, value, fromMuseum });
    this.checkRescue();
    this.changed('sell', true);
  }

  private trimHistory(): void {
    const h = this.data.history;
    if (h.length <= HISTORY_LIMIT) return;
    const drop = h.length - HISTORY_LIMIT;
    let removed = 0;
    this.data.history = h.filter((e) => !(removed < drop && e.fate === 'sold' && ++removed));
    this.reindex();
  }

  // --- Rewards -------------------------------------------------------------------------------------

  private offer(id: string, grant: RewardGrant): void {
    const r = this.data.rewards;
    if (r.claimed.includes(id) || r.available.some((a) => a.id === id)) return;
    const reward: RewardEntry = { id, grant, at: this.now() };
    r.available.push(reward);
    this.emit('reward', { reward });
  }

  /** Make newly reached milestones claimable. */
  private refreshRewards(): void {
    const hit = (list: readonly Milestone[], count: number) => {
      for (const m of list) if (count >= m.count) this.offer(m.id, m.grant);
    };
    hit(MUSEUM_MILESTONES, this.data.collection.length);
    hit(CODEX_ARCHETYPE_MILESTONES, Object.keys(this.data.codex.archetypes).length);
    hit(CODEX_TRAIT_MILESTONES, Object.keys(this.data.codex.traits).length);
    for (const m of this.catalog.families) {
      const defs = this.catalog.archetypesOf(m.family);
      if (defs.length >= 2 && defs.every((d) => this.data.codex.archetypes[d.id])) this.offer(`codex:family:${m.family}`, FAMILY_COMPLETE_GRANT[m.family]);
    }
    if (this.autoClaim && this.data.rewards.available.length > 0) this.claimRewards();
  }

  private applyGrant(grant: RewardGrant): void {
    if (grant.stardust) {
      this.addBalance(grant.stardust, 'reward');
      this.data.stats.rewarded += grant.stardust;
    }
    let pods = false;
    for (const t of POD_TIERS) {
      const n = grant.pods?.[t] ?? 0;
      if (n > 0) {
        this.data.pods[t] += n;
        this.data.stats.gifted[t] += n;
        pods = true;
      }
    }
    if (pods) this.emit('pods', { pods: [...this.data.pods] as Quad });
  }

  /** Claim every available reward (or just one by id). Returns what was granted. */
  claimRewards(id?: string): RewardEntry[] {
    const r = this.data.rewards;
    const take = id === undefined ? r.available.splice(0) : r.available.filter((a) => a.id === id);
    if (id !== undefined) r.available = r.available.filter((a) => a.id !== id);
    if (take.length === 0) return [];
    for (const reward of take) {
      this.applyGrant(reward.grant);
      r.claimed.push(reward.id);
    }
    this.emit('claim', { rewards: take });
    this.changed('claim', true);
    return take;
  }

  private checkUnlocks(silent: boolean): void {
    for (const t of POD_TIERS) {
      if (t <= this.data.unlockedSeen || !this.isUnlocked(t)) continue;
      this.data.unlockedSeen = t;
      if (!silent) this.emit('unlock', { tier: t });
    }
  }

  /** No pods, no pending body, nothing to sell and too poor to buy: give a free pod. */
  private checkRescue(): void {
    const d = this.data;
    if (d.pending || d.collection.length > 0 || d.rewards.available.length > 0) return;
    if (d.pods.some((n) => n > 0)) return;
    if (POD_TIERS.some((t) => this.isUnlocked(t) && d.balance >= PODS[t].price)) return;
    d.pods[RESCUE_TIER]++;
    d.stats.gifted[RESCUE_TIER]++;
    d.stats.rescues++;
    this.emit('rescue', { tier: RESCUE_TIER });
    this.emit('pods', { pods: [...d.pods] as Quad });
    this.persist(true);
  }

  // --- Save management -----------------------------------------------------------------------------

  /** Backup text (JSON) for a download. */
  exportSave(): string {
    return exportSaveText(this.data, this.now());
  }

  /** Run the same migration and specimen checks for preview and commit, on a detached document. */
  prepareImport(text: string) {
    const r = parseSaveText(text, this.now());
    if (r.ok) recoverSavedRenders(this.catalog, r.data, r.repairs);
    return r;
  }

  /** Replace the current game with a backup. Returns an error code on failure (state unchanged). */
  importSave(text: string): { ok: true; repairs: string[] } | { ok: false; error: string } {
    const r = this.prepareImport(text);
    if (!r.ok) return r;
    if (this.store && !this.store.replace(r.data)) return { ok: false, error: 'storage' };
    const before = this.data.balance;
    this.data = r.data;
    this.reindex();
    this.checkUnlocks(true);
    this.refreshRewards();
    this.checkRescue();
    this.emit('balance', { balance: this.data.balance, delta: this.data.balance - before, reason: 'import' });
    this.emit('pods', { pods: [...this.data.pods] as Quad });
    this.emit('pending', { pending: this.data.pending });
    // replace() already committed the import. Keep the previous slot as a fallback.
    // Unlocks and reward offers are derived on load, claims and rescue have their own writes.
    this.emit('change', { reason: 'import' });
    return { ok: true, repairs: r.repairs };
  }

  /** Start over with a new save (new master seed). */
  reset(): boolean {
    const fresh = this.fresh();
    if (this.store && !this.store.replace(fresh, true)) return false;
    const before = this.data.balance;
    this.data = fresh;
    this.reindex();
    this.emit('balance', { balance: this.data.balance, delta: this.data.balance - before, reason: 'reset' });
    this.emit('pods', { pods: [...this.data.pods] as Quad });
    this.emit('pending', { pending: null });
    this.emit('change', { reason: 'reset' });
    return true;
  }
}

/**
 * Measure a body with its family module and appraise it (what the UI calls between the birth
 * sequence and setAppraisal). Measurement runs in a worker where the family supports it.
 */
export async function measureAndAppraise(catalog: Catalog, spec: BodySpec, tier: PodTier = 0): Promise<Appraisal> {
  const fam = catalog.family(spec.family);
  if (!fam) return appraise(spec, {}, [], { tier });
  const features = await fam.measure(spec);
  return appraise(spec, features, catalog.traitsOf(spec.family), { tier });
}
