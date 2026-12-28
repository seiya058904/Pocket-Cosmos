import assert from 'node:assert/strict';
import test from 'node:test';
import { InstancedMesh, Mesh, PerspectiveCamera, Vector3, Vector4, type BufferGeometry, type ShaderMaterial } from 'three';
import { buildGiant } from '../src/bodies/giant/params';
import { GiantView } from '../src/bodies/giant/GiantView';
import { Discharges } from '../src/bodies/giant/Discharges';

test('five saved giant moons have five physical orbits and shadows, including after containment', () => {
  const {render,traits} = buildGiant('tempest',5,3);
  assert.equal(render.moons.length,5);
  const camera = new PerspectiveCamera();
  const view = new GiantView(render,traits,{ quality: 'high', role: 'hero' });
  const clouds = view.root.getObjectByName('GiantClouds') as Mesh<BufferGeometry,ShaderMaterial>;
  const u = clouds.material.uniforms;
  let count = 0;
  view.root.traverse(o=>{
    if (o instanceof InstancedMesh && o.geometry.getAttribute('aInfo')) {
      count = o.count;
      for (let i=0; i<count; i++) assert.equal(o.geometry.getAttribute('aInfo').getZ(i),0);
    }
  });
  assert.equal(count,5);
  for (const outer of [null,1.52,null]) {
    view.setContainment(outer);
    view.update(8,0,camera);
    assert.equal(u.uMoonCount.value,5);
    for (let i=0; i<5; i++) {
      const {x,y,z,w} = u.uMoons.value[i];
      const d = Math.hypot(x,y,z);
      if (outer) assert.ok(d+w <= outer);
      else {
        assert.ok(Math.abs(d-render.moons[i].orbit)<1e-6);
        assert.equal(w,render.moons[i].size);
      }
    }
  }
  view.dispose();
});

test('red sprites taper independently, leaders follow cloud rotation and never fire before reveal', () => {
  const variants = new Set<string>();
  const camera = new PerspectiveCamera();
  camera.position.set(.44,.08,.89).setLength(4);
  for (const seed of [2,5,8,16]) {
    const {render,traits} = buildGiant('tempest',seed,3);
    variants.add(render.variant!);
    const snapshot = JSON.stringify(render);
    const view = new GiantView(render,traits,{quality:'high',role:'hero'});
    const cloud = view.root.getObjectByName('GiantClouds') as Mesh<BufferGeometry,ShaderMaterial>;
    const field = view.root.getObjectByName('DischargeFronts') as Mesh<BufferGeometry,ShaderMaterial>;
    const u = field.material.uniforms;
    assert.equal(u.uBursts.value,cloud.material.uniforms.uBursts.value);
    const points = field.geometry.getAttribute('aStart');
    const last = field.geometry.getAttribute('aEnd');
    const profile = field.geometry.getAttribute('aProgress');
    let high = 0;
    for (let j=0; j<points.count; j++) {
      const h = Math.max(points.getZ(j),last.getZ(j));
      assert.ok(h>0 && h<.15 && profile.getX(j) <= profile.getY(j));
      high = Math.max(high,h);
    }
    assert.equal(high>.07,traits.includes('redsprites'));
    view.setReveal(.51);
    view.update(8247,0,camera);
    const active = u.uBursts.value as Vector4[];
    assert.ok(active.every(p=>p.w===0));
    view.setReveal(1);
    view.update(8254,0,camera);
    assert.ok(active.some(p=>p.w>.1));
    const storm = cloud.material.uniforms.uStorms.value[0];
    const eye = new Vector3(storm.x,storm.y,storm.z).transformDirection(cloud.matrixWorld);
    assert.ok(eye.dot(camera.position.clone().normalize())>.79);
    const pins = view.anchors().map(pin=>pin.trait);
    for (const id of traits) assert.ok(pins.includes(id),id);
    assert.equal(JSON.stringify(render),snapshot);
    view.dispose();
  }
  assert.equal(variants.size,4);
});

test('discharge origins stay on the sphere and reduced motion holds a low steady level', () => {
  const {render} = buildGiant('tempest',2,3);
  const field = new Discharges(render,{value:1});
  const storms = Array.from({ length:3 },()=>new Vector4(.6,.8,0,.38));
  field.update(storms,7,1,true);
  const calm = field.bursts.map(b=>b.toArray());
  field.update(storms,13,1,true);
  assert.deepEqual(field.bursts.map(b=>b.toArray()),calm);
  assert.ok(calm.every(e => e[3] < .17));
  for (let i=0; i<360; i++) {
    field.update(storms,i/30,1,false);
    assert.ok(field.bursts.filter(b=>b.w>.49).length <= 2);
    for (const p of field.bursts) assert.ok(Math.abs(Math.hypot(p.x,p.y,p.z)-1)<1e-6);
  }
  field.dispose();
});
