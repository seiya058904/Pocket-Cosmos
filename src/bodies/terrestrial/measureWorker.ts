/**
 * Appraisal measurement worker (game systems): runs the canonical terrestrial measurement
 * (f=64 mesh, fixed prop budget, area-weighted pass) off the main thread. See measure.ts.
 */
import { measureRender, type MeasureJob, type MeasureJobResult } from './measure';

interface WorkerScope {
  onmessage: ((event: MessageEvent<MeasureJob>) => void) | null;
  postMessage(message: MeasureJobResult): void;
}

const ctx = self as unknown as WorkerScope;

ctx.onmessage = (event: MessageEvent<MeasureJob>) => {
  const job = event.data;
  try {
    ctx.postMessage({ id: job.id, ok: true, features: measureRender(job.render, job.seed) });
  } catch (err) {
    ctx.postMessage({ id: job.id, ok: false, error: String(err) });
  }
};
