import { Quaternion, Vector3 } from 'three';

const arc = new Quaternion();
const partial = new Quaternion();
const localEnd = new Quaternion();

/** Carry the camera frame along the same great circle as its position.
 * Interpolate only the remaining local turn. Scratch space must never
 * alias the endpoint orientations supplied by either flight controller. */
export function cameraArc(
  from: Vector3, to: Vector3, start: Quaternion, end: Quaternion,
  travel: number, turn: number, direction: Vector3, orientation: Quaternion,
): void {
  arc.setFromUnitVectors(from, to);
  partial.identity().slerp(arc, travel);
  direction.copy(from).applyQuaternion(partial).normalize();
  localEnd.copy(arc).invert().multiply(end);
  orientation.copy(start).slerp(localEnd, turn).premultiply(partial).normalize();
}
