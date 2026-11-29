import { CELL_VS, COMMON, NOISE } from "./shaders";

// CUP
// position.y ring groups: 0 bead, 1 wall, 2 fillet, 3 floor
export const CUP_VS = `
${COMMON}
${CELL_VS}
out vec3  vP;
out vec3  vN;
out vec2  vLp;
out float vE;
out float vUp;
out float vPart;
out float vFloor;
out float vH;
out float vTh;
out float vKr;
out float vClose;
out float vAge;
out float vRim;
flat out vec2 vTop;

void main() {
  vec2 rp = rimPoint();
  float rPoly = length(rp);
  vec2 u = rp / rPoly;
  float grp = floor(position.y);
  float t = fract(position.y);
  if (position.z > 0.5) { grp -= 1.0; t = 1.0; }

  vec2 shift = modelMatrix[3].xy;
  float eC = edgeAt(aA.xy + shift);
  float eB = edgeAt(aA.xy + rp + shift);
  float zf = floorZ(eB);
  vState = state(eC + (aA.w - 0.5) * 0.4);
  float h = wallRise();
  float young = 1.0 - smoothstep(0.3, 0.95, h);
  float hgt = (-0.02 - zf) * h * smoothstep(-0.15, 0.75, h);
  int sj = int(position.x);
  float ja = sj < 2 ? (sj == 0 ? aJ0.x : aJ0.y) : sj < 4 ? (sj == 2 ? aJ0.z : aJ0.w) : sj == 4 ? aJ1.x : aJ1.y;
  float jb = sj < 1 ? aJ0.y : sj < 3 ? (sj == 1 ? aJ0.z : aJ0.w) : sj == 3 ? aJ1.x : sj == 4 ? aJ1.y : aJ0.x;
  float top = zf + hgt + SOFT * 0.16 * mix(ja, jb, smoothstep(0.0, 1.0, fract(position.x))) * h;
  float bare = 1.0 - smoothstep(0.5, 1.0, vState.w);
  vec2 g;
  vec2 lp;
  vec3 n;
  float z;
  vTh = 0.0;
  vKr = 0.0;
  vClose = 1.0;
  vAge = 0.0;
  vRim = 0.0;
  if (grp > -0.5 && grp < 1.5) {
    // FRAME
    float rb = min(mix(RB, 0.13, SOFT), hgt * 0.45);
    float up = grp < 0.5 ? 1.0 : 1.0 - t;
    float sq = up * mix(0.55, 1.0, h);
    float r = inset(u, halfWall(up, young) * (1.0 + 0.35 * bare), roundness(sq) * mix(1.0, 0.5, bare), g);
    r = min(r, rPoly);
    if (grp < 0.5) {
      float a = t * 1.5707963;
      lp = u * mix(rPoly, r, sin(a));
      z = top - rb * (1.0 - cos(a));
      n = normalize(vec3(-g * sin(a), cos(a) + 0.02));
    } else {
      lp = u * r;
      z = mix(top - rb, zf - 0.03, t);
      n = normalize(vec3(-g, 0.12));
    }
  } else {
    // FLOOR
    float r0 = inset(u, halfWall(0.0, 0.0), 6.5, g) - 0.022;
    float fil = mix(0.11, 0.26, smoothstep(0.1, 0.8, h)) * 0.15;
    if (grp < -0.5) {
      lp = rp;
      z = 0.0;
      n = normalize(vec3(g * 0.3, 1.0));
    } else if (grp < 2.5) {
      float a = t * 1.5707963;
      lp = u * (r0 - fil * 0.75 * (1.0 - cos(a)));
      z = fil * (1.0 - sin(a));
      n = normalize(vec3(-g * cos(a), sin(a) + 0.05));
    } else {
      float k = 1.0 - t;
      lp = u * (r0 - fil * 0.75) * k;
      z = -PIT * smoothstep(0.3, 0.9, lowest()) * (1.0 - k * k * k);
      n = normalize(vec3(-g * 0.35 * k, 1.0));
    }
    // SHEET
    // corner ages blended over the cell, so neighbours agree on their shared border
    int j = int(position.x);
    float s = fract(position.x);
    float all = 0.0;
    for (int q = 0; q < 6; q++) all += cornerAge(q) / 6.0;
    vKr = min(length(lp) / rPoly, 1.0);
    vRim = length(lp) / (r0 + 0.02);
    float c0 = cornerAge(0), c1 = cornerAge(1), c2 = cornerAge(2);
    float rimAge = mix(cornerAge(j), cornerAge(j + 1), s);
    float tops = rimAge + 0.24 * (j == 0 || j == 2 || j == 4 ? 1.0 - s : s);
    float open = mix(all, rimAge, vKr) + 0.14 * (1.0 - vKr * vKr);
    float mid = min(all + 0.5, min(c1, (c0 + c1 + c2) / 3.0) - 0.05);
    vAge = mix(open, mix(mid, tops, min(vRim * vRim, 1.0)), EDGE * 1.6);
    vClose = smoothstep(0.1, 0.6, h);
    vTh = 0.14 * smoothstep(0.25 + 0.5 * EDGE, 1.25 - 0.1 * EDGE, vAge);
    z += floorZ(edgeAt(aA.xy + lp + shift));
  }
  // REFRACTION
  // apparent depth under honey
  float zd = z < vState.x ? vState.x + (z - vState.x) / 1.35 : z;
  vec4 clip = place(vec3(aA.xy + lp, zd), vP);
  vP.z = z;
  vK = aK;
  vN = n;
  vLp = lp;
  vE = edgeAt(aA.xy + lp + shift);
  vUp = clamp((z - zf) / D, 0.0, 1.0);
  vPart = grp < -0.5 ? 1.55 : grp + t;
  vFloor = grp < -0.5 || grp > 1.5 ? 1.0 : 0.0;
  vH = h;
  vTop = normalize(corner(1));
  bool off = vFloor > 0.5
    ? max(cornerAge(1), max(cornerAge(0), cornerAge(2))) < 0.0
    : h <= 0.0 && rise(int(position.x)) + rise(int(position.x) + 1) <= 0.0;
  gl_Position = off ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}`;

// THICKNESS
// front faces add, back faces subtract, floors write their own
export const THICK_FS = `
${COMMON}
in vec3  vP;
in float vFloor;
in float vTh;
in float vH;
out vec4 outColor;
void main() {
  float zf = floorZ(edgeAt(vP.xy - vec2(0.0, TILT * vP.z)));
  float d = max(vP.z - zf, 0.0) * smoothstep(0.0, 0.12, vH);
  float t = vFloor > 0.5 ? vTh : (gl_FrontFacing ? -d : d);
  outColor = vec4(t, 0.0, 0.0, 1.0);
}`;

const GLOW = `
vec3 waxGlow(float t, float fresh) {
  return (1.0 - exp(-max(t, 0.0) * 38.0)) * exp(-mix(A_WAX, A_FRESH, fresh) * (max(t, 0.0) * 1.75 + 0.2));
}
`;

// SCATTER
export const SCATTER_FS = `
${COMMON}
${GLOW}
uniform sampler2D uThick;
uniform vec2      uHalf;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = (vUv - 0.5) * 2.0 * uHalf;
  float t = texture(uThick, vUv).r;
  outColor = vec4(lamp(vec3(p, -D)) * waxGlow(t, freshOf(edgeAt(p))), 1.0);
}`;

// WAX
// wax rolls that glow along their ridge, over a see-through film
export const WAX_FS = `
${COMMON}
${NOISE}
uniform sampler2D uThick;
uniform sampler2D uScat;
uniform vec2      uRes;
in vec3  vP;
in vec3  vN;
in vec2  vLp;
in float vE;
in float vUp;
in float vPart;
in float vFloor;
in float vH;
in float vKr;
in float vClose;
in float vAge;
in float vRim;
flat in vec2 vTop;
out vec4 outColor;

void main() {
  vec3 rd = normalize(vP - cameraPosition);
  vec3 n = normalize(vN);
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 scat = texture(uScat, uv).rgb / 1.35;
  float t = texture(uThick, uv).r;
  vec3 L = lamp(vP) * vec3(1.0, 0.9, 0.74);
  vec2 wp = vP.xy - vec2(0.0, TILT * vP.z);
  float lump = vnoise(wp * 5.0 + vP.z * 3.0) * 0.65 + vnoise(wp * 13.0 - vP.z * 5.0) * 0.35;
  float grain = vnoise(wp * 34.0 + vP.z * 11.0) * 0.6 + vnoise(wp * 71.0) * 0.4;
  vec3 col;
  float a;
  float sheen;
  if (vFloor > 0.5) {
    // FILM
    a = smoothstep(0.25 + 0.5 * EDGE, 1.25 - 0.1 * EDGE, vAge);
    float ripe = smoothstep(1.2, 3.0, vE);
    float kr2 = vKr * vKr * mix(0.2, 1.0, vClose);
    float hang = smoothstep(0.5, 1.9, vAge);
    float tau = 0.62 + 0.42 * (lump - 0.5) + 0.6 * kr2 * kr2 + 0.1 * ripe;
    col = L * exp(-A_WAX * tau) * mix(0.16 + 0.26 * hang, 0.36, ripe);
    // CORE
    vec2 dl = (uLight.xy - vP.xy) / WIDE;
    vec2 dp = uLift.xy - vP.xy;
    float core = 0.6 * exp(-dot(dl, dl) * 2.0) + uLift.z * exp(-dot(dp, dp) / 1.5);
    col += LCOL * GAIN * exp(-A_WAX * (tau * 0.8 + 0.06)) * core * mix(0.03 + 0.16 * hang, 0.62, ripe) * (1.0 - 0.8 * kr2);
    col += scat * exp(-A_WAX * 0.4) * 0.1;
    // RIM
    float hung = smoothstep(-0.25, 0.45, dot(normalize(vLp + 1e-4), vTop));
    float lead = (1.0 - hung) * (1.0 - smoothstep(1.4, 2.4, vAge)) * (1.0 - vClose);
    col += L * exp(-A_WAX * 0.5) * 0.5 * EDGE * lead * smoothstep(0.72, 1.3, vAge) * exp(-pow((vRim - 0.84) / 0.09, 2.0));
    // FILLET
    float meet = smoothstep(0.6, 0.95, vKr) * vClose * ripe;
    col = mix(col, L * exp(-A_WAX * 0.82) * 0.56, meet);
    sheen = 0.05;
  } else {
    // ROLL
    if (vH < 0.004) discard;
    float side = vPart < 1.0 ? vPart : 1.0;
    a = smoothstep(0.06 - 0.06 * EDGE, 0.34 - 0.2 * EDGE, vH - 0.1 * side * side * (1.0 - 0.4 * EDGE));
    // SETTLE
    // a low wall melts into the film at its foot
    float stood = smoothstep(0.22, 0.75, vH);
    float foot = clamp(vPart - 1.0, 0.0, 1.0);
    a *= vPart < 1.0 ? mix(1.0 - side * side, 1.0, stood) : stood * mix(1.0 - smoothstep(0.3, 1.0, foot), 1.0, stood);
    if (a < 0.01) discard;
    float g = smoothstep(0.25, 1.0, n.z);
    g *= g;
    float tau = vPart < 1.0
      ? mix(1.45, 0.42, g)
      : mix(mix(1.45, 1.6, smoothstep(0.0, 0.25, foot)), 0.62, smoothstep(0.25, 1.0, foot));
    tau += 0.3 * (lump - 0.5) + 0.16 * min(t, 1.2);
    col = L * exp(-A_WAX * tau) * (vPart < 1.0 ? mix(0.7, 1.2, g) : 0.6);
    col += scat * exp(-A_WAX * (0.45 + 0.5 * vUp)) * 0.34;
    col = mix(col, L * exp(-A_WAX * 0.82) * 0.56, smoothstep(0.6, 1.0, foot));
    col = mix(L * exp(-A_WAX * 0.66) * 0.6, col, smoothstep(0.15, 0.8, vH));
    vec2 l2 = normalize(uLight.xy - vP.xy + 1e-4);
    col *= 1.0 - 0.1 * dot(n.xy, l2);
    sheen = pow(clamp(vUp, 0.0, 1.0), 1.2);
  }

  // SHEEN
  vec3 m = normalize(n + vec3(grain - 0.5, lump - 0.5, 0.0) * 0.3);
  vec3 h = normalize(FRONT - rd);
  float nh = max(0.0, dot(m, h));
  float wrap = pow(max(0.0, dot(m, FRONT) * 0.5 + 0.5), 2.0);
  float near = 0.3 + 0.7 * exp(-dot(uLight.xy - vP.xy, uLight.xy - vP.xy) / (LS * LS * 6.0));
  col += KEY * vec3(0.9, 0.5, 0.2) * (0.14 * wrap + 0.16 * pow(nh, 8.0) + 0.1 * pow(nh, 34.0)) * sheen * near;
  col *= 0.97 + 0.06 * grain;
  outColor = vec4(max(col, 0.0), 1.0) * a;
}`;
