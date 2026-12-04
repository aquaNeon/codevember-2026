import { forget, type Shape } from "./shapes";

// WALK
// scribbles: wander over the surface along a swirl, now and then a loop lifts off

export const CURVE = {
  points: 64,
  step: 0.036,
  turn: 0.24, // change how restless a line is here
  flow: 0.3,
  loops: 0.05,
  loopH: 0.07,
  strays: 0.008,
};

const EPS = 0.003;
const g = new Float64Array(4);

// SEED
// one stream per curve, so a shape can be drawn a few curves per frame
let state = 0;

function reseed(seed: number) {
  state = seed >>> 0;
}

function rand() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// GRADIENT
// tetrahedral, leaves the unit normal in g and returns the distance
function grad(f: Shape["sdf"], x: number, y: number, z: number) {
  const a = f(x + EPS, y - EPS, z - EPS);
  const b = f(x - EPS, y - EPS, z + EPS);
  const c = f(x - EPS, y + EPS, z - EPS);
  const d = f(x + EPS, y + EPS, z + EPS);
  const nx = a - b - c + d;
  const ny = -a - b + c + d;
  const nz = -a + b - c + d;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  g[0] = nx / l;
  g[1] = ny / l;
  g[2] = nz / l;
  g[3] = (a + b + c + d) / 4;
  return g[3];
}

const p = new Float64Array(3);

function project(f: Shape["sdf"], iters: number) {
  let d = 0;
  for (let k = 0; k < iters; k++) {
    d = grad(f, p[0], p[1], p[2]);
    p[0] -= g[0] * d;
    p[1] -= g[1] * d;
    p[2] -= g[2] * d;
  }
  return d;
}

// WALK
// curves from..to; positions and lift, then normals, a texel per point
export function walk(
  shape: Shape,
  curves: number,
  seed: number,
  out: Float32Array,
  from: number,
  to: number,
  starts: Float32Array | null = null,
  stride = 0,
) {
  const f = shape.sdf;
  const P = CURVE.points;
  const nOff = curves * P * 4;
  reseed(seed);
  const ax = (rand() - 0.5) * 0.6;
  const az = (rand() - 0.5) * 0.6;
  for (let c = from; c < to; c++) {
    reseed(seed * 7919 + c * 104729);
    // SEED
    // from where this wire ended on the last shape, else anywhere on the skin
    let dx = rand() - 0.5;
    let dy = rand() - 0.5;
    let dz = rand() - 0.5;
    let placed = false;
    if (starts) {
      const e = (c * stride + stride - 1) * 3;
      forget();
      p[0] = starts[e];
      p[1] = starts[e + 1];
      p[2] = starts[e + 2];
      dx = starts[e] - starts[e - 3];
      dy = starts[e + 1] - starts[e - 2];
      dz = starts[e + 2] - starts[e - 1];
      placed = Math.abs(project(f, 8)) < 0.01;
    }
    for (let tries = 0; tries < 40 && !placed; tries++) {
      forget();
      p[0] = (rand() - 0.5) * 2.4;
      p[1] = (rand() - 0.5) * 2.8 - 0.15;
      p[2] = (rand() - 0.5) * 2.4;
      placed = Math.abs(project(f, 8)) < 0.01;
    }
    let w = 0;
    const loop = rand() < CURVE.loops;
    const stray = rand() < CURVE.strays;
    const at = rand() * P;
    const span = 8 + rand() * 18;
    const high = CURVE.loopH * (0.4 + rand());
    for (let i = 0; i < P; i++) {
      const nx = g[0];
      const ny = g[1];
      const nz = g[2];

      // LIFT
      let h = 0.004 + rand() * 0.006;
      if (loop)
        h +=
          high *
          Math.max(0, Math.sin(((i - at) / span) * Math.PI)) *
          (Math.abs(i - at) < span ? 1 : 0);
      if (stray) h += 0.08 + 0.25 * Math.sin((i / P) * Math.PI);
      const o = (c * P + i) * 4;
      out[o] = p[0] + nx * h;
      out[o + 1] = p[1] + ny * h;
      out[o + 2] = p[2] + nz * h;
      out[o + 3] = h;
      out[nOff + o] = nx;
      out[nOff + o + 1] = ny;
      out[nOff + o + 2] = nz;

      // TURN
      // spin about the normal, drift along the swirl
      w = w * 0.94 + (rand() - 0.5) * CURVE.turn;
      let tx = dy * nz - dz * ny;
      let ty = dz * nx - dx * nz;
      let tz = dx * ny - dy * nx;
      dx += tx * w;
      dy += ty * w;
      dz += tz * w;
      tx = ny * az - nz * 1;
      ty = nz * ax - nx * az;
      tz = nx * 1 - ny * ax;
      dx += tx * CURVE.flow;
      dy += ty * CURVE.flow;
      dz += tz * CURVE.flow;
      const dn = dx * nx + dy * ny + dz * nz;
      dx -= nx * dn;
      dy -= ny * dn;
      dz -= nz * dn;
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      p[0] += dx * CURVE.step;
      p[1] += dy * CURVE.step;
      p[2] += dz * CURVE.step;
      project(f, 1);
    }
  }
}

// SURFACE
// unit normal and signed distance at a point, into out[0..3]
export function surface(
  shape: Shape,
  x: number,
  y: number,
  z: number,
  out: Float32Array,
  at: number,
) {
  out[at + 3] = grad(shape.sdf, x, y, z);
  out[at] = g[0];
  out[at + 1] = g[1];
  out[at + 2] = g[2];
}
