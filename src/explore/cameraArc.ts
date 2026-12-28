import { MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';

const origin = new Vector3();
const matrix = new Matrix4();
const z = new Vector3(0, 0, 1);
const liveDir = new Vector3();
const drift = new Quaternion();
const partial = new Quaternion();
const tilt = new Quaternion();
const twist = new Quaternion();
const transported = new Quaternion();

/**
 * Work in world space even on a spinning planet. Fix the great circle at
 * departure, then carry it along with the moving pilot. Recomputing the
 * shortest arc every frame can swap hemispheres near the antipode.
 */
export class FlightCamera {
  private readonly from = new Vector3(0, 0, 1);
  private readonly frame = new Quaternion();
  private readonly initialTilt = new Quaternion();
  private readonly anchor = new Vector3();
  private readonly arc = new Quaternion();
  private readonly lastPosition = new Vector3();
  private readonly lastRotation = new Quaternion();
  protected startDistance = 4;
  private startFov = 35;
  private roll = 0;
  private returning = false;
  private returnFov = 35;
  private returnNear = 0.05;
  private releaseBlend = 1;
  private switching = 0;
  private switchDuration = 0;
  baseFov = 35;

  start(position: Vector3, up: Vector3, fov: number, orientation?: Quaternion): void {
    this.startDistance = position.length();
    this.from.copy(position).normalize();
    this.frame.setFromRotationMatrix(matrix.lookAt(position, origin, up));
    this.initialTilt.copy(this.frame).invert().multiply(orientation ?? this.frame);
    this.baseFov = this.startFov = fov;
    this.anchor.setScalar(0);
    this.roll = 0;
  }

  /** Snapshot the actual rendered frame, including free look and any partial dive. */
  release(camera: PerspectiveCamera, blend: number, distance: number): void {
    this.returning = true;
    this.releaseBlend = blend;
    this.lastPosition.copy(camera.position);
    this.lastRotation.copy(camera.quaternion);
    this.returnFov = this.baseFov;
    this.returnNear = camera.near;
    this.startDistance = distance;
    this.initialTilt.identity();
    this.anchor.setScalar(0);
    this.roll = 0;
  }

  reframe(distance: number): void {
    if (this.returning) this.startDistance = distance;
  }

  get changingView(): boolean { return this.switching > 0 && !this.returning; }

  changeView(duration: number): void {
    this.switchDuration = this.switching = duration;
  }

  apply(camera: PerspectiveCamera, position: Vector3, orientation: Quaternion, fov: number,
    near: number, aspect: number, blend: number, dt: number, radius: number, clearance: number): void {
    if (this.returning) {
      position = this.lastPosition;
      orientation = this.lastRotation;
      fov = this.returnFov;
      near = this.returnNear;
      blend = this.releaseBlend > 0 ? blend / this.releaseBlend : 0;
    }
    if (blend >= 1) {
      if (camera.position.lengthSq() < 1e-8) this.switching = 0;
      if (this.switching > 0 && !this.returning) {
        if (this.switching === this.switchDuration) {
          this.lastPosition.copy(camera.position);
          this.lastRotation.copy(camera.quaternion);
          this.returnFov = this.baseFov;
        }
        this.switching = Math.max(0, this.switching - dt);
        const k = MathUtils.smoothstep(1 - this.switching / this.switchDuration, 0, 1);
        camera.position.lerpVectors(this.lastPosition, position, k)
          .setLength(MathUtils.lerp(this.lastPosition.length(), position.length(), k));
        camera.quaternion.copy(this.lastRotation).slerp(orientation, k);
        fov = MathUtils.lerp(this.returnFov, fov, k);
      } else {
        camera.position.copy(position);
        camera.quaternion.copy(orientation);
      }
    } else {
      const end = position.length();
      liveDir.copy(position).normalize();
      if (this.anchor.lengthSq() === 0) {
        this.anchor.copy(liveDir);
        this.arc.setFromUnitVectors(this.from, this.anchor);
      }
      drift.setFromUnitVectors(this.anchor, liveDir);
      transported.copy(this.frame).premultiply(this.arc).premultiply(drift);
      tilt.copy(transported).invert().multiply(orientation);
      // Separate roll about the radial axis from the look toward the limb.
      // Unwrap the roll across ±π, including when the ship flies past north.
      const azimuth = 2 * Math.atan2(tilt.z, tilt.w);
      this.roll += Math.atan2(Math.sin(azimuth - this.roll), Math.cos(azimuth - this.roll));
      twist.setFromAxisAngle(z, -this.roll);
      tilt.premultiply(twist);

      const b = blend;
      const travel = b * (1.8 - 0.8 * b);
      const descent = b * (1.24 - 0.24 * b);
      const distance = Math.exp(MathUtils.lerp(Math.log(this.startDistance), Math.log(end), descent));
      // Close-up departures rise clear of relief / rings before traversing the globe.
      const lift = Math.max(0, clearance - Math.min(this.startDistance, end)) * 4 * b * (1 - b);
      const r = distance + lift;
      partial.identity().slerp(this.arc, travel);
      partial.premultiply(transported.identity().slerp(drift, travel));
      camera.position.copy(this.from).applyQuaternion(partial).multiplyScalar(r);

      // As seen from the camera the limb lies asin(radius / distance) from
      // centre. Pitching to the final horizon too early shows only empty sky.
      const limb = Math.asin(Math.min(0.995, radius / r));
      const finalLimb = Math.asin(Math.min(0.995, radius / end));
      const pitch = b * Math.min(1, limb / finalLimb);
      camera.quaternion.copy(this.frame).premultiply(partial)
        .multiply(twist.setFromAxisAngle(z, this.roll * b))
        .multiply(transported.copy(this.initialTilt).slerp(tilt, pitch)).normalize();
      fov = MathUtils.lerp(this.startFov, fov, descent);
      near = MathUtils.lerp(0.05, near, descent);
    }

    camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    this.baseFov = fov;
    if (camera.fov !== fov || camera.near !== near || camera.aspect !== aspect || camera.view?.enabled) {
      camera.fov = fov;
      camera.near = near;
      camera.aspect = aspect;
      camera.clearViewOffset();
    }
  }
}
