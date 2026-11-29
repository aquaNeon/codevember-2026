import { COMB, GLOW, GRADE } from "./comb";

const f = (n: number) => n.toFixed(5);

export const COMMON = `
precision highp float;
precision highp int;

uniform vec3  uLight;
uniform float uEdgeY;
uniform float uTall;
uniform vec3  uLift;
uniform vec3  cameraPosition;

const float H     = 0.8660254;
const float TAU   = 6.2831853;
const float D     = ${f(COMB.depth)};
const float W0    = ${f(COMB.wall)};
const float RB    = ${f(COMB.bead)};
const float PIT   = ${f(COMB.pit)};
const float TILT  = ${f(COMB.tilt)};
const float ARC   = ${f(COMB.arc)};
const float ARC_X = ${f(COMB.arcX)};
const float LS    = ${f(GLOW.spread)};
const float GAIN  = ${f(GLOW.gain)};
const float EDGE  = ${f(COMB.edge)};
const float SOFT  = ${f(COMB.soft)};
const vec2  WIDE  = vec2(${f(GLOW.wide[0])}, ${f(GLOW.wide[1])});

const vec3 A_WAX   = vec3(0.30, 0.88, 2.35);
const vec3 A_FRESH = vec3(0.20, 0.62, 1.90);
const vec3 A_HONEY = vec3(0.17, 0.78, 2.70);
const vec3 LCOL    = vec3(1.00, 0.80, 0.52);
const vec3 KEY     = vec3(0.55, 0.44, 0.32);
const vec3 FRONT   = vec3(-0.459, 0.619, 0.638);

// EDGE
float edgeY(float x) {
  float d = x - ARC_X;
  return uEdgeY + ARC * d * d * (1.0 + uTall * 0.8) + 0.16 * sin(x * 0.9 + 1.0) + 0.06 * sin(x * 2.3 + 0.4);
}
float edgeAt(vec2 p) { return (p.y - edgeY(p.x)) / H; }
float floorZ(float e) { float s = 1.0 - smoothstep(0.0, 2.2, e); return mix(-D, -D * 0.62, s * s); }
float freshOf(float e) { return 1.0 - smoothstep(0.3, 3.2, e); }

// LAMP
// one broad fixed glow, the pointer only lifts it a little
vec3 lamp(vec3 p) {
  vec2 w = (uLight.xy - p.xy) / WIDE;
  float q = dot(w, w);
  vec2 l = uLift.xy - p.xy;
  vec3 fall = exp(-vec3(0.0, 0.16, 0.5) * min(q, 3.0) * 0.6);
  return LCOL * fall * GAIN * (0.06 + 0.6 * exp(-q) + uLift.z * exp(-dot(l, l) / (LS * LS * 0.8)));
}
`;

export const NOISE = `
float hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x),
             mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 env(vec3 r) {
  vec3 k = normalize(vec3(-0.25, 0.42, 1.0));
  float c = max(dot(r, k), 0.0);
  vec3 u = normalize(cross(k, vec3(0.0, 0.0, 1.0)));
  vec3 v = cross(u, k);
  vec2 q = vec2(dot(r, u), dot(r, v)) / max(c, 1e-2);
  float win = exp(-pow(abs(q.x) / 0.42, 4.0) - pow(abs(q.y) / 0.3, 4.0));
  return KEY * vec3(1.0, 0.78, 0.5) * (win * 1.3 + 0.3 * c * c) + vec3(0.03, 0.017, 0.008);
}
`;

export const CELL_VS = `
uniform mat4  modelMatrix;
uniform mat4  viewMatrix;
uniform mat4  projectionMatrix;

in vec3 position;
in vec4 aA;
in vec4 aC0;
in vec4 aC1;
in vec4 aC2;
in vec4 aK;
in vec4 aJ0;
in vec4 aJ1;

flat out vec4 vK;
flat out vec4 vState;

// CELL
vec2 corner(int j) {
  j = j > 5 ? j - 6 : j;
  if (j == 0) return aC0.xy;
  if (j == 1) return aC0.zw;
  if (j == 2) return aC1.xy;
  if (j == 3) return aC1.zw;
  return j == 4 ? aC2.xy : aC2.zw;
}
vec2 rimPoint() {
  int j = int(position.x);
  return mix(corner(j), corner(j + 1), fract(position.x) * 1.0000001);
}
// INSET
// p-norm of the six wall distances, p sets corner roundness
float inset(vec2 u, float w, float p, out vec2 g) {
  float s = 0.0;
  g = vec2(0.0);
  for (int j = 0; j < 6; j++) {
    vec2 a = corner(j);
    vec2 e = corner(j + 1) - a;
    vec2 n = normalize(vec2(e.y, -e.x));
    float d = dot(a, n) - w;
    float x = max(dot(u, n), 0.0) / d;
    float q = pow(x + 1e-5, p - 1.0);
    s += q * x;
    g += q * n / d;
  }
  g = normalize(g);
  return pow(s, -1.0 / p);
}
float halfWall(float up, float young) {
  float th = position.x * TAU / 6.0;
  float wob = 1.0 + SOFT * (0.6 + 0.16 * sin(th * 2.0 + aK.y * 20.0) + 0.1 * sin(th * 5.0 + aK.z * 20.0));
  return W0 * wob * (1.0 + 0.5 * (1.0 - up) + 0.35 * smoothstep(0.86, 1.0, up) + 0.35 * young);
}
float roundness(float up) { return mix(9.0, 14.0, smoothstep(0.0, 0.9, up)) * mix(1.0, 0.62, SOFT); }
float overfull() { return step(0.45, fract(aK.z * 7.3)) * step(0.35, aK.w) * step(aK.x, 0.85); }

// GROWTH
// walls rise per lattice corner, so both sides of a wall agree
float cornerAge(int j) {
  j = j > 5 ? j - 6 : j;
  float o = j == 0 ? aJ0.x : j == 1 ? aJ0.y : j == 2 ? aJ0.z : j == 3 ? aJ0.w : j == 4 ? aJ1.x : aJ1.y;
  return edgeAt(aA.xy + corner(j) + modelMatrix[3].xy) + o;
}
float ease5(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}
float rise(int j) { return ease5(0.35, 2.55, cornerAge(j)); }
float spreadOf(float a) { return ease5(0.5, 1.95, a); }
float wallRise() {
  int j = int(position.x);
  float s = fract(position.x);
  float a = rise(j), b = rise(j + 1);
  float h = mix(a, b, s);
  float m = max(a, b);
  float hw = max(0.0, h - 0.9 * s * (1.0 - s) * m * (1.0 - m) - 0.02) / 0.98;
  // TOE
  return hw * hw / (hw + 0.1) * 1.1;
}
float lowest() {
  float h = 1.0;
  for (int j = 0; j < 6; j++) h = min(h, rise(j));
  return h;
}
// SPREAD
// from the top corner, once both cells above have closed
float over(vec2 d, float o) {
  float a = edgeAt(aA.xy + corner(1) + d + modelMatrix[3].xy) + o;
  return smoothstep(0.75, 1.0, spreadOf(a));
}
float spread() {
  return spreadOf(cornerAge(1)) * over(vec2(0.5, H), aJ1.z) * over(vec2(-0.5, H), aJ1.w);
}

// STATE
// x fill level z, y cap amount, z honey density, w spread
vec4 state(float a) {
  float start = 2.15 + aK.y * 0.6;
  float full = aK.x < 0.5 ? 0.45 + 0.4 * aK.w : 0.88;
  float fl = aK.x < 0.17 ? 0.0 : full * smoothstep(start, start + 0.9, a);
  float cap = aK.x < 0.5 ? 0.0 : clamp((a - start - 0.75) / 2.1, 0.0, 1.0);
  float dens = mix(0.4, 2.3, aK.w * aK.w) + 0.12 * max(a - 2.0, 0.0);
  float z = min(-D - PIT + (D + PIT) * fl, -D + D * lowest() - 0.12);
  return vec4(fl > 0.001 ? z : -90.0, cap, dens, spread());
}
vec4 place(vec3 p, out vec3 w) {
  w = (modelMatrix * vec4(p + vec3(0.0, TILT * p.z, 0.0), 1.0)).xyz;
  return projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

// BACKGROUND
export const BACK_VS = `
${COMMON}
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
in vec3 position;
out vec3 vP;
void main() {
  vP = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;

export const BACK_FS = `
${COMMON}
in vec3 vP;
out vec4 outColor;
void main() {
  vec2 m = (vP.xy - uLight.xy) / 3.2;
  float r2 = dot(m, m);
  vec3 halo = LCOL * GAIN * vec3(1.0, 0.42, 0.13) * (0.085 * exp(-r2 / 1.8) + 0.02 * exp(-r2 / 6.0));
  outColor = vec4(halo + vec3(0.0042, 0.0022, 0.0011), 1.0);
}`;

// POST
export const QUAD_VS = `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

export const DOWN_FS = `
precision highp float;
uniform sampler2D uTex;
uniform vec2      uTexel;
uniform float     uKnee;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 4.0;
  c += texture(uTex, vUv + uTexel).rgb;
  c += texture(uTex, vUv - uTexel).rgb;
  c += texture(uTex, vUv + vec2(uTexel.x, -uTexel.y)).rgb;
  c += texture(uTex, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
  c /= 8.0;
  float l = max(c.r, max(c.g, c.b));
  c *= mix(1.0, smoothstep(0.12, 0.9, l), uKnee);
  outColor = vec4(min(c, 4.0), 1.0);
}`;

export const UP_FS = `
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uAdd;
uniform vec2      uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uTex, vUv + vec2(uTexel.x, 0.0) * 2.0).rgb;
  c += texture(uTex, vUv - vec2(uTexel.x, 0.0) * 2.0).rgb;
  c += texture(uTex, vUv + vec2(0.0, uTexel.y) * 2.0).rgb;
  c += texture(uTex, vUv - vec2(0.0, uTexel.y) * 2.0).rgb;
  c += 2.0 * (texture(uTex, vUv + uTexel).rgb + texture(uTex, vUv - uTexel).rgb);
  c += 2.0 * (texture(uTex, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture(uTex, vUv + vec2(-uTexel.x, uTexel.y)).rgb);
  outColor = vec4(c / 12.0 * 0.75 + texture(uAdd, vUv).rgb * 0.5, 1.0);
}`;

export const FINAL_FS = `
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uBloom;
uniform sampler2D uRays;
uniform vec2      uLampUv;
uniform vec2      uAspect;
in vec2 vUv;
out vec4 outColor;

const int  TAPS = 20;
const vec4 MIX  = vec4(${f(GRADE.bloom)}, ${f(GRADE.shafts)}, ${f(GRADE.vignette)}, ${f(GRADE.crush)});

void main() {
  vec3 col = texture(uTex, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb;
  // SHAFTS
  // radial blur away from the lamp
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 st = (uLampUv - vUv) * (0.62 / float(TAPS));
  vec2 p = vUv + st * jit;
  vec3 rays = vec3(0.0);
  float w = 1.0, ws = 0.0;
  for (int i = 0; i < TAPS; i++) {
    rays += texture(uRays, p).rgb * w;
    ws += w;
    w *= 0.93;
    p += st;
  }
  rays /= ws;
  col += bloom * MIX.x * vec3(1.0, 0.82, 0.6) + rays * MIX.y * vec3(1.0, 0.7, 0.42);
  float pk = max(col.r, max(col.g, col.b));
  col *= mix(1.0, 1.2 / max(pk, 1e-3), smoothstep(1.2, 2.6, pk) * 0.6);

  // CEILING
  col *= mix(1.0, 0.98 / max(pk, 1e-3), smoothstep(0.7, 1.7, pk) * 0.8);

  // GRADE
  vec2 q = (vUv - 0.5) * uAspect;
  col *= 1.0 - MIX.z * smoothstep(0.35, 1.55, length(q * vec2(0.8, 1.0) * 2.0));
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col *= mix(vec3(1.0, 0.7, 0.48), vec3(1.0), smoothstep(0.0, 0.35, lum));
  col = mix(col, col * smoothstep(0.0, 0.22, lum), MIX.w);
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  float dith = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  outColor = vec4(col + (dith - 0.5) / 255.0, 1.0);
}`;
