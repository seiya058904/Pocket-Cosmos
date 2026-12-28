import { MathUtils, Vector3 } from 'three';
import type { BodySpec } from '../cosmos/spec';
import type { StarRender } from '../bodies/star/params';
import { portraitFor } from './portrait';

type Mark = [azimuth: number, elevation: number, magnification: number];
const { clamp } = MathUtils;
const turn = Math.PI * 2;
const unwrap = (value: number, prev: number) => value - turn * Math.round((value - prev) / turn);
export const TOUR_SECONDS = 26;

// Three intermediate compositions at 6.5, 13 and 19.5 seconds. Magnification
// relative to the display framing keeps the path useful in a narrow window.
function compositions(spec: BodySpec, az: number, el: number): Mark[] {
  const id = spec.archetype;
  if (id === 'galaxy') return [[-.32, 1.14, 1.28], [-.79, .04, 2.07], [-.52, -.42, 1.46]];
  if (id === 'comet') return [[.21, .46, 1.29], [.53, .09, 2.66], [-.37, -.24, 1.86]];
  if (id === 'blackhole') return [[az-.51, el+.56, 1.51], [az-.25, el-.13, 2.3], [az+.39, el-.37, 1.69]];
  if (id === 'protodisc') return [[.74, .95, 1.21], [1.58, .41, 2.28], [1.82, -.38, 1.59]];
  if (id === 'nebula') return [[1.78, -.29, 1.7], [2.63, -.17, 3.72], [1.84, .46, 1.83]];
  if (id === 'shattered') return [[.61, -.25, 1.32], [1.33, .12, 2.65], [.68, .68, 1.41]];
  if (id === 'cylinder') return [[.47, -.25, 1.26], [.78, .03, 1.53], [1.41, .71, 1.29]];
  if (id === 'dyson') return [[.41, .57, 1.49], [-.37, .38, 2.92], [.42, -.44, 1.65]];
  if (spec.family === 'structure') return [[.61, .87, 1.2], [1.32, .47, 2.3], [.93, -.26, 1.48]];
  if (id === 'binary') return [[az-.7, .67, 1.26], [az-.08, .4, 1.78], [az+.69, -.064, 1.31]];
  if (id === 'pulsar' || id === 'magnetar' || id === 'whitedwarf') {
    return [[1.66, .58, 1.88], [2.21, -.04, id === 'pulsar' ? 5.8 : 4.17], [1.81, -.61, 2.43]];
  }
  if (spec.family === 'star') return [[az-.72, -.19, 1.48], [az-1.21, .13, 2.43], [az-.55, .65, 1.34]];
  const planet = spec.render.planet as { rings?: number } | undefined;
  if ((spec.render.giant as { rings?: unknown } | undefined)?.rings || (planet?.rings ?? 0) > .001) {
    const dir = az > .7 ? -1 : 1;
    const side = el < 0 ? -1 : 1;
    return [[az+dir*.53, el*.42+side*.56, 1.16], [az+dir*1.23, -side*.22, 2.36], [az+dir*.74, -side*.49, 1.63]];
  }
  if (spec.family === 'giant') return [[.6, .63, 1.55], [1.41, .21, 2.54], [1.04, -.24, 1.72]];
  if (id === 'skyisles') return [[.54, -.24, 1.53], [-.31, .25, 2.74], [.33, .73, 1.65]];
  return [[.76, .57, 1.44], [-.31, .24, 2.57], [-.12, -.19, 1.72]];
}

// Zero velocity at reversals and at the ends. Limit the Hermite tangents to
// avoid shooting through an object at a tight zoom or jumping over a pole.
function slope(a: number, b: number): number {
  return a*b <= 0 ? 0 : 2*a*b/(a+b);
}

export class ExhibitTour {
  private readonly marks: Mark[];
  private readonly roll: number;
  private readonly limb: number;
  private readonly bank: number;
  private readonly focused: boolean;
  private readonly pitchLimit: number = .54;
  tilt = 0;
  private readonly back = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  elapsed = 0;

  constructor(spec: BodySpec, extent: number, time: number, position: Vector3, up: Vector3, fit: number, focus?: Vector3) {
    const initial = position.length();
    const a = Math.atan2(position.x, position.z);
    const e = Math.atan2(position.y, Math.hypot(position.x, position.z));
    this.orient(a, e);
    this.roll = Math.atan2(-this.right.dot(up), this.up.dot(up));
    const { az, el } = portraitFor(spec, extent, time + TOUR_SECONDS);
    const keys = compositions(spec, az, el);
    const star = spec.render.star as StarRender | undefined;
    this.limb = spec.family === 'terrestrial' || spec.family === 'giant' ? 1.024
      : star && !star.binary && !star.magnetar && !star.nebula && !star.pulsar ? star.radius : 0;
    this.bank = spec.archetype === 'cylinder' ? -.37 : this.limb ? (az > .71 ? .22 : -.22) : 0;
    this.focused = !!focus && focus.lengthSq() > .9;
    if (focus && this.focused) {
      const aim = Math.atan2(focus.x, focus.z);
      const lift = clamp(Math.asin(clamp(focus.y, -1, 1)), -1.48, 1.48);
      // At the south pole there is no space below the landmark for
      // the camera to descend. Ease out the offset before the pole.
      this.pitchLimit *= MathUtils.smootherstep(lift,-1.31,-.87);
      const islands = spec.archetype === 'skyisles';
      const dir = aim > .71 ? -1 : 1;
      keys[0][0] = aim + dir * .63;
      keys[0][1] = lift * .6 + .23;
      // Compensate for the raised sightline at closest approach. Keep
      // the eye of a storm (or the foot of an island) below the skyline.
      keys[1] = [aim + dir*(islands ? .047 : .12), lift, clamp(fit / 1.62, 2.25, 2.54)];
      keys[2][0] = aim - dir * .38;
      keys[2][1] = lift * .54 - .25;
    }
    this.marks = [[a,e,fit/initial], ...keys, [az,el,1]];
    for (let i = 0; i < this.marks.length; ++i) {
      const m = this.marks[i];
      if (i) m[0] = unwrap(m[0], this.marks[i-1][0]);
      m[2] = Math.log(m[2]);
    }
  }

  private pitch(distance: number): number {
    // Keep a strip of sky above the limb in the 35-degree display lens.
    // Wide ring systems and distant portraits stay centred.
    const size = this.limb / distance;
    const reveal = MathUtils.smootherstep(size, .29, .51);
    return reveal * clamp(Math.asin(Math.min(1, size)) - .166, 0, this.pitchLimit);
  }

  private orient(az: number, el: number): void {
    this.back.set(Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el));
    this.right.set(Math.cos(az), 0, -Math.sin(az));
    this.up.crossVectors(this.back, this.right);
  }

  private value(k: number, u: number, channel: number): number {
    const a = this.marks[k][channel], b = this.marks[k+1][channel];
    const m0 = k === 0 ? 0 : slope(a-this.marks[k-1][channel], b-a);
    const m1 = k === 3 ? 0 : slope(b-a, this.marks[k+2][channel]-b);
    return a + u*u*(3-2*u)*(b-a) + u*(1-u)*((1-u)*m0 - u*m1);
  }

  sample(seconds: number, fit: number, min: number, position: Vector3, up: Vector3): void {
    const t = 4 * clamp(seconds / TOUR_SECONDS, 0, 1);
    const k = Math.min(3, Math.floor(t));
    const u = t-k;
    const dist = clamp(fit * Math.exp(-this.value(k,u,2)), min, fit * 2.6);
    const approach = MathUtils.smootherstep(2 - Math.abs(t-2), .42, 2);
    this.tilt = this.pitch(dist) * approach;
    // Pitch and target compensation must use the same actual distance,
    // even if a phone rotates or the portrait rail disappears mid-tour.
    const below = this.focused ? Math.min(.34, this.tilt * (dist-1) * .83) : 0;
    const el = this.value(k,u,1);
    this.orient(this.value(k,u,0), el - Math.min(below, Math.max(0, el + 1.48)));
    const bank = this.roll * (1-MathUtils.smootherstep(t,0,1.45)) + this.bank * approach
      + .069 * Math.sin(t*Math.PI*.5) * Math.sin(t*Math.PI*.25);
    up.copy(this.up).applyAxisAngle(this.back, bank);
    position.copy(this.back).multiplyScalar(dist);
  }
}
