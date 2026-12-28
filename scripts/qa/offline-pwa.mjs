import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { collectRejections, integer, options, run } from './common.mjs';
import { collectButton, newGame, openButton, snapshot, state, waitAppraisal } from './flow.mjs';

const opts = options();
await run('offline-pwa', opts, async ({ browser, url, report }) => {
  if (opts.dual) {
    await verifyVersionSwitch(browser, report, opts.dual, opts['dual-baseline']);
    return;
  }
  const seed = integer(opts.seed, 7, 'seed', 0);
  const { page, context, renderer } = await newGame(browser, url, report, { seed, quick: true, quality: opts.quality, monitorServiceWorker: true });
  report.result = { renderer, install: null, probe: null, snapshots: [], offline: false };
  try {
    const probe = () => page.evaluate(async () => ({
      readyState: document.readyState,
      monitor: window.__qaPwa,
      registrations: (await navigator.serviceWorker.getRegistrations()).map((registration) => ({
        scope: registration.scope,
        active: registration.active?.state,
        installing: registration.installing?.state,
        waiting: registration.waiting?.state,
      })),
    }));
    report.result.probe = await probe();
    if (report.result.probe.readyState === 'complete'
      && report.result.probe.monitor?.registrations.length === 0
      && report.result.probe.registrations.length === 0) {
      throw new Error('The application finished loading without requesting service worker registration');
    }
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 45_000 });
    report.result.probe = await probe();
    report.result.install = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const controller = navigator.serviceWorker.controller;
      const assets = [];
      for (const name of await caches.keys()) {
        if (!name.startsWith('pocketcosmos-')) continue;
        const cache = await caches.open(name);
        assets.push({ name, files: (await cache.keys()).map((request) => request.url) });
      }
      const manifestUrl = document.querySelector('link[rel=manifest]')?.href;
      const response = await fetch(manifestUrl);
      if (!response.ok) throw new Error(`Manifest fetch failed: ${response.status}`);
      return { state: controller.state, script: controller.scriptURL, scope: registration.scope, assets, manifest: await response.json() };
    });
    const { state: workerState, assets, manifest, scope } = report.result.install;
    if (workerState !== 'activated' || !assets.some((item) => item.files.length > 3) || manifest.display !== 'standalone' || scope !== url.href) {
      report.issues.push({ kind: 'pwa-install', text: 'Worker, standalone manifest, cache or scope mismatch' });
    }
    report.result.snapshots.push({ label: 'online', ...(await snapshot(page)) });
    await context.setOffline(true);
    report.result.offline = true;
    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('loader'), null, { timeout: 90_000 });
    await state(page, 'observatory');
    await openButton(page).click();
    await waitAppraisal(page);
    report.result.snapshots.push({ label: 'offline-appraisal', ...(await snapshot(page)) });
    await collectButton(page).click();
    await state(page, 'museum');
    const kept = await snapshot(page);
    report.result.snapshots.push({ label: 'offline-collected', ...kept });
    await collectRejections(page, report.issues);

    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('loader'), null, { timeout: 90_000 });
    await state(page, 'observatory');
    const restored = await snapshot(page);
    report.result.snapshots.push({ label: 'offline-restored', ...restored });
    if (kept.count !== 1 || restored.count !== kept.count || restored.balance !== kept.balance || restored.discovered !== kept.discovered || restored.pending) {
      report.issues.push({ kind: 'offline-save', text: 'Offline reload did not restore the completed collection and wallet' });
    }
    await collectRejections(page, report.issues);
  } finally {
    await context.close();
  }
});

async function readBuild(outputDirectory) {
  const directory = resolve(outputDirectory);
  const shell = await readFile(resolve(directory, 'index.html'), 'utf8');
  const worker = await readFile(resolve(directory, 'sw.js'), 'utf8');
  const entry = shell.match(/\bsrc="\.\/([^"\s]+\.js)"/)?.[1];
  if (!entry?.startsWith('assets/')) throw new Error('Production shell did not name a JS entry');
  return { directory, shell, worker, entry };
}

async function verifyVersionSwitch(browser, report, outputDirectory, baselineDirectory) {
  const candidate = await readBuild(outputDirectory);
  const baseline = baselineDirectory ? await readBuild(baselineDirectory) : candidate;
  if (baselineDirectory && baseline.worker === candidate.worker) throw new Error('Expected two different production builds');
  const builds = { A: baseline, B: candidate };
  const scope = '/qa-upgrade/';
  const mime = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  let deployed = 'A';
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    const version = deployed;
    const { directory, shell, worker, entry } = builds[version];
    const servedEntry = baselineDirectory ? entry : entry.replace('assets/', `assets/${version}-`);
    if (!pathname.startsWith(scope)) return response.writeHead(404).end();
    const file = pathname.slice(scope.length);
    const headers = { 'cache-control': 'no-store', 'content-type': mime[extname(file)] ?? 'text/html; charset=utf-8' };
    if (file === '' || file === 'index.html') {
      return response.writeHead(200, headers).end(shell.replace('<head>', `<head><meta name="qa-build" content="${version}">`).replaceAll(entry, servedEntry));
    }
    if (file === 'sw.js') {
      const source = baselineDirectory ? worker : worker.replace(/const VERSION = '[^']+';/, `const VERSION = 'qa-${version}';`).replaceAll(entry, servedEntry);
      return response.writeHead(200, headers).end(source);
    }
    const path = resolve(directory, file === servedEntry ? entry : file);
    if (!path.startsWith(`${directory}${sep}`)) return response.writeHead(404).end();
    try {
      const content = await readFile(path);
      response.writeHead(200, headers).end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const url = new URL(scope, `http://127.0.0.1:${address.port}`);
  let context;
  try {
    const game = await newGame(browser, url, report, { seed: 7, quick: true, quality: 'low' });
    context = game.context;
    const a = game.page;
    const ready = async (page) => {
      await page.waitForFunction(() => document.body.classList.contains('ready') && !document.getElementById('loader'));
      await page.waitForFunction(() => navigator.serviceWorker.controller);
    };
    const version = (page) => page.locator('meta[name=qa-build]').getAttribute('content');
    await ready(a);
    await openButton(a).click();
    await waitAppraisal(a);
    await collectButton(a).click();
    await state(a, 'museum');
    const specimens = page => page.evaluate(() => JSON.parse(window.__pc.game.exportSave()).data.collection);
    const kept = await snapshot(a);
    const original = await specimens(a);
    assert.equal(original.length, 1);
    const b = await context.newPage();
    await b.goto(url.href);
    await ready(b);
    deployed = 'B';
    await a.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await a.waitForFunction(async () => Boolean((await navigator.serviceWorker.ready).waiting));
    await b.reload();
    await ready(b);
    const whileWaiting = await Promise.all([version(a), version(b)]);
    await a.close();
    await b.close();
    const refreshed = await context.newPage();
    await refreshed.goto(url.href);
    await ready(refreshed);
    const after = await version(refreshed);
    const restored = await snapshot(refreshed);
    assert.deepEqual(await specimens(refreshed), original, 'Saved specimen, identities and appraisal survived the upgrade');
    report.result = { ...report.result, exactCollection: true, twoProductionBuilds: Boolean(baselineDirectory), route: url.href, whileWaiting, after, kept, restored, renderer: game.renderer };
    if (whileWaiting.some((build) => build !== 'A') || after !== 'B' || restored.count !== kept.count || restored.balance !== kept.balance) {
      throw new Error('Version switch changed an active shell or lost saved progress');
    }
  } finally {
    await context?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}
