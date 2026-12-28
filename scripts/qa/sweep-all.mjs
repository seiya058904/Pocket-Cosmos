import { join } from 'node:path';
import { collectRejections, EXPECTED_ARCHETYPES, identity, observePage, options, readyLab, run } from './common.mjs';

const opts = options();
await run('sweep-all', opts, async ({ browser, url, out, report }) => {
  const viewport = { width: Number(opts.width ?? 960), height: Number(opts.height ?? 640) };
  const page = await browser.newPage({ viewport });
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: opts.quality ?? 'high' });
  const all = await page.evaluate(() => window.__lab.archetypes());
  const archetypes = opts.arches ? opts.arches.split(',') : all;
  const seeds = (opts.seeds ?? '1,2,3,4').split(',').map(Number);
  const grades = (opts.grades ?? '0,1,2,3,4').split(',').map(Number);
  const reveals = (opts.reveals ?? '0.15,0.5,1').split(',').map(Number);
  report.result = { viewport, renderer: await identity(page), expectedCount: archetypes.length * seeds.length * grades.length * reveals.length, rows: [] };
  if (all.length !== EXPECTED_ARCHETYPES) report.issues.push({ kind: 'catalogue', text: `Expected ${EXPECTED_ARCHETYPES} archetypes; found ${all.length}` });
  await page.evaluate(() => { window.__lab.stage.manualFrames = true; });
  for (const archetype of archetypes) for (const seed of seeds) for (const grade of grades) {
    await page.evaluate(async ({ archetype, seed, grade }) => {
      await window.__lab.load(archetype, seed, grade);
    }, { archetype, seed, grade });
    for (const reveal of reveals) {
      const row = await page.evaluate((reveal) => {
        const { stage } = window.__lab;
        const renderer = stage.renderer;
        const gl = renderer.getContext();
        window.__lab.setReveal(reveal);
        stage.renderOnce(1 / 60);
        const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
        const x = Math.max(0, Math.floor(width / 2) - 32);
        const y = Math.max(0, Math.floor(height / 2) - 32);
        const w = Math.min(64, width - x);
        const h = Math.min(64, height - y);
        const pixels = new Uint8Array(4 * w * h);
        gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let brightest = 0;
        for (let i = 0; i < pixels.length; i += 4) brightest = Math.max(brightest, pixels[i], pixels[i + 1], pixels[i + 2]);

        // HDR half-floats preserve NaN/Inf, unlike the final RGBA8 framebuffer.
        // Sample small blocks of the available HDR targets; this is not a full-pixel scan.
        const targets = [stage.post.sceneTarget, stage.post.hdrA, stage.post.hdrB].filter(Boolean);
        let nonFinite = 0;
        let hdrPixels = 0;
        for (const [index, target] of targets.entries()) {
          if (index === 2 && !stage.glassVisible) continue;
          const size = Math.min(8, target.width, target.height);
          const sample = new Uint16Array(size * size * 4);
          for (const frac of [0.3, 0.5, 0.7]) {
            const tx = Math.floor((target.width - size) * frac);
            const ty = Math.floor((target.height - size) * frac);
            renderer.readRenderTargetPixels(target, tx, ty, size, size, sample);
            for (let i = 0; i < sample.length; i++) if (i % 4 !== 3 && (sample[i] & 0x7c00) === 0x7c00) nonFinite++;
            hdrPixels += size * size;
          }
        }
        return { brightest, nonFinite, hdrPixels, glError: gl.getError(), lost: gl.isContextLost() };
      }, reveal);
      const sample = { archetype, seed, grade, reveal, ...row };
      report.result.rows.push(sample);
      if (row.brightest < 4 || row.nonFinite || !row.hdrPixels || row.glError || row.lost) {
        const file = `${archetype}-${seed}-${grade}-${reveal}.png`;
        await page.screenshot({ path: join(out, file) });
        report.issues.push({ kind: 'frame', text: JSON.stringify(sample), file });
      }
    }
  }
  await collectRejections(page, report.issues);
});
