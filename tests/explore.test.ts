import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { loadAllFamilies } from '../src/cosmos/archetypes';
import { buildSpec } from '../src/cosmos/buildSpec';
import { GRADES } from '../src/cosmos/spec';
import { ScoutCraft } from '../src/explore/ScoutCraft';
import { SHADOW_LAYER } from '../src/render/SunShadow';
import { orbitalEnvelopeFor } from '../src/explore/OrbitalFlight';
import { advanceGreatCircle } from '../src/explore/SurfaceFlight';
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

test('orbitalEnvelopeFor defines safe, finite flight envelopes for all 18 non-terrestrial archetypes', async () => {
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
        assert.ok(Number.isFinite(env.minR) && env.minR > 0.5, `${archetype.id} minR`);
        assert.ok(Number.isFinite(env.startR) && env.startR > env.minR, `${archetype.id} startR > minR`);
        assert.ok(Number.isFinite(env.maxR) && env.maxR > env.startR, `${archetype.id} maxR > startR`);
        assert.ok(Number.isFinite(env.cruiseSpeed) && env.cruiseSpeed > 0, `${archetype.id} cruiseSpeed`);

        const expectLight = family.family === 'giant' || family.family === 'structure' || archetype.id === 'shattered';
        assert.equal(env.usesKeyLight, expectLight, `${archetype.id} usesKeyLight honesty`);
      }
    }
  }
  assert.equal(count, 18);
});

test('scout batches preserve the hull, shadow casters and independent gimbal', () => {
  for (const shadows of [true, false]) {
    const craft = new ScoutCraft(shadows);
    const meshes = craft.body.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh);
    assert.equal(meshes.length, 7);
    assert.equal(meshes.filter(m => m.layers.isEnabled(SHADOW_LAYER)).length, shadows ? 5 : 0);
    assert.equal(meshes.reduce((n, m) => n + m.geometry.index!.count / 3, 0), 1852);
    craft.dispose();
  }
});
