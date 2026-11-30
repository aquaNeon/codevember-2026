// NEST
// no DOM, so it runs in a worker or inline; weaving is a pure function of the clock

import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  DepthTexture,
  DoubleSide,
  GLSL3,
  Group,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  PerspectiveCamera,
  RawShaderMaterial,
  RedFormat,
  Scene,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
  type ShaderMaterialParameters,
} from "three";
import { FINE_SEG, Form, SEG, STRIDE, TOP_Y, WIN } from "./form";
import { raf, software, unraf, type Opts } from "./gl";
import {
  BLADE_FS,
  BLADE_VS,
  BLUR_FS,
  COPY_FS,
  FULL_VS,
  STEM_FS,
  STEM_VS,
  WALL_FS,
  WALL_VS,
} from "./shaders";

const MAX_DPR = 2;
const MAX_DT_S = 1 / 20;
const SHADOW_PX = 2048;
const COV_PX = 256;
const SHADOW_R = 1.75;
const STEM_SEG = 40;
const STEM_SIDES = 8;
const FOV_DEG = 26;
const FOV_TAN = Math.tan((FOV_DEG * Math.PI) / 360);
const TAU = Math.PI * 2;
const WALL_Z = -0.74;
const PIVOT_Y = TOP_Y;

// LAYERS
// one scene, a mesh per pass sharing geometry: lit, shadow depth, wall coverage
const LIT = 0;
const DEPTH = 1;
const COVER = 2;
const OFFSET = { polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 3 };
const NO_DEPTH = { depthTest: false, depthWrite: false };
const BLACK = 0x000000;

type U = Record<string, IUniform>;

// CLOCK
// one cycle: the ring alone, the weaving, the finished nest held, then pulled apart
const CYCLE_S = 84;
const PHASE = { start: 0.035, built: 0.6, dry: 0.68, hold: 0.79, gone: 0.975 }; // change drying span here
const START_AT = 0.2;
const REST_AT = 0.7;
const AUTO_CYCLES = 2;
const SCRUB_PER_PX = 1 / 14000; // change scrub speed here
const CLOCK_TAU_S = 0.7;
const AGE_PER_BUILD = 1;

// TURN AND SWAY
const YAW_MAX = 1.3;
const YAW_PER_PX = 0.0055;
const YAW_TAU_S = 0.5;
const IDLE_YAW = 0.16;
const IDLE_YAW_HZ = 0.021;
const SWAY_K = (TAU / 2.6) ** 2;
const SWAY_C = 2 * 0.22 * Math.sqrt(SWAY_K);
const AIR_PER_PX = 0.0009;
const AIR_TAU_S = 1.1;
const AIR_MAX = 0.9;
const SWAY_PER_AIR = 0.06;

// QUALITY
// steps down only after two windows of mostly slow frames, past a warm-up
const SLOW_MS = 26;
const WARM_FRAMES = 60;
const WINDOW_FRAMES = 90;
const SLOW_SHARE = 0.7;
const STRIKES = 2;
const MIN_SCALE = 0.6;
const MIN_LOD = 0.5;
const SAMPLES = 4;
const SAMPLES_DPR2 = 2; // change msaa at dpr 2 here
const HUD_MS = 125;
const CM_PER_UNIT = 7.5;

export type Hud = { blades: number; metres: number; stage: string; resting: boolean };

const STAGES = ["Ring", "Shoulder", "Chamber", "Belly", "Doorway", "Finished", "Unwoven"] as const;

export class Nest {
  onShown: () => void = () => {};
  onHud: (h: Hud) => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private scene = new Scene();
  private post = new Scene();
  private pivot = new Group();
  private wall: Mesh;
  private quad: Mesh;
  private camera = new PerspectiveCamera(FOV_DEG, 1, 1, 10);
  private light = new OrthographicCamera(-SHADOW_R, SHADOW_R, SHADOW_R, -SHADOW_R, 0.5, 12);
  private flat = new Camera();
  private geos: BufferGeometry[] = [];
  private mats: RawShaderMaterial[] = [];
  private fineGeo: InstancedBufferGeometry;
  private blur: RawShaderMaterial;
  private copy: RawShaderMaterial;
  private shadow: WebGLRenderTarget;
  private covA: WebGLRenderTarget;
  private covB: WebGLRenderTarget;
  private main: WebGLRenderTarget;
  private linked = false;

  private form = new Form();
  private lod = 1;
  private hq: boolean;

  // CLOCK
  private k: number;
  private kGoal: number;
  private cycles = 0;
  private resting = false;
  private steered = false;
  private build = 0;
  private age = 0;
  private dry = 0;
  private time = 0;

  // TURN, SWAY, AIR
  private yaw = 0;
  private yawGoal = 0;
  private sx = 0;
  private vx = 0;
  private sz = 0;
  private vz = 0;
  private air = 0;
  private airZ = 0;
  private wind = new Float32Array(4);
  private pressed = false;
  private dragX = 0;
  private dragY = 0;
  private hoverX = -1;
  private hoverY = -1;

  // UNIFORMS
  // shared by every pass that declares them
  private keyL = new Vector3(0.78, 0.42, 0.5).normalize();
  private u = {
    uBuild: { value: 0 },
    uAge: { value: 0 },
    uDry: { value: 0 },
    uWin: { value: WIN },
    uWind: { value: this.wind },
    uKey: { value: this.keyL },
    uBack: { value: new Vector3(-0.7, 0.25, -0.66).normalize() },
    uLight: { value: new Matrix4() },
    uShadow: { value: null as DepthTexture | null },
    uShadowPx: { value: 1 / SHADOW_PX },
    uStem: {
      value: [
        new Vector3(-1.05, 3.7, -0.12),
        new Vector3(-0.55, 2.75, 0.02),
        new Vector3(-0.06, 1.8, 0.03),
        new Vector3(-0.02, TOP_Y - 0.1, 0),
      ],
    },
  };

  private raf = 0;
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
  private frames = 0;
  private slow = 0;
  private warm = 0;
  private strikes = 0;
  private hudAt = 0;
  private hud: Hud = { blades: 0, metres: 0, stage: "Ring", resting: false };

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.hold = opts.hold;
    this.hq = opts.hq;
    const at = opts.at >= 0 ? opts.at : this.reduced ? REST_AT : START_AT;
    this.k = at;
    this.kGoal = at;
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
    const r = new WebGLRenderer({ canvas, context: gl, depth: false, stencil: false });
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.autoClear = false;
    r.sortObjects = false;
    r.setPixelRatio(1);
    r.setClearColor(BLACK, 1);
    this.renderer = r;

    // TARGETS
    // shadow depth with hardware compare; coverage is the nest seen from the key
    const depth = new DepthTexture(SHADOW_PX, SHADOW_PX, UnsignedIntType);
    depth.compareFunction = LessEqualCompare;
    depth.minFilter = LinearFilter;
    depth.magFilter = LinearFilter;
    this.shadow = new WebGLRenderTarget(SHADOW_PX, SHADOW_PX, {
      format: RedFormat,
      depthTexture: depth,
    });
    this.covA = new WebGLRenderTarget(COV_PX, COV_PX, { depthBuffer: false });
    this.covB = new WebGLRenderTarget(COV_PX, COV_PX, { depthBuffer: false });
    this.main = new WebGLRenderTarget(1, 1, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      samples: SAMPLES,
      resolveDepthBuffer: false,
    });
    this.u.uShadow.value = depth;

    // WALL
    this.wall = this.mesh(
      this.triangle(),
      this.mat(WALL_VS, WALL_FS, {
        uKey: this.u.uKey,
        uLight: this.u.uLight,
        uCov: { value: this.covA.texture },
        uTint: { value: new Vector3(0.467, 0.367, 0.25) },
        uPool: { value: new Vector2(0.4, 0.5) },
      }),
      LIT,
    );
    this.scene.add(this.wall);

    // STEM
    const dark = { defines: { SHADOW: "" } };
    const cast = { ...dark, colorWrite: false, ...OFFSET };
    const cover = { ...dark, ...NO_DEPTH };
    const stem = this.stemGeo();
    this.scene.add(
      this.mesh(stem, this.mat(STEM_VS, STEM_FS, this.u), LIT),
      this.mesh(stem, this.mat(STEM_VS, STEM_FS, this.u, cast), DEPTH),
      this.mesh(stem, this.mat(STEM_VS, STEM_FS, this.u, cover), COVER),
    );

    // STRANDS
    // flat (u, side) strip instanced per strand: long for coarse, short for fine, one buffer
    const data = new InstancedInterleavedBuffer(this.form.data, STRIDE);
    const coarse = this.strip(SEG, data, 0, this.form.coarseN);
    this.fineGeo = this.strip(FINE_SEG, data, this.form.coarseN, this.form.fineN);
    const lit = this.mat(BLADE_VS, BLADE_FS, this.u, { alphaToCoverage: true });
    const bladeCast = this.mat(BLADE_VS, BLADE_FS, this.u, cast);
    const bladeCover = this.mat(BLADE_VS, BLADE_FS, this.u, cover);
    const hang = new Group();
    hang.position.y = -PIVOT_Y;
    for (const g of [coarse, this.fineGeo])
      hang.add(
        this.mesh(g, lit, LIT),
        this.mesh(g, bladeCast, DEPTH),
        this.mesh(g, bladeCover, COVER),
      );
    this.pivot.position.y = PIVOT_Y;
    this.pivot.rotation.order = "ZXY";
    this.pivot.add(hang);
    this.scene.add(this.pivot);
    this.scene.matrixWorldAutoUpdate = false;

    // POST
    // one triangle, the material swaps per pass
    this.blur = this.mat(
      FULL_VS,
      BLUR_FS,
      {
        uTex: { value: null },
        uStep: { value: new Vector2() },
        uRes: { value: new Vector2(COV_PX, COV_PX) },
      },
      NO_DEPTH,
    );
    this.copy = this.mat(FULL_VS, COPY_FS, { uTex: { value: this.main.texture } }, NO_DEPTH);
    this.quad = this.mesh(this.triangle(), this.copy, LIT);
    this.post.add(this.quad);

    // KEY LIGHT
    this.light.position.copy(this.keyL).multiplyScalar(5);
    this.light.position.y -= 0.1;
    this.light.lookAt(0, -0.1, 0);
    this.light.updateMatrixWorld();
    this.u.uLight.value.multiplyMatrices(
      this.light.projectionMatrix,
      this.light.matrixWorldInverse,
    );
    this.fillHud();

    // COMPILE
    // all programs at once in the background, first frame only once they are linked
    const ready = [r.compileAsync(this.scene, this.camera)];
    for (const m of [this.blur, this.copy]) {
      this.quad.material = m;
      ready.push(r.compileAsync(this.post, this.flat));
    }
    Promise.all(ready)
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
  private mat(vs: string, fs: string, uniforms: U, over: ShaderMaterialParameters = {}) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vs,
      fragmentShader: fs,
      uniforms,
      side: DoubleSide,
      blending: NoBlending,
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

  private strip(seg: number, data: InstancedInterleavedBuffer, first: number, n: number) {
    const v = new Float32Array((seg + 1) * 4);
    const idx: number[] = [];
    for (let i = 0; i <= seg; i++) {
      v.set([i / seg, -1, i / seg, 1], i * 4);
      if (i < seg) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new InstancedBufferGeometry();
    g.setAttribute("position", new BufferAttribute(v, 2));
    ["aA", "aB", "aC", "aD"].forEach((name, k) =>
      g.setAttribute(name, new InterleavedBufferAttribute(data, 4, first * STRIDE + k * 4)),
    );
    g.setIndex(idx);
    g.instanceCount = n;
    this.geos.push(g);
    return g;
  }

  private stemGeo() {
    const v = new Float32Array((STEM_SEG + 1) * (STEM_SIDES + 1) * 2);
    const idx: number[] = [];
    for (let s = 0; s <= STEM_SEG; s++) {
      for (let j = 0; j <= STEM_SIDES; j++) {
        const o = (s * (STEM_SIDES + 1) + j) * 2;
        v[o] = s / STEM_SEG;
        v[o + 1] = (j / STEM_SIDES) * TAU;
        if (s < STEM_SEG && j < STEM_SIDES) {
          const a = s * (STEM_SIDES + 1) + j;
          const b = a + STEM_SIDES + 1;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(v, 2));
    g.setIndex(idx);
    this.geos.push(g);
    return g;
  }

  // HOST
  size(w: number, h: number, dpr: number) {
    this.cssW = Math.max(1, w);
    this.cssH = Math.max(1, h);
    this.dpr = dpr;
    this.sized = false;
    this.warm = 0;
    this.wake();
  }

  visibility(v: boolean) {
    this.visible = v;
    this.last = 0;
    this.warm = 0;
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.wake();
  }

  // INPUT
  // drag turns it and, pushed up, scrubs like a scroll; pointer motion is air
  press(x: number, y: number) {
    this.pressed = true;
    this.dragX = x;
    this.dragY = y;
    this.wake();
  }

  move(x: number, y: number) {
    if (this.pressed) {
      const dx = x - this.dragX;
      const dy = y - this.dragY;
      this.dragX = x;
      this.dragY = y;
      this.yawGoal = Math.max(-YAW_MAX, Math.min(YAW_MAX, this.yawGoal + dx * YAW_PER_PX));
      this.scrub(-dy * 1.6);
      return;
    }
    if (this.hoverX >= 0 && !this.reduced) {
      const dx = x - this.hoverX;
      const dy = y - this.hoverY;
      this.air = Math.max(-AIR_MAX, Math.min(AIR_MAX, this.air + dx * AIR_PER_PX));
      this.airZ = Math.max(-AIR_MAX, Math.min(AIR_MAX, this.airZ + dy * AIR_PER_PX * 0.5));
    }
    this.hoverX = x;
    this.hoverY = y;
    this.wake();
  }

  lift() {
    this.pressed = false;
    this.wake();
  }

  leave() {
    this.hoverX = -1;
    this.hoverY = -1;
  }

  wheel(px: number) {
    this.scrub(px);
  }

  key(k: string) {
    if (k === "ArrowLeft") this.yawGoal = Math.max(-YAW_MAX, this.yawGoal - 0.25);
    else if (k === "ArrowRight") this.yawGoal = Math.min(YAW_MAX, this.yawGoal + 0.25);
    else this.scrub(k === "ArrowUp" || k === "PageUp" ? -240 : 240);
    this.wake();
  }

  // SCRUB
  // forward stops at built and the clock dries it; reduced motion scrolls the drying too
  private scrub(px: number) {
    if (this.hold) return;
    const base = Math.floor(this.kGoal);
    const rest = base + REST_AT;
    const top = Math.max(this.kGoal, base + (this.reduced ? REST_AT : PHASE.built));
    const k = this.kGoal >= base + PHASE.hold ? rest : this.kGoal + px * SCRUB_PER_PX;
    this.kGoal = Math.max(base, Math.min(px > 0 ? top : rest, k));
    this.steered = true;
    this.cycles = 0;
    this.resting = this.kGoal >= rest;
    this.wake();
  }

  // CLOCK
  // the cycle into the build share, eased in and out of its ends
  private phase(c: number) {
    if (c < PHASE.start) return 0;
    if (c < PHASE.built) return (c - PHASE.start) / (PHASE.built - PHASE.start);
    if (c < PHASE.hold) return 1;
    if (c < PHASE.gone) {
      const t = (c - PHASE.hold) / (PHASE.gone - PHASE.hold);
      return 1 - t * t * (3 - 2 * t);
    }
    return 0;
  }

  // LOOP
  private wake() {
    if (this.dead || this.raf || !this.visible || !this.linked) return;
    this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    if (this.hold && this.drawn) return;
    if (!this.sized) this.resize();
    const rawMs = this.last ? now - this.last : 0;
    const dt = this.last ? Math.min(MAX_DT_S, Math.max(0, rawMs) / 1000) : 0;
    this.last = now;

    const moving = this.step(dt);
    if (moving && dt > 0) this.adapt(rawMs);
    this.render();
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    if (now - this.hudAt > HUD_MS || !moving) {
      this.hudAt = now;
      if (this.fillHud()) this.onHud(this.hud);
    }
    if (moving) this.wake();
    else this.last = 0;
  };

  // SIMULATE
  // returns whether anything still moves
  private step(dt: number) {
    const auto = !this.reduced && !this.hold && !this.resting;
    this.time += dt;
    if (auto) {
      const before = Math.floor(this.kGoal);
      this.kGoal += dt / CYCLE_S;
      if (Math.floor(this.kGoal) > before) this.cycles++;
      const c = this.kGoal - Math.floor(this.kGoal);
      if ((this.steered || this.cycles >= AUTO_CYCLES) && c >= REST_AT && c < PHASE.hold) {
        this.kGoal = Math.floor(this.kGoal) + REST_AT;
        this.resting = true;
      }
    }
    const dk = this.kGoal - this.k;
    const ease = this.reduced ? 1 - Math.exp(-dt / 0.12) : 1 - Math.exp(-dt / CLOCK_TAU_S);
    this.k = Math.abs(dk) < 1e-6 ? this.kGoal : this.k + dk * ease;
    const c = this.k - Math.floor(this.k);
    this.build = this.phase(c);
    this.age = ((c - PHASE.start) / (PHASE.built - PHASE.start)) * AGE_PER_BUILD;
    // DRY LATCH
    // colour only: dried blades stay dry while unwoven, fresh green again from the bare ring
    const dry = Math.min(1, Math.max(0, (c - PHASE.built) / (PHASE.dry - PHASE.built)));
    this.dry = this.build <= 0 ? 0 : Math.max(this.dry, dry);

    // TURN
    const idle = auto ? IDLE_YAW * Math.sin(this.time * TAU * IDLE_YAW_HZ) : 0;
    const yg = this.yawGoal + idle;
    const dy = yg - this.yaw;
    this.yaw = Math.abs(dy) < 1e-5 ? yg : this.yaw + dy * (1 - Math.exp(-dt / YAW_TAU_S));

    // AIR AND SWAY
    // the breath decays; the nest leans into it on a soft pendulum
    const decay = Math.exp(-dt / AIR_TAU_S);
    this.air *= decay;
    this.airZ *= decay;
    if (Math.abs(this.air) < 1e-4) this.air = 0;
    if (Math.abs(this.airZ) < 1e-4) this.airZ = 0;
    const breath = auto ? 0.012 * Math.sin(this.time * 0.9) : 0;
    const steps = dt > 0 ? 3 : 0;
    for (let i = 0; i < steps; i++) {
      const h = dt / steps;
      const fx = SWAY_K * (this.air * SWAY_PER_AIR + breath) - SWAY_K * this.sx - SWAY_C * this.vx;
      this.vx += fx * h;
      this.sx += this.vx * h;
      const fz = SWAY_K * this.airZ * SWAY_PER_AIR * 0.6 - SWAY_K * this.sz - SWAY_C * this.vz;
      this.vz += fz * h;
      this.sz += this.vz * h;
    }
    this.wind[0] = this.vx * 0.04;
    this.wind[1] = 0;
    this.wind[2] = this.vz * 0.04;
    this.wind[3] = this.time;

    // PIVOT
    // lean, then yaw, about the knot
    this.pivot.rotation.x = this.sz;
    this.pivot.rotation.y = this.yaw;
    this.pivot.rotation.z = -this.sx;

    const settled =
      Math.abs(this.kGoal - this.k) < 1e-5 &&
      Math.abs(yg - this.yaw) < 1e-4 &&
      Math.abs(this.sx) + Math.abs(this.vx) + Math.abs(this.sz) + Math.abs(this.vz) < 1e-4 &&
      this.air === 0 &&
      this.airZ === 0;
    return auto || this.pressed || !settled;
  }

  // QUALITY
  // sustained slow frames thin the strands, then lower the resolution; ?hq pins full
  private adapt(ms: number) {
    if (this.hq || ms <= 0 || ms > 200) return;
    if (this.warm < WARM_FRAMES) {
      this.warm++;
      return;
    }
    this.frames++;
    if (ms > SLOW_MS) this.slow++;
    if (this.frames < WINDOW_FRAMES) return;
    this.strikes = this.slow > WINDOW_FRAMES * SLOW_SHARE ? this.strikes + 1 : 0;
    this.frames = 0;
    this.slow = 0;
    if (this.strikes < STRIKES) return;
    this.strikes = 0;
    this.warm = 0;
    if (this.lod > MIN_LOD) {
      this.lod = Math.max(MIN_LOD, this.lod * 0.85);
      this.fineGeo.instanceCount = Math.round(this.form.fineN * this.lod);
    } else if (this.scale > MIN_SCALE) {
      this.scale = Math.max(MIN_SCALE, this.scale * 0.85);
      this.sized = false;
    }
  }

  // HUD
  private fillHud() {
    const f = this.form;
    const n = f.count(this.build);
    const blades = f.fixed + n;
    const metres = Math.round(((f.fixedLen + f.lengthTo[n]) * CM_PER_UNIT) / 10) / 10;
    const c = this.k - Math.floor(this.k);
    const resting = this.resting || (this.build >= 1 && c < PHASE.hold);
    let stage: string = STAGES[0];
    if (c >= PHASE.hold) stage = this.build > 0.02 ? "Unweaving" : STAGES[6];
    else if (this.build >= 1) stage = STAGES[5];
    else if (this.build > f.marks[2]) stage = STAGES[4];
    else if (this.build > f.marks[1]) stage = STAGES[3];
    else if (this.build > f.marks[0]) stage = STAGES[2];
    else if (this.build > 0.004) stage = STAGES[1];
    const h = this.hud;
    if (h.blades === blades && h.metres === metres && h.stage === stage && h.resting === resting)
      return false;
    h.blades = blades;
    h.metres = metres;
    h.stage = stage;
    h.resting = resting;
    return true;
  }

  // CAMERA
  // eye a little below the middle so the mouth shows; wide: right of the title, tall: centred
  private frameCam() {
    const a = this.cssW / this.cssH;
    const wide = a >= 1;
    const halfH = 1.62;
    const halfW = 0.95;
    const need = wide ? halfH / 0.84 : Math.max(halfH / 0.74, halfW / (0.86 * a));
    const D = need / FOV_TAN;
    const ty = -0.12;
    const sx = wide ? Math.min(0.32, 0.12 + (a - 1) * 0.36) : 0;
    const sy = wide ? 0.02 : -0.08;
    const cam = this.camera;
    cam.position.set(0, ty - D * 0.09, D);
    cam.lookAt(0, ty, 0);
    cam.near = D * 0.4;
    cam.far = D * 2.5;
    cam.setViewOffset(a, 1, (-sx / 2) * a, sy / 2, a, 1);
    const far = D - WALL_Z;
    const hh = FOV_TAN * far * 1.6;
    const hw = hh * a * 1.2;
    this.wall.position.set(-hw, ty - hh, WALL_Z);
    this.wall.scale.set(hw * 2, hh * 2, 1);
  }

  private resize() {
    const dpr = Math.min(this.dpr || 1, MAX_DPR) * this.scale;
    const w = Math.max(1, Math.round(this.cssW * dpr));
    const h = Math.max(1, Math.round(this.cssH * dpr));
    const samples = dpr > 1.5 && !this.hq ? SAMPLES_DPR2 : SAMPLES;
    if (this.main.samples !== samples) {
      this.main.samples = samples;
      this.main.dispose();
    }
    this.renderer.setSize(w, h, false);
    this.main.setSize(w, h);
    this.frameCam();
    this.sized = true;
  }

  // RENDER
  private render() {
    const r = this.renderer;
    const u = this.u;
    u.uBuild.value = this.build;
    u.uAge.value = this.age;
    u.uDry.value = this.dry;
    this.scene.updateMatrixWorld();

    // SHADOW
    r.setRenderTarget(this.shadow);
    r.clear(true, true, false);
    this.light.layers.set(DEPTH);
    r.render(this.scene, this.light);

    // COVERAGE, SOFTENED
    r.setRenderTarget(this.covA);
    r.clear(true, false, false);
    this.light.layers.set(COVER);
    r.render(this.scene, this.light);
    for (let i = 0; i < 2; i++) {
      const st = (1 + i * 1.2) / COV_PX;
      this.soften(this.covA, this.covB, st, 0);
      this.soften(this.covB, this.covA, 0, st);
    }

    // SCENE
    r.setRenderTarget(this.main);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);
    this.pass(this.copy, null);
  }

  private soften(from: WebGLRenderTarget, to: WebGLRenderTarget, x: number, y: number) {
    const u = this.blur.uniforms;
    u.uTex.value = from.texture;
    (u.uStep.value as Vector2).set(x, y);
    this.pass(this.blur, to);
  }

  private pass(m: RawShaderMaterial, to: WebGLRenderTarget | null) {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.post, this.flat);
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of [this.shadow, this.covA, this.covB, this.main]) t.dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }
}
