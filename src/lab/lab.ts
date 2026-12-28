/**
 * Development harness: renders any archetype by URL, with sliders for reveal, scale and sun.
 * Every workstream uses it to verify its bodies visually; automation drives it through
 * `window.__lab` (see the bottom of this file).
 *
 * URL: lab.html?arch=verdant&seed=1&grade=2&q=high&reveal=1&scale=1&ui=1
 *      lab.html?grid=verdant,ocean,jovian&seeds=1,2,3   (several bodies side by side)
 */
import * as THREE from 'three';
import type { BodyView } from '../bodies/BodyView';
import { loadAllFamilies, type ArchetypeDef, type FamilyModule } from '../cosmos/archetypes';
import { buildSpec } from '../cosmos/buildSpec';
import type { BodySpec, Grade } from '../cosmos/spec';
import type { QualityLevel } from '../render/quality';
import { Stage } from '../stage/Stage';

const search = new URLSearchParams(location.search);
const num = (k: string, d: number) => (search.has(k) && Number.isFinite(Number(search.get(k))) ? Number(search.get(k)) : d);
const quality = (['low', 'medium', 'high'].includes(search.get('q') ?? '') ? search.get('q') : 'high') as QualityLevel;

const stage = new Stage(document.getElementById('viewport')!, quality);
stage.manualFrames = search.get('frames') === 'manual';
stage.start();
// `sun` (query, azimuth in degrees) side-lights the body for terminator checks.
if (search.has('sun')) {
  const a = (num('sun', 50) * Math.PI) / 180;
  stage.setSunDirection(new THREE.Vector3(Math.sin(a), 0.3, Math.cos(a)));
}

interface Loaded {
  spec: BodySpec;
  view: BodyView;
}

let families: FamilyModule[] = [];
const defs = new Map<string, { def: ArchetypeDef; fam: FamilyModule }>();
let current: Loaded[] = [];
let reveal = num('reveal', 1);
let scale = num('scale', 1);
let revealAnim: { t0: number; dur: number } | null = null;
let loadToken = 0;

function clearBodies(): void {
  if (current.length && stage.manualFrames) stage.renderer.getContext().finish();
  for (const c of current) stage.removeBody(c.view);
  if (current.length) stage.renderer.resetState();
  current = [];
}

async function load(arch: string, seed: number, grade: Grade): Promise<BodySpec> {
  const entry = defs.get(arch);
  if (!entry) throw new Error(`unknown archetype ${arch}`);
  const token = ++loadToken;
  clearBodies();
  const spec = buildSpec(entry.def, seed, grade);
  const museum = search.get('role') === 'museum';
  const view = entry.fam.createView(spec, { quality: museum ? 'low' : stage.quality.level, role: museum ? 'museum' : 'hero' });
  if (museum) view.setContainment?.(view.extent * 1.1);
  stage.addBody(view, !museum, museum);
  current = [{ spec, view }];
  applyTransforms();
  await view.ready;
  if (token !== loadToken) return spec;
  frame(true);
  updateInfo();
  return spec;
}

async function loadGrid(archs: string[], seeds: number[], grade: Grade): Promise<void> {
  const token = ++loadToken;
  clearBodies();
  const n = archs.length;
  const cols = Math.ceil(Math.sqrt(n * 1.6));
  archs.forEach((arch, i) => {
    const entry = defs.get(arch);
    if (!entry) return;
    const spec = buildSpec(entry.def, seeds[i] ?? i + 1, grade);
    const view = entry.fam.createView(spec, { quality: stage.quality.level, role: n > 4 ? 'museum' : 'hero' });
    stage.addBody(view, i === 0 && n <= 4, n > 4);
    current.push({ spec, view });
    const x = (i % cols) - (cols - 1) / 2;
    const y = -(Math.floor(i / cols) - (Math.ceil(n / cols) - 1) / 2);
    view.root.position.set(x * 2.4, y * 2.4, 0);
  });
  applyTransforms();
  await Promise.all(current.map((c) => c.view.ready));
  if (token !== loadToken) return;
  // Only the first hero normally receives Stage.prerender. A small
  // multi-hero comparison also needs the other galaxies' density maps.
  for (const { spec, view } of current.slice(1)) {
    if (spec.archetype === 'galaxy') view.prerender?.(stage.renderer, stage.scene);
  }
  const rows = Math.ceil(n / cols);
  stage.controls.target.set(0, 0, 0);
  stage.camera.position.set(0, 0, stage.fitDistance(Math.max(cols, rows * 1.3) * 1.25, 0.9));
  updateInfo();
}

function applyTransforms(): void {
  for (const c of current) {
    const s = current.length > 1 ? scale * (1 / Math.max(1, c.view.extent)) : scale;
    c.view.setScale(s);
    c.view.setReveal(reveal);
  }
}

function frame(reset: boolean): void {
  const c = current[0];
  if (!c || current.length > 1) return;
  const d = stage.fitDistance(c.view.extent * scale);
  const offset = stage.camera.position.clone().sub(stage.controls.target);
  if (reset || offset.lengthSq() < 1e-6) offset.set(0, 0.26, 1);
  stage.controls.target.copy(c.view.root.position);
  // `zoom` (query, < 1 = closer) is used by close-up screenshots.
  stage.camera.position.copy(stage.controls.target).add(offset.setLength(d * (reset ? num('zoom', 1) : 1)));
  stage.controls.maxDistance = Math.max(12, d * 3);
  stage.controls.minDistance = Math.min(Math.max(0.2, c.view.extent * scale * 0.9), d * num('zoom', 1) * 0.95);
}

// --- frame-time stats -------------------------------------------------------
const frameTimes: number[] = [];
let lastT = performance.now();
stage.animated.add({
  update() {
    const now = performance.now();
    frameTimes.push(now - lastT);
    lastT = now;
    if (frameTimes.length > 120) frameTimes.shift();
    if (revealAnim) {
      const t = Math.min(1, (now - revealAnim.t0) / (revealAnim.dur * 1000));
      reveal = t;
      applyTransforms();
      syncSliders();
      if (t >= 1) revealAnim = null;
    }
  },
});

/** Median frame time of the last 120 frames (robust to shader-compile stalls). */
function avgFrameMs(): number {
  if (!frameTimes.length) return 0;
  const s = [...frameTimes].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

const info = document.getElementById('info')!;
function updateInfo(): void {
  const c = current[0];
  const r = stage.renderer.info.render;
  info.textContent = c
    ? `${c.spec.archetype} seed ${c.spec.seed} grade ${c.spec.grade} · traits ${c.spec.traits.join(',') || '–'} · civ ${c.spec.civ} · extent ${c.view.extent.toFixed(2)}\n${avgFrameMs().toFixed(1)} ms/frame · ${r.calls} calls · ${(r.triangles / 1000).toFixed(0)}k tris`
    : '';
}
window.setInterval(updateInfo, 1000);

// --- panel ------------------------------------------------------------------
const panel = document.getElementById('panel')!;
if (search.get('ui') === '0') panel.classList.add('hidden');
let syncSliders = () => {};

function buildPanel(): void {
  const archSel = document.createElement('select');
  for (const [id, { def }] of defs) archSel.add(new Option(`${def.name} · ${id}`, id));
  archSel.value = search.get('arch') ?? 'verdant';
  const seedIn = Object.assign(document.createElement('input'), { type: 'number', value: String(num('seed', 1)) });
  const gradeSel = document.createElement('select');
  ['凡品 0', '良品 1', '珍品 2', '绝品 3', '孤品 4'].forEach((g, i) => gradeSel.add(new Option(g, String(i))));
  gradeSel.value = String(num('grade', 2));
  const reload = () => {
    const url = new URL(location.href);
    url.searchParams.set('arch', archSel.value);
    url.searchParams.set('seed', seedIn.value);
    url.searchParams.set('grade', gradeSel.value);
    url.searchParams.delete('grid');
    history.replaceState(null, '', url);
    void load(archSel.value, Number(seedIn.value) >>> 0, Number(gradeSel.value) as Grade);
  };
  archSel.onchange = gradeSel.onchange = seedIn.onchange = reload;

  const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
    const row = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: String(step) });
    const out = document.createElement('output');
    const sync = () => {
      input.value = String(get());
      out.textContent = get().toFixed(2);
    };
    input.oninput = () => {
      set(Number(input.value));
      out.textContent = Number(input.value).toFixed(2);
    };
    row.append(label, input, out);
    sync();
    return { row, sync };
  };
  const rv = slider('reveal', 0, 1, 0.001, () => reveal, (v) => {
    revealAnim = null;
    reveal = v;
    applyTransforms();
  });
  const sc = slider('scale', 0.1, 1.5, 0.01, () => scale, (v) => {
    scale = v;
    applyTransforms();
    frame(false);
  });
  let sunAz = 50;
  const sun = slider('sun', -180, 180, 1, () => sunAz, (v) => {
    sunAz = v;
    const a = (v * Math.PI) / 180;
    stage.setSunDirection(new THREE.Vector3(Math.sin(a), 0.3, Math.cos(a)));
  });
  syncSliders = () => {
    rv.sync();
    sc.sync();
  };

  const btn = (text: string, fn: () => void) => Object.assign(document.createElement('button'), { textContent: text, onclick: fn });
  const row1 = document.createElement('div');
  row1.className = 'row';
  row1.append(
    btn('◀ seed', () => {
      seedIn.value = String(Math.max(0, Number(seedIn.value) - 1));
      reload();
    }),
    btn('seed ▶', () => {
      seedIn.value = String(Number(seedIn.value) + 1);
      reload();
    }),
    btn('birth ▷', () => {
      revealAnim = { t0: performance.now(), dur: 5 };
    }),
  );
  const mk = (label: string, el: HTMLElement) => {
    const row = document.createElement('label');
    row.style.gridTemplateColumns = '70px 1fr';
    row.append(label, el);
    return row;
  };
  panel.append(mk('archetype', archSel), mk('seed', seedIn), mk('grade', gradeSel), rv.row, sc.row, sun.row, row1);
}

/** GPU cost of the current scene: median of timer queries over synchronised manual frames. */
async function bench(frames = 60): Promise<{ ms: number; gpuMs: number | null }> {
  const gl = stage.renderer.getContext() as WebGL2RenderingContext;
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  const px = new Uint8Array(4);
  stage.manualFrames = true;
  await new Promise((r) => requestAnimationFrame(r));
  for (let i = 0; i < 8; i++) stage.renderOnce(1 / 60);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const queries: WebGLQuery[] = [];
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) {
    const q = ext ? gl.createQuery() : null;
    if (ext && q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    stage.renderOnce(1 / 60);
    if (ext && q) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      queries.push(q);
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  const ms = (performance.now() - t0) / frames;
  let gpuMs: number | null = null;
  if (ext && queries.length) {
    for (let tries = 0; tries < 60; tries++) {
      await new Promise((r) => requestAnimationFrame(r));
      if (queries.every((q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE))) break;
    }
    if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      const times = queries.filter((q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)).map((q) => gl.getQueryParameter(q, gl.QUERY_RESULT) as number);
      if (times.length) {
        times.sort((a, b) => a - b);
        gpuMs = times[Math.floor(times.length / 2)] / 1e6;
      }
    }
    for (const q of queries) gl.deleteQuery(q);
  }
  stage.manualFrames = false;
  return { ms, gpuMs };
}

// --- automation API ---------------------------------------------------------
declare global {
  interface Window {
    __lab: {
      stage: Stage;
      ready: Promise<void>;
      archetypes(): string[];
      load(arch: string, seed: number, grade: number): Promise<BodySpec>;
      grid(archs: string[], seeds: number[], grade: number): Promise<void>;
      setReveal(t: number): void;
      setScale(s: number): void;
      frameMs(): number;
      /** Median GPU time per frame over `frames` synchronised frames (timer queries), and wall ms. */
      bench(frames?: number): Promise<{ ms: number; gpuMs: number | null }>;
      current(): BodySpec[];
      views(): BodyView[];
    };
  }
}

let resolveReady: () => void = () => {};
const ready = new Promise<void>((r) => (resolveReady = r));
window.__lab = {
  stage,
  ready,
  archetypes: () => [...defs.keys()],
  load: (a, s, g) => load(a, s, g as Grade),
  grid: (a, s, g) => loadGrid(a, s, g as Grade),
  setReveal: (t) => {
    revealAnim = null;
    reveal = t;
    applyTransforms();
    syncSliders();
  },
  setScale: (s) => {
    scale = s;
    applyTransforms();
    frame(false);
    syncSliders();
  },
  frameMs: avgFrameMs,
  bench,
  current: () => current.map((c) => c.spec),
  views: () => current.map((c) => c.view),
};

families = await loadAllFamilies();
for (const fam of families) for (const def of fam.archetypes) defs.set(def.id, { def, fam });
buildPanel();
const grid = search.get('grid');
if (grid) {
  await loadGrid(grid.split(','), (search.get('seeds') ?? '').split(',').filter(Boolean).map(Number), num('grade', 2) as Grade);
} else if (defs.size) {
  const arch = defs.has(search.get('arch') ?? '') ? search.get('arch')! : [...defs.keys()][0];
  await load(arch, num('seed', 1) >>> 0, num('grade', 2) as Grade);
}
resolveReady();
