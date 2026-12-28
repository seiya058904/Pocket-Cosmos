import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioEngine } from '../src/audio/AudioEngine';
import { birthPlan } from '../src/fx/timeline';

// Record scheduling only. The actual waveforms, clicks and remaining
// voices are checked in the browser by scripts/qa/audio-qa.mjs.
function recorder() {
  const targets: { value: number; at: number }[][] = [];
  const pans: { value: number; at: number }[] = [];
  const param = () => {
    const events: typeof pans = [];
    targets.push(events);
    return {
      value: 0,
      cancelScheduledValues(at: number) {
        const i = events.findIndex(x => x.at >= at);
        if (i >= 0) events.length = i;
      },
      setTargetAtTime(value: number, at: number) { events.push({ value, at }); },
      setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setValueCurveAtTime() {},
    };
  };
  const node = () => ({ connect() {}, disconnect() {} });
  const source = () => ({ ...node(), start() {}, stop() {}, frequency: param(), detune: param(), playbackRate: param() });
  const ctx = {
    currentTime: 0, sampleRate: 12000,
    createBuffer: (_n: number, length: number, rate: number) => ({
      duration: length / rate, getChannelData: () => new Float32Array(length),
    }),
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param(), detune: param() }),
    createStereoPanner: () => ({
      ...node(), pan: { ...param(), linearRampToValueAtTime(value: number, at: number) { pans.push({ value, at }); } },
    }),
    createBufferSource: source, createOscillator: source, createWaveShaper: node, createConvolver: node,
    createDynamicsCompressor: () => ({
      ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
  };
  const engine = new AudioEngine({ context: ctx as unknown as BaseAudioContext, seed: 7 });
  return { ctx, engine, pans, targets };
}

test('the blackout releases at the latch and the stereo bloom peaks with the dust burst', () => {
  const { ctx, engine, pans, targets } = recorder();
  for (const speed of [1, 2, 3.2]) {
    const plan = birthPlan(4, speed);
    const origin = ctx.currentTime;
    engine.setTimeScale(speed);
    engine.podCharge(birthPlan(4).charge.end, 4);
    const dips = targets.filter(events => events.at(-2)?.value === 0.02 && events.at(-2)!.at > origin);
    assert.equal(dips.length, 3);
    for (const events of dips) {
      assert.ok(Math.abs(events.at(-2)!.at - origin - plan.darkness!.start) < 1e-6);
      assert.ok(Math.abs(events.at(-1)!.at - origin - plan.open.start) < 1e-6);
      assert.equal(events.at(-1)!.value, 1);
    }
    ctx.currentTime = origin + plan.open.start;
    engine.podUnlock();
    ctx.currentTime += 0.05 / speed;
    pans.length = 0;
    engine.podBloom();
    const peaks = pans.filter(x => Math.abs(x.value) > 0.7);
    assert.equal(peaks.length, 2);
    assert.equal(peaks[0].value, -peaks[1].value);
    for (const peak of peaks) assert.ok(Math.abs(peak.at - origin - plan.burst.start) < 1e-6);
    ctx.currentTime += 20;
    engine.pump();
  }
  assert.equal(engine.stats().liveNodes, 0);
  engine.dispose();
});

test('skipping a charge cancels future attenuation on the music and reverb buses', () => {
  const { ctx, engine, targets } = recorder();
  engine.podCharge(1.6, 4);
  const dips = targets.filter(events => events.some(event => event.value === 0.02));
  assert.equal(dips.length, 3);
  ctx.currentTime = 0.3;
  engine.hurry();
  for (const events of dips) assert.deepEqual(events, [{ value: 1, at: ctx.currentTime }]);
  ctx.currentTime += 1;
  engine.pump();
  assert.equal(engine.stats().liveNodes, 0);
  engine.dispose();
});

test('banking and crossing surfaces reuse the flight rig and release it on return', () => {
  const { ctx, engine, targets } = recorder();
  const state = { speed: 0.8, altitude: 0.05, atmospheric: 0.8, boost: 0.4 };
  engine.setFlightSound({ ...state, surface: 'water' });
  const nodes = engine.stats().liveNodes;
  assert.ok(nodes > 0);
  for (const surface of ['hull', 'lava', 'cloud', undefined] as const) {
    ctx.currentTime += 0.1;
    engine.setFlightSound({ ...state, surface, bank: 0.5, presence: Number.NaN });
    assert.equal(engine.stats().liveNodes, nodes);
  }
  assert.ok(targets.every(events => events.every(e => Number.isFinite(e.value))));
  engine.setFlightSound(null);
  ctx.currentTime += 1;
  engine.pump();
  assert.equal(engine.stats().liveNodes, 0);
  engine.dispose();
});
