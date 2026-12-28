import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3, Matrix4, PerspectiveCamera } from 'three';
import { carryShot, cloneShot, makeShot } from '../src/stage/CameraDirector';
import { ExhibitTour, TOUR_SECONDS } from '../src/stage/ExhibitTour';
import type { GiantRender } from '../src/bodies/giant/params';
import type { StarRender } from '../src/bodies/star/params';
import { loadAllFamilies } from '../src/cosmos/archetypes';
import { buildSpec } from '../src/cosmos/buildSpec';
import type { PlanetParams } from '../src/planet/params';
import { clearsLimb, portraitFor } from '../src/stage/portrait';

test('glass transfers clear the sphere and preserve roll even for opposite views', () => {
  const start = makeShot(new Vector3(0, -0.85, -7.2), new Vector3(), 39, new Vector3(1, 0, 0));
  const end = makeShot(new Vector3(0, -6.1, -.8), new Vector3(0, -6.95, -8));
  const camera = cloneShot(start);
  const frame = new Matrix4();
  const previous = new Quaternion();
  for (const lift of [0, 1.6]) {
    for (let i = 0; i <= 120; ++i) {
      const p = i / 120;
      carryShot(start, end, p, Math.sin(Math.PI * p) * lift, camera);
      assert.ok(camera.position.distanceTo(camera.target) >= 7.19);
      const q = new Quaternion().setFromRotationMatrix(frame.lookAt(camera.position, camera.target, camera.up));
      if (i) assert.ok(q.angleTo(previous) < .027);
      else assert.ok(camera.position.distanceTo(start.position) < 1e-6);
      previous.copy(q);
    }
    assert.ok(camera.position.distanceTo(end.position) < 1e-6);
    assert.ok(camera.target.distanceTo(end.target) < 1e-6);
    assert.equal(camera.fov, end.fov);
  }
});

test('a moving pin passes the true limb as we zoom, while moons can reappear behind it', () => {
  assert.ok(clearsLimb(8, .17, 1));
  assert.ok(!clearsLimb(1.54, .17, 1));
  assert.ok(clearsLimb(1.54, .72, 1));
  assert.ok(!clearsLimb(5, -1.5, 1.5**2 + 1.28**2));
  assert.ok(clearsLimb(5, -1.5, 1.5**2 + 1.34**2));
});

test('portraits open tilted rings, separate binary pairs and keep the lensed rim at maximum zoom', async () => {
  const families = await loadAllFamilies();
  const rad = Math.PI / 180;
  let rings = 0;
  for (const def of families.flatMap(f => f.archetypes)) {
    for (const seed of [1,2,8,19,37,56,80,97,120,131]) {
      const spec = buildSpec(def,seed,4);
      const time = seed * 35.214;
      const { el, az, fill, radius, near } = portraitFor(spec,1.8,time);
      assert.ok([el,az,fill,radius,near].every(Number.isFinite));
      assert.ok(near > .1 && near < radius / (.315*fill) && fill > .55 && fill < .9, def.id);
      const g = spec.render.giant as GiantRender | undefined;
      const p = spec.render.planet as PlanetParams | undefined;
      if (g?.rings || p && p.rings > .001) {
        const tilt = rad * (g?.tilt ?? p!.axialTilt);
        const dot = Math.cos(az - (g ? g.tiltAz * rad : Math.PI / 2)) * Math.cos(el) * Math.sin(tilt)
          + Math.sin(el) * Math.cos(tilt);
        assert.ok(Math.abs(dot) > .22 && Math.abs(dot) < .56, def.id + ' ' + dot);
        rings++;
      }
      if (def.id === 'binary') {
        const pair = (spec.render.star as StarRender).binary!;
        assert.ok(Math.abs(Math.cos(az - pair.phase - time*pair.speed)) > .999);
      }
      if (def.id === 'blackhole') assert.ok(.315 * near > 2.6 * Number(spec.render.rs));
    }
  }
  assert.ok(rings > 20);
});

test('a tour keeps the chosen landmark inside the lens, including near the south pole', async () => {
  const def = (await loadAllFamilies()).flatMap(f => f.archetypes).find(d => d.id === 'lava')!;
  const spec = buildSpec(def, 7, 3);
  for (const [start, fit] of [[4.32,4.32], [8.697,4.702], [4.702,8.697]]) for (const el of [-1.55, -1.30, -1.25, -1.06, -.86, 0, .8, 1.24, 1.55]) {
    const camera = new PerspectiveCamera(35, 1.6, .01, 100);
    camera.position.set(0, 0, start);
    const target = new Vector3(Math.sin(1)*Math.cos(el), Math.sin(el), Math.cos(1)*Math.cos(el));
    const path = new ExhibitTour(spec, 2, 0, camera.position, camera.up, start, target);
    path.sample(13, fit, 1.35, camera.position, camera.up);
    camera.lookAt(0, 0, 0);
    camera.rotateX(path.tilt);
    camera.updateMatrixWorld();
    const ndc = target.project(camera);
    assert.ok(Math.max(Math.abs(ndc.x), Math.abs(ndc.y)) < .9, el + ' projected to ' + ndc.toArray());
  }
});

test('a tour enters an arbitrary rolled view continuously and lands on the future portrait', async () => {
  const eye = new Vector3(), up = new Vector3(), prev = new Vector3();
  for (const def of (await loadAllFamilies()).flatMap(f => f.archetypes)) {
    for (const seed of [1, 7, 0xfffffff1]) {
      const spec = buildSpec(def, seed, 3);
      const extent = 3;
      const time = 241.883;
      const { near, az, el, radius, fill } = portraitFor(spec, extent, time + TOUR_SECONDS);
      const fit = Math.max(radius / (.315 * fill), near * 1.6);
      const start = new Vector3(-.14, seed === 7 ? -4.82 : .75, -.35).setLength(fit * 1.13);
      const roll = new Vector3(-1,.05,.18).cross(start).normalize();
      const path = new ExhibitTour(spec,extent,time,start,roll,fit);
      path.sample(0,fit,near,eye,up);
      assert.equal(path.tilt, 0);
      assert.ok(eye.distanceTo(start)<1e-6 && up.distanceTo(roll)<1e-6, def.id);
      for (let i = 1; i <= 260; i++) {
        prev.copy(eye).normalize();
        const prevTilt = path.tilt;
        path.sample(i * .1,fit,near,eye,up);
        assert.ok(path.tilt >= 0 && path.tilt <= .54 && Math.abs(path.tilt-prevTilt) < .025, def.id);
        assert.ok(eye.length() >= near - 1e-6 && eye.length() < 2.6 * fit);
        assert.ok(Math.abs(eye.dot(up)) < 1e-6 && Math.abs(up.length()-1) < 1e-6);
        assert.ok(eye.angleTo(prev) < .09, def.id);
      }
      const end = new Vector3(Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)).multiplyScalar(fit);
      assert.ok(eye.distanceTo(end) < 1e-6);
      assert.equal(path.tilt, 0);
    }
  }
});
