/**
 * Low-poly kit parts for megastructures, built with Tiny Planet's prop Builder so they share its
 * chunky, flat-shaded charm. Object space: +Y points away from the star; models are ~1 unit.
 * Part ids follow KIT_FRAG: 0 frame metal, 1 panel, 2 glow, 3 dark metal, 4 white hull,
 * 5 warm window, 6 mirror, 7 star-lit inner face.
 */
import type * as THREE from 'three';
import { Builder, type V3 } from '../../render/propGeometry';

export const KIT = { frame: 0, panel: 1, glow: 2, dark: 3, hull: 4, window: 5, mirror: 6, inner: 7 } as const;

const ring = (r: number, y: number, n: number, phase = 0): V3[] =>
  Array.from({ length: n }, (_, i) => {
    const a = phase + (i / n) * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r] as V3;
  });

/** A segmented torus of boxes around +Y. */
function boxRing(b: Builder, r: number, y: number, n: number, w: number, h: number, part: number, gapFrac = 0.12): void {
  const xf = b.xf;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const len = ((2 * Math.PI * r) / n) * (1 - gapFrac);
    const c = Math.cos(a);
    const s = Math.sin(a);
    b.xf = (p) => xf([r * c + p[0] * c - p[2] * s, p[1], r * s + p[0] * s + p[2] * c]);
    b.box(-w / 2, w / 2, y - h / 2, y + h / 2, -len / 2, len / 2, part);
  }
  b.xf = xf;
}

/** Orbital dock: a spun habitat ring on spokes around a hub, docking arms and solar wings. */
export function stationGeometry(seed: number): THREE.BufferGeometry {
  const b = new Builder(2101 + seed);
  b.facet = 0.04;
  b.ao = (p) => 0.75 + 0.25 * Math.min(1, Math.abs(p[1]) * 3);
  // Hub and mast.
  b.frustum([0, -0.32, 0], [0, 0.34, 0], 0.09, 0.09, 8, KIT.hull);
  b.frustum([0, 0.34, 0], [0, 0.46, 0], 0.09, 0.04, 8, KIT.frame);
  b.frustum([0, -0.42, 0], [0, -0.32, 0], 0.05, 0.09, 8, KIT.frame);
  b.frustum([0, 0.46, 0], [0, 0.62, 0], 0.012, 0.012, 4, KIT.frame);
  b.blob([0, 0.64, 0], 0.03, [1, 1, 1], 0, 3, KIT.glow);
  // Habitat ring with window bands.
  boxRing(b, 0.4, 0, 14, 0.1, 0.09, KIT.hull, 0.06);
  boxRing(b, 0.4, 0, 14, 0.104, 0.03, KIT.window, 0.3);
  // Spokes.
  for (const [x, , z] of ring(0.2, 0, 4, Math.PI / 4)) b.frustum([x * 0.4, 0, z * 0.4], [x * 1.75, 0, z * 1.75], 0.016, 0.016, 4, KIT.frame);
  // Docking arms with berths.
  for (const s of [1, -1]) {
    b.box(-0.025, 0.025, 0.12 * s - 0.02, 0.12 * s + 0.02, -0.02, 0.62, KIT.frame);
    b.box(-0.05, 0.05, 0.12 * s - 0.04, 0.12 * s + 0.04, 0.58, 0.66, KIT.dark);
    b.blob([0, 0.12 * s, 0.68], 0.022, [1, 1, 1], 0, 5, KIT.glow);
  }
  // Solar wings.
  for (const s of [1, -1]) {
    b.box(0.09 * s - (s > 0 ? 0 : 0.36), 0.09 * s + (s > 0 ? 0.36 : 0), -0.25, -0.23, -0.012, 0.012, KIT.frame);
    b.quad([s * 0.2, -0.24, -0.12], [s * 0.2, -0.24, 0.12], [s * 0.62, -0.24, 0.12], [s * 0.62, -0.24, -0.12], KIT.panel, true);
  }
  return b.build();
}

/** A small freighter: wedge hull, cargo pods and a glowing drive. Nose along +Z. */
export function shipGeometry(): THREE.BufferGeometry {
  const b = new Builder(2201);
  b.facet = 0.05;
  b.ao = () => 0.9;
  b.quad([-0.3, 0, -0.5], [0.3, 0, -0.5], [0.08, 0.06, 0.5], [-0.08, 0.06, 0.5], KIT.hull);
  b.quad([0.3, 0, -0.5], [-0.3, 0, -0.5], [-0.08, -0.06, 0.5], [0.08, -0.06, 0.5], KIT.dark);
  b.tri([0.3, 0, -0.5], [0.08, -0.06, 0.5], [0.08, 0.06, 0.5], KIT.frame);
  b.tri([-0.3, 0, -0.5], [-0.08, 0.06, 0.5], [-0.08, -0.06, 0.5], KIT.frame);
  b.box(-0.2, 0.2, -0.07, 0.07, -0.56, -0.5, KIT.glow);
  return b.build();
}

/** Beam emitter: a segmented focusing ring on four struts with a glowing lens. */
export function emitterGeometry(): THREE.BufferGeometry {
  const b = new Builder(2301);
  b.facet = 0.04;
  b.ao = () => 0.9;
  boxRing(b, 0.5, 0, 16, 0.1, 0.08, KIT.frame, 0.08);
  boxRing(b, 0.5, 0.05, 16, 0.06, 0.03, KIT.glow, 0.4);
  boxRing(b, 0.34, -0.12, 12, 0.06, 0.05, KIT.dark, 0.1);
  for (const [x, , z] of ring(0.5, 0, 4, Math.PI / 4)) b.frustum([x, 0, z], [x * 0.25, -0.5, z * 0.25], 0.025, 0.02, 4, KIT.frame);
  return b.build();
}

/** Star-lifting crown: petals around a funnel that drinks the plasma stream. */
export function crownGeometry(): THREE.BufferGeometry {
  const b = new Builder(2401);
  b.facet = 0.05;
  b.ao = (p) => 0.7 + 0.3 * Math.min(1, p[1] * 2 + 0.5);
  b.frustum([0, -0.2, 0], [0, 0.15, 0], 0.08, 0.32, 10, KIT.frame, 0, false);
  b.frustum([0, -0.19, 0], [0, 0.14, 0], 0.075, 0.3, 10, KIT.inner, 0, false);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    b.quad([c * 0.3, 0.12, s * 0.3], [c * 0.62 - s * 0.1, 0.3, s * 0.62 + c * 0.1], [c * 0.7, 0.36, s * 0.7], [c * 0.62 + s * 0.1, 0.3, s * 0.62 - c * 0.1], KIT.panel, true);
  }
  boxRing(b, 0.33, 0.14, 12, 0.05, 0.04, KIT.glow, 0.45);
  return b.build();
}

/** Thruster nozzle collar for a stellar engine (opens along +Y). */
export function nozzleGeometry(): THREE.BufferGeometry {
  const b = new Builder(2501);
  b.facet = 0.04;
  b.ao = () => 0.9;
  boxRing(b, 0.5, 0, 18, 0.14, 0.12, KIT.frame, 0.06);
  boxRing(b, 0.62, 0.02, 18, 0.06, 0.06, KIT.dark, 0.2);
  boxRing(b, 0.44, 0.08, 18, 0.04, 0.03, KIT.glow, 0.35);
  return b.build();
}

/** Paired gantries with a sheltered gallery, mast and outward-facing signal. */
export function pylonGeometry(): THREE.BufferGeometry {
  const b = new Builder(2710);
  b.facet = 0;
  b.ao = p => .69 + .31 * p[1];
  b.box(-.48,.48,-.049,.19,-.43,.43,KIT.dark);
  b.box(-.41,.41,.16,.78,-.31,.31,KIT.panel);
  b.box(-.435,.435,.46,.51,-.321,.321,KIT.window);
  b.box(-.5,.5,.76,.86,-.41,.41,KIT.frame);
  b.box(-.35,.35,.86,.93,-.32,.32,KIT.dark);
  for (const s of [-1,1]) {
    b.frustum([s*.44,.11,0], [s*.26,.9,0], .25, .14, 4, KIT.frame);
  }
  b.frustum([0,.93,0], [0,1.16,0], .117, .045, 5, KIT.frame);
  b.box(-.068,.068,1.14,1.18,-.068,.068,KIT.glow);
  return b.build();
}

/** Shadow square: a dark panel with a structural rim (local x along the orbit, y along the axis). */
export function squareGeometry(): THREE.BufferGeometry {
  const b = new Builder(2601);
  b.facet = 0.03;
  b.ao = () => 0.95;
  b.box(-0.5, 0.5, -0.5, 0.5, -0.02, 0.02, KIT.panel);
  b.box(-0.53, 0.53, 0.47, 0.53, -0.035, 0.035, KIT.frame);
  b.box(-0.53, 0.53, -0.53, -0.47, -0.035, 0.035, KIT.frame);
  b.box(-0.53, -0.47, -0.5, 0.5, -0.035, 0.035, KIT.frame);
  b.box(0.47, 0.53, -0.5, 0.5, -0.035, 0.035, KIT.frame);
  b.box(-0.02, 0.02, -0.5, 0.5, -0.03, 0.03, KIT.frame);
  return b.build();
}
