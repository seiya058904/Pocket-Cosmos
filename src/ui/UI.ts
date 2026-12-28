import { formatKm } from '../cosmos/appraisal';
import type { ExploreTelemetry } from '../explore/types';
import type { SaveStatus } from '../save/store';
import { cssEase, DUR, motion } from '../stage/Timeline';
import { h, icon, ICONS } from './dom';
import { museumIndex } from './museumIndex';
import type { MuseumItem } from '../stage/Museum';
import type { CollectionEntry } from '../stage/kits';
import { animateIn, exitMs, reducedMotion } from './motion';
import { countUp, createSeal, Dial, formatNumber, GRADE_NAMES, stardustAmount } from './widgets';

export type UIMode = 'boot' | 'observatory' | 'birth' | 'appraisal' | 'sealing' | 'selling' | 'museum' | 'inspect' | 'explore' | 'approach' | 'returning';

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
  traits: { id: string; name: string; desc: string }[];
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
  eyeball: ['#ffb86a', '#1b6d7c'],
  jovian: ['#f2d3a2', '#a0603a'],
  icegiant: ['#a8ecf6', '#2a6aa0'],
  exoticgiant: ['#ffc0e0', '#7a4ad0'],
  hotjupiter: ['#ffc060', '#5a1a10'],
  roguegiant: ['#6ef2ff', '#241438'],
  reddwarf: ['#ff9a6a', '#7a1a0a'],
  yellowdwarf: ['#fff3c0', '#e0a030'],
  bluegiant: ['#e0f0ff', '#4a7aff'],
  whitedwarf: ['#ffffff', '#8fb0ff'],
  pulsar: ['#c8e0ff', '#3a3a8a'],
  binary: ['#9ed0ff', '#d85028'],
  dyson: ['#f5d488', '#4a3a20'],
  ringworld: ['#b0eab0', '#3a5a8a'],
  alderson: ['#f0cf84', '#266c58'],
  blackhole: ['#ffc070', '#000000'],
  shattered: ['#ff9a4a', '#3a2a2a'],
  nebula: ['#ff8ac0', '#2ab0c0'],
  protodisc: ['#ffbc72', '#4a2038'],
  skyisles: ['#9ce4ca', '#644477'],
  tempest: ['#f7cc84', '#32205a'],
  magnetar: ['#73e3ff', '#8b1c86'],
  cylinder: ['#f5ddb0', '#187088'],
  comet: ['#a8ffec', '#405de3'],
  galaxy: ['#fee69b', '#6336a8'],
};

export interface CodexPageView {
  archetypes: Array<{ id: string; family: string; name: string; nameEn: string; blurb: string; seen: boolean; count: number; best: number; pod?: string; exhibitId?: string }>;
  traits: Array<{ id: string; name: string; desc: string; seen: boolean; count: number }>;
  goals: Array<{ label: string; current: number; target?: number; reward?: string }>;
  families: Array<{ family: string; seen: number; total: number; reward?: string }>;
}

interface SaveSummary {
  discovered: number;
  count: number;
  balance: number;
  pods: number;
  pending?: string;
}

type SavePreview = { current: SaveSummary; backup: SaveSummary; repaired: boolean };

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
  onSelectTier(tier: number, dir?: number): void;
  onOpenPod(): void;
  onCollect(): void;
  onSell(): void;
  onMuseum(focusId?: string | null): void;
  onCodex(): void;
  onBack(): void;
  onFindExhibit(): void;
  onMuseumStep(dir: -1 | 1): void;
  onMuseumTakeOut(): void;
  onMuseumExplore(): void;
  onExplore(): void;
  onExploreExit(): void;
  onExploreToggleView(): void;
  onExploreToggleLight(): void;
  onExploreToggleGuide(): void;
  onTogglePureView(): void;
  onTour(): void;
  onPhoto(): void;
  onMuseumSell(): void;
  onMuseumPutBack(): void;
  onFilter(filter: string): void;
  onToggleSound(): void;
  onSkip(): void;
  onSetting<K extends keyof SettingsView>(key: K, value: SettingsView[K]): void;
  onExportSave(): void;
  onRetrySave(): boolean;
  onPreviewSave(text: string): SavePreview | null;
  onImportSave(text: string): string | null;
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

/** Modes that are cinematics: settings (quality) stay out of reach until they end. */
const CINEMATIC: ReadonlySet<UIMode> = new Set(['birth', 'sealing', 'selling', 'approach', 'returning']);
const MAX_TOASTS = 3;
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]):not([type="file"]), [tabindex]:not([tabindex="-1"])';

interface ToastRec {
  el: HTMLElement;
  text: string;
  timer: number;
}

/**
 * All screen chrome. It never decides game logic: the flow controller calls these methods and
 * receives intents through `UIHandlers`.
 *
 * Regions come and go with `setShown`: a hidden region fades out (exit tokens) and is `inert`,
 * so it is out of the tab order and the accessibility tree. While a modal sheet is open,
 * everything else is inert too.
 */
export class UI {
  private readonly root: HTMLElement;
  private mode: UIMode = 'boot';
  private retryPending = false;
  /** Every region's own visibility (inert = hidden or behind a modal). */
  private readonly regions = new Map<HTMLElement, boolean>();
  private modal: { el: HTMLElement; close: () => void } | null = null;

  // top bar
  private readonly top: HTMLElement;
  private readonly balanceEl: HTMLElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly settingsBtn: HTMLButtonElement;
  private balance = 0;
  private saveSessionNote: HTMLElement | null = null;
  private saveStatus: SaveStatus = 'ready';
  private readonly saveHelp = h('div', { class: 'setting-status', role: 'status' });
  private balanceTimer: (() => void) | null = null;

  // observatory
  private readonly picker: HTMLElement;
  private readonly tierName: HTMLElement;
  private readonly tierDesc: HTMLElement;
  private readonly tierStrip: HTMLElement;
  private readonly openBtn: HTMLButtonElement;
  private readonly lockNote: HTMLElement;
  private readonly libraryNav: HTMLElement;
  private readonly museumCount: HTMLElement;
  private readonly discoveries: HTMLElement;
  private pods: PodTierView[] = [];
  private selectedTier = 0;

  // birth / appraisal
  private readonly titleCard: HTMLElement;
  private readonly skip: HTMLButtonElement;
  private readonly label: HTMLElement;
  private readonly pinsLayer: HTMLElement;
  private readonly exhibit = h('div', { class: 'exhibit' }, h('div', { class: 'details' }));
  private pinRight = 0;
  private pinBottom = 0;
  private readonly pins = new Map<string, { el: HTMLElement; width: number; height: number; x: number; y: number }>();
  /** Read all changed labels together, before applying any projection transforms. */
  private measurePins = false;
  private dials: Dial[] = [];
  private labelParts: { items: HTMLElement[]; seal: HTMLElement; amount: HTMLElement; view: AppraisalView } | null = null;
  private revealTimers: number[] = [];
  private stopCount: (() => void) | null = null;

  // museum
  private readonly museumBar: HTMLElement;
  private readonly museumStats: HTMLElement;
  private readonly museumFocus: HTMLElement;
  private readonly findExhibit: HTMLButtonElement;
  private museumFilter = 'all';
  private readonly filterBtns = new Map<string, HTMLButtonElement>();
  private readonly plaquesLayer: HTMLElement;
  private readonly caption = h('div', { class: 'specimen-title' });
  private captionId?: string;
  private readonly plaques = new Map<string, HTMLElement>();
  private readonly placed = new Set<string>();
  private exhibitCount = 0;
  private readonly museumActions: HTMLElement;
  private readonly museumExploreBtn: HTMLButtonElement;
  private readonly museumEmpty: HTMLElement;
  private readonly museumEmptyTitle: HTMLElement;
  private readonly museumEmptyDetails: HTMLElement;
  private readonly museumEmptyAction: HTMLButtonElement;

  // explore HUD & pure view
  private readonly cancelFlight: HTMLButtonElement;
  private readonly exploreHud: HTMLElement;
  private readonly helpButton: HTMLButtonElement;
  private readonly flightHelp: HTMLElement;
  private readonly exploreTitle: HTMLElement;
  private readonly exploreBadge: HTMLElement;
  private readonly exploreLandmark: HTMLElement;
  private readonly exploreAltLabel: HTMLElement;
  private readonly exploreAlt: HTMLElement;
  private readonly exploreHeading = h('span', { class: 'num course' });
  private readonly exploreSpeedFill: HTMLElement;
  private readonly exploreViewBtn: HTMLButtonElement;
  private readonly exploreGuideBtn: HTMLButtonElement;
  private readonly exploreLightBtn: HTMLButtonElement;
  private readonly pureRestoreBtn: HTMLButtonElement;
  private readonly shutterEl: HTMLElement;
  private shutterTimer = 0;
  private titleFrame = 0;
  private pureView = false;
  private beforePure: HTMLElement | null = null;

  private readonly toasts: HTMLElement;
  private toastList: ToastRec[] = [];
  private readonly hint: HTMLElement;
  private hintSwap = 0;
  private hintBounds: DOMRect | null = null;

  constructor(root: HTMLElement, private readonly handlers: UIHandlers) {
    this.root = root;

    // --- top bar ---
    const wordmark = h('div', { class: 'wordmark' }, icon(ICONS.orbit, 'orbit-mark'), h('span', { class: 'zh', text: '口袋宇宙' }));
    this.balanceEl = stardustAmount(0);
    this.balanceEl.setAttribute('aria-label', '星尘');
    this.soundBtn = h('button', { class: 'icon-btn interactive', 'aria-label': '静音', onclick: () => handlers.onToggleSound() }, icon(ICONS.soundOn));
    this.settingsBtn = h('button', { class: 'icon-btn settings-btn interactive', 'aria-label': '设置', 'aria-haspopup': 'dialog', onclick: () => this.openSettings() }, icon(ICONS.settings));
    this.top = h('header', { class: 'hud-top region slide-up' }, wordmark, h('div', { class: 'balance' }, this.balanceEl, this.soundBtn, this.settingsBtn));

    // --- observatory ---
    this.tierName = h('div', { class: 'tier-name', 'aria-live': 'polite' });
    this.tierDesc = h('div', { class: 'tier-desc' });
    this.tierStrip = h('div', { class: 'tier-strip', role: 'group', 'aria-label': '选择探索舱' });
    this.openBtn = h('button', { class: 'btn primary open-btn interactive', onclick: () => handlers.onOpenPod() });
    this.lockNote = h('span', { class: 'lock-note' });
    const prev = h('button', { class: 'icon-btn interactive', 'aria-label': '上一个探索舱', onclick: () => this.stepTier(-1) }, icon(ICONS.prev));
    const next = h('button', { class: 'icon-btn interactive', 'aria-label': '下一个探索舱', onclick: () => this.stepTier(1) }, icon(ICONS.next));
    this.picker = h('section', { class: 'pod-picker region slide-down', 'aria-label': '探索舱' }, this.tierName, this.tierDesc,
      h('div', { class: 'tier-row' }, prev, this.tierStrip, next), this.openBtn);
    this.picker.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      this.stepTier(e.key === 'ArrowLeft' ? -1 : 1);
      this.tierStrip.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    });
    this.museumCount = h('span', { class: 'count', text: '0' });
    this.libraryNav = h(
      'div',
      { class: 'library-nav region' },
      h('button', { class: 'text-btn museum-link interactive', onclick: () => handlers.onMuseum() }, icon(ICONS.museum), h('span', { text: '收藏馆' }), this.museumCount),
      h('button', { class: 'text-btn atlas-link interactive', 'aria-haspopup': 'dialog', onclick: () => handlers.onCodex() }, icon(ICONS.atlas), h('span', { text: '图鉴' })),
    );
    this.discoveries = h('div', { class: 'discoveries muted region' });
    wordmark.after(this.libraryNav);
    this.balanceEl.before(this.discoveries);

    // --- birth / appraisal ---
    this.titleCard = h('div', { class: 'title-card', 'aria-live': 'polite' });
    this.skip = h('button', { class: 'text-btn skip-hint interactive', text: '加速演出', onclick: () => handlers.onSkip() });
    this.label = h('aside', { class: 'label', 'aria-label': '鉴定' }, this.exhibit);
    this.pinsLayer = h('div', { class: 'pins', 'aria-hidden': 'true' });

    // --- museum ---
    this.museumStats = h('div', { class: 'stats' });
    this.museumFocus = h('span', { class: 'selection num', role: 'status' });
    const filters = h('div', { class: 'filters', role: 'group', 'aria-label': '筛选' });
    for (const [key, name] of MUSEUM_FILTERS) {
      const b = h('button', { class: 'text-btn interactive', 'aria-pressed': key === 'all' ? 'true' : 'false', text: name, onclick: () => this.setFilter(key, true) });
      this.filterBtns.set(key, b);
      filters.append(b);
    }
    this.findExhibit = h('button', { class: 'text-btn interactive find-exhibit', 'aria-label': '查找藏品',
      title: '查找藏品 (/)', 'aria-keyshortcuts': '/', onclick: () => handlers.onFindExhibit() }, icon(ICONS.search), h('span', { text: '查找' }));
    this.museumBar = h(
      'header',
      { class: 'museum-bar region slide-up' },
      h('button', { class: 'text-btn back-link interactive', 'aria-label': '返回观星台', onclick: () => handlers.onBack() }, icon(ICONS.back), h('span', { text: '观星台' })),
      h('span', { class: 'title', text: '收藏馆' }),
      this.museumStats,
      this.findExhibit,
      filters,
    );
    this.plaquesLayer = h('div', { class: 'plaques', 'aria-hidden': 'true' }, this.caption);
    this.museumExploreBtn = h(
      'button',
      { class: 'btn explore-btn interactive', onclick: () => handlers.onMuseumExplore() },
      icon(ICONS.explore, 'btn-ico'),
      h('span', { text: '巡航' }),
    );
    this.museumActions = h(
      'div',
      { class: 'museum-actions region slide-down' },
      h('button', { class: 'icon-btn interactive', 'aria-label': '上一件', onclick: () => handlers.onMuseumStep(-1) }, icon(ICONS.prev)),
      h('button', { class: 'btn primary interactive', text: '取出鉴赏', onclick: () => handlers.onMuseumTakeOut() }),
      this.museumExploreBtn,
      this.museumFocus,
      h('button', { class: 'icon-btn interactive', 'aria-label': '下一件', onclick: () => handlers.onMuseumStep(1) }, icon(ICONS.next)),
    );
    this.museumEmptyTitle = h('p');
    this.museumEmptyDetails = h('p', { text: '开启探索舱，把喜欢的天体收藏起来。' });
    this.museumEmptyAction = h('button', { class: 'btn interactive' });
    this.museumEmptyAction.onclick = () => {
      if (this.museumFilter === 'all') handlers.onBack();
      else {
        this.setFilter('all', true);
        this.filterBtns.get('all')?.focus({ preventScroll: true });
      }
    };
    this.museumEmpty = h('div', { class: 'museum-empty' }, this.museumEmptyTitle, this.museumEmptyDetails, this.museumEmptyAction);

    // --- explore HUD ---
    this.cancelFlight = h('button', { class: 'text-btn cancel-flight interactive region', onclick: () => handlers.onExploreExit() },
      icon(ICONS.back), h('span', { text: '取消巡航' }));
    this.exploreTitle = h('span', { class: 'explore-name body-name' });
    this.exploreBadge = h('span', { class: 'explore-badge' });
    this.exploreLandmark = h('span', { class: 'explore-landmark is-empty' });
    this.exploreAltLabel = h('span', { class: 'muted', text: '高度' });
    this.exploreAlt = h('span', { class: 'num' });
    this.exploreSpeedFill = h('span', { class: 'explore-speed-fill' });
    this.exploreViewBtn = h(
      'button',
      { class: 'text-btn explore-tool interactive', title: '切换视角 (V)', onclick: () => handlers.onExploreToggleView() },
      icon(ICONS.view, 'btn-ico'),
      h('span', { text: '追尾' }),
    );
    this.exploreGuideBtn = h(
      'button',
      { class: 'text-btn explore-guide interactive', title: '自动飞往地标，转向即可接管 (G)', 'aria-pressed':'false',
        hidden:true, onclick: () => handlers.onExploreToggleGuide() },
      icon(ICONS.guide, 'btn-ico'), h('span',{text:'地标导览'}),
    );
    this.exploreLightBtn = h(
      'button',
      { class: 'text-btn explore-tool interactive', title: '切换光照 (L)', onclick: () => handlers.onExploreToggleLight() },
      icon(ICONS.sun, 'btn-ico'),
      h('span', { text: '昼光' }),
    );
    this.helpButton = h('button', {
      class: 'icon-btn interactive', 'aria-expanded': 'false', 'aria-controls': 'flight-help',
      'aria-label': '飞行操作', title: '飞行操作', onclick: () => this.showFlightHelp(!!this.flightHelp.hidden),
    }, icon(ICONS.help));
    this.flightHelp = h('div', { class: 'flight-help', id: 'flight-help', hidden: true },
      h('span', { class: 'keyboard-guide', text: 'W / S 升降　A / D 转向　拖动环视' }),
      h('span', { class: 'keyboard-guide', text: 'Shift 加速　空格缓行　Esc 返回' }),
      h('span', { class: 'touch-guide', text: '在左侧滑动转向和升降，按住右侧按钮调速' }));
    const exploreTop = h(
      'header',
      { class: 'explore-top' },
      h(
        'div',
        { class: 'explore-left' },
        h('button', { class: 'text-btn back-link interactive', 'aria-label': '结束探索', onclick: () => handlers.onExploreExit() }, icon(ICONS.back), h('span', { text: '返回' })),
        h('div', { class: 'explore-ident' }, this.exploreTitle, this.exploreBadge),
      ),
      h(
        'div',
        { class: 'explore-tools' },
        this.exploreViewBtn,
        this.exploreLightBtn,
        this.helpButton,
        h('button', { class: 'icon-btn explore-tool-icon interactive', 'aria-label': '留影', title: '标本留影 (P)', onclick: () => handlers.onPhoto() }, icon(ICONS.camera)),
        h('button', { class: 'icon-btn explore-tool-icon interactive', 'aria-label': '纯净观赏', title: '纯净观赏 (H)', onclick: () => handlers.onTogglePureView() }, icon(ICONS.eye)),
      ),
    );
    const exploreBottom = h(
      'div',
      { class: 'explore-bottom' },
      h(
        'div',
        { class: 'explore-telemetry' },
        h('span', { class: 'tele-item' }, h('span', { class: 'muted', text: '航向' }), this.exploreHeading),
        h('span', { class: 'tele-sep' }),
        h('span', { class: 'tele-item' }, this.exploreAltLabel, this.exploreAlt),
        h('span', { class: 'tele-sep' }),
        h('span', { class: 'tele-item' }, h('span', { class: 'muted', text: '航速' }), h('span', { class: 'explore-speed' }, this.exploreSpeedFill)),
      ),
      h('div', { class: 'explore-nav' }, this.exploreLandmark, this.exploreGuideBtn),
    );
    this.exploreHud = h('div', { class: 'explore-hud region' }, exploreTop, this.flightHelp, exploreBottom);
    this.pureRestoreBtn = h(
      'button',
      { class: 'icon-btn pure-restore interactive is-hidden', 'aria-label': '显示界面', title: '显示界面 (H)', onclick: () => handlers.onTogglePureView() },
      icon(ICONS.eye),
    );
    this.pureRestoreBtn.inert = true;
    // In pure view the first tap anywhere brings back the eye. A drag is
    // still a turn, and releasing the same tap cannot also press the eye.
    window.addEventListener('pointerdown', (e) => {
      if (this.pureView && e.target !== this.pureRestoreBtn && !this.pureRestoreBtn.contains(e.target as Node)) {
        this.showRestore();
      }
    });
    this.shutterEl = h('div', { class: 'shutter-flash', 'aria-hidden': 'true' });

    this.toasts = h('div', { class: 'toasts', 'aria-live': 'polite' });
    this.hint = h('div', { class: 'hint is-hidden' });
    window.addEventListener('resize', () => {
      this.measurePins = true;
      if (!this.hint.classList.contains('is-hidden') || this.hintBounds) this.positionHint();
    });

    root.append(
      this.pinsLayer,
      this.plaquesLayer,
      this.titleCard,
      this.top,
      this.picker,
      this.label,
      this.museumBar,
      this.museumActions,
      this.museumEmpty,
      this.exploreHud,
      this.cancelFlight,
      this.pureRestoreBtn,
      this.shutterEl,
      this.hint,
      this.skip,
      this.toasts,
    );
    for (const el of [this.top, this.settingsBtn, this.picker, this.libraryNav, this.discoveries, this.label, this.pinsLayer, this.museumBar, this.plaquesLayer, this.museumActions, this.museumEmpty, this.exploreHud, this.skip]) {
      this.setShown(el, false);
    }
    this.setMode('boot');
  }

  // ---------------------------------------------------------------- regions

  /** Show or hide a region: fade (CSS), and inert while hidden or behind a modal. */
  private setShown(el: HTMLElement, on: boolean): void {
    this.regions.set(el, on);
    el.classList.toggle('is-hidden', !on);
    el.inert = !on || this.pureView || !!this.modal;
  }

  private syncInert(): void {
    for (const [el, on] of this.regions) el.inert = !on || this.pureView || !!this.modal;
  }

  /** True while a sheet (settings, codex) is open: the game ignores its keyboard shortcuts. */
  get modalOpen(): boolean {
    return !!this.modal;
  }

  // ---------------------------------------------------------------- modes

  get currentMode(): UIMode {
    return this.mode;
  }

  setMode(mode: UIMode): void {
    // Hints belong to the screen they were shown on.
    if (mode !== this.mode) this.showHint(null);
    if (mode !== 'explore' && mode !== 'appraisal' && mode !== 'inspect') this.setPureView(false);
    this.mode = mode;
    this.root.dataset.mode = mode;
    // One header per place: the HUD (with the balance) everywhere but the museum ring and active flight.
    this.setShown(this.cancelFlight, mode === 'approach');
    this.setShown(this.top, mode !== 'boot' && mode !== 'museum' && mode !== 'explore' && mode !== 'approach' && mode !== 'returning');
    this.setShown(this.settingsBtn, !CINEMATIC.has(mode) && mode !== 'explore');
    this.setShown(this.picker, mode === 'observatory');
    this.setShown(this.libraryNav, mode === 'observatory');
    this.setShown(this.discoveries, mode === 'observatory');
    this.setShown(this.label, mode === 'appraisal' || mode === 'inspect');
    this.setShown(this.pinsLayer, mode === 'appraisal' || mode === 'inspect');
    this.setShown(this.museumBar, mode === 'museum');
    this.setShown(this.exploreHud, mode === 'explore');
    if (this.saveSessionNote) {
      const header = mode === 'museum' ? this.museumBar : this.top;
      if (this.saveSessionNote.parentElement !== header) header.append(this.saveSessionNote);
    }
    this.setShown(this.plaquesLayer, mode === 'museum');
    this.syncMuseumChrome();
    if (mode !== 'birth') this.setSkipHint(false);
    if (mode !== 'appraisal' && mode !== 'inspect') this.clearPins();
  }

  setPureView(on: boolean): void {
    if (this.pureView === on) return;
    if (on) this.closeFlightHelp();
    if (on) this.beforePure = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.pureView = on;
    this.syncInert();
    this.root.classList.toggle('is-pure-view', on);
    this.pureRestoreBtn.classList.toggle('is-hidden', !on);
    this.pureRestoreBtn.inert = !on;
    if (on) this.showRestore();
    if (!on && this.beforePure?.isConnected && !this.beforePure.closest('[inert]')) {
      this.beforePure.focus({ preventScroll: true });
      this.beforePure = null;
    }
  }

  private showRestore(): void {
    for (const a of this.pureRestoreBtn.getAnimations()) a.cancel();
    this.pureRestoreBtn.animate([{ opacity: 0.9 }, { opacity: 0.9, offset: 0.7 }, { opacity: 0 }],
      { duration: DUR.scene * 2500, easing: cssEase('inout') });
  }

  get isPureView(): boolean {
    return this.pureView;
  }

  /** Brief tactile ivory plate shutter glint on photo capture (skipped under reduced motion). */
  flashShutter(): void {
    if (reducedMotion()) return;
    window.clearTimeout(this.shutterTimer);
    this.shutterEl.classList.remove('is-flashing');
    void this.shutterEl.offsetWidth;
    this.shutterEl.classList.add('is-flashing');
    this.shutterTimer = window.setTimeout(() => this.shutterEl.classList.remove('is-flashing'), 140);
  }

  closeFlightHelp(): boolean {
    if (this.flightHelp.hidden) return false;
    this.showFlightHelp(false);
    return true;
  }

  private showFlightHelp(on: boolean): void {
    this.helpButton.setAttribute('aria-expanded', String(on));
    this.flightHelp.hidden = !on;
    if (on) animateIn(this.flightHelp, { opacity: 0, transform: 'translateY(-5px)' }, 'quick');
  }

  setExploreMeta(name: string, badge: string): void {
    this.closeFlightHelp();
    this.exploreTitle.textContent = name;
    this.exploreBadge.textContent = badge;
  }

  focusExplore(): void {
    if (document.activeElement === document.body && !this.modalOpen) {
      this.label.querySelector<HTMLButtonElement>('.explore-cta')?.focus({ preventScroll: true });
    }
  }

  updateExploreHud(t: ExploreTelemetry): void {
    const altLabel = t.kind === 'orbital' ? '距心' : '高度';
    if (this.exploreAltLabel.textContent !== altLabel) this.exploreAltLabel.textContent = altLabel;
    const course = String(t.heading).padStart(3, '0') + '°';
    if (this.exploreHeading.textContent !== course) this.exploreHeading.textContent = course;
    const km = t.altitudeKm;
    const altText = km >= 1e11
      ? `${Math.max(0.01, km / 9.461e12).toFixed(2)} ly`
      : km >= 1.5e7
        ? `${(km / 1.496e8).toFixed(2)} AU`
        : km >= 1e4
          ? `${(km / 1e4).toFixed(1)} 万 km`
          : km < 1 ? `${Math.round(km*1000)} m`
            : km < 100 ? `${km.toFixed(1)} km` : `${formatNumber(Math.round(km))} km`;
    if (this.exploreAlt.textContent !== altText) this.exploreAlt.textContent = altText;
    this.exploreSpeedFill.style.transform = `scaleX(${Math.max(0.08, Math.min(1, t.speedNorm)).toFixed(3)})`;
    this.exploreSpeedFill.classList.toggle('is-boost', t.boost > 0.25);
    this.exploreGuideBtn.hidden = t.guideTarget === undefined;
    const guiding = !!t.guideTarget;
    if (this.exploreGuideBtn.getAttribute('aria-pressed') !== String(guiding)) {
      this.exploreGuideBtn.setAttribute('aria-pressed',String(guiding));
      this.exploreGuideBtn.querySelector('span')!.textContent = guiding ? '结束导览' : '地标导览';
    }
    const lm = t.guideTarget ? '前往 ' + t.guideTarget : t.nearestLandmark ?? (t.overLava ? '熔岩海面' : t.overWater ? '海域上空' : '');
    if (this.exploreLandmark.textContent !== lm) {
      this.exploreLandmark.textContent = lm;
      this.exploreLandmark.classList.toggle('is-empty', !lm);
    }
    const viewLabel = t.viewMode === 'chase' ? '追尾' : '座舱';
    const vSpan = this.exploreViewBtn.querySelector('span');
    if (vSpan && vSpan.textContent !== viewLabel) vSpan.textContent = viewLabel;
    const lightLabel = t.lightMode === 'follow' ? '昼光' : '晨昏';
    const lSpan = this.exploreLightBtn.querySelector('span');
    if (lSpan && lSpan.textContent !== lightLabel) lSpan.textContent = lightLabel;
    if (this.exploreLightBtn.hidden === t.lightSupported) this.exploreLightBtn.hidden = !t.lightSupported;
  }

  setMuseumExploreAvailable(available: boolean, label = '巡航'): void {
    this.museumExploreBtn.hidden = !available;
    const span = this.museumExploreBtn.querySelector('span');
    if (span) span.textContent = label;
  }

  /** Actions or the empty state, depending on what the ring holds. */
  private syncMuseumChrome(): void {
    const inMuseum = this.mode === 'museum';
    this.setShown(this.museumActions, inMuseum && this.exhibitCount > 0);
    const empty = inMuseum && this.exhibitCount === 0;
    this.setShown(this.museumEmpty, empty);
    if (!empty) return;
    const filtered = this.museumFilter !== 'all';
    this.museumEmptyTitle.textContent = filtered ? '此筛选下没有藏品。' : '这里还空着。';
    this.museumEmptyDetails.hidden = filtered;
    this.museumEmptyAction.textContent = filtered ? '查看全部' : '去探索';
  }

  // ---------------------------------------------------------------- balance & sound

  setBalance(value: number, animate = false): void {
    const text = this.balanceEl.querySelector('.amount-text') as HTMLElement;
    this.balanceTimer?.();
    this.balanceTimer = null;
    const from = this.balance;
    this.balance = value;
    if (!animate || value === from || reducedMotion()) {
      text.textContent = formatNumber(value);
      return;
    }
    // Starts from what is on screen (an interrupted count continues, never jumps).
    const shown = Number((text.textContent ?? '').replace(/,/g, ''));
    const start = Number.isFinite(shown) ? shown : from;
    const t0 = performance.now();
    const ms = Math.min(1800, 500 + Math.abs(value - start) * 0.4);
    let raf = 0;
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      text.textContent = formatNumber(start + (value - start) * motion.standard(p));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    this.balanceTimer = () => cancelAnimationFrame(raf);
  }

  /** A little pulse on the balance (each stardust grain landing). */
  bumpBalance(): void {
    if (reducedMotion() || typeof this.balanceEl.animate !== 'function') return;
    this.balanceEl.animate([{}, { transform: 'scale(1.1)', color: '#fff3d8', offset: 0.4 }, {}], { duration: DUR.base * 1000, easing: cssEase('standard') });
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
    // Only on the observatory (a stray key during a sequence must not rebuild the pod).
    if (!this.pods.length || this.mode !== 'observatory' || this.retryPending) return;
    if (!dir) return;
    this.selectedTier = (this.selectedTier + dir + this.pods.length) % this.pods.length;
    this.renderPod();
    const from = { opacity: 0, transform: `translateX(${Math.sign(dir) * 10}px)` };
    animateIn(this.tierName, from, 'base');
    animateIn(this.tierDesc, { opacity: 0 }, 'base');
    this.handlers.onSelectTier(this.selectedTier, Math.sign(dir));
  }

  private renderPod(): void {
    const p = this.pods[this.selectedTier];
    if (!p) return;
    this.tierName.textContent = p.name;
    this.tierDesc.textContent = p.desc;
    for (const [i, tier] of this.pods.entries()) {
      let b = this.tierStrip.children[i] as HTMLButtonElement | undefined;
      if (!b) {
        b = h('button', { class: 'tier-option interactive', onclick: () => this.stepTier(i - this.selectedTier) },
          h('span', { text: tier.name.replace(/探索舱$/, '') }), h('span', { class: 'tier-stock num' }), icon(ICONS.lock));
        this.tierStrip.append(b);
      }
      const locked = !tier.unlocked && !tier.owned;
      b.classList.toggle('locked', locked);
      const stock = b.querySelector<HTMLElement>('.tier-stock')!;
      stock.textContent = tier.owned ? `×${tier.owned}` : '';
      stock.hidden = !tier.owned;
      b.setAttribute('aria-label', locked ? tier.name + '，' + tier.lockNote : tier.owned ? `${tier.name}，余 ${tier.owned} 个` : tier.name);
      b.setAttribute('aria-pressed', String(i === this.selectedTier));
      b.tabIndex = i === this.selectedTier ? 0 : -1;
    }
    this.picker.querySelectorAll<HTMLButtonElement>('.tier-row button').forEach(b => b.disabled = this.retryPending);
    // The button keeps its place for every tier (locked reads 未解锁), so nothing jumps.
    this.openBtn.replaceChildren();
    if (this.retryPending) {
      this.openBtn.textContent = '重试';
      this.openBtn.disabled = false;
      this.tierDesc.textContent = '有待鉴赏的天体';
      return;
    }
    // Ownership permits opening a gift before purchases unlock (Game.openBlocker).
    if (!p.owned && (!p.unlocked || !p.affordable)) {
      const alternative = this.pods.find(t => t.owned > 0) ?? this.pods.find(t => t.unlocked && t.affordable);
      const cheapest = this.cheapestPod();
      if (alternative) {
        this.tierDesc.replaceChildren(h('button', {
          class: 'pod-link interactive',
          text: `切换到${alternative.name}${alternative.owned ? ` · 免费 ×${alternative.owned}` : ''}`,
          onclick: () => {
            this.stepTier(alternative.tier - this.selectedTier);
            (this.tierStrip.children[this.selectedTier] as HTMLElement).focus({ preventScroll: true });
          },
        }));
      } else if (cheapest) {
        this.tierDesc.replaceChildren(h('button', {
          class: 'pod-link interactive', text: `还差 ${formatNumber(cheapest.price - this.balance)} 星尘 · 去收藏馆出售`,
          onclick: () => this.handlers.onMuseum(null),
        }));
      }
    }
    if (!p.unlocked && p.owned <= 0) {
      this.openBtn.append(icon(ICONS.lock), h('span', { text: '未解锁' }), this.lockNote);
      this.openBtn.disabled = true;
      this.lockNote.textContent = p.lockNote;
      return;
    }
    this.lockNote.textContent = p.owned > 0 ? `余 ${p.owned} 个` : p.affordable ? '' : '星尘不足';
    this.openBtn.append(h('span', { text: p.owned ? '开启探索舱' : '购买并开启' }), this.lockNote);
    if (p.owned <= 0) this.openBtn.append(h('span', { class: 'price', text: `✦ ${formatNumber(p.price)}` }));
    this.openBtn.disabled = p.owned <= 0 && !p.affordable;
  }

  private cheapestPod(): PodTierView | undefined {
    return this.pods.filter(t => t.unlocked).sort((a, b) => a.price - b.price)[0];
  }

  /** Height (px) the pod picker covers at the bottom, so the pod can be framed above it. */
  observatoryInset(): number {
    return window.innerHeight - this.picker.offsetTop + 12;
  }

  /** Read geometry only at scene boundaries and resize, independent of CSS entrance transforms. */
  appraisalInsets(): [number, number] {
    // The grid persists even on a first direct flight from the museum.
    // Measure its outer edge. The portrait grid has inner safe-area padding.
    const grid = this.exhibit;
    // The grid lives inside the page margin. Align the projected centre
    // with the viewing tools, including this margin at wide resolutions.
    const right = grid.offsetLeft ? innerWidth - grid.offsetLeft - (grid.firstElementChild as HTMLElement).offsetLeft : 0;
    const bottom = right ? 0 : innerHeight - grid.offsetTop;
    this.pinRight = innerWidth - right - 8;
    this.pinBottom = innerHeight - (bottom || Math.max(90, grid.offsetTop + 32)) - 6;
    this.root.style.setProperty('--subject-x', (innerWidth - right) / 2 + 'px');
    this.root.style.setProperty('--subject-bottom', bottom + 'px');
    if (this.hintBounds) this.positionHint();
    return [right, bottom];
  }

  setMuseumCount(n: number): void {
    this.museumCount.textContent = String(n);
  }

  setExplorationNote(text: string): void {
    this.discoveries.textContent = text || '尚未探索';
  }

  // ---------------------------------------------------------------- birth

  setSkipHint(on: boolean): void {
    this.setShown(this.skip, on);
  }

  showTitle(name: string, kind: string, grade: number): void {
    this.titleCard.style.setProperty('--accent', `var(--g${grade}, var(--brass))`);
    this.titleCard.replaceChildren(h('span', { class: 'found', text: '发现新天体' }), h('span', { class: 'name body-name', text: name }), h('span', { class: 'kind', text: kind }));
    // Start from the hidden style so the entrance always plays.
    this.titleCard.classList.remove('shown');
    this.titleFrame = requestAnimationFrame(() => this.titleCard.classList.add('shown'));
  }

  hideTitle(): void {
    cancelAnimationFrame(this.titleFrame);
    this.titleCard.classList.remove('shown');
  }

  // ---------------------------------------------------------------- appraisal label

  /** Is this specimen already laid out behind the formation sequence? */
  hasPreparedAppraisal(v: AppraisalView): boolean {
    return this.labelParts?.view === v;
  }

  /** Build the card independently of visibility. setMode owns the
   * transition and keeps the controls inert until they are needed. */
  prepareAppraisal(v: AppraisalView, opts: { collectLabel?: string; sellLabel?: string; exploreLabel?: string | null } = {}): void {
    this.clearRevealTimers();
    const scroll = this.labelParts?.view === v ? this.exhibit.firstElementChild?.scrollTop : 0;
    const accent = `var(--g${v.grade}, var(--brass))`;
    this.label.style.setProperty('--accent', accent);
    this.root.style.setProperty('--accent', accent);
    const sealSlot = h('div', { class: 'seal-slot' });
    const seal = createSeal(v.grade);
    sealSlot.append(seal);
    const head = h(
      'div',
      { class: 'head' },
      h('div', { class: 'serial num', text: v.code }),
      h('h1', { class: v.name.length > 5 ? 'name body-name extended' : 'name body-name', text: v.name }),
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
      h('div', { class: 'fact reveal-item' }, h('dt', { text: '规模' }), h('dd', {}, h('span', { text: `${v.scaleClass}　` }), h('span', { class: 'num', text: formatKm(v.radiusKm) }))),
      h('div', { class: 'fact reveal-item' }, h('dt', { text: '文明' }), h('dd', {}, civScale, h('span', { text: v.civName }), v.civStage > 0 ? h('span', { class: 'num muted', text: `　K ${v.kIndex.toFixed(1)}` }) : null)),
      v.resources.length ? h('div', { class: 'fact reveal-item' }, h('dt', { text: '矿藏' }), h('dd', { text: v.resources.join('、') })) : null,
      v.traits.length
        ? h('div', { class: 'fact reveal-item' }, h('dt', { text: '特质' }), h('dd', {}, this.traitList(v.traits, false)))
        : null,
    );
    const amount = h('span', { class: 'num', text: '0' });
    const tools = h(
      'div',
      { class: 'explore-row reveal-item' },
      opts.exploreLabel ? h(
        'button', { class: 'btn explore-cta interactive', onclick: () => this.handlers.onExplore() },
        icon(ICONS.explore), h('span', { text: opts.exploreLabel }),
      ) : null,
      h('button', { class: 'icon-btn tour interactive', onclick: () => this.handlers.onTour() }),
      h('button', { class: 'icon-btn interactive', 'aria-label': '留影', title: '留影 (P)', onclick: () => this.handlers.onPhoto() }, icon(ICONS.camera)),
      h('button', { class: 'icon-btn interactive', 'aria-label': '纯净观赏', title: '纯净观赏 (H)', onclick: () => this.handlers.onTogglePureView() }, icon(ICONS.eye)),
    );
    const actions = h(
      'div',
      { class: 'actions value-row reveal-item' },
      h('button', { class: 'btn primary interactive', onclick: () => this.handlers.onCollect() },
        icon(ICONS.collect), h('span', { text: opts.collectLabel ?? '收藏' })),
      h('button', {
        class: 'btn sell interactive', title: '出售后化为星尘，无法找回',
        onclick: () => this.mode === 'inspect' ? this.confirmSale(v) : this.handlers.onSell(),
      }, h('span', { text: opts.sellLabel ?? '出售' }), h('span', { class: 'amount price', 'aria-label': '估值 ' + formatNumber(v.value) + ' 星尘' }, '✦ ', amount)),
    );
    const details = h('div', { class: 'details interactive', tabindex: '0', 'aria-label': '天体档案' }, head, dials, facts);
    this.exhibit.replaceChildren(details, tools, actions);
    this.setTourPlaying(false);
    if (scroll) details.scrollTop = scroll;
    const items = [...this.label.querySelectorAll<HTMLElement>('.reveal-item')];
    head.classList.add('reveal-item');
    items.unshift(head);
    this.labelParts = { items, seal: seal as unknown as HTMLElement, amount, view: v };
  }

  private confirmSale(v: AppraisalView): void {
    let close = () => {};
    const after = this.balance + v.value;
    const cheapest = this.cheapestPod();
    const gap = cheapest && this.pods.every(t => !t.owned) && after < cheapest.price
      ? `，买${cheapest.name.replace(/探索舱$/, '舱')}还差 ${formatNumber(cheapest.price - after)}` : '';
    const cancel = h('button', { class: 'btn interactive', text: '取消', onclick: () => close() });
    const panel = h('div', { class: 'panel interactive', role: 'dialog', 'aria-modal': 'true', 'aria-label': '出售藏品', tabindex: '-1' },
      h('h2', { text: '出售藏品' }),
      h('p', { text: `「${v.name}」将化为 ${formatNumber(v.value)} 星尘，无法找回。` }),
      h('p', { text: `出售后有 ${formatNumber(after)} 星尘${gap}。` }),
      h('div', { class: 'actions' }, cancel, h('button', {
        class: 'btn danger interactive', text: '确认出售',
        onclick: () => {
          close();
          if (this.mode === 'inspect' && this.labelParts?.view === v) this.handlers.onSell();
        },
      })));
    const sheet = h('div', { class: 'sheet interactive', onclick: (e: Event) => e.target === sheet && close() }, panel);
    close = this.openModal(sheet, panel);
    cancel.focus();
  }

  private clearRevealTimers(): void {
    for (const t of this.revealTimers) window.clearTimeout(t);
    this.revealTimers = [];
    this.stopCount?.();
    this.stopCount = null;
  }

  /**
   * Reveal the label step by step (the flow syncs this with the scan): 0 head, 1 dials,
   * 2.. facts, then value, then actions. `speed` > 1 when the player hurries the scan.
   * Returns false when there is nothing left.
   */
  revealStep(i: number, onTick?: (step: number) => void, speed = 1): boolean {
    const parts = this.labelParts;
    if (!parts) return false;
    const item = parts.items[i];
    if (!item) return false;
    item.classList.add('shown');
    const ms = 1100 / Math.max(1, speed);
    if (item.classList.contains('dials')) {
      const v = parts.view;
      if (!v.ecologyNA) this.dials[0].set(v.ecology, ms, onTick);
      this.revealTimers.push(window.setTimeout(() => this.dials[1].set(v.minerals, ms, onTick), 160 / speed));
      this.revealTimers.push(window.setTimeout(() => this.dials[2].set(v.energy, ms, onTick), 320 / speed));
    }
    if (item.classList.contains('value-row')) this.stopCount = countUp(parts.amount, parts.view.value, ms, () => onTick?.(-1));
    return true;
  }

  get revealSteps(): number {
    return this.labelParts?.items.length ?? 0;
  }

  /** Show everything at once (skip). */
  revealAll(): void {
    const parts = this.labelParts;
    if (!parts) return;
    this.clearRevealTimers();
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
    this.clearRevealTimers();
    // Focus would otherwise be left on a button inside an inert card.
    if (this.label.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.setShown(this.label, false);
    this.clearPins();
  }

  setTourPlaying(playing: boolean): void {
    const button = this.exhibit.querySelector<HTMLButtonElement>('button.tour');
    if (!button) return;
    const still = reducedMotion();
    const label = still ? '切换视角' : '自动运镜';
    button.setAttribute('aria-label', label);
    if (still) button.removeAttribute('aria-pressed');
    else button.setAttribute('aria-pressed', String(playing));
    button.title = (playing && !still ? '停止运镜' : label) + ' (C)';
    button.replaceChildren(icon(still ? ICONS.orbit : playing ? ICONS.pauseTour : ICONS.tour));
  }

  /** Lock the label's buttons while a sequence runs. */
  setLabelBusy(busy: boolean): void {
    if (!busy && this.labelParts) {
      this.stopCount?.();
      this.stopCount = null;
      this.labelParts.amount.textContent = formatNumber(this.labelParts.view.value);
    }
    this.label.querySelectorAll('button').forEach((b) => {
      (b as HTMLButtonElement).disabled = busy;
      if (busy) b.setAttribute('aria-busy', 'true');
      else b.removeAttribute('aria-busy');
    });
  }

  // ---------------------------------------------------------------- pins

  showPin(p: PinView): void {
    let pin = this.pins.get(p.key);
    if (!pin) {
      const el = h('div', { class: 'pin' }, h('span', { class: 'dot' }), h('span', { class: 'stem' }), h('span', { class: 'text' }, p.text, p.value ? h('span', { class: 'num', text: p.value }) : null));
      this.pinsLayer.append(el);
      pin = { el, width: 0, height: 0, x: 0, y: -Infinity };
      this.measurePins = true;
      this.pins.set(p.key, pin);
    }
    const { el } = pin;
    requestAnimationFrame(() => el.classList.add('shown'));
  }

  /** Position a pin at screen coordinates; `visible` false hides it (e.g. behind the body). */
  placePin(key: string, x: number, y: number, visible: boolean, flip: boolean): void {
    const pin = this.pins.get(key);
    if (!pin) return;
    const { el, width: w, height: h } = pin;
    if (!flip && x + w > this.pinRight && x - w >= 8) flip = true;
    else if (flip && x - w < 8 && x + w <= this.pinRight) flip = false;
    const dx = flip ? -w + 4.5 : -4.5;
    const top = y - h / 2;
    const hint = this.hintBounds;
    const overlapsHint = hint && x + dx < hint.right + 4 && x + dx + w > hint.left - 4
      && top + h > hint.top - 4 && top < hint.bottom + 4;
    const left = x + dx;
    visible &&= left >= 6 && left + w <= this.pinRight && top >= 48 && top + h <= this.pinBottom;
    for (const other of this.pins.values()) {
      if (!visible || other === pin) break;
      if (left < other.x + other.width + 6 && left + w > other.x - 6
        && top + h > other.y - 4 && top < other.y + other.height + 4) visible = false;
    }
    pin.x = left;
    pin.y = visible && !overlapsHint ? top : -Infinity;
    el.classList.toggle('hidden-behind', !visible);
    el.classList.toggle('hidden-under-hint', Boolean(overlapsHint));
    el.classList.toggle('flip', flip);
    el.style.transform = `translate(${(x + dx).toFixed(1)}px, ${top.toFixed(1)}px)`;
  }

  clearPins(): void {
    for (const { el } of this.pins.values()) el.remove();
    this.pins.clear();
  }

  get pinKeys(): IterableIterator<string> {
    if (this.measurePins) {
      for (const pin of this.pins.values()) {
        pin.width = pin.el.offsetWidth;
        pin.height = pin.el.offsetHeight;
      }
      this.measurePins = false;
    }
    return this.pins.keys();
  }

  // ---------------------------------------------------------------- museum

  showMuseumIndex(items: CollectionEntry[], current: string | undefined, choose: (id: string) => void): void {
    const index = museumIndex(items, current, (id) => {
      close();
      choose(id);
    }, () => close());
    const close = this.openModal(index.sheet, index.panel);
    index.query.focus({ preventScroll: true });
  }

  setMuseumStats(count: number, total: number): void {
    this.findExhibit.hidden = count < 1;
    this.museumStats.replaceChildren(h('span', { text: '共' }), h('span', { class: 'num', text: String(count) }), h('span', { text: '件　馆藏' }), h('span', { class: 'num', text: `✦ ${formatNumber(total)}` }));
    this.setMuseumCount(count);
  }

  setFilter(filter: string, notify = false): void {
    this.museumFilter = filter;
    for (const [k, b] of this.filterBtns) b.setAttribute('aria-pressed', k === filter ? 'true' : 'false');
    if (notify) this.handlers.onFilter(filter);
    this.syncMuseumChrome();
  }

  setMuseumFocus(item: MuseumItem | null, index: number): void {
    this.captionId = item?.id;
    if (item) {
      this.caption.style.setProperty('--accent', `var(--g${item.grade})`);
      this.caption.replaceChildren(
        h('div', { class: 'body-name', text: item.name }),
        h('div', { class: 'specimen-line' }, h('span', { text: GRADE_NAMES[item.grade] }),
          item.kind !== item.name ? h('span', { text: item.kind }) : null, h('span', { class: 'num', text: '✦ ' + formatNumber(item.value) })),
      );
      animateIn(this.caption, { opacity: 0, translate: '0 5px' }, 'base');
    } else this.caption.replaceChildren();
    this.museumFocus.textContent = index >= 0 ? `${index + 1} / ${this.exhibitCount}` : '';
    this.museumFocus.setAttribute('aria-label', item ? `${item.name}，第 ${index + 1} 件，共 ${this.exhibitCount} 件` : '暂无藏品');
    const [left, right] = this.museumActions.querySelectorAll<HTMLButtonElement>('.icon-btn');
    left.disabled = index <= 0;
    right.disabled = index >= this.exhibitCount - 1;
  }

  /** The collection size is independent of the live arc of cases. */
  setPlaques(count: number): void {
    this.exhibitCount = count;
    this.syncMuseumChrome();
  }

  placePlaque(it: PlaqueView, x: number, y: number, scale: number, opacity: number): void {
    if (opacity <= 0) return;
    this.placed.add(it.id);
    let el = this.plaques.get(it.id);
    if (!el) {
      const chip = createSeal(it.grade, 'small');
      chip.classList.add('grade-chip', 'stamped');
      const card = h('div', { class: 'plaque-card' }, h('span', { class: 'name', text: it.name }), h('span', { class: 'meta' }, chip as unknown as HTMLElement, h('span', { class: 'num', text: it.code })));
      el = h('div', { class: 'plaque' }, card);
      this.plaquesLayer.append(el);
      this.plaques.set(it.id, el);
    }
    el.classList.toggle('selected', this.captionId === it.id);
    el.style.opacity = opacity.toFixed(3);
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%) scale(${scale.toFixed(3)})`;
  }

  /** Also retire labels left behind by a jump that skipped their fade. */
  finishPlaques(): void {
    for (const [id, el] of this.plaques) {
      if (this.placed.has(id)) continue;
      el.remove();
      this.plaques.delete(id);
    }
    this.placed.clear();
  }

  // ---------------------------------------------------------------- feedback

  /** A short notice. At most three at once; the same text again only refreshes its timer. */
  toast(text: string, ms = 2600): void {
    const dismiss = (rec: ToastRec) => {
      window.clearTimeout(rec.timer);
      this.toastList = this.toastList.filter((r) => r !== rec);
      rec.el.classList.add('out');
      window.setTimeout(() => rec.el.remove(), exitMs('base'));
    };
    const same = this.toastList.find((r) => r.text === text);
    if (same) {
      window.clearTimeout(same.timer);
      same.timer = window.setTimeout(() => dismiss(same), ms);
      return;
    }
    while (this.toastList.length >= MAX_TOASTS) dismiss(this.toastList[0]);
    const rec: ToastRec = { el: h('div', { class: 'toast', text }), text, timer: 0 };
    rec.timer = window.setTimeout(() => dismiss(rec), ms);
    this.toastList.push(rec);
    this.toasts.append(rec.el);
  }

  /** A quiet hint. A different text while one is showing fades the old one out first. */
  showHint(text: string | null): void {
    window.clearTimeout(this.hintSwap);
    const visible = !this.hint.classList.contains('is-hidden');
    if (!text) {
      this.hint.classList.add('is-hidden');
      if (this.hintBounds) {
        this.hintSwap = window.setTimeout(() => { this.hintBounds = null; }, exitMs('base'));
      }
      return;
    }
    const apply = () => {
      this.hint.textContent = text;
      this.hint.classList.remove('is-hidden');
      this.positionHint();
    };
    if (visible && this.hint.textContent !== text) {
      this.hint.classList.add('is-hidden');
      this.hintSwap = window.setTimeout(apply, exitMs('base'));
    } else {
      apply();
    }
  }

  private positionHint(): void {
    if (this.mode === 'appraisal' || this.mode === 'inspect') {
      this.hintBounds = this.hint.getBoundingClientRect();
    } else {
      this.hintBounds = null;
    }
  }

  // ---------------------------------------------------------------- modal sheets

  /**
   * Open a modal: everything else turns inert, focus moves in (and Tab stays in), Esc closes,
   * and closing plays the exit before removal and hands focus back to where it was.
   */
  private openModal(el: HTMLElement, focusEl: HTMLElement): () => void {
    if (this.modal) {
      // Switching between settings and the comparison should never superimpose both panels.
      const previous = this.modal;
      previous.close();
      previous.el.remove();
      el.classList.add('replacing');
    }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'Tab') {
        const list = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!list.length) return;
        const first = list[0];
        const last = list[list.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !el.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !el.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      window.removeEventListener('keydown', onKey, true);
      if (this.modal?.el === el) this.modal = null;
      el.inert = true;
      focusEl.removeAttribute('aria-modal');
      this.syncInert();
      el.classList.add('closing');
      window.setTimeout(() => el.remove(), exitMs('base'));
      if (opener?.isConnected && !opener.closest('[inert]')) opener.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey, true);
    this.modal = { el, close };
    this.root.append(el);
    this.syncInert();
    focusEl.focus({ preventScroll: true });
    return close;
  }

  // ---------------------------------------------------------------- codex

  private traitList(traits: Array<{ name: string; desc: string; seen?: boolean }>, codex: boolean): HTMLElement {
    const detail = h('span', { class: 'trait-detail', role: 'status', hidden: true });
    let selected: HTMLButtonElement | null = null;
    const buttons = traits.map(t => {
      if (t.seen === false) return h('span', { class: 'trait-chip unseen', title: '尚未发现', text: '？？' });
      const button = h('button', {
        class: codex ? 'trait-chip interactive' : 'trait interactive', text: t.name, title: t.desc, 'aria-expanded': 'false',
        onclick: () => {
          selected?.setAttribute('aria-expanded', 'false');
          selected = selected === button ? null : button;
          selected?.setAttribute('aria-expanded', 'true');
          detail.hidden = !selected;
          detail.textContent = selected ? t.desc : '';
          if (selected) {
            selected.after(detail);
            detail.scrollIntoView({ block: 'nearest' });
          }
        },
      });
      return button;
    });
    return h('span', { class: codex ? 'trait-list' : 'traits' }, ...buttons, detail);
  }

  openCodex(page: CodexPageView): void {
    const FAMILY_NAMES: Record<string, string> = { terrestrial: '行星', giant: '巨行星', star: '恒星', structure: '巨构', anomaly: '异常天体' };
    const seen = page.archetypes.filter((a) => a.seen).length;
    const traitsSeen = page.traits.filter((t) => t.seen).length;
    let close = () => {};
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
      h('button', { class: 'btn close interactive', text: '关闭', onclick: () => close() }),
    );
    const goals = h('section', {}, h('h3', { text: '下一份奖励' }),
      h('div', { class: 'milestones' }, ...page.goals.map(g => h('div', {},
        h('span', { text: g.label }),
        h('span', { class: 'num', text: g.target ? `${g.current}/${g.target}` : String(g.current) }),
        h('span', { text: g.reward ?? '已全部领取' })))));
    const sections: HTMLElement[] = [];
    for (const fam of ['terrestrial', 'giant', 'star', 'structure', 'anomaly']) {
      const list = page.archetypes.filter((a) => a.family === fam);
      if (!list.length) continue;
      const plates = list.map((a) => {
        const [c1, c2] = EMBLEM[a.id] ?? ['#9aa4c2', '#2a3050'];
        const emblem = h('span', { class: 'emblem', style: `background: radial-gradient(circle at 34% 30%, ${c1}, ${c2} 72%, #05060c 100%); --glow: ${c1}` });
        const meta = h('span', { class: 'meta' });
        if (a.seen) {
          const chip = createSeal(Math.max(0, a.best), 'small');
          chip.classList.add('stamped');
          meta.append(chip as unknown as HTMLElement, h('span', { class: 'num', text: `×${a.count}` }));
          if (a.exhibitId) meta.append(h('button', {
            class: 'exhibit-link interactive', text: '看馆藏', 'aria-label': `查看${a.name}馆藏`,
            onclick: () => {
              close();
              this.handlers.onMuseum(a.exhibitId);
            },
          }));
        } else {
          meta.append(h('span', { text: a.pod ? `可在${a.pod.replace(/探索舱$/, '舱')}发现` : '尚未发现' }));
        }
        return h(
          'div',
          { class: `plate ${a.seen ? '' : 'unseen'}`, title: a.seen ? a.blurb : '' },
          emblem,
          h('span', { class: 'title' }, h('span', { class: 'zh', text: a.name }), h('span', { class: 'sub', text: a.seen ? a.blurb : a.nameEn })),
          meta,
        );
      });
      const family = page.families.find(f => f.family === fam);
      const title = h('h3', { text: FAMILY_NAMES[fam] ?? fam });
      if (family) title.append(h('span', { class: 'family-progress',
        text: `${family.seen}/${family.total}${family.reward ? ` · 集齐获得${family.reward}` : ''}` }));
      sections.push(h('section', {}, title, h('div', { class: 'plates' }, ...plates)));
    }
    const traits = h(
      'section',
      {},
      h('h3', { text: '特质' }),
      this.traitList(page.traits, true),
    );
    const sheet = h('div', { class: 'codex interactive', role: 'dialog', 'aria-modal': 'true', 'aria-label': '图鉴', tabindex: '-1' }, head, goals, ...sections, traits);
    close = this.openModal(sheet, sheet);
  }

  // ---------------------------------------------------------------- settings

  setSaveStatus(status: SaveStatus): void {
    if (this.saveStatus === status) return;
    this.saveStatus = status;
    this.saveSessionNote?.remove();
    this.saveSessionNote = null;
    this.saveHelp.replaceChildren();
    if (status === 'ready') return;
    const retry = () => h('button', {
      class: 'text-btn interactive', text: '重试保存',
      onclick: () => this.toast(this.handlers.onRetrySave() ? '进度已保存' : '仍未保存，请先导出备份'),
    });
    const readOnly = status === 'read-only';
    const unsaved = status === 'unsaved';
    const note = h('span', { class: 'save-session-note', role: 'status' },
      readOnly ? '本页进度仅保留在当前会话' : unsaved ? '进度未保存' : '本地保存已暂停',
      unsaved && retry(),
      !readOnly && h('button', { class: 'text-btn interactive', text: '导出备份', onclick: () => this.handlers.onExportSave() }));
    this.saveSessionNote = note;
    (this.mode === 'museum' ? this.museumBar : this.top).append(note);
    this.saveHelp.append(readOnly ? '先导出本页进度，再关闭其他游戏窗口并重新加载。'
      : unsaved ? '进度未保存。请先导出备份，检查浏览器存储空间后重试。'
      : '本地保存已暂停。请先导出本页进度，再重新加载。');
    if (unsaved) this.saveHelp.append(retry());
  }

  private confirmImport(source: string, preview: SavePreview): void {
    let close = () => {};
    const cancel = h('button', { class: 'btn interactive', text: '取消', onclick: () => this.openSettings() });
    const problem = h('p', { class: 'setting-status', role: 'status' });
    const { current, backup, repaired } = preview;
    const row = (label: string, a: number | string, b: number | string) => h('tr', {},
      h('th', { scope: 'row', text: label }),
      ...[a, b].map(value => h('td', { text: typeof value === 'number' ? formatNumber(value) : value })));
    const panel = h('div', { class: 'panel interactive', role: 'dialog', 'aria-modal': 'true', 'aria-label': '导入存档', tabindex: '-1' },
      h('h2', { text: '导入存档' }),
      h('p', { text: '确认后将用备份替换当前进度。' }),
      h('table', { class: 'save-compare' },
        h('thead', {}, h('tr', {}, h('th'), h('th', { scope: 'col', text: '当前' }), h('th', { scope: 'col', text: '备份' }))),
        h('tbody', {},
          row('已探索', current.discovered, backup.discovered),
          row('馆藏', current.count, backup.count),
          row('星尘', current.balance, backup.balance),
          row('探索舱', current.pods, backup.pods),
          row('待鉴赏', current.pending ?? '无', backup.pending ?? '无'))),
      repaired && h('p', { class: 'setting-status', text: '备份中有异常数据，以上为修复后的进度。' }),
      h('button', { class: 'text-btn interactive', text: '导出当前存档', onclick: () => this.handlers.onExportSave() }),
      problem,
      h('div', { class: 'actions' }, cancel, h('button', {
        class: 'btn danger interactive', text: '确认导入',
        onclick: () => {
          if (this.modal?.el !== sheet) return;
          const error = this.handlers.onImportSave(source);
          if (error) problem.textContent = error;
          else close();
        },
      })));
    const sheet = h('div', { class: 'sheet interactive', onclick: (e: Event) => e.target === sheet && close() }, panel);
    close = this.openModal(sheet, panel);
    cancel.focus({ preventScroll: true });
  }

  openSettings(): void {
    // Quality rebuilds materials: never mid-sequence (the button is hidden then, this is a guard).
    if (CINEMATIC.has(this.mode)) return;
    const s = this.handlers.getSettings();
    let close = () => {};
    const slider = (label: string, key: 'master' | 'music' | 'sfx') => {
      const out = h('span', { class: 'num muted', text: String(Math.round(s[key] * 100)) });
      const input = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round(s[key] * 100)), 'aria-label': label }) as HTMLInputElement;
      input.oninput = () => {
        out.textContent = input.value;
        this.handlers.onSetting(key, Number(input.value) / 100);
      };
      return h('label', { class: 'setting-row' }, h('span', { text: label }), input, out);
    };
    const quality = h('div', { class: 'setting-row group-start' }, h('span', { text: '画质' }));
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
    const quick = h('button', { class: 'text-btn switch interactive', 'aria-label': '简洁演出', 'aria-pressed': s.quickShows ? 'true' : 'false', text: s.quickShows ? '已开启' : '已关闭' });
    quick.onclick = () => {
      const on = quick.getAttribute('aria-pressed') !== 'true';
      quick.setAttribute('aria-pressed', on ? 'true' : 'false');
      quick.textContent = on ? '已开启' : '已关闭';
      this.handlers.onSetting('quickShows', on);
    };
    const file = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' }) as HTMLInputElement;
    const importBtn = h('button', { class: 'text-btn interactive', text: '导入', onclick: () => file.click() });
    const importStatus = h('p', { class: 'setting-status', role: 'status' });
    file.onchange = async () => {
      const f = file.files?.[0];
      if (!f || this.modal?.el !== sheet) return;
      file.value = '';
      importBtn.disabled = true;
      importStatus.textContent = '正在读取存档…';
      let source: string;
      try {
        source = await f.text();
      } catch {
        if (this.modal?.el === sheet) {
          importStatus.textContent = '无法读取文件，请重试';
          importBtn.disabled = false;
          if (document.activeElement === document.body) importBtn.focus({ preventScroll: true });
        }
        return;
      }
      if (this.modal?.el !== sheet) return;
      const preview = this.handlers.onPreviewSave(source);
      if (preview) {
        this.confirmImport(source, preview);
        return;
      }
      importStatus.textContent = '无法读取这个存档文件';
      importBtn.disabled = false;
      if (document.activeElement === document.body) importBtn.focus({ preventScroll: true });
    };
    let confirmReset = false;
    const reset = h('button', { class: 'text-btn danger interactive', text: '重新开始' });
    importBtn.disabled = file.disabled = reset.disabled = this.saveStatus !== 'ready' && this.saveStatus !== 'unsaved';
    reset.onclick = () => {
      if (!confirmReset) {
        confirmReset = true;
        reset.textContent = '再点一次清空';
        return;
      }
      this.handlers.onResetSave();
      close();
    };
    const panel = h(
      'div',
      { class: 'panel interactive', role: 'dialog', 'aria-modal': 'true', 'aria-label': '设置', tabindex: '-1' },
      h('h2', { text: '设置' }),
      slider('总音量', 'master'),
      slider('音乐', 'music'),
      slider('音效', 'sfx'),
      quality,
      h('div', { class: 'setting-row' }, h('span', { text: '简洁演出' }), h('span', { class: 'note', text: '缩短场景动画' }), quick),
      h(
        'div',
        { class: 'setting-row group-start backup' },
        h('span', { text: '存档' }),
        h('span', {}, h('button', { class: 'text-btn interactive', text: '导出', onclick: () => this.handlers.onExportSave() }), importBtn),
        reset,
      ),
      file,
      this.saveHelp,
      importStatus,
      h('button', { class: 'btn interactive', text: '完成', onclick: () => close() }),
    );
    const sheet = h('div', { class: 'sheet interactive', onclick: (e: Event) => e.target === sheet && close() }, panel);
    close = this.openModal(sheet, panel);
  }
}
