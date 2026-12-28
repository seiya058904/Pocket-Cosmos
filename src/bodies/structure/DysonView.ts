/**
 * Dyson structures around a composed central star: a swarm of collector rings, a geodesic
 * lattice of struts, nodes and panels, or a near-complete shell with windows that leak light.
 * Traits add a stellar engine, power beams, docks, solar sails, construction and star lifting.
 */
import * as THREE from 'three';
import { Rng, mixSeed } from '../../core/rng';
import type { ViewOptions } from '../../cosmos/archetypes';
import { DEG, StructureBase, easeOutBack, newLineSet, pushLine, pushLoop, smooth } from './common';
import type { V3 } from './geodesic';
import { COLLECTOR_FRAG, COLLECTOR_VERT, PANEL_FRAG, PANEL_VERT, SAIL_FRAG, SAIL_VERT, SHAFT_FRAG, SHAFT_VERT } from './glsl';
import { dysonLayout, type DysonLayout } from './layout';
import { structureExtent, type DysonRender, type SwarmRing } from './params';
import { crownGeometry } from './parts';

/** Reveal schedule (t in 0..1): star 0–0.36, frame, panels, then the traits. */
const T_FRAME: [number, number] = [0.2, 0.6];
const T_PANEL: [number, number] = [0.34, 0.84];
const PANEL_DUR = 0.075;
const T_SWARM = 0.24;
const SWARM_SPREAD = 0.3;
const SWARM_TRACE = 0.24;

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angleTo = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
const norm3 = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale3 = (a: ArrayLike<number>, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Ring basis: U along the node line, V completing the orbital plane. */
function ringBasis(ring: SwarmRing): { U: V3; V: V3; N: V3 } {
  const U: V3 = [Math.cos(ring.node), 0, Math.sin(ring.node)];
  const up = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(...U), ring.incl);
  const N: V3 = [up.x, up.y, up.z];
  const V = cross3(N, U);
  return { U, V, N };
}

export class DysonView extends StructureBase {
  readonly extent: number;
  private readonly r: DysonRender;
  private readonly traitIds: readonly string[];
  private layout: DysonLayout | null = null;
  private readonly rng: Rng;
  private readonly spinPhase: number;

  constructor(r: DysonRender, traits: readonly string[], opts: ViewOptions) {
    super(r, opts, r.palette);
    this.r = r;
    this.traitIds = traits;
    this.extent = structureExtent(r);
    this.rng = new Rng(mixSeed(r.seed, 0xd9e1));
    this.spinPhase = this.rng.range(0, Math.PI * 2);
    this.tilt.rotation.set(r.tilt * DEG, 0, r.tilt * 0.35 * DEG);
    if (r.variant === 'swarm') this.buildSwarm();
    else this.buildGeodesic();
    this.buildTraits();
    this.buildAnchors();
    this.setReveal(1);
  }

  private has(t: string): boolean {
    return this.traitIds.includes(t);
  }

  // --- geodesic lattice / shell -----------------------------------------------------------------------

  private buildGeodesic(): void {
    const r = this.r;
    const L = dysonLayout(r, this.has('construction'));
    this.layout = L;
    const geo = L.geo;
    const R = r.radius;
    const lattice = r.variant === 'lattice';
    const gap = lattice ? 0.72 : 0.93;
    const thick = lattice ? 0.017 : 0.021;
    const rng = new Rng(mixSeed(r.seed, 0x7a11));
    const front = (v: ArrayLike<number>) => angleTo(v, r.growFrom) / Math.PI;

    // Panels: one merged mesh; each vertex knows its cell so it can fly in on its own.
    const pos: number[] = [];
    const nor: number[] = [];
    const cell: number[] = [];
    const pan: number[] = [];
    const borders: number[] = [];
    const span = T_PANEL[1] - T_PANEL[0] - PANEL_DUR;
    const Ro = R + thick * 0.5;
    const Rg = Ro - thick * 0.32;
    const Ri = R - thick * 0.5;
    for (let ci = 0; ci < geo.cells.length; ci++) {
      if (!L.built[ci]) continue;
      const c = geo.cells[ci];
      const birth = T_PANEL[0] + (L.rank[ci] / Math.max(1, L.builtCount - 1)) * span + rng.range(-0.006, 0.006);
      const rnd = rng.next();
      const corners = geo.corners[ci].map((n) => geo.nodes[n]);
      const t1 = norm3(cross3(c, Math.abs(c[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0]));
      const t2 = cross3(c, t1);
      const rc = corners.reduce((s, k) => s + Math.hypot(k[0] - c[0], k[1] - c[1], k[2] - c[2]), 0) / corners.length;
      const qo = corners.map((k) => norm3(lerp3(c, k, gap)));
      const qi = corners.map((k) => norm3(lerp3(c, k, gap * 0.76)));
      const emit = (a: V3, b: V3, d: V3, part: number, expect: V3, edge: V3 = [0, 0, 0]) => {
        let n = cross3(sub3(b, a), sub3(d, a));
        if (dot(n, expect) < 0) {
          edge = [edge[0], edge[2], edge[1]];
          const t = b;
          b = d;
          d = t;
          n = scale3(n, -1);
        }
        const nl = norm3(n);
        borders.push(...edge);
        for (const p of [a, b, d]) {
          pos.push(p[0], p[1], p[2]);
          nor.push(nl[0], nl[1], nl[2]);
          cell.push(c[0], c[1], c[2], birth);
          const o = sub3(p, scale3(c, R));
          pan.push(part, rnd, dot(o, t1) / rc, dot(o, t2) / rc);
        }
      };
      const out = c;
      const inn = scale3(c, -1);
      const m = corners.length;
      // Raised receiver rings on the apertures, carried by the same rigid
      // transform and birth time as the underlying pentagon or hexagon.
      if (this.hero && rnd > .68) {
        const point = (i: number, z: number, radius: number): V3 => {
          const a = i * Math.PI / 6;
          const x = rc * radius * Math.cos(a);
          const y = rc * radius * Math.sin(a);
          return [c[0]*z + t1[0]*x + t2[0]*y, c[1]*z + t1[1]*x + t2[1]*y, c[2]*z + t1[2]*x + t2[2]*y];
        };
        for (const side of [1, -1]) {
          const forward = side === 1 ? out : inn;
          const z0 = side === 1 ? Rg : Ri;
          // Each row [depth, aperture radius]. The flared lip overhangs
          // the body, so use the full axial + radial normal at each bevel.
          const profile = [[-.045,.294],[.073,.266],[.107,.193],[.107,.13],[.037,.102]];
          for (let i = 0; i < 12; ++i) {
            for (let j = 1; j < profile.length; ++j) {
              const [z1, r1] = profile[j-1];
              const [z2, r2] = profile[j];
              const a = point(i, z0 + side * z1 * rc, r1);
              const b = point(i + 1, z0 + side * z1 * rc, r1);
              const d = point(i, z0 + side * z2 * rc, r2);
              const e = point(i + 1, z0 + side * z2 * rc, r2);
              const axis = scale3(forward, rc * (r1 - r2));
              const expect = sub3(axis, scale3(sub3(c, point(i, 1, 1)), z2 - z1));
              const part = j === 2 ? 5 : 4;
              emit(a, b, e, part, expect);
              emit(a, e, d, part, expect);
            }
          }
        }
      }
      for (let k = 0; k < m; k++) {
        const j = (k + 1) % m;
        const mid = norm3(lerp3(qo[k], qo[j], 0.5));
        const side = norm3(sub3(mid, c));
        const midI = norm3(lerp3(qi[k], qi[j], 0.5));
        const inward = norm3(sub3(c, midI));
        // Rim, glass, inner face.
        // Edge coordinates follow the actual pentagons and distorted hexagons.
        emit(scale3(qo[k], Ro), scale3(qo[j], Ro), scale3(qi[j], Ro), 0, out, [1, 1, 0]);
        emit(scale3(qo[k], Ro), scale3(qi[j], Ro), scale3(qi[k], Ro), 0, out, [1, 0, 0]);
        emit(scale3(c, Rg), scale3(qi[k], Rg), scale3(qi[j], Rg), 1, out, [0, 1, 1]);
        emit(scale3(c, Ri), scale3(qo[j], Ri), scale3(qo[k], Ri), 2, inn);
        if (this.hero) {
          emit(scale3(qi[k], Ro), scale3(qi[j], Ro), scale3(qi[j], Rg), 3, inward);
          emit(scale3(qi[k], Ro), scale3(qi[j], Rg), scale3(qi[k], Rg), 3, inward);
          emit(scale3(qo[k], Ri), scale3(qo[j], Ri), scale3(qo[j], Ro), 3, side);
          emit(scale3(qo[k], Ri), scale3(qo[j], Ro), scale3(qo[k], Ro), 3, side);
        }
      }
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 4));
      g.setAttribute('aBorder', new THREE.Float32BufferAttribute(borders, 1));
      g.setAttribute('aPanel', new THREE.Float32BufferAttribute(pan, 4));
      const mat = new THREE.ShaderMaterial({
        name: 'DysonPanel',
        uniforms: { ...this.u, uRadius: { value: R }, uDur: { value: PANEL_DUR }, uLights: { value: 0 } },
        vertexShader: PANEL_VERT,
        fragmentShader: PANEL_FRAG,
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      this.spin.add(mesh);
      this.own(g, mat);
      this.revealHooks.push((t) => (mat.uniforms.uLights.value = smooth(0.86, 1, t)));
    }

    // Struts draw themselves node to node as the construction front sweeps the sphere.
    const built = newLineSet();
    const plan = newLineSet();
    const fs = T_FRAME[1] - T_FRAME[0];
    const sr = R + (lattice ? 0.003 : 0.001);
    geo.struts.forEach(([a, b], s) => {
      let A = geo.nodes[a];
      let B = geo.nodes[b];
      let fa = front(A);
      let fb = front(B);
      if (fa > fb) {
        [A, B] = [B, A];
        [fa, fb] = [fb, fa];
      }
      const birth = T_FRAME[0] + fa * fs;
      const dur = Math.max(0.022, (fb - fa) * fs * 1.6);
      if (L.strutBuilt[s]) pushLine(built, scale3(A, sr), scale3(B, sr), birth, dur, 1, rng.next());
      else pushLine(plan, scale3(A, sr), scale3(B, sr), 0.62 + fa * 0.16, 0.05, 1, rng.next());
    });
    this.lines(built, { lit: true, width: lattice ? 0.012 : 0.0072, minPx: 1.1, color: this.u.uFrame });
    this.lines(plan, { dash: true, width: 0.004, minPx: 1.2, color: new THREE.Color(0.35, 0.75, 1.0), intensity: 0.55 });

    // Node lights.
    const npos: number[] = [];
    const ninfo: number[] = [];
    const nodeLit = new Uint8Array(geo.nodes.length);
    geo.struts.forEach(([a, b], s) => {
      if (L.strutBuilt[s]) nodeLit[a] = nodeLit[b] = 1;
    });
    geo.nodes.forEach((n, i) => {
      if (!nodeLit[i]) return;
      const p = scale3(n, Ro + 0.002);
      npos.push(p[0], p[1], p[2]);
      ninfo.push(T_FRAME[0] + front(n) * fs, lattice ? 0.016 : 0.009, rng.next(), lattice ? 2.4 : 0.8);
    });
    this.sprites(npos, ninfo, this.u.uGlow, 2.0, 0.05);

    // Light leaking out of the windows (where an open cell meets a panel).
    const spos: number[] = [];
    const snor: number[] = [];
    const sT: number[] = [];
    geo.strutCells.forEach(([u, v], s) => {
      if (L.built[u] === L.built[v]) return;
      const openC = geo.cells[L.built[u] ? v : u];
      const [a, b] = geo.struts[s];
      const A = scale3(geo.nodes[a], R);
      const B = scale3(geo.nodes[b], R);
      let n = norm3(cross3(sub3(B, A), lerp3(A, B, 0.5)));
      if (dot(n, sub3(lerp3(A, B, 0.5), scale3(openC, R))) < 0) n = scale3(n, -1);
      const quad: [V3, number][] = [[A, 0], [B, 0], [B, 1], [A, 0], [B, 1], [A, 1]];
      for (const [p, t] of quad) {
        spos.push(p[0], p[1], p[2]);
        snor.push(n[0], n[1], n[2]);
        sT.push(t);
      }
    });
    if (spos.length && r.variant === 'shell') {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(snor, 3));
      g.setAttribute('aT', new THREE.Float32BufferAttribute(sT, 1));
      const mat = new THREE.ShaderMaterial({
        name: 'DysonShaft',
        uniforms: { ...this.u, uLen: { value: 0.42 }, uColor: { value: this.u.uInner.value.clone().lerp(new THREE.Color(1, 0.95, 0.85), 0.6) }, uAmt: { value: 1 } },
        vertexShader: SHAFT_VERT,
        fragmentShader: SHAFT_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.spin.add(mesh);
      this.own(g, mat);
      this.revealHooks.push((t) => {
        const k = smooth(0.78, 0.95, t);
        mat.uniforms.uAmt.value = k;
        mat.uniforms.uLen.value = 0.42 * (0.3 + 0.7 * k);
        mesh.visible = k > 0.001;
      });
    }

    if (this.has('construction')) {
      const pts: V3[] = L.frontier.map((ci) => scale3(geo.cells[ci], R + 0.004));
      this.buildDrones(this.spin, pts.map((p) => ({ U: p, V: [0, 0, 0] as V3, a0: 0, speed: 0 })), r.drones, r.seed);
    }
  }

  // --- swarm --------------------------------------------------------------------------------------------

  private buildSwarm(): void {
    const r = this.r;
    const rng = new Rng(mixSeed(r.seed, 0x5a77));
    const stride = this.hero ? 1 : 3;
    // One articulated mirror per slot. The side facing the star is
    // uninterrupted. The outer side carries a raised, bevelled bus.
    const mp: number[] = [];
    const mn: number[] = [];
    const mpart: number[] = [];
    const tri = (a: V3, b: V3, c: V3, part: number) => {
      const n = norm3(cross3(sub3(b, a), sub3(c, a)));
      for (const p of [a, b, c]) {
        mp.push(...p);
        mn.push(...n);
        mpart.push(part);
      }
    };
    const outline = [[-1, -0.78], [-0.58, -1], [0.58, -1], [1, -0.78], [1, 0.78], [0.58, 1], [-0.58, 1], [-1, 0.78]];
    const slab = (width: number, bottom: number, top: number, part: number) => {
      for (let i = 0; i < outline.length; i++) {
        const [x, y] = outline[i];
        const [u, v] = outline[(i + 1) % outline.length];
        const a: V3 = [x, y * width, top];
        const b: V3 = [u, v * width, top];
        tri([0, 0, top], a, b, part);
        if (!part) tri([0, 0, bottom], [u, v, bottom], [x, y, bottom], 1);
        tri([x, y * width, bottom], [u, v * width, bottom], b, 2);
        tri([x, y * width, bottom], b, a, 2);
      }
    };
    slab(1, -0.25, 0.25, 0);
    if (this.hero) slab(0.16, 0.25, 1, 3);
    const rack: number[] = [];
    const U: number[] = [];
    const V: number[] = [];
    const orb: number[] = [];
    const orbit = newLineSet();
    orbit.axis = [];
    const plan = newLineSet();
    plan.axis = [];
    const n = r.rings.length;
    const work: { U: V3; V: V3; a0: number; speed: number }[] = [];
    r.rings.forEach((ring, i) => {
      const { U: u, V: v, N } = ringBasis(ring);
      const t0 = T_SWARM + (i / Math.max(1, n - 1)) * SWARM_SPREAD;
      const bays = Math.max(3, Math.round(ring.slots / (24 + (i % 3) * 6)));
      const pitch = Math.PI * ring.radius / ring.slots;
      for (let j = 0; j < ring.fill; j += stride) {
        const phase = ((j + 0.5 * stride) * bays / ring.slots) % 1;
        const lobe = Math.sin(Math.PI * phase);
        const hub = phase < 0.07 || phase > 0.93;
        const width = (i % 3 === 1 ? 0.09 : 0.059) * (hub ? 0.49 : 0.34 + 0.66 * lobe);
        rack.push(pitch * stride, width, hub ? 1 : 0, Math.sin(phase * Math.PI * 2));
        const f = j / ring.slots;
        U.push(...scale3(u, ring.radius));
        V.push(...scale3(v, ring.radius));
        orb.push(ring.phase + f * Math.PI * 2, ring.speed, t0 + f * SWARM_TRACE + 0.015, rng.next());
      }
      // The orbit is traced first; the collectors follow the tracing point.
      const segs = this.hero ? 128 : 56;
      const pts: number[][] = [];
      for (let k = 0; k < segs; k++) {
        const a = ring.phase + (k / segs) * Math.PI * 2;
        pts.push(scale3([u[0] * Math.cos(a) + v[0] * Math.sin(a), u[1] * Math.cos(a) + v[1] * Math.sin(a), u[2] * Math.cos(a) + v[2] * Math.sin(a)], ring.radius));
      }
      pushLoop(orbit, pts, t0, SWARM_TRACE, 0.01, 1);
      for (let k = 0; k < segs; k++) orbit.axis!.push(N[0], N[1], N[2], ring.speed);
      if (ring.fill < ring.slots) {
        const k0 = Math.floor((ring.fill / ring.slots) * segs);
        for (let k = k0; k < segs; k++) {
          pushLine(plan, pts[k], pts[(k + 1) % segs], 0.62, 0.05, 1, k / segs);
          plan.axis!.push(N[0], N[1], N[2], ring.speed);
        }
        work.push({ U: scale3(u, ring.radius), V: scale3(v, ring.radius), a0: ring.phase + (ring.fill / ring.slots) * Math.PI * 2, speed: ring.speed });
      }
    });
    this.lines(orbit, { width: 0.0035, minPx: 1.0, color: this.u.uGlow, intensity: 0.4 });
    if (this.has('construction')) this.lines(plan, { dash: true, width: 0.004, minPx: 1.2, color: new THREE.Color(0.35, 0.75, 1.0), intensity: 0.6 });

    const count = orb.length / 4;
    if (count) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(mp, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(mn, 3));
      g.setAttribute('aPart', new THREE.Float32BufferAttribute(mpart, 1));
      g.setAttribute('aU', new THREE.InstancedBufferAttribute(new Float32Array(U), 3));
      g.setAttribute('aV', new THREE.InstancedBufferAttribute(new Float32Array(V), 3));
      g.setAttribute('aRack', new THREE.InstancedBufferAttribute(new Float32Array(rack), 4));
      g.setAttribute('aOrb', new THREE.InstancedBufferAttribute(new Float32Array(orb), 4));
      g.instanceCount = count;
      const mat = new THREE.ShaderMaterial({
        name: 'DysonCollector',
        uniforms: { ...this.u, uDur: { value: 0.05 } },
        vertexShader: COLLECTOR_VERT,
        fragmentShader: COLLECTOR_FRAG,
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      this.spin.add(mesh);
      this.own(g, mat);
    }
    if (this.has('construction')) this.buildDrones(this.spin, work, r.drones, r.seed);
  }

  // --- traits --------------------------------------------------------------------------------------------

  private buildTraits(): void {
    const r = this.r;
    const shellR = r.variant === 'swarm' ? Math.max(...r.rings.map((x) => x.radius), 1) : r.radius;

    if (r.beam) this.buildBeams(this.spin, r.beam, shellR + 0.09, r.starScale);
    if (r.engine) this.buildEngine(this.spin, r.variant === 'swarm' ? { ...r.engine, mirrorAngle: r.engine.mirrorAngle * 0.65 } : r.engine, r.variant === 'swarm' ? 0.66 : 0.7, r.radius + 0.01, r.variant === 'swarm' ? 0 : 0.38, r.starScale);
    if (r.docks.length) {
      this.buildDocks(
        this.spin,
        r.docks.map((d) => {
          const dir: V3 = [Math.cos(d.lat) * Math.cos(d.lon), Math.sin(d.lat), Math.cos(d.lat) * Math.sin(d.lon)];
          return { dir, pos: scale3(dir, shellR + 0.1 + d.size * 0.55), size: d.size, tether: [scale3(dir, shellR), scale3(dir, shellR + 0.1 + d.size * 0.1)] as [V3, V3] };
        }),
        this.rng,
        r.seed,
      );
    }
    if (r.sails.length) {
      const group = new THREE.Group();
      this.tilt.add(group);
      const sailMat = new THREE.ShaderMaterial({
        name: 'DysonSail',
        uniforms: { ...this.u, uDur: { value: 0.1 } },
        vertexShader: SAIL_VERT,
        fragmentShader: SAIL_FRAG,
        side: THREE.DoubleSide,
      });
      this.own(sailMat);
      const booms = newLineSet();
      const N = this.hero ? 8 : 4;
      r.sails.forEach((s, i) => {
        const shape: [number, number][] =
          s.shape === 0 ? [[0, -1.3], [0.75, 0], [0, 1.3], [-0.75, 0]] : s.shape === 1 ? [[-0.7, -1], [0.7, -1], [1, 1], [-1, 1]] : [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        const birth = 0.82 + (i / r.sails.length) * 0.08;
        const p: number[] = [];
        const nn: number[] = [];
        const uv: number[] = [];
        const bb: number[] = [];
        const at = (u: number, v: number): [number, number] => {
          const [a, b, c, d] = shape;
          const x = (1 - u) * (1 - v) * a[0] + u * (1 - v) * b[0] + u * v * c[0] + (1 - u) * v * d[0];
          const y = (1 - u) * (1 - v) * a[1] + u * (1 - v) * b[1] + u * v * c[1] + (1 - u) * v * d[1];
          return [x * s.size, y * s.size];
        };
        for (let a = 0; a < N; a++) {
          for (let b = 0; b < N; b++) {
            const q = [
              [a / N, b / N],
              [(a + 1) / N, b / N],
              [(a + 1) / N, (b + 1) / N],
              [a / N, b / N],
              [(a + 1) / N, (b + 1) / N],
              [a / N, (b + 1) / N],
            ];
            for (const [u, v] of q) {
              const [x, y] = at(u, v);
              p.push(x, y, 0);
              nn.push(0, 0, 1);
              uv.push(u, v);
              bb.push(birth);
            }
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3));
        g.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
        g.setAttribute('aBirth', new THREE.Float32BufferAttribute(bb, 1));
        this.own(g);
        const mesh = new THREE.Mesh(g, sailMat);
        mesh.frustumCulled = false;
        const dir = new THREE.Vector3(Math.cos(s.lat) * Math.cos(s.lon), Math.sin(s.lat), Math.cos(s.lat) * Math.sin(s.lon));
        const holder = new THREE.Group();
        holder.position.copy(dir).multiplyScalar(shellR + 0.26);
        holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
        holder.rotateZ(s.roll);
        holder.add(mesh);
        group.add(holder);
        // Booms along the diagonals.
        const toW = (x: number, y: number) => {
          const v = new THREE.Vector3(x, y, 0.004).applyQuaternion(holder.quaternion).add(holder.position);
          return [v.x, v.y, v.z];
        };
        const [a, b, c, d] = shape.map(([x, y]) => [x * s.size, y * s.size]);
        pushLine(booms, toW(a[0], a[1]), toW(c[0], c[1]), birth, 0.06, 1, 0);
        pushLine(booms, toW(b[0], b[1]), toW(d[0], d[1]), birth, 0.06, 1, 0);
      });
      this.lines(booms, { lit: true, width: 0.005, color: this.u.uFrame }, group);
      this.frameHooks.push((time) => (group.rotation.y = time * 0.012));
    }

    if (r.starlift) {
      const flow = newLineSet();
      const crownGeo = this.keep(crownGeometry());
      const kit = this.kitMaterial();
      const crowns: THREE.Mesh[] = [];
      const top = shellR + 0.1;
      for (const s of [1, -1]) {
        const crown = new THREE.Mesh(crownGeo, kit);
        crown.position.y = s * top;
        if (s < 0) crown.rotation.z = Math.PI;
        this.spin.add(crown);
        crowns.push(crown);
        for (let k = 0; k < r.starlift; k++) {
          const ph = (k / r.starlift) * Math.PI * 2;
          const segs = 28;
          let prev: V3 | null = null;
          for (let i = 0; i <= segs; i++) {
            const f = i / segs;
            const y = r.starScale * 0.95 + (top - 0.05 - r.starScale * 0.95) * f;
            const rad = 0.025 + 0.05 * Math.sin(Math.PI * f);
            const a = ph + f * Math.PI * 3;
            const p: V3 = [Math.cos(a) * rad, s * y, Math.sin(a) * rad];
            if (prev) pushLine(flow, prev, p, 0.84 + f * 0.1, 0.012, 1, f);
            prev = p;
          }
        }
      }
      const plasma = this.u.uStarColor.value.clone().lerp(new THREE.Color(1, 0.55, 0.25), 0.5).multiplyScalar(1.6);
      this.lines(flow, { dash: true, width: 0.012, minPx: 1.5, color: plasma, intensity: 1.4 });
      this.revealHooks.push((t) => {
        const k = easeOutBack(smooth(0.8, 0.9, t));
        for (const c of crowns) {
          c.scale.setScalar(0.17 * Math.max(0.001, k));
          c.visible = k > 0.001;
        }
      });
    }
  }

  // --- anchors ---------------------------------------------------------------------------------------

  private buildAnchors(): void {
    const r = this.r;
    const shellR = r.variant === 'swarm' ? Math.max(...r.rings.map((x) => x.radius), 1) : r.radius;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    this.addAnchor('scale', this.frame, V(-0.62, 0.62, 0.48).normalize().multiplyScalar(shellR));
    // Energy: the star itself, or (behind a closed shell) light pouring out of a window.
    const L = this.layout;
    const win = L && r.variant === 'shell' ? L.built.findIndex((b, i) => b === 0 && L.forced[i] === 0) : -1;
    if (L && win >= 0) this.addAnchor('energy', this.spin, V(...L.geo.cells[win]).multiplyScalar(r.radius + 0.05));
    else this.addAnchor('energy', this.frame, V(0.28, 0.18, 0.94).normalize().multiplyScalar(r.starScale));
    // A built panel (or collector ring) for civilisation.
    let civ = V(0.3, 0.55, 0.78).normalize().multiplyScalar(shellR);
    if (L) {
      const ci = L.built.findIndex((b, i) => b === 1 && L.rank[i] === Math.floor(L.builtCount / 2));
      if (ci >= 0) civ = V(...L.geo.cells[ci]).multiplyScalar(r.radius + 0.01);
    }
    this.addAnchor('civilization', this.spin, civ);
    if (r.beam) this.addAnchor('trait', this.spin, V(0, shellR + 0.6, 0), 'beam');
    if (r.engine) this.addAnchor('trait', this.spin, V(...r.engine.dir).multiplyScalar(shellR + 0.7), 'engine');
    if (r.docks.length) {
      const d = r.docks[0];
      this.addAnchor('trait', this.spin, V(Math.cos(d.lat) * Math.cos(d.lon), Math.sin(d.lat), Math.cos(d.lat) * Math.sin(d.lon)).multiplyScalar(shellR + 0.1 + d.size * 0.55), 'docks');
    }
    if (r.sails.length) {
      const s = r.sails[0];
      this.addAnchor('trait', this.tilt, V(Math.cos(s.lat) * Math.cos(s.lon), Math.sin(s.lat), Math.cos(s.lat) * Math.sin(s.lon)).multiplyScalar(shellR + 0.26), 'sails');
    }
    if (r.starlift) this.addAnchor('trait', this.spin, V(0, -(shellR + 0.1), 0), 'starlift');
    if (this.has('construction')) {
      const ci = L?.frontier[0];
      const p = ci !== undefined && L ? V(...L.geo.cells[ci]).multiplyScalar(r.radius + 0.03) : V(...r.growFrom).multiplyScalar(-shellR);
      this.addAnchor('trait', this.spin, p, 'construction');
    }
  }

  // --- BodyView hooks ------------------------------------------------------------------------------------

  protected animate(time: number): void {
    this.spin.rotation.y = this.spinPhase + time * this.r.spin;
    super.animate(time);
  }

  protected emissionFactor(): number {
    const c = this.r.completion;
    return this.r.variant === 'swarm' ? 1 - 0.35 * c : 1 - 0.75 * c;
  }
}
