import { MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { CylinderView } from '../bodies/structure/CylinderView';
import { reducedMotion } from '../ui/motion';
import { FlightCamera } from './cameraArc';
import type { ScoutCraft } from './ScoutCraft';
import type { ExploreInputState, ExploreLightMode, ExploreSession, ExploreTelemetry, ExploreViewMode, FlightAudioState } from './types';

const { clamp, lerp, smoothstep } = MathUtils;
const v = new Vector3(), right = new Vector3(), target = new Vector3(), up = new Vector3();
const pos = new Vector3(), rot = new Quaternion(), frame = new Quaternion(), m = new Matrix4();
const port = new Vector3(), portRot = new Quaternion();
const GATE = .48;
const PORT_ANGLE = Math.PI / 6;
const relax = (a: number, b: number, dt: number, rate: number) => lerp(a,b,1-Math.exp(-dt*rate));

/**
 * Two continuous paths meet just outside the aft collar. The outer arc
 * keeps clear of the hull. Inside the rotating frame pass through the
 * aperture between the six spokes, then fan out above the axial train.
 * Remember a cancelled approach in the frame where it actually stopped.
 */
class AirlockCamera extends FlightCamera {
  private readonly point = new Vector3();
  private readonly attitude = new Quaternion();
  private leaving = 0;
  private fromFov = 55;

  constructor(private readonly view: CylinderView) { super(); }

  override release(camera: PerspectiveCamera, blend: number, distance: number): void {
    this.leaving = blend;
    if (blend <= GATE) {
      super.release(camera,blend/GATE,distance);
      return;
    }
    this.view.cabin.worldToLocal(this.point.copy(camera.position));
    this.view.cabin.getWorldQuaternion(this.attitude).invert().multiply(camera.quaternion);
    this.fromFov = this.baseFov;
    this.startDistance = distance;
  }

  override reframe(distance: number): void {
    if (this.leaving) this.startDistance = distance;
  }

  render(camera: PerspectiveCamera, b: number, dt: number, aspect: number, fov: number): void {
    const { cabin, r } = this.view;
    const a = PORT_ANGLE, R = r.radius;
    const near = R*.008;
    cabin.getWorldQuaternion(frame);
    if (b < 1 || this.leaving) {
      // A constant radius of .392 R clears both hub (.239) and rim (.537).
      port.set(Math.cos(a)*R*.392,-r.half-.39,Math.sin(a)*R*.392);
      target.copy(port);
      target.y += 1;
      up.set(-Math.cos(a),0,-Math.sin(a));
      portRot.setFromRotationMatrix(m.lookAt(port,target,up));
      if (b <= GATE) {
        const t = b / GATE;
        port.applyMatrix4(cabin.matrixWorld);
        portRot.premultiply(frame);
        super.apply(camera,port,portRot,55,near,aspect,t,dt,.56,this.view.extent*1.16);
        return;
      }
      if (this.leaving) {
        pos.copy(this.point);
        rot.copy(this.attitude);
        fov = this.fromFov;
      }
      const t = clamp((b-GATE)/((this.leaving || 1)-GATE),0,1);
      const y = lerp(port.y,pos.y,t);
      const inside = smoothstep(y,-r.half+.012,Math.min(pos.y,-r.half+R*.92));
      // A cancellation while crossing the spokes still follows the bore.
      const k = pos.y <= -r.half+.012 ? 0 : inside;
      const az = Math.atan2(pos.z,pos.x)-a;
      const theta = a + Math.atan2(Math.sin(az),Math.cos(az))*k;
      const d = lerp(R*.392,Math.hypot(pos.x,pos.z),k);
      pos.set(d*Math.cos(theta),y,d*Math.sin(theta));
      rot.slerp(portRot,1-t);
      fov = lerp(55,fov,t);
    }
    pos.applyMatrix4(cabin.matrixWorld);
    rot.premultiply(frame);
    super.apply(camera,pos,rot,fov,near,aspect,1,dt,.5,1);
  }
}

/** In the drum the ground is outside the pilot and the zenith is the axis. */
export class HabitatFlight implements ExploreSession {
  readonly kind = 'habitat';
  readonly modeLabel = '方舟内航';
  readonly flightCamera: AirlockCamera;
  readonly dir = new Vector3();
  readonly fwd = new Vector3();
  readonly telemetry: ExploreTelemetry = {
    kind: this.kind, modeLabel: this.modeLabel, altitudeKm: 0, altitudeNorm: .5,
    heading: 0, speedNorm: .51, boost: 0, overWater: false, overLava: false,
    nearestLandmark: null, viewMode: 'chase', lightMode: 'natural', lightSupported: false, pureView: false,
  };
  private readonly sound: FlightAudioState = { speed: .5, boost: 0, altitude: .5, atmospheric: .58 };
  private b = 0;
  private angle = .048;
  private y: number;
  private course = -.05;
  private steering = 0;
  private altitude = .394;
  private climb = 0;
  private bank = 0;
  private brake = 0;
  private speed = .54;
  private readonly unit: number;

  constructor(private readonly view: CylinderView, readonly craft: ScoutCraft) {
    const { cabin, r } = view;
    this.flightCamera = new AirlockCamera(view);
    this.y = -r.half*.47;
    this.unit = r.radius*.045;
    craft.root.scale.setScalar(this.unit);
    cabin.add(craft.root,craft.wake);
    this.sync();
  }

  syncOrbitPose(p: Vector3, u: Vector3, f: number, q?: Quaternion): void { this.flightCamera.start(p,u,f,q); }
  setDiveBlend(t: number): void { this.b = clamp(t,0,1); }
  setViewMode(mode: ExploreViewMode): void {
    if (mode === this.telemetry.viewMode) return;
    this.telemetry.viewMode = mode;
    this.flightCamera.changeView(reducedMotion() ? 0 : .28);
    this.craft.clearTrail();
  }
  setLightMode(_mode: ExploreLightMode): void { /* Sunlight enters through the rotating skylights. */ }
  audioState(): FlightAudioState { return this.sound; }
  dispose(): void { this.craft.detach(); }

  private step(dt: number, input: ExploreInputState): void {
    const r = this.view.r, t = this.telemetry;
    t.boost = relax(t.boost,Number(input.boost && !input.brake),dt,6);
    this.brake = relax(this.brake,Number(input.brake),dt,8);
    this.speed = relax(this.speed,.54 + .46*t.boost - .49*this.brake,dt,5.6);
    this.climb = relax(this.climb,input.climb,dt,7.8);
    this.altitude = clamp(this.altitude + this.climb*dt*.32,.245,.668);
    const pace = this.speed*r.radius*1.04;
    const wall = Math.sign(this.y);
    const facing = wall*Math.cos(this.course);
    // A continuous turn at the end caps. Retain the pilot's chosen
    // direction when already banking toward a skylight.
    const guard = smoothstep(Math.abs(this.y)+.42*pace*Math.max(0,facing),r.half*.53,r.half*.84)
      * smoothstep(facing,-.48,-.04);
    const sense = wall*Math.sin(this.course);
    const bend = Math.abs(sense) > .024 ? Math.sign(sense) : Math.sign(this.steering || input.turn || 1);
    this.steering = relax(this.steering,lerp(input.turn*1.77,bend*2.35,guard),dt,8.3);
    this.course += this.steering*dt;
    this.angle += Math.sin(this.course)*pace*dt/((1-this.altitude)*r.radius);
    this.y = clamp(this.y+Math.cos(this.course)*pace*dt,-.86*r.half,.86*r.half);
    this.bank = relax(this.bank,reducedMotion() ? 0 : this.steering*.237,dt,7.3);
  }

  private sync(): void {
    const r = this.view.r;
    this.dir.set(-Math.cos(this.angle),0,-Math.sin(this.angle));
    this.fwd.set(-Math.sin(this.angle)*Math.sin(this.course),Math.cos(this.course),Math.cos(this.angle)*Math.sin(this.course));
    const root = this.craft.root;
    root.position.copy(this.dir).multiplyScalar(-r.radius*(1-this.altitude));
    root.position.y = this.y;
    root.quaternion.setFromRotationMatrix(m.makeBasis(right.crossVectors(this.dir,this.fwd),this.dir,this.fwd));
    root.rotateZ(this.bank);
    if (!reducedMotion()) root.rotateX(-this.climb*.17);
    // Grow from the hangar perspective without an abrupt near-plane pop.
    root.scale.setScalar(this.unit*smoothstep(this.b,.67,.92));
    this.craft.setVisible(this.b>.67 && this.telemetry.viewMode === 'chase');
  }

  update(time: number, dt: number, input: ExploreInputState, camera: PerspectiveCamera, w: number, h: number): void {
    const delta = Number.isFinite(dt) ? clamp(dt,0,.1) : 0;
    const steps = Math.max(1,Math.ceil(delta*60));
    if (this.b>.91) for (let i=0; i<steps; i++) this.step(delta/steps,input);
    this.sync();
    const t = this.telemetry, r = this.view.r;
    t.heading = (Math.round(MathUtils.radToDeg(this.course))%360+360)%360;
    t.altitudeKm = this.altitude*r.radiusKm;
    t.altitudeNorm = (this.altitude-.245)/(.668-.245);
    t.speedNorm = this.speed;
    const arc = Math.abs(Math.sin(this.angle*r.sectors*.5));
    t.nearestLandmark = Math.abs(this.y) > r.half*.72 ? '端部气闸'
      : arc < .29 ? '河谷上空' : arc < Math.sin(Math.PI*r.aperture*.5) ? '环壁城区' : '观星天窗';
    this.sound.speed = t.speedNorm;
    this.sound.boost = t.boost;
    this.sound.altitude = t.altitudeNorm;
    this.sound.bank = this.bank / .38;
    this.sound.surface = 'hull';

    const chase = t.viewMode === 'chase', unit = this.unit;
    v.copy(this.fwd).applyAxisAngle(this.dir,-input.lookYaw*.94);
    pos.copy(this.craft.root.position).addScaledVector(v,chase ? -unit*(5.38+t.boost*.58) : unit*.52)
      .addScaledVector(this.dir,unit*(chase ? 1.46 : .24));
    pos.y = clamp(pos.y,-r.half*.913,r.half*.913);
    target.copy(pos).addScaledVector(v,1).addScaledVector(this.dir,
      (chase ? -.166 : -.122) - .22*this.brake + input.lookPitch*.47 + this.climb*.11);
    up.copy(this.dir).applyAxisAngle(v,this.bank*.26);
    rot.setFromRotationMatrix(m.lookAt(pos,target,up));
    const aspect = w/Math.max(1,h);
    const fov = (chase ? 58 : 65)+(reducedMotion() ? 0 : t.boost*7);
    this.flightCamera.render(camera,this.b,delta,aspect,Math.min(84,Math.max(fov,MathUtils.radToDeg(2*Math.atan(.45/aspect)))));
    this.craft.updateEffects(time,delta,t.boost,unit,this.fwd,chase && this.b>.85);
  }
}
