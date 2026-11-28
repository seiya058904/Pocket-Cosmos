import type { MoonResult, TerrainResult } from '../../planet/generator';
import type { Landmarks } from '../../planet/landmarks';
import type { PlanetParams, ShapeParams } from '../../planet/params';
import type { PropPlacement } from '../../planet/props';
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
  props?: { params: PlanetParams; maxInstances: number };
  /** Set `cancelled` to drop the job if it has not started yet (e.g. the view was disposed). */
  token?: { cancelled: boolean };
}

export interface TerrainResponse {
  terrain?: TerrainResult;
  moons?: MoonResult[];
  props?: PropPlacement;
  landmarks?: Landmarks;
  ms: number;
}

interface Pending {
  job: TerrainJob;
  priority: number;
  token?: { cancelled: boolean };
  resolve: (r: TerrainResponse) => void;
  reject: (e: Error) => void;
}

/**
 * A small pool of terrain workers with a priority queue and promise-based results. Falls back to
 * generating on the main thread when workers are unavailable.
 */
export class TerrainService {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly queue: Pending[] = [];
  private readonly running = new Map<number, Pending>();
  private readonly owner = new Map<Worker, number>();
  private nextId = 1;
  private fallback = false;

  constructor(size = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2))) {
    try {
      for (let i = 0; i < size; i++) {
        const w = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<TerrainJobResult>) => this.onResult(w, e.data);
        w.onerror = (e) => this.onWorkerError(w, e);
        this.workers.push(w);
        this.idle.push(w);
      }
    } catch (err) {
      console.warn('Web Workers unavailable, generating terrain on the main thread', err);
      this.fallback = true;
    }
  }

  generate(shape: ShapeParams, req: TerrainRequest = {}): Promise<TerrainResponse> {
    const job: TerrainJob = {
      id: this.nextId++,
      shape: { ...shape },
      terrain: req.terrain ?? true,
      moons: req.moons ?? false,
      preview: req.preview ?? false,
      frequency: req.frequency,
      props: req.props,
    };
    return new Promise<TerrainResponse>((resolve, reject) => {
      const item: Pending = { job, priority: req.priority ?? 0, token: req.token, resolve, reject };
      // Stable insert by priority (higher first).
      let i = this.queue.length;
      while (i > 0 && this.queue[i - 1].priority < item.priority) i--;
      this.queue.splice(i, 0, item);
      this.pump();
    });
  }

  get pendingCount(): number {
    return this.queue.length + this.running.size;
  }

  private pump(): void {
    // Drop queued jobs nobody waits for any more.
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].token?.cancelled) this.queue.splice(i, 1)[0].reject(new Error('cancelled'));
    }
    if (this.fallback) {
      const next = this.queue.shift();
      if (next) void this.runOnMainThread(next).then(() => this.pump());
      return;
    }
    while (this.idle.length > 0 && this.queue.length > 0) {
      const w = this.idle.pop()!;
      const item = this.queue.shift()!;
      this.running.set(item.job.id, item);
      this.owner.set(w, item.job.id);
      w.postMessage(item.job);
    }
  }

  private onResult(w: Worker, res: TerrainJobResult): void {
    const item = this.running.get(res.id);
    this.running.delete(res.id);
    this.owner.delete(w);
    this.idle.push(w);
    if (item) {
      if (res.ok) item.resolve({ terrain: res.terrain, moons: res.moons, props: res.props, landmarks: res.landmarks, ms: res.ms });
      else item.reject(new Error(res.error ?? 'terrain generation failed'));
    }
    this.pump();
  }

  private onWorkerError(w: Worker, e: ErrorEvent): void {
    console.warn('Terrain worker failed; switching to main-thread generation', e.message);
    const id = this.owner.get(w);
    const item = id !== undefined ? this.running.get(id) : undefined;
    if (id !== undefined) this.running.delete(id);
    for (const worker of this.workers) worker.terminate();
    this.workers.length = 0;
    this.idle.length = 0;
    this.fallback = true;
    if (item) this.queue.unshift(item);
    this.pump();
  }

  private async runOnMainThread(item: Pending): Promise<void> {
    const { runTerrainJob } = await import('./terrainWorker');
    try {
      const res = runTerrainJob(item.job, null);
      item.resolve({ terrain: res.terrain, moons: res.moons, props: res.props, landmarks: res.landmarks, ms: res.ms });
    } catch (err) {
      item.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    this.idle.length = 0;
    for (const item of [...this.queue, ...this.running.values()]) item.reject(new Error('disposed'));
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
