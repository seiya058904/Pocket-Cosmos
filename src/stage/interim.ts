import * as THREE from 'three';
import { mixSeed, randomSeed, Rng } from '../core/rng';
import { loadAllFamilies, type ArchetypeDef } from '../cosmos/archetypes';
import { buildSpec } from '../cosmos/buildSpec';
import type { BodySpec, Grade } from '../cosmos/spec';
import type { AppraisalView, PodTierView } from '../ui/UI';
import type { AudioKit, CollectionEntry, DustFx, FxKit, GameKit, GlassFx, PendingBody, PodFx } from './kits';
import { SimpleOrb } from './SimpleOrb';

/*
 * Stand-ins used until the real systems are wired in. They are deliberately plain: enough to
 * run the whole loop end to end, nothing more.
 */

// ------------------------------------------------------------------ audio

export class SilentAudio implements AudioKit {
  private isMuted = false;
  unlock() {}
  setMuted(m: boolean) {
    this.isMuted = m;
  }
  muted() {
    return this.isMuted;
  }
  setVolumes() {}
  mood() {}
  ui() {}
  podCharge() {}
  podUnlock() {}
  podBloom() {}
  dustSwirl() {}
  dustCondense() {}
  ignite() {}
  cool() {}
  stinger() {}
  scan() {}
  tick() {}
  seal() {}
  glassTrace() {}
  glassGrow() {}
  glassChime() {}
  orbPlace() {}
  dissolve() {}
  coin() {}
  payoutEnd() {}
  whoosh() {}
  unlockFanfare() {}
}

// ------------------------------------------------------------------ fx

class PlainPod implements PodFx {
  readonly object = new THREE.Group();
  private readonly shell: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private charge = 0;
  private open = 0;
  private depart = 0;

  constructor() {
    this.shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 48, 32),
      new THREE.MeshPhysicalMaterial({ color: 0xe8e2d4, roughness: 0.32, metalness: 0.1, clearcoat: 0.8 }),
    );
    this.shell.scale.set(1, 1.35, 1);
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.6, 2) }));
    this.object.add(this.shell, this.core);
  }

  setTier(tier: number) {
    const colors = [0xe8e2d4, 0x3a4650, 0x2a2440, 0x9fb7d8];
    (this.shell.material as THREE.MeshPhysicalMaterial).color.set(colors[tier] ?? colors[0]);
  }
  setCharge(t: number) {
    this.charge = t;
  }
  setOpen(t: number) {
    this.open = t;
  }
  setDepart(t: number) {
    this.depart = t;
  }
  setGradeHint() {}
  update(time: number) {
    const s = (1 - this.open * 0.9) * (1 - this.depart);
    this.shell.scale.set(s, s * 1.35, s);
    this.shell.visible = s > 0.01;
    this.core.scale.setScalar(1 + this.charge * 0.6 + this.open * 1.4);
    this.core.visible = this.depart < 0.98;
    this.object.position.y = Math.sin(time * 0.8) * 0.06 - this.depart * 0.8;
    this.object.rotation.y = time * 0.3;
  }
}

class NoDust implements DustFx {
  readonly object = new THREE.Group();
  setGrade() {}
  setPhase() {}
  setRadius() {}
  setStreamTarget() {}
  setOpacity() {}
  setClock() {}
  streamArrivals() {
    return [];
  }
  update() {}
}

class PlainGlass extends SimpleOrb implements GlassFx {
  setOpen(t: number) {
    this.setForm(1 - t);
  }
}

export function interimFx(): FxKit {
  return { pod: new PlainPod(), dust: new NoDust(), createOrb: () => new PlainGlass() };
}

// ------------------------------------------------------------------ game

const POD_NAMES = ['近域探索舱', '深空探索舱', '星海探索舱', '奇点探索舱'];
const POD_DESCS = ['近地星域的寻常天体，偶有惊喜', '更远的星域，巨行星与稀有世界', '恒星与高等文明的疆域', '巨构与异常天体'];
const POD_PRICES = [120, 450, 1500, 5000];
const POD_UNLOCK = [0, 6, 18, 40];
const POD_ODDS: number[][] = [
  [70, 24, 5.5, 0.5, 0],
  [40, 38, 17, 4.5, 0.5],
  [10, 35, 35, 16, 4],
  [0, 10, 40, 35, 15],
];
const GRADE_BASE = [90, 220, 600, 1800, 7000];

/** In-memory stand-in for the game model (no persistence). */
export class InterimGame implements GameKit {
  private wallet = 0;
  private owned = [3, 0, 0, 0];
  private discovered = 0;
  private pend: PendingBody | null = null;
  private items: CollectionEntry[] = [];
  private notices: string[] = [];
  private defs: ArchetypeDef[] = [];
  private readonly ready: Promise<void>;
  private serial = 0;

  constructor() {
    this.ready = loadAllFamilies().then((fams) => {
      this.defs = fams.flatMap((f) => [...f.archetypes]);
    });
  }

  balance() {
    return this.wallet;
  }

  pods(): PodTierView[] {
    return POD_NAMES.map((name, tier) => ({
      tier,
      name,
      desc: POD_DESCS[tier],
      price: POD_PRICES[tier],
      owned: this.owned[tier],
      unlocked: this.discovered >= POD_UNLOCK[tier],
      lockNote: `再探索 ${Math.max(0, POD_UNLOCK[tier] - this.discovered)} 次解锁`,
      affordable: this.wallet >= POD_PRICES[tier],
    }));
  }

  explorationNote() {
    return this.discovered ? `已探索 ${this.discovered} 次` : '';
  }

  async open(tier: number): Promise<BodySpec | null> {
    await this.ready;
    if (this.discovered < POD_UNLOCK[tier]) return null;
    if (this.owned[tier] > 0) this.owned[tier]--;
    else if (this.wallet >= POD_PRICES[tier]) this.wallet -= POD_PRICES[tier];
    else return null;
    const rng = new Rng(mixSeed(randomSeed(), this.discovered));
    const odds = POD_ODDS[tier];
    let r = rng.next() * 100;
    let grade = 0;
    for (; grade < 4; grade++) {
      r -= odds[grade];
      if (r <= 0) break;
    }
    const pool = this.defs.filter((d) => d.gradeWeights[grade] > 0);
    const list = pool.length ? pool : this.defs;
    const total = list.reduce((s, d) => s + Math.max(0.01, d.gradeWeights[grade]), 0);
    let pick = rng.next() * total;
    let def = list[0];
    for (const d of list) {
      pick -= Math.max(0.01, d.gradeWeights[grade]);
      if (pick <= 0) {
        def = d;
        break;
      }
    }
    this.discovered++;
    this.serial++;
    const names = ['碧澜', '霜凛', '烬原', '琉汐', '曦岚', '玄渊', '绯岩', '晴岫', '昙曜', '沧溟'];
    const spec = buildSpec(def, rng.int(0, 2 ** 31), grade as Grade, {
      id: `b${this.serial}-${Date.now().toString(36)}`,
      name: names[this.serial % names.length],
      code: `PC-${String(this.serial).padStart(4, '0')}`,
    });
    this.pend = { spec, appraisal: null };
    if (POD_UNLOCK.includes(this.discovered)) this.notices.push(`${POD_NAMES[POD_UNLOCK.indexOf(this.discovered)]}已解锁`);
    return spec;
  }

  pending() {
    return this.pend;
  }

  async appraise(spec: BodySpec): Promise<AppraisalView> {
    const rng = new Rng(mixSeed(spec.seed, 0xa99));
    const def = this.defs.find((d) => d.id === spec.archetype);
    const civNames = ['无', '部落', '农耕', '工业', '行星', '轨道', '恒星'];
    const value = Math.round(GRADE_BASE[spec.grade] * rng.range(0.8, 1.35));
    const v: AppraisalView = {
      code: spec.code,
      name: spec.name,
      kind: def?.name ?? spec.archetype,
      grade: spec.grade,
      ecology: Math.round(rng.range(5, 95)),
      minerals: Math.round(rng.range(5, 95)),
      energy: Math.round(rng.range(5, 95)),
      civStage: spec.civ,
      civName: civNames[spec.civ] ?? '无',
      kIndex: spec.civ * 0.3,
      scaleClass: ['袖珍', '小型', '中型', '巨型'][rng.int(0, 3)],
      radiusKm: Math.round(rng.range(1800, 9000)),
      resources: rng.chance(0.6) ? ['铁', '铜'] : [],
      traits: [],
      value,
    };
    if (this.pend && this.pend.spec.id === spec.id) this.pend.appraisal = v;
    return v;
  }

  collect(): CollectionEntry | null {
    const p = this.pend;
    if (!p || !p.appraisal) return null;
    const entry: CollectionEntry = {
      id: p.spec.id,
      spec: p.spec,
      name: p.spec.name,
      kind: p.appraisal.kind,
      code: p.spec.code,
      grade: p.spec.grade,
      value: p.appraisal.value,
      appraisal: p.appraisal,
      acquiredAt: Date.now(),
    };
    this.items.unshift(entry);
    this.pend = null;
    return entry;
  }

  sellPending(): number | null {
    const p = this.pend;
    if (!p?.appraisal) return null;
    this.wallet += p.appraisal.value;
    this.pend = null;
    return p.appraisal.value;
  }

  sellFromMuseum(id: string): number | null {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const [it] = this.items.splice(i, 1);
    this.wallet += it.value;
    return it.value;
  }

  collectionSize() {
    return this.items.length;
  }

  collected(id: string) {
    return this.items.find(item => item.id === id) ?? null;
  }

  collection() {
    return this.items;
  }

  totalValue() {
    return this.items.reduce((s, x) => s + x.value, 0);
  }

  codex() {
    return { archetypes: [], traits: [], goals: [], families: [] };
  }

  drainNotices() {
    const n = this.notices;
    this.notices = [];
    return n;
  }

  exportSave() {
    return JSON.stringify({ wallet: this.wallet });
  }

  importSave(): 'invalid' {
    return 'invalid';
  }

  resetSave() {
    this.wallet = 0;
    this.owned = [3, 0, 0, 0];
    this.discovered = 0;
    this.items = [];
    this.pend = null;
    return true;
  }
}
