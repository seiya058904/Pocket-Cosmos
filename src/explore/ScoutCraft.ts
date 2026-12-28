import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHADOW_LAYER } from '../render/SunShadow';
import { IonWake } from './IonWake';

/**
 * Original Pocket Cosmos procedural Observatory Scout Skiff (观星勘探艇):
 * ivory porcelain fuselage, brushed-brass astrolabe ring & wing spars, sapphire canopy,
 * twin amber-cyan HDR ion thrusters and five continuous ion and wingtip trails.
 * Local coordinates: +Z forward, +Y up, +X left (fits Three's lookAt / basis convention).
 */
export class ScoutCraft {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly wake = new IonWake();

  private readonly gyroRing: THREE.Mesh;
  private readonly thrusterMat: THREE.MeshBasicMaterial;
  private readonly beaconMat: THREE.MeshBasicMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(castShadow = true) {
    this.root.name = 'ObservatoryScoutCraft';
    this.root.add(this.body);

    const ceramic = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xfff7e8, emissive: 0x292030,
      roughness: 0.34,
      metalness: 0.14,
    }));
    const brass = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xffce75, emissive: 0x4c2b13,
      roughness: 0.26,
      metalness: 0.68,
    }));
    const slate = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x26314c,
      roughness: 0.42,
      metalness: 0.52,
    }));
    const canopy = this.trackMat(new THREE.ShaderMaterial({
      name: 'ScoutCanopy',
      vertexShader: /* glsl */ `
        varying vec3 vGlass;
        varying vec3 vPos;
        void main(){
          vec4 p = modelViewMatrix*vec4(position,1.);
          vPos = p.xyz;
          vGlass = normalMatrix*normal;
          gl_Position = projectionMatrix*p;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vGlass;
        varying vec3 vPos;
        void main() {
          vec3 eye = -normalize(vPos), n = normalize(vGlass);
          vec3 ray = reflect(-eye,n);
          float rim = pow(1.-clamp(dot(eye,n),0.,1.),2.7);
          float sky = smoothstep(-.2,.12,ray.y+.31*ray.x);
          vec3 glass = mix(vec3(.016,.043,.113),vec3(.018,.34,.72),sky);
          glass *= .6+.52*(1.-abs(ray.y));
          glass += vec3(.9,1.2,1.29)*pow(max(0.,dot(ray,normalize(vec3(-.22,.6,.8)))),38.);
          glass += rim*vec3(.27,1.04,1.41);
          gl_FragColor = vec4(glass,1.);
        }
      `,
    }));
    this.thrusterMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 2.3, 3.2),
    }));
    this.beaconMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.8, 0.85),
    }));

    const addPart = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow = castShadow): THREE.Mesh => {
      // Static parts are baked together once the local transforms are set.
      const m = new THREE.Mesh(geo, mat);
      if (shadow) m.layers.enable(SHADOW_LAYER);
      this.body.add(m);
      return m;
    };

    // Lenticular porcelain pressure hull, recess around the sapphire
    // window and a repeating golden meridian from bow to stern.
    const oval = (x: number,y: number,z: number, w: number,h: number,l: number, mat: THREE.Material, detail = 12) => {
      const mesh = addPart(new THREE.SphereGeometry(1,detail,Math.max(6,Math.floor(detail*.66))),mat,castShadow && mat !== this.beaconMat);
      mesh.position.set(x,y,z);
      mesh.scale.set(w,h,l);
      return mesh;
    };
    const cone = (x: number,y: number,z: number, fore: number,aft: number,len: number, mat: THREE.Material) => {
      const mesh = addPart(new THREE.CylinderGeometry(fore,aft,len,12),mat);
      mesh.rotation.x = Math.PI*.5;
      mesh.position.set(x,y,z);
      return mesh;
    };
    oval(0,-.009,.032,.241,.158,.676,slate,16);
    oval(0,.029,.107,.222,.15,.685,ceramic,16);
    oval(0,.063,.18,.192,.117,.481,brass,14);
    oval(0,.084,.206,.174,.115,.392,slate,14);
    oval(0,.108,.206,.157,.118,.351,canopy,18);
    const cap = addPart(new THREE.TorusGeometry(.15,.0095,5,18,Math.PI),brass);
    cap.position.set(0,.106,.121);
    cap.scale.y = .802;
    cap.rotation.x = .20;
    cone(0,.018,.776,.016,.13,.372,ceramic);
    cone(0,.018,.917,.011,.043,.21,brass);
    oval(0,.015,.994,.016,.016,.026,this.beaconMat,7);

    // The airfoil is cambered in span, with a separate swept trailing
    // feather and a return on each tip. Cut-outs show the sky between.
    const foil = (side: number, mat: THREE.Material, y: number, depth: number,
      outline: number[][], bevel = .007, cant = 0) => {
      const shape = new THREE.Shape(outline.map(([x,z]) => new THREE.Vector2(side*x,z)));
      const g = new THREE.ExtrudeGeometry(shape,{
        depth, bevelEnabled: bevel>0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1,
      });
      g.rotateX(Math.PI*.5);
      const p = g.getAttribute('position');
      for (let i=0; i<p.count; i++) {
        const x = Math.abs(p.getX(i));
        const lift = x*.019 + Math.max(0,x-.42)**2*.38 + Math.max(0,x-.71)*cant;
        p.setY(i,p.getY(i)+lift+y);
      }
      g.computeVertexNormals();
      addPart(g,mat);
    };
    for (const s of [-1,1]) {
      foil(s,slate,.018,.069,[[.11,.403],[.32,.245],[.67,-.061],[.948,-.451],[.675,-.304],
        [.454,-.164],[.317,-.328],[.186,-.505],[.092,-.253]],.007,.455);
      foil(s,ceramic,.04,.048,[[.113,.381],[.289,.257],[.704,-.118],[.943,-.438],
        [.753,-.30],[.564,-.149],[.36,-.069],[.157,.053]]);
      foil(s,brass,.059,.022,[[.157,.408],[.37,.217],[.721,-.113],[.94,-.423],
        [.685,-.127],[.338,.166],[.169,.31]],.004);
      foil(s,ceramic,.032,.043,[[.306,-.072],[.527,-.161],[.783,-.416],
        [.691,-.423],[.348,-.308]],.004);
      foil(s,brass,.05,.015,[[.39,-.191],[.512,-.217],[.736,-.401],[.667,-.37]],.002);
      foil(s,slate,.057,.023,[[.49,.036],[.571,-.019],[.786,-.271],[.65,-.128]],.003);
      foil(s,brass,.04,.054,[[.72,-.173],[.959,-.46],[.867,-.423],[.722,-.302]],.005,.49);
      // The two foreplanes bracket the sensor window.
      foil(s,ceramic,.044,.038,[[.105,.59],[.214,.504],[.382,.251],[.206,.315],[.09,.437]],.005);
      foil(s,brass,.064,.011,[[.133,.579],[.224,.484],[.362,.278],[.285,.356]],.002);
      oval(s*.917,.211,-.417,.025,.024,.053,this.beaconMat,8);
      // Engine spine covers the root of the elevon. Brass heat shields
      // run in a separate line along the two dark exhaust ports.
      const x = s*.282;
      oval(x,.012,-.128,.104,.094,.461,slate,12);
      oval(x,.041,-.111,.093,.092,.371,ceramic,12);
      oval(x,.114,-.16,.033,.03,.283,brass,10);
      cone(x,-.004,-.411,.101,.08,.264,slate);
      cone(x,-.004,-.438,.106,.094,.055,brass);
      cone(x,-.004,-.505,.092,.076,.088,slate);
      cone(x,-.004,-.539,.081,.084,.018,brass);
      cone(x,-.004,-.55,.073,.059,.019,slate);
      for (let i=0; i<3; i++) {
        const baffle = addPart(new THREE.BoxGeometry(.089,.018,.024),slate);
        baffle.position.set(x,.133-i*.008,-.22-i*.062);
        baffle.rotation.y = s*.226;
      }
      const core = addPart(new THREE.CircleGeometry(.052,14),this.thrusterMat,false);
      core.rotation.y = Math.PI;
      core.position.set(x,-.004,-.561);
    }

    // Central bell and an off-axis astrolabe with a physical index.
    cone(0,.009,-.413,.161,.123,.389,slate);
    cone(0,.009,-.543,.148,.134,.067,brass);
    cone(0,.009,-.587,.132,.113,.064,slate);
    cone(0,.009,-.621,.121,.11,.019,brass);
    const centerGlow = addPart(new THREE.RingGeometry(.033,.087,18),this.thrusterMat,false);
    centerGlow.rotation.y = Math.PI;
    centerGlow.position.set(0,.009,-.633);
    oval(0,.01,-.636,.031,.031,.017,this.beaconMat,8);
    const gimbal = [new THREE.TorusGeometry(.259,.014,6,32) as THREE.BufferGeometry];
    for (let i=0; i<12; i++) {
      const tick = new THREE.BoxGeometry(.012,i%3===0 ? .054 : .024,.017);
      tick.translate(0,.25,0).rotateZ(i*Math.PI/6);
      gimbal.push(tick);
    }
    this.gyroRing = addPart(mergeGeometries(gimbal),brass);
    for (const g of gimbal) g.dispose();
    this.gyroRing.position.set(0,.013,-.255);

    // Each material has a single shadow mask on this craft. The rotating
    // gimbal keeps its own transform. No vertex welding or normal changes.
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    for (const child of this.body.children) {
      if (!(child instanceof THREE.Mesh) || child === this.gyroRing) continue;
      const group = batches.get(child.material) ?? [];
      group.push(child);
      batches.set(child.material, group);
    }
    for (const [material, parts] of batches) {
      if (parts.length === 1) continue;
      const geometry = mergeGeometries(parts.map(part => {
        part.updateMatrix();
        const g = part.geometry.applyMatrix4(part.matrix);
        // Extruded wings are the only non-indexed parts.
        if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
        return g;
      }));
      const batch = new THREE.Mesh(geometry, material);
      batch.layers.mask = parts[0].layers.mask;
      this.body.add(batch);
      for (const part of parts) {
        part.removeFromParent();
        part.geometry.dispose();
      }
    }
    for (const child of this.body.children) {
      if (child instanceof THREE.Mesh) this.geometries.push(child.geometry);
    }

  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.wake.visible = visible;
    if (!visible) this.wake.reset();
  }

  clearTrail(): void {
    this.wake.reset();
  }

  /** Animate gyro ring, thruster intensity, and emit/step ion contrails in the craft's parent frame. */
  updateEffects(
    time: number,
    dt: number,
    boost: number,
    unitScale: number,
    parentForward: THREE.Vector3,
    emit = true,
  ): void {
    this.gyroRing.rotation.z += dt * (1.4 + boost * 3.8);
    this.gyroRing.rotation.x = .66 + Math.sin(time * .9) * .162;

    // Thruster glow shifts from calm observatory amber-cyan to bright ionized sapphire on boost.
    const glow = 1.0 + boost * 1.4;
    this.thrusterMat.color.setRGB(
      (0.75 + 0.35 * (1 - boost)) * glow,
      (1.55 + 0.55 * boost) * glow,
      (2.45 + 1.15 * boost) * glow,
    );
    const pulse = 0.72 + 0.28 * Math.sin(time * 4.2);
    this.beaconMat.color.setRGB(2.4 * pulse, 1.75 * pulse, 0.72 * pulse);

    if (emit && this.root.visible) this.wake.update(this.root,dt,boost,unitScale,parentForward);
    else this.wake.reset();
  }

  detach(): void {
    this.root.removeFromParent();
    this.wake.removeFromParent();
    this.clearTrail();
  }

  dispose(): void {
    this.detach();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.wake.dispose();
  }
}
