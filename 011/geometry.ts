import { BufferAttribute, BufferGeometry, InstancedBufferGeometry } from "three";
import { BORE_R, BORE_Z } from "./glsl";

const EDGE = 0.03;
const EDGE_CELLS = 8;
const SIDES = 72;
const WASHER = [0.066, 0.158];
const HEAD_R = 0.124;
const SHANK_R = 0.058;
const FLANGE_R = 0.106;
const STUB_R = 0.052;
const HEAD_TOP = 0.05;
const STEP = BORE_Z + 0.024;

// GRID
// one face, denser over the chamfer
export function grid(n: number) {
  const line: number[] = [];
  const inner = n - EDGE_CELLS * 2;
  for (let i = 0; i <= n; i++) {
    if (i <= EDGE_CELLS) line.push(-1 + (EDGE * i) / EDGE_CELLS);
    else if (i >= n - EDGE_CELLS) line.push(1 - (EDGE * (n - i)) / EDGE_CELLS);
    else line.push(-1 + EDGE + ((2 - 2 * EDGE) * (i - EDGE_CELLS)) / inner);
  }
  const q = new Float32Array((n + 1) * (n + 1) * 2);
  let k = 0;
  for (const t of line)
    for (const s of line) {
      q[k++] = s;
      q[k++] = t;
    }
  const idx = new Uint32Array(n * n * 6);
  k = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      const b = a + n + 1;
      idx.set([a, b, a + 1, a + 1, b, b + 1], k);
      k += 6;
    }
  const g = new BufferGeometry();
  g.setAttribute("aQ", new BufferAttribute(q, 2));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

// CHIP
// a small patch stacked into shells for thickness
export function chip(cells: number, shells: number) {
  const v: number[] = [];
  const idx: number[] = [];
  for (let z = 0; z < shells; z++)
    for (let j = 0; j <= cells; j++)
      for (let i = 0; i <= cells; i++) {
        const b = z * (cells + 1) * (cells + 1) + j * (cells + 1) + i;
        v.push((i / cells) * 2 - 1, (j / cells) * 2 - 1, z / (shells - 1));
        if (i < cells && j < cells)
          idx.push(b, b + cells + 1, b + 1, b + 1, b + cells + 1, b + cells + 2);
      }
  const g = new InstancedBufferGeometry();
  g.setAttribute("aV", new BufferAttribute(new Float32Array(v), 3));
  g.setIndex(idx);
  return g;
}

type Ring = { r: number; z: number | ((a: number) => number); hex?: boolean; top?: number };
type Band = {
  a: Ring;
  b: Ring;
  kind: number;
  side: number;
  ea: number;
  eb: number;
  down?: boolean;
};

const hex = (a: number) => {
  const s = Math.PI / 3;
  const k = (((a % s) + s) % s) - s / 2;
  return Math.cos(s / 2) / Math.cos(k);
};

// FASTENER
// kind 0 bore, 1 washer, 2 head, 3 stub; hard edges, so every quad keeps its own normal
export function fastener() {
  const cut = (a: number) => HEAD_TOP - 0.58 * HEAD_R * (hex(a) - 0.82);
  const ring = (r: number, z: Ring["z"], isHex = false, top = 0): Ring => ({
    r,
    z,
    hex: isHex,
    top,
  });
  const bands: Band[] = [
    band(ring(BORE_R, BORE_Z), ring(BORE_R, 0, false, 1), 0, 1, 0, 1),
    band(ring(0, BORE_Z), ring(0.09, BORE_Z), 0, 0, 0, 0),
    band(ring(0.09, BORE_Z), ring(BORE_R, BORE_Z), 0, 0, 0, 0),
    band(ring(WASHER[1], BORE_Z), ring(WASHER[1], STEP - 0.005), 1, 1, 0.3, 0.8),
    band(ring(WASHER[1], STEP - 0.005), ring(WASHER[1] - 0.006, STEP), 1, 0, 1, 1),
    band(ring(WASHER[0], STEP), ring(WASHER[1] - 0.006, STEP), 1, 0, 0, 0.6),
    band(ring(WASHER[0], BORE_Z), ring(WASHER[0], STEP), 1, 1, 0.2, 0.3),
  ];
  const rows = 6;
  const z0 = STEP + 0.009;
  bands.push(band(ring(FLANGE_R, STEP), ring(FLANGE_R, z0), 2, 1, 0.1, 0.1));
  bands.push({ ...band(ring(FLANGE_R, z0), ring(HEAD_R, z0, true), 2, 0, 0.1, 0.3), down: true });
  for (let i = 0; i < rows; i++) {
    const at = (k: number) => (a: number) => z0 + (cut(a) - z0) * (k / rows);
    const e = (k: number) => 0.35 + 0.65 * (k / rows) ** 2;
    bands.push(
      band(ring(HEAD_R, at(i), true), ring(HEAD_R, at(i + 1), true), 2, 1, e(i), e(i + 1)),
    );
  }
  bands.push(band(ring(HEAD_R, cut, true), ring(HEAD_R * 0.82, HEAD_TOP), 2, 0, 1, 0.9));
  const cap = [0.82, 0.62, 0.42, 0.2, 0];
  for (let i = 0; i < cap.length - 1; i++) {
    const dome = (k: number) => HEAD_TOP + 0.002 * (0.6724 - k * k);
    bands.push(
      band(
        ring(HEAD_R * cap[i], dome(cap[i])),
        ring(HEAD_R * cap[i + 1], dome(cap[i + 1])),
        2,
        0,
        0.9 * cap[i],
        0.9 * cap[i + 1],
      ),
    );
  }

  const under = ring(SHANK_R, STEP);
  const stub = (a: number) => STEP - 0.075 - 0.012 * Math.sin(a * 2 + 1) - 0.006 * Math.sin(a * 5);
  bands.push({ ...band(under, ring(FLANGE_R, STEP), 2, 0, 0, 0.1), down: true });
  bands.push(band(ring(SHANK_R, stub), under, 2, 1, 0.3, 0.1));
  bands.push({ ...band(ring(0, STEP - 0.068), ring(SHANK_R, stub), 2, 0, 0, 0.3), down: true });

  const torn = (a: number) => STEP - 0.008 + 0.006 * Math.sin(a * 3 + 2) + 0.004 * Math.sin(a * 7);
  bands.push(band(ring(STUB_R, BORE_Z - 0.02), ring(STUB_R, torn), 3, 1, 0, 0));
  bands.push(band(ring(0, STEP - 0.012), ring(STUB_R, torn), 3, 0, 0, 0));

  const P: number[] = [];
  const N: number[] = [];
  const K: number[] = [];
  for (const b of bands) {
    for (let i = 0; i < SIDES; i++) {
      const t0 = (i / SIDES) * Math.PI * 2;
      const t1 = ((i + 1) / SIDES) * Math.PI * 2;
      const a0 = point(b.a, t0);
      const a1 = point(b.a, t1);
      const b0 = point(b.b, t0);
      const b1 = point(b.b, t1);
      const isHex = !!b.a.hex || !!b.b.hex;
      const flat = normal(a0, isHex ? a1 : point(b.a, t1), b1, b0, a1);
      const wall = b.kind === 0 && b.side === 1;
      const hole = b.kind === 1 && b.a.r === WASHER[0] && b.b.r === WASHER[0];
      const sign = orient(flat, a0, wall || hole, b.side === 1) * (b.down ? -1 : 1);
      const nrm = (t: number): number[] => {
        if (isHex) return flat.map((x) => x * sign);
        const c = Math.cos(t);
        const s = Math.sin(t);
        const rad = Math.hypot(flat[0], flat[1]) * (wall || hole ? -1 : 1);
        return [c * rad, s * rad, flat[2] * sign];
      };
      const push = (p: number[], t: number, e: number, top: number) => {
        P.push(p[0], p[1], p[2]);
        N.push(...nrm(t));
        K.push(b.kind, top, e, b.side);
      };
      const ta = b.a.top ?? 0;
      const tb = b.b.top ?? 0;
      push(a0, t0, b.ea, ta);
      push(a1, t1, b.ea, ta);
      push(b1, t1, b.eb, tb);
      push(a0, t0, b.ea, ta);
      push(b1, t1, b.eb, tb);
      push(b0, t0, b.eb, tb);
    }
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute("aP", new BufferAttribute(new Float32Array(P), 3));
  g.setAttribute("aN", new BufferAttribute(new Float32Array(N), 3));
  g.setAttribute("aKind", new BufferAttribute(new Float32Array(K), 4));
  return g;
}

function band(a: Ring, b: Ring, kind: number, side: number, ea: number, eb: number): Band {
  return { a, b, kind, side, ea, eb };
}

function point(r: Ring, a: number) {
  const k = r.r * (r.hex ? hex(a) : 1);
  return [Math.cos(a) * k, Math.sin(a) * k, typeof r.z === "number" ? r.z : r.z(a)];
}

function normal(a: number[], b: number[], c: number[], d: number[], alt: number[]) {
  const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const v =
    Math.hypot(b[0] - d[0], b[1] - d[1], b[2] - d[2]) > 1e-7
      ? [b[0] - d[0], b[1] - d[1], b[2] - d[2]]
      : [alt[0] - d[0], alt[1] - d[1], alt[2] - d[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return n.map((x) => x / l);
}

function orient(n: number[], p: number[], inward: boolean, side: boolean) {
  if (!side) return n[2] < 0 ? -1 : 1;
  const out = n[0] * p[0] + n[1] * p[1];
  return out < 0 !== inward ? -1 : 1;
}
