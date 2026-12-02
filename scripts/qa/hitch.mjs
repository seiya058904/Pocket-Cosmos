import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, newGame, openButton, sellButton, state, timed, waitAppraisal } from './flow.mjs';

const opts = options();
await run('hitch', opts, async ({ browser, url, report }) => {
  const seed = integer(opts.seed, 7, 'seed', 0);
  const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: !!opts.quick, quality: opts.quality });
  report.result = { renderer, quick: !!opts.quick, rows: [] };
  try {
    report.result.rows.push(await timed(page, 'cold-first-birth-and-appraisal', () => openButton(page).click(), 'appraisal', waitAppraisal.bind(null, page)));
    report.result.rows.push(await timed(page, 'cold-first-seal', () => collectButton(page).click(), 'museum'));
    report.result.rows.push(await timed(page, 'museum-back', () => page.locator('.museum-bar .back-link').click(), 'observatory'));
    report.result.rows.push(await timed(page, 'warm-birth-and-appraisal', () => openButton(page).click(), 'appraisal', waitAppraisal.bind(null, page)));
    report.result.rows.push(await timed(page, 'warm-sale', () => sellButton(page).click(), 'observatory'));
    const excursions = report.result.rows.filter((row) => /warm-/.test(row.label) && row.above50 > 0);
    if (!opts.software && !renderer.software && excursions.length) {
      report.issues.push({ kind: 'warm-hitch', text: excursions.map((row) => `${row.label}: ${row.above50} frame(s) above 50 ms`).join(', ') });
    }
    await collectRejections(page, report.issues);
  } finally {
    await context.close();
  }
});
