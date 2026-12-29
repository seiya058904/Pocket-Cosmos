import * as THREE from 'three';
import type { BodyAnchor, BodyView } from '../bodies/BodyView';
import { TerrestrialView } from '../bodies/terrestrial/TerrestrialView';
import { FAMILIES, loadFamily } from '../cosmos/archetypes';
import type { BodySpec } from '../cosmos/spec';
import { ExploreInput, type ExploreAction } from '../explore/ExploreInput';
import type { CylinderView } from '../bodies/structure/CylinderView';
import { HabitatFlight } from '../explore/HabitatFlight';
import { OrbitalFlight, orbitalEnvelopeFor } from '../explore/OrbitalFlight';
import { ScoutCraft } from '../explore/ScoutCraft';
import { SurfaceFlight } from '../explore/SurfaceFlight';
import type { ExploreSession } from '../explore/types';
import type { AppraisalView, SettingsView, UI } from '../ui/UI';
import { gradeAccent, gradeColor } from '../fx/palette';
import { reducedMotion } from '../ui/motion';
import type { QualityLevel } from '../render/quality';
import { CameraDirector, carryShot, cloneShot, orbitShot, type Shot } from './CameraDirector';
import type { AudioKit, CollectionEntry, FxKit, GameKit, GlassFx } from './kits';
import { ExhibitTour, TOUR_SECONDS } from './ExhibitTour';
import { clearsLimb, portraitFor } from './portrait';
import { caseLight, Museum, ORB_RADIUS } from './Museum';
import { ScanRing } from './ScanRing';
import type { Stage } from './Stage';
import { acquireCellular } from '../render/cellular';
import { acquireTerrainMicroTexture } from '../render/materials/microTexture';
import { acquireNoise3D } from '../render/noise3d';
import { acquireOpticalDepth } from '../render/opticalDepth';
import { birthPlan, sampleBirth, sellPlan, type BirthSample } from '../fx/timeline';
import { ease, motion, span, Timeline } from './Timeline';

type State = 'boot' | 'observatory' | 'birth' | 'appraisal' | 'sealing' | 'selling' | 'museum' | 'travel' | 'inspect' | 'explore';

const ORIGIN = new THREE.Vector3(0, 0, 0);
const IDENTITY = new THREE.Quaternion();
const OBS_DISTANCE = 4.95;
/** A containment radius loose enough that nothing is constrained. */
const FREE_RADIUS = 6;
const ANCHOR_LABELS: Record<string, string> = { ecology: '生态', civilization: '文明', minerals: '矿产', energy: '能源', scale: '规模', trait: '特质' };

interface Hero {
  spec: BodySpec;
  view: BodyView;
  ready: Promise<unknown>;
  appraisal: AppraisalView | null;
  /** Museum entry when inspecting a collected body. */
  entry: CollectionEntry | null;
}

/**
 * The game's flow controller: one continuous space, every transition a timeline. It owns the
 * camera whenever the player isn't free-looking, drives the FX, the audio and the UI, and asks
 * the game model for every decision.
 */
export class Flow {
  private state: State = 'boot';
  private readonly director: CameraDirector;
  private readonly museum: Museum;
  private readonly scan = new ScanRing();
  private timeline: Timeline | null = null;
  private hero: Hero | null = null;
  private travelOrb: GlassFx | null = null;
  private caseMix = 0;
  private readonly lightTurn = new THREE.Quaternion();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  /** Per-frame scratch for overlay placement (pins and plaques). */
  private readonly ovA = new THREE.Vector3();
  private readonly ovB = new THREE.Vector3();
  private museumFilter = 'all';
  private museumDrag: { id: number; x: number; startX: number; startY: number; time: number; moved: boolean } | null = null;
  private readonly museumRay = new THREE.Raycaster();
  private readonly museumPointer = new THREE.Vector2();
  private pendingQuality: QualityLevel | null = null;
  /** Destination during reversible observatory <-> museum camera travel (null for atomic sequences). */
  private travelDest: 'museum' | 'observatory' | null = null;
  private lastMuseumFocusId: string | null = null;
  private takeOutPrelude: {
    id: string;
    elapsed: number;
    lift: number;
    from: Shot;
    lean: Shot;
  } | null = null;
  /** Real seconds the current timeline has spent held at a gate (keeps ambient motion alive). */
  private heldSeconds = 0;
  /** The pod's current depart amount (0 = in place, 1 = gone), so re-forming resumes smoothly. */
  private podDepart = 0;
  private observatoryDistance = OBS_DISTANCE;
  private podDrag: { id: number; x: number; time: number } | null = null;
  private podTurn = 0;
  private podVelocity = 0;
  private unbindInput: (() => void) | null = null;
  /** Active planetary/orbital exploration session. */
  private readonly scout = new ScoutCraft();
  private explore: ExploreSession | null = null;
  private readonly exploreInput: ExploreInput;
  private exploreReturnState: 'appraisal' | 'inspect' = 'inspect';
  private launchAfterTakeOut = false;
  private exploreExiting = false;
  private exploreDiving = false;
  private exploreDiveProgress = 0;
  private exploreHudAccum = 0;

  private setPodDepart(v: number): void {
    this.podDepart = v;
    this.fx.pod.setDepart(v);
  }

  constructor(
    private readonly stage: Stage,
    private readonly ui: UI,
    private readonly game: GameKit,
    private readonly fx: FxKit,
    private readonly audio: AudioKit,
    private readonly settings: SettingsView,
  ) {
    this.director = new CameraDirector(stage);
    this.museum = new Museum(stage, (g) => fx.createOrb(g, 'museum'));
    const uiMount = document.getElementById('ui') ?? stage.renderer.domElement.parentElement ?? document.body;
    this.exploreInput = new ExploreInput(
      stage.renderer.domElement,
      uiMount,
      (action) => this.onExploreAction(action),
      () => this.ui.modalOpen,
    );
    stage.scene.add(this.scan.object, fx.pod.object, fx.dust.object);
    stage.animated.add({ update: (t, dt) => this.update(t, dt) });
    stage.onBeforeRender = (time, dt) => {
      if (this.explore) {
        const input = this.exploreInput.poll(dt);
        const { width, height } = this.stage.viewport;
        this.explore.update(time, dt, input, this.stage.camera, width, height);
        this.stage.applyFlightInsets(this.explore.flightCamera.baseFov);
        this.stage.camera.updateMatrixWorld();
        const sound = this.explore.audioState();
        sound.presence = THREE.MathUtils.smoothstep(this.exploreDiveProgress, 0.2, 0.94);
        this.audio.setFlightSound?.(sound.presence > 0 ? sound : null);
        this.exploreHudAccum += dt;
        if (this.exploreHudAccum >= 0.08) {
          this.exploreHudAccum = 0;
          this.ui.updateExploreHud(this.explore.telemetry);
          if (!this.explore.telemetry.guideTarget) this.dismissHint?.();
        }
      }
      this.placeOverlays();
    };
    this.bindInput();
  }

  // ------------------------------------------------------------------ public intents (UI)

  async start(): Promise<void> {
    try {
      await this.warmUp();
    } catch (err) {
      console.warn('Warm-up skipped', err);
    }
    this.refreshHud();
    this.director.take();
    this.director.set(this.observatoryShot());
    this.director.drift = 0.02;
    const pending = this.game.pending();
    if (pending) {
      await this.resumePending(pending.spec, pending.appraisal);
      return;
    }
    // Keep the instrument in view from the first interactive frame. A short
    // settling orbit should still read if the player opens the pod right away.
    if (!reducedMotion()) this.director.set(orbitShot(ORIGIN, OBS_DISTANCE * 1.24, -0.26, 0.32, 35));
    this.setPodDepart(0);
    this.enterObservatory(true);
  }

  selectTier(tier: number, dir = 1): void {
    if (this.state !== 'observatory' || this.game.pending()) return;
    this.fx.pod.setTier(tier, dir);
    this.audio.ui('tap');
  }

  async openPod(): Promise<void> {
    if (this.state !== 'observatory') return;
    // Claim the state before awaiting, so a double click can't open two pods.
    this.state = 'birth';
    this.audio.unlock();
    try {
      const pending = this.game.pending();
      if (pending) {
        await this.resumePending(pending.spec, pending.appraisal);
        return;
      }
      const spec = await this.game.open(this.ui.tier);
      if (!spec) {
        this.state = 'observatory';
        this.audio.ui('error');
        this.ui.toast('星尘不足');
        return;
      }
      this.audio.ui('confirm');
      // The departing picker still has a visible exit transition. Rebuilding it
      // here briefly displays the recovery button for a successful opening.
      this.ui.setBalance(this.game.balance());
      this.ui.setExplorationNote(this.game.explorationNote());
      await this.birth(spec);
    } catch (err) {
      this.recoverDiscovery(err);
    }
  }

  collect(): void {
    if (this.state === 'inspect') this.putBack();
    else if (this.state === 'appraisal' && this.hero?.appraisal) {
      const id = this.hero.spec.id;
      void this.sealSequence().catch((err) => {
        if (this.game.collected(id)) this.recoverMuseum(id, err, '已收藏，可在馆内查看');
        else this.recoverDiscovery(err);
      });
    }
  }

  sell(): void {
    if (this.state === 'inspect') this.sellInspected();
    else if (this.state === 'appraisal' && this.hero?.appraisal) this.sellSequence(false);
  }

  back(): void {
    if (this.state === 'museum' || (this.state === 'travel' && this.travelDest === 'museum')) this.leaveMuseum();
    else if (this.state === 'inspect') this.putBack();
  }

  openMuseum(focusId?: string | null): void {
    if (this.state !== 'observatory' && !(this.state === 'travel' && this.travelDest === 'observatory')) return;
    this.audio.unlock();
    if (focusId !== undefined) {
      this.museumFilter = 'all';
      this.ui.setFilter('all');
    }
    this.enterMuseum(focusId ?? null);
  }

  findExhibit(): void {
    if (this.state !== 'museum') return;
    this.clearPointerDrags();
    const items = this.game.collection();
    if (!items.length) return;
    this.ui.showMuseumIndex(items, this.museum.focusedItem?.id, id => {
      if (this.state !== 'museum') return;
      if (!this.museum.items().some(it => it.id === id)) this.ui.setFilter('all', true);
      const index = this.museum.items().findIndex(it => it.id === id);
      if (index >= 0) {
        this.museum.focus(index);
        this.syncMuseumFocus(true);
      }
    });
  }

  museumStep(dir: -1 | 1): void {
    if (this.state !== 'museum') return;
    this.museum.step(dir);
    this.syncMuseumFocus(true);
  }

  private syncMuseumFocus(sound: boolean): void {
    const focused = this.museum.focusedItem;
    const id = focused?.id ?? null;
    if (id === this.lastMuseumFocusId) return;
    const label = this.exploreLabelFor(focused?.spec ?? null);
    this.ui.setMuseumExploreAvailable(Boolean(label), focused?.spec.family === 'terrestrial' ? '巡航' : '近轨');
    this.lastMuseumFocusId = id;
    this.ui.setMuseumFocus(focused, this.museum.focusIndex);
    if (sound) {
      if (this.audio.orbFocus) this.audio.orbFocus();
      else this.audio.ui('tap');
    }
  }

  museumFilterChange(filter: string): void {
    if (filter === this.museumFilter) return;
    this.museumFilter = filter;
    if (this.state !== 'museum') return;
    const focusedId = this.museum.focusedItem?.id;
    const items = this.filteredCollection();
    this.museum.setItems(items, items.some((item) => item.id === focusedId) ? focusedId : items.at(-1)?.id, true);
    this.ui.setPlaques(items.length);
    this.syncPlaques();
    this.lastMuseumFocusId = this.museum.focusedItem?.id ?? null;
    this.ui.setMuseumFocus(this.museum.focusedItem, this.museum.focusIndex);
    const focused = this.museum.focusedItem;
    this.ui.setMuseumExploreAvailable(Boolean(this.exploreLabelFor(focused?.spec ?? null)), focused?.spec.family === 'terrestrial' ? '巡航' : '近轨');
  }

  takeOut(): void {
    if (this.state !== 'museum') return;
    const item = this.museum.focusedItem;
    if (item) void this.takeOutSequence(false).catch((err) => this.recoverMuseum(item.id, err, '暂时无法取出，请重试'));
  }

  exploreFromMuseum(): void {
    if (this.state !== 'museum') return;
    const item = this.museum.focusedItem;
    if (!item || !this.exploreLabelFor(item.spec)) return;
    void this.takeOutSequence(true).catch((err) => this.recoverMuseum(item.id, err, '暂时无法进入巡航，请重试'));
  }

  enterExplore(): void {
    if ((this.state !== 'inspect' && this.state !== 'appraisal') || !this.hero || this.explore || this.timeline) return;
    if (!this.exploreLabelFor(this.hero.spec)) return;
    void this.startExploreSequence(this.state);
  }

  exitExplore(): void {
    if (this.launchAfterTakeOut && this.state === 'travel') {
      this.launchAfterTakeOut = false;
      this.ui.setMode('sealing');
      this.audio.ui('back');
      this.ui.toast('已取消巡航，正在取出鉴赏');
      return;
    }
    if (this.state !== 'explore' || !this.explore || this.exploreExiting) return;
    void this.finishExploreSequence();
  }

  toggleExploreView(): void {
    if (!this.explore) return;
    const next = this.explore.telemetry.viewMode === 'chase' ? 'cockpit' : 'chase';
    this.explore.setViewMode(next);
    this.ui.updateExploreHud(this.explore.telemetry);
    this.audio.ui('toggle');
  }

  toggleExploreGuide(): void {
    const session = this.explore;
    if (session?.telemetry.guideTarget === undefined || !session.toggleGuide) return;
    session.toggleGuide();
    this.ui.updateExploreHud(session.telemetry);
    this.audio.ui('toggle');
    if (session.telemetry.guideTarget && !this.ui.isPureView) this.firstTimeHint('hint.guide', '转向即可接管导览');
    else this.dismissHint?.();
  }

  toggleExploreLight(): void {
    if (!this.explore || !this.explore.telemetry.lightSupported) return;
    const next = this.explore.telemetry.lightMode === 'follow' ? 'natural' : 'follow';
    this.explore.setLightMode(next);
    this.ui.updateExploreHud(this.explore.telemetry);
    this.audio.ui('toggle');
  }

  toggleTour(): void {
    if (!this.hero || this.timeline || !this.stage.freeCamera || this.stage.controls.interacting ||
        (this.state !== 'appraisal' && this.state !== 'inspect')) return;
    this.audio.ui('toggle');
    if (this.tour) {
      this.stopTour();
      return;
    }
    const { camera, controls, elapsed } = this.stage;
    controls.stop();
    this.ui.showHint(null);
    const { spec, view } = this.hero;
    const focus = view.tourFocus?.(reducedMotion() ? 0 : TOUR_SECONDS / 2);
    const path = new ExhibitTour(spec, view.extent, elapsed, camera.position, camera.up, this.appraisalFit, focus);
    if (reducedMotion()) {
      this.stillIndex = this.stillIndex % 4 + 1;
      path.sample(TOUR_SECONDS * this.stillIndex / 4, this.appraisalFit, controls.minDistance, camera.position, camera.up);
      this.stage.tourTilt = path.tilt;
      return;
    }
    this.tour = path;
    this.stage.closeUpHorizonTilt = false;
    controls.autoRotateDelay = 0;
    this.ui.setTourPlaying(true);
    if (!this.ui.isPureView) this.firstTimeHint('hint.tour', '拖动或缩放即可接管');
  }

  private stopTour(): void {
    this.stage.tourTilt = undefined;
    if (!this.tour) return;
    this.tour = undefined;
    if (this.stage.freeCamera && (this.state === 'appraisal' || this.state === 'inspect')) {
      const family = this.hero?.spec.family;
      this.stage.closeUpHorizonTilt = family === 'terrestrial' || family === 'giant';
    }
    this.stage.controls.autoRotateDelay = 6;
    this.stage.controls.stop();
    this.ui.setTourPlaying(false);
    this.ui.showHint(null);
  }

  togglePureView(): void {
    if (this.state !== 'explore' && this.state !== 'appraisal' && this.state !== 'inspect') return;
    const next = !this.ui.isPureView;
    this.ui.setPureView(next);
    if (this.explore) {
      this.explore.telemetry.pureView = next;
      this.exploreInput.setPureView(next);
    } else if (this.state === 'appraisal' || this.state === 'inspect') {
      if (next) this.stage.setViewInsets(0, 0);
      else this.appraisalInsets();
    }
    if (next) this.ui.showHint(null);
    this.audio.ui('toggle');
  }

  capturePhoto(): void {
    if (this.state !== 'explore' && this.state !== 'appraisal' && this.state !== 'inspect') return;
    const canvas = this.stage.renderer.domElement;
    if (this.stage.renderer.getContext().isContextLost()) {
      this.ui.toast('留影失败，请重试');
      return;
    }
    // Render one fresh frame synchronously while preserving current camera & framing (zero camera jump).
    this.stage.renderOnce(0);
    const name = (this.hero?.appraisal?.name || this.hero?.spec.name || 'specimen').replace(/[\\/:*?"<>|]+/g, '');
    const fileName = `pocket-cosmos-${name}.png`;
    canvas.toBlob((blob) => {
      if (!blob) {
        this.ui.toast('留影失败，请重试');
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 2500);
      this.audio.ui('confirm');
      this.ui.toast('已保存标本留影');
    }, 'image/png');
    this.ui.flashShutter();
  }

  private onExploreAction(action: ExploreAction): void {
    if (action === 'exit') {
      if (this.ui.closeFlightHelp()) return;
      if (this.ui.isPureView) this.togglePureView();
      else this.exitExplore();
    } else if (action === 'toggleView') this.toggleExploreView();
    else if (action === 'toggleGuide') this.toggleExploreGuide();
    else if (action === 'toggleLight') this.toggleExploreLight();
    else if (action === 'togglePure') this.togglePureView();
    else if (action === 'photo') this.capturePhoto();
  }

  private exploreLabelFor(spec: BodySpec | null): string | null {
    if (!spec) return null;
    if (spec.family === 'terrestrial') return '地表巡航';
    return orbitalEnvelopeFor(spec, 1.5).modeLabel;
  }

  putBack(): void {
    const id = this.hero?.entry?.id;
    if (this.state === 'inspect' && id) void this.putBackSequence().catch((err) => this.recoverMuseum(id, err, '已放回收藏馆'));
  }

  sellInspected(): void {
    if (this.state === 'inspect' && this.hero?.entry) this.sellSequence(true);
  }

  /** Tap during a sequence: hurry it along. */
  hurry(): void {
    const tl = this.timeline;
    if (this.state === 'explore' || !tl || tl.done || tl.speed >= 3.2 || this.state === 'boot' || this.state === 'observatory' || this.state === 'museum' || this.state === 'inspect') return;
    tl.speed = 3.2;
    this.audio.hurry?.();
    this.audio.setTimeScale?.(tl.speed);
    if (this.state === 'birth') this.ui.setSkipHint(false);
  }

  onSettingsChanged(): void {
    this.audio.setVolumes(this.settings.master, this.settings.music, this.settings.sfx);
    // Always forward to Stage.setQuality so switching high->low->high mid-compile cancels the in-flight target.
    this.pendingQuality = this.settings.quality;
  }

  // ------------------------------------------------------------------ frame

  private calm = reducedMotion();

  private update(time: number, dt: number): void {
    const calm = reducedMotion();
    if (calm !== this.calm) {
      // The media query's change event can coalesce rapid OS updates. Use
      // the same sample for the camera and the label on its toggle.
      this.calm = calm;
      this.stillIndex = 0;
      if (!this.tour) this.ui.setTourPlaying(false);
    }
    this.stage.resolutionLocked = this.timeline !== null || this.state === 'boot' || this.state === 'birth'
      || this.state === 'travel' || this.state === 'sealing' || this.state === 'selling'
      || this.exploreDiving || this.exploreExiting;
    if (this.pendingQuality && !this.stage.resolutionLocked) {
      this.stage.setQuality(this.pendingQuality);
      this.pendingQuality = null;
    }
    this.fx.dust.update(time, dt);
    this.scan.update(time);
    this.travelOrb?.update(time, dt);
    if (this.timeline) {
      if (this.timeline.waiting) this.heldSeconds += dt;
      this.timeline.update(dt);
      if (this.timeline.done) this.timeline = null;
    }
    // The timeline samples all four controls first. Pose the hinges once.
    if (this.fx.pod.object.visible) {
      if (calm || this.state !== 'observatory') this.podVelocity = 0;
      if (!this.podDrag && Math.abs(this.podVelocity) > 0.001) {
        const ease = Math.exp(-dt * 4.2);
        this.podTurn += this.podVelocity * (1 - ease) / 4.2;
        this.podVelocity *= ease;
      }
      this.fx.pod.update(calm ? 3.4 : time, dt, this.podTurn);
    }
    if (this.takeOutPrelude) {
      const pr = this.takeOutPrelude;
      pr.elapsed += dt;
      const p = Math.min(1, pr.elapsed / 0.28);
      const liftBase = calm ? 0 : ease.outCubic(p) * 0.34;
      const breath = calm || p < 1 ? 0 : Math.sin((pr.elapsed - 0.28) * 3.4) * 0.035;
      pr.lift = liftBase + breath;
      this.museum.setSlotLift(pr.id, pr.lift);
      if (!calm) this.director.blend(pr.from, pr.lean, ease.outCubic(p), 'linear');
    }
    if (this.state === 'museum') {
      this.director.set(this.museum.currentShot(this.director.current));
      this.syncMuseumFocus(false);
    }
    if (this.tour) {
      if (!this.stage.freeCamera || this.timeline || calm || (this.state !== 'appraisal' && this.state !== 'inspect')) {
        this.stopTour();
      } else if (!this.ui.modalOpen) {
        const { camera, controls } = this.stage;
        this.tour.elapsed += dt;
        this.tour.sample(this.tour.elapsed, this.appraisalFit, controls.minDistance, camera.position, camera.up);
        this.stage.tourTilt = this.tour.tilt;
        if (this.tour.elapsed >= TOUR_SECONDS) this.stopTour();
      }
    }
    this.museum.update(time, dt);
    if (!this.explore) this.director.update(dt);
    if (this.travelOrb && this.hero) {
      const { camera, sunDir } = this.stage;
      const key = caseLight(camera, this.travelOrb.object.position, this.tmp);
      // Rotate rather than fade through black on the night side. Keep the
      // observatory sun fixed while the travelling case acquires its own key.
      if (this.caseMix < 1) key.applyQuaternion(this.lightTurn.setFromUnitVectors(key, sunDir).slerp(IDENTITY, this.caseMix));
      this.travelOrb.setKeyLight?.(key);
      this.hero.view.setSunDirection(key);
    }
    this.stage.setGlassVisible(this.museum.active || !!this.travelOrb);
  }

  /** Resolve once cond() is true (checked every frame) or after timeoutMs. */
  private until(cond: () => boolean, timeoutMs: number): Promise<void> {
    const t0 = performance.now();
    return new Promise((resolve) => {
      const check = () => {
        if (cond() || performance.now() - t0 > timeoutMs) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
  }

  private showSpeed(): number {
    return (this.settings.quickShows ? 2 : 1) * (reducedMotion() ? 1.6 : 1);
  }

  private run(tl: Timeline): Promise<boolean> {
    this.timeline?.cancel();
    // Flight has a dedicated calm path. Stacking the ceremony multipliers
    // compresses a turn into a handful of frames and makes Esc unreliable.
    tl.speed = this.state === 'explore' ? (this.settings.quickShows ? 1.3 : 1)
      : this.showSpeed();
    this.audio.setTimeScale?.(tl.speed);
    this.timeline = tl;
    if (this.state === 'birth') this.ui.setSkipHint(tl.speed < 3.2);
    return new Promise((resolve) => {
      tl.onFinish = () => resolve(!tl.cancelled);
    });
  }

  // ------------------------------------------------------------------ observatory

  private observatoryShot(): Shot {
    return orbitShot(ORIGIN, this.observatoryDistance, 0.0, 0.16, 35);
  }

  private enterObservatory(first: boolean): void {
    this.state = 'observatory';
    this.stage.closeUpHorizonTilt = false;
    this.ui.setMode('observatory');
    this.stage.controls.enabled = false;
    this.refreshHud();
    this.audio.mood('observatory');
    const pod = this.fx.pod;
    pod.object.visible = true;
    pod.setTier(this.ui.tier);
    pod.setCharge(0);
    pod.setOpen(0);
    pod.setGradeHint(0, 0);
    // Frame the pod in the space above the picker.
    this.observatoryInsets();
    const from = cloneShot(this.director.current);
    const to = this.observatoryShot();
    if (first) from.position.setLength(this.observatoryDistance * (reducedMotion() ? 1 : 1.24));
    const tl = new Timeline();
    tl.tween(0, first ? 1.95 : 1.6, (p) => {
      to.position.setLength(this.observatoryDistance);
      this.director.blend(from, to, p, 'orbit');
    }, motion.inout);
    const d0 = this.podDepart;
    if (d0 > 0) tl.tween(0, 1.4 * d0, (p) => this.setPodDepart(d0 * (1 - p)), ease.outCubic);
    void this.run(tl);
    this.director.drift = 0.02;
    this.showNotices();
  }

  /** Toast the game's notices, each with its own sound (a new pod tier, a reward, a plain note). */
  private showNotices(): void {
    const notices = this.game.drainNotices();
    if (!notices.length) return;
    if (notices.some((n) => n.includes('已解锁'))) this.audio.unlockFanfare();
    else if (notices.some((n) => n.includes('获得') || n.includes('赠送'))) this.audio.milestone?.();
    else this.audio.notify?.();
    for (const n of notices) this.ui.toast(n, 3600);
  }

  private refreshHud(): void {
    this.ui.setBalance(this.game.balance());
    this.ui.setPods(this.game.pods(), this.ui.tier);
    this.ui.setPendingRetry(Boolean(this.game.pending()));
    this.ui.setMuseumCount(this.game.collectionSize());
    this.ui.setExplorationNote(this.game.explorationNote());
  }

  // ------------------------------------------------------------------ birth

  private async createHero(spec: BodySpec, entry: CollectionEntry | null): Promise<Hero> {
    const fam = await loadFamily(spec.family);
    const view = fam.createView(spec, { quality: this.stage.quality.level, role: 'hero' });
    view.setReveal(0);
    view.root.visible = false;
    this.stage.addBody(view, true);
    view.root.position.copy(ORIGIN);
    let ready: Promise<unknown>;
    if (view instanceof TerrestrialView) {
      // Defer synchronous probe compile submission off the click frame so the first pod-opening frame stays responsive.
      const compileProbes = this.stage.manualFrames
        ? this.stage.precompile(view.planet.surfaceProbes())
        : new Promise<void>((resolve) => window.setTimeout(resolve, 0)).then(() => {
            if (this.hero?.view === view) return this.stage.precompile(view.planet.surfaceProbes());
          });
      ready = Promise.all([view.ready, compileProbes]);
    } else {
      ready = view.ready;
    }
    return { spec, view, ready, appraisal: entry?.appraisal ?? null, entry };
  }

  /**
   * Compile and warm-upload a body's shaders before it first appears (in a scratch scene, so
   * nothing flashes on screen); otherwise the first visible frame stalls mid-animation.
   */
  private async prewarm(view: BodyView, reveal = 0): Promise<void> {
    // Fully formed while compiling, so every part's program is built.
    view.setReveal(1);
    try {
      await this.stage.precompile([view.root], [view], true, true);
    } finally {
      if (view.root.parent) view.setReveal(reveal);
    }
  }

  private glassProbe?: GlassFx;

  // Prepare the effects used on the first gesture. The real specimen generates
  // off-thread and prewarms behind the dust curtain before ignition. Building
  // throwaway high-resolution specimens here delays even a saved appraisal.
  private async warmUp(): Promise<void> {
    // Retain one reference to the two glass programs even when all
    // display cases have been retired. Releasing the last one drops the link.
    const glass = this.glassProbe = this.fx.createOrb(4, 'museum');
    glass.setForm(1);
    const overlay = this.stage.post.preparePasses(undefined, glass.object);
    const podObjects = this.fx.pod.compileObjects ?? [this.fx.pod.object];
    const stands: THREE.Object3D[] = [];
    glass.object.traverse(o => {
      if (o instanceof THREE.Mesh && o.layers.isEnabled(0)) stands.push(o);
    });
    const effectsList = [...stands, this.scan.object, this.fx.dust.object];
    const effects = this.stage.precompile([...effectsList, this.museum.group]);
    const instrumentsList = [...podObjects, this.scout.root, this.scout.wake];
    const instruments = this.stage.precompile(instrumentsList);
    // Overlap CPU preparation with driver compilation.
    const prepare = async () => {
      for (const f of FAMILIES) {
        try {
          (await loadFamily(f)).prepare?.();
        } catch {
          // The catalogue already reported the missing family.
        }
      }
      // Upload session-wide procedural volumes once behind the loader instead of on first reveal.
      this.stage.renderer.initTexture(acquireNoise3D());
      this.stage.renderer.initTexture(acquireCellular());
      this.stage.renderer.initTexture(acquireTerrainMicroTexture());
      this.stage.renderer.initTexture(acquireOpticalDepth());
      this.audio.prepare?.();
      if (this.state === 'boot' && !this.game.pending() && this.stage.quality.level !== 'low') {
        this.museum.prepareEntrance(this.filteredCollection());
      }
    };
    const results = await Promise.allSettled([overlay, effects, instruments, prepare()]);
    // Warm-upload layer-0 instruments & stage effects after all parallel compiles settle (skipping
    // museum.group so GLASS_LAYER orbs are not recompiled against lit scene lights).
    await this.stage.precompile([...instrumentsList, ...effectsList], [], true, false);
    for (const r of results) if (r.status === 'rejected') throw r.reason;
  }

  private frameCase(tl: Timeline, radius: number, seconds: number): Shot {
    const from = cloneShot(this.director.current);
    const center = cloneShot(from);
    center.target.copy(ORIGIN);
    center.position.setLength(this.stage.fitDistance(radius, 0.66));
    this.caseMix = 0;
    tl.tween(0, seconds, (p) => {
      carryShot(from, center, p, 0, this.director.current);
      this.caseMix = p;
    });
    return center;
  }

  private disposeHero(): void {
    if (!this.hero) return;
    this.stage.removeBody(this.hero.view);
    this.hero = null;
  }

  private cleanupExplore(): void {
    this.launchAfterTakeOut = false;
    this.exploreDiving = false;
    this.exploreExiting = false;
    this.exploreDiveProgress = 0;
    this.exploreInput.setActive(false);
    this.exploreInput.setPureView(false);
    this.ui.setPureView(false);
    this.audio.setFlightSound?.(null);
    if (this.explore) {
      this.explore.dispose();
      this.explore = null;
    }
    this.stage.closeUpHorizonTilt = false;
    this.stage.camera.near = 0.05;
    this.stage.fov = 35;
    this.stage.applyView();
  }

  private resetFailedSequence(err: unknown): void {
    console.warn('Sequence could not complete', err);
    this.travelDest = null;
    this.cleanupExplore();
    if (this.takeOutPrelude) {
      this.museum.setSlotLift(this.takeOutPrelude.id, 0);
      this.takeOutPrelude = null;
    }
    this.timeline?.cancel();
    this.timeline = null;
    this.travelOrb?.dispose();
    this.travelOrb = null;
    this.disposeHero();
    this.audio.hurry?.();
    this.audio.ui('error');
    this.scan.set(0, 1, 0);
    this.ui.hideTitle();
    this.ui.hideAppraisal();
    this.ui.setLabelBusy(false);
    const dust = this.fx.dust;
    for (const phase of ['burst', 'disc', 'condense', 'dissolve', 'stream'] as const) dust.setPhase(phase, 0);
    dust.setClock(null);
    dust.setOpacity(1);
    const post = this.stage.post.transition;
    post.fade = post.flash = post.prism = post.aberration = post.zoomBlur = 0;
  }

  private recoverDiscovery(err: unknown): void {
    this.resetFailedSequence(err);
    this.setPodDepart(0);
    this.director.take();
    this.enterObservatory(false);
    this.ui.toast(this.game.pending() ? '天体已保留，请重试' : '暂时无法开启，请重试');
  }

  private recoverMuseum(id: string, err: unknown, message: string): void {
    this.resetFailedSequence(err);
    try {
      let items = this.filteredCollection();
      if (!items.some((item) => item.id === id)) {
        this.museumFilter = 'all';
        this.ui.setFilter('all');
        items = this.filteredCollection();
      }
      this.museum.setItems(items, id);
      this.museum.setDetached(id, false);
      this.museum.setActive(true);
      this.audio.mood('museum');
      this.enterMuseumState();
      this.ui.toast(message);
    } catch (rebuildError) {
      console.warn('Museum could not be restored', rebuildError);
      this.museum.setActive(false);
      this.setPodDepart(0);
      this.director.take();
      this.enterObservatory(false);
      this.ui.toast('收藏已保留，请稍后查看');
    }
  }

  private async birth(spec: BodySpec): Promise<void> {
    this.clearPointerDrags();
    this.travelDest = null;
    this.museum.cancelLoads();
    this.state = 'birth';
    this.ui.setMode('birth');
    this.stage.setViewInsets(0, 0);
    this.audio.mood('birth');
    this.director.settle();
    this.director.drift = 0;
    const hero = await this.createHero(spec, null);
    this.hero = hero;
    let bodyReady = false;

    const g = spec.grade;
    const accent = gradeAccent(g);
    const pod = this.fx.pod;
    const dust = this.fx.dust;
    dust.setGrade(g);
    dust.setRadius(0.95);
    dust.setOpacity(1);
    const plan = birthPlan(g);
    const sample = {} as BirthSample;
    const extent = hero.view.extent;
    const start = cloneShot(this.director.current);
    const close = orbitShot(ORIGIN, OBS_DISTANCE * 0.86, 0.05, 0.12, 35);
    const portrait = portraitFor(spec, extent, this.stage.elapsed + (plan.reveal.start + 6.7) / this.showSpeed());
    const formDist = this.stage.fitDistance(portrait.radius, portrait.fill * .81);
    // The world forms in close-up (its core fills the frame), then the camera eases back to take
    // in rings, moons and discs as they appear.
    const coreDist = Math.min(formDist, this.stage.fitDistance(Math.min(extent, 1.2), 0.66));
    // The dust disc has the same size whatever it becomes: frame the disc, not the final body.
    const discShot = orbitShot(ORIGIN, Math.min(Math.max(formDist * 1.15, 6.2), 7.6), 0.5, 0.42, 35);
    // Approach discs on an arc, then settle at the chosen inclination.
    const { az, el } = portrait;
    const rise = spec.family === 'giant' || spec.archetype === 'blackhole' ? -.21 : .21;
    const startEl = reducedMotion() ? el : el + rise;
    const formShot = orbitShot(ORIGIN, coreDist * 1.06, reducedMotion() ? az : .62, startEl, 35);
    const endShot = orbitShot(ORIGIN, formDist, az, el, 35);
    // Leave room above the body for the title card.
    const titleLift = formDist * Math.tan((35 * Math.PI) / 360) * 0.12;
    endShot.position.y += titleLift;
    endShot.target.y += titleLift;
    const post = this.stage.post.transition;
    const drama = g >= 3;
    const unique = g >= 4;
    const len = (s: { start: number; end: number }) => s.end - s.start;
    const ignite = plan.reveal.start;

    const tl = new Timeline();
    this.heldSeconds = 0;
    // Pod, stardust and the 孤品 darkness follow the FX reference pacing.
    tl.every((t) => {
      sampleBirth(plan, t, sample);
      // The swirl keeps turning while the timeline waits for the body (first-time shader compiles
      // can take seconds), so the shell of dust never freezes.
      dust.setClock(Math.max(0, t - plan.burst.start) + this.heldSeconds);
      // Visibility is a function of time (prewarm may finish at any moment and must not undo it).
      hero.view.root.visible = bodyReady && t >= ignite;
      pod.setCharge(sample.charge);
      pod.setOpen(sample.open);
      this.setPodDepart(sample.depart);
      pod.setGradeHint(g, g >= 2 ? sample.hint * (g >= 3 ? 1 : 0.55) : 0);
      dust.setPhase('burst', sample.burst);
      dust.setPhase('disc', sample.disc);
      dust.setPhase('condense', sample.condense);
      dust.setOpacity(sample.dustOpacity);
      post.fade = reducedMotion() ? 0 : sample.darkness;
    });
    // Camera: lean in while it charges, rise to watch the disc, settle as the world forms.
    tl.tween(0, len(plan.charge), (p) => this.director.blend(start, close, p, 'orbit'), ease.inOutSine);
    tl.tween(plan.open.start, plan.disc.end - plan.open.start, (p) => this.director.blend(close, discShot, p, 'orbit'), ease.inOutCubic);
    tl.tween(plan.condense.start, len(plan.condense) + 0.6, (p) => this.director.blend(discShot, formShot, p, 'orbit'), ease.inOutSine);
    // Sound cues.
    tl.at(plan.charge.start, () => this.audio.podCharge(len(plan.charge), g));
    tl.at(plan.open.start, () => this.audio.podUnlock());
    tl.at(plan.open.start + 0.05, () => this.audio.podBloom());
    tl.at(plan.burst.start, () => this.audio.dustSwirl(plan.condense.start - plan.burst.start));
    tl.at(plan.condense.start, () => this.audio.dustCondense(len(plan.condense)));
    // Ignition: the protobody lights up as the dust collapses into it.
    // Wait for the body just before ignition, so nothing of the ignition fires early.
    tl.gate(ignite - 0.05, () => bodyReady);
    tl.at(ignite, () => {
      this.audio.ignite(g);
      if (drama && !reducedMotion()) this.director.shake(unique ? 0.018 : 0.01);
      // Warm white at the core, tinted towards the grade accent.
      post.flashColor.setRGB(1, 0.96, 0.9).lerp(accent, 0.55);
      const c = this.tmp.copy(ORIGIN).project(this.stage.camera);
      post.flashCenter.set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5);
    });
    // A whisper of light for common finds, a real burst only for 绝品/孤品.
    const flashPeak = [0.025, 0.045, 0.14, 0.55, 1.2][g] ?? 0.1;
    tl.tween(ignite, drama ? 1.4 : 0.7, (p) => (post.flash = reducedMotion() ? 0 : (1 - p) * flashPeak), ease.outCubic);
    // 孤品: the burst splits into a prism (colour fringes in the halo and across the frame).
    if (unique) {
      tl.tween(ignite, 1.6, (p) => {
        post.prism = reducedMotion() ? 0 : (1 - p) * (1 - p);
        post.aberration = post.prism * 0.012;
      }, ease.linear);
    }
    // Formation: the world builds itself while the camera drifts around it.
    const formLen = Math.max(len(plan.reveal), unique ? 5.4 : drama ? 4.8 : 4.2);
    tl.at(ignite + 0.2, () => this.audio.cool(formLen));
    tl.tween(ignite, formLen, (p) => hero.view.setReveal(p), ease.inOutSine);
    tl.tween(ignite + 0.6, formLen + 0.4, (p) => this.director.blend(formShot, endShot, p, 'orbit'), ease.inOutSine);
    // Lay out the real, inert card during formation. The scan can then
    // read its geometry before changing any visible UI at the cut.
    tl.at(ignite + formLen * .42, () => {
      if (hero.appraisal) this.ui.prepareAppraisal(hero.appraisal, { exploreLabel: this.exploreLabelFor(spec) });
    });
    tl.at(ignite + formLen - 0.4, () => this.audio.stinger(g));
    tl.at(ignite + formLen - 0.2, () => this.ui.showTitle(spec.name || '无名天体', this.kindName(hero), g));
    tl.hold(ignite + formLen + (drama ? 1.4 : 1.1));
    const [completed] = await Promise.all([
      this.run(tl),
      this.game.appraise(spec).then((a) => (hero.appraisal = a)),
      hero.ready.then(() => {
        if (this.hero === hero) return this.prewarm(hero.view);
      }).then(() => (bodyReady = true)),
    ]);
    if (!completed) return;
    post.fade = 0;
    post.flash = 0;
    post.prism = 0;
    post.aberration = 0;
    dust.setPhase('condense', 0);
    dust.setPhase('disc', 0);
    dust.setPhase('burst', 0);
    dust.setOpacity(1);
    dust.setClock(null);
    pod.object.visible = false;
    this.ui.hideTitle();
    await this.appraisal(false);
  }

  private kindName(hero: Hero): string {
    return hero.appraisal?.kind ?? '';
  }

  // ------------------------------------------------------------------ appraisal

  private observatoryInsets(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const beside = matchMedia('(max-height: 530px) and (orientation: landscape)').matches;
    const top = beside ? 0 : Math.min(70, h * 0.076);
    const bottom = beside ? 0 : this.ui.observatoryInset();
    const right = beside ? w * 0.46 : 0;
    this.stage.setViewInsets(right, bottom - top);
    // Frame both the box and its recessed dial. Short and narrow windows
    // otherwise clip the dial against the picker or the edge of the canvas.
    const fraction = Math.max(0.25, Math.min(h - bottom - top, w - right) / h);
    this.observatoryDistance = Math.max(OBS_DISTANCE, 1.10 / (Math.tan(35 * Math.PI / 360) * fraction) - 0.40);
  }

  private appraisalFit = 1;
  private tour?: ExhibitTour;
  private stillIndex = 0;

  private appraisalInsets(): void {
    if (this.ui.isPureView) this.stage.setViewInsets(0, 0);
    else this.stage.setViewInsets(...this.ui.appraisalInsets());
    if (!this.hero) return;
    const { radius, fill } = portraitFor(this.hero.spec, this.hero.view.extent, this.stage.elapsed);
    const fit = this.stage.fitDistance(radius, fill);
    if (this.stage.freeCamera) {
      const { camera, controls } = this.stage;
      const zoom = camera.position.length() / this.appraisalFit;
      controls.maxDistance = fit * 2.6;
      camera.position.setLength(THREE.MathUtils.clamp(fit * zoom, controls.minDistance, controls.maxDistance));
    } else if (this.exploreExiting) {
      this.explore?.flightCamera.reframe(fit);
    }
    this.appraisalFit = fit;
  }

  private async appraisal(instant: boolean, inspect = false, landed = false): Promise<void> {
    const hero = this.hero;
    if (!hero?.appraisal) return;
    this.stillIndex = 0;
    this.state = inspect ? 'inspect' : 'appraisal';
    this.stage.controls.enabled = false;
    const prepared = !instant && this.ui.hasPreparedAppraisal(hero.appraisal);
    if (prepared) this.appraisalInsets();
    this.ui.setMode(inspect ? 'inspect' : 'appraisal');
    const exploreLabel = this.exploreLabelFor(hero.spec);
    if (inspect) {
      // A direct trip from collection can bypass the observatory after a purchase or reward.
      this.ui.setBalance(this.game.balance());
      this.ui.setPods(this.game.pods(), this.ui.tier);
      this.ui.prepareAppraisal(hero.appraisal, { collectLabel: '放回', sellLabel: '出售', exploreLabel });
    } else if (!prepared) {
      this.ui.prepareAppraisal(hero.appraisal, { exploreLabel });
    }
    this.audio.mood('appraisal', hero.spec);
    if (instant) this.audio.resolve?.();
    if (!prepared) this.appraisalInsets();
    const extent = hero.view.extent;
    const from = cloneShot(this.director.current);
    const dist = this.appraisalFit;
    const dir = this.tmp.copy(from.position).sub(from.target).normalize();
    const to = cloneShot(from);
    to.target.copy(ORIGIN);
    to.position.copy(dir).multiplyScalar(dist);
    const tl = new Timeline();
    if (!landed) tl.tween(0, instant ? 0.58 : 1.2, (p) => {
      to.position.setLength(this.appraisalFit);
      this.director.blend(from, to, p, 'orbit');
    }, ease.inOutSine);
    this.ui.setLabelBusy(true);
    if (instant) {
      this.ui.revealAll();
      this.showAllPins();
    } else {
      const r = Math.max(1, Math.min(extent, 1.25));
      this.scan.setColor(gradeColor(hero.spec.grade));
      const scanStart = 0.6;
      const scanLen = 2.6;
      tl.at(scanStart, () => this.audio.scan(scanLen));
      tl.tween(scanStart, scanLen, (p) => this.scan.set(p, r, Math.sin(Math.PI * p) * 1.2), ease.inOutSine);
      const steps = this.ui.revealSteps;
      // The name arrives with the card (an empty card reads as unfinished); the rest follows the scan.
      for (let i = 0; i < steps; i++) {
        tl.at(i === 0 ? 0.12 : scanStart + 0.15 + ((i - 1) * scanLen) / Math.max(1, steps - 1), () => {
          this.ui.revealStep(i, (s) => this.audio.tick(s), tl.speed);
          this.audio.tick(i);
        });
      }
      // Pins appear as the scan passes their latitude.
      const anchors = this.heroAnchors();
      anchors.forEach((a, i) => {
        const lat = 0.5 - (a.position[1] / Math.max(1e-3, Math.hypot(...a.position))) * 0.5;
        tl.at(scanStart + lat * scanLen, () => this.showPin(a, i));
      });
      tl.at(scanStart + scanLen + 0.3, () => {
        this.ui.stampSeal();
        this.audio.seal(hero.spec.grade);
      });
    }
    if (!landed && !(await this.run(tl))) return;
    this.ui.setLabelBusy(false);
    this.scan.set(0, 1, 0);
    const { near } = portraitFor(hero.spec, extent, this.stage.elapsed);
    const minDist = hero.view instanceof TerrestrialView
      ? Math.max(near, 1.26, 1 + Math.max(0, hero.view.planet.terrainInfo?.maxHeight ?? 0.7) * 0.16 + 0.16)
      : near;
    this.stage.controls.enabled = true;
    this.director.release(minDist, this.appraisalFit * 2.6);
    this.firstTimeHint('hint.inspect', '拖动旋转 · 滚轮或双指缩放');
    this.stage.controls.subjectRadius = Math.max(1, Math.min(extent, 1.3));
    this.stage.controls.autoRotateDelay = 6;
    this.stage.closeUpHorizonTilt = hero.spec.family === 'terrestrial' || hero.spec.family === 'giant';
  }

  private dismissHint?: () => void;

  /** Show a hint once per player (remembered locally). */
  private firstTimeHint(key: string, text: string): void {
    try {
      if (localStorage.getItem(`pocketcosmos.${key}`)) return;
      localStorage.setItem(`pocketcosmos.${key}`, '1');
    } catch {
      return;
    }
    this.dismissHint?.();
    this.ui.showHint(text);
    const hide = () => {
      this.dismissHint = undefined;
      window.clearTimeout(timer);
      this.stage.controls.removeEventListener('start', hide);
      this.ui.showHint(null);
    };
    this.dismissHint = hide;
    const timer = window.setTimeout(hide, 5200);
    this.stage.controls.addEventListener('start', hide);
  }

  private heroAnchors(): BodyAnchor[] {
    const hero = this.hero;
    if (!hero) return [];
    let anchors = hero.view.anchors();
    if (!anchors.length) {
      // Bodies without anchors still get pins at fixed points on the visible hemisphere.
      anchors = [
        { topic: 'ecology', position: [0.55, 0.45, 0.7] },
        { topic: 'minerals', position: [-0.5, -0.35, 0.79] },
        { topic: 'energy', position: [0.25, -0.7, 0.67] },
      ];
    }
    return anchors.slice(0, 5);
  }

  private pinValue(topic: string): string | undefined {
    const a = this.hero?.appraisal;
    if (!a) return undefined;
    switch (topic) {
      case 'ecology':
        return String(a.ecology);
      case 'minerals':
        return String(a.minerals);
      case 'energy':
        return String(a.energy);
      case 'civilization':
        return a.civName;
      case 'scale':
        return a.scaleClass;
      default:
        return undefined;
    }
  }

  private pinTopics: BodyAnchor[] = [];

  private showPin(a: BodyAnchor, i: number): void {
    const key = `pin${i}`;
    this.pinTopics[i] = a;
    const traitName = a.topic === 'trait' && a.trait ? this.hero?.appraisal?.traits.find((t) => t.id === a.trait)?.name : undefined;
    this.ui.showPin({ key, text: traitName ?? ANCHOR_LABELS[a.topic] ?? '', value: this.pinValue(a.topic) });
  }

  private showAllPins(): void {
    this.heroAnchors().forEach((a, i) => this.showPin(a, i));
  }

  /** Project pins and museum plaques every frame. */
  private placeOverlays(): void {
    const cam = this.stage.camera;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if ((this.state === 'appraisal' || this.state === 'inspect') && this.hero) {
      // Coordinates move with the surface, satellites and current storm.
      // Each renderer reuses its anchor array. Fall back only for a body
      // without its own labels.
      const { view, spec } = this.hero;
      const root = view.root;
      const points = view.anchors();
      const solid = spec.family === 'terrestrial' || spec.family === 'giant';
      const center = root.getWorldPosition(this.tmp2);
      const toCam = this.tmp.copy(cam.position).sub(center);
      const distance = toCam.length();
      toCam.normalize();
      const cx = (this.ovB.copy(center).project(cam).x * 0.5 + 0.5) * vw;
      for (const key of this.ui.pinKeys) {
        const i = Number(key.slice(3));
        const a = points[i] ?? this.pinTopics[i];
        if (!a) continue;
        const p = root.localToWorld(this.ovA.fromArray(a.position));
        const delta = this.ovB.copy(p).sub(center);
        const z = delta.dot(toCam);
        const r2 = delta.lengthSq();
        const visible = solid ? clearsLimb(distance, z, r2) : z > .09 * Math.sqrt(r2);
        p.project(cam);
        const x = (p.x * 0.5 + 0.5) * vw;
        const y = (-p.y * 0.5 + 0.5) * vh;
        this.ui.placePin(key, x, y, visible && p.z > -1 && p.z < 1, x < cx);
      }
    }
    if (this.museum.active && this.state === 'museum') this.syncPlaques();
  }

  private syncPlaques(): void {
    const cam = this.stage.camera;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    this.museum.forEachVisible((item, anchor, off) => {
      const p = this.ovA.copy(anchor).project(cam);
      const visible = p.z < 1 && Math.abs(p.x) < 1.2;
      const fade = Math.max(0, 1 - Math.abs(off) * 0.42);
      this.ui.placePlaque(item, (p.x * 0.5 + 0.5) * vw, (-p.y * 0.5 + 0.5) * vh, 1 - Math.min(0.35, Math.abs(off) * 0.12), visible ? fade : 0);
    });
    this.ui.finishPlaques();
  }

  // ------------------------------------------------------------------ seal into glass → museum

  private async sealSequence(): Promise<void> {
    const hero = this.hero;
    if (!hero) return;
    const entry = this.game.collect();
    if (!entry) return;
    this.travelDest = null;
    this.state = 'sealing';
    this.ui.hideAppraisal();
    this.ui.setMode('sealing');
    this.director.take();
    this.stage.setViewInsets(0, 0);
    this.museumFilter = 'all';
    this.ui.setFilter('all');
    const extent = hero.view.extent;
    const orbR = extent * 1.12;
    const orb = this.fx.createOrb(hero.spec.grade);
    orb.setRadius(orbR);
    orb.setForm(0);
    orb.object.position.copy(ORIGIN);
    this.stage.scene.add(orb.object);
    this.travelOrb = orb;

    // The museum ring gets ready for the newcomer at its end.
    const items = this.filteredCollection(entry);
    const newIndex = Math.max(0, items.findIndex((x) => x.id === entry.id));
    const slot = this.museum.slotWorldPositionWithCount(newIndex, items.length, new THREE.Vector3());
    const museumScale = (ORB_RADIUS * 0.8) / Math.max(1, extent);

    // Seal: a ring of light traces the equator, glass grows to the poles, a chime closes it. Then
    // the sealed world contracts into a specimen in front of the camera, and glides to its place.
    const specimen = 0.58;
    const tl = new Timeline();
    const center = this.frameCase(tl, orbR, 1.2);
    tl.at(0.35, () => this.audio.glassTrace(1));
    tl.at(1.05, () => this.audio.glassGrow(1.3));
    tl.tween(0.35, 2.1, (p) => orb.setForm(p), ease.inOutSine);
    // Moons and debris drift inside before the glass closes.
    tl.tween(0, 1.35, (p) => hero.view.setContainment?.(orbR + (FREE_RADIUS - orbR) * (1 - p)), ease.outCubic);
    tl.at(2.45, () => this.audio.glassChime());
    tl.tween(2.5, 0.95, (p) => {
      const s = 1 + (specimen - 1) * p;
      hero.view.setScale(s);
      orb.setRadius(orbR * s);
    }, ease.inOutCubic);
    // Fly to the museum.
    let museumShot: Shot | null = null;
    tl.at(3.35, () => {
      this.museum.setItems(items, entry.id);
      this.museum.setDetached(entry.id, true);
      this.museum.setActive(true);
      museumShot = this.museum.shotFor(newIndex);
      this.audio.whoosh(0.6, 2.4);
      this.audio.mood('museum');
    });
    tl.tween(3.45, 2.6, (p) => {
      if (!museumShot) return;
      const lift = reducedMotion() ? 0 : Math.sin(Math.PI * p) * 1.6;
      const pos = this.tmp.lerpVectors(ORIGIN, slot, p);
      pos.y += lift;
      carryShot(center, museumShot, p, lift, this.director.current);
      orb.object.position.copy(pos);
      hero.view.root.position.copy(pos);
      const s = specimen + (museumScale - specimen) * p;
      hero.view.setScale(s);
      orb.setRadius(orbR * specimen + (ORB_RADIUS - orbR * specimen) * p);
    }, ease.inOutSine);
    tl.at(6.05, () => this.audio.orbPlace());
    tl.hold(6.45);
    if (!(await this.run(tl))) return;
    // Hand over to the museum's own orb once its body is in place.
    await this.until(() => this.museum.hasBody(entry.id), 2500);
    this.museum.setDetached(entry.id, false, hero.view);
    this.stage.scene.remove(orb.object);
    orb.dispose();
    this.travelOrb = null;
    this.disposeHero();
    this.enterMuseumState();
    this.ui.toast('已收藏');
    this.showNotices();
  }

  // ------------------------------------------------------------------ museum

  private filteredCollection(extra?: CollectionEntry): CollectionEntry[] {
    // Oldest first along the ring; the newest is at the end.
    const all = [...this.game.collection()].sort((a, b) => a.acquiredAt - b.acquiredAt);
    if (extra && !all.some((x) => x.id === extra.id)) all.push(extra);
    const f = this.museumFilter;
    if (f === 'all') return all;
    if (f === 'rare') return all.filter((x) => x.spec.family === 'structure' || x.spec.family === 'anomaly' || x.grade >= 3);
    return all.filter((x) => x.spec.family === f);
  }

  private enterMuseumState(): void {
    this.travelDest = null;
    this.state = 'museum';
    this.museumInsets();
    this.ui.setPlaques(this.museum.count);
    this.ui.setMode('museum');
    this.lastMuseumFocusId = this.museum.focusedItem?.id ?? null;
    this.ui.setMuseumFocus(this.museum.focusedItem, this.museum.focusIndex);
    const focused = this.museum.focusedItem;
    this.ui.setMuseumExploreAvailable(Boolean(this.exploreLabelFor(focused?.spec ?? null)), focused?.spec.family === 'terrestrial' ? '巡航' : '近轨');
    this.ui.setMuseumStats(this.game.collectionSize(), this.game.totalValue());
    this.stage.controls.stop();
    this.stage.controls.enabled = false;
    this.director.take();
  }

  private museumInsets(): void {
    const height = window.innerHeight;
    const bottom = window.innerWidth > height ? Math.min(height * 0.27, Math.max(0, (570 - height) * 0.62)) : 0;
    this.stage.setViewInsets(0, bottom);
  }

  private enterMuseum(focusId: string | null): void {
    this.clearPointerDrags();
    const reversing = this.state === 'travel' && this.travelDest === 'observatory';
    this.state = 'travel';
    this.travelDest = 'museum';
    this.stage.closeUpHorizonTilt = false;
    this.ui.setMode('sealing');
    if (!reversing) {
      const items = this.filteredCollection();
      this.museum.setItems(items, focusId ?? items[items.length - 1]?.id);
      this.museum.focus(focusId ? this.museum.focusIndex : items.length - 1, true);
    }
    this.museum.setActive(true);
    this.audio.mood('museum');
    this.director.settle();
    this.director.drift = 0;
    this.museumInsets();
    const from = cloneShot(this.director.current);
    const to = this.museum.currentShot();
    const pod = this.fx.pod;
    const depart = this.podDepart;
    const dur = Math.max(0.75, Math.min(2.2, (from.position.distanceTo(to.position) / 14) * 2.2));
    const tl = new Timeline();
    tl.at(0, () => this.audio.whoosh(0.5, dur));
    tl.tween(0, dur, (p) => this.director.blend(from, to, p, 'fly', 1.5), ease.inOutCubic);
    tl.tween(0.15, Math.min(1.0, dur * 0.55), (p) => this.setPodDepart(depart + (1 - depart) * p), ease.inCubic);
    void this.run(tl).then((completed) => {
      if (!completed) return;
      this.travelDest = null;
      pod.object.visible = false;
      this.enterMuseumState();
    });
  }

  private leaveMuseum(): void {
    this.clearPointerDrags();
    this.state = 'travel';
    this.travelDest = 'observatory';
    this.ui.setMode('sealing');
    this.observatoryInsets();
    this.audio.ui('back');
    const from = cloneShot(this.director.current);
    const to = this.observatoryShot();
    this.fx.pod.object.visible = true;
    const dur = Math.max(0.75, Math.min(2.2, (from.position.distanceTo(to.position) / 14) * 2.2));
    const tl = new Timeline();
    tl.at(0, () => this.audio.whoosh(0.5, dur));
    tl.tween(0, dur, (p) => this.director.blend(from, to, p, 'fly', 1.5), ease.inOutCubic);
    // The pod re-forms while the camera rises, so it is there when the view arrives.
    const d0 = this.podDepart;
    if (d0 > 0) tl.tween(dur * 0.45, dur * 0.55, (p) => this.setPodDepart(d0 * (1 - p)), ease.outCubic);
    void this.run(tl).then((completed) => {
      if (!completed) return;
      this.travelDest = null;
      this.museum.setActive(false);
      this.stage.controls.enabled = true;
      this.enterObservatory(false);
    });
  }

  private async takeOutSequence(autoExplore = false): Promise<void> {
    this.clearPointerDrags();
    const item = this.museum.focusedItem;
    if (!item) return;
    // A rapid run of keystrokes may select a case ahead of the camera.
    this.museum.focus(this.museum.focusIndex, true);
    const entry = this.game.collected(item.id);
    if (!entry) return;
    this.travelDest = null;
    this.state = 'travel';
    this.launchAfterTakeOut = autoExplore;
    this.ui.setMode(autoExplore ? 'approach' : 'sealing');
    this.stage.setViewInsets(0, 0);
    this.audio.ui('confirm');
    const index = this.museum.focusIndex;
    const slot = this.museum.slotWorldPosition(index, new THREE.Vector3());

    // Begin tactile levitation & subtle camera lean immediately so there is zero dead pause
    // while the full-resolution hero mesh generates and precompiles in the background.
    const preludeFrom = cloneShot(this.director.current);
    const preludeLean = cloneShot(preludeFrom);
    preludeLean.position.lerp(slot, 0.08);
    preludeLean.target.y += 0.22;
    this.takeOutPrelude = { id: entry.id, elapsed: 0, lift: 0, from: preludeFrom, lean: preludeLean };

    let hero: Hero;
    try {
      hero = await this.createHero(entry.spec, entry);
      this.hero = hero;
      await hero.ready;
      await this.prewarm(hero.view);
    } catch (err) {
      this.takeOutPrelude = null;
      this.museum.setSlotLift(entry.id, 0);
      throw err;
    }
    const liftNow = this.takeOutPrelude?.lift ?? 0;
    this.takeOutPrelude = null;
    this.museum.setSlotLift(entry.id, 0);
    slot.y += liftNow;

    const extent = hero.view.extent;
    const museumScale = (ORB_RADIUS * 0.8) / Math.max(1, extent);
    hero.view.setReveal(1);
    hero.view.root.visible = true;
    hero.view.setScale(museumScale);
    hero.view.setContainment?.(extent * 1.12);
    hero.view.root.position.copy(slot);
    const orb = this.fx.createOrb(entry.grade);
    orb.setRadius(ORB_RADIUS);
    orb.setForm(1);
    orb.object.position.copy(slot);
    this.stage.scene.add(orb.object);
    this.travelOrb = orb;
    this.caseMix = 1;
    this.museum.setDetached(entry.id, true, hero.view);

    const from = cloneShot(this.director.current);
    const yaw = this.museum.headings(entry.id);
    hero.view.root.rotation.y = yaw.body;
    orb.object.rotation.y = yaw.shell;
    const orbR = extent * 1.12;
    const { az, el } = portraitFor(hero.spec, extent, this.stage.elapsed + 4.8 / this.showSpeed());
    const to = orbitShot(ORIGIN, this.stage.fitDistance(orbR, 0.66), az, el, 35);
    const tl = new Timeline();
    tl.at(0, () => this.audio.whoosh(0.6, 2.2));
    tl.tween(0, 2.3, (p) => {
      const pos = this.tmp.lerpVectors(slot, ORIGIN, p);
      const lift = reducedMotion() ? 0 : Math.sin(Math.PI * p) * 1.35;
      pos.y += lift;
      carryShot(from, to, p, lift, this.director.current);
      orb.object.position.copy(pos);
      hero.view.root.position.copy(pos);
      hero.view.root.rotation.y = yaw.body * (1 - p);
      orb.object.rotation.y = yaw.shell * (1 - p);
      hero.view.setScale(museumScale + (1 - museumScale) * p);
      orb.setRadius(ORB_RADIUS + (orbR - ORB_RADIUS) * p);
    }, ease.inOutSine);
    tl.at(2.2, () => this.audio.glassTrace(1));
    tl.tween(2.3, 1.2, (p) => {
      orb.setOpen(p);
      this.caseMix = 1 - p;
    }, ease.inOutSine);
    tl.tween(3, 1.1, (p) => hero.view.setContainment?.(p >= 1 ? null : orbR + (FREE_RADIUS - orbR) * p), ease.inOutSine);
    if (!(await this.run(tl))) return;
    this.stage.scene.remove(orb.object);
    orb.dispose();
    this.travelOrb = null;
    this.museum.setActive(false);
    const launch = this.launchAfterTakeOut;
    this.launchAfterTakeOut = false;
    if (launch && this.exploreLabelFor(hero.spec)) {
      await this.startExploreSequence('inspect');
      return;
    }
    await this.appraisal(true, true);
  }

  // ------------------------------------------------------------------ exploration (dive -> flight -> pull-out)

  private createExploreSession(hero: Hero): ExploreSession | null {
    if (hero.view instanceof TerrestrialView) {
      return new SurfaceFlight(
        hero.view,
        hero.spec,
        hero.appraisal?.radiusKm ?? 6371,
        this.stage.sunDir,
        (dir) => this.stage.setSunDirection(dir),
        this.stage.quality.defines.SUN_SHADOWS > 0,
        this.scout,
      );
    }
    if (hero.spec.archetype === 'cylinder' && 'cabin' in hero.view) {
      return new HabitatFlight(hero.view as CylinderView, this.scout);
    }
    return new OrbitalFlight(
      hero.view,
      this.stage.scene,
      hero.spec,
      hero.appraisal?.radiusKm ?? 60000,
      this.stage.sunDir,
      (dir) => this.stage.setSunDirection(dir),
      hero.appraisal?.traits,
      this.scout,
    );
  }

  private async startExploreSequence(returnTo: 'appraisal' | 'inspect'): Promise<void> {
    const hero = this.hero;
    if (!hero || this.explore) return;
    const session = this.createExploreSession(hero);
    if (!session) return;

    this.travelDest = null;
    this.exploreReturnState = returnTo;
    this.exploreExiting = false;
    this.exploreDiving = true;
    this.state = 'explore';
    this.stage.closeUpHorizonTilt = false;
    this.audio.unlock();
    this.audio.ui('confirm');
    this.audio.mood('explore', hero.spec);
    this.ui.setPureView(false);
    this.ui.hideAppraisal();
    this.ui.setMode('approach');
    this.stage.controls.stop();
    this.stage.controls.enabled = false;
    this.stage.freeCamera = false;
    this.stage.setViewInsets(0, 0);

    // Seed exact orbital starting pose so the dive is continuous with zero jump.
    session.syncOrbitPose(this.stage.camera.position, this.stage.camera.up, this.stage.fov, this.stage.camera.quaternion);
    this.exploreDiveProgress = 0;
    session.setDiveBlend(0);
    this.explore = session;
    this.exploreHudAccum = 0;
    this.ui.setExploreMeta(hero.appraisal?.name || hero.spec.name || '无名天体', session.modeLabel);
    this.ui.updateExploreHud(session.telemetry);

    const dur = reducedMotion() ? 1.25 : session.kind === 'surface' ? 2.15 : session.kind === 'habitat' ? 3.04 : 1.9;
    const tl = new Timeline();
    tl.at(0, () => this.audio.whoosh(0.65, dur));
    tl.tween(
      0,
      dur,
      (p) => {
        this.exploreDiveProgress = p;
        session.setDiveBlend(p);
      },
      ease.inOutSine,
    );
    tl.at(dur * 0.86, () => {
      if (this.state === 'explore' && this.explore === session && !this.exploreExiting) {
        this.ui.setMode('explore');
        this.exploreInput.setActive(true);
      }
    });
    const completed = await this.run(tl);
    if (!completed || this.explore !== session || this.exploreExiting) return;
    this.exploreDiving = false;
    this.exploreDiveProgress = 1;
    session.setDiveBlend(1);
    this.ui.setMode('explore');
    this.exploreInput.setActive(true);
    this.ui.updateExploreHud(session.telemetry);
  }

  private async finishExploreSequence(): Promise<void> {
    const session = this.explore;
    const hero = this.hero;
    if (!session || !hero || this.exploreExiting) return;
    this.exploreExiting = true;
    this.exploreDiving = false;
    this.exploreInput.setActive(false);
    this.exploreInput.setPureView(false);
    this.ui.setPureView(false);
    this.ui.setMode('returning');
    this.audio.ui('back');

    const startBlend = Math.max(Number.EPSILON, this.exploreDiveProgress);
    this.appraisalInsets();
    session.flightCamera.release(this.stage.camera, startBlend, this.appraisalFit);
    const dur = (reducedMotion() ? 1.05 : session.kind === 'habitat' ? 2.84 : 1.75) * Math.max(0.18, Math.sqrt(startBlend));
    const tl = new Timeline();
    if (startBlend > 0.12) {
      this.stage.setViewInsets(0, 0);
      tl.at(dur * 0.64, () => this.appraisalInsets());
      tl.at(0, () => this.audio.whoosh(0.45, dur));
    }
    tl.tween(0, dur, (p) => {
      this.exploreDiveProgress = startBlend * (1 - p);
      session.setDiveBlend(this.exploreDiveProgress);
    }, ease.inOutSine);
    if (!(await this.run(tl)) || this.explore !== session || this.hero !== hero) return;

    this.cleanupExplore();
    this.stage.controls.enabled = true;
    this.director.take();
    await this.appraisal(true, this.exploreReturnState === 'inspect', true);
    if (!this.explore && this.hero === hero) this.ui.focusExplore();
  }

  private async putBackSequence(): Promise<void> {
    const hero = this.hero;
    const entry = hero?.entry;
    if (!hero || !entry) return;
    this.travelDest = null;
    this.state = 'travel';
    this.ui.hideAppraisal();
    this.ui.setMode('sealing');
    this.audio.ui('back');
    this.director.take();
    this.stage.setViewInsets(0, 0);
    const extent = hero.view.extent;
    const orbR = extent * 1.12;
    const museumScale = (ORB_RADIUS * 0.8) / Math.max(1, extent);
    const orb = this.fx.createOrb(entry.grade);
    orb.setRadius(orbR);
    orb.setForm(0);
    this.stage.scene.add(orb.object);
    this.travelOrb = orb;
    let items = this.filteredCollection();
    if (!items.some((item) => item.id === entry.id)) {
      this.museumFilter = 'all';
      this.ui.setFilter('all');
      items = this.filteredCollection();
    }
    this.museum.setItems(items, entry.id);
    this.museum.setDetached(entry.id, true);
    this.museum.setActive(true);
    const index = this.museum.focusIndex;
    const slot = this.museum.slotWorldPosition(index, new THREE.Vector3());
    const to = this.museum.shotFor(index);
    const { shell } = this.museum.headings(entry.id);
    const tl = new Timeline();
    const from = this.frameCase(tl, orbR, 1);
    tl.tween(0.3, 0.9, (p) => orb.setForm(p), ease.inOutSine);
    tl.tween(0, 0.75, (p) => hero.view.setContainment?.(orbR + (FREE_RADIUS - orbR) * (1 - p)), ease.outCubic);
    tl.at(1.2, () => this.audio.glassChime());
    tl.at(1.3, () => this.audio.whoosh(0.6, 2.2));
    tl.tween(1.3, 2.4, (p) => {
      const pos = this.tmp.lerpVectors(ORIGIN, slot, p);
      const lift = reducedMotion() ? 0 : Math.sin(Math.PI * p) * 1.4;
      pos.y += lift;
      carryShot(from, to, p, lift, this.director.current);
      orb.object.position.copy(pos);
      hero.view.root.position.copy(pos);
      orb.object.rotation.y = shell * p;
      hero.view.setScale(1 + (museumScale - 1) * p);
      orb.setRadius(orbR + (ORB_RADIUS - orbR) * p);
    }, ease.inOutSine);
    tl.at(3.7, () => this.audio.orbPlace());
    if (!(await this.run(tl))) return;
    await this.until(() => this.museum.hasBody(entry.id), 2500);
    this.museum.setDetached(entry.id, false, hero.view);
    this.stage.scene.remove(orb.object);
    orb.dispose();
    this.travelOrb = null;
    this.disposeHero();
    this.audio.mood('museum');
    this.enterMuseumState();
  }

  // ------------------------------------------------------------------ sell

  private sellSequence(fromMuseum: boolean): void {
    const hero = this.hero;
    if (!hero?.appraisal) return;
    const before = this.game.balance();
    const earned = fromMuseum && hero.entry ? this.game.sellFromMuseum(hero.entry.id) : this.game.sellPending();
    if (earned === null) return;
    // Dispose the sold exhibit's detached ring slot immediately instead of keeping it resident until next visit.
    if (fromMuseum && hero.entry) this.museum.removeItem(hero.entry.id);
    this.travelDest = null;
    this.state = 'selling';
    this.ui.hideAppraisal();
    this.ui.setMode('selling');
    this.director.take();
    this.stage.setViewInsets(0, 0);
    const dust = this.fx.dust;
    dust.setGrade(hero.spec.grade);
    dust.setRadius(Math.min(1.2, hero.view.extent));
    dust.setOpacity(1);
    // Stream towards the balance in the top bar: a point a little in front of the camera.
    const anchor = this.ui.balanceAnchor();
    const ndc = new THREE.Vector3((anchor.x / window.innerWidth) * 2 - 1, -(anchor.y / window.innerHeight) * 2 + 1, 0.5);
    const target = ndc.unproject(this.stage.camera);
    const camPos = this.stage.camera.position;
    target.sub(camPos).setLength(2.2).add(camPos);
    dust.setStreamTarget(target);
    const plan = sellPlan(dust.streamArrivals());
    const from = cloneShot(this.director.current);
    const to = cloneShot(from);
    to.target.copy(ORIGIN);
    const tl = new Timeline();
    tl.tween(0, 0.9, (p) => this.director.blend(from, to, p, 'orbit'), ease.inOutCubic);
    tl.at(0.05, () => this.audio.dissolve(plan.stream.end));
    // The world un-forms (clouds lift, seas drain, mountains sink) while it lets go of its dust,
    // then what is left collapses into a spark and goes out.
    const unform = Math.min(plan.dissolve.end + 0.9, 2.3);
    const vanish = unform + 0.45;
    const post = this.stage.post.transition;
    tl.tween(0, unform, (p) => hero.view.setReveal(1 - p), ease.inOutSine);
    tl.tween(unform - 0.35, vanish - (unform - 0.35), (p) => hero.view.setScale(Math.max(0.02, 1 - p)), ease.inCubic);
    tl.at(vanish, () => {
      hero.view.root.visible = false;
      post.flashColor.setRGB(1, 0.9, 0.75);
      const c = this.tmp.copy(ORIGIN).project(this.stage.camera);
      post.flashCenter.set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5);
    });
    tl.tween(vanish, 0.55, (p) => (post.flash = reducedMotion() ? 0 : (1 - p) * 0.16), ease.outCubic);
    tl.tween(plan.dissolve.start, plan.dissolve.end - plan.dissolve.start, (p) => dust.setPhase('dissolve', p), ease.linear);
    tl.tween(plan.stream.start, plan.stream.end - plan.stream.start, (p) => dust.setPhase('stream', p), ease.linear);
    tl.every((t) => dust.setClock(t));
    const first = plan.arrivals.length ? plan.arrivals[0] : plan.stream.start + 0.5;
    const last = plan.arrivals.length ? plan.arrivals[plan.arrivals.length - 1] : plan.stream.end;
    if (earned > 0) {
      tl.at(first, () => this.ui.setBalance(before + earned, true));
      plan.arrivals.forEach((at, i) =>
        tl.at(at, () => {
          this.audio.coin(i);
          this.ui.bumpBalance();
        }),
      );
      tl.at(last + 0.15, () => this.audio.payoutEnd());
    }
    tl.hold(Math.max(plan.duration, last + 0.6));
    void this.run(tl).then((completed) => {
      if (!completed) return;
      dust.setPhase('dissolve', 0);
      dust.setPhase('stream', 0);
      dust.setClock(null);
      this.disposeHero();
      this.ui.toast(earned > 0 ? `已出售，获得 ✦ ${earned.toLocaleString('en-US')}` : '已出售');
      if (fromMuseum) this.museum.setActive(false);
      this.stage.controls.enabled = true;
      this.enterObservatory(false);
    });
  }

  // ------------------------------------------------------------------ resume / input

  private async resumePending(spec: BodySpec, appraisal: AppraisalView | null): Promise<void> {
    try {
      const hero = await this.createHero(spec, null);
      this.hero = hero;
      [hero.appraisal] = await Promise.all([appraisal ?? this.game.appraise(spec), hero.ready]);
      await this.prewarm(hero.view, 1);
      hero.view.root.visible = true;
      this.fx.pod.object.visible = false;
      const { radius, fill, az, el } = portraitFor(spec, hero.view.extent, this.stage.elapsed);
      this.director.set(orbitShot(ORIGIN, this.stage.fitDistance(radius, fill), az, el, 35));
      await this.appraisal(true);
    } catch (err) {
      this.recoverDiscovery(err);
    }
  }

  private clearPointerDrags(): void {
    const canvas = this.stage.renderer.domElement;
    if (this.podDrag && canvas.hasPointerCapture(this.podDrag.id)) canvas.releasePointerCapture(this.podDrag.id);
    this.podVelocity = 0;
    this.podDrag = null;
    const drag = this.museumDrag;
    if (!drag) return;
    this.museumDrag = null;
    if (canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    if (drag.moved) this.museum.release(false);
  }

  private bindInput(): void {
    const onControlsStart = () => this.stopTour();
    this.stage.controls.addEventListener('start', onControlsStart);
    const canvas = this.stage.renderer.domElement;
    const onResize = () => {
      if (this.state === 'appraisal' || this.state === 'inspect') this.appraisalInsets();
      if (this.exploreExiting) {
        this.appraisalInsets();
        if (this.progress < 0.64 && this.exploreDiveProgress > 0.12) this.stage.setViewInsets(0, 0);
      }
      if (this.state === 'observatory') {
        this.observatoryInsets();
        if (!this.timeline) this.director.current.position.setLength(this.observatoryDistance);
      }
      if (this.state === 'museum') this.museumInsets();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (this.ui.modalOpen || e.button !== 0) return;
      this.audio.unlock();
      if (this.state === 'observatory') {
        if (this.podDrag) return;
        this.podDrag = { id: e.pointerId, x: e.clientX, time: e.timeStamp };
        this.podVelocity = 0;
        try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or cancelled pointer */ }
      } else if (this.state === 'museum') {
        if (this.museumDrag || !this.museum.count) return;
        this.museumDrag = { id: e.pointerId, x: e.clientX, startX: e.clientX, startY: e.clientY, time: e.timeStamp, moved: false };
        try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or cancelled pointer */ }
      } else {
        this.hurry();
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      const pod = this.podDrag;
      if (pod && pod.id === e.pointerId && this.state === 'observatory' && !this.ui.modalOpen) {
        const turn = (e.clientX - pod.x) * 6.8 / Math.max(300, Math.min(innerWidth, innerHeight));
        const dt = Math.max(1 / 240, (e.timeStamp - pod.time) / 1000);
        const speed = THREE.MathUtils.clamp(turn / dt, -5, 5);
        this.podTurn += turn;
        this.podVelocity += (speed - this.podVelocity) * (1 - Math.exp(-dt * 28));
        pod.x = e.clientX;
        pod.time = e.timeStamp;
        return;
      }
      const drag = this.museumDrag;
      if (!drag || drag.id !== e.pointerId || this.ui.modalOpen || this.state !== 'museum') return;
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
      drag.moved = true;
      const dx = e.clientX - drag.x;
      const dt = Math.max(1 / 240, Math.min(0.1, (e.timeStamp - drag.time) / 1000));
      drag.x = e.clientX;
      drag.time = e.timeStamp;
      if (dx !== 0) this.museum.drag(dx, window.innerWidth, dt);
    };
    const end = (e: PointerEvent) => {
      if (this.podDrag?.id === e.pointerId) {
        if (e.type !== 'pointerup' || e.timeStamp - this.podDrag.time > 75) this.podVelocity = 0;
        this.podDrag = null;
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        return;
      }
      const drag = this.museumDrag;
      if (!drag || drag.id !== e.pointerId) return;
      this.museumDrag = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (drag.moved) this.museum.release(e.type === 'pointerup' && e.timeStamp - drag.time <= 75);
      if (this.state !== 'museum') return;
      this.syncMuseumFocus(drag.moved);
      if (!drag.moved && e.type === 'pointerup' && !this.ui.modalOpen && this.museum.focusIndex >= 0) {
        const box = canvas.getBoundingClientRect();
        this.museumPointer.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
        this.museumRay.setFromCamera(this.museumPointer, this.stage.camera);
        const hit = this.museum.pickVisibleSlot(this.museumRay.ray);
        if (hit === this.museum.focusIndex) {
          this.takeOut();
        } else if (hit >= 0) {
          this.museum.focus(hit);
          this.syncMuseumFocus(true);
        }
      }
    };
    const onBlur = () => this.clearPointerDrags();
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || this.museumDrag || this.state !== 'museum' || this.ui.modalOpen || this.museum.count <= 1) return;
      e.preventDefault();
      this.audio.unlock();
      const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? window.innerHeight : 1;
      this.museum.wheel(raw * scale);
      this.syncMuseumFocus(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (this.ui.modalOpen || e.defaultPrevented || e.target instanceof HTMLInputElement) return;
      if (e.repeat && (e.key === 'Escape' || e.code === 'KeyH' || e.code === 'KeyP' || e.code === 'KeyC')) return;
      if (this.launchAfterTakeOut && e.key === 'Escape') {
        this.exitExplore();
        return;
      }
      if (this.state === 'explore') {
        // Escape also works before the flight HUD binds the controls.
        if (this.exploreDiving && e.key === 'Escape') this.exitExplore();
        return;
      }
      if (this.state === 'museum') {
        if (e.key === 'ArrowLeft') this.museumStep(-1);
        if (e.key === 'ArrowRight') this.museumStep(1);
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          if (e.key === '/' && !e.repeat) {
            e.preventDefault();
            this.findExhibit();
          }
          if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            this.museum.focus(e.key === 'Home' ? 0 : this.museum.count - 1);
            this.syncMuseumFocus(true);
          }
        }
        if (e.key === 'Escape') this.leaveMuseum();
      } else if (this.state === 'travel' && this.travelDest === 'museum' && e.key === 'Escape') {
        this.leaveMuseum();
      }
      if ((this.state === 'inspect' || this.state === 'appraisal') && e.key === 'Escape') {
        if (this.ui.isPureView) this.togglePureView();
        else if (this.tour) this.stopTour();
        else if (this.state === 'inspect') this.putBack();
      }
      if ((this.state === 'appraisal' || this.state === 'inspect') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.code === 'KeyH') {
          e.preventDefault();
          this.togglePureView();
          return;
        }
        if (e.code === 'KeyC') {
          e.preventDefault();
          this.toggleTour();
          return;
        }
        if (e.code === 'KeyP') {
          e.preventDefault();
          this.capturePhoto();
          return;
        }
      }
      const control = e.target instanceof Element && e.target.closest('button, input, [role="button"], [role="dialog"]');
      if (!control && (e.key === ' ' || e.key === 'Enter')) this.hurry();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKeyDown);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    this.unbindInput = () => {
      this.stage.controls.removeEventListener('start', onControlsStart);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', end);
      canvas.removeEventListener('pointercancel', end);
      canvas.removeEventListener('lostpointercapture', end);
      canvas.removeEventListener('wheel', onWheel);
    };
  }

  dispose(): void {
    this.clearPointerDrags();
    this.unbindInput?.();
    this.unbindInput = null;
    this.timeline?.cancel();
    this.timeline = null;
    this.cleanupExplore();
    this.exploreInput.dispose();
    this.scout.dispose();
    this.glassProbe?.dispose();
    this.travelOrb?.dispose();
    this.travelOrb = null;
    this.museum.dispose();
    this.scan.dispose();
    this.disposeHero();
  }

  /** Debug/automation snapshot. */
  debugState(): { state: State; seq: number | null; explore: { kind: string; modeLabel: string; altitudeKm: number; viewMode: string; lightMode: string; nearestLandmark: string | null } | null } {
    const t = this.explore?.telemetry;
    return {
      state: this.state,
      seq: this.timeline ? this.timeline.time : null,
      explore: t ? { kind: t.kind, modeLabel: t.modeLabel, altitudeKm: t.altitudeKm, viewMode: t.viewMode, lightMode: t.lightMode, nearestLandmark: t.nearestLandmark } : null,
    };
  }

  /** For automation: progress through the current timeline 0..1. */
  get progress(): number {
    return this.timeline ? span(this.timeline.time, 0, this.timeline.duration) : 1;
  }
}
