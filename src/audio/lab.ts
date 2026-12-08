/**
 * Audio lab (audio-lab.html): every sound per grade, every mood, the game's sequences in real
 * time, the mix, and the offline QA table. `window.audioLab` exposes the QA for automation.
 */
import { AudioEngine, type Grade, type Mood, type UiSound, type VolumeKind } from './AudioEngine';
import { birthSequence, cases, longSession, runQa, sealSequence, sellSequence, type Metrics, type Script, type SessionReport } from './qa';
import { birthPlan } from '../fx/timeline';

const engine = AudioEngine.shared();
const G: Grade[] = [0, 1, 2, 3, 4];
const GRADE = ['凡品', '良品', '珍品', '绝品', '孤品'];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const controls = $('controls');

function section(title: string): HTMLElement {
  const s = document.createElement('section');
  const h = document.createElement('h2');
  h.textContent = title;
  s.append(h);
  controls.append(s);
  return s;
}

function row(parent: HTMLElement, label: string, items: [string, () => void][]): HTMLElement {
  const r = document.createElement('div');
  r.className = 'row';
  if (label) {
    const l = document.createElement('span');
    l.textContent = label;
    r.append(l);
  }
  for (const [text, fn] of items) {
    const b = document.createElement('button');
    b.textContent = text;
    b.addEventListener('click', () => {
      engine.unlock();
      fn();
    });
    r.append(b);
  }
  parent.append(r);
  return r;
}

const perGrade = (fn: (g: Grade) => void): [string, () => void][] => G.map((g) => [GRADE[g], () => fn(g)]);

/** Run a sequence script in real time. */
function play(script: Script): void {
  script(engine, (t, fn) => window.setTimeout(fn, t * 1000));
}

// ------------------------------------------------------------------ mix

const mix = section('Mix');
for (const kind of ['master', 'music', 'sfx'] as VolumeKind[]) {
  const l = document.createElement('label');
  l.className = 'slider';
  const name = document.createElement('span');
  name.textContent = kind;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0';
  input.max = '1';
  input.step = '0.01';
  input.value = String(engine.getVolume(kind));
  const out = document.createElement('output');
  out.textContent = input.value;
  input.addEventListener('input', () => {
    engine.setVolume(kind, Number(input.value));
    out.textContent = Number(input.value).toFixed(2);
  });
  l.append(name, input, out);
  mix.append(l);
}
const muteRow = row(mix, '', [['静音', () => {}]]);
const muteBtn = muteRow.querySelector('button')!;
const syncMute = () => muteBtn.classList.toggle('on', engine.isMuted());
muteBtn.addEventListener('click', () => {
  engine.setMuted(!engine.isMuted());
  syncMute();
});
syncMute();
row(mix, 'timing', [
  ['×1', () => engine.setTimeScale(1)],
  ['×2 简洁', () => engine.setTimeScale(2)],
  ['hurry', () => {
    engine.setTimeScale(3.2);
    engine.hurry();
  }],
]);

// ------------------------------------------------------------------ music

const music = section('Music');
row(music, 'mood', (['observatory', 'birth', 'appraisal', 'museum', 'explore', 'silence'] as Mood[]).map((m) => [m, () => engine.setMood(m)]));
row(music, '', [['resolve()', () => engine.resolve()]]);

const seq = section('Sequences (as the game calls them)');
row(seq, 'birth', perGrade((g) => play(birthSequence(g).script)));
row(seq, '', [
  ['seal into glass', () => play(sealSequence)],
  ['sell', () => play(sellSequence)],
]);

// ------------------------------------------------------------------ effects

const ui = section('UI');
row(ui, '', (['tap', 'hover', 'toggle', 'back', 'confirm', 'error', 'notification'] as UiSound[]).map((k) => [k, () => engine.ui(k)]));

const pod = section('Pod');
row(pod, 'charge', perGrade((g) => engine.podCharge(birthPlan(g).charge.end, g)));
row(pod, '', [['unlock', () => engine.podUnlock()]]);
row(pod, 'bloom', perGrade((g) => {
  engine.lastGrade = g;
  engine.podBloom();
}));

const dust = section('Stardust');
row(dust, '', [
  ['swirl 3.2 s', () => engine.dustSwirl(3.2)],
  ['condense 2.4 s', () => engine.dustCondense(2.4)],
  ['condense → ignite', () => play((e, at) => {
    at(0, () => e.dustCondense(2.4));
    at(2.4 * 0.8, () => e.ignite(e.lastGrade));
  })],
]);

const birth = section('Birth');
row(birth, 'ignite', perGrade((g) => engine.ignite(g)));
row(birth, '', [['cool 4.5 s', () => engine.cool(4.5)]]);
row(birth, 'stinger', perGrade((g) => engine.stinger(g)));

const appraisal = section('Appraisal');
let tickIndex = 0;
row(appraisal, '', [
  ['scan 2.6 s', () => engine.scan(2.6)],
  ['tick ×8', () => play((e, at) => { for (let i = 0; i < 8; i++) at(i * 0.37, () => e.tick(i)); })],
  ['tick +1', () => engine.tick(tickIndex++ % 10)],
  ['count ticks', () => play((e, at) => { for (let i = 0; i < 24; i++) at(i * 0.046, () => e.countTick()); })],
  ['count 1.1 s', () => engine.count(1.1)],
]);
row(appraisal, 'seal', perGrade((g) => engine.seal(g)));

const glass = section('Glass');
row(glass, '', [
  ['trace 1 s', () => engine.glassTrace(1)],
  ['grow 1.4 s', () => engine.glassGrow(1.4)],
  ['chime', () => engine.glassChime()],
  ['place', () => engine.orbPlace()],
]);

const sell = section('Sell');
let coinIndex = 0;
row(sell, '', [
  ['dissolve 3.6 s', () => engine.dissolve(3.6)],
  ['coins ×14', () => play((e, at) => { for (let i = 0; i < 14; i++) at(i * 0.115, () => e.coin(i)); })],
  ['coins 40/s', () => play((e, at) => { for (let i = 0; i < 60; i++) at(i * 0.025, () => e.coin(i)); })],
  ['coin', () => engine.coin(coinIndex++)],
  ['payout end', () => engine.payoutEnd()],
]);

const cam = section('Camera · Museum · Progress');
row(cam, 'whoosh', [
  ['0.3', () => engine.whoosh(0.3, 2)],
  ['0.6', () => engine.whoosh(0.6, 2.4)],
  ['1.0', () => engine.whoosh(1, 2)],
]);
row(cam, 'museum', [
  ['enter', () => engine.museumEnter()],
  ['exit', () => engine.museumExit()],
  ['orb focus', () => engine.orbFocus()],
]);
row(cam, 'progress', [
  ['tier fanfare', () => engine.unlockFanfare()],
  ['milestone', () => engine.milestone()],
]);

// ------------------------------------------------------------------ status

const status = $('status');
window.setInterval(() => {
  if (!engine.unlocked) return;
  const s = engine.stats();
  const st = (engine.context as AudioContext).state;
  status.textContent = `${st} · mood ${s.mood} · nodes ${s.liveNodes} (+${s.staticNodes} static) · voices ${s.voices} · groups ${s.groups} · layers ${s.layers}`;
}, 250);

// ------------------------------------------------------------------ QA

const COLS: [keyof Metrics, string, (v: number) => string][] = [
  ['peakDb', 'peak dB', (v) => v.toFixed(1)],
  ['rmsDb', 'rms dB', (v) => v.toFixed(1)],
  ['momentaryDb', 'mom dB', (v) => v.toFixed(1)],
  ['lufsM', 'LUFS-M', (v) => v.toFixed(1)],
  ['activeS', 'active s', (v) => v.toFixed(2)],
  ['bodyS', 'body s', (v) => v.toFixed(2)],
  ['nan', 'NaN', String],
  ['clip', 'clip', String],
  ['dcDb', 'DC dB', (v) => (v < -199 ? '−∞' : v.toFixed(0))],
  ['clicks', 'clicks', String],
  ['clickRatio', 'jump×', (v) => v.toFixed(1)],
  ['endDb', 'end dB', (v) => (v < -199 ? '−∞' : v.toFixed(0))],
  ['nodesPeak', 'nodes↑', String],
  ['nodesEnd', 'nodes end', String],
  ['voicesPeak', 'voices↑', String],
  ['renderMs', 'ms', (v) => v.toFixed(0)],
];

const table = $<HTMLTableElement>('qaTable');
const qaStatus = $('qaStatus');
let results: Metrics[] = [];
let session: SessionReport | null = null;

function header(): void {
  table.innerHTML = '';
  const tr = table.insertRow();
  for (const h of ['case', 'group', ...COLS.map((c) => c[1])]) {
    const th = document.createElement('th');
    th.textContent = h;
    tr.append(th);
  }
}

function addRow(m: Metrics): void {
  const tr = table.insertRow();
  tr.insertCell().textContent = m.name;
  tr.insertCell().textContent = m.group;
  for (const [key, , fmt] of COLS) {
    const td = tr.insertCell();
    const v = m[key] as number;
    td.textContent = fmt(v);
    if ((key === 'nan' || key === 'clip' || key === 'clicks') && v > 0) td.className = 'bad';
    if (key === 'peakDb' && v > -3) td.className = 'warn';
    if (key === 'dcDb' && v > -60) td.className = 'warn';
  }
}

async function runAll(): Promise<Metrics[]> {
  header();
  results = [];
  const total = cases().length;
  qaStatus.textContent = `rendering 0 / ${total}…`;
  const t0 = performance.now();
  results = await runQa(undefined, (m) => {
    addRow(m);
    qaStatus.textContent = `rendering ${results.length + 1} / ${total}…`;
  });
  qaStatus.textContent = `${results.length} cases in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
  return results;
}

async function runSession(): Promise<SessionReport> {
  $('sessionOut').textContent = 'rendering 72 s session…';
  session = await longSession();
  const { metrics, ...rest } = session;
  $('sessionOut').textContent = JSON.stringify(rest) + '\n' + JSON.stringify(metrics);
  return session;
}

$('runQa').addEventListener('click', () => void runAll());
$('runSession').addEventListener('click', () => void runSession());
$('copyJson').addEventListener('click', () => void navigator.clipboard?.writeText(JSON.stringify({ results, session }, null, 1)));

declare global {
  interface Window {
    audioLab: {
      engine: AudioEngine;
      runAll: () => Promise<Metrics[]>;
      runSession: () => Promise<SessionReport>;
      runQa: typeof runQa;
    };
  }
}
window.audioLab = { engine, runAll, runSession, runQa };
