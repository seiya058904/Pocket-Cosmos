import { join } from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { baseUrl, collectRejections, EXPECTED_ARCHETYPES, freezeLab, identity, observePage, options, readyLab, run } from './common.mjs';

const opts = options();
const [out, port, ...queries] = opts.positional;
opts.out ??= out;
opts.port ??= port;
if (!opts.smoke && !opts.blind && !opts.catalogue && !queries.length) throw new Error('Usage: node scripts/qa/shoot-lab.mjs <outDir> <port> "arch=ocean&seed=3" […]');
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
    if (ordered.length !== EXPECTED_ARCHETYPES) throw new Error(`Expected ${EXPECTED_ARCHETYPES} archetypes, found ${ordered.length}`);
    await collectRejections(page, report.issues);
    return;
  }
  if (opts.catalogue) {
    const samples = await catalogueCases();
    await writeFile(join(out, 'catalogue-cases.json'), `${JSON.stringify(samples, null, 2)}\n`);
    queries.push(...samples.cases.map(({ query }) => query));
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

async function catalogueCases() {
  await import('../register-ts.mjs');
  const { loadAllFamilies } = await import('../../src/cosmos/archetypes.ts');
  const cases = new Map();
  const missing = [];
  for (const family of await loadAllFamilies()) {
    const traits = new Set(family.traits.map((trait) => trait.id));
    const variants = new Set();
    for (const archetype of family.archetypes) {
      for (const grade of [3, 4, 2, 1, 0]) {
        if (!archetype.gradeWeights[grade]) continue;
        for (let seed = 1; seed <= 320; seed++) {
          const body = archetype.build(seed, grade);
          const r = body.render;
          const wave = r.giant?.waveShape;
          const variant = r.variant ?? r.structure?.variant ?? r.structure?.biome ?? r.star?.nebula?.morphology
            ?? (wave === undefined ? 'base' : wave > 0.5 ? 'chevron' : 'meander');
          const key = `${archetype.id}/${variant}`;
          const covers = body.traits.filter((id) => traits.delete(id));
          if (variants.has(key) && !covers.length) continue;
          variants.add(key);
          const query = `arch=${archetype.id}&seed=${seed}&grade=${grade}&role=museum&q=low`;
          cases.set(query, { query, family: family.family, variant: key, traits: body.traits, firstCoverage: covers });
        }
      }
    }
    missing.push(...[...traits].map((id) => `${family.family}/${id}`));
  }
  if (missing.length) throw new Error(`No generated specimen observed for ${missing.join(', ')}`);
  return { cases: [...cases.values()] };
}
