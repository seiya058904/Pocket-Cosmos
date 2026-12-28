import assert from 'node:assert/strict';
import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, museumButton, newGame, openButton, putBackButton, sellButton, snapshot, state, takeOutButton, waitAppraisal } from './flow.mjs';

const opts = options();
const title = '设置';

async function settings(page) {
  await page.getByRole('button', { name: title, exact: true }).click();
  return page.getByRole('dialog', { name: title });
}

function upload(dialog, data) {
  return dialog.locator('input[type=file]').setInputFiles({
    name: 'pocket-cosmos-qa.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
}

async function importAndReload(page, dialog, data) {
  await upload(dialog, data);
  await Promise.all([
    page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame(), timeout: 15_000 }),
    page.getByRole('button', { name: '确认导入', exact: true }).click(),
  ]);
  await page.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('loader'), null, { timeout: 90_000 });
}

const saved = (page) => page.evaluate(() => JSON.parse(window.__pc.game.exportSave()).data);

const scenarios = {
  async backup(page, result) {
    await openButton(page).click();
    await waitAppraisal(page);
    await collectButton(page).click();
    await state(page, 'museum');
    await page.locator('.museum-bar .back-link').click();
    await state(page, 'observatory');
    const before = await saved(page);

    await upload(await settings(page), { app: 'qa-unrelated-notebook', version: 2, entries: ['test'] });
    await page.getByText('无法读取这个存档文件', { exact: true }).waitFor({ timeout: 6_000 });
    assert.deepEqual(await saved(page), before, 'The foreign file could not replace the running save');
    const dialog = page.getByRole('dialog', { name: title });
    await upload(dialog, { app: before.app, version: before.version });
    await dialog.getByText('无法读取这个存档文件', { exact: true }).waitFor({ timeout: 6_000 });
    assert.deepEqual(await saved(page), before, 'A truncated save header could not replace the running save');
    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('loader'), null, { timeout: 90_000 });
    assert.deepEqual(await saved(page), before, 'The same save survives reload');
    result.foreignBackupRejected = true;

    await upload(await settings(page), { ...before, balance: before.balance + 123 });
    const preview = page.getByRole('dialog', { name: '导入存档' });
    await preview.waitFor();
    assert.deepEqual(await saved(page), before, 'Preview has no side effects');
    const [download] = await Promise.all([
      page.waitForEvent('download'), preview.getByRole('button', { name: '导出当前存档' }).click(),
    ]);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')).data, before);
    await preview.getByRole('button', { name: '取消' }).click();
    await dialog.waitFor();
    assert.deepEqual(await saved(page), before, 'Cancel preserves the current game');
    result.importPreviewAndCancel = true;

    const broken = structuredClone(before);
    broken.collection[0].appraisal.minerals = {};
    const recoverCollectionRender = broken.collection[0].spec.family !== 'terrestrial';
    if (recoverCollectionRender) broken.collection[0].spec.render = {};
    await importAndReload(page, dialog, broken);
    const repaired = await saved(page);
    assert.equal(repaired.collection.length, before.collection.length);
    assert.equal(repaired.collection[0].appraisal.value, before.collection[0].appraisal.value);
    assert.ok(Array.isArray(repaired.collection[0].appraisal.minerals.resources));
    assert.equal((await snapshot(page)).count, before.collection.length);
    result.malformedAppraisalRecovered = true;
    if (recoverCollectionRender) {
      assert.equal(repaired.collection[0].spec.id, before.collection[0].spec.id);
      assert.ok(Object.keys(repaired.collection[0].spec.render).length > 0);
      result.missingCollectionRenderRecovered = true;
    }

    await openButton(page).click();
    await waitAppraisal(page);
    const zeroSale = await saved(page);
    const recoverRender = zeroSale.pending.spec.family !== 'terrestrial';
    if (recoverRender) zeroSale.pending.spec.render = {};
    zeroSale.pending.appraisal.value = 0;
    zeroSale.pending.appraisal.breakdown.total = 0;
    await importAndReload(page, await settings(page), zeroSale);
    await waitAppraisal(page);
    if (recoverRender) {
      const reloaded = (await saved(page)).pending;
      assert.equal(reloaded.id, zeroSale.pending.id);
      assert.ok(Object.keys(reloaded.spec.render).length > 0);
      result.missingRenderRecovered = true;
    }
    await sellButton(page).click();
    await state(page, 'observatory', 12_000);
    const after = await saved(page);
    assert.equal(after.pending, null);
    assert.equal(after.balance, zeroSale.balance);
    assert.equal(after.history.find((entry) => entry.id === zeroSale.pending.id).fate, 'sold');
    result.zeroValueSaleCompleted = true;
  },

  async context(page, result) {
    await page.waitForFunction(() => window.__pc.flow.debugState().seq === null);
    await page.evaluate(() => window.__pc.stage.setQuality('low'));
    await page.waitForFunction(() => window.__pc.stage.quality.level === 'low');
    await page.evaluate(() => {
      const { stage } = window.__pc;
      const gl = stage.renderer.getContext();
      const loss = gl.getExtension('WEBGL_lose_context');
      if (!loss) throw new Error('WEBGL_lose_context is required for this scenario');
      // Duplicate settings notifications (e.g. moving a volume slider while
      // compiling) must not restart the same switch. Lose the context before
      // the final target can settle, and check it survives restoration.
      const prepare = stage.post.preparePasses;
      const test = window.__qaContext = { loss, environment: stage.scene.environment, elapsed: null, preparations: 0 };
      stage.post.preparePasses = function(...args) {
        test.preparations++;
        return prepare.apply(this, args);
      };
      stage.setQuality('medium');
      stage.setQuality('medium');
      stage.setQuality('low');
      stage.setQuality('medium');
      stage.post.preparePasses = prepare;
      stage.renderer.domElement.addEventListener('webglcontextlost', () => {
        window.__qaContext.elapsed = stage.elapsed;
      }, { once: true });
      loss.loseContext();
    });
    await page.waitForFunction(() => window.__qaContext.elapsed !== null);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const frozen = await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { stage } = window.__pc;
      const elapsed = stage.elapsed;
      stage.renderOnce(0.25);
      return { before: window.__qaContext.elapsed, afterAnimation: elapsed, afterManual: stage.elapsed };
    });
    result.lostClock = frozen;
    await page.evaluate(() => window.__qaContext.loss.restoreContext());
    await page.waitForFunction(() => !window.__pc.stage.renderer.getContext().isContextLost());
    await page.waitForFunction(() => window.__pc.stage.elapsed > window.__qaContext.elapsed);
    result.environmentRebuilt = await page.evaluate(() => window.__pc.stage.scene.environment !== window.__qaContext.environment);
    assert.equal(frozen.afterAnimation, frozen.before, 'Visibility cannot resume the clock while context is lost');
    assert.equal(frozen.afterManual, frozen.before, 'Manual drawing cannot step the clock while context is lost');
    assert.equal(result.environmentRebuilt, true, 'Reflection lighting is baked again after restore');
    result.preparations = await page.evaluate(() => window.__qaContext.preparations);
    assert.equal(result.preparations, 2, 'Only distinct new quality levels need compilation');
    await page.waitForFunction(() => window.__pc.stage.quality.level === 'medium', null, { timeout: 10_000 });
    result.qualityRestored = true;
    // Reallocate the depth, multisample and bloom targets. Stale listeners only fire on resize.
    await page.evaluate(() => window.__pc.stage.setQuality('high'));
    await page.waitForFunction(() => window.__pc.stage.quality.level === 'high');
    result.restoredGlError = await page.evaluate(() => window.__pc.stage.renderer.getContext().getError());
    assert.equal(result.restoredGlError, 0, 'Restored buffers can change quality without invalid GL handles');
  },

  async experience(page, result) {
    await openButton(page).click();
    await state(page, 'birth');
    const accelerate = page.getByRole('button', { name: '加速演出', exact: true });
    await accelerate.focus();
    await page.keyboard.press('Enter');
    result.accelerated = await page.evaluate(() => {
      const { flow } = window.__pc;
      return { visual: flow.timeline.speed, audio: flow.audio.engine.sec(8, 8, 0, 99) };
    });
    assert.deepEqual(result.accelerated, { visual: 3.2, audio: 2.5 });
    await waitAppraisal(page);
    const shownValue = await page.locator('.label .value-row .amount .num').textContent();
    assert.equal(await sellButton(page).locator('.price').textContent(), `✦ ${shownValue}`);
    const family = (await saved(page)).pending.spec.family;
    await collectButton(page).click();
    await state(page, 'museum');
    const filters = page.getByRole('group', { name: '筛选' });
    await filters.getByRole('button', { name: family === 'terrestrial' ? '巨星' : '行星', exact: true }).click();
    await page.getByRole('button', { name: '查看全部', exact: true }).click();
    assert.equal(await filters.getByRole('button', { name: '全部', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal((await snapshot(page)).count, 1);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => {
      const plaque = document.querySelector('.plaque:not(.out) .plaque-card');
      const actions = document.querySelector('.museum-actions');
      return plaque && actions && plaque.getBoundingClientRect().bottom + 4 <= actions.getBoundingClientRect().top;
    }, null, { timeout: 6_000 });
    const center = await page.evaluate(() => {
      const { stage, flow } = window.__pc;
      const p = flow.museum.slotWorldPosition(flow.museum.focusIndex).project(stage.camera);
      return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
    });
    await page.mouse.click(28, 145);
    assert.equal((await snapshot(page)).state, 'museum', 'A tap in the background keeps the collection open');
    await page.mouse.click(center.x, center.y);
    await state(page, 'inspect');
    result.landscapeMuseum = { plaqueClearsActions: true, orbOpensInspection: true };
    await page.waitForFunction(() => window.__pc.flow.debugState().seq === null);
    const inspectorSettings = await settings(page);
    await inspectorSettings.getByRole('button', { name: '流畅', exact: true }).click();
    await page.waitForFunction(() => window.__pc.stage.quality.level === 'low');
    await inspectorSettings.getByRole('button', { name: '完成', exact: true }).click();
    assert.equal((await snapshot(page)).state, 'inspect');
    result.qualityAppliedInInspection = true;

    await page.evaluate(() => {
      const engine = window.__pc.flow.audio.engine;
      const museumExit = engine.museumExit.bind(engine);
      window.__qaMuseumExits = 0;
      engine.museumExit = () => {
        window.__qaMuseumExits++;
        museumExit();
      };
    });
    const audioMood = () => page.evaluate(() => window.__pc.flow.audio.engine.mood);
    assert.equal(await audioMood(), 'appraisal');
    await putBackButton(page).click();
    await state(page, 'museum');
    assert.equal(await audioMood(), 'museum');
    await page.locator('.museum-bar .back-link').click();
    await state(page, 'observatory');
    assert.equal(await audioMood(), 'observatory');
    assert.equal(await page.evaluate(() => window.__qaMuseumExits), 1);
    result.museumAudioRestoredOnPutBack = true;

    await museumButton(page).click();
    await state(page, 'museum');
    await takeOutButton(page).click();
    await state(page, 'inspect');
    await page.waitForFunction(() => window.__pc.flow.debugState().seq === null);
    await page.evaluate(() => { window.__pc.stage.manualFrames = true; });
    try {
      await sellButton(page).click();
      const sale = page.getByRole('dialog', { name: '出售藏品' });
      await sale.waitFor();
      assert.equal((await snapshot(page)).state, 'inspect', 'Opening the confirmation must preserve the exhibit');
      await page.keyboard.press('Escape');
      await sale.waitFor({ state: 'hidden' });
      assert.equal((await snapshot(page)).count, 1);
      await sellButton(page).click();
      await sale.getByRole('button', { name: '确认出售' }).click();
      result.reducedSale = await page.evaluate(() => {
        const { stage, flow } = window.__pc;
        let maxFlash = 0;
        let frames = 0;
        for (; frames < 240 && flow.debugState().state === 'selling'; frames++) {
          stage.renderOnce(1 / 60);
          maxFlash = Math.max(maxFlash, stage.post.transition.flash);
        }
        return { frames, maxFlash };
      });
      assert.ok(result.reducedSale.frames > 0, 'The reduced-motion sale rendered frames');
      assert.equal(result.reducedSale.maxFlash, 0);
    } finally {
      await page.evaluate(() => { window.__pc.stage.manualFrames = false; });
    }
    await state(page, 'observatory');
    assert.equal((await snapshot(page)).count, 0);
  },
};

await run('flagship-regressions', opts, async ({ browser, url, report }) => {
  const seed = integer(opts.seed, 7, 'seed', 0);
  report.result = {};
  for (const name of (opts.scenarios ?? 'backup,context,experience').split(',')) {
    if (!Object.hasOwn(scenarios, name)) throw new Error(`Unknown scenario: ${name}`);
    const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: true });
    const result = report.result[name] = { renderer };
    // Three logs the deliberate loss as a diagnostic. Keep every other unexpected message.
    const issueStart = report.issues.length;
    try {
      await scenarios[name](page, result);
      await collectRejections(page, report.issues);
      result.passed = true;
    } catch (error) {
      report.issues.push({ kind: name, text: error.stack ?? String(error) });
    } finally {
      await context.close();
      if (name === 'context') {
        const added = report.issues.splice(issueStart);
        for (const issue of added) {
          const expected = issue.kind.startsWith('console-') && /^(THREE\.WebGLRenderer: Context (?:Lost|Restored)\.|WebGL: CONTEXT_LOST_WEBGL: loseContext: context lost)$/.test(issue.text);
          (expected ? report.notes : report.issues).push(issue);
        }
      }
    }
  }
});
