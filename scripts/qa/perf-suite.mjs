/**
 * Comprehensive production performance suite for Pocket Cosmos.
 * Measures repeatable real-game scenarios (desktop high + mobile medium emulation):
 *  - observatory idle (desktop + mobile)
 *  - cold & warm birth + reveal + appraisal
 *  - appraisal orbit drag + closeup zoom
 *  - rapid pod switching (input latency + frame stability)
 *  - quality tier switching (high -> medium -> low -> high)
 *  - large museum (24 mixed-family specimens): entry, rapid browse, filter churn, take-out / put-back
 *  - GPU/renderer stats (draw calls, triangles, geometries, textures, programs, JS heap) & long tasks.
 */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, museumButton, newGame, openButton, putBackButton, sellButton, state, summarize, takeOutButton, waitAppraisal } from './flow.mjs';

const opts = options();

async function installProbes(page) {
  await page.evaluate(() => {
    window.__perfLongTasks = [];
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) window.__perfLongTasks.push({ start: e.startTime, dur: e.duration });
        });
        obs.observe({ entryTypes: ['longtask'] });
        window.__perfObs = obs;
      } catch { /* unsupported */ }
    }
    const { renderer } = window.__pc.stage;
    // Capture per-frame draw calls and triangles before Three resets info on the next render.
    window.__perfRender = { calls: [], tris: [] };
    window.__perfCapturing = false;
    const origRender = renderer.render.bind(renderer);
    let frameCalls = 0;
    let frameTris = 0;
    let lastRaf = -1;
    let rafId = 0;
    const tick = () => {
      if (window.__perfCapturing && lastRaf !== -1) {
        window.__perfRender.calls.push(frameCalls);
        window.__perfRender.tris.push(frameTris);
      }
      frameCalls = 0;
      frameTris = 0;
      lastRaf = rafId++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    renderer.render = (...args) => {
      const res = origRender(...args);
      frameCalls += renderer.info.render.calls;
      frameTris += renderer.info.render.triangles;
      return res;
    };
  });
}

async function measureWindow(page, label, fn) {
  await page.evaluate(() => {
    window.__qaFrames = [];
    window.__qaTicking = true;
    window.__perfRender.calls = [];
    window.__perfRender.tris = [];
    window.__perfLongTasks = [];
    window.__perfCapturing = true;
  });
  const t0 = Date.now();
  await fn();
  const wallMs = Date.now() - t0;
  const data = await page.evaluate(() => {
    window.__qaTicking = false;
    window.__perfCapturing = false;
    const { stage, game } = window.__pc;
    return {
      frames: window.__qaFrames.slice(),
      calls: window.__perfRender.calls.slice(),
      tris: window.__perfRender.tris.slice(),
      longTasks: window.__perfLongTasks.slice(),
      mem: {
        geometries: stage.renderer.info.memory.geometries,
        textures: stage.renderer.info.memory.textures,
        programs: stage.renderer.info.programs?.length ?? null,
        heapMB: performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null,
        collection: game.collection().length,
      },
    };
  });
  const stats = summarize(data.frames);
  const callStats = summarize(data.calls);
  const triStats = summarize(data.tris);
  return {
    label,
    wallMs,
    frameCount: data.frames.length,
    p50: stats.median,
    p95: stats.p95,
    p99: stats.p99,
    max: stats.max,
    over6_25: data.frames.filter((x) => x > 6.5).length,
    over8_33: data.frames.filter((x) => x > 8.5).length,
    over16_67: data.frames.filter((x) => x > 16.7).length,
    over50: stats.above50,
    longTaskCount: data.longTasks.length,
    longTaskMaxMs: data.longTasks.reduce((m, t) => Math.max(m, t.dur), 0),
    callsP50: callStats.median,
    callsMax: callStats.max,
    trisP50: triStats.median,
    trisMax: triStats.max,
    mem: data.mem,
  };
}

async function buildMixedMuseum(page) {
  // These 24 types exist in both V4 and V5. Alternate families so fast
  // navigation tests the expensive path (switching sets of materials).
  await import('../register-ts.mjs');
  const { museumFixture } = await import('./museum-fixture.mjs');
  const types = [
    'verdant','jovian','yellowdwarf','dyson','shattered','ocean',
    'icegiant','bluegiant','ringworld','protodisc','barren','hotjupiter',
    'whitedwarf','alderson','blackhole','xeno','exoticgiant','pulsar',
    'glacier','roguegiant','nebula','crystal','binary','lava',
  ];
  const backup = await museumFixture(types);
  assert.equal(await page.evaluate(text => window.__pc.game.importSave(text), backup), 'ok');
  await page.reload();
  await state(page, 'observatory');
  await page.locator('#loader').waitFor({ state: 'detached' });
  const items = await page.evaluate(() => window.__pc.game.game.museum.map(({ spec }) => [spec.archetype, spec.family]));
  assert.deepEqual(items.map(([id]) => id), types);
  await installProbes(page);
  return { count: items.length, families: [...new Set(items.map(([, family]) => family))] };
}

await run('perf-suite', opts, async ({ browser, url, report }) => {
  const seed = integer(opts.seed, 7, 'seed', 0);
  const rows = [];

  const profiles = (opts.profiles ?? 'desktop,touch').split(',');
  if (profiles.some(name => !['desktop','touch'].includes(name))) throw new Error('Unknown QA profile');
  report.result = { rows };

  // --- 1. Desktop 1440x900 high quality ---
  if (profiles.includes('desktop')) {
    const { page, context, renderer } = await newGame(browser, url, report, {
      viewport: { width: 1440, height: 900 }, seed, quick: false, quality: 'high',
    });
    await installProbes(page);
    report.result.desktopRenderer = renderer;
    try {
      // 1a. Observatory idle (2s)
      await delay(600);
      rows.push(await measureWindow(page, 'desktop-observatory-idle', async () => { await delay(2000); }));

      // 1b. Rapid pod switching (12 switches) + input-to-paint latency
      const podLatency = [];
      rows.push(await measureWindow(page, 'desktop-rapid-pod-switch', async () => {
        for (let i = 0; i < 12; i++) {
          const lat = await page.evaluate(() => new Promise((res) => {
            const btn = document.querySelector('button[aria-label="下一个探索舱"]');
            const t0 = performance.now();
            btn.click();
            requestAnimationFrame(() => res(performance.now() - t0));
          }));
          podLatency.push(lat);
          await delay(90);
        }
      }));
      rows.at(-1).inputLatencyP50 = summarize(podLatency).median;
      rows.at(-1).inputLatencyMax = summarize(podLatency).max;
      // Return to tier 0
      while (await page.evaluate(() => window.__pc.ui.tier) !== 0) {
        await page.getByRole('button', { name: '上一个探索舱', exact: true }).click();
        await delay(50);
      }

      // 1c. Cold first birth + appraisal
      rows.push(await measureWindow(page, 'desktop-cold-birth-appraisal', async () => {
        await openButton(page).click();
        await waitAppraisal(page);
      }));

      // 1d. Appraisal orbit drag + zoom closeup
      rows.push(await measureWindow(page, 'desktop-appraisal-orbit-zoom', async () => {
        await page.mouse.move(500, 450);
        await page.mouse.down();
        for (let i = 0; i < 16; i++) {
          await page.mouse.move(500 + i * 18, 450 - i * 4, { steps: 2 });
          await delay(25);
        }
        await page.mouse.up();
        for (let i = 0; i < 8; i++) {
          await page.mouse.wheel(0, -180);
          await delay(45);
        }
        await delay(600);
      }));

      // 1e. Quality switching on hero (high -> medium -> low -> high, waiting for each tier to fully apply)
      const qualityMs = report.result.qualityMs = {};
      rows.push(await measureWindow(page, 'desktop-quality-switch-hero', async () => {
        for (const q of ['medium', 'low', 'high']) {
          const start = Date.now();
          await page.evaluate((lvl) => window.__pc.stage.setQuality(lvl), q);
          // Record compilation latency even on drivers where the first switch exceeds 3 s.
          await page.waitForFunction((lvl) => window.__pc.stage.quality.level === lvl, q, { timeout: 25_000 });
          qualityMs[q] = Date.now() - start;
          await delay(250);
        }
      }));

      // 1f. Cold seal to museum + back
      rows.push(await measureWindow(page, 'desktop-seal-to-museum', async () => {
        await collectButton(page).click();
        await state(page, 'museum');
        await delay(400);
      }));
      rows.push(await measureWindow(page, 'desktop-museum-back', async () => {
        await page.locator('.museum-bar .back-link').click();
        await state(page, 'observatory');
      }));

      // 1g. Warm birth + sale
      rows.push(await measureWindow(page, 'desktop-warm-birth-appraisal', async () => {
        await openButton(page).click();
        await state(page, 'birth');
        await page.keyboard.press('Space');
        await waitAppraisal(page);
      }));
      rows.push(await measureWindow(page, 'desktop-warm-sale', async () => {
        await sellButton(page).click();
        await state(page, 'observatory');
      }));

      // 1h. Populate 24-specimen mixed-family museum and test museum entry, rapid browse, filter churn, take-out/put-back
      report.result.largeMuseum = await buildMixedMuseum(page);
      // Enter museum
      rows.push(await measureWindow(page, 'desktop-museum24-enter', async () => {
        await museumButton(page).click();
        await state(page, 'museum');
        await delay(1200);
      }));
      // Rapid browse across 10 slots
      rows.push(await measureWindow(page, 'desktop-museum24-rapid-browse', async () => {
        const prevBtn = page.getByRole('button', { name: '上一件', exact: true });
        for (let i = 0; i < 10; i++) {
          await prevBtn.click();
          await delay(220);
        }
        await delay(800);
      }));
      // Rapid filter switching across all 5 tabs
      rows.push(await measureWindow(page, 'desktop-museum24-filter-churn', async () => {
        const filters = page.getByRole('group', { name: '筛选' }).getByRole('button');
        for (const idx of [1, 2, 3, 4, 0, 4, 1, 0]) {
          await filters.nth(idx).click();
          await delay(280);
        }
        await delay(500);
      }));
      // Take-out + inspect + put-back cycle (×2 to measure warm reuse & leak)
      for (let cycle = 1; cycle <= 2; cycle++) {
        rows.push(await measureWindow(page, `desktop-museum24-takeout-putback-${cycle}`, async () => {
          await takeOutButton(page).click();
          await state(page, 'inspect');
          await delay(400);
          await putBackButton(page).click();
          await state(page, 'museum');
          await delay(600);
        }));
      }

      await collectRejections(page, report.issues);
    } finally {
      await context.close();
    }
  }

  // --- 2. Mobile emulation (390x844 DPR 2, medium quality) ---
  if (profiles.includes('touch')) {
    const { page, context, renderer } = await newGame(browser, url, report, {
      viewport: { width: 390, height: 844 }, touch: true, seed, quick: true, quality: 'medium',
    });
    await installProbes(page);
    report.result.mobileRenderer = renderer;
    try {
      await delay(500);
      rows.push(await measureWindow(page, 'mobile-observatory-idle', async () => { await delay(1800); }));
      rows.push(await measureWindow(page, 'mobile-birth-appraisal', async () => {
        await openButton(page).tap();
        await waitAppraisal(page);
      }));
      rows.push(await measureWindow(page, 'mobile-seal-museum', async () => {
        await collectButton(page).tap();
        await state(page, 'museum');
        await delay(600);
      }));
      await collectRejections(page, report.issues);
    } finally {
      await context.close();
    }
  }
});
