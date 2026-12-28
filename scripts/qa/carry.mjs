import assert from 'node:assert/strict';
import { options, run } from './common.mjs';
import { collectButton, newGame, openButton, putBackButton, state, summarize, takeOutButton, waitAppraisal } from './flow.mjs';

// Challenge both hand-offs from the opposite side of the turntable, including
// a tilted close-up. Use the actual controls and count every rendered frame.
await run('carry', options(), async ({ browser, url, report, opts }) => {
  const { context, page } = await newGame(browser, url, report, {
    quality: 'high', seed: 7, quick: true, reducedMotion: opts.reduced ? 'reduce' : 'no-preference',
  });
  try {
    await openButton(page).click();
    await waitAppraisal(page);
    const results = report.result = {};
    for (const [step, button] of [['seal', collectButton], ['retrieve', takeOutButton], ['return', putBackButton]]) {
      if (step === 'return') {
        await page.mouse.move(420, 410);
        await page.mouse.wheel(0, -8000);
        const overshoot = await page.evaluate(async () => {
          const { camera, controls } = window.__pc.stage;
          let nearest = Infinity;
          const start = performance.now();
          do {
            await new Promise(resolve => requestAnimationFrame(resolve));
            nearest = Math.min(nearest, camera.position.distanceTo(controls.target));
          } while (performance.now() - start < 650);
          return controls.minDistance - nearest;
        });
        report.zoomOvershoot = overshoot;
      }
      if (step !== 'retrieve') {
        await page.evaluate(close => {
          const { camera, controls } = window.__pc.stage;
          controls.stop();
          camera.position.set(0, -0.85, -7.2).setLength(close ? controls.minDistance : camera.position.length());
          camera.up.set(0, 1, 0);
        }, step === 'return');
        await page.waitForTimeout(650);
      }
      await page.evaluate(() => {
        const { stage, flow } = window.__pc;
        const prior = stage.onBeforeRender;
        const q = stage.camera.quaternion.clone();
        const stats = { frames: 0, minRadii: Infinity, maxDegrees: 0, moonReach: 0 };
        stage.onBeforeRender = (...args) => {
          prior?.(...args);
          const fx = flow.travelOrb;
          if (fx) {
            const angle = q.angleTo(stage.camera.quaternion) * 180 / Math.PI;
            if (!stats.frames) stats.firstDegrees = angle;
            stats.frames++;
            stats.maxDegrees = Math.max(stats.maxDegrees, angle);
            if (fx.orb.uniforms.uForm.value >= 0.5) {
              const d = stage.camera.position.distanceTo(fx.object.position);
              stats.minRadii = Math.min(stats.minRadii, d / fx.orb.radius);
              if (fx.orb.uniforms.uOpen.value <= 0.5) {
                const giant = flow.hero.view;
                for (const [i, r] of giant.moonR.entries()) {
                  const outer = (r + giant.moonS[i]) * giant.uScale.value;
                  stats.moonReach = Math.max(stats.moonReach, outer / fx.orb.radius);
                }
              }
            }
          }
          q.copy(stage.camera.quaternion);
        };
        window.__qaFrames = [];
        window.__qaTicking = true;
        window.finishCarry = () => {
          stage.onBeforeRender = prior;
          window.__qaTicking = false;
          return { stats, gaps: window.__qaFrames };
        };
      });
      await button(page).click();
      await state(page, step === 'retrieve' ? 'inspect' : 'museum');
      await page.waitForFunction(() => !window.__pc.flow.timeline);
      const { stats, gaps } = await page.evaluate(() => window.finishCarry());
      results[step] = { ...stats, timings: summarize(gaps) };
    }
    for (const [step, s] of Object.entries(results)) {
      assert(s.frames > 0 && s.minRadii > 1, step + ' camera entered the glass');
      assert(s.firstDegrees < 5, step + ' snapped away from the previous framing');
      assert(s.moonReach > 0 && s.moonReach <= 1, step + ' moon crossed the forming glass');
    }
    assert(report.zoomOvershoot >= -0.01 && report.zoomOvershoot < 0.02, 'near zoom clearance');
  } finally {
    await context.close();
  }
});
