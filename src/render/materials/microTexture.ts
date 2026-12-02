import * as THREE from 'three';
import { Rng } from '../../core/rng';

const SIZE = 64;
const PERIOD = 8;
const LAYERS = 5;
let shared: THREE.DataArrayTexture | null = null;

/** Session-wide linear roughness, tiled height for rock, sand, vegetation, ice and regolith. */
export function acquireTerrainMicroTexture(): THREE.DataArrayTexture {
  if (shared) return shared;
  const data = new Uint8Array(SIZE * SIZE * LAYERS);
  const rng = new Rng(0x74657272);
  for (let layer = 0; layer < LAYERS; layer++) {
    const lattice = Float32Array.from({ length: PERIOD * PERIOD }, () => rng.next());
    const at = (x: number, y: number) => lattice[(y % PERIOD) * PERIOD + (x % PERIOD)];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const px = x * PERIOD / SIZE;
        const py = y * PERIOD / SIZE;
        const ix = Math.floor(px);
        const iy = Math.floor(py);
        const tx = px - ix;
        const ty = py - iy;
        const sx = tx * tx * (3 - 2 * tx);
        const sy = ty * ty * (3 - 2 * ty);
        const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
        const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
        const n = top + (bottom - top) * sy;
        const grain = rng.next() - 0.5;
        let h: number;
        switch (layer) {
          case 0: h = 0.5 + (n - 0.5) * 0.85 + grain * 0.16; break;
          case 1: h = 0.5 + 0.25 * Math.sin((y / SIZE * 5 + n * 0.15) * Math.PI * 2) + grain * 0.2; break;
          case 2: h = 0.5 + (n - 0.5) * 0.55 + grain * 0.5; break;
          case 3: h = 0.38 + 0.45 * Math.pow(1 - Math.abs(2 * n - 1), 5) + grain * 0.08; break;
          default: h = 0.48 + (n - 0.5) * 0.48 + grain * 0.58; break;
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
