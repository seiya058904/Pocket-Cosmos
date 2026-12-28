import assert from 'node:assert/strict';
import test from 'node:test';
import type { WebGLRenderer, WebGLRenderTarget } from 'three';
import { AdditiveBlending, Mesh, PerspectiveCamera, Points, Vector3, type ShaderMaterial } from 'three';
import { CometView } from '../src/bodies/anomaly/CometView';
import { nucleusGeometry } from '../src/bodies/anomaly/CometNucleus';
import { GalaxyView } from '../src/bodies/anomaly/GalaxyView';
import { buildGalaxy, buildComet, type GalaxyParams, type CometParams } from '../src/bodies/anomaly/params';
import { buildShattered, buildNebula, buildProtoDisc, type NebulaParams, type ProtoDiscParams, type ShatteredParams } from '../src/bodies/anomaly/params';
import { ShatteredView } from '../src/bodies/anomaly/ShatteredView';
import { NebulaView } from '../src/bodies/anomaly/NebulaView';
import { ProtoDiscView } from '../src/bodies/anomaly/ProtoDiscView';

const opts = { quality: 'high', role: 'hero' } as const;

test('all comet variants seal at the poles and the seam, with outward pits and bounded relief', () => {
  const kinds = new Set<string>();
  for (const seed of [2, 3, 7, 11]) for (const small of [true, false]) {
    const p = buildComet(seed, 3).render as unknown as CometParams;
    kinds.add(p.variant);
    const { geometry, vents } = nucleusGeometry(p, small);
    const indices = geometry.index!.array;
    const xyz = geometry.getAttribute('position');
    const edges = new Map<number, number>();
    const edge = (a: number, b: number) => {
      assert.notEqual(a, b);
      const key = Math.min(a,b) * xyz.count + Math.max(a,b);
      edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1));
    };
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i+1], c = indices[i+2];
      edge(a,b);
      edge(b,c);
      edge(c,a);
    }
    assert.equal(edges.size, indices.length / 2);
    assert.ok([...edges.values()].every(e => e === 0));
    const point = new Vector3();
    for (let i = 0; i < xyz.count; i++) assert.ok(point.fromBufferAttribute(xyz,i).lengthSq() < 1);
    assert.equal(vents.length, p.pits.filter(pit => pit.jet > 0).length);
    for (const v of vents) {
      assert.ok(Math.abs(v.normal.length() - 1) < 1e-6);
      assert.ok(v.center.lengthSq() < 1);
    }
    assert.ok(geometry.getAttribute('normal').getX(0) > 0);
    geometry.dispose();
  }
  assert.equal(kinds.size, 4);
});

test('sealing, reopening and scrubbing a comet do not accumulate pose or mutate its snapshot', () => {
  const { render, traits } = buildComet(11,3);
  const original = JSON.stringify(render);
  const view = new CometView(render as unknown as CometParams, { ...opts, traits });
  const cam = new PerspectiveCamera();
  cam.position.set(0,.36,4.81);
  cam.lookAt(0,0,0);
  cam.updateMatrixWorld();
  view.root.position.set(11,4,-18);
  view.root.rotation.y = 1.61;
  const run = (t: number, radius: number | null) => {
    view.setReveal(t);
    view.setScale(.54);
    view.setContainment(radius);
    view.update(3.14,0,cam);
    return structuredClone(view.anchors());
  };
  const opened = run(1,null);
  const sealed = run(1,view.extent*1.12);
  assert.notDeepEqual(sealed, opened);
  run(.37,5);
  run(0,null);
  assert.deepEqual(run(1,null), opened);
  assert.deepEqual(run(1,view.extent*1.12), sealed);
  assert.equal(JSON.stringify(render), original);
  view.dispose();
});

test('galaxy arm maps rebake on resolution and context changes only', () => {
  const { render, traits } = buildGalaxy(10, 3);
  const view = new GalaxyView(render as unknown as GalaxyParams, { ...opts, role: 'hero', quality: 'low', traits });
  const sizes: number[] = [];
  const renderer = {
    properties: {},
    getRenderTarget: () => null,
    setRenderTarget: (target: WebGLRenderTarget | null) => { if (target) sizes.push(target.width); },
    render: () => {},
  };
  const draw = () => view.prerender(renderer as unknown as WebGLRenderer);
  draw();
  for (const q of ['low', 'high', 'medium', 'low'] as const) {
    view.setQuality(q);
    draw();
    draw();
  }
  renderer.properties = {};
  draw();
  view.dispose();
  assert.deepEqual(sizes, [768, 1408, 768, 768]);
});

test('all galaxy morphologies preserve their stars in scale, quality and museum transitions', () => {
  const kinds = new Set<string>();
  for (const seed of [1,3,10,12]) {
    const { render, traits } = buildGalaxy(seed,3);
    const p = render as unknown as GalaxyParams;
    const original = JSON.stringify(render);
    kinds.add(p.variant);
    const views = (['hero','museum'] as const).map(role => new GalaxyView(p, { ...opts, role, traits }));
    for (const group of ['OpenClusters','GalacticPopulation']) {
      const coords = views.map(v => {
        const field = v.root.getObjectByName(group) as Points;
        const sizes = (['low','medium','high'] as const).map(level => {
          v.setQuality(level);
          return field.geometry.drawRange.count;
        });
        assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2]);
        return field.geometry.getAttribute('position').array;
      });
      assert.deepEqual(coords[0].slice(0,coords[1].length),coords[1]);
    }
    for (const view of views) {
      view.setScale(.4);
      view.root.position.set(11,3,-7);
      view.root.rotation.x = 2.3;
      view.update(42);
      const pins = structuredClone(view.anchors());
      assert.ok(pins.every(pin => Math.hypot(...pin.position) < .4));
      assert.deepEqual(pins.flatMap(pin => pin.trait ?? []), traits);
      view.setReveal(0);
      view.update(4);
      view.setReveal(1);
      view.update(42);
      assert.deepEqual(view.anchors(), pins);
      view.dispose();
    }
    assert.equal(JSON.stringify(render),original);
  }
  assert.equal(kinds.size,4);
});

test('fracture flashes, embers and shock add light even where they write zero coverage', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const { render, traits } = buildShattered(seed, 3);
    const view = new ShatteredView(render as unknown as ShatteredParams, { ...opts, traits });
    view.setReveal(0.51);
    view.root.traverseVisible(node => {
      if (!(node instanceof Mesh) || node.material.blending !== AdditiveBlending) return;
      const m = node.material;
      if (!['ShatteredGlow', 'ShatteredEmbers', 'ShatteredShock'].includes(m.name)) return;
      assert.equal(m.premultipliedAlpha, true, m.name);
      assert.equal(m.depthWrite, false, m.name);
      seen.add(m.name);
      if (m.name === 'ShatteredShock') assert.ok(m.uniforms.uFade.value > 0);
    });
    view.setReveal(1);
    view.root.traverseVisible(node => {
      if (node instanceof Mesh) assert.notEqual(node.material.name, 'ShatteredShock');
    });
    view.dispose();
    if (seen.size === 3) break;
  }
  assert.deepEqual([...seen].sort(), ['ShatteredEmbers', 'ShatteredGlow', 'ShatteredShock']);
});

test('the cluster is local to its saved field and draw ranges share its stable positions', () => {
  const { render, traits } = buildNebula(9, 3);
  const snapshot = JSON.stringify(render);
  const views = (['hero', 'museum'] as const).map(role =>
    new NebulaView(render as unknown as NebulaParams, { ...opts, role, traits }));
  const fields = views.map(view => {
    const pts = view.root.getObjectByProperty('isPoints', true) as Points;
    assert.ok(pts);
    view.setReveal(0);
    assert.ok(!pts.visible);
    view.setReveal(1);
    assert.ok(pts.visible);
    const range = (['low', 'medium', 'high'] as const).map(q => {
      view.setQuality(q);
      return pts.geometry.drawRange.count;
    });
    assert.ok(range[0] < range[1] && range[1] < range[2]);
    return pts.geometry.getAttribute('position').array;
  });
  assert.deepEqual(fields[0].slice(0, fields[1].length), fields[1]);
  views.forEach(view => view.dispose());
  assert.equal(JSON.stringify(render), snapshot);
});

test('new volume quality programs reuse the live noise field without owning its disposal', () => {
  const cloud = buildNebula(4, 3);
  const disc = buildProtoDisc(2, 3);
  const views = [
    new NebulaView(cloud.render as unknown as NebulaParams, { ...opts, traits: cloud.traits }),
    new ProtoDiscView(disc.render as unknown as ProtoDiscParams, { ...opts, traits: disc.traits }),
  ];
  for (const view of views) {
    const probe = view.qualityProbeObjects('low')!;
    const preview = probe.objects[0] as Mesh;
    const main = view.root.getObjectByProperty('isMesh', true) as Mesh;
    assert.ok(preview instanceof Mesh && main instanceof Mesh);
    const noise = (main.material as ShaderMaterial).uniforms.uNoise.value;
    assert.equal((preview.material as ShaderMaterial).uniforms.uNoise.value, noise);
    probe.dispose();
    view.dispose();
  }
});
