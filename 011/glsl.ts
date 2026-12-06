export const PREC = `precision highp float;
precision highp int;
precision highp samplerCube;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

// LAYOUT
// half side 1; s, t are the cube map coordinates of a face
export const BOLT_AT = 0.69;
export const BORE_R = 0.2;
export const BORE_Z = -0.12;

// NOISE
// lattice values come from a hash texture, z + 1 packed in green, to keep compiles short
export const NOISE = `
uniform sampler2D uHash;
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
const float INV_U = 1.0 / 4294967295.0;
float h31(ivec3 i) {
  uvec3 u = uvec3(i + 8192);
  return float(pcg(u.x + pcg(u.y + pcg(u.z)))) * INV_U;
}
vec4 h34(ivec3 i) {
  uvec3 u = uvec3(i + 8192);
  uint a = pcg(u.x + pcg(u.y + pcg(u.z)));
  uint b = pcg(a);
  uint c = pcg(b);
  return vec4(float(a), float(b), float(c), float(pcg(c))) * INV_U;
}
float vnoise(vec3 p) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec2 o = i.xy + i.z * ivec2(37, 17);
  vec2 a = texelFetch(uHash, o & 255, 0).rg;
  vec2 b = texelFetch(uHash, (o + ivec2(1, 0)) & 255, 0).rg;
  vec2 c = texelFetch(uHash, (o + ivec2(0, 1)) & 255, 0).rg;
  vec2 d = texelFetch(uHash, (o + 1) & 255, 0).rg;
  vec2 n = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  return mix(n.x, n.y, f.z);
}
float fbm(vec3 p, int oct) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < oct; i++) {
    s += a * vnoise(p);
    n += a;
    p = vec3(p.y * 0.8 + p.z * 0.6, p.z * 0.8 - p.y * 0.6, p.x) * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s / n;
}
`;

export const FACE = `
const vec3 FU[6] = vec3[6](vec3(0,0,-1), vec3(0,0,1), vec3(1,0,0), vec3(1,0,0), vec3(1,0,0), vec3(-1,0,0));
const vec3 FV[6] = vec3[6](vec3(0,-1,0), vec3(0,-1,0), vec3(0,0,1), vec3(0,0,-1), vec3(0,-1,0), vec3(0,-1,0));
const vec3 FN[6] = vec3[6](vec3(1,0,0), vec3(-1,0,0), vec3(0,1,0), vec3(0,-1,0), vec3(0,0,1), vec3(0,0,-1));
vec3 onCube(int f, vec2 q) {
  return FN[f] + FU[f] * q.x + FV[f] * q.y;
}
float sm01(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}
`;

// SHELL
// chamfered box; n is the smooth displacement direction
export const SHELL = `
const float EDGE_R = 0.03;
vec3 bevel(vec3 n, float soft) {
  vec3 m = abs(n);
  float hi = max(m.x, max(m.y, m.z));
  float lo = min(m.x, min(m.y, m.z));
  vec3 axis = step(vec3(hi - 1e-4), m) * sign(n);
  vec3 top2 = step(vec3(lo + 1e-3), m) * sign(n);
  float x = 1.0 / hi - 1.4 / (m.x + m.y + m.z - lo);
  return normalize(mix(normalize(axis), normalize(top2 + axis * 1e-3), smoothstep(-soft, soft, x)));
}
vec3 shell(vec3 c, out vec3 n, out vec3 hard) {
  vec3 q = clamp(c, -(1.0 - EDGE_R), 1.0 - EDGE_R);
  n = normalize(c - q);
  vec3 m = abs(n);
  float hi = max(m.x, max(m.y, m.z));
  float lo = min(m.x, min(m.y, m.z));
  float flatT = EDGE_R / hi;
  float cut = 1.4 * EDGE_R / (m.x + m.y + m.z - lo);
  hard = bevel(n, 0.04);
  return q + n * min(flatT, cut);
}
`;

// TIMELINE
// every term starts at zero and is smooth in age, so nothing switches on
export const LIFT_Y = 6.5; // change how slowly plates curl here
export const DRIFT_Y = 7; // change how long shed plates drift here
export const TIMELINE = `
const float LIFT_Y = ${LIFT_Y.toFixed(2)};
const float DRIFT_Y = ${DRIFT_Y.toFixed(2)};
uniform samplerCube uFields;
uniform samplerCube uGrain;
uniform samplerCube uBase;
uniform samplerCube uIds;
uniform sampler2D   uPlates;
uniform float uAge;
uniform float uSalt;
uniform float uFlake;
struct Life {
  float a;
  float coat;
  float crack;
  float wound;
  float pit;
  float scar;
  float born;
  float rnd;
  float surf;
  float high;
  float lip;
  float ply;
  float thin;
};
int plateAt(vec3 c) {
  vec2 k = textureLod(uIds, c, 0.0).rg * 255.0 + 0.5;
  return int(k.x) + 256 * int(k.y);
}
float rimOf(vec3 c) {
  vec3 m = abs(c);
  return 1.0 - (m.x + m.y + m.z - max(m.x, max(m.y, m.z)) - min(m.x, min(m.y, m.z)));
}
vec2 terrace(float k) {
  float f = fract(k);
  float s = smoothstep(0.86, 1.0, f);
  return vec2(floor(k) + s, s * (1.0 - s) * 4.0);
}
Life live(vec3 c, vec4 f, vec4 g, vec4 b, vec4 pl) {
  Life o;
  o.a = max(uAge - f.x, 0.0);
  o.coat = 1.0 - exp(-o.a / 9.0);
  float near = g.r * 0.08;
  float in1 = smoothstep(0.0, 0.05, rimOf(c));
  o.rnd = mix(0.5, pl.y, in1);
  float sev = mix(0.3, 1.0, smoothstep(0.34, 0.62, g.g));
  float open = in1 * sm01((o.a - 5.0 - 6.0 * pl.y) / 12.0);
  o.crack = open * (1.0 - smoothstep(0.0, 0.0015 + 0.006 * open, near));
  float la = uAge - pl.x;
  float lifts = step(pl.x, 90.0);
  float there = smoothstep(0.5, 5.0, o.a);
  float dome = in1 * there * lifts * sm01((la + 8.0) / 9.0) * smoothstep(0.0, 0.05, near);
  o.born = la;
  float w = max(lifts * sm01(la / 3.6), pl.w) * in1 * there;
  o.scar = pl.w;
  o.wound = w * smoothstep(0.0, 0.006, near);
  o.pit = sm01((uAge - f.z) / 10.0);
  float eat = b.y * sm01((o.a - 3.0) / 34.0);
  o.thin = sm01((uAge - b.z) / 7.0);
  float hole = 0.016 * o.thin;
  float ripe = smoothstep(3.0, 20.0, o.a);
  vec2 ply = terrace(g.g * 4.0 + (g.b - 0.5) * 0.7);
  vec2 bed = terrace(g.g * 5.0 + (g.b - 0.5) * 1.5 + 0.4);
  o.lip = mix(ply.y * ripe, bed.y, o.wound);
  o.ply = mix(ply.x, bed.x + 7.0, o.wound);
  float thick = o.coat * (0.0016 + 0.0045 * g.g) * f.w + ripe * (ply.x - 1.5) * 0.0026;
  thick += sev * open * (pl.y - 0.4) * 0.009 * smoothstep(0.0, 0.016, near);
  float grains = f.w * o.coat * ((g.b - 0.5) * 0.0032 + (g.a - 0.5) * 0.0018);
  o.surf = b.x - eat - hole + thick + grains + dome * 0.007 - o.crack * sev * (0.003 + 0.009 * o.coat);
  o.surf -= o.pit * (0.0035 + 0.005 * smoothstep(0.4, 0.7, g.g) + 0.004 * o.wound);
  float fl = bed.x * 0.0026 + (1.0 - g.a) * 0.0022;
  o.high = o.surf - o.wound * (ripe * (ply.x - 1.5) * 0.0026 + dome * 0.007 + 0.006 + 0.006 * pl.y + fl);
  return o;
}
`;

// STUDIO
// soft panels in a dark room, blurred by roughness
export const STUDIO = `
const vec3 KEY = normalize(vec3(-0.60, 0.68, 0.46));
const vec3 RIM = normalize(vec3(0.86, 0.22, -0.46));
const vec3 KEY_COL = vec3(3.35, 3.12, 2.85);
const vec3 RIM_COL = vec3(1.15, 1.45, 1.85);
uniform mat3 uRot;
vec3 panel(vec3 r, vec3 d, vec2 size, float blur) {
  vec3 x = normalize(cross(vec3(0.0, 1.0, 0.0), d));
  vec3 y = cross(d, x);
  float k = dot(r, d);
  vec2 q = vec2(dot(r, x), dot(r, y)) / max(k, 0.05);
  vec2 e = smoothstep(size + blur, size - blur, abs(q));
  return vec3(q, e.x * e.y * smoothstep(0.0, 0.15, k));
}
vec3 studio(vec3 r, float rough, float keySh) {
  float b = 0.02 + rough * 0.42;
  float keep = 1.0 / (1.0 + rough * 1.5);
  vec3 c = vec3(0.007, 0.008, 0.009) + vec3(0.03, 0.032, 0.035) * smoothstep(-0.3, 1.0, r.y);
  vec3 p = panel(r, normalize(vec3(-0.52, 0.7, 0.48)), vec2(0.62, 0.42), b);
  c += vec3(3.6, 3.45, 3.25) * p.z * keep * keySh * (0.55 + 0.45 * smoothstep(-0.5, 0.5, p.x));
  p = panel(r, normalize(vec3(-0.86, -0.12, 0.36)), vec2(0.55, 0.66), b + 0.04);
  float grad = mix(0.04, 1.0, smoothstep(-0.6, 0.4, p.y + 0.5 * p.x));
  float flagged = 1.0 - 0.8 * smoothstep(0.07 + b, 0.02, abs(p.x - 0.16));
  c += vec3(2.1, 2.02, 1.92) * p.z * grad * flagged * keep;
  p = panel(r, normalize(vec3(0.05, 0.74, -0.67)), vec2(0.8, 0.24), b);
  c += vec3(1.2, 1.24, 1.32) * p.z * keep * mix(0.06, 1.0, smoothstep(-0.6, 0.7, p.x));
  p = panel(r, normalize(vec3(0.9, -0.22, -0.4)), vec2(0.05, 0.95), b * 0.8);
  c += vec3(2.0, 2.25, 2.6) * p.z * keep;
  p = panel(r, normalize(vec3(0.98, 0.1, 0.12)), vec2(0.22, 0.7), b + 0.08);
  c += vec3(0.36, 0.41, 0.48) * p.z * keep * smoothstep(-0.7, 0.6, p.y);
  p = panel(r, normalize(vec3(0.34, -0.05, 0.93)), vec2(0.12, 1.0), b + 0.05);
  c += vec3(0.55, 0.56, 0.58) * p.z * keep;
  p = panel(r, normalize(vec3(-0.25, -0.75, 0.6)), vec2(0.8, 0.14), b + 0.05);
  c += vec3(0.28, 0.25, 0.22) * p.z * keep;
  return c;
}
vec3 ambient(vec3 n) {
  vec3 c = mix(vec3(0.045, 0.042, 0.040), vec3(0.30, 0.31, 0.33), n.y * 0.5 + 0.5);
  c += vec3(0.16, 0.15, 0.14) * max(dot(n, vec3(-0.7, 0.2, 0.65)), 0.0);
  c += vec3(0.27, 0.275, 0.29) * max(dot(n, vec3(0.42, 0.12, 0.9)), 0.0);
  return c;
}
float ggx(float nh, float a) {
  float a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (3.1416 * d * d);
}
struct Mat {
  vec3 alb;
  vec3 tint;
  float metal;
  float rough;
  float glint;
};
vec3 lit(Mat m, vec3 n, vec3 nMetal, vec3 across, vec3 v, vec3 wp, float ao, float sh, float spark) {
  float nl = max(dot(n, KEY), 0.0);
  vec3 h = normalize(KEY + v);
  float nh = max(dot(n, h), 0.0);
  vec3 col = m.alb * (KEY_COL * nl * sh + RIM_COL * max(dot(n, RIM), 0.0) * ao + ambient(n) * ao);
  float f = 0.04 + 0.5 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  col += KEY_COL * ggx(nh, 0.5) * f * nl * sh * 0.22;
  vec3 hr = normalize(RIM + v);
  col += RIM_COL * ggx(max(dot(n, hr), 0.0), 0.55) * max(dot(n, RIM), 0.0) * 0.07 * ao;
  col += KEY_COL * m.glint * spark * nl * sh;
  if (m.metal < 0.01) return col;

  // STEEL
  // reflections smeared across the brushing, panels at a finite distance
  vec3 e = vec3(0.0);
  float spread = 0.01 + 0.06 * m.rough; // change brushed smear here
  float rr = m.rough * mix(0.45, 1.0, smoothstep(0.25, 0.5, m.rough)); // change reflection blur here
  vec3 tint = m.tint * vec3(0.86, 0.87, 0.9);
  for (int i = -2; i <= 2; i++) {
    vec3 k = normalize(nMetal + across * (float(i) * spread));
    float w = i == 0 ? 0.3 : abs(i) == 1 ? 0.22 : 0.13;
    e += w * studio(normalize(reflect(-v, k) + wp * 0.2), rr, mix(0.2, 1.0, sh));
  }
  float nv = max(dot(nMetal, v), 0.0);
  float fr = pow(1.0 - nv, 5.0) * (1.0 - 0.5 * m.rough);
  vec3 spec = e * mix(tint, vec3(1.0), fr) * ao * mix(ao, 1.0, 0.4);
  spec += m.tint * KEY_COL * ggx(max(dot(nMetal, h), 0.0), 0.42) * 0.13 * max(dot(nMetal, KEY), 0.0) * sh;
  spec += m.tint * ambient(nMetal) * 0.1 * ao;
  return mix(col, spec, m.metal);
}
vec3 grade(vec3 c, vec2 px) {
  c *= 1.0;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  return c + (fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
`;

// OXIDE
// stain, orange powder, red-brown, then blue-black scale
export const OXIDE = `
uniform vec3 uFresh;
uniform vec3 uBrown;
uniform vec3 uOchre;
struct Ox {
  vec3 col;
  float cover;
  float stain;
  float dark;
};
Ox oxide(float a, float g, float n1, float n2, float rnd, float cavity) {
  Ox o;
  o.cover = smoothstep(0.0, 0.42, a * 0.5 - 2.1 * g);
  o.stain = (1.0 - exp(-a * 0.8)) * smoothstep(1.0, 0.2, g - a * 0.2);
  float k1 = sm01((a - 0.5 - 4.5 * n1) / 5.0);
  float k2 = sm01((a - 5.0 - 15.0 * n2) / 10.0);
  vec3 fresh = mix(uFresh, uFresh * vec3(1.3, 1.5, 1.6), smoothstep(0.35, 0.8, g));
  vec3 brown = uBrown * (0.55 + 0.9 * n2);
  vec3 dark = mix(vec3(0.052, 0.036, 0.032), vec3(0.034, 0.035, 0.039), rnd);
  o.col = mix(fresh, brown, k1);
  o.col = mix(o.col, dark * (0.7 + 0.8 * g), k2 * (0.45 + 0.55 * rnd));
  o.dark = k2;
  float powder = smoothstep(0.1, 0.8, cavity) * sm01(a / 8.0);
  o.col = mix(o.col, mix(uFresh, uOchre, n1) * 0.8, powder * 0.6);
  float och = smoothstep(0.45, 0.85, n1) * smoothstep(0.3, 0.75, g) * sm01((a - 4.0) / 9.0);
  o.col = mix(o.col, uOchre, och * 0.45);
  return o;
}
`;
