import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  CustomBlending,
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
  Matrix3,
  Matrix4,
  Mesh,
  MinEquation,
  NearestFilter,
  OneFactor,
  PerspectiveCamera,
  RGBAFormat,
  RGFormat,
  RawShaderMaterial,
  RepeatWrapping,
  Scene,
  UnsignedByteType,
  UnsignedIntType,
  Vector3,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
  type PixelFormat,
  type TextureDataType,
} from "three";
import {
  BASE_FS,
  DETAIL_FS,
  FIELDS_FS,
  FINE_FS,
  GRAIN_FS,
  IDS_FS,
  QUAD_VS,
  RELAX_FS,
  SEED_FS,
  STATE_FS,
  STEEL_FS,
} from "./bake";
import { chip, fastener, grid } from "./geometry";
import { BOLT_AT, PREC } from "./glsl";
import {
  BOLT_CAST_VS,
  BOLT_FS,
  BOLT_VS,
  CHIP_CAST_FS,
  CHIP_CAST_VS,
  CHIP_FS,
  CHIP_VS,
  MOTE_FS,
  MOTE_VS,
  VOID_FS,
} from "./parts";
import { COARSE_N, NEVER_Y, PLATES, Plates, rng } from "./plates";
import { DRY_FS, RUN_FS, RUN_VS, streaks } from "./streaks";
import { CAST_FS, CAST_VS, CUBE_FS, CUBE_VS, INNER_FS, INNER_VS, LAYER_FS } from "./surface";

export type Opts = {
  reducedMotion: boolean;
  coarse: boolean;
  forceGl: boolean;
  perf: boolean;
  age: number;
};

const MAX_DPR = 2;
const MAX_PX = 5.6e6; // change pixel cap here
const MAX_DT_S = 0.05;
const YEARS = 40;
const PLAY_YRS_S = 2.4; // change playback speed here
const PLAY_TAU_S = 0.35;
const MAP_PX = 1024; // change texture size here
const EIK_PX = 512;
const EIK_LOW_PX = 256;
const PASSES = 8;
const LOW_STEPS = 240;
const HIGH_STEPS = 72;
const GRID = 240; // change mesh density here
const SHADOW_PX = 2048;
const SHADOW_SPAN = 1.86;
const LAYERS = [0.034, 0.068];
const HOLE_Y = 24;
const KNOB_TAU_S = 0.22;
const MOTES = 70; // change dust count here
const CAM_Z = 6.6;
const BG = 0x08090a; // change together with the page colour in index.html
const DETAIL_PX = 512;
const HASH_PX = 256;

// FRAMING
// cube half side in short side units; mirrored by .still in index.html
const FRAME = { wide: { unit: 0.245, y: 0.465 }, tall: { unit: 0.275, y: 0.46 }, tallBelow: 0.8 };

// MOTION
const YAW_RAD = -0.62;
const PITCH_RAD = 0.42;
const PITCH_MAX_RAD = 0.95;
const SPIN_TAU_S = 0.5;
const DRIFT_S = 130; // change idle turn period here
const DRIFT_IDLE_S = 60;
const DRIFT_TAU_S = 1.2;
const FLOAT_UNIT = 0.018; // change float height here
const DRAG_RAD = 3.2;
const TAP_PX = 5;

// TONES
const TONES = [
  ["#804626", "#47261b", "#755330"],
  ["#80562f", "#4b3523", "#806238"],
];

// SHEAR
// bolt index and the year its head lets go
const SHEARED = [
  [17, 33.5],
  [2, 36],
  [10, 34.5],
];

const OFFSET = { polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4 };
const KEY = new Vector3(-0.6, 0.68, 0.46).normalize();
const FN = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
].map((v) => new Vector3(v[0], v[1], v[2]));

type U = Record<string, IUniform>;
type Job = () => void;

const raf = (fn: FrameRequestCallback): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
const unraf = (id: number) =>
  typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id);
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

export class Rust {
  onAge: (age: number, playing: boolean) => void = () => {};
  onShown: () => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(30, 1, 1, 14);
  private flat = new Camera();
  private scene = new Scene();
  private depth = new Scene();
  private quad: Mesh;
  private geos: BufferGeometry[] = [];
  private mats: RawShaderMaterial[] = [];
  private cubes: WebGLCubeRenderTarget[] = [];
  private made = new Set<WebGLCubeRenderTarget>();
  private shadow: WebGLRenderTarget;
  private detail: WebGLRenderTarget;
  private fine: WebGLRenderTarget;
  private steel: WebGLCubeRenderTarget;
  private wet: WebGLCubeRenderTarget;
  private dryMat: RawShaderMaterial;
  private runMat: RawShaderMaterial;
  private base: WebGLCubeRenderTarget;
  private fields: WebGLCubeRenderTarget;
  private grain: WebGLCubeRenderTarget;
  private ids: WebGLCubeRenderTarget;
  private state: WebGLCubeRenderTarget;
  private low: WebGLCubeRenderTarget[];
  private high: WebGLCubeRenderTarget[];
  private seedMat: RawShaderMaterial;
  private relaxMat: RawShaderMaterial;
  private stateMat: RawShaderMaterial;
  private bakes: RawShaderMaterial[];
  private faceMesh: Mesh[] = [];
  private faceCast: Mesh[] = [];
  private layers: Mesh[][] = [[], [], [], [], [], []];
  private chipMesh: Mesh[] = [];
  private chipCast: Mesh[] = [];
  private plates = new Plates();
  private hashTex = new DataTexture(hash(), HASH_PX, HASH_PX, RGFormat);
  private seedTex: DataTexture;
  private plateTex: DataTexture;
  private boltLife!: InstancedBufferAttribute;
  private jobs: Job[] = [];
  private u: U;

  private rot = new Matrix4();
  private rot3 = new Matrix3();
  private inv = new Matrix4();
  private shadowMat = new Matrix4();
  private eye = new Vector3();
  private key = new Vector3();
  private a = new Vector3();
  private b = new Vector3();

  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private drawn = false;
  private dead = false;
  private compiled = false;
  private dirty = true;
  private shape = true;
  private stale = 63;
  private reduced: boolean;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private cx = 0;
  private cy = 0;
  private unit = 1;
  private focal = 1;
  private eikPx: number;

  private age = 0;
  private playing = false;
  private until = YEARS;
  private pace = 0;
  private humidity = 0.55;
  private knobs = [0.55, 0.35, 0.5, 0];
  private knobTo = [0.55, 0.35, 0.5, 0];
  private tint = new Color();
  private easing = false;
  private yaw = YAW_RAD;
  private pitch = PITCH_RAD;
  private vYaw = 0;
  private vPitch = 0;
  private drift = 0;
  private idle = 0;
  private time = 0;
  private down = false;
  private turned = false;
  private px = 0;
  private py = 0;
  private downX = 0;
  private downY = 0;
  private dragAt = 0;

  // TIMER
  private gl: WebGL2RenderingContext;
  private ext: { TIME_ELAPSED_EXT: number } | null = null;
  private query: WebGLQuery | null = null;
  private open = false;
  private perfSum = 0;
  private perfN = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.age = opts.age;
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
    const map = opts.coarse ? MAP_PX / 2 : MAP_PX;
    this.eikPx = opts.coarse ? EIK_LOW_PX : EIK_PX;
    this.base = this.cube(map, HalfFloatType, RGBAFormat, "mip");
    this.fields = this.cube(map, HalfFloatType, RGBAFormat, "mip");
    this.grain = this.cube(map, UnsignedByteType, RGBAFormat, "mip");
    this.ids = this.cube(map, UnsignedByteType, RGBAFormat, "near");
    this.state = this.cube(map, HalfFloatType, RGFormat, "mip");
    this.wet = this.cube(map, HalfFloatType, RGBAFormat, "lin");
    const eik = (n: number, f: "near" | "lin") => this.cube(n, HalfFloatType, RGBAFormat, f);
    this.low = [eik(EIK_LOW_PX, "near"), eik(EIK_LOW_PX, "near")];
    this.high = [eik(this.eikPx, "lin"), eik(this.eikPx, "lin")];
    const tile = () =>
      new WebGLRenderTarget(DETAIL_PX, DETAIL_PX, {
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
        wrapS: RepeatWrapping,
        wrapT: RepeatWrapping,
        anisotropy: opts.coarse ? 2 : 8,
      });
    this.detail = tile();
    this.fine = tile();
    this.steel = this.cube(map, UnsignedByteType, RGBAFormat, "mip");
    const sp = opts.coarse ? SHADOW_PX / 2 : SHADOW_PX;
    const depthTex = new DepthTexture(sp, sp, UnsignedIntType);
    depthTex.compareFunction = LessEqualCompare;
    depthTex.minFilter = LinearFilter;
    depthTex.magFilter = LinearFilter;
    this.shadow = new WebGLRenderTarget(sp, sp, {
      depthTexture: depthTex,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
    });
    this.seedTex = new DataTexture(this.plates.seeds, PLATES, 6, RGBAFormat, FloatType);
    this.plateTex = new DataTexture(this.plates.table, PLATES, 6, RGBAFormat, FloatType);
    this.hashTex.needsUpdate = this.seedTex.needsUpdate = this.plateTex.needsUpdate = true;

    this.u = {
      uRot: { value: this.rot3 },
      uEye: { value: this.eye },
      uShadow: { value: depthTex },
      uShadowMat: { value: this.shadowMat },
      uFields: { value: this.fields.texture },
      uGrain: { value: this.grain.texture },
      uBase: { value: this.base.texture },
      uIds: { value: this.ids.texture },
      uState: { value: this.state.texture },
      uFine: { value: this.fine.texture },
      uSteel: { value: this.steel.texture },
      uDetail: { value: this.detail.texture },
      uHash: { value: this.hashTex },
      uSeeds: { value: this.seedTex },
      uPlates: { value: this.plateTex },
      uStreak: { value: this.wet.texture },
      uPrev: { value: this.low[0].texture },
      uN: { value: EIK_LOW_PX },
      uUse: { value: 0 },
      uReach: { value: 1 },
      uRing: { value: 8 },
      uFace: { value: 0 },
      uAge: { value: 0 },
      uTime: { value: 0 },
      uSalt: { value: 0.35 },
      uFlake: { value: 0.5 },
      uMarch: { value: opts.coarse ? 2 : 5 },
      uTexel: { value: 1.6 / map },
      uFresh: { value: new Color(TONES[0][0]) },
      uBrown: { value: new Color(TONES[0][1]) },
      uOchre: { value: new Color(TONES[0][2]) },
    };

    // CUBE
    const face = grid(opts.coarse ? 96 : GRID);
    const wall = grid(20);
    this.geos.push(face, wall);
    for (let f = 0; f < 6; f++) {
      const own = { ...this.u, uFace: { value: f } };
      const top = this.mat(CUBE_VS, CUBE_FS, { side: FrontSide, alphaToCoverage: true }, own);
      const cast = this.mat(CAST_VS, CAST_FS, { colorWrite: false, ...OFFSET }, own);
      this.faceMesh.push(this.add(this.scene, face, top));
      this.faceCast.push(this.add(this.depth, face, cast));
      const box = { ...own, uDeep: { value: 0.13 } };
      this.add(this.scene, wall, this.mat(INNER_VS, INNER_FS, { side: BackSide }, box));
      for (const deep of LAYERS) {
        const skin = { ...own, uDeep: { value: deep } };
        const over = { side: FrontSide, alphaToCoverage: true };
        this.layers[f].push(this.add(this.scene, wall, this.mat(INNER_VS, LAYER_FS, over, skin)));
      }
    }
    this.fit();
    this.shards(opts.coarse);
    this.dust();

    // PASSES
    const tri = new BufferGeometry();
    tri.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.geos.push(tri);
    const pass = { depthTest: false, depthWrite: false };
    const bake = (fs: string) => this.mat(QUAD_VS, fs, pass);
    this.seedMat = bake(SEED_FS);
    this.relaxMat = bake(RELAX_FS);
    this.stateMat = bake(STATE_FS);
    this.bakes = [BASE_FS, FIELDS_FS, GRAIN_FS, IDS_FS, DETAIL_FS, FINE_FS, STEEL_FS].map(bake);
    this.dryMat = bake(DRY_FS);
    this.runMat = this.mat(RUN_VS, RUN_FS, {
      ...pass,
      transparent: true,
      blending: CustomBlending,
      blendEquation: MinEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    });
    this.quad = new Mesh(tri, this.stateMat);
    this.quad.frustumCulled = false;
    this.queue();

    // COMPILE
    const ready = [r.compileAsync(this.scene, this.camera), r.compileAsync(this.depth, this.flat)];
    for (const m of [
      this.seedMat,
      this.relaxMat,
      this.stateMat,
      this.dryMat,
      this.runMat,
      ...this.bakes,
    ]) {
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

  private cube(
    size: number,
    type: TextureDataType,
    format: PixelFormat,
    filter: "mip" | "lin" | "near",
  ) {
    const near = filter === "near";
    const rt = new WebGLCubeRenderTarget(size, {
      type,
      format,
      depthBuffer: false,
      generateMipmaps: filter === "mip",
      minFilter: near ? NearestFilter : filter === "mip" ? LinearMipmapLinearFilter : LinearFilter,
      magFilter: near ? NearestFilter : LinearFilter,
    });
    this.cubes.push(rt);
    return rt;
  }

  private mat(vs: string, fs: string, over = {}, uniforms: U = this.u) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: PREC + vs,
      fragmentShader: PREC + fs,
      uniforms,
      side: DoubleSide,
      ...over,
    });
    this.mats.push(m);
    return m;
  }

  private add(to: Scene, g: BufferGeometry, m: RawShaderMaterial) {
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    to.add(mesh);
    return mesh;
  }

  // BOLTS
  // four per face; onset years come from the baked field
  private fit() {
    const g = fastener();
    const at = new Float32Array(24 * 4);
    const life = new Float32Array(24 * 4);
    const r = rng(5);
    for (let i = 0; i < 24; i++) {
      const f = Math.floor(i / 4);
      at.set([i & 1 ? BOLT_AT : -BOLT_AT, i & 2 ? BOLT_AT : -BOLT_AT, f, 0], i * 4);
      life.set([2 + 10 * r(), 200, r(), r()], i * 4);
    }
    for (const [i, yr] of SHEARED) life[i * 4 + 1] = yr;
    g.setAttribute("aAt", new InstancedBufferAttribute(at, 4));
    this.boltLife = new InstancedBufferAttribute(life, 4);
    g.setAttribute("aLife", this.boltLife);
    g.setDrawRange(0, g.getAttribute("aP").count);
    g.instanceCount = 24;
    this.geos.push(g);
    this.add(this.scene, g, this.mat(BOLT_VS, BOLT_FS));
    this.add(this.depth, g, this.mat(BOLT_CAST_VS, VOID_FS, { colorWrite: false, ...OFFSET }));
  }

  // CHIPS
  // one per plate that can lift, drawn per face so hidden faces cost nothing
  private shards(coarse: boolean) {
    const top = this.mat(CHIP_VS, CHIP_FS, { alphaToCoverage: true });
    const cast = this.mat(CHIP_CAST_VS, CHIP_CAST_FS, { colorWrite: false, ...OFFSET });
    const shape = chip(coarse ? 5 : 8, coarse ? 4 : 8);
    this.geos.push(shape);
    const r = rng(23);
    const big = COARSE_N * COARSE_N;
    for (let f = 0; f < 6; f++) {
      const cell: number[] = [];
      const ext: number[] = [];
      for (let i = 0; i < PLATES; i++) {
        const o = f * PLATES + i;
        if (!this.plates.can(o)) continue;
        cell.push(this.plates.seeds[o * 4], this.plates.seeds[o * 4 + 1], f, i);
        ext.push(i < big ? 0.2 : 0.12, r() * Math.PI * 2, r(), r());
      }
      const g = new InstancedBufferGeometry();
      g.setAttribute("aV", shape.getAttribute("aV"));
      g.setIndex(shape.getIndex());
      g.setAttribute("aCell", new InstancedBufferAttribute(new Float32Array(cell), 4));
      g.setAttribute("aExt", new InstancedBufferAttribute(new Float32Array(ext), 4));
      g.instanceCount = cell.length / 4;
      this.geos.push(g);
      this.chipMesh.push(this.add(this.scene, g, top));
      this.chipCast.push(this.add(this.depth, g, cast));
    }
  }

  private dust() {
    const g = new InstancedBufferGeometry();
    const shape = [-1, -0.6, 0, 1, -0.8, 0, 0.3, 0.9, 0, -1, -0.6, 0, 0.3, 0.9, 0, -0.8, 0.7, 0];
    g.setAttribute("aV", new BufferAttribute(new Float32Array(shape), 3));
    const r = rng(41);
    const seeds = () => Float32Array.from({ length: MOTES * 4 }, r);
    g.setAttribute("aSeed", new InstancedBufferAttribute(seeds(), 4));
    g.setAttribute("aSeed2", new InstancedBufferAttribute(seeds(), 4));
    g.setDrawRange(0, 6);
    g.instanceCount = MOTES;
    this.geos.push(g);
    this.add(this.scene, g, this.mat(MOTE_VS, MOTE_FS));
  }

  // BAKE
  // a slice per frame so the gpu never stalls
  private queue() {
    const [base, fields, grain, ids, detail, fine, steel] = this.bakes;
    const each = (fn: (f: number) => void) => {
      for (let f = 0; f < 6; f++) this.jobs.push(() => fn(f));
    };
    const flat = (m: RawShaderMaterial, to: WebGLRenderTarget) =>
      this.jobs.push(() => {
        this.quad.material = m;
        this.renderer.setRenderTarget(to);
        this.renderer.render(this.quad, this.flat);
      });
    flat(detail, this.detail);
    flat(fine, this.fine);
    each((f) => this.pass(steel, this.steel, f));
    each((f) => this.pass(base, this.base, f));
    this.creep(this.low, EIK_LOW_PX, LOW_STEPS, null);
    this.creep(this.high, this.eikPx, HIGH_STEPS, this.low[0]);
    each((f) => this.read(f));
    each((f) => {
      this.u.uPrev.value = this.high[0].texture;
      this.pass(fields, this.fields, f);
    });
    each((f) => this.pass(grain, this.grain, f));
    each((f) => this.pass(ids, this.ids, f));
    this.jobs.push(() => {
      for (const t of [...this.low, ...this.high, this.wet]) t.dispose();
    });
  }

  private creep(
    pair: WebGLCubeRenderTarget[],
    n: number,
    steps: number,
    from: WebGLCubeRenderTarget | null,
  ) {
    this.jobs.push(() => {
      this.u.uN.value = n;
      this.u.uUse.value = from ? 1 : 0;
      this.u.uPrev.value = (from ?? this.grain).texture;
      for (let f = 0; f < 6; f++) this.pass(this.seedMat, pair[0], f);
    });
    for (let s = 0; s < steps; s += PASSES)
      this.jobs.push(() => {
        for (let k = 0; k < PASSES; k++) {
          this.u.uPrev.value = pair[k & 1].texture;
          for (let f = 0; f < 6; f++) this.pass(this.relaxMat, pair[1 - (k & 1)], f);
        }
      });
  }

  private pass(m: RawShaderMaterial, to: WebGLCubeRenderTarget, face: number, mips?: boolean) {
    const tex = to.texture;
    const on = tex.generateMipmaps;
    this.u.uFace.value = face;
    m.uniformsNeedUpdate = true;
    this.quad.material = m;
    tex.generateMipmaps = on && (mips ?? (face === 5 || !this.made.has(to)));
    this.made.add(to);
    this.renderer.setRenderTarget(to, face);
    this.renderer.render(this.quad, this.flat);
    tex.generateMipmaps = on;
  }

  // READBACK
  // rust arrival under each plate and bolt
  private read(f: number) {
    const n = this.eikPx;
    const buf = new Uint16Array(n * n * 4);
    this.renderer.setRenderTarget(null);
    this.renderer.readRenderTargetPixels(this.high[0], 0, 0, n, n, buf, f);
    const at = (s: number, t: number) => {
      const x = clamp(Math.floor((s * 0.5 + 0.5) * n), 0, n - 1);
      const y = clamp(Math.floor((t * 0.5 + 0.5) * n), 0, n - 1);
      return DataUtils.fromHalfFloat(buf[(y * n + x) * 4]);
    };
    const p = this.plates;
    for (let i = 0; i < PLATES; i++) {
      const o = f * PLATES + i;
      p.onset[o] = Math.min(NEVER_Y, at(p.seeds[o * 4], p.seeds[o * 4 + 1]));
    }
    for (let i = f * 4; i < f * 4 + 4; i++) {
      const s = i & 1 ? BOLT_AT : -BOLT_AT;
      const t = i & 2 ? BOLT_AT : -BOLT_AT;
      let best = 200;
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        best = Math.min(best, at(s + 0.205 * Math.cos(a), t + 0.205 * Math.sin(a)));
      }
      this.boltLife.setX(i, best);
    }
    this.boltLife.needsUpdate = true;
    this.drain(f, at);
    if (f === 5) this.lifts();
  }

  // DRAIN
  // runs traced once per upright face, splatted as earliest arrival
  private drain(f: number, at: (s: number, t: number) => number) {
    this.pass(this.dryMat, this.wet, f);
    if (f === 2 || f === 3) return;
    const g = streaks(f, at);
    const tri = this.quad.geometry;
    this.quad.geometry = g;
    const clear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.pass(this.runMat, this.wet, f);
    this.renderer.autoClear = clear;
    this.quad.geometry = tri;
    g.dispose();
  }

  private lifts() {
    this.plates.schedule(this.u.uFlake.value as number);
    this.plateTex.needsUpdate = true;
    this.shape = true;
    this.dirty = true;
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
    this.touch();
  }

  // PUBLIC
  setAge(t: number) {
    this.age = clamp(t, 0, 1) * YEARS;
    this.playing = false;
    this.pace = 0;
    this.shape = true;
    this.touch();
  }

  play(on: boolean, until = 1) {
    if (on && this.age >= YEARS - 0.05) this.age = 0;
    this.until = until * YEARS;
    if (this.until <= this.age) this.until = YEARS;
    this.playing = on;
    this.onAge(this.age / YEARS, this.playing);
    this.shape = true;
    this.touch();
  }

  tune(humidity: number, salt: number, flake: number, tone: number) {
    this.knobTo[0] = humidity;
    this.knobTo[1] = salt;
    this.knobTo[2] = flake;
    this.knobTo[3] = tone;
    if (!this.drawn) this.settle(1);
    else this.easing = true;
    this.touch();
  }

  // KNOBS
  // eased, so a jump on a slider never pops
  private settle(k: number) {
    const v = this.knobs;
    let left = 0;
    for (let i = 0; i < 4; i++) {
      v[i] += (this.knobTo[i] - v[i]) * k;
      if (Math.abs(this.knobTo[i] - v[i]) < 2e-3) v[i] = this.knobTo[i];
      left += Math.abs(this.knobTo[i] - v[i]);
    }
    this.humidity = v[0];
    this.u.uSalt.value = v[1];
    this.u.uFlake.value = v[2];
    this.shade(this.u.uFresh, 0, v[3]);
    this.shade(this.u.uBrown, 1, v[3]);
    this.shade(this.u.uOchre, 2, v[3]);
    this.lifts();
    this.easing = left > 0;
  }

  private shade(u: IUniform, i: number, k: number) {
    (u.value as Color).set(TONES[0][i]).lerp(this.tint.set(TONES[1][i]), k);
  }

  turn(dir: number) {
    if (this.reduced) this.yaw += dir * 0.4;
    else this.vYaw += dir * 1.8;
    this.touch();
  }

  // INPUT
  press(x: number, y: number) {
    this.down = true;
    this.turned = false;
    this.px = this.downX = x;
    this.py = this.downY = y;
    this.vYaw = this.vPitch = 0;
    this.dragAt = performance.now();
    this.touch();
  }

  drag(x: number, y: number) {
    if (!this.down) return;
    if (!this.turned && Math.hypot(x - this.downX, y - this.downY) < TAP_PX) return;
    if (!this.turned) {
      this.turned = true;
      this.px = x;
      this.py = y;
    }
    const k = DRAG_RAD / Math.min(this.w, this.h);
    const dx = (x - this.px) * k;
    const dy = (y - this.py) * k;
    const now = performance.now();
    const s = Math.max(8, now - this.dragAt) / 1000;
    this.yaw += dx;
    this.pitch = clamp(this.pitch + dy, -PITCH_MAX_RAD, PITCH_MAX_RAD);
    this.vYaw += (dx / s - this.vYaw) * 0.5;
    this.vPitch += (dy / s - this.vPitch) * 0.5;
    this.dragAt = now;
    this.px = x;
    this.py = y;
    this.touch();
  }

  lift() {
    if (!this.down) return;
    this.down = false;
    if (performance.now() - this.dragAt > 80) this.vYaw = this.vPitch = 0;
    if (!this.turned) this.knock(this.downX, this.downY);
    this.touch();
  }

  // KNOCK
  // ray against the unworn cube, in its own space
  private knock(x: number, y: number) {
    const d = this.a.set((x - this.cx) / this.focal, -(y - this.cy) / this.focal, -1);
    this.inv.copy(this.rot).transpose();
    d.transformDirection(this.inv);
    const o = this.eye;
    let best = 1e9;
    let face = -1;
    for (let f = 0; f < 6; f++) {
      const n = FN[f];
      const k = d.dot(n);
      if (k >= 0) continue;
      const t = (1 - o.dot(n)) / k;
      const p = this.b.copy(d).multiplyScalar(t).add(o);
      if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1.02 || t > best) continue;
      best = t;
      face = f;
    }
    if (face < 0) return;
    const p = this.b.copy(d).multiplyScalar(best).add(o);
    const s = [-p.z, p.z, p.x, p.x, p.x, -p.x][face];
    const t = [-p.y, -p.y, p.z, -p.z, -p.y, -p.y][face];
    this.plates.knock(face, s, t, this.u.uAge.value as number);
  }

  // LOOP
  private touch() {
    this.idle = 0;
    this.dirty = true;
    this.wake();
  }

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
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    if (moving || this.stale || this.ext) this.wake();
    else this.last = 0;
  };

  private step(dt: number) {
    let moving = this.dirty;
    this.dirty = false;
    this.idle += dt;

    // AGE
    const left = this.until - this.age;
    const goal = this.playing ? PLAY_YRS_S * clamp(left / 1.2 + 0.08, 0, 1) : 0;
    this.pace += (goal - this.pace) * (1 - Math.exp(-dt / PLAY_TAU_S));
    if (this.playing) {
      this.age = Math.min(this.until, this.age + this.pace * dt);
      if (left < 0.02) {
        this.playing = false;
        this.pace = 0;
      }
      this.onAge(this.age / YEARS, this.playing);
      this.shape = true;
      this.idle = 0;
      moving = true;
    }

    if (this.easing) {
      this.settle(this.reduced ? 1 : 1 - Math.exp(-dt / KNOB_TAU_S));
      moving = true;
    }

    this.u.uAge.value = this.age * (0.55 + 0.82 * this.humidity);

    // KNOCKS
    if (this.plates.step(this.reduced ? 1 : dt)) {
      this.plateTex.needsUpdate = true;
      this.shape = true;
      moving = true;
    }

    // SPIN
    if (!this.down) {
      const k = this.reduced ? 0 : Math.exp(-dt / SPIN_TAU_S);
      this.yaw += this.vYaw * dt;
      this.pitch = clamp(this.pitch + this.vPitch * dt, -PITCH_MAX_RAD, PITCH_MAX_RAD);
      this.vYaw = Math.abs(this.vYaw) < 2e-3 ? 0 : this.vYaw * k;
      this.vPitch = Math.abs(this.vPitch) < 2e-3 ? 0 : this.vPitch * k;
      if (this.vYaw || this.vPitch) moving = true;
    }
    const to = this.reduced || this.down || this.idle > DRIFT_IDLE_S ? 0 : 1;
    this.drift += (to - this.drift) * (1 - Math.exp(-dt / DRIFT_TAU_S));
    if (!to && this.drift < 1e-3) this.drift = 0;
    else moving = true;
    this.yaw += ((this.drift * Math.PI * 2) / DRIFT_S) * dt;
    this.time += this.drift * dt;
    this.u.uTime.value = this.time;
    return moving;
  }

  // RESIZE
  private resize() {
    const pxr = Math.min(this.dpr, Math.sqrt(MAX_PX / (this.w * this.h)));
    this.renderer.setSize(Math.round(this.w * pxr), Math.round(this.h * pxr), false);
    const f = this.w / this.h < FRAME.tallBelow ? FRAME.tall : FRAME.wide;
    this.unit = Math.min(this.w, this.h) * f.unit;
    this.cx = this.w / 2;
    this.focal = this.unit * (CAM_Z - 1);
    this.sized = true;
  }

  private project() {
    const f = this.w / this.h < FRAME.tallBelow ? FRAME.tall : FRAME.wide;
    const bob = this.reduced ? 0 : Math.sin(this.time * 0.55) * FLOAT_UNIT * this.unit;
    this.cy = this.h * f.y + bob;
    const near = CAM_Z - 3.6;
    const far = CAM_Z + 3.6;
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
  }

  // POSE
  // the cube stays put; camera and lights turn around it
  private pose() {
    const sway = this.reduced ? 0 : Math.sin(this.time * 0.37) * 0.02;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch + sway);
    const sp = Math.sin(this.pitch + sway);
    this.rot.set(cy, 0, sy, 0, sp * sy, cp, -sp * cy, 0, -cp * sy, sp, cp * cy, 0, 0, 0, 0, 1);
    this.rot3.setFromMatrix4(this.rot);
    this.inv.copy(this.rot).transpose();
    this.key.copy(KEY).transformDirection(this.inv);
    this.eye.set(0, 0, 1).transformDirection(this.inv).multiplyScalar(CAM_Z);
    const c = this.camera;
    c.matrixAutoUpdate = false;
    c.matrix.copy(this.inv).setPosition(this.eye);
    c.matrixWorldNeedsUpdate = true;

    // SHADOW CAMERA
    const m = this.shadowMat.elements;
    const x = this.a.set(this.key.z, 0, -this.key.x).normalize();
    const y = this.b.crossVectors(this.key, x);
    const s = 1 / SHADOW_SPAN;
    for (let i = 0; i < 3; i++) {
      m[i * 4] = x.getComponent(i) * s;
      m[i * 4 + 1] = y.getComponent(i) * s;
      m[i * 4 + 2] = -this.key.getComponent(i) * s;
    }
  }

  // AGING
  // faces in view redraw at once, hidden ones one per frame
  private evolve() {
    if (this.shape) {
      this.stale = 63;
      this.shape = false;
    }
    if (!this.stale) return;
    let last = -1;
    let spare = 1;
    let todo = 0;
    for (let f = 0; f < 6; f++) {
      if (!(this.stale & (1 << f))) continue;
      const seen = this.faceMesh[f].visible || !this.drawn;
      if (!seen && spare-- <= 0) continue;
      todo |= 1 << f;
      last = f;
    }
    for (let f = 0; f < 6; f++)
      if (todo & (1 << f)) this.pass(this.stateMat, this.state, f, f === last);
    this.stale &= ~todo;
  }

  private draw() {
    const r = this.renderer;
    this.project();
    this.pose();
    for (let f = 0; f < 6; f++) {
      const near = this.eye.dot(FN[f]);
      const lit = this.key.dot(FN[f]) > -0.05;
      this.faceMesh[f].visible = near > 0.8;
      for (const m of this.layers[f])
        m.visible = near > 0.8 && (this.u.uAge.value as number) > HOLE_Y;
      this.chipMesh[f].visible = near > -1.5;
      this.faceCast[f].visible = lit;
      this.chipCast[f].visible = lit && near > -1.5;
    }
    this.evolve();
    r.setRenderTarget(this.shadow);
    r.render(this.depth, this.flat);
    r.setRenderTarget(null);
    r.render(this.scene, this.camera);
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
    console.info(`rust gpu ${(this.perfSum / this.perfN).toFixed(2)} ms, ${this.age.toFixed(1)} y`);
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
    this.detail.dispose();
    this.fine.dispose();
    this.hashTex.dispose();
    this.seedTex.dispose();
    this.plateTex.dispose();
    this.shadow.depthTexture?.dispose();
    this.shadow.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

// HASH
// green repeats red one lattice step along z
function hash() {
  const r = rng(7);
  const n = HASH_PX;
  const base = Uint8Array.from({ length: n * n }, () => r() * 256);
  const out = new Uint8Array(n * n * 2);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      out[(y * n + x) * 2] = base[y * n + x];
      out[(y * n + x) * 2 + 1] = base[((y + 17) % n) * n + ((x + 37) % n)];
    }
  return out;
}

function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
