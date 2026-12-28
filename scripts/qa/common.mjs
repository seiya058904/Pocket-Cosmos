import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
export const EXPECTED_ARCHETYPES = 34;

export function options(argv = process.argv.slice(2)) {
  const result = { positional: [] };
  const flags = new Set(['software', 'smoke', 'quick', 'allow-no-gpu', 'stress', 'session', 'reduced', 'blind', 'fault', 'catalogue', 'pods', 'guide']);
  while (argv.length) {
    const arg = argv.shift();
    if (!arg.startsWith('--')) {
      result.positional.push(arg);
      continue;
    }
    const [key, value] = arg.slice(2).split(/=(.*)/s, 2);
    if (flags.has(key)) {
      if (value !== undefined) throw new Error(`--${key} does not take a value`);
      result[key] = true;
      continue;
    }
    const next = value ?? argv.shift();
    if (!next || next.startsWith('--')) throw new Error(`Missing value for --${key}`);
    result[key] = next;
  }
  return result;
}

export function integer(value, fallback, label, min = 1) {
  const number = Number(value ?? fallback);
  if (!Number.isSafeInteger(number) || number < min) throw new Error(`Invalid ${label}: ${value}`);
  return number;
}

export function baseUrl(opts) {
  const url = new URL(opts['base-url'] ?? `http://127.0.0.1:${integer(opts.port, 5173, 'port')}/`);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('QA requires a loopback URL');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

function browserRuntime() {
  const module = process.env.PLAYWRIGHT_CORE;
  try {
    return require(module && isAbsolute(module) ? resolve(module) : (module ?? 'playwright-core'));
  } catch (cause) {
    throw new Error('Set PLAYWRIGHT_CORE to the installed playwright-core directory or use a local installation.', { cause });
  }
}

export function chromiumExecutable() {
  if (process.env.CHROMIUM_EXECUTABLE) return process.env.CHROMIUM_EXECUTABLE;
  if (process.platform !== 'win32') return undefined;
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  return roots.flatMap((root) => [
    join(root, 'Google/Chrome/Application/chrome.exe'),
    join(root, 'Microsoft/Edge/Application/msedge.exe'),
  ]).find(existsSync);
}

export async function launch(mode = 'hardware') {
  if (process.env.FIREFOX_EXECUTABLE) {
    if (mode === 'software') throw new Error('The SwiftShader preset requires Chromium.');
    return browserRuntime().firefox.launch({ headless: true, executablePath: process.env.FIREFOX_EXECUTABLE });
  }
  const args = mode === 'software'
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : mode === 'hardware'
      ? [...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu', '--ignore-gpu-blocklist']
      : ['--disable-gpu'];
  return browserRuntime().chromium.launch({ headless: true, executablePath: chromiumExecutable(), args });
}

function isDefaultFavicon(url) {
  try {
    const location = new URL(url);
    return location.pathname === '/favicon.ico' && !location.search;
  } catch {
    return false;
  }
}

function knownAngleWarning(text) {
  const prefix = 'THREE.WebGLProgram: Program Info Log: ';
  if (!text.startsWith(prefix)) return false;
  const lines = text.slice(prefix.length).split(/\r?\n/).filter((line) => line.trim());
  return lines.length > 0 && lines.every((line) => (
    /warning X4122: sum of .+ cannot be represented accurately in double precision\s*$/.test(line)
    || /warning X4000: use of potentially uninitialized variable \(f_sampleScene\)\s*$/.test(line)
    || /warning X3595:.*gradient instruction/i.test(line)
    || line.trim() === 'internal warning: optimization did not converge'
  ));
}

export async function observePage(page, issues, notes) {
  page.on('pageerror', (error) => issues.push({ kind: 'pageerror', text: error.message }));
  page.on('crash', () => issues.push({ kind: 'page-crash', text: page.url() }));
  page.on('console', (message) => {
    const text = message.text();
    const url = message.location().url;
    const level = message.type();
    const entry = { kind: `console-${level}`, text, url };
    const performanceNote = text === 'THREE.WebGLRenderer: KHR_parallel_shader_compile extension not supported.'
      || /^\[\.WebGL-0x[\da-f]+\]GL Driver Message \(OpenGL, Performance, GL_CLOSE_PATH_NV, High\): GPU stall due to ReadPixels(?: \(this message will no longer repeat\))?$/.test(text);
    // Firefox reports implementation-dependent bilinear PCF. The shader
    // still combines nine weighted taps on devices that round to nearest.
    const depthFilterNote = /WebGL warning: draw\w+: Depth texture comparison requests .*Filtering, but behavior is implementation-defined/.test(text);
    if (level === 'warning' && (knownAngleWarning(text) || performanceNote || depthFilterNote)) {
      notes.push(entry);
    } else if (level === 'error' && isDefaultFavicon(url) && /status of 404\b/.test(text)) {
      notes.push(entry);
    } else if (level === 'error' || (level === 'warning' && /shader|webgl/i.test(text))) {
      issues.push(entry);
    }
  });
  page.on('response', (response) => {
    const status = response.status();
    if (status < 400) return;
    const url = response.url();
    const entry = { kind: 'http', text: `${status} ${url}` };
    if (status === 404 && isDefaultFavicon(url)) notes.push(entry);
    else issues.push(entry);
  });
  page.on('requestfailed', (request) => {
    const text = request.failure()?.errorText;
    if (text !== 'net::ERR_ABORTED') issues.push({ kind: 'request', text, url: request.url() });
  });
  await page.addInitScript(() => {
    window.__qaRejections = [];
    window.addEventListener('unhandledrejection', (event) => window.__qaRejections.push(String(event.reason)));
  });
}

export async function collectRejections(page, issues) {
  for (const text of await page.evaluate(() => window.__qaRejections ?? [])) issues.push({ kind: 'rejection', text });
}

export async function identity(page) {
  return page.evaluate(() => {
    const stage = (window.__lab ?? window.__pc)?.stage;
    if (!stage) return { dpr: devicePixelRatio };
    const gl = stage.renderer.getContext();
    const ext = /Firefox\//.test(navigator.userAgent) ? null : gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = gl.getParameter(ext?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR);
    const renderer = gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    return {
      vendor, renderer,
      software: /swiftshader|software|llvmpipe|basic render/i.test(renderer),
      quality: stage.quality.level,
      dpr: devicePixelRatio,
      drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    };
  });
}

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export async function run(name, opts, task) {
  const out = resolve(opts.out ?? join(tmpdir(), 'pocket-cosmos-qa', name));
  await mkdir(out, { recursive: true });
  const mode = opts.smoke ? 'smoke' : opts.software ? 'software' : 'hardware';
  const report = {
    name, mode, started: new Date().toISOString(), sha: git(['rev-parse', 'HEAD']),
    trackedChanges: git(['status', '--porcelain=v1', '--untracked-files=no']),
    node: process.version, os: process.platform, baseUrl: baseUrl(opts).href, issues: [], notes: [], result: null,
  };
  let browser;
  try {
    browser = await launch(opts.browserMode ?? mode);
    report.browser = browser.version();
    report.engine = browser.browserType().name();
    if (opts.smoke) {
      const page = await browser.newPage();
      await page.setContent('<main>Pocket Cosmos QA</main>');
      if (await page.locator('main').textContent() !== 'Pocket Cosmos QA') throw new Error('Browser smoke check failed');
      report.result = { browserLaunch: true, gameCoverage: false };
    } else {
      await task({ browser, out, opts, report, url: baseUrl(opts) });
    }
  } catch (error) {
    report.issues.push({ kind: 'exception', text: error.stack ?? String(error) });
  } finally {
    await browser?.close();
    report.finished = new Date().toISOString();
    await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(join(out, 'report.json'));
  }
  if (report.issues.length) {
    for (const item of report.issues) console.error(item.kind, item.text);
    process.exitCode = 1;
  }
}

export async function readyLab(page, url, query = {}) {
  const target = new URL('lab.html', url);
  target.search = new URLSearchParams({ ui: '0', frames: 'manual', ...query });
  await page.goto(target.href);
  await page.waitForFunction(() => window.__lab, null, { timeout: 30_000 });
  await page.waitForFunction(async () => {
    await window.__lab.ready;
    return true;
  }, null, { timeout: 60_000 });
  await page.locator('#info').evaluate((info) => { info.hidden = true; });
}

export async function freezeLab(page, frames = 1) {
  await page.evaluate((n) => {
    const stage = window.__lab.stage;
    stage.manualFrames = true;
    for (let i = 0; i < n; i++) stage.renderOnce(1 / 60);
  }, frames);
}
