import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureRender, type MeasureJob, type MeasureJobResult } from '../src/bodies/terrestrial/measure';
import { buildSpec } from '../src/cosmos/buildSpec';
import { stubCatalog } from './helpers';

for (const fault of ['messageerror', 'incomplete success'] as const) {
  test('measurement worker ' + fault + ' falls back with complete deterministic results', { timeout: 3000 }, async (t) => {
    const url = new URL('../src/bodies/terrestrial/measure.ts', import.meta.url);
    url.searchParams.set('worker-fault', fault);
    const { measureTerrestrial } = (await import(url.href)) as typeof import('../src/bodies/terrestrial/measure');
    let worker: FakeWorker | undefined;
    class FakeWorker {
      onmessageerror: (() => void) | null = null;
      onmessage: ((event: { data: MeasureJobResult }) => void) | null = null;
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
    const expected = [first, second].map((spec) => measureRender(spec.render, spec.seed));
    const pending = [measureTerrestrial(first), measureTerrestrial(second)];
    assert.equal(worker?.messages.length, 2);
    if (fault === 'messageerror') worker?.onmessageerror?.();
    else {
      worker?.onmessage?.({ data: { id: worker.messages[1].id, ok: true, features: expected[1] } });
      worker?.onmessage?.({ data: { id: worker.messages[0].id, ok: true, features: {} as MeasureJobResult['features'] } });
    }

    assert.deepEqual(await Promise.all(pending), expected);
    assert.equal(worker?.terminated, true);
    assert.deepEqual(await measureTerrestrial(first), expected[0]);
    assert.equal(worker?.messages.length, 2);
  });
}
