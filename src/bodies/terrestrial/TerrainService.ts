import type { MeshData, MoonResult, TerrainResult } from '../../planet/generator';
import type { Landmarks } from '../../planet/landmarks';
import type { ShapeParams } from '../../planet/params';
import { attachSurfaceIndex, PROP_VARIANTS, type PropPlacement, type PropSet } from '../../planet/props';
import type { TerrainJob, TerrainJobResult } from './terrainWorker';

export interface TerrainRequest {
  terrain?: boolean;
  moons?: boolean;
  preview?: boolean;
  /** Fixed icosphere frequency, overriding detail/quality. */
  frequency?: number;
  /** Higher runs first (the hero beats museum orbs). Default 0. */
  priority?: number;
  /** Also place surface props (and find landmarks) in the worker. */
  props?: TerrainJob['props'];
  /** Set `cancelled` to skip queued work or discard its result (e.g. the view was disposed). */
  token?: { cancelled: boolean };
}

export interface TerrainResponse {
  terrain?: TerrainResult;
  moons?: MoonResult[];
  props?: PropPlacement;
  landmarks?: Landmarks;
  ms: number;
}

type JobResponse = TerrainResponse & Pick<TerrainJobResult, 'heightFace'>;

interface Pending {
  job: TerrainJob;
  priority: number;
  token?: { cancelled: boolean };
  resolve: (r: JobResponse) => void;
  reject: (e: Error) => void;
}

interface Running {
  item: Pending;
  timeout: ReturnType<typeof setTimeout>;
}

const TERRAIN_WORKER_TIMEOUT = 30_000;

function completeMesh(mesh: MeshData | undefined): boolean {
  if (!(mesh?.positions instanceof Float32Array)) return false;
  const vertices = mesh.positions.length / 3;
  return Number.isInteger(vertices) && vertices >= 3
    && mesh.normals instanceof Float32Array && mesh.normals.length === vertices * 3
    && mesh.data instanceof Float32Array && mesh.data.length === vertices * 4
    && mesh.ao instanceof Float32Array && mesh.ao.length === vertices
    && (mesh.indices === null || (mesh.indices instanceof Uint32Array && mesh.indices.length >= 3 && mesh.indices.length % 3 === 0));
}

function completePropSet(set: PropSet): boolean {
  if (typeof set?.kind !== 'string' || !Object.hasOwn(PROP_VARIANTS, set.kind)
    || !Number.isSafeInteger(set.count) || set.count < 0) return false;
  const { count } = set;
  return [set.positions, set.ups, set.forwards, set.colors, set.colors2]
    .every((buffer) => buffer instanceof Float32Array && buffer.length === count * 3)
    && set.scales instanceof Float32Array && set.scales.length === count
    && set.births instanceof Float32Array && set.births.length === count
    && set.variants instanceof Uint8Array && set.variants.length === count;
}

function completeResult(job: TerrainJob, result: TerrainJobResult): boolean {
  if (job.heightFace) {
    const tile = result.heightFace;
    const { index, size } = job.heightFace;
    return tile?.index === index && tile.data instanceof Uint16Array && tile.data.length === size * size * 2;
  }
  if (job.terrain) {
    const terrain = result.terrain;
    if (!terrain || !completeMesh(terrain.mesh) || terrain.vertexCount * 3 !== terrain.mesh.positions.length) return false;
    const size = job.props?.heightFieldSize;
    if (size && !job.shape.lowPoly) {
      const field = terrain.heightField;
      if (!field || field.size !== size || !Array.isArray(field.faces) || field.faces.length !== 6
        || !field.faces.every((face) => face instanceof Uint16Array && face.length === size * size * 2)) return false;
    }
    if (job.props) {
      const props = result.props;
      if (!Array.isArray(props?.sets) || !props.sets.every(completePropSet)
        || !Array.isArray(props.villages) || !props.villages.every((village) =>
          Array.isArray(village?.dir) && village.dir.length === 3 && village.dir.every(Number.isFinite)
          && Number.isFinite(village.radius) && village.radius > 0)) return false;
    }
  }
  return !job.moons || (Array.isArray(result.moons) && result.moons.length === job.shape.moons
    && result.moons.every((moon) => completeMesh(moon?.mesh)));
}

/**
 * A small pool of terrain workers with a priority queue and promise-based results. Falls back to
 * generating on the main thread when workers are unavailable.
 */
export class TerrainService {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly queue: Pending[] = [];
  private readonly running = new Map<Worker, Running>();
  private mainThreadJob: Pending | null = null;
  private nextId = 1;
  private disposed = false;

  constructor(size = Math.max(1, Math.min(3, (globalThis.navigator?.hardwareConcurrency || 4) - 2))) {
    try {
      for (let i = 0; i < size; i++) {
        const w = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<TerrainJobResult>) => this.onResult(w, e.data);
        w.onerror = (e) => this.onWorkerError(w, e.message);
        w.onmessageerror = () => this.onWorkerError(w, 'Could not read the worker response');
        this.workers.push(w);
        this.idle.push(w);
      }
    } catch (err) {
      this.stopWorkers();
      console.warn('Web Workers unavailable, generating terrain on the main thread', err);
    }
  }

  generate(shape: ShapeParams, req: TerrainRequest = {}): Promise<TerrainResponse> {
    if (this.disposed) return Promise.reject(new Error('disposed'));
    if (req.token?.cancelled) return Promise.reject(new Error('cancelled'));
    const job: TerrainJob = {
      id: this.nextId++,
      shape: { ...shape },
      terrain: req.terrain ?? true,
      moons: req.moons ?? false,
      preview: req.preview ?? false,
      frequency: req.frequency,
      props: req.props,
    };
    const size = req.props?.heightFieldSize;
    if (!job.terrain || job.shape.lowPoly || !req.props?.flight || !size || this.workers.length < 2) {
      return this.dispatch(job, req);
    }

    // Reuse idle workers while a single high-resolution world is on the
    // critical path. Museum orbs already parallelise across specimens. Keep
    // the same cancellation token, priority, retries and independent deadlines.
    const start = performance.now();
    job.props = { ...req.props, heightFieldSize: undefined };
    const mesh = this.dispatch(job, req);
    const faces = Array.from({ length: 6 }, (_, index) => this.dispatch({
      id: this.nextId++, shape: job.shape, terrain: false, moons: false, preview: false,
      heightFace: { size, index },
    }, req).then((r) => r.heightFace!.data));
    return Promise.all([mesh, Promise.all(faces)]).then(([result, faces]) => {
      if (this.disposed || req.token?.cancelled) throw new Error(this.disposed ? 'disposed' : 'cancelled');
      result.terrain!.heightField = { size, faces };
      result.ms = performance.now() - start;
      return result;
    });
  }

  private dispatch(job: TerrainJob, req: TerrainRequest): Promise<JobResponse> {
    return new Promise<JobResponse>((resolve, reject) => {
      const item: Pending = { job, priority: req.priority ?? 0, token: req.token, resolve, reject };
      this.enqueue(item);
      this.pump();
    });
  }

  get pendingCount(): number {
    return this.queue.length + this.running.size + Number(this.mainThreadJob !== null);
  }

  private enqueue(item: Pending): void {
    this.queue.push(item);
    this.queue.sort((a, b) => b.priority - a.priority || a.job.id - b.job.id);
  }

  private pump(): void {
    if (this.disposed) return;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].token?.cancelled) this.queue.splice(i, 1)[0].reject(new Error('cancelled'));
    }
    if (this.workers.length === 0) {
      if (this.mainThreadJob) return;
      const next = this.queue.shift();
      if (next) {
        this.mainThreadJob = next;
        void this.runOnMainThread(next);
      }
      return;
    }
    while (this.idle.length > 0 && this.queue.length > 0) {
      const w = this.idle.pop()!;
      const item = this.queue.shift()!;
      const timeout = setTimeout(() => this.onWorkerError(w, 'Terrain worker timed out'), TERRAIN_WORKER_TIMEOUT);
      this.running.set(w, { item, timeout });
      try {
        w.postMessage(item.job);
      } catch (err) {
        this.onWorkerError(w, err);
        return;
      }
    }
  }

  private complete(item: Pending, res: TerrainJobResult): void {
    if (item.token?.cancelled) item.reject(new Error('cancelled'));
    else if (!res.ok) item.reject(new Error(res.error ?? 'terrain generation failed'));
    else {
      if (res.flightIndex && res.terrain) attachSurfaceIndex(res.terrain.mesh, res.flightIndex);
      if (res.heightFace) item.resolve({ heightFace: res.heightFace, ms: res.ms });
      else item.resolve({ terrain: res.terrain, moons: res.moons, props: res.props, landmarks: res.landmarks, ms: res.ms });
    }
  }

  private onResult(w: Worker, res: TerrainJobResult): void {
    const running = this.running.get(w);
    if (!running) return;
    if (!res || !Number.isInteger(res.id) || typeof res.ok !== 'boolean' || !Number.isFinite(res.ms)) {
      this.onWorkerError(w, 'Invalid terrain worker response');
      return;
    }
    const { item, timeout } = running;
    if (item.job.id !== res.id) return; // Late or duplicate result from a previous job.
    if (res.ok && !completeResult(item.job, res)) {
      this.onWorkerError(w, 'Incomplete terrain worker response');
      return;
    }
    clearTimeout(timeout);
    this.running.delete(w);
    this.idle.push(w);
    this.complete(item, res);
    this.pump();
  }

  private onWorkerError(w: Worker, err: unknown): void {
    if (!this.workers.includes(w)) return;
    console.warn('Terrain worker failed; switching to main-thread generation', err);
    this.stopWorkers();
    for (const { item } of this.running.values()) this.enqueue(item);
    this.running.clear();
    this.pump();
  }

  private stopWorkers(): void {
    for (const { timeout } of this.running.values()) clearTimeout(timeout);
    for (const w of this.workers) {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      w.terminate();
    }
    this.workers.length = 0;
    this.idle.length = 0;
  }

  private async runOnMainThread(item: Pending): Promise<void> {
    try {
      const { runTerrainJob } = await import('./terrainWorker');
      if (this.disposed) return;
      if (item.token?.cancelled) {
        item.reject(new Error('cancelled'));
        return;
      }
      this.complete(item, runTerrainJob(item.job, null));
    } catch (err) {
      if (!this.disposed) item.reject(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.mainThreadJob = null;
      this.pump();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWorkers();
    for (const item of this.queue) item.reject(new Error('disposed'));
    for (const { item } of this.running.values()) item.reject(new Error('disposed'));
    this.mainThreadJob?.reject(new Error('disposed'));
    this.mainThreadJob = null;
    this.queue.length = 0;
    this.running.clear();
  }
}

let shared: TerrainService | null = null;

/** The app-wide terrain service (created on first use). */
export function terrainService(): TerrainService {
  if (!shared) shared = new TerrainService();
  return shared;
}
