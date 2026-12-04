import { KNOT_R, RING_R, RING_T, trefoil, type Shape } from "./shapes";

// TIE
// wires in tube coordinates on both shapes, paired so each slides only a little

const SAMPLES = 2048;
const KNOT_SCALE = KNOT_R / RING_T;
const TAU = Math.PI * 2;

// KNOT RING
// a straight-on stand-in for the knot tube: same length, same thickness, a cheap distance
const arc = new Float64Array(SAMPLES + 1);
const tmp = { x: 0, y: 0, z: 0 };
let px = 0;
let py = 0;
let pz = 0;
for (let s = 0; s <= SAMPLES; s++) {
  trefoil(s / SAMPLES, tmp);
  arc[s] = s === 0 ? 0 : arc[s - 1] + Math.hypot(tmp.x - px, tmp.y - py, tmp.z - pz);
  px = tmp.x;
  py = tmp.y;
  pz = tmp.z;
}
const KNOT_LEN = arc[SAMPLES];
export const KNOT_RING: Shape = {
  name: "KnotRing",
  sdf: (x, y, z) => Math.hypot(Math.sqrt(x * x + y * y) - KNOT_LEN / TAU, z) - KNOT_R,
  shell: 0.3,
};

// RING
// along runs against the angle, round is measured from the outward radius toward -z
export function ringAlong(src: Float32Array, out: Float32Array, curves: number, nodes: number) {
  along(src, out, nodes, 0, curves, RING_R, RING_T, 1, false);
}

// KNOT
// laid on the stand-in, along remapped by arc length onto the trefoil, height in ring units
export function knotAlong(
  src: Float32Array,
  out: Float32Array,
  nodes: number,
  c0: number,
  c1: number,
) {
  along(src, out, nodes, c0, c1, KNOT_LEN / TAU, KNOT_R, KNOT_SCALE, true);
}

function along(
  src: Float32Array,
  out: Float32Array,
  nodes: number,
  c0: number,
  c1: number,
  R: number,
  T: number,
  scale: number,
  remap: boolean,
) {
  for (let c = c0; c < c1; c++)
    for (let i = 0; i < nodes; i++) {
      const q = (c * nodes + i) * 3;
      const x = src[q];
      const y = src[q + 1];
      const z = src[q + 2];
      const rho = Math.sqrt(x * x + y * y) - R;
      const o = (c * nodes + i) * 4;
      const u = wrap(-Math.atan2(y, x) / TAU);
      out[o] = remap ? byArc(u) : u;
      out[o + 1] = Math.atan2(-z, rho);
      out[o + 2] = (Math.sqrt(rho * rho + z * z) - T) / scale;
      out[o + 3] = out[o + 2];
    }
  unwrap(out, nodes, c0, c1);
}

// BY ARC
// share of the trefoil's length into its parameter
function byArc(f: number) {
  const target = f * KNOT_LEN;
  let lo = 0;
  let hi = SAMPLES;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arc[mid] < target) lo = mid;
    else hi = mid;
  }
  const span = arc[hi] - arc[lo] || 1;
  return (lo + (target - arc[lo]) / span) / SAMPLES;
}

// PAIR
// both sorted along the loop and matched in order; shifted and flipped to sit close
export function pair(
  ring: Float32Array,
  knot: Float32Array,
  out: Float32Array,
  curves: number,
  nodes: number,
) {
  const mid = (q: Float32Array, c: number) => q[(c * nodes + (nodes >> 1)) * 4];
  const byRing = sorted(curves, (c) => wrap(mid(ring, c)));
  const byKnot = sorted(curves, (c) => wrap(mid(knot, c)));
  for (let r = 0; r < curves; r++) {
    const a = byRing[r];
    const b = byKnot[r];
    const shift = Math.round(mid(ring, a) - mid(knot, b));
    const ra = ring[(a * nodes + nodes - 1) * 4] - ring[a * nodes * 4];
    const kb = knot[(b * nodes + nodes - 1) * 4] - knot[b * nodes * 4];
    const flip = ra * kb < 0;
    for (let i = 0; i < nodes; i++) {
      const from = (b * nodes + (flip ? nodes - 1 - i : i)) * 4;
      const o = (a * nodes + i) * 4;
      out[o] = knot[from] + shift;
      out[o + 1] = knot[from + 1];
      out[o + 2] = knot[from + 2];
      out[o + 3] = knot[from + 3];
    }
  }
}

function sorted(n: number, key: (c: number) => number) {
  const keys = new Float64Array(n);
  for (let c = 0; c < n; c++) keys[c] = key(c);
  return Array.from({ length: n }, (_, c) => c).sort((x, y) => keys[x] - keys[y]);
}

function wrap(u: number) {
  return u - Math.floor(u);
}

// UNWRAP
// along and round made continuous down each wire, so blending between nodes never jumps
function unwrap(q: Float32Array, nodes: number, c0: number, c1: number) {
  for (let c = c0; c < c1; c++)
    for (let i = 1; i < nodes; i++) {
      const o = (c * nodes + i) * 4;
      const p = o - 4;
      q[o] -= Math.round(q[o] - q[p]);
      q[o + 1] -= Math.round((q[o + 1] - q[p + 1]) / TAU) * TAU;
    }
}
