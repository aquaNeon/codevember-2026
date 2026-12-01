import { geodesic, halve, sorted, type Skin } from "./mesh";

export const CUBES = 6;
export const SKIN_GAP = 0.014;
export const RELAXED_NM = 860; // change resting skin thickness here

const STEP_HZ = 240;
const MAX_STEPS = 7;
const STIFF = 0.24;
const DAMP = 0.035;
const DRAG = 0.995;
const SLACK = 0.62; // change skin pretension here
const PUSH_SOFT = 0.35;
const GRIP = 0.55;
const CLING = 0.0016;
const STICK = 0.0048; // change how hard the skin grips the cubes here
const GRIP_REST = 0.12;
const CLING_RANGE = 0.02;
const NEAR = 0.07;
const PROBE_DEEP = 0.5;
const WEB_THIN = 0.8;
const THIN = 1.4; // change how soon a pull thins the skin here
const BLACK_NM = 9; // change the thinnest the film gets here
const MAX_V = 0.04;

const HOLD = { w: 26, z: 1 };
const SNAP = { w: 15, z: 0.2 }; // change release weight here
const MAX_CUBE_V = 9;
const MAX_INSET = 0.03;

// CUBES
// direction, distance, half size, then tumble about x, y, z
const LAYOUT = [
  [1, 0.12, 0.1, 1.2, 0.48, 0.3, 0.46, 0.12],
  [-1, 0.1, 0.16, 1.14, 0.42, -0.34, 0.5, -0.3],
  [0.12, 1, -0.1, 1.18, 0.44, 0.24, 0.66, 0.1],
  [-0.2, -1, 0.06, 1.16, 0.46, -0.2, 0.34, 0.3],
  [0.22, -0.16, 1, 1.16, 0.4, 0.5, -0.42, 0.4],
  [-0.1, 0.14, -1, 1.16, 0.38, 0.3, 0.6, -0.3],
];

export const ROUND = 0.34; // change how soft the cube edges are here
export const CROWN = 0.17; // change how domed the cube faces are here
export const CROWN_PAD = 0.3;
const DIR_SKIP = 4;
const LAM_RANGE = 0.03;
const LAM_PASSES = 2;
const STRIDE = 22;

export type Cube = {
  home: Float64Array;
  dir: Float64Array;
  half: number;
  round: number;
  bound: number;
  reach: number;
  base: Float64Array;
  off: Float64Array;
  vel: Float64Array;
  to: Float64Array;
  tilt: Float64Array;
  tiltV: Float64Array;
  tiltTo: Float64Array;
  rot: Float64Array;
  at: Float64Array;
  spring: { w: number; z: number };
  held: boolean;
};

type Phase = "Slack" | "Taut" | "Black film";

export class Sim {
  readonly skin: Skin;
  readonly cubes: Cube[];
  readonly x: Float64Array;
  readonly rest: Float64Array;
  readonly texPos: Float32Array<ArrayBuffer>;
  readonly texNrm: Float32Array<ArrayBuffer>;
  readonly texDir: Float32Array<ArrayBuffer>;
  readonly texSize: [number, number];
  readonly probe = new Float64Array(7);

  thinnest = RELAXED_NM;
  private lastLow = RELAXED_NM;
  phase: Phase = "Slack";
  energy = 1;

  private v: Float64Array;
  private a: Float64Array;
  private rest0: Float64Array;
  private area0: Float64Array;
  private thick: Float64Array;
  private inv: Float64Array;
  private invE: Float64Array;
  private odd = 0;
  private parity = 0;
  private reach = new Float64Array(CUBES);
  private near: Int8Array;
  private touch: Float64Array;
  private n: Float64Array;
  private n2: Float64Array;
  private area: Float64Array;
  private s: Float64Array;
  private s2: Float64Array;
  private dir: Float64Array;
  private lam: Float64Array;
  private lam2: Float64Array;
  private lam3: Float64Array;
  private acc = 0;
  private grip = 1;
  private flat = new Float64Array(CUBES * STRIDE);
  private out = new Float64Array(4);

  constructor(freq: number, doublings: number) {
    this.cubes = LAYOUT.map(makeCube);
    let s = geodesic(freq);
    for (let i = 0; i < s.pos.length; i++) s.pos[i] *= 2.5;
    this.wrap(s, 420);
    for (let d = 0; d < doublings; d++) {
      s = halve(s);
      this.wrap(s, d ? 60 : 160);
    }
    s = sorted(s);
    this.skin = s;
    const n = s.count;
    const w = 128;
    const h = Math.ceil(n / w);
    this.texSize = [w, h];
    this.x = s.pos;
    this.rest = s.pos.slice();
    this.v = new Float64Array(n * 3);
    this.a = new Float64Array(n * 3);
    this.n = new Float64Array(n * 3);
    this.n2 = new Float64Array(n * 3);
    this.dir = new Float64Array(n * 3);
    this.invE = new Float64Array(s.edges.length / 2);
    this.inv = new Float64Array(s.ring.length);
    this.rest0 = new Float64Array(s.edges.length / 2);
    this.area = new Float64Array(n);
    this.area0 = new Float64Array(n).fill(1);
    this.thick = new Float64Array(n).fill(1);
    this.near = new Int8Array(n * 3);
    this.touch = new Float64Array(n).fill(1);
    this.s = new Float64Array(n).fill(1);
    this.s2 = new Float64Array(n).fill(1);
    this.lam = new Float64Array(n);
    this.lam2 = new Float64Array(n);
    this.lam3 = new Float64Array(n);
    this.texPos = new Float32Array(w * h * 4);
    this.texNrm = new Float32Array(w * h * 4);
    this.texDir = new Float32Array(w * h * 4);
    this.reference();
    this.ration();
    this.broad();
    this.broad();
  }

  // WRAP
  // plain laplacian shrink onto the cubes spreads vertices evenly
  private wrap(s: Skin, steps: number) {
    const p = s.pos;
    const q = new Float64Array(p.length);
    for (let k = 0; k < steps; k++) {
      for (let i = 0; i < s.count; i++) {
        let x = 0;
        let y = 0;
        let z = 0;
        const a = s.ringAt[i];
        const b = s.ringAt[i + 1];
        for (let r = a; r < b; r++) {
          const j = s.ring[r] * 3;
          x += p[j];
          y += p[j + 1];
          z += p[j + 2];
        }
        const m = 0.6 / (b - a);
        const o = i * 3;
        q[o] = p[o] * 0.4 + x * m;
        q[o + 1] = p[o + 1] * 0.4 + y * m;
        q[o + 2] = p[o + 2] * 0.4 + z * m;
        for (const c of this.cubes) {
          const rx = q[o] - c.at[0];
          const ry = q[o + 1] - c.at[1];
          const rz = q[o + 2] - c.at[2];
          const far = c.bound + SKIN_GAP;
          if (rx * rx + ry * ry + rz * rz > far * far) continue;
          const d = this.sdf(c, q[o], q[o + 1], q[o + 2]) - SKIN_GAP;
          if (d >= 0) continue;
          q[o] -= this.out[1] * d;
          q[o + 1] -= this.out[2] * d;
          q[o + 2] -= this.out[3] * d;
        }
      }
      p.set(q);
    }
  }

  private reference() {
    const { edges } = this.skin;
    for (let e = 0; e < this.rest0.length; e++) {
      const a = edges[e * 2] * 3;
      const b = edges[e * 2 + 1] * 3;
      const l = Math.hypot(
        this.x[a] - this.x[b],
        this.x[a + 1] - this.x[b + 1],
        this.x[a + 2] - this.x[b + 2],
      );
      this.rest0[e] = l * SLACK;
      this.invE[e] = 1 / (l * l + 1e-9);
    }
    this.normals();
    this.area0.set(this.area);
    this.rest.set(this.x);
    const { ringAt, ring, count } = this.skin;
    const R = this.rest;
    for (let i = 0; i < count; i++)
      for (let r = ringAt[i]; r < ringAt[i + 1]; r++) {
        const p = i * 3;
        const q = ring[r] * 3;
        const l = Math.hypot(R[p] - R[q], R[p + 1] - R[q + 1], R[p + 2] - R[q + 2]);
        this.inv[r] = 1 / (l * l + 1e-9);
      }
  }

  // RATION
  // the free spans start out a little thinner than the skin lying on a cube
  private ration() {
    const { count, ringAt, ring } = this.skin;
    const { x, thick } = this;
    for (let i = 0; i < count; i++) {
      this.distance(x[i * 3], x[i * 3 + 1], x[i * 3 + 2]);
      thick[i] = 1 - (1 - WEB_THIN) * Math.min(1, Math.max(0, (this.out[0] - SKIN_GAP) / 0.12));
    }
    for (let k = 0; k < 4; k++)
      for (let i = 0; i < count; i++) {
        let m = thick[i];
        for (let r = ringAt[i]; r < ringAt[i + 1]; r++) m += thick[ring[r]];
        thick[i] = m / (1 + ringAt[i + 1] - ringAt[i]);
      }
  }

  // ROUNDED BOX
  // out: distance then outward normal
  sdf(c: Cube, px: number, py: number, pz: number) {
    const R = c.rot;
    const dx = px - c.at[0];
    const dy = py - c.at[1];
    const dz = pz - c.at[2];
    const x = R[0] * dx + R[3] * dy + R[6] * dz;
    const y = R[1] * dx + R[4] * dy + R[7] * dz;
    const z = R[2] * dx + R[5] * dy + R[8] * dz;
    const b = c.half - c.round;
    const cr = CROWN / c.half / 2;
    const ax = Math.abs(x) + cr * (y * y + z * z) - b - cr * CROWN_PAD * c.half * c.half;
    const ay = Math.abs(y) + cr * (x * x + z * z) - b - cr * CROWN_PAD * c.half * c.half;
    const az = Math.abs(z) + cr * (x * x + y * y) - b - cr * CROWN_PAD * c.half * c.half;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let d: number;
    if (ax > 0 || ay > 0 || az > 0) {
      nx = ax > 0 ? ax : 0;
      ny = ay > 0 ? ay : 0;
      nz = az > 0 ? az : 0;
      d = Math.sqrt(nx * nx + ny * ny + nz * nz);
      const m = d > 1e-9 ? 1 / d : 0;
      nx *= m;
      ny *= m;
      nz *= m;
    } else {
      d = Math.max(ax, ay, az);
      if (d === ax) nx = 1;
      else if (d === ay) ny = 1;
      else nz = 1;
    }
    const mx = nx;
    const my = ny;
    const mz = nz;
    nx = (x < 0 ? -mx : mx) + 2 * cr * x * (my + mz);
    ny = (y < 0 ? -my : my) + 2 * cr * y * (mx + mz);
    nz = (z < 0 ? -mz : mz) + 2 * cr * z * (mx + my);
    const nl = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    nx *= nl;
    ny *= nl;
    nz *= nl;
    d = (d - c.round) * nl;
    const o = this.out;
    o[0] = d;
    o[1] = R[0] * nx + R[1] * ny + R[2] * nz;
    o[2] = R[3] * nx + R[4] * ny + R[5] * nz;
    o[3] = R[6] * nx + R[7] * ny + R[8] * nz;
    return o[0];
  }

  distance(x: number, y: number, z: number) {
    let best = 9;
    let id = -1;
    for (let i = 0; i < this.cubes.length; i++) {
      const d = this.sdf(this.cubes[i], x, y, z);
      if (d < best) {
        best = d;
        id = i;
      }
    }
    this.out[0] = best;
    return id;
  }

  // ADVANCE
  step(dt: number, hz = STEP_HZ) {
    this.acc = Math.min(this.acc + dt * hz, MAX_STEPS);
    const n = Math.floor(this.acc);
    this.acc -= n;
    if (n) this.run(n, hz);
  }

  run(n: number, hz = STEP_HZ) {
    const h = 1 / hz;
    const t = n / hz;
    this.broad();
    const slip = this.pulled() < 0.45 ? GRIP_REST : 1;
    this.grip += (slip - this.grip) * (1 - Math.exp(-t / (slip < 1 ? 1.6 : 0.1)));
    for (let k = 0; k < n; k++) {
      for (let i = 0; i < this.cubes.length; i++) this.move(this.cubes[i], h);
      this.forces();
      this.collide(h);
    }
    this.normals();
    this.measure(t);
  }

  private move(c: Cube, h: number) {
    const { w, z } = c.spring;
    const kt = w * w * h;
    const kd = Math.max(0, 1 - 2 * z * w * h);
    let v2 = 0;
    for (let k = 0; k < 3; k++) {
      c.vel[k] = (c.vel[k] + (c.to[k] - c.off[k]) * kt) * kd;
      v2 += c.vel[k] * c.vel[k];
      c.tiltV[k] = (c.tiltV[k] + (c.tiltTo[k] - c.tilt[k]) * kt) * kd;
      c.tilt[k] += c.tiltV[k] * h;
    }
    const s = v2 > MAX_CUBE_V * MAX_CUBE_V ? MAX_CUBE_V / Math.sqrt(v2) : 1;
    for (let k = 0; k < 3; k++) {
      c.vel[k] *= s;
      c.off[k] += c.vel[k] * h;
    }
    const inset = c.off[0] * c.dir[0] + c.off[1] * c.dir[1] + c.off[2] * c.dir[2];
    if (inset < -MAX_INSET) {
      const m = -MAX_INSET - inset;
      const vn = c.vel[0] * c.dir[0] + c.vel[1] * c.dir[1] + c.vel[2] * c.dir[2];
      for (let k = 0; k < 3; k++) {
        c.off[k] += c.dir[k] * m;
        if (vn < 0) c.vel[k] -= c.dir[k] * vn * 1.45;
      }
    }
    place(c);
  }

  // BROAD PHASE
  private broad() {
    const { x, near, reach } = this;
    const n = this.skin.count;
    let fast = 0;
    for (let b = 0; b < this.cubes.length; b++) {
      const { vel, bound } = this.cubes[b];
      reach[b] = bound;
      fast = Math.max(fast, Math.hypot(vel[0], vel[1], vel[2]));
    }
    const range = NEAR + fast * 0.04;
    const skip = fast > 1.5 ? 2 : 4;
    this.parity = (this.parity + 1) % skip;
    for (let i = this.parity; i < n; i += skip) {
      const o = i * 3;
      near[o] = near[o + 1] = near[o + 2] = -1;
      let k = 0;
      for (let b = 0; b < this.cubes.length && k < 3; b++) {
        const c = this.cubes[b];
        const dx = x[o] - c.at[0];
        const dy = x[o + 1] - c.at[1];
        const dz = x[o + 2] - c.at[2];
        const r = reach[b];
        if (dx * dx + dy * dy + dz * dz > r * r) continue;
        if (this.sdf(c, x[o], x[o + 1], x[o + 2]) < range) near[o + k++] = b;
      }
    }
  }

  private forces() {
    const { x, v, a, rest0 } = this;
    const E = this.skin.edges;
    const m = rest0.length;
    a.fill(0);
    for (let e = 0; e < m; e++) {
      const i = E[e * 2];
      const j = E[e * 2 + 1];
      const p = i * 3;
      const q = j * 3;
      const dx = x[q] - x[p];
      const dy = x[q + 1] - x[p + 1];
      const dz = x[q + 2] - x[p + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9;
      let f = 1 - rest0[e] / l;
      if (f < 0) f *= PUSH_SOFT * Math.min(1, l / rest0[e]);
      f *= STIFF;
      const fx = dx * f + (v[q] - v[p]) * DAMP;
      const fy = dy * f + (v[q + 1] - v[p + 1]) * DAMP;
      const fz = dz * f + (v[q + 2] - v[p + 2]) * DAMP;
      a[p] += fx;
      a[p + 1] += fy;
      a[p + 2] += fz;
      a[q] -= fx;
      a[q + 1] -= fy;
      a[q + 2] -= fz;
    }
  }

  // PACK
  // pose and per-step motion of every cube in one flat array
  private pack(h: number) {
    const F = this.flat;
    for (let b = 0; b < this.cubes.length; b++) {
      const c = this.cubes[b];
      const g = b * STRIDE;
      for (let k = 0; k < 3; k++) {
        F[g + k] = c.at[k];
        F[g + 15 + k] = c.vel[k] * h;
        F[g + 18 + k] = c.tiltV[k] * h;
      }
      for (let k = 0; k < 9; k++) F[g + 3 + k] = c.rot[k];
      F[g + 12] = c.half - c.round;
      F[g + 13] = c.round + SKIN_GAP + CLING_RANGE;
      F[g + 14] = c.round + SKIN_GAP;
      F[g + 21] = c.half;
    }
    return F;
  }

  private collide(h: number) {
    const { x, v, a, near, touch, probe } = this;
    const F = this.pack(h);
    const stick = STICK * this.grip;
    const n = this.skin.count;
    const pr = probe[3];
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      let vx = (v[o] + a[o]) * DRAG;
      let vy = (v[o + 1] + a[o + 1]) * DRAG;
      let vz = (v[o + 2] + a[o + 2]) * DRAG;
      const v2 = vx * vx + vy * vy + vz * vz;
      if (!(v2 < MAX_V * MAX_V)) {
        const m = v2 > 0 && v2 < 1e9 ? MAX_V / Math.sqrt(v2) : 0;
        vx *= m || 0;
        vy *= m || 0;
        vz *= m || 0;
        if (!m) vx = vy = vz = 0;
      }
      const x0 = x[o];
      const y0 = x[o + 1];
      const z0 = x[o + 2];
      let px = x0 + vx;
      let py = y0 + vy;
      let pz = z0 + vz;
      let gap = 1;
      for (let k = 0; k < 3; k++) {
        const b = near[o + k];
        if (b < 0) break;
        const g = b * STRIDE;
        const ox = px - F[g];
        const oy = py - F[g + 1];
        const oz = pz - F[g + 2];
        const lx = F[g + 3] * ox + F[g + 6] * oy + F[g + 9] * oz;
        const ly = F[g + 4] * ox + F[g + 7] * oy + F[g + 10] * oz;
        const lz = F[g + 5] * ox + F[g + 8] * oy + F[g + 11] * oz;
        const cr = CROWN / F[g + 21] / 2;
        const bx = F[g + 12] + cr * CROWN_PAD * F[g + 21] * F[g + 21];
        const ax = (lx < 0 ? -lx : lx) + cr * (ly * ly + lz * lz) - bx;
        const ay = (ly < 0 ? -ly : ly) + cr * (lx * lx + lz * lz) - bx;
        const az = (lz < 0 ? -lz : lz) + cr * (lx * lx + ly * ly) - bx;
        const far = F[g + 13];
        if (ax > far + 0.04 || ay > far + 0.04 || az > far + 0.04) {
          if (gap > CLING_RANGE) gap = CLING_RANGE;
          continue;
        }
        let qx = ax > 0 ? ax : 0;
        let qy = ay > 0 ? ay : 0;
        let qz = az > 0 ? az : 0;
        let d = qx * qx + qy * qy + qz * qz;
        if (d > 0) {
          d = Math.sqrt(d);
          const m = 1 / d;
          qx *= m;
          qy *= m;
          qz *= m;
        } else if (ax >= ay && ax >= az) {
          d = ax;
          qx = 1;
        } else if (ay >= az) {
          d = ay;
          qy = 1;
        } else {
          d = az;
          qz = 1;
        }
        const mx = qx;
        const my = qy;
        const mz = qz;
        qx = (lx < 0 ? -mx : mx) + 2 * cr * lx * (my + mz);
        qy = (ly < 0 ? -my : my) + 2 * cr * ly * (mx + mz);
        qz = (lz < 0 ? -mz : mz) + 2 * cr * lz * (mx + my);
        const nl = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz);
        qx *= nl;
        qy *= nl;
        qz *= nl;
        d = (d - F[g + 14] + SKIN_GAP) * nl - SKIN_GAP;
        if (d < gap) gap = d;
        if (d > CLING_RANGE) continue;
        const nx = F[g + 3] * qx + F[g + 4] * qy + F[g + 5] * qz;
        const ny = F[g + 6] * qx + F[g + 7] * qy + F[g + 8] * qz;
        const nz = F[g + 9] * qx + F[g + 10] * qy + F[g + 11] * qz;
        let press: number;
        if (d < 0) press = -d + stick;
        else {
          const fall = 1 - d / CLING_RANGE;
          press = stick * fall;
          const pull = -Math.min(d, CLING * fall);
          px += nx * pull;
          py += ny * pull;
          pz += nz * pull;
        }
        if (d < 0) {
          px -= nx * d;
          py -= ny * d;
          pz -= nz * d;
        }

        // FRICTION
        const tx = px - x0 - F[g + 15] - F[g + 19] * oz + F[g + 20] * oy;
        const ty = py - y0 - F[g + 16] - F[g + 20] * ox + F[g + 18] * oz;
        const tz = pz - z0 - F[g + 17] - F[g + 18] * oy + F[g + 19] * ox;
        const tn = tx * nx + ty * ny + tz * nz;
        const sx = tx - nx * tn;
        const sy = ty - ny * tn;
        const sz = tz - nz * tn;
        const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (sl > 1e-9) {
          const m = Math.min(1, (GRIP * press) / sl);
          px -= sx * m;
          py -= sy * m;
          pz -= sz * m;
        }
      }
      touch[i] = gap;
      if (pr > 0) {
        const dx = px - probe[0];
        const dy = py - probe[1];
        const dz = pz - probe[2];
        const along = dx * probe[4] + dy * probe[5] + dz * probe[6];
        const side = dx * dx + dy * dy + dz * dz - along * along;
        if (side < pr * pr && along > -PROBE_DEEP) {
          const m = Math.min(Math.sqrt(pr * pr - side) - along, 0.03);
          if (m > 0) {
            px += probe[4] * m;
            py += probe[5] * m;
            pz += probe[6] * m;
          }
        }
      }
      vx = px - x0;
      vy = py - y0;
      vz = pz - z0;
      v[o] = vx;
      v[o + 1] = vy;
      v[o + 2] = vz;
      x[o] = px;
      x[o + 1] = py;
      x[o + 2] = pz;
      energy += vx * vx + vy * vy + vz * vz;
    }
    this.energy = energy / n;
  }

  hold(c: Cube, on: boolean) {
    c.held = on;
    c.spring = on ? HOLD : SNAP;
    if (on) return;
    c.to.fill(0);
    c.tiltTo.fill(0);
  }

  pulled() {
    let far = 0;
    for (let i = 0; i < this.cubes.length; i++) {
      const { off } = this.cubes[i];
      far = Math.max(far, Math.hypot(off[0], off[1], off[2]));
    }
    return far;
  }

  // NORMALS
  private normals() {
    const { x, n, n2, area } = this;
    const T = this.skin.tris;
    const { ringAt, ring, count } = this.skin;
    n2.fill(0);
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t] * 3;
      const b = T[t + 1] * 3;
      const c = T[t + 2] * 3;
      const ux = x[b] - x[a];
      const uy = x[b + 1] - x[a + 1];
      const uz = x[b + 2] - x[a + 2];
      const wx = x[c] - x[a];
      const wy = x[c + 1] - x[a + 1];
      const wz = x[c + 2] - x[a + 2];
      const nx = uy * wz - uz * wy;
      const ny = uz * wx - ux * wz;
      const nz = ux * wy - uy * wx;
      n2[a] += nx;
      n2[a + 1] += ny;
      n2[a + 2] += nz;
      n2[b] += nx;
      n2[b + 1] += ny;
      n2[b + 2] += nz;
      n2[c] += nx;
      n2[c + 1] += ny;
      n2[c + 2] += nz;
    }
    for (let i = 0, v = 0; i < n2.length; i += 3, v++) {
      const m = Math.sqrt(n2[i] * n2[i] + n2[i + 1] * n2[i + 1] + n2[i + 2] * n2[i + 2]) || 1;
      area[v] = m / 6;
      const l = 1 / m;
      n2[i] *= l;
      n2[i + 1] *= l;
      n2[i + 2] *= l;
    }
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      let sx = n2[o] * 3;
      let sy = n2[o + 1] * 3;
      let sz = n2[o + 2] * 3;
      for (let r = ringAt[i]; r < ringAt[i + 1]; r++) {
        const j = ring[r] * 3;
        sx += n2[j];
        sy += n2[j + 1];
        sz += n2[j + 2];
      }
      const l = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1);
      n[o] = sx * l;
      n[o + 1] = sy * l;
      n[o + 2] = sz * l;
    }
  }

  // POLISH
  // second smoothing, so broad reflections bend without facets
  private polish() {
    const { n, n2 } = this;
    const { ringAt, ring, count } = this.skin;
    const N = this.texNrm;
    n2.set(n);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      let sx = n2[o] * 2;
      let sy = n2[o + 1] * 2;
      let sz = n2[o + 2] * 2;
      const b = ringAt[i + 1];
      for (let r = ringAt[i]; r < b; r++) {
        const j = ring[r] * 3;
        sx += n2[j];
        sy += n2[j + 1];
        sz += n2[j + 2];
      }
      const q = i * 4;
      N[q] = sx;
      N[q + 1] = sy;
      N[q + 2] = sz;
    }
  }

  // LAMINATE
  // contact weight smoothed over rings, so the contact line runs finer than the mesh
  private laminate(t: number) {
    const { touch, lam, lam2 } = this;
    const { ringAt, ring, count } = this.skin;
    const D = this.texDir;
    for (let i = 0; i < count; i++) {
      const g = 1 - touch[i] / LAM_RANGE;
      lam[i] = g < 0 ? 0 : g > 1 ? 1 : g;
    }
    for (let k = 0; k < LAM_PASSES; k++) {
      const a = k & 1 ? lam2 : lam;
      const b = k & 1 ? lam : lam2;
      for (let i = 0; i < count; i++) {
        let m = a[i] * 2;
        const r0 = ringAt[i];
        const r1 = ringAt[i + 1];
        for (let r = r0; r < r1; r++) m += a[ring[r]];
        b[i] = m / (2 + r1 - r0);
      }
    }
    const kf = 1 - Math.exp(-t / 0.05);
    const { near, lam3 } = this;
    for (let i = 0; i < count; i++) {
      lam3[i] += (lam[i] * 0.99 - lam3[i]) * kf;
      D[i * 4 + 3] = lam3[i] + near[i * 3] + 1 + (near[i * 3 + 1] + 1) * 16;
    }
  }

  // MEASURE
  // strain, its main direction and the film thickness it leaves
  private measure(t: number) {
    const { x, s, s2, dir, touch, inv } = this;
    const { ringAt, ring, count } = this.skin;
    const P = this.texPos;
    const N = this.texNrm;
    const D = this.texDir;
    const odd = (this.odd = (this.odd + 1) % DIR_SKIP);
    const E = this.skin.edges;
    const { invE } = this;
    s.fill(0);
    for (let e = 0; e < invE.length; e++) {
      const i = E[e * 2];
      const j = E[e * 2 + 1];
      const p = i * 3;
      const q = j * 3;
      const dx = x[q] - x[p];
      const dy = x[q + 1] - x[p + 1];
      const dz = x[q + 2] - x[p + 2];
      const l = (dx * dx + dy * dy + dz * dz) * invE[e];
      s[i] += l;
      s[j] += l;
    }
    for (let i = 0; i < count; i++) s[i] /= ringAt[i + 1] - ringAt[i];
    for (let i = odd; i < count; i += DIR_SKIP) {
      const p = i * 3;
      let xx = 0;
      let xy = 0;
      let xz = 0;
      let yy = 0;
      let yz = 0;
      let zz = 0;
      const a = ringAt[i];
      const b = ringAt[i + 1];
      for (let r = a; r < b; r++) {
        const q = ring[r] * 3;
        const dx = x[q] - x[p];
        const dy = x[q + 1] - x[p + 1];
        const dz = x[q + 2] - x[p + 2];
        const l = inv[r];
        xx += dx * dx * l;
        xy += dx * dy * l;
        xz += dx * dz * l;
        yy += dy * dy * l;
        yz += dy * dz * l;
        zz += dz * dz * l;
      }
      const m = 1 / (b - a);
      let ex = dir[p] + 1e-3;
      let ey = dir[p + 1] + 2e-3;
      let ez = dir[p + 2] - 1e-3;
      let big = 0;
      for (let k = 0; k < 3; k++) {
        const ax = (xx * ex + xy * ey + xz * ez) * m;
        const ay = (xy * ex + yy * ey + yz * ez) * m;
        const az = (xz * ex + yz * ey + zz * ez) * m;
        big = Math.sqrt(ax * ax + ay * ay + az * az) || 1e-6;
        ex = ax / big;
        ey = ay / big;
        ez = az / big;
      }
      dir[p] = ex;
      dir[p + 1] = ey;
      dir[p + 2] = ez;
      const o = i * 4;
      const small = Math.max(0.02, s[i] - big);
      const an = Math.min(1, Math.max(0, Math.sqrt(big / small) - 1) * 0.6);
      D[o] = ex * an;
      D[o + 1] = ey * an;
      D[o + 2] = ez * an;
    }
    this.laminate(t);
    this.polish();
    const calm = this.energy < 2e-8;
    let low = 9999;
    for (let i = 0; i < count; i++) {
      const a = ringAt[i];
      const b = ringAt[i + 1];
      let m = s[i] * 2;
      for (let r = a; r < b; r++) {
        const j = ring[r];
        m += s[j];
      }
      const q = 1 / (b - a + 2);
      s2[i] = m * q;
      const p = i * 3;
      const o = i * 4;
      P[o] = x[p];
      P[o + 1] = x[p + 1];
      P[o + 2] = x[p + 2];
      if (calm && (i + odd) & 1) continue;
      const strain = Math.sqrt(s2[i]);
      const u = Math.max(0, 1 - (Math.max(1, strain) - 1) * THIN);
      const slack = strain < 1 ? 1 / Math.max(0.5, strain) : 1;
      const nm = BLACK_NM + RELAXED_NM * this.thick[i] * slack * u * Math.sqrt(u);
      if (touch[i] > 0.01 && nm < low) low = nm;
      N[o + 3] = nm;
    }
    this.thinnest = Math.min(low, this.lastLow);
    this.lastLow = low;
    this.phase = this.thinnest < 45 ? "Black film" : this.thinnest < 520 ? "Taut" : "Slack";
  }

  // PICK
  // nearest skin triangle along a ray, hit written to out4
  pick(o: Float64Array, d: Float64Array, hit: Float64Array) {
    const { x } = this;
    const T = this.skin.tris;
    let best = 1e9;
    let id = -1;
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t] * 3;
      const b = T[t + 1] * 3;
      const c = T[t + 2] * 3;
      const ux = x[b] - x[a];
      const uy = x[b + 1] - x[a + 1];
      const uz = x[b + 2] - x[a + 2];
      const wx = x[c] - x[a];
      const wy = x[c + 1] - x[a + 1];
      const wz = x[c + 2] - x[a + 2];
      const px = d[1] * wz - d[2] * wy;
      const py = d[2] * wx - d[0] * wz;
      const pz = d[0] * wy - d[1] * wx;
      const det = ux * px + uy * py + uz * pz;
      if (det < 1e-10) continue;
      const tx = o[0] - x[a];
      const ty = o[1] - x[a + 1];
      const tz = o[2] - x[a + 2];
      const u = tx * px + ty * py + tz * pz;
      if (u < 0 || u > det) continue;
      const qx = ty * uz - tz * uy;
      const qy = tz * ux - tx * uz;
      const qz = tx * uy - ty * ux;
      const w = d[0] * qx + d[1] * qy + d[2] * qz;
      if (w < 0 || u + w > det) continue;
      const s = (wx * qx + wy * qy + wz * qz) / det;
      if (s > 0 && s < best) {
        best = s;
        id = T[t];
      }
    }
    if (id < 0) return -1;
    for (let k = 0; k < 3; k++) hit[k] = o[k] + d[k] * best;
    hit[3] = best;
    return id;
  }

  // PLUCK
  pluck(p: Float64Array, n: Float64Array, r: number, v: number) {
    const { x } = this;
    for (let i = 0; i < x.length; i += 3) {
      const d2 = (x[i] - p[0]) ** 2 + (x[i + 1] - p[1]) ** 2 + (x[i + 2] - p[2]) ** 2;
      if (d2 > r * r * 6) continue;
      const g = v * Math.exp(-d2 / (r * r));
      this.v[i] += n[0] * g;
      this.v[i + 1] += n[1] * g;
      this.v[i + 2] += n[2] * g;
    }
  }

  // CUBE PICK
  hitCube(o: Float64Array, d: Float64Array, hit: Float64Array) {
    let t = 0;
    for (let k = 0; k < 64; k++) {
      const id = this.distance(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t);
      const g = this.out[0];
      if (g < 2e-3) {
        for (let c = 0; c < 3; c++) hit[c] = o[c] + d[c] * t;
        hit[3] = t;
        return id;
      }
      t += g;
      if (t > 40) break;
    }
    return -1;
  }
}

function makeCube(l: number[]): Cube {
  const m = Math.hypot(l[0], l[1], l[2]);
  const dir = Float64Array.of(l[0] / m, l[1] / m, l[2] / m);
  const c: Cube = {
    dir,
    home: dir.map((v) => v * l[3]),
    half: l[4],
    round: l[4] * ROUND,
    bound: l[4] * 1.62 + 0.17,
    reach: l[4] * 1.45,
    base: euler(l[5], l[6], l[7]),
    off: new Float64Array(3),
    vel: new Float64Array(3),
    to: new Float64Array(3),
    tilt: new Float64Array(3),
    tiltV: new Float64Array(3),
    tiltTo: new Float64Array(3),
    rot: new Float64Array(9),
    at: new Float64Array(3),
    spring: SNAP,
    held: false,
  };
  place(c);
  return c;
}

function euler(x: number, y: number, z: number) {
  const [a, b, c, d, e, f] = [x, y, z].flatMap((v) => [Math.cos(v), Math.sin(v)]);
  return Float64Array.of(
    c * e,
    -c * f,
    d,
    a * f + b * d * e,
    a * e - b * d * f,
    -b * c,
    b * f - a * d * e,
    b * e + a * d * f,
    a * c,
  );
}

// PLACE
// rodrigues of the small tilt times the base pose, row major
function place(c: Cube) {
  for (let k = 0; k < 3; k++) c.at[k] = c.home[k] + c.off[k];
  const x = c.tilt[0];
  const y = c.tilt[1];
  const z = c.tilt[2];
  const t = Math.sqrt(x * x + y * y + z * z);
  const s = t > 1e-6 ? Math.sin(t) / t : 1;
  const q = t > 1e-6 ? (1 - Math.cos(t)) / (t * t) : 0.5;
  const B = c.base;
  const R = c.rot;
  const a0 = 1 - q * (y * y + z * z);
  const a1 = q * x * y - s * z;
  const a2 = q * x * z + s * y;
  const b0 = q * x * y + s * z;
  const b1 = 1 - q * (x * x + z * z);
  const b2 = q * y * z - s * x;
  const c0 = q * x * z - s * y;
  const c1 = q * y * z + s * x;
  const c2 = 1 - q * (x * x + y * y);
  for (let k = 0; k < 3; k++) {
    R[k] = a0 * B[k] + a1 * B[3 + k] + a2 * B[6 + k];
    R[3 + k] = b0 * B[k] + b1 * B[3 + k] + b2 * B[6 + k];
    R[6 + k] = c0 * B[k] + c1 * B[3 + k] + c2 * B[6 + k];
  }
}
