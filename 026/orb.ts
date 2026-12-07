import {
  ClampToEdgeWrapping,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  RepeatWrapping,
  Vector2,
  WebGLRenderTarget,
  WebGLRenderer,
} from "three";
import { CITY_FS, ORB_FS, ORB_VS } from "./shaders";

export type Hud = { view: string; lock: string };
export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  hold: boolean;
  at: number;
  small: boolean;
};

const MAX_DPR = 2;
const MAX_PX = 1.7e6; // change pixel budget here
const PANO_W_PX = 4096;
const PANO_H_PX = 1024;
const SMALL = 0.5; // change phone panorama scale here
const VIEW = "Night";
const TILES_X = 8;
const TILES_Y = 2;
const SWAY_RAD = 0.42; // change idle sway here
const SWAY_HZ = 0.035;
const DRAG_RAD = 3.2;
const TAP_PX = 6;
const RING_LIFE_S = 5;
const EYE_Y = 1;
const EYE_Z = 8.6;
const AIM_Y = 0.62;
const TALL_AIM = 0.7;
const TALL_BACK = 0.2;
const LENS = 2.9;
const BALL_Y = 0.88;
const MAX_DT_S = 0.05;
const DAMP = 2.6;

const raf = (fn: FrameRequestCallback): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id);

export class Orb {
  onHud: (h: Hud) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private pano: WebGLRenderTarget;
  private quad: Mesh<PlaneGeometry, RawShaderMaterial>;
  private bakeMat: RawShaderMaterial;
  private lens: RawShaderMaterial;
  private tile = 0;
  private panoW: number;
  private panoH: number;
  private res = new Vector2(1, 1);
  private time = { value: 0 };
  private yaw = { value: 0 };
  private pulses = [99, 99, 99, 99, 99, 99, 99, 99];
  private onBall = false;

  private turn = 0;
  private vel = 0;
  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private drawn = false;
  private dead = false;
  private reduced: boolean;
  private hold: boolean;
  private linked = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private px = 0;
  private downX = 0;
  private pressed = false;
  private moved = false;
  private hud = -1;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.hold = opts.hold;
    this.turn = opts.at;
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

    const k = opts.small ? SMALL : 1;
    this.panoW = PANO_W_PX * k;
    this.panoH = PANO_H_PX * k;
    this.pano = new WebGLRenderTarget(this.panoW, this.panoH, {
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
      wrapS: RepeatWrapping,
      wrapT: ClampToEdgeWrapping,
    });
    const mat = (fs: string, uniforms: RawShaderMaterial["uniforms"]) =>
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: ORB_VS,
        fragmentShader: fs,
        uniforms,
        depthTest: false,
        depthWrite: false,
      });
    this.bakeMat = mat(CITY_FS, {});
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.bakeMat);
    this.quad.frustumCulled = false;
    this.pano.scissorTest = true;
    this.lens = mat(ORB_FS, {
      uPano: { value: this.pano.texture },
      uRes: { value: this.res },
      uTime: this.time,
      uYaw: this.yaw,
      uBias: { value: Math.log2(k) },
      uPulses: { value: this.pulses },
    });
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

  press(x: number, y: number) {
    this.touch(x, y);
    this.pressed = true;
    this.moved = false;
    this.downX = this.px = x;
    this.vel = 0;
    this.wake();
  }

  move(x: number) {
    if (this.pressed) {
      if (Math.abs(x - this.downX) > TAP_PX) this.moved = true;
      if (this.moved) {
        const d = ((x - this.px) / this.w) * DRAG_RAD;
        this.turn += d;
        this.vel = d * 60;
      }
    }
    this.px = x;
    this.wake();
  }

  lift() {
    if (this.pressed && !this.moved && this.onBall) this.ring();
    this.pressed = false;
    this.wake();
  }

  leave() {}

  // AIM
  // the pointer is cast into the scene to tell a tap on the ball from a tap on the water
  private touch(x: number, y: number) {
    const lean = Math.min(1, Math.max(0, (1 - this.w / this.h) / 0.4));
    const tall = lean * lean * (3 - 2 * lean);
    const dist = (EYE_Z / Math.min(1, (this.w / this.h) * 1.25)) * (1 + TALL_BACK * tall);
    const yaw = this.yaw.value;
    const ox = dist * Math.sin(yaw);
    const oz = dist * Math.cos(yaw);
    let fx = -ox;
    let fy = AIM_Y + TALL_AIM * tall - EYE_Y;
    let fz = -oz;
    const fl = Math.hypot(fx, fy, fz);
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const rl = Math.hypot(fz, fx);
    const rx = -fz / rl;
    const rz = fx / rl;
    const ux = -rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy;
    const u = (x - this.w / 2) / this.h;
    const v = (this.h / 2 - y) / this.h;
    let dx = fx * LENS + rx * u + ux * v;
    let dy = fy * LENS + uy * v;
    let dz = fz * LENS + rz * u + uz * v;
    const dl = Math.hypot(dx, dy, dz);
    dx /= dl;
    dy /= dl;
    dz /= dl;
    const t = dy < -0.01 ? -EYE_Y / dy : 1e9;
    const cy = EYE_Y - BALL_Y;
    const b = ox * dx + cy * dy + oz * dz;
    const h = b * b - (ox * ox + cy * cy + oz * oz - 1);
    this.onBall = h > 0 && -b - Math.sqrt(h) > 0 && -b - Math.sqrt(h) < t;
  }

  // RING
  // a tap only takes a slot whose ring has died down, so live rings never restart
  private ring() {
    let old = 0;
    for (let i = 1; i < this.pulses.length; i++) if (this.pulses[i] > this.pulses[old]) old = i;
    if (this.pulses[old] > RING_LIFE_S) this.pulses[old] = 0;
  }

  key() {
    this.ring();
    this.wake();
  }

  dispose() {
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    this.pano.dispose();
    this.bakeMat.dispose();
    this.lens.dispose();
    this.quad.geometry.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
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
      if (this.tile < TILES_X * TILES_Y) {
        this.bake();
        this.wake();
        return;
      }
      const dt = this.last ? Math.min(MAX_DT_S, (now - this.last) / 1000) : 0;
      this.last = now;
      const still = this.reduced || this.hold;
      if (!still) {
        this.time.value += dt;
        for (let i = 0; i < this.pulses.length; i++) this.pulses[i] += dt;
      }
      if (!this.pressed) {
        this.turn += this.vel * dt;
        this.vel *= Math.exp(-dt * DAMP);
      }
      const sway = still ? 0 : Math.sin(this.time.value * SWAY_HZ * Math.PI * 2) * SWAY_RAD;
      this.yaw.value = this.turn + sway;
      this.draw();
      if (!still || this.pressed || Math.abs(this.vel) > 0.001) this.wake();
      else this.last = 0;
    } catch {
      this.onFail();
    }
  };

  // BAKE
  // one tile a frame, so the city march never stalls the gpu for long
  private bake() {
    const w = this.panoW / TILES_X;
    const h = this.panoH / TILES_Y;
    this.pano.scissor.set((this.tile % TILES_X) * w, Math.floor(this.tile / TILES_X) * h, w, h);
    this.renderer.setRenderTarget(this.pano);
    this.renderer.render(this.quad, this.flat);
    this.renderer.setRenderTarget(null);
    if (++this.tile === TILES_X * TILES_Y) this.quad.material = this.lens;
  }

  private resize() {
    let k = this.dpr;
    k *= Math.min(1, Math.sqrt(MAX_PX / (this.w * this.h * k * k)));
    const w = Math.max(1, Math.round(this.w * k));
    const h = Math.max(1, Math.round(this.h * k));
    this.renderer.setSize(w, h, false);
    this.res.set(w, h);
    this.sized = true;
  }

  private draw() {
    this.renderer.render(this.quad, this.flat);
    this.verify();
    const deg = Math.round((((this.yaw.value * 180) / Math.PI) % 360) + 360) % 360;
    if (deg !== this.hud) {
      this.hud = deg;
      this.onHud({ view: VIEW, lock: `${String(deg).padStart(3, "0")}°` });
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
