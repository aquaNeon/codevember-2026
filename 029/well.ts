import {
  Color,
  GLSL3,
  AlwaysDepth,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { rocks, stones } from "./rocks";
import { FULL_VS, POST_FS, WELL_FS } from "./shaders";

export type Hud = { world: string; beyond: string; light: boolean };
export type Beat = {
  k: "here" | "fall" | "cross" | "open";
  seed: number;
  light: boolean;
  belt: number;
  saucer: number;
  rays: number;
};
export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  hold: boolean;
  at: number;
  small: boolean;
  show: number;
};

type World = {
  name: string;
  bg: Color;
  line: Color;
  accent: Color;
  bead: Color;
  glow: Color;
  light: boolean;
  seed: number;
  cell: number;
  width: number;
  grid: number;
  fill: number;
  rings: number;
  weight: number;
  bodies: number;
  moons: number;
  look: number;
  stars: number;
  belt: number;
  beltR: number;
  beltW: number;
  beltTilt: number;
  beltKind: number;
  saucer: number;
  rays: number;
};

const HUES = "red amber gold lime green teal cyan blue indigo violet rose coral".split(" ");
const GRIDS = [0, 0, 1, 2, 3]; // change how often each mesh shows here
const FILLS = [0, 0, 1, 2, 3]; // change how often each surface shows here
const RINGS = [0]; // change ring densities here; 0 = none, 3.8 = the old rings

const blank = (): World => ({
  name: "",
  bg: new Color(),
  line: new Color(),
  accent: new Color(),
  bead: new Color(),
  glow: new Color(),
  light: false,
  seed: 0,
  cell: 0.5,
  width: 1.5,
  grid: 0,
  fill: 0,
  rings: 3.8,
  weight: 1,
  bodies: 3,
  moons: 0,
  look: 0,
  stars: 0.1,
  belt: 0,
  beltR: 3.7,
  beltW: 0.9,
  beltTilt: 0.2,
  beltKind: 0,
  saucer: 0,
  rays: 0,
});
const hue = (h: number) => HUES[Math.floor((((h % 1) + 1) % 1) * HUES.length) % HUES.length];

// WORLDS
// every world is drawn from its number; the rules keep line, ground and accent apart
const HSL = { h: 0, s: 0, l: 0 };

// GLOW
// the swirl takes the ground's hue; a grey or black ground lends the line's
function tint(w: World) {
  (w.fill === 3 ? w.bead : w.bg).getHSL(HSL, "");
  if (HSL.s < 0.15 || HSL.l < 0.03) w.glow.copy(w.line);
  else w.glow.setHSL(HSL.h, Math.max(0.55, HSL.s), 0.55, "");
}

function make(n: number, out: World, show = 0) {
  shape(n, out);
  tint(out);
  // VISITORS
  // at most two per world, often one, sometimes none; light never crosses a belt
  const x = mash(n + 29);
  const set = n === 0 ? 1 : VISITS[(x >>> 4) % VISITS.length] | show;
  out.belt = set & 1 ? 1 : 0;
  out.saucer = set & 2 ? 1 : 0;
  out.rays = set & 4 && !(set & 1) ? 1 : 0;
  out.beltR = 3.6 + 1.2 * ((x & 255) / 255);
  out.beltW = 0.55 + 0.6 * (((x >>> 8) & 255) / 255);
  out.beltTilt = 0.32 * (((x >>> 16) & 255) / 255) - 0.08;
  out.beltKind = (x >>> 24) % 3;
  if (out.beltKind === 1) out.beltW *= 0.45;
  if (n === 0) {
    out.beltKind = 0;
    out.beltR = 4.4;
    out.beltW = 0.9;
    out.beltTilt = 0.18;
  }
}
const mash = (n: number) => {
  let x = Math.imul(n, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
};
const VISITS = [0, 1, 1, 2, 4, 3, 0, 2]; // change the mix here; 1 belt, 2 saucer, 4 light

function shape(n: number, out: World) {
  let a = (n * 0x9e3779b1 + 0x7f4a7c15) >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list: number[]) => list[Math.floor(rnd() * list.length)];
  out.seed = (n * 7.31) % 97;
  out.cell = 0.38 + 0.3 * rnd();
  out.width = 0.9 + 1.3 * rnd();
  out.grid = pick(GRIDS);
  out.fill = pick(FILLS);
  out.rings = pick(RINGS);
  out.weight = 0.8 + 0.7 * rnd();
  out.bodies = 3 + Math.floor(rnd() * 3);
  // EXTRAS
  // drawn from the number itself, so adding them leaves every palette as it was
  const x = Math.imul(n + 11, 0x9e3779b1) >>> 0;
  out.moons = (x >>> 5) % 3;
  out.stars = 0.06 + 0.1 * rnd();
  const h = rnd();
  out.light = n % 2 === 1 ? rnd() < 0.8 : rnd() < 0.2;
  if (n === 0) {
    // FIRST
    // the opening world is fixed: chalk on night
    out.name = "Night, chalk";
    out.bg.setHex(0x030305, "");
    out.line.setHex(0xede6d6, "");
    out.accent.setHex(0xff8f2e, "");
    out.bead.setHex(0xbfeeff, "");
    out.light = false;
    out.cell = 0.5;
    out.width = 1.5;
    out.grid = 0;
    out.fill = 0;
    out.rings = RINGS[0];
    out.weight = 1;
    out.bodies = 4;
    out.moons = 1;
    out.look = 0;
    return;
  }
  if (!out.light) {
    const ha = h + 0.42 + 0.16 * rnd();
    out.bg.setHSL(h, 0.35 + 0.4 * rnd(), 0.03 + 0.06 * rnd(), "");
    out.line.setHSL(h + 0.08, 0.15 + 0.2 * rnd(), 0.88, "");
    out.accent.setHSL(ha, 0.9, 0.6, "");
    out.bead.setHSL(h + 0.17 + 0.1 * rnd(), 0.65, 0.74, "");
    out.look = rnd() < 0.65 ? 0 : 2;
    out.name = `Dark ${hue(h)}, ${hue(ha)}`;
    return;
  }
  const strong = rnd() < 0.45;
  const cream = strong && rnd() < 0.6;
  const ha = h + 0.5 + 0.16 * (rnd() - 0.5);
  if (strong) out.bg.setHSL(h, 0.6 + 0.15 * rnd(), 0.52 + 0.08 * rnd(), "");
  else out.bg.setHSL(h, 0.25 + 0.3 * rnd(), 0.84 + 0.05 * rnd(), "");
  if (cream) out.line.setHSL(h + 0.05, 0.5, 0.93, "");
  else out.line.setHSL(h + 0.55, 0.35, 0.09, "");
  if (cream) out.accent.setHSL(h + 0.6, 0.3, 0.08, "");
  else out.accent.setHSL(ha, 0.82, strong ? 0.2 : 0.46, "");
  out.bead.setHSL(h + 0.3, 0.7, strong ? 0.85 : 0.34, "");
  out.look = rnd() < 0.65 ? 1 : 2;
  out.name = `${strong ? "Bright" : "Pale"} ${hue(h)}, ${cream ? "cream" : hue(ha)}`;
}

const MAX_DPR = 2;
// MATCH
// these mirror LENS in shaders.ts, so the stones line up with the march
const LENS = 2.4;
const NEAR_Z = 0.05;
const FAR_Z = 90;
const MAX_PX = 3.2e6; // change pixel budget here
const SMALL_PX = 0.8e6; // change phone pixel budget here
const MAX_DT_S = 0.05;
const PERIOD_S = 11; // change time per world here
const RUSH = 3.5; // change click speed-up here
const FALL = 3.4; // change how much faster it moves at the ends than in the middle here
const TOP_Y = 16; // change the height a world opens at here
const END_Y = -3.0;
const FAR_R = 8.5; // change how far out a world opens here
const AXIS_BY = 0.88;
const AIM_Y = -2.2; // change where on the axis the camera looks here
const TURN = 0.6; // change the slow orbit here
const SWIRL = 1.7; // change how hard the hole pulls the orbit round here
const START_WORLDS = 900; // change how many worlds a load can start in here
const PASS_S = 0.22; // change how long the dark between worlds lasts here
const IRIS_END = 0.05; // change how soon the hole glow fades after a world opens here
const WARP_E = 1.35; // change how wide the lens ring starts here
const WARP_OPEN = 0.06; // change how long the lens takes to let go here
const WARP_FROM = 0.78; // change when the lens takes hold on the way down here
const RIPPLE_AT = 0.025; // change when the wave leaves the lens here
const RIPPLE_LEN = 0.06; // change how long the wave takes to cross the screen here
const BEND = 0.42; // change how hard space bends going through here
const SLOW = 0.85; // change how much time drags inside the lens here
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
  onBeat: (b: Beat) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: Mesh<PlaneGeometry, RawShaderMaterial>;
  private post: Mesh<PlaneGeometry, RawShaderMaterial>;
  private target = new WebGLRenderTarget(2, 2, { depthBuffer: true });
  private rocks: ReturnType<typeof rocks>;
  private viewProj = new Matrix4();
  private view = new Matrix4();
  private res = new Vector2(1, 1);
  private time = { value: 0 };
  private ro = new Vector3();
  private rt = new Vector3();
  private up = new Vector3();
  private fw = new Vector3();
  private back = new Vector3();
  private here = blank();
  private next = blank();
  private fromAccent = new Color();
  private print = { value: 0 };
  private seed = { value: 0 };
  private cell = { value: 0.5 };
  private width = { value: 1.5 };
  private grid = { value: 0 };
  private fill = { value: 0 };
  private rings = { value: 3.8 };
  private weight = { value: 1 };
  private bodies = { value: 3 };
  private moons = { value: 0 };
  private deep = { value: 0 };
  private look = { value: 0 };
  private stars = { value: 0.1 };
  private belt = { value: 0 };
  private beltR = { value: 3.7 };
  private beltW = { value: 0.9 };
  private beltTilt = { value: 0.2 };
  private beltKind = { value: 0 };
  private saucer = { value: 0 };
  private ray = { value: 0 };
  private show: number;
  private iris = { value: 9 };
  private warp = { value: 0 };
  private bend = { value: 0 };
  private ripple = { value: 0 };
  private mix = { value: 0 };

  private passing = false;
  private pass = 0;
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
    this.show = opts.show;
    // START
    // a fresh world on every load, unless a link pins one
    if (opts.at) {
      this.world = Math.floor(opts.at);
      this.phase = opts.at - Math.floor(opts.at);
    } else this.world = 1 + Math.floor(Math.random() * START_WORLDS);
    this.dress();
    this.fromAccent.copy(this.here.glow);
    if (opts.hold && this.phase > 0.995) {
      this.passing = true;
      this.pass = Math.min(1, (this.phase - 0.995) / 0.005);
      this.fromAccent.copy(this.here.glow);
      this.world += 1;
      this.dress();
    }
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

    const shared = {
      uRes: { value: this.res },
      uTime: this.time,
      uRo: { value: this.ro },
      uRt: { value: this.rt },
      uUp: { value: this.up },
      uFw: { value: this.fw },
      uBg: { value: this.here.bg },
      uLine: { value: this.here.line },
      uAccent: { value: this.here.accent },
      uBead: { value: this.here.bead },
      uPrint: this.print,
      uSeed: this.seed,
      uCell: this.cell,
      uWidth: this.width,
      uGrid: this.grid,
      uFill: this.fill,
      uRings: this.rings,
      uWeight: this.weight,
      uBodies: this.bodies,
      uMoons: this.moons,
      uDeep: this.deep,
      uBodyLook: this.look,
      uStars: this.stars,
      uBelt: this.belt,
      uBeltR: this.beltR,
      uBeltW: this.beltW,
      uBeltTilt: this.beltTilt,
      uBeltKind: this.beltKind,
      uOne: { value: 1 },
      uViewProj: { value: this.viewProj },
      uSaucer: this.saucer,
      uLight: this.ray,
      uIris: this.iris,
      uBend: this.bend,
      uRipple: this.ripple,
      uMix: this.mix,
      uFromAccent: { value: this.fromAccent },
      uToAccent: { value: this.here.glow },
    };
    const mat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: FULL_VS,
      fragmentShader: WELL_FS,
      uniforms: shared,
      depthTest: true,
      depthWrite: true,
      depthFunc: AlwaysDepth,
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), mat);
    this.quad.frustumCulled = false;
    this.rocks = rocks(shared);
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
    this.rocks.material.dispose();
    this.rocks.geometry.dispose();
    this.target.dispose();
    this.quad.geometry.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // DRESS
  // fills the live world in place, so the uniforms keep pointing at it
  private dress() {
    const w = this.here;
    make(this.world, w, this.show);
    make(this.world + 1, this.next, this.show);
    this.print.value = w.light ? 1 : 0;
    this.seed.value = w.seed;
    this.cell.value = w.cell;
    this.width.value = w.width;
    this.grid.value = w.grid;
    this.fill.value = w.fill;
    this.rings.value = w.rings;
    this.weight.value = w.weight;
    this.bodies.value = w.bodies;
    this.moons.value = w.moons;
    this.look.value = w.look;
    this.stars.value = w.stars;
    this.belt.value = w.belt;
    this.beltR.value = w.beltR;
    this.beltW.value = w.beltW;
    this.beltTilt.value = w.beltTilt;
    this.beltKind.value = w.beltKind;
    this.saucer.value = w.saucer;
    this.ray.value = w.rays;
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
        this.time.value += dt * (1 - (SLOW * this.warp.value) / WARP_E);
        const goal = this.rush ? RUSH : 1;
        this.pace += (goal - this.pace) * (1 - Math.exp(-dt / PACE_TAU_S));
        if (this.passing) {
          // BETWEEN
          // nothing of either world shows here, so the next one is already dressed
          this.pass += dt / PASS_S;
          if (this.pass >= 1) {
            this.passing = false;
            this.phase = 0;
            this.beat("open");
          }
        } else {
          // HANG
          // quick at both ends, slow in the middle, with no seam between
          const low = 1 - Math.sin(Math.PI * this.phase);
          const was = this.phase;
          this.phase += (dt / PERIOD_S) * (1 + FALL * low * low) * this.pace;
          if (this.phase >= 1) {
            this.phase = 1;
            this.passing = true;
            this.pass = 0;
            this.rush = false;
            this.fromAccent.copy(this.here.glow);
            this.world += 1;
            this.dress();
            this.beat("cross");
          }
          if (was < WARP_FROM && this.phase >= WARP_FROM) this.beat("fall");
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
    this.lens();
    // PASSAGE
    // the hole's liquid alone between worlds, then the new world opens straight out of it
    if (this.passing) {
      this.iris.value = 0;
      this.warp.value = 0;
      this.bend.value = 0;
      this.ripple.value = 0;
      this.deep.value = 1;
      this.mix.value = smooth(this.pass);
      return;
    }
    this.iris.value = 9;
    // WARP
    // a world opens out of a lens and closes back into one
    const out = Math.pow(1 - smooth(t / WARP_OPEN), 1.5);
    this.warp.value = WARP_E * Math.max(out, smooth((t - WARP_FROM) / (1 - WARP_FROM)));
    this.bend.value = this.warp.value * BEND;
    this.ripple.value = Math.min(1, Math.max(0, (t - RIPPLE_AT) / RIPPLE_LEN));
    this.mix.value = t < 0.5 ? 1 : 0;
    // BLACK
    // the glow is out before the view is all hole, and stays out until the next world opens
    this.deep.value = Math.max(1 - smooth(t / (IRIS_END * 2.5)), smooth((t - 0.86) / 0.1));
    if (t > 0.3 && t < 0.5) this.fromAccent.copy(this.here.glow);
  }

  // LENS
  // the same camera as the march, as matrices, so the stones line up with the sheet
  private lens() {
    const aspect = this.res.x / this.res.y;
    const e = Math.min(1, Math.max(0, (aspect - 0.6) / 0.7));
    const f = 2 * LENS * (0.72 + 0.28 * e * e * (3 - 2 * e));
    const { ro, rt, up, back } = this;
    this.view.set(
      rt.x,
      rt.y,
      rt.z,
      -rt.dot(ro),
      up.x,
      up.y,
      up.z,
      -up.dot(ro),
      back.x,
      back.y,
      back.z,
      -back.dot(ro),
      0,
      0,
      0,
      1,
    );
    const n = NEAR_Z;
    const g = FAR_Z;
    this.viewProj.set(
      f / aspect,
      0,
      0,
      0,
      0,
      f,
      0,
      0,
      0,
      0,
      (g + n) / (n - g),
      (2 * g * n) / (n - g),
      0,
      0,
      -1,
      0,
    );
    this.viewProj.multiply(this.view);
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
    this.renderer.clearDepth();
    this.renderer.render(this.quad, this.flat);
    if (this.belt.value > 0.5 && !this.passing) {
      this.rocks.geometry.instanceCount = stones(this.beltKind.value);
      this.renderer.render(this.rocks, this.flat);
    }
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.post, this.flat);
    this.verify();
    if (this.world !== this.hud) {
      this.hud = this.world;
      this.onHud({ world: this.here.name, beyond: this.next.name, light: this.here.light });
    }
    if (!this.drawn) {
      this.drawn = true;
      this.beat("here");
      this.onShown();
    }
  }

  private beat(k: Beat["k"]) {
    const w = this.here;
    this.onBeat({ k, seed: w.seed, light: w.light, belt: w.belt, saucer: w.saucer, rays: w.rays });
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
