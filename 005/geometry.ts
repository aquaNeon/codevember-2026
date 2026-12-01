import { BufferAttribute, BufferGeometry, InstancedBufferGeometry } from "three";

const GOLDEN = 2.399963;

// ROCK GRID
// tan-warped cube sphere
export function sphere(n: number) {
  const g = new BufferGeometry();
  const row = n + 1;
  const pos = new Float32Array(6 * row * row * 3);
  const idx = new Uint32Array(6 * n * n * 6);
  let o = 0;
  let k = 0;
  for (let f = 0; f < 6; f++) {
    const at = f * row * row;
    for (let j = 0; j < row; j++)
      for (let i = 0; i < row; i++) {
        const a = Math.tan(((i / n) * 2 - 1) * (Math.PI / 4));
        const b = Math.tan(((j / n) * 2 - 1) * (Math.PI / 4));
        const s = f & 1 ? -1 : 1;
        const p = [0, 0, 0];
        const ax = f >> 1;
        p[ax] = s;
        p[(ax + 1) % 3] = a * s;
        p[(ax + 2) % 3] = b;
        pos.set(p, o);
        o += 3;
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = at + j * row + i;
        idx.set([a, a + 1, a + row + 1, a, a + row + 1, a + row], k);
        k += 6;
      }
  }
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

// SPRIG
// leaves on a golden spiral, each a lanceolate blade of `rings` pairs
export function sprig(leaves: number, rings: number) {
  const per = 2 + rings * 2;
  const leaf = new Float32Array(leaves * per * 4);
  const edge = new Float32Array(leaves * per * 2);
  const idx: number[] = [];
  let a = 0;
  let b = 0;
  for (let l = 0; l < leaves; l++) {
    const t = l / (leaves - 1);
    const at = l * per;
    const put = (u: number, v: number) => {
      leaf.set([Math.cos(l * GOLDEN), Math.sin(l * GOLDEN), t, l & 1 ? 1 : -1], a);
      edge.set([u, v], b);
      a += 4;
      b += 2;
    };
    put(0, 0);
    for (let r = 0; r < rings; r++) {
      const v = rings === 1 ? 0.36 : 0.26 + (0.42 * r) / (rings - 1);
      const w = rings === 1 ? 1 : r ? 0.74 : 1;
      put(-w, v);
      put(w, v);
    }
    put(0, 1);
    idx.push(at, at + 1, at + 2);
    for (let r = 0; r < rings - 1; r++) {
      const q = at + 1 + r * 2;
      idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
    }
    const q = at + 1 + (rings - 1) * 2;
    idx.push(q, q + 2, q + 1);
  }
  return {
    aLeaf: new BufferAttribute(leaf, 4),
    aEdge: new BufferAttribute(edge, 2),
    index: new BufferAttribute(new Uint16Array(idx), 1),
  };
}

// STALK
const SETA = [0, 0.16, 0.34, 0.52, 0.7, 0.86, 1];
const CAP = [
  [0, 0.0016],
  [0.12, 0.0034],
  [0.35, 0.0058],
  [0.62, 0.0062],
  [0.84, 0.0046],
  [0.94, 0.0036],
  [1.0, 0.0004],
];
const SIDES = 5;

export function stalk(g: InstancedBufferGeometry) {
  const rows = [...SETA.map((u) => [u, 0.0014 - 0.0004 * u, 0]), ...CAP.map(([u, r]) => [u, r, 1])];
  const tube: number[] = [];
  const fat: number[] = [];
  const idx: number[] = [];
  rows.forEach(([u, r, part], k) => {
    for (let i = 0; i < SIDES; i++) {
      const a = (i / SIDES) * Math.PI * 2;
      tube.push(Math.cos(a), Math.sin(a), u, part);
      fat.push(r);
      if (k === rows.length - 1 || k === SETA.length - 1) continue;
      const p = k * SIDES + i;
      const q = k * SIDES + ((i + 1) % SIDES);
      idx.push(p, q, p + SIDES, q, q + SIDES, p + SIDES);
    }
  });
  g.setAttribute("aTube", new BufferAttribute(new Float32Array(tube), 4));
  g.setAttribute("aFat", new BufferAttribute(new Float32Array(fat), 1));
  g.setIndex(idx);
  return g;
}

export function quad(g: InstancedBufferGeometry) {
  g.setAttribute("aCorner", new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

// SCATTER
// jittered fibonacci points over the sphere, bucketed into cube tiles
export function scatter(
  count: number,
  tiles: number,
  pick: (x: number, y: number, z: number) => number,
) {
  let s = 4711;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const root: number[][] = Array.from({ length: tiles }, () => []);
  const rand: number[][] = Array.from({ length: tiles }, () => []);
  const jit = 0.9 / Math.sqrt(count);
  for (let i = 0; i < count; i++) {
    const y0 = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y0 * y0);
    const a = i * GOLDEN;
    const x = r * Math.cos(a) + (rnd() - 0.5) * 2 * jit;
    const y = y0 + (rnd() - 0.5) * 2 * jit;
    const z = r * Math.sin(a) + (rnd() - 0.5) * 2 * jit;
    const l = Math.hypot(x, y, z);
    const c = pick(x / l, y / l, z / l);
    root[c].push(x / l, y / l, z / l, rnd());
    rand[c].push(rnd(), rnd(), rnd(), rnd());
  }
  return { root, rand };
}
