import { setTimeout as delay } from 'node:timers/promises';
import { identity, observePage } from './common.mjs';

export async function newGame(browser, url, report, settings = {}) {
  const { viewport = { width: 1440, height: 900 }, seed = 7, quick = false, reducedMotion = 'no-preference', touch = false } = settings;
  const context = await browser.newContext({
    viewport, deviceScaleFactor: touch ? 2 : 1, isMobile: touch, hasTouch: touch, reducedMotion,
  });
  const page = await context.newPage();
  await observePage(page, report.issues, report.notes);
  await page.addInitScript(({ quick, seed, monitorServiceWorker, monitorAudio, monitorLaunch }) => {
    // A new isolated profile generates a repeatable game through the real new-save path.
    const original = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (array) => {
      if (array instanceof Uint32Array && array.length === 1) {
        array[0] = seed;
        return array;
      }
      return original(array);
    };
    if (quick && !localStorage.getItem('pocketcosmos.settings')) {
      localStorage.setItem('pocketcosmos.settings', JSON.stringify({ quickShows: true }));
    }
    if (monitorLaunch) {
      const timings = window.__qaLaunch = { tasks: [], ready: null, clear: null, longFrames: [] };
      if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
        new PerformanceObserver(list => {
          for (const frame of list.getEntries()) {
            const { startTime, duration, blockingDuration, renderStart, styleAndLayoutStart } = frame;
            timings.longFrames.push({ startTime, duration, blockingDuration, renderStart, styleAndLayoutStart,
              scripts: Array.from(frame.scripts ?? [], s => ({
                duration: s.duration, invoker: s.invoker, name: s.sourceFunctionName, position: s.sourceCharPosition,
              })) });
          }
        }).observe({ type: 'long-animation-frame' });
      }
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) timings.tasks.push([entry.startTime, entry.duration]);
        }).observe({ type: 'longtask' });
      }
      const observer = new MutationObserver(() => {
        if (!timings.ready && document.body?.classList.contains('ready')) timings.ready = performance.now();
        if (timings.ready && !document.getElementById('loader')) {
          timings.clear = performance.now();
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    if (monitorAudio && window.AudioContext) {
      window.__qaAudioContextMs = [];
      window.AudioContext = new Proxy(window.AudioContext, {
        construct(target, args, receiver) {
          const start = performance.now();
          try {
            return Reflect.construct(target, args, receiver);
          } finally {
            window.__qaAudioContextMs.push(performance.now() - start);
          }
        },
      });
    }
    if (monitorServiceWorker && 'serviceWorker' in navigator) {
      const worker = navigator.serviceWorker;
      const register = worker.register.bind(worker);
      window.__qaPwa = { loadAt: null, registrations: [] };
      window.addEventListener('load', () => {
        window.__qaPwa.loadAt = performance.now();
      }, { once: true });
      worker.register = (...args) => {
        window.__qaPwa.registrations.push({ url: String(args[0]), at: performance.now(), readyState: document.readyState });
        return register(...args);
      };
    }
    window.__qaFrames = [];
    window.__qaTicking = false;
    let last;
    function tick(t) {
      if (window.__qaTicking && last !== undefined) window.__qaFrames.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }, { quick, seed, monitorServiceWorker: !!settings.monitorServiceWorker, monitorAudio: !!settings.monitorAudio, monitorLaunch: !!settings.monitorLaunch });
  const start = new URL(url);
  if (settings.quality) start.searchParams.set('quality', settings.quality);
  await page.goto(start.href);
  await page.waitForFunction(() => window.__pc && document.body.classList.contains('ready'), null, { timeout: 90_000 });
  await page.locator('#loader').waitFor({ state: 'detached', timeout: 15_000 });
  await state(page, 'observatory');
  if (report.seed === undefined) report.seed = seed;
  return { page, context, renderer: await identity(page) };
}

export async function state(page, expected, timeout = 60_000) {
  await page.waitForFunction((value) => window.__pc?.flow.debugState().state === value, expected, { timeout });
}

export const openButton = (page) => page.locator('.pod-picker .open-btn');
export const collectButton = (page) => page.locator('.label').getByRole('button', { name: '收藏', exact: true });
export const sellButton = (page) => page.locator('.label').getByRole('button', { name: /^出售/ });
export const museumButton = (page) => page.locator('.museum-link');
export const takeOutButton = (page) => page.getByRole('button', { name: '取出鉴赏', exact: true });
export const putBackButton = (page) => page.locator('.label').getByRole('button', { name: '放回', exact: true });

export async function waitAppraisal(page) {
  await state(page, 'appraisal');
  await collectButton(page).waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => !document.querySelector('.label .actions button')?.disabled);
}

export async function snapshot(page) {
  return page.evaluate(() => {
    const { stage, flow, game } = window.__pc;
    const state = flow.debugState();
    const spec = game.pending()?.spec;
    return {
      ...state, progress: flow.progress, balance: game.balance(),
      count: game.collection().length,
      discovered: game.game?.discovered ?? null,
      pending: spec ? { id: spec.id, archetype: spec.archetype, grade: spec.grade, seed: spec.seed } : null,
      canvas: [stage.renderer.domElement.width, stage.renderer.domElement.height],
      geometry: stage.renderer.info.memory.geometries,
      textures: stage.renderer.info.memory.textures,
      programs: stage.renderer.info.programs?.length ?? null,
      heap: performance.memory?.usedJSHeapSize ?? null,
    };
  });
}

export async function captureState(page, out, label) {
  await page.screenshot({ path: `${out}/${label}.png` });
  return { label, ...(await snapshot(page)) };
}

export async function clickAndCapture(page, out, label, locator, active, terminal, captureProgress) {
  // Advance only while collecting named captures. Normal flow tests drive real animation frames.
  await page.evaluate(() => { window.__pc.stage.manualFrames = true; });
  await locator.click();
  const captures = [];
  let next = 0;
  const waitLimit = Date.now() + 90_000;
  try {
    while (Date.now() < waitLimit) {
      const frame = await page.evaluate(() => {
        const { flow, stage } = window.__pc;
        for (let i = 0; i < 6; i++) stage.renderOnce(1 / 60);
        return { ...flow.debugState(), progress: flow.progress };
      });
      if (frame.state === active && frame.seq !== null && frame.progress >= captureProgress[next]) {
        captures.push(await captureState(page, out, `${label}-${Math.round(captureProgress[next] * 100)}`));
        next++;
      }
      if (frame.state === terminal) break;
      await delay(8);
    }
  } finally {
    await page.evaluate(() => { window.__pc.stage.manualFrames = false; });
  }
  await state(page, terminal, 10_000);
  if (captures.length !== captureProgress.length) {
    throw new Error(`${label}: captured ${captures.length}/${captureProgress.length} requested progress points`);
  }
  return captures;
}

export async function timed(page, label, action, terminal, isReady) {
  const wallStart = Date.now();
  await page.evaluate(() => {
    window.__qaFrames = [];
    window.__qaTicking = true;
  });
  await action();
  await state(page, terminal);
  await isReady?.();
  const frames = await page.evaluate(() => {
    window.__qaTicking = false;
    return window.__qaFrames;
  });
  return { label, wallMs: Date.now() - wallStart, ...summarize(frames) };
}

export function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const value = (q) => sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)] ?? null;
  return {
    samples, median: value(0.5), p95: value(0.95), p99: value(0.99), max: value(1),
    above50: samples.filter((value) => value > 50).length,
  };
}
