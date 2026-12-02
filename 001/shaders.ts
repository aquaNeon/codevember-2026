import { DYN_W, FIX_W } from "./fold";

export const PREC = `precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

export const PITCH = 0.0058; // change yarn size here
const PUFF = 0.03; // change how far panels puff here
const THICK = 0.016; // change cloth thickness here
const PAD = 0.6;
const CORD_R = 0.0062;
const THREAD = 0.0062;

// GRID
// columns run along a panel edge, rows from panel centre down into the tuck
export const U_AT = [
  -1, -0.75, -0.5, -0.25, 0, 0.04, 0.1, 0.18, 0.27, 0.36, 0.45, 0.55, 0.64, 0.73, 0.82, 0.9, 0.96,
  1, 1.25, 1.5, 1.75, 2,
];
export const V_AT = [
  0, 0.3, 0.55, 0.72, 0.84, 0.92, 0.97, 1, 1.04, 1.1, 1.2, 1.33, 1.48, 1.62, 1.75, 1.86, 1.94, 2,
];
export const COLS = U_AT.length;
const FAN = 4;
const EDGE = COLS - 1 - 2 * FAN;
export const ROWS = V_AT.length;
export const TILES = 20;

export const QUAD_VS = `
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const arr = (a: number[]) => `float[${a.length}](${a.map((v) => v.toFixed(4)).join(", ")})`;

// SURFACE
// puffed panel, rolled over its edge and down into the shared tuck
export const BAKE_FS = `
uniform sampler2D uDyn;
uniform sampler2D uFix;
uniform float uCount;
uniform float uBowl;
uniform float uHemR;
uniform int uStep;
layout(location = 0) out vec4 oPos;
layout(location = 1) out vec4 oMat;
layout(location = 2) out vec4 oAo;
const float UA[${COLS}] = ${arr(U_AT)};
const float VA[${ROWS}] = ${arr(V_AT)};
vec4 D[${DYN_W}];
vec4 F[${FIX_W}];
vec3 panelAt(vec2 l) {
  float r2 = dot(l, l);
  float k = D[0].w;
  float h = sqrt(r2) * k;
  float s = h < 1e-3 ? 1.0 - h * h / 6.0 : sin(h) / h;
  float g = h * 0.5;
  float q = g < 1e-3 ? 1.0 - g * g / 6.0 : sin(g) / g;
  return D[0].xyz + (D[1].xyz * l.x + D[2].xyz * l.y) * s - D[3].xyz * (k * r2 * 0.5 * q * q);
}
float puffAt(vec2 l, float u, float v) {
  float kind = F[1].z;
  float b = v * (2.0 * u - 1.0);
  float f = (1.0 - v * v) * (1.0 - b * b);
  if (kind < 0.5) f = 1.0 - dot(l, l) / dot(F[0].xy, F[0].xy) * 1.06;
  if (kind > 1.5) {
    float k = 1.0 - v;
    f = k * (k + 3.0 * v * (1.0 - u)) * (k + 3.0 * v * u);
  }
  f = max(f, 0.0);
  return pow(f + 0.004, 0.62) - pow(0.004, 0.62);
}
float cord(float d) {
  float x = d / ${CORD_R.toFixed(5)};
  return exp(-x * x) * ${CORD_R.toFixed(5)} * 1.15;
}
// UNROLL
// lays a corner fan flat against its strip so the weave keeps its scale
vec2 unroll(vec2 bq, vec2 mq, vec3 P, vec3 m, vec3 M, float way) {
  vec2 e = mq - bq;
  e /= length(e) + 1e-6;
  vec3 a = m - P;
  vec3 b = M - P;
  float la = length(a) + 1e-6;
  float lb = length(b) + 1e-6;
  float th = acos(clamp(dot(a, b) / (la * lb), -1.0, 1.0)) * way;
  float c = cos(th);
  float s = sin(th);
  return bq + vec2(e.x * c - e.y * s, e.x * s + e.y * c) * lb;
}
// ROLL
// the cloth beside every edge bends over an arc, so ridges have a radius
vec3 gUp;
vec3 rolled(vec2 l) {
  gUp = vec3(0.0, 0.0, 1.0);
  float B = F[6].y;
  vec3 m = vec3(0.0);
  if (F[1].z < 0.5) {
    float r = length(l);
    float d = length(F[0].xy) - r;
    float t = D[9].x;
    float run = clamp(B - d, 0.0, B);
    if (run > 0.0 && t > 1e-3) {
      float sh = run - B / t * sin(t * run / B);
      gUp = vec3(l / max(r, 1e-5) * sin(t * run / B), cos(t * run / B));
      m = vec3(-l / max(r, 1e-5) * sh, -B / t * (1.0 - cos(t * run / B)));
    }
    return m;
  }
  vec2 c[4] = vec2[4](F[7].xy, F[7].zw, F[8].xy, F[8].zw);
  int n = F[1].z > 1.5 ? 3 : 4;
  for (int e = 0; e < n; e++) {
    vec2 a = c[e];
    vec2 b = e == n - 1 ? c[0] : c[e + 1];
    vec2 u = normalize(b - a);
    vec2 nn = vec2(u.y, -u.x);
    float t = D[9][e];
    float run = clamp(B - dot(a - l, nn), 0.0, B);
    if (run <= 0.0 || t < 1e-3) continue;
    m.xy -= nn * (run - B / t * sin(t * run / B));
    m.z -= B / t * (1.0 - cos(t * run / B));
    gUp.xy += nn * sin(t * run / B);
    gUp.z *= cos(t * run / B);
  }
  return m;
}
vec3 upOf() {
  return normalize(D[1].xyz * gUp.x + D[2].xyz * gUp.y + D[3].xyz * max(gUp.z, 0.05));
}
vec3 radial(vec3 p) {
  return normalize(p - D[0].xyz + D[3].xyz * D[8].w);
}
vec3 panelRolled(vec2 l) {
  vec3 m = rolled(l);
  vec3 p = panelAt(l);
  return p + D[1].xyz * m.x + D[2].xyz * m.y + radial(p) * m.z;
}
// HALF STRIP
// from a rolled edge, down the wall, into a round valley
vec3 halfStrip(vec3 P, vec3 M, vec3 e3, float beta, float w) {
  vec3 n = radial(P);
  vec3 ch = M - P;
  float L = length(ch) + 1e-6;
  vec3 hd = ch - n * dot(ch, n);
  float G = length(hd);
  hd = G > 1e-5 ? hd / G : e3;
  vec3 T0 = hd * cos(beta) - n * sin(beta);
  float k0 = min(0.42 * L, 0.75 * G / max(cos(beta), 0.02));
  float k1 = min(0.42 * L, 0.85 * G);
  vec3 c1 = P + T0 * k0;
  vec3 c2 = M - hd * k1;
  float o = 1.0 - w;
  return P * o * o * o + c1 * 3.0 * o * o * w + c2 * 3.0 * o * w * w + M * w * w * w;
}
// WRINKLE
// seam tension lifts small folds that run into the panel
float wrinkle(float s, float u) {
  float k = F[1].w * 61.0 + F[0].x * 93.0 + F[0].y * 41.0;
  float a = sin(s * 88.0 + k) + 0.8 * sin(s * 141.0 + k * 2.3) + 0.4 * sin(s * 37.0 + k * 0.7);
  float w = clamp(u, 0.0, 1.0);
  return a * smoothstep(0.0, 0.16, w) * smoothstep(1.0, 0.84, w) * min(1.0, F[6].x / 0.13) * min(1.0, F[6].x / 0.13) * 0.0034;
}
vec3 panel(float u, float v, out vec2 q, out vec2 sd) {
  vec2 p0 = F[0].xy;
  vec2 p1 = F[0].zw;
  vec2 o = F[1].xy;
  float len = F[5].z;
    vec2 l = mix(o, mix(p0, p1, u), v);
    float dm = F[5].w;
    float f = puffAt(l, u, v);
    float d = (1.0 - v) * dm;
    q = F[2].xy + vec2(l.x * F[2].z - l.y * F[2].w, l.x * F[2].w + l.y * F[2].z);
    sd = vec2(-d, u * len);
    float sd0 = F[1].w * 43.0;
    float lump = sin(l.x * 17.0 + sd0) * sin(l.y * 15.0 + sd0 * 1.7) + 0.5 * sin((l.x + l.y) * 31.0 + sd0 * 2.3) * sin((l.x - l.y) * 27.0 + sd0 * 0.6);
    f *= 0.88 + 0.24 * fract(F[1].w * 7.0) + 0.09 * lump;
    float rise = ${PUFF.toFixed(4)} * min(1.0, F[6].x / 0.17) * (0.5 + 0.5 * smoothstep(0.0, 0.5, D[1].w));
    vec3 base = panelRolled(l);
    return base + D[3].xyz * (f * rise) + upOf() * (cord(d) + wrinkle(u * len, u) * exp(-d / min(0.042, F[6].x * 0.3)) * smoothstep(-0.01, 0.02, d + 0.012));
}
vec3 valley(vec3 m, vec3 c, vec3 n, float y) {
  vec3 d = c - m;
  float h = dot(d, n);
  float k = y * y * (3.0 - 2.0 * y);
  return m + d * y + n * h * (k - y);
}
// HEM
// round outline, with soft crests where the border gathers
vec3 hemAt(vec3 P, vec3 a, vec3 b, vec2 qa, vec2 qb, vec3 n, float t, float soft) {
  vec2 qm = mix(qa, qb, t);
  vec3 m = mix(a, b, t);
  vec3 o = normalize(m - P);
  return m + o * max(0.0, uHemR - length(qm)) + n * dot(b - a, n) * (soft - t);
}
vec3 tuck(float u, float v, out vec2 q, out vec2 sd) {
  vec2 p0 = F[0].xy;
  vec2 p1 = F[0].zw;
  float len = F[5].z;
  float w = v - 1.0;
  float uc = clamp(u, 0.0, 1.0);
  vec2 b = mix(p0, p1, uc);
  vec3 P = panelRolled(b);
  vec3 up = upOf();
  vec2 ed = normalize(p1 - p0);
  vec2 e2 = vec2(ed.y, -ed.x);
  vec2 bq = F[2].xy + vec2(b.x * F[2].z - b.y * F[2].w, b.x * F[2].w + b.y * F[2].z);
  vec3 e3 = normalize(D[1].xyz * e2.x + D[2].xyz * e2.y);
  int id = int(F[6].z + 0.5);
  float beta = F[1].z < 0.5 ? D[9].x : D[9][id & 3];
  int hem = int(F[6].w + 0.5);
  vec3 pos;
  float W;
  if (u >= 0.0 && u <= 1.0) {
    vec3 M = mix(D[4].xyz, D[5].xyz, u);
    vec2 mq = mix(F[3].xy, F[3].zw, u);
    if ((hem & 1) != 0) {
      bool up = id >= 3;
      float t = up ? 1.0 - u : u;
      M = up ? hemAt(P, D[5].xyz, D[4].xyz, F[3].zw, F[3].xy, D[3].xyz, t, t * (2.0 - t)) : hemAt(P, D[4].xyz, D[5].xyz, F[3].xy, F[3].zw, D[3].xyz, t, t * (2.0 - t));
      mq *= uHemR / length(mq);
    }
    pos = halfStrip(P, M, e3, beta, w);
    q = mix(bq, mq, w);
    W = length(mq - bq);
  } else {
    bool lo = u < 0.0;
    float k = lo ? -u : u - 1.0;
    float x = w;
    float y = w * k;
    vec3 m1 = lo ? D[4].xyz : D[5].xyz;
    vec3 m2 = lo ? D[10].xyz : D[11].xyz;
    vec3 c = lo ? D[6].xyz : D[7].xyz;
    vec3 nj = lo ? D[12].xyz : D[13].xyz;
    float b2 = lo ? D[12].w : D[13].w;
    vec2 q1 = lo ? F[3].xy : F[3].zw;
    vec2 q2 = lo ? F[9].xy : F[9].zw;
    vec2 qc = lo ? F[4].xy : F[4].zw;
    vec3 A = halfStrip(P, m1, e3, beta, x);
    vec3 Bc = halfStrip(P, m2, e3, b2, y);
    bool point = length(m1 - m2) + length(m1 - c) < 1e-4;
    bool h1 = (hem & 1) != 0;
    bool h2 = (hem & (lo ? 2 : 4)) != 0;
    vec3 V1 = h1 ? hemAt(P, m1, c, q1, qc, nj, y, y * (2.0 - y)) : valley(m1, c, nj, y);
    vec3 V2 = h2 ? hemAt(P, m2, c, q2, qc, nj, x, x * (2.0 - x)) : valley(m2, c, nj, x);
    pos = mix(Bc, V1, x) + mix(A, V2, y) - mix(mix(P, m1, x), mix(m2, c, x), y);
    if (point) pos = A;
    q = mix(mix(bq, q1, x), mix(q2, qc, x), y);
    W = length(q1 - bq);
  }
  float d = w * W;
  sd = vec2(d, uc * len);
  return pos + up * (cord(d) + wrinkle(uc * len, uc) * 0.65 * exp(-d / 0.016));
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  ivec2 tile = px / ivec2(${COLS}, ${ROWS});
  ivec2 g = px - tile * ivec2(${COLS}, ${ROWS});
  int id = tile.y * ${TILES} + tile.x;
  if (float(id) >= uCount) discard;
  for (int i = 0; i < ${DYN_W}; i++) D[i] = texelFetch(uDyn, ivec2(i, id), 0);
  for (int i = 0; i < ${FIX_W}; i++) F[i] = texelFetch(uFix, ivec2(i, id), 0);
  float u = UA[g.x];
  float v = VA[g.y];
  // PROBES
  // 0 the vertex, 1 a safe point beside it, 2 and 3 small steps from that point
  bool inner = v <= 1.0;
  float uu = inner ? clamp(u, 0.0, 1.0) : u;
  float vv = v;
  if (uStep > 0) {
    if (!inner) uu = clamp(u, -0.995, 1.995);
    vv = clamp(v, 0.03, 1.995);
    if (v > 1.0 && (u < 0.0 || u > 1.0)) vv = max(vv, 1.03);
    float su = u > 0.9995 && !inner ? -1.0 : 1.0;
    float sv = v > 1.9 || inner ? -1.0 : 1.0;
    if (uStep == 2) uu += 0.002 * su;
    if (uStep == 3) vv += 0.004 * sv;
  }
  vec2 q;
  vec2 sd;
  vec3 p;
  if (vv <= 1.0) p = panel(uu, vv, q, sd);
  else p = tuck(uu, vv, q, sd);
  oPos = vec4(p, sd.x);
  oMat = vec4(q, sd.y, 0.0);
  if (uStep != 0) return;

  // OCCLUSION
  // groove depth against its mouth, from each side
  float m0 = mix(D[4].w, D[5].w, clamp(u, 0.0, 1.0));
  float gap = u < 0.0 ? mix(D[2].w, D[6].w, -u) : u > 1.0 ? mix(D[3].w, D[7].w, u - 1.0) : mix(D[2].w, D[3].w, u);
  float w = max(v - 1.0, 0.0);
  vec2 edge = mix(F[0].xy, F[0].zw, clamp(u, 0.0, 1.0));
  vec3 rimP = panelRolled(edge);
  float y = max(0.0, dot(rimP - p, D[8].xyz));
  float mouthW = gap + 0.012;
  float aoF = mouthW / sqrt(mouthW * mouthW + y * y * 1.6);
  if (v <= 1.0) aoF = 1.0;
  float wall = max(0.0, m0 - y);
  float dist = (1.0 - min(v, 1.0)) * F[5].w + 0.02 + w * gap;
  float aoB = 0.5 + 0.5 * dist / sqrt(dist * dist + wall * wall * 1.5);
  float far = max(2.0 * F[5].w - dist, 0.0) + 0.06;
  aoB *= 0.6 + 0.4 * far / sqrt(far * far + wall * wall);
  float W = mix(F[5].x, F[5].y, clamp(u, 0.0, 1.0));
  oMat.w = F[5].x + F[5].y > 0.0 ? (2.0 - v) * max(W, 0.02) : 1.0;
  if (u < 0.0 || u > 1.0) oMat.w = max(oMat.w, 0.5);
  float pad = smoothstep(0.1, 1.0, length(q)) * ${THICK.toFixed(4)};
  if (v <= 1.0) {
    vec2 l = mix(F[1].xy, edge, v);
    float rise = ${PUFF.toFixed(4)} * min(1.0, F[6].x / 0.17) * (0.5 + 0.5 * smoothstep(0.0, 0.5, D[1].w));
    pad += ${PAD.toFixed(3)} * puffAt(l, clamp(u, 0.0, 1.0), v) * rise;
  } else pad += smoothstep(0.1, 1.0, length(q)) * 0.35 * ${THICK.toFixed(4)} * sin(3.14159 * w);
  float bmax = max(max(D[9].x, D[9].y), max(D[9].z, D[9].w));
  pad = min(pad, 0.8 * F[6].y / max(bmax, 0.05));
  float tip = 1.0 - smoothstep(0.0, 0.3, min(u, 1.0 - u));
  pad *= mix(1.0, 0.5, tip * (v > 1.0 ? smoothstep(0.0, 0.3, w) : smoothstep(0.6, 1.0, v)));
  if (v > 1.0) pad = min(pad * mix(1.0, 0.6, smoothstep(0.0, 1.0, max(-u, u - 1.0))), 0.8 * gap + 0.002);
  oAo = vec4(aoF, aoB, pad, 0.0);
}
`;

export const NORMAL_FS = `
uniform sampler2D uP1;
uniform sampler2D uP2;
uniform sampler2D uP3;
uniform sampler2D uQ1;
uniform sampler2D uQ2;
uniform sampler2D uQ3;
uniform sampler2D uAoT;
layout(location = 0) out vec4 oNrm;
layout(location = 1) out vec4 oTan;
const float UA[${COLS}] = ${arr(U_AT)};
const float VA[${ROWS}] = ${arr(V_AT)};
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 g = c % ivec2(${COLS}, ${ROWS});
  float su = UA[g.x] > 0.9995 && VA[g.y] > 1.0 ? -1.0 : 1.0;
  float sv = VA[g.y] > 1.9 || VA[g.y] <= 1.0 ? -1.0 : 1.0;
  vec3 p = texelFetch(uP1, c, 0).xyz;
  vec3 du = (texelFetch(uP2, c, 0).xyz - p) * su;
  vec3 dv = (texelFetch(uP3, c, 0).xyz - p) * sv;
  vec2 q = texelFetch(uQ1, c, 0).xy;
  vec2 ku = (texelFetch(uQ2, c, 0).xy - q) * su;
  vec2 kv = (texelFetch(uQ3, c, 0).xy - q) * sv;
  vec3 n = cross(dv, du);
  float ln = length(n);
  n = ln > 1e-12 ? n / ln : vec3(0.0, 0.0, 1.0);
  float det = ku.x * kv.y - kv.x * ku.y;
  vec3 t = (du * kv.y - dv * ku.y) * sign(det);
  t -= n * dot(n, t);
  float lt = length(t);
  t = lt > 1e-12 ? t / lt : vec3(1.0, 0.0, 0.0);
  vec4 ao = texelFetch(uAoT, c, 0);
  oNrm = vec4(n, ao.x);
  oTan = vec4(t, ao.y);
}
`;

const FETCH = `
in vec2 aGrid;
uniform sampler2D uPosT;
uniform sampler2D uNrmT;
uniform sampler2D uTanT;
uniform sampler2D uMatT;
uniform sampler2D uAoT;
uniform float uSide;
uniform mat3 uBody;
uniform vec3 uShift;
ivec2 texel() {
  return ivec2(gl_InstanceID % ${TILES}, gl_InstanceID / ${TILES}) * ivec2(${COLS}, ${ROWS}) + ivec2(aGrid);
}
`;

export const CLOTH_VS = `${FETCH}
uniform mat4 uViewProj;
out vec3 vP;
out vec3 vN;
out vec3 vT;
out vec4 vMat;
out vec3 vAo;
flat out float vSeed;
void main() {
  ivec2 t = texel();
  vec4 p = texelFetch(uPosT, t, 0);
  vec4 n = texelFetch(uNrmT, t, 0);
  vec4 k = texelFetch(uTanT, t, 0);
  vec4 m = texelFetch(uMatT, t, 0);
  if (uSide < 0.0) p.xyz -= n.xyz * texelFetch(uAoT, t, 0).z;
  vP = uBody * (p.xyz + uShift);
  vN = uBody * n.xyz;
  vT = uBody * k.xyz;
  vMat = vec4(m.xyz, p.w);
  vAo = vec3(n.w, k.w, m.w);
  vSeed = fract(float(gl_InstanceID) * 0.618034);
  gl_Position = uViewProj * vec4(vP, 1.0);
}
`;

export const CAST_VS = `${FETCH}
uniform mat4 uLightProj;
void main() {
  ivec2 t = texel();
  vec4 p = texelFetch(uPosT, t, 0);
  vec4 n = texelFetch(uNrmT, t, 0);
  gl_Position = uLightProj * vec4(uBody * (p.xyz + uShift - n.xyz * 0.004), 1.0);
}
`;

export const CAST_FS = `
void main() {}
`;

export const CLOTH_FS = `
uniform sampler2D uWeave0;
uniform sampler2D uWeave1;
uniform sampler2D uRand;
uniform sampler2DShadow uShadow;
uniform mat4 uLightProj;
uniform vec3 uEye;
uniform vec3 uKey;
uniform float uSide;
uniform float uTexel;
uniform float uBowl;
uniform int uMode;
in vec3 vP;
in vec3 vN;
in vec3 vT;
in vec4 vMat;
in vec3 vAo;
flat in float vSeed;
out vec4 oCol;
const float PITCH = ${PITCH.toFixed(5)};
const float CORD = ${CORD_R.toFixed(5)};
const float PI = 3.14159265;
const float THREAD = ${THREAD.toFixed(5)};
const float KEY_POWER = 7.6; // change key strength here
float h11(float x) {
  return fract(sin(x * 91.3458) * 47453.5453);
}
// SHADOW
// fixed vogel disk, hardware compare smooths between taps
float shade(vec3 p, vec3 n, float nl) {
  vec4 s = uLightProj * vec4(p + n * 0.016, 1.0);
  vec3 c = s.xyz * 0.5 + 0.5;
  c.z -= 0.0012 + 0.0028 * (1.0 - nl);
  float sum = 0.0;
  for (int i = 0; i < 36; i++) {
    float a = float(i) * 2.399963;
    float r = sqrt((float(i) + 0.5) / 36.0) * 8.0 * uTexel;
    sum += texture(uShadow, vec3(c.xy + vec2(cos(a), sin(a)) * r, c.z));
  }
  return sum / 36.0;
}
vec3 tone(vec3 c) {
  vec3 x = max(vec3(0.0), c);
  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return pow(clamp(x, 0.0, 1.0), vec3(1.0 / 2.2));
}
// LOBE
// beckmann over the filtered slope covariance, so distance widens instead of shimmering
float lobe(vec3 h, vec2 mean, vec3 cov) {
  if (h.z <= 0.02) return 0.0;
  vec2 d = h.xy / h.z - mean;
  float det = max(cov.x * cov.y - cov.z * cov.z, 1e-6);
  float e = (d.x * d.x * cov.y + d.y * d.y * cov.x - 2.0 * d.x * d.y * cov.z) / det;
  return exp(-0.5 * e) / (2.0 * PI * sqrt(det) * h.z * h.z * h.z * h.z);
}
// THREAD
// x slope along the seam, y cavity, z ply tint
vec3 thread(float s, float a, float fw) {
  float ph = s / THREAD + 0.62 * a;
  float k = floor(ph);
  float t = (fract(ph) - 0.5) * 2.0;
  float keep = smoothstep(0.75, 0.25, fw / THREAD);
  float prof = sqrt(max(0.0, 1.0 - t * t * 0.96));
  float ply = abs(fract(a * 1.7 - t * 0.55 + h11(k) * 3.0) - 0.5) * 2.0;
  float slope = clamp(-t * 0.9 / max(prof, 0.3), -1.6, 1.6) * keep;
  float cav = mix(0.82, mix(0.3, 1.0, prof) * (0.86 + 0.14 * ply), keep);
  return vec3(slope, cav, mix(0.0, (h11(k + 17.0) - 0.5) * 0.35 + (ply - 0.5) * 0.12, keep));
}
void main() {
  vec3 Ng = normalize(vN);
  vec3 T = normalize(vT - Ng * dot(Ng, vT));
  vec3 B = cross(Ng, T);
  vec3 N = Ng * uSide;
  vec3 V = normalize(uEye - vP);

  vec2 q = vMat.xy / PITCH;
  vec2 uv = q / 32.0;
  vec4 w0 = texture(uWeave0, uv);
  vec4 w1 = texture(uWeave1, uv);
  vec2 slope = w0.xy;
  vec3 cov = vec3(w1.xy - w0.xy * w0.xy, w1.z - w0.x * w0.y);
  float warp = w0.w;
  float occ = w0.z;

  // STREAKS
  // slow yarn to yarn drift, longer than the tile
  float st = mix(texture(uRand, vec2(q.y / 256.0, q.x / 2300.0)).r, texture(uRand, vec2(q.x / 256.0, q.y / 2300.0)).r, warp);

  // SEAM
  // cord whipped with thread on the panel edge
  float d = vMat.w;
  float s = vMat.z;
  float fd = fwidth(d);
  float fs = fwidth(s);
#ifdef RIM
  float cordM = 1.0;
  vec3 th = thread(s * 1.0, d, fs);
#else
  float cordM = 1.0 - smoothstep(CORD * 1.2 - fd * 0.5, CORD * 1.35 + fd, abs(d));
  if (uSide < 0.0) cordM = 0.0;
  vec3 th = thread(s, d / CORD, fs);
#endif

  vec3 cBase = mix(vec3(0.008, 0.105, 0.320), vec3(0.020, 0.180, 0.440), warp);
  float tint = w1.w + (st - 0.5) * 0.5;
  vec3 alb = cBase * exp(tint * 0.6);
  alb = mix(alb, vec3(0.22, 0.44, 0.64), clamp(tint * 0.42 - 0.04, 0.0, 0.35));
#ifdef RIM
  alb = vec3(0.030, 0.185, 0.420) * exp(th.z);
#else
  alb = mix(alb, vec3(0.085, 0.300, 0.540) * exp(th.z), cordM);
#endif
  occ = mix(occ, th.y, cordM);


  // PUCKER
  // seam tension wrinkles the cloth beside it
  float off = max(0.0, abs(d) - CORD * 1.3);
  float ph = s / 0.030 + vSeed * 171.0;
  float row = (floor(vSeed * 256.0) + 0.5) / 256.0;
  float e1 = texture(uRand, vec2((ph + 0.3) / 256.0, row)).g - texture(uRand, vec2((ph - 0.3) / 256.0, row)).g;
  float e2 = texture(uRand, vec2((ph * 2.3 + 0.3) / 256.0, row)).b - texture(uRand, vec2((ph * 2.3 - 0.3) / 256.0, row)).b;
  float puck = (e1 * exp(-off / 0.060) * 0.3 + e2 * exp(-off / 0.022) * 0.7) * (1.0 - cordM);
  puck *= smoothstep(1.2, 0.4, fwidth(ph) * 2.3) * step(0.0, uSide);

  // SEAM FRAME
  vec2 ds = vec2(dFdx(s), dFdy(s));
  vec3 px = dFdx(vP);
  vec3 py = dFdy(vP);
  vec3 r1 = cross(py, Ng);
  vec3 r2 = cross(Ng, px);
  float jd = dot(px, r1);
  vec3 gs = (r1 * ds.x + r2 * ds.y) / (abs(jd) > 1e-14 ? jd : 1e-14);
  float lg = length(gs);
  gs = lg > 1e-3 ? gs / lg : T;
  vec3 Nm = normalize(N - gs * puck);

  // FRAME
  vec3 Tm = normalize(T - Nm * dot(Nm, T));
  vec3 Bm = normalize(B - Nm * dot(Nm, B) - Tm * dot(Tm, B));
  vec2 gq = vec2(dot(gs, Tm), dot(gs, Bm));
  vec2 sl = mix(slope * 0.9, gq * -th.x, cordM);
  cov = mix(cov, vec3(0.2, 0.2, 0.0), cordM);
  vec3 n = normalize(Nm - Tm * sl.x - Bm * sl.y);

  // LIGHT
  float ao = uSide > 0.0 ? vAo.x : vAo.y;
#ifndef RIM
  ao *= 1.0 - 0.35 * exp(-max(0.0, abs(d) - CORD * 1.5) / 0.012) * (1.0 - cordM) * step(0.0, uSide);
#endif
  vec3 L = uKey;
  float nl = dot(n, L);
  float gl = dot(normalize(N + Nm), L);
  float sh = shade(vP, N, clamp(dot(N, L), 0.0, 1.0));
  sh *= smoothstep(-0.1, 0.15, gl);
  sh *= smoothstep(0.0, 0.42, ao);
  float wrap = max(0.0, (nl + 0.18) / 1.18);
  float yarnSh = mix(1.0, occ, 0.9);
  vec3 H = normalize(L + V);
  vec3 ht = vec3(dot(H, Tm), dot(H, Bm), dot(H, Nm));
  vec3 cw = cov * 0.8 + vec3(0.07 + 0.11 * warp, 0.18 - 0.11 * warp, 0.0);
  float nv = max(dot(n, V), 0.1);
  float spec = lobe(ht, -sl, cw) / (4.0 * nv);
  float fres = 0.045 + 0.955 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  vec3 keyC = vec3(1.0, 0.955, 0.89) * KEY_POWER;
  vec3 col = alb / PI * keyC * wrap * sh * yarnSh;
  col += keyC * vec3(0.8, 0.92, 1.0) * min(spec * fres, 0.25) * 0.7 * sh * max(nl, 0.0) * yarnSh;

  // SHEEN
  // loose fibres catch grazing light
  float gv = clamp(dot(Nm, V), 0.0, 1.0);
  float fuzz = pow(1.0 - gv, 3.0) * (1.0 - 0.75 * cordM);
  vec3 fz = mix(alb, vec3(0.30, 0.52, 0.74), 0.5);

  // AMBIENT
  vec3 rimL = normalize(vec3(0.86, 0.1, -0.50));
  vec3 fillL = normalize(vec3(0.7, -0.35, 0.6));
  vec3 bounce = vec3(1.0) / (1.0 - alb * (1.0 - ao));
  float up = n.y * 0.5 + 0.5;
  float out1 = uSide > 0.0 ? 1.0 : uBowl;
  vec3 amb = mix(vec3(0.016, 0.019, 0.026), vec3(0.085, 0.098, 0.125), up);
  amb *= mix(uBowl, 1.0, step(0.0, uSide));
  col += alb * amb * bounce * ao * mix(1.0, occ, 0.9) * 1.1;
  col += alb * vec3(0.26, 0.34, 0.46) * max(0.0, dot(n, fillL) * 0.8 + 0.2) * ao * ao * out1 * occ * 0.5;
  float rim = max(0.0, dot(n, rimL)) * ao * ao * out1;
  col += alb * vec3(0.95, 1.0, 1.06) * rim * 2.4 * occ;
  col += fz * fuzz * (sh * max(gl + 0.3, 0.0) * 0.55 + rim * 1.3 + 0.03 * ao) * occ;
  if (uMode == 1) col = vec3(ao * ao);
  if (uMode == 2) col = Nm * 0.5 + 0.5;
  oCol = vec4(tone(col), 1.0);
}
`;

// FUZZ
// stray fibres rooted on the baked surface, widened to a pixel and faded instead
export const FUZZ_VS = `
in vec2 aGrid;
uniform sampler2D uPosT;
uniform sampler2D uNrmT;
uniform sampler2D uTanT;
uniform mat4 uLightProj;
uniform mat3 uBody;
uniform vec3 uShift;
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform vec3 uKey;
uniform float uPxUnit;
uniform float uCount;
out vec4 vCol;
out vec4 vKeyed;
out vec3 vShade;
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float rnd(inout uint s) {
  s = pcg(s);
  return float(s) / 4294967295.0;
}
void main() {
  uint s = uint(gl_InstanceID) * 2654435769u + 7u;
  int id = int(rnd(s) * uCount);
  ivec2 base = ivec2(id % ${TILES}, id / ${TILES}) * ivec2(${COLS}, ${ROWS});
  float row = sqrt(rnd(s)) * 17.0;
  float col = ${FAN}.0 + rnd(s) * ${EDGE - 1}.5;
  ivec2 c = base + ivec2(int(col), int(row));
  vec2 f = fract(vec2(col, row));
  vec4 p00 = texelFetch(uPosT, c, 0);
  vec4 p10 = texelFetch(uPosT, c + ivec2(1, 0), 0);
  vec4 p01 = texelFetch(uPosT, c + ivec2(0, 1), 0);
  vec4 n0 = texelFetch(uNrmT, c, 0);
  vec3 tg = texelFetch(uTanT, c, 0).xyz;
  vec3 root = p00.xyz + (p10.xyz - p00.xyz) * f.x + (p01.xyz - p00.xyz) * f.y;
  vec3 n = n0.xyz;
  vec3 bt = cross(n, tg);
  float a = rnd(s) * 6.2831853;
  vec3 lean = tg * cos(a) + bt * sin(a);
  float len = mix(0.012, 0.045, pow(rnd(s), 3.0));
  float lift = mix(0.25, 1.0, rnd(s));
  float curl = (rnd(s) - 0.5) * 2.4;
  vec3 sway = cross(n, lean);
  float t = aGrid.x;
  vec3 at = root + n * 0.004 + (n * lift * t * (1.0 - 0.35 * t) + lean * (1.2 - lift) * t + sway * curl * t * t) * len;
  vec3 dir = n * lift * (1.0 - 0.7 * t) + lean * (1.2 - lift) + sway * curl * 2.0 * t;
  vec3 P = uBody * (at + uShift);
  vec3 D = normalize(uBody * dir);
  vec3 N = uBody * n;
  vec3 V = normalize(uEye - P);
  float px = 1.0 / uPxUnit;
  float wide = 0.0011 * (1.0 - 0.6 * t);
  float draw = max(wide, 1.1 * px);
  vec3 sideV = normalize(cross(D, V) + 1e-5);
  P += sideV * aGrid.y * draw * 0.5;
  vec4 sc = uLightProj * vec4(uBody * (root + uShift) + N * 0.02, 1.0);
  vec3 sp = sc.xyz * 0.5 + 0.5;
  float sh = smoothstep(-0.25, 0.3, dot(N, uKey));
  vShade = vec3(sp.xy, sp.z - 0.004);
  float dl = dot(D, uKey);
  float kajiya = sqrt(max(0.0, 1.0 - dl * dl));
  vec3 rimL = normalize(vec3(0.86, 0.1, -0.50));
  float rim = max(0.0, dot(N, rimL) + 0.35) * pow(1.0 - abs(dot(V, N)), 2.0);
  vec3 alb = vec3(0.10, 0.34, 0.62);
  vCol.rgb = alb * (0.05 + rim * 1.5) * n0.w;
  vKeyed = vec4(alb * sh * kajiya * 1.15 * n0.w, 1.0);
  float alpha = min(1.0, wide / draw) * (1.0 - t * 0.6) * 0.8;
  vCol.a = alpha;
  gl_Position = uViewProj * vec4(P, 1.0);
}
`;

export const FUZZ_FS = `
uniform sampler2DShadow uShadow;
in vec4 vCol;
in vec4 vKeyed;
in vec3 vShade;
out vec4 oCol;
void main() {
  vec3 x = vCol.rgb + vKeyed.rgb * texture(uShadow, vShade);
  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  oCol = vec4(pow(x, vec3(1.0 / 2.2)), vCol.a);
}
`;
