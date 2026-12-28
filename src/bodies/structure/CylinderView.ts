import * as THREE from 'three';
import type { ViewOptions } from '../../cosmos/archetypes';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import { SunShadow, SHADOW_LAYER } from '../../render/SunShadow';
import type { QualityLevel } from '../../render/quality';
import type { BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { smooth, studioUniforms } from './common';
import { bridgeGeometry, cabinBands, cylinderHull, districts, groves, sunWing, trainGeometry } from './cylinderGeometry';
import { BAND_FRAG, BAND_VERT, GLASS_FRAG, GLASS_VERT, GROVE_FRAG, GROVE_VERT, HULL_FRAG, TOWER_FRAG, TOWER_VERT } from './cylinderMaterials';
import { KIT_VERT } from './glsl';
import { type CylinderRender, structureExtent } from './params';

/**
 * A rotating colony rather than a sun-centred system. The gardens, axial
 * transit and end portals are real geometry in the same rotating frame.
 * The two bearings of the paired variant join a non-rotating yoke.
 */
export class CylinderView implements BodyView {
  readonly family = 'structure' as const;
  readonly root = new THREE.Group();
  readonly ready = Promise.resolve();
  readonly extent: number;
  readonly cabin: THREE.Group;
  private readonly frame = new THREE.Group();
  private readonly drums: THREE.Group[] = [];
  private readonly trains: THREE.Mesh[] = [];
  private readonly wings: THREE.Mesh[] = [];
  private readonly owned: { dispose(): void }[] = [];
  private readonly buildings?: THREE.InstancedBufferGeometry;
  private readonly forest?: THREE.InstancedBufferGeometry;
  private readonly blocks: THREE.InstancedMesh[] = [];
  private treeLimit = 0;
  private shadow: SunShadow | null = null;
  private shadowSize = 768;
  private readonly u: Record<string,THREE.IUniform>;
  private readonly glow: BodyEmission;
  private readonly pins: BodyAnchor[] = [];
  private readonly tips: Array<{ node: THREE.Object3D; local: THREE.Vector3 }> = [];
  private readonly tmp = new THREE.Vector3();
  private readonly inv = new THREE.Matrix4();
  private readonly hero: boolean;
  private unfold = 1;
  private opening = 1;

  constructor(readonly r: CylinderRender, traits: readonly string[], opts: ViewOptions) {
    this.root.name = 'Structure:cylinder';
    this.extent = structureExtent(r);
    this.hero = opts.role === 'hero';
    this.root.add(this.frame);
    this.frame.rotation.set(.096,r.yaw,r.roll,'YXZ');
    this.glow = { color: new THREE.Color(r.palette.glow), intensity: .71 };
    this.u = {
      ...studioUniforms(opts,r.palette,new THREE.Color(1,.914,.773)),
      uGlowAmt: { value: 1 }, uFade: { value: 1 }, uRibs: { value: r.ribs },
      uRadius: { value: r.radius }, uHalf: { value: r.half },
      uWeatherNoise: { value: acquireNoise3D() }, uNoiseOff: { value: new THREE.Vector3(...r.noiseOff) },
      uRivers: { value: r.rivers }, uLife: { value: r.life }, uCities: { value: r.cities },
      uRaised: { value: 1 }, uAngle: { value: new THREE.Vector2(r.aperture,Math.PI*2/r.sectors) },
      uSunDepth: { value: null }, uSolarView: { value: new THREE.Matrix4() },
    };
    const surface = (name: string, vertexShader: string, fragmentShader: string, transparent = false) => {
      const mat = new THREE.ShaderMaterial({
        name, uniforms: this.u, vertexShader, fragmentShader, side: THREE.DoubleSide,
        transparent, depthWrite: !transparent, forceSinglePass: true,
      });
      this.owned.push(mat);
      return mat;
    };
    const kit = surface('CabinMetal',KIT_VERT,HULL_FRAG);
    const garden = surface('RiverValley',BAND_VERT,BAND_FRAG);
    const cover = surface('Skylights',GLASS_VERT,GLASS_FRAG,true);
    const tower = this.hero ? surface('RadialCity',TOWER_VERT,TOWER_FRAG) : null;
    const trees = this.hero ? surface('GardenGroves',GROVE_VERT,GROVE_FRAG) : null;
    if (this.hero) {
      for (const mat of [kit,garden,tower!]) mat.defines.CABIN_SHADOW = 1;
    }
    const hull = cylinderHull(r,this.hero);
    const land = cabinBands(r,this.hero);
    const glass = new THREE.CylinderGeometry(r.radius*1.007,r.radius*1.007,r.half*2,this.hero ? 96 : 42,1,true);
    const train = trainGeometry();
    this.owned.push(hull,land,glass,train);
    if (this.hero) {
      this.buildings = districts(r);
      this.forest = groves(r);
      this.owned.push(this.buildings,this.forest);
    }
    // The sun pass uses a depth-only override material, which has no
    // tower attributes. Share an instanced set of simple occluders.
    const block = this.buildings ? new THREE.BoxGeometry(1,1,1) : null;
    if (block) this.owned.push(block);
    const attach = (name: string, parent: THREE.Group, geo: THREE.BufferGeometry, mat = kit) => {
      const m = new THREE.Mesh(geo,mat);
      m.name = name;
      if (this.hero && mat === kit) m.layers.enable(SHADOW_LAYER);
      parent.add(m);
      return m;
    };
    for (let i = 0; i < (r.offset ? 2 : 1); i++) {
      const drum = new THREE.Group();
      drum.name = i ? 'AftDrum' : 'HabitatDrum';
      this.frame.add(drum);
      this.drums.push(drum);
      attach('RibbedHull',drum,hull);
      attach('HabitatFloor',drum,land,garden);
      if (this.buildings && tower && block) {
        attach('Districts',drum,this.buildings,tower);
        const layout = this.buildings.getAttribute('aLayout');
        const size = this.buildings.getAttribute('aSize');
        const shade = new THREE.InstancedMesh(block,kit,layout.count);
        shade.name = 'DistrictShadows';
        shade.layers.set(SHADOW_LAYER);
        if (i > 0) shade.instanceMatrix = this.blocks[0].instanceMatrix;
        else {
          const model = new THREE.Matrix4();
          for (let j = 0; j < layout.count; j++) {
            const a = layout.getX(j), h = layout.getZ(j);
            const ca = Math.cos(a), sa = Math.sin(a);
            const d = r.radius*.989-h*.5;
            const w = size.getX(j)*.88, z = size.getY(j)*.88;
            model.set(sa*w,-ca*h,0,ca*d, 0,0,z,layout.getY(j), -ca*w,-sa*h,0,sa*d, 0,0,0,1);
            shade.setMatrixAt(j,model);
          }
        }
        shade.boundingSphere = this.buildings.boundingSphere;
        this.blocks.push(shade);
        this.owned.push(shade);
        drum.add(shade);
      }
      if (this.forest && trees) attach('RiverGroves',drum,this.forest,trees);
      attach('RoofGlass',drum,glass,cover).renderOrder = 3;
      for (const s of [-1,1]) {
        const car = attach('AxialTrain',drum,train);
        car.position.x = r.radius*.164*s;
        car.scale.setScalar(r.radius);
        this.trains.push(car);
      }
    }
    this.cabin = this.drums[0];
    if (r.offset) {
      const bridge = bridgeGeometry(r);
      this.owned.push(bridge);
      attach('TransferBridge',this.frame,bridge);
    }
    if (r.wing) {
      const wing = sunWing(r);
      this.owned.push(wing);
      for (const s of [-1,1]) {
        const mesh = attach('Heliostat',this.cabin,wing);
        mesh.position.x = s*r.radius*1.052;
        this.wings.push(mesh);
      }
    }
    const tip = (topic: BodyAnchor['topic'],node: THREE.Object3D,x: number,y: number,z: number,trait?: string) => {
      this.pins.push({ topic, position: [0,0,0], trait });
      this.tips.push({ node, local: new THREE.Vector3(x,y,z) });
    };
    tip('scale',this.cabin,0,r.half+.11,0);
    tip('energy',this.cabin,0,0,0);
    tip('ecology',this.cabin,r.radius,0,0);
    tip('civilization',this.cabin,0,-r.half-.16,0);
    for (const id of traits) {
      if (id === 'axial_rail') tip('trait',this.trains[0],0,0,0,id);
      if (id === 'counterspin' && this.drums[1]) tip('trait',this.drums[1],0,r.half,0,id);
      if (id === 'sun_wings' && this.wings[0]) tip('trait',this.wings[0],r.wing*.79,0,0,id);
      if (id === 'biosphere') tip('trait',this.cabin,r.radius,-r.half*.31,0,id);
      if (id === 'cities') {
        const a = .79*Math.PI*r.aperture/r.sectors;
        tip('trait',this.cabin,r.radius*Math.cos(a)*.94,r.half*.51,r.radius*Math.sin(a)*.94,id);
      }
    }
    this.setQuality(opts.quality);
    this.setReveal(1);
    this.update(0);
  }

  setReveal(t: number): void {
    this.frame.visible = t > .001;
    this.unfold = smooth(.19,.87,t);
    this.opening = smooth(.36,.93,t);
    const width = .035+.965*smooth(.03,.62,t);
    const length = .074+.926*this.unfold;
    for (let i = 0; i < this.drums.length; i++) {
      const d = this.drums[i];
      d.scale.set(width,length,width);
      d.position.x = this.r.offset*width*(i===0 ? -1 : 1);
    }
    const bridge = this.frame.getObjectByName('TransferBridge');
    if (bridge) bridge.scale.set(width,length,width);
    this.u.uReveal.value = t;
    this.u.uFade.value = smooth(.0,.29,t);
    this.u.uGlowAmt.value = smooth(.37,.83,t);
    this.u.uStarPower.value = .15 + .53 * this.u.uGlowAmt.value;
    this.u.uRaised.value = smooth(.55,1.,t);
    for (const shade of this.blocks) shade.visible = t>.88;
    this.glow.intensity = this.u.uGlowAmt.value*.71;
  }

  setQuality(level: QualityLevel): void {
    this.u.uDetail.value = this.hero && level !== 'low' ? 1 : 0;
    this.shadowSize = level === 'high' ? 1280 : level === 'medium' ? 832 : 512;
    if (this.forest) {
      const keep = level === 'high' ? 1 : level === 'medium' ? .62 : .29;
      this.forest.instanceCount = this.treeLimit = Math.floor(this.forest.getAttribute('aGrove').count*keep);
    }
    if (this.buildings) {
      const fraction = level === 'high' ? 1 : level === 'medium' ? .76 : .46;
      this.buildings.instanceCount = Math.floor(this.buildings.getAttribute('aLayout').count*fraction);
      for (const shade of this.blocks) shade.count = this.buildings.instanceCount;
    }
  }

  setScale(s: number): void {
    this.u.uScale.value = s;
    this.frame.scale.setScalar(s);
  }

  setSunDirection(dir: THREE.Vector3): void { this.u.uSunDir.value.copy(dir); }

  update(time: number, _dt?: number, camera?: THREE.PerspectiveCamera): void {
    const r = this.r;
    this.u.uTime.value = time;
    this.root.getWorldPosition(this.u.uStarPos.value);
    if (camera && this.forest) {
      const d = camera.position.distanceTo(this.u.uStarPos.value)/Math.max(.0001,this.u.uScale.value);
      this.forest.instanceCount = Math.floor(this.treeLimit*(1.-smooth(1.03,2.51,d)));
    }
    for (let i = 0; i < this.drums.length; i++) {
      const sense = i ? -1 : 1;
      this.drums[i].rotation.y = r.phase + (time*r.spin + (1.-this.unfold)*1.36)*sense;
    }
    for (let i = 0; i < this.trains.length; i++) {
      const t = time*.48 + i*2.29 + r.phase;
      const car = this.trains[i];
      car.position.y = Math.sin(t)*(r.half - r.radius*.38);
    }
    for (let i = 0; i < this.wings.length; i++) {
      const w = this.wings[i];
      w.rotation.y = Math.PI*(1-i) + (1.-this.opening)*1.48 + this.opening*(.18+.13*Math.sin(time*.276));
    }
  }

  prerender(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (!this.hero) return;
    const shadow = this.shadow ??= new SunShadow(this.shadowSize);
    shadow.setSize(this.shadowSize);
    const s = this.frame.getWorldScale(this.tmp).x;
    shadow.render(renderer,scene,this.frame.getWorldPosition(this.tmp),this.u.uSunDir.value,s*this.extent*1.09,s);
    this.u.uSunDepth.value = shadow.texture;
    this.u.uSolarView.value = shadow.matrix;
  }

  anchors(): BodyAnchor[] {
    this.root.updateWorldMatrix(true,true);
    this.inv.copy(this.root.matrixWorld).invert();
    this.tips.forEach(({ node,local },i) => this.tmp.copy(local).applyMatrix4(node.matrixWorld)
      .applyMatrix4(this.inv).toArray(this.pins[i].position));
    return this.pins;
  }

  atmosphere(): null { return null; }
  emission(): BodyEmission { return this.glow; }

  dispose(): void {
    this.root.removeFromParent();
    for (const item of this.owned) item.dispose();
    this.shadow?.dispose();
    releaseNoise3D();
  }
}
