/**
 * Ringworld: a ribbon around a composed central star. The inner face is a living world (oceans,
 * continents, drifting clouds) cut into day and night by an inner ring of shadow squares; tall rim
 * walls hold the air in and the outer hull is brass plating. It assembles segment by segment, then
 * its floor floods and greens.
 */
import * as THREE from 'three';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import { Rng, mixSeed } from '../../core/rng';
import type { ViewOptions } from '../../cosmos/archetypes';
import { DEG, StructureBase, easeOutBack, newLineSet, pushLine, pushLoop, smooth } from './common';
import type { V3 } from './geodesic';
import { KIT_FRAG, KIT_VERT, RING_HULL_FRAG, RING_SURF_FRAG, RING_VERT } from './glsl';
import { structureExtent, type RingworldRender } from './params';
import { squareGeometry } from './parts';

/** Reveal schedule: star 0–0.36, segments 0.3–0.68, water, life, clouds, lights. */
const T_SEG: [number, number] = [0.3, 0.68];
const SEG_DUR = 0.07;
const HULL_T = 0.032;
const LIP = 0.016;

export class RingworldView extends StructureBase {
  readonly extent: number;
  private readonly r: RingworldRender;
  private readonly traitIds: readonly string[];
  private readonly squares = new THREE.Group();
  private readonly sq = new THREE.Vector4(1, 0, 0, 0);
  private readonly spinPhase: number;
  private readonly sqPhase: number;
  private sqLocal = 0;

  constructor(r: RingworldRender, traits: readonly string[], opts: ViewOptions) {
    super(r, opts, r.palette);
    this.r = r;
    this.traitIds = traits;
    this.extent = structureExtent(r);
    const rng = new Rng(mixSeed(r.seed, 0x91e0));
    this.spinPhase = rng.range(0, Math.PI * 2);
    this.sqPhase = rng.range(0, Math.PI * 2);
    // Tilt the axis towards the viewer so the far side's living face shows.
    this.tilt.rotation.set(Math.abs(r.tilt) * DEG, 0, r.tilt * 0.3 * DEG);
    this.tilt.add(this.squares);
    this.buildRing(rng);
    if (r.shadow) this.buildSquares();
    this.buildTraits(rng);
    this.buildAnchors();
    this.setReveal(1);
  }

  private has(t: string): boolean {
    return this.traitIds.includes(t);
  }

  private buildRing(rng: Rng): void {
    const r = this.r;
    const R = r.radius;
    const W = r.width / 2;
    const H = r.wallH;
    const S = r.segments;
    const sub = this.hero ? 14 : 5;
    const dA = (Math.PI * 2) / S;
    const start = rng.range(0, Math.PI * 2);
    // Two assembly fronts leave the start point and meet on the far side; under construction
    // the last segments are still missing.
    const dist = Array.from({ length: S }, (_, k) => {
      const d = Math.abs((((k + 0.5) * dA - start) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      return Math.min(d, Math.PI * 2 - d);
    });
    const order = Array.from({ length: S }, (_, k) => k).sort((a, b) => dist[a] - dist[b]);
    const built = new Set(order.slice(0, r.built));
    const span = T_SEG[1] - T_SEG[0] - SEG_DUR;

    const surf = { pos: [] as number[], nor: [] as number[], seg: [] as number[], ang: [] as number[] };
    const indices: number[] = [];
    const across = this.hero ? 22 : 1;
    const hull = { pos: [] as number[], nor: [] as number[], seg: [] as number[], ang: [] as number[] };
    // Profile edges (radius, y) → (radius, y) with normal kind: 'in' = towards the axis, 'out', '+y', '-y'.
    type N = 'in' | 'out' | '+y' | '-y';
    const profile: [number, number, number, number, N, number][] = [
      [R, W, R - H, W, '-y', 1],
      [R - H, W, R - H, W + LIP, 'in', 2],
      [R - H, W + LIP, R + HULL_T, W + LIP, '+y', 3],
      [R + HULL_T, W + LIP, R + HULL_T, -W - LIP, 'out', 0],
      [R + HULL_T, -W - LIP, R - H, -W - LIP, '-y', 3],
      [R - H, -W - LIP, R - H, -W, 'in', 2],
      [R - H, -W, R, -W, '+y', 1],
    ];
    const nrm = (kind: N, a: number): V3 =>
      kind === 'in' ? [-Math.cos(a), 0, -Math.sin(a)] : kind === 'out' ? [Math.cos(a), 0, Math.sin(a)] : kind === '+y' ? [0, 1, 0] : [0, -1, 0];
    const at = (rad: number, y: number, a: number): V3 => [Math.cos(a) * rad, y, Math.sin(a) * rad];
    const push = (buf: typeof surf, p: V3, n: V3, birth: number, centre: number, part: number, v: number, a: number) => {
      buf.pos.push(p[0], p[1], p[2]);
      buf.nor.push(n[0], n[1], n[2]);
      buf.seg.push(birth, centre, part, v);
      buf.ang.push(a);
    };
    const quad = (buf: typeof surf, p: V3[], n: V3[], meta: [number, number, number], v: number[], a: number[], reverse = false) => {
      for (const i of reverse ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) push(buf, p[i], n[i], meta[0], meta[1], meta[2], v[i], a[i]);
    };

    const blueprint = newLineSet();
    for (let k = 0; k < S; k++) {
      const a0 = k * dA;
      const centre = a0 + dA / 2;
      if (!built.has(k)) {
        // Blueprint of the missing segment: rails and ribs.
        for (const [rad, y] of [[R, W], [R, -W], [R + HULL_T, W + LIP], [R + HULL_T, -W - LIP], [R - H, W], [R - H, -W]] as [number, number][]) {
          pushLine(blueprint, at(rad, y, a0), at(rad, y, a0 + dA), 0.7, 0.05, 1, k / S);
        }
        pushLine(blueprint, at(R, W, a0), at(R, -W, a0), 0.7, 0.05, 1, 0.3);
        pushLine(blueprint, at(R + HULL_T, W, a0), at(R + HULL_T, -W, a0), 0.7, 0.05, 1, 0.6);
        continue;
      }
      const birth = T_SEG[0] + (dist[k] / Math.PI) * span;
      // Share relief vertices within a section. Assembly hinges keep their
      // own copies, allowing adjacent sections to rotate independently.
      const base = surf.ang.length;
      for (let i = 0; i <= sub; i++) {
        const a = a0 + (i / sub) * dA;
        const normal = nrm('in', a);
        for (let j = 0; j <= across; j++) {
          const v = 2 * j / across - 1;
          push(surf, at(R, v * W, a), normal, birth, centre, 0, v, a);
          if (i < sub && j < across) {
            const aIndex = base + i * (across + 1) + j;
            const bIndex = aIndex + across + 1;
            indices.push(aIndex, bIndex, bIndex + 1, aIndex, bIndex + 1, aIndex + 1);
          }
        }
      }
      for (let i = 0; i < sub; i++) {
        const a = a0 + (i / sub) * dA;
        const b = a0 + ((i + 1) / sub) * dA;
        // The profile walks clockwise. Reverse its faces so the visible
        // surface uses the outward normal and the hull material.
        for (const [r0, y0, r1, y1, kind, part] of profile) {
          const v0 = part === 3 ? 0 : part === 1 ? (R - r0) / H : y0 / W;
          const v1 = part === 3 ? 1 : part === 1 ? (R - r1) / H : y1 / W;
          quad(hull, [at(r0, y0, a), at(r1, y1, a), at(r1, y1, b), at(r0, y0, b)], [nrm(kind, a), nrm(kind, a), nrm(kind, b), nrm(kind, b)], [birth, centre, part], [v0, v1, v1, v0], [a, a, b, b], true);
        }
      }
      // End caps (seen while flying in and at the construction gap).
      for (const [ang, sgn] of [[a0, -1], [a0 + dA, 1]] as [number, number][]) {
        const t: V3 = [-Math.sin(ang) * sgn, 0, Math.cos(ang) * sgn];
        const cap = (r0: number, r1: number, y0: number, y1: number) =>
          quad(hull, [at(r0, y0, ang), at(r1, y0, ang), at(r1, y1, ang), at(r0, y1, ang)], [t, t, t, t], [birth, centre, 3], [y0 / W, y0 / W, y1 / W, y1 / W], [ang, ang, ang, ang], sgn < 0);
        cap(R, R + HULL_T, -W - LIP, W + LIP);
        cap(R - H, R, W, W + LIP);
        cap(R - H, R, -W - LIP, -W);
      }
    }

    this.pylons(r, built);
    const sqU = { value: this.sq };
    const common = { ...this.u, uSegDur: { value: SEG_DUR }, uRingR: { value: R }, uSegs: { value: S }, uSq: sqU, uLights: { value: 1 } };
    const c = (hex: string) => new THREE.Color(hex);
    const surfMat = new THREE.ShaderMaterial({
      name: 'RingSurface',
      defines: { HABITAT: this.hero ? 1 : 0 },
      uniforms: {
        ...common,
        uWeatherNoise: { value: acquireNoise3D() },
        uC0: { value: c(r.colors[0]) },
        uC1: { value: c(r.colors[1]) },
        uC2: { value: c(r.colors[2]) },
        uC3: { value: c(r.colors[3]) },
        uC4: { value: c(r.colors[4]) },
        uC5: { value: c(r.colors[5]) },
        uNoiseOff: { value: new THREE.Vector3(...r.noiseOff) },
        uRingW: { value: r.width },
        uSea: { value: (r.seaLevel - 0.5) * 0.9 },
        uTerrainPattern: { value: r.surfacePattern ? { canals: 1, ridges: 2, islands: 3, rifts: 4 }[r.surfacePattern] : 0 },
        uCloud: { value: r.cloudCover * 0.32 },
        uLife: { value: r.life },
        uCities: { value: r.cities },
        uWater: { value: 1 },
        uGreen: { value: 1 },
        uClouds: { value: 1 },
      },
      vertexShader: RING_VERT,
      fragmentShader: RING_SURF_FRAG,
    });
    this.own({ dispose: releaseNoise3D });
    const hullMat = new THREE.ShaderMaterial({ name: 'RingHull', defines: { HABITAT: 0 }, uniforms: { ...common }, vertexShader: RING_VERT, fragmentShader: RING_HULL_FRAG });
    for (const [buf, mat] of [[surf, surfMat], [hull, hullMat]] as const) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
      if (buf === surf) g.setIndex(indices);
      g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nor, 3));
      g.setAttribute('aSeg', new THREE.Float32BufferAttribute(buf.seg, 4));
      g.setAttribute('aAng', new THREE.Float32BufferAttribute(buf.ang, 1));
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      this.spin.add(mesh);
      this.own(g, mat);
    }
    this.revealHooks.push((t) => {
      const su = surfMat.uniforms;
      su.uWater.value = smooth(0.6, 0.74, t);
      su.uGreen.value = smooth(0.68, 0.86, t);
      su.uClouds.value = smooth(0.76, 0.92, t);
      su.uLights.value = hullMat.uniforms.uLights.value = smooth(0.9, 1.0, t);
    });

    if (r.built < S) {
      this.lines(blueprint, { dash: true, width: 0.004, minPx: 1.2, color: new THREE.Color(0.35, 0.75, 1.0), intensity: 0.7 });
      // Drones work at both ends of the gap.
      const missing = order.slice(r.built);
      const ends: { U: V3; V: V3; a0: number; speed: number }[] = [];
      for (const k of missing) {
        for (const nb of [(k + 1) % S, (k + S - 1) % S]) {
          if (!built.has(nb)) continue;
          const edgeA = nb === (k + 1) % S ? (k + 1) * dA : k * dA;
          for (const y of [-W * 0.5, W * 0.5]) ends.push({ U: at(R - 0.02, y, edgeA), V: [0, 0, 0], a0: 0, speed: 0 });
        }
        const mid = (k + 0.5) * dA;
        ends.push({ U: at(R, 0, mid), V: [0, 0, 0], a0: 0, speed: 0 });
      }
      this.buildDrones(this.spin, ends, r.drones, r.seed);
    }
  }

  private buildSquares(): void {
    const r = this.r;
    const s = r.shadow!;
    const geo = this.keep(squareGeometry());
    const mat = new THREE.ShaderMaterial({ name: 'RingSquares', uniforms: { ...this.u, uGlowAmt: { value: 1 }, uFade: { value: 1 } }, vertexShader: KIT_VERT, fragmentShader: KIT_FRAG });
    this.own(mat);
    const mesh = new THREE.InstancedMesh(geo, mat, s.count);
    mesh.frustumCulled = false;
    this.own(mesh);
    const m = new THREE.Matrix4();
    const width = 2 * s.radius * Math.tan(s.halfAngle);
    for (let k = 0; k < s.count; k++) {
      const a = (k / s.count) * Math.PI * 2;
      const radial = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const tang = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      m.makeBasis(tang.multiplyScalar(-width), new THREE.Vector3(0, s.height, 0), radial.clone().multiplyScalar(0.05));
      m.setPosition(radial.multiplyScalar(s.radius));
      mesh.setMatrixAt(k, m);
    }
    this.squares.add(mesh);
    // The tethers that hold them in formation.
    const wire = newLineSet();
    const pts: number[][] = [];
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      pts.push([Math.cos(a) * s.radius, 0, Math.sin(a) * s.radius]);
    }
    pushLoop(wire, pts, 0, 0, 0.001, 1);
    this.lines(wire, { width: 0.003, minPx: 1, color: this.u.uGlow, intensity: 0.35 }, this.squares);
    this.revealHooks.push((t) => {
      const k = easeOutBack(smooth(0.6, 0.78, t));
      this.squares.scale.setScalar(Math.max(0.001, k));
      this.squares.visible = k > 0.001;
      this.sq.w = smooth(0.7, 0.8, t);
    });
    this.sq.x = s.count;
    this.sq.y = s.halfAngle;
  }

  private buildTraits(rng: Rng): void {
    const r = this.r;
    if (r.beam) this.buildBeams(this.tilt, r.beam, 0.78, r.starScale);
    if (r.engine) this.buildEngine(this.tilt, { ...r.engine, mirrorAngle: r.engine.mirrorAngle * 0.62 }, 0.82, 0, 0, r.starScale);
    if (r.docks.length) {
      const R = r.radius + HULL_T;
      this.buildDocks(
        this.spin,
        r.docks.map((d) => {
          const dir: V3 = [Math.cos(d.lon), 0, Math.sin(d.lon)];
          const pos: V3 = [dir[0] * (R + d.size * 0.62), d.lat * r.width, dir[2] * (R + d.size * 0.62)];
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
    const R = r.radius;
    this.addAnchor('scale', this.tilt, V(0.55, 0, 0.84).normalize().multiplyScalar(R + HULL_T));
    this.addAnchor('energy', this.frame, V(0.28, 0.18, 0.94).normalize().multiplyScalar(r.starScale));
    this.addAnchor('ecology', this.tilt, V(-0.25, 0, -0.97).normalize().multiplyScalar(R - 0.01));
    this.addAnchor('civilization', this.tilt, V(0.3, r.width / 2 + LIP / 2, -0.95).normalize().multiplyScalar(R - r.wallH));
    if (r.shadow) {
      const a = 0;
      this.addAnchor('trait', this.squares, V(Math.cos(a) * r.shadow.radius, 0, Math.sin(a) * r.shadow.radius), 'shadowsq');
    }
    if (this.has('biosphere')) this.addAnchor('trait', this.tilt, V(0.35, 0, -0.94).normalize().multiplyScalar(R - 0.01), 'biosphere');
    if (this.has('cities')) this.addAnchor('trait', this.tilt, V(-0.6, 0, -0.8).normalize().multiplyScalar(R - 0.01), 'cities');
    if (r.docks.length) {
      const d = r.docks[0];
      this.addAnchor('trait', this.spin, V(Math.cos(d.lon) * (R + HULL_T + d.size * 0.62), d.lat * r.width, Math.sin(d.lon) * (R + HULL_T + d.size * 0.62)), 'docks');
    }
    if (r.beam) this.addAnchor('trait', this.tilt, V(0, 1.3 * (r.beam.side ?? 1), 0), 'beam');
    if (r.engine) this.addAnchor('trait', this.tilt, V(0, r.engine.dir[1] * 1.3, 0), 'engine');
    if (r.built < r.segments) this.addAnchor('trait', this.tilt, V(-0.9, 0, 0.3).normalize().multiplyScalar(R), 'construction');
  }

  protected animate(time: number): void {
    const ringRot = this.spinPhase + time * this.r.spin;
    this.spin.rotation.y = ringRot;
    if (this.r.shadow) {
      const sqRot = this.sqPhase + time * (this.r.spin + this.r.shadow.speed);
      this.squares.rotation.y = sqRot;
      this.sqLocal = ringRot - sqRot;
      this.sq.z = ((this.sqLocal % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    }
    super.animate(time);
  }

  protected emissionFactor(): number {
    return 0.95;
  }
}
