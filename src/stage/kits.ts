import type * as THREE from 'three';
import type { BodySpec } from '../cosmos/spec';
import type { AppraisalView, PodTierView } from '../ui/UI';
import type { MuseumItem, OrbVisual } from './Museum';

/*
 * The seams between the flow controller and the systems built by other workstreams. Each kit is
 * an interface; `interim.ts` provides stand-ins so the whole loop runs before the real
 * implementations (FX, audio, game systems) are wired in.
 */

export interface PodFx {
  readonly object: THREE.Object3D;
  readonly compileObjects?: readonly THREE.Object3D[];
  setTier(tier: number, dir?: number): void;
  /** 0..1 anticipation before opening. */
  setCharge(t: number): void;
  /** 0..1 bloom open. */
  setOpen(t: number): void;
  /** 0..1 fold away after releasing the dust. */
  setDepart(t: number): void;
  setGradeHint(grade: number, strength: number): void;
  update(time: number, dt: number): void;
}

export type DustPhase = 'burst' | 'disc' | 'condense' | 'dissolve' | 'stream';

export interface DustFx {
  readonly object: THREE.Object3D;
  setGrade(grade: number): void;
  setPhase(phase: DustPhase, t: number): void;
  /** Radius of the protobody (condense) or the dissolving body (dissolve), world units. */
  setRadius(r: number): void;
  /** World-space point the stream flows to. */
  setStreamTarget(p: THREE.Vector3): void;
  /** Overall dust opacity (fades out as the body takes over). */
  setOpacity(a: number): void;
  /** Normalised (0..1 of the stream phase) arrival times of the stream's packets. */
  streamArrivals(): number[];
  /** Drive the swirl from sequence-local seconds (scrubbable), or null for the stage clock. */
  setClock(seconds: number | null): void;
  update(time: number, dt: number): void;
}

export interface GlassFx extends OrbVisual {
  /** 0..1 open the orb to take the body out. */
  setOpen(t: number): void;
}

export interface FxKit {
  pod: PodFx;
  dust: DustFx;
  createOrb(grade: number, role?: 'hero' | 'museum'): GlassFx;
}

/** Every call is optional and must be safe before the audio is unlocked. */
export interface AudioKit {
  /** Optional: precompute heavy buffers while the loader is up (before any gesture). */
  prepare?(): void;
  unlock(): void;
  setMuted(muted: boolean): void;
  muted(): boolean;
  setVolumes(master: number, music: number, sfx: number): void;
  mood(m: 'observatory' | 'birth' | 'appraisal' | 'museum' | 'explore' | 'silence'): void;
  ui(kind: 'tap' | 'hover' | 'toggle' | 'back' | 'confirm' | 'error'): void;
  podCharge(seconds: number, grade: number): void;
  podUnlock(): void;
  podBloom(): void;
  dustSwirl(seconds: number): void;
  dustCondense(seconds: number): void;
  ignite(grade: number): void;
  cool(seconds: number): void;
  stinger(grade: number): void;
  scan(seconds: number): void;
  tick(index: number): void;
  seal(grade: number): void;
  glassTrace(seconds: number): void;
  glassGrow(seconds: number): void;
  glassChime(): void;
  orbPlace(): void;
  dissolve(seconds: number): void;
  coin(index: number): void;
  payoutEnd(): void;
  whoosh(intensity: number, seconds: number): void;
  unlockFanfare(): void;
  /** Optional extras: fade the running timed sounds when the player hurries a sequence. */
  hurry?(): void;
  /** Optional: sequences run `speed` times faster (简洁演出). */
  setTimeScale?(speed: number): void;
  /** Optional: an orb comes to the front of the museum. */
  orbFocus?(): void;
  /** Optional: a reward was granted. */
  milestone?(): void;
  /** Optional: a plain notice. */
  notify?(): void;
  /** Optional: continuous exploration engine & slipstream ambience (pass null on exit). */
  setFlightSound?(state: { speed: number; boost: number; altitude: number; atmospheric: number; presence?: number } | null): void;
}

export interface CollectionEntry extends MuseumItem {
  appraisal: AppraisalView;
  acquiredAt: number;
}

export interface CodexPage {
  archetypes: Array<{ id: string; family: string; name: string; nameEn: string; blurb: string; seen: boolean; count: number; best: number }>;
  traits: Array<{ id: string; name: string; desc: string; seen: boolean; count: number }>;
}

export interface PendingBody {
  spec: BodySpec;
  appraisal: AppraisalView | null;
}

export interface GameKit {
  balance(): number;
  pods(): PodTierView[];
  /** Short line for the observatory corner, e.g. 已探索 18 次. */
  explorationNote(): string;
  /** Consume a pod (or pay) and roll a body; the result is saved as pending immediately. */
  open(tier: number): Promise<BodySpec | null>;
  pending(): PendingBody | null;
  /** Measure and appraise the pending body (stored with it). */
  appraise(spec: BodySpec): Promise<AppraisalView>;
  /** Move the pending body into the museum. */
  collect(): CollectionEntry | null;
  /** Sell the pending body or a specimen; null means there was no sale. */
  sellPending(): number | null;
  sellFromMuseum(id: string): number | null;
  collection(): CollectionEntry[];
  totalValue(): number;
  /** Codex rows for the 图鉴 screen. */
  codex(): CodexPage;
  /** Messages to show after an action (unlocks, rewards). */
  drainNotices(): string[];
  /** Save import/export/reset. */
  exportSave(): string;
  importSave(text: string): 'ok' | 'invalid' | 'storage';
  resetSave(): boolean;
}
