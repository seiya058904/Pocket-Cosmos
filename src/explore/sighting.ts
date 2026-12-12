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
