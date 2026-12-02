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
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InstancedMesh,
  InterleavedBufferAttribute,
  LatheGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OneFactor,
  PerspectiveCamera,
  PlaneGeometry,
  RawShaderMaterial,
  RGFormat,
  Scene,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type IUniform,
  type ShaderMaterialParameters,
} from "three";
import { BEAM_FLOATS, Beams } from "./beams";
import { Chain, NODES } from "./chain";
import { crystal, type Crystal } from "./crystal";
import { BODY_CAST_FS, FACET_VS, PATCH_FS, PATCH_WALL_FS, facetFs, patchVs, split } from "./facets";
import { SCENE, SUN, sunlit } from "./scene";
import {
  BAKE_FS,
  CAST_FS,
  CAST_LINK_VS,
  CAST_VS,
  FULL_VS,
  LINK_VS,
  METAL_FS,
  METAL_VS,
  WALL_VS,
  WIDE_M,
  WIDE_PX,
} from "./shaders";

const MAX_DPR = 2;
const MAX_DT_S = 1 / 20;
const MASK_DPR = 1.25;
const MASK_SAMPLES = 4;
const MASK_BLUR_PX = 1.7;
const PIVOT_CLEAR_M = 0.05;
const SWING_HALF_M = 1.9; // change how far a swing may leave a narrow view
const START_RAD = -0.27; // change the opening pull here
const START_YAW = 0.5;
const START_YAW_V = 1.5;

// YAW
const YAW_W = (Math.PI * 2) / 6.5;
const YAW_HALF_S = 5;
const YAW_FRICTION = 0.006;
const YAW_MAX_V = 9;
const SPIN_V = 4.2; // change spin strength here
const DRAG_TWIST = 0.5;
const YAW_STILL = 0.004;

// LINKS
const MAX_LINKS = 190;
const LINK_PX = 4.6; // change chain weight here
const MIN_LINK_M = 0.0136;
const PITCH = 1.35;
const WIRE = 0.25;

// GESTURE
const POINTER_TAU_S = 0.03;
const POINTER_STALE_MS = 80;
const THROW_K = 0.6; // change throw strength here
const NUDGE_M_S = 1.1;
const KEY_PUSH = 0.9;

// DROP
const LIFT_S = 0.9;
const HANG_S = 0.35;
const LIFT = 0.42;
const LIFT_X = 0.2;

const _m = new Matrix4();
const _t = new Matrix4();
const RING = (NODES - 2) * 3;
const BALL = (NODES - 1) * 3;

type U = Record<string, IUniform>;

export class Pendulum {
  onShown: () => void = () => {};
  onLost: () => void = () => {};

  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(SCENE.fovDeg, 1, 0.1, 20);
  private scene = new Scene();
  private castScene = new Scene();
  private causticScene = new Scene();
  private bakeScene = new Scene();
  private bakeMesh: Mesh;
  private wall: Mesh;
  private fob = new Group();
  private fobCast = new Group();
  private links: InstancedMesh;
  private castLinks: InstancedMesh;
  private bake: WebGLRenderTarget;
  private wide: WebGLRenderTarget;
  private mask: WebGLRenderTarget;
  private patch: WebGLRenderTarget;
  private rot = new Matrix3();
  private body: Mesh | null = null;
  private beams: Beams | null = null;
  private beamMesh: InstancedBufferGeometry | null = null;
  private beamData: InstancedInterleavedBuffer | null = null;
  private lite: boolean;
  private yaw: number;
  private yawV = 0;
  private u: U;
  private bakeHalf = new Vector2();
  private half = new Vector2(1, 1);
  private at = new Vector3();
  private axis = new Vector3(0, 1, 0);
  private eye = new Vector3();
  private maskPx = new Vector2();
  private trash: { dispose: () => void }[] = [];

  private chain: Chain;
  private low: number;

  private linkW = MIN_LINK_M;
  private linkN = 0;
  private pivotY = 1;
  private restY: number = SCENE.restY;

  private raf = 0;
  private last = 0;
  private visible = false;
  private sized = false;
  private shown = false;
  private compiled = false;
  private dead = false;
  private reduced: boolean;
  private rect = { width: 1, height: 1, dpr: 1 };
  private cleanups: (() => void)[] = [];

  // GRAB
  private held = false;
  private offX = 0;
  private offY = 0;
  private px = 0;
  private py = 0;
  private lastMs = 0;
  private vx = 0;
  private vy = 0;
  private auto = -1;
  private fromX = 0;
  private fromY = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, reduced: boolean, lite: boolean) {
    this.reduced = reduced;
    this.lite = lite;
    this.yaw = START_YAW;
    if (!reduced) this.yawV = START_YAW_V;
    const r = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: "default",
    });
    if (
      !r.extensions.has("EXT_color_buffer_float") &&
      !r.extensions.has("EXT_color_buffer_half_float")
    )
      throw new Error("no float targets");
    r.debug.checkShaderErrors = import.meta.env.DEV;
    r.autoClear = false;
    r.setClearColor(0x000000, 0);
    r.setPixelRatio(1);
    this.renderer = r;

    // SOLID
    const c = crystal();
    this.low = c.low;
    this.chain = new Chain({ planes: c.planes, count: c.count, bound: c.bound, cap: 0.02 });

    // TARGETS
    this.bake = this.target(4, 4, { minFilter: NearestFilter, magFilter: NearestFilter });
    this.wide = this.target(WIDE_PX, WIDE_PX, {
      minFilter: LinearMipmapLinearFilter,
      generateMipmaps: true,
    });
    this.mask = this.target(4, 4, { format: RGFormat, samples: MASK_SAMPLES });
    this.patch = this.target(4, 4, {
      type: HalfFloatType,
      samples: MASK_SAMPLES,
      minFilter: LinearMipmapLinearFilter,
      generateMipmaps: true,
    });

    this.u = {
      uBall: { value: this.at },
      uEye: { value: this.eye },
      uMaskPx: { value: this.maskPx },
      uLit: { value: 0 },
      uBake: { value: this.bake.texture },
      uWide: { value: this.wide.texture },
      uMask: { value: this.mask.texture },
      uPatch: { value: this.patch.texture },
      uRot: { value: this.rot },
      uPlanes: { value: null },
    };

    // FULLSCREEN
    // one triangle from gl_VertexID
    const tri = this.keep(new BufferGeometry());
    tri.setDrawRange(0, 3);
    const bakeM = this.mat(FULL_VS, BAKE_FS, { uHalf: { value: this.bakeHalf } });
    this.bakeMesh = pin(new Mesh(tri, bakeM));
    this.bakeScene.add(this.bakeMesh);
    // WALL
    this.wall = pin(
      new Mesh(this.keep(new PlaneGeometry(2, 2)), this.mat(WALL_VS, PATCH_WALL_FS, this.u)),
    );
    this.scene.add(this.wall);

    // METAL
    const solid = { depthTest: true, depthWrite: true };
    const metal = this.mat(METAL_VS, METAL_FS, this.u, { ...solid, side: DoubleSide });
    const cast = this.mat(CAST_VS, CAST_FS, {}, { side: DoubleSide });
    const ring = this.keep(new TorusGeometry(SCENE.ringR, 0.0038, 8, 28));
    ring.translate(0, SCENE.ringAt, 0);
    const collar = this.keep(cap());
    collar.scale(0.6, 1, 0.6);
    for (const g of [collar, ring]) {
      this.fob.add(pin(new Mesh(g, metal)));
      this.fobCast.add(pin(new Mesh(g, cast)));
    }
    this.fob.matrixAutoUpdate = false;
    this.fobCast.matrixAutoUpdate = false;
    this.scene.add(this.fob);
    this.castScene.add(this.fobCast);

    // CHAIN
    const link = this.keep(new TorusGeometry(0.5 - WIRE / 2, WIRE / 2, 5, 14));
    link.scale(1, (PITCH + WIRE * 2) / 1, 1);
    link.computeVertexNormals();
    this.links = new InstancedMesh(link, this.mat(LINK_VS, METAL_FS, this.u, solid), MAX_LINKS);
    this.links.instanceMatrix.setUsage(DynamicDrawUsage);
    this.castLinks = new InstancedMesh(
      link,
      this.mat(CAST_LINK_VS, CAST_FS, {}, { side: DoubleSide }),
      MAX_LINKS,
    );
    this.castLinks.instanceMatrix = this.links.instanceMatrix;
    this.scene.add(pin(this.links));
    this.castScene.add(pin(this.castLinks));

    // CRYSTAL
    this.cut(c, solid);

    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.onLost();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    this.cleanups.push(() => canvas.removeEventListener("webglcontextlost", onLost));

    // COMPILE
    // parallel where available, before the first frame
    const scenes = [this.bakeScene, this.causticScene, this.castScene, this.scene];
    Promise.all(scenes.map((s) => r.compileAsync(s, this.camera))).then(() => {
      if (this.dead) return;
      this.compiled = true;
      this.wake();
    });
  }

  // CUT
  private cut(c: Crystal, solid: ShaderMaterialParameters) {
    this.u.uPlanes.value = c.planes;
    const mesh = this.keep(c.mesh);
    this.body = pin(new Mesh(mesh, this.mat(FACET_VS, facetFs(c.count, this.lite), this.u, solid)));
    this.scene.add(this.body);
    const cast = pin(new Mesh(mesh, this.mat(CAST_VS, BODY_CAST_FS, {}, { side: DoubleSide })));
    cast.renderOrder = -1;
    this.fobCast.add(cast);
    const { data, bands } = split(this.lite);
    const light = this.mat(patchVs(bands), PATCH_FS, this.u, {
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      side: DoubleSide,
    });
    this.beams = new Beams(c.planes, c.count, c.polys, this.lite);
    this.beamData = new InstancedInterleavedBuffer(this.beams.data, BEAM_FLOATS).setUsage(
      DynamicDrawUsage,
    );
    this.beamMesh = this.keep(new InstancedBufferGeometry());
    this.beamMesh.setAttribute("position", new BufferAttribute(data, 3));
    ["aA", "aB", "aC", "aRed", "aViolet", "aIn", "aLight", "aBand"].forEach((name, i) => {
      if (this.beamData)
        this.beamMesh?.setAttribute(name, new InterleavedBufferAttribute(this.beamData, 3, i * 3));
    });
    this.causticScene.add(pin(new Mesh(this.beamMesh, light)));
  }

  // SETUP
  private keep<T extends { dispose: () => void }>(x: T) {
    this.trash.push(x);
    return x;
  }

  private target(w: number, h: number, opts: ConstructorParameters<typeof WebGLRenderTarget>[2]) {
    return this.keep(
      new WebGLRenderTarget(w, h, {
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
        generateMipmaps: false,
        ...opts,
      }),
    );
  }

  private mat(vs: string, fs: string, uniforms: U, extra: ShaderMaterialParameters = {}) {
    return this.keep(
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: vs,
        fragmentShader: fs,
        uniforms,
        depthTest: false,
        depthWrite: false,
        blending: NoBlending,
        ...extra,
      }),
    );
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
    if (!reduced && !this.held) {
      this.chain.calm = false;
      this.chain.held = false;
    }
    this.wake();
  }

  // INPUT
  private worldX(cx: number) {
    const k = (this.eye.z - SCENE.ballZ) / this.eye.z;
    return ((cx / this.rect.width) * 2 - 1) * this.half.x * k;
  }

  private worldY(cy: number) {
    const k = (this.eye.z - SCENE.ballZ) / this.eye.z;
    return (1 - (cy / this.rect.height) * 2) * this.half.y * k;
  }

  down(x: number, y: number, ms: number) {
    this.auto = -1;
    this.px = this.worldX(x);
    this.py = this.worldY(y);
    const p = this.chain.p;
    this.offX = p[BALL] - this.px;
    this.offY = p[BALL + 1] - this.py;
    this.vx = this.vy = 0;
    this.lastMs = ms;
    this.held = true;
    this.chain.held = true;
    this.chain.calm = false;
    this.hold(p[BALL], p[BALL + 1]);
    this.wake();
  }

  // HOLD
  // a held ball stays in view
  private hold(x: number, y: number) {
    const k = (this.eye.z - SCENE.ballZ) / this.eye.z;
    const mx = Math.max(0.1, this.half.x * k - SCENE.radius);
    const top = this.half.y * k - SCENE.arm;
    const bottom = -this.half.y * k - this.low;
    this.chain.aim(Math.max(-mx, Math.min(mx, x)), Math.max(bottom, Math.min(top, y)), SCENE.ballZ);
  }

  move(x: number, y: number, ms: number) {
    if (!this.held) return;
    const wx = this.worldX(x);
    const wy = this.worldY(y);
    const dt = (ms - this.lastMs) / 1000;
    if (dt > 0) {
      const k = 1 - Math.exp(-dt / POINTER_TAU_S);
      this.vx += ((wx - this.px) / dt - this.vx) * k;
      this.vy += ((wy - this.py) / dt - this.vy) * k;
      if (!this.reduced) this.yawV += (wx - this.px) * DRAG_TWIST * 4;
      this.lastMs = ms;
      this.px = wx;
      this.py = wy;
    }
    this.hold(wx + this.offX, wy + this.offY);
    this.wake();
  }

  up(x: number, y: number, tap: boolean, ms: number) {
    if (!this.held) return;
    this.held = false;
    if (this.reduced) {
      this.settle();
      return;
    }
    const stale = Math.exp(-Math.max(0, ms - this.lastMs) / POINTER_STALE_MS) * THROW_K;
    this.chain.held = false;
    this.chain.throw(this.vx * stale, this.vy * stale);
    this.yawV += this.vx * stale * DRAG_TWIST;
    if (tap) {
      this.yawV += SPIN_V * 0.5 * (this.worldX(x) >= this.chain.p[BALL] ? 1 : -1);
      const dx = this.chain.p[BALL] - this.worldX(x);
      const dy = this.chain.p[BALL + 1] - this.worldY(y);
      const k = NUDGE_M_S / Math.max(Math.hypot(dx, dy), SCENE.radius * 0.6);
      this.chain.push(dx * k, Math.max(dy * k, 0) * 0.6, -0.25);
    }
    this.wake();
  }

  key(k: string) {
    if (k === "ArrowLeft") this.nudge(-KEY_PUSH, 0);
    else if (k === "ArrowRight") this.nudge(KEY_PUSH, 0);
    else if (k === "ArrowUp") this.nudge(0, -KEY_PUSH * 0.6);
    else if (k === "ArrowDown") this.nudge(0, KEY_PUSH * 0.6);
    else if (k === " ") this.spin();
    else this.drop();
  }

  private nudge(x: number, z: number) {
    if (this.held || this.reduced || this.auto >= 0) return;
    this.chain.push(x, 0, z);
    this.wake();
  }

  // DROP
  // lifts the ball, holds it a beat, lets go
  drop() {
    if (this.held || this.auto >= 0 || this.reduced || !this.compiled) return;
    this.fromX = this.chain.p[BALL];
    this.fromY = this.chain.p[BALL + 1];
    this.auto = 0;
    this.chain.held = true;
    this.wake();
  }

  private lift(dt: number) {
    if (this.auto < 0) return;
    this.auto += dt;
    if (this.auto >= LIFT_S + HANG_S) {
      this.auto = -1;
      this.chain.held = false;
      return;
    }
    const t = Math.min(1, this.auto / LIFT_S);
    const e = t * t * t * (t * (t * 6 - 15) + 10);
    const side = this.fromX >= SCENE.pivotX ? LIFT_X : -LIFT_X;
    const toX = SCENE.pivotX + side;
    const toY = this.restY + this.chain.length * LIFT;
    this.chain.aim(
      this.fromX + (toX - this.fromX) * e,
      this.fromY + (toY - this.fromY) * e,
      SCENE.ballZ,
    );
  }

  // SETTLE
  // reduced motion: ease back to rest, no swing
  private settle() {
    this.chain.held = true;
    this.chain.calm = true;
    this.chain.aim(SCENE.pivotX, this.restY, SCENE.ballZ);
    this.wake();
  }

  spin() {
    if (this.reduced) return;
    this.yawV += SPIN_V * (this.yawV < 0 ? -1 : 1);
    this.wake();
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
    this.lift(dt);
    const turning = this.turn(dt);
    const awake = this.chain.advance(dt, this.yaw);
    this.pose();
    this.draw();
    if (!this.shown) {
      this.shown = true;
      this.onShown();
    }
    if (awake || turning) this.wake();
    else this.last = 0;
  };

  // TURN
  // torsion spring in fixed substeps
  private turn(dt: number) {
    const n = Math.ceil(dt * 240);
    const h = n ? dt / n : 0;
    const damp = (2 * Math.LN2) / YAW_HALF_S;
    for (let i = 0; i < n; i++) {
      let v = this.yawV + (-YAW_W * YAW_W * (this.yaw - START_YAW) - damp * this.yawV) * h;
      const f = YAW_FRICTION * h;
      v = Math.abs(v) > f ? v - Math.sign(v) * f : 0;
      this.yawV = Math.max(-YAW_MAX_V, Math.min(YAW_MAX_V, v));
      this.yaw += this.yawV * h;
    }
    return Math.abs(this.yawV) > YAW_STILL || Math.abs(this.yaw - START_YAW) > YAW_STILL * 3;
  }

  // POSE
  private pose() {
    const o = this.chain.out;
    this.at.set(o[BALL], o[BALL + 1], o[BALL + 2]);
    this.axis
      .set(o[RING] - o[BALL], o[RING + 1] - o[BALL + 1], o[RING + 2] - o[BALL + 2])
      .normalize();
    const s = this.at.z / -SUN[2];
    this.u.uLit.value = sunlit(this.at.x + SUN[0] * s, this.at.y + SUN[1] * s);

    // FRAME
    // up plus a steady side axis, so the crystal never flips
    const u = this.axis;
    let sx = u.y;
    let sy = -u.x;
    const sl = Math.hypot(sx, sy);
    if (sl < 1e-4) {
      sx = 1;
      sy = 0;
    } else {
      sx /= sl;
      sy /= sl;
    }
    const fx = sy * u.z;
    const fy = -sx * u.z;
    const fz = sx * u.y - sy * u.x;
    const a = this.at;
    _m.set(sx, u.x, fx, a.x, sy, u.y, fy, a.y, 0, u.z, fz, a.z, 0, 0, 0, 1);
    _m.multiply(_t.makeRotationY(this.yaw));
    this.rot.setFromMatrix4(_m);
    this.body?.matrixWorld.copy(_m);
    if (this.beams && this.beamMesh && this.beamData) {
      this.beams.trace(this.rot.elements, a.x, a.y, a.z);
      this.beamData.needsUpdate = true;
      this.beamMesh.instanceCount = this.beams.count;
    }
    this.setFob(this.fob);
    this.setFob(this.fobCast);
    this.string();
  }

  private setFob(g: Group) {
    g.matrixWorld.copy(_m);
    for (let i = 0; i < g.children.length; i++) g.children[i].matrixWorld.copy(_m);
  }

  // STRING
  // links along a catmull-rom through the nodes, every other one rolled a quarter turn
  private string() {
    const o = this.chain.out;
    const e = this.links.instanceMatrix.array as Float32Array;
    const last = NODES - 2;
    const w = this.linkW;
    let rx = 0;
    let ry = 0;
    let rz = 1;
    for (let i = 0; i < this.linkN; i++) {
      const s = (last * (i + 0.5)) / this.linkN;
      const k = Math.min(last - 1, s | 0);
      const t = s - k;
      const a = Math.max(0, k - 1) * 3;
      const b = k * 3;
      const c = b + 3;
      const d = Math.min(last, k + 2) * 3;
      const px = spline(o[a], o[b], o[c], o[d], t);
      const py = spline(o[a + 1], o[b + 1], o[c + 1], o[d + 1], t);
      const pz = spline(o[a + 2], o[b + 2], o[c + 2], o[d + 2], t);
      let tx = slope(o[a], o[b], o[c], o[d], t);
      let ty = slope(o[a + 1], o[b + 1], o[c + 1], o[d + 1], t);
      let tz = slope(o[a + 2], o[b + 2], o[c + 2], o[d + 2], t);
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      // ROLL
      // parallel transport of one axis down the chain
      const dot = rx * tx + ry * ty + rz * tz;
      rx -= tx * dot;
      ry -= ty * dot;
      rz -= tz * dot;
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl;
      ry /= rl;
      rz /= rl;
      const qx = ry * tz - rz * ty;
      const qy = rz * tx - rx * tz;
      const qz = rx * ty - ry * tx;
      const flip = i & 1;
      const roll = flip ? HALF_ROLL[1] : HALF_ROLL[0];
      const cs = Math.cos(roll) * w;
      const sn = Math.sin(roll) * w;
      const j = i * 16;
      e[j] = qx * cs + rx * sn;
      e[j + 1] = qy * cs + ry * sn;
      e[j + 2] = qz * cs + rz * sn;
      e[j + 4] = tx * w;
      e[j + 5] = ty * w;
      e[j + 6] = tz * w;
      e[j + 8] = rx * cs - qx * sn;
      e[j + 9] = ry * cs - qy * sn;
      e[j + 10] = rz * cs - qz * sn;
      e[j + 12] = px;
      e[j + 13] = py;
      e[j + 14] = pz;
    }
    this.links.instanceMatrix.needsUpdate = true;
  }

  // DRAW
  private draw() {
    const r = this.renderer;
    const c = this.camera;
    r.setRenderTarget(this.patch);
    r.clear(true, false, false);
    r.render(this.causticScene, c);

    r.setRenderTarget(this.mask);
    r.clear(true, false, false);
    r.render(this.castScene, c);

    r.setRenderTarget(null);
    r.clear(true, true, false);
    r.render(this.scene, c);
  }

  // RESIZE
  private resize() {
    const { width, height, dpr } = this.rect;
    const r = this.renderer;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    const canvas = r.domElement;
    if (canvas.width !== w || canvas.height !== h) r.setSize(w, h, false);

    // FIT
    // keep fitH by fitW of wall in view
    const aspect = width / height;
    const hh = Math.max(SCENE.fitH / 2, SCENE.fitW / 2 / aspect);
    const dist = hh / Math.tan((SCENE.fovDeg * Math.PI) / 360);
    this.half.set(hh * aspect, hh);
    this.eye.set(0, 0, dist);
    const c = this.camera;
    c.aspect = aspect;
    c.far = dist + 1;
    c.position.copy(this.eye);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.wall.matrixWorld.makeScale(this.half.x, this.half.y, 1);

    // PIVOT
    // pivot and its shadow above the view
    const rest = aspect < 0.8 ? SCENE.tallRestY : SCENE.restY;
    const py = hh + (SCENE.ballZ * SUN[1]) / SUN[2] + PIVOT_CLEAR_M;
    if (py !== this.pivotY || rest !== this.restY || !this.chain.length) {
      const first = !this.chain.length;
      this.pivotY = py;
      this.restY = rest;
      this.chain.rig(py, py - rest);
      if (first && !this.reduced) this.chain.tilt(START_RAD);
      if (this.reduced && !this.held) this.settle();
    }

    // LINKS
    const pxm = ((height / (2 * hh)) * dist) / (dist - SCENE.ballZ);
    const run = py - rest - SCENE.arm;
    this.linkW = Math.max(MIN_LINK_M, LINK_PX / pxm);
    this.linkN = Math.min(MAX_LINKS, Math.round(run / (this.linkW * PITCH)));
    this.chain.thick = this.linkW * 0.5 + 0.0015;
    const k = (dist - SCENE.ballZ) / dist;
    this.chain.view[0] = Math.max(SWING_HALF_M, this.half.x * k - SCENE.radius * 0.6);
    this.chain.view[1] = hh * k - SCENE.arm * 0.6;
    this.links.count = this.linkN;
    this.castLinks.count = this.linkN;

    // BAKE
    const md = Math.min(dpr, MASK_DPR);
    this.mask.setSize(Math.round(width * md), Math.round(height * md));
    this.patch.setSize(this.mask.width, this.mask.height);
    this.maskPx.set(MASK_BLUR_PX / width, MASK_BLUR_PX / height);
    this.bake.setSize(w, h);
    this.bakeHalf.copy(this.half);
    r.setRenderTarget(this.bake);
    r.render(this.bakeScene, c);
    if (!this.shown) {
      this.bakeHalf.set(WIDE_M, WIDE_M);
      r.setRenderTarget(this.wide);
      r.render(this.bakeScene, c);
    }
    r.setRenderTarget(null);
    this.sized = true;
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.cleanups.forEach((fn) => fn());
    this.cleanups.length = 0;
    this.links.dispose();
    this.castLinks.dispose();
    this.trash.forEach((x) => x.dispose());
    this.trash.length = 0;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

const HALF_ROLL = [Math.PI * 0.14, Math.PI * 0.64];

// CAP
// collar on the neck, up to the ring
function cap() {
  const R = SCENE.radius;
  const at = (a: number, r: number) => new Vector2(Math.sin(a) * r, Math.cos(a) * r);
  const A = SCENE.capAngle;
  const top = R + 0.012;
  return new LatheGeometry(
    [
      at(A, R + 0.0005),
      at(A, R + 0.004),
      at(A * 0.92, R + 0.006),
      at(A * 0.55, R + 0.008),
      new Vector2(0.026, top),
      new Vector2(0.017, top + 0.006),
      new Vector2(0.013, top + 0.014),
      new Vector2(0.008, SCENE.ringAt - SCENE.ringR + 0.003),
      new Vector2(0, SCENE.ringAt - SCENE.ringR + 0.005),
    ],
    40,
  );
}

function pin<T extends Mesh>(m: T) {
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  m.matrixWorldAutoUpdate = false;
  return m;
}

function spline(a: number, b: number, c: number, d: number, t: number) {
  return (
    0.5 * (2 * b + (c - a + (2 * a - 5 * b + 4 * c - d + (3 * b - 3 * c + d - a) * t) * t) * t)
  );
}

function slope(a: number, b: number, c: number, d: number, t: number) {
  return 0.5 * (c - a + (2 * (2 * a - 5 * b + 4 * c - d) + 3 * (3 * b - 3 * c + d - a) * t) * t);
}
