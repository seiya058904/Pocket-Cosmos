import assert from 'node:assert/strict';
import test from 'node:test';
import { DataUtils } from 'three';
import { makeOpticalDepth, MIE_HEIGHT, RAYLEIGH_HEIGHT } from '../src/render/opticalDepth';

test('solar optical depth stays accurate from grazing light to zenith on thin and thick worlds', () => {
  const lut = makeOpticalDepth();
  const { width, height, depth, data } = lut.image;
  assert.ok(data instanceof Uint16Array);
  assert.equal(data.byteLength, 96 * 1024);
  const sample = (x: number, y: number, z: number, channel: number) => {
    const xyz = [x * (width - 1), y * (height - 1), z * (depth - 1)];
    const cell = xyz.map((p, i) => Math.min(Math.floor(p), [width, height, depth][i] - 2));
    let value = 0;
    for (let n = 0; n < 8; n++) {
      let weight = 1;
      const [i, j, k] = cell.map((c, axis) => {
        const b = (n >> axis) & 1;
        weight *= b ? xyz[axis] - c : 1 - (xyz[axis] - c);
        return c + b;
      });
      value += weight * DataUtils.fromHalfFloat(data[((k * height + j) * width + i) * 2 + channel]);
    }
    return value;
  };
  try {
    for (const thickness of [0.02, 0.033, 0.057, 0.109, 0.182, 0.31, 0.495, 0.64]) {
      for (const altitude of [0, 0.017, 0.095, 0.28, 0.61, 0.96, 1]) {
        const r = 1 + thickness * altitude;
        const horizon = -Math.sqrt(1 - 1 / (r * r));
        for (const fraction of [0, 0.005, 0.05, 0.175, 0.56, 1]) {
          const mu = horizon + (1 - horizon) * fraction;
          const dy = r * mu;
          const dx = r * Math.sqrt(1 - mu * mu);
          const distance = Math.sqrt(Math.max(0, (1 + thickness) ** 2 - dx * dx)) - dy;
          const step = distance / 1024;
          for (const [ch, scale] of [RAYLEIGH_HEIGHT, MIE_HEIGHT].entries()) {
            let reference = 0;
            for (let n = 0; n < 1024; n++) {
              const h = Math.hypot(dx, dy + (n + 0.5) * step) - 1;
              reference += Math.exp(-h / (thickness * scale)) * step;
            }
            const path = thickness * sample(Math.sqrt(fraction), Math.sqrt(altitude), Math.log2(thickness / 0.02) / 5, ch);
            const attn = (length: number) => Math.exp(-length * 0.2 / (scale * thickness));
            assert.ok(Math.abs(attn(path) - attn(reference)) < 0.008,
              JSON.stringify({ thickness, altitude, fraction, scale, path, reference }));
          }
        }
      }
    }
  } finally {
    lut.dispose();
  }
});
