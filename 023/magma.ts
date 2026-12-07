import {
  LinearSRGBColorSpace,
  Mesh,
  OrthographicCamera,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type RawShaderMaterial,
} from "three";
import { flat, raf, software, tri, unraf, type Opts } from "./gl";
import { BUBBLES, MAGMA_FS, MAT_SCALE, SPLASH } from "./shaders";
import { Smoke } from "./smoke";

export type Hud = {
  temp: number;
  seams: number;
  bursts: number;
  over: boolean;
};

const MAX_DPR = 2;
const MAX_DT_S = 0.05;
const LOOP_S = 48;
const SPIN_S = 96;
const PITCH_RAD = 0.3;
const PITCH_MAX_RAD = 0.95;
const SPIN_TAU_S = 1.4;
const HEAT_TAU_S = 0.5;
const PHONE_PX = 640;
const TURN_PX = 6;
const HUD_MS = 250;
const SCALE_MIN = 0.45;
const SCALE_MAX = 1;
const SCALE_START = 0.75;
const SLOW_MS = 21;
const FAST_MS = 17.5;
const PROBE_N = 40;
const CAM_Z = 5;
// MARCH
// 23 steps, 5 halvings, 4 normal taps, the hit; keep in sync with shaders.ts
const MARCH_ITER = 34;

// BUBBLES
// each slot swells, bursts and closes a whole number of times per loop
const CYCLES = [4, 3, 5, 4, 3, 5];
const LIFE = 0.72;
const OFFSET = [0.05, 0.4, 0.22, 0.71, 0.88, 0.55];
const BURST = 0.5;
const SHUT_S = 1.3; // change crater close time here
const PUFF_S = 4.5;
const RISE = 1.05;
// CRATER SPACING
// no two live spots closer than this, so craters never merge into one smear
const GAP = 0.26; // change crater spacing here
// SEAM SEARCH
// sites go where the melt is exposed through the swell, the burst and the closing
const WIDE = 40; // change free site candidates here
const NEAR = 32;
const HONE = 12;
const HONE_RAD = 0.05;
const REACH = 0.5; // change pointer pull radius here
const PULL = 0.1;
const SWELL = 0.2;
// ROOM
// a burst is sized to the melt it sits in, so it never reaches a plate
const MIN_SIZE = 0.45; // change smallest burst here
const ROOM_RAYS = 8;
const ROOM_STEP = 0.01;
const NONE = -1e9;

export class Magma {
  onHud: (h: Hud) => void = () => {};
  onShown: () => void = () => {};

  private renderer: WebGLRenderer;
  private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mesh: Mesh<BufferGeometry, RawShaderMaterial>;
  private mat: RawShaderMaterial;
  private res = new Vector2(1, 1);
  private view = new Vector3();
  private tau = { value: 0 };
  private band = { value: 0 };
  private warm = new Float32Array(4);
  private linked = false;
  private checked = false;
  private raf = 0;
  private dead = false;
  private visible = false;
  private reduced: boolean;
  private drawn = false;
  private dirty = true;
  private sized = false;
  private last = 0;
  private t = 0;

  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  private scale = SCALE_START;
  private k = 1;
  private probeMs = 0;
  private probeN = 0;
  private tunes = 0;

  // VIEW
  private cx = 0;
  private cy = 0;
  private rad = 1;
  private yaw = 0.6;
  private pitch = PITCH_RAD;
  private vYaw = 0;
  private vPitch = 0;
  private dragging = false;
  private turned = false;
  private downX = 0;
  private downY = 0;
  private px = 0;
  private py = 0;

  // HEAT
  private hover = false;
  private onSphere = false;
  private heat = 0;
  private hx = 0;
  private hy = 0;
  private hz = 1;

  private rot = new Float32Array(9);
  // UNIFORMS
  // per bubble: sphere point and life, seed, how far the crater has closed after the pop
  private bub = new Float32Array(BUBBLES * 4);
  private seed = new Float32Array(BUBBLES);
  private shut = new Float32Array(BUBBLES);
  private span = new Float32Array(BUBBLES).fill(1);
  // SITES
  // one per slot, fixed on the sphere for the whole burst; the cycle it belongs to
  private cyc = new Int32Array(BUBBLES).fill(-1);
  private objs = new Float64Array(BUBBLES * 3);
  private siteC = new Int32Array(BUBBLES).fill(-0x7fffffff);
  private smoke: Smoke | null = null;
  private hazy = false;
  private bursts = 0;
  private hudAt = -1e9;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.t = opts.at > 0 ? opts.at : 0;
    const r = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    // SOFTWARE GL
    // cpu renderers keep the still; ?gl forces the live path
    if (!opts.forceGl && software(r.getContext())) {
      r.dispose();
      r.forceContextLoss();
      throw new Error("software gl");
    }
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.outputColorSpace = LinearSRGBColorSpace;
    r.autoClear = false;
    r.setPixelRatio(1);
    r.setClearColor(0x000000, 1);
    this.renderer = r;
    this.mat = flat(
      MAGMA_FS,
      {
        uRes: { value: this.res },
        uView: { value: this.view },
        uRot: { value: this.rot },
        uTau: this.tau,
        uState: this.band,
        uHeat: { value: this.warm },
        uSpot: { value: this.bub },
        uSeed: { value: this.seed },
        uShut: { value: this.shut },
        uSize: { value: this.span },
        uCells: { value: 27 },
        uBubN: { value: BUBBLES },
        uIter: { value: MARCH_ITER },
        uSplash: { value: SPLASH },
        uOct: { value: 4 },
        uOne: { value: 1 },
      },
      true,
    );
    this.mesh = new Mesh(tri(), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // COMPILE
    // three polls the driver, so linking never blocks a frame
    r.compileAsync(this.mesh, this.cam).then(
      () => {
        this.linked = true;
        this.wake();
      },
      () => {},
    );
    this.smoke = Smoke.make(r, this.mesh, this.cam);
  }

  // HOST
  size(w: number, h: number, dpr: number) {
    this.cssW = Math.max(1, w);
    this.cssH = Math.max(1, h);
    this.dpr = dpr;
    this.sized = false;
    this.wake();
  }

  visibility(v: boolean) {
    this.visible = v;
    this.last = 0;
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.dirty = true;
    this.wake();
  }

  // INPUT
  // drag spins with inertia; hover heats the crust under the pointer
  press(x: number, y: number) {
    this.dragging = true;
    this.turned = false;
    this.downX = x;
    this.downY = y;
    this.px = x;
    this.py = y;
    this.vYaw = 0;
    this.vPitch = 0;
    this.aim(x, y);
  }

  move(x: number, y: number, dtMs: number) {
    if (this.dragging && !this.turned && Math.hypot(x - this.downX, y - this.downY) > TURN_PX) {
      this.turned = true;
    }
    if (this.dragging && this.turned) {
      const k = this.k / this.rad;
      const dy = (y - this.py) * k;
      const dx = (x - this.px) * k;
      this.yaw += dx;
      this.pitch = Math.max(-PITCH_MAX_RAD, Math.min(PITCH_MAX_RAD, this.pitch + dy));
      const s = Math.max(8, dtMs) / 1000;
      this.vYaw = dx / s;
      this.vPitch = dy / s;
      this.px = x;
      this.py = y;
      this.dirty = true;
    }
    this.aim(x, y);
  }

  lift() {
    this.dragging = false;
    this.turned = false;
    this.wake();
  }

  leave() {
    this.hover = false;
    this.wake();
  }

  key(k: string) {
    const s = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0;
    const p = k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0;
    this.vYaw += s * 1.6;
    this.vPitch += p * 1.2;
    this.dirty = true;
    this.wake();
  }

  private aim(x: number, y: number) {
    const k = this.k;
    const sx = (x * k - this.cx) / this.rad;
    const sy = (this.cssH * k - y * k - this.cy) / this.rad;
    let dx = sx;
    let dy = sy;
    let dz = -CAM_Z;
    const l = Math.hypot(dx, dy, dz);
    dx /= l;
    dy /= l;
    dz /= l;
    const b = CAM_Z * dz;
    const c = CAM_Z * CAM_Z - 1;
    const h = b * b - c;
    this.hover = true;
    this.onSphere = h > 0;
    if (h > 0) {
      const t = -b - Math.sqrt(h);
      this.hx = dx * t;
      this.hy = dy * t;
      this.hz = CAM_Z + dz * t;
    }
    this.wake();
  }

  // LOOP
  private wake() {
    if (this.dead || this.raf || !this.visible) return;
    this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    if (!this.linked) return;
    if (!this.sized) this.resize();
    const rawMs = this.last ? now - this.last : 0;
    const dt = this.last ? Math.min(MAX_DT_S, Math.max(0, rawMs) / 1000) : 0;
    this.last = now;
    const live = !this.reduced;
    if (live) this.t += dt;

    // SPIN
    const decay = Math.exp(-dt / SPIN_TAU_S);
    if (!this.dragging) {
      this.yaw += this.vYaw * dt;
      this.pitch = Math.max(-PITCH_MAX_RAD, Math.min(PITCH_MAX_RAD, this.pitch + this.vPitch * dt));
      this.vYaw *= decay;
      this.vPitch *= decay;
      if (Math.abs(this.vYaw) < 1e-3) this.vYaw = 0;
      if (Math.abs(this.vPitch) < 1e-3) this.vPitch = 0;
      if (live) this.pitch += (PITCH_RAD - this.pitch) * (1 - Math.exp(-dt / 6));
    }
    if (live) this.yaw += ((Math.PI * 2) / SPIN_S) * dt;

    // HEAT
    const goal = this.hover && this.onSphere && !this.turned ? 1 : 0;
    const prevHeat = this.heat;
    this.heat += (goal - this.heat) * (1 - Math.exp(-dt / HEAT_TAU_S));
    if (Math.abs(goal - this.heat) < 1e-3) this.heat = goal;

    this.pose();
    this.schedule();
    this.haze(dt, live);
    this.adapt(rawMs);
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    this.report(now);

    const moving =
      live ||
      this.hazy ||
      this.vYaw !== 0 ||
      this.vPitch !== 0 ||
      this.dirty ||
      this.heat !== prevHeat;
    this.dirty = false;
    if (moving) this.wake();
    else this.last = 0;
  };

  // ROTATION
  // object to world: tilt about x after the spin about y; column major
  private pose() {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const r = this.rot;
    r[0] = cy;
    r[1] = sp * sy;
    r[2] = -cp * sy;
    r[3] = 0;
    r[4] = cp;
    r[5] = sp;
    r[6] = sy;
    r[7] = -sp * cy;
    r[8] = cp * cy;
  }

  // BUBBLE SCHEDULE
  // deterministic sites per slot and cycle; a warm pointer pulls the next one under it
  private schedule() {
    const b = this.bub;
    const r = this.rot;
    const ox = r[0] * this.hx + r[1] * this.hy + r[2] * this.hz;
    const oy = r[3] * this.hx + r[4] * this.hy + r[5] * this.hz;
    const oz = r[6] * this.hx + r[7] * this.hy + r[8] * this.hz;
    for (let i = 0; i < BUBBLES; i++) {
      const n = CYCLES[i];
      const per = LOOP_S / n;
      const f = this.t / per + OFFSET[i];
      const c = Math.floor(f);
      const u = (f - c) / LIFE;
      const o = i * 4;
      if (c !== this.cyc[i]) {
        if (this.cyc[i] >= 0 && this.drawn) this.bursts++;
        this.cyc[i] = c;
        if (this.heat > 0.4) this.under(i, c, ox, oy, oz);
      }
      this.site(i, c);
      const age = (f - c - BURST * LIFE) * per;
      b[o] = this.objs[i * 3];
      b[o + 1] = this.objs[i * 3 + 1];
      b[o + 2] = this.objs[i * 3 + 2];
      b[o + 3] = u > 0 && u < 1 ? u : 0;
      this.shut[i] = Math.min(1, Math.max(0, age / SHUT_S));
      // PUFF
      // the burst as the smoke sees it: screen place, strength by facing, age
      if (this.smoke) {
        const q = this.smoke.burst;
        q[o + 3] = age > 0 && age < PUFF_S ? age : 0;
        if (q[o + 3] > 0) {
          const z = r[2] * b[o] + r[5] * b[o + 1] + r[8] * b[o + 2];
          const k = (CAM_Z * RISE) / (CAM_Z - z * RISE);
          q[o] = (r[0] * b[o] + r[3] * b[o + 1] + r[6] * b[o + 2]) * k;
          q[o + 1] = (r[1] * b[o] + r[4] * b[o + 1] + r[7] * b[o + 2]) * k;
          q[o + 2] = z;
        }
      }
    }
  }

  // SITE
  // pointer-placed, else the deepest clear seam among hashed candidates
  private site(i: number, c: number) {
    if (this.siteC[i] === c) return;
    const n = CYCLES[i];
    const k = ((c % n) + n) % n;
    const per = LOOP_S / n;
    this.pick(i, c, i * 31 + k * 7, 0, 1, 0, 0, (c - OFFSET[i]) * per, per);
  }

  // UNDER THE POINTER
  // the deepest clear seam near the warm spot; else the hashed site stands
  private under(i: number, c: number, ox: number, oy: number, oz: number) {
    const l = Math.hypot(ox, oy, oz) || 1;
    this.pick(i, c, i * 13 + c * 3, ox / l, oy / l, oz / l, REACH, this.t, LOOP_S / CYCLES[i]);
  }

  // PICK
  // scored by seam depth at its shallowest while visible, then honed round the best
  private pick(
    slot: number,
    c: number,
    salt: number,
    px: number,
    py: number,
    pz: number,
    reach: number,
    born: number,
    per: number,
  ) {
    const ts = born + SWELL * LIFE * per;
    const tb = born + BURST * LIFE * per;
    const te = tb + SHUT_S;
    const n = reach > 0 ? NEAR : WIDE;
    let best = NONE;
    let bx = 0;
    let by = 1;
    let bz = 0;
    for (let a = 0; a < n + HONE; a++) {
      const h1 = hash(salt + a * 101);
      const h2 = hash(salt * 3 + 5 + a * 53);
      if (a >= n) {
        if (best === NONE) break;
        near(bx, by, bz, HONE_RAD * Math.sqrt(h1), h2 * Math.PI * 2);
      } else if (reach > 0) {
        near(px, py, pz, reach * h1 * h1, h2 * Math.PI * 2);
      } else {
        const lat = (h1 * 2 - 1) * 0.7;
        const cl = Math.sqrt(1 - lat * lat);
        PT[0] = cl * Math.cos(h2 * Math.PI * 2);
        PT[1] = lat;
        PT[2] = cl * Math.sin(h2 * Math.PI * 2);
      }
      const x = PT[0];
      const y = PT[1];
      const z = PT[2];
      if (!this.clear(slot, x, y, z, born)) continue;
      const far = reach > 0 ? PULL * Math.hypot(x - px, y - py, z - pz) : 0;
      const d = fit(x, y, z, ts, tb, te, best + far) - far;
      if (d <= best) continue;
      best = d;
      bx = x;
      by = y;
      bz = z;
    }
    if (best === NONE) {
      if (reach > 0) return;
      bx = PT[0];
      by = PT[1];
      bz = PT[2];
    }
    const l = Math.hypot(bx, by, bz) || 1;
    this.siteC[slot] = c;
    this.seed[slot] = hash(slot * 977 + c * 131);
    this.objs[slot * 3] = bx / l;
    this.objs[slot * 3 + 1] = by / l;
    this.objs[slot * 3 + 2] = bz / l;
    const rad = 0.06 + 0.02 * fract(this.seed[slot] * 7.31);
    let free = room(bx / l, by / l, bz / l, tb, rad);
    free = room(bx / l, by / l, bz / l, ts, free);
    free = room(bx / l, by / l, bz / l, te, free);
    this.span[slot] = Math.max(MIN_SIZE, free / rad);
  }

  // CLEAR
  // far enough from every other site alive at that time
  private clear(slot: number, x: number, y: number, z: number, t: number) {
    const l = Math.hypot(x, y, z) || 1;
    for (let s = 0; s < BUBBLES; s++) {
      if (s === slot || this.siteC[s] === -0x7fffffff) continue;
      const per = LOOP_S / CYCLES[s];
      const born = (this.siteC[s] - OFFSET[s]) * per;
      if (t < born - per * 0.2 || t > born + LIFE * per) continue;
      const o = s * 3;
      const dx = x / l - this.objs[o];
      const dy = y / l - this.objs[o + 1];
      const dz = z / l - this.objs[o + 2];
      if (dx * dx + dy * dy + dz * dz < GAP * GAP) return false;
    }
    return true;
  }

  private draw() {
    const r = this.rot;
    const tau = ((this.t % LOOP_S) / LOOP_S) * Math.PI * 2;
    this.view.set(this.cx, this.cy, this.rad);
    this.tau.value = tau;
    this.band.value = this.state(tau);
    const w = this.warm;
    w[0] = r[0] * this.hx + r[1] * this.hy + r[2] * this.hz;
    w[1] = r[3] * this.hx + r[4] * this.hy + r[5] * this.hz;
    w[2] = r[6] * this.hx + r[7] * this.hy + r[8] * this.hz;
    w[3] = this.heat;
    this.mesh.material = this.mat;
    this.renderer.render(this.mesh, this.cam);
  }

  // LINK CHECK
  // a driver that fails a shader draws nothing, so hand over to the still instead
  private verify() {
    const gl = this.renderer.getContext();
    const progs = this.renderer.info.programs ?? [];
    for (let i = 0; i < progs.length; i++)
      if (!gl.getProgramParameter(progs[i].program as WebGLProgram, gl.LINK_STATUS))
        throw new Error("shader link");
    this.checked = true;
  }

  // SMOKE
  // far side, then the ball, then the near side
  private haze(dt: number, live: boolean) {
    const s = this.smoke;
    const on = s !== null && s.ready();
    this.hazy = s !== null && !on;
    if (!this.checked && !this.hazy) this.verify();
    if (on) s.run(dt, live, this.vYaw, -this.vPitch);
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    if (on) s.show(this.cx, this.cy, this.rad, true);
    this.draw();
    if (on) s.show(this.cx, this.cy, this.rad, false);
  }

  // BAND WIDTH
  // narrow cracks to wide rivers and back, once per loop
  private state(tau: number) {
    return 0.5 + 0.5 * Math.sin(tau + 0.9);
  }

  // RESOLUTION
  // dynamic resolution: shrink on slow frames, grow back when cheap
  private resize() {
    const k = Math.min(this.dpr, MAX_DPR) * this.scale;
    this.k = k;
    const w = Math.max(1, Math.round(this.cssW * k));
    const h = Math.max(1, Math.round(this.cssH * k));
    if (this.res.x !== w || this.res.y !== h) {
      this.renderer.setSize(w, h, false);
      this.res.set(w, h);
    }
    // LAYOUT
    // centred; raised on tall screens to clear the title
    const tall = this.cssH > this.cssW * 1.1;
    const r = tall
      ? Math.min(this.cssW * 0.4, this.cssH * 0.26)
      : Math.min(this.cssW, this.cssH) * 0.3;
    this.rad = r * k;
    this.cx = (this.cssW / 2) * k;
    this.cy = (tall ? this.cssH * (this.cssW <= PHONE_PX ? 0.5 : 0.58) : this.cssH * 0.52) * k;
    this.sized = true;
    this.dirty = true;
  }

  private adapt(ms: number) {
    if (!ms || this.reduced || this.tunes > 6) return;
    this.probeMs += ms;
    this.probeN++;
    if (this.probeN < PROBE_N) return;
    const avg = this.probeMs / this.probeN;
    this.probeMs = 0;
    this.probeN = 0;
    let s = this.scale;
    if (avg > SLOW_MS && s > SCALE_MIN) s = Math.max(SCALE_MIN, s * 0.82);
    else if (avg < FAST_MS && s < SCALE_MAX) s = Math.min(SCALE_MAX, s * 1.12);
    if (s === this.scale) return;
    this.scale = s;
    this.tunes++;
    this.sized = false;
  }

  private report(now: number) {
    if (now - this.hudAt < HUD_MS) return;
    this.hudAt = now;
    const tau = ((this.t % LOOP_S) / LOOP_S) * Math.PI * 2;
    const st = this.state(tau);
    this.onHud({
      temp: Math.round((1060 + 130 * st + 25 * this.heat) / 5) * 5,
      seams: Math.round(st * 100),
      bursts: this.bursts,
      over: this.onSphere && this.hover,
    });
  }

  dispose() {
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    this.smoke?.dispose();
    this.mat.dispose();
    this.mesh.geometry.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// CRUST FRAME
// cpu mirror of the shader's domain() and seams, so bursts start in exposed melt
const Q = new Float64Array(3);
const H3 = new Float64Array(3);
const PT = new Float64Array(3);

function h13(x: number, y: number, z: number) {
  x = fract(x * 0.1031);
  y = fract(y * 0.1031);
  z = fract(z * 0.1031);
  const d = x * (z + 31.32) + y * (y + 31.32) + z * (x + 31.32);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

function vn(x: number, y: number, z: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a = lerp(h13(ix, iy, iz), h13(ix + 1, iy, iz), fx);
  const b = lerp(h13(ix, iy + 1, iz), h13(ix + 1, iy + 1, iz), fx);
  const c = lerp(h13(ix, iy, iz + 1), h13(ix + 1, iy, iz + 1), fx);
  const e = lerp(h13(ix, iy + 1, iz + 1), h13(ix + 1, iy + 1, iz + 1), fx);
  return lerp(lerp(a, b, fy), lerp(c, e, fy), fz);
}

function h33(x: number, y: number, z: number) {
  x = fract(x * 0.1031);
  y = fract(y * 0.103);
  z = fract(z * 0.0973);
  const d = x * (y + 33.33) + y * (x + 33.33) + z * (z + 33.33);
  x += d;
  y += d;
  z += d;
  H3[0] = fract((x + y) * z);
  H3[1] = fract((x + x) * y);
  H3[2] = fract((y + x) * x);
}

function toQ(x: number, y: number, z: number, tau: number) {
  const l = Math.hypot(x, y, z) || 1;
  x /= l;
  y /= l;
  z /= l;
  const a = 0.16 * Math.sin(tau + y * 2.4);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const mx = c * x + s * z;
  const mz = -s * x + c * z;
  const lx = Math.cos(tau) * 0.18;
  const ly = Math.sin(tau) * 0.18;
  const wx = vn(mx * 2.1 + lx, y * 2.1 + ly, mz * 2.1);
  const wy = vn(mx * 2.1 + 31 - lx, y * 2.1 + 31 - ly, mz * 2.1 + 31);
  const wz = vn(mx * 2.1 + 57 + ly, y * 2.1 + 57 + lx, mz * 2.1 + 57);
  Q[0] = mx * MAT_SCALE[0] + (wx - 0.5) * 1.25;
  Q[1] = y * MAT_SCALE[1] + (wy - 0.5) * 1.25;
  Q[2] = mz * MAT_SCALE[2] + (wz - 0.5) * 1.25;
}

// SEAM
// how far inside the melt a sphere point is, as the shader cuts it
function seam(x: number, y: number, z: number, t: number) {
  const tau = tauAt(t);
  const l = Math.hypot(x, y, z) || 1;
  x /= l;
  y /= l;
  z /= l;
  toQ(x, y, z, tau);
  const qx = Q[0];
  const qy = Q[1];
  const qz = Q[2];
  const ix = Math.floor(qx);
  const iy = Math.floor(qy);
  const iz = Math.floor(qz);
  let f1 = 9;
  let f2 = 9;
  for (let k = 0; k < 27; k++) {
    const gx = ix + (k % 3) - 1;
    const gy = iy + (Math.floor(k / 3) % 3) - 1;
    const gz = iz + Math.floor(k / 9) - 1;
    h33(gx, gy, gz);
    const rx = gx + H3[0] * 0.8 + 0.1 - qx;
    const ry = gy + H3[1] * 0.8 + 0.1 - qy;
    const rz = gz + H3[2] * 0.8 + 0.1 - qz;
    const d = rx * rx + ry * ry + rz * rz;
    if (d < f1) {
      f2 = f1;
      f1 = d;
    } else if (d < f2) f2 = d;
  }
  const nE = vn(qx * 6.5, qy * 6.5, qz * 6.5);
  const nBand = vn(x * 1.6 + 4, y * 1.6 + 4, z * 1.6 + 4);
  const nFuse = vn(qx * 0.9 + 13, qy * 0.9 + 13, qz * 0.9 + 13);
  const e = Math.sqrt(f2) - Math.sqrt(f1) + 0.09 * (nE - 0.5);
  const band = Math.sin(y * 5.2 + 2.2 * nBand - tau);
  const open = smooth(0.45, 0.97, band) * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(tau + 0.9)));
  return lerp(-0.06, 0.045, smooth(0.42, 0.6, nFuse)) + 0.38 * open - e;
}

// FIT
// shallowest seam depth at a fixed point from the visible swell to the crater closing
function fit(x: number, y: number, z: number, ts: number, tb: number, te: number, floor: number) {
  let d = seam(x, y, z, tb);
  if (d <= floor) return d;
  d = Math.min(d, seam(x, y, z, ts));
  if (d <= floor) return d;
  return Math.min(d, seam(x, y, z, te));
}

// ROOM
// distance from a melt point to the nearest plate edge, looked for out to max
function room(x: number, y: number, z: number, t: number, max: number) {
  let free = max;
  for (let k = 0; k < ROOM_RAYS; k++) {
    const ang = (k / ROOM_RAYS) * Math.PI * 2;
    for (let d = ROOM_STEP; d < free; d += ROOM_STEP) {
      near(x, y, z, d, ang);
      if (seam(PT[0], PT[1], PT[2], t) > 0) continue;
      free = d;
      break;
    }
  }
  return free;
}

// NEAR
// a unit point at chord distance d from another, round it by ang
function near(x: number, y: number, z: number, d: number, ang: number) {
  const up = Math.abs(y) < 0.9;
  let ux = up ? -z : 0;
  let uy = up ? 0 : z;
  let uz = up ? x : -y;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const c = d * Math.cos(ang);
  const s = d * Math.sin(ang);
  const nx = x + c * ux + s * (y * uz - z * uy);
  const ny = y + c * uy + s * (z * ux - x * uz);
  const nz = z + c * uz + s * (x * uy - y * ux);
  const l = Math.hypot(nx, ny, nz) || 1;
  PT[0] = nx / l;
  PT[1] = ny / l;
  PT[2] = nz / l;
}

function tauAt(t: number) {
  return (t / LOOP_S) * Math.PI * 2;
}

function fract(x: number) {
  return x - Math.floor(x);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function hash(x: number) {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
