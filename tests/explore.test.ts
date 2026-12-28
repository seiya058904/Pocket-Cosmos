import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { loadAllFamilies } from '../src/cosmos/archetypes';
import { buildSpec } from '../src/cosmos/buildSpec';
import { GRADES } from '../src/cosmos/spec';
import { SurfaceGuide } from '../src/explore/SurfaceGuide';
import { FlightCamera } from '../src/explore/cameraArc';
import { ScoutCraft } from '../src/explore/ScoutCraft';
import { SHADOW_LAYER } from '../src/render/SunShadow';
import { heading, sighting } from '../src/explore/sighting';
import { OrbitalFlight, orbitalEnvelopeFor, orbitalScale } from '../src/explore/OrbitalFlight';
import { SurfaceFlight, advanceGreatCircle } from '../src/explore/SurfaceFlight';
import { SurfaceSampler, type GroundSample } from '../src/explore/SurfaceSampler';
import { generateTerrain } from '../src/planet/generator';
import { findLandmarks } from '../src/planet/landmarks';
import { effectiveHeightScale, sanitizeParams, shapeParamsOf } from '../src/planet/params';
import { placeProps } from '../src/planet/props';

function emptySample(): GroundSample {
  return {
    radius: 1,
    terrainRadius: 1,
    ceilingRadius: 1,
    nx: 0,
    ny: 1,
    nz: 0,
    overWater: false,
    overLava: false,
  };
}

test('advanceGreatCircle stays orthonormal over 1000 curved geodesic steps', () => {
  const dir = new THREE.Vector3(0.3, 0.7, -0.6).normalize();
  const fwd = new THREE.Vector3(1, 0, 0);
  fwd.addScaledVector(dir, -fwd.dot(dir)).normalize();

  for (let i = 0; i < 1000; i++) {
    // Smooth steering turn about local up, then advance along great circle.
    fwd.applyAxisAngle(dir, Math.sin(i * 0.05) * 0.03);
    fwd.addScaledVector(dir, -fwd.dot(dir)).normalize();
    advanceGreatCircle(dir, fwd, 0.017);
    assert.ok(Math.abs(dir.length() - 1) < 1e-5, `step ${i} dir len ${dir.length()}`);
    assert.ok(Math.abs(fwd.length() - 1) < 1e-5, `step ${i} fwd len ${fwd.length()}`);
    assert.ok(Math.abs(dir.dot(fwd)) < 1e-5, `step ${i} dot ${dir.dot(fwd)}`);
  }
});

test('SurfaceSampler produces finite terrain, ocean/lava flags, prop ceilings, and valid spawns', async () => {
  const families = await loadAllFamilies();
  const terrestrial = families.find((f) => f.family === 'terrestrial')!;
  const archetypes = ['verdant', 'ocean', 'lava', 'ecumenopolis', 'barren'] as const;

  for (const id of archetypes) {
    const def = terrestrial.archetypes.find((a) => a.id === id)!;
    const spec = buildSpec(def, 88, 3);
    const p = sanitizeParams((spec.render as { planet: object }).planet);
    const shape = shapeParamsOf(p, 48);
    const { mesh, maxHeight } = generateTerrain(shape, false, 48);
    const heightScale = effectiveHeightScale(shape);
    const oceanRadius = 1 + p.seaLevel * heightScale;
    const placement = placeProps(mesh, p, 320);
    const landmarks = findLandmarks(mesh, placement, p, maxHeight);
    const sampler = new SurfaceSampler(mesh, p, oceanRadius, heightScale, maxHeight, placement.sets, landmarks);

    // Run the real flight integrator on generated geometry, without a WebGL renderer.
    const spin = new THREE.Group();
    const view = {
      params: p, landmarks, setFlightCloudFade() {},
      planet: { root: spin, spin, terrainInfo: { mesh, maxHeight }, heightScale, oceanRadius, propSets: placement.sets, shadowReach: 0 },
    };
    const flight = new SurfaceFlight(view as unknown as ConstructorParameters<typeof SurfaceFlight>[0], spec, 6371, new THREE.Vector3(1, 0, 0), () => {});
    verifyDive(flight);
    const camera = new THREE.PerspectiveCamera();
    const ground = emptySample();
    flight.dir.set(0, 0, 1);
    flight.fwd.set(0, 1, 0);
    flight.setDiveBlend(1);
    for (let i = 0; i < 900; i++) {
      if (i % 90 === 0) flight.setViewMode(i % 180 === 0 ? 'cockpit' : 'chase');
      flight.update(i / 30, 1 / 30, { ...controls, climb: -1, boost: true }, camera, 1280, 720);
      const d = flight.dir;
      assert.ok(flight.radius > sampler.sample(d.x, d.y, d.z, ground).ceilingRadius, id);
      const eye = camera.position;
      const r = eye.length();
      assert.ok(r > sampler.sample(eye.x / r, eye.y / r, eye.z / r, ground).radius, id);
    }
    flight.dispose();
    assert.equal(spin.children.length, 0);
    assert.equal(sampler.ready, true, id);
    const spawn = sampler.pickSpawn();
    assert.ok(Math.abs(spawn.dir.length() - 1) < 1e-5, `${id} spawn dir unit`);
    assert.ok(Math.abs(spawn.fwd.length() - 1) < 1e-5, `${id} spawn fwd unit`);
    assert.ok(Math.abs(spawn.dir.dot(spawn.fwd)) < 1e-5, `${id} spawn orthogonal`);

    let sawWater = false;
    let sawLava = false;
    let sawPropAboveSurface = false;
    const out = emptySample();
    const probe = new THREE.Vector3();
    for (let i = 0; i < 64; i++) {
      // Fibonacci sphere probes across the whole world.
      const y = 1 - (2 * (i + 0.5)) / 64;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = i * 2.399963229728653;
      probe.set(Math.cos(theta) * r, y, Math.sin(theta) * r);
      sampler.sample(probe.x, probe.y, probe.z, out);

      assert.ok(Number.isFinite(out.radius) && out.radius > 0.5 && out.radius < 2.0, `${id} radius ${out.radius}`);
      assert.ok(Number.isFinite(out.ceilingRadius) && out.ceilingRadius >= out.radius, `${id} ceiling >= radius`);
      const nLen = Math.hypot(out.nx, out.ny, out.nz);
      assert.ok(Math.abs(nLen - 1) < 1e-3, `${id} unit normal ${nLen}`);
      if (out.overWater) sawWater = true;
      if (out.overLava) sawLava = true;
      if (out.ceilingRadius > out.radius + 1e-4) sawPropAboveSurface = true;
    }

    if (id === 'ocean') assert.equal(sawWater, true, 'ocean world must detect water probes');
    if (id === 'lava') assert.equal(sawLava, true, 'lava world must detect lava probes');
    if (id === 'barren') {
      assert.equal(sawWater, false, 'barren world must not report water');
      assert.equal(sawLava, false, 'barren world must not report lava');
    }
    if (id === 'ecumenopolis' || id === 'verdant') {
      assert.equal(sawPropAboveSurface, true, `${id} prop ceiling grid must clear surface props`);
    }
  }
});

test('orbitalEnvelopeFor defines safe, finite flight envelopes for all 23 non-terrestrial archetypes', async () => {
  const families = await loadAllFamilies();
  const nonTerr = families.filter((f) => f.family !== 'terrestrial');
  let count = 0;
  for (const family of nonTerr) {
    for (const archetype of family.archetypes) {
      count++;
      for (const grade of GRADES) {
        const spec = buildSpec(archetype, 7, grade);
        const extent = family.family === 'anomaly' ? 2.2 : family.family === 'giant' ? 1.55 : 1.85;
        const env = orbitalEnvelopeFor(spec, extent);

        assert.ok(env.modeLabel.length > 0, `${archetype.id} modeLabel`);
        assert.ok(Number.isFinite(env.minR) && env.minR >= (['pulsar','whitedwarf','galaxy'].includes(archetype.id) ? 0.33 : 0.5), `${archetype.id} minR`);
        assert.ok(Number.isFinite(env.startR) && env.startR > env.minR, `${archetype.id} startR > minR`);
        assert.ok(Number.isFinite(env.maxR) && env.maxR > env.startR, `${archetype.id} maxR > startR`);
        assert.ok(Number.isFinite(env.cruiseSpeed) && env.cruiseSpeed > 0, `${archetype.id} cruiseSpeed`);

        const expectLight = family.family === 'giant' || family.family === 'structure' || ['shattered', 'comet'].includes(archetype.id);
        assert.equal(env.usesKeyLight, expectLight, `${archetype.id} usesKeyLight honesty`);
      }
    }
  }
  assert.equal(count, 23);
});

test('scout batches preserve the hull, shadow casters and independent gimbal', () => {
  for (const shadows of [true, false]) {
    const craft = new ScoutCraft(shadows);
    const meshes = craft.body.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh);
    assert.equal(meshes.length, 7);
    assert.equal(meshes.filter(m => m.layers.isEnabled(SHADOW_LAYER)).length, shadows ? 5 : 0);
    assert.equal(meshes.reduce((n, m) => n + m.geometry.index!.count / 3, 0), 4810);
    craft.dispose();
  }
});

test('ion wake history is timed in seconds, stays finite, freezes during photos and clears on detach', () => {
  const scout = new ScoutCraft(false);
  const size = .025;
  const fwd = new THREE.Vector3(0,0,1);
  for (const hz of [30,60,90,120,144,240]) {
    for (let i = 0; i < hz; i++) {
      scout.root.position.z = i/hz;
      scout.updateEffects(i/hz,1/hz,1,size,fwd);
    }
    const { geometry } = scout.wake;
    const count = geometry.drawRange.count;
    assert.ok(count>0 && count<=geometry.index!.count);
    const last = geometry.index!.getX(count-1);
    const pos = geometry.getAttribute('position');
    const age = geometry.getAttribute('aAge');
    assert.ok(age.getX(last) > .88 && age.getX(last) <= 1,hz+'Hz');
    assert.ok(Math.abs(pos.getZ(last)-pos.getZ(9)+.375)<.043,hz+'Hz');
    for (let i=0; i<=last; i++) assert.ok(Number.isFinite(pos.getX(i)+pos.getY(i)+pos.getZ(i)));
    const old = pos.getZ(last);
    scout.updateEffects((hz-1)/hz,0,1,size,fwd);
    assert.equal(pos.getZ(last),old);
    assert.equal(geometry.drawRange.count,count);
    scout.detach();
    assert.equal(geometry.drawRange.count,0);
  }
  scout.dispose();
});

test('flight distance tracks the body radius, including small nuclei, stellar remnants and tilted discs', async () => {
  const families = await loadAllFamilies();
  const sun = new THREE.Vector3(.62,.3,.72).normalize();
  const scene = new THREE.Scene();
  const craft = new ScoutCraft(false);
  for (const family of families) {
    if (family.family === 'terrestrial') continue;
    for (const def of family.archetypes) {
      if (def.id === 'cylinder') continue;
      const spec = buildSpec(def,2,3);
      const { nominal, visible } = orbitalScale(spec);
      assert.ok(nominal>0 && visible>0,def.id);
      const radiusKm = (await family.measure(spec)).radiusKm;
      const cam = new THREE.PerspectiveCamera(35,1.8,.05,100);
      const body = { root: new THREE.Group(), extent: 1.7, anchors: () => [] };
      const f = new OrbitalFlight(body,scene,spec,radiusKm,sun,()=>{},[],craft);
      f.syncOrbitPose(new THREE.Vector3(1,.3,4),cam.up,35);
      f.setDiveBlend(1);
      const projected = new THREE.Vector3();
      for (let i=0; i<90; i++) {
        f.update(i/30,1/30,{...controls,climb:-1,boost:i>35,turn:i>60 ? .7 : 0},cam,1280,720);
        cam.updateMatrixWorld();
        projected.copy(craft.root.position).project(cam);
        assert.ok(Math.abs(projected.y)<.58 && Math.abs(projected.x)<.18,def.id+' '+i+' '+projected.toArray());
        assert.ok(Math.abs(f.telemetry.altitudeKm*nominal/radiusKm-f.radius)<1e-5,def.id);
        if (def.id==='comet') assert.ok(f.telemetry.altitudeKm<300);
      }
      f.dispose();
    }
  }
  craft.dispose();
});

const controls = { turn: 0, climb: 0, boost: false, brake: false, lookYaw: 0, lookPitch: 0 };

function verifyDive(flight: OrbitalFlight | SurfaceFlight): void {
  const camera = new THREE.PerspectiveCamera();
  const start = new THREE.Vector3(3, 2, -4);
  flight.syncOrbitPose(start, camera.up, 35);
  const look = new THREE.Vector3();
  for (let i = 0; i <= 100; i++) {
    flight.setDiveBlend(i / 100);
    const before = camera.quaternion.clone();
    flight.update(0, 0, controls, camera, 1280, 720);
    if (!i) assert.ok(camera.getWorldDirection(look).dot(start.clone().normalize()) < -0.9999, 'initial view aims at specimen');
    else assert.ok(camera.quaternion.angleTo(before) < 0.22, 'continuous dive at ' + i);
  }
}

test('inclined ring crossing respects the rendered plane and keeps the camera continuous', async () => {
  const family = (await loadAllFamilies()).find(f => f.family === 'structure')!;
  const spec = buildSpec(family.archetypes.find(a => a.id === 'ringworld')!, 7, 3);
  const axis = new THREE.Vector3(0.6, 0.8, 0);
  const scene = new THREE.Scene();
  const body = {
    root: new THREE.Group(), extent: 2,
    orbitalPlane(normal: THREE.Vector3) { normal.copy(axis); return 2; },
    anchors: () => [{ topic: 'trait' as const, trait: 'cities', position: [0, 0, 1] as [number, number, number] }],
  };
  const flight = new OrbitalFlight(body, scene, spec, 1000, axis, () => {}, [{ id: 'cities', name: '城市' }]);
  verifyDive(flight);
  const camera = new THREE.PerspectiveCamera();
  let passes = 0;
  for (let i = 0; i < 1200; i++) {
    flight.update(i / 30, 1 / 30, { ...controls, climb: -1, boost: true }, camera, 1280, 720);
    if (Math.abs(axis.dot(flight.dir)) < 0.05) {
      assert.ok(flight.radius > 2);
      passes++;
    }
  }
  assert.ok(passes > 0 && passes < 600);
  flight.dispose();
  assert.equal(scene.children.length, 0);
});

test('the guide flies across the pole and the date line, visits every unique site and releases control', () => {
  for (const hz of [24,60,120]) {
    const sites = [
      new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,-1),new THREE.Vector3(.002,0,-1),
      new THREE.Vector3(-1,-.2,.24),new THREE.Vector3(0,-1,0),new THREE.Vector3(1,.4,-.3),
    ].map((dir,i)=>({ dir:dir.normalize(), label:String(i) }));
    const g = new SurfaceGuide(sites);
    const up = new THREE.Vector3(0,0,1), nose = new THREE.Vector3(0,1,0);
    const nearest = sites.map(()=>Infinity);
    g.start(up,nose);
    assert.equal(g.name,'0');
    const dt = 1/hz;
    let yaw = 0;
    for (let i=0; g.name && i<hz*140; i++) {
      const turn = g.steer(up,nose,dt);
      assert.ok(Number.isFinite(turn) && Math.abs(turn)<1);
      yaw += (-turn*1.78-yaw)*(1-Math.exp(-dt*8.5));
      nose.applyAxisAngle(up,yaw*dt);
      advanceGreatCircle(up,nose,.26*dt*g.cruise);
      sites.forEach((p,i) => nearest[i]=Math.min(nearest[i],up.angleTo(p.dir)));
    }
    assert.ok(nearest.every(d=>d<.098),'closest approaches '+nearest);
    assert.equal(g.name,null);
    assert.equal(g.cruise,1);
    g.start(up,nose);
    g.stop();
    assert.equal(g.steer(up,nose,dt),0);
  }
});

test('sighting direction follows steering across a pole', () => {
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3(0, 0, 1);
  for (const [turn, label] of [[-1, '↖'], [0, '↑'], [1, '↗']] as const) {
    const target = forward.clone().applyAxisAngle(up, -turn * 0.6);
    assert.equal(sighting('峰', up, forward, target), label + ' 峰');
  }
});

test('dive keeps a visible limb and takes over a tilted, partially cancelled camera exactly', () => {
  for (const cancel of [0, 4, 47, 82, 100]) {
    const path = new FlightCamera();
    const cam = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 100);
    const start = new THREE.Vector3(3, 2, -5);
    cam.position.copy(start);
    cam.lookAt(0, 0, 0);
    cam.rotateX(0.18);
    const end = new THREE.Vector3(0, 0, 1.22);
    const chase = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.17);
    path.start(start, cam.up, 35, cam.quaternion);
    const render = (b: number) => path.apply(cam, end, chase, 55, 0.01, 16 / 9, b, 1 / 60, 1, 1.17);
    const verify = () => {
      const pitch = cam.position.angleTo(cam.getWorldDirection(new THREE.Vector3()).negate());
      const limb = Math.asin(1 / cam.position.length());
      assert.ok(pitch < limb + THREE.MathUtils.degToRad(cam.fov / 2), 'planet left the frame');
    };
    const initial = cam.quaternion.clone();
    for (let i = 0; i <= cancel; ++i) {
      render(i / 100);
      if (!i) assert.ok(cam.quaternion.angleTo(initial) < 1e-6);
      verify();
    }
    const before = cam.clone();
    const blend = Math.max(Number.EPSILON, cancel / 100);
    path.release(cam, blend, start.length());
    render(blend);
    assert.ok(cam.position.distanceTo(before.position) < 1e-7);
    assert.ok(cam.quaternion.angleTo(before.quaternion) < 1e-6);
    assert.equal(cam.fov, before.fov);
    for (let i = 99; i >= 0; --i) {
      render(blend * i / 100);
      verify();
    }
    assert.ok(cam.position.distanceTo(start) < 1e-7);
    assert.equal(cam.fov, 35);
  }
});

test('flight heading uses local north, wraps at the seam and holds at a pole', () => {
  const up = new THREE.Vector3(0, 0, 1);
  const forward = new THREE.Vector3(0, 1, 0);
  for (const angle of [0, 45, 90, 180, 270, 359]) {
    const f = forward.clone().applyAxisAngle(up, -angle * Math.PI / 180);
    assert.equal(heading(up, f), angle);
    assert.equal(heading(up.clone().negate(), f.setX(-f.x)), angle);
  }
  assert.equal(heading(forward, up, 218), 218);
});
