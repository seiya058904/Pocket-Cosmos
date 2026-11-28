// Usage: node contact.mjs <outPng> <cols> <cellW> <cellH> <img1> <img2> ...  (crops center region)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
const require = createRequire('C:/Users/lenovo/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/');
const { chromium } = require('playwright-core');
const [out, colsS, cwS, chS, ...imgs] = process.argv.slice(2);
const cols = +colsS, cw = +cwS, ch = +chS;
const cells = imgs.map((p) => `<figure><img src="data:image/png;base64,${readFileSync(p).toString('base64')}"><figcaption>${basename(p, '.png')}</figcaption></figure>`).join('');
const html = `<html><body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:2px">
<style>figure{margin:0;position:relative;width:${cw}px;height:${ch}px;overflow:hidden}img{width:100%;height:100%;object-fit:cover}figcaption{position:absolute;left:6px;top:4px;color:#fff;font:12px sans-serif;text-shadow:0 0 3px #000}</style>${cells}</body></html>`;
const browser = await chromium.launch({ headless: true });
const rows = Math.ceil(imgs.length / cols);
const page = await browser.newPage({ viewport: { width: cols * (cw + 2), height: rows * (ch + 2) } });
await page.setContent(html);
await page.screenshot({ path: out });
await browser.close();
