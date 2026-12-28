import test from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, PerspectiveCamera, Vector3, type BufferGeometry, type ShaderMaterial } from 'three';
import { buildStar } from '../src/bodies/star/params';
import { StarView } from '../src/bodies/star/StarView';

const camera = new PerspectiveCamera();
camera.position.set(0.15, 0.43, 4);

test('compact stars resolve across a zoom without losing the distant glow or clipping in a telephoto shot', () => {
  for (const kind of ['whitedwarf', 'pulsar'] as const) {
    const { render, traits } = buildStar(kind, 7, 3);
    const view = new StarView(render, traits, { quality: 'high', role: 'hero' });
    const photo = view.root.getObjectByName('StarPhotosphere') as Mesh<BufferGeometry, ShaderMaterial>;
    const lens = new PerspectiveCamera(60, 1);
    const distance = render.radius * lens.projectionMatrix.elements[5] / 0.04;
    view.setReveal(1);
    const resolved = (zoom: number, z = distance): number => {
      lens.zoom = zoom;
      lens.updateProjectionMatrix();
      lens.position.set(0, 0, z);
      view.update(4, 0, lens);
      return photo.material.uniforms.uCompact.value.w;
    };
    assert.equal(resolved(1), 0);
    const medium = resolved(4);
    assert.ok(medium > 0.8 && medium < 1);
    assert.ok(Math.abs(resolved(1, distance / 4) - medium) < 1e-6);
    assert.equal(resolved(1, distance / 14), 1);
    assert.equal(resolved(1), 0);
    view.dispose();
  }
});

test('magnetar poles, starquake and flux bundles share one phase and an immutable stellar crust', () => {
  const variants = new Set<string>();
  for (const seed of [1,2,3,6,7]) {
    const { render, traits } = buildStar('magnetar',seed,3);
    const p = render.magnetar!;
    const snapshot = JSON.stringify(render);
    variants.add(p.variant);
    const view = new StarView(render,traits,{ quality: 'high', role: 'hero' });
    const lines = view.root.getObjectByName('TwistedFlux') as Mesh<BufferGeometry,ShaderMaterial>;
    const crust = view.root.getObjectByName('StarPhotosphere') as Mesh<BufferGeometry,ShaderMaterial>;
    const shell = view.root.getObjectByName('QuakeFront') as Mesh<BufferGeometry,ShaderMaterial> | undefined;
    const u = lines.material.uniforms;
    assert.ok(u.uQuake === crust.material.uniforms.uQuake);
    assert.ok(u.uRadius === crust.material.uniforms.uRadius);
    assert.ok(Math.abs(u.uPole.value.dot(u.uPole2.value)) < 1e-6);
    assert.equal(u.uPole2.value.lengthSq() > .99,p.variant === 'crossed');
    assert.equal(!!shell,traits.includes('starquake'));
    assert.deepEqual(view.anchors().flatMap(pin => pin.trait ?? []).sort(),[...traits].sort());
    for (const quality of ['low','medium','high'] as const) {
      view.setQuality(quality);
      const count = Reflect.get(lines.geometry,'instanceCount');
      assert.equal(count % p.loops,0);
      assert.ok(count <= lines.geometry.getAttribute('aLoop').count);
    }
    view.setReveal(0);
    view.update(p.period-p.phase+.32,0,camera);
    assert.equal(u.uQuake.value.x,0);
    view.setReveal(1);
    view.update(p.period-p.phase+.32,0,camera);
    assert.equal(u.uQuake.value.x > .1,!!shell);
    if (shell) {
      assert.equal(shell.material.uniforms.uQuake,u.uQuake);
      view.update(p.period-p.phase+.92,0,camera);
      assert.ok(shell.visible);
      view.update(p.period-p.phase+3.1,0,camera);
      assert.equal(shell.visible,false);
    }
    assert.equal(JSON.stringify(render),snapshot);
    view.dispose();
  }
  assert.equal(variants.size,3);
});

test('orbit normal, tidal orientation, stream impact and separation remain consistent while orbiting', () => {
  for (const seed of [1, 2, 6, 7, 12]) {
    const { render, traits } = buildStar('binary', seed, 3);
    const before = JSON.stringify(render);
    const view = new StarView(render, traits, { quality: 'high', role: 'hero' });
    const first = view.root.getObjectByName('StarPhotosphere') as Mesh<BufferGeometry, ShaderMaterial>;
    const second = view.root.getObjectByName('BinarySecondaryPhoto') as Mesh<BufferGeometry, ShaderMaterial>;
    const orbit = second.parent!.parent!;
    const shock = view.root.getObjectByName('BinaryShock');
    assert.equal(!!shock, render.binary!.stream > 0);
    let normal;
    for (const t of [0, 1, 4, 9, 19]) {
      view.setReveal(1);
      view.update(t, 0, camera);
      const axis = new Vector3(0, 1, 0).transformDirection(orbit.matrixWorld);
      normal ??= axis;
      assert.ok(normal.distanceTo(axis) < 1e-6);
      const p = first.getWorldPosition(new Vector3());
      const s = second.getWorldPosition(new Vector3());
      const d = s.sub(p);
      assert.ok(Math.abs(d.dot(axis)) < 1e-6);
      assert.ok(Math.abs(d.length() - render.binary!.sep) < 1e-6);
      const dir = d.normalize();
      const primary = new Vector3().copy(first.material.uniforms.uTide.value).transformDirection(first.matrixWorld);
      const secondary = new Vector3().copy(second.material.uniforms.uTide.value).transformDirection(second.matrixWorld);
      assert.ok(primary.dot(dir) > 0.9999 && secondary.dot(dir) < -0.9999);
      if (shock && render.binary!.variant !== 'contact_twins') {
        const hit = shock.getWorldPosition(new Vector3()).sub(p);
        assert.ok(hit.length() > render.radius && hit.length() < render.radius * 1.12);
        const spot = new Vector3().copy(first.material.uniforms.uImpact.value).transformDirection(first.matrixWorld);
        assert.ok(hit.normalize().dot(spot) > 0.9999);
      }
    }
    assert.equal(JSON.stringify(render), before);
    view.dispose();
  }
});

test('the wind volume and the chromosphere scale their work without replacing geometry', () => {
  for (const kind of ['pulsar', 'reddwarf'] as const) {
    const { render, traits } = buildStar(kind, 7, 3);
    const view = new StarView(render, traits, { quality: 'high', role: 'hero' });
    const key = kind === 'pulsar' ? 'PulsarWindTorus' : 'Chromosphere';
    const mesh = view.root.getObjectByName(key) as Mesh<BufferGeometry, ShaderMaterial>;
    const geo = mesh.geometry;
    const counts = (['low','medium','high'] as const).map(q => {
      view.setQuality(q);
      assert.equal(mesh.geometry, geo);
      return kind === 'pulsar' ? mesh.material.uniforms.uSteps.value : Reflect.get(geo, 'instanceCount');
    });
    assert.ok(counts[0] > 0 && counts[0] < counts[1] && counts[1] < counts[2]);
    let disposed = 0;
    geo.addEventListener('dispose', () => disposed++);
    view.dispose();
    assert.equal(disposed, 1);
  }
});
