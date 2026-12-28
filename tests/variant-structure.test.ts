import assert from 'node:assert/strict';
import test from 'node:test';
import { InstancedMesh, Matrix4, Mesh, Vector3, type ShaderMaterial } from 'three';
import { AldersonView } from '../src/bodies/structure/AldersonView';
import { buildAlderson, buildRingworld } from '../src/bodies/structure/params';
import { RingworldView } from '../src/bodies/structure/RingworldView';
import { loadAllFamilies } from '../src/cosmos/archetypes';
import { buildSpec } from '../src/cosmos/buildSpec';
import { GRADES, type BodySpec } from '../src/cosmos/spec';

type Evidence = readonly [key: string, check: (value: unknown) => boolean];
const eq = (key: string, expected: unknown): Evidence => [key, (value) => Object.is(value, expected)];
const above = (key: string, floor: number): Evidence => [key, (value) => typeof value === 'number' && value > floor];
const below = (key: string, ceiling: number): Evidence => [key, (value) => typeof value === 'number' && value < ceiling];

// Keys used by the generator, shading or geometry. The variant name only selects the assertion.
const terrain: Record<string, Record<string, Evidence>> = {
  verdant: {
    temperate: below('temperature', 0.1), diorama: below('size', 0.16), tropical: above('humidity', 0.27),
    savanna: below('humidity', -0.07), autumn: above('roughness', 0.64), highland: above('mountainHeight', 1.19),
    toybox: eq('lowPoly', true), blossom: eq('oceanShelves', 0.52),
  },
  ocean: {
    archipelago: eq('oceanShelves', 0.68), atoll: eq('oceanShelves', 0.92), storm: above('cloudStorms', 0.79),
    pelagic: eq('oceanShelves', 0.42), glowsea: above('shoreGlow', 0),
  },
  glacier: {
    snowglobe: eq('glacialRelief', 0.25), iceshelf: eq('glacialRelief', 0.86), frozensea: above('seaLevel', 0.11),
    thaw: eq('glacialRelief', 0.38), crystalice: above('crystalTerrain', 0.29),
  },
  lava: { magmasea: eq('calderaRelief', 0.55), islands: eq('calderaRelief', 0.9), crust: eq('calderaRelief', 0.72), obsidian: eq('calderaRelief', 0.45) },
  desert: { dunes: above('dunes', 0.79), mesa: above('terraces', 0.59), oasis: eq('liquid', 'water'), saltflat: eq('mountainHeight', 0.35) },
  crystal: { amethyst: eq('crystalRelief', 0.8), prism: eq('crystalRelief', 0.92), emerald: eq('crystalRelief', 0.71), obsidian: eq('crystalRelief', 0.52) },
  barren: { lunar: eq('mareBasins', 0.95), icemoon: eq('temperature', -0.2), rust: eq('mountainHeight', 0.9), sulfur: above('volcanoes', 0.44) },
  xeno: { pastel: eq('terraces', 0.3), violet: above('terraces', 0.41), coral: eq('oceanShelves', 0.84), glowcap: above('shoreGlow', 0.59) },
  ecumenopolis: { metropolis: eq('cityGridScale', 1), garden: eq('cityGridScale', 0.68), neon: eq('cityGridScale', 1.55) },
  skyisles: { cloud_forest: eq('cloudStyle','puffs'), blossom_falls: above('oceanShelves',.86), opal_roots: above('crystalTerrain',.5), hanging_gardens: above('terraces',.61) },
  eyeball: { sea_eye: eq('tidalLock', 1), hot_eye: eq('tidalLock', 0.92), frost_eye: eq('tidalLock', 0.85) },
};

const structure: Record<string, Record<string, Evidence>> = {
  comet: {
    contact: above('waist',.5), needle: below('fan',.8), sundiver: below('ice',.24),
    splinter: ['fragments',v=>Array.isArray(v) && v.length>=4],
  },
  galaxy: { grand: eq('arms',4), barred: above('bar',.25), cartwheel: above('arms',10), tidal: eq('arms',2) },
  magnetar: { dipole: below('loops',8), braided: ['twist',v=>typeof v==='number' && Math.abs(v)>2], crossed: above('loops',7) },
  cylinder: { garden: eq('life',1), twins: above('offset',.28), heliostat: above('wing',.28) },
  dyson: {
    swarm: ['rings', (value) => Array.isArray(value) && value.length > 0],
    lattice: ['windows', (value) => value === 0],
    shell: above('windows', 0),
  },
  ringworld: { garden: eq('surfacePattern', 'canals'), arid: eq('surfacePattern', 'ridges'), archipelago: eq('surfacePattern', 'islands'), alien: eq('surfacePattern', 'rifts') },
  alderson: { astrolabe: above('ribs', 11), tiered: above('tiers', 1), prism_disc: above('innerR', 0.72) },
  nebula: { emission: eq('morphology', 'bubble'), hubble: eq('morphology', 'pillars'), violet: eq('morphology', 'filaments'), emerald: eq('morphology', 'bipolar'), rose: eq('morphology', 'arcs') },
  protodisc: { alma_rings: eq('gapCount', 3), spiral_arms: eq('spiralArms', 2), bipolar_birth: above('jetStrength', 0.85) },
  whitedwarf: { ring: eq('waist', 0), catseye: below('lobes', 0.53), bipolar: above('lobes', 0.91) },
  binary: { roche_stream: above('stream', 0.8), contact_twins: below('sep', 0.98), eclipse_pair: above('haloRing', 0.7) },
  tempest: { maelstrom: eq('cells',1), couplet: eq('cells',2), storm_train: eq('cells',7), sprites: above('sprites',.09) },
  roguegiant: { ember_drift: eq('rogue', 0.92), aurora_crown: eq('rogue', 0.85), brown_dwarf: eq('rogue', 1) },
};

const blackHoleStyles: Record<string, Evidence> = {
  classic: eq('style', 0), hot: eq('style', 1), ember: eq('style', 2), exotic: eq('style', 3),
  quasar: above('quasar', 0), wormhole: ['wormhole', (value) => value !== null && typeof value === 'object'],
};
const fractureStyles = { terran: 4, desert: 1, ice: 2, volcanic: 3, crystal: 5 };

test('observable variants have structure or material evidence beyond their palette', async () => {
  for (const family of await loadAllFamilies()) for (const archetype of family.archetypes) {
    const group = terrain[archetype.id] ?? structure[archetype.id]
      ?? (archetype.id === 'blackhole' ? blackHoleStyles : undefined)
      ?? (archetype.id === 'shattered' ? Object.fromEntries(Object.entries(fractureStyles).map(([id, value]) => [id, eq('wall', value)])) : undefined);
    if (!group) continue;
    const samples = new Map<string, { spec: BodySpec; data: Record<string, unknown> }>();
    for (const grade of GRADES) {
      if (archetype.gradeWeights[grade] === 0) continue;
      for (let seed = 1; seed <= 160; seed++) {
        const spec = buildSpec(archetype, seed, grade);
        const star = spec.render.star as { magnetar?: Record<string,unknown>; nebula?: Record<string, unknown>; binary?: Record<string, unknown> } | undefined;
        const data = (spec.render.planet ?? spec.render.giant ?? spec.render.structure
          ?? star?.magnetar
          ?? (archetype.id === 'whitedwarf' ? star?.nebula : archetype.id === 'binary' ? star?.binary : undefined)
          ?? spec.render) as Record<string, unknown>;
        const id = spec.render.variant ?? data.variant ?? data.biome ?? data.morphology;
        if (typeof id === 'string' && !samples.has(id)) samples.set(id, { spec, data });
      }
    }
    assert.deepEqual([...samples.keys()].sort(), Object.keys(group).sort(), archetype.id);
    for (const { spec, data } of samples.values()) {
      if (archetype.id !== 'blackhole' && archetype.id !== 'shattered') continue;
      const view = family.createView(spec, { quality: 'low', role: 'museum' });
      try {
        view.root.traverse((object) => {
          const material = (object as { material?: ShaderMaterial }).material;
          if (typeof material?.defines?.STYLE === 'number') data.style = material.defines.STYLE;
          if (typeof material?.uniforms?.uWallStyle?.value === 'number') data.wall = material.uniforms.uWallStyle.value;
        });
      } finally {
        view.dispose();
      }
    }
    for (const [id, [key, verify]] of Object.entries(group)) {
      assert.doesNotMatch(key, /color|palette|seed|variant/i);
      assert.doesNotMatch(key, /^c[A-Z]/);
      assert.ok(verify(samples.get(id)?.data[key]), `${archetype.id}/${id} uses ${key}`);
      assert.ok([...samples].some(([other, { data }]) => other !== id && !verify(data[key])), `${archetype.id}/${id} differs in ${key}`);
    }
  }
});

test('habitat shells, caps and both living faces point along their declared normals', () => {
  const { render, traits } = buildRingworld(37, 2);
  for (const role of ['hero', 'museum'] as const) {
    const disc = buildAlderson(3, 3);
    const views = [
      new RingworldView(render, traits, { role, quality: 'high' }),
      new AldersonView(disc.render, disc.traits, { role, quality: 'high' }),
    ];
    const checked = new Set<string>();
    try {
      for (const view of views) view.root.traverse(mesh => {
        if (!(mesh instanceof Mesh) || !['RingHull', 'RingSurface', 'AldersonDisc'].includes(mesh.material.name)) return;
        const { position, normal } = mesh.geometry.attributes;
        const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
        const index = mesh.geometry.index;
        const at = (i: number) => index ? index.getX(i) : i;
        for (let i = 0; i < (index?.count ?? position.count); i += 3) {
          a.fromBufferAttribute(position, at(i));
          b.fromBufferAttribute(position, at(i + 1)).sub(a);
          c.fromBufferAttribute(position, at(i + 2)).sub(a);
          n.fromBufferAttribute(normal, at(i));
          assert.ok(b.cross(c).dot(n) > 0, `${role} ${mesh.material.name} at vertex ${i}`);
        }
        checked.add(mesh.material.name);
      });
      assert.equal(checked.size, 3);
    } finally {
      views.forEach(view => view.dispose());
    }
  }
});

test('ring structures keep right-handed transforms and skip the missing sectors', () => {
  const { render, traits } = buildRingworld(12, 4);
  assert.ok(render.built < render.segments && render.shadow);
  const view = new RingworldView(render, traits, { quality: 'high', role: 'hero' });
  try {
    let squares = 0, pylons = 0;
    const m = new Matrix4();
    view.root.traverse(mesh => {
      if (!(mesh instanceof InstancedMesh)) return;
      if (mesh.material.name === 'RingSquares') squares += mesh.count;
      else if (mesh.name === 'PressureWall') pylons += mesh.count;
      else return;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        assert.ok(m.determinant() > 0);
      }
    });
    assert.equal(squares, render.shadow.count);
    assert.equal(pylons, 6 * render.built);
  } finally {
    view.dispose();
  }
});
