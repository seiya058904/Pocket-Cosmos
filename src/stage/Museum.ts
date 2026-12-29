import * as THREE from 'three';
import type { BodyView } from '../bodies/BodyView';
import { loadFamily } from '../cosmos/archetypes';
import type { BodySpec } from '../cosmos/spec';
import { reducedMotion } from '../ui/motion';
import { makeShot, type Shot } from './CameraDirector';
import type { Stage } from './Stage';

/** The ring of collected orbs lies in a quiet vault below the observatory. */
export const MUSEUM_Y = -7;
/** Camera distance from the focused orb. */
export const VIEW_DISTANCE = 7.2;
/** Arc length between neighbouring orbs (world units). */
const SPACING = 3.1;
// Only a short arc is on display. Wrap the catalogue through the same
// gallery so large collections don't move the lens hundreds of units away.
const RADIUS = 8;
const STEP = SPACING / RADIUS;
/** Orb radius in the museum. */
export const ORB_RADIUS = 0.95;

/** Soft upper-right key shared by the turntable and the travelling case. */
export function caseLight(camera: THREE.Camera, center: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.set(0.8, 0.45, 0).applyQuaternion(camera.quaternion);
  return out.addScaledVector(towardsEye.subVectors(camera.position, center).normalize(), 0.85).normalize();
}
const towardsEye = new THREE.Vector3();
/** How many neighbours on each side of the focus get a live body. */
const LIVE_WINDOW = 3;
const CONCURRENT_LOADS = 2;
/** Bounded warm residency caps: avoids rebuilding/recompiling when scrolling back or returning from inspect. */
const MAX_RESIDENT_ACTIVE = 9;
const MAX_RESIDENT_INACTIVE = 5;

export interface MuseumItem {
  id: string;
  spec: BodySpec;
  name: string;
  code: string;
  kind: string;
  grade: number;
  value: number;
}

/** What the museum needs from an orb visual (the FX glass orb, or the interim one). */
export interface OrbVisual {
  readonly object: THREE.Object3D;
  setRadius(r: number): void;
  /** 0..1 glass formation (1 = closed orb). */
  setForm(t: number): void;
  /** World position just below the stand where the plaque hangs (optional). */
  plaqueAnchor?(out: THREE.Vector3): THREE.Vector3;
  /** Direction of the light the glass reflects (optional; defaults to the stage's key light). */
  setKeyLight?(dir: THREE.Vector3): void;
  update(time: number, dt: number): void;
  dispose(): void;
}

export type OrbFactory = (grade: number) => OrbVisual;

interface Slot {
  item: MuseumItem;
  index: number;
  orb: OrbVisual;
  holder: THREE.Group;
  targetPos: THREE.Vector3;
  liftY: number;
  phase: number;
  body: BodyView | null;
  loading: { cancelled: boolean } | null;
  failed: boolean;
  /** Hidden while it travels (collect / take out animations own it). */
  detached: boolean;
}

/**
 * The museum ring: layout, live bodies around the focus, browsing with inertia and snapping,
 * and camera framings for every slot.
 */
export class Museum {
  readonly group = new THREE.Group();
  private catalogue: MuseumItem[] = [];
  private readonly slots = new Map<string, Slot>();
  /** Catalogue index currently aligned with the centre of the vault. */
  private origin = 0;
  /** Continuous focus position (slot index, fractional while browsing). */
  private focusPos = 0;
  private focusVel = 0;
  private focusTarget = 0;
  private dragging = false;
  private wheelTimer = 0;
  private wheelPosition = 0;
  private loadingCount = 0;
  active = false;
  private readonly tmp = new THREE.Vector3();
  private readonly studio = new THREE.Vector3();
  private readonly shotPos = new THREE.Vector3();
  private readonly shotTarget = new THREE.Vector3();
  private readonly plaquePos = new THREE.Vector3();
  private readonly pickSphere = new THREE.Sphere(new THREE.Vector3(), ORB_RADIUS * 1.08);
  private readonly pickPoint = new THREE.Vector3();
  /** A faint engraved orbit line linking the orbs' stands. */
  private readonly track: THREE.Mesh;

  constructor(
    private readonly stage: Stage,
    private readonly orbFactory: OrbFactory,
  ) {
    this.group.name = 'Museum';
    this.group.position.set(0, MUSEUM_Y, 0);
    this.group.visible = false;
    stage.scene.add(this.group);
    const trackMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0.85, 0.74, 0.5) } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec2 vP;
        float line(float d, float w) {
          float a = max(.0001,fwidth(d));
          return (1.-smoothstep(-a,a,abs(d)-max(w,a*.45)))*min(1.,w*2.2/a);
        }
        void main() {
          float r = length(vP);
          float turn = atan(vP.y, vP.x) / 6.2831853;
          float d = r - 1.;
          float major = 1.-smoothstep(.025,.065,abs(fract(turn*64.+.5)-.5));
          float tick = line(fract(turn * 512.+.5)-.5,.069);
          float wedge = abs(fract(turn * 64.+.5)-.5) * .093 + abs(d+.042)*.54;
          float scale = tick * smoothstep(-.029,-.025,d) * (1.-smoothstep(-.016+.007*major,-.012+.007*major,d));
          float band = line(d,.0016)*.46 + line(d+.032,.0011)*.53 + line(wedge,.0028)*.73;
          float spill = exp(-abs(d+.021)*65.)*.026;
          vec3 brass = uColor * (band + scale*(.21+.38*major) + spill);
          gl_FragColor = vec4(brass * (.79+.21*sin(100.53*turn)), 1.);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.track = new THREE.Mesh(new THREE.RingGeometry(.913, 1.03, 192), trackMat);
    this.track.scale.setScalar(RADIUS);
    this.track.rotation.x = -Math.PI / 2;
    // Leave a clear band of negative space below the stand for the projected catalogue number.
    this.track.position.y = -ORB_RADIUS * 1.797;
    this.track.renderOrder = -1;
    this.group.add(this.track);
  }

  get count(): number {
    return this.catalogue.length;
  }

  get focusIndex(): number {
    return this.catalogue.length ? Math.round(this.focusTarget) : -1;
  }

  get focusedItem(): MuseumItem | null {
    return this.catalogue[this.focusIndex] ?? null;
  }

  items(): readonly MuseumItem[] {
    return this.catalogue;
  }

  /** Replace the displayed items (filtering or a fresh load). Keeps live bodies when possible. */
  setItems(items: MuseumItem[], focusId?: string, smooth = false): void {
    this.dragging = false;
    this.wheelTimer = 0;
    const glide = smooth && this.catalogue.length && this.active && !reducedMotion();
    const idx = focusId ? items.findIndex(item => item.id === focusId) : -1;
    const target = idx >= 0 ? idx : Math.min(this.focusTarget, Math.max(0, items.length - 1));
    // Changing filters might jump thousands of catalogue numbers. Rebase
    // around the chosen case, keeping the camera direction continuous.
    this.origin = glide ? target - (this.focusPos - this.origin) : Math.max(0, items.length - 1);
    this.focusTarget = this.focusPos = target;
    this.focusVel = 0;
    this.catalogue = items;
    for (const [id, s] of this.slots) {
      const i = items.findIndex(item => item.id === id);
      if (i < 0 || items[i].spec !== s.item.spec) {
        this.disposeSlot(s);
        continue;
      }
      s.item = items[i];
      s.index = i;
      this.localSlotPosition(i, s.targetPos);
      if (!glide || s.holder.position.distanceToSquared(s.targetPos) > SPACING ** 2 * 2.5) {
        s.holder.position.copy(s.targetPos);
        s.holder.position.y += s.liftY;
      }
    }
    this.syncWindow();
  }

  /** Materialise glass, stands and labels only inside the live arc. */
  private syncWindow(): void {
    const first = Math.max(0, Math.ceil(this.focusPos - LIVE_WINDOW - .5));
    const last = Math.min(this.count - 1, Math.floor(this.focusPos + LIVE_WINDOW + .5));
    for (const s of this.slots.values()) {
      if (s.index >= first && s.index <= last) continue;
      s.holder.visible = false;
      if (s.loading) s.loading.cancelled = true;
      if (!s.body && !s.detached) this.disposeSlot(s);
    }
    for (let i = first; i <= last; i++) {
      const item = this.catalogue[i];
      if (this.slots.has(item.id)) continue;
      const targetPos = this.localSlotPosition(i);
      const orb = this.orbFactory(item.grade);
      orb.setRadius(ORB_RADIUS);
      orb.setForm(1);
      const holder = new THREE.Group();
      holder.add(orb.object);
      holder.position.copy(targetPos);
      this.group.add(holder);
      this.slots.set(item.id, {
        index: i, item, orb, holder, targetPos, liftY: 0, phase: i * 1.7, body: null,
        loading: null, failed: false, detached: false,
      });
    }
    if (this.slots.size > MAX_RESIDENT_ACTIVE) this.evictFarthest(MAX_RESIDENT_ACTIVE);
  }

  private localSlotPosition(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    const a = (i - this.origin) * STEP;
    return out.set(Math.sin(a) * RADIUS, 0, -Math.cos(a) * RADIUS);
  }

  /** World position of slot i (also valid for the next free slot, i = count). */
  slotWorldPosition(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    return this.localSlotPosition(i, out).add(this.group.position);
  }

  /** Where a slot would be if `count` items were on the ring (for placing a newcomer). */
  slotWorldPositionWithCount(i: number, count: number, out = new THREE.Vector3()): THREE.Vector3 {
    const a = (i - Math.max(0, count - 1)) * STEP;
    return out.set(Math.sin(a) * RADIUS, MUSEUM_Y, -Math.cos(a) * RADIUS);
  }

  /** Camera framing for a (possibly fractional) focus position. */
  shotFor(pos: number, out?: Shot): Shot {
    const r = RADIUS;
    const a = (pos - this.origin) * STEP;
    const dir = this.tmp.set(Math.sin(a), 0, -Math.cos(a));
    const target = this.shotTarget.copy(dir).multiplyScalar(r).add(this.group.position);
    // Stand inside the ring looking out, a little above the orbs.
    const position = this.shotPos.copy(dir).multiplyScalar(r - VIEW_DISTANCE).add(this.group.position);
    position.y += 0.9;
    target.y += 0.05;
    if (out) {
      out.position.copy(position);
      out.target.copy(target);
      out.up.set(0, 1, 0);
      out.fov = 35;
      return out;
    }
    return makeShot(position.clone(), target.clone(), 35);
  }

  /** Current browsing framing. */
  currentShot(out?: Shot): Shot {
    return this.shotFor(this.focusPos, out);
  }

  focus(index: number, immediate = false): void {
    if (!this.catalogue.length) return;
    this.wheelTimer = 0;
    this.focusTarget = THREE.MathUtils.clamp(index, 0, this.catalogue.length - 1);
    const jump = Math.abs(this.focusTarget - this.focusPos) > LIVE_WINDOW + 1;
    if (immediate || reducedMotion() || jump) {
      if (jump) {
        // Retain the current line of sight across a remote catalogue jump.
        this.origin += this.focusTarget - this.focusPos;
        for (const s of this.slots.values()) {
          this.localSlotPosition(s.index, s.targetPos);
          s.holder.position.copy(s.targetPos);
          s.holder.position.y += s.liftY;
        }
      }
      this.focusPos = this.focusTarget;
      this.focusVel = 0;
      this.syncWindow();
    }
  }

  step(dir: -1 | 1): void {
    this.focus(Math.round(this.focusTarget) + dir);
  }

  /** Mouse-wheel / trackpad browse impulse with automatic snap-to-orb settle. */
  wheel(delta: number): void {
    if (this.catalogue.length <= 1 || delta === 0) return;
    if (reducedMotion()) {
      this.step(delta > 0 ? 1 : -1);
      return;
    }
    // Accumulate trackpad deltas on a destination, never teleport the lens.
    if (!this.wheelTimer) this.wheelPosition = this.focusTarget;
    const impulse = THREE.MathUtils.clamp(delta / 170, -1, 1);
    this.wheelPosition = THREE.MathUtils.clamp(this.wheelPosition + impulse, 0, this.catalogue.length - 1);
    // Resolve exact half-steps in the direction of travel. Math.round
    // alone favours the next exhibit even when scrolling backwards.
    this.focusTarget = delta < 0 ? Math.ceil(this.wheelPosition - 0.5) : Math.round(this.wheelPosition);
    this.wheelTimer = 0.11;
  }

  /** Horizontal drag in pixels while browsing (positive = move right through the ring). */
  drag(dxPixels: number, viewWidth: number, dt: number): void {
    this.dragging = true;
    this.wheelTimer = 0;
    const perPixel = (VIEW_DISTANCE * 1.1) / (SPACING * viewWidth);
    this.focusPos = THREE.MathUtils.clamp(this.focusPos - dxPixels * perPixel, -0.35, this.catalogue.length - 0.65);
    const velocity = THREE.MathUtils.clamp(-dxPixels * perPixel / dt, -8, 8);
    this.focusVel += (velocity - this.focusVel) * (1 - Math.exp(-dt * 32));
  }

  release(flick = true): void {
    this.dragging = false;
    if (!flick || reducedMotion()) this.focusVel = 0;
    // Project the flick, then snap to the nearest orb.
    const projected = this.focusPos + this.focusVel * 0.16;
    this.focusTarget = THREE.MathUtils.clamp(Math.round(projected), 0, Math.max(0, this.catalogue.length - 1));
  }

  /** Raycast all visible orbs on the shelf; returns the closest hit slot index or -1. */
  pickVisibleSlot(ray: THREE.Ray): number {
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (const s of this.slots.values()) {
      const i = s.index;
      if (!s.holder.visible || s.detached) continue;
      if (Math.abs(i - this.focusPos) > LIVE_WINDOW + 0.5) continue;
      s.holder.getWorldPosition(this.pickSphere.center);
      const hit = ray.intersectSphere(this.pickSphere, this.pickPoint);
      if (!hit) continue;
      const dSq = hit.distanceToSquared(ray.origin);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  /** Gently levitate a slot's orb in place (used during takeOut prelude while hero prepares). */
  setSlotLift(id: string, liftY: number): void {
    const s = this.slots.get(id);
    if (!s) return;
    s.liftY = liftY;
    s.holder.position.y = s.targetPos.y + liftY;
  }

  hasBody(id: string): boolean {
    return !!this.slots.get(id)?.body;
  }

  /** The travelling shell and the turntable have independent world headings. */
  headings(id: string): { body: number; shell: number } {
    const s = this.slots.get(id);
    const turn = Math.PI * 2;
    const short = (v: number) => v - turn * Math.round(v / turn);
    return s ? { body: short(s.holder.rotation.y), shell: short(-(s.index - this.origin) * STEP) }
      : { body: 0, shell: 0 };
  }

  /** Hide a slot's orb while an animation carries it (collect / take out). */
  setDetached(id: string, detached: boolean, travel?: BodyView): void {
    const s = this.slots.get(id);
    if (s) {
      if (travel && s.body) {
        if (detached) travel.inheritMotion?.(s.body);
        else s.body.inheritMotion?.(travel);
      }
      s.detached = detached;
      if (!detached) {
        // The incoming display model faces forward, even after a long
        // asynchronous build. Resume the slow rotation from that pose.
        s.phase = -this.stage.elapsed * .05;
        s.holder.rotation.y = 0;
        s.orb.object.rotation.y = -(s.index - this.origin) * STEP;
        s.liftY = 0;
        s.holder.position.y = s.targetPos.y;
      }
      s.holder.visible = !detached;
    }
  }

  /** Screen data for each visible plaque (for the UI): id, world anchor, distance to focus. */
  forEachVisible(fn: (item: MuseumItem, anchor: THREE.Vector3, offset: number) => void): void {
    const p = this.plaquePos;
    for (const s of this.slots.values()) {
      const i = s.index;
      if (s.detached) continue;
      const off = i - this.focusPos;
      if (Math.abs(off) > LIVE_WINDOW + .5) continue;
      if (s.orb.plaqueAnchor) {
        s.orb.plaqueAnchor(p);
      } else {
        this.slotWorldPosition(i, p);
        p.y -= ORB_RADIUS * 2.02;
      }
      fn(s.item, p, off);
    }
  }

  update(time: number, dt: number): void {
    if (!this.active) return;
    if (!this.dragging) {
      this.wheelTimer = Math.max(0, this.wheelTimer - dt);
      const target = this.wheelTimer > 0 ? this.wheelPosition : this.focusTarget;
      const k = reducedMotion() ? 1 : 1 - Math.exp(-dt * (this.wheelTimer ? 16 : 10));
      this.focusPos += (target - this.focusPos) * k;
      this.focusVel = 0;
    }
    this.syncWindow();
    const posK = 1 - Math.exp(-dt * 9.5);
    const cam = this.stage.camera;
    let nextLoad: Slot | undefined;
    this.track.rotation.z = -(this.focusPos - this.origin) * STEP * .064;
    // The window retains warm neighbours in both directions. Only build
    // new bodies for the arc that can actually enter this viewport. Give
    // motion one extra case of lookahead, in the direction of travel.
    const { width, height } = this.stage.viewport;
    const lens = Math.atan(.3153 * width / Math.max(1, height));
    const halfArc = (lens - Math.asin((1 - VIEW_DISTANCE / RADIUS) * Math.sin(lens))) / STEP;
    const reach = Math.min(LIVE_WINDOW + .5, halfArc + .61);
    const motion = this.dragging ? this.focusVel : this.focusTarget - this.focusPos;
    let nextDistance = Infinity;
    for (const s of this.slots.values()) {
      const i = s.index;
      const distance = Math.abs(i - this.focusPos);
      const near = distance <= LIVE_WINDOW + 0.5;
      s.holder.visible = near && !s.detached;
      if (s.holder.position.x !== s.targetPos.x || s.holder.position.z !== s.targetPos.z) {
        s.holder.position.x += (s.targetPos.x - s.holder.position.x) * posK;
        s.holder.position.z += (s.targetPos.z - s.holder.position.z) * posK;
        if (Math.abs(s.holder.position.x - s.targetPos.x) < 1e-3 && Math.abs(s.holder.position.z - s.targetPos.z) < 1e-3) {
          s.holder.position.x = s.targetPos.x;
          s.holder.position.z = s.targetPos.z;
        }
      }
      s.holder.position.y = s.targetPos.y + s.liftY;
      const approaching = motion * (i - this.focusPos) > .04;
      const loadRank = Math.abs(i - this.focusTarget);
      if (near && distance <= reach + Number(approaching) && !s.body && !s.loading && !s.failed && loadRank < nextDistance) {
        nextLoad = s;
        nextDistance = loadRank;
      }
      if (!near) {
        if (s.loading) s.loading.cancelled = true;
        s.failed = false;
      }
      if (s.holder.visible) {
        s.orb.update(time, dt);
        // A slow, individual turn so the shelf feels alive.
        s.holder.rotation.y = time * 0.05 + s.phase;
        // The turntable carries the specimen. Its meridian faces the aisle.
        s.orb.object.rotation.y = -(s.index - this.origin) * STEP - s.holder.rotation.y;
        // Display-case lighting: every specimen is lit from the viewer's upper right, wherever it
        // stands on the ring (a single world-space sun would leave half the shelf in shadow).
        s.holder.getWorldPosition(this.tmp);
        caseLight(cam, this.tmp, this.studio);
        s.body?.setSunDirection(this.studio);
        s.orb.setKeyLight?.(this.studio);
      }
    }
    if (nextLoad && this.loadingCount < CONCURRENT_LOADS) void this.loadBody(nextLoad);
  }

  /** Use spare compile time on a returning visit for the two real cases
   * that will first enter the viewport. Keep them in the same cache as a
   * normal visit so opening a case does not recreate its renderer. */
  prepareEntrance(items: MuseumItem[]): void {
    if (!items.length || this.active || this.slots.size) return;
    this.setItems(items, items.at(-1)?.id);
    for (let i = 0; i < Math.min(CONCURRENT_LOADS, items.length); i++) {
      const slot = this.slots.get(items[items.length - 1 - i].id);
      if (slot) void this.loadBody(slot);
    }
  }

  /** Cancel background entrance preloads (e.g. when the player opens a pod instead of entering the museum). */
  cancelLoads(): void {
    for (const s of this.slots.values()) {
      if (s.loading) s.loading.cancelled = true;
    }
  }

  private async loadBody(s: Slot): Promise<void> {
    const job = { cancelled: false };
    s.loading = job;
    ++this.loadingCount;
    let view: BodyView | undefined;
    try {
      const fam = await loadFamily(s.item.spec.family);
      if (job.cancelled) return;
      view = fam.createView(s.item.spec, { quality: 'low', role: 'museum' });
      const scale = (ORB_RADIUS * 0.8) / Math.max(1, view.extent);
      view.setScale(scale);
      view.setReveal(1);
      view.setContainment?.((ORB_RADIUS * 0.96) / scale);
      // Compile and warm-upload off screen first: a new kind of specimen would otherwise stall the
      // live frame on Three's onFirstUse() shader diagnostics and buffer uploads.
      await view.ready;
      if (job.cancelled) return;
      await this.stage.precompile([view.root], [view], true, true);
      view.markCompiled?.();
      if (job.cancelled) return;
      s.holder.add(view.root);
      this.stage.addBody(view, false, true);
      s.body = view;
      view = undefined;
    } catch (err) {
      if (!job.cancelled) {
        s.failed = true;
        console.warn('Museum body failed to load', s.item.id, err);
      }
    } finally {
      if (view) this.stage.removeBody(view);
      s.loading = null;
      --this.loadingCount;
    }
  }

  private evictFarthest(cap: number): void {
    while (this.slots.size > cap) {
      let farthest: Slot | undefined;
      let max = this.active ? LIVE_WINDOW + .5 : -1;
      for (const s of this.slots.values()) {
        const d = Math.abs(s.index - this.focusPos);
        if (!s.detached && d > max) {
          farthest = s;
          max = d;
        }
      }
      if (!farthest) break;
      this.disposeSlot(farthest);
    }
  }

  private unloadBody(s: Slot): void {
    if (!s.body) return;
    this.stage.removeBody(s.body);
    s.body = null;
  }

  private disposeSlot(s: Slot): void {
    this.slots.delete(s.item.id);
    if (s.loading) s.loading.cancelled = true;
    this.unloadBody(s);
    s.orb.dispose();
    s.holder.removeFromParent();
  }

  /** Dispose a removed exhibit's slot immediately (e.g. sold while detached from the ring). */
  removeItem(id: string): void {
    const slot = this.slots.get(id);
    if (slot) this.disposeSlot(slot);
    const idx = this.catalogue.findIndex((it) => it.id === id);
    if (idx < 0) return;
    this.catalogue = this.catalogue.filter((it) => it.id !== id);
    for (const s of this.slots.values()) {
      if (s.index > idx) {
        s.index--;
        this.localSlotPosition(s.index, s.targetPos);
        s.holder.position.copy(s.targetPos);
        s.holder.position.y += s.liftY;
      }
    }
    const maxIdx = Math.max(0, this.catalogue.length - 1);
    this.focusTarget = Math.min(this.focusTarget, maxIdx);
    this.focusPos = Math.min(this.focusPos, maxIdx);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.group.visible = active;
    if (!active) {
      this.dragging = false;
      this.wheelTimer = 0;
      for (const s of this.slots.values()) {
        if (s.loading) s.loading.cancelled = true;
        s.failed = false;
        s.liftY = 0;
        s.holder.position.y = s.targetPos.y;
      }
      // Keep the focused window warm across brief observatory/inspect roundtrips, bounded by cap.
      this.evictFarthest(MAX_RESIDENT_INACTIVE);
    }
  }

  dispose(): void {
    for (const s of this.slots.values()) this.disposeSlot(s);
    this.catalogue = [];
    this.track.geometry.dispose();
    (this.track.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}
