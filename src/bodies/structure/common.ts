/**
 * Shared machinery for megastructure views: the composed central star (StarView), one uniform
 * block shared by every material of a view, instanced thin-line / glow-sprite helpers and the
 * anchor bookkeeping. Subclasses build their structure under `spin` (structure frame, body units).
 */
import * as THREE from 'three';
import type { ViewOptions } from '../../cosmos/archetypes';
import type { QualityLevel } from '../../render/quality';
import type { AnchorTopic, AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import type { Rng } from '../../core/rng';
import { Rng as RngClass, mixSeed } from '../../core/rng';
import { StarView, blackbody } from '../star/StarView';
import type { V3 } from './geodesic';
import { BEAM_FRAG, BEAM_VERT, DRONE_LINE_VERT, DRONE_SPRITE_VERT, KIT_FRAG, KIT_VERT, LINE_FRAG, LINE_VERT, SPRITE_FRAG, SPRITE_VERT } from './glsl';
import type { StructurePalette, StructureRender, TraitBeam, TraitEngine } from './params';
import { KIT, emitterGeometry, nozzleGeometry, shipGeometry, stationGeometry, pylonGeometry } from './parts';

export const DEG = Math.PI / 180;
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const easeOutBack = (t: number) => {
  const c1 = 1.5;
  return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export interface SharedUniforms {
  uTime: { value: number };
  uDetail: { value: number };
  uReveal: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uStarPos: { value: THREE.Vector3 };
  uStarColor: { value: THREE.Color };
  uStarPower: { value: number };
  uScale: { value: number };
  uPxH: { value: number };
  uFrame: { value: THREE.Color };
  uPanel: { value: THREE.Color };
  uSheen: { value: THREE.Color };
  uInner: { value: THREE.Color };
  uGlow: { value: THREE.Color };
  /** Frame material: metal (0 ceramic … 1 metal), roughness, brushed (anisotropy), patina. */
  uMatF: { value: THREE.Vector4 };
  /** Glass material: kind (0 enamel, 1 plique-à-jour, 2 black mirror, 3 faceted gem), pattern (0 none, 1 flecks, 2 guilloché, 3 sunburst), veining, unused. */
  uMatG: { value: THREE.Vector4 };
}

/**
 * Precision-craft materials per palette (render only, so old saves get them too): every palette is
 * its own pairing from jewellery and horology, not one "metal frame + dark glass" recipe.
 */
const MATERIALS: Record<string, { f: [number, number, number, number]; g: [number, number, number, number] }> = {
  // Polished gold cloisonné over lapis enamel with pyrite flecks.
  'gilt-lapis': { f: [1, 0.22, 0, 0], g: [0, 1, 0, 0] },
  // Glazed porcelain holding translucent, veined jade.
  'porcelain-jade': { f: [0, 0.12, 0, 0], g: [1, 0, 1, 0] },
  // Brushed copper around black obsidian mirrors.
  'copper-obsidian': { f: [1, 0.38, 1, 0], g: [2, 0, 0, 0] },
  // Bright silver settings with faceted amethyst.
  'silver-amethyst': { f: [1, 0.14, 0, 0], g: [3, 0, 0, 0] },
  // Ivory with garnet plique-à-jour over a guilloché ground.
  'ivory-rose': { f: [0, 0.32, 0, 0], g: [1, 2, 0, 0] },
  // Patinated bronze with teal guilloché enamel.
  'bronze-teal': { f: [1, 0.5, 0, 1], g: [0, 2, 0, 0] },
  // Circular-brushed platinum around a sunburst sapphire dial.
  'platinum-sapphire': { f: [1, 0.3, 1, 0], g: [0, 3, 0, 0] },
};
export function studioUniforms(opts: ViewOptions, palette: StructurePalette, starRGB: THREE.Color): SharedUniforms {
  const c = (hex: string) => new THREE.Color(hex);
  const material = Object.hasOwn(MATERIALS, palette.name) ? MATERIALS[palette.name] : DEFAULT_MATERIAL;
  return {
    uTime: { value: 0 },
    uDetail: { value: opts.role === 'hero' && opts.quality !== 'low' ? 1 : 0 },
    uReveal: { value: 1 },
    uSunDir: { value: new THREE.Vector3(0.6, 0.3, 0.7).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(2.0) },
    uStarPos: { value: new THREE.Vector3() },
    uStarColor: { value: starRGB.clone().lerp(new THREE.Color(1, 0.9, 0.75), 0.35) },
    uStarPower: { value: 1 },
    uScale: { value: 1 },
    uPxH: { value: 1080 },
    uFrame: { value: c(palette.frame).multiplyScalar(0.8) },
    uPanel: { value: c(palette.panel) },
    uSheen: { value: c(palette.sheen) },
    uInner: { value: c(palette.inner) },
    uGlow: { value: c(palette.glow) },
    uMatF: { value: new THREE.Vector4(...material.f) },
    uMatG: { value: new THREE.Vector4(...material.g) },
  };
}

const DEFAULT_MATERIAL = { f: [1, 0.3, 0, 0] as [number, number, number, number], g: [0, 0, 0, 0] as [number, number, number, number] };

/** Thin segment set: positions in the parent's frame, per segment (birth, duration, width mul, random). */
export interface LineSet {
  a: number[];
  b: number[];
  info: number[];
  /** Optional per-segment rotation (axis xyz, angular speed): segments orbit with their ring. */
  axis?: number[];
}

export const newLineSet = (): LineSet => ({ a: [], b: [], info: [] });

export function pushLine(s: LineSet, a: ArrayLike<number>, b: ArrayLike<number>, birth: number, dur: number, wmul = 1, rnd = 0): void {
  s.a.push(a[0], a[1], a[2]);
  s.b.push(b[0], b[1], b[2]);
  s.info.push(birth, dur, wmul, rnd);
}

/** A closed polyline (circle etc.) as segments with a birth that sweeps along it. */
export function pushLoop(s: LineSet, pts: number[][], birth0: number, sweep: number, segDur: number, wmul = 1): void {
  const n = pts.length;
  for (let i = 0; i < n; i++) pushLine(s, pts[i], pts[(i + 1) % n], birth0 + (i / n) * sweep, segDur, wmul, i / n);
}

export interface LineOpts {
  lit?: boolean;
  dash?: boolean;
  width: number;
  minPx?: number;
  color: THREE.Color | { value: THREE.Color };
  glow?: { value: THREE.Color };
  intensity?: number;
  renderOrder?: number;
}

/**
 * Base class: root → frame (setScale) → tilt → spin. The star sits at the frame origin.
 */
export abstract class StructureBase implements BodyView {
  readonly family = 'structure' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  abstract readonly extent: number;

  protected readonly frame = new THREE.Group();
  protected readonly tilt = new THREE.Group();
  protected readonly spin = new THREE.Group();
  protected readonly star: StarView;
  protected readonly u: SharedUniforms;
  protected readonly hero: boolean;
  protected readonly starScale: number;
  protected reveal = 1;
  protected containment: number | null = null;
  /** Reveal, per-frame and containment hooks registered by the builders (allocated once). */
  protected readonly revealHooks: ((r: number) => void)[] = [];
  protected readonly frameHooks: ((t: number) => void)[] = [];
  protected readonly limitHooks: ((lim: number) => void)[] = [];

  private readonly owned: { dispose(): void }[] = [];
  private readonly anchorDefs: { anchor: BodyAnchor; node: THREE.Object3D; local: THREE.Vector3 }[] = [];
  private readonly anchorList: BodyAnchor[] = [];
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV4 = new THREE.Vector4();
  private readonly starRGB = new THREE.Color();
  private readonly pxProbe: THREE.Mesh;
  /** Unit quads shared by this view's instanced geometries (never across views: disposal deletes buffers). */
  private quadLine: THREE.BufferGeometry | null = null;
  private quadSprite: THREE.BufferGeometry | null = null;

  constructor(render: Exclude<StructureRender, { kind: 'cylinder' }>, opts: ViewOptions, palette: StructurePalette) {
    this.hero = opts.role === 'hero';
    this.starScale = render.starScale;
    this.root.name = `Structure:${render.kind}`;
    this.root.add(this.frame);
    this.frame.add(this.tilt);
    this.tilt.add(this.spin);
    const starSpec = render.displayStar ?? render.star;
    this.star = new StarView(starSpec, [], opts);
    this.star.setScale(render.starScale);
    this.frame.add(this.star.root);
    blackbody(starSpec.tempK, this.starRGB);
    this.u = studioUniforms(opts,palette,this.starRGB);
    // Viewport height for screen-size-aware materials, read while the scene renders.
    this.pxProbe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    this.pxProbe.frustumCulled = false;
    this.pxProbe.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(this.tmpV4);
      if (this.tmpV4.w > 0) this.u.uPxH.value = this.tmpV4.w;
    };
    this.own(this.pxProbe.geometry, this.pxProbe.material as THREE.Material);
    this.root.add(this.pxProbe);
  }

  /** Dispose these with the view. */
  protected own(...items: { dispose(): void }[]): void {
    this.owned.push(...items);
  }

  /** Dispose this with the view and hand it back. */
  protected keep<T extends { dispose(): void }>(item: T): T {
    this.owned.push(item);
    return item;
  }

  // --- material / mesh helpers ---------------------------------------------------------------------

  private quad(kind: 'line' | 'sprite'): THREE.BufferGeometry {
    let g = kind === 'line' ? this.quadLine : this.quadSprite;
    if (!g) {
      g = new THREE.BufferGeometry();
      const x0 = kind === 'line' ? 0 : -1;
      g.setAttribute('position', new THREE.Float32BufferAttribute([x0, -1, 0, 1, -1, 0, 1, 1, 0, x0, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      this.own(g);
      if (kind === 'line') this.quadLine = g;
      else this.quadSprite = g;
    }
    return g;
  }

  protected lines(set: LineSet, opts: LineOpts, parent: THREE.Object3D = this.spin): THREE.Mesh | null {
    const n = set.info.length / 4;
    if (!n) return null;
    const g = new THREE.InstancedBufferGeometry();
    const q = this.quad('line');
    g.setIndex(q.getIndex());
    g.setAttribute('position', q.getAttribute('position'));
    g.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(set.a), 3));
    g.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array(set.b), 3));
    g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(set.info), 4));
    if (set.axis) g.setAttribute('aAxis', new THREE.InstancedBufferAttribute(new Float32Array(set.axis), 4));
    g.instanceCount = n;
    const color = 'value' in opts.color ? opts.color : { value: opts.color };
    const m = new THREE.ShaderMaterial({
      name: opts.lit ? 'StructureStrut' : 'StructureGlowLine',
      defines: { ...(opts.lit ? { LIT: 1 } : {}), ...(opts.dash ? { DASH: 1 } : {}), ...(set.axis ? { ORBIT: 1 } : {}) },
      uniforms: {
        ...this.u,
        uWidth: { value: opts.width },
        uMinPx: { value: opts.minPx ?? 1.2 },
        uDelay: { value: 0 },
        uMaxR: { value: 1e3 },
        uColor: color,
        uGlow: opts.glow ?? this.u.uGlow,
        uIntensity: { value: opts.intensity ?? 1 },
        uFade: { value: 1 },
      },
      vertexShader: LINE_VERT,
      fragmentShader: LINE_FRAG,
      transparent: true,
      depthWrite: !!opts.lit,
      blending: opts.lit ? THREE.NormalBlending : THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = opts.renderOrder ?? (opts.lit ? 1 : 5);
    parent.add(mesh);
    this.own(g, m);
    return mesh;
  }

  /** Glow sprites: positions plus (birth, size, random, brightness). */
  protected sprites(pos: number[], info: number[], color: THREE.Color | { value: THREE.Color }, minPx: number, dur: number, parent: THREE.Object3D = this.spin): THREE.Mesh | null {
    const n = info.length / 4;
    if (!n) return null;
    const g = new THREE.InstancedBufferGeometry();
    const q = this.quad('sprite');
    g.setIndex(q.getIndex());
    g.setAttribute('position', q.getAttribute('position'));
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(info), 4));
    g.instanceCount = n;
    const m = new THREE.ShaderMaterial({
      name: 'StructureSprite',
      uniforms: { ...this.u, uColor: 'value' in color ? color : { value: color }, uMinPx: { value: minPx }, uDelay: { value: 0 }, uDur: { value: dur } },
      vertexShader: SPRITE_VERT,
      fragmentShader: SPRITE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    parent.add(mesh);
    this.own(g, m);
    return mesh;
  }

  /** Material for Builder-made low-poly parts (optionally instanced). */
  protected kitMaterial(extra: Record<string, { value: unknown }> = {}): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      name: 'StructureKit',
      uniforms: { ...this.u, uGlowAmt: { value: 1 }, uFade: { value: 1 }, ...extra },
      vertexShader: KIT_VERT,
      fragmentShader: KIT_FRAG,
    });
    this.own(m);
    return m;
  }

  /** One draw for both retaining walls. Pylons extend after the deck has locked. */
  protected pylons(r: Extract<StructureRender, { kind: 'ringworld' | 'alderson' }>, built?: Set<number>): void {
    if (!this.hero) return;
    const ring = r.kind === 'ringworld';
    const segments = ring ? r.segments : r.ribs;
    const per = ring ? 3 : Math.round(116 / segments);
    const count = 2 * (built?.size ?? segments) * per;
    const mat = this.kitMaterial({ uBuild: { value: 1 } });
    mat.defines = { PYLON: 1 };
    const g = this.keep(pylonGeometry());
    const mesh = this.keep(new THREE.InstancedMesh(g, mat, count));
    mesh.name = 'PressureWall';
    mesh.frustumCulled = false;
    this.spin.add(mesh);
    const m = new THREE.Matrix4();
    const rng = new RngClass(mixSeed(r.seed, 0x48a1));
    const radial = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const axial = new THREE.Vector3();
    let i = 0;
    for (let k = 0; k < segments; k++) {
      if (built && !built.has(k)) continue;
      for (let j = 0; j < per; j++) {
        const a = (k + (j + .5) / per) * Math.PI * 2 / segments;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const high = j === 0 || rng.chance(.16);
        for (const side of [-1, 1]) {
          tangent.set(-sn, 0, cs).multiplyScalar(high ? .042 : .023);
          radial.set(cs, 0, sn);
          const height = r.wallH * rng.range(.91,1.08) * (high ? 1.28 : .81);
          if (ring) {
            m.makeBasis(tangent, radial.multiplyScalar(-height), axial.set(0,-.036,0));
            m.setPosition(r.radius * cs, side * (.5 * r.width - .008), r.radius * sn);
          } else {
            m.makeBasis(tangent, axial.set(0,side * height,0), radial.multiplyScalar(-side * .043));
            const radius = r.radius - .041;
            const floor = .5 * r.thickness + (r.tiers - 1) * .022;
            m.setPosition(radius * cs, side * floor, radius * sn);
          }
          mesh.setMatrixAt(i++, m);
        }
      }
    }
    this.revealHooks.push(t => {
      mesh.visible = t > .71;
      mat.uniforms.uBuild.value = smooth(.71, .86, t);
      mat.uniforms.uGlowAmt.value = smooth(.79, .93, t);
    });
  }

  /** A camera-facing additive beam along +Y of `parent`'s frame. */
  protected beam(parent: THREE.Object3D, len: number, w0: number, w1: number, color: THREE.Color, flow: number, turb: number): THREE.Mesh {
    const g = this.quad('line');
    const m = new THREE.ShaderMaterial({
      name: 'StructureBeam',
      uniforms: {
        ...this.u,
        uLen: { value: len },
        uW0: { value: w0 },
        uW1: { value: w1 },
        uColor: { value: color },
        uAmt: { value: 1 },
        uFlow: { value: flow },
        uTurb: { value: turb },
        uCut: { value: 1 },
      },
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    parent.add(mesh);
    this.own(m);
    return mesh;
  }

  // --- shared traits --------------------------------------------------------------------------------

  /** Construction drones circling work points, with welding beams and sparks. */
  protected buildDrones(parent: THREE.Object3D, points: { U: V3; V: V3; a0: number; speed: number }[], total: number, seed: number): void {
    if (!points.length) return;
    const rng = new RngClass(mixSeed(seed, 0xd20e));
    const per = Math.max(2, Math.round(total / points.length));
    const U: number[] = [];
    const V: number[] = [];
    const D: number[] = [];
    for (const p of points) {
      for (let k = 0; k < per; k++) {
        U.push(...p.U);
        V.push(...p.V);
        D.push(p.a0 + rng.range(-0.02, 0.02), p.speed, rng.range(0.035, 0.07), rng.next());
      }
    }
    const n = D.length / 4;
    const make = (vert: string, frag: string, quad: 'line' | 'sprite', extra: Record<string, { value: unknown }>) => {
      const g = new THREE.InstancedBufferGeometry();
      const q = this.quad(quad);
      g.setIndex(q.getIndex());
      g.setAttribute('position', q.getAttribute('position'));
      g.setAttribute('aU', new THREE.InstancedBufferAttribute(new Float32Array(U), 3));
      g.setAttribute('aV', new THREE.InstancedBufferAttribute(new Float32Array(V), 3));
      g.setAttribute('aD', new THREE.InstancedBufferAttribute(new Float32Array(D), 4));
      g.instanceCount = n;
      const m = new THREE.ShaderMaterial({
        name: 'StructureDrone',
        uniforms: { ...this.u, uAmt: { value: 1 }, ...extra },
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      parent.add(mesh);
      this.own(g, m);
      this.revealHooks.push((t) => (m.uniforms.uAmt.value = smooth(0.8, 0.95, t)));
    };
    make(DRONE_SPRITE_VERT, SPRITE_FRAG, 'sprite', { uColor: { value: new THREE.Color(1.0, 0.85, 0.6).multiplyScalar(2.2) }, uMinPx: { value: 2.2 }, uSize: { value: 0.007 }, uSpark: { value: 0 } });
    make(DRONE_SPRITE_VERT, SPRITE_FRAG, 'sprite', { uColor: { value: new THREE.Color(0.6, 0.85, 1.0).multiplyScalar(3.5) }, uMinPx: { value: 2.0 }, uSize: { value: 0.01 }, uSpark: { value: 1 } });
    if (this.hero) {
      make(DRONE_LINE_VERT, LINE_FRAG, 'line', {
        uColor: { value: new THREE.Color(0.45, 0.8, 1.0) },
        uGlow: { value: new THREE.Color(1, 1, 1) },
        uIntensity: { value: 1.6 },
        uFade: { value: 1 },
        uWidth: { value: 0.0025 },
        uMinPx: { value: 1.0 },
      });
    }
  }

  /** Power beams along +-Y of the parent: focusing rings at emitAt, light from the star outwards. */
  protected buildBeams(parent: THREE.Object3D, beam: TraitBeam, emitAt: number, starR: number): void {
    const color = new THREE.Color(beam.color);
    const em = this.keep(emitterGeometry());
    const kit = this.kitMaterial();
    for (let p = 0; p < beam.poles; p++) {
      const g = new THREE.Group();
      g.rotation.z = (p === 0) === ((beam.side ?? 1) > 0) ? 0 : Math.PI;
      parent.add(g);
      const emitter = new THREE.Mesh(em, kit);
      emitter.position.y = emitAt;
      g.add(emitter);
      const inner = this.beam(g, emitAt - starR, 0.012, 0.012, color, 2.5, 0);
      inner.position.y = starR * 0.98;
      const outer = this.beam(g, beam.length, 0.034, 0.016, color, 2.5, 0);
      outer.position.y = emitAt;
      const om = outer.material as THREE.ShaderMaterial;
      const im = inner.material as THREE.ShaderMaterial;
      let grow = 1;
      let cap = 1;
      this.revealHooks.push((t) => {
        const k = easeOutBack(smooth(0.8, 0.9, t));
        emitter.scale.setScalar(0.17 * Math.max(0.001, k));
        emitter.visible = k > 0.001;
        grow = smooth(0.86, 0.98, t);
        im.uniforms.uAmt.value = smooth(0.84, 0.9, t) * 0.8;
        om.uniforms.uCut.value = Math.min(grow, cap);
        outer.visible = grow > 0.001;
        inner.visible = t > 0.84;
      });
      this.limitHooks.push((lim) => {
        cap = clamp01((lim * 0.96 - emitAt) / beam.length);
        om.uniforms.uCut.value = Math.min(grow, cap);
      });
    }
  }

  /** Shkadov thruster: a mirror cap opposite e.dir and a plume along it. */
  protected buildEngine(parent: THREE.Object3D, e: TraitEngine, mirrorR: number, nozzleAt: number, nozzleScale: number, starR: number): void {
    const g = new THREE.Group();
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...e.dir).normalize());
    parent.add(g);
    const seg = this.hero ? 48 : 24;
    const hole = e.mirrorAngle * 0.42;
    const capGeo = new THREE.SphereGeometry(mirrorR, seg, Math.round(seg / 5), 0, Math.PI * 2, Math.PI - e.mirrorAngle, e.mirrorAngle - hole);
    const count = capGeo.getAttribute('position').count;
    capGeo.setAttribute('aAO', new THREE.Float32BufferAttribute(new Array(count).fill(1), 1));
    const outerGeo = capGeo.clone();
    capGeo.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(count).fill(KIT.mirror), 1));
    outerGeo.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(count).fill(KIT.dark), 1));
    this.own(capGeo, outerGeo);
    const kit = this.kitMaterial();
    const mirrorMat = this.kitMaterial();
    mirrorMat.side = THREE.BackSide;
    const mirror = new THREE.Group();
    mirror.add(new THREE.Mesh(capGeo, mirrorMat), new THREE.Mesh(outerGeo, kit));
    g.add(mirror);
    // Ribs and rim.
    const ribs = newLineSet();
    const nr = this.hero ? 16 : 8;
    const at = (th: number, a: number, rr: number): V3 => [Math.sin(th) * Math.cos(a) * rr, Math.cos(th) * rr, Math.sin(th) * Math.sin(a) * rr];
    for (let i = 0; i < nr; i++) {
      const a = (i / nr) * Math.PI * 2;
      for (let k = 0; k < 4; k++) {
        const t0 = hole + ((e.mirrorAngle - hole) * k) / 4;
        const t1 = hole + ((e.mirrorAngle - hole) * (k + 1)) / 4;
        pushLine(ribs, at(Math.PI - t0, a, mirrorR + 0.004), at(Math.PI - t1, a, mirrorR + 0.004), 0, 0.001, 1, 0);
      }
    }
    const rim: number[][] = [];
    const lip: number[][] = [];
    for (let i = 0; i < 48; i++) {
      rim.push(at(Math.PI - e.mirrorAngle, (i / 48) * Math.PI * 2, mirrorR));
      lip.push(at(Math.PI - hole, (i / 48) * Math.PI * 2, mirrorR));
    }
    pushLoop(ribs, rim, 0, 0, 0.001, 1.8);
    pushLoop(ribs, lip, 0, 0, 0.001, 1.4);
    this.lines(ribs, { lit: true, width: 0.008, color: this.u.uFrame }, mirror);
    // Plume, hot core and the nozzle collar.
    const hot = this.u.uStarColor.value.clone().lerp(new THREE.Color(1, 0.8, 0.6), 0.3).multiplyScalar(0.8);
    const plume = this.beam(g, e.plumeLen, 0.045, 0.17, hot.multiplyScalar(0.75), 1.4, 0.5);
    plume.position.y = starR * 0.9;
    const core = this.beam(g, e.plumeLen * 0.8, 0.02, 0.07, hot.clone().lerp(new THREE.Color(1, 0.9, 0.75), 0.4).multiplyScalar(0.7), 2.2, 0.3);
    core.position.y = starR * 0.9;
    let noz: THREE.Mesh | null = null;
    if (nozzleScale > 0) {
      noz = new THREE.Mesh(this.keep(nozzleGeometry()), kit);
      noz.position.y = nozzleAt;
      g.add(noz);
    }
    const pm = plume.material as THREE.ShaderMaterial;
    const cm = core.material as THREE.ShaderMaterial;
    let grow = 1;
    let cap = 1;
    this.revealHooks.push((t) => {
      const k = easeOutBack(smooth(0.78, 0.9, t));
      mirror.scale.setScalar(Math.max(0.001, k));
      mirror.visible = k > 0.001;
      noz?.scale.setScalar(nozzleScale * Math.max(0.001, easeOutBack(smooth(0.8, 0.88, t))));
      grow = smooth(0.86, 1.0, t);
      pm.uniforms.uCut.value = cm.uniforms.uCut.value = Math.min(grow, cap);
      plume.visible = core.visible = grow > 0.001;
    });
    this.limitHooks.push((lim) => {
      cap = clamp01((lim * 0.96 - starR) / e.plumeLen);
      pm.uniforms.uCut.value = cm.uniforms.uCut.value = Math.min(grow, cap);
    });
  }

  /** Orbital docks: spinning stations (+Y away from the star) with ships looping in and out. */
  protected buildDocks(parent: THREE.Object3D, docks: { dir: V3; pos: V3; size: number; tether?: [V3, V3] }[], rng: Rng, seed: number): void {
    const station = this.keep(stationGeometry(seed % 7));
    const kit = this.kitMaterial();
    const shipGeo = this.keep(shipGeometry());
    const ships: { dock: THREE.Object3D; k: number; speed: number; a: number; b: number }[] = [];
    const holders: THREE.Object3D[] = [];
    const meshes: THREE.Mesh[] = [];
    const tether = newLineSet();
    for (const d of docks) {
      const holder = new THREE.Group();
      holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...d.dir).normalize());
      holder.position.set(...d.pos);
      const mesh = new THREE.Mesh(station, kit);
      mesh.scale.setScalar(d.size);
      holder.add(mesh);
      parent.add(holder);
      holders.push(holder);
      meshes.push(mesh);
      if (d.tether) pushLine(tether, d.tether[0], d.tether[1], 0, 0.001, 1, 0);
      const ns = this.hero ? 5 : 2;
      for (let k = 0; k < ns; k++) ships.push({ dock: holder, k: k / ns, speed: rng.range(0.03, 0.05), a: rng.range(0.12, 0.2) * d.size * 9, b: rng.range(0.06, 0.1) * d.size * 9 });
    }
    this.lines(tether, { lit: true, width: 0.012, color: this.u.uFrame }, parent);
    const fleet = new THREE.InstancedMesh(shipGeo, kit, ships.length);
    fleet.frustumCulled = false;
    parent.add(fleet);
    this.own(fleet);
    let shipK = 1;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const dirV = new THREE.Vector3();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const sc = new THREE.Vector3();
    this.revealHooks.push((t) => {
      const k = easeOutBack(smooth(0.8, 0.9, t));
      for (const h of holders) h.scale.setScalar(Math.max(0.001, k));
      shipK = smooth(0.88, 0.98, t);
      fleet.visible = shipK > 0.001;
    });
    this.frameHooks.push((time) => {
      for (const m of meshes) m.rotation.y = time * 0.15;
      for (let i = 0; i < ships.length; i++) {
        // Ships loop out of the dock and back, nose along their path.
        const s = ships[i];
        const a = ((s.k + time * s.speed) % 1) * Math.PI * 2;
        const h = s.dock;
        p.set(Math.cos(a) * s.a, 0.08 + Math.sin(a * 2) * 0.02 + Math.sin(a) * 0.04, Math.sin(a) * s.b).applyQuaternion(h.quaternion).add(h.position);
        dirV.set(-Math.sin(a) * s.a, Math.cos(a * 2) * 0.04 + Math.cos(a) * 0.04, Math.cos(a) * s.b).normalize().applyQuaternion(h.quaternion);
        q.setFromUnitVectors(zAxis, dirV);
        sc.setScalar(0.022 * shipK);
        m4.compose(p, q, sc);
        fleet.setMatrixAt(i, m4);
      }
      fleet.instanceMatrix.needsUpdate = true;
    });
  }

  // --- anchors ----------------------------------------------------------------------------------------

  protected addAnchor(topic: AnchorTopic, node: THREE.Object3D, local: THREE.Vector3, trait?: string): void {
    const anchor: BodyAnchor = { topic, position: [0, 0, 0], trait };
    this.anchorDefs.push({ anchor, node, local });
    this.anchorList.push(anchor);
  }

  orbitalPlane(normal: THREE.Vector3): number {
    this.tilt.updateWorldMatrix(true, false);
    normal.set(0, 1, 0).transformDirection(this.tilt.matrixWorld);
    return this.extent;
  }

  anchors(): BodyAnchor[] {
    this.root.updateMatrixWorld(true);
    for (const d of this.anchorDefs) {
      const v = this.tmpV.copy(d.local).applyMatrix4(d.node.matrixWorld);
      this.root.worldToLocal(v);
      d.anchor.position[0] = v.x;
      d.anchor.position[1] = v.y;
      d.anchor.position[2] = v.z;
    }
    return this.anchorList;
  }

  // --- BodyView -----------------------------------------------------------------------------------

  setScale(scale: number): void {
    this.frame.scale.setScalar(scale);
  }

  setReveal(t: number): void {
    const r = clamp01(t);
    this.reveal = r;
    this.root.visible = r > 0.001;
    this.u.uReveal.value = r;
    // The star ignites first; the structure assembles around it.
    this.star.setReveal(smooth(0, 0.36, r));
    this.u.uStarPower.value = smooth(0.08, 0.3, r);
    this.applyReveal(r);
  }

  protected applyReveal(r: number): void {
    for (const h of this.revealHooks) h(r);
  }

  setContainment(radius: number | null): void {
    this.containment = radius !== null && radius > 0 ? radius : null;
    this.star.setContainment(this.containment === null ? null : this.containment / this.starScale);
    this.applyContainment(this.containment ?? 1e3);
  }

  protected applyContainment(lim: number): void {
    for (const h of this.limitHooks) h(lim);
  }

  setSunDirection(dir: THREE.Vector3): void {
    this.u.uSunDir.value.copy(dir).normalize();
  }

  setQuality(level: QualityLevel): void {
    this.u.uDetail.value = this.hero && level !== 'low' ? 1 : 0;
    this.star.setQuality(level);
  }

  update(time: number, dt: number, camera: THREE.PerspectiveCamera): void {
    this.u.uTime.value = time;
    this.animate(time);
    this.root.updateMatrixWorld(true);
    const e = this.frame.matrixWorld.elements;
    this.u.uScale.value = Math.hypot(e[0], e[1], e[2]);
    this.u.uStarPos.value.setFromMatrixPosition(this.star.root.matrixWorld);
    this.star.update(time, dt, camera);
  }

  /** Per-frame motion (spin, ships); called before matrices are refreshed. */
  protected animate(time: number): void {
    for (const h of this.frameHooks) h(time);
  }

  atmosphere(): AtmosphereSource | null {
    return null;
  }

  emission(): BodyEmission | null {
    const e = this.star.emission();
    if (!e) return null;
    e.intensity *= this.emissionFactor();
    return e;
  }

  protected emissionFactor(): number {
    return 1;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.star.dispose();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
  }
}
