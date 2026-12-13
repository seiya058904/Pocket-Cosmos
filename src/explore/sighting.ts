import { Vector3 } from 'three';

const right = new Vector3();

/** Ship-relative bearing on a sphere. No longitude seam or polar singularity. */
export function sighting(name: string, up: Vector3, forward: Vector3, target: Vector3): string {
  const along = forward.dot(target);
  if (along < 0.045) return name;
  const side = right.crossVectors(forward, up).dot(target);
  if (Math.abs(side) < along * 0.24) return '↑ ' + name;
  return (side < 0 ? '↖ ' : '↗ ') + name;
}

/** Bearing in the body's local frame, clockwise from the +Y pole.
 * At a pole longitude is undefined. Keep the last resolved course. */
export function heading(up: Vector3, forward: Vector3, last = 0): number {
  if (up.x * up.x + up.z * up.z < 1e-8) return last;
  const east = forward.x * up.z - forward.z * up.x;
  return (Math.round(Math.atan2(east, forward.y) * 180 / Math.PI) + 360) % 360;
}
