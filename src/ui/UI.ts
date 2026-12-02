import { h, icon, ICONS } from './dom';
import { countUp, createSeal, Dial, formatNumber, GRADE_COLORS, GRADE_NAMES, stardustAmount } from './widgets';

export type UIMode = 'boot' | 'observatory' | 'birth' | 'appraisal' | 'sealing' | 'selling' | 'museum' | 'inspect';

export interface PodTierView {
  tier: number;
  name: string;
  desc: string;
  price: number;
  /** Pods of this tier the player owns (free pods). */
  owned: number;
  unlocked: boolean;
  /** Shown instead of the action when locked, e.g. 再探索 4 次解锁. */
  lockNote: string;
  affordable: boolean;
}

export interface AppraisalView {
  code: string;
  name: string;
  kind: string;
  grade: number;
  ecology: number;
  /** Ecology doesn't apply to this kind of body (stars, giants, anomalies): the dial reads 无. */
  ecologyNA?: boolean;
  minerals: number;
  energy: number;
  civStage: number;
  civName: string;
  kIndex: number;
  scaleClass: string;
  radiusKm: number;
  resources: string[];
  traits: { name: string; desc: string }[];
  value: number;
}

/** Emblem colours (highlight, body) for each archetype in the codex. */
const EMBLEM: Record<string, [string, string]> = {
  verdant: ['#8fe08a', '#2f6fd8'],
  ocean: ['#58d6e6', '#0d3f8f'],
  glacier: ['#eef7ff', '#6fa0d0'],
  lava: ['#ff9a3a', '#3a1a12'],
  desert: ['#f0c27a', '#a85a32'],
  crystal: ['#d9b0ff', '#4a2a8f'],
  barren: ['#cfc8bd', '#55504a'],
  xeno: ['#f08ad8', '#2fa58a'],
  ecumenopolis: ['#f0e6c8', '#3a4a6a'],
  jovian: ['#f2d3a2', '#a0603a'],
  icegiant: ['#a8ecf6', '#2a6aa0'],
  exoticgiant: ['#ffc0e0', '#7a4ad0'],
  hotjupiter: ['#ffc060', '#5a1a10'],
  reddwarf: ['#ff9a6a', '#7a1a0a'],
  yellowdwarf: ['#fff3c0', '#e0a030'],
  bluegiant: ['#e0f0ff', '#4a7aff'],
  whitedwarf: ['#ffffff', '#8fb0ff'],
  pulsar: ['#c8e0ff', '#3a3a8a'],
  dyson: ['#f5d488', '#4a3a20'],
  ringworld: ['#b0eab0', '#3a5a8a'],
  blackhole: ['#ffc070', '#000000'],
  shattered: ['#ff9a4a', '#3a2a2a'],
  nebula: ['#ff8ac0', '#2ab0c0'],
};

export interface CodexPageView {
  archetypes: Array<{ id: string; family: string; name: string; nameEn: string; blurb: string; seen: boolean; count: number; best: number }>;
  traits: Array<{ id: string; name: string; desc: string; seen: boolean; count: number }>;
}

export interface PlaqueView {
  id: string;
  name: string;
  code: string;
  grade: number;
}

export interface PinView {
  key: string;
  text: string;
  value?: string;
}

export interface SettingsView {
  master: number;
  music: number;
  sfx: number;
  quality: 'low' | 'medium' | 'high';
  quickShows: boolean;
}

export interface UIHandlers {
  onSelectTier(tier: number): void;
  onOpenPod(): void;
  onCollect(): void;
  onSell(): void;
  onMuseum(): void;
  onCodex(): void;
  onBack(): void;
  onMuseumStep(dir: -1 | 1): void;
  onMuseumTakeOut(): void;
  onMuseumSell(): void;
  onMuseumPutBack(): void;
  onFilter(filter: string): void;
  onToggleSound(): void;
  onSkip(): void;
  onSetting<K extends keyof SettingsView>(key: K, value: SettingsView[K]): void;
  onExportSave(): void;
  onImportSave(text: string): void;
  onResetSave(): void;
  getSettings(): SettingsView;
}

export const MUSEUM_FILTERS: Array<[string, string]> = [
  ['all', '全部'],
  ['terrestrial', '行星'],
  ['giant', '巨星'],
  ['star', '恒星'],
  ['rare', '奇观'],
];

/**
 * All screen chrome. It never decides game logic: the flow controller calls these methods and
 * receives intents through `UIHandlers`.
 */
export class UI {
  private readonly root: HTMLElement;
  private mode: UIMode = 'boot';
  private retryPending = false;

  // top bar
  private readonly top: HTMLElement;
  private readonly wordmark: HTMLElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly balanceEl: HTMLElement;
  private readonly soundBtn: HTMLButtonElement;
  private balance = 0;
  private balanceTimer: (() => void) | null = null;

  // observatory
  private readonly picker: HTMLElement;
  private readonly tierName: HTMLElement;
  private readonly tierDesc: HTMLElement;
  private readonly tierDots: HTMLElement;
  private readonly openBtn: HTMLButtonElement;
  private readonly lockNote: HTMLElement;
  private readonly cornerLeft: HTMLElement;
  private readonly museumCount: HTMLElement;
  private readonly cornerRight: HTMLElement;
  private pods: PodTierView[] = [];
  private selectedTier = 0;

  // birth / appraisal
  private readonly titleCard: HTMLElement;
  private readonly skip: HTMLElement;
  private readonly label: HTMLElement;
  private readonly pinsLayer: HTMLElement;
  private pins = new Map<string, HTMLElement>();
  private dials: Dial[] = [];
  private labelParts: { items: HTMLElement[]; seal: HTMLElement; amount: HTMLElement; view: AppraisalView } | null = null;

  // museum
  private readonly museumBar: HTMLElement;
  private readonly museumStats: HTMLElement;
  private readonly filterBtns = new Map<string, HTMLButtonElement>();
  private readonly plaquesLayer: HTMLElement;
  private plaques = new Map<string, HTMLElement>();
  private readonly museumActions: HTMLElement;
  private readonly inspectActions: HTMLElement;
  private readonly museumEmpty: HTMLElement;

  private readonly toasts: HTMLElement;
  private readonly hint: HTMLElement;

  constructor(root: HTMLElement, private readonly handlers: UIHandlers) {
    this.root = root;

    // --- top bar ---
    this.wordmark = h('div', { class: 'wordmark' }, icon(ICONS.orbit, 'orbit-mark'), h('span', { class: 'zh', text: '口袋宇宙' }));
    this.backBtn = h('button', { class: 'text-btn back-link interactive', 'aria-label': '返回观星台', onclick: () => handlers.onBack() }, icon(ICONS.back), h('span', { text: '观星台' }));
    this.balanceEl = stardustAmount(0);
    this.balanceEl.setAttribute('aria-label', '星尘');
    this.soundBtn = h('button', { class: 'icon-btn interactive', 'aria-label': '声音', onclick: () => handlers.onToggleSound() }, icon(ICONS.soundOn));
    const settingsBtn = h('button', { class: 'icon-btn interactive', 'aria-label': '设置', onclick: () => this.openSettings() }, icon(ICONS.settings));
    this.top = h('header', { class: 'hud-top slide-up' }, h('div', {}, this.wordmark, this.backBtn), h('div', { class: 'balance' }, this.balanceEl, this.soundBtn, settingsBtn));

    // --- observatory ---
    this.tierName = h('div', { class: 'tier-name', 'aria-live': 'polite' });
    this.tierDesc = h('div', { class: 'tier-desc' });
    this.tierDots = h('div', { class: 'tier-dots', 'aria-hidden': 'true' });
    this.openBtn = h('button', { class: 'btn primary open-btn interactive', onclick: () => handlers.onOpenPod() });
    this.lockNote = h('div', { class: 'lock-note' });
    const prev = h('button', { class: 'icon-btn interactive', 'aria-label': '上一个探索舱', onclick: () => this.stepTier(-1) }, icon(ICONS.prev));
    const next = h('button', { class: 'icon-btn interactive', 'aria-label': '下一个探索舱', onclick: () => this.stepTier(1) }, icon(ICONS.next));
    this.picker = h('section', { class: 'pod-picker slide-down', 'aria-label': '探索舱' }, h('div', { class: 'tier-row' }, prev, this.tierName, next), this.tierDots, this.tierDesc, this.openBtn, this.lockNote);
    this.museumCount = h('span', { class: 'count', text: '0' });
    this.cornerLeft = h(
      'div',
      { class: 'corner left' },
      h('button', { class: 'text-btn museum-link interactive', onclick: () => handlers.onMuseum() }, h('span', { text: '收藏馆' }), this.museumCount),
      h('button', { class: 'text-btn interactive', text: '图鉴', onclick: () => handlers.onCodex() }),
    );
    this.cornerRight = h('div', { class: 'corner right muted' });

    // --- birth / appraisal ---
    this.titleCard = h('div', { class: 'title-card', 'aria-live': 'polite' });
    this.skip = h('div', { class: 'skip-hint is-hidden', text: '轻触加速' });
    this.label = h('aside', { class: 'label is-hidden interactive', 'aria-label': '鉴定' });
    this.pinsLayer = h('div', { class: 'pins', 'aria-hidden': 'true' });

    // --- museum ---
    this.museumStats = h('div', { class: 'stats' });
    const filters = h('div', { class: 'filters', role: 'group', 'aria-label': '筛选' });
    for (const [key, name] of MUSEUM_FILTERS) {
      const b = h('button', { class: 'text-btn interactive', 'aria-pressed': key === 'all' ? 'true' : 'false', text: name, onclick: () => this.setFilter(key, true) });
      this.filterBtns.set(key, b);
      filters.append(b);
    }
    this.museumBar = h('header', { class: 'museum-bar slide-up is-hidden' }, h('button', { class: 'text-btn back-link interactive', onclick: () => handlers.onBack() }, icon(ICONS.back), h('span', { text: '观星台' })), h('span', { class: 'title', text: '收藏馆' }), this.museumStats, filters);
    this.plaquesLayer = h('div', { class: 'plaques' });
    this.museumActions = h(
      'div',
      { class: 'museum-actions slide-down is-hidden' },
      h('button', { class: 'icon-btn interactive', 'aria-label': '上一件', onclick: () => handlers.onMuseumStep(-1) }, icon(ICONS.prev)),
      h('button', { class: 'btn interactive', text: '取出鉴赏', onclick: () => handlers.onMuseumTakeOut() }),
      h('button', { class: 'icon-btn interactive', 'aria-label': '下一件', onclick: () => handlers.onMuseumStep(1) }, icon(ICONS.next)),
    );
    this.inspectActions = h(
      'div',
      { class: 'museum-actions slide-down is-hidden' },
      h('button', { class: 'btn interactive', text: '放回', onclick: () => handlers.onMuseumPutBack() }),
      h('button', { class: 'btn interactive inspect-sell', onclick: () => handlers.onMuseumSell() }),
    );
    this.museumEmpty = h(
      'div',
      { class: 'museum-empty is-hidden' },
      h('p', { text: '这里还空着。' }),
      h('p', { text: '开启探索舱，把喜欢的天体收藏起来。' }),
      h('button', { class: 'btn interactive', text: '去探索', onclick: () => handlers.onBack() }),
    );

    this.toasts = h('div', { class: 'toasts', 'aria-live': 'polite' });
    this.hint = h('div', { class: 'hint is-hidden' });

    root.append(
      this.pinsLayer,
      this.plaquesLayer,
      this.titleCard,
      this.top,
      this.picker,
      this.cornerLeft,
      this.cornerRight,
      this.label,
      this.museumBar,
      this.museumActions,
      this.inspectActions,
      this.museumEmpty,
      this.hint,
      this.skip,
      this.toasts,
    );
    this.setMode('boot');
  }

  // ---------------------------------------------------------------- modes

  get currentMode(): UIMode {
    return this.mode;
  }

  setMode(mode: UIMode): void {
    // Hints belong to the screen they were shown on.
    if (mode !== this.mode) this.showHint(null);
    this.mode = mode;
    this.root.dataset.mode = mode;
    const show = (el: HTMLElement, on: boolean) => el.classList.toggle('is-hidden', !on);
    show(this.top, mode !== 'boot' && mode !== 'museum' && mode !== 'inspect');
    this.wordmark.style.display = mode === 'observatory' || mode === 'birth' ? '' : 'none';
    this.backBtn.style.display = mode === 'appraisal' ? '' : 'none';
    show(this.picker, mode === 'observatory');
    show(this.cornerLeft, mode === 'observatory');
    show(this.cornerRight, mode === 'observatory');
    show(this.label, mode === 'appraisal');
    show(this.pinsLayer, mode === 'appraisal');
    show(this.museumBar, mode === 'museum' || mode === 'inspect');
    show(this.plaquesLayer, mode === 'museum');
    show(this.museumActions, mode === 'museum' && this.plaques.size > 0);
    // Inspect mode uses the label's own buttons (放回 / 出售).
    show(this.inspectActions, false);
    if (mode !== 'museum') show(this.museumEmpty, false);
    if (mode !== 'birth') this.setSkipHint(false);
    if (mode !== 'appraisal') this.clearPins();
  }

  // ---------------------------------------------------------------- balance & sound

  setBalance(value: number, animate = false): void {
    const text = this.balanceEl.querySelector('.amount-text') as HTMLElement;
    this.balanceTimer?.();
    this.balanceTimer = null;
    const from = this.balance;
    this.balance = value;
    if (!animate || value === from) {
      text.textContent = formatNumber(value);
      return;
    }
    const t0 = performance.now();
    const ms = Math.min(1800, 500 + Math.abs(value - from) * 0.4);
    let raf = 0;
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      text.textContent = formatNumber(from + (value - from) * e);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    this.balanceTimer = () => cancelAnimationFrame(raf);
  }

  /** A little pulse on the balance (each stardust grain landing). */
  bumpBalance(): void {
    this.balanceEl.classList.remove('bump');
    void this.balanceEl.offsetWidth;
    this.balanceEl.classList.add('bump');
  }

  /** Screen position (CSS px) of the balance glyph, where selling streams its stardust. */
  balanceAnchor(): { x: number; y: number } {
    const r = (this.balanceEl.querySelector('.glyph') as Element).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  setMuted(muted: boolean): void {
    this.soundBtn.replaceChildren(icon(muted ? ICONS.soundOff : ICONS.soundOn));
    this.soundBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  // ---------------------------------------------------------------- observatory

  setPods(pods: PodTierView[], selected: number): void {
    this.pods = pods;
    this.selectedTier = Math.max(0, Math.min(pods.length - 1, selected));
    this.renderPod();
  }

  get tier(): number {
    return this.selectedTier;
  }

  setPendingRetry(on: boolean): void {
    if (this.retryPending === on) return;
    this.retryPending = on;
    this.renderPod();
  }

  private stepTier(dir: number): void {
    if (!this.pods.length || this.retryPending) return;
    this.selectedTier = (this.selectedTier + dir + this.pods.length) % this.pods.length;
    this.renderPod();
    this.handlers.onSelectTier(this.selectedTier);
  }

  private renderPod(): void {
    const p = this.pods[this.selectedTier];
    if (!p) return;
    this.tierName.textContent = p.name;
    this.tierDesc.textContent = p.desc;
    this.tierDots.replaceChildren(
      ...this.pods.map((q, i) => h('span', { class: `${i === this.selectedTier ? 'on' : ''} ${q.unlocked ? '' : 'locked'}` })),
    );
    if (this.retryPending) {
      this.openBtn.style.display = '';
      this.openBtn.textContent = '重试';
      this.openBtn.disabled = false;
      this.lockNote.textContent = '有待处置的天体';
      return;
    }
    if (!p.unlocked) {
      this.openBtn.style.display = 'none';
      this.lockNote.textContent = p.lockNote;
      return;
    }
    this.openBtn.style.display = '';
    this.lockNote.textContent = p.owned > 0 ? `余 ${p.owned} 个` : p.affordable ? '' : '星尘不足';
    this.openBtn.replaceChildren();
    if (p.owned > 0) {
      this.openBtn.append(h('span', { text: '开启' }));
    } else {
      this.openBtn.append(h('span', { text: '开启' }), h('span', { class: 'price', text: `✦ ${formatNumber(p.price)}` }));
    }
    this.openBtn.disabled = p.owned <= 0 && !p.affordable;
  }

  /** Height (px) the pod picker covers at the bottom, so the pod can be framed above it. */
  observatoryInset(): number {
    const r = this.picker.getBoundingClientRect();
    return r.height > 0 ? window.innerHeight - r.top + 12 : 0;
  }

  setMuseumCount(n: number): void {
    this.museumCount.textContent = String(n);
  }

  setExplorationNote(text: string): void {
    this.cornerRight.textContent = text;
  }

  // ---------------------------------------------------------------- birth

  setSkipHint(on: boolean): void {
    this.skip.classList.toggle('is-hidden', !on);
  }

  showTitle(name: string, kind: string, grade: number): void {
    this.titleCard.style.setProperty('--accent', GRADE_COLORS[grade] ?? 'var(--brass)');
    this.titleCard.replaceChildren(h('span', { class: 'found', text: '发现新天体' }), h('span', { class: 'name body-name', text: name }), h('span', { class: 'kind', text: kind }));
    void this.titleCard.offsetWidth;
    this.titleCard.classList.add('shown');
  }

  hideTitle(): void {
    this.titleCard.classList.remove('shown');
  }

  // ---------------------------------------------------------------- appraisal label

  /** Fill the label; everything starts hidden and is revealed by `revealStep`. */
  showAppraisal(v: AppraisalView, opts: { collectLabel?: string; sellLabel?: string; inspect?: boolean } = {}): void {
    const accent = GRADE_COLORS[v.grade] ?? 'var(--brass)';
    this.label.style.setProperty('--accent', accent);
    this.root.style.setProperty('--accent', accent);
    const sealSlot = h('div', { class: 'seal-slot' });
    const seal = createSeal(v.grade);
    sealSlot.append(seal);
    const head = h(
      'div',
      { class: 'head' },
      h('div', { class: 'serial num', text: v.code }),
      h('h1', { class: 'name body-name', text: v.name }),
      h('div', { class: 'kind', text: `${v.kind}　${GRADE_NAMES[v.grade] ?? ''}` }),
      sealSlot,
    );
    this.dials = [new Dial('生态'), new Dial('矿产'), new Dial('能源')];
    this.dials[0].setNA(!!v.ecologyNA);
    const dials = h('div', { class: 'dials reveal-item' }, ...this.dials.map((d) => d.el));
    const civScale = h('span', { class: 'civ-scale' }, ...Array.from({ length: 6 }, (_, i) => h('i', { class: i < v.civStage ? 'on' : '' })));
    const facts = h(
      'dl',
      { class: 'facts' },
      h('div', { class: 'fact reveal-item' }, h('dt', { text: '规模' }), h('dd', {}, h('span', { text: `${v.scaleClass}　` }), h('span', { class: 'num', text: `${formatNumber(v.radiusKm)} km` }))),
      h('div', { class: 'fact reveal-item' }, h('dt', { text: '文明' }), h('dd', {}, civScale, h('span', { text: v.civName }), v.civStage > 0 ? h('span', { class: 'num muted', text: `　K ${v.kIndex.toFixed(1)}` }) : null)),
      v.resources.length ? h('div', { class: 'fact reveal-item' }, h('dt', { text: '矿藏' }), h('dd', { text: v.resources.join('、') })) : null,
      v.traits.length
        ? h('div', { class: 'fact reveal-item' }, h('dt', { text: '特质' }), h('dd', {}, h('span', { class: 'traits' }, ...v.traits.map((t) => h('span', { class: 'trait', title: t.desc, text: t.name })))))
        : null,
    );
    const amount = h('span', { class: 'num', text: '0' });
    const valueRow = h('div', { class: 'value-row reveal-item' }, h('span', { class: 'caption', text: '估值' }), h('span', { class: 'amount' }, icon(ICONS.dust, 'glyph'), amount));
    const actions = h(
      'div',
      { class: 'actions reveal-item' },
      h('button', { class: 'btn primary interactive', text: opts.collectLabel ?? '收藏', onclick: () => this.handlers.onCollect() }),
      h('button', { class: 'btn interactive', onclick: () => this.handlers.onSell() }, h('span', { text: opts.sellLabel ?? '出售' }), h('span', { class: 'price', text: `✦ ${formatNumber(v.value)}` })),
    );
    this.label.replaceChildren(head, dials, facts, valueRow, actions);
    const items = [...this.label.querySelectorAll<HTMLElement>('.reveal-item')];
    head.classList.add('reveal-item');
    items.unshift(head);
    this.labelParts = { items, seal: seal as unknown as HTMLElement, amount, view: v };
    this.label.classList.remove('is-hidden');
  }

  /**
   * Reveal the label step by step (the flow syncs this with the scan): 0 head, 1 dials,
   * 2.. facts, then value, then actions. Returns false when there is nothing left.
   */
  revealStep(i: number, onTick?: (step: number) => void): boolean {
    const parts = this.labelParts;
    if (!parts) return false;
    const item = parts.items[i];
    if (!item) return false;
    item.classList.add('shown');
    if (item.classList.contains('dials')) {
      const v = parts.view;
      if (!v.ecologyNA) this.dials[0].set(v.ecology, 1100, onTick);
      window.setTimeout(() => this.dials[1].set(v.minerals, 1100, onTick), 160);
      window.setTimeout(() => this.dials[2].set(v.energy, 1100, onTick), 320);
    }
    if (item.classList.contains('value-row')) countUp(parts.amount, parts.view.value, 1100, () => onTick?.(-1));
    return true;
  }

  get revealSteps(): number {
    return this.labelParts?.items.length ?? 0;
  }

  /** Show everything at once (skip). */
  revealAll(): void {
    const parts = this.labelParts;
    if (!parts) return;
    parts.items.forEach((el) => el.classList.add('shown'));
    const v = parts.view;
    if (!v.ecologyNA) this.dials[0]?.set(v.ecology, 0);
    this.dials[1]?.set(v.minerals, 0);
    this.dials[2]?.set(v.energy, 0);
    parts.amount.textContent = formatNumber(v.value);
    this.stampSeal();
  }

  stampSeal(): void {
    this.labelParts?.seal.classList.add('stamped');
  }

  hideAppraisal(): void {
    this.label.classList.add('is-hidden');
    this.clearPins();
  }

  /** Lock the label's buttons while a sequence runs. */
  setLabelBusy(busy: boolean): void {
    this.label.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = busy));
  }

  // ---------------------------------------------------------------- pins

  showPin(p: PinView): void {
    let el = this.pins.get(p.key);
    if (!el) {
      el = h('div', { class: 'pin' }, h('span', { class: 'dot' }), h('span', { class: 'stem' }), h('span', { class: 'text' }, p.text, p.value ? h('span', { class: 'num', text: p.value }) : null));
      this.pinsLayer.append(el);
      this.pins.set(p.key, el);
    }
    requestAnimationFrame(() => el!.classList.add('shown'));
  }

  /** Position a pin at screen coordinates; `visible` false hides it (e.g. behind the body). */
  placePin(key: string, x: number, y: number, visible: boolean, flip: boolean): void {
    const el = this.pins.get(key);
    if (!el) return;
    el.classList.toggle('hidden-behind', !visible);
    el.classList.toggle('flip', flip);
    const w = el.offsetWidth;
    const dx = flip ? -w + 4.5 : -4.5;
    el.style.transform = `translate(${(x + dx).toFixed(1)}px, ${(y - 9).toFixed(1)}px)`;
  }

  clearPins(): void {
    for (const el of this.pins.values()) el.remove();
    this.pins.clear();
  }

  get pinKeys(): string[] {
    return [...this.pins.keys()];
  }

  // ---------------------------------------------------------------- museum

  setMuseumStats(count: number, total: number): void {
    this.museumStats.replaceChildren(h('span', { text: '共' }), h('span', { class: 'num', text: String(count) }), h('span', { text: '件　馆藏' }), h('span', { class: 'num', text: `✦ ${formatNumber(total)}` }));
    this.setMuseumCount(count);
  }

  setFilter(filter: string, notify = false): void {
    for (const [k, b] of this.filterBtns) b.setAttribute('aria-pressed', k === filter ? 'true' : 'false');
    if (notify) this.handlers.onFilter(filter);
  }

  setPlaques(items: PlaqueView[]): void {
    for (const el of this.plaques.values()) el.remove();
    this.plaques.clear();
    for (const it of items) {
      const chip = createSeal(it.grade);
      chip.classList.add('grade-chip', 'stamped');
      const el = h('div', { class: 'plaque' }, h('span', { class: 'name', text: it.name }), h('span', { class: 'meta' }, chip as unknown as HTMLElement, h('span', { class: 'num', text: it.code })));
      this.plaquesLayer.append(el);
      this.plaques.set(it.id, el);
    }
    const empty = items.length === 0;
    this.museumEmpty.classList.toggle('is-hidden', !(empty && this.mode === 'museum'));
    this.museumActions.classList.toggle('is-hidden', empty || this.mode !== 'museum');
  }

  placePlaque(id: string, x: number, y: number, scale: number, opacity: number): void {
    const el = this.plaques.get(id);
    if (!el) return;
    el.style.opacity = opacity.toFixed(3);
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%) scale(${scale.toFixed(3)})`;
  }

  setInspectSellPrice(value: number): void {
    const b = this.inspectActions.querySelector('.inspect-sell') as HTMLElement;
    b.replaceChildren(h('span', { text: '出售' }), h('span', { class: 'price', text: `✦ ${formatNumber(value)}` }));
  }

  // ---------------------------------------------------------------- feedback

  toast(text: string, ms = 2600): void {
    const el = h('div', { class: 'toast', text });
    this.toasts.append(el);
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 450);
    }, ms);
  }

  showHint(text: string | null): void {
    if (text) this.hint.textContent = text;
    // In the observatory the hint sits in the gap between the pod and the picker.
    if (text && this.mode === 'observatory') this.root.style.setProperty('--hint-bottom', `${Math.round(this.observatoryInset() + 10)}px`);
    // Narrow appraisal: just above the label card at the bottom (wide screens ignore the variable).
    if (text && this.mode === 'appraisal') {
      const top = this.label.getBoundingClientRect().top;
      if (top > window.innerHeight * 0.3) this.root.style.setProperty('--hint-bottom', `${Math.round(window.innerHeight - top + 12)}px`);
    }
    this.hint.classList.toggle('is-hidden', !text);
  }

  // ---------------------------------------------------------------- codex

  openCodex(page: CodexPageView): void {
    const FAMILY_NAMES: Record<string, string> = { terrestrial: '行星', giant: '巨行星', star: '恒星', structure: '巨构', anomaly: '异常天体' };
    const seen = page.archetypes.filter((a) => a.seen).length;
    const traitsSeen = page.traits.filter((t) => t.seen).length;
    const close = () => {
      sheet.remove();
      window.removeEventListener('keydown', onKey);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    const head = h(
      'div',
      { class: 'codex-head' },
      h('h2', { text: '图鉴' }),
      h(
        'span',
        { class: 'progress' },
        h('span', { text: '天体' }),
        h('span', { class: 'num', text: `${seen}/${page.archetypes.length}` }),
        h('span', { text: '　特质' }),
        h('span', { class: 'num', text: `${traitsSeen}/${page.traits.length}` }),
      ),
      h('button', { class: 'btn close interactive', text: '关闭', onclick: close }),
    );
    const sections: HTMLElement[] = [];
    for (const fam of ['terrestrial', 'giant', 'star', 'structure', 'anomaly']) {
      const list = page.archetypes.filter((a) => a.family === fam);
      if (!list.length) continue;
      const plates = list.map((a) => {
        const [c1, c2] = EMBLEM[a.id] ?? ['#9aa4c2', '#2a3050'];
        const emblem = h('span', { class: 'emblem', style: `background: radial-gradient(circle at 34% 30%, ${c1}, ${c2} 72%, #05060c 100%); --glow: ${c1}` });
        const meta = h('span', { class: 'meta' });
        if (a.seen) {
          const chip = createSeal(Math.max(0, a.best));
          chip.classList.add('stamped');
          meta.append(chip as unknown as HTMLElement, h('span', { class: 'num', text: `×${a.count}` }));
        } else {
          meta.append(h('span', { text: '尚未发现' }));
        }
        return h(
          'div',
          { class: `plate ${a.seen ? '' : 'unseen'}`, title: a.seen ? a.blurb : '' },
          emblem,
          h('span', { class: 'title' }, h('span', { class: 'zh', text: a.name }), h('span', { class: 'sub', text: a.seen ? a.blurb : a.nameEn })),
          meta,
        );
      });
      sections.push(h('section', {}, h('h3', { text: FAMILY_NAMES[fam] ?? fam }), h('div', { class: 'plates' }, ...plates)));
    }
    const traits = h(
      'section',
      {},
      h('h3', { text: '特质' }),
      h(
        'div',
        { class: 'trait-list' },
        ...page.traits.map((t) => h('span', { class: `trait-chip ${t.seen ? '' : 'unseen'}`, title: t.seen ? t.desc : '尚未发现', text: t.seen ? t.name : '？？' })),
      ),
    );
    const sheet = h('div', { class: 'codex interactive', role: 'dialog', 'aria-label': '图鉴' }, head, ...sections, traits);
    this.root.append(sheet);
  }

  // ---------------------------------------------------------------- settings

  openSettings(): void {
    const s = this.handlers.getSettings();
    const close = () => sheet.remove();
    const slider = (label: string, key: 'master' | 'music' | 'sfx') => {
      const out = h('span', { class: 'num muted', text: String(Math.round(s[key] * 100)) });
      const input = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round(s[key] * 100)), 'aria-label': label }) as HTMLInputElement;
      input.oninput = () => {
        out.textContent = input.value;
        this.handlers.onSetting(key, Number(input.value) / 100);
      };
      return h('label', { class: 'setting-row' }, h('span', { text: label }), input, out);
    };
    const quality = h('div', { class: 'setting-row' }, h('span', { text: '画质' }));
    const qGroup = h('div', { role: 'group', 'aria-label': '画质' });
    (['low', 'medium', 'high'] as const).forEach((q, i) => {
      const b = h('button', { class: 'text-btn interactive', 'aria-pressed': s.quality === q ? 'true' : 'false', text: ['流畅', '均衡', '精致'][i] });
      b.onclick = () => {
        qGroup.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', 'true');
        this.handlers.onSetting('quality', q);
      };
      qGroup.append(b);
    });
    quality.append(qGroup);
    const quick = h('button', { class: 'text-btn interactive', 'aria-pressed': s.quickShows ? 'true' : 'false', text: s.quickShows ? '已开启' : '已关闭' });
    quick.onclick = () => {
      const on = quick.getAttribute('aria-pressed') !== 'true';
      quick.setAttribute('aria-pressed', on ? 'true' : 'false');
      quick.textContent = on ? '已开启' : '已关闭';
      this.handlers.onSetting('quickShows', on);
    };
    const file = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' }) as HTMLInputElement;
    file.onchange = async () => {
      const f = file.files?.[0];
      if (f) this.handlers.onImportSave(await f.text());
      close();
    };
    let confirmReset = false;
    const reset = h('button', { class: 'text-btn interactive', text: '重新开始' });
    reset.onclick = () => {
      if (!confirmReset) {
        confirmReset = true;
        reset.textContent = '再点一次以清空全部进度';
        return;
      }
      this.handlers.onResetSave();
      close();
    };
    const panel = h(
      'div',
      { class: 'panel interactive', role: 'dialog', 'aria-label': '设置' },
      h('h2', { text: '设置' }),
      slider('总音量', 'master'),
      slider('音乐', 'music'),
      slider('音效', 'sfx'),
      quality,
      h('div', { class: 'setting-row' }, h('span', { text: '简洁演出' }), h('span', { class: 'muted', text: '缩短开启与封装动画' }), quick),
      h(
        'div',
        { class: 'setting-row' },
        h('span', { text: '存档' }),
        h('span', {}, h('button', { class: 'text-btn interactive', text: '导出', onclick: () => this.handlers.onExportSave() }), h('button', { class: 'text-btn interactive', text: '导入', onclick: () => file.click() })),
        reset,
      ),
      file,
      h('button', { class: 'btn interactive', text: '完成', onclick: close }),
    );
    const sheet = h('div', { class: 'sheet interactive', onclick: (e: Event) => e.target === sheet && close() }, panel);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        window.removeEventListener('keydown', onKey);
      }
    };
    window.addEventListener('keydown', onKey);
    this.root.append(sheet);
  }
}
