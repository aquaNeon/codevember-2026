export const N = 80;
export const CELLS = 6 * N * N;
const LINKS = 16;
const REACH = [1, 0, 0, 1, 1, 1, 1, -1, 2, 1, 1, 2, 2, -1, 1, -2];
export const FAR_S = 1e4;
const ALIVE = 0.2;

// CUBE FACES
// per face: axis and sign of s, t and the normal, in gl cube order
const FACE = [
  [2, -1, 1, -1, 0, 1],
  [2, 1, 1, -1, 0, -1],
  [0, 1, 2, 1, 1, 1],
  [0, 1, 2, -1, 1, -1],
  [0, 1, 1, -1, 2, 1],
  [0, -1, 1, -1, 2, -1],
];

function dirOf(face: number, s: number, t: number, out: Float32Array, o: number) {
  const f = FACE[face];
  const l = Math.hypot(s, t, 1);
  out[o + f[0]] = (s * f[1]) / l;
  out[o + f[2]] = (t * f[3]) / l;
  out[o + f[4]] = f[5] / l;
}

export function cellOf(x: number, y: number, z: number, n = N) {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  const axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
  const m = axis === 0 ? x : axis === 1 ? y : z;
  const face = axis * 2 + (m > 0 ? 0 : 1);
  const f = FACE[face];
  const p = f[0] === 0 ? x : f[0] === 1 ? y : z;
  const q = f[2] === 0 ? x : f[2] === 1 ? y : z;
  const k = 0.5 / Math.abs(m);
  const i = Math.min(n - 1, Math.max(0, Math.floor((p * f[1] * k + 0.5) * n)));
  const j = Math.min(n - 1, Math.max(0, Math.floor((q * f[3] * k + 0.5) * n)));
  return (face * n + j) * n + i;
}

// FIELD
// moss arrival time over the sphere: dijkstra fronts on a cube grid, slowed by dry stone
export class Field {
  readonly dir = new Float32Array(CELLS * 3);
  readonly time = new Float32Array(CELLS).fill(FAR_S);
  readonly own = new Float32Array(CELLS).fill(FAR_S);
  readonly hold = new Float32Array(CELLS);
  readonly limit = new Float32Array(CELLS);
  readonly speed = new Float32Array(CELLS).fill(0.05);
  private link = new Int32Array(CELLS * LINKS);
  private span = new Float32Array(CELLS * LINKS);
  private heap = new Int32Array(CELLS * 8);
  private cost = new Float32Array(CELLS * 8);
  private size = 0;

  constructor() {
    const d = this.dir;
    for (let f = 0; f < 6; f++)
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++)
          dirOf(f, ((i + 0.5) / N) * 2 - 1, ((j + 0.5) / N) * 2 - 1, d, ((f * N + j) * N + i) * 3);
    const q = new Float32Array(3);
    for (let f = 0; f < 6; f++)
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const a = (f * N + j) * N + i;
          for (let k = 0; k < LINKS; k++) {
            const s = k < 8 ? 1 : -1;
            const di = REACH[(k & 7) * 2] * s;
            const dj = REACH[(k & 7) * 2 + 1] * s;
            dirOf(f, ((i + di + 0.5) / N) * 2 - 1, ((j + dj + 0.5) / N) * 2 - 1, q, 0);
            const b = cellOf(q[0], q[1], q[2]);
            this.link[a * LINKS + k] = b;
            this.span[a * LINKS + k] = Math.hypot(
              d[a * 3] - d[b * 3],
              d[a * 3 + 1] - d[b * 3 + 1],
              d[a * 3 + 2] - d[b * 3 + 2],
            );
          }
        }
  }

  clear() {
    this.time.fill(FAR_S);
    this.own.fill(FAR_S);
    this.hold.fill(0);
  }

  seed(x: number, y: number, z: number, at: number, r: number, hold: number) {
    const d = this.dir;
    const t = this.time;
    const r2 = (r * 3.2) ** 2;
    for (let c = 0; c < CELLS; c++) {
      const g = (d[c * 3] - x) ** 2 + (d[c * 3 + 1] - y) ** 2 + (d[c * 3 + 2] - z) ** 2;
      if (hold && g < r2) {
        const q = Math.sqrt(g);
        const v = at + q / 0.06;
        this.own[c] = this.hold[c] > ALIVE ? Math.min(this.own[c], v) : v;
        this.hold[c] = Math.max(this.hold[c], hold * (1 - g / r2) * 1.4);
      }
      if (g < r * r) {
        const v = at + Math.sqrt(g) / 0.1;
        if (v < t[c]) this.push(c, (t[c] = v));
      }
    }
    while (this.size) {
      const v = this.cost[0];
      const c = this.pop();
      if (v > t[c]) continue;
      for (let k = c * LINKS; k < (c + 1) * LINKS; k++) {
        const b = this.link[k];
        const w = v + (2 * this.span[k]) / (this.speed[c] + this.speed[b]);
        if (w < t[b] - 1e-4) this.push(b, (t[b] = w));
      }
    }
  }

  // ARRIVAL
  // seeded spots keep their own clock, dry stone is already passed by the main front
  arrival(c: number) {
    return Math.min(this.front(c), this.patch(c));
  }

  front(c: number) {
    return this.limit[c] > ALIVE ? this.time[c] : FAR_S;
  }

  patch(c: number) {
    return this.hold[c] > ALIVE ? this.own[c] : FAR_S;
  }

  // FIT
  // squeezes settled arrivals back under a limit so half floats stay exact
  fit(maxS: number) {
    let last = 0;
    for (let c = 0; c < CELLS; c++) {
      const a = this.arrival(c);
      if (a < FAR_S) last = Math.max(last, a);
    }
    if (last <= maxS) return;
    const k = maxS / last;
    for (let c = 0; c < CELLS; c++) {
      if (this.time[c] > 0 && this.time[c] < FAR_S) this.time[c] *= k;
      if (this.own[c] > 0 && this.own[c] < FAR_S) this.own[c] *= k;
    }
  }

  // HEAP
  private push(c: number, v: number) {
    if (this.size >= this.heap.length) return;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.cost[p] <= v) break;
      this.heap[i] = this.heap[p];
      this.cost[i] = this.cost[p];
      i = p;
    }
    this.heap[i] = c;
    this.cost[i] = v;
  }

  private pop() {
    const top = this.heap[0];
    const c = this.heap[--this.size];
    const v = this.cost[this.size];
    let i = 0;
    for (;;) {
      let k = i * 2 + 1;
      if (k >= this.size) break;
      if (k + 1 < this.size && this.cost[k + 1] < this.cost[k]) k++;
      if (this.cost[k] >= v) break;
      this.heap[i] = this.heap[k];
      this.cost[i] = this.cost[k];
      i = k;
    }
    this.heap[i] = c;
    this.cost[i] = v;
    return top;
  }
}
