import { collectRejections, integer, options, run } from './common.mjs';
import { captureState, collectButton, museumButton, newGame, openButton, putBackButton, state, takeOutButton, waitAppraisal } from './flow.mjs';

const opts = options();
await run('panels', opts, async ({ browser, url, out, report }) => {
  const seed = integer(opts.seed, 7, 'seed', 0);
  const profiles = {
    desktop: { viewport: { width: 1440, height: 900 } },
    phone: { viewport: { width: 390, height: 844 }, touch: true },
    'phone-landscape': { viewport: { width: 844, height: 390 }, touch: true },
    reduced: { viewport: { width: 390, height: 844 }, touch: true, reducedMotion: 'reduce' },
  };
  report.result = [];
  for (const name of (opts.profiles ?? 'desktop,phone').split(',')) {
    const profile = profiles[name];
    if (!profile) throw new Error(`Unknown profile: ${name}`);
    const { page, context, renderer } = await newGame(browser, url, report, {
      ...profile, seed, quality: opts.quality, quick: !!opts.quick,
    });
    const row = { name, profile, renderer, shots: [] };
    report.result.push(row);
    const capture = async (panel) => row.shots.push(await captureState(page, out, `${name}-${panel}`));
    const tap = (locator) => profile.touch ? locator.tap() : locator.click();
    try {
      await capture('observatory');
      await tap(page.getByRole('button', { name: '设置', exact: true }));
      const settings = page.getByRole('dialog', { name: '设置' });
      await settings.waitFor();
      await capture('settings');
      await tap(settings.getByRole('button', { name: '完成', exact: true }));
      await settings.waitFor({ state: 'hidden' });
      await tap(page.getByRole('button', { name: '图鉴', exact: true }));
      const codex = page.getByRole('dialog', { name: '图鉴' });
      await codex.waitFor();
      await capture('codex');
      await tap(codex.getByRole('button', { name: '关闭', exact: true }));
      await codex.waitFor({ state: 'hidden' });
      await tap(museumButton(page));
      await state(page, 'museum');
      await capture('museum-empty');
      await tap(page.locator('.museum-bar .back-link'));
      await state(page, 'observatory');
      await tap(openButton(page));
      await waitAppraisal(page);
      await capture('appraisal');
      await tap(collectButton(page));
      await state(page, 'museum');
      await capture('museum');
      await tap(takeOutButton(page));
      await state(page, 'inspect');
      await putBackButton(page).waitFor();
      await capture('inspection');
      await collectRejections(page, report.issues);
    } finally {
      await context.close();
    }
  }
});
