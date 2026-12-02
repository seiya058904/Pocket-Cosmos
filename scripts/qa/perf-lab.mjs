import { collectRejections, identity, integer, observePage, options, readyLab, run } from './common.mjs';
import { summarize } from './flow.mjs';

const opts = options();
await run('perf-lab', opts, async ({ browser, url, report }) => {
  const viewport = { width: integer(opts.width, 1920, 'width'), height: integer(opts.height, 1080, 'height') };
  const quality = opts.quality ?? 'high';
  const repetitions = integer(opts.repetitions, 3, 'repetitions');
  const frames = integer(opts.frames, 60, 'frames');
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: quality });
  const all = await page.evaluate(() => window.__lab.archetypes());
  const archetypes = opts.arches ? opts.arches.split(',') : all;
  const seeds = (opts.seeds ?? '7').split(',').map(Number);
  const grade = integer(opts.grade, 3, 'grade', 0);
  const renderer = await identity(page);
  const timerQuery = await page.evaluate(() => Boolean(window.__lab.stage.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2')));
  report.result = { viewport, quality, renderer, frames, repetitions, timerQuery, rows: [], hardwareTiming: 'pending' };
  if ((!timerQuery || renderer.software) && !opts['allow-no-gpu'] && !opts.software) {
    report.issues.push({ kind: 'gpu-timing', text: 'Valid hardware timer queries are unavailable.' });
    return;
  }
  const bench = async (scene) => {
    const samples = [];
    for (let i = 0; i < repetitions; i++) samples.push(await page.evaluate((n) => window.__lab.bench(n), frames));
    const timings = samples.map((item) => item.gpuMs).filter(Number.isFinite);
    const valid = !opts.software && !renderer.software && timings.length === repetitions;
    const row = { ...scene, samples, gpu: valid ? summarize(timings) : null, wall: summarize(samples.map((item) => item.ms)) };
    report.result.rows.push(row);
  };
  for (const archetype of archetypes) for (const seed of seeds) {
    await readyLab(page, url, { q: quality, arch: archetype, seed, grade });
    await bench({ role: 'hero', archetype, seed, grade, zoom: 1 });
    await readyLab(page, url, { q: quality, arch: archetype, seed, grade, zoom: 0.55 });
    await bench({ role: 'closeup', archetype, seed, grade, zoom: 0.55 });
  }
  const grid = Array.from({ length: 12 }, (_, i) => archetypes[i % archetypes.length]);
  await readyLab(page, url, { q: 'low', grid: grid.join(','), grade });
  await bench({ role: 'museum-grid', archetypes: grid, grade });
  await page.evaluate(() => window.__lab.views().forEach((view) => { view.root.visible = false; }));
  await bench({ role: 'empty-museum' });
  await readyLab(page, url, { q: quality });
  await page.evaluate(() => window.__lab.views().forEach((view) => { view.root.visible = false; }));
  await bench({ role: 'empty' });
  const empty = report.result.rows.at(-1)?.gpu?.median;
  const emptyMuseum = report.result.rows.at(-2)?.gpu?.median;
  for (const row of report.result.rows) {
    const reference = row.role === 'museum-grid' ? emptyMuseum : empty;
    if (row.gpu && Number.isFinite(reference)) row.gpuDeltaMs = row.gpu.median - reference;
  }
  report.result.hardwareTiming = report.result.rows.every((row) => row.gpu) ? 'available' : 'pending';
  if (report.result.hardwareTiming !== 'available' && !opts['allow-no-gpu'] && !opts.software) {
    report.issues.push({ kind: 'gpu-timing', text: 'Hardware timer samples unavailable. Wall-time fallback does not satisfy the GPU gate.' });
  }
  await collectRejections(page, report.issues);
});
