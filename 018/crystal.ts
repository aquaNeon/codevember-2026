import { BufferAttribute, BufferGeometry } from "three";

// CRYSTAL
// convex solid as unit normals and offsets, local y up, origin at the swing centre

export type Crystal = {
  planes: Float32Array;
  count: number;
  polys: number[][];
  bound: number;
  low: number;
  mesh: BufferGeometry;
};

type Plane = [x: number, y: number, z: number, d: number];
type V = [number, number, number];

const RAD = Math.PI / 180;
const TOP_M = 0.222;

const ring = (out: Plane[], n: number, lat: number, d: number, turn: number) => {
  for (let i = 0; i < n; i++) {
    const a = ((i + turn) / n) * Math.PI * 2;
    out.push([
      Math.cos(lat * RAD) * Math.sin(a),
      Math.sin(lat * RAD),
      Math.cos(lat * RAD) * Math.cos(a),
      d,
    ]);
  }
};

// BRIOLETTE
// staggered rings tangent to a drop profile
function briolette() {
  const p: Plane[] = [[0, 1, 0, TOP_M]];
  const BELLY_Y = -0.15;
  const BELLY_R = 0.188;
  const TIP_Y = -0.43;
  const tangent = (y: number, n: number, turn: number) => {
    let r: number;
    let slope: number;
    if (y < BELLY_Y) {
      const h = BELLY_Y - TIP_Y;
      const t = (BELLY_Y - y) / h;
      r = BELLY_R * (1 - Math.pow(t, 1.7));
      slope = (BELLY_R * 1.7 * Math.pow(t, 0.7)) / h;
    } else {
      const h = 0.415;
      const t = (y - BELLY_Y) / h;
      r = BELLY_R * (1 - Math.pow(t, 1.4));
      slope = (-BELLY_R * 1.4 * Math.pow(t, 0.4)) / h;
    }
    const l = Math.hypot(1, slope);
    ring(p, n, Math.asin(-slope / l) / RAD, (r - slope * y) / l, turn);
  };
  tangent(0.1, 8, 0);
  tangent(-0.03, 8, 0.5);
  tangent(-0.15, 8, 0);
  tangent(-0.25, 8, 0.5);
  tangent(-0.345, 8, 0);
  return p;
}

const dot = (p: Plane, v: V) => p[0] * v[0] + p[1] * v[1] + p[2] * v[2];

// CLIP
// each face starts as a large quad, cut down by every other plane
function face(planes: Plane[], k: number) {
  const n = planes[k];
  const ax: V = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u: V = [
    ax[1] * n[2] - ax[2] * n[1],
    ax[2] * n[0] - ax[0] * n[2],
    ax[0] * n[1] - ax[1] * n[0],
  ];
  const ul = Math.hypot(...u);
  for (let i = 0; i < 3; i++) u[i] /= ul;
  const v: V = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const at = (a: number, b: number): V => [
    n[0] * n[3] + u[0] * a + v[0] * b,
    n[1] * n[3] + u[1] * a + v[1] * b,
    n[2] * n[3] + u[2] * a + v[2] * b,
  ];
  let poly: V[] = [at(-2, -2), at(2, -2), at(2, 2), at(-2, 2)];
  planes.forEach((q, j) => {
    if (j === k) return;
    const next: V[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const da = dot(q, a) - q[3];
      const db = dot(q, b) - q[3];
      if (da <= 0) next.push(a);
      if (da < 0 !== db < 0 && da !== db) {
        const t = da / (da - db);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      }
    });
    poly = next;
  });
  return poly;
}

export function crystal(): Crystal {
  const all = briolette();
  const kept = all.filter((_, k) => face(all, k).length > 2);
  const pos: number[] = [];
  const nor: number[] = [];
  const polys: number[][] = [];
  let bound = 0;
  let low = 0;
  kept.forEach((n, k) => {
    const poly = face(kept, k);
    polys.push(poly.flat());
    for (let i = 1; i < poly.length - 1; i++)
      for (const v of [poly[0], poly[i], poly[i + 1]]) {
        pos.push(...v);
        bound = Math.max(bound, Math.hypot(...v));
        low = Math.min(low, v[1]);
        nor.push(n[0], n[1], n[2]);
      }
  });
  const mesh = new BufferGeometry();
  mesh.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  mesh.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
  return { planes: new Float32Array(kept.flat()), count: kept.length, polys, bound, low, mesh };
}
