import {
  AddEquation,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Camera,
  CustomBlending,
  DataTexture,
  DepthTexture,
  DoubleSide,
  FloatType,
  FrontSide,
  GLSL3,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  RawShaderMaterial,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
  ZeroFactor,
  type IUniform,
} from "three";
import { newton, noise } from "./optics";
import { pieces } from "./pieces";
import {
  BACK_FS,
  CAM_Z,
  COPY_FS,
  CUBE_FS,
  CUBE_VS,
  DEPTH_FS,
  PREC,
  QUAD_VS,
  RESOLVE_FS,
  SKIN_FS,
  SKIN_VS,
} from "./shaders";
import { CUBES, RELAXED_NM, Sim, type Cube } from "./sim";

const MAX_DPR = 2;
const MAX_PX = 5.3e6;
const MAX_DT_S = 0.05;
const CAM_NEAR = 5;
const CAM_FAR = 14;
const FRAME = {
  tallBelow: 1.1,
  wide: { unit: 0.168, x: 0.6, y: 0.408, pad: [0.035, 0.075, 0.035, 0.05] },
  tall: { unit: 0.232, x: 0.5, y: 0.5, pad: [0.03, 0.2, 0.03, 0.2] },
};
const TURN_RAD_S = 0.05; // change the idle turn here
const DRAG_RAD = 3.6;
const COAST_S = 0.9;
const MAX_PITCH_RAD = 1.1;
const POSE = { yaw: -0.34, pitch: 0.5 };
const TAP_PX = 5;

const HERO = 0;
const REACH = 1.7; // change how far a cube can be pulled here
const HERO_YAW = { wide: -0.62, tall: -1.08 };
const REDUCED_AT = 0.6;

// BREATH
// one cube at a time leans on the skin from inside
const BREATH = { amp: 0.46, rise: 2.8, hold: 0.6, sink: 2.4, rest: 0.25 };
const OPEN = { piece: 4, at: 2.5 };
const YANK = { rise: 0.42, hold: 0.34, pull: 0.985 };
const GRAB_GAP = 0.07;
const PROBE_R = 0.17;
const PROBE_IN = 0.5;
const FOLLOW_S = 0.22;
const MIN_ZOOM = 0.55;
const FULL_HZ = 240;
const CALM_HZ = 130;
const SIM_BUDGET_MS = 11.5;
const MIN_RATE = 0.5;

export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  coarse: boolean;
  perf: boolean;
  at: number;
};

type Pass = "back" | "resolve" | "copy" | "cube" | "sink" | "peel" | "inner" | "far" | "near";

const raf = (fn: (t: number) => void) =>
  "requestAnimationFrame" in globalThis
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  "cancelAnimationFrame" in globalThis ? cancelAnimationFrame(id) : clearTimeout(id);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

export class Membrane {
  private renderer: WebGLRenderer;
  private gl: WebGL2RenderingContext;
  private sim: Sim;
  private camera = new Camera();
  private u: Record<string, IUniform>;
  private mats: RawShaderMaterial[] = [];
  private geos: BufferGeometry[] = [];
  private texs: { dispose(): void }[] = [];
  private posT: DataTexture;
  private nrmT: DataTexture;
  private dirT: DataTexture;
  private grab: WebGLRenderTarget;
  private haze: WebGLRenderTarget;
  private peel: WebGLRenderTarget;
  private quad: Mesh;
  private cubes: Mesh;
  private skin: Mesh;
  private pass: Record<Pass, RawShaderMaterial>;

  // STATE
  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private compiled = false;
  private warm: number;
  private drawn = false;
  private dead = false;
  private dirty = true;
  private reduced: boolean;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private pxw = 1;
  private unit = 1;
  private frameT = 0;
  private shiftX = 0;
  private shiftY = 0;
  private zoom = 1;
  private cx = 0;
  private cy = 0;
  private yaw = POSE.yaw;
  private pitch = POSE.pitch;
  private vYaw = 0;
  private vPitch = 0;

  // GESTURE
  private mode: "none" | "spin" | "pull" | "dent" = "none";
  private grabbed = -1;
  private px = 0;
  private py = 0;
  private downX = 0;
  private downY = 0;
  private depth = 0;
  private moved = false;
  private moveAt = 0;
  private hover = false;
  private hoverDirty = false;
  private probeT = 0;
  private start = new Float64Array(3);
  private from = new Float64Array(3);

  // SCRIPT
  private scrub = -1;
  private breathing = -1;
  private breathT = -1;
  private yank = -1;
  private yankT = 0;
  private lastCube = 0;
  private seed = 5;

  // SCRATCH
  private ro = new Float64Array(3);
  private rd = new Float64Array(3);
  private hit = new Float64Array(4);
  private cubeHit = new Float64Array(4);
  private push = new Float64Array(3);
  private body = new Matrix4();
  private viewProj = new Matrix4();
  private boxAt: Vector4[] = [];
  private boxRot: Matrix3[] = [];
  private drain = new Vector3();
  private hudT = 0;
  private cursorIs = "";

  // PERF
  private ext: { TIME_ELAPSED_EXT: number } | null = null;
  private query: WebGLQuery | null = null;
  private open = false;
  private perfSum = 0;
  private perfN = 0;
  private simMs = 0;
  private rate = 1;

  onHud: (nm: number, state: string, stretch: number) => void = () => {};
  onCursor: (c: string) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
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
    this.renderer = r;
    this.gl = gl;
    r.debug.checkShaderErrors = import.meta.env.DEV || opts.perf;
    r.autoClear = false;
    r.setPixelRatio(1);
    r.setClearColor(0x08090a, 1);
    if (opts.perf) this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");

    // SIM
    const sim = new Sim(opts.coarse ? 10 : 12, 1);
    this.sim = sim;
    const at = opts.at || (this.reduced ? REDUCED_AT : 0);
    this.warm = at ? 130 : 24;
    if (at) this.stretch(clamp(at, 0, 1));
    else if (!this.reduced) {
      this.warm = 70;
      this.breathing = this.lastCube = OPEN.piece;
      this.breathT = OPEN.at;
      this.sim.hold(sim.cubes[OPEN.piece], true);
      this.script(0);
    }

    // TEXTURES
    const [tw, th] = sim.texSize;
    const data = (a: Float32Array<ArrayBuffer>) => {
      const t = new DataTexture(a, tw, th, RGBAFormat, FloatType);
      t.minFilter = t.magFilter = NearestFilter;
      t.needsUpdate = true;
      this.texs.push(t);
      return t;
    };
    this.posT = data(sim.texPos);
    this.nrmT = data(sim.texNrm);
    this.dirT = data(sim.texDir);
    const rest = new Float32Array(tw * th * 4);
    for (let i = 0; i < sim.skin.count; i++)
      for (let k = 0; k < 3; k++) rest[i * 4 + k] = sim.rest[i * 3 + k];
    const lut = newton();
    const noiseT = noise();
    this.texs.push(lut, noiseT);

    // TARGETS
    this.grab = new WebGLRenderTarget(4, 4, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    this.haze = new WebGLRenderTarget(4, 4, {
      type: HalfFloatType,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    });
    this.peel = new WebGLRenderTarget(4, 4, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      depthTexture: new DepthTexture(4, 4, UnsignedIntType),
    });

    for (let i = 0; i < CUBES; i++) {
      this.boxAt.push(new Vector4());
      this.boxRot.push(new Matrix3());
    }
    this.u = {
      uBoxAt: { value: this.boxAt },
      uBoxRot: { value: this.boxRot },
      uViewProj: { value: this.viewProj },
      uBody: { value: this.body },
      uPosT: { value: this.posT },
      uNrmT: { value: this.nrmT },
      uDirT: { value: this.dirT },
      uRestT: { value: data(rest) },
      uLut: { value: lut },
      uNoise: { value: noiseT },
      uGrab: { value: this.grab.texture },
      uHaze: { value: this.haze.texture },
      uPeel: { value: this.peel.depthTexture },
      uInvRes: { value: new Vector2() },
      uDrain: { value: this.drain },
      uPxUnit: { value: 1 },
      uSS: { value: 1 },
    };

    // GEOMETRY
    const tri = new BufferGeometry();
    tri.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    const hulls = pieces(sim);
    const patch = patchOf(3);
    const tris = new Uint32Array(sim.skin.tris);
    patch.setAttribute("aTri", new InstancedBufferAttribute(tris, 3));
    patch.instanceCount = tris.length / 3;
    this.geos.push(tri, hulls, patch);

    // PASSES
    const flat = { depthTest: false, depthWrite: false };
    const film = {
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
    };
    const mask = { colorWrite: false, side: FrontSide };
    this.pass = {
      back: this.mat(QUAD_VS, BACK_FS, flat),
      resolve: this.mat(QUAD_VS, RESOLVE_FS, flat),
      copy: this.mat(QUAD_VS, COPY_FS, flat),
      cube: this.mat(CUBE_VS, CUBE_FS, { side: FrontSide }),
      sink: this.mat(CUBE_VS, DEPTH_FS, mask),
      peel: this.mat(SKIN_VS, DEPTH_FS, mask),
      inner: this.mat(SKIN_VS, SKIN_FS, { side: BackSide, ...film, defines: { LIT: 1 } }),
      far: this.mat(SKIN_VS, SKIN_FS, { side: FrontSide, ...film, defines: { FAR: 1, LIT: 1 } }),
      near: this.mat(SKIN_VS, SKIN_FS, {
        side: FrontSide,
        depthWrite: false,
        defines: { NEAR: 1, LIT: 1 },
      }),
    };
    const mesh = (g: BufferGeometry, m: RawShaderMaterial) => {
      const o = new Mesh(g, m);
      o.frustumCulled = false;
      return o;
    };
    this.quad = mesh(tri, this.pass.back);
    this.cubes = mesh(hulls, this.pass.cube);
    this.skin = mesh(patch, this.pass.near);

    // COMPILE
    const ready: Promise<unknown>[] = [];
    const prep = (o: Mesh, ...list: RawShaderMaterial[]) => {
      for (const m of list) {
        o.material = m;
        ready.push(r.compileAsync(o, this.camera));
      }
    };
    const p = this.pass;
    prep(this.quad, p.back, p.resolve, p.copy);
    prep(this.cubes, p.cube, p.sink);
    prep(this.skin, p.peel, p.inner, p.far, p.near);
    Promise.all(ready).then(
      () => {
        if (this.dead) return;
        if (!this.linked()) return this.fail();
        this.compiled = true;
        this.wake();
      },
      () => this.fail(),
    );
  }

  private linked() {
    return (this.renderer.info.programs ?? []).every((p) =>
      this.gl.getProgramParameter(p.program as WebGLProgram, this.gl.LINK_STATUS),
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
  ) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: PREC + vs,
      fragmentShader: PREC + fs,
      uniforms: this.u,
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
    this.dirty = true;
    this.wake();
  }

  // PUBLIC
  stretch(p: number) {
    const c = this.sim.cubes[HERO];
    this.calm();
    if (p <= 0.002) {
      if (this.scrub > 0) this.sim.hold(c, false);
      this.scrub = -1;
    } else {
      this.scrub = p;
      this.sim.hold(c, true);
      for (let k = 0; k < 3; k++) c.to[k] = c.dir[k] * p * REACH;
      c.tiltTo.fill(0);
    }
    this.touch();
  }

  poke() {
    this.calm();
    if (this.yank >= 0) this.free(this.yank);
    this.yank = this.pickCube();
    this.yankT = 0;
    this.touch();
  }

  keydown(key: string) {
    if (key === "Enter" || key === " ") return this.poke();
    if (key === "ArrowLeft") this.vYaw -= 1;
    else if (key === "ArrowRight") this.vYaw += 1;
    else if (key === "ArrowUp") this.vPitch -= 0.7;
    else this.vPitch += 0.7;
    this.touch();
  }

  // INPUT
  press(x: number, y: number) {
    this.px = this.downX = x;
    this.py = this.downY = y;
    this.moved = false;
    this.moveAt = performance.now();
    this.vYaw = this.vPitch = 0;
    this.ray(x, y);
    const id = this.target();
    const s = this.sim;
    if (id >= 0) {
      this.calm();
      this.scrub = -1;
      if (this.yank >= 0) this.free(this.yank);
      this.yank = -1;
      this.mode = "pull";
      this.grabbed = id;
      const c = s.cubes[id];
      this.start.set(c.off);
      const e = this.body.elements;
      this.depth = 0;
      for (let k = 0; k < 3; k++) this.depth += (this.ro[k] - this.hit[k]) * e[k * 4 + 2];
      this.plane(x, y, this.from);
      this.sim.hold(c, true);
      c.to.set(c.off);
    } else if (id === -2) {
      this.mode = "dent";
      this.depth = this.hit[3];
      this.probeT = 0;
    } else this.mode = "spin";
    this.cursor(this.mode === "dent" ? "pointer" : "grabbing");
    this.touch();
  }

  move(x: number, y: number) {
    const dx = x - this.px;
    const dy = y - this.py;
    this.px = x;
    this.py = y;
    this.hover = true;
    if (this.mode === "none") {
      this.hoverDirty = true;
      return this.wake();
    }
    if (!this.moved && Math.hypot(x - this.downX, y - this.downY) > TAP_PX) this.moved = true;
    if (this.mode === "spin") {
      const k = DRAG_RAD / Math.min(this.w, this.h);
      const now = performance.now();
      const dt = clamp((now - this.moveAt) / 1000, 0.004, 0.1);
      this.moveAt = now;
      this.yaw += dx * k;
      this.pitch = clamp(this.pitch + dy * k, -MAX_PITCH_RAD, MAX_PITCH_RAD);
      this.vYaw += ((dx * k) / dt - this.vYaw) * 0.4;
      this.vPitch += ((dy * k) / dt - this.vPitch) * 0.4;
    } else if (this.mode === "pull" && this.moved) this.drag(x, y);
    this.touch();
  }

  lift() {
    const mode = this.mode;
    this.mode = "none";
    if (mode === "pull") {
      this.free(this.grabbed);
      if (!this.moved) this.knock(0.026);
    } else if (mode === "dent") {
      this.sim.probe[3] = 0;
      if (!this.moved && this.probeT < 0.3) this.knock(-0.032);
    } else if (mode === "spin" && performance.now() - this.moveAt > 80) this.vYaw = this.vPitch = 0;
    this.grabbed = -1;
    this.hoverDirty = true;
    this.touch();
  }

  leave() {
    this.hover = false;
    this.cursor("");
  }

  private knock(v: number) {
    this.ray(this.px, this.py);
    if (this.sim.pick(this.ro, this.rd, this.hit) < 0) return;
    for (let k = 0; k < 3; k++) this.push[k] = -this.rd[k];
    this.sim.pluck(this.hit, this.push, 0.16, v);
  }

  private free(id: number) {
    if (id < 0 || (id === HERO && this.scrub > 0)) return;
    this.sim.hold(this.sim.cubes[id], false);
  }

  private calm() {
    if (this.breathing >= 0) this.free(this.breathing);
    this.breathing = -1;
    this.breathT = -1.6;
  }

  // PIECE
  // random, but never one hidden behind the rest
  private pickCube() {
    const e = this.body.elements;
    const n = this.sim.cubes.length;
    for (let k = 0; k < n; k++) {
      this.seed = (this.seed * 16807) % 2147483647;
      this.lastCube = (this.lastCube + 1 + (this.seed % (n - 1))) % n;
      const d = this.sim.cubes[this.lastCube].dir;
      if (e[2] * d[0] + e[6] * d[1] + e[10] * d[2] > -0.35) break;
    }
    return this.lastCube;
  }

  // RAY
  // into body space
  private ray(x: number, y: number) {
    const e = this.body.elements;
    const f = this.unit * CAM_Z;
    const vx = (x - this.cx) / f;
    const vy = (this.cy - y) / f;
    const l = 1 / Math.hypot(vx, vy, 1);
    for (let k = 0; k < 3; k++) {
      this.ro[k] = e[k * 4 + 2] * CAM_Z;
      this.rd[k] = (e[k * 4] * vx + e[k * 4 + 1] * vy - e[k * 4 + 2]) * l;
    }
  }

  private plane(x: number, y: number, out: Float64Array) {
    this.ray(x, y);
    const e = this.body.elements;
    const n = -(this.rd[0] * e[2] + this.rd[1] * e[6] + this.rd[2] * e[10]);
    const t = this.depth / Math.max(0.2, n);
    for (let k = 0; k < 3; k++) out[k] = this.ro[k] + this.rd[k] * t;
  }

  // TARGET
  // cube id, -2 for a bare web, -1 for nothing
  private target() {
    const s = this.sim;
    const skin = s.pick(this.ro, this.rd, this.hit);
    const cube = s.hitCube(this.ro, this.rd, this.cubeHit);
    if (skin >= 0) return cube >= 0 && this.cubeHit[3] - this.hit[3] < GRAB_GAP ? cube : -2;
    if (cube >= 0) this.hit.set(this.cubeHit);
    return cube;
  }

  private drag(x: number, y: number) {
    const c = this.sim.cubes[this.grabbed];
    this.plane(x, y, this.hit);
    const e = this.body.elements;
    let m = 0;
    for (let k = 0; k < 3; k++) {
      this.hit[k] -= this.from[k];
      m += this.hit[k] * this.hit[k];
    }
    m = Math.sqrt(m);
    const face = Math.abs(c.dir[0] * e[2] + c.dir[1] * e[6] + c.dir[2] * e[10]);
    for (let k = 0; k < 3; k++) c.to[k] = this.start[k] + this.hit[k] + c.dir[k] * m * face * 0.8;
    this.limit(c);
  }

  // LIMIT
  // sideways travel only opens up once the cube has left its neighbours
  private limit(c: Cube) {
    const a = c.to[0] * c.dir[0] + c.to[1] * c.dir[1] + c.to[2] * c.dir[2];
    const along = Math.max(-0.02, a);
    let side = 0;
    for (let k = 0; k < 3; k++) side += (c.to[k] - c.dir[k] * a) ** 2;
    side = Math.sqrt(side);
    const room = 0.1 + along * 0.85;
    const s = side > room ? room / side : 1;
    let l = 0;
    for (let k = 0; k < 3; k++) {
      c.to[k] = c.dir[k] * along + (c.to[k] - c.dir[k] * a) * s;
      l += c.to[k] * c.to[k];
    }
    l = Math.sqrt(l);
    const soft = REACH * Math.tanh(l / REACH);
    const q = l > 1e-6 ? soft / l : 1;
    for (let k = 0; k < 3; k++) c.to[k] *= q;
    for (let k = 0; k < 3; k++) {
      const i = (k + 1) % 3;
      const j = (k + 2) % 3;
      c.tiltTo[k] = clamp((c.dir[i] * c.to[j] - c.dir[j] * c.to[i]) * 0.3, -0.5, 0.5);
    }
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

    // WARM
    if (this.warm > 0) {
      const until = performance.now() + 9;
      while (this.warm > 0 && performance.now() < until) {
        this.warm--;
        this.sim.run(6);
      }
      if (this.warm > 0) return this.wake();
    }

    if (!this.sized) this.resize();
    const moving = this.advance(dt);
    this.pose();
    this.follow(dt);
    this.begin();
    this.draw();
    this.end();
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    this.dirty = false;
    if (moving || this.query) this.wake();
    else this.last = 0;
  };

  private advance(dt: number) {
    const s = this.sim;
    this.script(dt);
    const t0 = performance.now();
    const hand = this.mode === "pull" || this.mode === "dent";
    const busy = hand || s.energy > 2e-8 || this.yank >= 0;
    if (busy || !this.reduced || this.dirty || this.scrub > 0)
      s.step(dt, (busy || this.scrub > 0 ? FULL_HZ : CALM_HZ) * this.rate);
    this.simMs += (performance.now() - t0 - this.simMs) * 0.05;
    if (this.simMs > SIM_BUDGET_MS) this.rate = Math.max(MIN_RATE, this.rate * 0.99);

    // TURN
    if (this.mode !== "spin") {
      const k = Math.exp(-dt / COAST_S);
      this.yaw += this.vYaw * dt;
      this.pitch = clamp(this.pitch + this.vPitch * dt, -MAX_PITCH_RAD, MAX_PITCH_RAD);
      this.vYaw *= k;
      this.vPitch *= k;
      if (!this.reduced) {
        if (this.scrub > 0) {
          const tall = this.w / this.h < FRAME.tallBelow;
          const to = tall ? HERO_YAW.tall : HERO_YAW.wide;
          const off = Math.atan2(Math.sin(to - this.yaw), Math.cos(to - this.yaw));
          this.yaw += off * (1 - Math.exp(-dt / 1.1));
        } else if (this.mode === "none") this.yaw += TURN_RAD_S * dt;
        this.pitch += (POSE.pitch - this.pitch) * (1 - Math.exp(-dt / 14));
      }
    }
    if (!this.reduced) {
      const e = this.body.elements;
      this.drain.x -= e[1] * dt * 0.006;
      this.drain.y -= e[5] * dt * 0.006;
      this.drain.z -= e[9] * dt * 0.006;
    }

    // HOVER
    if (this.hoverDirty && this.hover && this.mode === "none") {
      this.hoverDirty = false;
      this.ray(this.px, this.py);
      this.cursor(this.target() === -2 ? "pointer" : "grab");
    }

    // HUD
    this.hudT += dt;
    if (this.hudT > 0.1) {
      this.hudT = 0;
      const nm = Math.round(Math.min(RELAXED_NM, s.thinnest));
      this.onHud(nm, s.phase, Math.min(1, s.pulled() / REACH));
    }
    const coast = Math.abs(this.vYaw) + Math.abs(this.vPitch) > 2e-3;
    return !this.reduced || busy || coast || this.mode !== "none" || s.energy > 1e-9;
  }

  // SCRIPT
  private script(dt: number) {
    const s = this.sim;
    if (this.mode === "dent") {
      this.probeT += dt;
      this.ray(this.px, this.py);
      const d = this.depth - PROBE_R + PROBE_IN * (1 - Math.exp(-this.probeT / 0.16));
      for (let k = 0; k < 3; k++) {
        s.probe[k] = this.ro[k] + this.rd[k] * d;
        s.probe[4 + k] = this.rd[k];
      }
      s.probe[3] = PROBE_R;
    }
    if (this.yank >= 0) {
      const c = s.cubes[this.yank];
      this.yankT += dt;
      const t = clamp(this.yankT / YANK.rise, 0, 1);
      this.sim.hold(c, true);
      for (let k = 0; k < 3; k++) c.to[k] = c.dir[k] * YANK.pull * REACH * ease(t);
      if (this.yankT > YANK.rise + YANK.hold) {
        this.free(this.yank);
        this.yank = -1;
      }
    }
    if (this.reduced || this.mode === "pull" || this.yank >= 0 || this.scrub > 0) return;
    this.breathT += dt;
    if (this.breathT < 0) return;
    if (this.breathing < 0) {
      this.breathing = this.pickCube();
      this.sim.hold(s.cubes[this.breathing], true);
    }
    const c = s.cubes[this.breathing];
    const { rise, hold: stay, sink, rest, amp } = BREATH;
    let t = this.breathT;
    let k: number;
    if (t < rise) k = ease(t / rise);
    else if ((t -= rise) < stay) k = 1;
    else if ((t -= stay) < sink) k = 1 - ease(t / sink);
    else {
      this.sim.hold(c, false);
      this.breathing = -1;
      this.breathT = -rest;
      return;
    }
    for (let a = 0; a < 3; a++) c.to[a] = c.dir[a] * amp * k;
  }

  private cursor(c: string) {
    if (c === this.cursorIs) return;
    this.cursorIs = c;
    this.onCursor(c);
  }

  // RESIZE
  private resize() {
    const pxr = Math.min(this.dpr, Math.sqrt(MAX_PX / (this.w * this.h)));
    const W = Math.round(this.w * pxr);
    const H = Math.round(this.h * pxr);
    this.renderer.setSize(W, H, false);
    this.pxw = W / this.w;
    const ss = W * H * 4 <= MAX_PX ? 2 : 1;
    this.grab.setSize(W * ss, H * ss);
    this.peel.setSize(W * ss, H * ss);
    this.haze.setSize(Math.ceil((W * ss) / 2), Math.ceil((H * ss) / 2));
    (this.u.uInvRes.value as Vector2).set(1 / W, 1 / H);
    this.u.uSS.value = ss;
    this.frameT = 0;
    this.sized = true;
  }

  // FRAMING
  // drifts and zooms out just enough to keep a pulled piece in view
  private follow(dt: number) {
    const f = this.w / this.h < FRAME.tallBelow ? FRAME.tall : FRAME.wide;
    const unit = Math.min(this.w, this.h) * f.unit;
    const e = this.body.elements;
    let x0 = 0;
    let x1 = 0;
    let y0 = 0;
    let y1 = 0;
    for (let i = 0; i < CUBES; i++) {
      const c = this.sim.cubes[i];
      const r = c.reach;
      const ax = c.at[0];
      const ay = c.at[1];
      const az = c.at[2];
      const z = e[2] * ax + e[6] * ay + e[10] * az;
      const k = CAM_Z / (CAM_Z - z);
      const x = (e[0] * ax + e[4] * ay + e[8] * az) * k;
      const y = (e[1] * ax + e[5] * ay + e[9] * az) * k;
      x0 = Math.min(x0, x - r * k);
      x1 = Math.max(x1, x + r * k);
      y0 = Math.min(y0, y - r * k);
      y1 = Math.max(y1, y + r * k);
    }
    const bx = this.w * f.x;
    const by = this.h * f.y;
    const left = Math.max(0, this.w * f.pad[0] - (bx + x0 * unit));
    const right = Math.max(0, bx + x1 * unit - this.w * (1 - f.pad[2]));
    const top = Math.max(0, this.h * f.pad[1] - (by - y1 * unit));
    const low = Math.max(0, by - y0 * unit - this.h * (1 - f.pad[3]));
    let sx = (left - right) * 0.7;
    const sy = (top - low) * 0.7;
    let zoom = 1;
    if (left || right || top || low) {
      zoom = Math.min(
        zoom,
        (bx + sx - this.w * f.pad[0]) / (-x0 * unit + 1),
        (this.w * (1 - f.pad[2]) - bx - sx) / (x1 * unit + 1),
        (by + sy - this.h * f.pad[1]) / (y1 * unit + 1),
        (this.h * (1 - f.pad[3]) - by - sy) / (-y0 * unit + 1),
      );
      zoom = Math.max(MIN_ZOOM, zoom);
    }
    if (f === FRAME.tall) {
      const room = this.w * (1 - f.pad[0] - f.pad[2]);
      zoom = clamp(room / ((x1 - x0) * unit), MIN_ZOOM, 1);
      sx =
        Math.max(0, this.w * f.pad[0] - bx - x0 * unit * zoom) -
        Math.max(0, bx + x1 * unit * zoom - this.w * (1 - f.pad[2]));
    }
    const k = this.frameT ? 1 - Math.exp(-dt / FOLLOW_S) : 1;
    this.frameT = 1;
    this.shiftX += (sx - this.shiftX) * k;
    this.shiftY += (sy - this.shiftY) * k;
    this.zoom += (zoom - this.zoom) * k;
    this.unit = unit * this.zoom;
    this.cx = bx + this.shiftX;
    this.cy = by + this.shiftY;

    // CAMERA
    // on +z looking at the origin, principal point shifted off centre
    const p = this.viewProj.elements;
    const foc = this.unit * CAM_Z;
    const ox = 1 - (2 * this.cx) / this.w;
    const oy = (2 * this.cy) / this.h - 1;
    const A = -(CAM_FAR + CAM_NEAR) / (CAM_FAR - CAM_NEAR);
    const B = (-2 * CAM_FAR * CAM_NEAR) / (CAM_FAR - CAM_NEAR);
    p.fill(0);
    p[0] = (2 * foc) / this.w;
    p[5] = (2 * foc) / this.h;
    p[8] = ox;
    p[9] = oy;
    p[10] = A;
    p[11] = -1;
    p[12] = -ox * CAM_Z;
    p[13] = -oy * CAM_Z;
    p[14] = B - A * CAM_Z;
    p[15] = CAM_Z;
  }

  private pose() {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this.body.set(cy, 0, sy, 0, sp * sy, cp, -sp * cy, 0, -cp * sy, sp, cp * cy, 0, 0, 0, 0, 1);
    for (let i = 0; i < CUBES; i++) {
      const c = this.sim.cubes[i];
      this.boxAt[i].set(c.at[0], c.at[1], c.at[2], c.half);
      const R = c.rot;
      this.boxRot[i].set(R[0], R[1], R[2], R[3], R[4], R[5], R[6], R[7], R[8]);
    }
  }

  private put(o: Mesh, m: RawShaderMaterial, pxUnit: number) {
    o.material = m;
    this.u.uPxUnit.value = pxUnit;
    m.uniformsNeedUpdate = true;
    this.renderer.render(o, this.camera);
  }

  private draw() {
    const r = this.renderer;
    const p = this.pass;
    this.posT.needsUpdate = true;
    this.nrmT.needsUpdate = true;
    this.dirT.needsUpdate = true;
    const foc = this.unit * CAM_Z * this.pxw;
    const ss = this.u.uSS.value as number;

    r.setRenderTarget(this.peel);
    r.clear();
    this.put(this.skin, p.peel, foc * ss);
    r.setRenderTarget(this.grab);
    r.clear();
    this.put(this.quad, p.back, foc);
    this.put(this.cubes, p.cube, foc);
    this.put(this.skin, p.inner, foc * ss);
    this.put(this.skin, p.far, foc * ss);
    r.setRenderTarget(this.haze);
    this.put(this.quad, p.copy, foc);
    r.setRenderTarget(null);
    r.clear();
    this.put(this.quad, p.resolve, foc);
    this.put(this.cubes, p.sink, foc);
    this.put(this.skin, p.peel, foc);
    this.put(this.skin, p.near, foc);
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
    const s = this.sim;
    const gpu = (this.perfSum / this.perfN).toFixed(2);
    console.info(
      `membrane gpu ${gpu} ms, sim ${this.simMs.toFixed(2)} ms, ${s.phase} ${s.thinnest.toFixed(0)} nm`,
    );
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
    this.grab.dispose();
    this.haze.dispose();
    this.peel.depthTexture?.dispose();
    this.peel.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// PATCH
// barycentric grid, n cuts per edge
function patchOf(n: number) {
  const b: number[] = [];
  const idx: number[] = [];
  const at = (i: number, j: number) => (i * (2 * n + 3 - i)) / 2 + j;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) b.push(i / n, j / n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n - i; j++) {
      idx.push(at(i, j), at(i + 1, j), at(i, j + 1));
      if (j < n - i - 1) idx.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
    }
  const g = new InstancedBufferGeometry();
  g.setAttribute("aBary", new BufferAttribute(new Float32Array(b), 2));
  g.setAttribute("position", new BufferAttribute(new Float32Array(b.length * 1.5), 3));
  g.setIndex(idx);
  return g;
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
