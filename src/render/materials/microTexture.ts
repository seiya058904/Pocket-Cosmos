import * as THREE from 'three';
import { Rng } from '../../core/rng';

const SIZE = 256;
const PERIOD = 16;
const LAYERS = 5;
let shared: THREE.DataArrayTexture | null = null;

function sampleTile(lattice: Float32Array, period: number, px: number, py: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const tx = px - ix;
  const ty = py - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const x0 = ((ix % period) + period) % period;
  const y0 = ((iy % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const top = lattice[y0 * period + x0] + (lattice[y0 * period + x1] - lattice[y0 * period + x0]) * sx;
  const bottom = lattice[y1 * period + x0] + (lattice[y1 * period + x1] - lattice[y1 * period + x0]) * sx;
  return top + (bottom - top) * sy;
}

/** Session-wide multi-octave tileable micro-relief for rock, sand, vegetation, ice and regolith. */
export function acquireTerrainMicroTexture(): THREE.DataArrayTexture {
  if (shared) return shared;
  const data = new Uint8Array(SIZE * SIZE * LAYERS);
  const rng = new Rng(0x74657272);
  const p2 = PERIOD * 2;
  const p3 = PERIOD * 4;
  for (let layer = 0; layer < LAYERS; layer++) {
    const l1 = Float32Array.from({ length: PERIOD * PERIOD }, () => rng.next());
    const l2 = Float32Array.from({ length: p2 * p2 }, () => rng.next());
    const l3 = Float32Array.from({ length: p3 * p3 }, () => rng.next());
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const u = x / SIZE;
        const v = y / SIZE;
        const n1 = sampleTile(l1, PERIOD, u * PERIOD, v * PERIOD);
        const n2 = sampleTile(l2, p2, u * p2, v * p2);
        const n3 = sampleTile(l3, p3, u * p3, v * p3);
        const n = n1 * 0.56 + n2 * 0.29 + n3 * 0.15;
        const grain = (rng.next() - 0.5) * 0.14;
        let h: number;
        switch (layer) {
          case 0: // stratified rock
            h = 0.5 + (n - 0.5) * 0.82 + 0.12 * Math.sin((v * 8 + n1 * 0.65) * Math.PI * 2) + grain;
            break;
          case 1: // wind-rippled sand
            h = 0.5 + 0.24 * Math.sin((v * 10 + n1 * 0.35 + n2 * 0.12) * Math.PI * 2) + (n3 - 0.5) * 0.22 + grain;
            break;
          case 2: // organic turf / canopy floor
            h = 0.5 + (n1 - 0.5) * 0.48 + (n2 - 0.5) * 0.36 + (n3 - 0.5) * 0.28 + grain * 1.1;
            break;
          case 3: // wind-carved sastrugi ice/snow
            h = 0.42 + 0.42 * Math.pow(1 - Math.abs(2 * (n1 * 0.65 + n2 * 0.35) - 1), 3.4) + (n3 - 0.5) * 0.16 + grain * 0.5;
            break;
          default: // pitted regolith
            h = 0.48 + (n - 0.5) * 0.54 - 0.16 * Math.pow(Math.max(0, n2 - 0.65) / 0.35, 2) + grain * 1.2;
            break;
        }
        data[(layer * SIZE + y) * SIZE + x] = Math.round(Math.max(0, Math.min(1, h)) * 255);
      }
    }
  }
  shared = new THREE.DataArrayTexture(data, SIZE, SIZE, LAYERS);
  shared.format = THREE.RedFormat;
  shared.minFilter = THREE.LinearMipmapLinearFilter;
  shared.magFilter = THREE.LinearFilter;
  shared.wrapS = shared.wrapT = THREE.RepeatWrapping;
  shared.generateMipmaps = true;
  shared.needsUpdate = true;
  return shared;
}
