import assert from 'node:assert/strict';
import { collectRejections, observePage, options, readyLab, run } from './common.mjs';

// Exercise the actual module workers. Compare every byte of both height and
// rock channels plus the mesh and normals, regardless of worker reply order.
await run('terrain-pool', options(), async ({ browser, url, report, opts }) => {
  const page = await browser.newPage();
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: 'high', seed: 7, grade: 3, arch: 'jovian' });
  report.result = await page.evaluate(async (arches) => {
    const { TerrainService } = await import('./src/bodies/terrestrial/TerrainService.ts');
    const { shapeParamsOf } = await import('./src/planet/params.ts');
    const builders = await import('./src/bodies/terrestrial/worlds.ts');
    const rows = [];
    const jobs = [];
    const digest = async (data) => {
      const bytes = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    };
    for (const workers of [1, 3]) {
      const pool = new TerrainService(workers);
      try {
        for (const arch of arches) {
          const { planet: params } = builders['build' + arch](7, 3).render;
          const shape = shapeParamsOf(params, 192);
          if (shape.lowPoly) throw Error('expected smooth terrain');
          const before = performance.now();
          const rendering = pool.generate(shape, {
            moons: true, priority: 10,
            props: { params, maxInstances: 6000, heightFieldSize: 512, flight: true },
          });
          jobs.push(pool.pendingCount);
          const { terrain } = await rendering;
          const elapsed = performance.now() - before;
          const { positions, normals, data, ao, indices } = terrain.mesh;
          const hashes = await Promise.all([...terrain.heightField.faces, positions, normals, data, ao, indices].map(digest));
          rows.push({ workers, arch, elapsed, hashes });
        }
      } finally { pool.dispose(); }
    }
    return { rows, jobs };
  }, (opts.arches ?? 'Ocean,Verdant,Crystal,Barren,Lava,Glacier').split(','));
  const { rows } = report.result;
  for (const one of rows.filter(r => r.workers === 1)) {
    const pool = rows.find(r => r.workers === 3 && r.arch === one.arch);
    assert.deepEqual(pool.hashes, one.hashes, one.arch);
    console.log(one.arch, Math.round(one.elapsed), Math.round(pool.elapsed));
  }
  await collectRejections(page, report.issues);
});
