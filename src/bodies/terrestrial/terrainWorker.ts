/**
 * Terrain generation worker for Pocket Cosmos: runs Tiny Planet's DOM-free generator off the main
 * thread. Unlike the upstream single-flight worker, every job carries its own id and an optional
 * fixed mesh frequency, so many bodies (hero, museum orbs, appraisal meshes) can be generated
 * concurrently and deterministically. Props and landmarks are placed here too, so the main thread
 * never stalls on placement during a birth sequence.
 */
import { bakeHeightFace, bakeHeightField, generateMoons, generateTerrain, type HeightFieldSize, type MeshData, type MoonResult, type TerrainResult } from '../../planet/generator';
import { findLandmarks, type Landmarks } from '../../planet/landmarks';
import { effectiveHeightScale, type PlanetParams, type ShapeParams } from '../../planet/params';
import { placeProps, surfaceIndex, type PropPlacement, type SurfaceIndex } from '../../planet/props';

export interface TerrainJob {
  id: number;
  shape: ShapeParams;
  terrain: boolean;
  moons: boolean;
  preview: boolean;
  /** A single independent face of a hero's high-resolution relief map. */
  heightFace?: { index: number; size: HeightFieldSize };
  /** Fixed icosphere frequency (ignores detail/quality), e.g. for appraisal measurements. */
  frequency?: number;
  /** Place surface props on the new mesh with these parameters and instance budget. */
  props?: { params: PlanetParams; maxInstances: number; heightFieldSize?: HeightFieldSize; flight?: boolean };
}

export interface TerrainJobResult {
  id: number;
  ok: boolean;
  ms: number;
  error?: string;
  terrain?: TerrainResult;
  heightFace?: { index: number; data: Uint16Array };
  moons?: MoonResult[];
  props?: PropPlacement;
  landmarks?: Landmarks;
  flightIndex?: SurfaceIndex;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<TerrainJob>) => void) | null;
  postMessage(message: TerrainJobResult, transfer?: Transferable[]): void;
}

/** Runs one job (also used by the main-thread fallback). */
export function runTerrainJob(job: TerrainJob, transfer: Transferable[] | null): TerrainJobResult {
  const t0 = performance.now();
  const res: TerrainJobResult = { id: job.id, ok: true, ms: 0 };
  if (job.heightFace) {
    const { index, size } = job.heightFace;
    const data = bakeHeightFace(job.shape, size, index);
    res.heightFace = { index, data };
    if (transfer) transfer.push(data.buffer);
  }
  if (job.terrain) {
    res.terrain = generateTerrain(job.shape, job.preview, job.frequency);
    if (job.props?.heightFieldSize && !job.shape.lowPoly) {
      const field = bakeHeightField(job.shape, job.props.heightFieldSize);
      res.terrain.heightField = field;
      if (transfer) for (const face of field.faces) transfer.push(face.buffer);
    }
    if (job.props) {
      const mesh = res.terrain.mesh;
      res.props = placeProps(mesh, job.props.params, job.props.maxInstances);
      if (job.props.flight && transfer) {
        res.flightIndex = surfaceIndex(mesh);
        transfer.push(res.flightIndex.start.buffer, res.flightIndex.items.buffer);
      }
      res.landmarks = findLandmarks(mesh, res.props, job.props.params, effectiveHeightScale(job.shape));
    }
    if (transfer) transferMesh(res.terrain.mesh, transfer);
  }
  if (job.moons) {
    res.moons = generateMoons(job.shape.seed, job.shape.moons, job.shape.lowPoly);
    if (transfer) for (const m of res.moons) transferMesh(m.mesh, transfer);
  }
  if (transfer && res.props) {
    for (const s of res.props.sets) {
      transfer.push(s.positions.buffer, s.ups.buffer, s.forwards.buffer, s.scales.buffer, s.colors.buffer, s.colors2.buffer, s.variants.buffer, s.births.buffer);
    }
  }
  res.ms = performance.now() - t0;
  return res;
}

function transferMesh(mesh: MeshData, out: Transferable[]): void {
  out.push(mesh.positions.buffer, mesh.normals.buffer, mesh.data.buffer, mesh.ao.buffer);
  if (mesh.indices) out.push(mesh.indices.buffer);
}

// Only install the message handler inside a worker (the module is also imported by the fallback).
const isWorker = typeof (globalThis as { document?: unknown }).document === 'undefined' && typeof self !== 'undefined';
if (isWorker) {
  const ctx = self as unknown as WorkerScope;
  ctx.onmessage = (event: MessageEvent<TerrainJob>) => {
    const job = event.data;
    const t0 = performance.now();
    try {
      const transfer: Transferable[] = [];
      const res = runTerrainJob(job, transfer);
      ctx.postMessage(res, transfer);
    } catch (err) {
      ctx.postMessage({ id: job.id, ok: false, ms: performance.now() - t0, error: String(err) });
    }
  };
}
