import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TerrainService } from '../src/bodies/terrestrial/TerrainService';
import { runTerrainJob, type TerrainJob, type TerrainJobResult } from '../src/bodies/terrestrial/terrainWorker';
import { DEFAULT_PARAMS, shapeParamsOf } from '../src/planet/params';

class FakeWorker {
  static instances: FakeWorker[] = [];
  static failConstructionAt = -1;
  static failDispatch = false;
  onmessage: ((event: { data: TerrainJobResult }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  jobs: TerrainJob[] = [];
  terminated = false;

  constructor() {
    if (FakeWorker.instances.length === FakeWorker.failConstructionAt) throw new Error('constructor failure');
    FakeWorker.instances.push(this);
  }

  postMessage(job: TerrainJob): void {
    if (FakeWorker.failDispatch) throw new Error('dispatch failure');
    this.jobs.push(job);
  }

  terminate(): void {
    this.terminated = true;
  }

  finish(index: number): void {
    this.onmessage?.({ data: { id: this.jobs[index].id, ok: true, ms: 0 } });
  }
}

function installFakeWorker(t: { after: (cleanup: () => void) => void }): FakeWorker[] {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const warn = console.warn;
  console.warn = () => {};
  FakeWorker.instances = [];
  FakeWorker.failConstructionAt = -1;
  FakeWorker.failDispatch = false;
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  t.after(() => {
    console.warn = warn;
    if (before) Object.defineProperty(globalThis, 'Worker', before);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  return FakeWorker.instances;
}

const shape = shapeParamsOf(DEFAULT_PARAMS, 8);

test('worker failure retries every live job and drains the priority queue in fallback', { timeout: 2000 }, async (t) => {
  const workers = installFakeWorker(t);
  const service = new TerrainService(2);
  t.after(() => service.dispose());
  const order: string[] = [];
  const add = (label: string, priority: number) =>
    service.generate(shape, { terrain: false, priority }).then(() => { order.push(label); });
  const first = add('first', 0);
  const second = add('second', 0);
  const queued = add('queued', 5);
  const canceledToken = { cancelled: false };
  const canceled = assert.rejects(service.generate(shape, { terrain: false, token: canceledToken }), /cancelled/);
  canceledToken.cancelled = true;
  assert.equal(service.pendingCount, 4);
  const staleMessage = workers[0].onmessage;
  workers[1].onerror?.({ message: 'crashed' });
  staleMessage?.({ data: { id: workers[0].jobs[0].id, ok: true, ms: 0 } });
  const newest = add('newest', 10);
  assert.equal(service.pendingCount, 4);
  await Promise.all([first, second, queued, canceled, newest]);
  assert.deepEqual(order, ['queued', 'newest', 'first', 'second']);
  assert.ok(workers.every((worker) => worker.terminated));
  assert.equal(service.pendingCount, 0);
});

test('worker replies cannot claim another request; canceled in-flight work rejects', async (t) => {
  const [first, second] = installFakeWorker(t);
  assert.equal(first, undefined);
  assert.equal(second, undefined);
  const service = new TerrainService(1);
  t.after(() => service.dispose());
  const [worker] = FakeWorker.instances;
  const token = { cancelled: false };
  const firstJob = service.generate(shape, { terrain: false, token });
  const secondJob = service.generate(shape, { terrain: false });
  const canceled = assert.rejects(firstJob, /cancelled/);
  worker.onmessage?.({ data: { id: worker.jobs[0].id + 1, ok: true, ms: 0 } });
  assert.equal(worker.jobs.length, 1);
  assert.equal(service.pendingCount, 2);
  token.cancelled = true;
  worker.finish(0);
  assert.equal(worker.jobs.length, 2);
  worker.finish(0);
  assert.equal(service.pendingCount, 1);
  worker.finish(1);
  await Promise.all([canceled, secondJob]);
  assert.equal(service.pendingCount, 0);
});

test('partial construction and dispatch failures enter fallback', { timeout: 2000 }, async (t) => {
  const workers = installFakeWorker(t);
  FakeWorker.failConstructionAt = 1;
  const partial = new TerrainService(2);
  t.after(() => partial.dispose());
  assert.equal(workers[0].terminated, true);
  await partial.generate(shape, { terrain: false });
  assert.equal(partial.pendingCount, 0);

  FakeWorker.failConstructionAt = -1;
  FakeWorker.failDispatch = true;
  const dispatch = new TerrainService(1);
  t.after(() => dispatch.dispose());
  await dispatch.generate(shape, { terrain: false });
  assert.equal(workers[1].terminated, true);
  assert.equal(dispatch.pendingCount, 0);
});

test('dispose rejects running, fallback and queued jobs and prevents further work', { timeout: 2000 }, async (t) => {
  const workers = installFakeWorker(t);
  for (const count of [0, 1]) {
    const service = new TerrainService(count);
    const running = assert.rejects(service.generate(shape, { terrain: false }), /disposed/);
    const queued = assert.rejects(service.generate(shape, { terrain: false }), /disposed/);
    const staleMessage = workers.at(-1)?.onmessage;
    service.dispose();
    service.dispose();
    assert.equal(service.pendingCount, 0);
    staleMessage?.({ data: { id: 1, ok: true, ms: 0 } });
    await Promise.all([running, queued, assert.rejects(service.generate(shape), /disposed/)]);
    assert.equal(service.pendingCount, 0);
  }
});

test('fallback honors cancellation before generation begins', async () => {
  const service = new TerrainService(0);
  const token = { cancelled: false };
  const job = assert.rejects(service.generate(shape, { terrain: false, token }), /cancelled/);
  token.cancelled = true;
  await job;
  assert.equal(service.pendingCount, 0);
  await assert.rejects(service.generate(shape, { terrain: false, token }), /cancelled/);
  service.dispose();
});

test('malformed worker replies drain live jobs through fallback', async (t) => {
  const workers = installFakeWorker(t);
  const service = new TerrainService(2);
  t.after(() => service.dispose());
  const first = service.generate(shape, { terrain: false });
  const second = service.generate(shape, { terrain: false });
  const queued = service.generate(shape, { terrain: false, priority: 10 });
  workers[0].onmessage?.({ data: null as unknown as TerrainJobResult });
  await Promise.all([first, second, queued]);
  assert.ok(workers.every((worker) => worker.terminated));
  assert.equal(service.pendingCount, 0);
});

test('a silent worker hits its own deadline and completed jobs clear theirs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const workers = installFakeWorker(t);
  const service = new TerrainService(1);
  t.after(() => service.dispose());
  const first = service.generate(shape, { terrain: false });
  workers[0].finish(0);
  await first;
  t.mock.timers.tick(25_000);
  const silent = service.generate(shape, { terrain: false });
  t.mock.timers.tick(5_000);
  assert.equal(workers[0].terminated, false);
  t.mock.timers.tick(25_000);
  await silent;
  assert.equal(workers[0].terminated, true);
  assert.equal(service.pendingCount, 0);
});

test('nominal terrain success with an incomplete mesh uses the existing fallback', async (t) => {
  const workers = installFakeWorker(t);
  const service = new TerrainService(1);
  t.after(() => service.dispose());
  const first = service.generate(shape, { terrain: true, frequency: 8 });
  const worker = workers[0];
  const valid = runTerrainJob(worker.jobs[0], null);
  worker.onmessage?.({ data: valid });
  assert.equal((await first).terrain?.mesh, valid.terrain?.mesh);

  const second = service.generate(shape, { terrain: true, frequency: 8 });
  worker.onmessage?.({ data: { id: worker.jobs[1].id, ok: true, ms: 1, terrain: {} as TerrainJobResult['terrain'] } });
  assert.ok((await second).terrain?.mesh.positions instanceof Float32Array);
  assert.equal(worker.terminated, true);
  assert.equal(service.pendingCount, 0);
});

test('malformed prop buffers, kinds and villages recover through the worker fallback', async (t) => {
  const workers = installFakeWorker(t);
  const service = new TerrainService(1);
  t.after(() => service.dispose());
  const request = { frequency: 8, props: { params: { ...DEFAULT_PARAMS, rocks: 1 }, maxInstances: 24 } };
  const good = service.generate(shape, request);
  const worker = workers[0];
  const result = runTerrainJob(worker.jobs[0], null);
  const placement = result.props;
  assert.ok(placement?.sets.length);
  worker.onmessage?.({ data: result });
  assert.equal((await good).props, placement);

  const [first, ...other] = placement.sets;
  const malformed = [
    { ...placement, sets: [{ ...first, positions: new Float32Array(first.positions.length + 1) }, ...other] },
    { ...placement, sets: [{ ...first, kind: 'toString' }, ...other] },
    { ...placement, villages: [null] },
    { ...placement, villages: [{ dir: [1, 0], radius: 0.05 }] },
  ];
  for (const props of malformed) {
    const retry = new TerrainService(1);
    t.after(() => retry.dispose());
    const retryWorker = workers.at(-1)!;
    const damaged = retry.generate(shape, request);
    retryWorker.onmessage?.({ data: { ...result, id: retryWorker.jobs[0].id, props: props as TerrainJobResult['props'] } });
    assert.deepEqual((await damaged).props, placement);
    assert.equal(retryWorker.terminated, true);
    assert.equal(retry.pendingCount, 0);
  }
});

const hero = {
  frequency: 8,
  props: { params: DEFAULT_PARAMS, maxInstances: 32, heightFieldSize: 128 as const, flight: true },
};

test('hero faces arrive out of order and reproduce one serial bake byte for byte', async (t) => {
  const workers = installFakeWorker(t);
  const pool = new TerrainService(3);
  t.after(() => pool.dispose());
  const ready = pool.generate(shape, hero);
  assert.equal(pool.pendingCount, 7);
  const order = [];
  while (pool.pendingCount) {
    // Keep the first two jobs suspended until all the other replies have arrived.
    const worker = workers.find((w) => w.jobs.length)!;
    const job = worker.jobs.shift()!;
    const buffers: Transferable[] = [];
    const result = runTerrainJob(job, buffers);
    if (result.heightFace) {
      assert.deepEqual(buffers, [result.heightFace.data.buffer]);
      order.push(result.heightFace.index);
    }
    worker.onmessage?.({ data: structuredClone(result, { transfer: buffers }) });
  }
  assert.notDeepEqual(order, [0, 1, 2, 3, 4, 5]);
  const serial = runTerrainJob({ ...hero, shape, id: 1, terrain: true, moons: false, preview: false }, null);
  assert.deepEqual((await ready).terrain, serial.terrain);
});

test('an invalid face retries the unfinished pieces without publishing a partial surface', async (t) => {
  const workers = installFakeWorker(t);
  const pool = new TerrainService(2);
  t.after(() => pool.dispose());
  const ready = pool.generate(shape, hero);
  const worker = workers.find((w) => w.jobs[0].heightFace)!;
  const job = worker.jobs[0];
  worker.onmessage?.({ data: { id: job.id, ok: true, ms: 2, heightFace: { index: 5, data: new Uint16Array(0) } } });
  const field = (await ready).terrain?.heightField;
  assert.equal(field?.faces.length, 6);
  assert.ok(field.faces.every(face => face.length === 128 * 128 * 2));
  assert.ok(workers.every((w) => w.terminated));
  assert.equal(pool.pendingCount, 0);
});

test('cancelling a split hero drops the queued faces and rejects only its own work', async (t) => {
  const workers = installFakeWorker(t);
  const pool = new TerrainService(2);
  t.after(() => pool.dispose());
  const token = { cancelled: false };
  const done = assert.rejects(pool.generate(shape, { ...hero, token }), /cancelled/);
  token.cancelled = true;
  const next = pool.generate(shape, { terrain: false });
  for (const worker of workers) worker.onmessage?.({ data: runTerrainJob(worker.jobs[0], null) });
  const free = workers.find(w => w.jobs[1])!;
  free.finish(1);
  await Promise.all([done, next]);
  assert.equal(pool.pendingCount, 0);
});
