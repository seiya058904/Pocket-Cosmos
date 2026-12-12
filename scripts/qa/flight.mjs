import assert from 'node:assert/strict';
import { join } from 'node:path';
import { options, run } from './common.mjs';
import { newGame, state, waitAppraisal, openButton, collectButton, snapshot, summarize } from './flow.mjs';

const opts = options();
await run('flight', opts, async ({ browser, url, report, out }) => {
  report.result = [];
  for (const seed of (opts.seeds ?? '28,25').split(',').map(Number)) {
    const touch = opts.profile === 'phone';
    const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: true, viewport, touch, quality: 'high' });
    const shoot = label => page.screenshot({ path: join(out, seed + '-' + label + '.png') });
    await openButton(page).click();
    await waitAppraisal(page);
    const { pending } = await snapshot(page);
    await shoot('appraisal');
    await page.locator('.explore-cta').click();
    await state(page, 'explore');
    await page.waitForFunction(() => window.__pc.flow.exploreDiving === false);
    await shoot('chase');
    const trace = await page.evaluate(async () => {
      const gaps = [];
      let last, start;
      const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
      for (let phase = -1; phase < 4;) {
        const t = await new Promise(requestAnimationFrame);
        start ??= t;
        if (last) gaps.push(t - last);
        last = t;
        const next = Math.floor((t - start) / 1200);
        if (next === phase) continue;
        phase = next;
        if (!phase) for (const code of ['KeyS', 'KeyD', 'ShiftLeft']) key('keydown', code);
        if (phase === 1) key('keyup', 'KeyD');
        if (phase === 2) {
          window.dispatchEvent(new Event('blur'));
          key('keydown', 'Space');
        }
        if (phase === 3) key('keyup', 'Space');
      }
      return gaps;
    });
    await page.keyboard.press('v');
    await page.keyboard.press('h');
    if (touch) await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(650);
    await shoot('clean');
    const flight = await page.evaluate(() => window.__pc.flow.debugState().explore);
    assert.equal(flight.viewMode, 'cockpit');
    report.result.push({ seed, renderer, pending, flight, frames: summarize(trace) });
    await page.keyboard.press('h');
    await page.keyboard.press('Escape');
    await waitAppraisal(page);
    assert.deepEqual((await snapshot(page)).pending, pending);
    await collectButton(page).click();
    await state(page, 'museum');
    await page.locator('.explore-btn:visible').click();
    await state(page, 'explore');
    await page.keyboard.press('Escape');
    await state(page, 'inspect');
    await context.close();
  }
});
