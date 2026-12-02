import { collectRejections, integer, options, run } from './common.mjs';
import { captureState, clickAndCapture, collectButton, museumButton, newGame, openButton, sellButton, state, waitAppraisal } from './flow.mjs';

const opts = options();
await run('seq-frames', opts, async ({ browser, url, out, report }) => {
  const seed = integer(opts.seed, 7, 'seed', 0);
  const viewport = { width: integer(opts.width, 1440, 'width'), height: integer(opts.height, 900, 'height') };
  report.result = [];
  for (const outcome of (opts.outcomes ?? 'keep,sell').split(',')) {
    if (!['keep', 'sell'].includes(outcome)) throw new Error(`Unknown outcome: ${outcome}`);
    const { page, context, renderer } = await newGame(browser, url, report, { seed, viewport, quality: opts.quality });
    const leg = { outcome, viewport, renderer, frames: [] };
    report.result.push(leg);
    try {
      leg.frames.push(await captureState(page, out, `${outcome}-observatory`));
      leg.frames.push(...await clickAndCapture(page, out, `${outcome}-birth`, openButton(page), 'birth', 'appraisal', [0.16, 0.45, 0.75, 0.92]));
      await waitAppraisal(page);
      leg.frames.push(await captureState(page, out, `${outcome}-appraisal`));
      if (outcome === 'keep') {
        leg.frames.push(...await clickAndCapture(page, out, 'keep-seal', collectButton(page), 'sealing', 'museum', [0.25, 0.5, 0.8]));
      } else {
        leg.frames.push(...await clickAndCapture(page, out, 'sell-sale', sellButton(page), 'selling', 'observatory', [0.25, 0.5, 0.8]));
        await museumButton(page).click();
        await state(page, 'museum');
      }
      leg.frames.push(await captureState(page, out, `${outcome}-museum`));
      await collectRejections(page, report.issues);
    } finally {
      await context.close();
    }
  }
});
