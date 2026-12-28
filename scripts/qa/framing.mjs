import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectRejections, options, run } from './common.mjs';
import { collectButton, newGame, openButton, state, waitAppraisal } from './flow.mjs';

// Rotate the *same* browser between shots. A fresh load at each size misses
// stale camera distances and cached element metrics from the previous layout.
await run('framing', options(), async ({ browser, url, report, out, opts }) => {
  const rows = [];
  report.result = { rows };
  for (const touch of (opts.profiles ?? 'desktop,touch').split(',').map(s => {
    assert.ok(['desktop', 'touch'].includes(s));
    return s === 'touch';
  })) {
    const sizes = touch
      ? [[844, 390, 2], [568, 320, 2], [320, 568, 2], [390, 844, 2]]
      : [[800, 600], [1366, 768], [1920, 1080], [2560, 1440], [3840, 2160], [2194, 1234, 1.75], [1366, 768]];
    const { page, context } = await newGame(browser, url, report, {
      seed: 28, quick: true, touch, quality: 'high', viewport: { width: sizes.at(-1)[0], height: sizes.at(-1)[1] },
    });
    const cdp = await context.newCDPSession(page);
    for (const mode of ['observatory', 'appraisal', 'explore', 'museum']) {
      await state(page, mode);
      await page.waitForFunction(() => !window.__pc.flow.timeline);
      for (const [width, height, deviceScaleFactor = 1] of sizes) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: touch });
        await page.waitForFunction(w => innerWidth === w, width);
        await page.waitForTimeout(820);
        if (mode === 'observatory') {
          for (const index of [3, 0]) {
            await page.locator('.tier-option').nth(index).click();
            const inView = await openButton(page).evaluate((b, tier) => {
              const r = b.getBoundingClientRect();
              return r.left >= 0 && r.right <= innerWidth && b.disabled === (tier === 3) && b.textContent.includes('未解锁') === (tier === 3);
            }, index);
            assert.ok(inView, 'Tier ' + index + ' at ' + width);
          }
        }
        if (mode === 'observatory') await page.waitForTimeout(520);
        const row = await page.evaluate(() => {
          const { stage, flow } = window.__pc;
          const { domElement: canvas } = stage.renderer;
          const rect = el => el.getBoundingClientRect();
          const issues = [];
          const buttons = [...document.querySelectorAll('button')].filter(el =>
            el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('[inert]'));
          for (const b of buttons) {
            const r = rect(b);
            const name = b.getAttribute('aria-label') || b.textContent;
            if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1
              || b.scrollWidth > b.clientWidth + 2) issues.push(['bounds', name]);
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (!b.disabled && !b.contains(hit)) issues.push(['hit', name, hit?.className]);
          }
          const subject = flow.hero?.view.root;
          const details = document.querySelector('.details');
          const region = rect(details);
          const point = subject?.position.clone().setScalar(0).project(stage.camera);
          if (flow.state === 'appraisal') {
            const cx = (point.x + 1) * innerWidth / 2;
            const cy = (1 - point.y) * innerHeight / 2;
            const grid = rect(details.parentElement);
            const available = grid.left ? [region.left, innerHeight] : [innerWidth, grid.top];
            if (Math.abs(cx - available[0] / 2) > 3 || Math.abs(cy - available[1] / 2) > 3)
              issues.push(['missed centre', cx, cy, ...available]);
            const tools = rect(document.querySelector('.explore-row'));
            if (Math.abs(cx - (tools.left + tools.right) / 2) > 3) issues.push(['tool alignment', cx, tools.left, tools.right]);
            if (details.scrollWidth > details.clientWidth + 1) issues.push(['details', details.scrollWidth, details.clientWidth]);
          }
          if (document.documentElement.scrollWidth > innerWidth) issues.push(['overflow']);
          return {
            mode: flow.state, css: [innerWidth, innerHeight], dpr: devicePixelRatio, scale: visualViewport.scale,
            buffer: [canvas.width, canvas.height], offset: stage.camera.projectionMatrix.elements.slice(8, 10),
            zoom: stage.camera.position.length(), buttons: buttons.length, issues,
          };
        });
        rows.push(row);
        if (row.issues.length) report.issues.push({ kind: 'framing', text: JSON.stringify(row) });
        // Playwright's screenshot helper can restore the context's original
        // mobile viewport. Capture from the very same CDP emulation instead.
        const frame = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
        await writeFile(join(out, mode + '-' + width + '.jpg'), Buffer.from(frame.data, 'base64'));
      }
      if (mode === 'observatory') {
        await openButton(page).click();
        await waitAppraisal(page);
      } else if (mode === 'appraisal') {
        await page.locator('.explore-cta').click();
      } else if (mode === 'explore') {
        if (touch) {
          const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
          const rect = await page.locator('.explore-pad.boost').boundingBox();
          const boost = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id: 1 };
          await send('touchStart', [{ x: 100, y: 510, id: 0 }]);
          await send('touchStart', [{ x: 100, y: 510, id: 0 }, boost]);
          await send('touchMove', [{ x: 145, y: 462, id: 0 }, boost]);
          await page.waitForTimeout(180);
          const input = await page.evaluate(() => window.__pc.flow.exploreInput.poll(0));
          report.result.multitouch = input;
          await page.screenshot({ path: join(out, 'thumbs.jpg') });
          await send('touchEnd', []);
          assert.ok(input.turn > 0 && input.climb > 0 && input.boost);
          await page.locator('.explore-hud .back-link').tap();
        } else await page.keyboard.press('Escape');
        await waitAppraisal(page);
        await collectButton(page).click();
      }
    }
    await collectRejections(page, report.issues);
    await context.close();
  }
});
