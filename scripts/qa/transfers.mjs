import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectRejections, options, run } from './common.mjs';
import { museumButton, newGame, putBackButton, snapshot, state } from './flow.mjs';
import { newSave } from '../../src/save/schema.ts';
import { exportSaveText } from '../../src/save/store.ts';
import { loadCatalog } from '../../src/cosmos/catalog.ts';
import { measureAndAppraise } from '../../src/cosmos/game.ts';
import { buildSpec } from '../../src/cosmos/buildSpec.ts';

// An actual imported collection, not lab views. Sample the rendered canvas
// synchronously after each step so a preserved drawing buffer isn't required.
await run('transfers', options(), async ({ browser, url, report, out, opts }) => {
  const catalog = await loadCatalog();
  const data = newSave(31, 1, [3, 1, 1, 1], 0);
  const ids = opts.arches?.split(',') ?? catalog.archetypes.map(a => a.id);
  data.discovered = Math.max(40, ids.length);
  data.unlockedSeen = 3;
  for (const [index, id] of ids.entries()) {
    const def = catalog.archetype(id);
    const spec = buildSpec(def, Number(opts.seed ?? 37), index % 5, {
      name: index === 0 ? '北辰星海的漫长冬夜' : def.name, code: 'PC-' + String(index + 1).padStart(4, '0'),
    });
    data.collection.push({
      id: spec.id, index, tier: 3, spec, appraisal: await measureAndAppraise(catalog, spec, 3),
      discoveredAt: 1, acquiredAt: index + 1,
    });
  }
  data.stats.kept = ids.length;
  const { page, context, renderer } = await newGame(browser, url, report, {
    viewport: { width: 1280, height: 720 }, quality: 'high', quick: true,
  });
  assert.equal(await page.evaluate(s => window.__pc.game.importSave(s), exportSaveText(data)), 'ok');
  await page.reload();
  await state(page, 'observatory');
  await museumButton(page).click();
  await state(page, 'museum');
  const rows = [];
  report.result = { renderer, rows };
  const start = await snapshot(page);
  assert.equal(start.count, ids.length);
  if (ids.length > 1) {
    // A half-step must select a neighbour in both directions at DPR 1.
    await page.mouse.move(640, 350);
    for (const delta of [-85, 85]) {
      await page.mouse.wheel(0, delta);
      await page.waitForFunction(index => window.__pc.flow.museum.focusIndex === index,
        ids.length - (delta < 0 ? 2 : 1), { timeout: 3000 });
      await page.waitForFunction(() => !window.__pc.flow.museum.wheelTimer);
    }
  }
  for (const [index, id] of ids.entries()) {
    await page.evaluate(i => window.__pc.flow.museum.focus(i, true), index);
    await page.waitForFunction(i => {
      const m = window.__pc.flow.museum;
      return m.focusIndex === i && m.hasBody(m.focusedItem.id);
    }, index);
    if (!index) {
      await page.waitForTimeout(550);
      await page.screenshot({ path: join(out, 'collection.png') });
    }
    await page.locator('.explore-btn:visible').click();
    await page.waitForFunction(() => window.__pc.flow.state === 'travel' && window.__pc.flow.timeline);
    await page.evaluate(() => { window.__pc.stage.manualFrames = true; });
    let result;
    try {
      result = await page.evaluate(async () => {
        const { stage, flow } = window.__pc;
        const camera = stage.camera;
        const thumb = document.createElement('canvas');
        thumb.width = 384;
        thumb.height = 216;
        const ctx = thumb.getContext('2d', { willReadFrequently: true });
        const ground = {};
        const samples = [];
        const frames = [];
        const prev = camera.quaternion.clone();
        const step = async () => {
          stage.renderOnce(1 / 60);
          await Promise.resolve();
        };
        for (let i = 0; i < 300 && flow.state === 'travel'; ++i) await step();
        const flight = flow.explore;
        if (!flight) throw Error('Missing flight after take-out');
        prev.copy(camera.quaternion);
        for (const returning of [false, true]) {
          if (returning) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }));
          for (let i = 0; i < 240; ++i) {
            await step();
            const angle = prev.angleTo(camera.quaternion);
            prev.copy(camera.quaternion);
            const { fade, flash } = stage.post.transition;
            const point = { returning, i, angle, r: camera.position.length(), near: camera.near, fov: camera.fov, fade, flash };
            if (flight.kind === 'habitat') {
              const { cabin, r } = flight.view;
              const ship = flight.craft.root.position;
              const d = Math.hypot(ship.x, ship.z);
              const eye = cabin.worldToLocal(camera.position.clone());
              point.clearance = Math.min(d - .239*r.radius, r.radius - d, r.half - Math.abs(ship.y));
              point.axial = eye.y;
              point.drum = Math.hypot(eye.x, eye.z) / r.radius;
              if (point.drum < 1.2 && eye.y < -.999*r.half && eye.y > -r.half-.16) {
                point.clearance = Math.min(point.clearance, (point.drum - .32)*r.radius, (.47 - point.drum)*r.radius,
                  .01 - Math.abs(Math.cos(3 * Math.atan2(eye.z,eye.x))));
              }
            } else if (flight.kind === 'orbital') {
              point.clearance = flight.radius - flight.clearanceRadius();
            } else {
              const d = flight.dir;
              point.clearance = flight.radius - flight.sampler.sample(d.x, d.y, d.z, ground).ceilingRadius;
            }
            samples.push(point);
            if (i % 6 === 0 || !flow.timeline) {
              ctx.drawImage(stage.renderer.domElement, 0, 0, thumb.width, thumb.height);
              const rgba = ctx.getImageData(0, 0, thumb.width, thumb.height).data;
              let min = 255, max = 0;
              for (let j = 0; j < rgba.length; j += 4) {
                min = Math.min(min, rgba[j]);
                max = Math.max(max, rgba[j]);
              }
              point.range = max - min;
              frames.push(thumb.toDataURL('image/jpeg', 0.9).split(',')[1]);
            }
            if (!flow.timeline) break;
          }
          if (flow.state !== (returning ? 'inspect' : 'explore')) throw Error('Wrong transfer destination');
        }
        return { id: flow.hero.spec.archetype, samples, frames };
      });
    } finally {
      await page.evaluate(() => { window.__pc.stage.manualFrames = false; });
    }
    const { frames, ...row } = result;
    rows.push(row);
    await Promise.all(frames.map((frame, i) => writeFile(join(out, id + '-' + String(i).padStart(2, '0') + '.jpg'), Buffer.from(frame, 'base64'))));
    assert.equal(row.id, id);
    for (const p of row.samples) {
      const positionValid = id === 'cylinder' ? Number.isFinite(p.drum) && Number.isFinite(p.axial) : p.r > 0.5;
      if (!(positionValid && p.angle < 0.35 && p.near > 0 && p.fov < 100 && p.clearance >= -1e-6
        && !p.fade && !p.flash && p.range !== 0)) {
        report.issues.push({ kind: 'transfer', text: id + ' ' + JSON.stringify(p) });
      }
    }
    await putBackButton(page).click();
    await state(page, 'museum');
    const end = await snapshot(page);
    assert.equal(end.count, start.count);
    assert.equal(end.balance, start.balance);
    console.log(id, row.samples.length, 'frames');
  }
  await collectRejections(page, report.issues);
  await context.close();
});
