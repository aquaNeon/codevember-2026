import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  GLSL3,
  Matrix3,
  Mesh,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type IUniform,
} from "three";
import { CORE_FS, CORE_VS, INK_FS, INK_VS, POINTS, TEX_W, WIRE_FS, WIRE_VS } from "./shaders";
import { RING, SHAPES } from "./shapes";
import { KNOT_RING, knotAlong, pair, ringAlong } from "./tie";
import { Layout } from "./layout";
import { walk } from "./walk";
import { WIRE } from "./wire";

const MAX_DPR = 2;
const MAX_DT_S = 1 / 20;
const HOLD_S = 4; // change how long a shape stays here
const MORPH_S = 4.4;
const GEN_PER_FRAME = 10;
const PARALLAX_RAD = 0.1; // change pointer parallax here
const PARALLAX_TAU_S = 0.9;
const SWAY_S = 16;

// TIE TIMING
// rest on ring, then knot; with both ties the cycle is one sway, so it loops seamlessly
const TIE_HOLD_S = [4.8, 2.4]; // change ring and knot rest here, keep the sum at SWAY_S minus two morphs

const KNOT_PER_FRAME = 48; // change how many knot wires are laid a frame here
const ALONG_PER_FRAME = 1024;
const CORE_ALONG = 240;
const CORE_ROUND = 20;

export type Look = "ink" | "wire";

// LOOKS
// sRGB for the page, linear for the wire shading
const LOOKS = {
  ink: {
    curves: 2400,
    lite: 1600,
    paper: 0xefe9dc,
    ink: [0.075, 0.065, 0.06],
    opacity: 0.75,
    width: 1.05, // change line weight here, css px
    boil: 0.006,
  },
  wire: {
    sub: 5, // change spline steps between nodes here
    liteSub: 3,
    shell: 0.4, // change fluff depth here
    boil: 0,
  },
};

// PALETTES
// white plus a deep and a mid of one hue, weights as cumulative cut points
export const PALETTES = [
  {
    name: "sage",
    back: 0x6b827b,
    backLin: [0.15, 0.22, 0.2],
    soft: 0,
    floor: [0.1, 0.14, 0.13],
    cols: [
      [0.012, 0.12, 0.08],
      [0.3, 0.82, 0.6],
      [0.88, 0.93, 0.9],
    ],
    mix: [0.36, 0.7],
  },
  {
    name: "blue",
    back: 0xe6e3dc,
    backLin: [0.79, 0.77, 0.72],
    soft: 0,
    floor: [0.45, 0.43, 0.4],
    cols: [
      [0.0, 0.018, 0.13],
      [0.1, 0.48, 1.0],
      [1.0, 1.0, 1.0],
    ],
    mix: [0.36, 0.7],
  },
  {
    name: "ice",
    back: 0xcfe0ea,
    backLin: [0.6, 0.74, 0.82],
    soft: 1,
    floor: [0.0, 0.12, 0.2],
    cols: [
      [0.01, 0.2, 0.32],
      [0.12, 0.5, 0.75],
      [1.0, 1.0, 1.0],
    ],
    mix: [0.14, 0.4],
  },
  {
    name: "blush",
    back: 0xecd8d3,
    backLin: [0.839, 0.687, 0.651],
    soft: 1,
    floor: [0.324, 0.039, 0.066],
    cols: [
      [0.434, 0.068, 0.098],
      [0.784, 0.195, 0.216],
      [1.0, 0.922, 0.888],
    ],
    mix: [0.16, 0.45],
  },
  {
    name: "clay",
    back: 0xe8ddcc,
    backLin: [0.807, 0.723, 0.604],
    soft: 1,
    floor: [0.071, 0.013, 0.005],
    cols: [
      [0.195, 0.03, 0.007],
      [0.687, 0.162, 0.048],
      [0.965, 0.896, 0.791],
    ],
    mix: [0.16, 0.45],
  },
  {
    name: "lilac",
    back: 0xd8d3ea,
    backLin: [0.687, 0.651, 0.823],
    soft: 1,
    floor: [0.017, 0.008, 0.108],
    cols: [
      [0.033, 0.016, 0.195],
      [0.275, 0.188, 0.716],
      [0.939, 0.913, 1.0],
    ],
    mix: [0.16, 0.45],
  },
  {
    name: "night",
    back: 0x14171c,
    backLin: [0.007, 0.009, 0.012],
    soft: 1,
    floor: [0.003, 0.013, 0.012],
    cols: [
      [0.012, 0.159, 0.138],
      [0.791, 0.539, 0.068],
      [0.896, 0.871, 0.791],
    ],
    mix: [0.2, 0.42],
  },
  {
    name: "mint",
    back: 0xd6e9df,
    backLin: [0.672, 0.815, 0.738],
    soft: 1,
    floor: [0.02, 0.124, 0.071],
    cols: [
      [0.047, 0.254, 0.138],
      [0.238, 0.624, 0.402],
      [0.93, 1.0, 0.947],
    ],
    mix: [0.16, 0.45],
  },
];

const SCENE = {
  fovDeg: 26,
  fit: 1.75,
  aimY: 0,
  light: [-0.55, 0.62, 0.56],
  key: [-0.55, 0.7, 0.55],
  rim: [0.7, 0.25, -0.65],
  fill: [0.75, -0.1, 0.65],
};

export type Opts = {
  reduced: boolean;
  lite: boolean;
  look: Look;
  at: number;
  seed: number;
  shape: number;
  pal: number;
};

type U = Record<string, IUniform>;

export class Lines {
  onShown: () => void = () => {};
  onLost: () => void = () => {};

  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(SCENE.fovDeg, 1, 0.1, 30);
  private scene = new Scene();
  private texA: DataTexture;
  private texB: DataTexture;
  private curves: number;
  private u: U;
  private trash: { dispose: () => void }[] = [];
  private cleanups: (() => void)[] = [];
  private model = new Matrix3();
  private eye = new Vector3();
  private res = new Vector2();
  private look: Look;
  private seed: number;

  // CYCLE
  // shape on show, the next one drawn a few curves a frame
  private shape: number;
  private wired: boolean;
  private nodes: number;
  private order: number[];
  private knot: Layout | null = null;
  private qk: Float32Array | null = null;
  private along = 0;
  private next: number;
  private made = 0;
  private cycle = 0;
  private time = 0;

  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private shown = false;
  private compiled = false;
  private dead = false;
  private reduced: boolean;
  private rect = { width: 1, height: 1, dpr: 1 };
  private aim = { x: 0, y: 0, tx: 0, ty: 0 };

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reduced;
    this.look = opts.look;
    this.seed = opts.seed || 4;
    const look = LOOKS[opts.look];
    const pal = PALETTES[((opts.pal % PALETTES.length) + PALETTES.length) % PALETTES.length];
    const r = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.setPixelRatio(1);
    r.setClearColor(opts.look === "wire" ? pal.back : LOOKS.ink.paper, 1);
    this.renderer = r;

    // CURVES
    // ink walks 64 points a line here; wires are laid with fewer, splined in the shader
    this.wired = opts.look === "wire";
    const strands = opts.lite ? WIRE.lite : WIRE.curves;
    const C = this.wired
      ? Math.round(strands)
      : Math.round((opts.lite ? LOOKS.ink.lite : LOOKS.ink.curves) / 8) * 8;
    this.curves = C;
    this.nodes = this.wired ? WIRE.points : POINTS;
    const rows = Math.ceil((C * this.nodes) / TEX_W);
    const tex = () => {
      const t = new DataTexture(
        new Float32Array(TEX_W * rows * 2 * 4),
        TEX_W,
        rows * 2,
        RGBAFormat,
        FloatType,
      );
      t.minFilter = NearestFilter;
      t.magFilter = NearestFilter;
      return this.keep(t);
    };
    this.texA = tex();
    this.texB = tex();
    this.order = this.wired ? [0, 1] : SHAPES.map((_, i) => i);
    this.shape = this.order[Math.abs(opts.shape) % this.order.length];
    this.next = this.step(this.shape);
    if (!this.wired) {
      walk(
        SHAPES[this.shape],
        C,
        this.seed * 31 + this.shape,
        this.texA.image.data as Float32Array,
        0,
        C,
      );
      this.texA.needsUpdate = true;
    }
    if (opts.reduced && !this.wired) {
      this.texB.image.data?.set(this.texA.image.data as Float32Array);
      this.texB.needsUpdate = true;
      this.made = C;
    }
    this.time = Math.max(0, opts.at);
    this.cycle = this.time % (HOLD_S + MORPH_S);

    // UNIFORMS
    const v3 = (a: number[]) => new Vector3(a[0], a[1], a[2]);
    this.u = {
      uA: { value: this.texA },
      uB: { value: this.texB },
      uRows: { value: rows },
      uMorph: { value: 0 },
      uModel: { value: this.model },
      uEye: { value: this.eye },
      uTime: { value: 0 },
      uBoil: { value: opts.reduced ? 0 : look.boil },
      uShell: { value: opts.look === "wire" ? LOOKS.wire.shell : 0 },
      uShells: { value: new Vector2(SHAPES[this.shape].shell, SHAPES[this.next].shell) },
      uKey: { value: v3(SCENE.key).normalize() },
      uRim: { value: v3(SCENE.rim).normalize() },
      uFill: { value: v3(SCENE.fill).normalize() },
      uLight: { value: v3(SCENE.light).normalize() },
      uRes: { value: this.res },
      uWidth: { value: 1 },
      uInk: { value: v3(LOOKS.ink.ink) },
      uOpacity: { value: LOOKS.ink.opacity },
      uRadius: { value: WIRE.radius },
      uPx: { value: 0.001 },
      uCols: { value: pal.cols.map(v3) },
      uMix: { value: new Vector2(pal.mix[0], pal.mix[1]) },
      uFloor: { value: v3(pal.floor) },
      uBack: { value: v3(pal.backLin) },
      uSoft: { value: pal.soft },
      uFrom: { value: this.shape },
      uDepth: { value: LOOKS.wire.shell * RING.shell + 0.04 },
    };

    // STRIPS
    // two vertices per step: curve, position along it, side; wires step between nodes
    const sub = opts.look === "wire" ? (opts.lite ? LOOKS.wire.liteSub : LOOKS.wire.sub) : 1;
    const steps = (this.nodes - 1) * sub + 1;
    const verts = new Float32Array(C * steps * 2 * 3);
    const index = new Uint32Array(C * (steps - 1) * 6);
    let o = 0;
    let e = 0;
    for (let c = 0; c < C; c++)
      for (let i = 0; i < steps; i++) {
        const at = Math.min(i / sub, this.nodes - 1.0001);
        verts.set([c, at, -1, c, at, 1], o);
        o += 6;
        if (i === steps - 1) continue;
        const v = (c * steps + i) * 2;
        index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], e);
        e += 6;
      }
    const geo = this.keep(new BufferGeometry());
    geo.setAttribute("position", new BufferAttribute(verts, 3));
    geo.setIndex(new BufferAttribute(index, 1));
    const ink = opts.look === "ink";
    const mat = this.keep(
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: ink ? INK_VS : WIRE_VS,
        fragmentShader: ink ? INK_FS : WIRE_FS,
        uniforms: this.u,
        depthTest: !ink,
        depthWrite: !ink,
        transparent: ink,
        side: DoubleSide,
        ...(ink
          ? {
              blending: CustomBlending,
              blendSrc: OneFactor,
              blendDst: OneMinusSrcAlphaFactor,
            }
          : {}),
      }),
    );
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    if (this.wired) this.core();

    const onLost = (ev: Event) => {
      ev.preventDefault();
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.onLost();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    this.cleanups.push(() => canvas.removeEventListener("webglcontextlost", onLost));

    if (this.wired) {
      const ring = new Layout(RING, C, this.nodes, LOOKS.wire.shell * RING.shell, this.seed * 31);
      ring.grow(C);
      ringAlong(ring.out, this.texA.image.data as Float32Array, C, this.nodes);
      this.knot = new Layout(
        KNOT_RING,
        C,
        this.nodes,
        LOOKS.wire.shell * KNOT_RING.shell,
        this.seed * 31 + 1,
      );
      if (this.shape === 1) {
        this.knot.grow(C);
        while (this.knot) this.knotted();
      }
      this.made = C;
    }
    r.compileAsync(this.scene, this.camera)
      .then(() => {
        if (this.dead) return;
        if (this.wired) {
          this.texA.needsUpdate = true;
          this.texB.needsUpdate = true;
        }
        this.compiled = true;
        this.wake();
      })
      .catch(() => this.onLost());
  }

  // CORE
  // a grid in tube coordinates; the shader bends it with the wires
  private core() {
    const A = CORE_ALONG;
    const R = CORE_ROUND;
    const pos = new Float32Array((A + 1) * (R + 1) * 3);
    const index = new Uint32Array(A * R * 6);
    for (let a = 0; a <= A; a++)
      for (let r = 0; r <= R; r++) {
        const o = (a * (R + 1) + r) * 3;
        pos[o] = a / A;
        pos[o + 1] = (r / R) * Math.PI * 2;
      }
    let e = 0;
    for (let a = 0; a < A; a++)
      for (let r = 0; r < R; r++) {
        const v = a * (R + 1) + r;
        index.set([v, v + R + 1, v + 1, v + 1, v + R + 1, v + R + 2], e);
        e += 6;
      }
    const geo = this.keep(new BufferGeometry());
    geo.setAttribute("position", new BufferAttribute(pos, 3));
    geo.setIndex(new BufferAttribute(index, 1));
    const mat = this.keep(
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: CORE_VS,
        fragmentShader: CORE_FS,
        side: DoubleSide,
        uniforms: {
          uModel: this.u.uModel,
          uKey: this.u.uKey,
          uFloor: this.u.uFloor,
          uMorph: this.u.uMorph,
          uFrom: this.u.uFrom,
          uDepth: this.u.uDepth,
        },
      }),
    );
    const m = new Mesh(geo, mat);
    m.frustumCulled = false;
    this.scene.add(m);
  }

  private step(k: number) {
    return this.order[(this.order.indexOf(k) + 1) % this.order.length];
  }

  private keep<T extends { dispose: () => void }>(x: T) {
    this.trash.push(x);
    return x;
  }

  // HOST
  size(width: number, height: number, dpr: number) {
    this.rect.width = width || 1;
    this.rect.height = height || 1;
    this.rect.dpr = Math.min(dpr || 1, MAX_DPR);
    this.sized = false;
    this.wake();
  }

  show(visible: boolean) {
    this.visible = visible;
    this.last = 0;
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.u.uBoil.value = reduced ? 0 : LOOKS[this.look].boil;
    this.wake();
  }

  point(x: number, y: number) {
    this.aim.tx = Math.max(-1, Math.min(1, x));
    this.aim.ty = Math.max(-1, Math.min(1, y));
    this.wake();
  }

  replay() {
    this.time = 0;
    this.cycle = HOLD_S - 0.8;
    this.wake();
  }

  // CYCLE
  // hold, draw the next shape meanwhile, morph, swap
  private advance(dt: number) {
    const C = this.curves;
    if (this.wired) {
      this.tie(dt);
      return;
    }
    if (this.made < C) {
      const to = Math.min(C, this.made + GEN_PER_FRAME);
      walk(
        SHAPES[this.next],
        C,
        this.seed * 31 + this.next,
        this.texB.image.data as Float32Array,
        this.made,
        to,
      );
      this.made = to;
      if (to === C) this.texB.needsUpdate = true;
    }
    const ready = this.made === C;
    if (this.cycle < HOLD_S || ready) this.cycle += dt;
    if (this.cycle > HOLD_S && !ready) this.cycle = HOLD_S;
    const k = Math.max(0, this.cycle - HOLD_S) / MORPH_S;
    if (k >= 1) {
      const a = this.texA;
      this.texA = this.texB;
      this.texB = a;
      this.u.uA.value = this.texA;
      this.u.uB.value = this.texB;
      this.shape = this.next;
      this.next = this.step(this.next);
      (this.u.uShells.value as Vector2).set(SHAPES[this.shape].shell, SHAPES[this.next].shell);
      this.made = 0;
      this.cycle -= HOLD_S + MORPH_S;
      this.u.uMorph.value = 0;
      return;
    }
    this.u.uMorph.value = k;
  }

  // TIE
  // hold, then the loop ties or unties itself; the wires never leave it
  private tie(dt: number) {
    if (this.knot && this.knot.grow(KNOT_PER_FRAME)) this.knotted();
    this.cycle += dt;
    const hold = TIE_HOLD_S[this.shape];
    if (this.knot) this.cycle = Math.min(this.cycle, hold);
    const k = Math.max(0, this.cycle - hold) / MORPH_S;
    if (k >= 1) {
      this.shape = 1 - this.shape;
      this.u.uFrom.value = this.shape;
      this.cycle -= hold + MORPH_S;
      this.u.uMorph.value = 0;
      return;
    }
    this.u.uMorph.value = k;
  }

  // KNOTTED
  // once laid: into tube coordinates a slice a frame, then each wire paired to its ring wire
  private knotted() {
    const knot = this.knot;
    if (!knot) return;
    const C = this.curves;
    this.qk ??= new Float32Array(C * this.nodes * 4);
    const to = Math.min(C, this.along + ALONG_PER_FRAME);
    knotAlong(knot.out, this.qk, this.nodes, this.along, to);
    this.along = to;
    if (to < C) return;
    pair(
      this.texA.image.data as Float32Array,
      this.qk,
      this.texB.image.data as Float32Array,
      C,
      this.nodes,
    );
    this.texB.needsUpdate = true;
    this.knot = null;
    this.qk = null;
  }

  // LOOP
  private wake() {
    if (!this.raf && this.visible && !this.dead) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead || !this.compiled) return;
    const dt = this.last ? Math.min(MAX_DT_S, Math.max(0, now - this.last) / 1000) : 0;
    this.last = now;
    if (!this.sized) this.resize();
    const still = this.reduced;
    if (!still) {
      this.time += dt;
      this.advance(dt);
    }
    const a = this.aim;
    const k = still ? 1 : 1 - Math.exp(-dt / PARALLAX_TAU_S);
    a.x += (a.tx - a.x) * k;
    a.y += (a.ty - a.y) * k;
    this.u.uTime.value = this.time;
    this.turn();
    this.pose();
    this.renderer.render(this.scene, this.camera);
    if (!this.shown) {
      this.shown = true;
      this.onShown();
    }
    const easing = Math.abs(a.tx - a.x) + Math.abs(a.ty - a.y) > 1e-4;
    if (!still || easing) this.wake();
    else this.last = 0;
  };

  // TURN
  // a slow sway, so the front stays mostly in view
  private turn() {
    const t = this.time;
    const y = 0.55 * Math.sin((t / SWAY_S) * Math.PI * 2) + this.aim.x * PARALLAX_RAD;
    const x = 0.08 * Math.sin((t / SWAY_S) * Math.PI * 2) + this.aim.y * PARALLAX_RAD * 0.5;
    const cy = Math.cos(y);
    const sy = Math.sin(y);
    const cx = Math.cos(x);
    const sx = Math.sin(x);
    this.model.set(cy, sy * sx, sy * cx, 0, cx, -sx, -sy, cy * sx, cy * cx);
  }

  // CAMERA
  private pose() {
    const c = this.camera;
    const { width, height, dpr } = this.rect;
    const aspect = width / height;
    const half = (SCENE.fovDeg * Math.PI) / 360;
    const hf = Math.atan(Math.tan(half) * aspect);
    const dist = SCENE.fit / Math.sin(Math.min(half, hf));
    c.position.set(0, SCENE.aimY + dist * 0.12, dist);
    c.lookAt(0, SCENE.aimY, 0);
    c.updateMatrixWorld();
    this.eye.copy(c.position);
    this.u.uPx.value = (2 * Math.tan(half)) / (height * dpr);
  }

  // RESIZE
  // shape right of the title on wide screens, below it on tall ones
  private resize() {
    const { width, height, dpr } = this.rect;
    const r = this.renderer;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    const canvas = r.domElement;
    if (canvas.width !== w || canvas.height !== h) r.setSize(w, h, false);
    this.res.set(w, h);
    this.u.uWidth.value = LOOKS.ink.width * dpr;
    const c = this.camera;
    c.aspect = width / height;
    const wide = c.aspect > 1.1;
    c.setViewOffset(
      width,
      height,
      wide ? -0.1 * width : 0,
      wide ? 0 : -0.07 * height,
      width,
      height,
    );
    c.updateProjectionMatrix();
    this.sized = true;
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.cleanups.forEach((fn) => fn());
    this.cleanups.length = 0;
    this.trash.forEach((x) => x.dispose());
    this.trash.length = 0;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
