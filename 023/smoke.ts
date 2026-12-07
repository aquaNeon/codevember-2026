import { busy, finish, pass, type Pass } from "./gl";
import { BUBBLES, FULL_VS } from "./shaders";

// DOMAIN
// in sphere radii around the centre, square cells
const X0 = -2.5;
const Y0 = -1.25;
const W = 5;
const H = 4;
const CELLS = 32;
const DYE_CELLS = 96; // change smoke sharpness here
const STEP_S = 1 / 60;
const MAX_STEPS = 2;
const JACOBI = 12;
const SETTLE_STEPS = 260;
const QUIET_S = 9;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
const vec2 ORG = vec2(${X0.toFixed(3)}, ${Y0.toFixed(3)});
const vec2 DIM = vec2(${W.toFixed(3)}, ${H.toFixed(3)});
const vec2 VPX = vec2(${(1 / (W * CELLS)).toFixed(8)}, ${(1 / (H * CELLS)).toFixed(8)});
const float CELL = ${(1 / CELLS).toFixed(6)};
const float DT = ${STEP_S.toFixed(8)};
out vec4 o;
`;

const NOISE = `
float h13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vn(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x),
        mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x),
        mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

const ADVECT_FS = `${HEAD}
uniform sampler2D uVel;
void main() {
  vec2 uv = gl_FragCoord.xy * VPX;
  vec2 v = texture(uVel, uv - DT * texture(uVel, uv).xy / DIM).xy;
  o = vec4(v * 0.996, 0.0, 1.0);
}`;

const CURL_FS = `${HEAD}
uniform sampler2D uVel;
void main() {
  vec2 uv = gl_FragCoord.xy * VPX;
  float l = texture(uVel, uv - vec2(VPX.x, 0.0)).y;
  float r = texture(uVel, uv + vec2(VPX.x, 0.0)).y;
  float b = texture(uVel, uv - vec2(0.0, VPX.y)).x;
  float t = texture(uVel, uv + vec2(0.0, VPX.y)).x;
  o = vec4((r - l - t + b) / (2.0 * CELL), 0.0, 0.0, 1.0);
}`;

// FORCES
// buoyancy, vorticity confinement, the turning surface, and a kick from each burst
const FORCE_FS = `${HEAD}${NOISE}
uniform sampler2D uVel;
uniform sampler2D uCurl;
uniform sampler2D uDye;
uniform vec4 uBurst[${BUBBLES}];
uniform vec2 uSpin;
uniform float uTime;
const float LIFT = 1.0; // change rise speed here
const float ROUGH = 5.0; // change turbulence here
const float CONFINE = 0.3; // change curl strength here
const float FACING = 0.5;
void main() {
  vec2 uv = gl_FragCoord.xy * VPX;
  vec2 p = ORG + uv * DIM;
  vec2 v = texture(uVel, uv).xy;
  vec4 d = texture(uDye, uv);
  float amount = d.x + d.z;
  v.y += DT * (LIFT * amount + 1.1 * (d.y + d.w));
  float c = texture(uCurl, uv).x;
  vec2 g = vec2(
    abs(texture(uCurl, uv + vec2(VPX.x, 0.0)).x) - abs(texture(uCurl, uv - vec2(VPX.x, 0.0)).x),
    abs(texture(uCurl, uv + vec2(0.0, VPX.y)).x) - abs(texture(uCurl, uv - vec2(0.0, VPX.y)).x));
  g /= length(g) + 1e-3;
  v += DT * CONFINE * c * vec2(g.y, -g.x);
  vec2 q = p * 4.5 - vec2(0.0, uTime * 0.7);
  vec2 gust = vec2(vn(vec3(q, uTime * 0.6)), vn(vec3(q + 31.0, uTime * 0.6))) - 0.5;
  gust += 0.7 * (vec2(vn(vec3(q * 2.7, uTime)), vn(vec3(q * 2.7 + 57.0, uTime))) - 0.5);
  v += DT * ROUGH * gust * min(amount * 1.5, 1.0);
  float r = length(p);
  float z = sqrt(max(1.0 - r * r, 0.0));
  v += (uSpin * z - v) * min(1.0, dot(uSpin, uSpin)) * DT * 3.0 * step(r, 1.0);
  for (int i = 0; i < ${BUBBLES}; i++) {
    vec4 b = uBurst[i];
    if (b.w <= 0.0) continue;
    vec2 l = p - b.xy;
    float face = mix(1.0, FACING, smoothstep(0.45, 0.95, b.z));
    float k = exp(-dot(l, l) / (0.04 * face * face)) * exp(-b.w * 5.0) * face;
    float turn = 1.6 * (vn(vec3(float(i) * 5.3, b.w * 9.0, uTime * 0.2)) - 0.5);
    vec2 up = b.xy + vec2(0.0, 0.12);
    up = vec2(up.x * cos(turn) - up.y * sin(turn), up.x * sin(turn) + up.y * cos(turn));
    v += DT * k * (l * 120.0 + up * 13.0) * (0.4 + 1.2 * vn(vec3(p * 22.0, b.w * 4.0)));
  }
  vec2 e = min(uv, 1.0 - uv);
  o = vec4(clamp(v, -4.0, 4.0) * smoothstep(0.0, 0.03, min(e.x, e.y)), 0.0, 1.0);
}`;

const DIV_FS = `${HEAD}
uniform sampler2D uVel;
void main() {
  vec2 uv = gl_FragCoord.xy * VPX;
  float l = texture(uVel, uv - vec2(VPX.x, 0.0)).x;
  float r = texture(uVel, uv + vec2(VPX.x, 0.0)).x;
  float b = texture(uVel, uv - vec2(0.0, VPX.y)).y;
  float t = texture(uVel, uv + vec2(0.0, VPX.y)).y;
  o = vec4((r - l + t - b) * 0.5 * CELL, 0.0, 0.0, 1.0);
}`;

// OPEN EDGE
// zero pressure round the rim lets the plume leave instead of pooling at the top
const JACOBI_FS = `${HEAD}
uniform sampler2D uPres;
uniform sampler2D uDiv;
void main() {
  vec2 uv = gl_FragCoord.xy * VPX;
  vec2 e = min(uv, 1.0 - uv) / VPX;
  float s = texture(uPres, uv - vec2(VPX.x, 0.0)).x + texture(uPres, uv + vec2(VPX.x, 0.0)).x
          + texture(uPres, uv - vec2(0.0, VPX.y)).x + texture(uPres, uv + vec2(0.0, VPX.y)).x;
  o = vec4((s - texture(uDiv, uv).x) * 0.25 * step(1.0, min(e.x, e.y)), 0.0, 0.0, 1.0);
}`;

const GRAD_FS = `${HEAD}
uniform sampler2D uVel;
uniform sampler2D uPres;
void main() {
  vec2 uv = gl_FragCoord.xy * VPX;
  vec2 g = vec2(
    texture(uPres, uv + vec2(VPX.x, 0.0)).x - texture(uPres, uv - vec2(VPX.x, 0.0)).x,
    texture(uPres, uv + vec2(0.0, VPX.y)).x - texture(uPres, uv - vec2(0.0, VPX.y)).x);
  o = vec4(texture(uVel, uv).xy - g * 0.5 / CELL, 0.0, 1.0);
}`;

// DYE
// smoke and heat, xy before the ball, zw behind it
const DYE_FS = `${HEAD}${NOISE}
uniform sampler2D uVel;
uniform sampler2D uDye;
uniform vec2 uPx;
uniform vec4 uBurst[${BUBBLES}];
const float LIMB = 0.2;
const float PUFF = 34.0; // change burst smoke here
const float FACING = 0.5; // change how much a burst facing the eye shrinks here
void main() {
  vec2 uv = gl_FragCoord.xy * uPx;
  vec2 p = ORG + uv * DIM;
  vec4 d = texture(uDye, uv - DT * texture(uVel, uv).xy / DIM);
  d.xz = max(d.xz * 0.9958 - 0.0004, 0.0);
  d.yw *= 0.972;
  for (int i = 0; i < ${BUBBLES}; i++) {
    vec4 b = uBurst[i];
    if (b.w <= 0.0) continue;
    vec2 l = p - b.xy;
    if (dot(l, l) > 0.06) continue;
    float face = mix(1.0, FACING, smoothstep(0.45, 0.95, b.z));
    float q = length(l) * (0.75 + 0.5 * vn(vec3(normalize(l + 1e-4) * 2.0, b.w * 3.0 + float(i) * 7.0))) / face;
    float k = smoothstep(0.15, 0.04, q);
    k *= smoothstep(0.25, 0.7, vn(vec3(p * 24.0, b.w * 6.0 + float(i))));
    float seep = smoothstep(0.065, 0.0, q);
    vec2 add = DT * vec2(
      k * PUFF * 1.5 * exp(-b.w * 5.0) + seep * 7.0 * exp(-b.w * 0.5),
      k * 14.0 * exp(-b.w * 7.0) + seep * 1.4 * exp(-b.w * 0.6));
    add *= face;
    float front = smoothstep(LIMB - 0.12, LIMB + 0.12, b.z);
    d.xy += add * front;
    d.zw += add * (1.0 - front);
  }
  vec2 e = min(uv, 1.0 - uv);
  o = min(d, vec4(3.0, 2.0, 3.0, 2.0)) * smoothstep(0.0, 0.02, min(e.x, e.y));
}`;

// COMPOSITE
// marched toward the key and toward the lava, so thick parts shade themselves
const SHOW_FS = `${HEAD}${NOISE}
uniform sampler2D uDye;
uniform vec3 uView;
uniform vec2 uPx;
uniform float uTime;
uniform float uBack;
const float DENSE = 3.0; // change smoke opacity here
const float SHADE = 1.5; // change self-shadow here
float at(vec2 q) {
  vec4 t = texture(uDye, (q - ORG) / DIM);
  return mix(t.x, t.z, uBack);
}
void main() {
  vec2 p = (gl_FragCoord.xy - uView.xy) / uView.z;
  vec2 uv = (p - ORG) / DIM;
  vec2 e = min(uv, 1.0 - uv) * DIM;
  if (min(e.x, e.y) <= 0.0) discard;
  vec4 t4 = texture(uDye, uv);
  vec2 d = mix(t4.xy, t4.zw, uBack);
  if (d.x < 0.002) discard;
  float n = vn(vec3(p * 13.0 + vec2(0.0, -uTime * 0.5), uTime * 0.25));
  n = n * 0.6 + 0.4 * vn(vec3(p * 29.0 + vec2(0.0, -uTime * 0.8), uTime * 0.4));
  float thin = 1.0 - smoothstep(0.0, 0.7, d.x);
  float dens = max(d.x - thin * 0.1 * n, 0.0) * mix(1.0, 0.65 + 0.7 * n, 0.6);
  float far = smoothstep(0.0, 1.0, min(e.x, e.y)) * (1.0 - smoothstep(1.3, 2.4, length(p)));
  dens *= far;

  vec2 key = normalize(vec2(-0.55, 0.65));
  vec2 lava = -normalize(p + 1e-4);
  float jit = 0.5 + h13(vec3(gl_FragCoord.xy, 1.0));
  float sk = 0.0;
  float sl = 0.0;
  for (int i = 0; i < 6; i++) {
    float t = 0.03 * (float(i) + jit);
    sk += at(p + key * t);
    sl += at(p + lava * t);
  }
  float lk = exp(-sk * 0.18 * SHADE);
  float ll = exp(-sl * 0.16 * SHADE);

  vec2 w = vec2(0.02, 0.0);
  vec2 g = vec2(at(p - w.xy) - at(p + w.xy), at(p - w.yx) - at(p + w.yx));
  vec3 nrm = normalize(vec3(g * 1.6, 0.55));
  float dif = 0.35 + 0.65 * max(dot(nrm, normalize(vec3(-0.55, 0.65, 0.55))), 0.0);
  float rim = 0.4 + 0.6 * max(dot(nrm, normalize(vec3(lava, 0.35))), 0.0);

  float r = length(p);
  vec3 c = vec3(0.028, 0.026, 0.026);
  c += vec3(0.3, 0.29, 0.28) * lk * dif;
  c += vec3(1.15, 0.27, 0.04) * ll * rim * exp(-max(r - 0.9, 0.0) * 2.6) * 0.42;
  float hot = smoothstep(0.08, 1.0, d.y);
  c += mix(vec3(1.3, 0.22, 0.02), vec3(2.4, 0.8, 0.1), hot * hot) * hot * 1.1;
  c = pow(1.0 - exp(-c * 1.15), vec3(1.0 / 2.2));
  float a = 1.0 - exp(-dens * DENSE);
  o = vec4(c * a, a);
}`;

type Target = { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number };
type Pair = [Target, Target];
type Name = "advect" | "curl" | "force" | "div" | "jacobi" | "grad" | "dye" | "show";

const SOURCES: Record<Name, string> = {
  advect: ADVECT_FS,
  curl: CURL_FS,
  force: FORCE_FS,
  div: DIV_FS,
  jacobi: JACOBI_FS,
  grad: GRAD_FS,
  dye: DYE_FS,
  show: SHOW_FS,
};
const NAMES = Object.keys(SOURCES) as Name[];

export class Smoke {
  // BURSTS
  // xy screen place in radii, z toward the camera, w seconds since the burst
  readonly burst = new Float32Array(BUBBLES * 4);

  private p = {} as Record<Name, Pass>;
  private targets: Target[] = [];
  private vel: Pair;
  private pres: Pair;
  private dye: Pair;
  private curl: Target;
  private div: Target;
  private linked = false;
  private acc = 0;
  private time = 0;
  private settled = false;
  private quiet = QUIET_S;

  // NO FLOAT TARGETS
  // the lava then runs without smoke
  static make(gl: WebGL2RenderingContext, parallel: boolean) {
    const ok =
      gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float");
    return ok ? new Smoke(gl, parallel) : null;
  }

  private constructor(
    private gl: WebGL2RenderingContext,
    private parallel: boolean,
  ) {
    for (const n of NAMES) this.p[n] = pass(gl, FULL_VS, SOURCES[n]);
    this.vel = [this.target(CELLS), this.target(CELLS)];
    this.pres = [this.target(CELLS), this.target(CELLS)];
    this.dye = [this.target(DYE_CELLS), this.target(DYE_CELLS)];
    this.curl = this.target(CELLS);
    this.div = this.target(CELLS);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  ready() {
    if (this.linked) return true;
    const gl = this.gl;
    if (this.parallel) for (const n of NAMES) if (busy(gl, this.p[n])) return false;
    for (const n of NAMES) {
      const p = this.p[n];
      finish(gl, p);
      gl.useProgram(p.prog);
      gl.uniform1i(p.u.uVel, 0);
      gl.uniform1i(p.u.uPres, n === "grad" ? 1 : 0);
      gl.uniform1i(p.u.uCurl, 1);
      gl.uniform1i(p.u.uDiv, 1);
      gl.uniform1i(p.u.uDye, n === "show" ? 0 : 2);
      gl.uniform2f(p.u.uPx, 1 / (W * DYE_CELLS), 1 / (H * DYE_CELLS));
    }
    this.linked = true;
    return true;
  }

  run(dt: number, live: boolean, sx: number, sy: number) {
    if (!live) {
      // REDUCED MOTION
      // one settled plume, then it holds
      if (this.settled || !this.puffing()) return;
      this.settled = true;
      this.quiet = 0;
      for (let i = 0; i < SETTLE_STEPS; i++) this.step(0, 0);
      return;
    }
    this.quiet = this.puffing() ? 0 : Math.min(this.quiet + dt, QUIET_S);
    if (this.quiet >= QUIET_S) return;
    this.acc = Math.min(this.acc + dt, STEP_S * MAX_STEPS);
    while (this.acc >= STEP_S * 0.999) {
      this.acc = Math.max(0, this.acc - STEP_S);
      this.step(sx, sy);
    }
  }

  show(cx: number, cy: number, rad: number, back: boolean) {
    if (this.quiet >= QUIET_S) return;
    const gl = this.gl;
    const p = this.p.show;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(p.prog);
    this.bind(0, this.dye[0]);
    gl.uniform3f(p.u.uView, cx, cy, rad);
    gl.uniform1f(p.u.uTime, this.time);
    gl.uniform1f(p.u.uBack, back ? 1 : 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  private step(sx: number, sy: number) {
    const gl = this.gl;
    const p = this.p;
    this.time += STEP_S;

    gl.useProgram(p.advect.prog);
    this.bind(0, this.vel[0]);
    this.into(this.vel[1]);
    swap(this.vel);

    gl.useProgram(p.curl.prog);
    this.bind(0, this.vel[0]);
    this.into(this.curl);

    gl.useProgram(p.force.prog);
    gl.uniform4fv(p.force.u.uBurst, this.burst);
    gl.uniform2f(p.force.u.uSpin, sx, sy);
    gl.uniform1f(p.force.u.uTime, this.time);
    this.bind(1, this.curl);
    this.bind(2, this.dye[0]);
    this.into(this.vel[1]);
    swap(this.vel);

    gl.useProgram(p.div.prog);
    this.bind(0, this.vel[0]);
    this.into(this.div);

    gl.useProgram(p.jacobi.prog);
    this.bind(1, this.div);
    for (let i = 0; i < JACOBI; i++) {
      this.bind(0, this.pres[0]);
      this.into(this.pres[1]);
      swap(this.pres);
    }

    gl.useProgram(p.grad.prog);
    this.bind(0, this.vel[0]);
    this.bind(1, this.pres[0]);
    this.into(this.vel[1]);
    swap(this.vel);

    gl.useProgram(p.dye.prog);
    gl.uniform4fv(p.dye.u.uBurst, this.burst);
    this.bind(0, this.vel[0]);
    this.bind(2, this.dye[0]);
    this.into(this.dye[1]);
    swap(this.dye);
  }

  private puffing() {
    for (let i = 0; i < BUBBLES; i++) if (this.burst[i * 4 + 3] > 0) return true;
    return false;
  }

  private bind(unit: number, t: Target) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
  }

  private into(t: Target) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private target(cells: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) throw new Error("no target");
    const w = W * cells;
    const h = H * cells;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const t = { tex, fbo, w, h };
    this.targets.push(t);
    return t;
  }

  dispose() {
    const gl = this.gl;
    for (const n of NAMES) gl.deleteProgram(this.p[n].prog);
    for (const t of this.targets) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
  }
}

function swap(p: Pair) {
  const t = p[0];
  p[0] = p[1];
  p[1] = t;
}
