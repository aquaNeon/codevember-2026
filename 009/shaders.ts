import { CROWN, CROWN_PAD, CUBES, ROUND, SKIN_GAP } from "./sim";
import { FILM_N, LUT_NM } from "./optics";

export const CAM_Z = 9.5;

export const PREC = `precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`;

// LOOK
const LOOK = `
const vec3 EYE = vec3(0.0, 0.0, ${CAM_Z.toFixed(2)});
const vec3 METAL = vec3(0.9647, 0.8308, 1.0); // change metal colour here
const float F0 = 0.5;
const float ROUGH = 0.04; // change metal roughness here
const float GRAIN = 0.006;
const vec3 SKIN = vec3(1.0, 0.0999, 0.0); // change skin tint here
const float SKIN_AMT = 0.32; // change tint strength here
const float RAINBOW = 0.7; // change colour strength here
const float SHIFT = 0.6; // change where the colours fall here
const float HOLD_NM = 500.0;
const float HOLD = 0.5; // change how long colour holds here
const vec3 BG = vec3(0.0021, 0.0023, 0.0026); // change backdrop here
`;

// CUBES
// same field as the sim
const POSE = `
uniform vec4 uBoxAt[${CUBES}];
uniform mat3 uBoxRot[${CUBES}];
`;

const BOXES = `
${POSE}
float box(int i, vec3 p, out vec3 n) {
  float h = uBoxAt[i].w;
  float r = h * ${ROUND.toFixed(2)};
  float cr = ${(CROWN / 2).toFixed(4)} / h;
  vec3 q = (p - uBoxAt[i].xyz) * uBoxRot[i];
  vec3 s = q * q;
  vec3 a = abs(q) + cr * (dot(s, vec3(1.0)) - s) - (h - r) - cr * ${CROWN_PAD.toFixed(2)} * h * h;
  vec3 m = max(a, 0.0);
  float d = length(m);
  if (d > 0.0) m /= d;
  else {
    d = max(a.x, max(a.y, a.z));
    m = vec3(equal(a, vec3(d)));
  }
  vec3 t = m * sign(q) + 2.0 * cr * q * (dot(m, vec3(1.0)) - m);
  float l = length(t);
  n = uBoxRot[i] * (t / l);
  return (d - r) / l;
}
`;

// BALLS
// cubes as spheres around a heavy middle, for cheap soft shadow and occlusion
const BALLS = `
const float BALL = 1.1;
const float MIDDLE = 1.0;
const float CORE = 0.01;
float soft(float h, float b) {
  return mix(1.0, smoothstep(-0.12, 0.12 + 0.25 * max(b, 0.0), h), smoothstep(0.0, 0.25, b));
}
float shade(vec3 p, vec3 d, int skip) {
  float b = -dot(p, d);
  float s = soft(sqrt(max(dot(p, p) - b * b, 0.0)) - MIDDLE, b);
  s *= s;
  s *= s;
  for (int i = 0; i < ${CUBES}; i++) {
    if (i == skip) continue;
    vec3 c = uBoxAt[i].xyz - p;
    b = dot(c, d);
    float l = sqrt(max(dot(c, c) - b * b, 0.0));
    s *= soft(l - uBoxAt[i].w * BALL, b) * soft(l - CORE, b);
  }
  return s;
}
float hide(vec3 c, vec3 n, float r) {
  float d2 = dot(c, c);
  return 1.0 - clamp((0.35 + 0.65 * dot(n, c) / sqrt(d2)) * r * r / max(d2, r * r), 0.0, 0.85);
}
float cover(vec3 p, vec3 n, int skip) {
  float s = hide(-p, n, MIDDLE);
  s *= s;
  s *= s;
  for (int i = 0; i < ${CUBES}; i++) {
    if (i == skip) continue;
    s *= hide(uBoxAt[i].xyz - p, n, uBoxAt[i].w * BALL);
  }
  return s;
}
`;

// STUDIO
// finite softboxes, so reflections slide and keep crisp edges
const STUDIO = `
float panel(vec3 p, vec3 d, vec3 c, vec3 u, vec3 v, vec2 size, float soft, out vec2 at) {
  vec3 n = cross(u, v);
  float dn = dot(d, n);
  float t = dot(c - p, n) / (abs(dn) < 1e-4 ? 1e-4 : dn);
  vec3 h = p + d * t - c;
  at = vec2(dot(h, u), dot(h, v)) / size;
  vec2 e = (abs(at) - 1.0) * size + 0.22;
  float q = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - 0.22;
  return t > 0.0 ? smoothstep(soft, -soft, q) : 0.0;
}
vec3 studio(vec3 p, vec3 d, float rough, float dome) {
  vec2 at;
  float up = smoothstep(-0.5, 1.0, d.y * 0.75 + d.z * 0.4 - d.x * 0.2);
  vec3 c = mix(vec3(0.015, 0.018, 0.022), vec3(2.3, 2.36, 2.44), up * up * up * smoothstep(-0.75, 0.5, d.z)) * dome;
  float face = smoothstep(-0.35, 0.9, d.z) * (0.45 + 0.55 * smoothstep(-0.9, 0.6, d.y + d.x * 0.35));
  c += vec3(0.95, 0.98, 1.02) * face * 0.3 * dome;
  float o = panel(p, d, vec3(0.8, 6.0, -3.6), vec3(1.0, 0.0, 0.0), vec3(0.0, 0.514, 0.857), vec2(3.6, 2.1), 0.25 + rough * 5.0, at);
  c += o * vec3(1.0, 0.98, 0.95) * 5.5 * exp(-2.6 * dot(at - vec2(-0.3, 0.35), at - vec2(-0.3, 0.35)));
  float k = panel(p, d, vec3(-3.0, 4.6, 3.4), vec3(0.749, 0.0, 0.662), vec3(0.424, 0.768, -0.480), vec2(2.9, 1.9), 0.22 + rough * 5.0, at);
  c += k * vec3(1.0, 0.965, 0.92) * (0.7 + 15.5 * exp(-2.9 * dot(at, at)));
  float slim = 1.0 / (1.0 + rough * 14.0);
  float s = panel(p, d, vec3(5.0, 0.6, -2.6), vec3(0.46, 0.0, 0.888), vec3(0.0, 1.0, 0.0), vec2(0.6, 3.6), 0.16 + rough * 4.0, at);
  c += s * vec3(0.62, 0.8, 1.0) * 6.0 * slim * exp(-1.6 * at.y * at.y);
  float b = panel(p, d, vec3(-5.2, 0.2, -3.2), vec3(0.524, 0.0, -0.852), vec3(0.0, 1.0, 0.0), vec2(0.22, 2.8), 0.03 + rough * 4.0, at);
  c += b * vec3(0.75, 0.86, 1.0) * 8.0 * slim * exp(-1.4 * at.y * at.y);
  float f = panel(p, d, vec3(4.6, 0.9, 6.2), vec3(-0.803, 0.0, 0.596), vec3(0.0, 1.0, 0.0), vec2(1.35, 2.7), 0.1 + rough * 5.0, at);
  c += f * vec3(0.9, 0.95, 1.0) * 7.5 * exp(-1.9 * dot(at - vec2(0.0, 0.45), at - vec2(0.0, 0.45)));
  float g = panel(p, d, vec3(-1.5, -5.5, 3.0), vec3(1.0, 0.0, 0.0), vec3(0.0, 0.48, 0.877), vec2(3.0, 0.9), 0.5 + rough * 4.0, at);
  c += g * vec3(1.0, 0.95, 0.9) * 1.4;
  return c;
}
const vec3 KEY = normalize(vec3(-3.0, 4.6, 3.4));
const vec3 RIM = normalize(vec3(5.0, 0.6, -2.6));
`;

const TONE = `
vec3 tone(vec3 c) {
  c *= 1.15;
  float m = max(c.r, max(c.g, c.b));
  float t = m / (1.0 + m * 0.82);
  t = t * (1.0 + 0.1 * t);
  vec3 o = c * (t / max(m, 1e-5));
  o = mix(o, vec3(t), smoothstep(0.75, 1.15, t) * 0.5);
  return min(o, 1.0);
}
vec3 srgb(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;

// METAL
export const CUBE_VS = `
${POSE}
uniform mat4 uViewProj;
uniform mat4 uBody;
in vec4 aPiece;
out vec3 vB;
out vec3 vL;
flat out int vId;
const float SINK = 0.003;
void main() {
  int id = int(aPiece.w + 0.5);
  vL = aPiece.xyz;
  vB = uBoxAt[id].xyz + uBoxRot[id] * vL;
  vId = id;
  gl_Position = uViewProj * uBody * vec4(vB, 1.0);
  gl_Position.z += SINK * gl_Position.w;
}
`;

export const CUBE_FS = `
${LOOK}
${BOXES}
${BALLS}
${STUDIO}
uniform mat4 uBody;
uniform sampler3D uNoise;
in vec3 vB;
in vec3 vL;
flat in int vId;
out vec4 o;
void main() {
  mat3 B = mat3(uBody);
  vec3 gn;
  box(vId, vB, gn);
  vec4 fine = texture(uNoise, vL * 2.6 + float(vId) * 0.31) - 0.5;
  vec4 wide = texture(uNoise, vL * 0.35 + float(vId) * 0.17) - 0.5;
  vec3 n = normalize(gn + (fine.xyz - gn * dot(fine.xyz, gn)) * GRAIN);
  vec3 p = B * vB;
  vec3 v = normalize(EYE - p);
  vec3 wn = B * n;
  float cv = max(0.0, dot(wn, v));
  vec3 r = reflect(-v, wn);
  float ao = cover(vB, gn, vId);
  float hid = shade(vB + gn * 0.02, transpose(B) * r, vId);
  float rough = ROUGH * (1.0 + wide.r * 1.4 + fine.g * 0.5);
  vec3 e = studio(p, r, rough, 0.5);
  e = mix(vec3(0.05, 0.053, 0.06) + e * 0.12, e, hid);
  float f = F0 + (1.0 - F0) * pow(1.0 - cv, 5.0) * (1.0 - rough * 1.6);
  float dk = max(0.0, dot(wn, KEY));
  vec3 c = e * f * mix(0.45, 1.0, ao) * vec3(0.96, 0.985, 1.03) + 0.005 * (dk + ao * 0.2);

  // CONTRAST
  // dark reflections sink, then the metal takes its colour
  float lum = dot(c, vec3(0.3, 0.6, 0.1));
  c *= clamp(pow(lum / 0.3, 0.55), 0.25, 1.6);
  c *= METAL / vec3(0.565, 0.578, 0.597);
  o = vec4(c, length(EYE - p));
}
`;

export const DEPTH_FS = `
out vec4 o;
void main() {
  o = vec4(0.0);
}
`;

// SKIN
// curved patch per triangle, pushed out of the cubes after tessellation
export const SKIN_VS = `
${BOXES}
${BALLS}
uniform mat4 uViewProj;
uniform mat4 uBody;
invariant gl_Position;
uniform sampler2D uPosT;
uniform sampler2D uNrmT;
uniform sampler2D uDirT;
uniform sampler2D uRestT;
in vec2 aBary;
in uvec3 aTri;
out vec3 vP;
out vec3 vN;
out vec3 vLay;
out vec3 vRest;
out vec3 vDir;
out float vNm;
out float vLam;
out float vShade;
ivec2 tx(uint i) {
  return ivec2(int(i & 127u), int(i >> 7u));
}
vec3 lift(vec3 p, vec3 c, vec3 n) {
  return p - dot(p - c, n) * n;
}
void main() {
  ivec2 ia = tx(aTri.x);
  ivec2 ib = tx(aTri.y);
  ivec2 ic = tx(aTri.z);
  vec3 w = vec3(1.0 - aBary.x - aBary.y, aBary);
  vec4 pa = texelFetch(uPosT, ia, 0);
  vec4 pb = texelFetch(uPosT, ib, 0);
  vec4 pc = texelFetch(uPosT, ic, 0);
  vec4 na = texelFetch(uNrmT, ia, 0);
  vec4 nb = texelFetch(uNrmT, ib, 0);
  vec4 nc = texelFetch(uNrmT, ic, 0);
  vec4 p = pa * w.x + pb * w.y + pc * w.z;
  na.xyz = normalize(na.xyz);
  nb.xyz = normalize(nb.xyz);
  nc.xyz = normalize(nc.xyz);
  vec4 n = na * w.x + nb * w.y + nc * w.z;
  vec4 da = texelFetch(uDirT, ia, 0);
  vec4 db = texelFetch(uDirT, ib, 0);
  vec4 dc = texelFetch(uDirT, ic, 0);
  ivec3 pair = ivec3(floor(vec3(da.w, db.w, dc.w)));
  da.w -= float(pair.x);
  db.w -= float(pair.y);
  dc.w -= float(pair.z);
  vec4 d = da * w.x + db * w.y + dc * w.z;
  ivec3 one = (pair & 15) - 1;
  ivec3 two = (pair >> 4) - 1;
  int hit = max(one.x, max(one.y, one.z));
  int more = max(two.x, max(two.y, two.z));
  if (more < 0) more = min(one.x, min(one.y, one.z));
  if (more == hit) more = -1;
  vRest = texelFetch(uRestT, ia, 0).xyz * w.x + texelFetch(uRestT, ib, 0).xyz * w.y + texelFetch(uRestT, ic, 0).xyz * w.z;
  vec3 q = lift(p.xyz, pa.xyz, na.xyz) * w.x + lift(p.xyz, pb.xyz, nb.xyz) * w.y + lift(p.xyz, pc.xyz, nc.xyz) * w.z;
  vec3 b = mix(p.xyz, q, 0.75);
  vec3 N = normalize(n.xyz);
  vec3 lay = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    int i = k == 0 ? hit : more;
    if (i < 0) continue;
    vec3 bn;
    float g = box(i, b, bn) - ${SKIN_GAP.toFixed(4)};
    lay += bn * exp(-max(g, 0.0) * 60.0);
    float lam = step(0.0, 0.06 - abs(g)) * smoothstep(0.45, 0.9, d.w);
    b -= bn * (g < 0.0 ? g : g * lam);
  }
  vN = mat3(uBody) * N;
  vLay = mat3(uBody) * normalize(lay + N * 1e-4);
  vec4 wp = uBody * vec4(b, 1.0);
  vP = wp.xyz;
  vDir = mat3(uBody) * d.xyz;
  vNm = n.w;
  vLam = d.w;
  gl_Position = uViewProj * wp;
#ifdef LIT
  vShade = shade(b, transpose(mat3(uBody)) * vec3(-0.465, 0.713, 0.527), -1);
#endif
}
`;

export const SKIN_FS = `
${LOOK}
${STUDIO}
#ifdef NEAR
${TONE}
uniform sampler2D uGrab;
uniform sampler2D uHaze;
uniform vec2 uInvRes;
#else
uniform sampler2D uPeel;
#endif
uniform sampler2D uLut;
uniform sampler3D uNoise;
uniform mat4 uBody;
uniform vec3 uDrain;
uniform float uPxUnit;
in vec3 vP;
in vec3 vN;
in vec3 vLay;
in vec3 vRest;
in vec3 vDir;
in float vNm;
in float vLam;
in float vShade;
out vec4 o;
const float WEDGE = 0.07;
const float IOR = ${FILM_N.toFixed(3)};
float streak(vec3 p, vec3 d) {
  float s = texture(uNoise, p).r;
  s += texture(uNoise, p + d).r;
  s += texture(uNoise, p - d).r;
  return s / 3.0;
}
void main() {
#ifdef FAR
  float first = texelFetch(uPeel, ivec2(gl_FragCoord.xy), 0).r;
  if (gl_FragCoord.z < first + 0.0006) discard;
#endif
  vec3 toEye = EYE - vP;
  float dist = length(toEye);
  vec3 v = toEye / dist;
  vec3 n = normalize(vN);
  float lam = smoothstep(0.12, 0.8, vLam);
  vec3 lay = normalize(vLay);
  n = normalize(mix(n, lay, lam * smoothstep(0.1, 0.6, dot(n, lay))));
  float free = 1.0 - lam;
  vec3 base = n;

  // WRINKLES
  // fine pleats along the pull, deeper where the skin has gone slack
  float an = min(1.0, length(vDir));
  vec3 dir = vDir / max(an, 1e-4);
  vec3 dB = transpose(mat3(uBody)) * dir;
  float slack = smoothstep(1600.0, 2000.0, vNm);
  float amp = (0.25 * slack + 0.4 * smoothstep(0.25, 0.9, an)) * mix(0.12, 1.0, free);
  amp *= mix(0.15, 1.0, smoothstep(80.0, 420.0, vNm));
  if (amp > 0.01) {
    vec3 across = normalize(cross(n, dir) + 1e-5);
    vec3 aB = transpose(mat3(uBody)) * across;
    vec3 wp = vRest * 1.9;
    vec3 run = dB * 0.045;
    float h1 = streak(wp + aB * 0.006, run);
    float h0 = streak(wp - aB * 0.006, run);
    n = normalize(n - across * (h1 - h0) * 2.2 * amp);
  }
  vec3 sway = texture(uNoise, vRest * 0.26 + uDrain * 0.4).xyz - 0.5;
  n = normalize(n + (sway - n * dot(sway, n)) * mix(0.07, 0.11, lam));
  bool front = dot(n, v) > 0.0;
  vec3 nf = front ? n : -n;

  // THICKNESS
  // marbled by slow drainage
  vec3 warp = texture(uNoise, vRest * 0.10 + uDrain * 0.5).xyz - 0.5;
  float m1 = texture(uNoise, vRest * 0.17 + warp * 0.22 + uDrain).g - 0.5;
  float m2 = texture(uNoise, vRest * 0.5 + warp * 0.55 + m1 * 0.3 + uDrain * 1.6).b - 0.5;
  float nm = vNm * (1.0 + (m1 * 0.8 + m2 * 0.32) * mix(1.0, mix(0.5, 0.95, lam), smoothstep(500.0, 1400.0, vNm))) * (1.0 - (WEDGE + 0.1 * lam) * vP.y);
  float cv = clamp(dot(nf, v), 0.02, 1.0);
  float ct = sqrt(1.0 - (1.0 - cv * cv) / (IOR * IOR));
  float rs = (cv - IOR * ct) / (cv + IOR * ct);
  float rp = (IOR * cv - ct) / (IOR * cv + ct);
  float rf = 0.5 * (rs * rs + rp * rp);
  // HOLD
  // thin film lingers in the colours before it turns silver
  float hue = SHIFT * (nm < HOLD_NM ? HOLD_NM * pow(max(nm, 0.0) / HOLD_NM, HOLD) : nm);
  hue *= mix(0.3, 1.0, smoothstep(8.0, 36.0, nm));
  vec3 C = texture(uLut, vec2(hue * ct / ${LUT_NM.toFixed(1)}, 0.5)).rgb;
  C = max(mix(vec3(dot(C, vec3(0.2126, 0.7152, 0.0722))), C, RAINBOW), 0.0);
  vec3 R = 4.0 * rf * C / ((1.0 - rf) * (1.0 - rf) + 4.0 * rf * C);
  float milk = smoothstep(300.0, 1400.0, nm);
  float bendy = length(fwidth(base)) * uPxUnit / dist;
  float fuzz = 0.1 + min(0.3, bendy * 0.02);
  vec3 e = studio(vP, reflect(-v, nf), fuzz, mix(1.0, 0.2, milk) * mix(0.5, 1.0, free));
  vec3 c = R * e * mix(0.72, 1.0, free);

  // PEARL
  float wrap = (0.5 + 0.5 * dot(n, KEY)) * mix(0.42, 1.0, vShade);
  float back = 0.5 + 0.5 * dot(nf, RIM);
  vec3 lit = vec3(1.0, 0.97, 0.94) * (0.02 + 4.4 * wrap * wrap * wrap * wrap) + vec3(0.5, 0.75, 1.0) * 1.0 * back * back * back;
  float path = min(7.0, 1.0 / (cv + 0.06));
  float body = 1.0 - exp(-0.013 * milk * mix(0.55, 1.0, free) * pow(path, 1.5));
  vec3 soft = studio(vP, reflect(-v, nf), 0.45, 0.3);
  vec3 nacre = mix(vec3(1.0), C * 1.9, 0.5);
  c += lit * body * nacre * 0.8 + soft * milk * rf * mix(vec3(1.0), C * 2.0, 0.65) * mix(0.12, 0.2, free);
  vec3 dye = mix(vec3(1.0), pow(SKIN, vec3(0.5 + path * 0.45)), SKIN_AMT * mix(0.25, 1.0, smoothstep(0.0, 700.0, nm)));
  c += lit * SKIN * SKIN_AMT * 0.05 * milk;
  vec3 T = dye * (1.0 - R) * (1.0 - body);

#ifdef NEAR
  vec2 uv = gl_FragCoord.xy * uInvRes;
  vec3 bend = n - base;
  vec2 off = bend.xy * 0.02 * (0.3 + milk);
  uv += off;
  vec4 g = texture(uGrab, uv);
  float depth = clamp((g.a - dist) * 1.4, 0.0, 1.0);
  float lod = 1.7 * milk * depth;
  vec3 hz = textureLod(uHaze, uv, lod).rgb;
  vec3 hz2 = textureLod(uHaze, uv + vec2(1.5, -0.7) * uInvRes * exp2(lod), lod).rgb;
  vec3 hz3 = textureLod(uHaze, uv + vec2(-1.1, 1.3) * uInvRes * exp2(lod), lod).rgb;
  vec3 through = mix(g.rgb, (hz + hz2 + hz3) / 3.0, smoothstep(0.2, 1.4, lod));
  c += through * T;
  o = vec4(srgb(tone(c)), 1.0);
#else
  o = vec4(c, 1.0 - dot(T, vec3(0.3333)));
#endif
}
`;

// SCREEN
export const QUAD_VS = `
out vec2 vUv;
void main() {
  vUv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
}
`;

export const BACK_FS = `
${LOOK}
out vec4 o;
void main() {
  float m = max(BG.r, max(BG.g, BG.b));
  float t = (sqrt(1.0 + 0.4 * m) - 1.0) / 0.2;
  o = vec4(BG / max(m, 1e-5) * t / (1.0 - 0.82 * t) / 1.15, 12.0);
}
`;

export const COPY_FS = `
uniform sampler2D uGrab;
in vec2 vUv;
out vec4 o;
void main() {
  o = texture(uGrab, vUv);
}
`;

export const RESOLVE_FS = `
${TONE}
uniform sampler2D uGrab;
uniform float uSS;
in vec2 vUv;
out vec4 o;
void main() {
  vec3 c = vec3(0.0);
  if (uSS > 1.5) {
    ivec2 p = ivec2(gl_FragCoord.xy) * 2;
    for (int y = 0; y < 2; y++)
      for (int x = 0; x < 2; x++) c += tone(texelFetch(uGrab, p + ivec2(x, y), 0).rgb);
    c *= 0.25;
  } else c = tone(texture(uGrab, vUv).rgb);
  o = vec4(srgb(c), 1.0);
}
`;
