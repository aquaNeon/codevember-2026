import { BOLT_AT, BORE_R, FACE, NOISE, TIMELINE } from "./glsl";
import { COARSE_N, FINE_N } from "./plates";

export const QUAD_VS = `
in vec3 position;
out vec2 vQ;
void main() {
  vQ = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const HEAD = `
in vec2 vQ;
uniform int uFace;
${NOISE}
${FACE}
const float BOLT_AT = ${BOLT_AT.toFixed(3)};
const float BORE_R = ${BORE_R.toFixed(3)};
`;

// FEATURES
// weld ring, seams, number plate, scratches: shared by relief and rust sources
const FEATURES = `
uniform int uReach;
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 k = b - a;
  vec2 d = p - a;
  return length(d - k * clamp(dot(d, k) / dot(k, k), 0.0, 1.0));
}
float boltDist(vec2 q) {
  return length(abs(q) - BOLT_AT);
}
const float WELD_W = 0.062;
float weldDist(int f, vec2 q, vec3 c) {
  if (f == 2 || f == 3) return 9.0;
  return abs(q.y - 0.3 + 0.006 * (vnoise(c * 7.0) - 0.5));
}
float around(int f, float x) {
  return x + (f == 4 ? 0.0 : f == 0 ? 2.0 : f == 5 ? 4.0 : 6.0);
}
float flushed(int f, float x) {
  float p = around(f, x);
  return smoothstep(0.0, 0.17, p - 1.85) * smoothstep(0.0, 0.14, 2.45 - p);
}
float seamDist(int f, vec2 q) {
  if (f != 2 && f != 3) return 9.0;
  vec2 k = abs(q) - 0.42;
  float d = length(max(k, 0.0)) + min(max(k.x, k.y), 0.0);
  return abs(d - 0.03);
}
vec3 scratch(int f, vec2 q, int i) {
  vec4 h = h34(ivec3(i, f, 77));
  vec4 k = h34(ivec3(i, f, 78));
  float ang = h.z * 6.283;
  vec2 dir = vec2(cos(ang), sin(ang));
  vec2 a = k.x < 0.5
    ? vec2(h.x * 1.8 - 0.9, (h.y < 0.5 ? -1.0 : 1.0) * (0.78 + 0.16 * k.y))
    : sign(h.xy - 0.5) * BOLT_AT + dir * (0.24 + 0.15 * k.y);
  if (k.z < 0.4) a = a.yx;
  float len = 0.05 + 0.34 * h.w * h.w;
  vec2 p = q - a;
  float x = clamp(dot(p, dir), 0.0, len);
  vec2 off = p - dir * x;
  float bow = 0.0025 * sin(x * 30.0 + h.x * 6.0);
  float sgn = dot(p, vec2(-dir.y, dir.x)) - bow;
  return vec3(length(off), sgn, sin(3.1416 * x / len) * (0.4 + 0.6 * k.w));
}
float scratchDist(int f, vec2 q) {
  float d = 9.0;
  for (int i = 0; i < uReach * 8; i++) d = min(d, scratch(f, q, i).x);
  return d;
}
float tag(vec2 q) {
  vec2 k = abs(q - vec2(0.0, -0.24)) - vec2(0.23, 0.14);
  return length(max(k, 0.0)) + min(max(k.x, k.y), 0.0) - 0.02;
}
float digits(vec2 p) {
  float d = 9.0;
  for (int i = 0; i < 2; i++) {
    float x = i == 0 ? -0.06 : 0.06;
    d = min(d, segment(p, vec2(x, -0.085), vec2(x, 0.085)));
    d = min(d, segment(p, vec2(x, -0.085), vec2(x - 0.035, -0.05)));
    d = min(d, segment(p, vec2(x - 0.032, 0.085), vec2(x + 0.032, 0.085)));
  }
  return d;
}
`;

// RELIEF
// new steel in x, edge loss in y, perforation onset in z, weld heat in w
export const BASE_FS = `
${HEAD}
${FEATURES}
out vec4 outColor;

// NICK
// a few shallow facets struck into an edge, with a burr around them
float nick(vec3 c) {
  vec3 m = abs(c);
  float lo = min(m.x, min(m.y, m.z));
  int ax = m.x == lo ? 0 : m.y == lo ? 1 : 2;
  vec2 o = ax == 0 ? c.yz : ax == 1 ? c.xz : c.xy;
  float e = 1.0 - min(abs(o.x), abs(o.y));
  if (e > 0.08) return 0.0;
  ivec3 id = ivec3(ax, int(o.x > 0.0), int(o.y > 0.0));
  float h = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 k = h34(id * 5 + ivec3(i, 3, 61));
    vec4 j = h34(id * 5 + ivec3(i, 4, 62));
    if (k.w > 0.6) continue;
    float x = (ax == 0 ? c.x : ax == 1 ? c.y : c.z) - (k.x * 1.7 - 0.85);
    float size = 0.006 + 0.016 * k.y * k.y;
    float d = size - max(x * (0.9 + j.x), -x * (0.35 + 0.5 * j.y)) - e * (0.9 + 0.6 * j.z);
    h -= clamp(d, 0.0, size) * 0.55;
    h += 0.0012 * smoothstep(0.004, 0.0, abs(d + 0.002)) * smoothstep(0.03, 0.0, e);
  }
  return h;
}
void main() {
  vec2 q = vQ;
  vec3 c = onCube(uFace, q);
  float e = 1.0 - max(abs(q.x), abs(q.y));
  float e2 = 1.0 - min(abs(q.x), abs(q.y));
  float h = (fbm(c * 2.6, 2) - 0.5) * 0.0016 * smoothstep(0.0, 0.1, e);
  h += nick(c);

  // WELD
  float wd = weldDist(uFace, q, c);
  float heat = 0.0;
  if (wd < 0.25) {
    float per = around(uFace, q.x);
    float jig = vnoise(c * 21.0) - 0.5;
    float w = WELD_W * (1.0 + 0.14 * (vnoise(c * 15.0 + 4.0) - 0.5) + 0.05 * (vnoise(c * 60.0) - 0.5));
    float x = (per + 0.014 * jig + 0.004 * (vnoise(c * 70.0) - 0.5)) / 0.02;
    float ph = fract(x + 1.5 * pow(wd / w, 1.35));
    float coin = smoothstep(0.0, 0.3, ph) * (1.0 - 0.8 * smoothstep(0.3, 1.0, ph));
    float body = smoothstep(w, w * 0.2, wd);
    float f = flushed(uFace, q.x);
    float bead = 0.0125 * body * (0.9 + 0.3 * jig) + 0.0015 * coin * smoothstep(w * 0.98, w * 0.6, wd);
    h += mix(bead, 0.0026 * smoothstep(w, w * 0.7, wd), f);
    h -= 0.0012 * smoothstep(0.012, 0.0, abs(wd - w * 1.02)) * (1.0 - f);
    heat = clamp(1.0 - (wd - w * 0.96 + 0.016 * (vnoise(c * 17.0) - 0.5)) / 0.05, 0.0, 1.0);
    heat = wd < w * 0.9 ? 0.16 : heat;
    for (int i = 0; i < 6; i++) {
      vec4 k = h34(ivec3(i, uFace, 91));
      float r = 0.004 + 0.005 * k.w * k.w;
      vec2 d = q - vec2(k.x * 1.8 - 0.9, 0.3 + (k.y < 0.5 ? -1.0 : 1.0) * (0.08 + 0.09 * k.z));
      h += r * 0.9 * sqrt(max(1.0 - dot(d, d) / (r * r), 0.0));
    }
  }

  // SEAM
  float sd = seamDist(uFace, q);
  h -= 0.016 * clamp((0.0075 - sd) / 0.004, 0.0, 1.0);
  h -= 0.003 * clamp((0.0115 - sd) / 0.004, 0.0, 1.0);

  // PLATE
  // thin, riveted, the number stamped and filled
  if (uFace == 4 || uFace == 5) {
    float t = tag(q);
    float up = clamp((0.002 - t) / 0.005, 0.0, 1.0);
    h = mix(h, 0.0075, up);
    h -= 0.0016 * clamp((0.0045 - abs(t + 0.019)) / 0.003, 0.0, 1.0) * up;
    vec2 p = q - vec2(0.0, -0.24);
    float dg = digits(p);
    h -= 0.006 * clamp((0.0125 - dg) / 0.005, 0.0, 1.0) * up;
    float worn = smoothstep(0.35, 0.55, fbm(c * 22.0, 3) + 0.15);
    heat = -up * clamp((0.011 - dg) / 0.003, 0.0, 1.0) * worn;
    heat -= up * 0.6 * clamp((0.0035 - abs(t + 0.019)) / 0.002, 0.0, 1.0) * worn;
    vec2 rp = abs(p) - vec2(0.212, 0.122);
    float rd = dot(rp, rp) / 0.00016;
    h += 0.0075 * sqrt(max(1.0 - rd, 0.0)) - 0.0012 * smoothstep(0.5, 0.0, abs(rd - 1.4));
  }

  // SCRATCH
  for (int i = 0; i < uReach * 12; i++) {
    vec3 sc = scratch(uFace, q, i);
    float k = sc.z * smoothstep(0.02, 0.0, sc.x - abs(sc.y));
    h -= 0.0007 * k * smoothstep(0.0032, 0.0, abs(sc.y));
    h += 0.0004 * k * smoothstep(0.0022, 0.0, abs(sc.y - 0.0038));
  }

  // BORE
  float bd = boltDist(q) - BORE_R;
  h -= 0.003 * step(bd, 0.0);

  // LOSS
  float n1 = fbm(c * 2.6 + 11.0, 3);
  float n2 = fbm(c * 9.0 + 5.0, 3);
  float n3 = fbm(c * 24.0, 2);
  float big = smoothstep(0.42, 0.72, n1);
  float loss = exp(-e / (0.04 + 0.08 * big)) * (0.015 + 0.075 * big) * (0.25 + 1.4 * smoothstep(0.3, 0.7, n2));
  loss += exp(-(e + e2) / 0.22) * 0.12 * n2;
  loss += 0.006 * smoothstep(0.5, 0.75, n2) * n3;

  // PERFORATION
  float th = 100.0;
  vec2 wq = q + 0.12 * (vec2(fbm(c * 7.0, 3), fbm(c * 7.0 + 9.0, 3)) - 0.5) + 0.03 * (vec2(n3, vnoise(c * 31.0)) - 0.5);
  for (int i = 0; i < 3; i++) {
    vec4 k = h34(ivec3(i, uFace, 5));
    vec2 at = (k.xy - 0.5) * vec2(1.5, 1.1) + vec2(0.0, 0.2);
    if (boltDist(at) < 0.34 || (uFace == 4 && i == 0)) continue;
    float d = length((wq - at) * vec2(1.0, 0.75 + 0.8 * k.z));
    th = min(th, 27.0 + 11.0 * k.w + d * 95.0);
  }
  if (uFace == 4) th = min(th, 30.0 + 90.0 * length((wq - vec2(0.36, 0.74)) * vec2(0.8, 1.4)));
  if (uFace == 0) th = min(th, 29.0 + 85.0 * length((wq - vec2(-0.1, 0.02)) * vec2(0.7, 1.2)));
  outColor = vec4(h, loss, min(th, 100.0), heat);
}`;

// SEEDS
// x rust arrival, z slowness in years per unit
export const SEED_FS = `
${HEAD}
${FEATURES}
uniform float uN;
uniform samplerCube uPrev;
uniform float uUse;
out vec4 outColor;
void main() {
  vec2 q = vQ;
  vec3 c = onCube(uFace, q);
  float px = 2.0 / uN;
  float e = 1.0 - max(abs(q.x), abs(q.y));
  float n = fbm(c * 3.4 + 2.0, 3);
  float m = vnoise(c * 13.0);
  float late = smoothstep(0.3, 0.72, n);
  float T = 200.0;
  if (e < px * 1.5) T = min(T, 1.0 + 26.0 * late + 7.0 * m);
  float bd = abs(boltDist(q) - BORE_R);
  if (bd < px) {
    float k = h31(ivec3(sign(q), uFace + 40));
    T = min(T, 1.2 + 9.0 * k + 13.0 * smoothstep(0.25, 0.75, m));
  }
  float wd = weldDist(uFace, q, c);
  if (abs(wd - WELD_W) < px) T = min(T, 2.0 + 24.0 * late + 8.0 * m);
  if (seamDist(uFace, q) < px) T = min(T, 2.5 + 26.0 * late + 8.0 * m);
  if (uFace > 3 && abs(tag(q)) < px) T = min(T, 4.0 + 26.0 * smoothstep(0.2, 0.8, m));
  if (scratchDist(uFace, q) < px) T = min(T, 3.0 + 26.0 * smoothstep(0.25, 0.7, m));

  float hd = abs(boltDist(q) - 0.123);
  float wr = abs(boltDist(q) - 0.158);
  float bk = h31(ivec3(sign(q), uFace + 44));
  if (min(hd, wr) < px) T = min(T, 2.5 + 8.0 * bk + 12.0 * smoothstep(0.2, 0.75, m));

  // BLOOMS
  vec2 g = (q * 0.5 + 0.5) * 11.0;
  ivec2 gi = ivec2(floor(g));
  vec4 k = h34(ivec3(gi, uFace * 7 + 1));
  vec2 at = (vec2(gi) + 0.15 + 0.7 * k.xy) / 11.0 * 2.0 - 1.0;
  if (length(q - at) < px * 0.9) T = min(T, 1.5 + 38.0 * k.z);

  // SLOWNESS
  float s = exp2((fbm(c * 6.0 + 4.0, 4) - 0.5) * 7.0) * 165.0;
  s *= mix(1.0, 7.0, smoothstep(0.5, 0.64, fbm(c * 1.45 + 21.0, 2)));
  vec3 w = c + 0.16 * (vec3(vnoise(c * 4.0), vnoise(c * 4.0 + 7.0), vnoise(c * 4.0 + 13.0)) - 0.5);
  float thr = min(abs(vnoise(w * 7.5) - 0.5), abs(vnoise(w * 9.5 + 31.0) - 0.5));
  s *= mix(0.09, 1.0, smoothstep(0.006, 0.03, thr));
  s *= mix(0.45, 1.0, smoothstep(0.0, 0.06, e));

  vec4 up = texture(uPrev, c);
  if (uUse > 0.5) T = min(T, up.x);
  outColor = vec4(T, 0.0, s, 0.0);
}`;

// RELAX
// arrival times creep one texel per pass, across cube edges too
export const RELAX_FS = `
in vec2 vQ;
uniform int uFace;
uniform float uN;
uniform int uRing;
uniform samplerCube uPrev;
${FACE}
out vec4 outColor;
void main() {
  vec3 c = onCube(uFace, vQ);
  float px = 2.0 / uN;
  vec4 me = texture(uPrev, c);
  float T = me.x;
  for (int i = 0; i < uRing; i++) {
    int k = i < 4 ? i : i + 1;
    vec2 o = vec2(k % 3 - 1, k / 3 - 1);
    float n = texture(uPrev, c + (FU[uFace] * o.x + FV[uFace] * o.y) * px).x;
    T = min(T, n + length(o) * px * me.z);
  }
  outColor = vec4(T, me.yzw);
}`;

// FIELDS
// rust, streak and pit onset plus the freckles, each growing from a point
export const FIELDS_FS = `
${HEAD}
uniform samplerCube uPrev;
uniform samplerCube uStreak;
uniform int uReach;
out vec4 outColor;
float specks(vec2 q, vec3 c, float n, float rm, float odds, int salt, float wob) {
  vec2 g = (q * 0.5 + 0.5) * n;
  ivec2 gi = ivec2(floor(g));
  float T = 200.0;
  for (int y = -uReach; y <= uReach; y++)
    for (int x = -uReach; x <= uReach; x++) {
      ivec2 k = gi + ivec2(x, y);
      vec4 h = h34(ivec3(k, uFace * 11 + salt));
      vec4 r = h34(ivec3(k, uFace * 11 + salt + 1));
      if (r.x > odds) continue;
      vec2 at = (vec2(k) + 0.1 + 0.8 * h.xy) / n * 2.0 - 1.0;
      vec2 d = q - at;
      vec2 k2 = d / rm;
      float lobes = 0.55 + 0.9 * vnoise(vec3(k2 * 1.6 + r.y * 40.0, r.z * 40.0)) + 0.5 * vnoise(vec3(k2 * 4.5 + r.z * 40.0, r.y * 40.0));
      d.x *= 0.7 + 0.7 * r.y;
      float rd = length(d) / (rm * (0.3 + 1.2 * r.w * r.w)) * lobes * (0.75 + 0.5 * wob);
      T = min(T, 0.8 + 38.0 * pow(h.z, 1.8) + 4.5 * rd + 22.0 * rd * rd * rd);
    }
  return T;
}
vec2 pits(vec2 q, vec3 c, float n, float rm, int salt) {
  vec2 g = (q * 0.5 + 0.5) * n;
  ivec2 gi = ivec2(floor(g));
  float T = 200.0;
  for (int y = -uReach; y <= uReach; y++)
    for (int x = -uReach; x <= uReach; x++) {
      ivec2 k = gi + ivec2(x, y);
      vec4 h = h34(ivec3(k, uFace * 13 + salt));
      vec2 at = (vec2(k) + 0.1 + 0.8 * h.xy) / n * 2.0 - 1.0;
      float t0 = textureLod(uPrev, onCube(uFace, at), 0.0).x;
      vec2 d = q - at;
      d.x *= 0.7 + 0.8 * fract(h.w * 7.0);
      float rd = length(d) / (rm * (0.35 + h.w * h.w));
      T = min(T, t0 + 5.0 + 60.0 * h.z + 10.0 * rd * rd + 8.0 * rd * rd * rd * rd);
    }
  return vec2(T, 0.0);
}
void main() {
  vec2 q = vQ;
  vec3 c = onCube(uFace, q);
  float w0 = vnoise(c * 60.0);
  float w1 = vnoise(c * 60.0 + 17.0);
  float w2 = fbm(c * 120.0, 2);
  float w3 = vnoise(c * 140.0 + 5.0);
  vec3 bend = vec3(w0, w1, vnoise(c * 60.0 + 31.0)) - 0.5 + 0.6 * (vec3(w2, w3, vnoise(c * 140.0 + 22.0)) - 0.5);
  vec2 warp = vec2(dot(bend, FU[uFace]), dot(bend, FV[uFace]));
  float e = 1.0 - max(abs(q.x), abs(q.y));
  float off = 90.0 * smoothstep(0.035, 0.0, e);
  vec4 f = texture(uPrev, c + bend * 0.02);
  float T = f.x + 2.6 * (w2 - 0.35);
  float dirty = vnoise(c * 3.0 + 40.0);
  float front = T;
  T = min(T, off + specks(q + warp * 0.006, c, 15.0, 0.036, 0.8, 100, w2));
  T = min(T, off + specks(q + warp * 0.004, c, 34.0, 0.015, 0.2 + 0.6 * dirty, 200, w2));
  T = min(T, off + specks(q + warp * 0.002, c, 80.0, 0.0065, 0.1 + 0.75 * dirty * dirty, 300, w2));
  float small = 1.0 - 0.85 * smoothstep(0.0, 9.0, front - T);
  vec2 pq = q + warp * 0.006;
  float P = off + min(pits(pq, c, 17.0, 0.05, 400).x, min(pits(pq, c, 42.0, 0.02, 500).x, pits(pq, c, 90.0, 0.009, 600).x));
  float s = texture(uStreak, c).x + 1.4 * (w3 - 0.5);
  outColor = vec4(max(T, 0.2), s, P, small);
}`;

// PLATES
// coarse cells, some broken into fine ones, with jagged borders
const CELLS = `
uniform sampler2D uSeeds;
uniform int uReach;
vec4 cells(vec2 q, int n, int base) {
  vec2 g = (q * 0.5 + 0.5) * float(n);
  ivec2 gi = ivec2(floor(g));
  float f1 = 9.0;
  float f2 = 9.0;
  int id = 0;
  float flag = 0.0;
  vec2 a = vec2(0.0);
  vec2 b = vec2(0.0);
  for (int y = -uReach; y <= uReach; y++)
    for (int x = -uReach; x <= uReach; x++) {
      ivec2 k = gi + ivec2(x, y);
      if (min(k.x, k.y) < 0 || max(k.x, k.y) >= n) continue;
      int i = base + k.x + k.y * n;
      vec4 s = texelFetch(uSeeds, ivec2(i, uFace), 0);
      float d = length(q - s.xy);
      if (d < f1) {
        f2 = f1;
        b = a;
        f1 = d;
        a = s.xy;
        id = i;
        flag = s.z;
      } else if (d < f2) {
        f2 = d;
        b = s.xy;
      }
    }
  float edge = dot(q - 0.5 * (a + b), normalize(a - b + 1e-6));
  return vec4(float(id), edge, flag, 0.0);
}
vec4 plate(vec2 q, vec3 c) {
  vec2 w = 0.11 * (vec2(fbm(c * 4.5, 2), fbm(c * 4.5 + 8.0, 2)) - 0.5);
  w += 0.05 * (vec2(fbm(c * 17.0, 3), fbm(c * 17.0 + 8.0, 3)) - 0.5);
  w += 0.012 * (vec2(vnoise(c * 80.0), vnoise(c * 80.0 + 8.0)) - 0.5);
  vec4 big = cells(q + w, ${COARSE_N}, 0);
  if (big.z > 0.5) return big;
  vec4 small = cells(q + w, ${FINE_N}, ${COARSE_N * COARSE_N});
  small.y = min(small.y, abs(big.y));
  return small;
}
`;

export const IDS_FS = `
${HEAD}
${CELLS}
out vec4 outColor;
void main() {
  int id = int(plate(vQ, onCube(uFace, vQ)).x + 0.5);
  outColor = vec4(float(id % 256) / 255.0, float(id / 256) / 255.0, 0.0, 1.0);
}`;

export const GRAIN_FS = `
${HEAD}
${CELLS}
out vec4 outColor;
void main() {
  vec3 c = onCube(uFace, vQ);
  float edge = plate(vQ, c).y;
  float lo = smoothstep(0.2, 0.8, fbm(c * 4.2 + 60.0, 4));
  float mid = smoothstep(0.22, 0.78, fbm(c * 22.0 + 70.0, 4));
  vec3 p = c * 46.0 + 0.8 * vnoise(c * 60.0);
  ivec3 i = ivec3(floor(p));
  float f1 = 9.0;
  for (int k = 0; k < 27; k++) {
    ivec3 o = ivec3(k % 3, (k / 3) % 3, k / 9) - 1;
    vec4 h = h34(i + o);
    f1 = min(f1, length(vec3(o) + h.xyz - fract(p)) + 0.35 * h.w);
  }
  outColor = vec4(clamp(edge / 0.08, 0.0, 1.0), lo, mid, clamp(1.15 - f1, 0.0, 1.0));
}`;

// DETAIL
// tiling: brushed lines, fine grain, crystals, sparkle
export const DETAIL_FS = `
in vec2 vQ;
${NOISE}
out vec4 outColor;
float tile(vec2 p, ivec2 per, int z) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  ivec2 a = ((i % per) + per) % per;
  ivec2 b = (a + 1) % per;
  float n0 = mix(h31(ivec3(a, z)), h31(ivec3(b.x, a.y, z)), f.x);
  float n1 = mix(h31(ivec3(a.x, b.y, z)), h31(ivec3(b, z)), f.x);
  return mix(n0, n1, f.y);
}
void main() {
  vec2 u = vQ * 0.5 + 0.5;
  float br = 0.0;
  br += 0.40 * tile(u * vec2(3.0, 200.0), ivec2(3, 200), 1);
  br += 0.34 * tile(u * vec2(7.0, 256.0) + 0.3, ivec2(7, 256), 2);
  br += 0.26 * tile(u * vec2(2.0, 64.0), ivec2(2, 64), 3);
  float fine = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    int n = 24 << i;
    fine += amp * tile(u * float(n), ivec2(n), 10 + i);
    amp *= 0.6;
  }
  vec2 p = u * 72.0;
  ivec2 g = ivec2(floor(p));
  float f1 = 9.0;
  for (int k = 0; k < 9; k++) {
    ivec2 o = ivec2(k % 3, k / 3) - 1;
    ivec2 w = (g + o + 72) % 72;
    vec4 h = h34(ivec3(w, 90));
    f1 = min(f1, length(vec2(o) + h.xy - fract(p)) + 0.4 * h.z);
  }
  outColor = vec4(br, smoothstep(0.25, 0.85, fine), clamp(1.1 - f1, 0.0, 1.0), h31(ivec3(u * 512.0, 4)));
}`;

// STEEL
// smears and smudges, cool to warm tone, mill scale, wire-brushed patches
export const STEEL_FS = `
${HEAD}
${FEATURES}
out vec4 outColor;
void main() {
  vec2 q = vQ;
  vec3 c = onCube(uFace, q);
  float e = 1.0 - max(abs(q.x), abs(q.y));
  float e2 = 1.0 - min(abs(q.x), abs(q.y));
  float oil = smoothstep(0.48, 0.74, fbm(vec3(c.x * 1.6, c.y * 4.6, c.z * 1.6) + 3.0, 3));
  float wipe = smoothstep(0.5, 0.7, fbm(vec3((q.x + q.y) * 1.7, (q.x - q.y) * 16.0, float(uFace)) + 5.0, 3));
  float touched = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 k = h34(ivec3(i, uFace, 55));
    vec2 d = q - (k.xy * 1.3 - 0.65);
    float a = k.z * 3.0;
    d = vec2(d.x * cos(a) + d.y * sin(a), d.y * cos(a) - d.x * sin(a));
    float r = length(d / vec2(0.042, 0.058));
    float ridge = 0.5 + 0.5 * sin(length(d + vec2(0.0, 0.03)) * 620.0 + 5.0 * vnoise(vec3(d * 45.0, k.w * 9.0)));
    touched = max(touched, smoothstep(1.0, 0.5, r + 0.5 * (vnoise(vec3(d * 30.0, 2.0)) - 0.5)) * (0.35 + 0.65 * ridge));
  }
  float tone = smoothstep(0.28, 0.72, fbm(c * 1.4 + 17.0, 3));
  float mill = smoothstep(0.52, 0.66, fbm(c * 7.0 + 3.0, 4) + 0.22 * exp(-(e + e2 * 0.5) / 0.2)) * exp(-e / 0.11);
  float wd = weldDist(uFace, q, c);
  float wire = smoothstep(0.15, 0.075, wd + 0.06 * (fbm(c * 26.0, 3) - 0.5));
  outColor = vec4(clamp(oil * 0.34 + wipe * 0.24 + touched * 0.5, 0.0, 1.0), tone, mill, wire);
}`;

// FINE
// tiling: handling scratches, cross-hatch, satin, long passes
export const FINE_FS = `
in vec2 vQ;
uniform int uReach;
${NOISE}
out vec4 outColor;
float tile(vec2 p, ivec2 per, int z) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  ivec2 a = ((i % per) + per) % per;
  ivec2 b = (a + 1) % per;
  float n0 = mix(h31(ivec3(a, z)), h31(ivec3(b.x, a.y, z)), f.x);
  float n1 = mix(h31(ivec3(a.x, b.y, z)), h31(ivec3(b, z)), f.x);
  return mix(n0, n1, f.y);
}
float hairs(vec2 u, int n, float len, float w, int z) {
  float s = 0.0;
  for (int i = 0; i < n * uReach; i++) {
    vec4 h = h34(ivec3(i, z, 8));
    vec4 k = h34(ivec3(i, z, 9));
    vec2 p = fract(u - h.xy + 0.5) - 0.5;
    float a = (h.z - 0.5) * 2.4 + (k.x < 0.4 ? 1.5 : 0.0);
    vec2 d = vec2(cos(a), sin(a));
    float l = len * (0.2 + 0.8 * h.w * h.w);
    float x = clamp(dot(p, d), -l, l);
    vec2 o = p - d * x;
    s = max(s, smoothstep(w, 0.0, length(o)) * (1.0 - abs(x) / l) * (0.35 + 0.65 * k.y));
  }
  return s;
}
void main() {
  vec2 u = vQ * 0.5 + 0.5;
  float satin = 0.5 * tile(u * vec2(5.0, 512.0), ivec2(5, 512), 1) + 0.3 * tile(u * vec2(11.0, 256.0), ivec2(11, 256), 2) + 0.2 * tile(u * vec2(24.0, 384.0), ivec2(24, 384), 3);
  float pass = tile(u * vec2(2.0, 46.0), ivec2(2, 46), 4) * 0.6 + tile(u * vec2(3.0, 17.0), ivec2(3, 17), 5) * 0.4;
  pass *= 0.4 + 0.6 * tile(u * vec2(4.0, 7.0), ivec2(4, 7), 6);
  outColor = vec4(hairs(u, 26, 0.16, 0.0022, 1), hairs(u, 70, 0.05, 0.0016, 2), satin, pass);
}`;

// STATE
// relief at this age: x with wounds, y without
export const STATE_FS = `
in vec2 vQ;
uniform int uFace;
${FACE}
${TIMELINE}
out vec4 outColor;
void main() {
  vec3 c = onCube(uFace, vQ);
  vec4 f = textureLod(uFields, c, 0.0);
  vec4 g = textureLod(uGrain, c, 0.0);
  vec4 b = textureLod(uBase, c, 0.0);
  int id = plateAt(c);
  Life o = live(c, f, g, b, texelFetch(uPlates, ivec2(id, uFace), 0));
  outColor = vec4(o.high, o.surf, 0.0, 1.0);
}`;
