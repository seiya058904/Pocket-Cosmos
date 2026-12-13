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
/** Orb radius in the museum. */
export const ORB_RADIUS = 0.95;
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
  angle: number;
  orb: OrbVisual;
  holder: THREE.Group;
  targetPos: THREE.Vector3;
  liftY: number;
  body: BodyView | null;
  loading: { cancelled: boolean } | null;
  failed: boolean;
  plaqueInRange: boolean;
  /** Hidden while it travels (collect / take out animations own it). */
  detached: boolean;
}

/**
 * The museum ring: layout, live bodies around the focus, browsing with inertia and snapping,
 * and camera framings for every slot.
 */
export class Museum {
  readonly group = new THREE.Group();
  private slots: Slot[] = [];
  private radius = 8;
  private visualRadius = 8;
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
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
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
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader:
        'uniform vec3 uColor; varying vec2 vUv; void main(){ float d = abs(length(vUv - 0.5) * 2.0 - 1.0); float a = exp(-d * d * 4.0e5) * 0.32 + exp(-d * d * 1.0e4) * 0.026; gl_FragColor = vec4(uColor * a, 1.0); }',
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.track = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), trackMat);
    this.track.rotation.x = -Math.PI / 2;
    // Leave a clear band of negative space below the stand for the projected catalogue number.
    this.track.position.y = -ORB_RADIUS * 1.83;
    this.track.renderOrder = -1;
    this.group.add(this.track);
  }

  get count(): number {
    return this.slots.length;
  }

  get focusIndex(): number {
    return this.slots.length ? Math.round(this.focusTarget) : -1;
  }

  get focusedItem(): MuseumItem | null {
    return this.slots[this.focusIndex]?.item ?? null;
  }

  items(): MuseumItem[] {
    return this.slots.map((s) => s.item);
  }

  /** Replace the displayed items (filtering or a fresh load). Keeps live bodies when possible. */
  setItems(items: MuseumItem[], focusId?: string, smooth = false): void {
    this.dragging = false;
    this.wheelTimer = 0;
    const hadItems = this.slots.length > 0;
    const glide = smooth && hadItems && this.active && !reducedMotion();
    const old = new Map(this.slots.map((s) => [s.item.id, s]));
    this.radius = Math.max(8, (items.length * SPACING) / (Math.PI * 2));
    if (!glide) {
      this.visualRadius = this.radius;
      this.track.scale.setScalar(this.visualRadius * 1.002);
    }
    const step = SPACING / this.radius;
    this.slots = items.map((item, i) => {
      const prev = old.get(item.id);
      old.delete(item.id);
      const targetPos = this.localSlotPosition(i);
      const slot: Slot = prev ?? {
        item,
        angle: 0,
        orb: this.orbFactory(item.grade),
        holder: new THREE.Group(),
        targetPos: targetPos.clone(),
        liftY: 0,
        body: null,
        loading: null,
        failed: false,
        plaqueInRange: false,
        detached: false,
      };
      slot.item = item;
      slot.angle = i * step;
      slot.targetPos.copy(targetPos);
      if (!prev) {
        slot.orb.setRadius(ORB_RADIUS);
        slot.orb.setForm(1);
        slot.holder.add(slot.orb.object);
        this.group.add(slot.holder);
        slot.holder.position.copy(targetPos);
      } else if (!glide) {
        slot.holder.position.copy(targetPos);
        slot.holder.position.y += slot.liftY;
      }
      return slot;
    });
    for (const s of old.values()) this.disposeSlot(s);
    const idx = focusId ? this.slots.findIndex((s) => s.item.id === focusId) : -1;
    const target = idx >= 0 ? idx : Math.min(this.focusTarget, Math.max(0, this.slots.length - 1));
    this.focusTarget = target;
    if (!glide) {
      this.focusPos = target;
      this.focusVel = 0;
    } else {
      this.focusPos = THREE.MathUtils.clamp(this.focusPos, -0.5, Math.max(0, this.slots.length - 0.5));
    }
  }

  private localSlotPosition(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    const step = SPACING / this.radius;
    const a = i * step;
    return out.set(Math.sin(a) * this.radius, 0, -Math.cos(a) * this.radius);
  }

  /** World position of slot i (also valid for the next free slot, i = count). */
  slotWorldPosition(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    return this.localSlotPosition(i, out).add(this.group.position);
  }

  /** Where a slot would be if `count` items were on the ring (for placing a newcomer). */
  slotWorldPositionWithCount(i: number, count: number, out = new THREE.Vector3()): THREE.Vector3 {
    const r = Math.max(8, (count * SPACING) / (Math.PI * 2));
    const a = (i * SPACING) / r;
    return out.set(Math.sin(a) * r, MUSEUM_Y, -Math.cos(a) * r);
  }

  /** Camera framing for a (possibly fractional) focus position. */
  shotFor(pos: number, out?: Shot): Shot {
    const r = this.visualRadius;
    const step = SPACING / r;
    const a = pos * step;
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
    if (!this.slots.length) return;
    this.wheelTimer = 0;
    this.focusTarget = THREE.MathUtils.clamp(index, 0, this.slots.length - 1);
    if (immediate || reducedMotion()) {
      this.focusPos = this.focusTarget;
      this.focusVel = 0;
    }
  }

  step(dir: -1 | 1): void {
    this.focus(Math.round(this.focusTarget) + dir);
  }

  /** Mouse-wheel / trackpad browse impulse with automatic snap-to-orb settle. */
  wheel(delta: number): void {
    if (this.slots.length <= 1 || delta === 0) return;
    if (reducedMotion()) {
      this.step(delta > 0 ? 1 : -1);
      return;
    }
    // Accumulate trackpad deltas on a destination, never teleport the lens.
    if (!this.wheelTimer) this.wheelPosition = this.focusTarget;
    const impulse = THREE.MathUtils.clamp(delta / 170, -1, 1);
    this.wheelPosition = THREE.MathUtils.clamp(this.wheelPosition + impulse, 0, this.slots.length - 1);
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
    this.focusPos = THREE.MathUtils.clamp(this.focusPos - dxPixels * perPixel, -0.35, this.slots.length - 0.65);
    const velocity = THREE.MathUtils.clamp(-dxPixels * perPixel / dt, -8, 8);
    this.focusVel += (velocity - this.focusVel) * (1 - Math.exp(-dt * 32));
  }

  release(): void {
    this.dragging = false;
    // Project the flick, then snap to the nearest orb.
    const projected = this.focusPos + (reducedMotion() ? 0 : this.focusVel * 0.16);
    this.focusTarget = THREE.MathUtils.clamp(Math.round(projected), 0, Math.max(0, this.slots.length - 1));
  }

  /** Raycast all visible orbs on the shelf; returns the closest hit slot index or -1. */
  pickVisibleSlot(ray: THREE.Ray): number {
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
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
    const s = this.slots.find((x) => x.item.id === id);
    if (!s) return;
    s.liftY = liftY;
    s.holder.position.y = s.targetPos.y + liftY;
  }

  hasBody(id: string): boolean {
    return !!this.slots.find((x) => x.item.id === id)?.body;
  }

  /** Hide a slot's orb while an animation carries it (collect / take out). */
  setDetached(id: string, detached: boolean): void {
    const s = this.slots.find((x) => x.item.id === id);
    if (s) {
      s.detached = detached;
      if (!detached) {
        s.liftY = 0;
        s.holder.position.y = s.targetPos.y;
      }
      s.holder.visible = !detached;
    }
  }

  /** Screen data for each visible plaque (for the UI): id, world anchor, distance to focus. */
  forEachVisible(fn: (item: MuseumItem, anchor: THREE.Vector3, offset: number) => void): void {
    const p = this.plaquePos;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.detached) continue;
      const off = i - this.focusPos;
      // Re-entry and fast jumps can skip the entire fade. Project departing labels
      // once more at zero opacity so the previous specimen's name never stays on glass.
      const inRange = Math.abs(off) <= LIVE_WINDOW + 0.5;
      if (!inRange && !s.plaqueInRange) continue;
      s.plaqueInRange = inRange;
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
    if (Math.abs(this.visualRadius - this.radius) > 1e-3) {
      const rk = 1 - Math.exp(-dt * 9);
      this.visualRadius += (this.radius - this.visualRadius) * rk;
      this.track.scale.setScalar(this.visualRadius * 1.002);
    } else if (this.visualRadius !== this.radius) {
      this.visualRadius = this.radius;
      this.track.scale.setScalar(this.visualRadius * 1.002);
    }
    if (!this.dragging) {
      this.wheelTimer = Math.max(0, this.wheelTimer - dt);
      const target = this.wheelTimer > 0 ? this.wheelPosition : this.focusTarget;
      const k = reducedMotion() ? 1 : 1 - Math.exp(-dt * (this.wheelTimer ? 16 : 10));
      this.focusPos += (target - this.focusPos) * k;
      this.focusVel = 0;
    }
    const posK = 1 - Math.exp(-dt * 9.5);
    const cam = this.stage.camera;
    this.camRight.setFromMatrixColumn(cam.matrixWorld, 0);
    this.camUp.setFromMatrixColumn(cam.matrixWorld, 1);
    let nextLoad: Slot | undefined;
    let nextDistance = Infinity;
    let residentCount = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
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
      if (s.body) residentCount++;
      if (near && !s.body && !s.loading && !s.failed && distance < nextDistance) {
        nextLoad = s;
        nextDistance = distance;
      }
      if (!near) {
        if (s.loading) s.loading.cancelled = true;
        s.failed = false;
      }
      if (s.holder.visible) {
        s.orb.update(time, dt);
        // A slow, individual turn so the shelf feels alive.
        s.holder.rotation.y = time * 0.05 + i * 1.7;
        // Display-case lighting: every specimen is lit from the viewer's upper right, wherever it
        // stands on the ring (a single world-space sun would leave half the shelf in shadow).
        s.holder.getWorldPosition(this.tmp);
        this.studio.copy(cam.position).sub(this.tmp).normalize().multiplyScalar(0.85)
          .addScaledVector(this.camRight, 0.8).addScaledVector(this.camUp, 0.45).normalize();
        s.body?.setSunDirection(this.studio);
        s.orb.setKeyLight?.(this.studio);
      }
    }
    if (residentCount > MAX_RESIDENT_ACTIVE) this.evictFarthest(MAX_RESIDENT_ACTIVE);
    if (nextLoad && this.loadingCount < CONCURRENT_LOADS) void this.loadBody(nextLoad);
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
      // Compile off screen first: a new kind of specimen would otherwise stall the frame it
      // appears in (often the moment a sealed orb lands).
      await view.ready;
      if (job.cancelled) return;
      await this.stage.precompile([view.root]);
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
    const loaded: Array<{ slot: Slot; dist: number }> = [];
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.body) continue;
      const dist = Math.abs(i - this.focusPos);
      if (dist > LIVE_WINDOW + 0.5 || !this.active) loaded.push({ slot, dist });
    }
    let total = 0;
    for (const s of this.slots) if (s.body) total++;
    if (total <= cap) return;
    loaded.sort((a, b) => b.dist - a.dist);
    for (const entry of loaded) {
      if (total <= cap) break;
      this.unloadBody(entry.slot);
      total--;
    }
  }

  private unloadBody(s: Slot): void {
    if (!s.body) return;
    this.stage.removeBody(s.body);
    s.body = null;
  }

  private disposeSlot(s: Slot): void {
    if (s.loading) s.loading.cancelled = true;
    this.unloadBody(s);
    s.orb.dispose();
    s.holder.removeFromParent();
  }

  setActive(active: boolean): void {
    this.active = active;
    this.group.visible = active;
    if (!active) {
      this.wheelTimer = 0;
      for (const s of this.slots) {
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
    for (const s of this.slots) this.disposeSlot(s);
    this.slots = [];
    this.group.removeFromParent();
  }
}
