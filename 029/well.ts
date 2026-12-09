import {
  Color,
  GLSL3,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FULL_VS, POST_FS, WELL_FS } from "./shaders";

export type Hud = { world: string; beyond: string; light: boolean };
export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  hold: boolean;
  at: number;
  small: boolean;
};

type World = {
  name: string;
  bg: number;
  line: number;
  accent: number;
  bead: number;
  print: boolean;
};

// WORLDS
// add a row to add a world; light backgrounds read best with print: true
const WORLDS: World[] = [
  {
    name: "Night, chalk",
    bg: 0x030305,
    line: 0xede6d6,
    accent: 0xff8f2e,
    bead: 0xbfeeff,
    print: false,
  },
  {
    name: "Paper, ink",
    bg: 0xede7d9,
    line: 0x121219,
    accent: 0xdb331a,
    bead: 0x14389e,
    print: true,
  },
  {
    name: "Deep, rose",
    bg: 0x08122e,
    line: 0xf3e9d8,
    accent: 0xff5d8f,
    bead: 0x6fe3d2,
    print: false,
  },
  {
    name: "Clay, cream",
    bg: 0xc9552f,
    line: 0xf6ead6,
    accent: 0x15131a,
    bead: 0xffd27a,
    print: true,
  },
  {
    name: "Moss, gold",
    bg: 0x0b2019,
    line: 0xd9f0dc,
    accent: 0xf2b53a,
    bead: 0xff7a5c,
    print: false,
  },
  {
    name: "Blush, navy",
    bg: 0xf1d6d0,
    line: 0x14204f,
    accent: 0xf2632a,
    bead: 0x1f7a6b,
    print: true,
  },
  {
    name: "Plum, lime",
    bg: 0x1a0b24,
    line: 0xf0e4ef,
    accent: 0xc8f04a,
    bead: 0xff9ad5,
    print: false,
  },
  {
    name: "Mustard, ink",
    bg: 0xe2aa30,
    line: 0x16141a,
    accent: 0xf7f1e3,
    bead: 0xb3261e,
    print: true,
  },
];
const CELLS = [0.5, 0.5, 0.4, 0.62, 0.5, 0.45]; // change mesh sizes here

const MAX_DPR = 2;
const MAX_PX = 3.2e6; // change pixel budget here
const SMALL_PX = 0.8e6; // change phone pixel budget here
const MAX_DT_S = 0.05;
const PERIOD_S = 13; // change time per world here
const RUSH = 3.5; // change click speed-up here
const FALL = 3.4; // change how much faster it moves at the ends than in the middle here
const TOP_Y = 16; // change the height a world opens at here
const END_Y = -3.0;
const FAR_R = 8.5; // change how far out a world opens here
const AXIS_BY = 0.88;
const AIM_Y = -2.2; // change where on the axis the camera looks here
const TURN = 0.6; // change the slow orbit here
const SWIRL = 1.7; // change how hard the hole pulls the orbit round here
const IRIS_END = 0.1; // change how long a world takes to open here
const LOOK_YAW = 0.7;
const LOOK_PITCH = 0.12;
const LOOK_TAU_S = 0.4;
const PACE_TAU_S = 0.5; // change how softly speed changes here
const FLOAT = 0.16; // change the idle float here

const raf = (fn: FrameRequestCallback): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id);
const smooth = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * u * (u * (u * 6 - 15) + 10);
};

export class Well {
  onHud: (h: Hud) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: Mesh<PlaneGeometry, RawShaderMaterial>;
  private post: Mesh<PlaneGeometry, RawShaderMaterial>;
  private target = new WebGLRenderTarget(2, 2, { depthBuffer: false });
  private res = new Vector2(1, 1);
  private time = { value: 0 };
  private ro = new Vector3();
  private rt = new Vector3();
  private up = new Vector3();
  private fw = new Vector3();
  private back = new Vector3();
  private bg = new Color();
  private line = new Color();
  private accent = new Color();
  private bead = new Color();
  private print = { value: 0 };
  private seed = { value: 0 };
  private cell = { value: 0.5 };
  private iris = { value: 9 };
  private warp = { value: 0 };

  private world = 0;
  private phase = 0.45;
  private pace = 1;
  private rush = false;
  private lookX = 0;
  private lookY = 0;
  private aimX = 0;
  private aimY = 0;
  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private drawn = false;
  private dead = false;
  private reduced: boolean;
  private hold: boolean;
  private budget: number;
  private linked = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private hud = -1;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.hold = opts.hold;
    this.budget = opts.small ? SMALL_PX : MAX_PX;
    if (opts.at) {
      this.world = Math.floor(opts.at);
      this.phase = opts.at - Math.floor(opts.at);
    }
    this.dress();
    const r = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    const gl = r.getContext() as WebGL2RenderingContext;
    if (!opts.forceGl && software(gl)) {
      r.dispose();
      r.forceContextLoss();
      throw new Error("software gl");
    }
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.autoClear = false;
    r.setPixelRatio(1);
    this.renderer = r;

    const mat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: FULL_VS,
      fragmentShader: WELL_FS,
      uniforms: {
        uRes: { value: this.res },
        uTime: this.time,
        uRo: { value: this.ro },
        uRt: { value: this.rt },
        uUp: { value: this.up },
        uFw: { value: this.fw },
        uBg: { value: this.bg },
        uLine: { value: this.line },
        uAccent: { value: this.accent },
        uBead: { value: this.bead },
        uPrint: this.print,
        uSeed: this.seed,
        uCell: this.cell,
        uIris: this.iris,
        uWarp: this.warp,
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), mat);
    this.quad.frustumCulled = false;
    const post = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: FULL_VS,
      fragmentShader: POST_FS,
      uniforms: {
        uMap: { value: this.target.texture },
        uRes: { value: this.res },
        uTime: this.time,
      },
      depthTest: false,
      depthWrite: false,
    });
    this.post = new Mesh(this.quad.geometry, post);
    this.post.frustumCulled = false;
  }

  size(w: number, h: number, dpr: number) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = Math.min(dpr, MAX_DPR);
    this.sized = false;
    this.wake();
  }

  visibility(on: boolean) {
    this.visible = on;
    this.last = 0;
    if (on) this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.wake();
  }

  press() {
    this.rush = true;
    this.wake();
  }

  move(x: number, y: number) {
    this.aimX = Math.min(1, Math.max(-1, (x / this.w) * 2 - 1));
    this.aimY = Math.min(1, Math.max(-1, 1 - (y / this.h) * 2));
    this.wake();
  }

  lift() {}

  leave() {
    this.aimX = 0;
    this.aimY = 0;
    this.wake();
  }

  key() {
    this.press();
  }

  dispose() {
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    this.quad.material.dispose();
    this.post.material.dispose();
    this.target.dispose();
    this.quad.geometry.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // DRESS
  // the palette cycles; seed and mesh size keep drifting, so no two visits match
  private dress() {
    const n = this.world;
    const wd = WORLDS[n % WORLDS.length];
    this.bg.setHex(wd.bg, "");
    this.line.setHex(wd.line, "");
    this.accent.setHex(wd.accent, "");
    this.bead.setHex(wd.bead, "");
    this.print.value = wd.print ? 1 : 0;
    this.seed.value = (n * 7.31) % 97;
    this.cell.value = CELLS[n % CELLS.length];
  }

  // LOOP
  // host.ts feeds visibility from IntersectionObserver and visibilitychange
  private wake() {
    if (!this.raf && this.visible && !this.dead) this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    try {
      if (!this.sized) this.resize();
      const dt = this.last ? Math.min(MAX_DT_S, (now - this.last) / 1000) : 0;
      this.last = now;
      const still = this.reduced || this.hold;
      if (!still) {
        this.time.value += dt;
        const goal = this.rush ? RUSH : 1;
        this.pace += (goal - this.pace) * (1 - Math.exp(-dt / PACE_TAU_S));
        // HANG
        // quick at both ends, slow in the middle, with no seam between
        const low = 1 - Math.sin(Math.PI * this.phase);
        this.phase += (dt / PERIOD_S) * (1 + FALL * low * low) * this.pace;
        if (this.phase >= 1) {
          // CROSSING
          // the screen is all hole here, so the next world can be dressed unseen
          this.phase -= 1;
          this.world += 1;
          this.rush = false;
          this.dress();
        }
      }
      const k = 1 - Math.exp(-dt / LOOK_TAU_S);
      this.lookX += (this.aimX - this.lookX) * k;
      this.lookY += (this.aimY - this.lookY) * k;
      this.pose();
      this.draw();
      const turning = Math.abs(this.aimX - this.lookX) + Math.abs(this.aimY - this.lookY) > 0.002;
      if (!still || turning) this.wake();
      else this.last = 0;
    } catch (e) {
      if (import.meta.env.DEV) console.error(e);
      this.onFail();
    }
  };

  // POSE
  // one fall per world: open high and wide, spiral in over the well, drop down the hole
  private pose() {
    const t = this.phase;
    const u = Math.min(1, t / AXIS_BY);
    const wide = Math.pow(1 - Math.pow(u, 2.2), 1.5);
    const w = this.time.value;
    const sway = FLOAT * wide;
    const a =
      TURN * t + SWIRL * t * t * t + this.lookX * LOOK_YAW * wide + sway * 0.3 * Math.sin(w * 0.23);
    const rho = FAR_R * wide * (1 + sway * 0.3 * Math.sin(w * 0.17 + 1.3));
    const y = TOP_Y + (END_Y - TOP_Y) * t + sway * Math.sin(w * 0.29 + 0.6);
    this.ro.set(rho * Math.sin(a), y, rho * Math.cos(a));
    // AIM
    // at the hole while out wide, straight down once over it
    const drop = 1 + Math.log(1 + Math.exp(2 * (y - AIM_Y - 1))) / 2;
    const pitch = Math.atan2(-drop, rho) + this.lookY * LOOK_PITCH * wide;
    const yaw = a + Math.PI;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    this.fw.set(Math.sin(yaw) * cp, sp, Math.cos(yaw) * cp);
    this.back.copy(this.fw).negate();
    this.rt.set(-Math.cos(yaw), 0, Math.sin(yaw));
    this.up.crossVectors(this.back, this.rt);
    // PASSAGE
    // the world opens from the middle of the dark; streaks cover both ends of the fall
    this.iris.value = t < IRIS_END ? 1.5 * smooth(t / IRIS_END) : 9;
    this.warp.value = 1 - smooth(t / (IRIS_END * 1.4)) + smooth((t - 0.93) / 0.07);
  }

  private resize() {
    let k = this.dpr;
    k *= Math.min(1, Math.sqrt(this.budget / (this.w * this.h * k * k)));
    const w = Math.max(2, Math.round(this.w * k));
    const h = Math.max(2, Math.round(this.h * k));
    this.renderer.setSize(w, h, false);
    this.target.setSize(w, h);
    this.res.set(w, h);
    this.sized = true;
  }

  private draw() {
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.quad, this.flat);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.post, this.flat);
    this.verify();
    if (this.world !== this.hud) {
      this.hud = this.world;
      const here = WORLDS[this.hud % WORLDS.length];
      const next = WORLDS[(this.hud + 1) % WORLDS.length];
      this.onHud({ world: here.name, beyond: next.name, light: here.print });
    }
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
  }

  // LINK CHECK
  // a driver that fails a shader draws nothing, so hand over to the still instead
  private verify() {
    const progs = this.renderer.info.programs;
    if (!progs || progs.length === this.linked) return;
    const gl = this.renderer.getContext();
    for (let i = this.linked; i < progs.length; i++)
      if (!gl.getProgramParameter(progs[i].program as WebGLProgram, gl.LINK_STATUS))
        throw new Error("shader link");
    this.linked = progs.length;
  }
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
