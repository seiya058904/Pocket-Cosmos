import type { CodexPage, CollectionEntry, GameKit, PendingBody } from '../stage/kits';
import type { AppraisalView, PodTierView } from '../ui/UI';
import { acquireSaveWriter, SaveStore } from '../save/store';
import type { CollectionItem } from '../save/schema';
import type { Appraisal } from './appraisal';
import { loadCatalog, type Catalog } from './catalog';
import { FAMILY_WEIGHTS, type RewardGrant } from './economy';
import { Game, GameError, measureAndAppraise, type GameErrorCode } from './game';
import { PODS, POD_TIERS, isPodTier } from './pods';
import type { BodySpec } from './spec';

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
    for (const w of game.warnings) this.notices.push(w.message);
    game.on('warning', (w) => this.notices.push(w.message));
    game.on('unlock', ({ tier }) => this.notices.push(`${PODS[tier].fullName}已解锁`));
    game.on('rescue', ({ tier }) => this.notices.push(`赠送${PODS[tier].fullName} ×1`));
    game.on('reward', () => queueMicrotask(() => this.game.claimRewards()));
    game.on('claim', ({ rewards }) => {
      for (const r of rewards) this.notices.push(`${rewardTitle(r.id)} · 获得${grantText(r.grant)}`);
    });
    if (game.rewards.length > 0) game.claimRewards();
  }

  /** Load the catalog and the local save, request persistent storage, flush on page hide. */
  static async create(): Promise<GameSystemsKit> {
    const catalog = await loadCatalog();
    const saveReadOnly = !(await acquireSaveWriter());
    const store = new SaveStore({ readOnly: saveReadOnly });
    if (!saveReadOnly) {
      store.attachLifecycle();
      void store.requestPersistence();
    }
    return new GameSystemsKit(new Game({ catalog, store }), saveReadOnly);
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
    return this.game.codexEntries();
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
    return {
      id: item.id,
      spec: item.spec,
      name: item.spec.name,
      code: item.spec.code,
      grade: item.spec.grade,
      value: item.appraisal.value,
      appraisal: toAppraisalView(item.spec, item.appraisal, this.game.catalog),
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

  importSave(text: string): 'ok' | 'invalid' | 'storage' {
    const r = this.game.importSave(text);
    return r.ok ? 'ok' : r.error === 'storage' ? 'storage' : 'invalid';
  }

  resetSave(): boolean {
    return this.game.reset();
  }
}
