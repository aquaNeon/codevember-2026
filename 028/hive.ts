import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  GLSL3,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RawShaderMaterial,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
} from "three";
import { BUILD, CAM, COMB, GLOW, H, MAX_CELLS, STRIDE, fill, type Cells } from "./comb";
import { CAP_FS, CAP_VS, HONEY_FS, HONEY_VS } from "./honey";
import { BACK_FS, BACK_VS, DOWN_FS, FINAL_FS, QUAD_VS, UP_FS } from "./shaders";
import { CUP_VS, SCATTER_FS, THICK_FS, WAX_FS } from "./wax";

export type Hud = { time: string; cells: string; honey: string };
export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  hold: boolean;
  at: number;
};

const MAX_DPR = 2;
const MAX_DT_S = 0.05;
const MAX_PX = 2.6e6; // change pixel cap here
const SAMPLES = 4;
const SLOW_MS = 26;
const SLOW_FRAMES = 90;
const MIN_SCALE = 0.55;
const KEY_ROWS = 0.6;
const SECTOR_STEPS = 7;
const LEVELS = 4;
const SCATTER = 5;
const SCATTER_DIV = [2, 4, 8, 16, 4];

type U = Record<string, IUniform>;

const raf = (fn: FrameRequestCallback): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id);
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const ease = (a: number, b: number, dt: number, tau: number) =>
  a + (b - a) * (1 - Math.exp(-dt / tau));

export class Hive {
  onHud: (h: Hud) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(30, 1, 1, 60);
  private flat = new OrthographicCamera();
  private scene = new Scene();
  private postScene = new Scene();
  private comb = new Group();
  private cells: Cells;
  private attrs: InstancedBufferAttribute[] = [];
  private geos: BufferGeometry[] = [];
  private inst: InstancedBufferGeometry[] = [];
  private mats: RawShaderMaterial[] = [];
  private quad: Mesh;
  private down: RawShaderMaterial;
  private up: RawShaderMaterial;
  private final: RawShaderMaterial;
  private main: WebGLRenderTarget;
  private thick: WebGLRenderTarget;
  private scat: WebGLRenderTarget[] = [];
  private thickScene = new Scene();
  private thickComb = new Group();
  private scatter: RawShaderMaterial;
  private res = new Vector2(1, 1);
  private half = new Vector2(1, 1);
  private chain: WebGLRenderTarget[] = [];
  private blur: WebGLRenderTarget[] = [];

  private light = new Vector3();
  private spot = new Vector3();
  private glow = 0;
  private px = 0;
  private py = 0;
  private lampNdc = new Vector3();
  private u: U;
  private fu: U;

  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private drawn = false;
  private dead = false;
  private compiled = false;
  private reduced: boolean;
  private hold: boolean;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private scale = 1;
  private slowSum = 0;
  private slowN = 0;
  private base = NaN;

  private rows: number;
  private vRows = 0;
  private sec = 0;
  private lx = GLOW.home[0];
  private ly = GLOW.home[1];
  private aimX = 0;
  private aimY = 0;
  private aiming = false;
  private yaw = 0;
  private pitch = 0;
  private yawTo = 0;
  private pitchTo = 0;
  private pressed = false;
  private touch = false;
  private downX = 0;
  private downY = 0;
  private downYaw = 0;
  private downPitch = 0;
  private lastY = 0;
  private hudDay = -1;
  private hudHour = -1;
  private hudCells = -1;
  private hudGrams = -1;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.hold = opts.hold;
    this.rows = Math.max(0, opts.at);
    const r = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!opts.forceGl && software(r.getContext())) {
      r.dispose();
      r.forceContextLoss();
      throw new Error("software gl");
    }
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.autoClear = false;
    r.setPixelRatio(1);
    this.renderer = r;

    // TARGETS
    const opt = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter };
    this.main = new WebGLRenderTarget(1, 1, { ...opt, samples: SAMPLES });
    const target = () => new WebGLRenderTarget(1, 1, { ...opt, depthBuffer: false });
    this.thick = target();
    for (let i = 0; i < SCATTER; i++) this.scat.push(target());
    for (let i = 0; i < LEVELS; i++) {
      this.chain.push(target());
      if (i < LEVELS - 1) this.blur.push(target());
    }

    this.u = {
      uLight: { value: this.light },
      uLift: { value: this.spot },
      uEdgeY: { value: COMB.edgeY },
      uTall: { value: 0 },
      uSec: { value: 0 },
      uThick: { value: this.thick.texture },
      uScat: { value: this.scat[SCATTER - 1].texture },
      uRes: { value: this.res },
      uHalf: { value: this.half },
    };

    // CELLS
    const f = () => new Float32Array(MAX_CELLS * STRIDE);
    this.cells = { a: f(), c0: f(), c1: f(), c2: f(), k: f(), j0: f(), j1: f() };
    for (const key of ["a", "c0", "c1", "c2", "k", "j0", "j1"] as const) {
      const a = new InstancedBufferAttribute(this.cells[key], STRIDE);
      a.setUsage(DynamicDrawUsage);
      this.attrs.push(a);
    }
    const ring = (n: number, p: number) =>
      Array.from({ length: n + 1 }, (_, i) => 1 - Math.pow(1 - i / n, p));
    const frame = this.cell(rings(0, [5, 5]), 1);
    const floor = this.cell([-2, ...rings(2, [5, 4])], 1);
    const disc = this.cell(ring(6, 1.6), 0);

    // SCENE
    const back = new PlaneGeometry(60, 40);
    this.geos.push(back);
    const wall = new Mesh(back, this.mat(BACK_VS, BACK_FS));
    wall.position.z = COMB.backZ;
    this.scene.add(wall);
    const add = (g: BufferGeometry, m: RawShaderMaterial, order: number, to: Group) => {
      const mesh = new Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      to.add(mesh);
    };
    const film = { depthTest: true, transparent: true, ...over() };
    const solid = { ...film, depthWrite: true };
    add(floor, this.mat(CUP_VS, WAX_FS, film), 1, this.comb);
    add(frame, this.mat(CUP_VS, WAX_FS, solid), 2, this.comb);
    add(disc, this.mat(HONEY_VS, HONEY_FS, solid), 3, this.comb);
    add(disc, this.mat(CAP_VS, CAP_FS, film), 4, this.comb);
    this.scene.add(this.comb);

    // THICKNESS
    // half res thickness, then transmitted light blurred over the scattering distance
    const sum = this.mat(CUP_VS, THICK_FS, adds());
    add(floor, sum, 0, this.thickComb);
    add(frame, sum, 0, this.thickComb);
    this.thickScene.add(this.thickComb);
    this.scatter = this.mat(QUAD_VS, SCATTER_FS);

    // POST
    // one triangle, the material swaps per pass
    const tri = new BufferGeometry();
    tri.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.geos.push(tri);
    const tex = () => ({ value: null as unknown });
    this.down = this.mat(
      QUAD_VS,
      DOWN_FS,
      {},
      { uTex: tex(), uTexel: { value: new Vector2() }, uKnee: { value: 0 } },
    );
    this.up = this.mat(
      QUAD_VS,
      UP_FS,
      {},
      { uTex: tex(), uAdd: tex(), uTexel: { value: new Vector2() } },
    );
    this.fu = {
      uTex: { value: this.main.texture },
      uBloom: { value: this.blur[0].texture },
      uRays: { value: this.blur[0].texture },
      uLampUv: { value: new Vector2() },
      uAspect: { value: new Vector2(1, 1) },
    };
    this.final = this.mat(QUAD_VS, FINAL_FS, {}, this.fu);
    this.quad = new Mesh(tri, this.down);
    this.quad.frustumCulled = false;
    this.postScene.add(this.quad);

    // COMPILE
    const ready = [
      r.compileAsync(this.scene, this.camera),
      r.compileAsync(this.thickScene, this.camera),
    ];
    for (const m of [this.down, this.up, this.final, this.scatter]) {
      this.quad.material = m;
      ready.push(r.compileAsync(this.postScene, this.flat));
    }
    Promise.all(ready).then(
      () => {
        this.compiled = true;
        this.wake();
      },
      () => {
        this.dispose();
        this.onFail();
      },
    );
  }

  private mat(vs: string, fs: string, over = {}, uniforms: U = this.u) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vs,
      fragmentShader: fs,
      uniforms,
      side: DoubleSide,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      ...over,
    });
    this.mats.push(m);
    return m;
  }

  // TEMPLATE
  // x sector, y ring parameter, z set on the last ring of a group
  private cell(rings: number[], flag: number) {
    const g = new InstancedBufferGeometry();
    const n = 6 * SECTOR_STEPS;
    const pos = new Float32Array(rings.length * (n + 1) * 3);
    let k = 0;
    for (const q of rings)
      for (let i = 0; i <= n; i++) {
        pos[k++] = i === n ? 0 : i / SECTOR_STEPS;
        pos[k++] = q;
        pos[k++] = flag && q > Math.abs(rings[0]) && Number.isInteger(q) ? 1 : 0;
      }
    const idx: number[] = [];
    for (let r = 0; r < rings.length - 1; r++)
      for (let i = 0; i < n; i++) {
        const a = r * (n + 1) + i;
        const b = a + n + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setIndex(idx);
    ["aA", "aC0", "aC1", "aC2", "aK", "aJ0", "aJ1"].forEach((name, i) =>
      g.setAttribute(name, this.attrs[i]),
    );
    g.instanceCount = 0;
    this.geos.push(g);
    this.inst.push(g);
    return g;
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
    this.wake();
  }

  press(x: number, y: number, touch: boolean) {
    this.pressed = true;
    this.touch = touch;
    this.downX = x;
    this.downY = y;
    this.lastY = y;
    this.downYaw = this.yawTo;
    this.downPitch = this.pitchTo;
    if (touch) this.aim(x, y);
    this.wake();
  }

  move(x: number, y: number) {
    if (!this.pressed || this.touch) this.aim(x, y);
    if (this.pressed) {
      const t = CAM.tiltRad;
      this.yawTo = clamp(this.downYaw + (x - this.downX) * CAM.radPerPx, -t, t);
      if (this.touch) this.wheel((this.lastY - y) * 1.6);
      else this.pitchTo = clamp(this.downPitch - (y - this.downY) * CAM.radPerPx, -t, t);
      this.lastY = y;
    }
    this.wake();
  }

  lift() {
    this.pressed = false;
    if (this.touch) this.aiming = false;
    this.wake();
  }

  leave() {
    this.aiming = false;
    this.wake();
  }

  wheel(px: number) {
    const max = BUILD.maxRowsPerS;
    if (this.reduced) this.rows = Math.max(0, this.rows + px * BUILD.rowsPerPx);
    else this.vRows = clamp(this.vRows + px * BUILD.rowsPerPx * 2.2, -max, max);
    this.wake();
  }

  key(key: string) {
    const dir = key === "ArrowUp" || key === "PageUp" ? -1 : 1;
    this.wheel((dir * KEY_ROWS) / BUILD.rowsPerPx / 2.2);
  }

  private span() {
    return this.w < this.h ? CAM.spanTall : CAM.spanWide;
  }

  private aim(x: number, y: number) {
    const k = this.span() / Math.min(this.w, this.h);
    this.aimX = (x - this.w / 2) * k;
    this.aimY = -(y - this.h / 2) * k;
    this.aiming = true;
  }

  // LOOP
  private wake() {
    if (!this.raf && this.visible && !this.dead && this.compiled) this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    const gap = this.last ? now - this.last : 0;
    const dt = Math.min(MAX_DT_S, Math.max(0, gap) / 1000);
    if (gap && this.drawn) this.measure(gap);
    this.last = now;
    if (!this.sized) this.resize();
    const moving = this.step(dt);
    this.draw();
    this.emit();
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    if (moving) this.wake();
    else this.last = 0;
  };

  // QUALITY
  private measure(ms: number) {
    if (this.scale <= MIN_SCALE || ms > 200) return;
    this.slowSum += ms;
    if (++this.slowN < SLOW_FRAMES) return;
    if (this.slowSum / this.slowN > SLOW_MS) {
      this.scale = Math.max(MIN_SCALE, this.scale * 0.8);
      this.sized = false;
    }
    this.slowSum = 0;
    this.slowN = 0;
  }

  private step(dt: number) {
    const still = this.reduced || this.hold;
    let moving = !still || this.pressed;
    this.vRows *= Math.exp(-dt / BUILD.tauS);
    if (Math.abs(this.vRows) < 1e-4) this.vRows = 0;
    else moving = true;
    this.rows = Math.max(0, this.rows + ((still ? 0 : 1 / BUILD.rowS) + this.vRows) * dt);
    if (!still) this.sec += dt;

    const home = this.w < this.h ? GLOW.homeTall : GLOW.home;
    let x = home[0];
    let y = home[1];
    if (this.aiming) {
      x += (this.aimX - x) * GLOW.lean;
      y += (this.aimY - y) * GLOW.lean;
    }
    const jump = !dt && !this.drawn;
    this.lx = jump ? x : ease(this.lx, x, dt, GLOW.tauS);
    this.ly = jump ? y : ease(this.ly, y, dt, GLOW.tauS);
    if (this.follow(dt)) moving = true;
    if (Math.abs(this.lx - x) + Math.abs(this.ly - y) > 1e-3) moving = true;
    if (!this.pressed) {
      this.yawTo = ease(this.yawTo, 0, dt, CAM.backS);
      this.pitchTo = ease(this.pitchTo, 0, dt, CAM.backS);
    }
    this.yaw = ease(this.yaw, this.yawTo, dt, CAM.tauS);
    this.pitch = ease(this.pitch, this.pitchTo, dt, CAM.tauS);
    if (Math.abs(this.yaw) + Math.abs(this.pitch) > 1e-4) moving = true;
    return moving;
  }

  // LIFT
  // where the pointer is, faded in and out
  private follow(dt: number) {
    const to = this.aiming ? GLOW.lift : 0;
    if (this.aiming) {
      const snap = this.glow < 1e-3;
      this.px = snap ? this.aimX : ease(this.px, this.aimX, dt, GLOW.tauS);
      this.py = snap ? this.aimY : ease(this.py, this.aimY, dt, GLOW.tauS);
    }
    this.glow = ease(this.glow, to, dt, GLOW.fadeS);
    const done = Math.abs(this.glow - to) < 1e-3;
    if (done) this.glow = to;
    const gap = this.aiming ? Math.abs(this.px - this.aimX) + Math.abs(this.py - this.aimY) : 0;
    return !done || gap > 1e-3;
  }

  private draw() {
    const r = this.renderer;
    const base = Math.floor(this.rows);
    if (base !== this.base) this.build(base);
    const y = H * (this.rows - base);
    this.comb.position.y = y;
    this.thickComb.position.y = y;
    this.u.uSec.value = this.sec;

    // CAMERA
    const yaw = CAM.yaw + this.yaw;
    const pitch = CAM.pitch + this.pitch;
    const c = this.camera;
    c.position.set(
      -Math.sin(yaw) * Math.cos(pitch) * CAM.dist,
      -Math.sin(pitch) * CAM.dist * -1,
      Math.cos(yaw) * Math.cos(pitch) * CAM.dist - 0.6,
    );
    c.lookAt(0, 0, -0.6);
    c.updateMatrixWorld();
    this.light.set(this.lx, this.ly, GLOW.z);
    this.spot.set(this.px, this.py, this.glow);
    this.lampNdc.set(this.lx, this.ly, -COMB.depth).project(c);
    (this.fu.uLampUv.value as Vector2).set(this.lampNdc.x * 0.5 + 0.5, this.lampNdc.y * 0.5 + 0.5);

    // PASSES
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.thick);
    r.clear(true, false, false);
    r.render(this.thickScene, c);
    const s = this.scat;
    this.pass(this.scatter, s[0]);
    for (let i = 0; i < 3; i++) this.shrink(s[i], s[i + 1], 0);
    this.grow(s[3], s[2], s[4]);
    r.setRenderTarget(this.main);
    r.clear(true, true, false);
    r.render(this.scene, c);
    let src = this.main;
    for (let i = 0; i < LEVELS; i++) {
      this.shrink(src, this.chain[i], i ? 0 : 1);
      src = this.chain[i];
    }
    for (let i = LEVELS - 2; i >= 0; i--) {
      this.grow(src, this.chain[i], this.blur[i]);
      src = this.blur[i];
    }
    this.pass(this.final, null);
  }

  private shrink(from: WebGLRenderTarget, to: WebGLRenderTarget, knee: number) {
    const u = this.down.uniforms;
    u.uTex.value = from.texture;
    u.uKnee.value = knee;
    (u.uTexel.value as Vector2).set(1 / from.width, 1 / from.height);
    this.pass(this.down, to);
  }

  private grow(from: WebGLRenderTarget, add: WebGLRenderTarget, to: WebGLRenderTarget) {
    const u = this.up.uniforms;
    u.uTex.value = from.texture;
    u.uAdd.value = add.texture;
    (u.uTexel.value as Vector2).set(0.5 / from.width, 0.5 / from.height);
    this.pass(this.up, to);
  }

  private pass(m: RawShaderMaterial, to: WebGLRenderTarget | null) {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.postScene, this.flat);
  }

  // BUILD
  // the cell window follows the rows; attributes change once per row
  private build(base: number) {
    this.base = base;
    const k = this.span() / Math.min(this.w, this.h) / 2;
    const hw = this.w * k + 1.6;
    const hh = this.h * k + 1.4;
    const n = fill(this.cells, base, -hw, hw, (this.u.uEdgeY.value as number) - 3, hh);
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * STRIDE);
      a.needsUpdate = true;
    }
    for (const g of this.inst) g.instanceCount = n;
  }

  // RESIZE
  // right before a draw, since resizing clears the canvas
  private resize() {
    let k = this.dpr * this.scale;
    const px = this.w * this.h * k * k;
    if (px > MAX_PX) k *= Math.sqrt(MAX_PX / px);
    const w = Math.max(1, Math.round(this.w * k));
    const h = Math.max(1, Math.round(this.h * k));
    this.renderer.setSize(w, h, false);
    this.main.setSize(w, h);
    this.res.set(w, h);
    this.thick.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.scat.forEach((t, i) =>
      t.setSize(Math.ceil(w / SCATTER_DIV[i]), Math.ceil(h / SCATTER_DIV[i])),
    );
    for (let i = 0; i < LEVELS; i++) {
      const d = 4 << i;
      this.chain[i].setSize(Math.ceil(w / d), Math.ceil(h / d));
      if (i < LEVELS - 1) this.blur[i].setSize(Math.ceil(w / d), Math.ceil(h / d));
    }
    const m = Math.min(w, h);
    const tall = w < h;
    const half = (tall ? CAM.spanTall : CAM.spanWide) / 2;
    this.half.set((half * w) / m, (half * h) / m);
    (this.fu.uAspect.value as Vector2).set(w / m, h / m);
    const k1 = clamp((h / w - 1) / 0.7, 0, 1);
    this.u.uEdgeY.value = COMB.edgeY + (COMB.edgeYTall - COMB.edgeY) * k1;
    this.u.uTall.value = k1;
    this.camera.aspect = w / h;
    this.camera.fov =
      (Math.atan(((h / m) * (tall ? CAM.spanTall : CAM.spanWide)) / 2 / CAM.dist) * 360) / Math.PI;
    this.camera.updateProjectionMatrix();
    this.base = NaN;
    this.sized = true;
  }

  // HUD
  private emit() {
    const hours = 6 + this.rows * BUILD.hoursPerRow;
    const day = Math.floor(hours / 24) + 1;
    const hour = Math.floor(hours % 24);
    const cells = Math.floor(BUILD.startCells + this.rows * BUILD.cellsPerRow);
    const grams = Math.floor(BUILD.startGrams + this.rows * BUILD.gramsPerRow);
    if (
      day === this.hudDay &&
      hour === this.hudHour &&
      cells === this.hudCells &&
      grams === this.hudGrams
    )
      return;
    this.hudDay = day;
    this.hudHour = hour;
    this.hudCells = cells;
    this.hudGrams = grams;
    this.onHud({
      time: `Day ${day}, ${String(hour).padStart(2, "0")}:00`,
      cells: cells.toLocaleString("en-US"),
      honey: `${grams} g`,
    });
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.main.dispose();
    this.thick.dispose();
    for (const t of this.scat) t.dispose();
    for (const t of this.chain) t.dispose();
    for (const t of this.blur) t.dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }
}

// RINGS
// bead 0..1, wall 1..2, fillet 2..3, floor 3..4
function rings(from: number, steps: number[]) {
  const out = [from];
  steps.forEach((n, g) => {
    for (let i = 1; i <= n; i++) out.push(from + g + i / n);
  });
  return out;
}

function over() {
  return {
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  };
}

function adds() {
  return {
    transparent: true,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
  };
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
