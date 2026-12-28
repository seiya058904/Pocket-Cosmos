import * as THREE from 'three';
import { Rng } from '../core/rng';

// F1, F2-F1 and two stable cell attributes. Use a common 1 MiB field for ice,
// lava and cloud erosion. The two distances only need to be exact near a
// boundary. Saturate far from any site so each site can splat bounded rows.
const SIZE = 64;
const CELL = 8;
const PERIOD = SIZE / CELL;
const LIMIT = CELL * 1.25;
const MASK = SIZE - 1;

let shared: THREE.Data3DTexture | null = null;

export function acquireCellular(): THREE.Data3DTexture {
  if (shared) return shared;
  const cells = new THREE.Data3DTexture(build(), SIZE, SIZE, SIZE);
  cells.minFilter = cells.magFilter = THREE.LinearFilter;
  cells.wrapS = cells.wrapT = cells.wrapR = THREE.RepeatWrapping;
  cells.generateMipmaps = false;
  cells.needsUpdate = true;
  shared = cells;
  return cells;
}

function build(): Uint8Array {
  const count = SIZE ** 3;
  const data = new Uint8Array(count * 4);
  const d1 = new Float32Array(count).fill(LIMIT * LIMIT);
  const d2 = new Float32Array(count).fill(LIMIT * LIMIT);
  const rng = new Rng(0x63727573);
  const center = (i: number) => (i + 0.5 + (rng.next() - 0.5) * 0.82) * CELL - 0.5;
  for (let iz = 0; iz < PERIOD; iz++) {
    for (let iy = 0; iy < PERIOD; iy++) {
      for (let ix = 0; ix < PERIOD; ix++) {
        const px = center(ix), py = center(iy), pz = center(iz);
        const a = rng.next() * 256, b = rng.next() * 256;
        for (let z = Math.ceil(pz - LIMIT); z <= pz + LIMIT; z++) {
          const dz = (z - pz) ** 2;
          const ry = Math.sqrt(LIMIT * LIMIT - dz);
          for (let y = Math.ceil(py - ry); y <= py + ry; y++) {
            const d = dz + (y - py) ** 2;
            const row = ((z & MASK) * SIZE + (y & MASK)) * SIZE;
            const rx = Math.sqrt(LIMIT * LIMIT - d);
            for (let x = Math.ceil(px - rx); x <= px + rx; x++) {
              const i = row + (x & MASK);
              const dSq = d + (x - px) ** 2;
              if (dSq >= d2[i]) continue;
              if (dSq >= d1[i]) {
                d2[i] = dSq;
              } else {
                d2[i] = d1[i];
                d1[i] = dSq;
                data[i * 4 + 2] = a;
                data[i * 4 + 3] = b;
              }
            }
          }
        }
      }
    }
  }
  for (let i = 0; i < count; i++) {
    const f1 = Math.sqrt(d1[i]);
    data[4 * i] = Math.round(f1 * (255 / LIMIT));
    data[4 * i + 1] = Math.round((Math.sqrt(d2[i]) - f1) * (255 / LIMIT));
  }
  return data;
}
