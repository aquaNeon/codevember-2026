import { forget, type Shape } from "./shapes";

// LAYOUT
// curling wires that loop off the shape and lift over any wire in their way

export const LAYOUT = {
  check: false, // change to keep wires from ever touching, slow past a few thousand
  test: 0.019, // change closest approach of two wires here, must stay above a wire's width
  seed: 0.03,
  step: 0.01,
  min: 0.5,
  len: [1.0, 1.8], // change wire length range here
  turn: 0.22, // change how curly a wire is here
  hold: 0.94,
  base: 0.35,
  loops: 0.5, // change how far loops stand off the shape here, share of depth
  loopLen: [0.25, 0.6],
  lift: 0.022,
  settle: 0.985,
  tries: 30,
};

const CELLS = 1 << 18;
const CAP = 1 << 19;
const MAX_STEPS = 240;
const SELF = 0.08;
const EPS = 0.002;
const LIFTS = 4;
const SUB = 6;
const CUTS = 5;

export class Layout {
  readonly out: Float32Array;
  done = false;

  private head = new Int32Array(CELLS).fill(-1);
  private next = new Int32Array(CAP);
  private px = new Float32Array(CAP);
  private py = new Float32Array(CAP);
  private pz = new Float32Array(CAP);
  private pl = new Int32Array(CAP);
  private pa = new Float32Array(CAP);
  private pk = new Int32Array(CAP);
  private used = 0;
  private wire = 0;
  private state: number;
  private line = new Float64Array(MAX_STEPS * 3 + 3);
  private arc = new Float64Array(MAX_STEPS + 1);
  private p = new Float64Array(3);
  private n = new Float64Array(3);
  private d = new Float64Array(3);
  private q = new Float64Array(3);

  constructor(
    private shape: Shape,
    private curves: number,
    private nodes: number,
    private depth: number,
    seed: number,
  ) {
    this.out = new Float32Array(curves * nodes * 3);
    this.state = seed >>> 0;
  }

  // GROW
  // lay up to n more wires, true once all are down
  grow(n: number) {
    const end = Math.min(this.curves, this.wire + n);
    for (; this.wire < end; this.wire++) this.lay(this.wire);
    this.done = this.wire === this.curves;
    return this.done;
  }

  private lay(c: number) {
    for (let pass = 0; pass < 3; pass++) {
      const min = LAYOUT.min * (1 - pass * 0.35);
      for (let t = 0; t < LAYOUT.tries; t++) if (this.trace(c, min)) return;
    }
    // FALLBACK
    // nothing fits: a stub hidden inside the shape
    const o = c * this.nodes * 3;
    this.seat(-0.08);
    for (let i = 0; i < this.nodes; i++) {
      this.out[o + i * 3] = this.p[0];
      this.out[o + i * 3 + 1] = this.p[1];
      this.out[o + i * 3 + 2] = this.p[2];
    }
  }

  // TRACE
  // a clear seed, then a curling walk whose height swells into loops and climbs over crowds
  private trace(c: number, min: number) {
    const D = this.depth;
    const check = LAYOUT.check;
    const base = LAYOUT.test * 0.6 + this.rand() * D * LAYOUT.base;
    this.seat(base);
    if (check && this.crowded(c, 0, LAYOUT.seed)) return false;
    const L = LAYOUT.len[0] + this.rand() * (LAYOUT.len[1] - LAYOUT.len[0]);
    const span = LAYOUT.loopLen[0] + this.rand() * (LAYOUT.loopLen[1] - LAYOUT.loopLen[0]);
    const high = D * LAYOUT.loops * (0.3 + this.rand());
    const phase = this.rand() * Math.PI * 2;
    const mark = this.used;
    this.tangent();
    if (check) this.put(c, 0);
    let m = this.append(0);
    const p = this.p;
    const n = this.n;
    const d = this.d;
    const st = LAYOUT.step;
    const steps = Math.min(MAX_STEPS - 1, Math.floor(L / st));
    let w = 0;
    let lift = 0;
    for (let i = 1; i <= steps; i++) {
      // TURN
      // spin about the normal; the turn rate wanders, so curls come and go
      w = w * LAYOUT.hold + (this.rand() - 0.5) * LAYOUT.turn * (1 - LAYOUT.hold) * 6;
      const cx = n[1] * d[2] - n[2] * d[1];
      const cy = n[2] * d[0] - n[0] * d[2];
      const cz = n[0] * d[1] - n[1] * d[0];
      d[0] += cx * w;
      d[1] += cy * w;
      d[2] += cz * w;
      const x = p[0];
      const y = p[1];
      const z = p[2];
      const s = i * st;
      const bump = Math.max(0, Math.sin((s / span) * Math.PI * 2 + phase));
      let ok = false;
      for (let k = 0; k <= LIFTS && !ok; k++) {
        if (k > 0) lift += LAYOUT.lift;
        const h = Math.min(D * 1.6, base + high * Math.sqrt(bump) + lift);
        p[0] = x + d[0] * st;
        p[1] = y + d[1] * st;
        p[2] = z + d[2] * st;
        this.project(h, 2);
        ok = !check || !this.crowded(c, s, LAYOUT.test);
      }
      if (!ok) break;
      lift *= LAYOUT.settle;
      this.flatten();
      if (check) this.put(c, s);
      m = this.append(m);
    }
    this.drop(mark);
    if (check) return this.commit(c, m, min);
    if (this.arc[m - 1] < min) return false;
    this.resample(c, m);
    return true;
  }

  // COMMIT
  // test the spline as the shader draws it, trim at the first touch, then claim its points
  private commit(c: number, m: number, min: number) {
    const N = this.nodes;
    const count = (N - 1) * SUB + 1;
    let m2 = m;
    for (let cut = 0; cut < CUTS; cut++) {
      const total = this.arc[m2 - 1];
      if (total < min) return false;
      this.resample(c, m2);
      const mark = this.used;
      let bad = -1;
      for (let k = 0; k < count && bad < 0; k++) {
        this.spline(c, k / SUB);
        const a = (k / (count - 1)) * total;
        if (this.crowded(c, a, LAYOUT.test, this.q)) bad = k;
        else this.put(c, a, this.q);
      }
      if (bad < 0) return true;
      this.drop(mark);
      const keep = (bad / (count - 1)) * total - LAYOUT.seed;
      while (m2 > 2 && this.arc[m2 - 1] > keep) m2--;
    }
    return false;
  }

  // SPLINE
  // catmull-rom through wire c's controls at node s, ends clamped as in the shader, into q
  private spline(c: number, s: number) {
    const N = this.nodes;
    const o = c * N * 3;
    const out = this.out;
    const x = Math.min(s, N - 1.0001);
    const i1 = Math.floor(x);
    const t = x - i1;
    const i0 = Math.max(0, i1 - 1);
    const i2 = Math.min(N - 1, i1 + 1);
    const i3 = Math.min(N - 1, i1 + 2);
    const t2 = t * t;
    const t3 = t2 * t;
    const w0 = 0.5 * (-t + 2 * t2 - t3);
    const w1 = 0.5 * (2 - 5 * t2 + 3 * t3);
    const w2 = 0.5 * (t + 4 * t2 - 3 * t3);
    const w3 = 0.5 * (-t2 + t3);
    for (let k = 0; k < 3; k++)
      this.q[k] =
        out[o + i0 * 3 + k] * w0 +
        out[o + i1 * 3 + k] * w1 +
        out[o + i2 * 3 + k] * w2 +
        out[o + i3 * 3 + k] * w3;
  }

  // TANGENT
  // a random unit direction in the tangent plane, into d
  private tangent() {
    const n = this.n;
    const d = this.d;
    d[0] = this.rand() - 0.5;
    d[1] = this.rand() - 0.5;
    d[2] = this.rand() - 0.5;
    this.flatten();
    if (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) < 1e-3) {
      d[0] = n[1];
      d[1] = n[2];
      d[2] = n[0];
      this.flatten();
    }
  }

  private flatten() {
    const n = this.n;
    const d = this.d;
    const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    d[0] -= n[0] * dn;
    d[1] -= n[1] * dn;
    d[2] -= n[2] * dn;
    const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) || 1;
    d[0] /= l;
    d[1] /= l;
    d[2] /= l;
  }

  // SEAT
  // a random point dropped onto level h
  private seat(h: number) {
    const p = this.p;
    forget();
    for (let t = 0; t < 20; t++) {
      p[0] = (this.rand() - 0.5) * 2.4;
      p[1] = (this.rand() - 0.5) * 2.4;
      p[2] = (this.rand() - 0.5) * 2.4;
      if (Math.abs(this.project(h, 10)) < 1e-3) return;
    }
  }

  // PROJECT
  // newton onto the level set sdf = h, leaves the unit normal in n
  private project(h: number, iters: number) {
    const f = this.shape.sdf;
    const p = this.p;
    const n = this.n;
    let e = 0;
    for (let k = 0; k < iters; k++) {
      const x = p[0];
      const y = p[1];
      const z = p[2];
      const a = f(x + EPS, y - EPS, z - EPS);
      const b = f(x - EPS, y - EPS, z + EPS);
      const c = f(x - EPS, y + EPS, z - EPS);
      const g = f(x + EPS, y + EPS, z + EPS);
      const nx = a - b - c + g;
      const ny = -a - b + c + g;
      const nz = -a + b - c + g;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      n[0] = nx / l;
      n[1] = ny / l;
      n[2] = nz / l;
      e = (a + b + c + g) / 4 - h;
      p[0] -= n[0] * e;
      p[1] -= n[1] * e;
      p[2] -= n[2] * e;
    }
    return e;
  }

  // HASH
  // every laid point, by cell, with its wire and arc so a wire skips its own neighbourhood
  private cell(x: number, y: number, z: number) {
    return (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (CELLS - 1);
  }

  private put(c: number, a: number, p = this.p) {
    if (this.used >= CAP) return;
    const i = this.used++;
    const k = 1 / LAYOUT.seed;
    const key = this.cell(Math.floor(p[0] * k), Math.floor(p[1] * k), Math.floor(p[2] * k));
    this.px[i] = p[0];
    this.py[i] = p[1];
    this.pz[i] = p[2];
    this.pl[i] = c;
    this.pa[i] = a;
    this.pk[i] = key;
    this.next[i] = this.head[key];
    this.head[key] = i;
  }

  // DROP
  // unwind points back to mark, newest first, so each is still at the head of its cell
  private drop(mark: number) {
    for (let i = this.used - 1; i >= mark; i--) this.head[this.pk[i]] = this.next[i];
    this.used = mark;
  }

  private crowded(c: number, a: number, r: number, p = this.p) {
    const k = 1 / LAYOUT.seed;
    const cx = Math.floor(p[0] * k);
    const cy = Math.floor(p[1] * k);
    const cz = Math.floor(p[2] * k);
    const r2 = r * r;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let l = -1; l <= 1; l++) {
          const key = this.cell(cx + i, cy + j, cz + l);
          for (let q = this.head[key]; q >= 0; q = this.next[q]) {
            if (this.pl[q] === c && Math.abs(this.pa[q] - a) < SELF) continue;
            const dx = this.px[q] - p[0];
            const dy = this.py[q] - p[1];
            const dz = this.pz[q] - p[2];
            if (dx * dx + dy * dy + dz * dz < r2) return true;
          }
        }
    return false;
  }

  private append(m: number) {
    const line = this.line;
    const p = this.p;
    line[m * 3] = p[0];
    line[m * 3 + 1] = p[1];
    line[m * 3 + 2] = p[2];
    this.arc[m] = m === 0 ? 0 : this.arc[m - 1] + dist(line, m - 1, m);
    return m + 1;
  }

  // RESAMPLE
  // the traced polyline into evenly spaced controls
  private resample(c: number, m: number) {
    const N = this.nodes;
    const line = this.line;
    const arc = this.arc;
    const total = arc[m - 1];
    const o = c * N * 3;
    let j = 0;
    for (let i = 0; i < N; i++) {
      const t = (i / (N - 1)) * total;
      while (j < m - 2 && arc[j + 1] < t) j++;
      const span = arc[j + 1] - arc[j] || 1;
      const f = Math.min(1, Math.max(0, (t - arc[j]) / span));
      for (let k = 0; k < 3; k++)
        this.out[o + i * 3 + k] = line[j * 3 + k] + (line[(j + 1) * 3 + k] - line[j * 3 + k]) * f;
    }
  }

  private rand() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

// PICK
// wire c takes the free wire of b that starts or ends nearest its own end, flipped to suit
export function pick(
  prev: Float32Array,
  b: Float32Array,
  out: Float32Array,
  taken: Uint8Array,
  c: number,
  curves: number,
  nodes: number,
) {
  const N3 = nodes * 3;
  const e = c * N3 + N3 - 3;
  const ex = prev[e];
  const ey = prev[e + 1];
  const ez = prev[e + 2];
  let best = 0;
  let bestD = Infinity;
  let flip = false;
  for (let w = 0; w < curves; w++) {
    if (taken[w]) continue;
    const s = w * N3;
    const t = s + N3 - 3;
    const ds = (b[s] - ex) ** 2 + (b[s + 1] - ey) ** 2 + (b[s + 2] - ez) ** 2;
    const dt = (b[t] - ex) ** 2 + (b[t + 1] - ey) ** 2 + (b[t + 2] - ez) ** 2;
    if (ds < bestD) {
      bestD = ds;
      best = w;
      flip = false;
    }
    if (dt < bestD) {
      bestD = dt;
      best = w;
      flip = true;
    }
  }
  taken[best] = 1;
  for (let i = 0; i < nodes; i++) {
    const from = best * N3 + (flip ? nodes - 1 - i : i) * 3;
    out[c * N3 + i * 3] = b[from];
    out[c * N3 + i * 3 + 1] = b[from + 1];
    out[c * N3 + i * 3 + 2] = b[from + 2];
  }
}

function dist(a: Float64Array, i: number, j: number) {
  const x = a[i * 3] - a[j * 3];
  const y = a[i * 3 + 1] - a[j * 3 + 1];
  const z = a[i * 3 + 2] - a[j * 3 + 2];
  return Math.sqrt(x * x + y * y + z * z);
}
