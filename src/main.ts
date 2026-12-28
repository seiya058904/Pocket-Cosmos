import './ui/ui.css';
import { detectDefaultQuality, type QualityLevel } from './render/quality';
import { Flow } from './stage/Flow';
import { createFxKit } from './stage/fxKit';
import { GameSystemsKit } from './cosmos/gameKit';
import { createAudioKit } from './audio/audioKit';
import type { AudioKit, FxKit } from './stage/kits';
import { Stage } from './stage/Stage';
import { UI, type SettingsView, type UIHandlers } from './ui/UI';

function createStage(level: QualityLevel): Stage {
  try {
    // Let the renderer create the only WebGL context. A separate capability
    // probe also starts the GPU process and can exhaust the tab's context limit.
    return new Stage(document.getElementById('viewport')!, level);
  } catch (err) {
    document.getElementById('loader')?.remove();
    const msg = document.createElement('div');
    msg.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;text-align:center;color:#bac3d0;padding:24px';
    msg.textContent = '无法启动观星台。请开启硬件加速，使用支持 WebGL 2 的浏览器重试。';
    document.body.appendChild(msg);
    throw err;
  }
}

const SETTINGS_KEY = 'pocketcosmos.settings';

function loadSettings(): SettingsView {
  const search = new URLSearchParams(location.search);
  const q = search.get('quality');
  const base: SettingsView = { master: 0.8, music: 0.7, sfx: 0.9, quality: detectDefaultQuality(), quickShows: false };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<SettingsView>;
    if (typeof raw.master === 'number') base.master = raw.master;
    if (typeof raw.music === 'number') base.music = raw.music;
    if (typeof raw.sfx === 'number') base.sfx = raw.sfx;
    if (raw.quality === 'low' || raw.quality === 'medium' || raw.quality === 'high') base.quality = raw.quality;
    if (typeof raw.quickShows === 'boolean') base.quickShows = raw.quickShows;
  } catch {
    /* storage unavailable or corrupt: defaults */
  }
  if (q === 'low' || q === 'medium' || q === 'high') base.quality = q as QualityLevel;
  return base;
}

function saveSettings(s: SettingsView): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

const settings = loadSettings();
// Give the browser an opportunity to paint the loader before the graphics
// driver starts. A background tab may not receive animation frames.
if (!document.hidden) await new Promise<void>((resolve) => {
  const limit = window.setTimeout(resolve, 100);
  requestAnimationFrame(() => window.setTimeout(() => {
    window.clearTimeout(limit);
    resolve();
  }, 0));
});
const stage = createStage(settings.quality);
// Dev aid: preview another sky (?sky=<seed>).
const skySeed = Number(new URLSearchParams(location.search).get('sky'));
if (import.meta.env.DEV && Number.isFinite(skySeed) && skySeed > 0) stage.space.build(stage.renderer, stage.scene, skySeed, true);

const fx: FxKit = createFxKit(stage);
// Every sound is synthesized; calls are silent no-ops until the first user gesture.
const audio: AudioKit = createAudioKit();

let flow: Flow;
const handlers: UIHandlers = {
  onSelectTier: (t, dir) => flow.selectTier(t, dir),
  onOpenPod: () => void flow.openPod(),
  onCollect: () => flow.collect(),
  onSell: () => flow.sell(),
  onMuseum: (id) => flow.openMuseum(id),
  onCodex: () => ui.openCodex(game.codex()),
  onBack: () => flow.back(),
  onFindExhibit: () => flow.findExhibit(),
  onMuseumStep: (d) => flow.museumStep(d),
  onMuseumTakeOut: () => flow.takeOut(),
  onMuseumExplore: () => flow.exploreFromMuseum(),
  onExplore: () => flow.enterExplore(),
  onExploreExit: () => flow.exitExplore(),
  onExploreToggleView: () => flow.toggleExploreView(),
  onExploreToggleGuide: () => flow.toggleExploreGuide(),
  onExploreToggleLight: () => flow.toggleExploreLight(),
  onTogglePureView: () => flow.togglePureView(),
  onTour: () => flow.toggleTour(),
  onPhoto: () => flow.capturePhoto(),
  onMuseumSell: () => flow.sellInspected(),
  onMuseumPutBack: () => flow.putBack(),
  onFilter: (f) => flow.museumFilterChange(f),
  onToggleSound: () => {
    audio.unlock();
    audio.setMuted(!audio.muted());
    ui.setMuted(audio.muted());
  },
  onSkip: () => flow.hurry(),
  onSetting: (key, value) => {
    (settings as unknown as Record<string, unknown>)[key] = value;
    saveSettings(settings);
    flow.onSettingsChanged();
  },
  onExportSave: () => {
    const blob = new Blob([game.exportSave()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pocket-cosmos-${new Date().toISOString().replaceAll(':', '-')}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    ui.toast('存档已导出');
  },
  onRetrySave: () => game.retrySave(),
  onPreviewSave: (text) => game.previewImport(text),
  onImportSave: (text) => {
    const result = game.importSave(text);
    if (result === 'ok') {
      location.reload();
      return null;
    }
    return result === 'storage' ? '无法保存导入进度，当前进度已保留' : '无法读取这个存档文件';
  },
  onResetSave: () => {
    if (game.resetSave()) location.reload();
    else ui.toast('无法重置存档，当前进度已保留');
  },
  getSettings: () => settings,
};
const ui = new UI(document.getElementById('ui')!, handlers);
// The game model loads the catalog and the local save (the loader stays up meanwhile).
const game = await GameSystemsKit.create(status => ui.setSaveStatus(status));
ui.setMuted(audio.muted());
audio.setVolumes(settings.master, settings.music, settings.sfx);
flow = new Flow(stage, ui, game, fx, audio, settings);

// Scene actions already play their own confirmation, navigation or glass cue.
// Avoid stacking a second attack on the same gesture.
let lastTap = -Infinity;
document.addEventListener('click', (e) => {
  const button = (e.target as Element | null)?.closest?.('button');
  if (!button || button.disabled) return;
  audio.unlock();
  if (button.closest('.actions, .explore-row, .explore-hud, .museum-actions, .pod-picker, .cancel-flight, .back-link')) return;
  if (e.timeStamp - lastTap < 60) return;
  lastTap = e.timeStamp;
  audio.ui('tap');
});

stage.start();
void flow.start().then(() => {
  document.getElementById('loader')?.classList.add('done');
  document.body.classList.add('ready');
  window.setTimeout(() => document.getElementById('loader')?.remove(), 550);
});

// Offline support in production builds. A new version installs in the background and takes over
// on the next launch (never mid-session, so lazy chunks always match the running build).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const registerServiceWorker = () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker registration failed', err));
  };
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
}

declare global {
  interface Window {
    __pc?: { stage: Stage; ui: UI; flow: Flow; game: GameSystemsKit };
  }
}
window.__pc = { stage, ui, flow, game };
