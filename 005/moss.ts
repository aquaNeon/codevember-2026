import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  CubeTexture,
  DataTexture,
  DataUtils,
  DepthTexture,
  DoubleSide,
  FloatType,
  FrontSide,
  GLSL3,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LessEqualCompare,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  PerspectiveCamera,
  RGBAFormat,
  RawShaderMaterial,
  Scene,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
  type TextureDataType,
} from "three";
import { CELLS, FAR_S, Field, N, cellOf } from "./field";
import { quad, scatter, sphere, sprig, stalk } from "./geometry";
import { ALBEDO_FS, BASE_FS, CUSHION_FS, HEIGHT_FS, NORMAL_FS } from "./rock";
import {
  BUMP_FS,
  CANOPY_FS,
  DEPTH_FS,
  DEPTH_VS,
  DEW_FS,
  DEW_VS,
  EARLY_S,
  OWN_MAX_S,
  QUAD_VS,
  ROCK_FS,
  ROCK_VS,
  SPRIG_FS,
  SPRIG_VS,
  STALK_FS,
  STALK_VS,
  TOUCHES,
} from "./shaders";

export type Hud = { cover: number; patches: number; growing: boolean; held: boolean };
export type Opts = {
  reducedMotion: boolean;
  coarse: boolean;
  forceGl: boolean;
  perf: boolean;
  at: number;
};

const MAX_DPR = 2;
const MAX_PX = 5.4e6; // change pixel cap here
const MAX_DT_S = 0.05;
const SPRIGS = 92000; // change sprig count here
const STALKS = 4200;
const DEWS = 1500;
const COARSE_DIV = 4;
const COARSE_SCALE = 1.75;
const TILE = 4;
const TILES = 6 * TILE * TILE;
const BASE_PX = 256;
const ROCK_PX = 1024;
const CANOPY_PX = 256;
const SHADOW_PX = 1536;
const SHADOW_SPAN = 1.32;
const GRID = 176;
const CAM_Z = 5.2;
const BG = 0x08090a; // change background here

// MOTION
const YAW_RAD = -0.35;
const PITCH_RAD = 0.2;
const PITCH_MAX_RAD = 0.95;
const TURN_PX = 5;
const SPIN_TAU_S = 0.55;
const DRIFT_S = 150; // change drift speed here
const PITCH_TAU_S = 5;

// GROWTH
const START = [-0.36, 0.5, 0.79];
const SEED_R = 0.085;
const START_LEAD_S = 2;
const SEED_LEAD_S = 0.05;
const SEED_HOLD = 1;
const MATURE_S = 18;
const SPROUT_S = 6;
const FIT_S = 32;
const CLOCK_SHARE = 0.4;
const BINS = 160;
const SCRUB_TAU_S = 0.07; // change slider lag here
const GROWN_S = 60;
const WASH_S = 1.5;
const HUD_MS = 250;

// TOUCH
const TOUCH_K = 90;
const TOUCH_C = 7;
const TOUCH_STEP = 0.07;

const KEY = new Vector3(-0.62, 0.66, 0.42).normalize();
const RIM = new Vector3(0.8, 0.28, -0.56).normalize();

type U = Record<string, IUniform>;
type Job = () => void;

const raf = (fn: FrameRequestCallback): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id);
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

const PREC = `precision highp float;
precision highp int;
precision highp samplerCube;
precision highp sampler2DShadow;
`;

export class Moss {
  onHud: (h: Hud) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(30, 1, 1, 12);
  private flat = new Camera();
  private scene = new Scene();
  private depth = new Scene();
  private quad: Mesh;
  private geos: BufferGeometry[] = [];
  private mats: RawShaderMaterial[] = [];
  private cubes: WebGLCubeRenderTarget[] = [];
  private made = new Set<WebGLCubeRenderTarget>();
  private shadow: WebGLRenderTarget;
  private height: WebGLCubeRenderTarget;
  private base: WebGLCubeRenderTarget;
  private cushion: WebGLCubeRenderTarget;
  private normal: WebGLCubeRenderTarget;
  private albedo: WebGLCubeRenderTarget;
  private canopy: WebGLCubeRenderTarget;
  private bump: WebGLCubeRenderTarget;
  private canopyMat: RawShaderMaterial;
  private bumpMat: RawShaderMaterial;
  private bakeMats: RawShaderMaterial[] = [];
  private fieldTex: CubeTexture;
  private fieldData: Uint16Array[] = [];
  private field = new Field();
  private stone = new Float32Array(CELLS);
  private tiles: Mesh[] = [];
  private tileDir: Vector3[] = [];
  private tileBorn = new Float32Array(TILES).fill(FAR_S);
  private tileOf = new Uint8Array(CELLS);

  private key = new Vector3();
  private rim = new Vector3();
  private sky = new Vector3();
  private eye = new Vector3();
  private ray = new Vector3();
  private hit = new Vector3();
  private rot = new Matrix4();
  private inv = new Matrix4();
  private shadowMat = new Matrix4();
  private touch = Array.from({ length: TOUCHES }, () => new Vector4(0, 2, 0, 0));
  private touchV = new Float32Array(TOUCHES);
  private touchTo = new Float32Array(TOUCHES);
  private touchAt = -1;
  private u: U;
  private jobs: Job[] = [];

  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private drawn = false;
  private dead = false;
  private compiled = false;
  private dirty = true;
  private shape = true;
  private reduced: boolean;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private rad = 1;
  private cx = 0;
  private cy = 0;
  private focal = 1;

  private t = 0;
  private stampS = 0;
  private settleS = 0;
  private seeds = 0;
  private wash = -1;
  private startS = 0;
  private held = false;
  private part = 0;
  private partTo = 0;
  private pivot = -FAR_S;
  private span = new Vector2(-FAR_S, 0);
  private arriveOwn = new Float32Array(BINS + 1);
  private arrive = new Float32Array(BINS + 1);
  private front = new Float32Array(BINS + 1);
  private curve = new Float32Array(BINS + 1);
  private yaw = YAW_RAD;
  private pitch = PITCH_RAD;
  private vYaw = 0;
  private vPitch = 0;
  private drift = 0;
  private dragging = false;
  private turned = false;
  private downX = 0;
  private downY = 0;
  private px = 0;
  private py = 0;
  private hudAt = -1e9;
  private hud: Hud = { cover: -1, patches: 0, growing: false, held: false };

  // TIMER
  private gl: WebGL2RenderingContext;
  private ext: { TIME_ELAPSED_EXT: number } | null = null;
  private query: WebGLQuery | null = null;
  private open = false;
  private perfSum = 0;
  private perfN = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.t = Math.max(0, opts.at);
    const r = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    const gl = r.getContext() as WebGL2RenderingContext;
    if (!opts.forceGl && software(gl)) {
      r.dispose();
      r.forceContextLoss();
      throw new Error("software gl");
    }
    this.gl = gl;
    this.renderer = r;
    r.debug.checkShaderErrors = import.meta.env.DEV || opts.perf;
    r.setPixelRatio(1);
    r.setClearColor(BG, 1);
    if (opts.perf) this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");

    // TARGETS
    const rockPx = opts.coarse ? ROCK_PX / 2 : ROCK_PX;
    this.height = this.cube(rockPx, FloatType, false);
    this.height.texture.minFilter = NearestFilter;
    this.height.texture.magFilter = NearestFilter;
    this.base = this.cube(BASE_PX, HalfFloatType, false);
    this.cushion = this.cube(BASE_PX, UnsignedByteType, false);
    this.normal = this.cube(rockPx, UnsignedByteType, true);
    this.albedo = this.cube(rockPx, UnsignedByteType, true);
    this.canopy = this.cube(CANOPY_PX, HalfFloatType, true);
    this.bump = this.cube(CANOPY_PX, HalfFloatType, false);
    const depthTex = new DepthTexture(SHADOW_PX, SHADOW_PX, UnsignedIntType);
    depthTex.compareFunction = LessEqualCompare;
    depthTex.minFilter = LinearFilter;
    depthTex.magFilter = LinearFilter;
    this.shadow = new WebGLRenderTarget(SHADOW_PX, SHADOW_PX, {
      depthTexture: depthTex,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
    });

    // FIELD
    const faces: DataTexture[] = [];
    for (let f = 0; f < 6; f++) {
      const data = new Uint16Array(N * N * 4);
      this.fieldData.push(data);
      faces.push(new DataTexture(data, N, N, RGBAFormat, HalfFloatType));
    }
    this.fieldTex = new CubeTexture(faces as never);
    this.fieldTex.format = RGBAFormat;
    this.fieldTex.type = HalfFloatType;
    this.fieldTex.minFilter = LinearFilter;
    this.fieldTex.magFilter = LinearFilter;
    this.fieldTex.generateMipmaps = false;

    this.u = {
      uKey: { value: this.key },
      uRim: { value: this.rim },
      uSky: { value: this.sky },
      uShadow: { value: depthTex },
      uShadowMat: { value: this.shadowMat },
      uHeight: { value: this.height.texture },
      uBase: { value: this.base.texture },
      uCushion: { value: this.cushion.texture },
      uNormal: { value: this.normal.texture },
      uAlbedo: { value: this.albedo.texture },
      uCanopy: { value: this.canopy.texture },
      uBump: { value: this.bump.texture },
      uField: { value: this.fieldTex },
      uTouch: { value: this.touch },
      uScale: { value: opts.coarse ? COARSE_SCALE : 1 },
      uNow: { value: 0 },
      uPivot: { value: this.span },
      uWash: { value: 3 },
      uFace: { value: 0 },
      uCells: { value: 27 },
      uCorners: { value: 8 },
      uTexel: { value: 1.5 / rockPx },
    };

    // SCENE
    const ball = sphere(opts.coarse ? GRID / 2 : GRID);
    this.geos.push(ball);
    this.add(this.scene, new Mesh(ball, this.mat(ROCK_VS, ROCK_FS, { side: FrontSide })));
    const cast = this.mat(DEPTH_VS, DEPTH_FS, {
      side: FrontSide,
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 4,
    });
    this.add(this.depth, new Mesh(ball, cast));
    this.plant(opts.coarse);

    // PASSES
    const tri = new BufferGeometry();
    tri.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.geos.push(tri);
    const pass = { depthTest: false, depthWrite: false };
    this.canopyMat = this.mat(QUAD_VS, CANOPY_FS, pass);
    this.bumpMat = this.mat(QUAD_VS, BUMP_FS, pass);
    this.bakeMats = [HEIGHT_FS, BASE_FS, CUSHION_FS, NORMAL_FS, ALBEDO_FS].map((s) =>
      this.mat(QUAD_VS, s, pass),
    );
    this.quad = new Mesh(tri, this.canopyMat);
    this.quad.frustumCulled = false;
    this.queue();

    // COMPILE
    const ready = [r.compileAsync(this.scene, this.camera), r.compileAsync(this.depth, this.flat)];
    for (const m of [...this.bakeMats, this.canopyMat, this.bumpMat]) {
      this.quad.material = m;
      ready.push(r.compileAsync(this.quad, this.flat));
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

  private cube(size: number, type: TextureDataType, mips: boolean) {
    const rt = new WebGLCubeRenderTarget(size, {
      type,
      depthBuffer: false,
      generateMipmaps: mips,
      minFilter: mips ? LinearMipmapLinearFilter : LinearFilter,
      magFilter: LinearFilter,
    });
    this.cubes.push(rt);
    return rt;
  }

  private mat(vs: string, fs: string, over = {}) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: PREC + vs,
      fragmentShader: PREC + fs,
      uniforms: this.u,
      side: DoubleSide,
      ...over,
    });
    this.mats.push(m);
    return m;
  }

  private add(to: Scene, mesh: Mesh) {
    mesh.frustumCulled = false;
    to.add(mesh);
  }

  // PLANTING
  // one draw per cube tile so hidden and unborn tiles cost nothing
  private plant(coarse: boolean) {
    const tile = (x: number, y: number, z: number) => cellOf(x, y, z, TILE);
    const d = this.field.dir;
    for (let c = 0; c < CELLS; c++) this.tileOf[c] = tile(d[c * 3], d[c * 3 + 1], d[c * 3 + 2]);
    const div = coarse ? COARSE_DIV : 1;
    const { root, rand } = scatter(Math.round(SPRIGS / div), TILES, tile);
    const leaf = sprig(18, 1);
    const mat = this.mat(SPRIG_VS, SPRIG_FS);
    for (let i = 0; i < TILES; i++) {
      const g = new InstancedBufferGeometry();
      g.setAttribute("aLeaf", leaf.aLeaf);
      g.setAttribute("aEdge", leaf.aEdge);
      g.setIndex(leaf.index);
      instance(g, root[i], rand[i]);
      this.geos.push(g);
      const mesh = new Mesh(g, mat);
      const mid = new Vector3();
      for (let k = 0; k < root[i].length; k += 4)
        mid.add(this.ray.set(root[i][k], root[i][k + 1], root[i][k + 2]));
      mesh.position.copy(mid.normalize());
      mesh.visible = false;
      this.tileDir.push(mid);
      this.tiles.push(mesh);
      this.add(this.scene, mesh);
    }
    const all = () => 0;
    const few = scatter(Math.round(STALKS / Math.sqrt(div)), 1, all);
    const st = stalk(new InstancedBufferGeometry());
    instance(st, few.root[0], few.rand[0]);
    this.add(this.scene, new Mesh(st, this.mat(STALK_VS, STALK_FS)));
    const drops = scatter(Math.round(DEWS / div), 1, all);
    const dq = quad(new InstancedBufferGeometry());
    instance(dq, drops.root[0], drops.rand[0]);
    const dew = new Mesh(dq, this.mat(DEW_VS, DEW_FS, { alphaToCoverage: true }));
    dew.renderOrder = 2;
    this.add(this.scene, dew);
    this.geos.push(st, dq);
  }

  // BAKE
  // the stone, one face per frame so the gpu never stalls
  private queue() {
    const [high, base, cush, norm, alb] = this.bakeMats;
    for (let f = 0; f < 6; f++) this.jobs.push(() => this.pass(high, this.height, f));
    for (let f = 0; f < 6; f++)
      this.jobs.push(() => {
        this.pass(base, this.base, f);
        this.pass(cush, this.cushion, f);
      });
    this.jobs.push(() => this.read());
    for (let f = 0; f < 6; f++) this.jobs.push(() => this.pass(norm, this.normal, f));
    for (let f = 0; f < 6; f++) this.jobs.push(() => this.pass(alb, this.albedo, f));
    this.jobs.push(() => this.height.dispose());
  }

  private pass(m: RawShaderMaterial, to: WebGLCubeRenderTarget, face: number) {
    const tex = to.texture;
    const mips = tex.generateMipmaps;
    this.u.uFace.value = face;
    m.uniformsNeedUpdate = true;
    this.quad.material = m;
    tex.generateMipmaps = mips && (face === 5 || !this.made.has(to));
    this.made.add(to);
    this.renderer.setRenderTarget(to, face);
    this.renderer.render(this.quad, this.flat);
    tex.generateMipmaps = mips;
  }

  private read() {
    this.renderer.setRenderTarget(null);
    const buf = new Uint16Array(BASE_PX * BASE_PX * 4);
    const f = this.field;
    for (let face = 0; face < 6; face++) {
      this.renderer.readRenderTargetPixels(this.base, 0, 0, BASE_PX, BASE_PX, buf, face);
      for (let c = face * N * N; c < (face + 1) * N * N; c++) {
        const p = cellOf(f.dir[c * 3], f.dir[c * 3 + 1], f.dir[c * 3 + 2], BASE_PX);
        const o = (p - face * BASE_PX * BASE_PX) * 4;
        const lim = DataUtils.fromHalfFloat(buf[o + 1]);
        const crack = DataUtils.fromHalfFloat(buf[o + 2]);
        this.stone[c] = DataUtils.fromHalfFloat(buf[o]);
        f.limit[c] = lim;
        f.speed[c] = (0.046 + 0.038 * lim) * lumps(f.dir, c * 3) + 0.145 * crack;
      }
    }
    if (this.reduced && !this.t) this.t = GROWN_S;
    this.seed(START[0], START[1], START[2], -START_LEAD_S, 0);
  }

  private seed(x: number, y: number, z: number, at: number, hold: number) {
    this.field.seed(x, y, z, at, SEED_R, hold);
    this.seeds++;
    this.upload();
  }

  // UPLOAD
  // times are stored relative to now to stay inside half float precision
  private upload() {
    const f = this.field;
    this.stampS = this.t;
    this.tileBorn.fill(FAR_S);
    this.settleS = 0;
    this.startS = 0;
    for (let face = 0; face < 6; face++) {
      const data = this.fieldData[face];
      for (let i = 0; i < N * N; i++) {
        const c = face * N * N + i;
        const s = f.time[c];
        const rel = (v: number) => DataUtils.toHalfFloat(clamp(v - this.t, -200, 200));
        data[i * 4] = rel(s);
        data[i * 4 + 1] = DataUtils.toHalfFloat(f.hold[c]);
        data[i * 4 + 2] = rel(f.own[c]);
        const a = f.arrival(c);
        if (a === FAR_S) continue;
        const k = this.tileOf[c];
        this.tileBorn[k] = f.patch(c) < FAR_S ? -FAR_S : Math.min(this.tileBorn[k], a);
        if (a > this.settleS) this.settleS = a;
        if (a < this.startS) this.startS = a;
      }
    }
    this.settleS += MATURE_S;
    this.startS -= EARLY_S;
    this.measure();
    for (const face of this.fieldTex.images as unknown as DataTexture[]) face.needsUpdate = true;
    this.fieldTex.needsUpdate = true;
    this.shape = true;
    this.wake();
  }

  // HOST
  size(w: number, h: number, dpr: number) {
    this.w = w || 1;
    this.h = h || 1;
    this.dpr = Math.min(dpr || 1, MAX_DPR);
    this.sized = false;
    this.dirty = true;
    this.wake();
  }

  visibility(on: boolean) {
    this.visible = on;
    this.last = 0;
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.dirty = true;
    this.wake();
  }

  // INPUT
  press(x: number, y: number, touch: boolean) {
    this.dragging = true;
    this.turned = false;
    this.downX = this.px = x;
    this.downY = this.py = y;
    this.vYaw = 0;
    this.vPitch = 0;
    if (touch) this.brush(x, y);
    this.wake();
  }

  move(x: number, y: number, dtMs: number) {
    if (this.dragging && !this.turned && Math.hypot(x - this.downX, y - this.downY) > TURN_PX) {
      this.turned = true;
      this.release();
    }
    if (this.turned) {
      const dx = (x - this.px) / this.rad;
      const dy = (y - this.py) / this.rad;
      const s = Math.max(8, dtMs) / 1000;
      this.yaw += dx;
      this.pitch = clamp(this.pitch + dy, -PITCH_MAX_RAD, PITCH_MAX_RAD);
      this.vYaw = dx / s;
      this.vPitch = dy / s;
      this.px = x;
      this.py = y;
      this.dirty = true;
    } else this.brush(x, y);
    this.wake();
  }

  lift(tap: boolean) {
    const click = tap && this.dragging && !this.turned;
    this.dragging = false;
    this.turned = false;
    if (click && this.cast(this.downX, this.downY)) this.sow(this.hit);
    this.wake();
  }

  leave() {
    this.release();
    this.wake();
  }

  keydown(k: string) {
    if (k === "Enter" || k === " ") {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 0.75;
      this.inv.copy(this.rot).transpose();
      this.hit.set(r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r));
      this.sow(this.hit.transformDirection(this.inv));
      return;
    }
    this.vYaw += k === "ArrowLeft" ? -1.6 : k === "ArrowRight" ? 1.6 : 0;
    this.vPitch += k === "ArrowUp" ? -1.2 : k === "ArrowDown" ? 1.2 : 0;
    this.wake();
  }

  wipe() {
    if (this.wash >= 0 || !this.seeds) return;
    this.wash = 0;
    this.wake();
  }

  private sow(p: Vector3) {
    if (this.wash >= 0) this.scrubbed();
    this.held = false;
    this.unpivot();
    if (this.seeds && this.t >= this.settleS) {
      this.field.fit(FIT_S);
      this.upload();
      this.t = this.settleS;
    }
    this.seed(p.x, p.y, p.z, this.t - SEED_LEAD_S, SEED_HOLD);
  }

  private scrubbed() {
    this.wash = -1;
    this.held = false;
    this.pivot = -FAR_S;
    this.field.clear();
    this.seeds = 0;
    this.t = 0;
    this.upload();
  }

  // COVERAGE
  // takes the growth clock over; eased so a jump on the track never pops
  cover(part: number) {
    if (this.wash >= 0) this.scrubbed();
    if (!this.seeds) this.seed(START[0], START[1], START[2], -START_LEAD_S, 0);
    if (!this.held) {
      this.t = Math.min(this.t, this.settleS);
      this.pivot = this.t > this.startS + 0.1 ? this.t : -FAR_S;
      this.measure();
      this.part = this.partAt(this.t);
      this.held = true;
    }
    this.partTo = clamp(part, 0, 1);
    this.wake();
  }

  private growing() {
    return this.seeds > 0 && !this.held && this.wash < 0 && this.t < this.settleS;
  }

  // CURVE
  // moss mass over time plus a share of plain clock, so late specks get slider travel too
  private measure() {
    const f = this.field;
    const bin = this.arrive;
    const own = this.arriveOwn;
    const span = this.settleS - this.startS;
    const slot = (t: number) => clamp(Math.round(((t - this.startS) / span) * BINS), 0, BINS);
    bin.fill(0);
    own.fill(0);
    let n = 0;
    for (let c = 0; c < CELLS; c++) {
      const a = f.front(c);
      const b = f.patch(c);
      if (a === FAR_S && b === FAR_S) continue;
      if (a <= b) bin[slot(a)]++;
      else own[slot(b)]++;
      n++;
    }
    const at = (k: number) => this.startS + (k / BINS) * span;
    for (let i = 0; i <= BINS; i++) {
      let s = 0;
      for (let k = 0; k < i; k++) if (bin[k]) s += bin[k] * mass(at(i) - at(k));
      this.front[i] = s;
    }
    for (let i = 0; i <= BINS; i++) {
      let s = this.front[i];
      for (let k = 0; k <= BINS; k++) if (own[k]) s += own[k] * mass(this.ownAge(at(i), at(k)));
      this.curve[i] = n ? (1 - CLOCK_SHARE) * (s / n) + (CLOCK_SHARE * i) / BINS : 0;
    }
  }

  private sample(curve: Float32Array, t: number) {
    const x = clamp((t - this.startS) / (this.settleS - this.startS), 0, 1) * BINS;
    const i = Math.min(BINS - 1, Math.floor(x));
    return curve[i] + (curve[i + 1] - curve[i]) * (x - i);
  }

  // PIVOT
  // below the takeover time seeded patches shrink in step with the main growth
  private ownPart(t: number) {
    return clamp(this.sample(this.front, t) / (this.sample(this.front, this.pivot) || 1), 0, 1);
  }

  private ownAge(t: number, at: number) {
    const p = this.pivot;
    if (t >= p || at >= p) return t - at;
    return (Math.min(p - at, OWN_MAX_S) + EARLY_S) * this.ownPart(t) - EARLY_S;
  }

  private unpivot() {
    const own = this.field.own;
    for (let c = 0; c < CELLS; c++)
      if (own[c] < FAR_S) own[c] = this.t - this.ownAge(this.t, own[c]);
    this.pivot = -FAR_S;
  }

  private partAt(t: number) {
    return this.seeds ? this.sample(this.curve, t) : 0;
  }

  private timeAt(p: number) {
    if (p <= 0) return this.startS;
    let i = 0;
    while (i < BINS - 1 && this.curve[i + 1] < p) i++;
    const d = this.curve[i + 1] - this.curve[i];
    const x = i + (d > 0 ? clamp((p - this.curve[i]) / d, 0, 1) : 1);
    return this.startS + (x / BINS) * (this.settleS - this.startS);
  }

  // CAST
  // ray against the stone, refined with its baked height
  private cast(x: number, y: number) {
    this.inv.copy(this.rot).transpose();
    const o = this.eye;
    const d = this.ray;
    d.set((x - this.cx) / this.focal, -(y - this.cy) / this.focal, -1);
    d.transformDirection(this.inv);
    const b = o.dot(d);
    const oo = o.dot(o);
    let r = 1.06;
    for (let i = 0; i < 6; i++) {
      const h = b * b - oo + r * r;
      if (h < 0) return i > 0;
      this.hit
        .copy(d)
        .multiplyScalar(-b - Math.sqrt(h))
        .add(o)
        .normalize();
      r = 1 + this.stone[cellOf(this.hit.x, this.hit.y, this.hit.z)];
    }
    return true;
  }

  // BRUSH
  // a trail of damped springs; the newest follows the pointer
  private brush(x: number, y: number) {
    if (!this.cast(x, y)) return this.release();
    const p = this.hit;
    let i = this.touchAt;
    if (i >= 0) {
      const q = this.touch[i];
      const g = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
      if (g < TOUCH_STEP) return;
      this.touchTo[i] = 0;
    }
    i = 0;
    for (let k = 1; k < TOUCHES; k++)
      if (Math.abs(this.touch[k].w) < Math.abs(this.touch[i].w)) i = k;
    this.touch[i].set(p.x, p.y, p.z, 0);
    this.touchV[i] = 0;
    this.touchTo[i] = 1;
    this.touchAt = i;
  }

  private release() {
    if (this.touchAt >= 0) this.touchTo[this.touchAt] = 0;
    this.touchAt = -1;
  }

  private spring(dt: number) {
    let live = false;
    for (let i = 0; i < TOUCHES; i++) {
      const q = this.touch[i];
      const to = this.touchTo[i];
      if (q.w === to && this.touchV[i] === 0) continue;
      live = true;
      if (this.reduced) {
        q.w = to;
        this.touchV[i] = 0;
        continue;
      }
      const k = to ? TOUCH_K * 2.2 : TOUCH_K;
      const c = to ? TOUCH_C * 3.4 : TOUCH_C;
      this.touchV[i] += ((to - q.w) * k - this.touchV[i] * c) * dt;
      q.w += this.touchV[i] * dt;
      if (Math.abs(to - q.w) > 0.003 || Math.abs(this.touchV[i]) > 0.02) continue;
      q.w = to;
      this.touchV[i] = 0;
    }
    return live;
  }

  // LOOP
  private wake() {
    if (!this.raf && this.visible && !this.dead && this.compiled) this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    const job = this.jobs.shift();
    if (job) {
      job();
      return this.wake();
    }
    const dt = this.last ? clamp((now - this.last) / 1000, 0, MAX_DT_S) : 0;
    this.last = now;
    if (!this.sized) this.resize();
    const moving = this.step(dt);
    this.begin();
    this.draw();
    this.end();
    this.report(now, moving);
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    if (moving || this.ext) this.wake();
    else this.last = 0;
  };

  private step(dt: number) {
    const growing = this.growing();
    let moving = this.dirty;
    this.dirty = false;
    if (growing || this.wash >= 0) {
      this.t += dt;
      this.shape = true;
      moving = true;
    }
    if (this.reduced && growing) this.t = this.settleS;

    // SCRUB
    if (this.held && this.part !== this.partTo) {
      const k = this.reduced ? 1 : 1 - Math.exp(-dt / SCRUB_TAU_S);
      this.part += (this.partTo - this.part) * k;
      if (Math.abs(this.partTo - this.part) < 5e-4) this.part = this.partTo;
      this.t = this.timeAt(this.part);
      this.shape = true;
      moving = true;
    }

    // WASH
    if (this.wash >= 0) {
      this.wash += this.reduced ? WASH_S : dt;
      if (this.wash >= WASH_S) this.scrubbed();
    }
    const w = clamp(this.wash / WASH_S, 0, 1);
    this.u.uWash.value = this.wash < 0 ? 3 : 1.35 - 2.75 * (w * (0.4 + 0.6 * w));
    this.u.uNow.value = this.t - this.stampS;
    this.span.set(this.pivot - this.stampS, this.pivot > this.t ? this.ownPart(this.t) : 1);

    // SPIN
    if (!this.dragging) {
      const k = Math.exp(-dt / SPIN_TAU_S);
      this.yaw += this.vYaw * dt;
      this.pitch = clamp(this.pitch + this.vPitch * dt, -PITCH_MAX_RAD, PITCH_MAX_RAD);
      this.vYaw = Math.abs(this.vYaw) < 2e-3 ? 0 : this.vYaw * k;
      this.vPitch = Math.abs(this.vPitch) < 2e-3 ? 0 : this.vPitch * k;
      if (this.vYaw || this.vPitch) moving = true;
      if (!this.reduced) {
        const back = PITCH_RAD - this.pitch;
        if (Math.abs(back) > 2e-3) {
          this.pitch += back * (1 - Math.exp(-dt / PITCH_TAU_S));
          moving = true;
        }
        const to = growing ? (Math.PI * 2) / DRIFT_S : 0;
        this.drift += (to - this.drift) * (1 - Math.exp(-dt / 1.5));
        if (this.drift < 2e-4 && !to) this.drift = 0;
        else moving = true;
        this.yaw += this.drift * dt;
      }
    }
    return this.spring(dt) || moving;
  }

  // RESIZE
  // sphere placement is mirrored by .still in index.html
  private resize() {
    const pxr = Math.min(this.dpr, Math.sqrt(MAX_PX / (this.w * this.h)));
    this.renderer.setSize(Math.round(this.w * pxr), Math.round(this.h * pxr), false);
    const tall = this.w / this.h < 10 / 11;
    const phone = tall && this.w <= 640;
    this.rad = tall ? Math.min(this.w * 0.4, this.h * 0.26) : Math.min(this.w, this.h) * 0.31;
    this.cx = this.w / 2;
    this.cy = this.h * (phone ? 0.5 : tall ? 0.42 : 0.48);
    this.focal = this.rad * Math.sqrt(CAM_Z * CAM_Z - 1);
    const near = CAM_Z - 1.7;
    const far = CAM_Z + 1.7;
    const p = this.camera.projectionMatrix;
    const e = p.elements;
    e.fill(0);
    e[0] = (2 * this.focal) / this.w;
    e[5] = (2 * this.focal) / this.h;
    e[8] = 1 - (2 * this.cx) / this.w;
    e[9] = (2 * this.cy) / this.h - 1;
    e[10] = -(far + near) / (far - near);
    e[11] = -1;
    e[14] = (-2 * far * near) / (far - near);
    this.camera.projectionMatrixInverse.copy(p).invert();
    this.sized = true;
  }

  // POSE
  // the stone stays put; camera and lights turn around it
  private pose() {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this.rot.set(cy, 0, sy, 0, sp * sy, cp, -sp * cy, 0, -cp * sy, sp, cp * cy, 0, 0, 0, 0, 1);
    this.inv.copy(this.rot).transpose();
    this.key.copy(KEY).transformDirection(this.inv);
    this.rim.copy(RIM).transformDirection(this.inv);
    this.sky.set(0, 1, 0.25).transformDirection(this.inv);
    this.eye.set(0, 0, 1).transformDirection(this.inv).multiplyScalar(CAM_Z);
    const c = this.camera;
    c.matrixAutoUpdate = false;
    c.matrix.copy(this.inv).setPosition(this.eye);
    c.matrixWorldNeedsUpdate = true;

    // SHADOW CAMERA
    const m = this.shadowMat.elements;
    const x = this.ray.set(this.key.z, 0, -this.key.x).normalize();
    const y = this.hit.crossVectors(this.key, x);
    const s = 1 / SHADOW_SPAN;
    for (let i = 0; i < 3; i++) {
      m[i * 4] = x.getComponent(i) * s;
      m[i * 4 + 1] = y.getComponent(i) * s;
      m[i * 4 + 2] = -this.key.getComponent(i) * s;
    }
  }

  private draw() {
    const r = this.renderer;
    if (this.shape) {
      for (let f = 0; f < 6; f++) this.pass(this.canopyMat, this.canopy, f);
      for (let f = 0; f < 6; f++) this.pass(this.bumpMat, this.bump, f);
      this.shape = false;
    }
    this.pose();
    this.hit.copy(this.eye).normalize();
    for (let i = 0; i < TILES; i++)
      this.tiles[i].visible =
        this.tileBorn[i] < this.t + EARLY_S && this.tileDir[i].dot(this.hit) > -0.42;
    r.setRenderTarget(this.shadow);
    r.render(this.depth, this.flat);
    r.setRenderTarget(null);
    r.render(this.scene, this.camera);
  }

  private report(now: number, moving: boolean) {
    if (now - this.hudAt < HUD_MS && moving) return;
    this.hudAt = now;
    const h = this.hud;
    const washed = this.wash < 0 ? 1 : 1 - this.wash / WASH_S;
    const cover = Math.round((this.held ? this.part : this.partAt(this.t)) * washed * 1000) / 10;
    const growing = this.growing();
    if (
      cover === h.cover &&
      this.seeds === h.patches &&
      growing === h.growing &&
      this.held === h.held
    )
      return;
    h.cover = cover;
    h.patches = this.seeds;
    h.growing = growing;
    h.held = this.held;
    this.onHud(h);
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
    console.info(`moss gpu ${(this.perfSum / this.perfN).toFixed(2)} ms, t ${this.t.toFixed(1)} s`);
    this.perfSum = 0;
    this.perfN = 0;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    this.jobs.length = 0;
    if (this.query) this.gl.deleteQuery(this.query);
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.cubes.forEach((c) => c.dispose());
    this.shadow.depthTexture?.dispose();
    this.shadow.dispose();
    this.fieldTex.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// LUMPS
// cheap smooth noise so fronts bulge instead of running straight
function lumps(d: Float32Array, o: number) {
  const x = d[o] * 5.2 + 1.7 * Math.sin(d[o + 1] * 4.1 + 0.6);
  const y = d[o + 1] * 5.7 + 1.7 * Math.sin(d[o + 2] * 3.7 + 2.1);
  const z = d[o + 2] * 4.9 + 1.7 * Math.sin(d[o] * 4.4 + 4.0);
  return Math.max(0.6, 1 + 0.32 * (Math.sin(x) + Math.sin(y + x * 0.6) + Math.sin(z - y * 0.7)));
}

function mass(age: number) {
  if (age <= 0) return 0;
  return 0.8 * Math.min(1, age / SPROUT_S) + 0.2 * Math.min(1, age / MATURE_S);
}

function instance(g: InstancedBufferGeometry, root: number[], rand: number[]) {
  g.setAttribute("aRoot", new InstancedBufferAttribute(new Float32Array(root), 4));
  g.setAttribute("aRnd", new InstancedBufferAttribute(new Float32Array(rand), 4));
  g.instanceCount = root.length / 4;
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
