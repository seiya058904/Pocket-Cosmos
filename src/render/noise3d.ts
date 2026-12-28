import * as THREE from 'three';
import { Rng } from '../core/rng';

/*
 * A shared, tileable 64³ RGBA8 texture of four independent gradient-noise channels (8 lattice
 * cells per tile). Volumes and discs build fBm from a few hardware-filtered fetches instead of
 * evaluating simplex noise per sample. Created on first use and kept for the session (1 MB):
 * it is also used by land, weather and sea materials. Reusing the same texture across specimens
 * avoids allocation, data transfer and an unnecessary main-thread stall while browsing.
 */

const SIZE = 64;
const PERIOD = 8;

let texture: THREE.Data3DTexture | null = null;

export function acquireNoise3D(): THREE.Data3DTexture {
  if (!texture) {
    texture = new THREE.Data3DTexture(buildNoiseData(), SIZE, SIZE, SIZE);
    texture.format = THREE.RGBAFormat;
    texture.type = THREE.UnsignedByteType;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
    texture.generateMipmaps = false;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
  }
  return texture;
}

/** Views still release what they acquired; the shared texture itself stays (see above). */
export function releaseNoise3D(): void {}

function buildNoiseData(): Uint8Array {
  const N = SIZE;
  const P = PERIOD;
  const cell = N / P;
  const data = new Uint8Array(N * N * N * 4);
  const rng = new Rng(0x6e6f6973);
  // Per in-cell offset: fractional position and quintic fade weight (same for every axis).
  const frac = new Float32Array(cell);
  const fade = new Float32Array(cell);
  for (let i = 0; i < cell; i++) {
    const f = (i + 0.5) / cell;
    frac[i] = f;
    fade[i] = f * f * f * (f * (f * 6 - 15) + 10);
  }
  const G = P * P * P;
  const gx = new Float32Array(G);
  const gy = new Float32Array(G);
  const gz = new Float32Array(G);
  const gi = (x: number, y: number, z: number) => ((z % P) * P + (y % P)) * P + (x % P);
  for (let ch = 0; ch < 4; ch++) {
    for (let i = 0; i < G; i++) {
      const v = rng.unitVector();
      gx[i] = v[0];
      gy[i] = v[1];
      gz[i] = v[2];
    }
    for (let z = 0; z < N; z++) {
      const zc = (z / cell) | 0;
      const zf = frac[z % cell];
      const wz = fade[z % cell];
      for (let y = 0; y < N; y++) {
        const yc = (y / cell) | 0;
        const yf = frac[y % cell];
        const wy = fade[y % cell];
        for (let x = 0; x < N; x += cell) {
          const xc = x / cell;
          // A corner gradient is affine along one row of the lattice. Interpolate
          // the YZ plane once for the row, leaving just two lines per X sample.
          let slope0 = 0, slope1 = 0, base0 = 0, base1 = 0;
          for (let c = 0; c < 4; c++) {
            const dy = c & 1;
            const dz = c >> 1;
            const w = (dy ? wy : 1 - wy) * (dz ? wz : 1 - wz);
            const a = gi(xc, yc + dy, zc + dz);
            const b = gi(xc + 1, yc + dy, zc + dz);
            slope0 += gx[a] * w;
            slope1 += gx[b] * w;
            base0 += (gy[a] * (yf - dy) + gz[a] * (zf - dz)) * w;
            base1 += (gy[b] * (yf - dy) + gz[b] * (zf - dz)) * w;
          }
          const offset = ((z * N + y) * N + x) * 4 + ch;
          for (let i = 0; i < cell; i++) {
            const f = frac[i];
            const acc = (base0 + slope0 * f) * (1 - fade[i]) + (base1 + slope1 * (f - 1)) * fade[i];
            const v = 0.5 + acc * 0.85;
            data[offset + i * 4] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
          }
        }
      }
    }
  }
  return data;
}
