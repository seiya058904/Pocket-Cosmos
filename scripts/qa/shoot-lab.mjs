// Usage: node shoot-lab.mjs <outDir> <port> <query1> [query2 ...]   (each query like "arch=verdant&seed=3")
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/lenovo/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/');
const { chromium } = require('playwright-core');
const [out, port, ...queries] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.includes('X3595') && !t.includes('gradient instruction')) console.log('[console]', m.type(), t.slice(0, 400)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
for (const q of queries) {
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/lab.html?ui=0&${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lab, null, { timeout: 30000 });
  await page.evaluate(() => window.__lab.ready);
  await page.waitForTimeout(1500);
  const ms = await page.evaluate(() => window.__lab.frameMs());
  const name = q.replace(/[^a-z0-9=,.-]+/gi, '_').replace(/=/g, '-');
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(q, '→', Date.now() - t0, 'ms; frame', ms.toFixed(1), 'ms');
}
await browser.close();
