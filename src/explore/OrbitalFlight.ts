import * as THREE from 'three';
import type { AnchorTopic, BodyView } from '../bodies/BodyView';
import type { StarRender } from '../bodies/star/params';
import type { GiantRender } from '../bodies/giant/params';
import type { StructureRender } from '../bodies/structure/params';
import type { CometParams } from '../bodies/anomaly/params';
import type { BodySpec } from '../cosmos/spec';
import { reducedMotion } from '../ui/motion';
import { heading, sighting } from './sighting';
import { FlightCamera } from './cameraArc';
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
const _v5 = new THREE.Vector3();
const _right = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();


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

/**
 * The catalogue lists the physical primary, while some views have an
 * intentionally enlarged outer envelope. Keep the two radii separate.
 * The visible radius is the feature the camera follows in a close pass.
 */
export function orbitalScale(spec: BodySpec): { nominal: number; visible: number } {
  const p = spec.render;
  const star = p.star as StarRender | undefined;
  if (star) {
    const visible = star.binary ? star.binary.sep*.25 + .5*star.radius
      : star.pulsar || star.nebula ? .124 : star.magnetar ? star.radius*.76 : star.radius;
    return { nominal: star.radius, visible };
  }
  const hull = p.structure as StructureRender | undefined;
  if (hull) return { nominal: hull.radius, visible: hull.radius*.61 };
  switch (spec.archetype) {
    case 'blackhole': return { nominal: Number(p.rs), visible: Number(p.rs)*2.64 };
    case 'protodisc': return { nominal: Number(p.discOut), visible: .47 };
    case 'comet': {
      const [a,b,c] = (p as unknown as CometParams).axes;
      return { nominal: Math.cbrt(a*b*c), visible: .48*(a+b) };
    }
    case 'galaxy': return { nominal: 1, visible: .365 };
    case 'nebula': return { nominal: 1.2, visible: .58 };
    case 'shattered': return { nominal: 1, visible: .82 };
    default: return { nominal: 1, visible: 1 };
  }
}

export function orbitalEnvelopeFor(spec: BodySpec, extent: number): OrbitalEnvelope {
  const e = Math.max(1, extent);
  const arch = spec.archetype;
  const hasRings = Boolean((spec.render.giant as GiantRender | undefined)?.rings);

  if (spec.family === 'giant') {
    const minR = 1.076;
    const startR = hasRings ? Math.min(e * 1.04, 1.97) : arch === 'tempest' ? 1.38 : 1.51;
    return {
      modeLabel: arch === 'tempest' ? '追逐风眼' : hasRings ? '星环掠飞' : arch === 'roguegiant' ? '暗域近轨' : '云顶近轨',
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
    const compact = arch === 'pulsar' || arch === 'whitedwarf';
    const minR = arch === 'magnetar' ? .576 : compact ? .34 : arch === 'binary' ? 1.52 : 1.185;
    return {
      modeLabel: arch === 'magnetar' ? '磁场穿行' : arch === 'binary' ? '双星巡游' : arch === 'pulsar' ? '脉冲巡视' : arch === 'whitedwarf' ? '星云巡游' : '日冕近轨',
      minR,
      startR: compact ? 1.22 : arch === 'magnetar' ? 1.12 : Math.max(minR + .51, e * 1.12),
      maxR: Math.max(4.5, e * 2.3),
      startLat: 0.24,
      cruiseSpeed: compact ? .23 : arch === 'magnetar' ? .29 : .48,
      equatorialGuard: arch === 'binary' ? 0.14 : 0,
      subjectPull: 0.62,
      usesKeyLight: false,
    };
  }
  if (arch === 'cylinder') {
    return {
      modeLabel: '方舟内航', minR: e*1.09, startR: e*1.67, maxR: e*3.6,
      startLat: .21, cruiseSpeed: .36, equatorialGuard: 0, subjectPull: .69, usesKeyLight: true,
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
  if (arch === 'galaxy') {
    return {
      modeLabel: '旋臂漫游', minR: .38, startR: 1.31, maxR: 3.81,
      startLat: .34, cruiseSpeed: .21, equatorialGuard: 0, subjectPull: .43, usesKeyLight: false,
    };
  }
  if (arch === 'comet') {
    return {
      modeLabel: '彗尾穿行', minR: 1.09, startR: 1.65, maxR: Math.max(4.6,e * 2.25),
      startLat: .25, cruiseSpeed: .29, equatorialGuard: 0, subjectPull: .62, usesKeyLight: true,
    };
  }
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
  private readonly kmPerUnit: number;
  private readonly visibleRadius: number;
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
  private camSettled = false;

  readonly flightCamera = new FlightCamera();
  private sunlight = 1;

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
    private readonly sharedCraft?: ScoutCraft,
  ) {
    this.originalSun.copy(initialSunWorld).normalize();
    const { nominal, visible } = orbitalScale(spec);
    this.kmPerUnit = (radiusKm > 0 ? radiusKm : 1) / Math.max(.001,nominal);
    this.visibleRadius = visible;
    this.env = orbitalEnvelopeFor(spec, body.extent);
    this.modeLabel = this.env.modeLabel;
    this.unit = THREE.MathUtils.clamp(Math.min(body.extent * .041, this.env.minR * .069),.024,.116);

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
    if (spec.archetype === 'galaxy') {
      // A tangent through an arm otherwise spends its entire orbit in
      // the dust lane. Enter obliquely so the disc opens up before us.
      const meridian = _v2.crossVectors(this.planeNormal,_v1.set(1,0,0)).normalize();
      this.dir.copy(meridian).multiplyScalar(.68).addScaledVector(this.planeNormal,.74).normalize();
      this.fwd.crossVectors(this.planeNormal,this.dir).normalize().applyAxisAngle(this.dir,-.43);
    }
    this.camHeading.copy(this.fwd);

    this.radius = Math.max(this.env.startR, this.clearanceRadius());
    this.targetRadius = this.env.startR;
    this.speed = this.env.cruiseSpeed;

    // Non-self-luminous bodies default to grazing follow sunlight so cloud bands & megastructures shine;
    // stars/blackholes/nebulae stay on natural light (and L toggles scenic framing lock!).
    this.lightMode = this.env.usesKeyLight ? 'follow' : 'natural';

    this.craft = sharedCraft ?? new ScoutCraft(false);
    this.craft.setVisible(true);
    this.craft.root.scale.setScalar(this.unit * .635);
    this.scene.add(this.craft.root);
    this.scene.add(this.craft.wake);

    this.telemetry = {
      kind: 'orbital',
      modeLabel: this.modeLabel,
      altitudeKm: this.radius * this.kmPerUnit,
      heading: heading(this.dir, this.fwd),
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
    if (mode !== this.viewMode) this.flightCamera.changeView(reducedMotion() ? 0 : 0.32);
    this.viewMode = mode;
    this.telemetry.viewMode = mode;
    this.craft.setVisible(mode === 'chase');
    if (mode === 'chase') this.craft.clearTrail();
  }

  setLightMode(mode: ExploreLightMode): void {
    this.lightMode = mode;
    this.telemetry.lightMode = mode;
  }

  setDiveBlend(t: number): void {
    this.diveBlend = THREE.MathUtils.clamp(t, 0, 1);
  }

  syncOrbitPose(camPos: THREE.Vector3, camUp: THREE.Vector3, fov: number, orientation?: THREE.Quaternion): void {
    this.flightCamera.start(camPos, camUp, fov, orientation);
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

    const target = this.lightMode === 'follow' ? 1 : 0;
    this.sunlight += (target - this.sunlight) * (1 - Math.exp(-clampedDt * 7));
    if (Math.abs(target - this.sunlight) < 0.001) this.sunlight = target;
    if (this.env.usesKeyLight) {
      this.updateOrbitalSun();
    }

    this.craft.updateEffects(
      time,
      clampedDt,
      this.boostSmooth,
      this.unit * .635,
      this.fwd,
      this.viewMode === 'chase' && this.diveBlend > 0.25,
    );

    this.applyCamera(clampedDt, input, camera, viewportW, viewportH);

    // Update telemetry & nearest BodyAnchor callout.
    const rSpan = Math.max(0.1, this.env.maxR - this.env.minR);
    this.telemetry.heading = heading(this.dir, this.fwd, this.telemetry.heading);
    this.telemetry.altitudeKm = this.radius * this.kmPerUnit;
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
    const clouds = this.cloudDeck ? 1-THREE.MathUtils.smoothstep(this.radius,1.07,1.76) : 0;
    this.audioOut.altitude = (1-.89*clouds)*(.56+.44*this.telemetry.altitudeNorm);
    this.audioOut.atmospheric = clouds*.95;
    this.audioOut.bank = this.bank / .56;
    this.audioOut.surface = clouds > 0 ? 'cloud' : undefined;
  }

  audioState(): FlightAudioState {
    return this.audioOut;
  }

  private clearanceRadius(direction = this.dir): number {
    let safeMinR = this.env.minR;
    if (this.env.equatorialGuard > 0) {
      const latitude = Math.abs(direction.dot(this.planeNormal));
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

    const arcAngle = (this.speed * dt) / Math.max(this.radius, .47);
    advanceGreatCircle(this.dir, this.fwd, arcAngle);

    // Orbital radius adjustment (W = expand orbit, S = dip closer to safe inner perimeter).
    // The same key travel covers a similar *fraction* of the visible
    // body at all scales. Near the inner edge a tap trims altitude.
    const span = this.env.maxR - this.env.minR;
    const throttle = THREE.MathUtils.smoothstep(this.targetRadius-this.env.minR,0,span*.42);
    const climbSpeed = span*(.16 + .42*throttle)*(1-.48*this.brakeSmooth);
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
    const k = this.diveBlend * this.sunlight;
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

    const bodyRefR = this.visibleRadius;
    const chase = this.viewMode === 'chase';
    const pull = this.env.subjectPull;
    const offset = chase ? .136 : 0;
    const back = chase ? u*(4.44 + this.boostSmooth*.73) : 0;
    // Solve the sightline from the camera, not from the nose of the ship.
    // An extended tail, a thin disc or stellar beams are not an opaque limb.
    // The angular radius and the chase boom both change during a dive.
    let aim = .9;
    for (let i = 0; i < 3; i++) {
      const lift = this.radius + back*Math.sin(aim-offset);
      const aft = back*Math.cos(aim-offset);
      const limb = Math.asin(Math.min(.987,bodyRefR/Math.hypot(lift,aft)));
      const lead = limb*THREE.MathUtils.lerp(.94-.49*pull,.90,
        THREE.MathUtils.smoothstep(limb,.39,1.16));
      aim = THREE.MathUtils.clamp(Math.PI/2 - lead - Math.atan2(aft,lift)
        + this.brakeSmooth*.18 - input.lookPitch*.51, .115,1.52);
    }
    if (chase) {
      const angle = aim-offset;
      _camPos.copy(this.dir).multiplyScalar(this.radius+Math.sin(angle)*back)
        .addScaledVector(_v1,-Math.cos(angle)*back);
      // The camera can still be on the far side of an inclined ring.
      if (this.env.equatorialGuard) {
        const min = this.clearanceRadius(_v3.copy(_camPos).normalize());
        if (_camPos.lengthSq() < min*min) {
          _camPos.setLength(min);
          const sight = _v3.copy(this.craft.root.position).sub(_camPos).normalize();
          aim = Math.min(1.535, Math.asin(THREE.MathUtils.clamp(-sight.dot(this.dir),-1,1))+offset);
        }
      }
    } else {
      _camPos.copy(this.dir).multiplyScalar(this.radius+u*.15).addScaledVector(this.fwd,u*.52);
    }
    _camTarget.copy(_camPos).addScaledVector(_v1,Math.cos(aim)).addScaledVector(this.dir,-Math.sin(aim));
    _camUp.copy(_v1).multiplyScalar(Math.sin(aim)).addScaledVector(this.dir,Math.cos(aim));
    if (!reducedMotion() && Math.abs(this.bank) > 1e-4) {
      _camUp.applyAxisAngle(_v2.copy(_camTarget).sub(_camPos).normalize(),this.bank*.23);
    }

    _mat.lookAt(_camPos, _camTarget, _camUp);
    const chaseQuat = _qA.setFromRotationMatrix(_mat);
    const clearance = this.env.equatorialGuard ? this.ringEdge * 1.08 : this.env.minR;
    this.flightCamera.apply(camera, _camPos, chaseQuat, chaseFov, Math.min(.02,u*.2),
      aspect, this.diveBlend, dt, bodyRefR, clearance);
    // A chase camera trails the pilot and may cross the ring plane later.
    if (this.env.equatorialGuard) {
      const min = this.clearanceRadius(_v1.copy(camera.position).normalize());
      if (camera.position.lengthSq() < min * min) camera.position.setLength(min);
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
    if (this.sharedCraft) this.craft.detach();
    else this.craft.dispose();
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
