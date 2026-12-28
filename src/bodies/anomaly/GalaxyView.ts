import * as THREE from 'three';
import { Rng, mixSeed } from '../../core/rng';
import type { ViewOptions } from '../../cosmos/archetypes';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import type { QualityLevel } from '../../render/quality';
import type { BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { GalacticDisc, GALAXY_FRAG, GALAXY_VERT } from './GalacticDisc';
import type { GalaxyParams } from './params';
import { band, ease, smooth } from './reveal';
import { StarClusters } from './StarClusters';

const kind = { grand: 0, barred: 1, cartwheel: 2, tidal: 3 };
const TAU = Math.PI * 2;

/** The same logarithmic wave as the gas, with a spread in stellar age. */
function angle(p: GalaxyParams, r: number): number {
  return p.winding * Math.log(p.variant === 'tidal' ? (r+.16)/1.025 : (r+.09)/(.09+p.bar));
}

function population(p: GalaxyParams, n: number, near: boolean): StarClusters {
  const rng = new Rng(mixSeed(p.seed, near ? 0x2afb : 0x6ec2));
  const stars = new StarClusters(n, near ? p.activity : 0);
  const old = new THREE.Color(...p.bulge);
  const young = new THREE.Color(...p.disc);
  const tint = new THREE.Color();
  const white = new THREE.Color(1,.95,.91);
  for (let i = 0; i < n; i++) {
    const type = rng.next();
    let x, z, y, mature = false;
    if (p.variant === 'barred' && type < .13) {
      x = rng.range(-1,1) * p.bar;
      z = rng.normal(-.049*x,.042);
      y = rng.normal(0,.035);
      mature = true;
    } else if (p.variant === 'tidal' && type < .12) {
      const r = .195 * rng.next() ** .95;
      const phi = -3*Math.log(r+.05) + Math.PI * (i % 2) + rng.normal(0,.81);
      x = .865 + r * Math.cos(phi);
      z = r * Math.sin(phi);
      y = rng.normal(.018,.017);
      mature = r < .058;
    } else if (type < .32) {
      const r = rng.next() ** 1.41 * .85;
      const phi = rng.next() * TAU;
      x = r * Math.cos(phi);
      z = r * Math.sin(phi);
      y = rng.normal(0, .043 + (r < .24 ? .028 : 0.));
      mature = true;
    } else if (p.variant === 'cartwheel') {
      const phi = rng.next() * TAU;
      const r = rng.chance(.14) ? rng.normal(.25,.031) : rng.normal(.722,.045) - .032*Math.sin(phi);
      x = r * Math.cos(phi);
      z = r * Math.sin(phi);
      y = rng.normal(0,.021);
    } else {
      const r = rng.range(p.bar || .102,.926);
      const spread = rng.chance(.25) ? 1.16 : .194;
      const phi = angle(p,r) + (i % p.arms)*TAU/p.arms + rng.normal(0,spread);
      x = r * Math.cos(phi);
      z = r * Math.sin(phi);
      y = rng.normal(0,.025);
      mature = spread > .4;
    }
    const mag = rng.next() ** (near ? 16 : 8);
    tint.copy(mature ? old : young).lerp(white, rng.next()*.75);
    const hue = rng.next();
    if (!mature && hue < .065*p.activity) tint.setRGB(...p.knots);
    const gain = near ? .019 + 1.35*mag : .014 + .37*mag;
    tint.multiplyScalar(gain);
    stars.put(i,x,y*p.height,z,tint,(near ? .00122 : .00043)*(1.+mag*1.1));
  }
  if (near) {
    // Stable flare sites lie on a young arm, never in the old bulge.
    for (let i = 0; i < 21; i++) {
      const r = p.variant === 'cartwheel' ? .722 : .42 + .35 * ((i*.61803+.31) % 1);
      const a = p.variant === 'cartwheel' ? i*2.4 : angle(p,r) + (i % p.arms)*TAU/p.arms;
      stars.put(i,r*Math.cos(a),.016*Math.sin(i*2.63),r*Math.sin(a),tint.copy(white).lerp(young,.48),.00264);
    }
  }
  stars.points.name = near ? 'OpenClusters' : 'GalacticPopulation';
  if (near) stars.points.renderOrder = 2;
  // The generated samples are compact. Keep both draw ranges on the
  // same bound and avoid a JS pass over tens of thousands of points.
  stars.points.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(),1.13);
  return stars;
}

export class GalaxyView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready = Promise.resolve();
  readonly extent = 1.045;
  private readonly frame = new THREE.Group();
  private readonly disc = new THREE.Group();
  private readonly volume: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  private readonly field: GalacticDisc | null;
  private readonly diffuse: StarClusters;
  private readonly clusters: StarClusters;
  private readonly glow: BodyEmission;
  private readonly p: GalaxyParams;
  private readonly inv = new THREE.Matrix4();
  private readonly local = new THREE.Vector3();
  private readonly u: Record<string, THREE.IUniform>;
  private readonly tips: THREE.Vector3[] = [];
  private readonly pins: BodyAnchor[] = [];
  private assembly = 1;

  constructor(p: GalaxyParams, opts: ViewOptions & { traits: readonly string[] }) {
    this.root.name = 'Anomaly:galaxy';
    this.p = p;
    const small = opts.role === 'museum';
    const old = new THREE.Color(...p.bulge);
    const young = new THREE.Color(...p.disc);
    this.glow = { color: old.clone().lerp(young,.6), intensity: 1 };
    this.u = {
      uNoise: { value: acquireNoise3D() }, uOffset: { value: new THREE.Vector3(...p.offset) },
      uArms: { value: p.arms }, uWinding: { value: p.winding }, uBar: { value: p.bar }, uKind: { value: kind[p.variant] },
      uOld: { value: old }, uYoung: { value: young }, uHii: { value: new THREE.Color(...p.knots) },
      uActivity: { value: p.activity }, uDust: { value: p.dust }, uHeight: { value: p.height },
      uLight: { value: 1 }, uFront: { value: 1.32 }, uClock: { value: 0 },
      uColumns: { value: null }, uSteps: { value: 42 },
      uEye: { value: new THREE.Vector3() }, uPixel: { value: .001 },
    };
    this.field = small ? null : new GalacticDisc(this.u);
    const mat = new THREE.ShaderMaterial({
      name: 'GalacticVolume', defines: small ? { MINIATURE: 1 } : {},
      vertexShader: GALAXY_VERT, fragmentShader: GALAXY_FRAG, uniforms: this.u,
      side: THREE.BackSide, transparent: true, depthWrite: false, premultipliedAlpha: true,
    });
    this.volume = new THREE.Mesh(new THREE.BoxGeometry(2.38,.91,2.38), mat);
    this.volume.onBeforeRender = (renderer, _scene, camera) => {
      this.inv.copy(this.volume.matrixWorld).invert();
      this.u.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this.inv);
      const h = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
      this.u.uPixel.value = 2 / Math.max(1,h * camera.projectionMatrix.elements[5]);
    };
    this.diffuse = population(p, small ? 2304 : 69632,false);
    this.clusters = population(p, small ? 512 : 8192,true);
    this.disc.add(this.diffuse.points, this.volume, this.clusters.points);
    this.frame.add(this.disc);
    this.frame.rotation.set(p.tiltX,0,p.tiltZ,'ZXY');
    this.root.add(this.frame);
    const tip = (topic: BodyAnchor['topic'], r: number, phi: number, trait?: string) => {
      this.pins.push({ topic, position: [0,0,0], trait });
      this.tips.push(new THREE.Vector3(Math.cos(phi)*r,0,Math.sin(phi)*r));
    };
    tip('energy', 0,0);
    tip('scale',.814,angle(p,.814));
    tip('minerals',.52,angle(p,.52)-.68*Math.sign(p.winding)/p.arms);
    for (const id of opts.traits) {
      if (id === 'tidal_bridge') tip('trait',.865,0,id);
      else if (id === 'stellar_bar') tip('trait',p.bar*.86,0,id);
      else if (p.variant === 'cartwheel') tip('trait',.722,id === 'ringburst' ? .54 : 2.23,id);
      else {
        const r = id === 'starburst' ? .63 : .49;
        tip('trait',r,angle(p,r),id);
      }
    }
    this.setReveal(1);
    this.setQuality(opts.quality);
    this.update(0);
  }

  setScale(s: number): void { this.frame.scale.setScalar(s); }
  setSunDirection(): void {}
  atmosphere(): null { return null; }
  emission(): BodyEmission { return this.glow; }

  setReveal(t: number): void {
    this.frame.visible = t > .001;
    this.u.uFront.value = .073 + 1.235 * smooth(band(t,.09,.94));
    this.u.uLight.value = smooth(band(t,0,.21));
    this.assembly = ease(band(t,0,.94));
    this.disc.scale.setScalar(.34 + .66 * ease(band(t,0,.72)));
    this.diffuse.reveal(smooth(band(t,.38,.95)));
    this.clusters.reveal(smooth(band(t,.59,1.)));
    this.glow.intensity = this.u.uLight.value * 1.62;
  }

  setQuality(level: QualityLevel): void {
    this.field?.setSize(level === 'low' ? 768 : 1408);
    this.diffuse.setQuality(level);
    this.clusters.setQuality(level);
    this.u.uSteps.value = level === 'low' ? 22 : level === 'medium' ? 41 : 78;
  }

  update(time: number): void {
    this.u.uClock.value = time;
    this.clusters.points.material.uniforms.uTime.value = time;
    this.disc.rotation.y = this.p.phase + Math.sign(this.p.winding) * (this.p.spin * time - 1.42*(1-this.assembly));
  }

  prerender(renderer: THREE.WebGLRenderer): void { this.field?.render(renderer); }

  orbitalPlane(normal: THREE.Vector3): number {
    this.disc.updateWorldMatrix(true,false);
    normal.set(0,1,0).transformDirection(this.disc.matrixWorld);
    return this.extent;
  }

  anchors(): BodyAnchor[] {
    this.disc.updateWorldMatrix(true,false);
    this.inv.copy(this.root.matrixWorld).invert().multiply(this.disc.matrixWorld);
    this.pins.forEach((pin,i) => this.local.copy(this.tips[i]).applyMatrix4(this.inv).toArray(pin.position));
    return this.pins;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.volume.material.dispose();
    this.volume.geometry.dispose();
    this.field?.dispose();
    this.diffuse.dispose();
    this.clusters.dispose();
    releaseNoise3D();
  }
}
