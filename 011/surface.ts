import { BOLT_AT, BORE_R, FACE, OXIDE, SHELL, STUDIO, TIMELINE } from "./glsl";

export const SHADE = `
uniform sampler2DShadow uShadow;
uniform mat4 uShadowMat;
uniform sampler2D uDetail;
uniform samplerCube uState;
uniform vec3 uEye;
float shadow(vec3 p) {
  vec3 k = (uShadowMat * vec4(p, 1.0)).xyz * 0.5 + 0.5;
  float px = 2.3 / float(textureSize(uShadow, 0).x);
  float s = 0.0;
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(float(i % 3) - 1.0, float(i / 3) - 1.0);
    o += 0.35 * vec2(o.y, -o.x);
    s += texture(uShadow, vec3(k.xy + o * px, k.z - 0.0009 * dot(o, o) * 0.5)) * (i == 4 ? 2.0 : 1.0);
  }
  return s * 0.1;
}
`;

// SKIN
// steel, stain, rust, wounds and salt at a point, shared by plates and bolts
export const SKIN = `
uniform samplerCube uSteel;
uniform sampler2D uFine;
struct Skin {
  Mat m;
  vec2 micro;
  vec2 pitted;
  vec2 brush;
  vec2 across;
  float ao;
  float spark;
};
Skin skin(Life o, vec4 f, vec4 g, vec4 b, vec2 q, vec3 c, float h0, float steep) {
  vec4 d1 = texture(uDetail, q * 1.5);
  vec4 d2 = texture(uDetail, q.yx * 5.5 + 0.37);
  float ha = textureLod(uState, c, 3.2).x;
  float hb = textureLod(uState, c, 5.0).x;
  float g0 = 0.6 * d1.g + 0.4 * d2.g;
  float gTh = 0.5 * g.b + 0.5 * g0;

  // RUST
  float cav = clamp((ha - h0) * 55.0, 0.0, 1.0);
  float a = o.a;
  Ox ox = oxide(a, gTh, g.g, d1.b * 0.5 + g.a * 0.5, o.rnd, cav);
  float cover = ox.cover;
  vec3 col = ox.col * (0.72 + 0.56 * g0);
  col *= mix(1.0, 0.65 + 0.6 * o.rnd, o.coat * ox.dark);

  // WOUND
  float la = max(o.born, 0.0);
  float fresh = mix(exp(-la / 5.0), 1.0, o.scar);
  float bare = smoothstep(0.44, 0.58, g.g * 0.6 + g0 * 0.4 + 0.1 * o.rnd) * exp(-la / 16.0);
  bare = mix(bare, smoothstep(0.25, 0.55, g0 * 0.5 + g.a * 0.5), o.scar);
  vec3 raw = mix(uFresh * 1.15, uBrown * 1.2, smoothstep(0.2, 0.75, g.g * 0.5 + g0 * 0.5 + (1.0 - fresh) * 0.35));
  raw = mix(raw, uFresh * (1.0 + 0.9 * g0), 0.75 * o.scar);
  float rim = 1.0 - smoothstep(0.0, 0.35, g.r);
  raw = mix(raw, uFresh * 1.25, rim * 0.7 * fresh);
  raw = mix(raw, vec3(0.045, 0.036, 0.034), smoothstep(0.55, 0.8, g.a * 0.5 + d2.b * 0.5) * 0.7);
  col = mix(col, raw, o.wound);
  cover *= 1.0 - o.wound * bare * 0.92 * (1.0 - o.thin);
  float hue = fract(o.ply * 0.618);
  col *= mix(1.0, 0.75 + 0.5 * hue, smoothstep(4.0, 16.0, a));
  col = mix(col, uFresh * 1.1, o.lip * 0.55);

  // STREAKS
  float run = max(uAge - f.y, 0.0);
  float streak = 1.0 - exp(-run / 4.5);
  streak *= (0.85 + 0.7 * uSalt) * (0.5 + 0.5 * smoothstep(0.2, 0.75, g.b * 0.35 + d1.g * 0.65));
  float runs = smoothstep(0.0, 1.15, streak * 1.45 - 0.55 * g0);
  vec3 wash = mix(mix(uOchre, uFresh, 0.5), uBrown, 0.35 + 0.5 * g.b);
  col = mix(col, wash * 0.75, clamp(streak, 0.0, 1.0) * 0.4 * (1.0 - o.wound));

  // PERFORATION
  // a rusted-through rim: fresh at the lip, dark just behind it
  col = mix(col, mix(uBrown * 0.7, vec3(0.04, 0.034, 0.032), g0), o.thin * 0.75);
  col = mix(col, uFresh * (0.8 + 0.6 * g0), smoothstep(0.75, 1.0, o.thin) * 0.75);
  cover = max(cover, max(o.thin, steep * o.coat));

  // SALT
  float sg = gTh * 0.6 + d2.b * 0.4;
  float salty = uSalt * 9.0 + 3.9 - 16.0 * (1.0 - g.g) - 14.0 * sg + cav * 3.0;
  float salt = smoothstep(0.0, 4.0, salty - 10.0 + 11.0 * sm01((uAge - 8.0) / 30.0)) * smoothstep(0.0, 4.0, a + run * 0.5);
  salt *= smoothstep(0.3, 0.75, d2.g * 0.6 + d1.b * 0.5) * (1.0 - o.wound * 0.5);
  col = mix(col, vec3(0.30, 0.275, 0.24) * (0.55 + 0.7 * g0), salt * 0.62);

  // STEEL
  // satin, long passes, wire brushing by the weld, turned rings by the bores
  vec4 k = texture(uSteel, c);
  vec2 bq = q + vec2(0.0, (g.g - 0.5) * 0.016);
  vec2 bd = abs(q) - ${BOLT_AT.toFixed(3)};
  float br = length(bd);
  float turned = smoothstep(0.246, 0.238, br);
  vec4 f1 = texture(uFine, bq * vec2(0.8, 1.7) + 0.13);
  vec4 f2 = texture(uFine, bq * vec2(0.27, 0.6) + 0.41);
  vec4 f3 = texture(uFine, q.yx * vec2(1.3, 2.1) + 0.29);
  vec4 f4 = texture(uFine, vec2(atan(bd.y, bd.x) * 0.32, br * 3.1));
  float line = 0.55 * f1.b + 0.2 * f2.b + 0.35 * f2.a;
  line = mix(line, 0.75 * f3.b + 0.2, k.a * 0.9);
  line = mix(line, 0.8 * f4.b + 0.1, turned);
  float heat = max(b.w, 0.0);
  float paint = max(-b.w, 0.0);
  vec3 tint = vec3(0.60, 0.605, 0.61) * (0.74 + 0.5 * line);
  tint *= mix(vec3(0.95, 0.985, 1.03), vec3(1.035, 1.0, 0.945), k.g);
  tint = mix(tint, vec3(0.24, 0.255, 0.275), k.b * 0.45);
  vec3 bands = mix(vec3(0.60, 0.555, 0.44), vec3(0.46, 0.36, 0.27), smoothstep(0.3, 0.5, heat));
  bands = mix(bands, vec3(0.27, 0.25, 0.36), smoothstep(0.52, 0.68, heat));
  bands = mix(bands, vec3(0.33, 0.40, 0.50), smoothstep(0.74, 0.9, heat));
  tint = mix(tint, bands * (0.85 + 0.3 * line), smoothstep(0.02, 0.3, heat) * 0.8);
  float film = clamp(ox.stain + streak * 0.9, 0.0, 1.0);
  float dull = (1.0 - exp(-uAge / 12.0)) * (0.75 + 0.25 * g.g);
  tint = mix(tint, tint * vec3(0.4, 0.38, 0.355) * (0.65 + 0.75 * gTh), dull);
  tint = mix(tint, tint * vec3(0.80, 0.46, 0.22), film);
  Skin s;
  s.m.tint = mix(tint, mix(vec3(0.30, 0.29, 0.28), vec3(0.62, 0.61, 0.6), o.scar), o.wound);
  s.m.rough = 0.12 + 0.2 * line + 0.2 * k.r + 0.14 * k.a + 0.16 * k.b + 0.2 * film + 0.55 * dull + 0.2 * o.wound; // change how dull old steel gets here
  s.m.metal = (1.0 - cover) * (1.0 - salt * 0.7) * (1.0 - 0.35 * film * (0.4 + 0.6 * g0)) * (1.0 - 0.62 * runs);
  s.m.metal *= 1.0 - 0.9 * paint;
  s.m.alb = mix(mix(wash * 0.62, vec3(0.018, 0.019, 0.021), paint), col, cover);
  s.m.glint = cover * ox.dark * (1.0 - o.wound * 0.5);
  float he = 0.0016;
  vec2 hair = vec2(
    texture(uFine, (q + vec2(he, 0.0)) * 0.93).r - texture(uFine, (q - vec2(he, 0.0)) * 0.93).r,
    texture(uFine, (q + vec2(0.0, he)) * 0.93).r - texture(uFine, (q - vec2(0.0, he)) * 0.93).r) * 0.11;
  hair += vec2(f1.g - f3.g, f3.g - f1.g) * 0.045;
  vec2 rad = bd * sign(q) / max(br, 1e-4);
  vec2 side = normalize(mix(vec2(0.0, 1.0), vec2(1.0, 0.12), k.a));
  s.across = mix(side, rad, turned);
  s.brush = (s.across * (line - 0.5) * 0.14 + hair) * (1.0 - o.wound) * (1.0 - 0.6 * dull);

  // BUMP
  float e = 0.0016;
  float bu = texture(uDetail, (q + vec2(e, 0.0)) * 5.5).g - texture(uDetail, (q - vec2(e, 0.0)) * 5.5).g;
  float bv = texture(uDetail, (q + vec2(0.0, e)) * 5.5).g - texture(uDetail, (q - vec2(0.0, e)) * 5.5).g;
  s.micro = vec2(bu, bv) * (0.45 + 0.7 * o.coat) * cover;
  s.pitted = vec2(bu, bv) * 0.4 * o.wound;
  float ao = 1.0 - clamp((ha - h0) * 16.0, 0.0, 0.5) - clamp((hb - h0) * 9.0, 0.0, 0.4);
  s.ao = clamp(ao, 0.12, 1.0) * mix(1.0, 0.25, o.crack);
  s.spark = pow(d2.a, 60.0) * 9.0 * smoothstep(0.3, 0.9, fract(d2.a * 37.0 + dot(uEye, vec3(2.0, 1.4, 1.1))));
  return s;
}
`;

const BORE_CUT = `length(abs(vQ) - ${BOLT_AT.toFixed(3)}) - ${BORE_R.toFixed(3)}`;

// LACE
// perforated skin: years past the local onset, frayed by the grain
const LACE = `
float lace(float onset, vec4 g, float wait) {
  return uAge - onset - 2.2 - wait - 5.5 * (g.a - 0.5) - 4.0 * (g.b - 0.5);
}
`;

export const CUBE_VS = `
in vec2 aQ;
uniform int uFace;
uniform samplerCube uState;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${FACE}
${SHELL}
out vec3 vC;
out vec2 vQ;
out vec3 vP;
void main() {
  vec3 c = onCube(uFace, aQ);
  vec3 n;
  vec3 hard;
  vec3 p = shell(c, n, hard);
  float h = textureLod(uState, c, 0.0).x;
  vC = c;
  vQ = aQ;
  vP = p + n * h;
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;

export const CUBE_FS = `
in vec3 vC;
in vec2 vQ;
in vec3 vP;
uniform int uFace;
uniform int uMarch;
uniform float uTexel;
${FACE}
${SHELL}
${TIMELINE}
${LACE}
${STUDIO}
${SHADE}
${OXIDE}
${SKIN}
out vec4 outColor;
void main() {
  vec3 c = vC;
  float bore = ${BORE_CUT};
  float keep = clamp(bore / max(fwidth(bore), 1e-5) + 0.5, 0.0, 1.0);
  if (keep < 0.02) discard;
  vec3 U = FU[uFace];
  vec3 V = FV[uFace];
  vec4 f = texture(uFields, c);
  vec4 g = texture(uGrain, c);
  vec4 b = texture(uBase, c);
  float gone = lace(b.z, g, 0.0);
  keep *= clamp(0.5 - gone / max(fwidth(gone), 1e-4), 0.0, 1.0);
  if (keep < 0.02) discard;
  int id = plateAt(c);
  vec4 pl = texelFetch(uPlates, ivec2(id, uFace), 0);
  Life o = live(c, f, g, b, pl);
  o.thin *= smoothstep(-5.0, 0.0, gone);

  // NORMAL
  float st = uTexel;
  float h0 = texture(uState, c).x;
  vec2 grad = vec2(
    texture(uState, c + U * st).x - texture(uState, c - U * st).x,
    texture(uState, c + V * st).x - texture(uState, c - V * st).x) / (2.0 * st);
  vec3 sn;
  vec3 hard;
  shell(c, sn, hard);
  float bx = 1.0 / max(abs(sn.x), max(abs(sn.y), abs(sn.z)));
  hard = bevel(sn, clamp(fwidth(bx) * 2.2, 0.1, 0.4));
  vec2 bl = abs(vQ) - ${BOLT_AT.toFixed(3)};
  float chamfer = smoothstep(0.0105, 0.0075, bore) * smoothstep(0.0, 0.003, bore);
  grad += normalize(bl) * sign(vQ) * chamfer * 0.75 * (1.0 - 0.7 * o.coat);
  Skin s = skin(o, f, g, b, vQ, c, h0, smoothstep(0.7, 2.4, length(grad)));
  vec3 tu = normalize(U - hard * dot(U, hard));
  vec3 tv = normalize(V - hard * dot(V, hard));
  vec3 n = normalize(hard - tu * (grad.x + s.micro.x) - tv * (grad.y + s.micro.y));
  vec3 nm = normalize(hard - tu * (grad.x + s.brush.x + s.pitted.x) - tv * (grad.y + s.brush.y + s.pitted.y));
  vec3 wn = uRot * n;
  vec3 view = normalize(uEye - vP);

  // SHADOW
  float sh = shadow(vP + hard * 0.006);
  vec3 key = KEY * uRot;
  vec3 kl = vec3(dot(key, tu), dot(key, tv), dot(key, hard));
  if (kl.z > 0.02) {
    float blocked = 0.0;
    for (int i = 1; i <= uMarch; i++) {
      float up = 0.0022 * float(i) * (0.6 + 0.4 * float(i));
      vec2 q = kl.xy / max(kl.z, 0.3) * up;
      float hh = textureLod(uState, c + U * q.x + V * q.y, 0.0).x;
      blocked = max(blocked, (hh - h0 - up) / (0.002 + up * 0.35));
    }
    sh *= 1.0 - clamp(blocked, 0.0, 1.0) * smoothstep(0.02, 0.15, kl.z);
  }
  vec3 lum = lit(s.m, wn, uRot * nm, uRot * (tu * s.across.x + tv * s.across.y), uRot * view, uRot * vP, s.ao, sh, s.spark);
  outColor = vec4(grade(lum, gl_FragCoord.xy), keep);
}`;

export const CAST_VS = `
in vec2 aQ;
uniform int uFace;
uniform samplerCube uState;
uniform mat4 uShadowMat;
${FACE}
${SHELL}
out vec2 vQ;
out vec3 vC;
void main() {
  vec3 c = onCube(uFace, aQ);
  vec3 n;
  vec3 hard;
  vec3 p = shell(c, n, hard);
  vQ = aQ;
  vC = c;
  gl_Position = uShadowMat * vec4(p + n * textureLod(uState, c, 0.0).x, 1.0);
}`;

export const CAST_FS = `
in vec2 vQ;
in vec3 vC;
uniform samplerCube uGrain;
uniform samplerCube uBase;
uniform float uAge;
${LACE}
out vec4 outColor;
void main() {
  if (${BORE_CUT} < 0.0) discard;
  float onset = textureLod(uBase, vC, 0.0).z;
  vec4 g = textureLod(uGrain, vC, 0.0);
  if (lace(onset, g, 0.0) > 0.0) discard;
  outColor = vec4(1.0);
}`;

// LAYERS
// two more rotten skins under the plate, then the dark inside
export const INNER_VS = `
in vec2 aQ;
uniform int uFace;
uniform float uDeep;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${FACE}
out vec3 vP;
out vec3 vC;
out vec2 vQ;
void main() {
  vQ = aQ;
  vC = onCube(uFace, aQ);
  vP = vC * (1.0 - uDeep);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;

export const LAYER_FS = `
in vec3 vP;
in vec3 vC;
in vec2 vQ;
uniform int uFace;
uniform float uDeep;
uniform float uAge;
uniform samplerCube uGrain;
uniform samplerCube uBase;
${FACE}
${LACE}
${STUDIO}
${SHADE}
${OXIDE}
out vec4 outColor;
void main() {
  if (${BORE_CUT} < 0.015) discard;
  float onset = texture(uBase, vC).z;
  if (uAge < onset) discard;
  vec4 g = texture(uGrain, vC);
  vec4 g2 = texture(uGrain, vC.yzx * vec3(1.0, 1.1, 0.9));
  float gone = lace(onset, mix(g, g2, 0.7), uDeep * 110.0);
  float keep = clamp(0.5 - gone / max(fwidth(gone), 1e-4), 0.0, 1.0);
  if (keep < 0.02) discard;
  vec4 d = texture(uDetail, vQ * 2.5 + uDeep * 7.0);
  vec4 d2 = texture(uDetail, vQ.yx * 6.5 + uDeep * 3.0);
  float e = 0.0016;
  float bu = texture(uDetail, (vQ + vec2(e, 0.0)) * 6.5).g - texture(uDetail, (vQ - vec2(e, 0.0)) * 6.5).g;
  float bv = texture(uDetail, (vQ + vec2(0.0, e)) * 6.5).g - texture(uDetail, (vQ - vec2(0.0, e)) * 6.5).g;
  vec3 n = normalize(FN[uFace] - FU[uFace] * (bu * 1.2 + (g.b - 0.5) * 0.35) - FV[uFace] * (bv * 1.2 + (g.a - 0.5) * 0.35));
  vec3 col = mix(uBrown * 0.55, uFresh * 0.75, smoothstep(0.45, 0.9, d.g * 0.6 + d2.b * 0.5));
  col = mix(col, vec3(0.035, 0.03, 0.028), smoothstep(0.4, 0.75, g2.g));
  col = mix(col, uFresh * (0.7 + 0.7 * d2.g), smoothstep(-1.8, 0.0, gone) * 0.8);
  vec3 wn = uRot * n;
  float sh = shadow(vP + FN[uFace] * 0.008);
  vec3 c = col * (KEY_COL * max(dot(wn, KEY), 0.0) * sh + ambient(wn) * 0.35);
  outColor = vec4(grade(c, gl_FragCoord.xy), keep);
}`;

export const INNER_FS = `
in vec3 vP;
in vec2 vQ;
uniform sampler2D uDetail;
out vec4 outColor;
void main() {
  float n = texture(uDetail, vQ * 1.5).g;
  outColor = vec4(vec3(0.045, 0.03, 0.023) * (0.3 + n * n), 1.0);
}`;
