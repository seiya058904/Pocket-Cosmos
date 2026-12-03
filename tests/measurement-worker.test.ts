import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureRender, measureTerrestrial, type MeasureJob } from '../src/bodies/terrestrial/measure';
import { buildSpec } from '../src/cosmos/buildSpec';
import { stubCatalog } from './helpers';

test('unreadable measurement worker replies release all pending jobs to deterministic fallback', { timeout: 3000 }, async (t) => {
  let worker: FakeWorker | undefined;
  class FakeWorker {
    onmessageerror: (() => void) | null = null;
    readonly messages: MeasureJob[] = [];
    terminated = false;
    constructor() { worker = this; }
    postMessage(message: MeasureJob): void { this.messages.push(message); }
    terminate(): void { this.terminated = true; }
  }
  const globals = ['Worker', 'window'] as const;
  const descriptors = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.mock.method(console, 'warn', () => {});
  t.after(() => {
    globals.forEach((key, index) => {
      const descriptor = descriptors[index];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  });

  const def = stubCatalog().archetypesOf('terrestrial')[0];
  const first = buildSpec(def, 7, 2);
  const second = buildSpec(def, 17, 3);
  const pending = [measureTerrestrial(first), measureTerrestrial(second)];
  assert.equal(worker?.messages.length, 2);
  assert.equal(typeof worker?.onmessageerror, 'function');
  worker?.onmessageerror?.();

  const expected = [first, second].map((spec) => measureRender(spec.render, spec.seed));
  assert.deepEqual(await Promise.all(pending), expected);
  assert.equal(worker?.terminated, true);
  assert.deepEqual(await measureTerrestrial(first), expected[0]);
  assert.equal(worker?.messages.length, 2);
});
