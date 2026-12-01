// GARDEN
// renderer, clock and loop; dom-free so it runs in a worker or on the page

import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  CustomBlending,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  GLSL3,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  LinearSRGBColorSpace,
  Matrix4,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
  type ShaderMaterialParameters,
} from "three";
import { raf, software, unraf, type Opts } from "./gl";
import {
  END_D,
  G0_D,
  HEAD_STRIDE,
  LEAF_STRIDE,
  MAX_NODES,
  NUT_MAX_D,
  nutOf,
  Plant,
  ROWS,
  SEED_STRIDE,
  SPINE_N,
  TWIG_N,
  TWIG_ROW,
  type Stage,
} from "./plant";
import {
  BG_FS,
  BG_VS,
  FLORETS,
  FLORET_SEG,
  FLORET_FS,
  FLORET_VS,
  GROUND_FS,
  GROUND_VS,
  HEAD_FS,
  HEAD_RINGS,
  HEAD_SIDES,
  HEAD_VS,
  LEAF_FS,
  LEAF_GU,
  LEAF_GV,
  LEAF_VS,
  SEED_FS,
  SEED_VS,
  SOFT_FS,
  TUBE_FS,
  TUBE_SIDES,
  TUBE_VS,
} from "./shaders";

const MAX_DPR = 2;
const MAX_DT_S = 1 / 20;
const FOV_DEG = 26;
const TAN_H = Math.tan((FOV_DEG * Math.PI) / 360);
const AUTO_RATE_D = 0.6; // change summer pace here
const SPROUT_X = 1.8;
const RATE_TAU_S = 0.6;
const BOOST_MAX_D = 7;
const BOOST_TAU_S = 1.4;
const BOOST_PER_PX = 0.012; // change scroll speed-up here
const NEXT_D = 14;
const AUTO_CYCLES = 3;
const ORBIT_RAD = 2 * Math.PI;
const AZ0_RAD = 0.2;
const SLOT_M = 0.72;
const NEAR_SLOTS = 6;
const GONE_M = 3.7;
const POOL = 6;
const PREVS = 4;
const NEIGHBOURS = 12;
const FLY_S = 7;
const SHADOW_DIV = 2; // change shadow mask resolution here
const SOFT_PX = 1.3;
const BLACK = 0x000000;
const LEAN_RAD = 0.35;
const LEAN_S = 0.8;
const HUD_MS = 120;
const SLOW_MS = 24;
const MIN_SCALE = 0.6;
const CAM = {
  rosette: 0.7,
  wide: 0.22,
  crown: 0.85,
  crane: 0.12,
};
const DIE_S = 6;
const FALL_RAD = 1.45;
const SWAY_K = (2 * Math.PI * 0.55) ** 2;
const SWAY_C = 2 * 0.16 * Math.sqrt(SWAY_K);
const SHAKE_S = 0.22;
const SHAKE_RAD = 0.24;
const SWAY_MAX_RAD = 0.36;
const BREEZE_RAD = 0.06; // change wind strength here
const BRANCH_K = (2 * Math.PI * 0.95) ** 2;
const BRANCH_C = 2 * 0.22 * Math.sqrt(BRANCH_K);
const TWIG_K = (2 * Math.PI * 1.6) ** 2;
const TWIG_C = 2 * 0.18 * Math.sqrt(TWIG_K);
const LAG_MAX_RAD = 0.5;

// LAYERS
// one scene: lit on the plate, cast flattened onto the soil
const LIT = 0;
const CAST = 1;
const NO_DEPTH = { depthTest: false, depthWrite: false };
const COVERAGE = { alphaToCoverage: true };
const LEAF_ATTRS = { aBase: 3, aFwd: 3, aSide: 3, aShape: 4, aState: 4, aMore: 4 };
const HEAD_ATTRS = { aPos: 3, aAxis: 3, aP: 4, aQ: 4 };
const SEED_ATTRS = { aPos: 3, aDir: 3, aS: 4 };

export type Hud = {
  day: number;
  cm: number;
  temp: number;
  hours: number;
  stage: Stage | "Drifting";
  resting: boolean;
  ripe: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

type U = Record<string, IUniform>;
type Part = Mesh<InstancedBufferGeometry, RawShaderMaterial>;

type Slot = {
  group: Group;
  spine: DataTexture;
  dry: IUniform<number>;
  straw: IUniform<number>;
  stems: Part;
  twigs: Part;
  leaves: Part;
  shade: Part;
  heads: Part;
  florets: Part;
  seeds: Part;
  leafData: Data;
  headData: Data;
  seedData: Data;
};

// DATA
// floats per instance, only the live part goes up
class Data extends InstancedInterleavedBuffer {
  private range = { start: 0, count: 0 };

  constructor(array: Float32Array, stride: number) {
    super(array, stride);
    this.setUsage(DynamicDrawUsage);
  }

  send(n: number) {
    if (!n) return;
    this.range.count = n * this.stride;
    this.updateRanges.length = 0;
    this.updateRanges.push(this.range);
    this.needsUpdate = true;
  }
}

export class Garden {
  onShown: () => void = () => {};
  onHud: (h: Hud) => void = () => {};
  onFail: () => void = () => {};

  private renderer: WebGLRenderer;
  private scene = new Scene();
  private post = new Scene();
  private camera = new PerspectiveCamera(FOV_DEG);
  private flat = new Camera();
  private geos: BufferGeometry[] = [];
  private mats: RawShaderMaterial[] = [];
  private gpu: Slot[] = [];
  private nb: Part;
  private nbShade: Part;
  private nbData: Data;
  private heroSeed: Part;
  private heroData: Data;
  private soft: RawShaderMaterial;
  private shA = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  private shB = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  private linked = false;

  // PLANTS
  // pooled: growing, next and dried; created and dropped only out of view
  private pool: Plant[] = [];
  private cur = 0;
  private next = -1;
  private prev = new Int8Array(PREVS).fill(-1);
  private curSlot = 0;
  private slotOf = new Int32Array(POOL);
  private gNext = G0_D;
  private nbPlants: Plant[] = [];
  private nbLeaves = new Float32Array(NEIGHBOURS * MAX_NODES * LEAF_STRIDE);
  private seed: number;
  private dying = -1;
  private dieT = 0;
  private dieX = 1;
  private dieSx = 0;
  private dieSz = 0;
  private straw = 0;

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
  private slow = 0;
  private frames = 0;

  // CLOCK
  private g = 0;
  private t = 0;
  private rate = 0;
  private boost = 0;
  private cycles = 0;
  private resting = false;
  private blowAt = 0;
  private at: string;
  private cycAz = AZ0_RAD;
  private cycDir = 1;
  private cycG0 = 0;

  // DRIFT
  // one seed flown from the old plant to the soil, camera following
  private flying = false;
  private flyT = 0;
  private path = new Float32Array(12);
  private landSlot = 0;
  private hero = new Float32Array(SEED_STRIDE);
  private heroOn = 0;
  private fromT = new Vector3();
  private fromDist = 1;
  private fromEl = 0.2;
  private fromNear = 0;

  // SUN
  private sunX = -1;
  private hover = false;
  private sun = new Vector3(-0.62, 0.62, 0.32);
  private heat = 0;
  private warm = 0;
  private lean = 0;
  private resT = 0;
  private resB = 0;

  // WIND
  private gust = 0;
  private breeze = 0;
  private sign = 1;
  private toward = 0.2;
  private sx = 0;
  private sz = 0;
  private vx = 0;
  private vz = 0;
  private wx = 1;
  private wz = 0;
  // TRAIL
  // springs behind the stem, branch x z then pedicel x z
  private trail = new Float32Array(4);
  private trailV = new Float32Array(4);
  private kick = 0;
  private kx = 0;
  private kz = 0;
  private kAcc = 0;
  private kSide = 1;

  // CAMERA
  private viewProj = new Matrix4();
  private focus = new Vector3();
  private top = 0;
  private az = 0;
  private dist = 1;
  private frm = new Float32Array(6);
  private el = 0.4;
  private near = 0;

  // UNIFORMS
  // shared by every pass that declares them
  private u = {
    uViewProj: { value: this.viewProj },
    uRes: { value: new Vector2(1, 1) },
    uFade: { value: 1 },
    uSun: { value: this.sun },
    uEye: { value: this.camera.position },
    uFocus: { value: this.focus },
    uTime: { value: 0 },
    uWind: { value: 0 },
    uWarm: { value: 0 },
    uNear: { value: 0 },
    uPen: { value: 1 },
    uStraw: { value: 0 },
    uMask: { value: 0 },
    uCast: { value: 0 },
    uFocal: { value: 1 },
  };

  private hudAt = -1e9;
  private hud: Hud = {
    day: 1,
    cm: 0,
    temp: 0,
    hours: 0,
    stage: "Rosette",
    resting: false,
    ripe: false,
    x0: 0,
    y0: 0,
    x1: 0,
    y1: 0,
  };
  private scr = new Float32Array(2);

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: Opts) {
    this.reduced = opts.reducedMotion;
    this.hold = opts.hold;
    this.at = opts.at;
    this.seed = opts.seed || (Math.random() * 1e9) | 0;
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: false,
      depth: true,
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
    const r = new WebGLRenderer({ canvas, context: gl, stencil: false });
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.autoClear = false;
    r.outputColorSpace = LinearSRGBColorSpace;
    r.setPixelRatio(1);
    r.setClearColor(BLACK, 1);
    this.renderer = r;
    this.scene.matrixWorldAutoUpdate = false;

    // PLATE
    const triangle = verts([0, 0, 2, 0, 0, 2], 2);
    const corners = verts([0, 0, 1, 0, 0, 1, 1, 1], 2);
    const square = verts([-1, -1, 1, -1, -1, 1, 1, 1], 2);
    const face = index([0, 1, 2]);
    const pair = index([0, 1, 2, 2, 1, 3]);
    const bg = this.mesh(
      this.geo(new BufferGeometry(), triangle, face),
      this.mat(BG_VS, BG_FS, this.u, NO_DEPTH),
    );
    const soil = this.mesh(
      this.geo(new BufferGeometry(), square, pair),
      this.mat(GROUND_VS, GROUND_FS, { ...this.u, uShadowTex: { value: this.shA.texture } }),
    );
    soil.renderOrder = 1;
    this.scene.add(bg, soil);

    // GRIDS
    // column and row per vertex, shared by every plant; the shaders bend them
    const tube = lattice(SPINE_N, TUBE_SIDES + 1);
    const tubeIdx = index(grid(SPINE_N, TUBE_SIDES + 1));
    const twigIdx = index(grid(TWIG_N, TUBE_SIDES + 1));
    const stemRow = rows(0, TWIG_ROW, SPINE_N);
    const twigRow = rows(TWIG_ROW, ROWS - TWIG_ROW, TWIG_N);
    const leaf = lattice(LEAF_GV, LEAF_GU);
    const leafIdx = index(grid(LEAF_GV, LEAF_GU));
    const leafLo = index(gridSub(LEAF_GV, LEAF_GU, 2, 4));
    const head = lattice(HEAD_RINGS, HEAD_SIDES + 1);
    const headIdx = index(grid(HEAD_RINGS, HEAD_SIDES + 1));
    const ray = rays();
    const rayIdx = index(raysIdx());
    const seedMat = this.mat(SEED_VS, SEED_FS, this.u, {
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });

    // NEIGHBOURS AND DRIFTING SEED
    const nbMat = this.mat(LEAF_VS, LEAF_FS, this.u, COVERAGE);
    this.nbData = new Data(this.nbLeaves, LEAF_STRIDE);
    this.nb = this.part(leaf, leafIdx, this.nbData, LEAF_ATTRS, nbMat);
    this.nb.renderOrder = 2;
    this.nbShade = this.part(leaf, leafLo, this.nbData, LEAF_ATTRS, nbMat);
    this.nbShade.layers.set(CAST);
    this.heroData = new Data(this.hero, SEED_STRIDE);
    this.heroSeed = this.part(corners, pair, this.heroData, SEED_ATTRS, seedMat);
    const front = new Group();
    front.renderOrder = PREVS + 3;
    front.add(this.heroSeed);
    this.scene.add(this.nb, this.nbShade, front);

    // PER PLANT
    for (let i = 0; i < POOL; i++) {
      const p = new Plant(this.seed + i);
      this.pool.push(p);
      const spine = new DataTexture(p.spine, SPINE_N, ROWS, RGBAFormat, FloatType);
      const dry = { value: 0 };
      const straw = { value: 0 };
      const u = { ...this.u, uDry: dry, uStraw: straw, uSpine: { value: spine } };
      const tubeMat = this.mat(TUBE_VS, TUBE_FS, u, COVERAGE);
      const leafMat = this.mat(LEAF_VS, LEAF_FS, u, COVERAGE);
      const headMat = this.mat(HEAD_VS, HEAD_FS, u, COVERAGE);
      const rayMat = this.mat(FLORET_VS, FLORET_FS, u, COVERAGE);
      const leafData = new Data(p.leaves, LEAF_STRIDE);
      const headData = new Data(p.headData, HEAD_STRIDE);
      const seedData = new Data(p.seedData, SEED_STRIDE);
      const s: Slot = {
        group: new Group(),
        spine,
        dry,
        straw,
        stems: this.tubes(tube, tubeIdx, stemRow, tubeMat),
        twigs: this.tubes(tube, twigIdx, twigRow, tubeMat),
        leaves: this.part(leaf, leafIdx, leafData, LEAF_ATTRS, leafMat),
        shade: this.part(leaf, leafLo, leafData, LEAF_ATTRS, leafMat),
        heads: this.part(head, headIdx, headData, HEAD_ATTRS, headMat),
        florets: this.part(ray, rayIdx, headData, HEAD_ATTRS, rayMat),
        seeds: this.part(corners, pair, seedData, SEED_ATTRS, seedMat),
        leafData,
        headData,
        seedData,
      };
      for (const o of [s.group, s.stems, s.twigs, s.heads, s.florets]) o.layers.enable(CAST);
      s.shade.layers.set(CAST);
      s.group.add(s.stems, s.twigs, s.leaves, s.shade, s.heads, s.florets, s.seeds);
      this.scene.add(s.group);
      this.gpu.push(s);
    }

    // SOFTEN
    this.soft = this.mat(
      BG_VS,
      SOFT_FS,
      {
        uTex: { value: null },
        uStep: { value: new Vector2() },
        uRes: { value: new Vector2() },
      },
      NO_DEPTH,
    );
    this.post.add(this.mesh(bg.geometry, this.soft));

    for (let i = 0; i < NEIGHBOURS; i++) this.nbPlants.push(new Plant(i + 1));
    this.pool[0].reseed(this.seed);
    this.slotOf[0] = 0;
    this.weather();
    this.sow();
    this.neighbours();
    this.start();

    // COMPILE
    // all programs at once in the background, first frame only once they are linked
    Promise.all([r.compileAsync(this.scene, this.camera), r.compileAsync(this.post, this.flat)])
      .then(() => {
        if (this.dead) return;
        for (const p of r.info.programs ?? [])
          if (!gl.getProgramParameter(p.program as WebGLProgram, gl.LINK_STATUS))
            throw new Error("link");
        this.linked = true;
        this.wake();
      })
      .catch(() => {
        if (this.dead) return;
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

  private mesh<G extends BufferGeometry>(g: G, m: RawShaderMaterial) {
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  // GEOMETRY
  // the sort wants a centre, but placement lives in the shaders
  private geo<G extends BufferGeometry>(g: G, v: BufferAttribute, idx: BufferAttribute) {
    g.setAttribute("position", v);
    g.setIndex(idx);
    g.boundingSphere = new Sphere();
    this.geos.push(g);
    return g;
  }

  private tubes(
    v: BufferAttribute,
    idx: BufferAttribute,
    row: BufferAttribute,
    m: RawShaderMaterial,
  ): Part {
    const g = this.geo(new InstancedBufferGeometry(), v, idx);
    g.setAttribute("aRow", row);
    return this.mesh(g, m);
  }

  private part(
    v: BufferAttribute,
    idx: BufferAttribute,
    data: Data,
    attrs: Record<string, number>,
    m: RawShaderMaterial,
  ): Part {
    const g = this.geo(new InstancedBufferGeometry(), v, idx);
    let off = 0;
    for (const [name, size] of Object.entries(attrs)) {
      g.setAttribute(name, new InterleavedBufferAttribute(data, size, off));
      off += size;
    }
    return this.mesh(g, m);
  }

  private start() {
    const p = this.pool[this.cur];
    if (this.at === "fly") this.g = END_D;
    else if (this.at) this.g = p.stageDay(this.at);
    else this.g = this.reduced ? p.stageDay("flower") : 0;
    this.cycG0 = this.g;
  }

  // BED
  // slot i: two rosettes, then a gap a seed can land in
  private slotX(i: number) {
    return i * SLOT_M;
  }

  private slotZ(i: number) {
    return (hash(i * 7.1) - 0.5) * 0.1;
  }

  private planted(i: number) {
    return ((i % 3) + 3) % 3 !== 0;
  }

  private isPlant(i: number) {
    if (i === this.curSlot) return true;
    for (let k = 0; k < PREVS; k++)
      if (this.prev[k] >= 0 && this.slotOf[this.prev[k]] === i) return true;
    return false;
  }

  private neighbours() {
    const lo = Math.min(this.curSlot, this.landSlot);
    const hi = Math.max(this.curSlot, this.landSlot);
    let n = 0;
    let j = 0;
    for (let i = lo - NEAR_SLOTS; i <= hi + NEAR_SLOTS && j < NEIGHBOURS; i++) {
      if (!this.planted(i)) continue;
      const p = this.nbPlants[j++];
      p.ox = this.slotX(i);
      p.oz = this.slotZ(i);
      p.reseed(((hash(i * 1.3) * 1e9) | 0) + 11);
      p.pose(2 + hash(i * 5.3) * 6, 0, 0, 0, 0);
      this.nbLeaves.set(p.leaves.subarray(0, p.leafN * LEAF_STRIDE), n * LEAF_STRIDE);
      n += p.leafN;
    }
    count(this.nb, n);
    count(this.nbShade, n);
    this.nbData.send(n);
  }

  private weather() {
    const c = this.curSlot;
    const d = this.cycDir;
    let land = c - 3 * d;
    if (this.isPlant(land)) land = c + 3 * d;
    if (this.isPlant(land)) land = c - 6 * d;
    this.landSlot = land;
    this.sign = land < c ? -1 : 1;
    this.toward = -0.25 + (((this.seed >>> 4) % 1000) / 1000) * 0.5;
    this.wx = this.sign * 0.95;
    this.wz = this.toward;
    const l = Math.hypot(this.wx, this.wz);
    this.wx /= l;
    this.wz /= l;
  }

  private sow() {
    let n = -1;
    for (let i = 0; i < POOL && n < 0; i++) if (!this.inUse(i)) n = i;
    if (n < 0) n = this.dropFarthest();
    this.next = n;
    const p = this.pool[n];
    p.ox = this.slotX(this.landSlot);
    p.oz = this.slotZ(this.landSlot);
    p.reseed((this.seed * 1664525 + 1013904223) >>> 0);
    this.slotOf[n] = this.landSlot;
    this.gNext = G0_D;
  }

  private inUse(i: number) {
    if (i === this.cur || i === this.next) return true;
    for (let k = 0; k < PREVS; k++) if (this.prev[k] === i) return true;
    return false;
  }

  private dropFarthest() {
    let best = -1;
    let far = -1;
    for (let k = 0; k < PREVS; k++) {
      const i = this.prev[k];
      if (i < 0) continue;
      const d = Math.abs(this.slotOf[i] - this.landSlot) + Math.abs(this.slotOf[i] - this.curSlot);
      if (d > far) {
        far = d;
        best = k;
      }
    }
    const i = this.prev[best];
    this.prev[best] = -1;
    return i;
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
    this.wake();
  }

  motion(reduced: boolean) {
    this.reduced = reduced;
    this.wake();
  }

  keepOut(
    _ax: number,
    ay: number,
    aw: number,
    ah: number,
    _bx: number,
    by: number,
    bw: number,
    bh: number,
  ) {
    const H = this.cssH;
    this.resT = 0;
    this.resB = 0;
    if (aw > 0) this.reserve(ay, ah, H);
    if (bw > 0) this.reserve(by, bh, H);
    this.wake();
  }

  private reserve(y: number, h: number, H: number) {
    if (y + h / 2 < H / 2) this.resT = Math.max(this.resT, (y + h) / H);
    else this.resB = Math.max(this.resB, 1 - y / H);
  }

  // INPUT
  press(x: number, _y: number) {
    this.sunX = x;
    this.hover = true;
    this.wake();
  }

  move(x: number, _y: number) {
    this.sunX = x;
    this.hover = true;
    this.wake();
  }

  lift(tap: boolean, x: number) {
    if (tap) this.shake(x);
  }

  leave() {
    this.hover = false;
    this.wake();
  }

  wheel(px: number) {
    if (this.hold) return;
    this.touch();
    this.boost = Math.min(BOOST_MAX_D, this.boost + Math.abs(px) * BOOST_PER_PX);
    this.wake();
  }

  key(k: string) {
    if (k === "Enter" || k === " ") this.shake(this.kSide > 0 ? 0 : this.cssW);
    else this.wheel(240);
  }

  private touch() {
    this.cycles = 0;
    this.resting = false;
  }

  // GUST
  private blow(x: number) {
    const s = this.reduced ? 0.45 : 1;
    const side = x < this.cssW * 0.5 ? 1 : -1;
    this.wx = Math.cos(this.az) * side;
    this.wz = -Math.sin(this.az) * side;
    this.gust = s;
    this.vx += this.wx * 0.55 * s;
    this.vz += this.wz * 0.55 * s;
    this.pool[this.cur].blow(this.g, s);
    this.wake();
  }

  // SHAKE
  // impulse away from the click, then it rings on a spring; capped at SWAY_MAX_RAD
  private shake(x: number) {
    const p = this.pool[this.cur];
    const ripe = !this.flying && p.loose > 0;
    const s = this.reduced ? 0.45 : 1;
    const cx = (this.hud.x0 + this.hud.x1) / 2 || this.cssW / 2;
    this.kSide = x < cx ? 1 : -1;
    this.kx = Math.cos(this.az) * this.kSide;
    this.kz = -Math.sin(this.az) * this.kSide;
    const w = Math.sqrt(SWAY_K);
    const now = Math.sqrt(
      this.sx * this.sx + this.sz * this.sz + (this.vx * this.vx + this.vz * this.vz) / (w * w),
    );
    const amp = Math.min(SHAKE_RAD * (ripe ? 1 : 0.55) * s, Math.max(0, SWAY_MAX_RAD - now));
    this.kAcc = (amp * w * Math.PI) / (2 * SHAKE_S);
    this.kick = SHAKE_S;
    this.gust = Math.max(this.gust, (ripe ? 0.45 : 0.12) * s);
    if (ripe) p.shake(this.g);
    this.wake();
  }

  // LOOP
  private wake() {
    if (this.dead || this.raf || !this.visible || !this.linked) return;
    this.raf = raf(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible || this.dead) return;
    if (!this.sized) this.resize();
    const rawMs = this.last ? now - this.last : 0;
    const dt = this.last ? Math.min(MAX_DT_S, Math.max(0, rawMs) / 1000) : 0;
    this.last = now;
    this.t += dt;
    const wantFly = !this.drawn && this.at === "fly";
    if (!this.drawn && this.at === "blow") this.blowAt = now + 500;
    if (this.blowAt && now >= this.blowAt) {
      this.blowAt = 0;
      this.blow(this.cssW * 0.15);
    }

    // CLOCK
    const p = this.pool[this.cur];
    const auto = !this.reduced && !this.hold && !this.resting;
    this.boost *= Math.exp(-dt / BOOST_TAU_S);
    if (this.boost < 0.01) this.boost = 0;
    let goal = (auto ? AUTO_RATE_D : 0) + this.boost;
    if (this.g < 0) goal *= SPROUT_X;
    if (this.flying || this.g >= END_D) goal = 0;
    this.rate += (goal - this.rate) * (1 - Math.exp(-dt / RATE_TAU_S));
    if (this.rate < 1e-3 && goal === 0) this.rate = 0;
    this.g = Math.min(END_D, this.g + this.rate * dt);
    if (!this.flying && this.g >= END_D && (auto || this.boost > 0)) this.takeOff();
    if (auto && this.cycles >= AUTO_CYCLES && this.g >= p.stageDay("puff") + 1) {
      this.resting = true;
    }

    // SUN
    const heatGoal = Math.min(1, this.boost / 4);
    this.heat += (heatGoal - this.heat) * (1 - Math.exp(-dt / 1.2));
    this.warm = Math.min(1, 0.15 + 0.55 * smooth(-40, 40, this.g) + 0.2 * this.heat);
    const sunMoving = this.aimSun(dt);

    // WIND
    const bGoal = auto
      ? 0.6 + 0.25 * Math.sin(this.t * 0.41) + 0.15 * Math.sin(this.t * 1.13 + 1)
      : 0;
    this.breeze += (bGoal - this.breeze) * (1 - Math.exp(-dt / 1.5));
    if (this.breeze < 1e-3 && !auto) this.breeze = 0;
    this.gust *= Math.exp(-dt / 1.3);
    if (this.gust < 0.002) this.gust = 0;
    const T = this.t;
    const lull = 0.55 + 0.45 * Math.sin(T * 0.37 + 2 * Math.sin(T * 0.13));
    const swell = 0.45 * Math.sin(T * 3.1 + 1.3 * Math.sin(T * 0.7)) + 0.2 * Math.sin(T * 1.3);
    const push = this.breeze * BREEZE_RAD * (0.6 + lull * (0.5 + swell)) + this.gust * 0.2;
    const cross = this.breeze * BREEZE_RAD * 0.35 * lull * Math.sin(T * 2.6 + Math.sin(T * 0.5));
    const steps = dt > 0 ? 2 : 0;
    for (let i = 0; i < steps; i++) {
      const h = dt / steps;
      let ka = 0;
      if (this.kick > 0) {
        ka = this.kAcc * Math.sin((Math.PI * (SHAKE_S - this.kick)) / SHAKE_S);
        this.kick = Math.max(0, this.kick - h);
      }
      this.vx +=
        (SWAY_K * (this.wx * push - this.wz * cross - this.sx) - SWAY_C * this.vx + ka * this.kx) *
        h;
      this.vz +=
        (SWAY_K * (this.wz * push + this.wx * cross - this.sz) - SWAY_C * this.vz + ka * this.kz) *
        h;
      this.sx += this.vx * h;
      this.sz += this.vz * h;
      this.follow(0, this.sx, BRANCH_K, BRANCH_C, h);
      this.follow(1, this.sz, BRANCH_K, BRANCH_C, h);
      this.follow(2, this.trail[0], TWIG_K, TWIG_C, h);
      this.follow(3, this.trail[1], TWIG_K, TWIG_C, h);
    }
    let stir = Math.abs(this.vx) + Math.abs(this.vz) + Math.abs(this.sx) + Math.abs(this.sz);
    for (let i = 0; i < 4; i++) stir += Math.abs(this.trailV[i]) + Math.abs(this.trail[i]);
    const swaying = stir > 8e-4;
    if (!swaying && !auto && !this.gust && !this.kick) {
      this.sx = this.sz = this.vx = this.vz = 0;
      this.trail.fill(0);
      this.trailV.fill(0);
    }

    // POSE
    const wind = this.breeze * 0.25 + this.gust;
    // NOD
    // real time once hurried, so a fast summer never whips the tip round
    if (Number.isNaN(p.nutAt)) p.nutAt = nutOf(this.g);
    p.nutAt += nutOf(Math.min(this.rate, NUT_MAX_D) * dt);
    const lag = p.lag;
    lag[0] = clamp(this.trail[0] - this.sx, LAG_MAX_RAD);
    lag[1] = clamp(this.trail[1] - this.sz, LAG_MAX_RAD);
    lag[2] = clamp(this.trail[2] - this.trail[0], LAG_MAX_RAD);
    lag[3] = clamp(this.trail[3] - this.trail[1], LAG_MAX_RAD);
    p.windX = this.wx;
    p.windZ = this.wz;
    p.pose(this.g, this.sx, this.sz, this.t, wind);
    p.seeds(this.g, dt, this.t, this.wx, this.wz, this.breeze, this.gust);
    this.gNext = G0_D + NEXT_D * smooth(-20, END_D, this.g);
    const q = this.pool[this.next];
    q.pose(this.gNext, 0, 0, this.t, wind);
    let airborne = p.flying;
    for (let i = 0; i < PREVS; i++) {
      const r = this.prev[i];
      if (r < 0 || r === this.dying || !this.pool[r].flying) continue;
      this.pool[r].seeds(END_D, dt, this.t, this.wx, this.wz, this.breeze, this.gust);
      airborne += this.pool[r].flying;
    }
    if (wantFly) {
      this.look();
      this.takeOff();
    }
    if (this.flying) this.drift(dt);
    else if (this.heroOn > 0) this.heroOn = Math.max(0, this.heroOn - dt / 3);
    if (this.dying >= 0) this.wither(dt);

    this.adapt(rawMs, auto);
    const c = this.pool[this.cur];
    const top = Math.max(c.heightAt(this.g), c.top);
    const prevTop = this.top;
    this.top = this.drawn ? this.top + (top - this.top) * (1 - Math.exp(-dt / 0.3)) : top;
    this.look();
    this.render(wind);
    if (!this.drawn) {
      this.drawn = true;
      this.onShown();
    }
    this.report(now);

    // SLEEP
    // nothing moving or settling: stop the loop until input
    const busyNow =
      this.rate > 0 ||
      auto ||
      this.boost > 0 ||
      this.flying ||
      swaying ||
      sunMoving ||
      this.gust > 0 ||
      this.breeze > 0 ||
      airborne > 0 ||
      this.heroOn > 0 ||
      this.blowAt > 0 ||
      this.kick > 0 ||
      this.dying >= 0 ||
      Math.abs(this.heat - heatGoal) > 1e-3 ||
      Math.abs(top - prevTop) > 1e-4;
    if (busyNow) this.wake();
    else {
      this.last = 0;
      this.hudAt = -1e9;
      this.report(now);
    }
  };

  // SUN
  // behind the plant; climbs and swings over a cycle, the pointer leans it by LEAN_RAD
  private aimSun(dt: number) {
    const prog = (this.g - G0_D) / (END_D - G0_D);
    const h0 = this.cycDir > 0 ? mix(-1.0, 0.85, prog) : mix(0.85, -1.0, prog);
    const goal = this.hover && this.sunX >= 0 ? ((this.sunX / this.cssW) * 2 - 1) * LEAN_RAD : 0;
    const r = this.drawn ? 1 - Math.exp(-dt / LEAN_S) : 1;
    this.lean += (goal - this.lean) * r;
    const h = h0 + this.lean;
    const e = mix(0.42, 0.78, smooth(-40, 40, this.g));
    const az = this.az;
    const ce = Math.cos(e);
    const a = Math.sin(h) * ce;
    const b = -Math.cos(h) * ce * 0.4;
    let x = Math.cos(az) * a + Math.sin(az) * b;
    let y = Math.sin(e);
    let z = -Math.sin(az) * a + Math.cos(az) * b;
    const l = Math.hypot(x, y, z) || 1;
    x /= l;
    y /= l;
    z /= l;
    const S = this.sun;
    const d = Math.abs(x - S.x) + Math.abs(y - S.y) + Math.abs(z - S.z);
    S.x += (x - S.x) * r;
    S.y += (y - S.y) * r;
    S.z += (z - S.z) * r;
    S.normalize();
    return d > 1e-3 || Math.abs(goal - this.lean) > 1e-3;
  }

  // TAKE OFF
  private takeOff() {
    const p = this.pool[this.cur];
    this.flying = true;
    this.flyT = 0;
    this.rate = 0;
    this.boost = 0;
    const land = this.landSlot;
    const s = p.spine;
    const o = (SPINE_N - 1) * 4;
    const P = this.path;
    const lx = this.slotX(land);
    const lz = this.slotZ(land);
    P[0] = s[o];
    P[1] = s[o + 1] + 0.02;
    P[2] = s[o + 2];
    P[3] = P[0] + this.sign * 0.35;
    P[4] = P[1] + 0.2;
    P[5] = P[2] + this.toward * 0.3;
    P[6] = lx - this.sign * 0.3;
    P[7] = 0.36;
    P[8] = lz + 0.1;
    P[9] = lx - this.sign * 0.05;
    P[10] = 0.006;
    P[11] = lz + 0.07;
    this.fromT.copy(this.focus);
    this.fromDist = this.dist;
    this.fromEl = this.el;
    this.fromNear = this.near;
    this.heroOn = 1;
    this.neighbours();
  }

  private drift(dt: number) {
    this.flyT += dt;
    const s = Math.min(1, this.flyT / FLY_S);
    const e = 0.5 - 0.5 * Math.cos(Math.PI * s);
    const P = this.path;
    const u = 1 - e;
    const a = u * u * u;
    const b = 3 * u * u * e;
    const c = 3 * u * e * e;
    const d = e * e * e;
    const fl = Math.sin(Math.PI * s);
    const H = this.hero;
    H[0] = a * P[0] + b * P[3] + c * P[6] + d * P[9] + 0.03 * fl * Math.sin(this.t * 2.9);
    H[1] = a * P[1] + b * P[4] + c * P[7] + d * P[10] + 0.025 * fl * Math.sin(this.t * 2.1 + 1);
    H[2] = a * P[2] + b * P[5] + c * P[8] + d * P[11] + 0.03 * fl * Math.sin(this.t * 1.7 + 2);
    const r = 0.35 * fl;
    H[3] = Math.cos(this.t * 1.9) * r + 0.25 * (1 - fl) * this.sign;
    H[4] = 1;
    H[5] = Math.sin(this.t * 1.9) * r;
    const l = Math.hypot(H[3], H[4], H[5]);
    H[3] /= l;
    H[4] /= l;
    H[5] /= l;
    H[6] = 0.02;
    H[7] = 0.017;
    H[8] = 1;
    H[9] = 2.37;
    if (s >= 1) this.land();
  }

  // LAND
  private land() {
    this.flying = false;
    if (this.prev[PREVS - 1] >= 0) this.dropFarthest();
    let w = 0;
    for (let k = 0; k < PREVS; k++) if (this.prev[k] >= 0) this.prev[w++] = this.prev[k];
    for (let k = w; k < PREVS; k++) this.prev[k] = -1;
    for (let k = PREVS - 1; k > 0; k--) this.prev[k] = this.prev[k - 1];
    this.prev[0] = this.cur;
    if (this.dying >= 0) this.bury();
    this.dying = this.cur;
    this.dieT = 0;
    this.dieSx = this.sx;
    this.dieSz = this.sz;
    this.dieX = this.pool[this.cur].ox > this.slotX(this.landSlot) ? 1 : -1;
    this.cur = this.next;
    this.next = -1;
    this.curSlot = this.landSlot;
    this.g = this.gNext;
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    this.cycDir = -this.cycDir;
    this.cycAz = this.az;
    this.cycG0 = this.g;
    this.cycles++;
    this.weather();
    this.sow();
    this.neighbours();
    this.top = this.pool[this.cur].top;
  }

  // ORBIT
  // eased in and out at rest so it hands over to the drift without a jolt
  private azimuth() {
    const u = Math.min(1, Math.max(0, (this.g - this.cycG0) / Math.max(1, END_D - this.cycG0)));
    return this.cycAz - ORBIT_RAD * (0.5 - 0.5 * Math.cos(Math.PI * u));
  }

  // WITHER
  private wither(dt: number) {
    this.dieT += dt;
    const u = this.dieT / DIE_S;
    if (u >= 1) return this.bury();
    const p = this.pool[this.dying];
    this.straw = smooth(0, 0.35, u);
    const bend = 0.4 * smooth(0.05, 0.4, u) * this.dieX;
    const tip = smooth(0.15, 0.6, u);
    const fall = FALL_RAD * tip * tip * (3 - 2 * tip);
    const go = smooth(0.55, 1, u);
    const calm = 1 - smooth(0, 0.25, u);
    for (let i = 0; i < 4; i++) p.lag[i] *= Math.exp(-6 * dt);
    const wind = (this.breeze * 0.25 + this.gust) * calm;
    p.pose(END_D, bend + this.dieSx * calm, this.dieSz * calm, this.t, wind);
    p.fell(fall, this.dieX, 0, 1 - go, 0.03 * go);
    p.seeds(END_D, dt, this.t, this.wx, this.wz, this.breeze, this.gust);
    this.upload(this.dying);
  }

  private bury() {
    for (let k = 0; k < PREVS; k++) if (this.prev[k] === this.dying) this.prev[k] = -1;
    this.dying = -1;
    this.straw = 0;
  }

  // FOLLOW
  // one trailing spring after its parent
  private follow(i: number, goal: number, k: number, c: number, h: number) {
    this.trailV[i] += (k * (goal - this.trail[i]) - c * this.trailV[i]) * h;
    this.trail[i] += this.trailV[i] * h;
  }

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
    const W = Math.max(1, Math.round(this.cssW * dpr));
    const H = Math.max(1, Math.round(this.cssH * dpr));
    this.renderer.setSize(W, H, false);
    this.u.uRes.value.set(W, H);
    this.u.uPen.value = W / this.cssW;
    const w = Math.max(1, Math.ceil(W / SHADOW_DIV));
    const h = Math.max(1, Math.ceil(H / SHADOW_DIV));
    this.shA.setSize(w, h);
    this.shB.setSize(w, h);
    (this.soft.uniforms.uRes.value as Vector2).set(w, h);
    this.sized = true;
  }

  // CAMERA
  private look() {
    const aspect = this.cssW / this.cssH;
    const portrait = aspect < 0.8;
    const rt = Math.max(portrait ? 0.25 : 0.06, this.resT + 0.02);
    const rb = Math.max(portrait ? 0.09 : 0.01, this.resB + 0.01);
    const free = 1 - rt - rb;
    const sy = 1 - 2 * (rt + free / 2);
    if (!this.flying) this.az = this.azimuth();
    const F = this.frm;
    const p = this.pool[this.cur];
    let tx: number;
    let ty: number;
    let tz: number;
    let dist: number;
    let el: number;
    let near: number;
    if (this.flying) {
      const q = this.pool[this.next];
      this.framing(q, this.gNext, q.top, 0, portrait, free, aspect);
      const s = Math.min(1, this.flyT / FLY_S);
      const w1 = smooth(0, 0.3, s);
      const w2 = smooth(0.62, 1, s);
      const h = this.hero;
      const mid = Math.max(0.8 / 2 / TAN_H / free, 0.34 / (TAN_H * aspect));
      tx = mix(mix(this.fromT.x, h[0], w1), F[0], w2);
      ty = mix(mix(this.fromT.y, h[1] * 0.6, w1), F[1], w2);
      tz = mix(mix(this.fromT.z, h[2], w1), F[2], w2);
      dist = mix(mix(this.fromDist, mid, w1), F[3], w2);
      el = mix(mix(this.fromEl, 0.3, w1), F[4], w2);
      near = mix(this.fromNear * (1 - w1), F[5], w2);
    } else {
      this.framing(p, this.g, this.top, this.rate, portrait, free, aspect);
      tx = F[0];
      ty = F[1];
      tz = F[2];
      dist = F[3];
      el = F[4];
      near = F[5];
    }
    this.near = near;
    this.dist = dist;
    this.el = el;
    this.focus.set(tx, ty, tz);
    const az = this.az;
    const cam = this.camera;
    cam.position.set(
      tx + dist * Math.cos(el) * Math.sin(az),
      ty + dist * Math.sin(el),
      tz + dist * Math.cos(el) * Math.cos(az),
    );
    cam.lookAt(this.focus);
    cam.updateMatrixWorld();
    cam.near = dist * 0.05;
    cam.far = dist * 4 + 6;
    cam.setViewOffset(aspect, 1, 0, sy / 2, aspect, 1);
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.u.uFocal.value = (cam.projectionMatrix.elements[5] * this.u.uRes.value.y) / 2;
  }

  // FRAMING
  // writes focus x y z, distance, elevation and crown closeness into frm
  private framing(
    p: Plant,
    g: number,
    top: number,
    rate: number,
    portrait: boolean,
    free: number,
    aspect: number,
  ) {
    const H = p.heightAt(g);
    const k = smooth(0.14, 0.75, H);
    const tall = Math.max(0.18, top + 0.03 + 0.04 * k + Math.min(0.12, rate * 0.03));
    const climb = 4 * k * (1 - k);
    const crown = CAM.crown * (portrait ? 0.3 : 1) * smooth(p.openD - 4, p.openD + 6, g);
    let span = Math.max(mix(CAM.rosette, 0.86, k), tall * (1.05 + 0.3 * (1 - k)));
    span *= 1 + CAM.wide * climb;
    const ty = mix(mix(0.24, tall * 0.45, k), top * 0.72, crown);
    span = mix(span, top * 0.62, crown);
    const halfW =
      (portrait ? 0.4 : 0.34) *
      mix(1, CAM.rosette / 0.86, 1 - k) *
      (portrait ? 1 : 1 - 0.3 * crown);
    const end = Math.sin(this.az) ** 2;
    const F = this.frm;
    F[0] = p.ox;
    F[1] = ty;
    F[2] = p.oz;
    F[3] = Math.max(span / 2 / TAN_H / free, halfW / (TAN_H * aspect));
    F[4] = mix(0.42, 0.12, Math.min(1, k * 1.5)) + CAM.crane * end;
    F[5] = crown;
  }

  // RENDER
  private inView(i: number) {
    const p = this.pool[i];
    return Math.abs(p.ox - this.focus.x) < GONE_M + 0.6;
  }

  private render(wind: number) {
    const r = this.renderer;
    const u = this.u;
    u.uTime.value = this.t % 1000;
    u.uWind.value = wind;
    u.uWarm.value = this.warm;
    u.uNear.value = this.near;

    // BED
    // growing plants go up every frame; dried ones were uploaded when left
    this.upload(this.cur);
    this.upload(this.next);
    for (let i = 0; i < POOL; i++) this.gpu[i].group.visible = false;
    for (let k = 0; k < PREVS; k++) {
      const i = this.prev[k];
      if (i >= 0 && this.inView(i)) this.show(i, PREVS - k, i === this.dying ? this.straw : 0);
    }
    this.show(this.next, PREVS + 1, 0);
    this.show(this.cur, PREVS + 2, 0);
    this.gpu[this.next].seeds.visible = false;
    count(this.heroSeed, this.heroOn > 0 ? 1 : 0);
    this.hero[8] = this.heroOn;
    this.heroData.send(1);

    // SHADOWS
    // plants flattened onto the soil along the sun at low res, then blurred
    u.uMask.value = u.uCast.value = 1;
    this.camera.layers.set(CAST);
    r.setRenderTarget(this.shA);
    r.clear(true, false, false);
    r.render(this.scene, this.camera);
    this.soften(this.shA, this.shB, SOFT_PX / this.shA.width, 0);
    this.soften(this.shB, this.shA, 0, SOFT_PX / this.shA.height);

    // PLATE
    u.uMask.value = u.uCast.value = 0;
    this.camera.layers.set(LIT);
    r.setRenderTarget(null);
    r.clear(false, true, false);
    r.render(this.scene, this.camera);
  }

  private soften(from: WebGLRenderTarget, to: WebGLRenderTarget, x: number, y: number) {
    const u = this.soft.uniforms;
    u.uTex.value = from.texture;
    (u.uStep.value as Vector2).set(x, y);
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.post, this.flat);
  }

  private upload(i: number) {
    const p = this.pool[i];
    const s = this.gpu[i];
    s.spine.needsUpdate = true;
    s.leafData.send(p.leafN);
    s.headData.send(p.headN);
  }

  private show(i: number, order: number, straw: number) {
    const p = this.pool[i];
    const s = this.gpu[i];
    s.group.visible = true;
    s.group.renderOrder = order;
    s.dry.value = p.dry;
    s.straw.value = straw;
    count(s.stems, 1 + p.branchN);
    count(s.twigs, p.twigN);
    count(s.leaves, p.leafN);
    count(s.shade, p.leafN);
    count(s.heads, p.headN);
    count(s.florets, p.headN);
    count(s.seeds, p.seedN);
    s.seedData.send(p.seedN);
  }

  // HUD
  private report(now: number) {
    if (now - this.hudAt < HUD_MS) return;
    this.hudAt = now;
    const p = this.pool[this.cur];
    const h = this.hud;
    const g = this.g;
    const day = Math.floor(g - G0_D) + 1;
    const cm = Math.round(p.top * 100);
    const temp = Math.round(13 + 15 * smooth(-30, 50, g) + 3 * this.heat);
    const hours = Math.round((12.6 + 3.6 * smooth(-40, 40, g)) * 10) / 10;
    const stage = this.flying ? "Drifting" : p.stage(g);
    const ripe = !this.flying && p.loose > 0;
    const rx = Math.cos(this.az) * 0.2;
    const rz = -Math.sin(this.az) * 0.2;
    this.project(p.ox - rx, 0, p.oz - rz);
    let x0 = this.scr[0];
    let x1 = x0;
    let y1 = this.scr[1];
    this.project(p.ox + rx, 0, p.oz + rz);
    x0 = Math.min(x0, this.scr[0]);
    x1 = Math.max(x1, this.scr[0]);
    y1 = Math.max(y1, this.scr[1]);
    this.project(p.ox, p.top + 0.03, p.oz);
    const y0 = Math.round(this.scr[1]);
    x0 = Math.round(Math.min(x0, this.scr[0]));
    x1 = Math.round(Math.max(x1, this.scr[0]));
    y1 = Math.round(y1);
    if (
      h.day === day &&
      h.cm === cm &&
      h.temp === temp &&
      h.hours === hours &&
      h.stage === stage &&
      h.resting === this.resting &&
      h.ripe === ripe &&
      h.x0 === x0 &&
      h.y0 === y0 &&
      h.x1 === x1 &&
      h.y1 === y1
    )
      return;
    h.day = day;
    h.cm = cm;
    h.temp = temp;
    h.hours = hours;
    h.stage = stage;
    h.resting = this.resting;
    h.ripe = ripe;
    h.x0 = x0;
    h.y0 = y0;
    h.x1 = x1;
    h.y1 = y1;
    this.onHud(h);
  }

  private project(x: number, y: number, z: number) {
    const m = this.viewProj.elements;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1e-6;
    this.scr[0] = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * 0.5 * this.cssW;
    this.scr[1] = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5 * this.cssH;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    unraf(this.raf);
    this.raf = 0;
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const s of this.gpu) s.spine.dispose();
    this.shA.dispose();
    this.shB.dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }
}

function count(m: Part, n: number) {
  m.visible = n > 0;
  m.geometry.instanceCount = n;
}

function verts(v: number[], size: number) {
  return new BufferAttribute(new Float32Array(v), size);
}

function index(v: number[] | Uint16Array) {
  return new BufferAttribute(new Uint16Array(v), 1);
}

function hash(x: number) {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// GRID
// coarse grid over the same vertices: every sr-th row and sc-th column, ends kept
function gridSub(rows: number, cols: number, sr: number, sc: number) {
  const rs: number[] = [];
  const cs: number[] = [];
  for (let r = 0; r < rows; r += sr) rs.push(r);
  if (rs[rs.length - 1] !== rows - 1) rs.push(rows - 1);
  for (let c = 0; c < cols; c += sc) cs.push(c);
  if (cs[cs.length - 1] !== cols - 1) cs.push(cols - 1);
  const out = new Uint16Array((rs.length - 1) * (cs.length - 1) * 6);
  let k = 0;
  for (let r = 0; r < rs.length - 1; r++) {
    for (let c = 0; c < cs.length - 1; c++) {
      const a = rs[r] * cols + cs[c];
      const b = rs[r + 1] * cols + cs[c];
      const a1 = rs[r] * cols + cs[c + 1];
      const b1 = rs[r + 1] * cols + cs[c + 1];
      out[k++] = a;
      out[k++] = b;
      out[k++] = a1;
      out[k++] = a1;
      out[k++] = b;
      out[k++] = b1;
    }
  }
  return out;
}

function grid(rows: number, cols: number) {
  const out = new Uint16Array((rows - 1) * (cols - 1) * 6);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + cols;
      out[k++] = a;
      out[k++] = b;
      out[k++] = a + 1;
      out[k++] = a + 1;
      out[k++] = b;
      out[k++] = b + 1;
    }
  }
  return out;
}

// LATTICE
// column and row of every grid vertex
function lattice(rows: number, cols: number) {
  const out: number[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(c, r);
  return verts(out, 2);
}

// ROWS
// spine texture row and last ring of each tube
function rows(first: number, n: number, rings: number) {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = first + i;
    out[i * 2 + 1] = rings - 1;
  }
  return new InstancedBufferAttribute(out, 2);
}

// RAYS
// side, step and strap number; a whole head of florets per instance
function rays() {
  const out: number[] = [];
  for (let f = 0; f < FLORETS; f++)
    for (let s = 0; s <= FLORET_SEG; s++) out.push(0, s, f, 1, s, f);
  return verts(out, 3);
}

function raysIdx() {
  const out: number[] = [];
  for (let f = 0; f < FLORETS; f++) {
    for (let s = 0; s < FLORET_SEG; s++) {
      const a = (f * (FLORET_SEG + 1) + s) * 2;
      out.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  return out;
}

function clamp(x: number, m: number) {
  return x < -m ? -m : x > m ? m : x;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
