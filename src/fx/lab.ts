/**
 * FX lab: the pod, stardust and glass orb on the real Stage, with sliders, auto plays of the
 * ceremonies and `window.__fx` for automation.
 *
 * URL: fx-lab.html?mode=pod|dust|orb|museum|seq|empty&tier=0..3&charge=&open=&depart=&hint=0..4&hintS=
 *      &grade=0..4&burst=&disc=&condense=&dissolve=&stream=&form=&orbOpen=&fill=0.33&body=planet|sphere
 *      &stand=1&t=<frozen time>&q=low|medium|high&ui=0
 */
import * as THREE from 'three';
import '../ui/palette.css';
import type { BodyView } from '../bodies/BodyView';
import { loadFamily } from '../cosmos/archetypes';
import { buildSpec } from '../cosmos/buildSpec';
import type { QualityLevel } from '../render/quality';
import { Stage } from '../stage/Stage';
import { GlassOrb, OrbStand } from './GlassOrb';
import { gradeAccent } from './palette';
import { POD_TIER_NAMES, Pod, type PodTier } from './Pod';
import { Stardust } from './Stardust';
import { birthPlan, sampleBirth, sellPlan, type BirthPlan, type BirthSample, type SellPlan } from './timeline';

type Mode = 'pod' | 'dust' | 'orb' | 'museum' | 'seq' | 'empty';
const MODES: readonly Mode[] = ['pod', 'dust', 'orb', 'museum', 'seq', 'empty'];
const GRADE_NAMES = ['凡品 0', '良品 1', '珍品 2', '绝品 3', '孤品 4'];

const search = new URLSearchParams(location.search);
const num = (k: string, d: number) => (search.has(k) && Number.isFinite(Number(search.get(k))) ? Number(search.get(k)) : d);
const quality = (['low', 'medium', 'high'].includes(search.get('q') ?? '') ? search.get('q') : 'high') as QualityLevel;

const stage = new Stage(document.getElementById('viewport')!, quality);
stage.start();

interface Params {
  mode: Mode;
  tier: number;
  charge: number;
  open: number;
  depart: number;
  hint: number;
  hintS: number;
  grade: number;
  burst: number;
  disc: number;
  condense: number;
  dissolve: number;
  stream: number;
  form: number;
  orbOpen: number;
  /** Orb diameter as a fraction of the screen height (orb mode). */
  fill: number;
  body: 'planet' | 'sphere';
  stand: number;
}

const P: Params = {
  mode: (MODES as readonly string[]).includes(search.get('mode') ?? '') ? (search.get('mode') as Mode) : 'pod',
  tier: num('tier', 0),
  charge: num('charge', 0),
  open: num('open', 0),
  depart: num('depart', 0),
  hint: num('hint', 2),
  hintS: num('hintS', 0),
  grade: num('grade', 2),
  burst: num('burst', 0),
  disc: num('disc', 0),
  condense: num('condense', 0),
  dissolve: num('dissolve', 0),
  stream: num('stream', 0),
  form: num('form', 1),
  orbOpen: num('orbOpen', 0),
  fill: num('fill', 0.33),
  body: search.get('body') === 'sphere' ? 'sphere' : 'planet',
  stand: num('stand', 1),
};
let frozen: number | null = search.has('t') ? num('t', 0) : null;

// --- effect objects ------------------------------------------------------------------------
const podHolder = new THREE.Group();
const dustHolder = new THREE.Group();
const pod = new Pod(P.tier as PodTier, { quality });
const dust = new Stardust({ quality });
dust.autoTime = false;
const orb = new GlassOrb(stage.post.glassUniforms, { radius: 1.3 });
const stand = new OrbStand({ radius: 1.3 });
orb.setKeyLight(stage.sunDir, stage.sunColor);
podHolder.add(pod.group);
dustHolder.add(dust.object);
stage.scene.add(podHolder, dustHolder, orb.group, stand.group);

let body: BodyView | null = null;
let ball: THREE.Mesh | null = null;
let bodyToken = 0;
const museum: Array<{ orb: GlassOrb; stand: OrbStand; ball: THREE.Mesh }> = [];
const museumGroup = new THREE.Group();
stage.scene.add(museumGroup);

function makeBall(color: THREE.ColorRepresentation, radius: number): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.SphereGeometry(radius, 64, 40),
    new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.0 }),
  );
}

function disposeBall(m: THREE.Mesh | null): void {
  if (!m) return;
  m.removeFromParent();
  m.geometry.dispose();
  (m.material as THREE.Material).dispose();
}

/** The body inside the hero orb: a real terrestrial planet, or a plain sphere if that fails. */
async function ensureBody(): Promise<void> {
  if (P.body === 'sphere') {
    if (body) {
      stage.removeBody(body);
      body = null;
    }
    if (!ball) {
      ball = makeBall('#4f86c6', 1);
      stage.scene.add(ball);
    }
    return;
  }
  disposeBall(ball);
  ball = null;
  if (body) return;
  const token = ++bodyToken;
  try {
    const fam = await loadFamily('terrestrial');
    const def = fam.archetypes.find((a) => a.id === 'verdant') ?? fam.archetypes[0];
    const view = fam.createView(buildSpec(def, num('seed', 3), 2), { quality: 'high', role: 'hero' });
    if (token !== bodyToken) {
      view.dispose();
      return;
    }
    stage.addBody(view, true);
    body = view;
    await view.ready;
  } catch (err) {
    console.warn('[fx-lab] planet failed, using a sphere', err);
    P.body = 'sphere';
    await ensureBody();
  }
}

function bodyExtent(): number {
  return body ? body.extent : 1.0;
}

function buildMuseum(): void {
  if (museum.length) return;
  const colors = ['#5d8fd0', '#c98d5a', '#7fb07a', '#b05f6a', '#d9d2c0', '#6aa8a8', '#8f78c8', '#d8a64a', '#58657a', '#a8c7e8', '#c46f3e'];
  const n = colors.length;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.95;
    const z = -Math.pow(Math.abs(x) * 0.32, 2) * 1.4;
    const r = 0.3;
    const o = new GlassOrb(stage.post.glassUniforms, { radius: r, detail: 'museum', seed: i + 1 });
    o.setKeyLight(stage.sunDir, stage.sunColor);
    const s = new OrbStand({ radius: r, detail: 'museum' });
    const b = makeBall(colors[i], r * 0.78);
    for (const obj of [o.group, s.group, b]) {
      obj.position.set(x, 0, z);
      museumGroup.add(obj);
    }
    museum.push({ orb: o, stand: s, ball: b });
  }
}

// --- camera -----------------------------------------------------------------------------------
function setCamera(target: THREE.Vector3, dist: number, elev: number, az = 0): void {
  const c = stage.controls;
  c.target.copy(target);
  stage.camera.position.set(
    target.x + Math.sin(az) * Math.cos(elev) * dist,
    target.y + Math.sin(elev) * dist,
    target.z + Math.cos(az) * Math.cos(elev) * dist,
  );
  stage.camera.lookAt(target);
  c.minDistance = 0.3;
  c.maxDistance = Math.max(30, dist * 4);
}

function orbRadius(): number {
  return bodyExtent() * 1.12;
}

function frameCamera(): void {
  const tanHalf = Math.tan((stage.fov * Math.PI) / 360);
  switch (P.mode) {
    case 'pod':
      setCamera(new THREE.Vector3(0, 0.02, 0), 3.5, 0.2);
      break;
    case 'dust':
      setCamera(new THREE.Vector3(0, 0, 0), 8.6, 0.42);
      break;
    case 'orb':
      setCamera(new THREE.Vector3(0, 0, 0), orbRadius() / (tanHalf * Math.max(0.05, P.fill)), 0.12);
      break;
    case 'museum':
      setCamera(new THREE.Vector3(0, -0.05, -0.4), 8.4, 0.1);
      break;
    case 'seq':
      setCamera(new THREE.Vector3(0, 0.1, 0), 8.2, 0.34);
      break;
    case 'empty':
      setCamera(new THREE.Vector3(0, 0, 0), 6, 0.2);
      break;
  }
}

// --- applying parameters ----------------------------------------------------------------------
let playing: { kind: 'birth' | 'sell' | 'seal' | 'unseal' | 'seq'; t0: number; plan?: BirthPlan; sell?: SellPlan; resolve: () => void } | null = null;
const sample: Partial<BirthSample> = {};

function applyParams(): void {
  pod.setTier(Math.max(0, Math.min(3, Math.round(P.tier))) as PodTier);
  pod.setCharge(P.charge);
  pod.setOpen(P.open);
  pod.setDepart(P.depart);
  pod.setGradeHint(P.hint, P.hintS);
  dust.setGrade(P.grade);
  dust.setPhases({ burst: P.burst, disc: P.disc, condense: P.condense, dissolve: P.dissolve, stream: P.stream });
  orb.setForm(P.form);
  orb.setOpen(P.orbOpen);
  orb.setAccent(gradeAccent(P.grade), 0.35);
}

async function setMode(m: Mode): Promise<void> {
  P.mode = m;
  const usesBody = m === 'orb' || m === 'seq';
  if (usesBody) await ensureBody();
  if (m === 'museum') buildMuseum();
  podHolder.visible = m === 'pod' || m === 'seq';
  dustHolder.visible = m === 'pod' || m === 'dust' || m === 'seq';
  orb.group.visible = m === 'orb' || m === 'seq';
  stand.group.visible = m === 'orb' && P.stand > 0;
  museumGroup.visible = m === 'museum';
  if (body) {
    body.setReveal(m === 'orb' ? 1 : 0);
    body.root.visible = m === 'orb';
  }
  if (ball) ball.visible = m === 'orb';
  const R = orbRadius();
  orb.setRadius(R);
  stand.setRadius(R);
  dust.setRadius(m === 'seq' ? 1 : 1);
  frameCamera();
  syncPanel();
}

// --- the stream target sits just in front of the camera, under a mock balance -----------------
const balanceEl = document.getElementById('balance')!;
const BALANCE_NDC = new THREE.Vector2(0.64, 0.8);
const tmpV = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const bend = new THREE.Vector3();
function updateStreamTarget(): void {
  const cam = stage.camera;
  cam.updateMatrixWorld();
  tmpV.set(BALANCE_NDC.x, BALANCE_NDC.y - 0.07, 0.5).unproject(cam);
  tmpDir.copy(tmpV).sub(cam.position).normalize();
  tmpV.copy(cam.position).addScaledVector(tmpDir, 2.4);
  bend.set(0, 1, 0).applyQuaternion(cam.quaternion).multiplyScalar(0.9);
  dust.setStreamTarget(tmpV, bend);
  const vp = stage.viewport;
  const sell = dust.phases.dissolve > 0 || dust.phases.stream > 0;
  balanceEl.style.display = sell && dustHolder.visible ? 'block' : 'none';
  balanceEl.style.left = `${((BALANCE_NDC.x + 1) / 2) * vp.width}px`;
  balanceEl.style.top = `${((1 - BALANCE_NDC.y) / 2) * vp.height}px`;
  const gained = Math.round(4860 * dust.arrivedFraction(dust.phases.stream));
  balanceEl.textContent = `✦ ${(12480 + gained).toLocaleString('en-US')}`;
}

// --- per-frame --------------------------------------------------------------------------------
const frameTimes: number[] = [];
let lastT = performance.now();

function runPlayback(clock: number): void {
  if (!playing) return;
  const t = clock - playing.t0;
  if (playing.kind === 'birth' || playing.kind === 'seq') {
    const plan = playing.plan!;
    const s = sampleBirth(plan, t, sample);
    P.charge = s.charge;
    P.open = s.open;
    P.depart = s.depart;
    P.hint = P.grade;
    P.hintS = s.hint;
    P.burst = s.burst;
    P.disc = s.disc;
    P.condense = s.condense;
    P.dissolve = 0;
    P.stream = 0;
    dust.setOpacity(s.dustOpacity);
    stage.post.transition.fade = s.darkness;
    // The swirl clock starts with the burst so the sequence is scrubbable.
    dust.setTime(Math.max(0, t - plan.burst.start));
    if (playing.kind === 'seq') {
      if (body) {
        // Families may draw a protobody at reveal 0; keep it hidden until its segment starts.
        body.setReveal(s.reveal);
        body.root.visible = s.reveal > 0.001;
      }
      if (ball) ball.visible = s.reveal > 0.001;
      const sealStart = plan.duration + 0.5;
      P.form = Math.min(1, Math.max(0, (t - sealStart) / 3.2));
      orb.group.visible = t > sealStart;
      if (t > sealStart + 4.2) finishPlayback();
    } else if (t > plan.duration + 0.3) finishPlayback();
  } else if (playing.kind === 'sell') {
    const sp = playing.sell!;
    P.dissolve = Math.min(1, Math.max(0, (t - sp.dissolve.start) / (sp.dissolve.end - sp.dissolve.start)));
    P.stream = Math.min(1, Math.max(0, (t - sp.stream.start) / (sp.stream.end - sp.stream.start)));
    dust.setTime(t);
    if (t > sp.duration + 0.4) finishPlayback();
  } else if (playing.kind === 'seal') {
    P.form = Math.min(1, t / 3.2);
    P.orbOpen = 0;
    if (t > 3.6) finishPlayback();
  } else if (playing.kind === 'unseal') {
    P.orbOpen = Math.min(1, t / 2.2);
    if (t > 2.6) finishPlayback();
  }
  applyParams();
  syncPanel();
}

function finishPlayback(): void {
  const p = playing;
  playing = null;
  stage.post.transition.fade = 0;
  dust.setOpacity(1);
  p?.resolve();
}

function startPlayback(kind: 'birth' | 'sell' | 'seal' | 'unseal' | 'seq', seekTo?: number): Promise<void> {
  playing?.resolve();
  return new Promise<void>((resolve) => {
    const t0 = seekTo !== undefined ? 0 : (frozen ?? stage.elapsed);
    playing = { kind, t0, resolve };
    if (kind === 'birth' || kind === 'seq') {
      playing.plan = birthPlan(P.grade);
      P.form = kind === 'seq' ? 0 : P.form;
      dust.setSellCenter(new THREE.Vector3());
    }
    if (kind === 'sell') {
      P.burst = P.disc = P.condense = 0;
      playing.sell = sellPlan(dust.streamArrivals());
    }
    if (kind === 'seal') P.form = 0;
    if (kind === 'unseal') P.form = 1;
    // Seeking freezes the clock at that point of the ceremony (deterministic frames).
    frozen = seekTo !== undefined ? seekTo : null;
  });
}

stage.animated.add({
  update(time: number) {
    const now = performance.now();
    frameTimes.push(now - lastT);
    lastT = now;
    if (frameTimes.length > 120) frameTimes.shift();
    const clock = frozen ?? time;
    runPlayback(clock);
    pod.update(clock);
    orb.update(clock);
    for (const m of museum) m.orb.update(clock);
    if (!playing) dust.setTime(clock);
    pod.coreWorldPosition(tmpV);
    dust.setOrigin(dustHolder.worldToLocal(tmpV));
    updateStreamTarget();
    const glass = (orb.group.visible && orb.visible) || (museumGroup.visible && museum.some((m) => m.orb.visible));
    stage.setGlassVisible(glass);
  },
});

function frameMs(): number {
  if (!frameTimes.length) return 0;
  const s = [...frameTimes].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

const info = document.getElementById('info')!;
window.setInterval(() => {
  const r = stage.renderer.info.render;
  info.textContent = `${P.mode} · ${frameMs().toFixed(1)} ms/frame · ${r.calls} calls · ${(r.triangles / 1000).toFixed(0)}k tris · ${dust.count} dust`;
}, 1000);

// --- panel ------------------------------------------------------------------------------------
const panel = document.getElementById('panel')!;
if (search.get('ui') === '0') panel.classList.add('hidden');
const syncers: Array<() => void> = [];
function syncPanel(): void {
  for (const s of syncers) s();
}

function slider(parent: HTMLElement, label: string, key: keyof Params, min = 0, max = 1, step = 0.001, after?: () => void): void {
  const row = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: String(step) });
  const out = document.createElement('output');
  const sync = () => {
    const v = P[key] as number;
    input.value = String(v);
    out.textContent = v.toFixed(2);
  };
  input.oninput = () => {
    (P[key] as number) = Number(input.value);
    out.textContent = Number(input.value).toFixed(2);
    applyParams();
    after?.();
  };
  row.append(label, input, out);
  parent.append(row);
  syncers.push(sync);
  sync();
}

function select(parent: HTMLElement, label: string, options: string[], get: () => number | string, set: (v: string) => void): void {
  const row = document.createElement('label');
  row.className = 'pick';
  const sel = document.createElement('select');
  options.forEach((o, i) => sel.add(new Option(o, String(i))));
  sel.onchange = () => set(sel.value);
  row.append(label, sel);
  parent.append(row);
  syncers.push(() => {
    sel.value = String(get());
  });
}

function buttons(parent: HTMLElement, list: Array<[string, () => void]>): void {
  const row = document.createElement('div');
  row.className = 'row';
  for (const [text, fn] of list) row.append(Object.assign(document.createElement('button'), { textContent: text, onclick: fn }));
  parent.append(row);
}

function section(title: string, modes: Mode[]): HTMLElement {
  const s = document.createElement('section');
  const h = document.createElement('h3');
  h.textContent = title;
  s.append(h);
  panel.append(s);
  syncers.push(() => s.classList.toggle('off', !modes.includes(P.mode)));
  return s;
}

function buildPanel(): void {
  const top = section('FX lab', [...MODES]);
  const modeRow = document.createElement('label');
  modeRow.className = 'pick';
  const modeSel = document.createElement('select');
  for (const m of MODES) modeSel.add(new Option(m, m));
  modeSel.onchange = () => void setMode(modeSel.value as Mode);
  modeRow.append('mode', modeSel);
  top.append(modeRow);
  syncers.push(() => {
    modeSel.value = P.mode;
  });
  const timeRow = document.createElement('label');
  timeRow.className = 'pick';
  const freeze = Object.assign(document.createElement('input'), { type: 'checkbox' });
  freeze.onchange = () => {
    frozen = freeze.checked ? stage.elapsed : null;
  };
  timeRow.append('freeze time', freeze);
  top.append(timeRow);
  syncers.push(() => {
    freeze.checked = frozen !== null;
  });

  const ps = section('探索舱 pod', ['pod', 'seq']);
  select(ps, 'tier', POD_TIER_NAMES.map((n, i) => `${n} ${i}`), () => P.tier, (v) => {
    P.tier = Number(v);
    applyParams();
  });
  slider(ps, 'charge', 'charge');
  slider(ps, 'open', 'open');
  slider(ps, 'depart', 'depart');
  select(ps, 'hint', GRADE_NAMES, () => P.hint, (v) => {
    P.hint = Number(v);
    applyParams();
  });
  slider(ps, 'hint str', 'hintS');
  buttons(ps, [
    ['auto play ▷', () => void startPlayback('birth')],
    ['reset', () => {
      playing = null;
      Object.assign(P, { charge: 0, open: 0, depart: 0, hintS: 0, burst: 0, disc: 0, condense: 0, dissolve: 0, stream: 0 });
      applyParams();
      syncPanel();
    }],
  ]);

  const ds = section('星尘 stardust', ['pod', 'dust', 'seq']);
  select(ds, 'grade', GRADE_NAMES, () => P.grade, (v) => {
    P.grade = Number(v);
    applyParams();
  });
  slider(ds, 'burst', 'burst');
  slider(ds, 'disc', 'disc');
  slider(ds, 'condense', 'condense');
  slider(ds, 'dissolve', 'dissolve');
  slider(ds, 'stream', 'stream');
  buttons(ds, [
    ['birth ▷', () => void startPlayback('birth')],
    ['sell ▷', () => void startPlayback('sell')],
  ]);

  const os = section('玻璃球 orb', ['orb', 'museum', 'seq']);
  slider(os, 'form', 'form');
  slider(os, 'open', 'orbOpen');
  slider(os, 'size', 'fill', 0.08, 0.95, 0.01, frameCamera);
  select(os, 'body', ['planet', 'sphere'], () => (P.body === 'planet' ? 0 : 1), (v) => {
    P.body = v === '0' ? 'planet' : 'sphere';
    void setMode(P.mode);
  });
  buttons(os, [
    ['seal ▷', () => void startPlayback('seal')],
    ['take out ▷', () => void startPlayback('unseal')],
    ['stand', () => {
      P.stand = P.stand > 0 ? 0 : 1;
      stand.group.visible = P.mode === 'orb' && P.stand > 0;
    }],
  ]);
  const ss = section('sequence', ['seq']);
  buttons(ss, [['play birth + seal ▷', () => void startPlayback('seq')]]);
}

// --- automation -------------------------------------------------------------------------------
interface BenchResult {
  /** Wall time per frame with the GPU synchronised every frame (ms). */
  ms: number;
  /** GPU time per frame from timer queries, when available (ms). */
  gpuMs: number | null;
}

async function bench(frames = 60): Promise<BenchResult> {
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

declare global {
  interface Window {
    __fx: {
      stage: Stage;
      ready: Promise<void>;
      pod: Pod;
      dust: Stardust;
      orb: GlassOrb;
      stand: OrbStand;
      state(): Params;
      /** Apply parameters (switches mode first when `mode` is given; awaits the body load). */
      set(p: Partial<Params>): Promise<void>;
      /** Freeze the effect clock at t seconds (null = live). */
      freeze(t: number | null): void;
      /** Auto plays; each resolves when finished. */
      play(kind?: 'birth' | 'sell' | 'seal' | 'unseal' | 'seq'): Promise<void>;
      /** Jump to t seconds into a ceremony and hold there (scrub with repeated calls). */
      seek(kind: 'birth' | 'sell' | 'seal' | 'unseal' | 'seq', t: number): Promise<void>;
      frameMs(): number;
      bench(frames?: number): Promise<BenchResult>;
      /** Wait until every shader in view has compiled and a few frames have been drawn. */
      settle(frames?: number): Promise<void>;
    };
  }
}

let resolveReady: () => void = () => {};
const ready = new Promise<void>((r) => (resolveReady = r));
window.__fx = {
  stage,
  ready,
  pod,
  dust,
  orb,
  stand,
  state: () => ({ ...P }),
  async set(p) {
    playing = null;
    const modeChanged = p.mode !== undefined && p.mode !== P.mode;
    const bodyChanged = p.body !== undefined && p.body !== P.body;
    Object.assign(P, p);
    applyParams();
    if (modeChanged || bodyChanged || p.fill !== undefined || p.stand !== undefined) await setMode(P.mode);
    syncPanel();
  },
  freeze(t) {
    frozen = t;
  },
  play: (kind = 'birth') => startPlayback(kind),
  async seek(kind, t) {
    if (!playing || playing.kind !== kind) void startPlayback(kind, t);
    else frozen = t;
    await window.__fx.settle(3);
  },
  frameMs,
  bench,
  async settle(frames = 6) {
    for (let i = 0; i < frames; i++) await new Promise((r) => requestAnimationFrame(r));
  },
};

buildPanel();
applyParams();
await setMode(P.mode);
await window.__fx.settle(4);
resolveReady();
