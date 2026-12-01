import { SCENE } from "./scene";

// BODY
// convex solid the links lie on
type Body = { planes: Float32Array; count: number; bound: number; cap: number };

export const NODES = 60;
const RING = NODES - 2;
const BALL = NODES - 1;
const SEGS = RING;

const STEP_S = 1 / 480;
const MAX_STEPS = 32;
const ITERS = 10;
const TURN_ITERS = 10;
const RELAX_ITERS = 80;
const G = 8.2; // change gravity here
const BALL_HALF_S = 8; // change swing decay here
const FAST_M_S = 4.5;
const FAST_DRAG = 0.5;
const FRICTION = 0.014;
const LINK_DRAG = 1.8;
const BEND_DRAG = 45;
const RIGHT_RATE = 5; // change how fast the slack cap turns up
const BOUNCE = 0.34; // change catch bounce here
const BOUNCE_MIN_M_S = 0.3;
const WALL_BOUNCE = 0.35;
const FOLLOW_W = 32;
const CALM_W = 3.2;
const MAX_V = 8.8; // change for harder throws
const MAX_HAND_V = 12;
const MAX_LINK_V = 22;
const PACK = 0.92;
const GRIP = 0.06;
const FOLD_R_M = 0.032; // change how tightly the chain folds
const BEND_K = 0.3;
const WRAP_M = 0.3;
const STIR = 1e-6;
const FLAT_M = 0.12;
const FLAT_RATE = 26;
const CAP_FROM_M = 0.2;
const CAP_TO_M = 0.246;
const MAX_PLANES = 64;
const OUT_K = 130; // change how firmly a throw that cannot loop stays in view
const OUT_G = -5; // change how fast a loop passes out of view
const TAUT_M = 0.03;
const LOOP_V = 4.6;
const OUT_DRAG = 5;
const WALL_GAP_M = 0.012;
const FRONT_Z = 1.3;
const DEPTH_K = 1.6;
const SLEEP_V = 0.004;
const SLEEP_LINK_V = 0.012;
const SLEEP_OFF_M = 0.0035;
const SLEEP_S = 0.6;

const R = SCENE.radius;
const ARM = SCENE.arm;
const PX = SCENE.pivotX;
const DAMP = Math.exp((-Math.LN2 / BALL_HALF_S) * STEP_S);
const LINK_DAMP = Math.exp(-LINK_DRAG * STEP_S);
const RIGHT = 1 - Math.exp(-RIGHT_RATE * STEP_S);
const FLAT = 1 - Math.exp(-FLAT_RATE * STEP_S);
const BEND = 1 - Math.exp(-BEND_DRAG * STEP_S);
const GH2 = G * STEP_S * STEP_S;

// CHAIN
// verlet links between two anchors; only the ball's reach to the pivot pulls on it
export class Chain {
  // NODES
  // 0 pivot, then links, ring, ball centre
  readonly p = new Float32Array(NODES * 3);
  readonly out = new Float32Array(NODES * 3);
  private q = new Float32Array(NODES * 3);
  private d = new Float32Array(NODES * 3);
  private v = new Float32Array(3);
  private axis = new Float32Array([0, 1, 0]);
  private pivotY = 1;
  private seg = 0.03;
  private sag = 0;
  private acc = 0;
  private still = 0;

  // CONTACT
  private normal = new Float32Array(NODES * 3);
  private hit = new Uint8Array(NODES);
  private da = new Float32Array(MAX_PLANES);
  private db = new Float32Array(MAX_PLANES);
  private frame = new Float32Array(9);
  private was = new Float32Array(9);
  private yaw = 0;

  length = 0;
  held = false;
  calm = false;
  thick = 0.009;
  readonly target = new Float32Array(3);
  readonly view = new Float32Array([1e3, 1e3]);

  constructor(private body: Body) {}

  // RIG
  // keeps the pose on resize, scaled to the new length
  rig(pivotY: number, length: number) {
    const k = this.length ? length / this.length : 0;
    const z = SCENE.ballZ;
    const seg = (length - ARM) / SEGS;
    for (let i = 0; i < NODES; i++) {
      const o = i * 3;
      if (k) {
        this.p[o] = PX + (this.p[o] - PX) * k;
        this.p[o + 1] = pivotY + (this.p[o + 1] - this.pivotY) * k;
      } else {
        this.p[o] = PX;
        this.p[o + 1] = pivotY - (i < BALL ? i * seg : length);
        this.p[o + 2] = z;
      }
    }
    this.pivotY = pivotY;
    this.length = length;
    this.seg = seg;
    const half = Math.asin(Math.min(0.95, seg / (2 * FOLD_R_M)));
    this.sag = seg * Math.sin(half);
    this.hang(0);
    this.face();
    this.was.set(this.frame);
    this.solve(k ? RELAX_ITERS : 0);
    this.q.set(this.p);
    this.out.set(this.p);
    if (k) for (let a = 0; a < 3; a++) this.target[a] = this.p[BALL * 3 + a];
    this.still = 0;
  }

  // TILT
  tilt(angle: number) {
    for (let i = 0; i < NODES; i++) {
      const o = i * 3;
      const r = i < BALL ? i * this.seg : this.length;
      this.p[o] = PX + Math.sin(angle) * r;
      this.p[o + 1] = this.pivotY - Math.cos(angle) * r;
      this.p[o + 2] = SCENE.ballZ;
    }
    this.axis[0] = -Math.sin(angle);
    this.axis[1] = Math.cos(angle);
    this.axis[2] = 0;
    this.face();
    this.was.set(this.frame);
    this.q.set(this.p);
    this.out.set(this.p);
    this.v.fill(0);
    this.still = 0;
  }

  // INPUT
  aim(x: number, y: number, z: number) {
    this.target[0] = x;
    this.target[1] = y;
    this.target[2] = z;
    this.still = 0;
  }

  push(x: number, y: number, z: number) {
    this.v[0] += x;
    this.v[1] += y;
    this.v[2] += z;
    this.cap();
    this.still = 0;
  }

  // THROW
  // keeps the hand speed when it beats the follower
  throw(x: number, y: number) {
    const v = this.v;
    if (Math.hypot(x, y) > Math.hypot(v[0], v[1])) {
      v[0] = x;
      v[1] = y;
    }
    this.cap();
    this.still = 0;
  }

  private cap() {
    const v = this.v;
    const s = Math.hypot(v[0], v[1], v[2]);
    if (s <= MAX_V) return;
    const k = MAX_V / s;
    v[0] *= k;
    v[1] *= k;
    v[2] *= k;
  }

  // ADVANCE
  // fixed steps, output blended by the leftover; false once asleep
  advance(dt: number, yaw: number) {
    this.acc += dt;
    let n = 0;
    const turn = ((yaw - this.yaw) * STEP_S) / Math.max(dt, STEP_S);
    while (this.acc >= STEP_S && n < MAX_STEPS) {
      this.yaw += turn;
      this.ball();
      this.links();
      this.acc -= STEP_S;
      n++;
    }
    if (n === MAX_STEPS) this.acc = 0;
    const a = this.acc / STEP_S;
    const { p, q, out } = this;
    for (let i = 0; i < out.length; i++) out[i] = q[i] + (p[i] - q[i]) * a;
    return this.awake(dt);
  }

  private awake(dt: number) {
    const { p, q, v } = this;
    let fast = Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]) > SLEEP_V;
    const e = SLEEP_LINK_V * STEP_S;
    for (let i = 0; i < p.length && !fast; i++) fast = Math.abs(p[i] - q[i]) > e;
    if (!fast && !this.held) {
      const o = BALL * 3;
      fast = Math.hypot(p[o] - PX, p[o + 1] - (this.pivotY - this.length)) > SLEEP_OFF_M;
    }
    this.still = fast ? 0 : this.still + dt;
    return this.still < SLEEP_S;
  }

  // BALL
  private ball() {
    const { p, q, v, target: t } = this;
    const o = BALL * 3;
    const h = STEP_S;
    q[o] = p[o];
    q[o + 1] = p[o + 1];
    q[o + 2] = p[o + 2];
    const L = this.length;
    const py = this.pivotY;
    const pz = SCENE.ballZ;
    if (this.held) {
      // REACH
      let tx = t[0] - PX;
      let ty = t[1] - py;
      let tz = t[2] - pz;
      const r = Math.hypot(tx, ty, tz);
      const k = r > L ? L / r : 1;
      tx = PX + tx * k;
      ty = py + ty * k;
      tz = Math.max(pz + tz * k, R + WALL_GAP_M);
      const w = this.calm ? CALM_W : FOLLOW_W;
      const e = Math.exp(-w * h);
      this.follow(0, tx, w, e);
      this.follow(1, ty, w, e);
      this.follow(2, tz, w, e);
      const s = Math.hypot(v[0], v[1], v[2]);
      if (s > MAX_HAND_V) {
        for (let a = 0; a < 3; a++) {
          v[a] *= MAX_HAND_V / s;
          p[o + a] = q[o + a] + v[a] * h;
        }
      }
    } else {
      v[2] -= (p[o + 2] - pz) * DEPTH_K * h;
      // LEASH
      // a loop out of view turns faster; anything else is pulled back softly
      const ox = Math.abs(p[o]) - this.view[0];
      const oy = p[o + 1] - this.view[1];
      const loop = this.loops();
      v[1] -= (loop && oy > 0 ? OUT_G : G) * h;
      if (!loop && (ox > 0 || oy > 0)) {
        if (ox > 0) v[0] -= Math.sign(p[o]) * ox * OUT_K * h;
        if (oy > 0) v[1] -= oy * OUT_K * h;
        v[0] *= 1 - OUT_DRAG * h;
        v[1] *= 1 - OUT_DRAG * h;
      }
      const s = Math.hypot(v[0], v[1], v[2]);
      const fast = s > FAST_M_S ? 1 - FAST_DRAG * (s / FAST_M_S - 1) * h : 1;
      const k = DAMP * fast * (s > FRICTION * h ? 1 - (FRICTION * h) / s : 0);
      for (let a = 0; a < 3; a++) {
        v[a] *= k;
        p[o + a] += v[a] * h;
      }
    }

    // TAUT
    // the only coupling from chain to ball
    const dx = p[o] - PX;
    const dy = p[o + 1] - py;
    const dz = p[o + 2] - pz;
    const r = Math.hypot(dx, dy, dz);
    if (r > L) {
      const nx = dx / r;
      const ny = dy / r;
      const nz = dz / r;
      p[o] = PX + nx * L;
      p[o + 1] = py + ny * L;
      p[o + 2] = pz + nz * L;
      const vr = v[0] * nx + v[1] * ny + v[2] * nz;
      if (vr > 0) {
        const k = vr > BOUNCE_MIN_M_S && !this.held ? 1 + BOUNCE : 1;
        v[0] -= nx * vr * k;
        v[1] -= ny * vr * k;
        v[2] -= nz * vr * k;
      }
    }

    // WALL
    const z0 = R + WALL_GAP_M;
    if (p[o + 2] < z0) {
      p[o + 2] = z0;
      if (v[2] < 0) v[2] *= -WALL_BOUNCE;
    } else if (p[o + 2] > FRONT_Z) {
      p[o + 2] = FRONT_Z;
      if (v[2] > 0) v[2] *= -WALL_BOUNCE;
    }
  }

  // LOOPS
  // taut, with speed to spare at the edge of the view
  private loops() {
    const { p, v } = this;
    const o = BALL * 3;
    const r = Math.hypot(p[o] - PX, p[o + 1] - this.pivotY, p[o + 2] - SCENE.ballZ);
    if (r < this.length - TAUT_M) return false;
    const edge = Math.max(p[o + 1], this.view[1]);
    const rise = 2 * G * (edge - p[o + 1]);
    return v[0] * v[0] + v[1] * v[1] > rise + LOOP_V * LOOP_V;
  }

  private follow(a: number, t: number, w: number, e: number) {
    const i = BALL * 3 + a;
    const d = this.p[i] - t;
    const k = this.v[a] + w * d;
    this.p[i] = t + (d + k * STEP_S) * e;
    this.v[a] = (this.v[a] - w * k * STEP_S) * e;
  }

  // LINKS
  private links() {
    const { p, q, d } = this;
    const max = MAX_LINK_V * STEP_S;
    const o = BALL * 3;
    for (let i = 3; i < o; i++) {
      const x = (p[i] - q[i]) * LINK_DAMP;
      d[i] = x > max ? max : x < -max ? -max : x;
    }
    for (let a = 0; a < 3; a++) {
      d[a] = 0;
      d[o + a] = p[o + a] - q[o + a];
    }
    for (let i = 3; i < o; i++) {
      const mean = (d[i - 3] + d[i + 3]) * 0.5;
      q[i] = p[i];
      p[i] += d[i] + (mean - d[i]) * BEND - (i % 3 === 1 ? GH2 : 0);
    }
    // FLATTEN
    // a taut chain settles back into the swing plane
    const slack =
      this.length - Math.hypot(p[o] - PX, p[o + 1] - this.pivotY, p[o + 2] - SCENE.ballZ);
    const flat = FLAT * Math.max(0, 1 - slack / FLAT_M);
    const stir = slack > STIR ? STIR : 0;
    for (let i = 1; i < RING; i++) {
      const k = i * 3 + 2;
      const t = i / RING;
      p[k - 2] += stir * Math.sin(i * 0.37 + 1);
      p[k] += stir * Math.sin(i * 0.23);
      p[k] += (SCENE.ballZ + (p[RING * 3 + 2] - SCENE.ballZ) * t - p[k]) * flat;
    }
    this.hang(RIGHT);
    this.face();
    this.hit.fill(0);
    this.solve(ITERS);
    this.rub();
  }

  // HANG
  // cap points up while slack; a taut chain turns it just enough to reach
  private hang(k: number) {
    const { p, axis: a } = this;
    const o = BALL * 3;
    const c = RING * 3;
    a[0] -= a[0] * k;
    a[1] += (1 - a[1]) * k;
    a[2] -= a[2] * k;
    const m = Math.hypot(a[0], a[1], a[2]) || 1;
    for (let i = 0; i < 3; i++) a[i] /= m;
    const x = PX - p[o];
    const y = this.pivotY - p[o + 1];
    const z = SCENE.ballZ - p[o + 2];
    const r = Math.hypot(x, y, z) || 1;
    const max = SEGS * this.seg;
    if (need(x, y, z, a[0], a[1], a[2]) > max) {
      let lo = 0;
      let hi = 1;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let i = 0; i <= TURN_ITERS; i++) {
        const t = i === TURN_ITERS ? hi : (lo + hi) / 2;
        nx = a[0] + (x / r - a[0]) * t;
        ny = a[1] + (y / r - a[1]) * t;
        nz = a[2] + (z / r - a[2]) * t;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l;
        ny /= l;
        nz /= l;
        if (need(x, y, z, nx, ny, nz) > max) lo = t;
        else hi = t;
      }
      a[0] = nx;
      a[1] = ny;
      a[2] = nz;
    }
    p[c] = p[o] + a[0] * ARM;
    p[c + 1] = p[o + 1] + a[1] * ARM;
    p[c + 2] = p[o + 2] + a[2] * ARM;
  }

  // FACE
  // crystal frame: side, up, front columns, turned by yaw
  private face() {
    const { axis: u, frame: f, was } = this;
    was.set(f);
    let sx = u[1];
    let sy = -u[0];
    const l = Math.hypot(sx, sy);
    if (l < 1e-4) {
      sx = 1;
      sy = 0;
    } else {
      sx /= l;
      sy /= l;
    }
    const fx = sy * u[2];
    const fy = -sx * u[2];
    const fz = sx * u[1] - sy * u[0];
    const c = Math.cos(this.yaw);
    const n = Math.sin(this.yaw);
    f[0] = sx * c - fx * n;
    f[1] = sy * c - fy * n;
    f[2] = -fz * n;
    f[3] = u[0];
    f[4] = u[1];
    f[5] = u[2];
    f[6] = sx * n + fx * c;
    f[7] = sy * n + fy * c;
    f[8] = fz * c;
  }

  private solve(iters: number) {
    for (let n = 0; n < iters; n++) {
      for (let i = 0; i < SEGS - 1; i++) this.bend(i);
      if (n & 1) for (let i = SEGS - 1; i >= 0; i--) this.rod(i);
      else for (let i = 0; i < SEGS; i++) this.rod(i);
      this.fence();
      if (n & 1) for (let i = SEGS - 1; i >= 0; i--) this.touch(i);
    }
  }

  // ROD
  // pivot and ring are immovable here
  private rod(i: number) {
    const p = this.p;
    const a = i * 3;
    const b = a + 3;
    const x = p[b] - p[a];
    const y = p[b + 1] - p[a + 1];
    const z = p[b + 2] - p[a + 2];
    const r = Math.hypot(x, y, z);
    const len = r < this.seg ? Math.max(r, this.seg * PACK) : this.seg;
    if (r < 1e-6 || len === r) return;
    const wa = i === 0 ? 0 : 1;
    const wb = i === SEGS - 1 ? 0 : 1;
    const k = (r - len) / r / (wa + wb);
    p[a] += x * k * wa;
    p[a + 1] += y * k * wa;
    p[a + 2] += z * k * wa;
    p[b] -= x * k * wb;
    p[b + 1] -= y * k * wb;
    p[b + 2] -= z * k * wb;
  }

  // BEND
  // keeps a fold rounder than a few links
  private bend(i: number) {
    const p = this.p;
    const a = i * 3;
    const m = a + 3;
    const b = a + 6;
    const mx = (p[a] + p[b]) * 0.5 - p[m];
    const my = (p[a + 1] + p[b + 1]) * 0.5 - p[m + 1];
    const mz = (p[a + 2] + p[b + 2]) * 0.5 - p[m + 2];
    const far = Math.hypot(mx, my, mz);
    if (far <= this.sag) return;
    const wa = i === 0 ? 0 : 1;
    const wb = i + 2 === RING ? 0 : 1;
    const k = ((1 - this.sag / far) * BEND_K * 2) / (0.25 * wa + 0.25 * wb + 1);
    const h = k * 0.5;
    p[m] += mx * k;
    p[m + 1] += my * k;
    p[m + 2] += mz * k;
    p[a] -= mx * h * wa;
    p[a + 1] -= my * h * wa;
    p[a + 2] -= mz * h * wa;
    p[b] -= mx * h * wb;
    p[b + 1] -= my * h * wb;
    p[b + 2] -= mz * h * wb;
  }

  // FENCE
  // long range attachment to both ends, then the wall
  private fence() {
    const { p, q } = this;
    const cx = p[RING * 3];
    const cy = p[RING * 3 + 1];
    const cz = p[RING * 3 + 2];
    for (let i = 1; i < RING; i++) {
      const k = i * 3;
      this.reach(k, PX, this.pivotY, SCENE.ballZ, i * this.seg);
      this.reach(k, cx, cy, cz, (RING - i) * this.seg);
      if (p[k + 2] < WALL_GAP_M) {
        p[k + 2] = WALL_GAP_M;
        if (q[k + 2] < WALL_GAP_M) q[k + 2] = WALL_GAP_M;
      }
    }
  }

  private reach(k: number, x: number, y: number, z: number, max: number) {
    const p = this.p;
    const dx = p[k] - x;
    const dy = p[k + 1] - y;
    const dz = p[k + 2] - z;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 <= max * max) return;
    const s = max / Math.sqrt(r2);
    p[k] = x + dx * s;
    p[k + 1] = y + dy * s;
    p[k + 2] = z + dz * s;
  }

  // TOUCH
  // segment i to i + 1 against the solid, then the cap
  private touch(i: number) {
    const { p, body } = this;
    const a = i * 3;
    const o = BALL * 3;
    const ax = p[a] - p[o];
    const ay = p[a + 1] - p[o + 1];
    const az = p[a + 2] - p[o + 2];
    const far = body.bound + this.seg + this.thick * 3;
    if (ax * ax + ay * ay + az * az > far * far) return;
    const bx = p[a + 3] - p[o];
    const by = p[a + 4] - p[o + 1];
    const bz = p[a + 5] - p[o + 2];
    this.solid(i, ax, ay, az, bx, by, bz);
    if (i < SEGS - 2) this.collar(i);
  }

  private solid(i: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    const { da, db, frame: f, body } = this;
    const pl = body.planes;
    const lx = f[0] * ax + f[1] * ay + f[2] * az;
    const ly = f[3] * ax + f[4] * ay + f[5] * az;
    const lz = f[6] * ax + f[7] * ay + f[8] * az;
    const mx = f[0] * bx + f[1] * by + f[2] * bz;
    const my = f[3] * bx + f[4] * by + f[5] * bz;
    const mz = f[6] * bx + f[7] * by + f[8] * bz;
    let t0 = 0;
    let t1 = 1;
    // CLIP
    // part of the segment inside every plane
    for (let j = 0; j < body.count; j++) {
      const k = j * 4;
      const w = pl[k + 3] + this.thick;
      const u = pl[k] * lx + pl[k + 1] * ly + pl[k + 2] * lz - w;
      const v = pl[k] * mx + pl[k + 1] * my + pl[k + 2] * mz - w;
      if (u > 0 && v > 0) return;
      da[j] = u;
      db[j] = v;
      if (u > 0) t0 = Math.max(t0, u / (u - v));
      else if (v > 0) t1 = Math.min(t1, u / (u - v));
      if (t0 >= t1) return;
    }
    const t = (t0 + t1) * 0.5;
    let best = -1e9;
    let k = 0;
    for (let j = 0; j < body.count; j++) {
      const s = da[j] + (db[j] - da[j]) * t;
      if (s > best) {
        best = s;
        k = j * 4;
      }
    }
    const nx = f[0] * pl[k] + f[3] * pl[k + 1] + f[6] * pl[k + 2];
    const ny = f[1] * pl[k] + f[4] * pl[k + 1] + f[7] * pl[k + 2];
    const nz = f[2] * pl[k] + f[5] * pl[k + 1] + f[8] * pl[k + 2];
    this.shove(i, t, nx, ny, nz, -best);
  }

  // COLLAR
  // capsule round the cap, sampled at the node and the middle of its segment
  private collar(i: number) {
    const { p, axis: u, body } = this;
    const a = i * 3;
    const o = BALL * 3;
    for (let s = 0; s < 2; s++) {
      const t = s * 0.5;
      const x = p[a] + (p[a + 3] - p[a]) * t - p[o];
      const y = p[a + 1] + (p[a + 4] - p[a + 1]) * t - p[o + 1];
      const z = p[a + 2] + (p[a + 5] - p[a + 2]) * t - p[o + 2];
      const h = x * u[0] + y * u[1] + z * u[2];
      const c = h < CAP_FROM_M ? CAP_FROM_M : h > CAP_TO_M ? CAP_TO_M : h;
      const dx = x - u[0] * c;
      const dy = y - u[1] * c;
      const dz = z - u[2] * c;
      const r = Math.hypot(dx, dy, dz) || 1;
      const depth = body.cap + this.thick * 0.6 - r;
      if (depth > 0) this.shove(i, t, dx / r, dy / r, dz / r, depth);
    }
  }

  // SHOVE
  // moves the contact point out, shared by the two nodes
  private shove(i: number, t: number, nx: number, ny: number, nz: number, depth: number) {
    const w0 = i === 0 ? 0 : 1 - t;
    const w1 = i + 1 === RING ? 0 : t;
    const s = w0 * (1 - t) + w1 * t;
    if (s < 0.05) return;
    if (w0 > 0) this.shift(i, nx, ny, nz, (depth * w0) / s);
    if (w1 > 0) this.shift(i + 1, nx, ny, nz, (depth * w1) / s);
  }

  private shift(i: number, nx: number, ny: number, nz: number, d: number) {
    const { p, normal: n } = this;
    const k = i * 3;
    p[k] += nx * d;
    p[k + 1] += ny * d;
    p[k + 2] += nz * d;
    n[k] = nx;
    n[k + 1] = ny;
    n[k + 2] = nz;
    this.hit[i] = 1;
  }

  // RUB
  // contacts leave without bounce and drag along the moving surface
  private rub() {
    const { p, q, normal: n, hit, frame: f, was: w } = this;
    const o = BALL * 3;
    for (let i = 1; i < RING; i++) {
      if (!hit[i]) continue;
      const k = i * 3;
      const x = p[k] - p[o];
      const y = p[k + 1] - p[o + 1];
      const z = p[k + 2] - p[o + 2];
      const lx = f[0] * x + f[1] * y + f[2] * z;
      const ly = f[3] * x + f[4] * y + f[5] * z;
      const lz = f[6] * x + f[7] * y + f[8] * z;
      const vx = q[o] + w[0] * lx + w[3] * ly + w[6] * lz - q[k];
      const vy = q[o + 1] + w[1] * lx + w[4] * ly + w[7] * lz - q[k + 1];
      const vz = q[o + 2] + w[2] * lx + w[5] * ly + w[8] * lz - q[k + 2];
      const vn = (vx * n[k] + vy * n[k + 1] + vz * n[k + 2]) * (1 - GRIP);
      q[k] += vx * GRIP + n[k] * vn;
      q[k + 1] += vy * GRIP + n[k + 1] * vn;
      q[k + 2] += vz * GRIP + n[k + 2] * vn;
    }
  }
}

// NEED
// chain length from ring to pivot, longer when it has to go round the body
function need(x: number, y: number, z: number, ax: number, ay: number, az: number) {
  const dx = x - ax * ARM;
  const dy = y - ay * ARM;
  const dz = z - az * ARM;
  const r = Math.hypot(dx, dy, dz) || 1;
  const back = -(dx * ax + dy * ay + dz * az) / r;
  return back > 0 ? r + WRAP_M * back * back : r;
}
