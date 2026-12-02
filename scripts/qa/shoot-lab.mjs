import { join } from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { baseUrl, collectRejections, freezeLab, identity, observePage, options, readyLab, run } from './common.mjs';

const opts = options();
const [out, port, ...queries] = opts.positional;
opts.out ??= out;
opts.port ??= port;
if (!opts.smoke && !opts.blind && !queries.length) throw new Error('Usage: node scripts/qa/shoot-lab.mjs <outDir> <port> "arch=ocean&seed=3" […]');
await run('shoot-lab', opts, async ({ browser, url, out, report }) => {
  const viewport = { width: Number(opts.width ?? 1100), height: Number(opts.height ?? 720) };
  const page = await browser.newPage({ viewport });
  await observePage(page, report.issues, report.notes);
  if (opts.blind) {
    await readyLab(page, url, { q: 'low', role: 'museum' });
    const ordered = await page.evaluate(() => window.__lab.archetypes());
    const seed = Number(opts.seed ?? 4049) >>> 0;
    let random = seed;
    for (let i = ordered.length - 1; i > 0; i--) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const j = random % (i + 1);
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    const images = join(out, 'images');
    await mkdir(images, { recursive: true });
    const answerKey = [];
    for (const [index, arch] of ordered.entries()) {
      const file = `${String(index + 1).padStart(2, '0')}.png`;
      await page.evaluate(({ arch, seed }) => window.__lab.load(arch, seed, 3), { arch, seed: seed + index });
      await freezeLab(page, 24);
      await page.screenshot({ path: join(images, file) });
      answerKey.push({ file, archetype: arch, seed: seed + index, grade: 3 });
    }
    await writeFile(join(out, 'answer-key.json'), `${JSON.stringify(answerKey, null, 2)}\n`);
    report.result = { images: answerKey.length, seed, ...(await identity(page)) };
    if (ordered.length !== 23) throw new Error(`Expected 23 archetypes, found ${ordered.length}`);
    await collectRejections(page, report.issues);
    return;
  }
  report.result = [];
  for (const query of queries) {
    await readyLab(page, url, Object.fromEntries(new URLSearchParams(query)));
    await freezeLab(page, 24);
    const file = `${query.replace(/[^a-z0-9=,.-]+/gi, '_').replace(/=/g, '-')}.png`;
    await page.screenshot({ path: join(out, file) });
    const sample = { query, file, viewport, ...(await identity(page)) };
    if (opts['upstream-dir'] || opts['master-url']) {
      const reference = `reference-${file}`;
      let source = 'upstream';
      try {
        if (!opts['upstream-dir']) throw Object.assign(new Error('No upstream asset directory'), { code: 'ENOENT' });
        await copyFile(join(opts['upstream-dir'], file), join(out, reference));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        source = 'master + docs/research/';
        await readyLab(page, baseUrl({ 'base-url': opts['master-url'], port: 5182 }), Object.fromEntries(new URLSearchParams(query)));
        await freezeLab(page, 24);
        await page.screenshot({ path: join(out, reference) });
      }
      sample.reference = { file: reference, source };
    }
    report.result.push(sample);
    await collectRejections(page, report.issues);
  }
});
