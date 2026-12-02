import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { launch, integer } from './common.mjs';

const [out, colsS, cwS, chS, ...imgs] = process.argv.slice(2);
if (!out || !imgs.length) throw new Error('Usage: node scripts/qa/contact.mjs <outPng> <cols> <cellW> <cellH> <img1> […]');
const cols = integer(colsS, 4, 'columns');
const cw = integer(cwS, 240, 'cell width');
const ch = integer(chS, 160, 'cell height');
const cells = imgs.map((path) => ({ label: basename(path, '.png'), src: `data:image/png;base64,${readFileSync(path).toString('base64')}` }));
const browser = await launch('smoke');
try {
  const rows = Math.ceil(imgs.length / cols);
  const page = await browser.newPage({ viewport: { width: cols * (cw + 2), height: rows * (ch + 2) } });
  await page.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:2px}
    figure{margin:0;position:relative;width:${cw}px;height:${ch}px;overflow:hidden}
    img{width:100%;height:100%;object-fit:cover}
    figcaption{position:absolute;left:6px;top:4px;color:#fff;font:12px sans-serif;text-shadow:0 0 3px #000}</style>`);
  await page.evaluate(async (items) => {
    for (const { label, src } of items) {
      const frame = document.createElement('figure');
      const image = new Image();
      const caption = document.createElement('figcaption');
      image.src = src;
      caption.textContent = label;
      frame.append(image, caption);
      document.body.append(frame);
    }
    await Promise.all([...document.images].map((image) => image.decode()));
  }, cells);
  await page.screenshot({ path: out });
} finally {
  await browser.close();
}
