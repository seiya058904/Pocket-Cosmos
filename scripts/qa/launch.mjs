import { collectRejections, integer, options, run } from './common.mjs';
import { newGame, openButton, snapshot, summarize, waitAppraisal } from './flow.mjs';

// Time from navigation to the real controls and then the first opening. An earlier
// ready signal is of little use if compilation stalls the subsequent ceremony.
await run('launch', options(), async ({ browser, url, report, opts }) => {
  const { page, renderer, context } = await newGame(browser, url, report, {
    seed: integer(opts.seed, 28, 'seed', 0), quick: !!opts.quick, quality: opts.quality ?? 'high',
    viewport: { width: 1366, height: 768 }, monitorLaunch: true, monitorAudio: true,
  });
  try {
    const result = report.result = { renderer };
    await page.waitForFunction(() => performance.now() >= window.__qaLaunch.ready + 1500);
    result.open = await page.evaluate(() => {
      window.__qaFrames = [];
      window.__qaTicking = true;
      const timings = window.__qaLaunch;
      const { stage, flow } = window.__pc;
      timings.audioAtRest = { unlocked: flow.audio.engine.unlocked, standby: !!flow.audio.engine.standby };
      const compile = stage.precompile.bind(stage);
      timings.compiles = [];
      stage.precompile = async (...args) => {
        const start = performance.now();
        try { return await compile(...args); }
        finally { timings.compiles.push([start, performance.now() - start]); }
      };
      const tick = () => {
        if (flow.hero?.view.root.visible) timings.reveal = performance.now();
        else if (window.__qaTicking) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return performance.now();
    });
    await openButton(page).click();
    await waitAppraisal(page);
    const { frames, ...timings } = await page.evaluate(() => {
      window.__qaTicking = false;
      return {
        ...window.__qaLaunch, audioContexts: window.__qaAudioContextMs, appraised: performance.now(),
        frames: window.__qaFrames, firstPaint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        load: performance.getEntriesByType('navigation')[0].loadEventEnd,
        gateSeconds: window.__pc.flow.heldSeconds,
        audioActive: window.__pc.flow.audio.engine.unlocked,
      };
    });
    Object.assign(result, timings, { frames: summarize(frames), pending: (await snapshot(page)).pending });
    console.log('Ready', result.ready, 'reveal', result.reveal, 'appraised', result.appraised,
      'max frame', result.frames.max, 'frames >50ms', result.frames.above50);
    await collectRejections(page, report.issues);
  } finally {
    await context.close();
  }
});
