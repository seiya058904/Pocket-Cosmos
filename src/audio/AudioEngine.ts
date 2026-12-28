/**
 * The synthesized sound world of Pocket Cosmos: every sound is generated with WebAudio, nothing
 * is loaded. One engine owns the context, the mix (music / ambience / sfx / ui buses → master →
 * glue compressor → soft limiter), one shared space reverb, the generative music and every
 * sound effect. See docs/AUDIO.md.
 *
 * Before the first user gesture the live graph is dormant and sound calls are silent. Pass
 * `{ context }` (e.g. an OfflineAudioContext) to render deterministically for tests; then call
 * `pump()` as rendering advances.
 */
import { makeNoise, makeSpaceIR, softLimitCurve, type NoiseColor } from './impulse';
import type { FlightAudioState } from '../explore/types';
import type { Subject } from './motif';
import { MoodLayer, MOODS } from './music';
import * as fx from './sfx';
import { clamp, Voice, type Dest, type VoiceOpts } from './synth';

/** Context rate of the live engine; prepare() computes its buffers at this rate. */
const PREPARED_RATE = 48000;
const REVERB_SECONDS = 5.2;

export type Mood = 'observatory' | 'birth' | 'appraisal' | 'museum' | 'explore' | 'silence';
export type BusName = 'music' | 'ambience' | 'sfx' | 'ui';
export type UiSound = 'tap' | 'hover' | 'toggle' | 'back' | 'confirm' | 'error' | 'notification';
export type VolumeKind = 'master' | 'music' | 'sfx';
export type Grade = 0 | 1 | 2 | 3 | 4;

export type FlightAudioParams = FlightAudioState;

export interface AudioSettings {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

export interface EngineOptions {
  /** Render into this context instead of creating a live one (tests, offline). */
  context?: BaseAudioContext;
  /** Seed for every random choice (music walk, grain scatter, IR). Default: random per session. */
  seed?: number;
  /** Persist settings in localStorage (default: true unless a context is injected). */
  persist?: boolean;
  /** Listen for gestures and page visibility (default: true unless a context is injected). */
  listen?: boolean;
}

export interface EngineStats {
  liveNodes: number;
  staticNodes: number;
  voices: number;
  groups: number;
  layers: number;
  mood: Mood;
}

interface Group {
  id: number;
  kind: string;
  owner: object | null;
  voices: Voice[];
}

interface Graph {
  buses: Record<BusName, { dry: GainNode; wet: GainNode }>;
  bedDuck: GainNode[];
  bedVis: GainNode[];
  reverbDuck: GainNode;
  master: GainNode;
  noise: Record<NoiseColor, AudioBuffer>;
}

interface FlightRig {
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  engFilter: BiquadFilterNode;
  engGain: GainNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  windSrc: AudioBufferSourceNode;
  send: GainNode;
  wakePan: StereoPannerNode;
  drivePan: StereoPannerNode;
  surfaceFilter: BiquadFilterNode;
  surfaceGain: GainNode;
  out: GainNode;
  lastUpdate: number;
  disposeAt: number;
  disposed: boolean;
}

const PASS = {
  water: { hz: 1460, q: .75, gain: .069, reflection: .12 },
  lava: { hz: 118, q: 1.1, gain: .086, reflection: .07 },
  hull: { hz: 364, q: 5.8, gain: .104, reflection: .21 },
  cloud: { hz: 560, q: .58, gain: .062, reflection: .03 },
};

const STORAGE_KEY = 'pocketcosmos.audio';
/** How far ahead (s) the music is scheduled; covers timer jitter and background throttling. */
const LOOKAHEAD = 1.5;
const FADE: Record<Mood, number> = { observatory: 4, birth: 2.4, appraisal: 2.6, museum: 4, explore: 2.2, silence: 2.5 };
/** Kinds whose length follows an animation; `hurry()` fades them out. */
const TIMED = new Set(['riser', 'bloom', 'swirl', 'condense', 'cool', 'scan', 'grow', 'trace', 'dissolve', 'whoosh', 'count']);
/** Chain gain compensation: cancels the compressor's automatic make-up gain (measured, see AUDIO.md). */
const CHAIN_TRIM = 0.6;

const vol = (v: number) => v * v;
const finite = (x: number, d: number) => (Number.isFinite(x) ? x : d);

function glide(p: AudioParam, target: number, at: number, tau: number): void {
  p.cancelScheduledValues(at);
  p.setTargetAtTime(target, at, Math.max(0.005, tau));
}

export class AudioEngine {
  private static instance: AudioEngine | null = null;

  /** The game's lazily created engine. */
  static shared(): AudioEngine {
    return (AudioEngine.instance ??= new AudioEngine());
  }

  /** Nodes owned by voices and layers that are still connected (bounded; see QA). */
  liveNodes = 0;
  /** Grade of the last pod charge; podBloom/dust reuse it for subtle colour. */
  lastGrade: Grade = 0;
  readonly rng: () => number;

  private ctx: BaseAudioContext | null = null;
  private graph: Graph | null = null;
  private standby: Graph | null = null;
  private readonly realtime: boolean;
  private readonly persist: boolean;
  private readonly seed: number;
  private settings: AudioSettings = { master: 0.8, music: 0.7, sfx: 0.9, muted: false };
  private voices: Voice[] = [];
  private groups: Group[] = [];
  private cur: Group = { id: 0, kind: 'none', owner: null, voices: [] };
  private gid = 0;
  private layers: MoodLayer[] = [];
  private dying: { layer: MoodLayer; at: number }[] = [];
  private wanted: Mood = 'silence';
  private subject?: Subject;
  private playing: Mood = 'silence';
  private lastAt = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private baseScale = 1;
  private chargeDipUntil = 0;
  private staticNodes = 0;
  private flight: FlightRig | null = null;
  private dyingFlights: FlightRig[] = [];
  /** Reverb impulse and noise loops computed ahead of the first gesture (see prepare()). */
  private prepared: { ir: AudioBuffer; noise: Record<NoiseColor, AudioBuffer> } | null = null;

  constructor(opts: EngineOptions = {}) {
    this.seed = (opts.seed ?? Math.floor(Math.random() * 0xffffffff)) >>> 0;
    this.rng = mulberry(this.seed ^ 0x5eed);
    this.realtime = !opts.context;
    this.persist = opts.persist ?? this.realtime;
    if (this.persist) this.load();
    if (opts.context) {
      this.ctx = opts.context;
      this.build();
    }
    if ((opts.listen ?? this.realtime) && typeof window !== 'undefined') {
      for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.addEventListener(ev, this.onGesture, { capture: true, passive: true });
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  // ------------------------------------------------------------------ lifecycle

  get unlocked(): boolean {
    return !!this.graph;
  }

  /** Create/resume the context. Call from a user gesture; safe to call any number of times. */
  unlock(): void {
    if (!this.realtime || typeof window === 'undefined' || document.hidden) return;
    try {
      let ctx = this.ctx as AudioContext | null;
      if (ctx?.state === 'closed') {
        this.releaseContext();
        ctx = null;
      }
      ctx ??= this.createRealtimeContext();
      if (!ctx) return;
      const first = !this.graph;
      if (first) {
        this.ctx = ctx;
        try {
          this.build();
        } catch (err) {
          this.releaseContext();
          throw err;
        }
        this.timer = setInterval(() => this.pump(), 100);
      }
      // Activation must occur in this call stack, including after an asynchronous prepare/suspend.
      if (first || ctx.state !== 'running') void ctx.resume().catch(() => {});
    } catch (err) {
      this.warn(err);
    }
  }

  private createRealtimeContext(): AudioContext | null {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    // The browser resamples for the device; the convolver and prepared buffers use this rate.
    return AC ? new AC({ latencyHint: 'interactive', sampleRate: PREPARED_RATE }) : null;
  }

  /** Prepare the buffers and a dormant context while the loader is still covering the scene. */
  prepare(): void {
    if (!this.realtime || this.graph || this.standby) return;
    if (!this.prepared && typeof AudioBuffer !== 'undefined') this.prepareBuffers();
    if (this.ctx || typeof window === 'undefined' || document.hidden) return;
    try {
      const ctx = this.createRealtimeContext();
      this.ctx = ctx;
      // Preparing the convolver and limiter is expensive on the first click.
      // No source is started and the output remains physically disconnected.
      if (!ctx) return;
      if (ctx.state === 'running') void ctx.suspend().catch(() => {});
      this.standby = this.createMixer(ctx);
    } catch {
      // Retry in the user gesture on browsers that restrict construction.
      this.releaseContext();
    }
  }

  private prepareBuffers(): void {
    try {
      const ahead = {
        sampleRate: PREPARED_RATE,
        createBuffer: (channels: number, length: number, sampleRate: number) => new AudioBuffer({ numberOfChannels: channels, length, sampleRate }),
      } as unknown as BaseAudioContext;
      this.prepared = {
        ir: makeSpaceIR(ahead, REVERB_SECONDS, this.seed),
        noise: {
          white: makeNoise(ahead, 'white', 3, this.seed + 1),
          pink: makeNoise(ahead, 'pink', 3, this.seed + 2),
          brown: makeNoise(ahead, 'brown', 3, this.seed + 3),
        },
      };
    } catch (err) {
      this.warn(err);
    }
  }

  /** Stop everything and release the context (tests, teardown). */
  dispose(): void {
    if (typeof window !== 'undefined') {
      for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.removeEventListener(ev, this.onGesture, { capture: true });
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.releaseContext();
    this.prepared = null;
    if (AudioEngine.instance === this) AudioEngine.instance = null;
  }

  private releaseContext(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.timer = this.suspendTimer = null;
    for (const l of this.layers) l.dispose();
    for (const d of this.dying) d.layer.dispose();
    for (const v of this.voices) v.dispose();
    this.voices = [];
    if (this.flight) this.disposeFlightRig(this.flight, true);
    for (const r of this.dyingFlights) this.disposeFlightRig(r, true);
    this.flight = null;
    this.dyingFlights = [];
    const ctx = this.ctx as AudioContext | null;
    if (this.realtime && ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
    this.graph = this.standby = null;
    this.ctx = null;
    this.staticNodes = 0;
    this.layers = [];
    this.dying = [];
    this.groups = [];
    this.cur = { id: 0, kind: 'none', owner: null, voices: [] };
    this.playing = 'silence';
    this.chargeDipUntil = 0;
    this.lastAt.clear();
  }

  private readonly onGesture = (): void => this.unlock();

  private readonly onVisibility = (): void => {
    const g = this.graph;
    const ctx = this.ctx as AudioContext | null;
    if (!g || !ctx || !this.realtime) return;
    const now = ctx.currentTime;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    if (document.hidden) {
      for (const n of g.bedVis) glide(n.gain, 0, now, 0.35);
      this.suspendTimer = setTimeout(() => {
        if (document.hidden) void ctx.suspend().catch(() => {});
      }, 1800);
    } else {
      void ctx.resume().catch(() => {});
      for (const n of g.bedVis) glide(n.gain, 1, now, 0.7);
    }
  };

  private createMixer(ctx: BaseAudioContext): Graph {
    const node = <T extends AudioNode>(n: T): T => {
      this.staticNodes++;
      return n;
    };
    const gain = (v = 1) => {
      const g = node(ctx.createGain());
      g.gain.value = v;
      return g;
    };
    // Master: DC/rumble high-pass → glue compressor → trim → soft limiter → volume.
    const hp = node(ctx.createBiquadFilter());
    hp.type = 'highpass';
    hp.frequency.value = 22;
    hp.Q.value = 0.6;
    const comp = node(ctx.createDynamicsCompressor());
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.006;
    comp.release.value = 0.3;
    const trim = gain(CHAIN_TRIM * 0.5);
    const shaper = node(ctx.createWaveShaper());
    shaper.curve = softLimitCurve();
    shaper.oversample = '2x';
    const post = gain(2);
    const master = gain(0);
    hp.connect(comp);
    comp.connect(trim);
    trim.connect(shaper);
    shaper.connect(post);
    post.connect(master);
    // Shared space reverb.
    const reverbIn = gain(1);
    const rvHp = node(ctx.createBiquadFilter());
    rvHp.type = 'highpass';
    rvHp.frequency.value = 140;
    // Buffers from prepare() when they match this context (the convolver needs the same rate).
    const pre = this.prepared?.ir.sampleRate === ctx.sampleRate ? this.prepared : null;
    const conv = node(ctx.createConvolver());
    conv.normalize = false;
    conv.buffer = pre?.ir ?? makeSpaceIR(ctx, REVERB_SECONDS, this.seed);
    const reverbDuck = gain(1);
    const reverbOut = gain(0.62);
    reverbIn.connect(rvHp);
    rvHp.connect(conv);
    conv.connect(reverbDuck);
    reverbDuck.connect(reverbOut);
    reverbOut.connect(hp);
    // Buses. Music and ambience share a bed stage that can duck (stingers, the 孤品 silence) and
    // fade with page visibility.
    const bedDuck = [gain(1), gain(1)];
    const bedVis = [gain(1), gain(1)];
    bedDuck[0].connect(bedVis[0]);
    bedVis[0].connect(hp);
    bedDuck[1].connect(bedVis[1]);
    bedVis[1].connect(reverbIn);
    const bus = (bed: boolean) => {
      const dry = gain(1);
      const wet = gain(1);
      dry.connect(bed ? bedDuck[0] : hp);
      wet.connect(bed ? bedDuck[1] : reverbIn);
      return { dry, wet };
    };
    const buses = { music: bus(true), ambience: bus(true), sfx: bus(false), ui: bus(false) };
    const noise = pre?.noise ?? {
      white: makeNoise(ctx, 'white', 3, this.seed + 1),
      pink: makeNoise(ctx, 'pink', 3, this.seed + 2),
      brown: makeNoise(ctx, 'brown', 3, this.seed + 3),
    };
    this.prepared = null;
    return { buses, bedDuck, bedVis, reverbDuck, master, noise };
  }

  private build(): void {
    const ctx = this.ctx!;
    this.graph = this.standby ?? this.createMixer(ctx);
    this.standby = null;
    this.graph.master.connect(ctx.destination);
    this.applyVolumes(0.02);
    const m = this.wanted;
    this.wanted = 'silence';
    if (m !== 'silence') this.setMood(m, 3, this.subject);
  }

  // ------------------------------------------------------------------ settings

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  isMuted(): boolean {
    return this.settings.muted;
  }

  setMuted(muted: boolean): void {
    this.settings.muted = !!muted;
    this.applyVolumes();
    this.save();
  }

  getVolume(kind: VolumeKind): number {
    return this.settings[kind];
  }

  setVolume(kind: VolumeKind, v: number): void {
    this.settings[kind] = clamp(finite(v, this.settings[kind]), 0, 1);
    this.applyVolumes();
    this.save();
  }

  setVolumes(master: number, music: number, sfx: number): void {
    const s = this.settings;
    s.master = clamp(finite(master, s.master), 0, 1);
    s.music = clamp(finite(music, s.music), 0, 1);
    s.sfx = clamp(finite(sfx, s.sfx), 0, 1);
    this.applyVolumes();
    this.save();
  }

  private applyVolumes(tau = 0.06): void {
    const g = this.graph;
    if (!g || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const s = this.settings;
      glide(g.master.gain, s.muted ? 0 : vol(s.master), now, tau);
      for (const b of ['music', 'ambience'] as const) {
        glide(g.buses[b].dry.gain, vol(s.music), now, tau);
        glide(g.buses[b].wet.gain, vol(s.music), now, tau);
      }
      for (const b of ['sfx', 'ui'] as const) {
        glide(g.buses[b].dry.gain, vol(s.sfx), now, tau);
        glide(g.buses[b].wet.gain, vol(s.sfx), now, tau);
      }
    } catch (err) {
      this.warn(err);
    }
  }

  private load(): void {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) return;
      const v = JSON.parse(raw) as Partial<AudioSettings>;
      const s = this.settings;
      if (typeof v.master === 'number') s.master = clamp(v.master, 0, 1);
      if (typeof v.music === 'number') s.music = clamp(v.music, 0, 1);
      if (typeof v.sfx === 'number') s.sfx = clamp(v.sfx, 0, 1);
      if (typeof v.muted === 'boolean') s.muted = v.muted;
    } catch {
      /* storage unavailable or corrupt: defaults */
    }
  }

  private save(): void {
    if (!this.persist) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------------ music

  get mood(): Mood {
    return this.wanted;
  }

  /** Crossfade to a mood. Before unlocking, the mood is remembered and starts on unlock. */
  setMood(m: Mood, fadeSeconds?: number, subject?: Subject): void {
    if (!MOODS[m] && m !== 'silence') return;
    const changed = subject?.archetype !== this.subject?.archetype || subject?.seed !== this.subject?.seed;
    if (changed) this.subject = subject && { archetype: subject.archetype, seed: subject.seed };
    if (!this.graph || !this.ctx) {
      this.wanted = m;
      return;
    }
    if (!changed && m === this.wanted && m === this.playing) return;
    this.wanted = m;
    this.playing = m;
    this.guard(() => {
      const now = this.now();
      const fade = clamp(finite(fadeSeconds ?? FADE[m], FADE[m]), 0.2, 20);
      for (const l of this.layers) l.retire(now, fade);
      this.dying.push(...this.layers.map((layer) => ({ layer, at: now + fade * 1.5 + 0.3 })));
      this.layers = [];
      if (m !== 'silence') {
        const layer = new MoodLayer(this, m, now, fade, this.subject);
        this.layers.push(layer);
        layer.pump(now + LOOKAHEAD);
      }
    });
  }

  /** Resolve the appraisal tension (the seal calls this; it also resolves by itself). */
  resolve(): void {
    this.guard(() => {
      for (const l of this.layers) l.resolve(this.now());
    });
  }

  // ------------------------------------------------------------------ timing

  /** Durations passed to timed sounds are divided by this (e.g. 2 for 简洁演出). */
  setTimeScale(speed: number): void {
    this.baseScale = clamp(finite(speed, 1), 0.25, 8);
  }

  /** Fade timed sounds already running when the player changes the sequence speed. */
  hurry(): void {
    this.guard(() => {
      const now = this.ctx!.currentTime;
      this.releaseChargeDip(now);
      for (const g of this.groups) if (TIMED.has(g.kind)) this.killGroup(g, now, 0.25);
    });
  }

  // A skipped blackout may still be scheduled on the shared reverb and
  // music buses, long after its riser voices have been faded out.
  private releaseChargeDip(now: number): void {
    const g = this.graph;
    if (!g || now >= this.chargeDipUntil) return;
    for (const n of g.bedDuck) glide(n.gain, 1, now, 0.08);
    glide(g.reverbDuck.gain, 1, now, 0.08);
    this.chargeDipUntil = 0;
  }

  // ------------------------------------------------------------------ sound effects

  ui(kind: UiSound): void {
    this.guard(() => fx.ui(this, kind));
  }
  podCharge(seconds: number, grade: number): void {
    this.guard(() => {
      this.releaseChargeDip(this.ctx!.currentTime);
      fx.podCharge(this, this.sec(seconds, 1.2, 0.2, 8), this.grade(grade), this.baseScale);
    });
  }
  podUnlock(): void {
    this.guard(() => {
      this.releaseChargeDip(this.now());
      fx.podUnlock(this);
    });
  }
  podBloom(): void {
    this.guard(() => fx.podBloom(this, this.lastGrade, this.baseScale));
  }
  dustSwirl(seconds: number): void {
    this.guard(() => fx.dustSwirl(this, this.sec(seconds, 3, 0.3, 12)));
  }
  dustCondense(seconds: number): void {
    this.guard(() => fx.dustCondense(this, this.sec(seconds, 2.4, 0.3, 8)));
  }
  ignite(grade: number): void {
    this.guard(() => fx.ignite(this, this.grade(grade)));
  }
  cool(seconds: number): void {
    this.guard(() => fx.cool(this, this.sec(seconds, 4.5, 0.4, 12)));
  }
  stinger(grade: number): void {
    this.guard(() => fx.stinger(this, this.grade(grade)));
  }
  scan(seconds: number): void {
    this.guard(() => fx.scan(this, this.sec(seconds, 2.6, 0.3, 10)));
  }
  /** An attribute appears; successive indices rise along the pentatonic scale. */
  tick(index: number): void {
    this.guard(() => fx.tick(this, Math.max(0, Math.round(finite(index, 0)))));
  }
  /** One value-count tick (extra soft; rate limited). */
  countTick(): void {
    this.guard(() => fx.countTick(this));
  }
  /** A whole count-up texture of `seconds`. */
  count(seconds: number): void {
    this.guard(() => fx.count(this, this.sec(seconds, 1.1, 0.2, 6)));
  }
  seal(grade: number): void {
    this.guard(() => fx.seal(this, this.grade(grade)));
  }
  glassTrace(seconds: number): void {
    this.guard(() => fx.glassTrace(this, this.sec(seconds, 1, 0.2, 6)));
  }
  glassGrow(seconds: number): void {
    this.guard(() => fx.glassGrow(this, this.sec(seconds, 1.4, 0.3, 6)));
  }
  glassChime(): void {
    this.guard(() => fx.glassChime(this));
  }
  orbPlace(): void {
    this.guard(() => fx.orbPlace(this));
  }
  dissolve(seconds: number): void {
    this.guard(() => fx.dissolve(this, this.sec(seconds, 3.6, 0.4, 10)));
  }
  /** A stardust payout tick; call rapidly (≤ ~40/s), the index walks the pitch upward. */
  coin(index: number): void {
    this.guard(() => fx.coin(this, Math.max(0, Math.round(finite(index, 0)))));
  }
  payoutEnd(): void {
    this.guard(() => fx.payoutEnd(this));
  }
  whoosh(intensity: number, seconds: number): void {
    this.guard(() => fx.whoosh(this, clamp(finite(intensity, 0.5), 0, 1), this.sec(seconds, 2, 0.2, 8)));
  }
  museumEnter(): void {
    this.guard(() => fx.museumEnter(this));
  }
  museumExit(): void {
    this.guard(() => fx.museumExit(this));
  }
  orbFocus(): void {
    this.guard(() => fx.orbFocus(this));
  }
  unlockFanfare(): void {
    this.guard(() => fx.unlockFanfare(this));
  }
  milestone(): void {
    this.guard(() => fx.milestone(this));
  }

  /** Smoothly drive the continuous scout-skiff engine hum & atmospheric slipstream (null fades out & disposes). */
  setFlightSound(state: FlightAudioParams | null): void {
    const g = this.graph;
    const ctx = this.ctx;
    if (!g || !ctx) return;
    this.guard(() => {
      const now = ctx.currentTime;
      if (!state) {
        const rig = this.flight;
        if (!rig) return;
        this.flight = null;
        glide(rig.out.gain, 0, now, 0.09);
        const stopAt = now + 0.45;
        for (const s of rig.sources) {
          try {
            s.stop(stopAt);
          } catch {
            // already stopped
          }
        }
        rig.disposeAt = now + 0.55;
        this.dyingFlights.push(rig);
        return;
      }

      let rig = this.flight;
      if (!rig) {
        const nodes: AudioNode[] = [];
        const track = <T extends AudioNode>(n: T): T => {
          nodes.push(n);
          this.liveNodes++;
          return n;
        };
        const out = track(ctx.createGain());
        out.gain.value = 0;
        const send = track(ctx.createGain());
        send.gain.value = 0.24;
        out.connect(g.buses.sfx.dry);
        out.connect(send);
        send.connect(g.buses.sfx.wet);

        // Warm twin-harmonic ion drive hum.
        const oscA = track(ctx.createOscillator());
        oscA.type = 'triangle';
        oscA.frequency.value = 76;
        const oscB = track(ctx.createOscillator());
        oscB.type = 'sine';
        oscB.frequency.value = 114;
        const engFilter = track(ctx.createBiquadFilter());
        engFilter.type = 'lowpass';
        engFilter.frequency.value = 260;
        engFilter.Q.value = 1.4;
        const engGain = track(ctx.createGain());
        engGain.gain.value = 0.022;
        oscA.connect(engFilter);
        oscB.connect(engFilter);
        engFilter.connect(engGain);
        const drivePan = track(ctx.createStereoPanner());
        engGain.connect(drivePan);
        drivePan.connect(out);

        // Filtered pink-noise atmospheric slipstream wind.
        const windSrc = track(ctx.createBufferSource());
        windSrc.buffer = g.noise.pink;
        windSrc.loop = true;
        const windFilter = track(ctx.createBiquadFilter());
        windFilter.type = 'bandpass';
        windFilter.frequency.value = 460;
        windFilter.Q.value = 1.15;
        const windGain = track(ctx.createGain());
        windGain.gain.value = 0;
        windSrc.connect(windFilter);
        windFilter.connect(windGain);
        const wakePan = track(ctx.createStereoPanner());
        windGain.connect(wakePan);
        wakePan.connect(out);

        // Feed a second band from the same loop. Coastline and hull passes
        // can be arbitrarily short, so never allocate a new voice at a crossing.
        const surfaceFilter = track(ctx.createBiquadFilter());
        surfaceFilter.type = 'bandpass';
        surfaceFilter.frequency.value = 740;
        const surfaceGain = track(ctx.createGain());
        surfaceGain.gain.value = 0;
        windSrc.connect(surfaceFilter);
        surfaceFilter.connect(surfaceGain);
        surfaceGain.connect(wakePan);

        oscA.start(now);
        oscB.start(now);
        windSrc.start(now, this.rng() * Math.max(0.1, g.noise.pink.duration - 0.2));
        glide(out.gain, clamp(finite(state.presence ?? 1, 1), 0, 1), now, 0.24);

        rig = {
          nodes,
          sources: [oscA, oscB, windSrc],
          oscA,
          oscB,
          engFilter,
          engGain,
          windFilter,
          windGain,
          windSrc,
          send,
          wakePan,
          drivePan,
          surfaceFilter,
          surfaceGain,
          out,
          lastUpdate: -1,
          disposeAt: 0,
          disposed: false,
        };
        this.flight = rig;
      }

      if (rig.lastUpdate >= 0 && now - rig.lastUpdate < 0.045) return;
      rig.lastUpdate = now;
      if (state.presence !== undefined) rig.out.gain.setTargetAtTime(clamp(finite(state.presence, 1), 0, 1), now, 0.075);
      const spd = clamp(finite(state.speed, 0.4), 0, 1);
      const bst = clamp(finite(state.boost, 0), 0, 1);
      const alt = clamp(finite(state.altitude, 0.5), 0, 1);
      const atm = clamp(finite(state.atmospheric, 0.1), 0, 1);
      const bank = clamp(finite(state.bank ?? 0, 0), -1, 1);

      // Pull the engine back during slow observation. A denser
      // atmosphere leaves a lower, softer slipstream at the same speed.
      const idle = clamp(1 - spd * 3, 0, 1);
      const baseHz = 66 + spd * 34 + bst * 36 - idle * 8;
      const tau = 0.08;
      rig.oscA.frequency.setTargetAtTime(baseHz, now, tau);
      rig.oscB.frequency.setTargetAtTime(baseHz * 1.498, now, tau);
      rig.engFilter.frequency.setTargetAtTime(180 + spd * 250 + bst * 440, now, tau);
      rig.engGain.gain.setTargetAtTime(0.015 - idle * 0.009 + spd * 0.017 + bst * 0.022, now, tau);

      // Lean into the strong side of the airflow with the drive slightly behind.
      rig.wakePan.pan.setTargetAtTime(bank * .53, now, .13);
      rig.drivePan.pan.setTargetAtTime(-bank * .17, now, .16);
      const pass = state.surface === 'water' ? PASS.water : state.surface === 'lava' ? PASS.lava
        : state.surface === 'hull' ? PASS.hull : state.surface === 'cloud' ? PASS.cloud : null;
      if (pass) {
        rig.surfaceFilter.frequency.setTargetAtTime(pass.hz * (1 + spd * .64 + bst * .34), now, .22);
        rig.surfaceFilter.Q.setTargetAtTime(pass.q, now, .18);
      }
      const near = Math.max(0, 1 - 1.6 * alt) ** 2;
      // A hull returns more reflected sound than clouds. Smooth the
      // borrowed room send across crossings and lean into turns without
      // retriggering the noise loop or moving the engine off centre.
      const lean = Math.abs(bank);
      const space = .17 + .11 * alt + (pass?.reflection ?? 0) * near * (.68 + .32 * lean);
      rig.send.gain.setTargetAtTime(space, now, .28);
      rig.windSrc.playbackRate.setTargetAtTime(.82 + .22 * spd + .11 * bst + .09 * lean, now, .19);
      rig.surfaceGain.gain.setTargetAtTime((pass?.gain ?? 0) * near * (.1 + spd + bst * .27), now, .15);
      const airDensity = atm * (1 - alt * 0.52);
      rig.windFilter.frequency.setTargetAtTime(280 - atm * 90 + spd * 580 + bst * 520, now, tau);
      rig.windGain.gain.setTargetAtTime(0.048 * airDensity * (0.28 + spd * 0.72 + bst * 0.42), now, tau);
    });
  }

  private disposeFlightRig(rig: FlightRig, stopSources: boolean): void {
    if (rig.disposed) return;
    rig.disposed = true;
    if (stopSources) {
      for (const s of rig.sources) {
        try {
          s.stop();
        } catch {
          // ignore
        }
      }
    }
    for (const n of rig.nodes) {
      try {
        n.disconnect();
      } catch {
        // ignore
      }
    }
    this.liveNodes = Math.max(0, this.liveNodes - rig.nodes.length);
  }

  // ------------------------------------------------------------------ internals used by patches

  get context(): BaseAudioContext {
    return this.ctx!;
  }

  /** Scheduling time for a sound triggered now (a little ahead in real time). */
  now(): number {
    return this.ctx!.currentTime + (this.realtime ? 0.012 : 0);
  }

  bus(name: BusName): Dest {
    return this.graph!.buses[name];
  }

  noise(color: NoiseColor): AudioBuffer {
    return this.graph!.noise[color];
  }

  /** Pitch classes (semitones above D, bass included) the music plays at `t`, or null. */
  harmony(t: number): readonly number[] | null {
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const h = this.layers[i].chordAt(t);
      if (h) return h;
    }
    return null;
  }

  /** Start a sound instance of `kind`; beyond `cap` live instances the oldest is faded out. */
  begin(kind: string, cap: number, owner: object | null = null): void {
    const now = this.ctx!.currentTime;
    let n = 0;
    let oldest: Group | null = null;
    for (const g of this.groups) {
      if (g.kind !== kind || !this.alive(g, now)) continue;
      n++;
      if (!oldest || g.id < oldest.id) oldest = g;
    }
    if (n >= cap && oldest) this.killGroup(oldest, now, 0.04);
    this.cur = { id: ++this.gid, kind, owner, voices: [] };
    this.groups.push(this.cur);
  }

  voice(t: number, dest: Dest, o: VoiceOpts = {}): Voice {
    const v = new Voice(this, this.cur.id, t, dest, o);
    this.cur.voices.push(v);
    this.voices.push(v);
    return v;
  }

  /** True at most once per `gap` seconds per key (hover, ticks, coins). */
  allow(key: string, gap: number): boolean {
    const t = this.ctx!.currentTime;
    const last = this.lastAt.get(key);
    if (last !== undefined && t - last < gap && t >= last) return false;
    this.lastAt.set(key, t);
    return true;
  }

  /** Dip the music bed (and optionally the reverb) to `depth`, then recover. */
  duck(t: number, depth: number, attack: number, hold: number, release: number, reverb = false): void {
    const g = this.graph!;
    this.chargeDipUntil = this.cur.kind === 'riser' ? t + attack + hold : 0;
    const params = g.bedDuck.map((n) => n.gain);
    if (reverb) params.push(g.reverbDuck.gain);
    for (const p of params) {
      p.cancelScheduledValues(t);
      p.setTargetAtTime(depth, t, Math.max(0.005, attack / 3));
      p.setTargetAtTime(1, t + attack + hold, Math.max(0.01, release / 3));
    }
  }

  killOwned(owner: object, at: number, fade: number): void {
    for (const g of this.groups) if (g.owner === owner) this.killGroup(g, at, fade);
  }

  killGroup(g: Group, at: number, fade: number): void {
    for (const v of g.voices) v.kill(at, fade);
  }

  private alive(g: Group, now: number): boolean {
    for (const v of g.voices) if (!v.stolen && v.end > now) return true;
    return false;
  }

  private sec(s: number, def: number, min: number, max: number): number {
    return clamp(finite(s, def) / this.baseScale, min, max);
  }

  private grade(g: number): Grade {
    return clamp(Math.round(finite(g, 0)), 0, 4) as Grade;
  }

  private guard(fn: () => void): void {
    if (!this.graph || !this.ctx) return;
    try {
      fn();
    } catch (err) {
      this.warn(err);
    }
  }

  private warn(err: unknown): void {
    if (import.meta.env?.DEV) console.warn('[audio]', err);
  }

  // ------------------------------------------------------------------ housekeeping

  /** Schedule music ahead and release finished voices. Runs every 100 ms in real time. */
  pump(): void {
    if (!this.graph || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      let w = 0;
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (now > v.end + 0.12) v.dispose();
        else this.voices[w++] = v;
      }
      this.voices.length = w;
      w = 0;
      for (let i = 0; i < this.groups.length; i++) {
        const g = this.groups[i];
        if (g.voices.every((v) => v.disposed)) {
          if (g === this.cur) this.cur = { id: 0, kind: 'none', owner: null, voices: [] };
          continue;
        }
        this.groups[w++] = g;
      }
      this.groups.length = w;
      w = 0;
      for (let i = 0; i < this.dying.length; i++) {
        const d = this.dying[i];
        // A throttled tab can skip the entire 400 ms disconnect window.
        if (now >= d.at) this.killOwned(d.layer, now, 0.06);
        if (now >= d.at + 0.4) d.layer.dispose();
        else this.dying[w++] = d;
      }
      this.dying.length = w;
      w = 0;
      for (let i = 0; i < this.dyingFlights.length; i++) {
        const r = this.dyingFlights[i];
        if (now >= r.disposeAt) this.disposeFlightRig(r, false);
        else this.dyingFlights[w++] = r;
      }
      this.dyingFlights.length = w;
      for (const l of this.layers) l.pump(now + LOOKAHEAD);
    } catch (err) {
      this.warn(err);
    }
  }

  stats(): EngineStats {
    return {
      liveNodes: this.liveNodes,
      staticNodes: this.staticNodes,
      voices: this.voices.length,
      groups: this.groups.length,
      layers: this.layers.length + this.dying.length,
      mood: this.wanted,
    };
  }
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
