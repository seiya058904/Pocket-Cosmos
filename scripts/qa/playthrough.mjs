import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, newGame, openButton, putBackButton, sellButton, snapshot, state, summarize, takeOutButton, waitAppraisal } from './flow.mjs';

const opts = options();
if (opts.stress) {
  await import('./stress.mjs');
} else if (opts.pods) {
  await run('pod-switch', opts, async ({ browser, url, report }) => {
    const { page, context, renderer } = await newGame(browser, url, report, { quick: true, quality: opts.quality, monitorAudio: true });
    const track = () => page.evaluate(() => {
      const { flow, stage } = window.__pc;
      const pod = flow.fx.pod;
      return { tier: pod.pod.tier, models: pod.compileObjects.map((o) => o.uuid),
        programs: stage.renderer.info.programs.map((p) => p.id), geometries: stage.renderer.info.memory.geometries };
    });
    const audioState = () => page.evaluate(() => {
      const engine = window.__pc.flow.audio.engine;
      return { constructMs: [...window.__qaAudioContextMs], unlocked: engine.unlocked,
        state: engine.ctx?.state ?? null, time: engine.ctx?.currentTime ?? 0, voices: engine.stats().voices };
    });
    try {
      await page.waitForFunction(() => window.__pc.flow.debugState().seq === null);
      // Measure first audio activation in settings, independently of the four pod tiers.
      const audioBefore = await audioState();
      await page.evaluate(() => { window.__qaFrames = []; window.__qaTicking = true; });
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('dialog', { name: '设置' }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: '设置' }).waitFor({ state: 'hidden' });
      const coldFrames = await page.evaluate(() => { window.__qaTicking = false; return window.__qaFrames; });
      await page.waitForFunction(() => {
        const engine = window.__pc.flow.audio.engine;
        return engine.unlocked && engine.ctx?.state === 'running' && engine.ctx.currentTime > 0 && engine.stats().voices > 0;
      }, null, { timeout: 8_000 });
      const audioAfter = await audioState();
      const arrow = await page.getByRole('button', { name: '下一个探索舱', exact: true }).boundingBox();
      if (!arrow) throw new Error('Pod tier control is not visible');
      const x = arrow.x + arrow.width / 2;
      const y = arrow.y + arrow.height / 2;
      await page.mouse.move(x, y);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const before = await track();
      await page.evaluate(() => { window.__qaFrames = []; window.__qaTicking = true; });
      const seen = [];
      for (let i = 0; i < 12; i++) {
        const next = (i + 1) % 4;
        await page.mouse.click(x, y);
        await page.waitForFunction((tier) => window.__pc.flow.fx.pod.pod.tier === tier, next);
        seen.push(next);
      }
      const after = await track();
      const intervals = await page.evaluate(() => { window.__qaTicking = false; return window.__qaFrames; });
      report.result = { renderer, before, after, seen, frames: summarize(intervals), coldGesture: {
        audioBefore, audioAfter, audioContextMs: audioAfter.constructMs.slice(audioBefore.constructMs.length), frames: summarize(coldFrames),
      } };
      assert.equal(audioBefore.unlocked, false);
      assert.equal(audioBefore.voices, 0);
      assert.equal(before.models.length, 4);
      assert.deepEqual(after, before);
      assert.equal(report.result.frames.above50, 0);
      await collectRejections(page, report.issues);
    } finally {
      await context.close();
    }
  });
} else {
  await run('playthrough', opts, async ({ browser, url, out, report }) => {
    const seed = integer(opts.seed, 7, 'seed', 0);
    const touch = opts.profile === 'phone';
    const viewport = touch ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const profile = { seed, quick: !!opts.quick, viewport, touch, quality: opts.quality, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' };
    const { page, context, renderer } = await newGame(browser, url, report, profile);
    const click = (locator) => touch ? locator.tap() : locator.click();
    const checkpoints = [];
    report.result = { profile, renderer, checkpoints, assertions: [] };
    const record = async (label) => checkpoints.push({ label, ...(await snapshot(page)) });
    const check = (label, passed) => {
      report.result.assertions.push({ label, passed });
      if (!passed) report.issues.push({ kind: 'interaction', text: label });
    };
    const settingsButton = page.getByRole('button', { name: '设置', exact: true });
    const settings = page.getByRole('dialog', { name: '设置' });
    try {
      await record('observatory');
      await click(settingsButton);
      await settings.waitFor();
      await page.keyboard.press('Tab');
      check('Tab remains in settings', await settings.evaluate((panel) => panel.contains(document.activeElement)));
      await page.keyboard.press('Shift+Tab');
      check('Shift+Tab remains in settings', await settings.evaluate((panel) => panel.contains(document.activeElement)));
      await page.keyboard.press('Escape');
      await settings.waitFor({ state: 'hidden' });
      check('Escape restores settings trigger focus', await settingsButton.evaluate((button) => button === document.activeElement));

      await click(page.getByRole('button', { name: '图鉴', exact: true }));
      const codex = page.getByRole('dialog', { name: '图鉴' });
      await codex.waitFor();
      await click(codex.getByRole('button', { name: '关闭', exact: true }));
      await codex.waitFor({ state: 'hidden' });

      const initial = await snapshot(page);
      if (opts.fault) {
        await page.evaluate(() => {
          const game = window.__pc.game;
          const original = game.appraise.bind(game);
          game.appraise = () => {
            game.appraise = original;
            return Promise.reject(new Error('QA: appraisal failed once'));
          };
        });
      }
      await click(openButton(page));
      if (opts.fault) {
        await page.getByRole('button', { name: '重试', exact: true }).waitFor();
        const interrupted = await snapshot(page);
        check('A failed appraisal leaves the discovery pending', interrupted.discovered === initial.discovered + 1 && !!interrupted.pending);
        await click(openButton(page));
        await waitAppraisal(page);
        const retried = await snapshot(page);
        check('Retry preserves discovery and balance', retried.pending?.id === interrupted.pending?.id && retried.balance === interrupted.balance);
      } else {
        await state(page, 'birth');
        const hiddenControls = await page.locator('.pod-picker').evaluate((picker) => picker.inert || picker.getAttribute('aria-hidden') === 'true' || picker.hidden);
        check('Hidden pod controls are excluded from keyboard navigation during birth', hiddenControls);
        if (opts.quick && !touch) await page.keyboard.press('Space');
      }
      await waitAppraisal(page);
      const appraisal = await snapshot(page);
      check('One opening creates one new discovery', appraisal.discovered === initial.discovered + 1 && !!appraisal.pending);
      await record('appraisal');
      await page.screenshot({ animations: 'disabled', path: join(out, `${opts.profile ?? 'desktop'}-appraisal.png`) });
      if (opts.fault) {
        await page.evaluate(() => {
          const fx = window.__pc.flow.fx;
          const original = fx.createOrb.bind(fx);
          fx.createOrb = (...args) => {
            fx.createOrb = original;
            throw new Error('QA: orb creation failed after collection');
          };
        });
      }
      await click(collectButton(page));
      await state(page, 'museum');
      const museum = await snapshot(page);
      check('Collect saves one item and clears pending discovery', museum.count === initial.count + 1 && !museum.pending);
      if (opts.fault) check('A failed seal returns to the museum after the save', await page.getByText('已收藏，可在馆内查看', { exact: true }).isVisible());
      await record('museum');
      await page.screenshot({ animations: 'disabled', path: join(out, `${opts.profile ?? 'desktop'}-museum.png`) });

      const filters = page.getByRole('group', { name: '筛选' }).getByRole('button');
      for (const index of [1, 2, 0]) await click(filters.nth(index));
      check('Only one museum filter is active', await page.locator('.filters [aria-pressed="true"]').count() === 1);
      await page.getByRole('button', { name: '取出鉴赏', exact: true }).waitFor();
      if (opts.fault) {
        await page.evaluate(() => {
          const stage = window.__pc.stage;
          const original = stage.precompile.bind(stage);
          stage.precompile = (objects, bodies) => {
            if (!bodies?.length) return original(objects, bodies);
            stage.precompile = original;
            return Promise.reject(new Error('QA: inspection prewarm failed once'));
          };
        });
        await click(takeOutButton(page));
        await page.getByText('暂时无法取出，请重试', { exact: true }).waitFor();
        await state(page, 'museum');
        check('A failed inspection preserves the specimen and its balance', (await snapshot(page)).count === museum.count && (await snapshot(page)).balance === museum.balance);
      }
      await click(takeOutButton(page));
      await state(page, 'inspect');
      await record('inspection');
      await click(putBackButton(page));
      await state(page, 'museum');
      check('Inspect and return preserve collection count', (await snapshot(page)).count === museum.count);
      await click(page.locator('.museum-bar .back-link'));
      await state(page, 'observatory');

      await click(openButton(page));
      await waitAppraisal(page);
      const beforeSale = await snapshot(page);
      await click(sellButton(page));
      await state(page, 'observatory');
      const afterSale = await snapshot(page);
      check('Sell adds stardust and clears pending discovery', afterSale.balance > beforeSale.balance && !afterSale.pending);
      check('Selling a pending discovery preserves collected items', afterSale.count === museum.count);
      await record('sold');

      await click(settingsButton);
      await settings.waitFor();
      const exportEvent = page.waitForEvent('download');
      await click(settings.getByRole('button', { name: '导出', exact: true }));
      const download = await exportEvent;
      const backup = await readFile(await download.path());
      check('Settings exports a save backup', JSON.parse(backup.toString('utf8')).kind === 'backup');
      const upload = settings.locator('input[type=file]');
      const reloaded = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame());
      await upload.setInputFiles({ name: basename(download.suggestedFilename()), mimeType: 'application/json', buffer: backup });
      await click(page.getByRole('button', { name: '确认导入', exact: true }));
      await reloaded;
      await page.waitForLoadState();
      await page.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('loader'), null, { timeout: 90_000 });
      await state(page, 'observatory');
      const imported = await snapshot(page);
      check('Import and reload restore wallet and collection', imported.balance === afterSale.balance && imported.count === afterSale.count);
      await record('reloaded');
      await collectRejections(page, report.issues);
    } finally {
      await context.close();
    }
  });
}
