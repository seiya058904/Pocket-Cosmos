/**
 * Alderson Disc: a wide concentric-zone habitable platter megastructure around a gently bobbing
 * central star. Inner scorched arid/mirror ring, middle ocean-continent biosphere with drifting
 * clouds & gilded radial astrolabe ribs, outer glacial frost rim & retaining wall.
 */
import * as THREE from 'three';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import { Rng, mixSeed } from '../../core/rng';
import type { ViewOptions } from '../../cosmos/archetypes';
import { DEG, StructureBase, smooth } from './common';
import type { V3 } from './geodesic';
import { DISC_MEGA_FRAG, DISC_MEGA_VERT } from './glsl';
import { structureExtent, type AldersonRender } from './params';

export class AldersonView extends StructureBase {
  readonly extent: number;
  private readonly r: AldersonRender;
  private readonly traitIds: readonly string[];
  private readonly spinPhase: number;
  private readonly bobPhase: number;
  private readonly bobAxis = new THREE.Vector3();

  constructor(r: AldersonRender, traits: readonly string[], opts: ViewOptions) {
    super(r, opts, r.palette);
    this.r = r;
    this.traitIds = traits;
    this.extent = structureExtent(r);
    const rng = new Rng(mixSeed(r.seed, 0xa1d0));
    this.spinPhase = rng.range(0, Math.PI * 2);
    this.bobPhase = rng.range(0, Math.PI * 2);
    // Tilt platter nicely toward the viewer so concentric zones and bobbing star read cleanly.
    this.tilt.rotation.set(Math.abs(r.tilt) * DEG, 0, r.tilt * 0.24 * DEG);
    this.buildDisc(rng);
    this.pylons(r);
    this.buildTraits(rng);
    this.buildAnchors();
    this.setReveal(1);
  }

  private has(t: string): boolean {
    return this.traitIds.includes(t);
  }

  private buildDisc(rng: Rng): void {
    const r = this.r;
    const R0 = r.innerR;
    const R1 = r.radius;
    const halfT = r.thickness * 0.5;
    const wallH = r.wallH;
    const segA = this.hero ? 224 : 56;
    const segR = this.hero ? 36 : 9;
    const dA = (Math.PI * 2) / segA;
    const startA = rng.range(0, Math.PI * 2);

    const pos: number[] = [];
    const nor: number[] = [];
    const meta: number[] = [];
    const indices: number[] = [];

    const push = (p: V3, n: V3, birth: number, rn: number, ang: number, part: number) => {
      pos.push(p[0], p[1], p[2]);
      nor.push(n[0], n[1], n[2]);
      meta.push(birth, rn, ang, part);
    };
    const quad = (p: V3[], n: V3[], b: number[], rn: number[], ang: number[], part: number) => {
      // Increasing azimuth goes from +X towards +Z. Reverse this order
      // on both decks and walls to put the front face on the outside.
      const base = pos.length / 3;
      for (let i = 0; i < 4; ++i) push(p[i], n[i], b[i], rn[i], ang[i], part);
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };
    const tierOffset = (rn: number): number => {
      if (r.tiers <= 1) return 0;
      const step = Math.min(r.tiers - 1, Math.floor(rn * r.tiers));
      return step * 0.022;
    };
    const birthOf = (ang: number, rn: number): number => {
      const da = Math.abs((((ang - startA) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2));
      const d = Math.min(da, Math.PI * 2 - da) / Math.PI;
      return 0.28 + d * 0.26 + rn * 0.14;
    };
    const pt = (rad: number, y: number, a: number): V3 => [Math.cos(a) * rad, y, Math.sin(a) * rad];
    const radialN = (a: number, sgn: number): V3 => [Math.cos(a) * sgn, 0, Math.sin(a) * sgn];

    // Independent radial fronts share vertices across the two angular edges.
    for (const sign of [1, -1]) {
      const base = pos.length / 3;
      const normal: V3 = [0, sign, 0];
      for (let i = 0; i <= segA; i++) {
        const a = i * dA;
        for (let j = 0; j <= segR; j++) {
          const t = j / segR;
          const rad = R0 + (R1 - R0) * t;
          push(pt(rad, sign * (halfT + tierOffset(t)), a), normal, birthOf(a, t), t, a, 0);
          if (i === segA || j === segR) continue;
          const k = base + i * (segR + 1) + j;
          const l = k + segR + 1;
          if (sign > 0) indices.push(k, l, l + 1, k, l + 1, k + 1);
          else indices.push(k, l + 1, l, k, k + 1, l + 1);
        }
      }
    }
    for (let i = 0; i < segA; i++) {
      const a0 = i * dA;
      const a1 = (i + 1) * dA;
      const am = 0.5 * (a0 + a1);
      // Inner gilded retaining wall + rim lip.
      const bIn = birthOf(am, 0);
      const yIn = halfT + wallH;
      quad(
        [pt(R0, -yIn, a0), pt(R0, yIn, a0), pt(R0, yIn, a1), pt(R0, -yIn, a1)],
        [radialN(a0, -1), radialN(a0, -1), radialN(a1, -1), radialN(a1, -1)],
        [bIn, bIn, bIn, bIn],
        [0, 0, 0, 0],
        [a0, a0, a1, a1],
        1,
      );
      // Inner top & bottom bevel lips.
      const lipW = 0.038;
      quad(
        [pt(R0, yIn, a0), pt(R0 + lipW, halfT, a0), pt(R0 + lipW, halfT, a1), pt(R0, yIn, a1)],
        [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]],
        [bIn, bIn, bIn, bIn],
        [0, 0.02, 0.02, 0],
        [a0, a0, a1, a1],
        2,
      );
      quad(
        [pt(R0, -yIn, a0), pt(R0, -yIn, a1), pt(R0 + lipW, -halfT, a1), pt(R0 + lipW, -halfT, a0)],
        [[0, -1, 0], [0, -1, 0], [0, -1, 0], [0, -1, 0]],
        [bIn, bIn, bIn, bIn],
        [0, 0, 0.02, 0.02],
        [a0, a1, a1, a0],
        2,
      );

      // Outer gilded retaining wall + beveled rim hull.
      const bOut = birthOf(am, 1);
      const yOut = halfT + tierOffset(0.99) + wallH;
      quad(
        [pt(R1, -yOut, a0), pt(R1, -yOut, a1), pt(R1, yOut, a1), pt(R1, yOut, a0)],
        [radialN(a0, 1), radialN(a1, 1), radialN(a1, 1), radialN(a0, 1)],
        [bOut, bOut, bOut, bOut],
        [1, 1, 1, 1],
        [a0, a1, a1, a0],
        1,
      );
      quad(
        [pt(R1 - lipW, halfT + tierOffset(0.99), a0), pt(R1, yOut, a0), pt(R1, yOut, a1), pt(R1 - lipW, halfT + tierOffset(0.99), a1)],
        [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]],
        [bOut, bOut, bOut, bOut],
        [0.98, 1, 1, 0.98],
        [a0, a0, a1, a1],
        2,
      );
      quad(
        [pt(R1 - lipW, -halfT - tierOffset(0.99), a0), pt(R1 - lipW, -halfT - tierOffset(0.99), a1), pt(R1, -yOut, a1), pt(R1, -yOut, a0)],
        [[0, -1, 0], [0, -1, 0], [0, -1, 0], [0, -1, 0]],
        [bOut, bOut, bOut, bOut],
        [0.98, 0.98, 1, 1],
        [a0, a1, a1, a0],
        2,
      );
    }

    const c = (hex: string) => new THREE.Color(hex);
    const mat = new THREE.ShaderMaterial({
      name: 'AldersonDisc',
      defines: { HABITAT: this.hero ? 1 : 0, DISC: 1 },
      uniforms: {
        ...this.u,
        uWeatherNoise: { value: acquireNoise3D() },
        uC0: { value: c(r.colors[0]) },
        uC1: { value: c(r.colors[1]) },
        uC2: { value: c(r.colors[2]) },
        uC3: { value: c(r.colors[3]) },
        uC4: { value: c(r.colors[4]) },
        uC5: { value: c(r.colors[5]) },
        uNoiseOff: { value: new THREE.Vector3(...r.noiseOff) },
        uInnerR: { value: R0 },
        uOuterR: { value: R1 },
        uRibs: { value: r.ribs },
        uTiers: { value: r.tiers },
        uPrism: { value: r.variant === 'prism_disc' ? 1 : 0 },
        uSea: { value: (r.seaLevel - 0.5) * 0.85 },
        uCloud: { value: r.cloudCover * 0.34 },
        uLife: { value: r.life },
        uCities: { value: r.cities },
        uWater: { value: 1 },
        uGreen: { value: 1 },
        uClouds: { value: 1 },
        uLights: { value: 1 },
      },
      vertexShader: DISC_MEGA_VERT,
      fragmentShader: DISC_MEGA_FRAG,
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(indices);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 4));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    this.spin.add(mesh);
    this.own(g, mat, { dispose: releaseNoise3D });

    this.revealHooks.push((t) => {
      mat.uniforms.uWater.value = smooth(0.58, 0.74, t);
      mat.uniforms.uGreen.value = smooth(0.66, 0.84, t);
      mat.uniforms.uClouds.value = smooth(0.74, 0.92, t);
      mat.uniforms.uLights.value = smooth(0.86, 1.0, t);
    });

    if (r.drones > 0) {
      const pts: { U: V3; V: V3; a0: number; speed: number }[] = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const rad = R0 + (R1 - R0) * (0.25 + 0.55 * (k % 2));
        pts.push({ U: [Math.cos(a) * rad, halfT + 0.08, Math.sin(a) * rad], V: [0, 0, 0], a0: 0, speed: 0 });
      }
      this.buildDrones(this.spin, pts, r.drones, r.seed);
    }
  }

  private buildTraits(rng: Rng): void {
    const r = this.r;
    if (r.beam) this.buildBeams(this.tilt, r.beam, 0.78, r.starScale);
    if (r.engine) this.buildEngine(this.tilt, { ...r.engine, mirrorAngle: r.engine.mirrorAngle * 0.62 }, 0.82, 0, 0, r.starScale);
    if (r.docks.length) {
      const R = r.radius + 0.02;
      this.buildDocks(
        this.spin,
        r.docks.map((d) => {
          const dir: V3 = [Math.cos(d.lon), 0, Math.sin(d.lon)];
          const pos: V3 = [dir[0] * (R + d.size * 0.62), d.lat * 0.12, dir[2] * (R + d.size * 0.62)];
          return { dir, pos, size: d.size, tether: [[dir[0] * R, pos[1], dir[2] * R], [dir[0] * (R + d.size * 0.2), pos[1], dir[2] * (R + d.size * 0.2)]] as [V3, V3] };
        }),
        rng,
        r.seed,
      );
    }
  }

  private buildAnchors(): void {
    const r = this.r;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const midR = (r.innerR + r.radius) * 0.52;
    this.addAnchor('scale', this.tilt, V(0.55, 0.05, 0.84).normalize().multiplyScalar(r.radius));
    this.addAnchor('energy', this.star.root, V(0.28, 0.18, 0.94).normalize().multiplyScalar(r.starScale));
    this.addAnchor('ecology', this.tilt, V(-0.35, 0.06, 0.92).normalize().multiplyScalar(midR));
    this.addAnchor('civilization', this.tilt, V(0.65, 0.06, -0.75).normalize().multiplyScalar(midR));
    if (this.has('biosphere')) this.addAnchor('trait', this.tilt, V(0.45, 0.06, 0.88).normalize().multiplyScalar(midR), 'biosphere');
    if (this.has('cities')) this.addAnchor('trait', this.tilt, V(-0.65, 0.06, -0.75).normalize().multiplyScalar(midR * 1.1), 'cities');
    if (r.docks.length) {
      const d = r.docks[0];
      const R = r.radius + 0.02;
      this.addAnchor('trait', this.spin, V(Math.cos(d.lon) * (R + d.size * 0.62), d.lat * 0.12, Math.sin(d.lon) * (R + d.size * 0.62)), 'docks');
    }
    if (r.beam) this.addAnchor('trait', this.tilt, V(0, 1.3 * (r.beam.side ?? 1), 0), 'beam');
    if (r.engine) this.addAnchor('trait', this.tilt, V(0, r.engine.dir[1] * 1.3, 0), 'engine');
    if (r.drones > 0) this.addAnchor('trait', this.tilt, V(-0.8, 0.08, 0.5).normalize().multiplyScalar(midR), 'construction');
  }

  protected animate(time: number): void {
    this.spin.rotation.y = this.spinPhase + time * this.r.spin;
    // Gently bob the central star along the disc's tilted axis to create shifting radial illumination.
    const bob = Math.sin(this.bobPhase + time * this.r.bobSpeed) * this.r.bobAmp * smooth(0.35, 0.7, this.reveal);
    this.bobAxis.set(0, 1, 0).applyEuler(this.tilt.rotation);
    this.star.root.position.copy(this.bobAxis).multiplyScalar(bob);
    super.animate(time);
  }

  protected emissionFactor(): number {
    return 0.95;
  }
}
