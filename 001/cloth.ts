import {
  BufferAttribute,
  Camera,
  Color,
  DataTexture,
  DepthTexture,
  DoubleSide,
  FloatType,
  FrontSide,
  GLSL3,
  HalfFloatType,
  InstancedBufferGeometry,
  BufferGeometry,
  LessEqualCompare,
  LinearFilter,
  LinearSRGBColorSpace,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  NormalBlending,
  RGBAFormat,
  RawShaderMaterial,
  RepeatWrapping,
  UnsignedByteType,
  UnsignedIntType,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
} from "three";
import { DYN_W, FIX_W, Fold, SMOOTH } from "./fold";
import {
  BAKE_FS,
  CAST_FS,
  CAST_VS,
  CLOTH_FS,
  CLOTH_VS,
  COLS,
  FUZZ_FS,
  FUZZ_VS,
  NORMAL_FS,
  PREC,
  QUAD_VS,
  ROWS,
  TILES,
} from "./shaders";
import { WEAVE_FS, WEAVE_H_FS, YARNS } from "./weave";

const MAX_DPR = 2;
const MAX_PX = 5.6e6; // change pixel cap here
const MAX_DT_S = 0.05;
const BG = 0x08090a; // change together with the page colour in index.html
const CAM_Z = 7;
const SHADOW_PX = 1024;
const WEAVE_PX = 1024; // change weave detail here
const RAND_PX = 256;
const FIBRES = 26000; // change fuzz density here
const FIBRE_SEG = 4;
const REST = 0.6; // change the resting fold here
const FRAME = {
  tallBelow: 1.1,
  wide: { unit: 0.355, x: 0.6, y: 0.505 },
  tall: { unit: 0.43, x: 0.5, y: 0.57 },
};
const COAST_S = 0.8;
const FOLD_TAU_S = 0.35;
const KEY = new Vector3(-0.62, 0.74, 0.36).normalize();
const TAP_PX = { mouse: 5, touch: 12 };
const TAPS = 8;
const CARRY_S = 0.45;
const START = { yaw: 0.45, pitch: 0.32 };

// INTRO
// a crease wave sweeps from one point; each panel rings like a damped spring
const INTRO = { speed: 1.45, omega: 7.5, damp: 0.42, end: 4.2, from: [-0.35, 0.55, 0.76] };

// RIPPLE
// a travelling packet of folds from a tap, fading as it crosses the ball
const RIPPLE = { amp: 0.55, speed: 2.4, width: 0.34, wave: 5.5, life: 1.0, end: 1.8 };

// BREATH
// a slow plane wave rolling around the ball
const BREATH = { amp: 0.06, period: 7.5, wave: 2.6, drift: 0.05 };

export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  coarse: boolean;
  perf: boolean;
  at: number;
  yaw: number;
  pitch: number;
  intro: boolean;
  zoom: number;
  mode: number;
};

const raf = (fn: (t: number) => void) =>
  "requestAnimationFrame" in globalThis
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  "cancelAnimationFrame" in globalThis ? cancelAnimationFrame(id) : clearTimeout(id);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export class Cloth {
  private renderer: WebGLRenderer;
  private gl: WebGL2RenderingContext;
  private fold = new Fold();
  private camera = new Camera();
  private u: Record<string, IUniform>;
  private mats: RawShaderMaterial[] = [];
  private geos: BufferGeometry[] = [];
  private texs: { dispose(): void }[] = [];
  private dynT: DataTexture;
  private bake: WebGLRenderTarget;
  private probes: WebGLRenderTarget[] = [];
  private nrm: WebGLRenderTarget;
  private shadow: WebGLRenderTarget;
  private quad: Mesh;
  private sheet: Mesh;
  private fuzz: Mesh;
  private pass: Record<"bake" | "normal" | "cast" | "front" | "fuzz", RawShaderMaterial>;

  // STATE
  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private compiled = false;
  private drawn = false;
  private dead = false;
  private reduced: boolean;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private at: number;
  private to: number;
  private time = 0;
  private intro = -1;
  private spin = false;
  private moved = false;
  private touchy = false;
  private downX = 0;
  private downY = 0;
  private moveAt = 0;
  private px = 0;
  private py = 0;
  private wx = 0;
  private wy = 0;
  private fixed: boolean;
  private hudT = 1;
  private cursorIs = "";
  private tapAt = new Float64Array(TAPS * 4).fill(-1);
  private tapNext = 0;
  private carry: Float64Array;
  private rot = new Float64Array(9);

  // SCRATCH
  private unit = 1;
  private cx = 0;
  private cy = 0;
  private body = new Matrix3();
  private viewProj = new Matrix4();
  private lightProj = new Matrix4();
  private shift = new Vector3();
  private eye = new Vector3(0, 0, CAM_Z);
  private key = KEY.clone();

  // PERF
  private ext: { TIME_ELAPSED_EXT: number } | null = null;
  private query: WebGLQuery | null = null;
  private open = false;
  private perfSum = 0;
  private perfN = 0;
  private simMs = 0;

  onHud: (fold: number, state: string) => void = () => {};
  onCursor: (c: string) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  constructor(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    private opts: Opts,
  ) {
    this.reduced = opts.reducedMotion;
    const r = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    const gl = r.getContext() as WebGL2RenderingContext;
    if (!opts.forceGl && software(gl)) {
      r.dispose();
      r.forceContextLoss();
      throw new Error("software gl");
    }
    gl.getExtension("EXT_color_buffer_float");
    this.renderer = r;
    this.gl = gl;
    r.debug.checkShaderErrors = import.meta.env.DEV || opts.perf;
    r.autoClear = false;
    r.setPixelRatio(1);
    r.setClearColor(new Color().setHex(BG, LinearSRGBColorSpace), 1);
    if (opts.perf) this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.fixed = opts.at >= 0;
    this.at = this.to = this.fixed ? clamp(opts.at, 0, 1) : REST;
    if (!this.fixed && !this.reduced && opts.intro) this.intro = 0;
    this.carry = new Float64Array(this.fold.panels);
    this.turnTo(
      Number.isNaN(opts.yaw) ? START.yaw : opts.yaw,
      Number.isNaN(opts.pitch) ? START.pitch : opts.pitch,
    );

    // TEXTURES
    const f = this.fold;
    const data = (a: Float32Array<ArrayBuffer>, w: number) => {
      const t = new DataTexture(a, w, f.sectors, RGBAFormat, FloatType);
      t.minFilter = t.magFilter = NearestFilter;
      t.needsUpdate = true;
      this.texs.push(t);
      return t;
    };
    this.dynT = data(f.dyn, DYN_W);
    const fixT = data(f.fix, FIX_W);

    // TARGETS
    const bakeW = COLS * TILES;
    const bakeH = ROWS * Math.ceil(f.sectors / TILES);
    const table = (count: number) => {
      const t = new WebGLRenderTarget(bakeW, bakeH, {
        count,
        type: FloatType,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: false,
      });
      this.texs.push(t);
      return t;
    };
    this.bake = table(3);
    for (let i = 0; i < 3; i++) this.probes.push(table(2));
    this.nrm = table(2);
    const depth = new DepthTexture(SHADOW_PX, SHADOW_PX, UnsignedIntType);
    depth.compareFunction = LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    this.shadow = new WebGLRenderTarget(SHADOW_PX, SHADOW_PX, { depthTexture: depth });
    const weaveH = new WebGLRenderTarget(WEAVE_PX, WEAVE_PX, {
      type: FloatType,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      depthBuffer: false,
    });
    const weave = new WebGLRenderTarget(WEAVE_PX, WEAVE_PX, {
      count: 2,
      type: HalfFloatType,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      generateMipmaps: true,
      anisotropy: opts.coarse ? 4 : 12,
      depthBuffer: false,
    });
    const bytes = new Uint8Array(RAND_PX * RAND_PX * 4);
    let seed = 1;
    for (let i = 0; i < bytes.length; i++) {
      seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9;
      bytes[i] = (seed >>> 13) & 255;
    }
    const rand = new DataTexture(bytes, RAND_PX, RAND_PX, RGBAFormat, UnsignedByteType);
    rand.wrapS = rand.wrapT = RepeatWrapping;
    rand.minFilter = LinearMipmapLinearFilter;
    rand.magFilter = LinearFilter;
    rand.generateMipmaps = true;
    rand.anisotropy = 4;
    rand.needsUpdate = true;
    this.texs.push(this.shadow, depth, weaveH, weave, rand);

    this.u = {
      uDyn: { value: this.dynT },
      uFix: { value: fixT },
      uCount: { value: f.sectors },
      uHemR: { value: f.hemR },
      uBowl: { value: 1 },
      uPosT: { value: this.bake.textures[0] },
      uNrmT: { value: this.nrm.textures[0] },
      uTanT: { value: this.nrm.textures[1] },
      uMatT: { value: this.bake.textures[1] },
      uAoT: { value: this.bake.textures[2] },
      uP1: { value: this.probes[0].textures[0] },
      uP2: { value: this.probes[1].textures[0] },
      uP3: { value: this.probes[2].textures[0] },
      uQ1: { value: this.probes[0].textures[1] },
      uQ2: { value: this.probes[1].textures[1] },
      uQ3: { value: this.probes[2].textures[1] },
      uStep: { value: 0 },
      uBody: { value: this.body },
      uShift: { value: this.shift },
      uViewProj: { value: this.viewProj },
      uLightProj: { value: this.lightProj },
      uShadow: { value: depth },
      uWeave0: { value: weave.textures[0] },
      uWeave1: { value: weave.textures[1] },
      uRand: { value: rand },
      uHeight: { value: weaveH.texture },
      uN: { value: YARNS },
      uRes: { value: WEAVE_PX },
      uEye: { value: this.eye },
      uKey: { value: this.key },
      uTexel: { value: 1 / SHADOW_PX },
      uPxUnit: { value: 1 },
      uMode: { value: opts.mode },
    };

    // GEOMETRY
    const tri = new BufferGeometry();
    tri.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    const grid = new InstancedBufferGeometry();
    const at: number[] = [];
    const idx: number[] = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) at.push(x, y);
    for (let y = 0; y < ROWS - 1; y++)
      for (let x = 0; x < COLS - 1; x++) {
        const i = y * COLS + x;
        idx.push(i, i + COLS, i + 1, i + 1, i + COLS, i + COLS + 1);
      }
    grid.setAttribute("aGrid", new BufferAttribute(new Float32Array(at), 2));
    grid.setAttribute("position", new BufferAttribute(new Float32Array(at.length * 1.5), 3));
    grid.setIndex(idx);
    grid.instanceCount = f.sectors;
    const fuzzG = strip(FIBRE_SEG, 1, 2);
    fuzzG.instanceCount = opts.coarse ? FIBRES / 3 : FIBRES;
    this.geos.push(tri, grid, fuzzG);

    // PASSES
    const flat = { depthTest: false, depthWrite: false };
    this.pass = {
      bake: this.mat(QUAD_VS, BAKE_FS, flat),
      normal: this.mat(QUAD_VS, NORMAL_FS, flat),
      cast: this.mat(CAST_VS, CAST_FS, { colorWrite: false }),
      front: this.mat(CLOTH_VS, CLOTH_FS, { side: FrontSide }, { uSide: { value: 1 } }),
      fuzz: this.mat(FUZZ_VS, FUZZ_FS, {
        transparent: true,
        blending: NormalBlending,
        depthWrite: false,
      }),
    };
    const mesh = (g: BufferGeometry, m: RawShaderMaterial) => {
      const o = new Mesh(g, m);
      o.frustumCulled = false;
      return o;
    };
    this.quad = mesh(tri, this.pass.bake);
    this.sheet = mesh(grid, this.pass.front);
    this.fuzz = mesh(fuzzG, this.pass.fuzz);

    // WEAVE
    // baked once
    const one = (m: RawShaderMaterial, t: WebGLRenderTarget) => {
      this.quad.material = m;
      r.setRenderTarget(t);
      r.render(this.quad, this.camera);
    };
    one(this.mat(QUAD_VS, WEAVE_H_FS, flat), weaveH);
    one(this.mat(QUAD_VS, WEAVE_FS, flat), weave);
    r.setRenderTarget(null);

    // COMPILE
    const ready: Promise<unknown>[] = [];
    const prep = (o: Mesh, ...list: RawShaderMaterial[]) => {
      for (const m of list) {
        o.material = m;
        ready.push(r.compileAsync(o, this.camera));
      }
    };
    prep(this.quad, this.pass.bake, this.pass.normal);
    prep(this.sheet, this.pass.cast, this.pass.front);
    prep(this.fuzz, this.pass.fuzz);
    Promise.all(ready).then(
      () => {
        if (this.dead) return;
        this.compiled = true;
        this.wake();
      },
      () => this.fail(),
    );
  }

  private fail() {
    if (this.dead) return;
    this.dispose();
    this.onFail();
  }

  private mat(
    vs: string,
    fs: string,
    over: { defines?: Record<string, number>; [k: string]: unknown } = {},
    own: Record<string, IUniform> = {},
  ) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: PREC + vs,
      fragmentShader: PREC + fs,
      uniforms: { ...this.u, ...own },
      side: DoubleSide,
      blending: NoBlending,
      ...over,
    });
    this.mats.push(m);
    return m;
  }

  // HOST
  size(w: number, h: number, dpr: number) {
    this.w = w || 1;
    this.h = h || 1;
    this.dpr = Math.min(dpr || 1, MAX_DPR);
    this.sized = false;
    this.touch();
  }

  visibility(on: boolean) {
    this.visible = on;
    this.last = 0;
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.touch();
  }

  private touch() {
    this.wake();
  }

  // PUBLIC
  scrub(p: number) {
    this.handOver();
    this.to = clamp(p, 0, 1);
    this.touch();
  }

  // GOAL
  // the button sends the fold somewhere and lets it travel there
  goal(p: number) {
    this.handOver();
    this.to = clamp(p, 0, 1);
    this.touch();
  }

  // REPLAY
  // restarts the entrance, for recordings
  replay() {
    this.intro = this.reduced || this.fixed ? -1 : 0;
    this.carry.fill(0);
    this.touch();
  }

  ripple() {
    this.handOver();
    const e = this.rot;
    this.tap(
      e[6] * 0.8 - e[0] * 0.35 + e[3] * 0.3,
      e[7] * 0.8 - e[1] * 0.35 + e[4] * 0.3,
      e[8] * 0.8 - e[2] * 0.35 + e[5] * 0.3,
    );
  }

  keydown(key: string) {
    this.handOver();
    if (key === "Enter" || key === " ") return this.ripple();
    if (key === "ArrowLeft") this.wy -= 1.6;
    else if (key === "ArrowRight") this.wy += 1.6;
    else if (key === "ArrowUp") this.wx -= 1.6;
    else if (key === "ArrowDown") this.wx += 1.6;
    this.touch();
  }

  // INPUT
  // every drag turns the ball, a still click ripples it
  press(x: number, y: number, touch = false) {
    this.handOver();
    this.px = this.downX = x;
    this.py = this.downY = y;
    this.touchy = touch;
    this.moved = false;
    this.spin = true;
    this.moveAt = performance.now();
    this.wx = this.wy = 0;
    this.cursor("grabbing");
    this.touch();
  }

  move(x: number, y: number) {
    const dx = x - this.px;
    const dy = y - this.py;
    this.px = x;
    this.py = y;
    if (!this.spin) return this.cursor("grab");
    const lim = this.touchy ? TAP_PX.touch : TAP_PX.mouse;
    if (!this.moved && Math.hypot(x - this.downX, y - this.downY) > lim) this.moved = true;
    if (!this.moved) return;
    const k = 1 / (this.unit * this.fold.size);
    const now = performance.now();
    const dt = clamp((now - this.moveAt) / 1000, 0.004, 0.1);
    this.moveAt = now;
    this.turn(dy * k, dx * k);
    this.wx += ((dy * k) / dt - this.wx) * 0.4;
    this.wy += ((dx * k) / dt - this.wy) * 0.4;
    this.touch();
  }

  lift() {
    this.spin = false;
    if (!this.moved) {
      this.wx = this.wy = 0;
      this.pick(this.downX, this.downY);
    } else if (performance.now() - this.moveAt > 80) this.wx = this.wy = 0;
    this.cursor("grab");
    this.touch();
  }

  leave() {
    this.cursor("");
  }

  private cursor(c: string) {
    if (c === this.cursorIs) return;
    this.cursorIs = c;
    this.onCursor(c);
  }

  // HAND OVER
  // input ends the intro where it stands and lets the difference fade
  private handOver() {
    if (this.intro < 0) return;
    const f = this.fold;
    for (let i = 0; i < f.panels; i++) this.carry[i] = this.introAt(i) - this.at;
    this.intro = -1;
  }

  // TURN
  // rotation about the screen axes, applied on top of the current orientation
  private turn(ax: number, ay: number) {
    const a = Math.hypot(ax, ay);
    if (a < 1e-7) return;
    const x = ax / a;
    const y = ay / a;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const t = 1 - c;
    const r00 = t * x * x + c;
    const r01 = t * x * y;
    const r02 = s * y;
    const r11 = t * y * y + c;
    const r12 = -s * x;
    const e = this.rot;
    for (let j = 0; j < 3; j++) {
      const p = e[j];
      const q = e[3 + j];
      const w = e[6 + j];
      e[j] = r00 * p + r01 * q + r02 * w;
      e[3 + j] = r01 * p + r11 * q + r12 * w;
      e[6 + j] = -r02 * p - r12 * q + c * w;
    }
  }

  private turnTo(yaw: number, pitch: number) {
    const e = this.rot;
    e.set([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    this.turn(0, yaw);
    this.turn(pitch, 0);
  }

  // PICK
  // ray against the ball, tap at the hit in its own frame
  private pick(x: number, y: number) {
    const foc = this.unit * CAM_Z;
    const vx = (x - this.cx) / foc;
    const vy = (this.cy - y) / foc;
    const l = Math.hypot(vx, vy, 1);
    const dx = vx / l;
    const dy = vy / l;
    const dz = -1 / l;
    const R = this.fold.size * 1.02;
    const b = CAM_Z * dz;
    const disc = b * b - (CAM_Z * CAM_Z - R * R);
    if (disc < 0) return;
    const t = -b - Math.sqrt(disc);
    const wx = dx * t;
    const wy = dy * t;
    const wz = CAM_Z + dz * t;
    const e = this.rot;
    this.tap(
      e[0] * wx + e[3] * wy + e[6] * wz,
      e[1] * wx + e[4] * wy + e[7] * wz,
      e[2] * wx + e[5] * wy + e[8] * wz,
    );
  }

  private tap(x: number, y: number, z: number) {
    const l = Math.hypot(x, y, z);
    const o = this.tapNext * 4;
    this.tapAt[o] = x / l;
    this.tapAt[o + 1] = y / l;
    this.tapAt[o + 2] = z / l;
    this.tapAt[o + 3] = 0;
    this.tapNext = (this.tapNext + 1) % TAPS;
    this.touch();
  }

  // LOOP
  private wake() {
    if (!this.raf && this.visible && this.compiled && !this.dead) this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    const dt = this.last ? Math.min(MAX_DT_S, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (!this.sized) this.resize();
    const moving = this.advance(this.drawn ? dt : 0);
    this.pose();
    this.begin();
    this.draw();
    this.end();
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    if (moving || this.query) this.wake();
    else this.last = 0;
  };

  // INTRO AT
  private introAt(i: number) {
    const d = this.fold.dirs;
    const g = INTRO.from;
    const a = Math.acos(clamp(d[i * 3] * g[0] + d[i * 3 + 1] * g[1] + d[i * 3 + 2] * g[2], -1, 1));
    const x = this.intro - a / INTRO.speed;
    if (x <= 0) return SMOOTH;
    const z = INTRO.damp;
    const wd = INTRO.omega * Math.sqrt(1 - z * z);
    const k = Math.exp(-z * INTRO.omega * x);
    return (
      SMOOTH +
      (this.at - SMOOTH) *
        (1 - k * (Math.cos(wd * x) + (z / Math.sqrt(1 - z * z)) * Math.sin(wd * x)))
    );
  }

  private advance(dt: number) {
    const f = this.fold;
    const still = this.reduced || this.fixed;
    if (!still) this.time += dt;
    this.at += (this.to - this.at) * (still ? 1 : 1 - Math.exp(-dt / FOLD_TAU_S));
    if (this.intro >= 0) {
      this.intro += dt;
      if (this.intro > INTRO.end) this.intro = -1;
    }
    const fade = Math.exp(-dt / CARRY_S);
    let busy = false;
    for (let k = 0; k < TAPS; k++) {
      const o = k * 4;
      if (this.tapAt[o + 3] < 0) continue;
      this.tapAt[o + 3] += dt;
      if (this.tapAt[o + 3] > RIPPLE.end) this.tapAt[o + 3] = -1;
      else busy = true;
    }
    const tb = this.time;
    const ax = Math.cos(tb * BREATH.drift);
    const az = Math.sin(tb * BREATH.drift);
    const breath = still || this.intro >= 0 ? 0 : BREATH.amp;
    const ph = (tb * 2 * Math.PI) / BREATH.period;
    const t0 = performance.now();
    const d = f.dirs;
    let carried = 0;
    for (let i = 0; i < f.panels; i++) {
      const x = d[i * 3];
      const y = d[i * 3 + 1];
      const z = d[i * 3 + 2];
      let v = this.intro >= 0 ? this.introAt(i) : this.at;
      this.carry[i] *= fade;
      carried += Math.abs(this.carry[i]);
      v += this.carry[i];
      v += breath * Math.sin(ph - BREATH.wave * (x * ax + z * az + y * 0.3));
      for (let k = 0; k < TAPS; k++) {
        const o = k * 4;
        const age = this.tapAt[o + 3];
        if (age < 0) continue;
        const a = Math.acos(
          clamp(x * this.tapAt[o] + y * this.tapAt[o + 1] + z * this.tapAt[o + 2], -1, 1),
        );
        const r = a - age * RIPPLE.speed;
        const env =
          Math.exp(-(r * r) / (RIPPLE.width * RIPPLE.width)) * Math.exp(-age / RIPPLE.life);
        v += RIPPLE.amp * env * Math.cos(r * RIPPLE.wave) * Math.min(1, age * 12);
      }
      f.t[i] = clamp(v, SMOOTH, 1);
    }
    f.update();
    this.simMs += (performance.now() - t0 - this.simMs) * 0.1;

    // COAST
    if (!this.spin) {
      this.turn(this.wx * dt, this.wy * dt);
      const k = Math.exp(-dt / COAST_S);
      this.wx *= k;
      this.wy *= k;
    }

    // HUD
    this.hudT += dt;
    if (this.hudT > 0.1) {
      this.hudT = 0;
      const a = this.intro >= 0 ? Math.min(this.at, this.intro / 2.4) : this.at;
      this.onHud(a, a < 0.12 ? "Smooth" : a < 0.4 ? "Quilted" : a < 0.75 ? "Folded" : "Deep");
    }
    const coast = Math.abs(this.wx) + Math.abs(this.wy) > 2e-3;
    return (
      !still || busy || coast || this.spin || carried > 1e-3 || Math.abs(this.to - this.at) > 1e-4
    );
  }

  // RESIZE
  // desktop always renders at 2x, the browser halves it on 1x screens
  private resize() {
    const want = this.opts.coarse ? this.dpr : MAX_DPR;
    const pxr = Math.min(want, Math.sqrt(MAX_PX / (this.w * this.h)));
    this.renderer.setSize(Math.round(this.w * pxr), Math.round(this.h * pxr), false);
    this.sized = true;
  }

  private pose() {
    const f = this.fold;
    const e = this.rot;
    this.body.set(e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7], e[8]);
    this.shift.set(0, 0, 0);

    // CAMERA
    // on +z looking at the origin, principal point shifted off centre
    const fr = this.w / this.h < FRAME.tallBelow ? FRAME.tall : FRAME.wide;
    const unit = ((Math.min(this.w, this.h) * fr.unit) / (1 - 0.12 * this.at)) * this.opts.zoom;
    const foc = unit * CAM_Z;
    this.unit = unit;
    this.cx = this.w * fr.x;
    this.cy = this.h * fr.y;
    this.u.uPxUnit.value = (foc / CAM_Z) * (this.renderer.domElement.width / this.w);
    const reach = f.size * 1.2 + 0.5;
    const near = Math.max(0.5, CAM_Z - reach);
    const far = CAM_Z + reach;
    const ox = 1 - 2 * fr.x;
    const oy = 2 * fr.y - 1;
    const A = -(far + near) / (far - near);
    const Bz = (-2 * far * near) / (far - near);
    const p = this.viewProj.elements;
    p.fill(0);
    p[0] = (2 * foc) / this.w;
    p[5] = (2 * foc) / this.h;
    p[8] = ox;
    p[9] = oy;
    p[10] = A;
    p[11] = -1;
    p[12] = -ox * CAM_Z;
    p[13] = -oy * CAM_Z;
    p[14] = Bz - A * CAM_Z;
    p[15] = CAM_Z;

    // LIGHT
    const S = 1 / (f.size * 1.05 + 0.08);
    const kx = KEY.x;
    const ky = KEY.y;
    const kz = KEY.z;
    const h = Math.hypot(kx, kz);
    const ax = kz / h;
    const az = -kx / h;
    const bx = ky * az;
    const by = kz * ax - kx * az;
    const bz = -ky * ax;
    const z = S * 0.95;
    this.lightProj.set(
      ax * S,
      0,
      az * S,
      0,
      bx * S,
      by * S,
      bz * S,
      0,
      -kx * z,
      -ky * z,
      -kz * z,
      0,
      0,
      0,
      0,
      1,
    );
  }

  private put(o: Mesh, m: RawShaderMaterial) {
    o.material = m;
    m.uniformsNeedUpdate = true;
    this.renderer.render(o, this.camera);
  }

  private draw() {
    const r = this.renderer;
    const p = this.pass;
    this.dynT.needsUpdate = true;
    for (let i = 0; i < 4; i++) {
      r.setRenderTarget(i ? this.probes[i - 1] : this.bake);
      this.u.uStep.value = i;
      this.put(this.quad, p.bake);
    }
    r.setRenderTarget(this.nrm);
    this.put(this.quad, p.normal);
    r.setRenderTarget(this.shadow);
    r.clear();
    this.put(this.sheet, p.cast);
    r.setRenderTarget(null);
    r.clear();
    this.put(this.sheet, p.front);
    this.put(this.fuzz, p.fuzz);
  }

  // PERF
  private begin() {
    if (!this.ext || this.query) return;
    this.query = this.gl.createQuery();
    if (!this.query) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.query);
    this.open = true;
  }

  private end() {
    if (!this.ext || !this.query) return;
    const gl = this.gl;
    if (this.open) {
      gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.open = false;
      return;
    }
    if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return;
    this.perfSum += gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
    gl.deleteQuery(this.query);
    this.query = null;
    if (++this.perfN < 20) return;
    const gpu = (this.perfSum / this.perfN).toFixed(2);
    console.info(`fold gpu ${gpu} ms, sim ${this.simMs.toFixed(2)} ms, at ${this.at.toFixed(2)}`);
    this.perfSum = 0;
    this.perfN = 0;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    if (this.query) this.gl.deleteQuery(this.query);
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.texs.forEach((t) => t.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// STRIP
// y runs 0..1 or -1..1
function strip(n: number, m: number, span: 1 | 2) {
  const at: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++)
      at.push(span === 1 ? i : i / n, span === 1 ? j / m : (j / m) * 2 - 1);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const k = i * (m + 1) + j;
      idx.push(k, k + m + 1, k + 1, k + 1, k + m + 1, k + m + 2);
    }
  const g = new InstancedBufferGeometry();
  g.setAttribute("aGrid", new BufferAttribute(new Float32Array(at), 2));
  g.setAttribute("position", new BufferAttribute(new Float32Array(at.length * 1.5), 3));
  g.setIndex(idx);
  return g;
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
