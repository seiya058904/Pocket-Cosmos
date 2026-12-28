import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, newGame, openButton, putBackButton, sellButton, snapshot, state, summarize, takeOutButton, waitAppraisal } from './flow.mjs';

const opts = options();
await run('stress', opts, async ({ browser, url, report }) => {
  const count = integer(opts.count, 37, 'count');
  const seed = integer(opts.seed, 7, 'seed', 0);
  const interval = opts.memory ? integer(opts.memory, 5, 'memory') : 0;
  const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: true, quality: opts.quality });
  report.result = { renderer, count, rows: [], before: await snapshot(page), ended: null };
  try {
    const cdp = interval && await context.newCDPSession(page);
    const memory = report.result.memory = [];
    async function sample(opening) {
      // Measure retained objects outside the frame window, never during play.
      await page.waitForTimeout(440);
      await cdp.send('HeapProfiler.collectGarbage');
      const metrics = await cdp.send('Performance.getMetrics');
      const fields = ['JSHeapUsedSize','Nodes','Documents','JSEventListeners'];
      const baseline = Object.fromEntries(metrics.metrics.filter(x => fields.includes(x.name)).map(x => [x.name,x.value]));
      const pending = await page.evaluate(() => {
        const { stage } = window.__pc;
        return {
          disposing: stage.pendingDisposals?.length ?? 0, compiling: stage.compilingBodies?.size ?? 0,
          views: stage.bodies.size, probes: stage.pendingProbeDisposals?.length ?? 0,
        };
      });
      memory.push({ opening, ...baseline, ...pending, ...await snapshot(page) });
    }
    if (cdp) {
      await cdp.send('Performance.enable');
      await sample(0);
    }
    for (let index = 0; index < count; index++) {
      if (opts.tiers) {
        const tier = Number(opts.tiers[index]);
        if (!Number.isInteger(tier) || tier < 0 || tier > 3) throw new Error('Missing tier for opening ' + (index+1));
        await page.locator('.tier-option').nth(tier).click();
        await page.waitForFunction(t => window.__pc.ui.tier === t, tier);
      }
      await page.evaluate(() => { window.__qaFrames = []; window.__qaTicking = true; });
      await openButton(page).click();
      await state(page, 'birth');
      await page.keyboard.press('Space');
      await waitAppraisal(page);
      const appraisal = await snapshot(page);
      const keep = index % 5 === 4;
      if (keep) {
        await collectButton(page).click();
        await state(page, 'museum');
        const filters = page.getByRole('group', { name: '筛选' }).getByRole('button');
        for (const selected of [1, 2, 0]) await filters.nth(selected).click();
        await takeOutButton(page).click();
        await state(page, 'inspect');
        await putBackButton(page).click();
        await state(page, 'museum');
        await page.locator('.museum-bar .back-link').click();
      } else {
        await sellButton(page).click();
        await page.keyboard.press('Space');
      }
      await state(page, 'observatory');
      const after = await snapshot(page);
      if (after.discovered !== appraisal.discovered || after.pending || after.count !== appraisal.count + Number(keep)) {
        report.issues.push({ kind: 'consistency', text: `Unexpected totals at opening ${index + 1}` });
      }
      const frames = await page.evaluate(() => { window.__qaTicking = false; return window.__qaFrames; });
      report.result.rows.push({ opening: index + 1, outcome: keep ? 'keep-inspect-return' : 'sell', appraisal, after, frames: summarize(frames) });
      if (interval && ((index+1)%interval === 0 || index + 1 === count)) {
        await sample(index+1);
        console.log(index + 1, appraisal.pending.archetype, after.count, memory.at(-1).JSHeapUsedSize);
      }
    }
    report.result.ended = await snapshot(page);
    await collectRejections(page, report.issues);
  } finally {
    await context.close();
  }
});
