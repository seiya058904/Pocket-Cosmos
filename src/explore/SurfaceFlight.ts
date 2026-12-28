import * as THREE from 'three';
import type { TerrestrialView } from '../bodies/terrestrial/TerrestrialView';
import type { BodySpec } from '../cosmos/spec';
import { propScale } from '../planet/params';
import { reducedMotion } from '../ui/motion';
import { heading } from './sighting';
import { FlightCamera } from './cameraArc';
import { ScoutCraft } from './ScoutCraft';
import { SurfaceGuide } from './SurfaceGuide';
import { SurfaceSampler, type GroundSample } from './SurfaceSampler';
import type {
  ExploreInputState,
  ExploreLightMode,
  ExploreSession,
  ExploreTelemetry,
  ExploreViewMode,
  FlightAudioState,
} from './types';

const LOOKAHEAD_STEPS = [1.0, 2.2, 3.6] as const;
const LOOKAHEAD_WEIGHTS = [0.92, 0.72, 0.45] as const;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _right = new THREE.Vector3();
const _camPosL = new THREE.Vector3();
const _camTargetL = new THREE.Vector3();
const _camUpL = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _matInv = new THREE.Matrix4();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();


/** Advance unit sphere point `dir` along unit tangent `fwd` by great-circle angle `rad` (in-place). */
export function advanceGreatCircle(dir: THREE.Vector3, fwd: THREE.Vector3, rad: number): void {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = dir.x * c + fwd.x * s;
  const dy = dir.y * c + fwd.y * s;
  const dz = dir.z * c + fwd.z * s;
  const fx = fwd.x * c - dir.x * s;
  const fy = fwd.y * c - dir.y * s;
  const fz = fwd.z * c - dir.z * s;
  dir.set(dx, dy, dz).normalize();
  fwd.set(fx, fy, fz);
  fwd.addScaledVector(dir, -fwd.dot(dir)).normalize();
}

/** Slerp two unit vectors safely even when nearly antipodal. */
function slerpDirection(a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const dot = THREE.MathUtils.clamp(a.dot(b), -1, 1);
  if (dot > 0.9999) return out.copy(a).lerp(b, t).normalize();
  if (dot < -0.9995) {
    // Pick a deterministic orthogonal axis for 180° swing around the planet rather than through it.
    const axis = _v5.set(Math.abs(a.y) < 0.9 ? 0 : 1, Math.abs(a.y) < 0.9 ? 1 : 0, 0).cross(a).normalize();
    return out.copy(a).applyAxisAngle(axis, Math.PI * t).normalize();
  }
  _qA.setFromUnitVectors(a, b);
  _qB.identity().slerp(_qA, t);
  return out.copy(a).applyQuaternion(_qB).normalize();
}

export interface SurfaceFlightTuning {
  modeLabel: string;
  cruiseMul: number;
  minAltMul: number;
  maxAltMul: number;
  startAltMul: number;
  floorClearanceMul: number;
}

const ARCHETYPE_TUNING: Partial<Record<string, Partial<SurfaceFlightTuning>>> = {
  skyisles: { modeLabel: '云岛巡航', cruiseMul: 4.18, minAltMul: .87, startAltMul: 1.34, maxAltMul: 4.16 },
  lava: { modeLabel: '熔岩低空巡航', minAltMul: 1.55, startAltMul: 2.25, floorClearanceMul: 0.9 },
  ecumenopolis: { modeLabel: '都会空域巡航', minAltMul: 1.45, maxAltMul: 5.2, startAltMul: 2.3, floorClearanceMul: 0.85 },
  ocean: { modeLabel: '海天掠波巡航', minAltMul: 1.05, startAltMul: 1.85 },
  glacier: { modeLabel: '极地冰原巡航', minAltMul: 1.15, startAltMul: 1.95 },
  crystal: { modeLabel: '晶域裂谷巡航', minAltMul: 1.3, startAltMul: 2.05 },
  xeno: { modeLabel: '异星丛林巡航', minAltMul: 1.25, startAltMul: 2.0 },
  eyeball: { modeLabel: '晨昏带巡航', minAltMul: 1.2, startAltMul: 2.05 },
  barren: { modeLabel: '岩星低空勘探', minAltMul: 1.15, startAltMul: 1.9 },
  desert: { modeLabel: '荒漠沙海巡航', minAltMul: 1.15, startAltMul: 1.95 },
};

/**
 * True spherical surface flight session for terrestrial planets (all 11 terrestrial archetypes).
 * Simulates in `PlanetView.spin` local coordinates so the craft, shadows and chase camera ride
 * seamlessly with the exact collected world's terrain, oceans, props and landmarks.
 */
export class SurfaceFlight implements ExploreSession {
  readonly kind = 'surface' as const;
  readonly modeLabel: string;
  readonly telemetry: ExploreTelemetry;

  private readonly guide: SurfaceGuide;
  private readonly sampler: SurfaceSampler;
  private readonly craft: ScoutCraft;
  private readonly unit: number;
  private readonly bodyRadiusKm: number;
  private readonly tuning: SurfaceFlightTuning;
  private readonly originalSun = new THREE.Vector3();
  private readonly atmoDensity: number;

  // Spherical flight state in planet-local `spin` coordinates.
  readonly dir = new THREE.Vector3(0, 1, 0);
  readonly fwd = new THREE.Vector3(0, 0, 1);
  radius = 1.12;
  private targetAlt: number;
  private radialVel = 0;
  private speed: number;
  private yawRate = 0;
  private bank = 0;
  private pitch = 0;
  private boostSmooth = 0;
  private brakeSmooth = 0;
  private bobPhase = 0;
  private diveBlend = 0;

  // Smoothed chase camera state (planet-local `spin` frame).
  private readonly camHeading = new THREE.Vector3(0, 0, 1);
  private readonly camPosSmooth = new THREE.Vector3();
  private readonly camLookPitch = { value: 0.35 };
  private camSettled = false;
  private observationDelay = 0;

  readonly flightCamera = new FlightCamera();
  private sunlight = 1;

  private viewMode: ExploreViewMode = 'chase';
  private lightMode: ExploreLightMode = 'follow';
  private readonly sampleOut: GroundSample = {
    radius: 1,
    terrainRadius: 1,
    ceilingRadius: 1,
    nx: 0,
    ny: 1,
    nz: 0,
    overWater: false,
    overLava: false,
  };
  private readonly lookSample: GroundSample = {
    radius: 1,
    terrainRadius: 1,
    ceilingRadius: 1,
    nx: 0,
    ny: 1,
    nz: 0,
    overWater: false,
    overLava: false,
  };
  private readonly camSample: GroundSample = {
    radius: 1,
    terrainRadius: 1,
    ceilingRadius: 1,
    nx: 0,
    ny: 1,
    nz: 0,
    overWater: false,
    overLava: false,
  };
  private readonly audioOut: FlightAudioState = { speed: 0.5, boost: 0, altitude: 0.3, atmospheric: 0.8 };
  private readonly sunWorld = new THREE.Vector3();
  private disposed = false;

  constructor(
    private readonly view: TerrestrialView,
    spec: BodySpec,
    radiusKm: number,
    initialSunWorld: THREE.Vector3,
    private readonly setSun: (dir: THREE.Vector3) => void,
    castShadow = true,
    private readonly sharedCraft?: ScoutCraft,
  ) {
    const p = view.params;
    const planet = view.planet;
    const info = planet.terrainInfo;
    this.originalSun.copy(initialSunWorld).normalize();
    this.bodyRadiusKm = Math.max(1, radiusKm || 6371);
    this.atmoDensity = THREE.MathUtils.clamp(p.atmoDensity, 0, 1.2);

    const overrides = ARCHETYPE_TUNING[spec.archetype] ?? {};
    this.tuning = {
      modeLabel: overrides.modeLabel ?? '地表巡航',
      cruiseMul: overrides.cruiseMul ?? 5.6,
      minAltMul: overrides.minAltMul ?? 1.2,
      maxAltMul: overrides.maxAltMul ?? 4.6,
      startAltMul: overrides.startAltMul ?? 1.95,
      floorClearanceMul: overrides.floorClearanceMul ?? 0.62,
    };
    this.modeLabel = this.tuning.modeLabel;

    // Normalize flight unit so both tiny diorama worlds (size ~0) and planetary-scale worlds (size ~1)
    // feel crisp, fast and free of close-range triangle/near-plane artifacts.
    this.unit = Math.max(0.028, propScale(p.size) * 0.9);
    this.targetAlt = this.tuning.startAltMul;
    this.speed = this.unit * this.tuning.cruiseMul;

    this.sampler = new SurfaceSampler(
      info ? info.mesh : null,
      p,
      planet.oceanRadius,
      planet.heightScale,
      info?.maxHeight ?? 0.6,
      planet.propSets,
      view.landmarks,
      view.sky?.chart,
    );

    this.guide = new SurfaceGuide(this.sampler.destinations());

    // Choose a dramatic spawn approaching the world's best landmark.
    planet.root.updateMatrixWorld(true);
    _matInv.copy(planet.spin.matrixWorld).invert();
    const sunLocal = _v1.copy(this.originalSun).transformDirection(_matInv).normalize();
    const spawn = this.sampler.pickSpawn(sunLocal,spec.archetype);
    this.dir.copy(spawn.dir);
    this.fwd.copy(spawn.fwd);
    this.camHeading.copy(spawn.fwd);

    const g0 = this.sampler.sample(this.dir.x, this.dir.y, this.dir.z, this.sampleOut);
    this.radius = g0.ceilingRadius + this.unit * this.targetAlt;

    // Eyeball worlds default to natural lighting so the iconic substellar-to-twilight climate stays anchored.
    if (spec.archetype === 'eyeball') {
      this.lightMode = 'natural';
      this.sunlight = 0;
    }

    this.craft = sharedCraft ?? new ScoutCraft(castShadow);
    const craftScale = this.unit * 0.54;
    this.craft.setVisible(true);
    this.craft.root.scale.setScalar(craftScale);
    planet.spin.add(this.craft.root);
    planet.spin.add(this.craft.wake);

    // Dissolve nearby clouds smoothly so flying through cloud decks feels misty rather than clipped.
    view.setFlightCloudFade(this.unit * 6.4);

    this.telemetry = {
      kind: 'surface',
      modeLabel: this.modeLabel,
      altitudeKm: Math.round((this.radius - g0.radius) * this.bodyRadiusKm),
      heading: heading(this.dir, this.fwd),
      altitudeNorm: 0.35,
      speedNorm: 0.55,
      boost: 0,
      overWater: g0.overWater,
      overLava: g0.overLava,
      nearestLandmark: this.sampler.nearestLandmark(this.dir),
      viewMode: this.viewMode,
      lightMode: this.lightMode,
      lightSupported: true,
      guideTarget: this.guide.sites.length ? null : undefined,
      pureView: false,
    };

    // Place craft immediately so the first frame of the dive already shows it on the horizon.
    this.syncCraftTransform(0);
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

  toggleGuide(): void {
    if (this.guide.name) this.guide.stop();
    else this.guide.start(this.dir,this.fwd);
    this.telemetry.guideTarget = this.guide.name;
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

    // Sub-step spherical flight physics at <= 1/60s for rock-solid spring stability at any framerate.
    const steps = Math.max(1, Math.ceil(clampedDt / (1 / 60)));
    const h = clampedDt / steps;
    for (let s = 0; s < steps; s++) {
      this.stepPhysics(h, activeFlight ? input : IDLE_INPUT);
    }

    this.bobPhase += clampedDt * (2.6 + this.boostSmooth * 1.4);
    this.syncCraftTransform(time);

    // Keep sun shadow sphere wide enough to include the flying craft at any altitude.
    this.view.planet.shadowReach = Math.max(this.view.planet.shadowReach, this.radius + this.unit * 1.8);

    // Optional follow sunlight: keeps the landscape ahead warmly lit with crisp forward shadows.
    // PlanetView.update has already resolved spin.matrixWorld this frame.
    const target = this.lightMode === 'follow' ? 1 : 0;
    this.sunlight += (target - this.sunlight) * (1 - Math.exp(-clampedDt * 7));
    if (Math.abs(target - this.sunlight) < 0.001) this.sunlight = target;
    this.updateCarrySun();

    // Update craft ion thrusters & contrails.
    this.craft.updateEffects(
      time,
      clampedDt,
      this.boostSmooth,
      this.unit * 0.54,
      this.fwd,
      this.viewMode === 'chase' && this.diveBlend > 0.25,
    );

    // Update camera & apply orbit <-> flight blend.
    this.applyCamera(clampedDt, input, camera, viewportW, viewportH);

    // Refresh telemetry (reused object, zero allocations).
    const g = this.sampleOut; // Last physics substep, camera uses a separate sample.
    const altUnits = Math.max(0, this.radius - g.radius);
    const altRange = Math.max(1e-4, (this.tuning.maxAltMul - this.tuning.minAltMul) * this.unit);
    this.telemetry.heading = heading(this.dir, this.fwd, this.telemetry.heading);
    this.telemetry.altitudeKm = altUnits * this.bodyRadiusKm;
    this.telemetry.altitudeNorm = THREE.MathUtils.clamp((this.targetAlt - this.tuning.minAltMul) / (this.tuning.maxAltMul - this.tuning.minAltMul), 0, 1);
    const maxSpeed = this.unit * this.tuning.cruiseMul * 1.85;
    this.telemetry.speedNorm = THREE.MathUtils.clamp(this.speed / Math.max(maxSpeed, 1e-5), 0, 1);
    this.telemetry.boost = this.boostSmooth;
    this.telemetry.overWater = g.overWater;
    this.telemetry.overLava = g.overLava;
    this.observationDelay -= clampedDt;
    if (this.observationDelay <= 0) {
      this.telemetry.nearestLandmark = this.sampler.nearestLandmark(this.dir, 0.34, this.fwd);
      this.observationDelay = 0.08;
    }

    this.audioOut.speed = this.telemetry.speedNorm;
    this.audioOut.boost = this.boostSmooth;
    this.audioOut.altitude = THREE.MathUtils.clamp(altUnits / altRange, 0, 1);
    this.audioOut.atmospheric = THREE.MathUtils.clamp(this.atmoDensity, 0, 1);
    this.audioOut.bank = this.bank / .62;
    this.audioOut.surface = g.overWater ? 'water' : g.overLava ? 'lava' : undefined;
  }

  audioState(): FlightAudioState {
    return this.audioOut;
  }

  private stepPhysics(dt: number, input: ExploreInputState): void {
    const u = this.unit;
    const boostWant = input.boost && !input.brake ? 1 : 0;
    const brakeWant = input.brake ? 1 : 0;
    this.boostSmooth += (boostWant - this.boostSmooth) * (1 - Math.exp(-dt * 6.5));
    this.brakeSmooth += (brakeWant - this.brakeSmooth) * (1 - Math.exp(-dt * 7.5));

    if (this.guide.name && Math.abs(input.turn)>.055) this.guide.stop();
    const assisted = this.guide.steer(this.dir,this.fwd,dt);
    if (this.guide.sites.length) this.telemetry.guideTarget = this.guide.name;
    const routeSpeed = this.guide.cruise + (1-this.guide.cruise)*this.boostSmooth*.68;
    const cruiseSpeed = u * this.tuning.cruiseMul*routeSpeed;
    const targetSpeed = cruiseSpeed * (1 + this.boostSmooth * 0.85 - this.brakeSmooth * 0.94);
    this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-dt * 5.2));

    // Responsive yaw with aerodynamic bank-into-turn feel.
    const maxYaw = 1.78 - this.boostSmooth * 0.25;
    const targetYaw = -(this.guide.name ? assisted : input.turn) * maxYaw;
    this.yawRate += (targetYaw - this.yawRate) * (1 - Math.exp(-dt * 8.5));
    if (Math.abs(this.yawRate) > 1e-5) {
      this.fwd.applyAxisAngle(this.dir, this.yawRate * dt);
      this.fwd.addScaledVector(this.dir, -this.fwd.dot(this.dir)).normalize();
    }

    // Move along spherical great circle.
    // Finish the approach before overflying the landmark. Steer and
    // climb remain live on the last part of the dive.
    const travel = .057+.943*THREE.MathUtils.smoothstep(this.diveBlend,.69,1);
    const arcAngle = (this.speed * dt * travel) / Math.max(this.radius, .5);
    advanceGreatCircle(this.dir, this.fwd, arcAngle);

    // Target altitude adjusted by climb input.
    const climbRate = (2.57 - this.brakeSmooth*1.42);
    this.targetAlt = THREE.MathUtils.clamp(
      this.targetAlt + input.climb * climbRate * dt,
      this.tuning.minAltMul,
      this.tuning.maxAltMul,
    );

    // The sample directly below is shared with the floor constraint and telemetry.
    let lookCeiling = 0;
    for (let i = 0; i < LOOKAHEAD_STEPS.length; i++) {
      const distAhead = LOOKAHEAD_STEPS[i] * u * (.62+.38*travel+.61*this.boostSmooth-.43*this.brakeSmooth);
      // Steer the preview along the emerging bend. Looking down the old
      // tangent during a turn can miss a ridge at the inside wingtip.
      const anticipation = Math.min(.48,distAhead/Math.max(1e-5,this.speed))*.49;
      _v2.copy(this.fwd).applyAxisAngle(this.dir,this.yawRate*anticipation);
      const ang = distAhead / Math.max(this.radius, 0.5);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      _v1.copy(this.dir).multiplyScalar(c).addScaledVector(_v2, s).normalize();
      const g = this.sampler.sample(_v1.x, _v1.y, _v1.z, this.lookSample);
      const effective = g.ceilingRadius * LOOKAHEAD_WEIGHTS[i] + g.radius * (1 - LOOKAHEAD_WEIGHTS[i])
        - i * u * (.43-.22*this.boostSmooth);
      if (effective > lookCeiling) lookCeiling = effective;
    }

    const below = this.sampler.sample(this.dir.x, this.dir.y, this.dir.z, this.sampleOut);
    const desiredRadius = Math.max(below.ceilingRadius, lookCeiling) + this.targetAlt * u;
    const maxRadius = this.sampler.maxSurfaceRadius + (this.tuning.maxAltMul + 0.8) * u;
    const clampedDesired = Math.min(desiredRadius, maxRadius);

    // Critically damped vertical suspension spring.
    const rate = clampedDesired > this.radius ? 6.95+1.26*this.boostSmooth : 5.35;
    const springK = rate*rate;
    const damp = 1.95*rate;
    const acc = (clampedDesired - this.radius) * springK - this.radialVel * damp;
    this.radialVel += acc * dt;
    this.radius += this.radialVel * dt;

    // Hard safety clearance above ground, lava, trees and skyscrapers.
    const hardFloor = below.ceilingRadius + u * this.tuning.floorClearanceMul;
    if (this.radius < hardFloor) {
      this.radius = hardFloor;
      if (this.radialVel < 0) this.radialVel = 0;
    }
    if (this.radius > Math.max(maxRadius, hardFloor)) {
      this.radius = Math.max(maxRadius, hardFloor);
      if (this.radialVel > 0) this.radialVel = 0;
    }

    // Visual banking & pitch attitude.
    const calm = reducedMotion();
    const targetBank = calm ? 0 : THREE.MathUtils.clamp(-this.yawRate * 0.36, -0.62, 0.62);
    this.bank += (targetBank - this.bank) * (1 - Math.exp(-dt * 8.0));
    const targetPitch = calm ? 0 : THREE.MathUtils.clamp(this.radialVel / Math.max(this.speed * 0.85, 1e-4) + input.climb * 0.14, -0.34, 0.38);
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-dt * 7.5));
  }

  private syncCraftTransform(_time: number): void {
    const calm = reducedMotion();
    const bob = calm ? 0 : Math.sin(this.bobPhase) * this.unit * 0.045;
    this.craft.root.position.copy(this.dir).multiplyScalar(this.radius + bob);

    // Build orthonormal craft frame: +Z forward, +Y radial up, +X left = up × fwd.
    _right.crossVectors(this.dir, this.fwd).normalize();
    _mat.makeBasis(_right, this.dir, this.fwd);
    this.craft.root.quaternion.setFromRotationMatrix(_mat);
    // Apply local pitch (around X) and aerodynamic bank (around Z).
    if (Math.abs(this.pitch) > 1e-4) {
      _qA.setFromAxisAngle(_v1.set(1, 0, 0), -this.pitch);
      this.craft.root.quaternion.multiply(_qA);
    }
    if (Math.abs(this.bank) > 1e-4) {
      _qA.setFromAxisAngle(_v1.set(0, 0, 1), this.bank);
      this.craft.root.quaternion.multiply(_qA);
    }
  }

  private updateCarrySun(): void {
    // Place key light behind-left of the craft at 38° elevation so every hill & tree ahead shows crisp relief.
    const el = THREE.MathUtils.degToRad(38);
    const az = THREE.MathUtils.degToRad(32);
    _right.crossVectors(this.dir, this.fwd).normalize();
    // Behind-left tangent: -fwd * cos(az) + right * sin(az)
    _v1
      .copy(this.fwd)
      .multiplyScalar(-Math.cos(az))
      .addScaledVector(_right, Math.sin(az))
      .normalize();
    _v2.copy(this.dir).multiplyScalar(Math.sin(el)).addScaledVector(_v1, Math.cos(el)).normalize();
    // Transform from planet.spin local space into world space.
    this.sunWorld.copy(_v2).transformDirection(this.view.planet.spin.matrixWorld).normalize();
    // Smoothly blend from originalSun during dive so lighting never snaps.
    const k = this.diveBlend * this.sunlight;
    if (k < 0.999) {
      slerpDirection(this.originalSun, this.sunWorld, k, _v3);
      this.setSun(_v3);
    } else {
      this.setSun(this.sunWorld);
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

    // Smoothly swing chase heading behind craft forward vector.
    if (!this.camSettled) {
      this.camHeading.copy(this.fwd);
    } else {
      const swing = 1 - Math.exp(-dt * 4.8);
      this.camHeading.lerp(this.fwd, swing);
      this.camHeading.addScaledVector(this.dir, -this.camHeading.dot(this.dir)).normalize();
    }

    // Optional subtle free-look yaw/pitch from pointer drag.
    _v1.copy(this.camHeading);
    if (Math.abs(input.lookYaw) > 1e-4) {
      _v1.applyAxisAngle(this.dir, -input.lookYaw * 0.85);
      _v1.addScaledVector(this.dir, -_v1.dot(this.dir)).normalize();
    }

    const baseFov = this.viewMode === 'cockpit' ? 62 : 55;
    const boostFov = reducedMotion() ? 0 : this.boostSmooth * 8.5;
    // Portrait phones widen vertical FOV so horizontal FOV stays >= 52°.
    const minH = THREE.MathUtils.degToRad(52);
    const minVForPortrait = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(minH * 0.5) / Math.max(aspect, 0.35)));
    const chaseFov = Math.min(82, Math.max(baseFov + boostFov, minVForPortrait));

    if (this.viewMode === 'cockpit') {
      // Unobstructed aerial cinematography ahead of nose.
      _camPosL.copy(this.dir).multiplyScalar(this.radius + u * 0.25).addScaledVector(this.fwd, u * 0.65);
      const nose = _v2.copy(_camPosL).normalize();
      const floor = this.sampler.sample(nose.x, nose.y, nose.z, this.camSample).ceilingRadius;
      _camPosL.setLength(Math.max(_camPosL.length(), floor + u * 0.35));
      const dip = Math.acos(THREE.MathUtils.clamp(this.sampler.oceanRadius/_camPosL.length(),.45,1));
      const want = THREE.MathUtils.clamp(dip-.055+this.brakeSmooth*.195,.175,.716);
      this.camLookPitch.value += (want-this.camLookPitch.value)*(1-Math.exp(-dt*5.8));
      const lookPitch = -Math.tan(this.camLookPitch.value-input.lookPitch*.49);
      _camTargetL
        .copy(_camPosL)
        .addScaledVector(_v1, u * 5.0)
        .addScaledVector(this.dir, u * 5.0 * lookPitch);
      _camUpL.copy(this.dir);
    } else {
      // Third-person horizon-framed chase camera behind & above the Scout Skiff.
      const backDist = u * (3.35 + this.boostSmooth * 0.72);
      const heightOff = u * (1.42 + this.boostSmooth * 0.14);
      const backAngle = backDist / Math.max(this.radius, 0.5);
      const c = Math.cos(backAngle);
      const s = Math.sin(backAngle);
      const camDir = _v2.copy(this.dir).multiplyScalar(c).addScaledVector(_v1, -s).normalize();
      let camR = this.radius + heightOff;

      // Ensure chase camera NEVER clips into mountains or tall structures behind the craft.
      const camGround = this.sampler.sample(camDir.x, camDir.y, camDir.z, this.camSample);
      const minCamR = camGround.ceilingRadius + u * 0.65;
      if (camR < minCamR) camR = minCamR;

      const wantPos = _v3.copy(camDir).multiplyScalar(camR);
      if (!this.camSettled) {
        this.camPosSmooth.copy(wantPos);
        this.camSettled = true;
      } else {
        const k = 1 - Math.exp(-dt * (this.radialVel > 0 ? 14. : 10.));
        this.camPosSmooth.lerp(wantPos, k);
        // Keep smoothed camera safely outside terrain too.
        const rLen = this.camPosSmooth.length();
        const smDir = _v4.copy(this.camPosSmooth).divideScalar(Math.max(rLen, 1e-4));
        const gSm = this.sampler.sample(smDir.x, smDir.y, smDir.z, this.camSample);
        const floor = Math.max(gSm.ceilingRadius + u * .55, this.radius+u*1.09);
        if (rLen < floor) this.camPosSmooth.copy(smDir).multiplyScalar(floor);
      }
      _camPosL.copy(this.camPosSmooth);

      // Frame curved horizon ~28% above center while anchoring the Scout Skiff comfortably in the lower half.
      const rCam = _camPosL.length();
      const refR = Math.min(rCam - 1e-3, this.sampler.oceanRadius);
      const horizonDip = Math.acos(THREE.MathUtils.clamp(refR / rCam, 0.1, 1));
      const halfV = THREE.MathUtils.degToRad(chaseFov * 0.5);
      const wantPitch = THREE.MathUtils.clamp(horizonDip - halfV * (0.32 - this.brakeSmooth * 0.26), 0.06, 0.72);
      this.camLookPitch.value += (wantPitch - this.camLookPitch.value) * (1 - Math.exp(-dt * 7.0));

      const radial = _v4.copy(_camPosL).normalize();
      const fwdHoriz = _v5.copy(_v1).addScaledVector(radial, -_v1.dot(radial)).normalize();
      // Keep the skiff in the middle third even above steep terrain.
      // Apply the pilot's look offset outside the automatic framing.
      const toShip = _v3.copy(this.craft.root.position).sub(_camPosL);
      const axis = Math.atan2(-toShip.dot(radial),toShip.dot(fwdHoriz));
      const pitch = THREE.MathUtils.clamp(this.camLookPitch.value,axis-.172,axis+.129) - input.lookPitch*.31;
      const lookDir = _v2
        .copy(fwdHoriz)
        .multiplyScalar(Math.cos(pitch))
        .addScaledVector(radial, -Math.sin(pitch))
        .normalize();
      _camTargetL.copy(_camPosL).addScaledVector(lookDir, u * 6.0);

      // Subtle camera bank roll (22% of craft bank) keeps turns visceral without horizon disorientation.
      _camUpL.copy(radial);
      if (!reducedMotion() && Math.abs(this.bank) > 1e-4) {
        _camUpL.applyAxisAngle(fwdHoriz, this.bank * 0.22).normalize();
      }
    }

    // Build chase quaternion in planet-local space.
    _mat.lookAt(_camPosL, _camTargetL, _camUpL);
    const chaseQuat = _qA.setFromRotationMatrix(_mat);
    const world = this.view.planet.spin.matrixWorld;
    _camPosL.applyMatrix4(world);
    _qWorld.setFromRotationMatrix(world).multiply(chaseQuat).normalize();
    this.flightCamera.apply(camera, _camPosL, _qWorld, chaseFov, Math.min(0.015, u * 0.25),
      aspect, this.diveBlend, dt, this.sampler.oceanRadius, this.sampler.maxSurfaceRadius + u);
    if (this.flightCamera.changingView || this.diveBlend < 1) {
      // Smoothing two safe endpoints can still skim a ridge between them.
      const eye = _v1.copy(camera.position).applyMatrix4(_matInv.copy(world).invert());
      const distance = eye.length();
      eye.normalize();
      const floor = this.sampler.sample(eye.x, eye.y, eye.z, this.camSample).ceilingRadius + 0.35 * u;
      if (distance < floor) camera.position.copy(eye).multiplyScalar(floor).applyMatrix4(world);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.sharedCraft) this.craft.detach();
    else this.craft.dispose();
    this.view.planet.shadowReach = this.view.sky?.radius ?? 0;
    this.view.setFlightCloudFade(0);
    this.setSun(this.originalSun);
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
