import { BOLT_AT, BORE_R, BORE_Z, FACE, NOISE, OXIDE, SHELL, STUDIO, TIMELINE } from "./glsl";
import { SHADE, SKIN } from "./surface";

// UNWRAP
// sides fold outward onto the face maps, so rust runs unbroken over every edge
const POSE = `
in vec3 aP;
in vec3 aN;
in vec4 aKind;
in vec4 aAt;
in vec4 aLife;
uniform samplerCube uState;
uniform samplerCube uFields;
uniform float uAge;
${NOISE}
${FACE}
${SHELL}
const float HEAD_TOP = 0.05;
const float APOTHEM = 0.1074;
out vec3 vL;
out vec3 vN;
out vec3 vP;
out vec4 vKind;
out vec2 vQ;
out vec2 vOut;
flat out ivec2 vFace;
flat out float vTurn;
void fasten() {
  int f = int(aAt.z + 0.5);
  vec3 U = FU[f];
  vec3 V = FV[f];
  vec3 N = FN[f];
  vec3 p = aP;
  vec3 nn = aN;
  if (aKind.x > 1.5) {
    float tw = aLife.z * 6.283;
    mat2 spin = mat2(cos(tw), sin(tw), -sin(tw), cos(tw));
    p.xy = spin * p.xy;
    nn.xy = spin * nn.xy;
  }
  float r = length(p.xy);
  vec2 rh = p.xy / max(r, 1e-4);
  float top = aKind.x < 0.5 ? 0.0 : aKind.x < 1.5 ? BORE_Z_TOP : HEAD_TOP;
  float down = max(top - p.z, 0.0);
  vec2 q = aAt.xy + rh * (r + (aKind.w > 0.5 ? down : 0.0));
  vec3 c = onCube(f, q);
  float a = max(uAge - textureLod(uFields, c, 2.0).x, 0.0);

  // WALL
  if (aKind.y > 0.0) {
    float h = textureLod(uState, onCube(f, aAt.xy + p.xy), 0.0).x;
    p.z = mix(p.z, h + 0.001, aKind.y);
  }

  // LOSS
  // corners go first, then the crust roughens what is left
  if (aKind.x > 1.5 && aKind.x < 2.5) {
    vec3 k = vec3(p.xy, aKind.z * 0.1) * 13.0 + aLife.z * 40.0;
    float n = vnoise(k) * 0.65 + vnoise(k * 2.1) * 0.35;
    float rot = sm01((a - 4.0) / 34.0);
    float corner = smoothstep(APOTHEM, 0.124, r);
    float e = aKind.z * aKind.z;
    float bite = rot * smoothstep(0.25, 0.8, n);
    p.xy -= rh * (corner * rot * 0.45 * (r - APOTHEM) + 0.014 * bite * e + 0.003 * rot);
    p.z -= step(-0.05, p.z) * (0.014 * bite * e + 0.005 * rot * smoothstep(0.08, 0.11, r));
    p += nn * clamp(textureLod(uState, c, 2.0).x, -0.012, 0.012) * 0.35 * (1.0 - aKind.w) * step(0.02, aKind.z);
  }
  vL = aP;

  // SHEAR
  // it loosens, lets go and drifts off
  if (aKind.x > 1.5 && aKind.x < 2.5) {
    float s = sm01((uAge - aLife.y) / 3.0);
    float off = max((uAge - aLife.y - 2.0) / 9.0, 0.0);
    float tip = s * 0.5 + off * 2.2;
    vec3 ax = normalize(vec3(cos(aLife.z * 9.0), sin(aLife.z * 9.0), 0.2));
    vec3 base = vec3(0.0, 0.0, -0.05);
    p -= base;
    float ct = cos(tip);
    float sn = sin(tip);
    p = p * ct + cross(ax, p) * sn + ax * dot(ax, p) * (1.0 - ct);
    nn = nn * ct + cross(ax, nn) * sn + ax * dot(ax, nn) * (1.0 - ct);
    p = p * (1.0 - sm01((off - 0.75) / 0.25)) + base;
    p.z += s * 0.10 + off * 1.3;
    p.xy += vec2(cos(aLife.z * 5.0), sin(aLife.z * 5.0)) * off * 0.5;
  }
  vP = onCube(f, aAt.xy) + U * p.x + V * p.y + N * p.z;
  vN = normalize(U * nn.x + V * nn.y + N * nn.z);
  vKind = aKind;
  vQ = q;
  vOut = rh;
  vFace = ivec2(f, int(aKind.x + 0.5));
  vTurn = aLife.z;
}
`.replace("BORE_Z_TOP", (BORE_Z + 0.024).toFixed(3));

// FASTENERS
// counterbore wall and floor, washer, hex head, sheared stub
export const BOLT_VS = `
${POSE}
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
void main() {
  fasten();
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;

export const BOLT_CAST_VS = `
${POSE}
uniform mat4 uShadowMat;
void main() {
  fasten();
  gl_Position = aKind.x < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : uShadowMat * vec4(vP, 1.0);
}`;

export const BOLT_FS = `
in vec3 vL;
in vec3 vN;
in vec3 vP;
in vec4 vKind;
in vec2 vQ;
in vec2 vOut;
flat in ivec2 vFace;
flat in float vTurn;
uniform float uTexel;
${FACE}
${TIMELINE}
${STUDIO}
${SHADE}
${OXIDE}
${SKIN}
out vec4 outColor;
float marks(vec2 p) {
  float d = 9.0;
  for (int i = 0; i < 3; i++) {
    float a = float(i) * 2.0944;
    vec2 k = vec2(cos(a), sin(a));
    float along = clamp(dot(p, k), 0.046, 0.078);
    d = min(d, length(p - k * along));
  }
  return smoothstep(0.0085, 0.003, d);
}
void main() {
  int fc = vFace.x;
  int kind = vFace.y;
  bool side = vKind.w > 0.5;
  vec3 U = FU[fc];
  vec3 V = FV[fc];
  vec3 N = FN[fc];
  vec3 c = onCube(fc, vQ);
  vec4 f = texture(uFields, c);
  vec4 g = texture(uGrain, c);
  vec4 b = vec4(0.0, 0.0, 100.0, 0.0);
  vec4 pl = texelFetch(uPlates, ivec2(plateAt(c), fc), 0);
  pl.x = 100.0;
  pl.w = 0.0;
  if (kind < 2) f.x -= 1.5;
  f.y += 4.0;
  Life o = live(c, f, g, b, pl);
  float h0 = texture(uState, c).x;
  float st = uTexel;
  vec2 grad = vec2(
    texture(uState, c + U * st).x - texture(uState, c - U * st).x,
    texture(uState, c + V * st).x - texture(uState, c - V * st).x) / (2.0 * st);
  grad *= o.coat * (side ? 0.55 : 0.8);
  Skin s = skin(o, f, g, b, vQ, c, h0, 0.0);
  vec3 n = normalize(vN);

  // FRAME
  // on sides the outward map direction points down into the bore
  vec3 rad = U * vOut.x + V * vOut.y;
  vec3 tan3 = U * -vOut.y + V * vOut.x;
  vec3 down = side ? -N : rad;
  vec2 gr = grad + s.micro;
  vec2 pk = vec2(dot(gr, vOut), dot(gr, vec2(-vOut.y, vOut.x)));
  vec3 nr = normalize(n - down * pk.x - tan3 * pk.y);

  // MARKS
  vec2 mk = vec2(0.0);
  if (kind == 2 && !side) {
    float e = 0.0012;
    float soft = 1.0 - 0.75 * o.coat;
    mk = vec2(
      marks(vL.xy + vec2(e, 0.0)) - marks(vL.xy - vec2(e, 0.0)),
      marks(vL.xy + vec2(0.0, e)) - marks(vL.xy - vec2(0.0, e))) * (0.0007 / e) * soft * step(0.04, vL.z);
    nr = normalize(nr - U * mk.x - V * mk.y);
  }
  float r = length(vL.xy);
  float ang = atan(vL.y, vL.x);
  vec4 rg = texture(uFine, vec2(ang * 0.16 + vTurn, r * 2.6 + vTurn));
  vec4 sl = texture(uFine, vec2(vL.z * 1.4 + vTurn, ang * 0.9));
  float line = side ? 0.7 * sl.b + 0.2 * sl.a : 0.8 * rg.b + 0.1;
  float worn = kind == 2 ? vKind.z * vKind.z * smoothstep(0.3, 0.7, g.b) : 0.0;
  vec3 steel = vec3(0.585, 0.59, 0.60) * (0.84 + 0.3 * line) * mix(vec3(0.97, 0.99, 1.02), vec3(1.02, 1.0, 0.96), vTurn);
  steel *= 1.0 + 0.16 * worn;
  float film = 1.0 - exp(-o.a * 0.8);
  steel *= mix(1.0, 0.5, 1.0 - exp(-uAge / 12.0));
  s.m.tint = mix(steel, steel * vec3(0.8, 0.5, 0.28), film);
  s.m.rough = 0.14 + 0.16 * line + 0.1 * worn + 0.2 * film + 0.12 * (1.0 - exp(-uAge / 12.0));
  vec2 gm = grad * 0.6;
  vec2 pm = vec2(dot(gm, vOut), dot(gm, vec2(-vOut.y, vOut.x)));
  vec3 nm = normalize(n - down * (pm.x + (line - 0.5) * 0.05) - tan3 * pm.y - U * mk.x - V * mk.y);

  // OCCLUSION
  float ao = mix(1.0, s.ao, o.coat);
  if (kind == 0) ao *= side ? mix(0.08, 0.95, vKind.y * vKind.y) : (0.12 + 0.2 * smoothstep(0.19, 0.16, r)) * smoothstep(0.02, 0.1, r) + 0.02;
  if (kind == 1) ao *= mix(0.2, 0.8, smoothstep(0.112, 0.155, r));
  if (kind == 2 && side) ao *= mix(0.4, 1.0, vKind.z);
  if (kind == 3) ao *= 0.55;
  if (kind == 1) s.m.alb = mix(s.m.alb, uFresh * 0.8, (1.0 - smoothstep(0.12, 0.146, r)) * o.coat * 0.6);
  float sh = shadow(vP + n * 0.008);
  vec3 view = normalize(uEye - vP);
  vec3 lum = lit(s.m, uRot * nr, uRot * nm, uRot * (side ? tan3 : rad), uRot * view, uRot * vP, ao, sh, s.spark * 0.6);
  outColor = vec4(grade(lum, gl_FragCoord.xy), 1.0);
}`;

// CHIPS
// one thin shell stack per plate, cut to its outline, curling off a hinge
const CHIP_POSE = `
in vec3 aV;
in vec4 aCell;
in vec4 aExt;
uniform samplerCube uState;
uniform float uTime;
${FACE}
${SHELL}
${TIMELINE}
out vec3 vC;
out vec2 vQ;
out vec3 vP;
out vec3 vN;
out float vZ;
out float vLift;
flat out vec2 vPlate;
bool chip() {
  int f = int(aCell.z + 0.5);
  vec4 pl = texelFetch(uPlates, ivec2(int(aCell.w + 0.5), f), 0);
  float pa = uAge - pl.x;
  float k = pl.z;
  float fly = max(max((pa - LIFT_Y) / DRIFT_Y, 0.0), k);
  float l = max(sm01(pa / LIFT_Y), sm01(k * 4.0));
  if ((pa <= 0.0 && k <= 0.0) || fly >= 1.0) return false;
  vec2 q = aCell.xy + aV.xy * aExt.x;
  vec2 qc = clamp(q, -0.985, 0.985);
  vec3 c = onCube(f, qc);
  vec3 n;
  vec3 hard;
  vec3 base = shell(c, n, hard);
  vec2 hs = textureLod(uState, c, 1.0).xy;
  vec3 U = FU[f];
  vec3 V = FV[f];
  vec3 N = FN[f];
  float thick = 0.0035 + 0.003 * aExt.w;
  vec3 p = base + n * (hs.y + 0.0025 * sm01(l * 8.0) - 0.0025 - aV.z * thick * min(l * 5.0, 1.0));

  // CURL
  // gentle near the hinge, tight at the free edge
  vec3 H = U * cos(aExt.y) + V * sin(aExt.y);
  vec3 mid = onCube(f, aCell.xy);
  float span = aExt.x * 1.6;
  float x = max(dot(p - mid, H) + aExt.x * 0.75, 0.0);
  float w = dot(aV.xy, vec2(-sin(aExt.y), cos(aExt.y)));
  float total = l * (0.5 + 1.1 * aExt.z) * (1.0 + 0.45 * w * (aExt.w - 0.5));
  float y = x / span;
  float phi = total * y * y;
  vec3 off = -H * x * phi * phi * 0.2 + N * x * phi * 0.36;
  p += off + N * l * l * 0.004;
  float cp = cos(phi);
  float sp = sin(phi);
  vec3 nn = hard * cp - H * sp;
  vec3 S = cross(N, H);

  // DRIFT
  float go = fly * fly * (1.6 - 0.6 * fly);
  vec3 ax = normalize(S * (aExt.z - 0.3) + H * (aExt.w - 0.5) + N * 0.25);
  float tw = go * (2.5 + 4.0 * aExt.w) + fly * 0.25 * sin(uTime * 0.4 + aExt.z * 20.0);
  vec3 o = p - mid;
  float ct = cos(tw);
  float st = sin(tw);
  o = o * ct + cross(ax, o) * st + ax * dot(ax, o) * (1.0 - ct);
  nn = nn * ct + cross(ax, nn) * st + ax * dot(ax, nn) * (1.0 - ct);
  o *= 1.0 - sm01((fly - 0.55) / 0.45);
  vec3 path = N * (1.25 * go + 0.1 * fly) + (U * (aExt.z - 0.5) + V * (aExt.w - 0.5)) * 1.3 * go;
  path.y += 0.02 * fly * sin(uTime * 0.5 + aExt.w * 30.0);
  vP = mid + o + path;
  vC = c;
  vQ = q;
  vN = nn;
  vZ = aV.z;
  vLift = l;
  vPlate = vec2(aCell.w, aCell.z);
  return true;
}
`;

export const CHIP_VS = `
${CHIP_POSE}
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
void main() {
  if (chip()) gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
  else gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const CHIP_CAST_VS = `
${CHIP_POSE}
uniform mat4 uShadowMat;
void main() {
  if (chip() && aV.z < 0.1) gl_Position = uShadowMat * vec4(vP, 1.0);
  else gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const CHIP_IN = `
in vec3 vC;
in vec2 vQ;
in vec3 vP;
in vec3 vN;
in float vZ;
in float vLift;
flat in vec2 vPlate;
`;

export const CHIP_FS = `
${CHIP_IN}
${FACE}
${TIMELINE}
${STUDIO}
${SHADE}
${OXIDE}
out vec4 outColor;
void main() {
  if (max(abs(vQ.x), abs(vQ.y)) > 0.985) discard;
  if (plateAt(vC) != int(vPlate.x + 0.5)) discard;
  if (length(abs(vQ) - ${BOLT_AT.toFixed(3)}) < ${(BORE_R + 0.008).toFixed(3)}) discard;
  vec4 g = texture(uGrain, vC);
  vec4 d1 = texture(uDetail, vQ * 1.5);
  vec4 d2 = texture(uDetail, vQ.yx * 5.5 + 0.37);

  // EDGE
  // each layer breaks off a little further in
  float rim = g.r * 0.08 - 0.003 - vLift * 0.006 * d1.b;
  float cut = rim - vLift * vZ * (0.004 + 0.014 * g.b);
  float keep = clamp(cut / max(fwidth(cut), 1e-4) + 0.5, 0.0, 1.0);
  if (keep < 0.02) discard;
  vec4 f = texture(uFields, vC);
  vec4 pl = texelFetch(uPlates, ivec2(int(vPlate.x + 0.5), int(vPlate.y + 0.5)), 0);
  float a = max(uAge - f.x, 0.0);
  keep *= smoothstep(0.6, 1.6, a);
  if (keep < 0.02) discard;
  float g0 = 0.6 * d1.g + 0.4 * d2.g;
  Ox ox = oxide(a, 0.5 * g.b + 0.5 * g0, g.g, d1.b * 0.5 + g.a * 0.5, pl.y, 0.0);
  vec3 col = ox.col * (0.72 + 0.56 * g0);
  col *= mix(1.0, 0.65 + 0.6 * pl.y, (1.0 - exp(-a / 9.0)) * ox.dark);
  float tk = g.g * 4.0 + (g.b - 0.5) * 0.7;
  float ts = smoothstep(0.86, 1.0, fract(tk));
  col *= mix(1.0, 0.75 + 0.5 * fract((floor(tk) + ts) * 0.618), smoothstep(4.0, 16.0, a));
  vec3 warm = mix(uBrown * 1.15, uFresh * 0.75, smoothstep(0.35, 0.8, g0 * 0.6 + g.b * 0.4));
  col = mix(col, warm, 0.45 * vLift);
  float lip = (1.0 - smoothstep(0.0, 0.012, rim)) * vLift;
  col = mix(col, uFresh * (0.8 + 0.5 * g0), lip * 0.6);
  vec3 low = mix(vec3(0.034, 0.029, 0.029), uBrown * 0.75, smoothstep(0.3, 0.8, d1.g * 0.5 + g.a * 0.6));
  low = mix(low, uFresh * 0.5, smoothstep(0.62, 0.85, d2.b * 0.6 + g.b * 0.4) * 0.6);
  vec3 ply = mix(uBrown, low, smoothstep(0.3, 0.8, vZ)) * (0.8 + 0.5 * fract(vZ * 2.6));
  col = mix(col, ply, smoothstep(0.1, 0.3, vZ));

  // LIGHT
  int fc = int(vPlate.y + 0.5);
  vec3 U = FU[fc];
  vec3 V = FV[fc];
  float st = 0.004;
  float hu = textureLod(uState, vC + U * st, 1.0).y - textureLod(uState, vC - U * st, 1.0).y;
  float hv = textureLod(uState, vC + V * st, 1.0).y - textureLod(uState, vC - V * st, 1.0).y;
  vec3 n = normalize(vN);
  vec3 view = normalize(uEye - vP);
  float back = step(dot(n, view), 0.0);
  col = mix(col, low * 0.8, back);
  float e = 0.0016;
  float bu = texture(uDetail, (vQ + vec2(e, 0.0)) * 5.5).g - texture(uDetail, (vQ - vec2(e, 0.0)) * 5.5).g;
  float bv = texture(uDetail, (vQ + vec2(0.0, e)) * 5.5).g - texture(uDetail, (vQ - vec2(0.0, e)) * 5.5).g;
  float keepBump = mix(1.0, 0.4, vLift);
  n = normalize(n - U * (hu / (2.0 * st) * keepBump + bu * 0.8) - V * (hv / (2.0 * st) * keepBump + bv * 0.8)) * (1.0 - 2.0 * back);
  Mat m;
  m.alb = mix(uOchre * 0.4, col, max(ox.cover, 0.6));
  m.tint = vec3(0.4);
  m.metal = 0.0;
  m.rough = 0.6;
  m.glint = ox.dark * (1.0 - vZ);
  vec3 wn = uRot * n;
  float sh = shadow(vP + n * 0.006);
  float ao = mix(1.0, 0.45, max(smoothstep(0.1, 0.5, vZ), back) * (1.0 - 0.3 * vLift));
  vec3 lum = lit(m, wn, wn, vec3(0.0), uRot * view, uRot * vP, ao, sh, pow(d2.a, 60.0) * 7.0);

  // THROUGH
  float thin = (1.0 - smoothstep(0.0, 0.03, rim)) * vLift;
  lum += uFresh * vec3(1.25, 0.8, 0.5) * KEY_COL * max(-dot(wn, KEY), 0.0) * thin * 0.3;
  outColor = vec4(grade(lum, gl_FragCoord.xy), keep);
}`;

export const CHIP_CAST_FS = `
${CHIP_IN}
uniform samplerCube uIds;
uniform samplerCube uGrain;
out vec4 outColor;
void main() {
  vec2 k = textureLod(uIds, vC, 0.0).rg * 255.0 + 0.5;
  if (int(k.x) + 256 * int(k.y) != int(vPlate.x + 0.5)) discard;
  if (textureLod(uGrain, vC, 0.0).r * 0.08 < 0.005 * vLift) discard;
  outColor = vec4(1.0);
}`;

// MOTES
// a thin drift of crumbs, deterministic in time
export const MOTE_VS = `
in vec3 aV;
in vec4 aSeed;
in vec4 aSeed2;
uniform float uTime;
uniform float uAge;
uniform float uFlake;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${FACE}
out vec3 vN;
out float vTone;
void main() {
  int f = int(aSeed.z * 5.999);
  float t = fract(uTime * (0.018 + 0.02 * aSeed.w) + aSeed2.x);
  float amount = sm01((uAge - 10.0 - 24.0 * aSeed2.y) / 8.0) * (0.3 + 1.2 * uFlake);
  vec3 N = FN[f];
  vec3 dir = normalize(N + FU[f] * (aSeed2.z - 0.5) + FV[f] * (aSeed2.w - 0.5));
  vec3 at = onCube(f, aSeed.xy * 1.7 - 0.85) + dir * (t * 1.5 - 0.06);
  at.y -= 0.35 * t * t;
  float s = amount * 0.011 * (0.35 + aSeed2.y) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.6, t);
  vec3 ax = normalize(aSeed2.xyz - 0.5);
  float w = uTime * (0.3 + aSeed.w) + aSeed2.w * 6.0;
  vec3 v = aV * s;
  v = v * cos(w) + cross(ax, v) * sin(w) + ax * dot(ax, v) * (1.0 - cos(w));
  vec3 n = vec3(0.0, 0.0, 1.0);
  vN = n * cos(w) + cross(ax, n) * sin(w) + ax * dot(ax, n) * (1.0 - cos(w));
  vTone = aSeed2.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(at + v, 1.0);
}`;

export const MOTE_FS = `
in vec3 vN;
in float vTone;
uniform vec3 uFresh;
uniform vec3 uBrown;
${STUDIO}
out vec4 outColor;
void main() {
  vec3 n = normalize(uRot * vN) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 c = mix(uBrown, uFresh, vTone * vTone) * (KEY_COL * max(dot(n, KEY), 0.0) * 0.8 + ambient(n));
  outColor = vec4(grade(c, gl_FragCoord.xy), 1.0);
}`;

export const VOID_FS = `
out vec4 outColor;
void main() {
  outColor = vec4(1.0);
}`;
