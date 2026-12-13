import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHADOW_LAYER } from '../render/SunShadow';

const TRAIL_CAP = 360;

const TRAIL_VERT = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
uniform float uPxScale;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = max(-mv.z, 0.01);
  gl_PointSize = clamp(aSize * uPxScale / dist, 1.0, 48.0);
  gl_Position = projectionMatrix * mv;
}
`;

const TRAIL_FRAG = /* glsl */ `
varying vec4 vColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  float glow = exp(-r2 * 3.8);
  gl_FragColor = vec4(vColor.rgb * glow, vColor.a * glow);
}
`;

const NOZZLE_LOCAL = [
  new THREE.Vector3(-0.18, -0.02, -0.58),
  new THREE.Vector3(0.18, -0.02, -0.58),
  new THREE.Vector3(0, 0.0, -0.64),
] as const;

/**
 * Original Pocket Cosmos procedural Observatory Scout Skiff (观星勘探艇):
 * ivory porcelain fuselage, brushed-brass astrolabe ring & wing spars, sapphire canopy,
 * twin amber-cyan HDR ion thrusters and zero-allocation pooled contrail sprites.
 * Local coordinates: +Z forward, +Y up, +X left (fits Three's lookAt / basis convention).
 */
export class ScoutCraft {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly trailPoints: THREE.Points;

  private readonly gyroRing: THREE.Mesh;
  private readonly thrusterMat: THREE.MeshBasicMaterial;
  private readonly beaconMat: THREE.MeshBasicMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  // Pooled ion contrail particles in the craft's parent frame (planet-local or world).
  private readonly pPos = new Float32Array(TRAIL_CAP * 3);
  private readonly pVel = new Float32Array(TRAIL_CAP * 3);
  private readonly pCol = new Float32Array(TRAIL_CAP * 4);
  private readonly pSize = new Float32Array(TRAIL_CAP);
  private readonly pAge = new Float32Array(TRAIL_CAP);
  private readonly pLife = new Float32Array(TRAIL_CAP);
  private readonly pBaseSize = new Float32Array(TRAIL_CAP);
  private readonly pHot = new Float32Array(TRAIL_CAP);
  private trailCount = 0;
  private emitCarry = 0;
  private hasPrevPos = false;
  private readonly prevPos = new THREE.Vector3();
  private readonly trailGeo: THREE.BufferGeometry;
  private readonly trailMat: THREE.ShaderMaterial;

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();

  constructor(castShadow = true) {
    this.root.name = 'ObservatoryScoutCraft';
    this.root.add(this.body);

    const ceramic = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xeee5d2,
      roughness: 0.34,
      metalness: 0.14,
    }));
    const brass = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xd9bc82,
      roughness: 0.26,
      metalness: 0.86,
    }));
    const slate = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x26314c,
      roughness: 0.42,
      metalness: 0.52,
    }));
    const canopy = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x3b86d4,
      emissive: 0x163864,
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.22,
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

    // Sculpted teardrop ceramic fuselage (+Z nose, -Z stern).
    const hull = addPart(new THREE.SphereGeometry(0.24, 18, 12), ceramic);
    hull.scale.set(0.95, 0.62, 2.45);
    hull.position.set(0, 0, 0.04);

    // Tapered nose cone & brass astrolabe needle.
    const nose = addPart(new THREE.ConeGeometry(0.16, 0.48, 12), ceramic);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.01, 0.68);
    const probeTip = addPart(new THREE.CylinderGeometry(0.012, 0.024, 0.24, 8), brass);
    probeTip.rotation.x = Math.PI / 2;
    probeTip.position.set(0, -0.01, 0.96);

    // Sapphire observatory canopy.
    const dome = addPart(new THREE.SphereGeometry(0.145, 14, 10), canopy);
    dome.scale.set(0.9, 0.7, 1.55);
    dome.position.set(0, 0.11, 0.18);

    // Swept dorsal & ventral brass keel ribs.
    const dorsalFin = addPart(new THREE.BoxGeometry(0.032, 0.22, 0.52), brass);
    dorsalFin.position.set(0, 0.14, -0.26);
    dorsalFin.rotation.x = -0.35;

    // Swept dual wings with positive winding on both sides (never negative-scale geometry).
    const wingExtrude = { depth: 0.04, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 1 };
    const makeWingGeo = (side: -1 | 1): THREE.BufferGeometry => {
      const s = new THREE.Shape();
      if (side > 0) {
        s.moveTo(0.14, 0.28);
        s.lineTo(0.86, -0.18);
        s.lineTo(0.82, -0.34);
        s.lineTo(0.14, -0.36);
      } else {
        s.moveTo(-0.14, 0.28);
        s.lineTo(-0.14, -0.36);
        s.lineTo(-0.82, -0.34);
        s.lineTo(-0.86, -0.18);
      }
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, wingExtrude);
      g.rotateX(Math.PI / 2);
      g.translate(0, 0.02, 0);
      return g;
    };
    const leftWing = addPart(makeWingGeo(1), ceramic);
    leftWing.position.set(0, -0.02, 0);
    const rightWing = addPart(makeWingGeo(-1), ceramic);
    rightWing.position.set(0, -0.02, 0);

    // Brass leading-edge wing spars & warm navigation strobes (symmetric on +X and -X).
    for (const side of [-1, 1] as const) {
      const spar = addPart(new THREE.BoxGeometry(0.82, 0.028, 0.056), brass);
      spar.position.set(side * 0.5, -0.01, 0.05);
      spar.rotation.y = side * 0.568;

      const nacelle = addPart(new THREE.CylinderGeometry(0.068, 0.056, 0.44, 10), slate);
      nacelle.rotation.x = Math.PI / 2;
      nacelle.position.set(side * 0.18, -0.02, -0.34);

      const collar = addPart(new THREE.TorusGeometry(0.064, 0.012, 6, 12), brass);
      collar.position.set(side * 0.18, -0.02, -0.55);

      const core = addPart(new THREE.CircleGeometry(0.048, 10), this.thrusterMat, false);
      core.rotation.y = Math.PI;
      core.position.set(side * 0.18, -0.02, -0.57);

      const tip = addPart(new THREE.SphereGeometry(0.028, 8, 6), this.beaconMat, false);
      tip.position.set(side * 0.84, -0.02, -0.25);
    }

    // Center drive nozzle & signature rotating astrolabe gimbal ring.
    const centerDrive = addPart(new THREE.CylinderGeometry(0.088, 0.072, 0.34, 12), slate);
    centerDrive.rotation.x = Math.PI / 2;
    centerDrive.position.set(0, 0, -0.44);
    const centerGlow = addPart(new THREE.CircleGeometry(0.064, 12), this.thrusterMat, false);
    centerGlow.rotation.y = Math.PI;
    centerGlow.position.set(0, 0, -0.62);

    this.gyroRing = addPart(new THREE.TorusGeometry(0.32, 0.014, 8, 28), brass);
    this.gyroRing.position.set(0, 0.01, -0.24);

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

    // Pooled additive ion contrails (live in parent coordinate space, not attached to craft rotation).
    this.trailGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.pPos, 3);
    const colAttr = new THREE.BufferAttribute(this.pCol, 4);
    const sizeAttr = new THREE.BufferAttribute(this.pSize, 1);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailGeo.setAttribute('position', posAttr);
    this.trailGeo.setAttribute('aColor', colAttr);
    this.trailGeo.setAttribute('aSize', sizeAttr);
    this.trailGeo.setDrawRange(0, 0);

    this.trailMat = new THREE.ShaderMaterial({
      name: 'ScoutIonTrail',
      uniforms: { uPxScale: { value: 600 } },
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trailPoints = new THREE.Points(this.trailGeo, this.trailMat);
    this.trailPoints.name = 'ScoutIonTrailPoints';
    this.trailPoints.frustumCulled = false;
    this.trailPoints.renderOrder = 12;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.trailPoints.visible = visible;
  }

  clearTrail(): void {
    this.trailCount = 0;
    this.emitCarry = 0;
    this.hasPrevPos = false;
    this.trailGeo.setDrawRange(0, 0);
  }

  /** Animate gyro ring, thruster intensity, and emit/step ion contrails in the craft's parent frame. */
  updateEffects(
    time: number,
    dt: number,
    boost: number,
    unitScale: number,
    parentForward: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    viewportH: number,
    emit = true,
  ): void {
    this.gyroRing.rotation.z = time * (1.4 + boost * 3.8);
    this.gyroRing.rotation.x = Math.sin(time * 0.9) * 0.22;

    // Thruster glow shifts from calm observatory amber-cyan to bright ionized sapphire on boost.
    const glow = 1.0 + boost * 1.4;
    this.thrusterMat.color.setRGB(
      (0.75 + 0.35 * (1 - boost)) * glow,
      (1.55 + 0.55 * boost) * glow,
      (2.45 + 1.15 * boost) * glow,
    );
    const pulse = 0.72 + 0.28 * Math.sin(time * 4.2);
    this.beaconMat.color.setRGB(2.4 * pulse, 1.75 * pulse, 0.72 * pulse);

    // Step existing trail sprites (swap-remove dead sprites, zero allocations).
    const drag = Math.exp(-dt * 2.4);
    let i = 0;
    while (i < this.trailCount) {
      const age = this.pAge[i] + dt;
      const life = this.pLife[i];
      if (age >= life) {
        const last = --this.trailCount;
        if (i < last) {
          this.pPos[i * 3] = this.pPos[last * 3];
          this.pPos[i * 3 + 1] = this.pPos[last * 3 + 1];
          this.pPos[i * 3 + 2] = this.pPos[last * 3 + 2];
          this.pVel[i * 3] = this.pVel[last * 3];
          this.pVel[i * 3 + 1] = this.pVel[last * 3 + 1];
          this.pVel[i * 3 + 2] = this.pVel[last * 3 + 2];
          this.pAge[i] = this.pAge[last];
          this.pLife[i] = this.pLife[last];
          this.pBaseSize[i] = this.pBaseSize[last];
          this.pHot[i] = this.pHot[last];
        }
        continue;
      }
      this.pAge[i] = age;
      this.pVel[i * 3] *= drag;
      this.pVel[i * 3 + 1] *= drag;
      this.pVel[i * 3 + 2] *= drag;
      this.pPos[i * 3] += this.pVel[i * 3] * dt;
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt;
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      i++;
    }

    // Emit smooth continuous ribbon particles interpolated along the craft's motion segment.
    if (emit && this.root.visible) {
      const moved = this.hasPrevPos ? this.prevPos.distanceTo(this.root.position) : 0;
      const distSteps = moved > 1e-6 ? moved / Math.max(unitScale * 0.11, 1e-4) : 0;
      const rate = 34 + boost * 44;
      this.emitCarry = Math.min(8, this.emitCarry + Math.max(rate * dt, distSteps));
      const nEmit = Math.min(6, Math.floor(this.emitCarry));
      this.emitCarry -= nEmit;
      const scale = this.root.scale.x;
      for (let e = 0; e < nEmit; e++) {
        const frac = nEmit > 1 ? (e + 1) / nEmit : 1;
        if (this.hasPrevPos) {
          this.tmpC.lerpVectors(this.prevPos, this.root.position, frac);
        } else {
          this.tmpC.copy(this.root.position);
        }
        const subAge = (1 - frac) * dt;
        for (let nz = 0; nz < NOZZLE_LOCAL.length; nz++) {
          if (this.trailCount >= TRAIL_CAP) break;
          if (nz === 2 && boost < 0.15 && (e & 1) === 1) continue;
          const idx = this.trailCount++;
          this.tmpA.copy(NOZZLE_LOCAL[nz]).multiplyScalar(scale);
          this.tmpA.applyQuaternion(this.root.quaternion).add(this.tmpC);
          const jitter = unitScale * 0.025;
          const jx = Math.sin(time * 91.3 + idx * 17.7) * 0.5 * jitter;
          const jy = Math.cos(time * 73.1 + idx * 11.3) * 0.5 * jitter;
          const jz = Math.sin(time * 57.9 + idx * 29.1) * 0.5 * jitter;
          this.pPos[idx * 3] = this.tmpA.x + jx;
          this.pPos[idx * 3 + 1] = this.tmpA.y + jy;
          this.pPos[idx * 3 + 2] = this.tmpA.z + jz;
          const exhaustSpeed = unitScale * (0.95 + boost * 1.9);
          this.tmpB.copy(parentForward).multiplyScalar(-exhaustSpeed);
          this.pVel[idx * 3] = this.tmpB.x;
          this.pVel[idx * 3 + 1] = this.tmpB.y;
          this.pVel[idx * 3 + 2] = this.tmpB.z;
          this.pAge[idx] = subAge;
          this.pLife[idx] = 0.24 + boost * 0.22 + (nz === 2 ? 0.06 : 0);
          this.pBaseSize[idx] = unitScale * (nz === 2 ? 0.29 : 0.23) * (1 + boost * 0.4);
          this.pHot[idx] = nz === 2 ? Math.min(1, 0.55 + boost * 0.45) : boost;
        }
      }
      this.prevPos.copy(this.root.position);
      this.hasPrevPos = true;
    } else {
      this.hasPrevPos = false;
    }

    // Upload live attributes.
    for (let k = 0; k < this.trailCount; k++) {
      const t = this.pAge[k] / Math.max(this.pLife[k], 1e-4);
      const fade = (1 - t) * (1 - t);
      const hot = this.pHot[k];
      this.pSize[k] = this.pBaseSize[k] * (1 - t * 0.52);
      // Warm golden-ivory at cruise blending into bright sky-cyan under boost.
      const r = (1.12 * (1 - hot) + 0.52 * hot) * fade * 1.15;
      const g = (0.92 * (1 - hot) + 1.38 * hot) * fade * 1.15;
      const b = (0.60 * (1 - hot) + 2.45 * hot) * fade * 1.15;
      this.pCol[k * 4] = r;
      this.pCol[k * 4 + 1] = g;
      this.pCol[k * 4 + 2] = b;
      this.pCol[k * 4 + 3] = fade * 0.62;
    }

    this.trailMat.uniforms.uPxScale.value = (camera.projectionMatrix.elements[5] * viewportH) * 0.5;
    this.trailGeo.setDrawRange(0, this.trailCount);
    if (this.trailCount > 0) {
      const pa = this.trailGeo.getAttribute('position') as THREE.BufferAttribute;
      const ca = this.trailGeo.getAttribute('aColor') as THREE.BufferAttribute;
      const sa = this.trailGeo.getAttribute('aSize') as THREE.BufferAttribute;
      pa.clearUpdateRanges();
      ca.clearUpdateRanges();
      sa.clearUpdateRanges();
      pa.addUpdateRange(0, this.trailCount * 3);
      ca.addUpdateRange(0, this.trailCount * 4);
      sa.addUpdateRange(0, this.trailCount);
      pa.needsUpdate = true;
      ca.needsUpdate = true;
      sa.needsUpdate = true;
    }
    void this.tmpC;
  }

  detach(): void {
    this.root.removeFromParent();
    this.trailPoints.removeFromParent();
    this.clearTrail();
  }

  dispose(): void {
    this.detach();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.trailGeo.dispose();
    this.trailMat.dispose();
  }
}
