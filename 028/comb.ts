export const H = Math.sqrt(3) / 2;

export const COMB = {
  depth: 1.3,
  jitter: 0.07,
  wall: 0.03, // change wall half width here
  bead: 0.055,
  pit: 0.16,
  tilt: 0.13,
  ragged: 0.36, // change edge unevenness here
  edge: 0.4, // change bottom edge definition here
  soft: 0.45, // change roll thickness here
  edgeY: -1.5,
  edgeYTall: -1.9,
  arc: 0.05,
  arcX: 1.0,
  backZ: -9,
};

export const BUILD = {
  rowS: 22,
  rowsPerPx: 1 / 700,
  maxRowsPerS: 2.4,
  tauS: 0.45,
  hoursPerRow: 2,
  cellsPerRow: 37,
  gramsPerRow: 5.6,
  startCells: 2186,
  startGrams: 318,
};

// GLOW
// the fixed backlight and the pointer lift on top
export const GLOW = {
  home: [0.3, 0.4],
  homeTall: [0.1, 0.3],
  z: -6,
  gain: 1.1, // change backlight strength here
  wide: [4.6, 2.7], // change glow radii here
  spread: 2.3,
  lift: 0.2, // change pointer lift here
  lean: 0.1, // change pointer lean here
  tauS: 1.3,
  fadeS: 1.1,
};

// GRADE
export const GRADE = {
  bloom: 0.2, // change bloom here
  shafts: 0.2, // change shafts here
  vignette: 0.45, // change vignette here
  crush: 0.25, // change shadow crush here
};

export const CAM = {
  dist: 18,
  spanWide: 6.6,
  spanTall: 4.8,
  yaw: 0.03,
  pitch: -0.07,
  tiltRad: 0.2,
  radPerPx: 0.0016,
  tauS: 0.5,
  backS: 2.8,
};

export const STRIDE = 4;
export const MAX_CELLS = 420;

export type Cells = {
  a: Float32Array;
  c0: Float32Array;
  c1: Float32Array;
  c2: Float32Array;
  k: Float32Array;
  j0: Float32Array;
  j1: Float32Array;
};

// HASH
function hash(x: number, y: number, s: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

// LATTICE
// voronoi of a jittered triangular lattice, neighbours share corners
const PX = new Float64Array(7);
const PY = new Float64Array(7);
const JIT = new Float64Array(6);

// RAGGED EDGE
// one offset per corner, symmetric in the three cells that share it
function wobble(sum: number) {
  return ((sum - Math.floor(sum)) * 2 - 1) * COMB.ragged;
}

function crown(c: number, r: number) {
  const o = r & 1;
  return wobble(hash(c, r, 9) + hash(c + o, r - 1, 9) + hash(c + o - 1, r - 1, 9));
}

function ids(c: number, r: number) {
  const o = r & 1;
  JIT[0] = hash(c + 1, r, 9);
  JIT[1] = hash(c + o, r - 1, 9);
  JIT[2] = hash(c + o - 1, r - 1, 9);
  JIT[3] = hash(c - 1, r, 9);
  JIT[4] = hash(c + o - 1, r + 1, 9);
  JIT[5] = hash(c + o, r + 1, 9);
}

function put(i: number, col: number, row: number, base: number) {
  const x = col + 0.5 * (row & 1) + (hash(col, row, 1) - 0.5) * 2 * COMB.jitter;
  const y = -H * row + (hash(col, row, 2) - 0.5) * 2 * COMB.jitter;
  PX[i] = x + 0.11 * Math.sin(x * 0.47 + y * 0.53 + 1.3) + 0.05 * Math.sin(x * 1.21 - y * 1.1);
  PY[i] =
    y + H * base + 0.11 * Math.sin(x * 0.39 - y * 0.69 + 4.1) + 0.05 * Math.sin(x * 1.07 + y * 1.3);
}

export function fill(
  out: Cells,
  base: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): number {
  let n = 0;
  const r0 = Math.floor(base - y1 / H);
  const r1 = Math.ceil(base - y0 / H);
  const c0 = Math.floor(x0);
  const c1 = Math.ceil(x1);
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      if (n >= MAX_CELLS) return n;
      const o = r & 1;
      put(0, c, r, base);
      put(1, c + 1, r, base);
      put(2, c + o, r - 1, base);
      put(3, c + o - 1, r - 1, base);
      put(4, c - 1, r, base);
      put(5, c + o - 1, r + 1, base);
      put(6, c + o, r + 1, base);
      const cx = PX[0];
      const cy = PY[0];
      const i = n * STRIDE;
      out.a[i] = cx;
      out.a[i + 1] = cy;
      out.a[i + 2] = hash(c, r, 3);
      out.a[i + 3] = hash(c, r, 4);
      const own = hash(c, r, 9);
      ids(c, r);
      out.j1[i + 2] = crown(c + o, r - 1);
      out.j1[i + 3] = crown(c + o - 1, r - 1);
      for (let j = 0; j < 6; j++) {
        const sum = own + JIT[j] + JIT[(j + 1) % 6];
        const jt = wobble(sum);
        if (j < 4) out.j0[i + j] = jt;
        else out.j1[i + j - 4] = jt;
        const bx = PX[1 + j] - cx;
        const by = PY[1 + j] - cy;
        const k = 1 + ((j + 1) % 6);
        const ex = PX[k] - cx;
        const ey = PY[k] - cy;
        const d = 2 * (bx * ey - by * ex);
        const bb = bx * bx + by * by;
        const ee = ex * ex + ey * ey;
        const t = j < 2 ? out.c0 : j < 4 ? out.c1 : out.c2;
        const p = i + (j % 2) * 2;
        t[p] = (ey * bb - by * ee) / d;
        t[p + 1] = (bx * ee - ex * bb) / d;
      }
      out.k[i] = hash(c, r, 5);
      out.k[i + 1] = hash(c, r, 6);
      out.k[i + 2] = hash(c, r, 7);
      out.k[i + 3] = hash(c, r, 8);
      n++;
    }
  return n;
}
