import assert from 'node:assert/strict';
import { join } from 'node:path';
import { collectRejections, integer, options, run } from './common.mjs';
import { museumButton, newGame, putBackButton, state, summarize, takeOutButton } from './flow.mjs';
import { museumFixture } from './museum-fixture.mjs';

// Repeat a fixed group of specimens with distinct catalogue identities so
// differences in the generated mix don't obscure the cost of the casework.
await run('gallery', options(), async ({ browser, url, report, out, opts }) => {
  const count = integer(opts.count, 480, 'count', 16);
  const arches = (opts.arches ?? 'verdant,icegiant,binary,ringworld,ocean,jovian,blackhole,nebula').split(',');
  const data = await museumFixture(arches, count);
  const { page, context, renderer } = await newGame(browser, url, report, { quality: 'high', quick: true, monitorLaunch: true });
  assert.equal(await page.evaluate(s => window.__pc.game.importSave(s), data), 'ok');
  await page.reload();
  await state(page, 'observatory');
  await page.locator('#loader').waitFor({ state: 'detached' });
  const programs = () => page.evaluate(() => window.__pc.stage.renderer.info.programs
    .filter(p => ['AtmospherePass','CopyPass','GlassOrbFront','GlassOrbBack'].includes(p.name))
    .map(p => ({ n:p.name, id:p.id, uses:p.usedTimes, key:p.cacheKey })));
  const sizes = () => page.evaluate(() => {
    const { flow, stage } = window.__pc;
    const m = flow.museum;
    return { count: m.count, index: m.focusIndex, code: m.focusedItem?.code, plaques: document.querySelectorAll('.plaque').length,
      nodes: document.getElementsByTagName('*').length, holders: m.group.children.length-1, distance: +stage.camera.position.length().toFixed(2),
      programs: stage.renderer.info.programs.length, ...stage.renderer.info.memory };
  });
  const launch = await page.evaluate(() => ({ ...window.__qaLaunch, now: performance.now() }));
  const result = report.result = { renderer, count, bytes: Buffer.byteLength(data), launch, before: await sizes(), windows: {} };
  if (opts.trace) result.beforePrograms = await programs();
  const measure = async (name, fn) => {
    await page.evaluate(() => {
      window.__qaFrames = [];
      window.__qaTicking = true;
    });
    await fn();
    const frames = await page.evaluate(() => {
      window.__qaTicking = false;
      return window.__qaFrames;
    });
    const { samples, ...stats } = summarize(frames);
    const scene = await sizes();
    console.log(name, JSON.stringify({ ...scene, ...stats }));
    result.windows[name] = { scene, frames: { ...stats, samples } };
    return scene;
  };
  await page.evaluate(trace => {
    const { flow } = window.__pc;
    window.__ms = {};
    const start = performance.now();
    window.__galleryTasks = [];
    window.__initialFrames = window.__qaLaunch.longFrames.length;
    const wrapped = [];
    const add = stageAdd => function(view,...args) {
      window.__gallerySlow.push({ t: performance.now()-start, key: 'add/' + view.family, ms:0 });
      return stageAdd.call(this,view,...args);
    };
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      const observer = new PerformanceObserver(list => {
        for (const x of list.getEntries()) window.__galleryTasks.push({ t:x.startTime - start, ms:x.duration });
      });
      observer.observe({ type:'longtask' });
      wrapped.push(() => observer.disconnect());
    }
    const { stage } = window.__pc;
    const slow = window.__gallerySlow = [];
    for (const [target,key] of [[stage,'precompile'], [flow.museum,'loadBody'], [stage.renderer,'render'], [stage,'addBody']]) {
      const f = target[key];
      target[key] = function(...args) {
        const t = performance.now();
        try { return f.apply(this,args); }
        finally {
          const ms = performance.now()-t;
          if (ms > 4) slow.push({t:t-start, key, ms, body:args[0]?.item?.spec?.archetype ?? args[0]?.name});
        }
      };
      wrapped.push(() => { target[key] = f; });
    }
    if (trace) {
      const addBody = stage.addBody;
      stage.addBody = add(addBody);
      wrapped.push(() => { stage.addBody = addBody; });
      const gl = stage.renderer.getContext();
      for (const key of ['linkProgram','compileShader','getProgramParameter','getProgramInfoLog','getUniformLocation','getActiveUniform','useProgram','bufferData','texImage2D','texImage3D','texSubImage2D','texSubImage3D','texStorage2D','drawElements','drawArrays','createVertexArray','createProgram','generateMipmap','getShaderInfoLog']) {
        const f = gl[key];
        gl[key] = function(...args) {
          const t = performance.now();
          try { return f.apply(this,args); }
          finally {
            const ms = performance.now()-t;
            if (ms > 1.5) slow.push({ t:t-start, key, ms, name:stage.renderer.info.programs.find(p => p.program === args[0])?.name });
          }
        };
        wrapped.push(() => { gl[key] = f; });
      }
      let last = start;
      const tick = now => {
        if (now-last>32) slow.push({ t:last-start, key:'rAF', ms: now-last });
        last = now;
        if (now-start < 7800) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
    window.__finishGallery = () => wrapped.forEach(f => f());
    for (const [target,key] of [[flow.museum, 'setItems'],[flow.ui, 'setPlaques'],[flow, 'filteredCollection']]) {
      const f = target[key];
      window.__ms[key] = [];
      target[key] = function(...args) {
        const t = performance.now();
        try { return f.apply(this,args); }
        finally { window.__ms[key].push(performance.now()-t); }
      };
    }
  }, Boolean(opts.trace));
  const opened = await measure('entry', async () => {
    await museumButton(page).click();
    await state(page, 'museum');
    await page.waitForFunction(() => {
      const m = window.__pc.flow.museum;
      return m.focusedItem && m.hasBody(m.focusedItem.id);
    });
    await page.waitForTimeout(840);
  });
  if (opts.trace) {
    result.afterPrograms = await programs();
    if (opts.trace === 'verify') assert.deepEqual(result.afterPrograms.map(p=>p.id), result.beforePrograms.map(p=>p.id));
  }
  assert.equal(opened.count,count);
  assert.equal(opened.index,count-1);
  await page.screenshot({ path: join(out,'entry.png') });
  const focus = await measure('browse', async () => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(117);
    }
    await page.waitForTimeout(900);
  });
  assert.equal(focus.index,count-13);
  const filtered = await measure('filter', async () => {
    const filters = page.getByRole('group',{name:'筛选'}).getByRole('button');
    for (const index of [1,2,3,4,0,1,0]) {
      await filters.nth(index).click();
      await page.waitForTimeout(231);
    }
    await page.waitForTimeout(1400);
  });
  assert.equal(filtered.count,count);
  await page.screenshot({ path: join(out,'filter.png') });
  result.calls = await page.evaluate(() => {
    window.__finishGallery();
    return {
      ...window.__ms, tasks: window.__galleryTasks, slow: window.__gallerySlow,
      longFrames: window.__qaLaunch.longFrames.slice(window.__initialFrames),
    };
  });
  if (opts.catalogue) {
    assert.ok(Math.max(opened.holders, focus.holders, filtered.holders) <= 10);
    assert.ok(Math.max(opened.plaques, focus.plaques, filtered.plaques) <= 8);
    const filters = page.getByRole('group',{ name: '筛选' }).getByRole('button');
    await filters.nth(1).click();
    await page.keyboard.press('/');
    const query = page.getByRole('searchbox');
    await query.waitFor({ state: 'visible' });
    await page.getByRole('button',{ name:'估值',exact:true }).click();
    await page.waitForTimeout(420);
    await page.screenshot({ path: join(out, 'index.png') });
    const row = page.locator('.index-row');
    const values = (await row.locator('.index-value').allTextContents()).map(t => Number(t.replace(/[^0-9]/g,'')));
    assert.deepEqual([...values].sort((a,b)=>b-a), values);
    await query.focus();
    for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowDown');
    assert.match(await page.locator('.index-total').textContent(), /^7–12/);
    await query.fill('无对应藏品');
    assert.equal(await row.count(),0);
    await query.press('Enter');
    assert.ok(await query.isVisible());
    await query.fill('流萤');
    await query.dispatchEvent('keydown',{ key: 'Enter', isComposing: true });
    await query.dispatchEvent('keydown',{ key: 'Escape', isComposing: true });
    assert.ok(await query.isVisible());
    await page.waitForTimeout(210);
    await page.screenshot({ path: join(out,'search.png') });
    await query.press('Enter');
    await page.waitForFunction(() => window.__pc.flow.museum.focusIndex === 1);
    await page.waitForTimeout(750);
    assert.equal((await sizes()).count, count);
    assert.equal(await filters.first().getAttribute('aria-pressed'), 'true');
    await page.screenshot({ path: join(out, 'result.png') });
    await takeOutButton(page).click();
    await state(page,'inspect');
    assert.equal(await page.evaluate(() => window.__pc.flow.hero.spec.code),'PC-0002');
    await putBackButton(page).click();
    await state(page,'museum');
    assert.equal((await sizes()).code,'PC-0002');
    await page.getByRole('button',{ name:'查找藏品' }).click();
    await query.fill('pc-' + String(count - 1).padStart(4,'0'));
    await query.press('Enter');
    await page.waitForFunction(i => window.__pc.flow.museum.focusIndex === i, count - 2);
    await page.waitForTimeout(770);
    result.after = await sizes();
    assert.equal(result.after.count,count);
    for (const key of ['Home', 'End', 'Home', 'End']) {
      await page.keyboard.press(key);
      assert.equal((await sizes()).index, key === 'Home' ? 0 : count-1);
    }
    await page.waitForTimeout(640);
    const showing = await page.locator('.plaque .num').allTextContents();
    assert.ok(showing.includes(opened.code) && !showing.includes('PC-0002'));
    result.showing = showing;
  }
  await collectRejections(page, report.issues);
  await context.close();
});
