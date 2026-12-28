import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, newGame, openButton, snapshot, state, takeOutButton, waitAppraisal } from './flow.mjs';

await run('exhibit', options(), async ({ browser, url, report, opts, out }) => {
  const reducedMotion = opts.reduced ? 'reduce' : 'no-preference';
  const { context, page, renderer } = await newGame(browser, url, report, {
    seed: integer(opts.seed, 4, 'seed', 0), quality: opts.quality ?? 'high', quick: true, reducedMotion,
  });
  const tour = page.locator('button.tour');
  const key = k => page.keyboard.press(k);
  const eye = () => page.evaluate(() => window.__pc.stage.camera.position.toArray());
  const playing = async (value) => {
    await page.waitForFunction(expected => !!window.__pc.flow.tour === expected, value, { timeout: 4000 });
    assert.equal(await tour.getAttribute('aria-pressed'), String(value));
  };
  const idle = async mode => {
    await state(page, mode);
    await page.waitForFunction(() => !window.__pc.flow.timeline);
  };
  try {
    const r = report.result = { renderer, reducedMotion };
    await openButton(page).click();
    await waitAppraisal(page);
    r.first = await snapshot(page);
    if (opts.reduced) {
      assert.equal(await tour.getAttribute('aria-label'), '切换视角');
      r.angles = [];
      for (let i = 0; i < 4; i++) {
        if (i % 2) await key('c');
        else await tour.click();
        const position = await eye();
        await page.waitForTimeout(240);
        assert.ok(Math.hypot(...(await eye()).map((v, j) => v-position[j])) < 1e-5);
        r.angles.push(position);
      }
      assert.equal(new Set(r.angles.map(e => e.join(','))).size, 4);
      assert.equal(await tour.getAttribute('aria-pressed'), null);
    } else {
      await key('Control+c');
      await playing(false);
      await tour.click();
      await playing(true);
      const before = await eye();
      await page.waitForTimeout(450);
      assert.notDeepEqual(await eye(), before);
      await page.mouse.move(645, 355);
      await page.mouse.wheel(0, -103);
      await playing(false);
      await key('c');
      await playing(true);
      await page.mouse.down();
      await page.mouse.move(762, 380, { steps: 8 });
      await page.mouse.up();
      await playing(false);
      // If the window or canvas loses capture mid-drag, a subsequent
      // pointer must not be interpreted as half of a pinch.
      for (const event of ['blur', 'lostpointercapture']) {
        await page.mouse.down();
        await page.mouse.move(740, 370, { steps: 3 });
        const ended = await page.evaluate(kind => {
          const c = window.__pc.stage.controls;
          if (!c.interacting) return false;
          if (kind === 'blur') window.dispatchEvent(new Event('blur'));
          else {
            const id = c.pointers.keys().next().value;
            window.__pc.stage.renderer.domElement.dispatchEvent(new PointerEvent(kind, { pointerId: id }));
          }
          return !c.interacting;
        }, event);
        await page.mouse.up();
        assert.ok(ended, event);
      }
      await key('c');
      await playing(true);
    }
    await key('h');
    await page.waitForFunction(() => window.__pc.ui.isPureView);
    const download = page.waitForEvent('download', { timeout: 10_000 });
    await key('p');
    const d = await download;
    assert.match(d.suggestedFilename(), /^pocket-cosmos-.+\.png$/);
    const path = join(out, 'portrait.png');
    await d.saveAs(path);
    const bytes = await readFile(path);
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    r.photo = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    assert.deepEqual(r.photo, r.first.canvas);
    await page.setViewportSize({ width: 820, height: 1024 });
    await page.waitForFunction(() => window.__pc.stage.viewport.height === 1024);
    const fit = await page.evaluate(() => {
      const { stage, flow } = window.__pc;
      return { margins: stage.targetInsets, distance: flow.appraisalFit };
    });
    assert.deepEqual(fit.margins, { right: 0, bottom: 0 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(old => old > window.__pc.flow.appraisalFit, fit.distance);
    await key('Escape');
    await page.waitForFunction(() => !window.__pc.ui.isPureView);
    if (!opts.reduced) {
      await playing(true);
      await key('Escape');
      await playing(false);
      await tour.click();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => !window.__pc.flow.tour);
      assert.equal(await tour.getAttribute('aria-label'), '切换视角');
      assert.equal(await tour.getAttribute('aria-pressed'), null);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(() => document.querySelector('button.tour').getAttribute('aria-pressed') === 'false');
      await tour.click();
      await playing(true);
    }
    await collectButton(page).click();
    await idle('museum');
    r.saved = await snapshot(page);
    assert.equal(r.saved.count, r.first.count + 1);
    assert.equal(r.saved.pending, null);
    await takeOutButton(page).click();
    await idle('inspect');
    if (!opts.reduced) {
      await playing(false);
      await key('c');
      await playing(true);
      await key('Escape');
      await playing(false);
    }
    await key('Escape');
    await idle('museum');
    r.returned = await snapshot(page);
    assert.equal(r.returned.count, r.saved.count);
    assert.equal(r.returned.balance, r.saved.balance);
    await collectRejections(page, report.issues);
    console.log(report.engine, reducedMotion, r.first.pending.archetype, r.photo);
  } finally {
    await context.close();
  }
});
