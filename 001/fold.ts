export const SPLIT = 3; // change panels per rhomb side here
const INSET = 0.66; // change how much cloth hides in the tucks here
const SHRINK = 0.14; // change how far the ball draws in at full fold here
const ROLL = 0.42; // change how softly panel edges roll here
const MAX_ROLL_RAD = 1.35;
const MIN_GAP = 0.008;
const SLACK = 0.85;
const RELAX = 2;
const BASE = 0.05; // change how folded the ball is at 0 % here

export const SMOOTH = -BASE / (1 - BASE);
export const DYN_W = 14;
export const FIX_W = 10;

const OUT = new Float64Array(3);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const sinc = (x: number) => (Math.abs(x) < 1e-4 ? 1 - (x * x) / 6 : Math.sin(x) / x);

type V3 = [number, number, number];
const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// ICOSAHEDRON
function icosa() {
  const p = (1 + Math.sqrt(5)) / 2;
  const v: V3[] = [
    [-1, p, 0],
    [1, p, 0],
    [-1, -p, 0],
    [1, -p, 0],
    [0, -1, p],
    [0, 1, p],
    [0, -1, -p],
    [0, 1, -p],
    [p, 0, -1],
    [p, 0, 1],
    [-p, 0, -1],
    [-p, 0, 1],
  ].map((x) => norm(x as V3));
  const f = [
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
  return { v, f };
}

// RHOMBS
// pairs of icosahedron faces across each edge, split into a grid of small rhombs
function layout() {
  const { v, f } = icosa();
  const centre = f.map((t) =>
    norm([0, 1, 2].map((k) => v[t[0]][k] + v[t[1]][k] + v[t[2]][k]) as V3),
  );
  const quads: V3[][] = [];
  const seen = new Set<string>();
  for (let a = 0; a < 20; a++)
    for (let e = 0; e < 3; e++) {
      const i = f[a][e];
      const j = f[a][(e + 1) % 3];
      const key = i < j ? `${i}:${j}` : `${j}:${i}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const b = f.findIndex((t, k) => k !== a && t.includes(i) && t.includes(j));
      let q: V3[] = [v[i], centre[b], v[j], centre[a]];
      const n = norm(q.reduce((s, x) => [s[0] + x[0], s[1] + x[1], s[2] + x[2]], [0, 0, 0] as V3));
      if (dot(cross(sub(q[1], q[0]), sub(q[3], q[0])), n) < 0) q = [q[0], q[3], q[2], q[1]];
      const at = (s: number, t: number): V3 =>
        norm(
          [0, 1, 2].map(
            (k) =>
              q[0][k] * (1 - s) * (1 - t) +
              q[1][k] * s * (1 - t) +
              q[2][k] * s * t +
              q[3][k] * (1 - s) * t,
          ) as V3,
        );
      for (let s = 0; s < SPLIT; s++)
        for (let t = 0; t < SPLIT; t++)
          quads.push([
            at(s / SPLIT, t / SPLIT),
            at((s + 1) / SPLIT, t / SPLIT),
            at((s + 1) / SPLIT, (t + 1) / SPLIT),
            at(s / SPLIT, (t + 1) / SPLIT),
          ]);
    }
  return quads;
}

export class Fold {
  readonly sectors: number;
  readonly panels: number;
  readonly dyn: Float32Array<ArrayBuffer>;
  readonly fix: Float32Array<ArrayBuffer>;
  readonly dirs: Float64Array;
  readonly t: Float64Array;
  readonly pos: Float64Array;
  readonly corners: number;
  readonly hemR = 1e9;
  size = 1;

  // LAYOUT
  private local: Float64Array;
  private rest: Float64Array;
  private owner: Int32Array;
  private junction: Int32Array;
  private jList: Int32Array;
  private jRest: Float64Array;
  private sPanel: Int32Array;
  private sA: Int32Array;
  private sB: Int32Array;
  private sA2: Int32Array;
  private sB2: Int32Array;
  private sPrev: Int32Array;
  private sNext: Int32Array;
  private nb: Int32Array;
  private nbGap: Float64Array;
  private band: Float64Array;
  private inner: Float64Array;
  private frame: Float64Array;
  private beta: Float64Array;
  private jPos: Float64Array;
  private jGap: Float64Array;
  private jNrm: Float64Array;
  private radius: Float64Array;
  private next: Float64Array;

  constructor() {
    const quads = layout();
    const P = quads.length;
    this.panels = P;
    this.sectors = P * 4;
    this.corners = P * 4;
    const jid = new Map<string, number>();
    const jl: number[][] = [];
    const jr: V3[] = [];
    this.owner = new Int32Array(P * 4);
    this.junction = new Int32Array(P * 4);
    this.local = new Float64Array(P * 8);
    this.rest = new Float64Array(P * 12);
    this.dirs = new Float64Array(P * 3);
    this.frame = new Float64Array(P * 12);
    this.inner = new Float64Array(P);
    this.band = new Float64Array(P);
    const grain = new Float64Array(P * 4);

    // PANELS
    // corners pulled in toward the centre, the rest of the cell is tuck cloth
    quads.forEach((q, i) => {
      const n = norm(q.reduce((s, x) => [s[0] + x[0], s[1] + x[1], s[2] + x[2]], [0, 0, 0] as V3));
      const ex = norm(sub(sub(q[1], q[0]), n.map((v) => v * dot(sub(q[1], q[0]), n)) as V3));
      const ey = cross(n, ex);
      this.dirs.set(n, i * 3);
      this.frame.set([...n, ...ex, ...ey, ...n], i * 12);
      let r = 1e9;
      for (let k = 0; k < 4; k++) {
        const c = i * 4 + k;
        const key = q[k].map((v) => Math.round(v * 1e5)).join(",");
        let j = jid.get(key);
        if (j === undefined) {
          j = jl.length;
          jid.set(key, j);
          jl.push([]);
          jr.push(q[k]);
        }
        jl[j].push(c);
        this.owner[c] = i;
        this.junction[c] = j;
        const d = dot(q[k], n);
        const ang = Math.acos(clamp(d, -1, 1));
        const t = sub(q[k], n.map((v) => v * d) as V3);
        const l = Math.hypot(t[0], t[1], t[2]) || 1;
        const x = ((dot(t, ex) / l) * ang * INSET) as number;
        const y = ((dot(t, ey) / l) * ang * INSET) as number;
        this.local[c * 2] = x;
        this.local[c * 2 + 1] = y;
      }
      for (let k = 0; k < 4; k++) {
        const a = (i * 4 + k) * 2;
        const b = (i * 4 + ((k + 1) % 4)) * 2;
        const L = this.local;
        const len = Math.hypot(L[b] - L[a], L[b + 1] - L[a + 1]);
        r = Math.min(r, Math.abs((L[b] - L[a]) * L[a + 1] - (L[b + 1] - L[a + 1]) * L[a]) / len);
      }
      this.inner[i] = r;
      this.band[i] = ROLL * r;
      const turn = ((i * 7) % 4) * (Math.PI / 2) + Math.PI / 4;
      grain.set(
        [Math.sin(i * 12.9898) * 40, Math.sin(i * 78.233) * 40, Math.cos(turn), Math.sin(turn)],
        i * 4,
      );
    });

    // REST
    // corner and junction positions on the unfolded ball, measured as cloth
    this.junction.forEach((_, c) => this.cornerAt(c, 1, this.rest, c * 3));
    this.jList = new Int32Array(jl.length * 6).fill(-1);
    jl.forEach((l, j) => l.forEach((c, k) => (this.jList[j * 6 + k] = c)));
    this.jRest = new Float64Array(jl.length * 3);
    jr.forEach((v, j) => this.jRest.set(v, j * 3));
    this.jPos = new Float64Array(jl.length * 3);
    this.jGap = new Float64Array(jl.length);
    this.jNrm = new Float64Array(jl.length * 3);

    // SECTORS
    this.sPanel = Int32Array.from({ length: this.sectors }, (_, s) => s >> 2);
    this.sA = Int32Array.from({ length: this.sectors }, (_, s) => s);
    this.sB = Int32Array.from({ length: this.sectors }, (_, s) => (s & ~3) + ((s + 1) & 3));
    this.sPrev = Int32Array.from({ length: this.sectors }, (_, s) => (s & ~3) + ((s + 3) & 3));
    this.sNext = Int32Array.from({ length: this.sectors }, (_, s) => (s & ~3) + ((s + 1) & 3));
    this.sA2 = new Int32Array(this.sectors).fill(-1);
    this.sB2 = new Int32Array(this.sectors).fill(-1);
    this.nb = new Int32Array(this.sectors).fill(-1);
    for (let s = 0; s < this.sectors; s++) {
      const a = this.sA[s];
      const b = this.sB[s];
      for (const x of jl[this.junction[a]])
        for (const y of jl[this.junction[b]])
          if (this.owner[x] === this.owner[y] && this.owner[x] !== this.owner[a]) {
            this.sA2[s] = x;
            this.sB2[s] = y;
            this.nb[s] = this.owner[x];
          }
    }
    this.nbGap = new Float64Array(this.sectors);
    for (let s = 0; s < this.sectors; s++) this.nbGap[s] = this.restGap(s);
    this.beta = new Float64Array(this.sectors);
    this.t = new Float64Array(P);
    this.radius = new Float64Array(P).fill(1);
    this.next = new Float64Array(P);
    this.pos = new Float64Array(P * 12);
    this.dyn = new Float32Array(this.sectors * DYN_W * 4);
    this.fix = new Float32Array(this.sectors * FIX_W * 4);
    this.layFix(grain);
  }

  // CORNER
  // exp map of a local corner onto a ball of radius R around the panel centre
  private cornerAt(c: number, R: number, out: Float64Array, o: number) {
    const f = this.frame;
    const i = this.owner[c] * 12;
    const x = this.local[c * 2];
    const y = this.local[c * 2 + 1];
    const r = Math.hypot(x, y);
    const a = r / R;
    const s = sinc(a);
    for (let k = 0; k < 3; k++)
      out[o + k] = f[i + k] * R * Math.cos(a) + (f[i + 3 + k] * x + f[i + 6 + k] * y) * s;
  }

  private restGap(s: number) {
    const { rest, sA, sB, sA2, sB2 } = this;
    const a2 = sA2[s];
    if (a2 < 0) return 0;
    const a = sA[s] * 3;
    const b = sB[s] * 3;
    const c = a2 * 3;
    const d = sB2[s] * 3;
    return (
      (Math.hypot(rest[a] - rest[c], rest[a + 1] - rest[c + 1], rest[a + 2] - rest[c + 2]) +
        Math.hypot(rest[b] - rest[d], rest[b + 1] - rest[d + 1], rest[b + 2] - rest[d + 2])) /
      4
    );
  }

  // LOCAL
  // a rest point seen from a panel, in its own 2d cloth coordinates
  private toLocal(i: number, x: number, y: number, z: number, g: Float64Array, out: number[]) {
    const f = this.frame;
    const o = i * 12;
    const d = clamp(x * f[o] + y * f[o + 1] + z * f[o + 2], -1, 1);
    const ang = Math.acos(d);
    const tx = x - f[o] * d;
    const ty = y - f[o + 1] * d;
    const tz = z - f[o + 2] * d;
    const l = Math.hypot(tx, ty, tz) || 1;
    const lx = ((tx * f[o + 3] + ty * f[o + 4] + tz * f[o + 5]) / l) * ang;
    const ly = ((tx * f[o + 6] + ty * f[o + 7] + tz * f[o + 8]) / l) * ang;
    const q = i * 4;
    out.push(g[q] + lx * g[q + 2] - ly * g[q + 3], g[q + 1] + lx * g[q + 3] + ly * g[q + 2]);
  }

  private layFix(g: Float64Array) {
    const F = this.fix;
    const L = this.local;
    const { rest, jRest } = this;
    for (let s = 0; s < this.sectors; s++) {
      const i = this.sPanel[s];
      const a = this.sA[s];
      const b = this.sB[s];
      const o = s * FIX_W * 4;
      const q = i * 4;
      const out: number[] = [];
      const mid = (c: number, c2: number) => {
        const x = c2 < 0 ? rest[c * 3] : (rest[c * 3] + rest[c2 * 3]) / 2;
        const y = c2 < 0 ? rest[c * 3 + 1] : (rest[c * 3 + 1] + rest[c2 * 3 + 1]) / 2;
        const z = c2 < 0 ? rest[c * 3 + 2] : (rest[c * 3 + 2] + rest[c2 * 3 + 2]) / 2;
        const l = Math.hypot(x, y, z);
        this.toLocal(i, x / l, y / l, z / l, g, out);
      };
      mid(a, this.sA2[s]);
      mid(b, this.sB2[s]);
      for (const c of [a, b]) {
        const j = this.junction[c] * 3;
        this.toLocal(i, jRest[j], jRest[j + 1], jRest[j + 2], g, out);
      }
      mid(a, this.sA2[this.sPrev[s]]);
      mid(b, this.sB2[this.sNext[s]]);
      const x0 = L[a * 2];
      const y0 = L[a * 2 + 1];
      const x1 = L[b * 2];
      const y1 = L[b * 2 + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const dm = Math.abs((x1 - x0) * y0 - (y1 - y0) * x0) / len;
      F.set([x0, y0, x1, y1, 0, 0, 1, (i * 0.618034) % 1], o);
      F.set([g[q], g[q + 1], g[q + 2], g[q + 3]], o + 8);
      F.set(out.slice(0, 8), o + 12);
      F.set([this.nbGap[s], this.nbGap[s], len, dm], o + 20);
      F.set([this.inner[i], this.band[i], s & 3, 0], o + 24);
      for (let k = 0; k < 4; k++) F.set([L[(q + k) * 2], L[(q + k) * 2 + 1]], o + 28 + k * 2);
      F.set(out.slice(8, 12), o + 36);
    }
  }

  // RADIUS
  // fold sets how far each panel sinks; neighbours never part further than their cloth allows
  private settle() {
    const { t, radius, next, nb, nbGap } = this;
    for (let i = 0; i < this.panels; i++)
      radius[i] = 1 - SHRINK * Math.max(0, BASE + (1 - BASE) * clamp(t[i], -1, 1));
    for (let it = 0; it < RELAX; it++) {
      next.set(radius);
      for (let s = 0; s < this.sectors; s++) {
        const j = nb[s];
        if (j < 0) continue;
        const i = s >> 2;
        const room = SLACK * 2 * nbGap[s] * (1 - Math.min(radius[i], radius[j]) * 0.5);
        const d = radius[i] - radius[j];
        if (Math.abs(d) > room) next[i] -= (d - Math.sign(d) * room) * 0.25;
      }
      radius.set(next);
    }
  }

  update() {
    this.settle();
    const { frame, dirs, radius } = this;
    for (let i = 0; i < this.panels; i++)
      for (let k = 0; k < 3; k++) frame[i * 12 + k] = dirs[i * 3 + k] * radius[i];
    for (let c = 0; c < this.corners; c++) this.cornerAt(c, radius[this.owner[c]], this.pos, c * 3);
    this.bend();
    for (let s = 0; s < this.sectors; s++) this.rollTip(s);
    this.meet();
    this.write();
  }

  // BEND
  // how far each edge has rolled over, from the slack in its strip
  private bend() {
    const { pos, beta, sA, sB, sA2, sB2 } = this;
    for (let s = 0; s < this.sectors; s++) {
      const a2 = sA2[s];
      const a = sA[s];
      const b = sB[s];
      const b2 = sB2[s];
      const w = this.nbGap[s];
      this.edge(s, OUT);
      let g = 0;
      for (let k = 0; k < 3; k++)
        g += (pos[a2 * 3 + k] + pos[b2 * 3 + k] - pos[a * 3 + k] - pos[b * 3 + k]) * OUT[k];
      g /= 4;
      const B = (this.band[s >> 2] + this.band[this.owner[a2]]) / 2;
      let t = 0.05;
      for (let it = 0; it < 8; it++) {
        const G = Math.max(MIN_GAP, g + B * (1 - sinc(t)));
        const d = Math.sqrt(Math.max(0, w * w - G * G));
        t += (Math.min(MAX_ROLL_RAD, Math.atan2(d, G) * 0.96) - t) * 0.6;
      }
      beta[s] = t;
    }
  }

  private edge(s: number, out: Float64Array) {
    const { pos, frame, sA, sB } = this;
    const a = sA[s] * 3;
    const b = sB[s] * 3;
    const o = (s >> 2) * 12 + 9;
    const ex = pos[b] - pos[a];
    const ey = pos[b + 1] - pos[a + 1];
    const ez = pos[b + 2] - pos[a + 2];
    const x = ey * frame[o + 2] - ez * frame[o + 1];
    const y = ez * frame[o] - ex * frame[o + 2];
    const z = ex * frame[o + 1] - ey * frame[o];
    const l = 1 / Math.hypot(x, y, z);
    out[0] = x * l;
    out[1] = y * l;
    out[2] = z * l;
  }

  // TIP
  // corner position once both of its edges have rolled
  private rollTip(s: number) {
    const { pos, frame, beta, local } = this;
    const i = s >> 2;
    const c = this.sA[s];
    const o = i * 12;
    const B = this.band[i];
    const px = local[c * 2];
    const py = local[c * 2 + 1];
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (let e = 0; e < 4; e++) {
      const a = (i * 4 + e) * 2;
      const b = (i * 4 + ((e + 1) & 3)) * 2;
      const t = Math.max(beta[i * 4 + e], 1e-3);
      const ux = local[b] - local[a];
      const uy = local[b + 1] - local[a + 1];
      const l = 1 / Math.hypot(ux, uy);
      const nx = uy * l;
      const ny = -ux * l;
      const d = Math.max(0, (local[a] - px) * nx + (local[a + 1] - py) * ny);
      if (d >= B) continue;
      const run = B - d;
      const sh = run - (B / t) * Math.sin((t * run) / B);
      dx -= nx * sh;
      dy -= ny * sh;
      dz -= (B / t) * (1 - Math.cos((t * run) / B));
    }
    const rl = Math.hypot(pos[c * 3], pos[c * 3 + 1], pos[c * 3 + 2]);
    for (let k = 0; k < 3; k++)
      pos[c * 3 + k] += frame[o + 3 + k] * dx + frame[o + 6 + k] * dy + (pos[c * 3 + k] / rl) * dz;
  }

  // SINK
  // half the gap drops so the strip keeps its length
  private sink(a: number, b: number, w: number) {
    const { pos } = this;
    const gap =
      Math.hypot(
        pos[a * 3] - pos[b * 3],
        pos[a * 3 + 1] - pos[b * 3 + 1],
        pos[a * 3 + 2] - pos[b * 3 + 2],
      ) / 2;
    return Math.sqrt(Math.max(0, w * w - gap * gap));
  }

  private restHalf(a: number, b: number) {
    const r = this.rest;
    return (
      Math.hypot(r[a * 3] - r[b * 3], r[a * 3 + 1] - r[b * 3 + 1], r[a * 3 + 2] - r[b * 3 + 2]) / 2
    );
  }

  // JUNCTIONS
  // a gathered dimple, sunk straight toward the centre of the ball
  private meet() {
    const { jList, jPos, jGap, jNrm, pos, rest, jRest } = this;
    for (let j = 0; j < jGap.length; j++) {
      let n = 0;
      let x = 0;
      let y = 0;
      let z = 0;
      let d = 0;
      for (let k = 0; k < 6; k++) {
        const c = jList[j * 6 + k];
        if (c < 0) break;
        n++;
        x += pos[c * 3];
        y += pos[c * 3 + 1];
        z += pos[c * 3 + 2];
      }
      x /= n;
      y /= n;
      z /= n;
      for (let k = 0; k < n; k++) {
        const c = jList[j * 6 + k];
        const w = Math.hypot(
          rest[c * 3] - jRest[j * 3],
          rest[c * 3 + 1] - jRest[j * 3 + 1],
          rest[c * 3 + 2] - jRest[j * 3 + 2],
        );
        const g = Math.hypot(pos[c * 3] - x, pos[c * 3 + 1] - y, pos[c * 3 + 2] - z);
        d += Math.sqrt(Math.max(0, w * w - g * g));
      }
      d /= n;
      let near = 0;
      for (let k = 0; k < n; k++) {
        const c = jList[j * 6 + k];
        let best = -1;
        let bd = 1e9;
        for (let m = 0; m < n; m++) {
          const e = jList[j * 6 + m];
          if (m === k) continue;
          const g = Math.hypot(
            pos[c * 3] - pos[e * 3],
            pos[c * 3 + 1] - pos[e * 3 + 1],
            pos[c * 3 + 2] - pos[e * 3 + 2],
          );
          if (g < bd) {
            bd = g;
            best = e;
          }
        }
        near += this.sink(c, best, this.restHalf(c, best));
      }
      d = Math.min(d, (near / n) * 1.08);
      const l = Math.hypot(x, y, z);
      jNrm[j * 3] = x / l;
      jNrm[j * 3 + 1] = y / l;
      jNrm[j * 3 + 2] = z / l;
      jGap[j] = Math.hypot(
        x - pos[jList[j * 6] * 3],
        y - pos[jList[j * 6] * 3 + 1],
        z - pos[jList[j * 6] * 3 + 2],
      );
      jPos[j * 3] = x - (x / l) * d;
      jPos[j * 3 + 1] = y - (y / l) * d;
      jPos[j * 3 + 2] = z - (z / l) * d;
    }
  }

  private write() {
    const { dyn, pos, frame } = this;
    let size = 0;
    for (let s = 0; s < this.sectors; s++) {
      const i = s >> 2;
      const f = i * 12;
      const o = s * DYN_W * 4;
      for (let a = 0; a < 3; a++) {
        dyn[o + a] = frame[f + a];
        dyn[o + 4 + a] = frame[f + 3 + a];
        dyn[o + 8 + a] = frame[f + 6 + a];
        dyn[o + 12 + a] = frame[f + 9 + a];
      }
      dyn[o + 3] = 1 / this.radius[i];
      dyn[o + 7] = clamp(this.t[i], 0, 1);
      this.mid(this.sA[s], this.sA2[s], s, o + 16, o + 11);
      this.mid(this.sB[s], this.sB2[s], s, o + 20, o + 15);
      for (let e = 0; e < 2; e++) {
        const j = this.junction[e ? this.sB[s] : this.sA[s]];
        for (let a = 0; a < 3; a++) dyn[o + 24 + e * 4 + a] = this.jPos[j * 3 + a];
        dyn[o + 27 + e * 4] = this.jGap[j];
      }
      const x = pos[this.sA[s] * 3] + pos[this.sB[s] * 3];
      const y = pos[this.sA[s] * 3 + 1] + pos[this.sB[s] * 3 + 1];
      const z = pos[this.sA[s] * 3 + 2] + pos[this.sB[s] * 3 + 2];
      const l = Math.hypot(x, y, z);
      dyn[o + 32] = x / l;
      dyn[o + 33] = y / l;
      dyn[o + 34] = z / l;
      dyn[o + 35] = this.radius[i];
      for (let e = 0; e < 4; e++) dyn[o + 36 + e] = this.beta[i * 4 + e];
      for (let e = 0; e < 2; e++) {
        const j = this.junction[e ? this.sB[s] : this.sA[s]] * 3;
        dyn[o + 48 + e * 4] = this.jNrm[j];
        dyn[o + 49 + e * 4] = this.jNrm[j + 1];
        dyn[o + 50 + e * 4] = this.jNrm[j + 2];
        dyn[o + 51 + e * 4] = this.beta[e ? this.sNext[s] : this.sPrev[s]];
      }
      size = Math.max(size, this.radius[i]);
    }
    for (let s = 0; s < this.sectors; s++) {
      const o = s * DYN_W * 4;
      const pv = this.sPrev[s] * DYN_W * 4;
      const nx = this.sNext[s] * DYN_W * 4;
      for (let a = 0; a < 4; a++) {
        dyn[o + 40 + a] = dyn[pv + 20 + a];
        dyn[o + 44 + a] = dyn[nx + 16 + a];
      }
    }
    this.size = size;
  }

  // VALLEY
  private mid(a: number, b: number, s: number, o: number, gapAt: number) {
    const { dyn, pos } = this;
    const x = (pos[a * 3] + pos[b * 3]) / 2;
    const y = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2;
    const z = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2;
    const l = Math.hypot(x, y, z);
    const d = this.sink(a, b, this.nbGap[s]);
    dyn[o] = x - (x / l) * d;
    dyn[o + 1] = y - (y / l) * d;
    dyn[o + 2] = z - (z / l) * d;
    dyn[o + 3] = d;
    dyn[gapAt] =
      Math.hypot(
        pos[a * 3] - pos[b * 3],
        pos[a * 3 + 1] - pos[b * 3 + 1],
        pos[a * 3 + 2] - pos[b * 3 + 2],
      ) / 2;
  }
}
