import * as THREE from 'three';
import { reducedMotion } from '../ui/motion';
import type { Stage } from './Stage';

/** A camera framing: where it is, what it looks at, its roll (up) and base field of view. */
export interface Shot {
  position: THREE.Vector3;
  target: THREE.Vector3;
  up: THREE.Vector3;
  fov: number;
}

export type ShotBlend = 'orbit' | 'fly' | 'linear';

export function makeShot(position: THREE.Vector3, target: THREE.Vector3, fov = 35, up = new THREE.Vector3(0, 1, 0)): Shot {
  return { position: position.clone(), target: target.clone(), up: up.clone().normalize(), fov };
}

export function cloneShot(s: Shot): Shot {
  return makeShot(s.position, s.target, s.fov, s.up);
}

/** A shot looking at `target` from a direction given by azimuth/elevation (radians) at `distance`. */
export function orbitShot(target: THREE.Vector3, distance: number, azimuth: number, elevation: number, fov = 35): Shot {
  const dir = new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
  return makeShot(target.clone().addScaledVector(dir, distance), target, fov);
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _frame = new THREE.Matrix4();

/** Follow a specimen moving on the same lifted path. Interpolate the complete
 * camera frame, including roll. A chord between opposite viewpoints would
 * run through the glass, even with the subject perfectly centred. */
export function carryShot(a: Shot, b: Shot, p: number, height: number, out: Shot): void {
  _qa.setFromRotationMatrix(_frame.lookAt(a.position, a.target, a.up));
  _q.setFromRotationMatrix(_frame.lookAt(b.position, b.target, b.up));
  _qa.slerp(_q, p);
  const distance = THREE.MathUtils.lerp(a.position.distanceTo(a.target), b.position.distanceTo(b.target), p);
  out.target.lerpVectors(a.target, b.target, p);
  out.target.y += height;
  out.up.set(0, 1, 0).applyQuaternion(_qa);
  out.position.set(0, 0, distance).applyQuaternion(_qa).add(out.target);
  out.fov = THREE.MathUtils.lerp(a.fov, b.fov, p);
}

/** Interpolate two shots into `out`. */
export function blendShots(a: Shot, b: Shot, p: number, mode: ShotBlend, out: Shot, lift = 0): Shot {
  out.target.lerpVectors(a.target, b.target, p);
  out.fov = a.fov + (b.fov - a.fov) * p;
  // Up vectors: slerp via quaternions taking one to the other.
  _q.setFromUnitVectors(a.up, b.up);
  _qa.identity().slerp(_q, p);
  out.up.copy(a.up).applyQuaternion(_qa).normalize();

  if (mode === 'orbit') {
    // Swing around the (moving) target: slerp directions, interpolate distance geometrically.
    const da = _a.subVectors(a.position, a.target);
    const db = _b.subVectors(b.position, b.target);
    const la = Math.max(1e-6, da.length());
    const lb = Math.max(1e-6, db.length());
    da.divideScalar(la);
    db.divideScalar(lb);
    _q.setFromUnitVectors(da, db);
    _qa.identity().slerp(_q, p);
    const dist = Math.exp(Math.log(la) + (Math.log(lb) - Math.log(la)) * p);
    out.position.copy(da).applyQuaternion(_qa).multiplyScalar(dist).add(out.target);
  } else if (mode === 'fly') {
    // Quadratic Bezier through a lifted midpoint, so long moves arc instead of sliding.
    _c.lerpVectors(a.position, b.position, 0.5).addScaledVector(out.up, lift);
    const u = 1 - p;
    out.position
      .copy(a.position)
      .multiplyScalar(u * u)
      .addScaledVector(_c, 2 * u * p)
      .addScaledVector(b.position, p * p);
  } else {
    out.position.lerpVectors(a.position, b.position, p);
  }
  return out;
}

/**
 * Owns the camera whenever the game is not in free-look: applies shots, blends, a gentle idle
 * drift and a subtle shake. Free-look (drag/zoom) is handed to the stage's GlobeControls.
 */
export class CameraDirector {
  readonly current: Shot;
  private shakeAmount = 0;
  private readonly noise = new THREE.Vector3();
  private time = 0;
  /** Gentle idle drift (radians/second of azimuth) applied around the target while scripted. */
  drift = 0;
  private driftPhase = 0;
  private driftAngle = 0;

  constructor(private readonly stage: Stage) {
    const cam = stage.camera;
    this.current = makeShot(cam.position, stage.controls.target, stage.fov, cam.up);
  }

  /** Take the camera from the free controls, starting from wherever it is now. */
  take(): Shot {
    const cam = this.stage.camera;
    this.current.position.copy(cam.position);
    const target = this.stage.controls.target;
    if (this.stage.freeCamera) {
      // Close-ups tilt the lens after the orbit controls have aimed it.
      cam.getWorldDirection(this.current.target).multiplyScalar(cam.position.distanceTo(target)).add(cam.position);
      this.current.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    } else {
      this.current.target.copy(target);
      this.current.up.copy(cam.up);
    }
    this.stage.freeCamera = false;
    this.current.fov = this.stage.fov;
    this.driftPhase = this.driftAngle = 0;
    return cloneShot(this.current);
  }

  /** Give the camera to the free controls (orbiting the current target). */
  release(minDistance?: number, maxDistance?: number): void {
    const c = this.stage.controls;
    c.stop();
    c.target.copy(this.current.target);
    if (minDistance !== undefined) c.minDistance = minDistance;
    if (maxDistance !== undefined) c.maxDistance = maxDistance;
    this.stage.camera.position.copy(this.current.position);
    this.stage.camera.up.copy(this.current.up);
    this.stage.freeCamera = true;
  }

  get scripted(): boolean {
    return !this.stage.freeCamera;
  }

  set(shot: Shot): void {
    this.current.position.copy(shot.position);
    this.current.target.copy(shot.target);
    this.current.up.copy(shot.up);
    this.current.fov = shot.fov;
  }

  blend(a: Shot, b: Shot, p: number, mode: ShotBlend = 'orbit', lift = 0): void {
    const calm = reducedMotion();
    blendShots(a, b, p, calm ? 'linear' : mode, this.current, calm ? 0 : lift);
  }

  /** A short shake (amount in radians, decays on its own). */
  shake(amount: number): void {
    if (!reducedMotion()) this.shakeAmount = Math.max(this.shakeAmount, amount);
  }

  /** Apply the current shot to the camera (call once per frame while scripted). */
  update(dt: number): void {
    this.time += dt;
    if (!this.scripted) return;
    const cam = this.stage.camera;
    const s = this.current;
    const calm = reducedMotion();
    // The observatory's engraved plate should never turn edge-on or
    // obscure the instrument, even if this scene stays open for hours.
    if (this.drift !== 0 && !calm) {
      this.driftPhase += this.drift * dt / 0.16;
      this.driftAngle = 0.16 * Math.sin(this.driftPhase);
    }
    if (calm) this.shakeAmount = 0;
    _a.subVectors(s.position, s.target);
    if (this.driftAngle !== 0) _a.applyAxisAngle(s.up, this.driftAngle);
    cam.position.copy(s.target).add(_a);
    cam.up.copy(s.up);
    cam.lookAt(s.target);
    if (this.shakeAmount > 1e-4) {
      const t = this.time * 31;
      this.noise.set(Math.sin(t * 1.3) + Math.sin(t * 2.9) * 0.5, Math.sin(t * 1.7 + 1.3) + Math.sin(t * 3.7) * 0.5, 0);
      cam.rotateX(this.noise.x * this.shakeAmount * 0.5);
      cam.rotateY(this.noise.y * this.shakeAmount * 0.5);
      this.shakeAmount *= Math.exp(-dt * 6);
    }
    if (Math.abs(this.stage.fov - s.fov) > 1e-3) {
      this.stage.fov = s.fov;
      this.stage.applyView();
    }
    // Keep the free controls in sync so a later release continues smoothly.
    this.stage.controls.target.copy(s.target);
  }

  /** Bake the accumulated idle drift into the shot (call before starting a new blend from here). */
  settle(): void {
    if (this.driftAngle === 0) return;
    _a.subVectors(this.current.position, this.current.target).applyAxisAngle(this.current.up, this.driftAngle);
    this.current.position.copy(this.current.target).add(_a);
    this.driftPhase = this.driftAngle = 0;
  }
}
