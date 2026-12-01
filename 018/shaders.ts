import { SHAFTS, SUN } from "./scene";

export const f = (x: number) => x.toFixed(5);
const v3 = (a: readonly number[]) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

// WINDOW BASIS
const W = [-SUN[0], -SUN[1], -SUN[2]];
const ul = Math.hypot(W[2], W[0]);
const U = [W[2] / ul, 0, -W[0] / ul];
const V = [W[1] * U[2] - W[2] * U[1], W[2] * U[0] - W[0] * U[2], W[0] * U[1] - W[1] * U[0]];

const sl = Math.hypot(SHAFTS.slope[0], SHAFTS.slope[1]);
const ACROSS = [SHAFTS.slope[1] / sl, -SHAFTS.slope[0] / sl];
const ALONG = [SHAFTS.slope[0] / sl, SHAFTS.slope[1] / sl];

export const WIDE_M = 5;
export const WIDE_PX = 1024;

export const HEAD = `precision highp float;
precision highp int;
precision highp sampler2D;
const vec3 SUN = ${v3(SUN)};
const vec3 SHADE = vec3(0.805, 0.8, 0.795);
const vec3 SUNNY = vec3(0.985, 0.95, 0.885);
`;

export const FULL_VS = `${HEAD}
uniform vec2 uHalf;
out vec2 vWall;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  vWall = p * uHalf;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// BAKE
// plaster raked by sun shafts; alpha stores sunlit amount
const bands = SHAFTS.bands
  .map(([a, b, s, k]) => `lit += ${f(k)} * band(u, ${f(a)}, ${f(b)}, ${f(s)} * pen);`)
  .join("\n  ");
const [ua, ub, us, uk] = SHAFTS.upright;

export const BAKE_FS = `${HEAD}
in vec2 vWall;
out vec4 o;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p;
    a *= 0.5;
  }
  return s;
}
float band(float u, float a, float b, float s) {
  return smoothstep(a - s, a + s, u) * (1.0 - smoothstep(b - s, b + s, u));
}
void main() {
  vec2 p = vWall;
  // WAVER
  // edge jitter, as on an uneven wall
  float wob = (fbm(p * 2.2) - 0.5) * 0.035;
  float u = dot(p, vec2(${f(ACROSS[0])}, ${f(ACROSS[1])})) + wob;
  float v = dot(p, vec2(${f(ALONG[0])}, ${f(ALONG[1])}));
  // PENUMBRA
  // widens further from the window
  float pen = 1.0 + 0.6 * smoothstep(1.5, -2.0, v);
  float lit = 0.0;
  ${bands}
  lit += ${f(uk)} * band(p.x + wob, ${f(ua)}, ${f(ub)}, ${f(us)});
  lit = clamp(lit * (0.92 + 0.08 * smoothstep(-1.5, 1.5, v)), 0.0, 1.0);

  // PLASTER
  float blot = fbm(p * 1.3 + 3.1);
  float skim = fbm(vec2(p.x * 7.0 - p.y * 3.0, p.y * 2.2) + 11.0);
  float grain = noise(p * 260.0) * 0.6 + noise(p * 90.0) * 0.4;
  float tex = (blot - 0.5) * 0.05 + (skim - 0.5) * 0.035 + (grain - 0.5) * 0.03;
  vec3 c = mix(SHADE, SUNNY, lit) * (1.0 + tex * (1.0 + 1.6 * lit));
  o = vec4(c, lit);
}`;

export const WALL_VS = `${HEAD}
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;
uniform mat4 modelMatrix;
in vec3 position;
out vec2 vWall;
void main() {
  vWall = (modelMatrix * vec4(position, 1.0)).xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// ROOM
// what the glass and metal mirror from behind the viewer
export const ROOM = `
const vec3 WIN_W = ${v3(W)};
const vec3 WIN_U = ${v3(U)};
const vec3 WIN_V = ${v3(V)};
float box(float x, float a, float b, float s) {
  return smoothstep(a - s, a + s, x) * (1.0 - smoothstep(b - s, b + s, x));
}
float pane(vec3 d, float s) {
  float a = dot(d, WIN_W);
  if (a < 0.05) return 0.0;
  vec2 q = vec2(dot(d, WIN_U), dot(d, WIN_V)) / a;
  float w = box(q.x, -0.42, 0.42, s) * box(q.y, -0.5, 0.85, s);
  w *= 1.0 - 0.9 * box(q.x, -0.035, 0.035, s * 0.6);
  w *= 1.0 - 0.9 * box(q.y, -0.085, -0.015, s * 0.6);
  return w * (1.0 - 0.9 * box(q.y, 0.385, 0.455, s * 0.6));
}
vec3 room(vec3 d) {
  vec3 c = mix(vec3(0.36, 0.35, 0.34), vec3(0.8, 0.79, 0.77), smoothstep(-0.6, 0.6, d.y));
  return c + vec3(0.16, 0.15, 0.13) * smoothstep(0.2, 0.9, d.x);
}
`;

// METAL
const metalVs = (inst: boolean) => `${HEAD}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat4 modelMatrix;
uniform sampler2D uWide;
in vec3 position;
in vec3 normal;
${inst ? "in mat4 instanceMatrix;" : ""}
out vec3 vN;
out vec3 vP;
out float vLit;
void main() {
  mat4 m = modelMatrix${inst ? " * instanceMatrix" : ""};
  vec4 w = m * vec4(position, 1.0);
  vN = mat3(m) * normal;
  vP = w.xyz;
  vec2 s = w.xy + SUN.xy * (w.z / -SUN.z);
  vLit = textureLod(uWide, s / ${f(WIDE_M * 2)} + 0.5, 0.0).a;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
export const METAL_VS = metalVs(false);
export const LINK_VS = metalVs(true);

export const METAL_FS = `${HEAD}
${ROOM}
uniform vec3 uEye;
in vec3 vN;
in vec3 vP;
in float vLit;
out vec4 o;
void main() {
  vec3 n = normalize(vN);
  vec3 r = reflect(normalize(vP - uEye), n);
  vec3 c = room(r) * vec3(0.82, 0.82, 0.84);
  c *= mix(1.0, 0.5, smoothstep(0.25, -0.5, r.z));
  float sun = max(dot(n, -SUN), 0.0);
  c += vec3(1.0, 0.95, 0.85) * vLit * (0.16 * sun + 0.9 * pow(max(dot(r, -SUN), 0.0), 18.0));
  o = vec4(c / (1.0 + 0.25 * max(c - 0.7, 0.0)), 1.0);
}`;

// CAST
// anything projected along the sun onto the wall
const castVs = (inst: boolean) => `${HEAD}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat4 modelMatrix;
in vec3 position;
${inst ? "in mat4 instanceMatrix;" : ""}
void main() {
  vec4 w = modelMatrix${inst ? " * instanceMatrix" : ""} * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(w.xy + SUN.xy * (w.z / -SUN.z), 0.0, 1.0);
}`;
export const CAST_VS = castVs(false);
export const CAST_LINK_VS = castVs(true);

export const CAST_FS = `precision mediump float;
out vec4 o;
void main() {
  o = vec4(1.0);
}`;
