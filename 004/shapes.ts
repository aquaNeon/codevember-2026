// SHAPES
// signed distance fields in model units, about one unit across

export type Shape = {
  name: string;
  sdf: (x: number, y: number, z: number) => number;
  shell: number;
};

export const SHAPES: Shape[] = [
  { name: "Sphere", sdf: (x, y, z) => len3(x, y, z) - 0.95, shell: 1 },
  { name: "Knot", sdf: knot, shell: 0.3 },
  { name: "Cube", sdf: cube, shell: 0.9 },
  { name: "Torus", sdf: torus, shell: 0.6 },
  { name: "Pebbles", sdf: pebbles, shell: 0.8 },
];

// CUBE
// a superellipsoid, flat faces with soft shoulders, tipped to show three faces
const CUBE_Y = 0.62;
const CUBE_X = 0.5;

function cube(x: number, y: number, z: number) {
  const cy = Math.cos(CUBE_Y);
  const sy = Math.sin(CUBE_Y);
  const u = x * cy - z * sy;
  const w0 = x * sy + z * cy;
  const cx = Math.cos(CUBE_X);
  const sx = Math.sin(CUBE_X);
  const v = y * cx - w0 * sx;
  const w = y * sx + w0 * cx;
  const e = 8;
  const q = (Math.abs(u) ** e + Math.abs(v) ** e + Math.abs(w) ** e) ** (1 / e);
  return (q - 0.74) * 0.9;
}

// TORUS
// tipped toward the eye so the hole reads
function torus(x: number, y: number, z: number) {
  const c = Math.cos(TORUS_TILT);
  const s = Math.sin(TORUS_TILT);
  const y2 = y * c - z * s;
  const z2 = y * s + z * c;
  return len3(Math.sqrt(x * x + z2 * z2) - 0.72, y2) - 0.3;
}

// PEBBLES
// two stones, smoothly fused
function pebbles(x: number, y: number, z: number) {
  const a = len3(x - NECK[0], y - NECK[1], z - NECK[2]) - 0.62;
  const b = len3(x - NECK[3], y - NECK[4], z - NECK[5]) - 0.5;
  return smin(a, b, 0.28);
}

// PLACEMENT
// torus tipped toward the eye so the hole reads; pebbles' two centres
export const TORUS_TILT = 1.05;
const NECK = [-0.38, -0.22, 0, 0.42, 0.3, -0.1];

// KNOT
// a trefoil tube; the nearest segment is searched near the last hit
const KNOT_N = 240;
export const KNOT_R = 0.15; // change knot tube thickness here
export const KNOT_S = 0.34;
const knotPts = new Float64Array(KNOT_N * 3);
const kp = { x: 0, y: 0, z: 0 };
for (let i = 0; i < KNOT_N; i++) {
  trefoil(i / KNOT_N, kp);
  knotPts[i * 3] = kp.x;
  knotPts[i * 3 + 1] = kp.y;
  knotPts[i * 3 + 2] = kp.z;
}
let knotHint = -1;

export function forget() {
  knotHint = -1;
}

function knot(x: number, y: number, z: number) {
  let best = Infinity;
  let at = 0;
  const from = knotHint < 0 ? 0 : knotHint - 6;
  const to = knotHint < 0 ? KNOT_N : knotHint + 6;
  for (let s = from; s < to; s++) {
    const i = ((s % KNOT_N) + KNOT_N) % KNOT_N;
    const j = (i + 1) % KNOT_N;
    const d = segment(x, y, z, i, j);
    if (d < best) {
      best = d;
      at = i;
    }
  }
  knotHint = at;
  return best - KNOT_R;
}

function segment(x: number, y: number, z: number, i: number, j: number) {
  const p = knotPts;
  const ax = p[i * 3];
  const ay = p[i * 3 + 1];
  const az = p[i * 3 + 2];
  const bx = p[j * 3] - ax;
  const by = p[j * 3 + 1] - ay;
  const bz = p[j * 3 + 2] - az;
  const t = Math.max(
    0,
    Math.min(1, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / (bx * bx + by * by + bz * bz)),
  );
  return len3(x - ax - bx * t, y - ay - by * t, z - az - bz * t);
}

// TREFOIL
// the knot's centre line at t in 0..1, into out
export function trefoil<T extends { x: number; y: number; z: number }>(t: number, out: T) {
  const a = t * Math.PI * 2;
  const r = (2 + Math.cos(3 * a)) * KNOT_S;
  out.x = r * Math.cos(2 * a);
  out.y = r * Math.sin(2 * a);
  out.z = Math.sin(3 * a) * KNOT_S;
  return out;
}

// RING
// the torus laid flat, axis z: the tie lays its wires here, then bends the loop
export const RING_R = 0.72;
export const RING_T = 0.3;
export const RING: Shape = {
  name: "Ring",
  sdf: (x, y, z) => len3(Math.sqrt(x * x + y * y) - RING_R, z) - RING_T,
  shell: 0.6,
};

// PRIMITIVES
function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function len3(x: number, y: number, z = 0) {
  return Math.sqrt(x * x + y * y + z * z);
}
