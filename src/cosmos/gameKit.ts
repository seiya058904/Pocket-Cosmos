import type { CodexPage, CollectionEntry, GameKit, PendingBody } from '../stage/kits';
import type { AppraisalView, PodTierView } from '../ui/UI';
import { acquireSaveWriter, SaveStore, type SaveStatus, type SaveWarning } from '../save/store';
import type { CollectionItem, SaveData } from '../save/schema';
import type { Appraisal } from './appraisal';
import { loadCatalog, type Catalog } from './catalog';
import {
  CODEX_ARCHETYPE_MILESTONES, CODEX_TRAIT_MILESTONES, FAMILY_COMPLETE_GRANT,
  FAMILY_WEIGHTS, MUSEUM_MILESTONES, type Milestone, type RewardGrant,
} from './economy';
import { Game, GameError, measureAndAppraise, type GameErrorCode } from './game';
import { PODS, POD_TIERS, isPodTier } from './pods';
import { archetypeWeights } from './roll';
import { GRADES, type BodySpec } from './spec';

/** The UI's appraisal card data from a stored appraisal snapshot. */
export function toAppraisalView(spec: BodySpec, a: Appraisal, catalog: Catalog): AppraisalView {
  return {
    code: spec.code,
    name: spec.name,
    kind: catalog.archetype(spec.archetype)?.name ?? spec.archetype,
    grade: spec.grade,
    ecology: a.ecology.score,
    ecologyNA: a.ecology.score === 0 && FAMILY_WEIGHTS[spec.family]?.ecology === 0,
    minerals: a.minerals.score,
    energy: a.energy.score,
    civStage: a.civilization.stage,
    civName: a.civilization.name,
    kIndex: a.civilization.k,
    scaleClass: a.scale.className,
    radiusKm: a.scale.km,
    resources: a.minerals.resources.map((r) => r.name),
    traits: a.traits.map((t) => ({ id: t.id, name: t.name, desc: t.desc })),
    value: a.value,
  };
}

const OPEN_ERRORS: Partial<Record<GameErrorCode, string>> = {
  poor: '星尘不足',
  locked: '尚未解锁',
  pending: '请先处置当前天体',
  'no-archetypes': '星图仍在载入',
};

function grantText(g: RewardGrant): string {
  const parts: string[] = [];
  for (const t of POD_TIERS) {
    const n = g.pods?.[t] ?? 0;
    if (n > 0) parts.push(`${PODS[t].fullName} ×${n}`);
  }
  if (g.stardust) parts.push(`✦${g.stardust}`);
  return parts.join('、');
}

function rewardTitle(id: string): string {
  const [kind, sub, n] = id.split(':');
  if (kind === 'museum') return `收藏 ${sub} 件`;
  if (kind === 'codex' && sub === 'arch') return `图鉴 ${n} 种`;
  if (kind === 'codex' && sub === 'trait') return `特质 ${n} 种`;
  if (kind === 'codex' && sub === 'family') return '图鉴集齐';
  return '奖励';
}

/**
 * GameKit adapter for the flow controller (src/stage/kits.ts): wraps the Game model, appraises in
 * the measure worker, claims rewards as they are earned and turns events into short notices.
 */
export class GameSystemsKit implements GameKit {
  readonly game: Game;
  private notices: string[] = [];

  constructor(game: Game, readonly saveReadOnly = false) {
    this.game = game;
    const notify = (w: SaveWarning) => {
      // Retryable failures have a live status. A queued toast could outlive the failure.
      if (w.code !== 'quota' && w.code !== 'write-failed') this.notices.push(w.message);
    };
    game.warnings.forEach(notify);
    game.on('warning', notify);
    game.on('unlock', ({ tier }) => this.notices.push(`${PODS[tier].fullName}已解锁`));
    game.on('rescue', ({ tier }) => this.notices.push(`赠送${PODS[tier].fullName} ×1`));
    game.on('reward', () => queueMicrotask(() => this.game.claimRewards()));
    game.on('claim', ({ rewards }) => {
      for (const r of rewards) this.notices.push(`${rewardTitle(r.id)} · 获得${grantText(r.grant)}`);
    });
    if (game.rewards.length > 0) game.claimRewards();
  }

  /** Load the catalog and the local save, request persistent storage, flush on page hide. */
  static async create(onStatus?: (status: SaveStatus) => void): Promise<GameSystemsKit> {
    const catalog = await loadCatalog();
    const saveReadOnly = !(await acquireSaveWriter());
    const store = new SaveStore({ readOnly: saveReadOnly, onStatus });
    if (!saveReadOnly) {
      store.attachLifecycle();
      void store.requestPersistence();
    }
    const kit = new GameSystemsKit(new Game({ catalog, store }), saveReadOnly);
    onStatus?.(store.status);
    return kit;
  }

  balance(): number {
    return this.game.balance;
  }

  pods(): PodTierView[] {
    return this.game.podStatuses().map((s) => ({
      tier: s.tier,
      name: s.def.fullName,
      desc: s.def.desc,
      price: s.def.price,
      owned: s.owned,
      unlocked: s.unlocked,
      lockNote: s.unlocked ? '' : `再探索 ${s.toUnlock} 次解锁`,
      affordable: s.affordable,
    }));
  }

  codex(): CodexPage {
    const { archetypes, traits } = this.game.codexEntries();
    const { rewards, codex } = this.game.state;
    const next = (label: string, current: number, milestones: readonly Milestone[]) => {
      const target = milestones.find(m => !rewards.claimed.includes(m.id));
      return { label, current, target: target?.count, reward: target && grantText(target.grant) };
    };
    const goals = [
      next('馆藏', this.game.museum.length, MUSEUM_MILESTONES),
      next('天体', Object.keys(codex.archetypes).length, CODEX_ARCHETYPE_MILESTONES),
      next('特质', Object.keys(codex.traits).length, CODEX_TRAIT_MILESTONES),
    ];
    const families = this.game.codex().families.map(f => ({
      ...f, reward: f.total >= 2 && !rewards.claimed.includes(`codex:family:${f.family}`)
        ? grantText(FAMILY_COMPLETE_GRANT[f.family]) : undefined,
    }));
    // Only suggest pods whose actual draw pool includes the archetype.
    const firstPod = new Map<string, string>();
    for (const tier of POD_TIERS) {
      for (const grade of GRADES) {
        if (!PODS[tier].odds[grade]) continue;
        for (const { def } of archetypeWeights(this.game.catalog, tier, grade)) {
          if (!firstPod.has(def.id)) firstPod.set(def.id, PODS[tier].fullName);
        }
      }
    }
    const entries = archetypes.map(a => ({
      ...a, pod: firstPod.get(a.id),
      exhibitId: this.game.museum.find(item => item.spec.archetype === a.id)?.id,
    }));
    return { archetypes: entries, traits, goals, families };
  }

  explorationNote(): string {
    return this.game.discovered > 0 ? `已探索 ${this.game.discovered} 次` : '';
  }

  async open(tier: number): Promise<BodySpec | null> {
    if (!isPodTier(tier)) return null;
    try {
      return this.game.openPod(tier).spec;
    } catch (err) {
      if (err instanceof GameError) {
        this.notices.push(OPEN_ERRORS[err.code] ?? '暂时无法开启');
        return null;
      }
      throw err;
    }
  }

  pending(): PendingBody | null {
    const p = this.game.pending;
    if (!p) return null;
    return { spec: p.spec, appraisal: p.appraisal ? toAppraisalView(p.spec, p.appraisal, this.game.catalog) : null };
  }

  async appraise(spec: BodySpec): Promise<AppraisalView> {
    const p = this.game.pending;
    const stored = p && p.id === spec.id ? p.appraisal : (this.game.item(spec.id)?.appraisal ?? null);
    if (stored) return toAppraisalView(spec, stored, this.game.catalog);
    const a = await measureAndAppraise(this.game.catalog, spec, p && p.id === spec.id ? p.tier : 0);
    const now = this.game.pending;
    if (now && now.id === spec.id) {
      this.game.setAppraisal(a);
      return toAppraisalView(spec, now.appraisal ?? a, this.game.catalog);
    }
    return toAppraisalView(spec, a, this.game.catalog);
  }

  private entry(item: CollectionItem): CollectionEntry {
    const appraisal = toAppraisalView(item.spec, item.appraisal, this.game.catalog);
    return {
      kind: appraisal.kind,
      id: item.id,
      spec: item.spec,
      name: item.spec.name,
      code: item.spec.code,
      grade: item.spec.grade,
      value: item.appraisal.value,
      appraisal,
      acquiredAt: item.acquiredAt,
    };
  }

  collect(): CollectionEntry | null {
    const p = this.game.pending;
    if (!p?.appraisal) return null;
    return this.entry(this.game.collect());
  }

  sellPending(): number | null {
    const p = this.game.pending;
    return p?.appraisal ? this.game.sell() : null;
  }

  sellFromMuseum(id: string): number | null {
    return this.game.item(id) ? this.game.sellFromMuseum(id) : null;
  }

  collectionSize(): number {
    return this.game.museum.length;
  }

  collected(id: string): CollectionEntry | null {
    const item = this.game.item(id);
    return item ? this.entry(item) : null;
  }

  collection(): CollectionEntry[] {
    return this.game.museum.map((c) => this.entry(c));
  }

  totalValue(): number {
    return this.game.museumValue();
  }

  drainNotices(): string[] {
    return this.notices.splice(0);
  }

  exportSave(): string {
    return this.game.exportSave();
  }

  retrySave(): boolean {
    return this.game.flush();
  }

  previewImport(text: string) {
    const result = this.game.prepareImport(text);
    if (!result.ok) return null;
    const summary = (s: SaveData) => ({
      discovered: s.discovered, count: s.collection.length, balance: s.balance,
      pods: s.pods.reduce((sum, n) => sum + n, 0), pending: s.pending?.spec.name,
    });
    return { current: summary(this.game.state), backup: summary(result.data), repaired: result.repairs.length > 0 };
  }

  importSave(text: string): 'ok' | 'invalid' | 'storage' {
    const r = this.game.importSave(text);
    return r.ok ? 'ok' : r.error === 'storage' ? 'storage' : 'invalid';
  }

  resetSave(): boolean {
    return this.game.reset();
  }
}
