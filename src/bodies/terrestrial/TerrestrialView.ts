import * as THREE from 'three';
import type { HeightFieldSize } from '../../planet/generator';
import type { Landmark, Landmarks } from '../../planet/landmarks';
import { effectiveHeightScale, sanitizeParams, shapeParamsOf, type PlanetParams } from '../../planet/params';
import { formationPhase, PlanetView } from '../../render/PlanetView';
import { qualitySettings, type QualityLevel } from '../../render/quality';
import type { AnchorTopic, AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import type { SkyChart } from './skyChart';
import { SkyIsles } from './SkyIsles';
import { terrainService } from './TerrainService';

export interface TerrestrialOptions {
  quality: QualityLevel;
  /** Sun shadow maps (hero only; expensive). Default: as the quality level allows. */
  shadows?: boolean;
  /** Generation priority in the terrain service (hero > museum). */
  priority?: number;
  /** Fixed mesh frequency (museum orbs use ≈ 36) instead of the quality's detail-based one. */
  frequency?: number;
  /** Prop instance budget (default: the quality level's). */
  maxProps?: number;
  /** Trait ids of this body (to pin trait anchors). */
  traits?: readonly string[];
  heightFieldSize?: HeightFieldSize;
  flight?: boolean;
  sky?: SkyChart;
}

/** The stage's renderer, once a hero has drawn (lets museum views warm up their shaders too). */
let sharedRenderer: THREE.WebGLRenderer | null = null;
let warmTarget: THREE.WebGLRenderTarget | null = null;

/** Which node an anchor's local point lives in (they move differently). */
type AnchorFrame = 'spin' | 'cloud' | 'tilt' | 'moon';

interface AnchorDef {
  anchor: BodyAnchor;
  frame: AnchorFrame;
  local: THREE.Vector3;
  moon?: number;
}

/**
 * A rocky/ocean world rendered by Tiny Planet's PlanetView, generated through the shared terrain
 * service (terrain, moons, props and landmarks all in a worker). Implements the BodyView contract.
 */
export class TerrestrialView implements BodyView {
  readonly family = 'terrestrial' as const;
  readonly planet: PlanetView;
  readonly sky?: SkyIsles;
  readonly root: THREE.Object3D;
  readonly ready: Promise<void>;
  readonly params: PlanetParams;
  /** Notable surface points found in the worker (planet-local, spin frame). */
  landmarks: Landmarks = {};
  private disposed = false;
  private scale = 1;
  private reveal = 1;
  private readonly traits: readonly string[];
  private readonly token = { cancelled: false };
  private anchorDefs: AnchorDef[] = [];
  private readonly anchorList: BodyAnchor[] = [];
  private readonly atmo: AtmosphereSource = {
    center: new THREE.Vector3(),
    inner: 1,
    outer: 1.2,
    betaR: new THREE.Vector3(),
    betaM: new THREE.Vector3(),
    scaleR: 0.05,
    scaleM: 0.02,
    intensity: 1,
  };
  private readonly glow: BodyEmission = { color: new THREE.Color(1, 0.42, 0.12), intensity: 0 };
  private readonly tmp = new THREE.Vector3();
  /** Shader programs compiled in the background once the meshes exist (see warmUp). */
  private compiled: 'no' | 'pending' | 'done' = 'no';
  private built = false;
  private camera: THREE.Camera | null = null;
  /** Optional explicit near-cloud fade override (planet units) while flying near the surface. */
  private flightCloudFade = 0;

  constructor(params: PlanetParams, opts: TerrestrialOptions) {
    this.params = sanitizeParams(params);
    this.traits = opts.traits ?? [];
    const quality = qualitySettings(opts.quality);
    const defines = { ...quality.defines };
    if (opts.shadows === false) defines.SUN_SHADOWS = 0;
    this.planet = new PlanetView(defines);
    this.root = this.planet.root;
    this.planet.planSurface(this.params.lowPoly, !!opts.heightFieldSize && !this.params.lowPoly);
    this.planet.applyParams(this.params);
    const terrain = this.build(quality.maxFrequency, opts.maxProps ?? quality.maxProps, opts.priority ?? 0, opts.frequency, opts.heightFieldSize, opts.flight);
    if (opts.sky) this.sky = new SkyIsles(opts.sky,this.params,this.planet,!!opts.flight,opts.quality);
    this.ready = this.sky ? Promise.all([terrain,this.sky.ready]).then(()=>{}) : terrain;
  }

  get extent(): number {
    const p = this.params;
    const rings = p.rings > 0.001 ? p.ringOuter : 0;
    return Math.max(this.sky?.radius ?? 0, this.planet.atmosphereRadius, 1 + p.cloudAltitude + 0.05, rings, this.planet.orbitalRingRadius + 0.08);
  }

  private async build(maxFrequency: number, maxProps: number, priority: number, frequency?: number, heightFieldSize?: HeightFieldSize, flight?: boolean): Promise<void> {
    const shape = shapeParamsOf(this.params, maxFrequency);
    const res = await terrainService().generate(shape, {
      terrain: true,
      moons: true,
      priority,
      frequency,
      props: { params: this.params, maxInstances: maxProps, heightFieldSize, flight },
      token: this.token,
    });
    if (this.disposed || !res.terrain) return;
    this.planet.setTerrain(res.terrain, effectiveHeightScale(shape), shape.lowPoly);
    // Split heavy hero terrain + heightfield installation from instanced prop packing so the
    // receiving HandlePostMessage task does not stall an animation frame mid-birth.
    if (flight && typeof window !== 'undefined') {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      if (this.disposed) return;
    }
    if (res.moons) this.planet.setMoons(res.moons);
    if (res.props) this.planet.setProps(res.props, flight);
    this.landmarks = res.landmarks ?? {};
    if (this.sky) {
      const i = this.sky.chart.islands[0];
      this.landmarks.sky = { dir: [...i.dir], radius: i.base+.02*i.radius, weight: i.radius };
    }
    this.buildAnchors();
    this.built = true;
  }

  /**
   * Compile every material of this body in the background (KHR_parallel_shader_compile), invisible
   * ones included, so nothing compiles mid-formation when the ocean, clouds or props first appear.
   */
  private warmUp(renderer: THREE.WebGLRenderer): void {
    if (this.compiled !== 'no' || !this.built || !this.camera) return;
    let scene: THREE.Object3D = this.root;
    while (scene.parent) scene = scene.parent;
    if (!(scene as THREE.Scene).isScene) return;
    this.compiled = 'pending';
    // Programs depend on the render target (tone mapping, output colour space): compile against an
    // offscreen target like the post-processing scene target, not the screen.
    warmTarget ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(warmTarget);
    const done = renderer.compileAsync(this.root, this.camera, scene as THREE.Scene);
    renderer.setRenderTarget(prev);
    done.then(() => (this.compiled = 'done')).catch(() => (this.compiled = 'done'));
  }

  setScale(scale: number): void {
    this.scale = scale;
    this.planet.setScale(scale);
  }

  /**
   * Birth time-lapse (pure in t): a small molten ember (t = 0) accretes, a cooling front sweeps
   * the magma ocean, mountains rise, oceans flood, the atmosphere and clouds form, life spreads,
   * props sprout, lights come on; rings spread and moons condense along the way.
   * See FORMATION in render/PlanetView.ts for the phase ranges.
   */
  setReveal(t: number): void {
    this.reveal = THREE.MathUtils.clamp(t, 0, 1);
    this.planet.setReveal(this.reveal);
    this.sky?.setReveal(this.reveal);
  }

  /** Keep moons inside a glass orb of this radius (body units); null = free orbits. */
  setContainment(radius: number | null): void {
    this.planet.setContainment(radius);
  }

  setSunDirection(dir: THREE.Vector3): void {
    this.planet.setSunDirection(dir);
  }

  markCompiled(): void {
    this.compiled = 'done';
  }

  setQuality(level: QualityLevel): void {
    this.planet.setQuality(qualitySettings(level).defines);
    this.sky?.setQuality(level);
    this.sky?.bindShadow();
  }

  qualityProbeObjects(level: QualityLevel): { objects: THREE.Object3D[]; dispose(): void } | null {
    const next = qualitySettings(level).defines;
    return this.planet.createQualityProbe(next, this.sky?.shadowProbes(next.SUN_SHADOWS > 0));
  }

  setFlightCloudFade(distance: number): void {
    this.flightCloudFade = Math.max(0, distance);
  }

  update(time: number, dt: number, camera: THREE.PerspectiveCamera): void {
    this.camera = camera;
    if (sharedRenderer) this.warmUp(sharedRenderer);
    // More cloud/terrain octaves when the camera is close (continuous, so detail fades in).
    this.root.getWorldPosition(this.tmp);
    const dist = camera.position.distanceTo(this.tmp) / Math.max(this.scale, 1e-4);
    this.planet.uniforms.uDetailBoost.value = THREE.MathUtils.clamp((3.9 - dist) / 0.9, 0, 2);
    this.planet.update(time, dt, dist);
    this.sky?.update(dist);
    // Dissolve nearby clouds smoothly during low-orbit inspection or surface flight so they never block the lens.
    const cloudR = this.planet.uniforms.uCloudRadius.value;
    const autoFade = dist < cloudR + 0.42 ? THREE.MathUtils.clamp((cloudR + 0.42 - dist) / 0.42, 0, 1) * 0.16 : 0;
    this.planet.setCloudNearFade(Math.max(this.flightCloudFade, autoFade));
  }

  prerender(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    sharedRenderer = renderer;
    // Draw the shadow map once even while hidden, so the shadow-sampling programs exist early.
    if (this.root.visible || this.compiled === 'no') this.planet.renderShadows(renderer, scene);
    this.sky?.bindShadow();
    this.warmUp(renderer);
  }

  atmosphere(): AtmosphereSource | null {
    const u = this.planet.uniforms;
    if (u.uAtmoOn.value < 0.5 || !this.root.visible) return null;
    const k = this.reveal >= 1 ? 1 : formationPhase('atmosphere', this.reveal);
    if (k <= 0) return null;
    // World units: the body may also be shrunk by the formation's accretion.
    const s = u.uBodyScale.value;
    const a = this.atmo;
    a.sunDir = this.planet.uniforms.uSunDir.value;
    a.center.copy(u.uPlanetCenter.value);
    a.inner = u.uAtmoInner.value * s;
    a.outer = u.uAtmoOuter.value * s;
    a.betaR.copy(u.uBetaR.value).divideScalar(s);
    a.betaM.copy(u.uBetaM.value).divideScalar(s);
    a.scaleR = u.uScaleR.value * s;
    a.scaleM = u.uScaleM.value * s;
    a.intensity = k;
    return a;
  }

  emission(): BodyEmission | null {
    const p = this.params;
    // The molten protoplanet glows; finished lava worlds (and fissured ones) a little.
    const molten = this.reveal >= 1 ? 0 : 1 - formationPhase('cool', this.reveal);
    const resting = p.liquid === 'lava' ? 0.5 : p.volcanism > 0.3 ? 0.2 : 0;
    const k = Math.max(molten * 2.8, resting);
    if (k <= 0.001) return null;
    this.glow.intensity = k;
    return this.glow;
  }

  /**
   * Points of interest, in root-local coordinates for the CURRENT frame (the planet spins, clouds
   * drift and moons orbit, so call this each frame; `root.localToWorld(position)` gives world
   * space, the body's scale already applied). The returned array and objects are reused.
   */
  anchors(): BodyAnchor[] {
    const pv = this.planet;
    for (const d of this.anchorDefs) {
      const v = this.tmp.copy(d.local);
      if (d.frame === 'moon') {
        const m = pv.moonMeshes[d.moon ?? 0];
        if (m) m.getWorldPosition(v);
      } else {
        const node = d.frame === 'spin' ? pv.spin : d.frame === 'cloud' ? pv.cloudPivot : pv.tilt;
        v.applyMatrix4(node.matrixWorld);
      }
      this.root.worldToLocal(v);
      d.anchor.position[0] = v.x;
      d.anchor.position[1] = v.y;
      d.anchor.position[2] = v.z;
    }
    return this.anchorList;
  }

  inheritMotion(from: BodyView): void {
    if (from instanceof TerrestrialView) this.planet.inheritMotion(from.planet);
  }

  tourFocus(secondsAhead: number): THREE.Vector3 | undefined {
    const pv = this.planet;
    const axis = new THREE.Vector3(0, 1, 0);
    const sun = pv.uniforms.uSunDir.value;
    const best = new THREE.Vector3();
    let score = -Infinity;
    if (!this.sky) {
      // Follow a feature on the actual saved world. Prefer raking daylight
      // to noon and allow lit streets or magma to sit on the dusk line.
      for (const [kind, site] of Object.entries(this.landmarks)) {
        if (!site) continue;
        const v = this.tmp.fromArray(site.dir)
          .applyAxisAngle(axis, secondsAhead * this.params.spinSpeed * .35)
          .transformDirection(pv.spin.matrixWorld);
        const exposure = v.dot(sun);
        const luminous = kind === 'city' || kind === 'volcano' || kind === 'lava';
        if (exposure < (luminous ? -.24 : .12)) continue;
        const detail = kind === 'peak' || kind === 'ice' ? 0 :
          kind === 'forest' || kind === 'crater' ? .18 : .38;
        const value = detail - Math.abs(exposure - (luminous ? .03 : .58)) - .16*Math.abs(v.y);
        if (value > score) {
          score = value;
          best.copy(v);
        }
      }
      return Number.isFinite(score) ? best : undefined;
    }
    for (const site of this.sky.chart.islands) {
      const v = this.tmp.fromArray(site.dir)
        .applyAxisAngle(axis, secondsAhead * this.params.spinSpeed * .35)
        .transformDirection(pv.spin.matrixWorld);
      const weight = v.dot(sun) + 5.8 * site.radius + (site.streams > 0 ? .14 : 0);
      if (weight > score) {
        score = weight;
        best.copy(v);
      }
    }
    return best;
  }

  private buildAnchors(): void {
    const L = this.landmarks;
    const p = this.params;
    const defs: AnchorDef[] = [];
    const at = (topic: AnchorTopic, lm: Landmark | undefined, lift = 0.01, trait?: string): boolean => {
      if (!lm) return false;
      const r = lm.radius + lift;
      defs.push({ anchor: { topic, position: [0, 0, 0], trait }, frame: 'spin', local: new THREE.Vector3(lm.dir[0] * r, lm.dir[1] * r, lm.dir[2] * r) });
      return true;
    };
    const cloudR = this.planet.uniforms.uCloudRadius.value;
    const storm = (topic: AnchorTopic, trait?: string) => {
      const d = this.planet.greatStormDir;
      defs.push({ anchor: { topic, position: [0, 0, 0], trait }, frame: 'cloud', local: d.clone().multiplyScalar(cloudR) });
    };
    // Civilisation: the largest settlement (or the densest city district).
    if (p.civ > 0 || p.houses > 0.001 || p.city > 0.001) at('civilization', L.city ?? L.village);
    // Ecology: the densest forest (or alien grove, or a reef).
    at('ecology', L.forest ?? L.flora ?? (p.reefs > 0 ? L.reef : undefined));
    // Minerals: crystals, then the largest crater, then the highest peak.
    at('minerals', L.crystal ?? L.crater ?? L.peak);
    // Energy: a volcano or the lava sea, else a great storm, else the highest peak.
    if (!at('energy', L.volcano ?? L.lava)) {
      if (p.greatStorm > 0.001 || (p.cloudStyle === 'layer' && p.cloudCoverage > 0.25 && p.cloudStorms > 0.3)) storm('energy');
      else at('energy', L.peak);
    }
    for (const id of this.traits) {
      switch (id) {
        case 'skyfalls':
        case 'cloud_pines':
        case 'blossom_rain':
        case 'prism_roots':
        case 'sky_temples': {
          const site = this.sky?.chart.islands[id==='skyfalls' ? 0 : 1] ?? this.sky?.chart.islands[0];
          if (site) {
            const r = id==='prism_roots' ? site.base-site.depth*.86 : site.base+site.radius*(id==='skyfalls'? 0 : .44);
            at('trait',{dir:site.dir,radius:r,weight:site.radius},0,id);
          }
          break;
        }
        case 'rings': {
          const r = (p.ringInner + p.ringOuter) / 2;
          defs.push({ anchor: { topic: 'trait', position: [0, 0, 0], trait: id }, frame: 'tilt', local: new THREE.Vector3(r * 0.7071, 0, r * 0.7071) });
          break;
        }
        case 'twin_moons':
        case 'moon_swarm':
          if (this.planet.moonMeshes.length) defs.push({ anchor: { topic: 'trait', position: [0, 0, 0], trait: id }, frame: 'moon', local: new THREE.Vector3(), moon: 0 });
          break;
        case 'aurora':
          defs.push({ anchor: { topic: 'trait', position: [0, 0, 0], trait: id }, frame: 'spin', local: new THREE.Vector3(0, this.planet.oceanRadius * 1.12, 0) });
          break;
        case 'cyclone':
        case 'iris_clouds':
          storm('trait', id);
          break;
        case 'volcanoes':
          at('trait', L.volcano, 0.02, id);
          break;
        case 'crystals':
          at('trait', L.crystal, 0.02, id);
          break;
        case 'ruins':
          at('trait', L.ruin, 0.02, id);
          break;
        case 'ice_spires':
          at('trait', L.ice, 0.02, id);
          break;
        case 'glow_flora':
          at('trait', L.flora, 0.02, id);
          break;
        case 'biolume':
        case 'reefs':
          at('trait', L.reef, 0.005, id);
          break;
      }
    }
    this.anchorDefs = defs;
    this.anchorList.length = 0;
    for (const d of defs) this.anchorList.push(d.anchor);
  }

  dispose(): void {
    this.disposed = true;
    this.token.cancelled = true;
    this.root.removeFromParent();
    this.sky?.dispose();
    this.planet.dispose();
  }
}
