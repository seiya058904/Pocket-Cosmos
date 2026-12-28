import { MathUtils, Vector3 } from 'three';

/** Directions are specimen-local. A route follows the actual terrain even
 * if an imported specimen differs from the current generator. */
export interface Destination {
  readonly dir: Vector3;
  readonly label: string;
}

const side = new Vector3();

/** Steer through a short gallery of sites with the normal flight integrator.
 * No teleportation or camera ownership. Manual steering always wins. */
export class SurfaceGuide {
  private readonly visited = new Set<Destination>();
  private target: Destination | null = null;
  private coast = 0;
  private sense = 1;
  cruise = 1;

  constructor(readonly sites: readonly Destination[]) {}

  get name(): string | null { return this.target?.label ?? null; }

  stop(): void {
    this.target = null;
    this.cruise = 1;
    this.coast = 0;
    this.visited.clear();
  }

  start(up: Vector3, fwd: Vector3): void {
    this.stop();
    this.next(up,fwd);
  }

  private next(up: Vector3, fwd: Vector3): void {
    // Prefer the site ahead of the nose, then short, gentle arcs.
    let best = Infinity;
    this.target = null;
    side.crossVectors(fwd,up);
    for (const site of this.sites) {
      if (this.visited.has(site)) continue;
      const along = up.angleTo(site.dir);
      if (along<.053) continue;
      const bearing = Math.atan2(side.dot(site.dir),fwd.dot(site.dir));
      const cost = along+Math.abs(bearing)*.66;
      if (cost<best) {
        this.target = site;
        this.sense = Math.sign(bearing) || 1;
        best = cost;
      }
    }
    if (!this.target) this.stop();
  }

  steer(up: Vector3, fwd: Vector3, dt: number): number {
    const target = this.target;
    if (!target) return 0;
    if (this.coast>0) {
      this.coast = Math.max(0,this.coast-dt);
      if (this.coast===0) this.next(up,fwd);
      return 0;
    }
    const forward = fwd.dot(target.dir);
    const cosine = up.dot(target.dir);
    let bearing = Math.atan2(side.crossVectors(fwd,up).dot(target.dir),forward);
    // Keep the committed turn direction at the antipode.
    if (Math.abs(bearing)>Math.PI-.026) bearing = this.sense*Math.PI;
    const corner = MathUtils.smoothstep(Math.abs(bearing),.16,1.05);
    const approach = MathUtils.smoothstep(cosine,Math.cos(.69),Math.cos(.19));
    this.cruise = (1.-corner*.68)*(1.-approach*.55);
    if (cosine>Math.cos(.056) || (cosine>Math.cos(.098) && forward<0)) {
      this.visited.add(target);
      // Nearby pins may label different features of the same settlement.
      for (const p of this.sites) if (target.dir.dot(p.dir)>Math.cos(.085)) this.visited.add(p);
      this.coast = .93;
      return 0;
    }
    return MathUtils.clamp(1.65*bearing,-.94,.94);
  }
}
