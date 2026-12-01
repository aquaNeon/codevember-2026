export type Skin = {
  count: number;
  pos: Float64Array;
  tris: Int32Array;
  edges: Int32Array;
  ringAt: Int32Array;
  ring: Int32Array;
};

const T = (1 + Math.sqrt(5)) / 2;
const ICO_V = [
  [-1, T, 0],
  [1, T, 0],
  [-1, -T, 0],
  [1, -T, 0],
  [0, -1, T],
  [0, 1, T],
  [0, -1, -T],
  [0, 1, -T],
  [T, 0, -1],
  [T, 0, 1],
  [-T, 0, -1],
  [-T, 0, 1],
];
const ICO_F = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

// GEODESIC
// unit sphere with every icosahedron edge cut into n
export function geodesic(n: number) {
  const pos: number[] = [];
  const tris: number[] = [];
  const seen = new Map<string, number>();
  const vert = (p: number[]) => {
    const l = Math.hypot(p[0], p[1], p[2]);
    const q = [p[0] / l, p[1] / l, p[2] / l];
    const key = q.map((v) => Math.round(v * 1e5)).join();
    const at = seen.get(key);
    if (at !== undefined) return at;
    seen.set(key, pos.length / 3);
    pos.push(...q);
    return pos.length / 3 - 1;
  };
  for (const f of ICO_F) {
    const [a, b, c] = f.map((i) => ICO_V[i]);
    const row = (i: number, j: number) =>
      vert([0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i + (c[k] - a[k]) * j) / n));
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n - i; j++) {
        tris.push(row(i, j), row(i + 1, j), row(i, j + 1));
        if (j < n - i - 1) tris.push(row(i + 1, j), row(i + 1, j + 1), row(i, j + 1));
      }
  }
  return build(new Float64Array(pos), new Int32Array(tris));
}

export function halve(s: Skin) {
  const n = s.count;
  const pos = new Float64Array((n + s.edges.length / 2) * 3);
  pos.set(s.pos);
  const mid = new Map<number, number>();
  for (let e = 0; e < s.edges.length; e += 2) {
    const a = s.edges[e];
    const b = s.edges[e + 1];
    const m = n + e / 2;
    for (let k = 0; k < 3; k++) pos[m * 3 + k] = (s.pos[a * 3 + k] + s.pos[b * 3 + k]) / 2;
    mid.set(a * 1e6 + b, m);
  }
  const at = (a: number, b: number) => mid.get(Math.min(a, b) * 1e6 + Math.max(a, b)) ?? 0;
  const tris: number[] = [];
  for (let t = 0; t < s.tris.length; t += 3) {
    const a = s.tris[t];
    const b = s.tris[t + 1];
    const c = s.tris[t + 2];
    const ab = at(a, b);
    const bc = at(b, c);
    const ca = at(c, a);
    tris.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return build(pos, new Int32Array(tris));
}

// ORDER
// vertices renumbered along a space curve so neighbours share cache lines
export function sorted(s: Skin) {
  const key = (i: number) => {
    let k = 0;
    const q = [0, 1, 2].map((c) => Math.floor((s.pos[i * 3 + c] / 6 + 0.5) * 255));
    for (let b = 7; b >= 0; b--) for (const v of q) k = k * 2 + ((v >> b) & 1);
    return k;
  };
  const keys = Float64Array.from({ length: s.count }, (_, i) => key(i));
  const order = Array.from({ length: s.count }, (_, i) => i).sort((a, b) => keys[a] - keys[b]);
  const to = new Uint32Array(s.count);
  const pos = new Float64Array(s.pos.length);
  order.forEach((from, i) => {
    to[from] = i;
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = s.pos[from * 3 + k];
  });
  return build(
    pos,
    s.tris.map((v) => to[v]),
  );
}

function build(pos: Float64Array, tris: Int32Array): Skin {
  const count = pos.length / 3;
  const near: number[][] = Array.from({ length: count }, () => []);
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k];
      const b = tris[t + ((k + 1) % 3)];
      if (!near[a].includes(b)) near[a].push(b);
      if (!near[b].includes(a)) near[b].push(a);
    }
  const ringAt = new Int32Array(count + 1);
  const ring: number[] = [];
  const edges: number[] = [];
  near.forEach((l, i) => {
    ringAt[i] = ring.length;
    for (const j of l) {
      ring.push(j);
      if (i < j) edges.push(i, j);
    }
  });
  ringAt[count] = ring.length;
  return {
    count,
    pos,
    tris,
    edges: new Int32Array(edges),
    ringAt,
    ring: new Int32Array(ring),
  };
}
