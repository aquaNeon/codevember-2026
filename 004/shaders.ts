import { KNOT_R, KNOT_S, RING_R, RING_T, TORUS_TILT } from "./shapes";
import { WIRE } from "./wire";

// SHADERS
// one curve texture per shape: positions and lift, then normals; morph runs between two

export const TEX_W = 512;
export const POINTS = 64;
const WP = WIRE.points;

const HEAD = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
#define PI 3.14159265
`;

const CURVE_VS = /* glsl */ `
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform sampler2D uA;
uniform sampler2D uB;
uniform int uRows;
uniform float uMorph;
uniform mat3 uModel;
uniform vec3 uEye;
uniform float uTime;
uniform float uBoil;
uniform float uShell;
uniform vec2 uShells;
in vec3 position;

float hash(float n) {
  return fract(sin(n * 12.9898) * 43758.5453);
}

ivec2 at(int idx, int g) {
  return ivec2(idx % ${TEX_W}, idx / ${TEX_W} + g * uRows);
}

// POINT
// both shapes, staggered blend, a swirl while in flight, a little boil
vec3 point(int c, int i, float k, out vec3 n, out float lift) {
  int idx = c * ${POINTS} + clamp(i, 0, ${POINTS - 1});
  vec4 a = texelFetch(uA, at(idx, 0), 0);
  vec4 b = texelFetch(uB, at(idx, 0), 0);
  vec3 na = texelFetch(uA, at(idx, 1), 0).xyz;
  vec3 nb = texelFetch(uB, at(idx, 1), 0).xyz;
  vec3 p = mix(a.xyz, b.xyz, k);
  float m = sin(k * PI);
  float sw = m * (0.9 + hash(float(c) * 3.1) * 0.8);
  float cs = cos(sw);
  float sn = sin(sw);
  p = vec3(cs * p.x + sn * p.z, p.y, -sn * p.x + cs * p.z);
  p += vec3(p.x, p.y * 0.4, p.z) * m * 0.22;
  float tick = floor(uTime * 7.0);
  float s = float(idx) * 0.37 + tick * 17.0;
  p += (vec3(hash(s), hash(s + 1.3), hash(s + 2.7)) - 0.5) * uBoil;
  vec3 nm = normalize(mix(na, nb, k) + 1e-4);
  float hc = hash(float(c) * 5.17);
  float shell = uShell * mix(uShells.x, uShells.y, k) * hc * hc;
  p += nm * shell;
  n = uModel * nm;
  lift = (mix(a.w, b.w, k) + m * 0.1 + shell) / (uShell * mix(uShells.x, uShells.y, k) + 0.04);
  return uModel * p;
}

float morph(int c) {
  float h = hash(float(c) * 7.31);
  return smoothstep(0.0, 1.0, clamp((uMorph - h * 0.45) / 0.55, 0.0, 1.0));
}
`;

// TIE
// wires in tube coordinates; the loop bends from ring to trefoil in a wave round it
const TIE = /* glsl */ `
const float TUCK = 2.5; // change how many nodes a wire takes to dive under at its ends here
uniform float uFrom;
uniform float uDepth;

float tieAt(float u, float m) {
  float d = 0.12 * (0.5 - 0.5 * cos(u * 2.0 * PI)); // change how far the tie runs round the loop here
  float x = clamp(m * 1.12 - d, 0.0, 1.0);
  float k = x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
  return uFrom > 0.5 ? 1.0 - k : k;
}

vec3 loopAt(float u, float k) {
  float a = u * 2.0 * PI;
  vec3 c0 = ${RING_R.toFixed(3)} * vec3(cos(a), -sin(a), 0.0);
  float r = (2.0 + cos(3.0 * a)) * ${KNOT_S.toFixed(3)};
  vec3 c1 = vec3(r * cos(2.0 * a), r * sin(2.0 * a), sin(3.0 * a) * ${KNOT_S.toFixed(3)});
  return mix(c0, c1, k);
}

// TUBE
// q = (along, round, height) at blend k into a point and its outward normal
vec3 tube(vec3 q, float k, float swell, out vec3 n) {
  vec3 c = loopAt(q.x, k);
  vec3 t = normalize(loopAt(q.x + 0.002, k) - loopAt(q.x - 0.002, k));
  vec3 nn = normalize(c - t * dot(c, t) + vec3(0.0, 0.0, 1e-4));
  vec3 b = cross(nn, t);
  float th = q.y + swell * 0.7;
  n = cos(th) * nn + sin(th) * b;
  float scale = mix(1.0, ${(KNOT_R / RING_T).toFixed(3)}, k);
  vec3 p = c + n * (${RING_T.toFixed(3)} * scale + q.z * scale * (1.0 + swell * 0.9));
  float tip = (1.0 - k) * ${(Math.PI / 2 - TORUS_TILT).toFixed(4)};
  float cs = cos(tip);
  float sn = sin(tip);
  p = vec3(p.x, cs * p.y - sn * p.z, sn * p.y + cs * p.z);
  n = vec3(n.x, cs * n.y - sn * n.z, sn * n.y + cs * n.z);
  return p;
}
`;

// INK
// screen-space strips a pixel wide; drawn where the shape is dark, sparse where lit
export const INK_VS = /* glsl */ `${HEAD}${CURVE_VS}
uniform vec2 uRes;
uniform float uWidth;
uniform vec3 uLight;
out float vAlpha;
out float vU;

void main() {
  int c = int(position.x + 0.5);
  int i = int(position.y + 0.5);
  float k = morph(c);
  vec3 n;
  vec3 nn;
  float lift;
  float l2;
  vec3 p = point(c, i, k, n, lift);
  vec3 p0 = point(c, i - 1, k, nn, l2);
  vec3 p1 = point(c, i + 1, k, nn, l2);
  mat4 vp = projectionMatrix * viewMatrix;
  vec4 q = vp * vec4(p, 1.0);
  vec4 q0 = vp * vec4(p0, 1.0);
  vec4 q1 = vp * vec4(p1, 1.0);
  vec2 d = (q1.xy / q1.w - q0.xy / q0.w) * uRes;
  vec2 side = normalize(vec2(-d.y, d.x) + 1e-6);
  q.xy += side * position.z * uWidth / uRes * q.w;
  gl_Position = q;

  // DENSITY
  // each curve has a threshold; darker surface keeps more of them
  vec3 V = normalize(uEye - p);
  float lit = max(dot(n, uLight), 0.0);
  float dens = 0.05 + 0.95 * pow(1.0 - lit, 2.2);
  float th = hash(float(c) * 1.97);
  float show = smoothstep(th - 0.1, th + 0.1, dens);
  float face = max(smoothstep(-0.15, 0.3, dot(n, V)), smoothstep(0.5, 2.0, lift));
  float ends = smoothstep(0.0, 3.0, float(i)) * smoothstep(0.0, 3.0, float(${POINTS - 1} - i));
  vAlpha = show * face * ends;
  vU = position.z;
}
`;

export const INK_FS = /* glsl */ `${HEAD}
uniform vec3 uInk;
uniform float uOpacity;
in float vAlpha;
in float vU;
out vec4 outColor;
void main() {
  float a = vAlpha * uOpacity * (1.0 - smoothstep(0.55, 1.0, abs(vU)));
  if (a < 0.003) discard;
  outColor = vec4(uInk * a, a);
}
`;

// WIRE
// eye-facing strips, round normal per pixel, catmull-rom between nodes
export const WIRE_VS = /* glsl */ `${HEAD}${CURVE_VS}${TIE}
uniform float uRadius;
uniform float uPx;
uniform vec3 uCols[3];
uniform vec2 uMix;
out vec3 vPos;
out vec3 vSide;
out vec3 vTan;
out vec3 vN;
out float vLift;
out float vU;
flat out vec3 vCol;

// SOURCE
// a node of either shape at a fractional index, already laid at its height
vec3 nodeAt(int c, float x, int g, out vec3 n, out float w) {
  float xc = clamp(x, 0.0, ${WP - 1}.0);
  int i0 = int(floor(xc));
  int i1 = min(i0 + 1, ${WP - 1});
  float f = xc - float(i0);
  int base = c * ${WP};
  vec4 a0 = g == 0 ? texelFetch(uA, at(base + i0, 0), 0) : texelFetch(uB, at(base + i0, 0), 0);
  vec4 a1 = g == 0 ? texelFetch(uA, at(base + i1, 0), 0) : texelFetch(uB, at(base + i1, 0), 0);
  vec3 n0 = g == 0 ? texelFetch(uA, at(base + i0, 1), 0).xyz : texelFetch(uB, at(base + i0, 1), 0).xyz;
  vec3 n1 = g == 0 ? texelFetch(uA, at(base + i1, 1), 0).xyz : texelFetch(uB, at(base + i1, 1), 0).xyz;
  vec4 q = mix(a0, a1, f);
  n = normalize(mix(n0, n1, f) + 1e-4);
  w = q.w;
  return q.xyz;
}

// TRAVEL
// a node in tube coordinates, bent to the loop at this wire's moment of the tie
vec3 travel(int c, int i, out vec3 n, out float lift) {
  float w;
  float x = float(clamp(i, 0, ${WP - 1}));
  vec3 qa = nodeAt(c, x, 0, n, w);
  vec3 qb = nodeAt(c, x, 1, n, w);
  float k = tieAt(qa.x, uMorph);
  vec3 q = mix(qa, qb, k);
  // TUCK
  // both ends dive under the core, so no wire ends in mid-air
  float tuck = smoothstep(0.0, TUCK, x) * smoothstep(0.0, TUCK, ${WP - 1}.0 - x);
  q.z = mix(-0.04, q.z, tuck);
  float swell = sin(PI * (uFrom > 0.5 ? 1.0 - k : k));
  vec3 p = tube(q, k, swell, n);
  lift = q.z / uDepth + swell * 0.3;
  n = uModel * n;
  return uModel * p;
}

void main() {
  int c = int(position.x + 0.5);
  float s = position.y;
  int i1 = int(floor(s));
  float t = s - float(i1);
  vec3 n;
  vec3 nn;
  float lift;
  float l2;
  vec3 p0 = travel(c, i1 - 1, nn, l2);
  vec3 p1 = travel(c, i1, n, lift);
  vec3 p2 = travel(c, i1 + 1, nn, l2);
  vec3 p3 = travel(c, i1 + 2, nn, l2);
  vec3 ca = 2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3;
  vec3 cb = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
  vec3 p = 0.5 * (2.0 * p1 + (p2 - p0) * t + ca * t * t + cb * t * t * t);
  vec3 tn = normalize((p2 - p0) + 2.0 * ca * t + 3.0 * cb * t * t + 1e-6);
  n = normalize(mix(n, nn, t));
  lift = mix(lift, l2, t);
  vec3 V = normalize(uEye - p);
  vec3 side = cross(tn, V);
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : n;
  float last = ${WP - 1}.0;
  float ends = smoothstep(0.0, 0.5, s) * smoothstep(0.0, 0.5, last - s);
  float r = max(uRadius * (0.75 + 0.5 * fract(float(c) * 0.618)), uPx * length(uEye - p) * 0.6);
  vec3 w = p + side * r * sqrt(ends) * position.z;
  float h = hash(float(c) * 2.71);
  vCol = h < uMix.x ? uCols[0] : h < uMix.y ? uCols[1] : uCols[2];
  vPos = w;
  vSide = side;
  vTan = tn;
  vN = n;
  vLift = lift;
  vU = position.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

export const WIRE_FS = /* glsl */ `${HEAD}
uniform vec3 uEye;
uniform vec3 uKey;
uniform vec3 uRim;
uniform vec3 uFill;
uniform vec3 uFloor;
uniform vec3 uBack;
uniform float uSoft;
in vec3 vPos;
in vec3 vSide;
in vec3 vTan;
in vec3 vN;
in float vLift;
in float vU;
flat in vec3 vCol;
out vec4 outColor;

float box(vec3 d, vec3 at, vec2 size) {
  float w = dot(d, at);
  vec3 x = normalize(cross(at, vec3(0.0, 1.0, 0.001)));
  vec3 y = cross(x, at);
  vec2 q = smoothstep(size, size * 0.7, abs(vec2(dot(d, x), dot(d, y)) / max(w, 1e-3)));
  return w > 0.0 ? q.x * q.y : 0.0;
}

// STUDIO
// big soft key, a rim strip behind, a low fill card, the floor tone below
vec3 studio(vec3 d) {
  return vec3(1.0, 0.98, 0.95) * 3.2 * box(d, uKey, vec2(0.7, 0.5)) +
    vec3(0.9, 0.95, 1.0) * 2.4 * box(d, uRim, vec2(0.08, 0.9)) +
    vec3(1.0) * 0.7 * box(d, uFill, vec2(0.55, 0.35)) +
    uFloor * smoothstep(0.3, -0.4, d.y) + vec3(0.1) * smoothstep(-0.2, 0.8, d.y);
}

void main() {
  vec3 T = normalize(vTan);
  vec3 V = normalize(uEye - vPos);
  vec3 vp = normalize(V - T * dot(V, T) + 1e-5);
  vec3 S = normalize(vSide - T * dot(vSide, T) + 1e-5);
  float u = clamp(vU, -1.0, 1.0);
  vec3 N = normalize(S * u + vp * sqrt(1.0 - u * u));
  vec3 ns = normalize(vN);

  // OCCLUSION
  // depth in the clump, and the clump shading itself away from the key
  float depth = smoothstep(0.0, 1.0, vLift);
  float ao = mix(0.03, 1.0, pow(depth, 1.5));
  float sh = clamp(smoothstep(-0.25, 0.65, dot(ns, uKey)) * 0.9 + depth * 0.15, 0.08, 1.0);

  // COAT
  // dyed plastic under a clear glossy coat
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float key = pow(dot(N, uKey) * 0.5 + 0.5, 1.8) * sh;
  float fill = (dot(N, uFill) * 0.5 + 0.5) * 0.18;
  vec3 deep = vCol * vCol * 0.25;
  vec3 base = mix(deep, vCol, smoothstep(0.0, 1.0, ao * (0.3 + 0.7 * sh)));
  vec3 col = base * (key * 1.25 + fill * 0.7 + 0.05) * mix(0.25, 1.0, ao);
  float F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 H = normalize(uKey + V);
  float spec = pow(max(dot(N, H), 0.0), 420.0) * 3.2 + pow(max(dot(N, H), 0.0), 60.0) * 0.3;
  vec3 Hr = normalize(uRim + V);
  float rim = pow(max(dot(N, Hr), 0.0), 400.0) * 2.0;
  col += (studio(R) * mix(0.045, 1.0, F) * 0.8 + spec * sh + rim * depth) * mix(0.1, 1.0, ao);

  // SOFT
  // matte wire in a bright room: lit from all round, sinking to teal deep in the clump
  if (uSoft > 0.5) {
    float wrap = dot(N, uKey) * 0.5 + 0.5;
    float lit = mix(0.55, 1.0, wrap) * mix(0.6, 1.0, sh);
    vec3 inner = uFloor * 0.6;
    vec3 body = mix(inner, vCol, smoothstep(0.0, 0.9, pow(depth, 0.7)));
    col = body * lit * 1.3;
    col += uBack * pow(1.0 - nv, 2.0) * 0.35 * depth;
    col += vec3(1.0) * pow(max(dot(N, H), 0.0), 40.0) * 0.12 * sh;
  }

  col = col / (1.0 + col * 0.3);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  outColor = vec4(col, 1.0);
}
`;

// CORE
// the tube's own skin under the wires, bent with them, so the clump never reads hollow
export const CORE_VS = /* glsl */ `${HEAD}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat3 uModel;
uniform float uMorph;
${TIE}
in vec3 position;
out vec3 vN;

void main() {
  float k = tieAt(position.x, uMorph);
  float swell = sin(PI * (uFrom > 0.5 ? 1.0 - k : k));
  vec3 n;
  vec3 p = tube(vec3(position.xy, -0.012), k, swell, n);
  vN = uModel * n;
  gl_Position = projectionMatrix * viewMatrix * vec4(uModel * p, 1.0);
}
`;

export const CORE_FS = /* glsl */ `${HEAD}
uniform vec3 uKey;
uniform vec3 uFloor;
in vec3 vN;
out vec4 outColor;

void main() {
  float wrap = dot(normalize(vN), uKey) * 0.5 + 0.5;
  vec3 col = uFloor * 0.6 * mix(0.55, 1.0, wrap) * 1.3;
  col = col / (1.0 + col * 0.3);
  outColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;
