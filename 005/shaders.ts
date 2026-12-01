import { CUBE_FS, FAST_NOISE, NOISE } from "./rock";

export const TOUCHES = 6;
export const EARLY_S = 3.8;
export const OWN_MAX_S = 30;

export const QUAD_VS = `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// CANOPY
// moss thickness, age, room, rock height
export const CANOPY_FS = `
${NOISE}
${CUBE_FS}
uniform samplerCube uField;
uniform samplerCube uBase;
uniform samplerCube uCushion;
uniform float uNow;
uniform vec2 uPivot;
uniform float uWash;
out vec4 outColor;
void main() {
  vec3 p = cubeDir();
  vec3 w = vn3(p * 11.0);
  vec4 base = textureLod(uBase, p, 0.0);
  vec4 cu = textureLod(uCushion, p, 0.0);
  vec4 f = textureLod(uField, p + 0.022 * w, 0.0);
  float n = vn(p * 26.0);
  float ragged = 0.7 * vn(p * 5.5 + 2.0) + 0.5 * w.x + 0.4 * n;
  vec2 age = uNow - f.rb;
  if (uNow < uPivot.x && f.b < uPivot.x) {
    age.y = (min(uPivot.x - f.b, ${OWN_MAX_S.toFixed(1)}) + ${EARLY_S}) * uPivot.y - ${EARLY_S};
  }
  age.y += 1.3 * smoothstep(-0.5, 0.2, age.y);
  age += ragged * vec2(1.0, 0.4);
  vec2 lim = vec2(base.g, f.g * (1.0 + 0.25 * n));
  lim = smoothstep(0.15, 0.88, lim + vec2(0.12 * w.y + 0.1 * n));
  float wash = smoothstep(-0.12, 0.2, uWash - p.y + 0.16 * vn(vec3(p.x * 7.0, p.y * 1.2, p.z * 7.0)) + 0.06 * n);
  vec2 at = clamp(age, -6.0, 60.0);
  vec2 late = 2.5 * (1.0 - lim) + 50.0 * (1.0 - smoothstep(0.0, 0.15, lim));
  vec2 room = lim * smoothstep(-0.8, 3.4, at) * wash;
  vec2 swell = smoothstep(1.0, 13.0, at) * smoothstep(0.1, 1.0, lim) * wash;
  vec2 deep = lim * smoothstep(0.0, 6.0, at) * wash * (0.006 + 0.012 * cu.r + (0.02 + 0.125 * cu.r) * swell);
  float cover = max(room.x, room.y);
  float thick = max(deep.x, deep.y);
  float old = max(at.x - late.x, at.y - late.y);
  outColor = vec4(thick, max(old, -6.0), cover, base.r);
}
`;

// BUMP
// canopy normal and how open the sky is
export const BUMP_FS = `
${CUBE_FS}
uniform samplerCube uCanopy;
out vec4 outColor;
float H(vec3 p) { vec4 c = textureLod(uCanopy, p, 0.0); return c.x + c.w; }
void main() {
  vec3 p = cubeDir();
  vec3 t;
  vec3 b;
  basis(p, t, b);
  float e = 0.016;
  float h = H(p);
  float hx = H(p + t * e) - H(p - t * e);
  float hy = H(p + b * e) - H(p - b * e);
  vec3 n = normalize(p - (hx * t + hy * b) / (2.0 * e));
  float occ = 0.0;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996;
    float r = 0.03 + 0.04 * float(i % 4);
    occ += clamp((H(p + (cos(a) * t + sin(a) * b) * r) - h) / r, -0.2, 1.2);
  }
  outColor = vec4(n, clamp(1.0 - occ / 16.0 * 1.7, 0.0, 1.0));
}
`;

const COMMON = `
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 cameraPosition;
uniform samplerCube uCanopy;
uniform samplerCube uBump;
uniform samplerCube uCushion;
uniform mat4 uShadowMat;
`;

const LIGHT = `
uniform vec3 uKey;
uniform vec3 uRim;
uniform vec3 uSky;
uniform highp sampler2DShadow uShadow;
const vec3 KEY_COL = vec3(3.5, 3.2, 2.75);
const vec3 RIM_COL = vec3(1.0, 1.35, 1.85);
vec3 ambient(vec3 n) {
  float s = dot(n, uSky) * 0.5 + 0.5;
  return mix(vec3(0.085, 0.086, 0.092), vec3(0.23, 0.25, 0.28), s * s);
}
vec3 finish(vec3 c) {
  c *= 1.2;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;

const SHADOW = `
float shadow(vec3 s, float r) {
  const vec2 K[5] = vec2[5](vec2(0.0), vec2(0.9, 0.3), vec2(-0.3, 0.9), vec2(-0.9, -0.3), vec2(0.3, -0.9));
  float a = 0.0;
  for (int i = 0; i < 5; i++) a += texture(uShadow, vec3(s.xy + K[i] * r, s.z));
  return a * 0.2;
}
`;

// HULL
// rock displaced by most of the moss thickness
export const HULL_SINK = 0.62;
const HULL_VS = `
in vec3 position;
${COMMON}
vec3 hull(vec3 d, vec4 c) { return d * (1.0 + c.w + c.x * ${HULL_SINK}); }
`;

export const DEPTH_VS = `
${HULL_VS}
void main() {
  vec3 d = normalize(position);
  vec4 c = textureLod(uCanopy, d, 0.0);
  gl_Position = uShadowMat * vec4(d * (1.0 + c.w + c.x * 0.8), 1.0);
}
`;

export const DEPTH_FS = `
void main() {}
`;

export const ROCK_VS = `
${HULL_VS}
out vec3 vDir;
out vec3 vPos;
out vec3 vShadow;
void main() {
  vDir = normalize(position);
  vec4 c = textureLod(uCanopy, vDir, 0.0);
  vPos = hull(vDir, c);
  vec4 s = uShadowMat * vec4(vPos + textureLod(uBump, vDir, 0.0).xyz * 0.012, 1.0);
  vShadow = s.xyz * 0.5 + 0.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}
`;

export const ROCK_FS = `
${FAST_NOISE}
${COMMON}
${LIGHT}
${SHADOW}
uniform samplerCube uNormal;
uniform samplerCube uAlbedo;
in vec3 vDir;
in vec3 vPos;
in vec3 vShadow;
out vec4 outColor;
void main() {
  vec3 d = normalize(vDir);
  vec4 nt = texture(uNormal, d, -0.6);
  vec4 al = texture(uAlbedo, d, -0.6);
  vec4 c = textureLod(uCanopy, d, 0.0);
  vec4 b = textureLod(uBump, d, 0.0);
  float near = textureLod(uCanopy, d, 3.0).x;
  float close = textureLod(uCanopy, d, 1.6).x;
  vec3 n = normalize(nt.xyz * 2.0 - 1.0);
  vec3 alb = al.rgb * al.rgb;
  float wet = al.a;

  // GRIT
  vec3 g0 = TURN * vPos * 150.0;
  vec3 g1 = vPos * 310.0;
  float fade = clamp(1.6 - length(fwidth(d)) * 260.0, 0.0, 1.0);
  vec3 grit = vec3(vn(g0), vn(g0 + 9.0), vn(g0 - 13.0)) + 0.7 * vec3(vn(g1), vn(g1 + 9.0), vn(g1 - 13.0));
  n = normalize(n + grit * 0.2 * fade * (1.0 - 0.4 * wet));
  alb *= 1.0 + 0.32 * grit.x * fade;

  // FILM
  float film = smoothstep(0.0, 0.25, c.z) * smoothstep(-0.2, 0.6, 0.7 * grit.y + 0.5 * grit.z + 2.2 * c.z - 0.2);
  alb = mix(alb, vec3(0.026, 0.050, 0.008) * (0.8 + 2.5 * alb.g), 0.62 * film);

  // FRINGE
  // damp, dark stone where moss closes over it
  float lit = exp(-near * 26.0);
  wet = max(wet, smoothstep(0.004, 0.03, near));
  alb *= mix(0.5, 1.0, lit);
  float fl = smoothstep(0.004, 0.016, max(c.x, close * 0.9) + 0.003 * grit.y);
  alb = mix(alb, vec3(0.027, 0.035, 0.010) * (1.0 + 1.3 * grit.x), fl);
  n = normalize(mix(n, b.xyz, fl * 0.8));
  float ao = nt.a * mix(1.0, 0.35, fl) * mix(0.55, 1.0, lit);

  vec3 v = normalize(cameraPosition - vPos);
  float sh = shadow(vShadow, 0.0016) * mix(1.0, 0.5, fl) * mix(0.6, 1.0, lit);
  float nl = dot(n, uKey);
  nl = max(nl * 0.93 + 0.07, 0.0) * smoothstep(-0.25, 0.1, dot(normalize(mix(d, n, 0.4)), uKey));
  float rl = max(dot(n, uRim), 0.0);
  vec3 col = alb * (KEY_COL * nl * sh + RIM_COL * rl * ao + ambient(n) * ao * mix(0.35, 1.0, ao));

  // SHEEN
  n = normalize(mix(n, d, 0.6 * smoothstep(0.5, 0.1, dot(d, v))));
  float rough = mix(0.68, 0.4, wet);
  float a2 = rough * rough * rough * rough;
  vec3 hv = normalize(v + uKey);
  float nh = max(dot(n, hv), 0.0);
  float q = nh * nh * (a2 - 1.0) + 1.0;
  float fr = 0.04 + 0.96 * pow(1.0 - max(dot(hv, v), 0.0), 5.0);
  float sp = a2 / (12.6 * q * q * max(0.12, dot(n, v))) * fr;
  hv = normalize(v + uRim);
  nh = max(dot(n, hv), 0.0);
  q = nh * nh * (a2 - 1.0) + 1.0;
  fr = 0.04 + 0.96 * pow(1.0 - max(dot(hv, v), 0.0), 5.0);
  float sr = a2 / (12.6 * q * q * max(0.12, dot(n, v))) * fr;
  col += (1.0 - fl) * ao * (KEY_COL * min(sp, 1.5) * nl * sh + RIM_COL * min(sr, 0.5) * rl * ao);
  outColor = vec4(finish(col), 1.0);
}
`;

// SPRIG
// aLeaf: cos, sin of the azimuth, whorl height, side; aEdge: across, along
export const SPRIG_VS = `
in vec4 aLeaf;
in vec2 aEdge;
in vec4 aRoot;
in vec4 aRnd;
${COMMON}
uniform vec4 uTouch[${TOUCHES}];
uniform float uScale;
uniform vec3 uKey;
out vec3 vPos;
out vec3 vN;
out vec3 vCol;
out vec3 vThin;
out vec4 vLit;
out vec3 vShadow;
out float vMid;

void main() {
  vec3 d = aRoot.xyz;
  float rnd = aRoot.w;
  vec4 c = textureLod(uCanopy, d, 0.0);
  float born = smoothstep(rnd * 0.62, rnd * 0.62 + 0.3, c.z);
  born *= smoothstep(-0.7, 2.6, c.y - 1.4 * fract(rnd * 17.0 + aRnd.x));
  if (born < 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 b = textureLod(uBump, d, 0.0);
  vec4 cu = textureLod(uCushion, d, 0.0);
  float ripe = smoothstep(1.0, 12.0, c.y);
  float feather = step(0.7, cu.b);
  float pin = step(cu.b, 0.3);

  // BEND
  vec3 push = vec3(0.0);
  float flat_ = 0.0;
  for (int i = 0; i < ${TOUCHES}; i++) {
    vec3 q = d - uTouch[i].xyz;
    float g = exp(-dot(q, q) * 48.0) * uTouch[i].w;
    push += q * (g * 17.0);
    flat_ += g;
  }
  flat_ = clamp(flat_, -0.5, 1.0);
  push /= max(1.0, length(push) * 0.7);

  // FRAME
  vec3 n = normalize(mix(b.xyz, d, 0.25) + vec3(0.0, 0.12, 0.0));
  vec3 ref = abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0);
  vec3 t0 = normalize(cross(n, ref));
  vec3 b0 = cross(n, t0);
  float yaw = aRnd.x * 6.2831853;
  vec3 tx = cos(yaw) * t0 + sin(yaw) * b0;
  float lean = mix(0.12, 0.36, aRnd.y) + feather * 0.75;
  vec3 up = normalize(n + tx * lean * mix(1.4, 1.0, ripe) + push);
  tx = normalize(tx - up * dot(tx, up));
  vec3 ty = cross(up, tx);

  // SHAPE
  // the stem rises first, then the leaves lengthen and open
  float rise = smoothstep(0.0, 0.75, born);
  float blow = smoothstep(0.1, 1.0, born);
  float tall = (0.72 + 0.48 * aRnd.z) * mix(0.5, 1.0, ripe) * rise * uScale;
  float stem = mix(mix(0.026, 0.018, pin), 0.038, feather) * tall * (1.0 - 0.45 * flat_);
  float t = aLeaf.z;
  vec2 az = aLeaf.xy;
  float star = mix(mix(1.2, 0.95, pin), 0.3, t * t);
  float blade = mix(1.0, 0.7, t);
  if (feather > 0.5) {
    az = vec2(0.25, aLeaf.w * 0.968);
    star = mix(1.0, 0.6, t);
    blade = sin(3.1416 * (0.12 + 0.84 * t)) * 0.8;
  }
  star *= mix(0.65, 1.0, ripe) * mix(0.12, 1.0, blow);
  float len = 0.0205 * blade * (0.8 + 0.4 * fract(aRnd.w * 7.0 + t * 5.3)) * mix(0.75, 1.0, ripe) * mix(0.35 * rise, 1.0, blow) * uScale;
  float v = aEdge.y;
  float curl = mix(0.75, 0.35, t) * mix(0.2, 1.0, blow);
  float th = star + curl * v * 0.55;
  vec3 rad = az.x * tx + az.y * ty;
  vec3 tan_ = cross(up, rad);
  float sth = sin(th);
  float cth = cos(th);
  vec3 arch = tx * (feather * 0.55 * t * t * stem);
  float wide = mix(mix(0.00265, 0.0024, pin), 0.0018, feather) * (0.75 + 0.4 * blade) * mix(0.8, 1.0, ripe) * mix(0.4 * rise, 1.0, blow) * uScale;
  vec3 base = d * (1.0 + c.w + c.x * (0.68 - 0.14 * flat_) - 0.01);
  float sag = mix(1.0, 0.82, feather);
  vec3 leafDir = sth * rad + cth * up;
  vec3 p = base + up * (stem * t * sag) + arch + leafDir * (len * v) + tan_ * (aEdge.x * wide);
  vec3 face = normalize(cth * rad - sth * up) * -1.0;
  vN = normalize(face + tan_ * (aEdge.x * 0.75) + leafDir * 0.15);

  // DEPTH
  // path the key takes through the canopy above this point
  float top = 0.046 * mix(0.5, 1.0, ripe) * uScale;
  float hgt = dot(p - base, n);
  float deep = max(0.0, top * 0.92 - hgt) / top;
  float mu = max(dot(b.xyz, uKey) + 0.12, 0.10);
  float key = exp(-mix(2.1, 1.1, feather) * deep / mu);
  float sky = exp(-2.2 * deep) * b.w;
  float rimOpen = exp(-1.6 * deep);

  // COLOUR
  float hue = clamp(cu.g + 0.22 * (aRnd.z - 0.5), 0.0, 1.0);
  vec3 deepC = mix(vec3(0.022, 0.044, 0.008), vec3(0.040, 0.050, 0.007), hue);
  vec3 tipC = mix(vec3(0.075, 0.170, 0.030), vec3(0.165, 0.285, 0.028), smoothstep(0.12, 0.36, hue));
  tipC = mix(tipC, vec3(0.270, 0.320, 0.032), smoothstep(0.36, 0.58, hue));
  tipC = mix(tipC, vec3(0.205, 0.232, 0.036), smoothstep(0.62, 0.76, hue));
  tipC = mix(tipC, vec3(0.330, 0.245, 0.040), smoothstep(0.82, 0.94, hue) * ripe);
  tipC = mix(vec3(0.290, 0.390, 0.050), tipC, ripe * 0.85 + 0.15 * aRnd.y);
  tipC = mix(tipC, vec3(0.260, 0.330, 0.120), pin * 0.6);
  float gold = step(0.93, aRnd.w) * ripe;
  tipC = mix(tipC, vec3(0.300, 0.235, 0.045), gold * 0.8);
  float grow = clamp(t * 0.75 + v * 0.38, 0.0, 1.0);
  vec3 col = mix(deepC, tipC, smoothstep(0.12, mix(1.0, 0.72, feather), grow));
  float old = smoothstep(0.35, 0.0, t) * step(0.45, fract(aRnd.w * 13.0)) * ripe;
  col = mix(col, vec3(0.085, 0.052, 0.020), old * 0.75);
  col *= 0.74 + 0.5 * fract(aRnd.y * 5.0 + aRnd.z);
  vCol = col;
  vThin = col * vec3(1.25, 1.35, 0.55) * mix(0.5, 1.25, v);
  vLit = vec4(key, sky, rimOpen, v);
  vMid = aEdge.x;
  vPos = p;
  vec4 s = uShadowMat * vec4(p + b.xyz * 0.02, 1.0);
  vShadow = s.xyz * 0.5 + 0.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const SPRIG_FS = `
${COMMON}
${LIGHT}
${SHADOW}
in vec3 vPos;
in vec3 vN;
in vec3 vCol;
in vec3 vThin;
in vec4 vLit;
in vec3 vShadow;
in float vMid;
out vec4 outColor;
void main() {
  vec3 v = normalize(cameraPosition - vPos);
  vec3 n = normalize(vN);
  if (dot(n, v) < 0.0) n = -n;
  float sh = texture(uShadow, vShadow);
  float k = dot(n, uKey);
  float r = dot(n, uRim);
  float key = vLit.x * sh;
  vec3 col = vCol * KEY_COL * key * max(k * 0.85 + 0.15, 0.0);
  col += vThin * KEY_COL * key * max(-k, 0.0) * 0.95;
  col += vCol * RIM_COL * vLit.z * vLit.y * max(r, 0.0) * 1.1;
  col += vThin * RIM_COL * vLit.z * vLit.y * max(-r, 0.0) * 1.5;
  col += vCol * ambient(n) * vLit.y;

  // SHEEN
  vec3 hv = normalize(v + uKey);
  float g = pow(max(dot(n, hv), 0.0), 22.0);
  col += KEY_COL * vec3(0.8, 1.0, 0.6) * g * 0.035 * key;
  g = pow(max(dot(n, normalize(v + uRim)), 0.0), 10.0) * max(dot(normalize(vPos), uRim) + 0.15, 0.0);
  col += RIM_COL * vec3(0.8, 1.0, 0.75) * g * 0.16 * vLit.z * vLit.y;
  col *= 1.0 - 0.22 * smoothstep(0.35, 0.0, abs(vMid)) * (1.0 - vLit.w);
  outColor = vec4(finish(col), 1.0);
}
`;

// STALK
// aTube: cos, sin, along, part (0 seta, 1 capsule)
export const STALK_VS = `
in vec4 aTube;
in float aFat;
in vec4 aRoot;
in vec4 aRnd;
${COMMON}
uniform vec4 uTouch[${TOUCHES}];
uniform float uScale;
out vec3 vPos;
out vec3 vN;
out vec3 vCol;
out vec3 vShadow;
void main() {
  vec3 d = aRoot.xyz;
  vec4 c = textureLod(uCanopy, d, 0.0);
  float s = smoothstep(6.0 + 5.0 * aRoot.w, 12.0 + 6.0 * aRoot.w, c.y) * smoothstep(0.55, 0.8, c.z) * smoothstep(0.03, 0.07, c.x);
  vec4 cu = textureLod(uCushion, d, 0.0);
  s *= step(0.72, cu.a) * smoothstep(0.35, 0.6, cu.r) * step(aRnd.w, 0.6);
  if (s < 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 b = textureLod(uBump, d, 0.0);
  vec3 push = vec3(0.0);
  for (int i = 0; i < ${TOUCHES}; i++) {
    vec3 q = d - uTouch[i].xyz;
    push += q * (exp(-dot(q, q) * 60.0) * uTouch[i].w * 7.0);
  }
  vec3 n = normalize(mix(b.xyz, d, 0.4) + vec3(0.0, 0.35, 0.0));
  vec3 ref = abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0);
  vec3 t0 = normalize(cross(n, ref));
  vec3 b0 = cross(n, t0);
  float yaw = aRnd.x * 6.2831853;
  vec3 tx = cos(yaw) * t0 + sin(yaw) * b0;
  vec3 up = normalize(n + tx * 0.35 * aRnd.y + push);
  tx = normalize(tx - up * dot(tx, up));
  vec3 ty = cross(up, tx);
  float len = (0.07 + 0.05 * aRnd.z) * s * mix(1.0, uScale, 0.3);
  float u = aTube.z;
  vec3 base = d * (1.0 + c.w + c.x * 0.8);
  vec3 p;
  vec3 ax = up;
  if (aTube.w < 0.5) {
    p = base + up * len * u + tx * (0.018 * u * u * u);
  } else {
    vec3 hang = normalize(up * 0.25 + tx * 0.9 - vec3(0.0, 0.45, 0.0) * aRnd.w);
    p = base + up * len + tx * 0.018 + hang * (u * 0.019 * s * uScale);
    ax = hang;
  }
  vec3 sx = normalize(cross(ax, ty + 0.01));
  vec3 sy = cross(ax, sx);
  vec3 rad = sx * aTube.x + sy * aTube.y;
  p += rad * aFat * smoothstep(0.0, 0.5, s) * mix(1.0, 0.68 + 0.2 * aRnd.z, aTube.w);
  vN = rad;
  vCol = mix(vec3(0.21, 0.052, 0.018), vec3(0.27, 0.13, 0.035), u * (1.0 - aTube.w));
  if (aTube.w > 0.5) vCol = mix(vec3(0.135, 0.100, 0.024), vec3(0.120, 0.034, 0.014), smoothstep(0.3, 1.0, u) * 0.7 + 0.3 * aRnd.y);
  vCol *= mix(0.35, 1.0, smoothstep(0.0, 0.45, u + aTube.w));
  vPos = p;
  vec4 sd = uShadowMat * vec4(p + b.xyz * 0.02, 1.0);
  vShadow = sd.xyz * 0.5 + 0.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const STALK_FS = `
${COMMON}
${LIGHT}
in vec3 vPos;
in vec3 vN;
in vec3 vCol;
in vec3 vShadow;
out vec4 outColor;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vPos);
  float sh = texture(uShadow, vShadow);
  float k = max(dot(n, uKey) * 0.8 + 0.2, 0.0);
  vec3 col = vCol * (KEY_COL * k * sh + RIM_COL * max(dot(n, uRim), 0.0) + ambient(n));
  float g = pow(max(dot(n, normalize(v + uKey)), 0.0), 40.0);
  col += KEY_COL * g * 0.05 * sh;
  outColor = vec4(finish(col), 1.0);
}
`;

// DEW
// camera-facing beads shaded as small lenses
export const DEW_VS = `
in vec2 aCorner;
in vec4 aRoot;
in vec4 aRnd;
${COMMON}
uniform vec4 uTouch[${TOUCHES}];
uniform float uScale;
out vec2 vQ;
out vec3 vX;
out vec3 vY;
out vec3 vZ;
out vec3 vC;
out float vR;
out vec3 vShadow;
void main() {
  vec3 d = aRoot.xyz;
  vec4 c = textureLod(uCanopy, d, 0.0);
  float s = smoothstep(4.0 + 6.0 * aRoot.w, 9.0 + 9.0 * aRoot.w, c.y) * smoothstep(0.5, 0.8, c.z);
  if (s < 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 b = textureLod(uBump, d, 0.0);
  float r = mix(0.0032, 0.0095, aRnd.x * aRnd.x * aRnd.x) * s * mix(1.0, uScale, 0.5);
  vC = d * (1.0 + c.w + c.x * 0.72) + b.xyz * (0.012 + 0.012 * aRnd.y) * uScale;
  vZ = normalize(cameraPosition - vC);
  vX = normalize(cross(vec3(0, 1, 0), vZ));
  vY = cross(vZ, vX);
  vQ = aCorner * 1.1;
  vR = r;
  vec4 sd = uShadowMat * vec4(vC + b.xyz * 0.02, 1.0);
  vShadow = sd.xyz * 0.5 + 0.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(vC + (vX * vQ.x + vY * vQ.y) * r + vZ * r * 0.4, 1.0);
}
`;

export const DEW_FS = `
${COMMON}
${LIGHT}
in vec2 vQ;
in vec3 vX;
in vec3 vY;
in vec3 vZ;
in vec3 vC;
in float vR;
in vec3 vShadow;
out vec4 outColor;
void main() {
  float q = dot(vQ, vQ);
  float w = fwidth(q);
  float a = 1.0 - smoothstep(1.0 - w, 1.0, q);
  if (a < 0.03) discard;
  float z = sqrt(max(0.0, 1.0 - q));
  vec3 n = vX * vQ.x + vY * vQ.y + vZ * z;
  float sh = texture(uShadow, vShadow);
  vec3 thr = refract(-vZ, n, 0.75);
  float back = max(dot(thr, uKey), 0.0);
  float focus = pow(max(dot(-n, uKey) * 0.6 + 0.5 * z, 0.0), 2.5);
  vec3 col = vec3(0.034, 0.050, 0.012) * (0.4 + 1.2 * sh);
  col += vec3(0.26, 0.34, 0.06) * KEY_COL * focus * 0.5 * sh + back * 0.1;
  col *= mix(0.45, 1.0, smoothstep(0.0, 0.5, z));
  float f = 0.02 + 0.4 * pow(1.0 - z, 4.0);
  col += f * (ambient(n) * 1.5 + RIM_COL * max(dot(n, uRim), 0.0) * 0.3);
  float g = pow(max(dot(n, normalize(vZ + uKey)), 0.0), 110.0);
  col += KEY_COL * g * 6.0 * sh;
  g = pow(max(dot(n, normalize(vZ + uRim)), 0.0), 160.0);
  col += RIM_COL * g * 0.5;
  outColor = vec4(finish(col), a);
}
`;
