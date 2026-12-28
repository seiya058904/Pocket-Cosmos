import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { effectiveHeightScale, type PlanetParams } from '../../planet/params';
import type { PlanetView, SurfaceProbe } from '../../render/PlanetView';
import { SHADOW_LAYER } from '../../render/SunShadow';
import type { QualityLevel } from '../../render/quality';
import { type SkyChart, skyRadius } from './skyChart';
import { skyGeometry } from './skyGeometry';
import { CRAG_FRAG, CRAG_VERT, FLOW_FRAG, FLOW_VERT, MIST_FRAG, MIST_VERT } from './skyShaders';

/** The second habitable level of a terrestrial world. Retains the actual
 * saved island sites even when viewed at the scale of a museum miniature. */
export class SkyIsles {
  readonly root = new THREE.Group();
  readonly radius: number;
  readonly ready: Promise<void>;
  private disposed = false;
  private forest?: THREE.InstancedMesh;
  private readonly stone: THREE.ShaderMaterial;
  private spray?: THREE.Points;
  private readonly owned: {dispose():void}[] = [];
  private readonly screen = new THREE.Vector2();
  private readonly grow = { value: 1 };
  private readonly pixel = { value: 720 };
  private treeCount = 0;
  private mistCount = 0;
  private quality: QualityLevel;

  constructor(readonly chart: SkyChart, p: PlanetParams, private readonly planet: PlanetView,
    private readonly detail: boolean, quality: QualityLevel) {
    this.root.name = 'SkyIsles';
    this.radius = skyRadius(chart);
    this.quality = quality;
    const bloom = chart.style==='blossom_falls';
    const opal = chart.style==='opal_roots';
    const uniforms = {
      ...planet.uniforms, uSprout: this.grow, uPixels: this.pixel,
      uStone: { value: new THREE.Color(p.cRock) },
      uGrass: { value: new THREE.Color(p.cGrass) },
      uLeaf: { value: new THREE.Color(bloom ? '#ba395f' : '#11473e') },
      uCrown: { value: new THREE.Color(bloom ? '#ffbbca' : opal ? '#7bfeff' : '#94cc54') },
      uGlass: { value: new THREE.Color(opal ? '#ba50ff' : '#6aadb4') },
      uSpring: { value: new THREE.Color(opal ? '#39bcee' : '#2de8cd') },
      uMagic: { value: +opal },
    };
    const stone = this.stone = new THREE.ShaderMaterial({
      name: 'BasaltGardens', uniforms, vertexShader: CRAG_VERT, fragmentShader: CRAG_FRAG,
    });
    const stream = new THREE.ShaderMaterial({
      name: 'SkyRivers', uniforms, vertexShader: FLOW_VERT, fragmentShader: FLOW_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    });
    const sea = 1+p.seaLevel*effectiveHeightScale(p);
    this.owned.push(stone,stream);
    planet.spin.add(this.root);
    planet.shadowReach = Math.max(this.radius,planet.shadowReach);
    this.ready = this.assemble(sea,stream);
  }

  private async assemble(sea: number, stream: THREE.ShaderMaterial): Promise<void> {
    const built = await skyGeometry(this.chart,sea,this.detail,this.stone,()=>this.disposed);
    if (!built || this.disposed) return;
    const { mass, crags, forest, temples, water, mist } = built;
    const uniforms = this.stone.uniforms;
    this.owned.push(water);
    this.forest = forest;
    this.treeCount = forest.count;
    forest.name = 'Canopy';
    mass.name = 'SkyCliffs';
    crags.name = 'HangingRoots';
    if (temples) temples.name = 'HighTemples';
    for (const mesh of [mass,crags,forest,temples]) {
      if (!mesh) continue;
      if (this.detail) mesh.layers.enable(SHADOW_LAYER);
      this.root.add(mesh);
      this.owned.push(mesh.geometry);
      if (mesh instanceof THREE.InstancedMesh) this.owned.push(mesh);
    }
    const waterfall = new THREE.Mesh(water,stream);
    waterfall.name = 'SkyRivers';
    waterfall.renderOrder = 2;
    this.root.add(waterfall);
    this.mistCount = mist?.getAttribute('position').count ?? 0;
    if (mist && this.mistCount) {
      const mat = new THREE.ShaderMaterial({
        name: 'CascadeMist', uniforms, vertexShader: MIST_VERT, fragmentShader: MIST_FRAG,
        transparent: true, depthWrite: false,
      });
      const spray = this.spray = new THREE.Points(mist,mat);
      spray.renderOrder = 3;
      spray.name = 'MistAndPetals';
      spray.frustumCulled = false;
      spray.onBeforeRender = renderer => {
        this.pixel.value = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(this.screen).y;
      };
      this.owned.push(mist,mat);
      this.root.add(spray);
    }
    this.setQuality(this.quality);
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
    if (this.detail && this.forest) this.forest.count = Math.round(this.treeCount*(level==='low' ? .48 : level==='medium' ? .78 : 1));
  }

  setReveal(t: number): void {
    this.root.visible = t>.4;
    this.root.scale.setScalar(.697+.303*smoothstep(.4,.827,t));
    this.grow.value = smoothstep(.67,.96,t);
  }

  update(distance: number): void {
    if (!this.spray) return;
    const frac = (1.-smoothstep(1.72,4.83,distance))*(this.quality==='low' ? .33 : this.quality==='medium' ? .7 : 1);
    this.spray.geometry.setDrawRange(0,Math.floor(this.mistCount*frac));
  }

  shadowProbes(enabled: boolean): SurfaceProbe[] {
    if (!this.detail || enabled === !!this.stone.defines.SKY_SHADOW) return [];
    const probes: SurfaceProbe[] = [];
    const variant: Record<string, number> = enabled ? { SKY_SHADOW: 1 } : {};
    const seen = new Set<boolean>();
    for (const mesh of this.root.children) {
      if (!(mesh instanceof THREE.Mesh) || mesh.material !== this.stone) continue;
      const instanced = mesh instanceof THREE.InstancedMesh;
      if (seen.has(instanced)) continue;
      seen.add(instanced);
      probes.push({ mesh, mat: this.stone, variant });
    }
    return probes;
  }

  /** A depth comparison sampler needs an allocated, rendered map even
   * while the hero is invisible. Mirrors PlanetView's late activation. */
  bindShadow(): void {
    const enabled = this.detail && this.planet.uniforms.uShadowMap.value !== null;
    if (enabled === !!this.stone.defines.SKY_SHADOW) return;
    if (enabled) this.stone.defines.SKY_SHADOW = 1;
    else delete this.stone.defines.SKY_SHADOW;
    this.stone.needsUpdate = true;
  }

  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    for (const x of this.owned) x.dispose();
  }
}
