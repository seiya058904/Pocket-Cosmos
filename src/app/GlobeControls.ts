/*
 * Adapted from Tiny Planet (src/app/GlobeControls.ts) for Pocket Cosmos: frame-rate independent
 * smoothing, direct drag with release momentum, rotation speed that keeps the surface under the
 * finger, rubber-band zoom limits, trackpad pinch, idle auto-rotate and a hand-off API.
 * See NOTICE.md.
 */
import * as THREE from 'three';
import { reducedMotion } from '../ui/motion';

interface ControlsEventMap {
  start: object;
  end: object;
  /** A tap (pointer released without dragging): clientX/clientY. */
  tap: { x: number; y: number };
  /** Two taps in quick succession. */
  doubletap: { x: number; y: number };
}

const LN_095 = -Math.log(0.95);
/** Seconds of smoothing while the finger is down (small = direct). */
const FOLLOW_TAU = 0.035;
/** Seconds for a flick to spin down. */
const COAST_TAU = 0.85;
/** Seconds for wheel/pinch zoom to settle. */
const ZOOM_TAU = 0.09;
const MAX_SPIN = 6;
const TAP_SLOP_PX = 6;
const TAP_MS = 280;
const DOUBLE_TAP_MS = 320;

interface Sample {
  t: number;
  yaw: number;
  pitch: number;
}

/**
 * Camera controls for looking at a globe. Dragging turns the globe in the drag direction with no
 * pole limits; the wheel and a two-finger pinch zoom. A flick keeps the globe spinning.
 */
export class GlobeControls extends THREE.EventDispatcher<ControlsEventMap> {
  readonly target = new THREE.Vector3();
  minDistance = 0;
  maxDistance = Infinity;
  /** Multiplier on the automatic "surface follows the finger" rotation speed. */
  rotateSpeed = 1;
  zoomSpeed = 1;
  /** Radius of the subject (world units), used to keep the surface under the finger. */
  subjectRadius = 1;
  private _enabled = true;
  get enabled(): boolean {
    return this._enabled;
  }
  set enabled(on: boolean) {
    if (this._enabled === on) return;
    this._enabled = on;
    if (!on) this.cancelDrag();
  }
  /** Seconds without input before the idle turntable starts (0 = never). */
  autoRotateDelay = 0;
  /** Idle turntable speed (radians per second about the camera's up). */
  autoRotateSpeed = 0.06;
  /** Legacy fields kept for compatibility with the upstream API (no effect). */
  enableDamping = true;
  dampingFactor = 0.07;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly dom: HTMLElement;
  private readonly pointers = new Map<number, { x: number; y: number; x0: number; y0: number; t0: number }>();
  /** Pending turn about the camera's up and right axes (radians) and pending log-distance change. */
  private pendYaw = 0;
  private pendPitch = 0;
  private pendZoom = 0;
  private velYaw = 0;
  private velPitch = 0;
  private pinch = 0;
  /** Unclamped log distance, so limits can rubber-band. */
  private rawLog = Number.NaN;
  private lastDist = -1;
  private dragged = false;
  private readonly samples: Sample[] = [];
  private accYaw = 0;
  private accPitch = 0;
  private idleTime = 0;
  private spin = 0;
  private lastTap = { t: -1e9, x: 0, y: 0 };

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    super();
    this.camera = camera;
    this.dom = dom;
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerUp);
    dom.addEventListener('lostpointercapture', this.onPointerUp);
    window.addEventListener('blur', this.cancelDrag);
    document.addEventListener('visibilitychange', this.onVisibility);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', this.onContextMenu);
  }

  private readonly onVisibility = (): void => {
    if (document.hidden) this.cancelDrag();
  };

  get interacting(): boolean {
    return this.pointers.size > 0;
  }

  /** Drop any pending movement and momentum (e.g. before a cinematic takes the camera). */
  stop(): void {
    this.idleTime = 0;
    this.pendYaw = this.pendPitch = this.pendZoom = 0;
    this.velYaw = this.velPitch = 0;
    this.spin = 0;
    this.rawLog = Number.NaN;
    this.samples.length = 0;
  }

  /** Spin the globe programmatically (radians/second), decaying like a flick. */
  fling(yaw: number, pitch = 0): void {
    this.velYaw = yaw;
    this.velPitch = pitch;
  }

  /** Apply pending movement and aim the camera at the target. Call once per frame. */
  update(dt = 1 / 60): void {
    const cam = this.camera;
    const offset = _offset.copy(cam.position).sub(this.target);
    let dist = offset.length();
    if (dist < 1e-9) {
      offset.set(0, 0, 1);
      dist = 1e-9;
    }
    const back = offset.divideScalar(dist);
    // Keep the up vector perpendicular to the view direction (it drifts as it is rotated).
    const up = _up.copy(cam.up).addScaledVector(back, -cam.up.dot(back));
    if (up.lengthSq() < 1e-12) up.set(0, 1, 0).addScaledVector(back, -back.y);
    up.normalize();

    const dragging = this.pointers.size > 0;
    const calm = reducedMotion();
    if (calm) {
      this.velYaw = this.velPitch = 0;
      this.spin = 0;
    }
    const follow = 1 - Math.exp(-dt / FOLLOW_TAU);
    let yaw = this.pendYaw * follow;
    let pitch = this.pendPitch * follow;
    this.pendYaw -= yaw;
    this.pendPitch -= pitch;
    if (!dragging) {
      yaw += this.velYaw * dt;
      pitch += this.velPitch * dt;
      const decay = Math.exp(-dt / COAST_TAU);
      this.velYaw *= decay;
      this.velPitch *= decay;
      if (Math.abs(this.velYaw) + Math.abs(this.velPitch) < 1e-3) this.velYaw = this.velPitch = 0;
    }

    // Idle turntable: eases in after a pause, out as soon as anything happens.
    const busy = dragging || this.velYaw !== 0 || this.velPitch !== 0 || Math.abs(this.pendZoom) > 1e-4;
    this.idleTime = busy ? 0 : this.idleTime + dt;
    const want = !calm && this.autoRotateDelay > 0 && this.idleTime > this.autoRotateDelay ? this.autoRotateSpeed : 0;
    this.spin += (want - this.spin) * (1 - Math.exp(-dt / (want > this.spin ? 1.6 : 0.25)));
    if (Math.abs(this.spin) > 1e-5) yaw += this.spin * dt;

    if (yaw !== 0 || pitch !== 0) {
      const right = _right.crossVectors(up, back).normalize();
      _q.setFromAxisAngle(up, yaw).multiply(_q2.setFromAxisAngle(right, pitch));
      back.applyQuaternion(_q);
      up.applyQuaternion(_q);
    }

    // Zoom in log space with soft (rubber-band) limits.
    const lo = Math.log(Math.max(1e-6, this.minDistance));
    const hi = Math.log(Math.max(this.minDistance + 1e-6, this.maxDistance));
    // Someone else moved the camera (a cinematic): continue from where it is now.
    if (!Number.isFinite(this.rawLog) || Math.abs(dist - this.lastDist) > dist * 1e-4) this.rawLog = Math.log(dist);
    const z = this.pendZoom * (1 - Math.exp(-dt / ZOOM_TAU));
    this.pendZoom -= z;
    if (Math.abs(this.pendZoom) < 1e-5) this.pendZoom = 0;
    this.rawLog += z;
    let over = this.rawLog > hi ? this.rawLog - hi : this.rawLog < lo ? this.rawLog - lo : 0;
    if (over !== 0 && !dragging && Math.abs(this.pendZoom) < 0.02) {
      this.rawLog -= over * (1 - Math.exp(-dt * 10));
      over = this.rawLog > hi ? this.rawLog - hi : this.rawLog < lo ? this.rawLog - lo : 0;
    }
    // Never bank more than a little overshoot.
    if (over > 0.35) this.rawLog = hi + 0.35;
    if (over < -0.35) this.rawLog = lo - 0.35;
    over = this.rawLog > hi ? this.rawLog - hi : this.rawLog < lo ? this.rawLog - lo : 0;
    // The near limit can sit just 0.04 units beyond a floating island.
    // Keep the elastic feel but reserve at least half that margin.
    const resistance = over < 0 ? Math.max(5, this.minDistance / 0.02) : 5;
    const soft = over / (1 + Math.abs(over) * resistance);
    dist = Math.exp(this.rawLog - over + soft);
    this.lastDist = dist;

    cam.position.copy(this.target).addScaledVector(back, dist);
    cam.up.copy(up);
    cam.lookAt(this.target);
  }

  dispose(): void {
    const dom = this.dom;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerUp);
    dom.removeEventListener('lostpointercapture', this.onPointerUp);
    window.removeEventListener('blur', this.cancelDrag);
    document.removeEventListener('visibilitychange', this.onVisibility);
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('contextmenu', this.onContextMenu);
  }

  /** Radians of turn per pixel so the surface under the finger roughly follows it. */
  private radiansPerPixel(): number {
    const dist = this.camera.position.distanceTo(this.target);
    const R = Math.max(1e-3, this.subjectRadius);
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    const h = Math.max(1, this.dom.clientHeight);
    const k = (2 * tanHalf * Math.max(dist - R * 0.85, R * 0.15)) / (R * h);
    // Never slower than a full turn per ~6 screen heights, never faster than ~1.2 turns per height.
    return THREE.MathUtils.clamp(k, (2 * Math.PI) / (6 * h), (2.4 * Math.PI) / h) * this.rotateSpeed;
  }

  /** Turn the globe by a drag of (dx, dy) pixels. */
  private rotateBy(dx: number, dy: number): void {
    const k = this.radiansPerPixel();
    // The camera moves opposite to the drag so the surface follows the pointer.
    this.pendYaw -= dx * k;
    this.pendPitch -= dy * k;
    this.accYaw -= dx * k;
    this.accPitch -= dy * k;
    const now = performance.now();
    this.samples.push({ t: now, yaw: this.accYaw, pitch: this.accPitch });
    while (this.samples.length > 2 && now - this.samples[0].t > 120) this.samples.shift();
  }

  private pinchDistance(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    try { this.dom.setPointerCapture(e.pointerId); } catch { /* synthetic or cancelled pointer */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
    // Catching a spinning globe stops it.
    this.velYaw = this.velPitch = 0;
    this.spin = 0;
    this.samples.length = 0;
    this.accYaw = this.accPitch = 0;
    this.dragged = false;
    if (this.pointers.size === 1) this.dispatchEvent({ type: 'start' });
    if (this.pointers.size === 2) {
      this.pinch = this.pinchDistance();
      this.dragged = true;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p || !this.enabled) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!this.dragged && Math.hypot(p.x - p.x0, p.y - p.y0) > TAP_SLOP_PX) this.dragged = true;
    if (this.pointers.size === 1) {
      if (this.dragged) this.rotateBy(dx, dy);
    } else if (this.pointers.size === 2) {
      // Two fingers: pinch to zoom, move together to turn.
      this.rotateBy(dx / 2, dy / 2);
      const d = this.pinchDistance();
      if (this.pinch > 0 && d > 0) this.pendZoom += Math.log(this.pinch / d);
      this.pinch = d;
    }
  };

  private readonly cancelDrag = (): void => {
    if (!this.pointers.size) return;
    for (const id of this.pointers.keys()) {
      if (this.dom.hasPointerCapture(id)) this.dom.releasePointerCapture(id);
    }
    this.pointers.clear();
    this.pinch = 0;
    this.stop();
    this.dispatchEvent({ type: 'end' });
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    if (this.dom.hasPointerCapture(e.pointerId)) this.dom.releasePointerCapture(e.pointerId);
    this.pinch = this.pointers.size === 2 ? this.pinchDistance() : 0;
    if (this.pointers.size === 0) {
      const now = performance.now();
      if (e.type !== 'pointerup') {
        this.stop();
      } else if (!this.dragged && now - p.t0 < TAP_MS) {
        const x = e.clientX;
        const y = e.clientY;
        if (now - this.lastTap.t < DOUBLE_TAP_MS && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30) {
          this.lastTap.t = -1e9;
          this.dispatchEvent({ type: 'doubletap', x, y });
        } else {
          this.lastTap = { t: now, x, y };
          this.dispatchEvent({ type: 'tap', x, y });
        }
      } else {
        this.releaseMomentum(now);
      }
      this.dispatchEvent({ type: 'end' });
    }
  };

  /** Estimate the angular velocity from the last ~80 ms of drag and keep spinning with it. */
  private releaseMomentum(now: number): void {
    const s = this.samples;
    if (s.length < 2) return;
    const last = s[s.length - 1];
    // The finger rested before lifting: no flick.
    if (now - last.t > 60) return;
    let first = s[0];
    for (const smp of s) {
      if (last.t - smp.t <= 80) {
        first = smp;
        break;
      }
    }
    const dtS = Math.max(0.016, (last.t - first.t) / 1000);
    const vy = (last.yaw - first.yaw) / dtS;
    const vp = (last.pitch - first.pitch) / dtS;
    const speed = Math.hypot(vy, vp);
    const k = speed > MAX_SPIN ? MAX_SPIN / speed : 1;
    // Slow drags shouldn't drift afterwards.
    if (speed < 0.35) return;
    this.velYaw = vy * k;
    this.velPitch = vp * k;
    // Whatever is still pending was already counted in the velocity estimate.
    this.pendYaw *= 0.5;
    this.pendPitch *= 0.5;
  }

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    this.dispatchEvent({ type: 'start' });
    // Normalise line and page scrolling to pixels, then zoom like OrbitControls (5% per 100 px).
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.dom.clientHeight : 1;
    // Trackpad pinch arrives as ctrl+wheel with small deltas: make it as responsive as a pinch.
    const pinchBoost = e.ctrlKey ? 4 : 1;
    this.pendZoom += Math.sign(e.deltaY) * Math.abs(e.deltaY * scale) * 0.01 * this.zoomSpeed * LN_095 * pinchBoost;
    this.idleTime = 0;
    this.dispatchEvent({ type: 'end' });
  };

  private readonly onContextMenu = (e: Event): void => {
    if (this.enabled) e.preventDefault();
  };
}

const _offset = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
