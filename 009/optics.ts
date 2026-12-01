import {
  ClampToEdgeWrapping,
  Data3DTexture,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RGBAFormat,
  RepeatWrapping,
} from "three";

export const LUT_NM = 2800;
export const FILM_N = 1.5;

const LUT_PX = 2048;
const NOISE_PX = 64;
const NOISE_CELLS = 8;

// NEWTON
// one film interference colour per optical thickness, cie 1931 fits, d65-ish white
export function newton() {
  const out = new Uint16Array(LUT_PX * 4);
  const g = (x: number, m: number, a: number, b: number) =>
    Math.exp(-0.5 * ((x - m) / (x < m ? a : b)) ** 2);
  const cmf: number[][] = [];
  const white = [0, 0, 0];
  for (let l = 385; l <= 745; l += 5) {
    const x = 1.056 * g(l, 599.8, 37.9, 31) + 0.362 * g(l, 442, 16, 26.7);
    const y = 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1);
    const z = 1.217 * g(l, 437, 11.8, 36) + 0.681 * g(l, 459, 26, 13.8);
    const c = [x - 0.065 * g(l, 501.1, 20.4, 26.2), y, z];
    cmf.push([l, ...c]);
    for (let k = 0; k < 3; k++) white[k] += c[k];
  }
  const D65 = [0.9505, 1, 1.089];
  for (let i = 0; i < LUT_PX; i++) {
    const h = (i / (LUT_PX - 1)) * LUT_NM;
    const xyz = [0, 0, 0];
    for (const [l, ...c] of cmf) {
      const s = Math.sin((2 * Math.PI * FILM_N * h) / l) ** 2;
      for (let k = 0; k < 3; k++) xyz[k] += (c[k] * s * D65[k]) / white[k];
    }
    const [x, y, z] = xyz;
    const rgb = [
      3.2406 * x - 1.5372 * y - 0.4986 * z,
      -0.9689 * x + 1.8758 * y + 0.0415 * z,
      0.0557 * x - 0.204 * y + 1.057 * z,
    ];
    for (let k = 0; k < 3; k++) out[i * 4 + k] = DataUtils.toHalfFloat(Math.max(0, rgb[k]));
    out[i * 4 + 3] = DataUtils.toHalfFloat(1);
  }
  const t = new DataTexture(out, LUT_PX, 1, RGBAFormat, HalfFloatType);
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

// NOISE
// four tiling gradient fields
export function noise() {
  const n = NOISE_PX;
  const c = NOISE_CELLS;
  let seed = 77;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const grad = Float32Array.from({ length: c ** 3 * 12 }, () => rnd() * 2 - 1);
  const out = new Uint16Array(n ** 3 * 4);
  const cell = new Int32Array(n);
  const part = new Float32Array(n);
  const ramp = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i / n) * c;
    cell[i] = Math.floor(p);
    const f = p - cell[i];
    part[i] = f;
    ramp[i] = f * f * f * (f * (f * 6 - 15) + 10);
  }
  let o = 0;
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        for (let ch = 0; ch < 4; ch++) {
          let v = 0;
          for (let k = 0; k < 8; k++) {
            const a = k & 1;
            const b = (k >> 1) & 1;
            const d = k >> 2;
            const at =
              ((((cell[z] + d) % c) * c + ((cell[y] + b) % c)) * c + ((cell[x] + a) % c)) * 12 +
              ch * 3;
            const w =
              (a ? ramp[x] : 1 - ramp[x]) *
              (b ? ramp[y] : 1 - ramp[y]) *
              (d ? ramp[z] : 1 - ramp[z]);
            v +=
              w *
              (grad[at] * (part[x] - a) +
                grad[at + 1] * (part[y] - b) +
                grad[at + 2] * (part[z] - d));
          }
          out[o++] = DataUtils.toHalfFloat(0.5 + v * 0.59);
        }
  const t = new Data3DTexture(out, n, n, n);
  t.format = RGBAFormat;
  t.type = HalfFloatType;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
