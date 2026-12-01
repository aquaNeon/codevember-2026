import { GLASS } from "./glass";
import { SUN, sunlit } from "./scene";

const MAX_TRIS = 3000;
export const BEAM_FLOATS = 24;
const MAX_SPLIT = 12;
const STEP_M = 0.005; // change for finer spectra, costs triangles
const OVERLAP = 3; // change how smoothly far spectra blend
const MAX_DEPTH = 6;
const MAX_POLY = 32;
const MIN_FLUX = 0.02; // change how many faint patches survive
const LITE_FLUX = 0.05;
const MIN_AREA_M2 = 4e-5; // change how small a patch may get
const MIN_Z = 0.07;
const EPS = 1e-7;

// BEAMS
// each sunlit face traced as one polygon, split at the faces it meets, exact patch edges
export class Beams {
  // LAYOUT
  // per triangle in crystal space: corners, red and violet exit, inner ray, light, band range
  readonly data = new Float32Array(MAX_TRIS * BEAM_FLOATS);
  count = 0;

  private faces: { n: number; poly: Float32Array }[];
  private polys: Float32Array[] = [];
  private cuts: Float32Array[] = [];
  private t: Float32Array[] = [];
  private first: Int32Array = new Int32Array(MAX_POLY);
  private firsts: Int32Array[] = [];
  private slopes: Float32Array[] = [];
  private m = new Float32Array(9);
  private cx = 0;
  private cy = 0;
  private cz = 0;
  private path = new Int32Array(MAX_DEPTH + 2);
  private sun = new Float32Array(3);
  private red = new Float32Array(3);
  private violet = new Float32Array(3);
  private lit = 0;
  private min: number;
  private bands: number;

  constructor(
    private planes: Float32Array,
    private total: number,
    polys: number[][],
    lite: boolean,
  ) {
    this.bands = lite ? Math.ceil(GLASS.bands / 2) : GLASS.bands;
    this.min = lite ? LITE_FLUX : MIN_FLUX;
    this.faces = polys.map((p) => ({ n: p.length / 3, poly: new Float32Array(p) }));
    for (let i = 0; i <= MAX_DEPTH; i++) {
      this.polys.push(new Float32Array(MAX_POLY * 3));
      this.firsts.push(new Int32Array(MAX_POLY));
      this.slopes.push(new Float32Array(total));
      this.cuts.push(new Float32Array(MAX_POLY * 3));
      this.t.push(new Float32Array(MAX_POLY * total));
    }
  }

  // TRACE
  // rot is column-major crystal to world
  trace(rot: ArrayLike<number>, x: number, y: number, z: number) {
    const m = this.m;
    for (let i = 0; i < 9; i++) m[i] = rot[i];
    this.cx = x;
    this.cy = y;
    this.cz = z;
    this.count = 0;
    const dx = m[0] * SUN[0] + m[1] * SUN[1] + m[2] * SUN[2];
    const dy = m[3] * SUN[0] + m[4] * SUN[1] + m[5] * SUN[2];
    const dz = m[6] * SUN[0] + m[7] * SUN[1] + m[8] * SUN[2];
    this.sun[0] = dx;
    this.sun[1] = dy;
    this.sun[2] = dz;
    for (let k = 1; k < this.total; k++) this.enter(k, dx, dy, dz);
  }

  private enter(k: number, dx: number, dy: number, dz: number) {
    const pl = this.planes;
    const o = k * 4;
    const nx = pl[o];
    const ny = pl[o + 1];
    const nz = pl[o + 2];
    const c = -(dx * nx + dy * ny + dz * nz);
    if (c < 0.02) return;
    const { n, poly } = this.faces[k];

    // SUN
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let i = 0; i < n; i++) {
      px += poly[i * 3];
      py += poly[i * 3 + 1];
      pz += poly[i * 3 + 2];
    }
    const m = this.m;
    const wx = (m[0] * px + m[3] * py + m[6] * pz) / n + this.cx;
    const wy = (m[1] * px + m[4] * py + m[7] * pz) / n + this.cy;
    const wz = (m[2] * px + m[5] * py + m[8] * pz) / n + this.cz;
    this.lit = sunlit(wx + (SUN[0] * wz) / -SUN[2], wy + (SUN[1] * wz) / -SUN[2]);
    if (this.lit < 0.01) return;

    const ior = GLASS.ior;
    const fr = fresnel(c, ior);
    this.path[0] = k;
    this.polys[0].set(poly);
    this.land(0, n, dx + 2 * c * nx, dy + 2 * c * ny, dz + 2 * c * nz, fr, 0, -1, dx, dy, dz);
    const ct = Math.sqrt(1 - (1 - c * c) / (ior * ior));
    const a = c / ior - ct;
    this.polys[0].set(poly);
    this.step(
      0,
      n,
      dx / ior + a * nx,
      dy / ior + a * ny,
      dz / ior + a * nz,
      (1 - fr) * (c / ct),
      1 - fr,
      0,
    );
  }

  // STEP
  // splits the polygon by the face each part leaves through
  private step(
    depth: number,
    n: number,
    dx: number,
    dy: number,
    dz: number,
    gain: number,
    w: number,
    run: number,
  ) {
    const pl = this.planes;
    const F = this.total;
    const P = this.polys[depth];
    const T = this.t[depth];
    const first = this.firsts[depth];
    this.first = first;
    const slope = this.slopes[depth];
    for (let j = 0; j < F; j++) {
      const o = j * 4;
      slope[j] = dx * pl[o] + dy * pl[o + 1] + dz * pl[o + 2];
    }
    for (let i = 0; i < n; i++) {
      let best = 1e9;
      const x = P[i * 3];
      const y = P[i * 3 + 1];
      const z = P[i * 3 + 2];
      first[i] = -1;
      for (let j = 0; j < F; j++) {
        const o = j * 4;
        const dn = slope[j];
        let t = 1e9;
        if (dn > 1e-4) t = (pl[o + 3] - x * pl[o] - y * pl[o + 1] - z * pl[o + 2]) / dn;
        T[i * F + j] = t;
        if (t < best) {
          best = t;
          first[i] = j;
        }
      }
    }
    let same = true;
    for (let i = 1; i < n; i++) if (first[i] !== first[0]) same = false;
    const f0 = first[0];
    for (let j = same ? f0 : 0; j < (same ? f0 + 1 : F); j++) {
      if (T[j] > 1e8) continue;
      this.first = first;
      if (!same && this.hidden(T, n, j)) continue;
      const c = this.part(depth, n, j, dx, dy, dz, same);
      if (c < 3) continue;
      const size = this.area(this.polys[depth + 1], c);
      if (size < MIN_AREA_M2 || size * w < MIN_AREA_M2 * 0.2) continue;
      const far = run + this.reach(depth, n, j);
      this.leave(depth, c, j, dx, dy, dz, gain, w, far);
    }
  }

  private reach(depth: number, n: number, j: number) {
    const T = this.t[depth];
    let sum = 0;
    for (let i = 0; i < n; i++) sum += T[i * this.total + j];
    return sum / n;
  }

  // HIDDEN
  // only the faces met first at the corners are worth testing here
  private hidden(T: Float32Array, n: number, j: number) {
    const F = this.total;
    const first = this.first;
    for (let a = 0; a < n; a++) {
      const i = first[a];
      if (i === j || i < 0) continue;
      let all = true;
      for (let v = 0; v < n && all; v++) all = T[v * F + i] < T[v * F + j] - EPS;
      if (all) return true;
    }
    return false;
  }

  private area(P: Float32Array, n: number) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let i = 1; i < n - 1; i++) {
      const a = P[i * 3] - P[0];
      const b = P[i * 3 + 1] - P[1];
      const c = P[i * 3 + 2] - P[2];
      const d = P[i * 3 + 3] - P[0];
      const e = P[i * 3 + 4] - P[1];
      const f = P[i * 3 + 5] - P[2];
      x += b * f - c * e;
      y += c * d - a * f;
      z += a * e - b * d;
    }
    return Math.hypot(x, y, z) / 2;
  }

  // PART
  // half-plane clips where face j comes first, moved onto that face
  private part(
    depth: number,
    n: number,
    j: number,
    dx: number,
    dy: number,
    dz: number,
    same: boolean,
  ) {
    const pl = this.planes;
    const o = j * 4;
    let A = this.cuts[depth];
    let B = this.polys[depth + 1];
    const P = this.polys[depth];
    for (let i = 0; i < n * 3; i++) A[i] = P[i];
    let c = n;
    const F = this.total;
    const T = this.t[depth];
    const slope = this.slopes[depth];
    const dj = dx * pl[o] + dy * pl[o + 1] + dz * pl[o + 2];
    if (!same)
      for (let i = 0; i < this.total && c > 2; i++) {
        const di = slope[i];
        if (i === j || di <= 1e-4) continue;
        let cut = false;
        for (let v = 0; v < n && !cut; v++) cut = T[v * F + i] < T[v * F + j];
        if (!cut) continue;
        const q = i * 4;
        // SIDE
        // t of j minus t of i, linear over the polygon
        const gx = pl[q] / di - pl[o] / dj;
        const gy = pl[q + 1] / di - pl[o + 1] / dj;
        const gz = pl[q + 2] / di - pl[o + 2] / dj;
        const g0 = pl[o + 3] / dj - pl[q + 3] / di;
        let out = 0;
        let ax = A[c * 3 - 3];
        let ay = A[c * 3 - 2];
        let az = A[c * 3 - 1];
        let sa = g0 + ax * gx + ay * gy + az * gz;
        for (let v = 0; v < c; v++) {
          const bx = A[v * 3];
          const by = A[v * 3 + 1];
          const bz = A[v * 3 + 2];
          const sb = g0 + bx * gx + by * gy + bz * gz;
          if (sa <= 0 !== sb <= 0 && out < MAX_POLY) {
            const t = sa / (sa - sb);
            B[out * 3] = ax + (bx - ax) * t;
            B[out * 3 + 1] = ay + (by - ay) * t;
            B[out * 3 + 2] = az + (bz - az) * t;
            out++;
          }
          if (sb <= 0 && out < MAX_POLY) {
            B[out * 3] = bx;
            B[out * 3 + 1] = by;
            B[out * 3 + 2] = bz;
            out++;
          }
          ax = bx;
          ay = by;
          az = bz;
          sa = sb;
        }
        c = out;
        const s = A;
        A = B;
        B = s;
      }
    const Q = this.polys[depth + 1];
    for (let v = 0; v < c; v++) {
      const x = A[v * 3];
      const y = A[v * 3 + 1];
      const z = A[v * 3 + 2];
      const t = (pl[o + 3] - x * pl[o] - y * pl[o + 1] - z * pl[o + 2]) / dj;
      Q[v * 3] = x + dx * t;
      Q[v * 3 + 1] = y + dy * t;
      Q[v * 3 + 2] = z + dz * t;
    }
    return c;
  }

  // LEAVE
  // refracted part lands, reflected part goes on
  private leave(
    depth: number,
    n: number,
    j: number,
    dx: number,
    dy: number,
    dz: number,
    gain: number,
    w: number,
    run: number,
  ) {
    if (j === 0) return;
    const pl = this.planes;
    const nx = pl[j * 4];
    const ny = pl[j * 4 + 1];
    const nz = pl[j * 4 + 2];
    const ior = GLASS.ior;
    const ci = dx * nx + dy * ny + dz * nz;
    const k = 1 - ior * ior * (1 - ci * ci);
    let fi = 1;
    this.path[depth + 1] = j;
    if (k > 1e-4) {
      const ct = Math.sqrt(k);
      fi = fresnel(ct, ior);
      const a = ct - ior * ci;
      const g = gain * (1 - fi) * (ci / ct);
      if (w * (1 - fi) > this.min)
        this.land(
          depth + 1,
          n,
          dx * ior + a * nx,
          dy * ior + a * ny,
          dz * ior + a * nz,
          g,
          run,
          depth,
          dx,
          dy,
          dz,
        );
    }
    if (depth + 2 > MAX_DEPTH || w * fi < this.min * 2) return;
    this.step(
      depth + 1,
      n,
      dx - 2 * ci * nx,
      dy - 2 * ci * ny,
      dz - 2 * ci * nz,
      gain * fi,
      w * fi,
      run,
    );
  }

  // BEND
  // the same face path at another index, false when the exit is closed to it
  private bend(out: Float32Array, hops: number, ior: number) {
    const pl = this.planes;
    let x = this.sun[0];
    let y = this.sun[1];
    let z = this.sun[2];
    for (let i = 0; i <= hops + 1; i++) {
      const o = this.path[i] * 4;
      const nx = pl[o];
      const ny = pl[o + 1];
      const nz = pl[o + 2];
      const c = x * nx + y * ny + z * nz;
      const last = i === hops + 1;
      let s = 1;
      let a = -2 * c;
      if (i === 0) {
        s = 1 / ior;
        a = -c / ior - Math.sqrt(1 - (1 - c * c) / (ior * ior));
      } else if (last) {
        const k = 1 - ior * ior * (1 - c * c);
        if (k < 1e-4) return false;
        s = ior;
        a = Math.sqrt(k) - ior * c;
      }
      x = x * s + a * nx;
      y = y * s + a * ny;
      z = z * s + a * nz;
    }
    out[0] = x;
    out[1] = y;
    out[2] = z;
    const m = this.m;
    return m[2] * x + m[5] * y + m[8] * z < -MIN_Z * 0.7;
  }

  // SPLIT
  // extra copies of the bands so each overlaps the next along the spread
  private split(P: Float32Array, n: number, dx: number, dy: number, dz: number, ez: number) {
    const { m, red, violet } = this;
    const t = -this.cz / ez;
    const gx = red[0] - violet[0];
    const gy = red[1] - violet[1];
    const gz = red[2] - violet[2];
    const ez2 = m[2] * gx + m[5] * gy + m[8] * gz;
    const ex = m[0] * dx + m[3] * dy + m[6] * dz;
    const ey = m[1] * dx + m[4] * dy + m[7] * dz;
    // SMEAR
    // how far the spread carries one point along the wall
    const sx = (m[0] * gx + m[3] * gy + m[6] * gz - (ex / ez) * ez2) * t;
    const sy = (m[1] * gx + m[4] * gy + m[7] * gz - (ey / ez) * ez2) * t;
    const far = Math.hypot(sx, sy);
    if (far < 1e-5) return 1;
    let lo = 1e9;
    let hi = -1e9;
    for (let i = 0; i < n; i++) {
      const x = P[i * 3];
      const y = P[i * 3 + 1];
      const z = P[i * 3 + 2];
      const wz = m[2] * x + m[5] * y + m[8] * z;
      const u = m[0] * x + m[3] * y + m[6] * z - (ex / ez) * wz;
      const v = m[1] * x + m[4] * y + m[7] * z - (ey / ez) * wz;
      const s = (u * sx + v * sy) / far;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    const gap = Math.min((hi - lo) / OVERLAP, STEP_M);
    const need = far / (this.bands * Math.max(gap, 1e-4));
    return Math.max(1, Math.min(MAX_SPLIT, Math.ceil(need)));
  }

  // LAND
  private land(
    b: number,
    n: number,
    dx: number,
    dy: number,
    dz: number,
    gain: number,
    run: number,
    hops: number,
    ix: number,
    iy: number,
    iz: number,
  ) {
    const m = this.m;
    const ez = m[2] * dx + m[5] * dy + m[8] * dz;
    if (ez > -MIN_Z) return;
    const bright = (gain * this.lit * -ez) / -SUN[2];
    if (bright < this.min) return;
    const { red, violet } = this;
    const half = GLASS.spread / 2;
    const r = hops >= 0 && this.bend(red, hops, GLASS.ior - half);
    const v = r && this.bend(violet, hops, GLASS.ior + half);
    if (!r || !v) {
      red[0] = violet[0] = dx;
      red[1] = violet[1] = dy;
      red[2] = violet[2] = dz;
    }
    const d = this.data;
    const P = this.polys[b];
    // SPREAD
    // fades a patch too small to bridge the gap between its bands
    const t = -this.cz / ez;
    const sep = Math.hypot(red[0] - violet[0], red[1] - violet[1], red[2] - violet[2]) * t;
    const fill = sep > 0 ? Math.sqrt(this.area(P, n)) / (sep / this.bands) : 9;
    if (fill < 0.5) return;
    const thin = Math.min(1, fill * fill);
    const parts = sep > 0 ? this.split(P, n, dx, dy, dz, ez) : 1;
    const mist = GLASS.cloud * 0.13 * run;
    for (let k = 0; k < parts; k++)
      for (let i = 1; i < n - 1 && this.count < MAX_TRIS; i++) {
        const o = this.count++ * BEAM_FLOATS;
        for (let a = 0; a < 3; a++) {
          d[o + a] = P[a];
          d[o + 3 + a] = P[i * 3 + a];
          d[o + 6 + a] = P[i * 3 + 3 + a];
          d[o + 9 + a] = red[a];
          d[o + 12 + a] = violet[a];
          d[o + 18 + a] = (thin / parts) * bright * Math.exp(-run * GLASS.absorb[a] - mist);
        }
        d[o + 15] = ix;
        d[o + 16] = iy;
        d[o + 17] = iz;
        d[o + 21] = k / parts;
        d[o + 22] = 1 / parts;
      }
  }
}

// FRESNEL
// c is the cosine on the air side
function fresnel(c: number, ior: number) {
  const g = Math.sqrt(ior * ior - 1 + c * c);
  const a = (g - c) / (g + c);
  const b = (c * (g + c) - 1) / (c * (g - c) + 1);
  return 0.5 * a * a * (1 + b * b);
}
