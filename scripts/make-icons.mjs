// Renders the Pocket Cosmos app icons (a tiny world in a glass orb on a brass orbit) to
// public/icons/ with headless Chromium. Usage: node scripts/make-icons.mjs
// Requires playwright-core (resolved from the globally installed @playwright/cli by default;
// override with PLAYWRIGHT_CORE=<path to playwright-core>).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'icons');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
const pwPath = process.env.PLAYWRIGHT_CORE ?? 'C:/Users/lenovo/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(pwPath);

/** @param {number} inset fraction of the canvas kept clear around the art (maskable safe zone) */
function svg(inset) {
  const s = 1 - inset * 2;
  const t = (v) => 256 + (v - 256) * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="38%" r="80%"><stop offset="0" stop-color="#17224d"/><stop offset="1" stop-color="#060918"/></radialGradient>
    <radialGradient id="planet" cx="36%" cy="32%" r="78%"><stop offset="0" stop-color="#b9f0d2"/><stop offset="0.38" stop-color="#4fa4e0"/><stop offset="0.8" stop-color="#173f8f"/><stop offset="1" stop-color="#0a1b45"/></radialGradient>
    <radialGradient id="land" cx="40%" cy="40%" r="60%"><stop offset="0" stop-color="#7fd06a"/><stop offset="1" stop-color="#2f8a4a"/></radialGradient>
    <radialGradient id="glass" cx="50%" cy="50%" r="50%"><stop offset="0.8" stop-color="#cfe0ff" stop-opacity="0"/><stop offset="0.96" stop-color="#cfe0ff" stop-opacity="0.22"/><stop offset="1" stop-color="#eef4ff" stop-opacity="0.55"/></radialGradient>
    <clipPath id="pc"><circle cx="${t(256)}" cy="${t(262)}" r="${86 * s}"/></clipPath>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <ellipse cx="${t(256)}" cy="${t(262)}" rx="${206 * s}" ry="${58 * s}" transform="rotate(-22 ${t(256)} ${t(262)})" fill="none" stroke="#d9bc82" stroke-opacity="0.35" stroke-width="${7 * s}"/>
  <circle cx="${t(256)}" cy="${t(262)}" r="${146 * s}" fill="url(#glass)"/>
  <circle cx="${t(256)}" cy="${t(262)}" r="${86 * s}" fill="url(#planet)"/>
  <g clip-path="url(#pc)">
    <path d="M${t(196)} ${t(236)} q${30 * s} ${-34 * s} ${64 * s} ${-14 * s} q${24 * s} ${14 * s} ${6 * s} ${40 * s} q${-26 * s} ${30 * s} ${-52 * s} ${10 * s} q${-22 * s} ${-14 * s} ${-18 * s} ${-36 * s}z" fill="url(#land)"/>
    <path d="M${t(268)} ${t(300)} q${26 * s} ${-12 * s} ${44 * s} ${6 * s} q${-6 * s} ${26 * s} ${-34 * s} ${24 * s} q${-16 * s} ${-12 * s} ${-10 * s} ${-30 * s}z" fill="url(#land)"/>
    <circle cx="${t(296)}" cy="${t(312)}" r="${90 * s}" fill="#050a20" fill-opacity="0.38"/>
  </g>
  <path d="M${t(160)} ${t(196)} a${140 * s} ${140 * s} 0 0 1 ${70 * s} ${-66 * s}" fill="none" stroke="#ffffff" stroke-opacity="0.7" stroke-width="${9 * s}" stroke-linecap="round"/>
  <ellipse cx="${t(256)}" cy="${t(262)}" rx="${206 * s}" ry="${58 * s}" transform="rotate(-22 ${t(256)} ${t(262)})" fill="none" stroke="#d9bc82" stroke-width="${8 * s}" stroke-linecap="round" pathLength="100" stroke-dasharray="40 60" stroke-dashoffset="7"/>
  <circle cx="${t(420)}" cy="${t(169)}" r="${15 * s}" fill="#f2d9a0"/>
</svg>`;
}

const targets = [
  ['favicon-32.png', 32, 0],
  ['apple-touch-icon.png', 180, 0],
  ['icon-192.png', 192, 0],
  ['icon-512.png', 512, 0],
  ['icon-maskable-192.png', 192, 0.1],
  ['icon-maskable-512.png', 512, 0.1],
];

const browser = await chromium.launch({ headless: true });
for (const [name, size, inset] of targets) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<html><body style="margin:0">${svg(inset).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: join(out, name), omitBackground: false });
  await page.close();
  console.log('wrote', name);
}
await browser.close();
