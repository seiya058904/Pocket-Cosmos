import * as THREE from 'three';
import type { AnchorTopic, BodyView } from '../bodies/BodyView';
import type { BodySpec } from '../cosmos/spec';
import { reducedMotion } from '../ui/motion';
import { sighting } from './sighting';
import { cameraArc } from './cameraArc';
import { ScoutCraft } from './ScoutCraft';
import { advanceGreatCircle } from './SurfaceFlight';
import type {
  ExploreInputState,
  ExploreLightMode,
  ExploreSession,
  ExploreTelemetry,
  ExploreViewMode,
  FlightAudioState,
} from './types';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _right = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qSlerp = new THREE.Quaternion();

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function slerpDir(a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const dot = THREE.MathUtils.clamp(a.dot(b), -1, 1);
  if (dot > 0.9999) return out.copy(a).lerp(b, t).normalize();
  if (dot < -0.9995) {
    const axis = _v5.set(Math.abs(a.y) < 0.9 ? 0 : 1, Math.abs(a.y) < 0.9 ? 1 : 0, 0).cross(a).normalize();
    return out.copy(a).applyAxisAngle(axis, Math.PI * t).normalize();
  }
  _qA.setFromUnitVectors(a, b);
  _qB.identity().slerp(_qA, t);
  return out.copy(a).applyQuaternion(_qB).normalize();
}

export interface OrbitalEnvelope {
  modeLabel: string;
  minR: number;
  startR: number;
  maxR: number;
  startLat: number;
  cruiseSpeed: number;
  /** Subtle equatorial plane clearance for ringed/disc bodies so craft glides cleanly above/below rings. */
  equatorialGuard: number;
  /** How strongly camera pulls gaze inward toward the monumental subject (0..1). */
  subjectPull: number;
  /** True for non-self-luminous bodies (giants, megastructures, shattered) where key-light follow is meaningful. */
  usesKeyLight: boolean;
}

export function orbitalEnvelopeFor(spec: BodySpec, extent: number): OrbitalEnvelope {
  const e = Math.max(1, extent);
  const arch = spec.archetype;
  const hasRings = spec.traits.includes('grandrings') || spec.traits.includes('rings') || spec.traits.includes('halo') || spec.traits.includes('ring_debris');

  if (spec.family === 'giant') {
    const minR = Math.max(1.26, hasRings ? 1.32 : 1.24);
    const startR = Math.max(1.62, Math.min(e * 1.05, 2.35));
    return {
      modeLabel: hasRings ? '星环掠飞' : arch === 'roguegiant' ? '暗域近轨' : '云顶近轨',
      minR,
      startR,
      maxR: Math.max(3.8, e * 2.05),
      startLat: hasRings ? 0.34 : 0.18,
      cruiseSpeed: 0.42,
      equatorialGuard: hasRings ? 0.16 : 0,
      subjectPull: 0.52,
      usesKeyLight: true,
    };
  }
  if (spec.family === 'star') {
    const minR = Math.max(1.52, e * 0.78);
    return {
      modeLabel: arch === 'binary' ? '双星巡游' : arch === 'pulsar' ? '脉冲巡视' : arch === 'whitedwarf' ? '星云巡游' : '日冕近轨',
      minR,
      startR: Math.max(minR + 0.45, e * 1.08),
      maxR: Math.max(4.5, e * 2.3),
      startLat: 0.24,
      cruiseSpeed: 0.48,
      equatorialGuard: arch === 'binary' ? 0.14 : 0,
      subjectPull: 0.62,
      usesKeyLight: false,
    };
  }
  if (spec.family === 'structure') {
    const minR = arch === 'dyson'
      ? Math.max(1.42, e * 0.86)
      : arch === 'ringworld'
        ? Math.max(1.52, e * 0.84)
        : Math.max(1.58, e * 0.88);
    return {
      modeLabel: arch === 'ringworld' ? '环带掠飞' : arch === 'alderson' ? '巨盘巡游' : '戴森巡航',
      minR,
      startR: Math.max(minR + 0.42, e * 1.12),
      maxR: Math.max(4.6, e * 2.35),
      startLat: arch === 'dyson' ? 0.22 : 0.38,
      cruiseSpeed: 0.46,
      equatorialGuard: arch === 'dyson' ? 0 : 0.18,
      subjectPull: 0.58,
      usesKeyLight: true,
    };
  }
  // Anomalies
  if (arch === 'nebula') {
    // Volumetric BackSide nebula: safely glide deep into the luminous star-forming dust cavity!
    const minR = Math.max(0.82, e * 0.56);
    return {
      modeLabel: '星云漫游',
      minR,
      startR: Math.max(1.45, e * 0.96),
      maxR: Math.max(4.4, e * 2.2),
      startLat: 0.16,
      cruiseSpeed: 0.44,
      equatorialGuard: 0,
      subjectPull: 0.56,
      usesKeyLight: false,
    };
  }
  if (arch === 'blackhole') {
    const minR = Math.max(1.82, e * 0.86);
    return {
      modeLabel: '视界巡航',
      minR,
      startR: Math.max(minR + 0.52, e * 1.18),
      maxR: Math.max(5.2, e * 2.45),
      startLat: 0.28,
      cruiseSpeed: 0.52,
      equatorialGuard: 0.16,
      subjectPull: 0.66,
      usesKeyLight: false,
    };
  }
  if (arch === 'protodisc') {
    const minR = Math.max(1.55, e * 0.82);
    return {
      modeLabel: '星盘巡游',
      minR,
      startR: Math.max(minR + 0.45, e * 1.12),
      maxR: Math.max(4.8, e * 2.35),
      startLat: 0.42,
      cruiseSpeed: 0.46,
      equatorialGuard: 0.2,
      subjectPull: 0.6,
      usesKeyLight: false,
    };
  }
  // shattered
  const minR = Math.max(1.48, e * 0.86);
  return {
    modeLabel: '碎带穿行',
    minR,
    startR: Math.max(minR + 0.44, e * 1.12),
    maxR: Math.max(4.5, e * 2.25),
    startLat: 0.22,
    cruiseSpeed: 0.45,
    equatorialGuard: 0,
    subjectPull: 0.56,
    usesKeyLight: true,
  };
}

const TOPIC_LABELS: Record<AnchorTopic, string> = {
  ecology: '生态带',
  civilization: '文明结构',
  minerals: '高密核带',
  energy: '高能辐射区',
  scale: '星体边缘',
  trait: '奇观特征',
};

/**
 * Bespoke Orbital Recon Flight session for non-terrestrial bodies (Giants, Stars, Megastructures,
 * Anomalies). Flies our Observatory Scout Skiff on a true 3D spherical orbit around each family's
 * safe physical envelope — never forcing ground-hugging onto gas, plasma, or singularities.
 */
export class OrbitalFlight implements ExploreSession {
  readonly kind = 'orbital' as const;
  readonly modeLabel: string;
  readonly telemetry: ExploreTelemetry;

  private readonly env: OrbitalEnvelope;
  private readonly craft: ScoutCraft;
  private readonly unit: number;
  private readonly bodyRadiusKm: number;
  private readonly originalSun = new THREE.Vector3();
  private readonly planeNormal = new THREE.Vector3(0, 1, 0);
  private readonly ringEdge: number;
  private readonly cloudDeck: boolean;
  private nextObservation = 0;
  private readonly anchorDir = new THREE.Vector3();

  // Orbital trajectory state in world space around body center (ORIGIN).
  readonly dir = new THREE.Vector3(0, 0.25, 1).normalize();
  readonly fwd = new THREE.Vector3(1, 0, 0);
  radius: number;
  private targetRadius: number;
  private radialVel = 0;
  private speed: number;
  private yawRate = 0;
  private bank = 0;
  private pitch = 0;
  private boostSmooth = 0;
  private brakeSmooth = 0;
  private bobPhase = 0;
  private diveBlend = 0;

  // Smoothed chase camera state.
  private readonly camHeading = new THREE.Vector3(1, 0, 0);
  private readonly camPosSmooth = new THREE.Vector3();
  private camSettled = false;

  // Orbit endpoint for seamless log-space dive/pull-out blends.
  private readonly orbitDir = new THREE.Vector3(0, 0.26, 1).normalize();
  private orbitDist = 5.0;
  private readonly orbitUp = new THREE.Vector3(0, 1, 0);
  private orbitFov = 35;

  private viewMode: ExploreViewMode = 'chase';
  private lightMode: ExploreLightMode = 'natural';
  private readonly audioOut: FlightAudioState = { speed: 0.45, boost: 0, altitude: 0.65, atmospheric: 0.08 };
  private disposed = false;

  constructor(
    private readonly body: Pick<BodyView, 'root' | 'extent' | 'anchors' | 'orbitalPlane'>,
    private readonly scene: THREE.Scene,
    spec: BodySpec,
    radiusKm: number,
    initialSunWorld: THREE.Vector3,
    private readonly setSun: (dir: THREE.Vector3) => void,
    private readonly traits: readonly { id: string; name: string }[] = [],
  ) {
    this.originalSun.copy(initialSunWorld).normalize();
    this.bodyRadiusKm = Math.max(5000, radiusKm || 60000);
    this.env = orbitalEnvelopeFor(spec, body.extent);
    this.modeLabel = this.env.modeLabel;
    this.unit = THREE.MathUtils.clamp(body.extent * 0.048, 0.055, 0.14);

    // Start on an inclined scenic orbit approaching the sunlit 3/4 side.
    const lat = this.env.startLat;
    const lon = 0.55;
    this.dir.set(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)).normalize();
    this.fwd.set(Math.cos(lon), 0.14, -Math.sin(lon));
    this.fwd.addScaledVector(this.dir, -this.fwd.dot(this.dir)).normalize();
    this.cloudDeck = spec.family === 'giant';
    this.ringEdge = body.orbitalPlane?.(this.planeNormal) ?? body.extent;

    // Approach a real moving feature along a tangent, leaving the pilot
    // full control from launch. Keep ringed approaches on the visible side.
    const anchors = body.anchors();
    const focus = anchors.find(a => a.trait && ['greatspot', 'stormeye', 'darkspot', 'companion', 'jets'].includes(a.trait))
      ?? anchors.find(a => a.trait && this.traits.some(t => t.id === a.trait));
    if (focus) {
      this.anchorDir.fromArray(focus.position).transformDirection(body.root.matrixWorld);
      if (this.anchorDir.lengthSq() > 0.99) {
        this.dir.copy(this.anchorDir);
        this.fwd.crossVectors(this.planeNormal, this.dir);
        if (this.fwd.lengthSq() < 0.01) {
          const ref = Math.abs(this.dir.y) < 0.9 ? _v1.set(0, 1, 0) : _v1.set(1, 0, 0);
          this.fwd.crossVectors(ref, this.dir);
        }
        this.fwd.normalize();
        // A great circle through a ring anchor otherwise stays edge-on forever.
        if (this.env.equatorialGuard && Math.abs(this.dir.dot(this.planeNormal)) < 0.25) {
          this.fwd.applyAxisAngle(this.dir, -0.52);
        }
        advanceGreatCircle(this.dir, this.fwd, -0.74);
      }
    }
    this.camHeading.copy(this.fwd);

    this.radius = Math.max(this.env.startR, this.clearanceRadius());
    this.targetRadius = this.env.startR;
    this.speed = this.env.cruiseSpeed;

    // Non-self-luminous bodies default to grazing follow sunlight so cloud bands & megastructures shine;
    // stars/blackholes/nebulae stay on natural light (and L toggles scenic framing lock!).
    this.lightMode = this.env.usesKeyLight ? 'follow' : 'natural';

    this.craft = new ScoutCraft(false);
    this.craft.root.scale.setScalar(this.unit * 0.72);
    this.scene.add(this.craft.root);
    this.scene.add(this.craft.trailPoints);

    this.telemetry = {
      kind: 'orbital',
      modeLabel: this.modeLabel,
      altitudeKm: Math.round(Math.max(0.1, this.radius - 1) * this.bodyRadiusKm),
      altitudeNorm: THREE.MathUtils.clamp((this.radius - this.env.minR) / Math.max(this.env.maxR - this.env.minR, 0.1), 0, 1),
      speedNorm: 0.52,
      boost: 0,
      overWater: false,
      overLava: false,
      nearestLandmark: null,
      viewMode: this.viewMode,
      lightMode: this.lightMode,
      lightSupported: this.env.usesKeyLight,
      pureView: false,
    };

    this.syncCraftTransform();
  }

  setViewMode(mode: ExploreViewMode): void {
    // Never interpolate from a stale chase position on the other hemisphere.
    if (mode !== this.viewMode) this.camSettled = false;
    this.viewMode = mode;
    this.telemetry.viewMode = mode;
    this.craft.setVisible(mode === 'chase');
    if (mode === 'chase') this.craft.clearTrail();
  }

  setLightMode(mode: ExploreLightMode): void {
    this.lightMode = mode;
    this.telemetry.lightMode = mode;
    if (mode === 'natural' && this.env.usesKeyLight) this.setSun(this.originalSun);
  }

  setDiveBlend(t: number): void {
    this.diveBlend = THREE.MathUtils.clamp(t, 0, 1);
  }

  syncOrbitPose(camPos: THREE.Vector3, camUp: THREE.Vector3, fov: number): void {
    this.orbitDist = Math.max(this.env.minR, camPos.length());
    this.orbitDir.copy(camPos).divideScalar(Math.max(camPos.length(), 1e-4));
    this.orbitUp.copy(camUp);
    this.orbitUp.addScaledVector(this.orbitDir, -this.orbitUp.dot(this.orbitDir));
    if (this.orbitUp.lengthSq() < 1e-6) this.orbitUp.set(0, 1, 0);
    this.orbitUp.normalize();
    this.orbitFov = fov;
  }

  update(
    time: number,
    dt: number,
    input: ExploreInputState,
    camera: THREE.PerspectiveCamera,
    viewportW: number,
    viewportH: number,
  ): void {
    if (this.disposed) return;
    const clampedDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0;
    const activeFlight = this.diveBlend > 0.35;

    const steps = Math.max(1, Math.ceil(clampedDt / (1 / 60)));
    const h = clampedDt / steps;
    for (let s = 0; s < steps; s++) {
      this.stepOrbital(h, activeFlight ? input : IDLE_INPUT);
    }

    this.bobPhase += clampedDt * (1.8 + this.boostSmooth * 1.2);
    this.syncCraftTransform();

    if (this.env.usesKeyLight && this.lightMode === 'follow' && this.diveBlend > 0.01) {
      this.updateOrbitalSun();
    }

    this.craft.updateEffects(
      time,
      clampedDt,
      this.boostSmooth,
      this.unit * 0.72,
      this.fwd,
      camera,
      viewportH,
      this.viewMode === 'chase' && this.diveBlend > 0.25,
    );

    this.applyCamera(clampedDt, input, camera, viewportW, viewportH);

    // Update telemetry & nearest BodyAnchor callout.
    const rSpan = Math.max(0.1, this.env.maxR - this.env.minR);
    this.telemetry.altitudeKm = Math.max(10, Math.round(Math.max(0.08, this.radius - 0.95) * this.bodyRadiusKm * 0.35));
    this.telemetry.altitudeNorm = THREE.MathUtils.clamp((this.radius - this.env.minR) / rSpan, 0, 1);
    const maxSpeed = this.env.cruiseSpeed * 1.9;
    this.telemetry.speedNorm = THREE.MathUtils.clamp(this.speed / Math.max(maxSpeed, 1e-4), 0, 1);
    this.telemetry.boost = this.boostSmooth;
    this.nextObservation -= clampedDt;
    if (this.nextObservation <= 0) {
      this.telemetry.nearestLandmark = this.nearestAnchorLabel();
      this.nextObservation = 0.08;
    }

    this.audioOut.speed = this.telemetry.speedNorm;
    this.audioOut.boost = this.boostSmooth;
    this.audioOut.altitude = 0.55 + 0.45 * this.telemetry.altitudeNorm;
    this.audioOut.atmospheric = this.cloudDeck ? 0.35 : 0.08;
  }

  audioState(): FlightAudioState {
    return this.audioOut;
  }

  private clearanceRadius(): number {
    let safeMinR = this.env.minR;
    if (this.env.equatorialGuard > 0) {
      const latitude = Math.abs(this.dir.dot(this.planeNormal));
      const lift = 1 - THREE.MathUtils.smoothstep(latitude, this.env.equatorialGuard * 0.35, this.env.equatorialGuard * 1.6);
      safeMinR += Math.max(0, this.ringEdge * 1.08 - safeMinR) * lift;
    }
    return safeMinR;
  }

  private stepOrbital(dt: number, input: ExploreInputState): void {
    const boostWant = input.boost && !input.brake ? 1 : 0;
    const brakeWant = input.brake ? 1 : 0;
    this.boostSmooth += (boostWant - this.boostSmooth) * (1 - Math.exp(-dt * 5.8));
    this.brakeSmooth += (brakeWant - this.brakeSmooth) * (1 - Math.exp(-dt * 6.8));

    const targetSpeed = this.env.cruiseSpeed * (1 + this.boostSmooth * 0.9 - this.brakeSmooth * 0.88);
    this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-dt * 4.6));

    // Smooth geodesic orbital course steering.
    const targetYaw = -input.turn * (1.35 - this.boostSmooth * 0.2);
    this.yawRate += (targetYaw - this.yawRate) * (1 - Math.exp(-dt * 6.5));
    if (Math.abs(this.yawRate) > 1e-5) {
      this.fwd.applyAxisAngle(this.dir, this.yawRate * dt);
      this.fwd.addScaledVector(this.dir, -this.fwd.dot(this.dir)).normalize();
    }

    const arcAngle = (this.speed * dt) / Math.max(this.radius, 0.8);
    advanceGreatCircle(this.dir, this.fwd, arcAngle);

    // Orbital radius adjustment (W = expand orbit, S = dip closer to safe inner perimeter).
    const climbSpeed = (this.env.maxR - this.env.minR) * 0.42;
    this.targetRadius = THREE.MathUtils.clamp(
      this.targetRadius + input.climb * climbSpeed * dt,
      this.env.minR,
      this.env.maxR,
    );

    // Soft equatorial guard for ringed/disc bodies when inside outer disc radius so craft glides gracefully past the plane.
    const safeMinR = this.clearanceRadius();

    const wantR = Math.max(safeMinR, this.targetRadius);
    const acc = (wantR - this.radius) * 16 - this.radialVel * 7.5;
    this.radialVel += acc * dt;
    this.radius += this.radialVel * dt;
    if (this.radius < safeMinR) {
      this.radius = safeMinR;
      if (this.radialVel < 0) this.radialVel = 0;
    }
    if (this.radius > this.env.maxR) {
      this.radius = this.env.maxR;
      if (this.radialVel > 0) this.radialVel = 0;
    }

    const calm = reducedMotion();
    const targetBank = calm ? 0 : THREE.MathUtils.clamp(-this.yawRate * 0.38, -0.56, 0.56);
    this.bank += (targetBank - this.bank) * (1 - Math.exp(-dt * 6.5));
    const targetPitch = calm ? 0 : THREE.MathUtils.clamp(this.radialVel * 0.35 + input.climb * 0.14, -0.3, 0.32);
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-dt * 6.5));
  }

  private syncCraftTransform(): void {
    const calm = reducedMotion();
    const bob = calm ? 0 : Math.sin(this.bobPhase) * this.unit * 0.05;
    this.craft.root.position.copy(this.dir).multiplyScalar(this.radius + bob);

    _right.crossVectors(this.dir, this.fwd).normalize();
    _mat.makeBasis(_right, this.dir, this.fwd);
    this.craft.root.quaternion.setFromRotationMatrix(_mat);
    if (Math.abs(this.pitch) > 1e-4) {
      _qA.setFromAxisAngle(_v1.set(1, 0, 0), -this.pitch);
      this.craft.root.quaternion.multiply(_qA);
    }
    if (Math.abs(this.bank) > 1e-4) {
      _qA.setFromAxisAngle(_v1.set(0, 0, 1), this.bank);
      this.craft.root.quaternion.multiply(_qA);
    }
  }

  private updateOrbitalSun(): void {
    // Dramatic 3/4 grazing illumination showing cloud relief, rings, and metallic megastructure bevels.
    const el = THREE.MathUtils.degToRad(34);
    const az = THREE.MathUtils.degToRad(48);
    _right.crossVectors(this.dir, this.fwd).normalize();
    _v1.copy(this.fwd).multiplyScalar(-Math.cos(az)).addScaledVector(_right, Math.sin(az)).normalize();
    _v2.copy(this.dir).multiplyScalar(Math.sin(el)).addScaledVector(_v1, Math.cos(el)).normalize();
    const k = easeInOutCubic(this.diveBlend);
    if (k < 0.999) {
      slerpDir(this.originalSun, _v2, k, _v3);
      this.setSun(_v3);
    } else {
      this.setSun(_v2);
    }
  }

  private applyCamera(
    dt: number,
    input: ExploreInputState,
    camera: THREE.PerspectiveCamera,
    viewportW: number,
    viewportH: number,
  ): void {
    const u = this.unit;
    const aspect = viewportW / Math.max(1, viewportH);

    if (!this.camSettled) {
      this.camHeading.copy(this.fwd);
    } else {
      const swing = 1 - Math.exp(-dt * 4.2);
      this.camHeading.lerp(this.fwd, swing);
      this.camHeading.addScaledVector(this.dir, -this.camHeading.dot(this.dir)).normalize();
    }

    _v1.copy(this.camHeading);
    if (Math.abs(input.lookYaw) > 1e-4) {
      _v1.applyAxisAngle(this.dir, -input.lookYaw * 0.95);
      _v1.addScaledVector(this.dir, -_v1.dot(this.dir)).normalize();
    }

    const baseFov = this.viewMode === 'cockpit' ? 56 : 50;
    const boostFov = reducedMotion() ? 0 : this.boostSmooth * 7.5;
    const minH = THREE.MathUtils.degToRad(50);
    const minV = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(minH * 0.5) / Math.max(aspect, 0.35)));
    const chaseFov = Math.min(78, Math.max(baseFov + boostFov, minV));

    const bodyRefR = this.cloudDeck ? 1 : Math.min(this.radius * 0.88, Math.max(0.88, this.body.extent * 0.56));
    const limbDip = Math.acos(THREE.MathUtils.clamp(bodyRefR / Math.max(this.radius, 0.5), 0.15, 0.95));

    if (this.viewMode === 'cockpit') {
      _camPos.copy(this.dir).multiplyScalar(this.radius + u * 0.2).addScaledVector(this.fwd, u * 0.6);
      const radial = _v4.copy(_camPos).normalize();
      const fwdHoriz = _v5.copy(_v1).addScaledVector(radial, -_v1.dot(radial)).normalize();
      const camPitch = THREE.MathUtils.clamp(limbDip * 0.96 + this.brakeSmooth * 0.22 - input.lookPitch * 0.34, 0.30, 1.36);
      const lookDir = _v2
        .copy(fwdHoriz)
        .multiplyScalar(Math.cos(camPitch))
        .addScaledVector(radial, -Math.sin(camPitch))
        .normalize();
      _camTarget.copy(_camPos).addScaledVector(lookDir, Math.max(1.5, this.radius * 0.8));
      _camUp.copy(radial);
      if (!reducedMotion() && Math.abs(this.bank) > 1e-4) {
        _camUp.applyAxisAngle(fwdHoriz, this.bank * 0.24).normalize();
      }
    } else {
      // Geometrically invariant orbital framing: compute the true limb dip of this celestial body
      // at the current orbital radius, place the camera behind & above along that sightline so the
      // Scout Skiff ALWAYS sits ~7° above screen center while the colossal body fills the lower 60%.
      const backDist = u * (4.1 + this.boostSmooth * 0.85);
      const camPitch = THREE.MathUtils.clamp(limbDip + this.brakeSmooth * 0.14 - input.lookPitch * 0.28, 0.34, 1.32);
      // Place camera slightly above the craft's sightline so the skiff sits ~6° above center.
      const craftPitch = Math.max(0.12, camPitch - 0.13);
      const backHoriz = Math.cos(craftPitch) * backDist;
      const outLift = Math.sin(craftPitch) * backDist;
      const backAngle = backHoriz / Math.max(this.radius, 0.8);
      const camDir = _v2.copy(this.dir).multiplyScalar(Math.cos(backAngle)).addScaledVector(_v1, -Math.sin(backAngle)).normalize();
      const wantPos = _v3.copy(camDir).multiplyScalar(this.radius + outLift);
      if (!this.camSettled) {
        this.camPosSmooth.copy(wantPos);
        this.camSettled = true;
      } else {
        this.camPosSmooth.lerp(wantPos, 1 - Math.exp(-dt * 9.0));
      }
      _camPos.copy(this.camPosSmooth);

      const radial = _v4.copy(_camPos).normalize();
      const fwdHoriz = _v5.copy(_v1).addScaledVector(radial, -_v1.dot(radial)).normalize();
      const lookDir = _v2
        .copy(fwdHoriz)
        .multiplyScalar(Math.cos(camPitch))
        .addScaledVector(radial, -Math.sin(camPitch))
        .normalize();
      _camTarget.copy(_camPos).addScaledVector(lookDir, Math.max(1.5, this.radius * 0.8));

      _camUp.copy(radial);
      if (!reducedMotion() && Math.abs(this.bank) > 1e-4) {
        _camUp.applyAxisAngle(fwdHoriz, this.bank * 0.2).normalize();
      }
    }

    _mat.lookAt(_camPos, _camTarget, _camUp);
    const chaseQuat = _qA.setFromRotationMatrix(_mat);
    const chaseDist = _camPos.length();
    const chaseDir = _v1.copy(_camPos).divideScalar(Math.max(chaseDist, 1e-4));

    const b = easeInOutCubic(this.diveBlend);
    let finalFov = chaseFov;
    let finalNear = 0.02;

    if (b >= 0.999) {
      camera.position.copy(_camPos);
      camera.quaternion.copy(chaseQuat);
      camera.up.copy(_camUp);
    } else {
      const orbitPos = _v2.copy(this.orbitDir).multiplyScalar(this.orbitDist);
      _mat.lookAt(orbitPos, _v3.set(0, 0, 0), this.orbitUp);
      const orbitQuat = _qB.setFromRotationMatrix(_mat);

      const dirNow = _v4;
      cameraArc(this.orbitDir, chaseDir, orbitQuat, chaseQuat,
        Math.min(1, b * 1.12), easeInOutCubic(Math.min(1, b * 1.05)), dirNow, _qSlerp);
      const distNow = Math.exp(Math.log(this.orbitDist) + (Math.log(chaseDist) - Math.log(this.orbitDist)) * b);
      camera.position.copy(dirNow).multiplyScalar(distNow);

      camera.quaternion.copy(_qSlerp);
      camera.up.set(0, 1, 0).applyQuaternion(_qSlerp).normalize();

      finalFov = this.orbitFov + (chaseFov - this.orbitFov) * b;
      finalNear = 0.05 + (finalNear - 0.05) * b;
    }

    if (Math.abs(camera.fov - finalFov) > 0.02 || Math.abs(camera.near - finalNear) > 0.0005) {
      camera.fov = finalFov;
      camera.near = finalNear;
      camera.aspect = aspect;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
  }

  private nearestAnchorLabel(): string | null {
    const anchors = this.body.anchors();
    if (!anchors.length) return null;
    let bestDot = Math.cos(0.45);
    let priority = false;
    let bestLabel: string | null = null;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      this.anchorDir.fromArray(a.position);
      if (this.anchorDir.lengthSq() < 1e-6) continue;
      this.anchorDir.transformDirection(this.body.root.matrixWorld);
      const d = this.dir.dot(this.anchorDir);
      const named = a.trait && this.traits.find(t => t.id === a.trait);
      // Announce a named sight while approaching it, before passing overhead.
      const ahead = d > 0.58 && this.fwd.dot(this.anchorDir) > 0.24;
      if (named && (ahead || d > Math.cos(0.45)) && (!priority || d > bestDot)) {
        bestDot = d;
        priority = true;
        bestLabel = sighting(named.name, this.dir, this.fwd, this.anchorDir);
      } else if (!priority && d > bestDot) {
        bestDot = d;
        bestLabel = TOPIC_LABELS[a.topic] ?? null;
      }
    }
    return bestLabel;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.craft.dispose();
    if (this.env.usesKeyLight) this.setSun(this.originalSun);
  }
}

const IDLE_INPUT: ExploreInputState = {
  turn: 0,
  climb: 0,
  boost: false,
  brake: false,
  lookYaw: 0,
  lookPitch: 0,
};
