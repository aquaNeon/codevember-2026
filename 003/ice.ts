import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Data3DTexture,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  RawShaderMaterial,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
} from "three";
import { COUNT, layout } from "./layout";
import { BLUR_FS, GBUF_FS, PAPER_FS, PREC, QUAD_VS, SHOW_FS } from "./shaders";

const MAX_DPR = 2;
const MAX_PX = 5.3e6;
const MAX_DT_S = 0.05;
const G_SCALE = 0.6; // change scene buffer size per css px here
const BLEED_PX = 12;
const SUN = [-0.72, 0.55, 0.42];
const H0 = 5;
const LEMON = { x: 0.3, y: 2.6, z: 0.5, r: 4.1, half: 0.38, n: [0.75, 0.35, 0.55] };
const BOIL_FPS = 12; // change line boil rate here
const YAW_RAD = 0.5;

// PANELS
// one melt, six cameras; each panel is sketched, painted, then plays its stretch of the melt
type Panel = {
  start: number;
  end: number;
  m0: number;
  m1: number;
  target: [number, number, number];
  dist: number;
  pitch: number;
  yaw: number;
  fov: number;
};
const P = (
  start: number,
  end: number,
  m0: number,
  m1: number,
  target: [number, number, number],
  dist: number,
  pitch: number,
  yaw: number,
): Panel => ({ start, end, m0, m1, target, dist, pitch, yaw, fov: 0.55 });
const PANELS: Panel[] = [
  P(0, 3.6, 0, 0, [1.2, 4.6, 0], 27, 0.3, 0.55),
  P(3.6, 7.4, 0, 0.32, [1.4, 5, 2.2], 23, 0.3, 0.8),
  P(7.4, 11.2, 0.32, 0.78, [2, 2.4, 0.5], 28, 0.5, 0.3),
  P(11.2, 15, 0.78, 1, [0.1, 4, 0.3], 17, 0.3, 0.55),
  P(15, 19.4, 1, 1.85, [0.6, 1.2, 0.6], 17, 0.35, 0.62),
  P(19.4, 23, 2, 2, [-0.1, 0.5, 0.9], 17, 1.05, 0.3),
];
const PAINT_S = 1.3; // change sketch and paint speed here
const LEAD_S = 0.5;
const LOOP_S = 24;
const CLEAR_S = 0.8;
const DROP = { start: 1.3, land: 1.8, height: 22, squash: 0.45 };
const REST = { pos: [1.6, 0.5, 0.9], n: [0.12, 1, 0.1] };

export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  coarse: boolean;
  perf: boolean;
  tune: string;
  line: boolean;
  boil: boolean;
};

type Hud = (panel: number, state: string) => void;
const BEATS = ["Drop", "Sweat", "Slump", "Reveal", "Gone", "Left"];

const raf = (fn: (t: number) => void) =>
  "requestAnimationFrame" in globalThis
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  "cancelAnimationFrame" in globalThis ? cancelAnimationFrame(id) : clearTimeout(id);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function rt(w: number, h: number, count = 1) {
  return new WebGLRenderTarget(w, h, {
    type: HalfFloatType,
    count,
    depthBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
}

export class Ice {
  private renderer: WebGLRenderer;
  private gl: WebGL2RenderingContext;
  private camera = new Camera();
  private u: Record<string, IUniform>;
  private quad: Mesh;
  private mats: RawShaderMaterial[] = [];
  private pass: Record<"paper" | "gbuf" | "blur" | "show", RawShaderMaterial>;
  private gbuf: WebGLRenderTarget;
  private blurA: WebGLRenderTarget;
  private blurB: WebGLRenderTarget;
  private paperHi: WebGLRenderTarget;
  private noise = noiseTex();
  private rects: Vector4[] = [];
  private paint = [0, 0, 0, 0, 0, 0];
  private stale = [true, true, true, true, true, true];
  private marks: Vector4[] = [];
  private box = new Float32Array(COUNT * 4);
  private lemonP = new Vector3();
  private lemonN = new Vector3();
  private eye = new Vector3();
  private fwd = new Vector3();
  private right = new Vector3();
  private up = new Vector3();
  private tmp = new Vector3();

  private w = 1;
  private h = 1;
  private dpr = 1;
  private sized = false;
  private visible = false;
  private dead = false;
  private drawn = false;
  private reduced: boolean;
  private raf = 0;
  private last = 0;
  private time = 0;
  private seed = -1;
  private beat = -1;
  private boil: boolean;
  private ready = false;
  private idle = 0;

  private ext: { TIME_ELAPSED_EXT: number } | null = null;
  private query: WebGLQuery | null = null;
  private open = false;
  private perfSum = 0;
  private perfN = 0;

  onHud: Hud = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.boil = opts.boil && !opts.reducedMotion;
    const r = new WebGLRenderer({
      canvas,
      antialias: false,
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
    if (opts.perf) this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    if (this.reduced) this.time = PANELS[COUNT - 1].end;

    for (let i = 0; i < COUNT; i++) {
      this.rects.push(new Vector4());
      this.marks.push(new Vector4());
    }
    this.u = {
      uA: { value: null },
      uB: { value: null },
      uC: { value: null },
      uSrc: { value: null },
      uSrc2: { value: null },
      uRawA: { value: null },
      uRawB: { value: null },
      uDir: { value: new Vector2(1, 0) },
      uPaperHi: { value: null },
      uPerCss: { value: 1 },
      uRes: { value: new Vector2(1, 1) },
      uDpr: { value: 1 },
      uEye: { value: this.eye },
      uRight: { value: this.right },
      uUp: { value: this.up },
      uFwd: { value: this.fwd },
      uTan: { value: new Vector2() },
      uRect: { value: new Vector4() },
      uDrop: { value: new Vector4(0, 1, 1, 0) },
      uPuddle: { value: new Vector4() },
      uBox: { value: new Vector4() },
      uMelt: { value: new Vector4() },
      uShape: { value: new Vector4() },
      uLemon: { value: new Vector4(LEMON.x, LEMON.y, LEMON.z, LEMON.r) },
      uLemonN: {
        value: new Vector4(LEMON.n[0], LEMON.n[1], LEMON.n[2], 0).normalize().setW(LEMON.half),
      },
      uSun: { value: new Vector3(SUN[0], SUN[1], SUN[2]).normalize() },
      uYaw: { value: YAW_RAD },
      uOne: { value: 1 },
      uNoise: { value: this.noise },
      uSeed: { value: 0 },
      uLine: { value: opts.line ? 1 : 0 },
      uGran: { value: 0.9 },
      uEdge: { value: 0.6 }, // change edge darkening here
      uGScale: { value: G_SCALE },
      uMargin: { value: -100 },
      uPanel: { value: this.rects },
      uPaint: { value: this.paint },
      uMark: { value: this.marks },
      uClear: { value: 0 },
    };
    if (import.meta.env.DEV && opts.tune) this.tune(opts.tune);

    const tri = new BufferGeometry();
    tri.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    this.quad = new Mesh(tri);
    this.quad.frustumCulled = false;
    this.pass = {
      paper: this.mat(PAPER_FS),
      gbuf: this.mat(GBUF_FS),
      blur: this.mat(BLUR_FS),
      show: this.mat(SHOW_FS),
    };
    this.gbuf = rt(1, 1, 3);
    this.blurA = rt(1, 1, 2);
    this.blurB = rt(1, 1, 2);
    this.paperHi = rt(1, 1);

    // WARM UP
    // the scene shader compiles in parallel; the empty page boils meanwhile
    const probe = new Mesh(tri, this.pass.gbuf);
    probe.frustumCulled = false;
    r.compileAsync(probe, this.camera)
      .then(() => {
        this.ready = true;
        this.wake();
      })
      .catch(() => this.onFail());
  }

  private tune(spec: string) {
    for (const kv of spec.split(",")) {
      const [k, v] = kv.split("=");
      const u = this.u[k];
      if (k === "t") this.time = Number(v);
      else if (u && typeof u.value === "number") u.value = Number(v);
    }
  }

  private mat(fs: string) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: PREC + QUAD_VS,
      fragmentShader: PREC + fs,
      uniforms: this.u,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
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
    this.wake();
  }

  visibility(on: boolean) {
    this.visible = on;
    this.last = 0;
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
  }

  // TAP
  // replay the tapped panel and read on from there
  press(x: number, y: number) {
    const cy = this.h - y;
    for (let i = 0; i < COUNT; i++) {
      const r = this.rects[i];
      if (x >= r.x && x <= r.x + r.z && cy >= r.y && cy <= r.y + r.w) {
        this.time = PANELS[i].start;
        for (let j = i; j < COUNT; j++) this.stale[j] = true;
        this.wake();
        return;
      }
    }
  }

  move(_x: number, _y: number) {}
  lift() {}
  leave() {}

  keydown(_key: string) {}

  private wake() {
    if (!this.raf && this.visible && !this.dead) this.raf = raf(this.frame);
  }

  // LOOP
  // the active panel renders every frame; the rest only boil their line at 12 fps
  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    const dt = this.last ? Math.min(MAX_DT_S, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (!this.sized) this.resize();
    if (!this.ready) this.idle += dt;
    else if (!this.reduced) this.time += dt;
    if (this.time >= LOOP_S) {
      this.time -= LOOP_S;
      this.stale.fill(true);
    }
    const T = this.time;

    let active = -1;
    for (let i = 0; i < COUNT; i++) {
      const p = PANELS[i];
      this.paint[i] = clamp((T - p.start) / PAINT_S, 0, 1);
      if (T >= p.start && T < p.end + 0.1) active = i;
    }
    this.u.uClear.value = smooth(LOOP_S - CLEAR_S, LOOP_S - 0.05, T);
    const seed = this.boil ? Math.floor((T + this.idle) * BOIL_FPS) : 0;
    let dirty = !this.drawn || seed !== this.seed || active >= 0 || T > LOOP_S - CLEAR_S;
    this.begin();
    for (let i = 0; i < COUNT; i++) {
      if (this.ready && (i === active || this.stale[i])) {
        this.panel(i, Math.min(T, PANELS[i].end));
        this.stale[i] = false;
        dirty = true;
      }
    }
    if (dirty) {
      this.seed = seed;
      this.u.uSeed.value = seed;
      this.draw();
    }
    this.end();
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    const beat = Math.max(active, 0);
    if (beat !== this.beat) {
      this.beat = beat;
      this.onHud(beat + 1, BEATS[beat]);
    }
    if (!this.reduced || this.query) this.wake();
  };

  // MELT
  // the panel's camera and the melt state at time t
  private panel(i: number, t: number) {
    const u = this.u;
    const p = PANELS[i];
    const x = clamp((t - p.start - LEAD_S) / (p.end - p.start - LEAD_S), 0, 1);
    const m = p.m0 + (p.m1 - p.m0) * (1 - Math.pow(1 - x, 1.4));
    const mc = Math.min(m, 1);
    const hx = H0 * (1 - 0.22 * mc);
    const hy = H0 * (1 - 0.4 * mc);
    const round = Math.min(0.35 + 1.6 * smooth(0, 0.8, mc), 0.5 * Math.min(hx, hy));
    (u.uBox.value as Vector4).set(hx, hy, hx, round);
    (u.uShape.value as Vector4).set(0.07 * mc, 0.12 * mc, 0.35 * mc, 0);
    const settle = smooth(1.4, 2, m);
    const pr = m > 0.02 ? (hx * 1.05 + 4.8 * mc) * (1 - settle) + 6.2 * settle : 0;
    (u.uMelt.value as Vector4).set(m, t, 0, pr);
    (u.uPuddle.value as Vector4).set(
      1.2 * mc * (1 - settle) + 0.4 * settle,
      0.8 * mc * (1 - settle) + 0.9 * settle,
      0,
      0,
    );
    const drop = u.uDrop.value as Vector4;
    if (i === 0) {
      const f = clamp((t - DROP.start) / (DROP.land - DROP.start), 0, 1);
      const h = t < DROP.start ? 60 : DROP.height * (1 - f * f);
      const s = Math.exp(-(t - DROP.land) * 9) * Math.cos((t - DROP.land) * 26);
      const sq = t > DROP.land ? DROP.squash * s * 0.3 : 0;
      drop.set(h, 1 - sq, 1 + sq * 0.6, 0);
    } else drop.set(0, 1, 1, 0);

    // LEMON
    // never scaled: frozen where it was cut, then it comes to rest in the puddle
    const k = smooth(1.2, 1.62, m);
    this.lemonP
      .set(LEMON.x, LEMON.y, LEMON.z)
      .lerp(this.tmp.set(REST.pos[0], REST.pos[1], REST.pos[2]), k);
    this.lemonN
      .set(LEMON.n[0], LEMON.n[1], LEMON.n[2])
      .normalize()
      .lerp(this.tmp.set(REST.n[0], REST.n[1], REST.n[2]).normalize(), k)
      .normalize();
    // RIDE
    // in the drop the slice is frozen in the cube: it falls and squashes with it
    const dr = u.uDrop.value as Vector4;
    const ly = i === 0 ? (this.lemonP.y - hy) * dr.y + hy * dr.y + dr.x : this.lemonP.y;
    (u.uLemon.value as Vector4).set(this.lemonP.x * dr.z, ly, this.lemonP.z * dr.z, LEMON.r);
    (u.uLemonN.value as Vector4).set(this.lemonN.x, this.lemonN.y, this.lemonN.z, LEMON.half);

    this.look(p);
    const r = this.rects[i];
    const tanY = Math.tan(p.fov / 2);
    const tanX = tanY * (r.z / r.w);
    const c = i === COUNT - 1 ? this.lemonP : this.tmp.set(0, hy * 0.8, 0);
    this.tmp.copy(c).sub(this.eye);
    const d = this.tmp.dot(this.fwd);
    this.marks[i].set(
      r.x + ((this.tmp.dot(this.right) / d / tanX) * 0.5 + 0.5) * r.z,
      r.y + ((this.tmp.dot(this.up) / d / tanY) * 0.5 + 0.5) * r.w,
      0,
      0,
    );

    const g = G_SCALE;
    const b = BLEED_PX;
    (u.uRect.value as Vector4).set(r.x * g, r.y * g, r.z * g, r.w * g);
    (u.uTan.value as Vector2).set(tanX, tanY);
    const rr = this.renderer;
    rr.setRenderTarget(this.gbuf);
    rr.setScissorTest(true);
    rr.setScissor(
      Math.floor((r.x - b) * g),
      Math.floor((r.y - b) * g),
      Math.ceil((r.z + 2 * b) * g),
      Math.ceil((r.w + 2 * b) * g),
    );
    this.put(this.pass.gbuf);
    rr.setScissorTest(false);
  }

  private look(p: Panel) {
    const cp = Math.cos(p.pitch);
    this.tmp.set(Math.sin(p.yaw) * cp, Math.sin(p.pitch), Math.cos(p.yaw) * cp);
    this.eye.set(p.target[0], p.target[1], p.target[2]).addScaledVector(this.tmp, p.dist);
    this.fwd.copy(this.tmp).negate();
    this.right.set(-this.fwd.z, 0, this.fwd.x).normalize();
    this.up.crossVectors(this.right, this.fwd);
  }

  private layout() {
    this.u.uMargin.value = layout(this.w, this.h, this.box);
    for (let i = 0; i < COUNT; i++)
      this.rects[i].set(
        this.box[i * 4],
        this.box[i * 4 + 1],
        this.box[i * 4 + 2],
        this.box[i * 4 + 3],
      );
  }

  private resize() {
    const pxr = Math.min(this.dpr, Math.sqrt(MAX_PX / (this.w * this.h)));
    const W = Math.round(this.w * pxr);
    const H = Math.round(this.h * pxr);
    this.renderer.setSize(W, H, false);
    const gw = Math.max(8, Math.round(this.w * G_SCALE));
    const gh = Math.max(8, Math.round(this.h * G_SCALE));
    this.gbuf.setSize(gw, gh);
    this.blurA.setSize(gw, gh);
    this.blurB.setSize(gw, gh);
    this.paperHi.setSize(W, H);
    const u = this.u;
    u.uDpr.value = W / this.w;
    this.layout();
    this.renderer.setRenderTarget(this.gbuf);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();

    u.uPerCss.value = W / this.w;
    (u.uRes.value as Vector2).set(W, H);
    this.renderer.setRenderTarget(this.paperHi);
    this.put(this.pass.paper);
    u.uPaperHi.value = this.paperHi.texture;
    this.stale.fill(true);
    this.sized = true;
  }

  private put(m: RawShaderMaterial) {
    this.quad.material = m;
    m.uniformsNeedUpdate = true;
    this.renderer.render(this.quad, this.camera);
  }

  private draw() {
    const r = this.renderer;
    const u = this.u;
    u.uSrc.value = this.gbuf.textures[0];
    u.uSrc2.value = this.gbuf.textures[1];
    (u.uDir.value as Vector2).set(1, 0);
    r.setRenderTarget(this.blurA);
    this.put(this.pass.blur);
    u.uSrc.value = this.blurA.textures[0];
    u.uSrc2.value = this.blurA.textures[1];
    (u.uDir.value as Vector2).set(0, 1);
    r.setRenderTarget(this.blurB);
    this.put(this.pass.blur);

    u.uA.value = this.blurB.textures[0];
    u.uB.value = this.blurB.textures[1];
    u.uC.value = this.gbuf.textures[2];
    u.uRawA.value = this.gbuf.textures[0];
    u.uRawB.value = this.gbuf.textures[1];
    r.setRenderTarget(null);
    this.put(this.pass.show);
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
    const avg = (this.perfSum / this.perfN).toFixed(2);
    console.info(`ice gpu ${avg} ms, g ${this.gbuf.width}x${this.gbuf.height}`);
    this.perfSum = 0;
    this.perfN = 0;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    if (this.query) this.gl.deleteQuery(this.query);
    this.quad.geometry.dispose();
    this.mats.forEach((m) => m.dispose());
    [this.gbuf, this.blurA, this.blurB, this.paperHi].forEach((t) => t.dispose());
    this.noise.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// NOISE
// 32^3 value noise, trilinear, tiles
function noiseTex() {
  const N = 32;
  const out = new Uint8Array(N * N * N);
  let s = 7;
  for (let i = 0; i < out.length; i++) {
    s = (s * 16807) % 2147483647;
    out[i] = Math.round((s / 2147483647) * 255);
  }
  const t = new Data3DTexture(out, N, N, N);
  t.format = RedFormat;
  t.type = UnsignedByteType;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
