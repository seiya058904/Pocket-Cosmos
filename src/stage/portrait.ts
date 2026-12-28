import type { GiantRender } from '../bodies/giant/params';
import type { StarRender } from '../bodies/star/params';
import type { BodySpec } from '../cosmos/spec';
import type { PlanetParams } from '../planet/params';

const DEG = Math.PI / 180;

// Pick an opening on the illuminated side that shows the gaps between the
// rings. A fixed elevation can collapse a randomly inclined disc into a line.
function ringAngle(x: number, y: number, z: number): [number, number] {
  let best = Infinity, az = 0, el = 0;
  for (let col = 0; col <= 12; col++) {
    const a = .72 + (col - 6) * .211;
    for (let row = -4; row <= 6; row++) {
      const e = row * .11;
      const opening = Math.abs((x * Math.sin(a) + z * Math.cos(a)) * Math.cos(e) + y * Math.sin(e));
      const score = Math.abs(opening - .391) * 5 + Math.abs(Math.abs(a - .72) - .753) * .42 + Math.abs(e - .147) * .29;
      if (score < best) {
        best = score;
        az = a;
        el = e;
      }
    }
  }
  return [az, el];
}

/** Unit globe occlusion at finite camera distance. A point on the surface
 * crosses the limb at z=1/d, but an orbiting moon can clear the silhouette
 * even when its centre is behind the globe. */
export function clearsLimb(distance: number, z: number, r2: number): boolean {
  return z * distance > 1 || (r2 - z*z) * (distance*distance - 1) > (distance-z)**2;
}

// The visible subject, glass containment sphere and minimum orbit are three
// different measurements. Only the first determines portrait magnification.
export function portraitFor(spec: BodySpec, extent: number, time: number) {
  const giant = spec.render.giant as GiantRender | undefined;
  const planet = spec.render.planet as PlanetParams | undefined;
  const star = spec.render.star as StarRender | undefined;
  let radius = extent, fill = .742, az = 1.38, el = .17, near = 1.24;
  if (giant?.rings || planet && planet.rings > .001) {
    if (giant?.rings) {
      const a = giant.tiltAz * DEG, t = giant.tilt * DEG;
      [az, el] = ringAngle(Math.sin(t) * Math.sin(a), Math.cos(t), Math.sin(t) * Math.cos(a));
    } else if (planet) {
      const t = planet.axialTilt * DEG;
      [az, el] = ringAngle(Math.sin(t), Math.cos(t), 0);
    }
    fill = .852;
  } else if (spec.family === 'giant') {
    az = -.043;
    el = spec.archetype === 'tempest' ? .08 : .23;
    radius = Math.min(extent, 1.24);
  } else if (star) {
    az = .87;
    el = .147;
    if (star.binary) {
      // Predict quadrature as the pair settles into the display. Either
      // broadside works. Use the one closer to the dust sequence's camera.
      const p = star.binary.phase + time * star.binary.speed;
      az = p - Math.PI * Math.round((p - .62) / Math.PI);
      el = .24;
      fill = .814;
      near = .63 * star.binary.sep + Math.max(star.radius, star.binary.r2) + .11;
    } else if (star.pulsar || star.nebula) {
      near = .22;
      fill = .821;
    } else if (star.magnetar) {
      near = star.radius * 2.15;
      fill = .832;
    } else if (star.companion) {
      radius = Math.max(radius, (star.companion.orbit + star.companion.size) * .797);
      fill = .838;
      az = .73 - star.companion.phase - time * star.companion.speed;
      az -= Math.PI * Math.round((az - .62) / Math.PI);
    }
  } else if (spec.family === 'structure') {
    az = spec.archetype === 'cylinder' ? .206 : spec.archetype === 'dyson' ? 1.29 : .21;
    el = spec.archetype === 'cylinder' ? .263 : .157;
    fill = .813;
    near = Math.max(1.24, extent * .79);
  } else if (spec.family === 'anomaly') {
    az = .88;
    el = .19;
    fill = .798;
    near = Math.max(1.08, extent * .67);
    switch (spec.archetype) {
      case 'comet': az = -.53; el = .148; radius = 1.38; near = 1.06; break;
      case 'galaxy': az = .047; el = .49; near = .63; break;
      case 'blackhole':
        // Counter the disc's initial inclination. A grazing view still
        // needs enough opening to distinguish both lensed images.
        az = .29;
        el = .212 - (Number(spec.render.tiltX) || 0) + .29 * (Number(spec.render.tiltZ) || 0);
        // At 35° FOV the shadow (2.6 rs) would fill every pixel below 7 rs.
        near = Math.max(1.9, Number(spec.render.rs) * 9.2 || 0);
        break;
      case 'shattered': az = -.17; near = 1.43; break;
      case 'protodisc': az = .23; el = .08 * Math.sign(Number(spec.render.tiltX)); near = .92; break;
    }
  }
  if (spec.archetype === 'skyisles') {
    near = Math.max(1.4, extent + .04);
    fill = .806;
  }
  return { radius, fill, az, el, near };
}
