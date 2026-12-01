// SKY
// renderer and loop, no dom: runs in a worker or on the page; sleeps between passes

import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  GLSL3,
  HalfFloatType,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  LinearMipmapLinearFilter,
  Mesh,
  NoBlending,
  PerspectiveCamera,
  RawShaderMaterial,
  RepeatWrapping,
  Scene,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
  type ShaderMaterialParameters,
} from "three";
import { Director, SHOT, SHOT_NAMES } from "./director";
import { Fall, HIST_N, MASS0_KG, MAX_BODIES, OUT, ROWS, SPARK_STRIDE, pieceR, visR } from "./fall";
import { raf, software, unraf, type Opts } from "./gl";
import {
  BAKE_FS,
  FULL_VS,
  SKY_FS,
  SPARK_FS,
  SPARK_VS,
  SPRITE_FS,
  SPRITE_VS,
  TRAIL_FS,
  TRAIL_VS,
} from "./shaders";

// LAYERS
// one scene, one camera: the fire into its own target, then the page that prints it
const FIRE = 0;
const PAGE = 1;
const NEAR_KM = 0.0002;
const FAR_KM = 1e5;
const META_STRIDE = 8;
const SPRITE_STRIDE = 10;
const BLACK = 0x000000;

type U = Record<string, IUniform>;
type Attrs = Record<string, [size: number, offset: number]>;

const MAX_DPR = 2;
const MAX_DT_S = 1 / 20;
const BAKE_PX = 512;
const BAKE_OCT = 5;
const FIRST_MS = 900;
const BEAT_MS = 1800;
const AUTO_PASSES = 7;
const SLOW_MS = 24;
const MIN_SCALE = 0.55;
// ENTRY ANGLES
// rad below the horizon, cycled per pass
const GAMMAS = [0.5, 0.82, 0.18, 0.32, 0.66, 0.42] as const;
const STRANDS_MAIN = 8;
const STRANDS_FRAG = 2;
const SPRITES = MAX_BODIES + 3;
const CELL_CSS_PX = [6, 4.5]; // change for a coarser screen
const NARROW_PX = 640;
const BOIL_HZ = 8;
const IMPACT_FRAMES = 3;
// SPEED LINES
// per shot: radial focus lines, parallel streaks
const RADIAL = [0, 0, 0.7, 0, 0, 0];
const PARALLEL = [0, 0.4, 0, 1, 0, 0];
const SPEED0_KMS = 19;
const SUN = norm([0.62, -0.06, -0.78]);
const MOON = norm([0.16, 0.36, -0.92]);
const SMOKE_S = 4.5;
const WIND = [0.03, 0.004, 0.02] as const;
// STRANDS
// params: phase, spread, width, hue
const STRAND = [
  [0, 0, 1, 0],
  [0.1, 0.7, 0.55, 0.08],
  [0.6, 0.9, 0.5, 0.18],
  [0.3, 1.4, 0.45, 0.3],
  [0.85, 1.7, 0.4, 0.42],
  [0.45, 2.2, 0.35, 0.55],
  [0.72, 1.1, 0.3, 0.12],
  [0.2, 0.3, 5, 0.03],
] as const;

export class Sky {
  onShown: () => void = () => {};
  onShot: (s: string) => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private scene = new Scene();
  private post = new Scene();
  private cam = new PerspectiveCamera(50, 1, NEAR_KM, FAR_KM);
  private flat = new Camera();
  private geos: BufferGeometry[] = [];
  private mats: RawShaderMaterial[] = [];
  private cloud: WebGLRenderTarget;
  private layer: WebGLRenderTarget;
  private hist: DataTexture;
  private linked = false;
  private baked = false;
  private meta = new Float32Array(
    (STRANDS_MAIN + (MAX_BODIES - 1) * STRANDS_FRAG + 1) * META_STRIDE,
  );
  private trailBuf: InstancedInterleavedBuffer;
  private trailGeo: InstancedBufferGeometry;
  private trailN = 0;
  private sparkBuf: InstancedInterleavedBuffer;
  private sprites = new Float32Array(SPRITES * SPRITE_STRIDE);
  private spriteBuf: InstancedInterleavedBuffer;
  private spriteGeo: InstancedBufferGeometry;
  private spriteN = 0;
  // SPEED LINES, IMPACT
  private focus = new Float32Array(4);
  private flow = new Float32Array([1, 0]);
  private ndc = new Float32Array(2);
  private cutLines = 0;
  private lastShot = -1;
  private impact = 0;

  private fall = new Fall();
  private dir: Director;

  // UNIFORMS
  // the fire passes share theirs; the rest is the printed page
  private fireRes = { value: new Vector2(1, 1) };
  private fireTime = { value: 0 };
  private u = {
    uRes: { value: new Vector2(1, 1) },
    uMeteorDist: { value: 100 },
    uHead: { value: new Vector4() },
    uBurst: { value: new Vector4() },
    uFlash: { value: 0 },
    uShock: { value: new Vector2() },
    uTime: { value: 0 },
    uCell: { value: 1 },
    uLine: { value: 1 },
    uBoil: { value: 0 },
    uImpact: { value: 0 },
  };

  private raf = 0;
  private timer = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private drawn = false;
  private dead = false;
  private reduced: boolean;
  private hold: boolean;
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  private scale = 1;
  private slow = 0;
  private frames = 0;
  private due = 0;
  private passN = 0;
  private untouched = 0;
  private waiting = false;
  private gamma: number = GAMMAS[0];
  private flash = 0;
  private flashGoal = 0;
  private shot = "";
  private proj = { tan: 0.4, aspect: 1 };

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.hold = opts.hold;
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("webgl2 unavailable");
    // SOFTWARE GL
    // cpu renderers keep the still; ?gl forces the live path
    if (!opts.forceGl && software(gl)) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      throw new Error("software gl");
    }
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("no float targets");
    const r = new WebGLRenderer({ canvas, context: gl, depth: false, stencil: false });
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.autoClear = false;
    r.sortObjects = false;
    r.setPixelRatio(1);
    r.setClearColor(BLACK, 0);
    this.renderer = r;
    this.dir = new Director(this.reduced);
    this.cam.matrixAutoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;

    // TARGETS
    this.cloud = new WebGLRenderTarget(BAKE_PX, BAKE_PX, {
      minFilter: LinearMipmapLinearFilter,
      generateMipmaps: true,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      depthBuffer: false,
    });
    this.layer = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });

    // HISTORY
    this.hist = new DataTexture(this.fall.hist, HIST_N, ROWS, undefined, FloatType);

    // TRAILS
    // one instance per strand: its params, then its body row, ring head, count and kind
    this.trailBuf = this.buffer(this.meta, META_STRIDE);
    this.trailGeo = this.strip(HIST_N, this.trailBuf, { aStrand: [4, 0], aMeta: [4, 4] });
    const trail = this.mat(TRAIL_VS, TRAIL_FS, {
      uRes: this.fireRes,
      uTime: this.fireTime,
      uHist: { value: this.hist },
      uWind: { value: WIND },
    });

    // SPARKS
    this.sparkBuf = this.buffer(this.fall.sparks, SPARK_STRIDE);
    const sparks = this.quad(this.sparkBuf, { aP: [3, 0], aV: [3, 3], aL: [4, 6] });
    const spark = this.mat(SPARK_VS, SPARK_FS, {
      uRes: this.fireRes,
      uCamVel: { value: this.dir.vel },
    });

    // SPRITES, FLARES
    // layout: position, dir or tint, radius, light, kind, seed
    this.spriteBuf = this.buffer(this.sprites, SPRITE_STRIDE);
    this.spriteGeo = this.quad(this.spriteBuf, { aP: [3, 0], aD: [3, 3], aS: [4, 6] });
    const sprite = this.mat(SPRITE_VS, SPRITE_FS, {
      uRes: this.fireRes,
      uBite: { value: this.fall.bite },
      uCrack: { value: this.fall.crack },
    });

    // PAGE
    const full = this.triangle();
    const page = this.mat(
      FULL_VS,
      SKY_FS,
      {
        ...this.u,
        uCloud: { value: this.cloud.texture },
        uMeteor: { value: this.layer.texture },
        uSun: { value: SUN },
        uMoon: { value: MOON },
        uFocus: { value: this.focus },
        uFlow: { value: this.flow },
      },
      { blending: NoBlending },
    );
    this.scene.add(
      this.mesh(this.trailGeo, trail, FIRE),
      this.mesh(sparks, spark, FIRE),
      this.mesh(this.spriteGeo, sprite, FIRE),
      this.mesh(full, page, PAGE),
    );

    // CLOUDS
    const bake = this.mat(
      FULL_VS,
      BAKE_FS,
      { uRes: { value: new Vector2(BAKE_PX, BAKE_PX) }, uOct: { value: BAKE_OCT } },
      { blending: NoBlending },
    );
    this.post.add(this.mesh(full, bake, FIRE));

    this.fall.onEvent = (e) => {
      if (e === "burst") {
        this.flashGoal = this.reduced ? 0 : this.fall.burst[3] * 1.2;
        this.dir.shock(this.fall.burst[3]);
        this.impact = this.reduced ? 0 : IMPACT_FRAMES;
      }
    };
    this.fall.aim(this.gamma);
    this.dir.plan(this.fall);

    // COMPILE
    // all programs at once in the background, first frame only once they are linked
    Promise.all([r.compileAsync(this.scene, this.cam), r.compileAsync(this.post, this.flat)])
      .then(() => {
        if (this.dead) return;
        for (const p of r.info.programs ?? [])
          if (!gl.getProgramParameter(p.program as WebGLProgram, gl.LINK_STATUS))
            throw new Error("link");
        this.linked = true;
        this.wake();
      })
      .catch(() => {
        this.dispose();
        this.onFail();
      });
  }

  // BUILDERS
  // premultiplied over, as the fire layer is stored
  private mat(vs: string, fs: string, uniforms: U, over: ShaderMaterialParameters = {}) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vs,
      fragmentShader: fs,
      uniforms,
      side: DoubleSide,
      transparent: true,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
      ...over,
    });
    this.mats.push(m);
    return m;
  }

  private mesh(g: BufferGeometry, m: RawShaderMaterial, layer: number) {
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.layers.set(layer);
    return mesh;
  }

  private triangle() {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.geos.push(g);
    return g;
  }

  private buffer(data: Float32Array, stride: number) {
    const b = new InstancedInterleavedBuffer(data, stride);
    b.setUsage(DynamicDrawUsage);
    return b;
  }

  // STRIP
  // (step, side) pairs down the ribbon
  private strip(steps: number, data: InstancedInterleavedBuffer, attrs: Attrs) {
    const v = new Float32Array(steps * 4);
    const idx: number[] = [];
    for (let i = 0; i < steps; i++) {
      v.set([i, -1, i, 1], i * 4);
      const a = i * 2;
      if (i + 1 < steps) idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    return this.instanced(v, idx, data, attrs);
  }

  private quad(data: InstancedInterleavedBuffer, attrs: Attrs) {
    const v = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    return this.instanced(v, [0, 1, 2, 2, 1, 3], data, attrs);
  }

  private instanced(
    v: Float32Array,
    idx: number[],
    data: InstancedInterleavedBuffer,
    attrs: Attrs,
  ) {
    const g = new InstancedBufferGeometry();
    g.setAttribute("position", new BufferAttribute(v, 2));
    for (const [name, [size, off]] of Object.entries(attrs))
      g.setAttribute(name, new InterleavedBufferAttribute(data, size, off));
    g.setIndex(idx);
    g.instanceCount = data.count;
    this.geos.push(g);
    return g;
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
    if (!v) {
      clearTimeout(this.timer);
      this.timer = 0;
    }
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.dir.motion(reduced);
    this.wake();
  }

  // INPUT
  press(_x: number, _y: number) {
    this.wake();
  }

  drag(_x: number, _y: number) {}

  lift(tap: boolean) {
    if (tap) this.next();
  }

  key(_k: string) {
    this.next();
  }

  private next() {
    this.untouched = 0;
    if (this.fall.active && this.fall.out === OUT.flying) this.launch();
    else this.launchSoon(0);
    this.wake();
  }

  // PASSES
  private launchSoon(ms: number) {
    this.waiting = false;
    this.due = performance.now() + ms;
    this.wake();
  }

  private launch() {
    this.due = 0;
    const n = this.passN++;
    if (n > 0) this.gamma = GAMMAS[n % GAMMAS.length] + (Math.random() - 0.5) * 0.08;
    this.untouched++;
    this.fall.launch(this.gamma);
    this.flash = 0;
    this.dir.start(this.fall);
  }

  // LOOP
  private wake() {
    if (this.dead || this.raf || !this.visible || !this.linked) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    // HOLD
    // ?hold renders the opening frame only, for the still
    if (this.hold && this.drawn) return;
    if (!this.sized) this.resize();
    if (!this.baked) this.bake();
    const rawMs = this.last ? now - this.last : 0;
    const dt = this.last ? Math.min(MAX_DT_S, Math.max(0, rawMs) / 1000) : 1 / 60;
    this.last = now;

    if (!this.drawn && !this.hold) this.due = now + FIRST_MS;
    if (this.due && now >= this.due && !this.hold) this.launch();

    // SIMULATE
    const f = this.fall;
    const quiet = f.quiet();
    const busyNow = !quiet;
    const rate = this.reduced ? 0.6 : this.dir.rate;
    const close = this.dir.shot === SHOT.chase;
    if (close && f.closeUp === 1) f.ripSoon();
    f.closeUp = close ? 2 : 1;
    f.rate = rate;
    if (f.active || !quiet) f.step(dt * rate);
    this.dir.update(dt, f, this.cssW / this.cssH, !quiet);
    if (f.active && f.out !== OUT.flying && quiet) f.active = false;
    if (this.flashGoal > 0) {
      this.flash += (this.flashGoal - this.flash) * (1 - Math.exp(-dt / 0.05));
      if (this.flash > this.flashGoal * 0.92) this.flashGoal = 0;
    } else this.flash *= Math.exp(-dt / 0.55);
    if (this.flash < 0.003) this.flash = 0;

    this.proj.tan = this.dir.tanHalf;
    this.proj.aspect = this.cssW / this.cssH;
    this.lines(dt);
    this.adapt(rawMs, busyNow);
    this.render(now);
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    this.report();

    // SLEEP
    // nothing moving between passes: wait on a timer instead of rAF
    const still = quiet && this.dir.settled() && this.flash === 0;
    if (!f.active && !this.due && !this.waiting && !this.hold) {
      if (this.untouched >= AUTO_PASSES) this.waiting = true;
      else this.due = now + BEAT_MS;
    }
    if (!still || (this.due && now >= this.due - 20)) this.wake();
    else {
      this.last = 0;
      if (this.due) this.timer = setTimeout(() => this.wake(), this.due - now) as unknown as number;
    }
  };

  // QUALITY
  // a run of slow frames lowers the resolution
  private adapt(ms: number, moving: boolean) {
    if (!moving || ms <= 0 || ms > 200) return;
    this.frames++;
    if (ms > SLOW_MS) this.slow++;
    if (this.frames < 40) return;
    if (this.slow > 24 && this.scale > MIN_SCALE) {
      this.scale = Math.max(MIN_SCALE, this.scale * 0.85);
      this.sized = false;
    }
    this.frames = 0;
    this.slow = 0;
  }

  private resize() {
    const dpr = Math.min(this.dpr || 1, MAX_DPR) * this.scale;
    const w = Math.max(1, Math.round(this.cssW * dpr));
    const h = Math.max(1, Math.round(this.cssH * dpr));
    this.renderer.setSize(w, h, false);
    this.u.uRes.value.set(w, h);
    const k = Math.min(1, 1.25 / dpr);
    this.layer.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    this.fireRes.value.set(this.layer.width, this.layer.height);
    this.sized = true;
  }

  private bake() {
    this.renderer.setRenderTarget(this.cloud);
    this.renderer.render(this.post, this.flat);
    this.baked = true;
  }

  // CAMERA
  // the director's basis and vertical lens shift on a three camera
  private pose() {
    const { eye: e, right: r, up: u, fwd: f } = this.dir;
    const c = this.cam;
    c.matrix.set(
      r[0],
      u[0],
      -f[0],
      e[0],
      r[1],
      u[1],
      -f[1],
      e[1],
      r[2],
      u[2],
      -f[2],
      e[2],
      0,
      0,
      0,
      1,
    );
    c.matrixWorldNeedsUpdate = true;
    c.fov = (Math.atan(this.dir.tanHalf) * 360) / Math.PI;
  }

  private lens(aspect: number, layer: number) {
    const s = this.dir.shift;
    this.cam.layers.set(layer);
    this.cam.setViewOffset(aspect, 1, (-s[0] / 2) * aspect, s[1] / 2, aspect, 1);
  }

  // RENDER
  private render(now: number) {
    const r = this.renderer;
    const f = this.fall;
    const L = this.layer;
    this.build();
    this.pose();

    // METEOR LAYER
    this.fireTime.value = f.t;
    this.trailBuf.needsUpdate = true;
    this.trailGeo.instanceCount = this.trailN;
    this.sparkBuf.needsUpdate = true;
    this.spriteBuf.needsUpdate = true;
    this.spriteGeo.instanceCount = this.spriteN;
    if (f.dirty) {
      this.hist.needsUpdate = true;
      f.dirty = false;
    }
    this.lens(L.width / L.height, FIRE);
    r.setRenderTarget(L);
    r.clear(true, false, false);
    r.render(this.scene, this.cam);

    // PAGE
    const u = this.u;
    const W = u.uRes.value.x;
    const H = u.uRes.value.y;
    const e = this.dir.eye;
    const bx = f.alive[0] ? f.px[0] : f.burst[0];
    const by = f.alive[0] ? f.py[0] : f.burst[1];
    const bz = f.alive[0] ? f.pz[0] : f.burst[2];
    u.uMeteorDist.value = Math.hypot(bx - e[0], by - e[1], bz - e[2]) || 100;
    u.uHead.value.set(f.px[0], f.py[0], f.pz[0], f.alive[0] ? lit(f.lum[0]) * 0.5 : 0);
    const age = f.t - f.burst[4];
    const be = f.burst[3] * Math.exp(-Math.max(0, age) / (this.reduced ? 1.2 : 0.6));
    u.uBurst.value.set(f.burst[0], f.burst[1], f.burst[2], be);
    u.uFlash.value = this.flash;
    const sk = this.reduced || f.burst[3] === 0 ? 0 : 1 - smooth(1.6, 2.5, age);
    u.uShock.value.set(
      1 + age * 11 * f.burst[3],
      sk * f.burst[3] * 0.45 * Math.exp(-age / 0.8) * Math.min(1, age / 0.1),
    );
    u.uTime.value = (now / 1000) % 100;
    u.uLine.value = W / this.cssW;
    const narrow = this.cssW <= NARROW_PX;
    u.uCell.value = (CELL_CSS_PX[narrow ? 1 : 0] * W) / this.cssW;
    u.uBoil.value = this.reduced ? 0 : Math.floor((now / 1000) * BOIL_HZ) % 97;
    u.uImpact.value = this.impact > 0 ? (this.impact === 1 ? 2 : 1) : 0;
    if (this.impact > 0) this.impact--;
    this.lens(W / H, PAGE);
    r.setRenderTarget(null);
    r.render(this.scene, this.cam);
  }

  // INSTANCES
  // strand list and sprites for this frame, into the preallocated arrays
  private build() {
    const f = this.fall;
    const m = this.meta;
    let n = 0;
    for (let b = 0; b < MAX_BODIES; b++) {
      const c = f.count[b];
      if (!c) continue;
      const strands = b === 0 ? STRANDS_MAIN : STRANDS_FRAG;
      for (let s = 0; s < strands; s++) {
        const st = STRAND[b === 0 ? s : s * 3];
        const o = n++ * META_STRIDE;
        m[o] = st[0];
        m[o + 1] = st[1];
        m[o + 2] = st[2];
        m[o + 3] = st[3];
        m[o + 4] = b * 2;
        m[o + 5] = f.head[b];
        m[o + 6] = c;
        m[o + 7] = (b === 0 ? 0 : 1) + (f.alive[b] ? 0 : 0.3);
      }
    }
    this.trailN = n;

    // SPRITES
    // slot 9: wear 0-15 in the integer part, seed in the fraction, +100 for the main body
    const sp = this.sprites;
    let k = 0;
    for (let b = 0; b < MAX_BODIES; b++) {
      if (!f.alive[b]) continue;
      const o = k++ * SPRITE_STRIDE;
      const v = f.speed(b) || 1;
      sp[o] = f.px[b];
      sp[o + 1] = f.py[b];
      sp[o + 2] = f.pz[b];
      sp[o + 3] = f.vx[b] / v;
      sp[o + 4] = f.vy[b] / v;
      sp[o + 5] = f.vz[b] / v;
      const fz = f.fuse0[b] > 0 ? Math.max(0, f.fuse[b] / f.fuse0[b]) : 1;
      sp[o + 6] = b ? pieceR(f.mass[b]) * Math.sqrt(fz) : visR(f.mass[b]);
      const ease =
        Math.min(1, (f.t - f.born[b]) / (b ? 0.04 : 0.5)) * Math.min(1, f.mass[b] / (b ? 2 : 30));
      sp[o + 7] = Math.max(b ? 0.15 : 0.45, lit(f.lum[b])) * (b ? 0.7 : 1) * ease;
      sp[o + 8] = 0;
      const worn = Math.min(1, (1 - f.mass[b] / MASS0_KG) / 0.65);
      sp[o + 9] = Math.floor(worn * 15) + f.seed[b] * 0.99 + (b ? 0 : 100);
    }
    // AIRBURST
    // debris cloud first so the fireball draws in front, then the shock ring
    const age = f.t - f.burst[4];
    const e = f.burst[3];
    if (e > 0 && age < SMOKE_S) {
      const o = k++ * SPRITE_STRIDE;
      const go = 3.2 * (1 - Math.exp(-age * 1.4));
      sp[o] = f.burst[0] + f.burst[5] * go + WIND[0] * 14 * age;
      sp[o + 1] = f.burst[1] + f.burst[6] * go - 0.06 * age;
      sp[o + 2] = f.burst[2] + f.burst[7] * go + WIND[2] * 14 * age;
      sp[o + 3] = Math.exp(-age / 1.1);
      sp[o + 4] = 0;
      sp[o + 5] = 0;
      sp[o + 6] = (1 + 3.4 * (1 - Math.exp(-age * 0.8))) * e;
      sp[o + 7] = Math.min(1, age / 0.5) * (1 - smooth(SMOKE_S * 0.3, SMOKE_S, age)) * 0.42;
      sp[o + 8] = 7;
      sp[o + 9] = 0.37;
    }
    if (e > 0 && age < 3.5) {
      const calm = this.reduced ? 0.5 : 1;
      const o = k++ * SPRITE_STRIDE;
      sp[o] = f.burst[0];
      sp[o + 1] = f.burst[1];
      sp[o + 2] = f.burst[2];
      sp[o + 3] = Math.min(1, age / 2.4);
      sp[o + 4] = 0;
      sp[o + 5] = 0;
      sp[o + 6] = (2 + 8 * (1 - Math.exp(-age * 2.2))) * e;
      sp[o + 7] =
        1.5 *
        e *
        Math.exp(-age / (0.9 * (this.reduced ? 2 : 1))) *
        calm *
        Math.min(1, age / 0.12) *
        (1 - smooth(2.2, 3.5, age));
      sp[o + 8] = 1;
      sp[o + 9] = 0;
      if (!this.reduced && age < 2.2) {
        const r = k++ * SPRITE_STRIDE;
        sp[r] = f.burst[0];
        sp[r + 1] = f.burst[1];
        sp[r + 2] = f.burst[2];
        sp[r + 3] = 0;
        sp[r + 4] = 1;
        sp[r + 5] = 0;
        sp[r + 6] = 1 + age * 11 * e;
        sp[r + 7] = e * Math.exp(-age / 0.8) * Math.min(1, age / 0.1) * (1 - smooth(1.2, 2.2, age));
        sp[r + 8] = 2;
        sp[r + 9] = 0;
      }
    }
    this.spriteN = k;
  }

  // SPEED LINES
  // focus lines on the low angle and cuts, streaks along the flight, scaled by speed
  private lines(dt: number) {
    const f = this.fall;
    const d = this.dir;
    const fo = this.focus;
    const s = d.shot;
    if (s !== this.lastShot) {
      if (s === SHOT.chase || s === SHOT.low) this.cutLines = 1;
      this.lastShot = s;
    }
    this.cutLines *= Math.exp(-dt / 0.35);
    fo[2] = 0;
    fo[3] = 0;
    if (this.reduced) return;
    if (f.active && f.out === OUT.flying && f.alive[0] && this.project(f.px[0], f.py[0], f.pz[0])) {
      const k = Math.min(1.2, f.speed(0) / SPEED0_KMS);
      const sx = this.ndc[0];
      const sy = this.ndc[1];
      fo[0] = sx;
      fo[1] = sy;
      fo[2] = (RADIAL[s] + (s === SHOT.low ? this.cutLines * 0.6 : 0)) * k;
      fo[3] = PARALLEL[s] * k * (1 - this.cutLines);
      const e = d.eye;
      const v = f.speed(0) || 1;
      const step = (Math.hypot(f.px[0] - e[0], f.py[0] - e[1], f.pz[0] - e[2]) * 0.05) / v;
      if (
        this.project(f.px[0] + f.vx[0] * step, f.py[0] + f.vy[0] * step, f.pz[0] + f.vz[0] * step)
      ) {
        const dx = (this.ndc[0] - sx) * this.proj.aspect;
        const dy = this.ndc[1] - sy;
        const l = Math.hypot(dx, dy);
        if (l > 1e-4) {
          this.flow[0] = dx / l;
          this.flow[1] = dy / l;
        }
      }
    }
    const age = f.t - f.burst[4];
    if (f.burst[3] > 0 && age >= 0 && age < 1.5) {
      const b = Math.exp(-age / 0.5) * Math.min(1, f.burst[3] * 1.5);
      if (b > fo[2] && this.project(f.burst[0], f.burst[1], f.burst[2])) {
        fo[0] = this.ndc[0];
        fo[1] = this.ndc[1];
        fo[2] = b;
        fo[3] *= 1 - b;
      }
    }
  }

  private project(x: number, y: number, z: number) {
    const d = this.dir;
    const e = d.eye;
    const dx = x - e[0];
    const dy = y - e[1];
    const dz = z - e[2];
    const w = dx * d.fwd[0] + dy * d.fwd[1] + dz * d.fwd[2];
    if (w < 0.001) return false;
    const t = this.proj.tan;
    this.ndc[0] =
      (dx * d.right[0] + dy * d.right[1] + dz * d.right[2]) / (t * this.proj.aspect * w);
    this.ndc[1] = (dx * d.up[0] + dy * d.up[1] + dz * d.up[2]) / (t * w) + d.shift[1];
    return true;
  }

  // SHOT
  private report() {
    const s = SHOT_NAMES[this.dir.shot];
    if (s === this.shot) return;
    this.shot = s;
    this.onShot(s);
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    clearTimeout(this.timer);
    this.raf = 0;
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.cloud.dispose();
    this.layer.dispose();
    this.hist.dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }
}

// TONE CURVE
// compresses luminosity so bright moments still differ
function lit(l: number) {
  return (2.2 * Math.sqrt(l)) / (1 + 0.3 * l);
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function norm(v: number[]) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return new Float32Array([v[0] / l, v[1] / l, v[2] / l]);
}
