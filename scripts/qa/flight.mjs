import assert from 'node:assert/strict';
import { join } from 'node:path';
import { collectRejections, options, run } from './common.mjs';
import { newGame, state, waitAppraisal, openButton, collectButton, snapshot, summarize } from './flow.mjs';

const opts = options();
await run('flight', opts, async ({ browser, url, report, out }) => {
  report.result = [];
  const seeds = (opts.seeds ?? '28,25').split(',').map(Number);
  const expected = opts.expect?.split(',');
  if (expected) assert.equal(expected.length, seeds.length, 'provide an archetype for every seed');
  for (const [i, seed] of seeds.entries()) {
    const touch = opts.profile === 'phone';
    const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: true, viewport, touch, quality: 'high' });
    if (opts.noGamepad) await page.evaluate(() => {
      Object.defineProperty(navigator, 'getGamepads', { value: () => {
        window.__denials = (window.__denials ?? 0) + 1;
        throw new DOMException('Gamepad disabled', 'SecurityError');
      } });
    });
    const shoot = label => page.screenshot({ path: join(out, seed + '-' + label + '.png') });
    if (Number(opts.tier)) {
      const tier = Number(opts.tier);
      await import('../register-ts.mjs');
      const { newSave } = await import('../../src/save/schema.ts');
      const { exportSaveText } = await import('../../src/save/store.ts');
      const data = newSave(seed, 1, [3, 1, 1, 1], 0);
      const backup = exportSaveText(opts.fixture === 'gift' ? data : { ...data, discovered: 40, unlockedSeen: 3 });
      assert.equal(await page.evaluate(text => window.__pc.game.importSave(text), backup), 'ok');
      await page.reload();
      await state(page, 'observatory');
      for (let i = 1; i <= tier; i++) {
        await page.getByRole('button', { name: '下一个探索舱', exact: true }).click();
        await page.waitForFunction(n => window.__pc.flow.fx.pod.pod.tier === n, i);
      }
    }
    await page.evaluate(() => {
      window.__long = [];
      window.__events = {};
      for (const [object, key] of [[window.__pc.stage, 'precompile'], [window.__pc.game, 'appraise']]) {
        const fn = object[key];
        object[key] = async function (...args) {
          const start = performance.now();
          try { return await fn.apply(this, args); }
          finally { (window.__events[key] ??= []).push([start, performance.now() - start]); }
        };
      }
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        new PerformanceObserver(list => window.__long.push(...list.getEntries().map(x => [x.startTime, x.duration])))
          .observe({ type: 'longtask' });
      }
    });
    const stamp = name => page.evaluate(key => { window.__events[key] = performance.now(); }, name);
    await stamp('open');
    await openButton(page).click();
    await state(page, 'birth');
    await page.waitForFunction(() => window.__pc.flow.hero?.view.root.visible === true);
    await stamp('visible');
    await waitAppraisal(page);
    const { pending } = await snapshot(page);
    if (expected) assert.equal(pending.archetype, expected[i], 'unexpected flight specimen for seed ' + seed);
    if (opts.fixture === 'gift') {
      const inventory = await page.evaluate(t => window.__pc.game.pods()[t], Number(opts.tier));
      assert.equal(inventory.owned, 0);
      assert.equal(inventory.unlocked, false);
    }
    await stamp('appraised');
    await shoot('appraisal');
    await page.locator('.explore-cta').click();
    await state(page, 'explore');
    await page.waitForFunction(() => window.__pc.flow.exploreDiving === false);
    await stamp('chase');
    await shoot('chase');
    if (opts.noGamepad) assert.equal(await page.evaluate(() => window.__denials), 1);
    const costs = await page.evaluate(() => {
      const { stage, flow } = window.__pc;
      const info = stage.renderer.info;
      const previous = info.autoReset;
      info.autoReset = false;
      info.reset();
      const before = flow.explore.dir.clone();
      stage.renderOnce(0);
      const counts = { ...info.render, ...info.memory, programs: info.programs.length,
        drift: before.distanceTo(flow.explore.dir), parts: flow.explore.craft.body.children.length };
      info.autoReset = previous;
      return counts;
    });
    assert.ok(costs.drift < 1e-8, 'Photo frame advanced the simulation');
    if (touch) {
      const pad = page.locator('.explore-pad.boost');
      await pad.tap();
      assert.equal(await pad.evaluate(el => el.classList.contains('is-down')), false);
    }
    if (opts.guide) {
      const nav = page.locator('.explore-guide');
      if (await nav.isVisible()) {
        await page.keyboard.press('g');
        await page.waitForFunction(() => window.__pc.flow.explore.telemetry.guideTarget);
        assert.equal(await nav.getAttribute('aria-pressed'),'true');
        await page.locator('.hint:not(.is-hidden)').waitFor({ state: 'visible' });
        await page.waitForTimeout(680);
        await shoot('guide');
        await nav.click();
        assert.equal(await nav.getAttribute('aria-pressed'),'false');
        assert.ok(await page.locator('.hint.is-hidden').count());
        await nav.click();
        await page.keyboard.down('a');
        await page.waitForFunction(() => window.__pc.flow.explore.telemetry.guideTarget===null);
        await page.keyboard.up('a');
        await page.waitForFunction(() => document.querySelector('.explore-guide')?.getAttribute('aria-pressed') === 'false');
      } else assert.notEqual(await page.evaluate(() => window.__pc.flow.explore.kind),'surface');
    }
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
    await stamp('clean');
    await shoot('clean');
    const download = page.waitForEvent('download');
    await page.keyboard.press('p');
    const photo = await download;
    assert.match(photo.suggestedFilename(), /\.png$/);
    assert.equal(await photo.failure(), null);
    const flight = await page.evaluate(() => window.__pc.flow.debugState().explore);
    assert.equal(flight.viewMode, 'cockpit');
    const longTasks = await page.evaluate(() => window.__long);
    const events = await page.evaluate(() => window.__events);
    report.result.push({ seed, renderer, pending, flight, costs, longTasks, events, frames: summarize(trace) });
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
    await page.waitForFunction(() => !window.__pc.flow.timeline);
    await page.locator('.label').getByRole('button', { name: '放回', exact: true }).click();
    await state(page, 'museum');
    assert.equal((await snapshot(page)).count, 1);
    await collectRejections(page, report.issues);
    await context.close();
  }
});
