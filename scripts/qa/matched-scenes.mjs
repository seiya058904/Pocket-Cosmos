import assert from 'node:assert/strict';
import { baseUrl, collectRejections, identity, integer, observePage, options, readyLab, run } from './common.mjs';
import { summarize } from './flow.mjs';

// Alternate two isolated labs on one GPU. Time a burst per query, keep readback,
// compilation and page switches out of the interval. A query is not a frame rate.
async function burst(page, frames) {
  await page.bringToFront();
  return page.evaluate(async (n) => {
    const { stage } = window.__lab;
    const { renderer } = stage;
    const gl = renderer.getContext();
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!timer) throw Error('hardware timer unavailable');
    const px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const next = () => new Promise(resolve => requestAnimationFrame(resolve));
    await next();
    for (let i = 0; i < 12; i++) stage.renderOnce(1 / 60);
    sync();
    gl.getParameter(timer.GPU_DISJOINT_EXT);
    const q = gl.createQuery();
    try {
      gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
      const start = performance.now();
      for (let i = 0; i < n; i++) stage.renderOnce(1 / 60);
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      sync();
      const wall = (performance.now() - start) / n;
      for (let i = 0; i < 60 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); i++) await next();
      if (gl.getParameter(timer.GPU_DISJOINT_EXT) || !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
        throw Error('invalid GPU timing');
      }
      const gpu = gl.getQueryParameter(q, gl.QUERY_RESULT) / (1e6 * n);
      renderer.info.autoReset = false;
      renderer.info.reset();
      stage.renderOnce(0);
      const { calls, triangles, points } = renderer.info.render;
      renderer.info.autoReset = true;
      if (gl.isContextLost() || gl.getError() || !(gpu > 0)) throw Error('invalid WebGL sample');
      return { gpu, wall, calls, triangles, points };
    } finally {
      gl.deleteQuery(q);
    }
  }, frames);
}

await run('matched-scenes', options(), async ({ browser, url, report, opts }) => {
  const baseline = baseUrl({ port: opts.baseline });
  assert.notEqual(baseline.origin, url.origin, 'provide the previous revision on a separate --baseline port');
  const viewport = { width: integer(opts.width, 1920, 'width'), height: integer(opts.height, 1080, 'height') };
  const seed = integer(opts.seed, 7, 'seed', 0);
  const grade = integer(opts.grade, 3, 'grade', 0);
  const q = opts.quality ?? 'high';
  const frames = integer(opts.frames, 64, 'frames');
  const rounds = integer(opts.rounds, 4, 'rounds');
  const pages = [];
  const result = report.result = { baseline: baseline.href, viewport, seed, grade, q, frames, rounds, hardware: [], rows: [] };
  for (const origin of [baseline, url]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    pages.push(page);
    await observePage(page, report.issues, report.notes);
    await readyLab(page, origin, { q, seed, grade, arch: 'jovian' });
    const id = await identity(page);
    assert.equal(id.software, false);
    result.hardware.push(id);
  }
  assert.deepEqual(...result.hardware);
  const arches = opts.arches?.split(',') ?? await pages[0].evaluate(() => window.__lab.archetypes());
  for (const arch of arches) {
    const views = [];
    for (const page of pages) {
      await page.bringToFront();
      views.push(await page.evaluate(async ({ arch, seed, grade }) => {
        const lab = window.__lab;
        const spec = await lab.load(arch, seed, grade);
        return { spec, distance: lab.stage.camera.position.length() };
      }, { arch, seed, grade }));
    }
    assert.deepEqual(views[1].spec, views[0].spec, 'different generated specimens for ' + arch);
    const distances = opts.distance ? opts.distance.split(',').map(Number)
      : (opts.zoom ?? '1,0.55').split(',').map(z => Number(z) * views[0].distance);
    for (const distance of distances) {
      assert.ok(distance > 0 && Number.isFinite(distance), 'invalid measurement distance');
      const zoom = distance / views[0].distance;
      const measurements = [[], []];
      for (const page of pages) await page.evaluate(d => {
        const { stage } = window.__lab;
        stage.camera.position.setLength(d);
        stage.controls.minDistance = Math.min(stage.controls.minDistance, d * 0.95);
      }, distance);
      for (let round = 0; round < rounds; round++) {
        for (const index of (round % 2 ? [1, 0] : [0, 1])) measurements[index].push(await burst(pages[index], frames));
      }
      const [before, after] = measurements.map(samples => ({
        gpu: summarize(samples.map(s => s.gpu)).median,
        wall: summarize(samples.map(s => s.wall)).median,
        samples,
      }));
      console.log(arch, zoom, before.gpu.toFixed(3), after.gpu.toFixed(3), 'ms');
      result.rows.push({ arch, zoom, distance, before, after });
    }
  }
  for (const page of pages) await collectRejections(page, report.issues);
});
