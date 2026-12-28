import * as THREE from 'three';
import { GlassOrb, OrbStand } from '../fx/GlassOrb';
import { gradeAccent } from '../fx/palette';
import { Pod, type PodTier } from '../fx/Pod';
import { Stardust } from '../fx/Stardust';
import { reducedMotion } from '../ui/motion';
import type { DustFx, DustPhase, FxKit, GlassFx, PodFx } from './kits';
import type { Stage } from './Stage';

/** A glass orb (plus a brass stand in the museum) behind the flow's GlassFx interface. */
class OrbVisualImpl implements GlassFx {
  readonly object = new THREE.Group();
  private readonly orb: GlassOrb;
  private readonly stand: OrbStand | null;

  constructor(stage: Stage, grade: number, museum: boolean, seed: number) {
    this.orb = new GlassOrb(stage.post.glassUniforms, { radius: 1, detail: museum ? 'museum' : 'hero', seed });
    this.orb.setKeyLight(stage.sunDir);
    this.orb.setAccent(gradeAccent(grade), grade >= 3 ? 0.65 : 0.4);
    this.object.add(this.orb.group);
    this.stand = museum ? new OrbStand({ radius: 1, detail: 'museum' }) : null;
    if (this.stand) this.object.add(this.stand.group);
  }

  setRadius(r: number): void {
    this.orb.setRadius(r);
    this.stand?.setRadius(r);
  }

  setForm(t: number): void {
    this.orb.setForm(t);
  }

  setOpen(t: number): void {
    this.orb.setOpen(t);
  }

  setKeyLight(dir: THREE.Vector3): void {
    this.orb.setKeyLight(dir);
  }

  plaqueAnchor(out: THREE.Vector3): THREE.Vector3 {
    return this.stand ? this.stand.anchorWorldPosition(out) : this.object.getWorldPosition(out);
  }

  update(time: number, dt: number): void {
    this.orb.update(time, dt);
  }

  dispose(): void {
    this.orb.dispose();
    this.stand?.dispose();
    this.object.removeFromParent();
  }
}

class PodAdapter implements PodFx {
  readonly pod: Pod;
  constructor(tier: PodTier, stage: Stage) {
    this.pod = new Pod(tier, { quality: stage.quality.level });
  }
  get object(): THREE.Object3D {
    return this.pod.group;
  }
  get compileObjects(): readonly THREE.Object3D[] { return this.pod.compileObjects; }
  setTier(tier: number, dir = 1): void {
    const t = Math.max(0, Math.min(3, Math.round(tier))) as PodTier;
    this.pod.setTier(t, !reducedMotion(), dir);
  }
  setCharge(t: number): void {
    this.pod.setCharge(t);
  }
  setOpen(t: number): void {
    this.pod.setOpen(t);
  }
  setDepart(t: number): void {
    this.pod.setDepart(t);
  }
  setGradeHint(grade: number, strength: number): void {
    this.pod.setGradeHint(grade, strength);
  }
  update(time: number, dt: number, turn: number): void {
    this.pod.update(time, dt, turn);
  }
}

class DustAdapter implements DustFx {
  readonly dust: Stardust;
  constructor(stage: Stage) {
    this.dust = new Stardust({ quality: stage.quality.level });
  }
  get object(): THREE.Object3D {
    return this.dust.object;
  }
  setGrade(grade: number): void {
    this.dust.setGrade(grade);
  }
  setPhase(phase: DustPhase, t: number): void {
    switch (phase) {
      case 'burst':
        this.dust.setBurst(t);
        break;
      case 'disc':
        this.dust.setDisc(t);
        break;
      case 'condense':
        this.dust.setCondense(t);
        break;
      case 'dissolve':
        this.dust.setDissolve(t);
        break;
      case 'stream':
        this.dust.setStream(t);
        break;
    }
  }
  setRadius(r: number): void {
    this.dust.setRadius(r);
  }
  setStreamTarget(p: THREE.Vector3): void {
    this.dust.setStreamTarget(p);
  }
  setOpacity(a: number): void {
    this.dust.setOpacity(a);
  }
  streamArrivals(): number[] {
    return this.dust.streamArrivals();
  }
  setClock(seconds: number | null): void {
    this.dust.autoTime = seconds === null;
    if (seconds !== null) this.dust.setTime(seconds);
  }
  update(time: number, dt: number): void {
    this.dust.update(time, dt);
  }
}

let orbSeed = 1;

export function createFxKit(stage: Stage): FxKit & { podImpl: Pod; dustImpl: Stardust } {
  const pod = new PodAdapter(0, stage);
  const dust = new DustAdapter(stage);
  return {
    pod,
    dust,
    podImpl: pod.pod,
    dustImpl: dust.dust,
    createOrb: (grade: number, role: 'hero' | 'museum' = 'hero') => new OrbVisualImpl(stage, grade, role === 'museum', orbSeed++),
  };
}
