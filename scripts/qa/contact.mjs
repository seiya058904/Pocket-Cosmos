import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { launch, integer } from './common.mjs';

const [out, colsS, cwS, chS, ...imgs] = process.argv.slice(2);
if (!out || !imgs.length) throw new Error('Usage: node scripts/qa/contact.mjs <outPng> <cols> <cellW> <cellH> <img1> […]');
const cols = integer(colsS, 4, 'columns');
const cw = integer(cwS, 240, 'cell width');
const ch = integer(chS, 160, 'cell height');
const browser = await launch('smoke');
try {
  const rows = Math.ceil(imgs.length / cols);
  const page = await browser.newPage({ viewport: { width: cols * (cw + 2), height: rows * (ch + 2) } });
  await page.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:2px}
    figure{margin:0;position:relative;width:${cw}px;height:${ch}px;overflow:hidden}
    canvas{width:100%;height:100%}
    figcaption{position:absolute;left:6px;top:4px;color:#fff;font:12px sans-serif;text-shadow:0 0 3px #000}</style>`);
  // Large catalogues can exceed a protocol message and retain hundreds of
  // full-resolution images. Transfer bounded batches and keep only thumbnails.
  for (let i = 0; i < imgs.length; i += 8) {
    const items = imgs.slice(i, i+8).map(path => ({
      label: basename(path, '.png'), src: `data:image/png;base64,${readFileSync(path).toString('base64')}`,
    }));
    await page.evaluate(async ({ items, cw, ch }) => {
      for (const { label, src } of items) {
        const frame = document.createElement('figure');
        const image = new Image();
        const canvas = document.createElement('canvas');
        const caption = document.createElement('figcaption');
        image.src = src;
        await image.decode();
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        const s = Math.max(cw/image.width, ch/image.height);
        const w = image.width*s, h = image.height*s;
        ctx.drawImage(image, (cw-w)*.5, (ch-h)*.5, w, h);
        caption.textContent = label;
        frame.append(canvas, caption);
        document.body.append(frame);
      }
    }, { items, cw, ch });
  }
  await page.screenshot({ path: out });
} finally {
  await browser.close();
}
