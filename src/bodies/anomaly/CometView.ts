import * as THREE from 'three';
import { Rng, mixSeed } from '../../core/rng';
import type { ViewOptions } from '../../cosmos/archetypes';
import { SunShadow, SHADOW_LAYER } from '../../render/SunShadow';
import { acquireCellular } from '../../render/cellular';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import type { QualityLevel } from '../../render/quality';
import type { BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { nucleusGeometry, ROCK_VERT, ROCK_FRAG } from './CometNucleus';
import { dustGeometry, jetGeometry, streamerGeometry, DUST_FRAG, DUST_VERT, JET_FRAG, JET_VERT, TAIL_FRAG, TAIL_VERT } from './CometTail';
import type { CometParams } from './params';
import { band, ease, smooth } from './reveal';

// An attenuated Gaussian around the rotating nucleus. The BackSide sphere is
// drawn at its actual depth, including when the camera is inside the gas.
const COMA_VERT = /* glsl */ `
varying vec3 vPoint;
void main() {
  vPoint = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}
`;
const COMA_FRAG = /* glsl */ `
uniform vec3 uEye;
uniform vec3 uGas;
uniform float uOn;
uniform float uTime;
uniform highp sampler3D uNoise;
varying vec3 vPoint;
void main() {
  vec3 dir = normalize(vPoint - uEye);
  float t = max(0., dot(-uEye, dir));
  vec3 p = uEye + dir * t;
  float d2 = dot(p,p);
  vec4 n = texture(uNoise,p*.48 + .13);
  float shell = sqrt(d2) - .49 + n.r * .038;
  float ion = .81 * exp(-d2*6.) + .165 * exp(-d2*2.42) + .17 * exp(-41. * shell * shell);
  float flutter = .5 + .5 * sin(26. * shell - uTime * 1.3 + 2.8 * n.b);
  float density = (.88 + .14*flutter + .34*(n.r-.5)) * (1. - smoothstep(.84,1.82,d2));
  gl_FragColor = vec4(uGas * (uOn * ion * density),0.);
}
`;

export class CometView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready = Promise.resolve();
  readonly extent = 2.17;
  private readonly nucleus = new THREE.Group();
  private readonly wind = new THREE.Group();
  private readonly frame = new THREE.Group();
  private readonly chips: THREE.Mesh[] = [];
  private shadow: SunShadow | null = null;
  private shadowSize = 768;
  private readonly geometry: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly dust: THREE.BufferGeometry;
  private readonly streamers: THREE.InstancedBufferGeometry;
  private readonly eye = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly inv = new THREE.Matrix4();
  private readonly tmp = new THREE.Vector3();
  private readonly key = new THREE.Vector3(.62,.3,.72).normalize();
  private readonly sunlight = this.key.clone();
  private readonly anchorsOut: BodyAnchor[] = [];
  private readonly tips: Array<{ node: THREE.Object3D; local: THREE.Vector3 }> = [];
  private readonly glow: BodyEmission;
  private readonly museum: boolean;
  private readonly p: CometParams;
  private readonly u: Record<string, THREE.IUniform>;

  constructor(p: CometParams, opts: ViewOptions & { traits: readonly string[] }) {
    this.p = p;
    this.museum = opts.role === 'museum';
    this.root.name = 'Anomaly:comet';
    this.root.add(this.frame);
    this.frame.add(this.wind, this.nucleus);
    const rng = new Rng(mixSeed(p.seed, 0xbca24));
    const gas = new THREE.Color(...p.gas);
    this.glow = { color: gas, intensity: 1 };
    this.u = {
      uNoise: { value: acquireNoise3D() }, uCells: { value: acquireCellular() },
      uSun: { value: this.sunlight }, uGas: { value: gas },
      uDust: { value: new THREE.Color(...p.dust) }, uIon: { value: new THREE.Color(...p.ion) },
      uOn: { value: 1 }, uExtend: { value: 1 }, uConfine: { value: 1 }, uTime: { value: 0 },
      uIce: { value: p.ice }, uLength: { value: p.tail }, uBend: { value: p.bend }, uFan: { value: p.fan },
      uEye: { value: this.eye }, uFootprint: { value: .001 },
    };
    const solid = new THREE.ShaderMaterial({
      name: 'CometIce', uniforms: this.u, vertexShader: ROCK_VERT, fragmentShader: ROCK_FRAG,
    });
    const { geometry, vents } = nucleusGeometry(p, this.museum);
    this.geometry.push(geometry);
    this.materials.push(solid);
    const rock = new THREE.Mesh(geometry, solid);
    rock.name = 'CometNucleus';
    if (!this.museum) {
      rock.layers.enable(SHADOW_LAYER);
      solid.defines.COMET_SHADOW = 1;
      this.u.uSunDepth = { value: null };
      this.u.uSolarView = { value: new THREE.Matrix4() };
    }
    this.nucleus.add(rock);
    if (p.fragments.length) {
      const chipGeo = new THREE.IcosahedronGeometry(1, this.museum ? 0 : 1);
      const pos = chipGeo.getAttribute('position');
      chipGeo.setAttribute('aPit', new THREE.Float32BufferAttribute(new Float32Array(pos.count),1));
      this.geometry.push(chipGeo);
      for (const fragment of p.fragments) {
        const chip = new THREE.Mesh(chipGeo, solid);
        chip.position.set(...fragment.offset);
        chip.scale.set(1.25,.63,.81).multiplyScalar(fragment.size);
        this.wind.add(chip);
        this.chips.push(chip);
      }
    }
    const addGlow = (name: string, geo: THREE.BufferGeometry, vert: string, frag: string, parent: THREE.Group, points = false) => {
      const mat = new THREE.ShaderMaterial({
        name, uniforms: this.u, vertexShader: vert, fragmentShader: frag,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
        side: THREE.DoubleSide, forceSinglePass: true,
      });
      const mesh = points ? new THREE.Points(geo, mat) : new THREE.Mesh(geo, mat);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.materials.push(mat);
      this.geometry.push(geo);
      parent.add(mesh);
      return mesh;
    };
    const coma = addGlow('Coma',new THREE.IcosahedronGeometry(1.41,3), COMA_VERT, COMA_FRAG, this.wind);
    coma.material.side = THREE.BackSide;
    this.streamers = streamerGeometry(p, rng, this.museum);
    this.dust = dustGeometry(rng, this.museum ? 1250 : 28672);
    addGlow('SolarWind',this.streamers, TAIL_VERT, TAIL_FRAG, this.wind);
    addGlow('CometDust',this.dust, DUST_VERT, DUST_FRAG, this.wind, true);
    if (vents.length) addGlow('Outgassing',jetGeometry(vents,rng,this.museum),JET_VERT,JET_FRAG,this.nucleus);
    // Compute the pixel footprint before *any* additive component is drawn.
    rock.onBeforeRender = (renderer, _scene, camera) => {
      const height = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
      this.u.uFootprint.value = 2 / Math.max(1, height * camera.projectionMatrix.elements[5]);
    };
    const add = (topic: BodyAnchor['topic'], node: THREE.Object3D, local: THREE.Vector3, trait?: string) => {
      this.tips.push({ node, local });
      this.anchorsOut.push({ topic, trait, position: [0,0,0] });
    };
    add('scale', this.nucleus, new THREE.Vector3(p.axes[0], 0,0));
    add('minerals', this.nucleus, new THREE.Vector3(-p.axes[0]*.48, p.axes[1]*.86,0));
    add('energy', this.wind, new THREE.Vector3(1.38, .27 * p.bend,0));
    for (const id of opts.traits) {
      if (id === 'double_lobe') add('trait', this.nucleus, new THREE.Vector3(.09,.06,0), id);
      if (id === 'comet_train' && this.chips.length) add('trait', this.chips[0], new THREE.Vector3(), id);
      if (id === 'ice_geysers' && vents.length) add('trait', this.nucleus, vents[0].center.clone(), id);
      if (id === 'ion_tail') add('trait', this.wind, new THREE.Vector3(p.tail * .51,0,0), id);
    }
    this.setQuality(opts.quality);
    this.setReveal(1);
  }

  setReveal(t: number): void {
    this.frame.visible = t > .001;
    this.nucleus.scale.setScalar(.02 + .98 * ease(band(t,0,.49)));
    this.u.uOn.value = smooth(band(t,.22,.51));
    this.u.uExtend.value = .001 + .999 * ease(band(t,.26,.96));
    this.glow.intensity = this.u.uOn.value * 1.37;
    this.chips.forEach((chip,i) => {
      const k = smooth(band(t,.35+.029*i,.61+.029*i));
      chip.visible = k > .001;
      chip.scale.set(1.25,.63,.81).multiplyScalar(this.p.fragments[i].size * k);
    });
  }

  setScale(s: number): void { this.frame.scale.setScalar(s); }

  setContainment(radius: number | null): void {
    const k = radius == null ? 1 : THREE.MathUtils.clamp(radius / (this.p.tail * 1.17), .17, 1);
    this.u.uConfine.value = k;
    this.chips.forEach((chip,i) => {
      chip.position.set(...this.p.fragments[i].offset);
      // Keep the inner fragment outside the ice even when the tail folds
      // into a collection sphere. The streamer's origin uses the same map.
      chip.position.x = .84 + (chip.position.x - .84) * k;
    });
  }

  setSunDirection(dir: THREE.Vector3): void { this.key.copy(dir).normalize(); }

  setQuality(level: QualityLevel): void {
    this.shadowSize = level === 'low' ? 384 : level === 'medium' ? 640 : 1024;
    const fraction = this.museum || level === 'low' ? .48 : level === 'medium' ? .74 : 1;
    this.dust.setDrawRange(0, Math.floor(this.dust.getAttribute('position').count * fraction));
    this.streamers.instanceCount = Math.max(2 + this.chips.length, Math.floor(this.streamers.getAttribute('aStart').count * fraction));
  }

  update(time: number, _dt: number, camera: THREE.PerspectiveCamera): void {
    this.u.uTime.value = time;
    this.nucleus.rotation.set(this.p.phase + time * this.p.spin, time * this.p.spin * .43, this.p.tilt, 'ZXY');
    // The museum's frontal studio lamp would hide both tails behind
    // the nucleus. Ease toward a three-quarter key as the orb closes.
    const sealed = 1 - THREE.MathUtils.smoothstep(this.u.uConfine.value,.64,1);
    this.sunlight.copy(this.key);
    if (sealed > 0) {
      this.tmp.set(.91,.26,.27).transformDirection(camera.matrixWorld);
      this.sunlight.lerp(this.tmp,sealed).normalize();
      this.root.updateWorldMatrix(true,false);
      this.frame.position.copy(this.sunlight).transformDirection(this.inv.copy(this.root.matrixWorld).invert())
        .multiplyScalar(sealed * .51 * this.frame.scale.x);
    } else this.frame.position.setScalar(0);
    this.frame.updateWorldMatrix(true,false);
    this.x.copy(this.sunlight).negate().transformDirection(this.inv.copy(this.frame.matrixWorld).invert());
    this.y.set(0,1,0);
    if (Math.abs(this.x.y) > .997) this.y.set(0,0,1);
    this.z.crossVectors(this.x, this.y).normalize();
    this.y.crossVectors(this.z, this.x);
    this.wind.quaternion.setFromRotationMatrix(this.inv.makeBasis(this.x, this.y, this.z));
    this.wind.updateWorldMatrix(false,false);
    this.eye.copy(camera.position).applyMatrix4(this.inv.copy(this.wind.matrixWorld).invert());
    for (let i = 0; i < this.chips.length; i++) {
      const a = time * this.p.fragments[i].speed;
      this.chips[i].rotation.set(a, i*2.41 + a*.63, .4*i);
    }
  }

  prerender(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (this.museum) return;
    const shadow = this.shadow ??= new SunShadow(this.shadowSize);
    shadow.setSize(this.shadowSize);
    const s = this.nucleus.getWorldScale(this.tmp).x;
    shadow.render(renderer, scene, this.frame.getWorldPosition(this.tmp), this.sunlight, s * 1.08, s);
    this.u.uSunDepth.value = shadow.texture;
    this.u.uSolarView.value = shadow.matrix;
  }

  anchors(): BodyAnchor[] {
    this.root.updateWorldMatrix(true,true);
    this.inv.copy(this.root.matrixWorld).invert();
    this.tips.forEach(({ node,local },i) => {
      this.tmp.copy(local).applyMatrix4(node.matrixWorld).applyMatrix4(this.inv).toArray(this.anchorsOut[i].position);
    });
    return this.anchorsOut;
  }

  atmosphere(): null { return null; }
  emission(): BodyEmission { return this.glow; }

  dispose(): void {
    this.root.removeFromParent();
    this.shadow?.dispose();
    this.geometry.forEach(g => g.dispose());
    this.materials.forEach(m => m.dispose());
    releaseNoise3D();
  }
}
