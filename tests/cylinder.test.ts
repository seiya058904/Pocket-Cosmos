import assert from 'node:assert/strict';
import test from 'node:test';
import { InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Vector3, type InstancedBufferGeometry } from 'three';
import { buildCylinder } from '../src/bodies/structure/params';
import { CylinderView } from '../src/bodies/structure/CylinderView';
import { HabitatFlight } from '../src/explore/HabitatFlight';
import { ScoutCraft } from '../src/explore/ScoutCraft';
import { SHADOW_LAYER } from '../src/render/SunShadow';

test('habitat floor winds inwards, with a clear river channel and synchronised counterrotation', () => {
  const variants = new Set<string>();
  for (const seed of [12,3,13]) {
    const { render: r, traits } = buildCylinder(seed,3);
    const snapshot = JSON.stringify(r);
    variants.add(r.variant);
    const view = new CylinderView(r,traits,{ quality: 'high', role: 'hero' });
    const cam = new PerspectiveCamera();
    const a = view.cabin;
    const b = view.root.getObjectByName('AftDrum');
    assert.equal(!!b,!!r.offset);
    assert.equal(!!a.getObjectByName('Heliostat'),!!r.wing);
    const floor = (a.getObjectByName('HabitatFloor') as Mesh).geometry;
    const index = floor.index!;
    const point = (i: number) => new Vector3().fromBufferAttribute(floor.getAttribute('position'),index.getX(i));
    for (let j = 0; j < index.count; j += 753) {
      const p = point(j);
      const normal = point(j+1).sub(p).cross(point(j+2).sub(p));
      assert.ok(normal.dot(p) < 0);
    }
    const trees = (a.getObjectByName('RiverGroves') as Mesh<InstancedBufferGeometry>).geometry;
    const urban = (a.getObjectByName('Districts') as Mesh<InstancedBufferGeometry>).geometry;
    const shade = a.getObjectByName('DistrictShadows') as InstancedMesh;
    assert.ok(shade.layers.isEnabled(SHADOW_LAYER) && !shade.layers.isEnabled(0));
    for (const q of ['low','medium','high'] as const) {
      view.setQuality(q);
      cam.position.z = view.extent*4;
      view.update(3,0,cam);
      assert.equal(trees.instanceCount,0);
      cam.position.z = r.radius*.6;
      view.update(3,0,cam);
      assert.ok(trees.instanceCount > 0 && trees.instanceCount <= trees.getAttribute('aGrove').count);
      assert.equal(shade.count,urban.instanceCount);
      const m = new Matrix4();
      for (let i = 0; i < shade.count; i+=17) {
        const phi = urban.getAttribute('aLayout').getX(i);
        const bank = Math.abs((phi*r.sectors/Math.PI/2+.5)%1-.5)/r.aperture;
        assert.ok(bank >= .325 && bank < .465);
        shade.getMatrixAt(i,m);
        const p = new Vector3().setFromMatrixPosition(m);
        assert.ok(Math.abs(p.y) < r.half);
        assert.ok(Math.hypot(p.x,p.z) > .89*r.radius);
      }
    }
    for (const t of [0,.37,1,.64,1]) {
      view.setReveal(t);
      view.update(483*t);
      if (b) {
        assert.ok(2*r.offset > 2.4*r.radius);
        assert.ok(Math.abs(a.rotation.y+b.rotation.y-2*r.phase)<1e-12);
        assert.equal(a.position.x,-b.position.x);
      }
      for (const item of a.children.filter(m=>m.name==='AxialTrain')) {
        assert.ok(Math.abs(item.position.y) <= r.half-.38*r.radius);
        assert.equal(item.rotation.x,0);
      }
    }
    assert.deepEqual(view.anchors().flatMap(pin=>pin.trait ?? []).sort(),[...traits].sort());
    assert.equal(JSON.stringify(r),snapshot);
    view.dispose();
    const miniature = new CylinderView(r,traits,{ role: 'museum', quality: 'low' });
    for (const id of ['DistrictShadows','Districts','RiverGroves']) assert.ok(!miniature.root.getObjectByName(id));
    miniature.dispose();
  }
  assert.equal(variants.size,3);
});
const idle = { turn: 0, climb: 0, boost: false, brake: false, lookYaw: 0, lookPitch: 0 };

test('inner flight threads the airlock, keeps camera and ship clear, and can reverse a partial entry', () => {
  const craft = new ScoutCraft(false);
  for (const seed of [12,3,13]) {
    const { render: r, traits } = buildCylinder(seed,3);
    const view = new CylinderView(r,traits,{ quality: 'medium', role: 'hero' });
    const local = new Vector3();
    for (const end of [23,49,68,82,100]) {
      const flight = new HabitatFlight(view,craft);
      const cam = new PerspectiveCamera(35,1.8,.05,100);
      cam.position.set(.32,1.36,4.67);
      cam.lookAt(0,0,0);
      const start = cam.position.clone();
      flight.syncOrbitPose(start,cam.up,35,cam.quaternion);
      const dt = 1/60;
      let time = 0;
      function frame(b: number, input = idle, delta = dt) {
        view.update(time += delta,delta,cam);
        flight.setDiveBlend(b);
        flight.update(time,delta,input,cam,1280,720);
        view.cabin.worldToLocal(local.copy(cam.position));
        assert.ok(Number.isFinite(local.lengthSq()));
        const d = Math.hypot(local.x,local.z)/r.radius;
        if (d<1.2 && local.y < -.999*r.half && local.y > -r.half-.16) {
          assert.ok(d > .32 && d < .47,'between hub and collar '+[d,b,end,local.y,r.half]);
          assert.ok(Math.abs(Math.cos(3*Math.atan2(local.z,local.x))) < .01,'between spokes');
        }
        if (b === 1) {
          assert.ok(d>.219 && d<.79,'camera within interior clearance at ' + d);
          assert.ok(Math.abs(local.y)<.932*r.half);
          const ship = craft.root.position;
          assert.ok(Math.abs(ship.y)<=.87*r.half);
          assert.ok(Math.abs(1-Math.hypot(ship.x,ship.z)/r.radius-flight.telemetry.altitudeKm/r.radiusKm)<1e-7);
        }
      }
      for (let i = 0; i<=end; i++) frame(i/100);
      if (end === 100) {
        let far = false, back = false;
        for (let i = 0; i < 4200; i++) {
          if (!(i%391)) flight.setViewMode(flight.telemetry.viewMode === 'chase' ? 'cockpit' : 'chase');
          frame(1,i<2300 ? idle : { ...idle, boost: true, climb: Math.sin(i*.018), turn: Math.sin(i*.027), lookYaw: Math.sin(i*.1) });
          if (craft.root.position.y > .51*r.half) far = true;
          if (far && craft.root.position.y < -.51*r.half) back = true;
        }
        assert.ok(far && back,'pilot should turn away at each cap');
      }
      const hold = cam.position.clone(), q = cam.quaternion.clone();
      flight.flightCamera.release(cam,end/100,start.length());
      frame(end/100,idle,0);
      assert.ok(hold.distanceTo(cam.position)<.0001 && q.angleTo(cam.quaternion)<.0001,'exact handoff at '+end);
      for (let i = end-1; i>=0; i--) frame(i/100);
      assert.ok(start.distanceTo(cam.position)<.0001);
      flight.dispose();
      assert.equal(craft.root.parent,null);
      assert.equal(craft.wake.parent,null);
    }
    view.dispose();
  }
  craft.dispose();
});
