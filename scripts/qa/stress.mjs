import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, newGame, openButton, putBackButton, sellButton, snapshot, state, summarize, takeOutButton, waitAppraisal } from './flow.mjs';

const opts = options();
await run('stress', opts, async ({ browser, url, report }) => {
  const count = integer(opts.count, 37, 'count');
  const seed = integer(opts.seed, 7, 'seed', 0);
  const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: true, quality: opts.quality });
  report.result = { renderer, count, rows: [], before: await snapshot(page), ended: null };
  try {
    for (let index = 0; index < count; index++) {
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
    }
    report.result.ended = await snapshot(page);
    await collectRejections(page, report.issues);
  } finally {
    await context.close();
  }
});
