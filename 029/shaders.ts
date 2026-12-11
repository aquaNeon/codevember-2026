const HEAD = /* glsl */ `precision highp float;
`;

export const FULL_VS = /* glsl */ `${HEAD}
in vec3 position;
void main() {
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

// WELL
// a mesh of space sagging into black holes; palette and bodies change with every world
// LANE
// the belt's path wanders in and out and its stones gather in clumps, carried round with it
export const LANE = /* glsl */ `
const float BELT_SPEED = 0.16; // change how fast the belt turns here
vec2 lane(float a) {
  vec2 c = vec2(cos(a), sin(a));
  float wob = uBeltW * 0.45 * (noise(c * 1.6 + uSeed) - 0.5);
  float clump = smoothstep(0.25, 0.75, noise(c * 3.2 + uSeed * 1.7 + 4.0));
  return vec2(wob, clump);
}
`;

export const WELL_FS = /* glsl */ `${HEAD}
uniform vec2  uRes;
uniform float uTime;
uniform vec3  uRo;
uniform vec3  uRt;
uniform vec3  uUp;
uniform vec3  uFw;
uniform vec3  uBg;
uniform vec3  uLine;
uniform vec3  uAccent;
uniform vec3  uBead;
uniform float uPrint;
uniform float uSeed;
uniform float uCell;
uniform float uWidth;
uniform float uGrid;
uniform float uFill;
uniform float uRings;
uniform float uWeight;
uniform float uBodies;
uniform float uBodyLook;
uniform float uMoons;
uniform float uDeep;
uniform float uStars;
uniform float uBelt;
uniform float uBeltR;
uniform float uBeltW;
uniform float uBeltTilt;
uniform float uBeltKind;
uniform int   uOne;
uniform mat4  uViewProj;
uniform float uSaucer;
uniform float uLight;
uniform float uIris;
uniform float uBend;
uniform float uRipple;
uniform float uMix;
uniform vec3  uFromAccent;
uniform vec3  uToAccent;
out vec4 outColor;

const float THROAT = 0.55; // change throat radius here
const float DEPTH = 3.2; // change how deep the well is here, with END_Y in well.ts
const float LENS = 2.4; // change field of view here
const float FLOW = 0.5; // change how fast rings run down the well here
const float HAZE = 0.012; // change how far the field of wells stays visible here
const float HEART = 0.04; // change the faint glow in the middle of the hole here
const float NEAR = 0.15; // change how close the liquid sits during the passage here
const float RIPPLE = 0.035; // change how hard the wave shakes space here
const float FAR = 70.0;
const float SPACING = 14.0; // change distance between wells here
const int PLANETS = 5;
const int BODIES = 7;
const vec3 VOID = vec3(0.004, 0.004, 0.007);
const mat2 M2 = mat2(0.8, -0.6, 0.6, 0.8);

float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = M2 * p * 2.03; a *= 0.5; }
  return s;
}
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), u.x),
                 mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), u.x), u.y),
             mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), u.x),
                 mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), u.x), u.y), u.z);
}
// SURFACE NOISE
// sampled on the sphere itself, so nothing smears toward the limb
float fbm3(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * noise3(p); p = p.yzx * 2.03 + 1.7; a *= 0.5; }
  return s;
}

// LATTICE
// wells repeat forever; each point belongs to its nearest one
vec2 wrap(vec2 v) {
  return mod(v + 0.5 * SPACING, SPACING) - 0.5 * SPACING;
}

// SHEET
// how far the mesh sags at radius r; vertical at the throat, flat far out
float dip(float r) {
  return DEPTH * exp(-sqrt(max(r - THROAT, 0.0) / uWidth));
}
float slopeAt(float r) {
  float s = sqrt(max(r - THROAT, 1e-4) / uWidth);
  return DEPTH * exp(-s) / (2.0 * uWidth * s);
}
// FIELD
// the sheet lies under its tangents, so their distance is a safe step
float field(vec3 p) {
  float r = length(wrap(p.xz));
  float d = max(p.y, 0.0);
  if (r > THROAT) {
    float m = slopeAt(r);
    d = max(d, (p.y + dip(r)) / sqrt(1.0 + m * m));
  }
  if (p.y < 0.0) {
    float v = max(-p.y, 1e-4);
    float L = log(DEPTH / v);
    float m = 2.0 * uWidth * L / v;
    d = max(d, (THROAT + uWidth * L * L - r) / sqrt(1.0 + m * m));
  }
  // REACH
  // the sheet only rises outward, so a reach with everything that far below is free
  float base = max(r, THROAT);
  if (p.y + dip(base + 0.6) >= 0.6) d = max(d, 0.6);
  else if (p.y + dip(base + 0.2) >= 0.2) d = max(d, 0.2);
  else if (p.y + dip(base + 0.06) >= 0.06) d = max(d, 0.06);
  return d;
}

// PLANETS
// a different set circles the well in every world; xyz = center, w = radius
vec4 planet(float fi) {
  float k = hash21(vec2(fi, uSeed));
  float r = 1.9 + 0.55 * fi + 0.4 * k;
  // LANES
  // with a belt, planets pack inside it and the rest wait just outside, moons clear of both
  if (uBelt > 0.5) {
    float hi = uBeltR - 0.5 * uBeltW - 0.95;
    float inner = max(floor((hi - 1.9) / 0.7) + 1.0, 1.0);
    r = fi < inner ? 1.9 + 0.7 * fi + 0.15 * k : uBeltR + 0.5 * uBeltW + 1.0 + 0.7 * (fi - inner) + 0.15 * k;
  }
  float turn = (mod(fi, 2.0) < 0.5 ? 1.0 : -1.0) * (0.13 - 0.018 * fi);
  float a = fi * 2.4 + uSeed * 1.7 + uTime * turn;
  float size = 0.1 + 0.24 * hash21(vec2(uSeed, fi + 3.0));
  return vec4(r * cos(a), size + 0.2 + 0.3 * k - dip(r), r * sin(a), size);
}
// MOONS
// the last bodies circle the first planets
vec4 body(int i) {
  vec4 b = planet(float(i));
  if (i >= PLANETS) {
    vec4 host = planet(float(i - PLANETS));
    float a = uTime * (0.9 - 0.3 * float(i - PLANETS)) + float(i);
    b = vec4(host.xyz + (host.w * 2.1 + 0.12) * vec3(cos(a), 0.35 * sin(a), sin(a)), host.w * 0.28);
  }
  return b;
}
float ball(vec3 ro, vec3 rd, vec4 b) {
  vec3 oc = ro - b.xyz;
  float h = dot(oc, rd) * dot(oc, rd) - (dot(oc, oc) - b.w * b.w);
  return h < 0.0 ? -1.0 : -dot(oc, rd) - sqrt(h);
}
// BODIES
// those of the well under the eye and of the well the ray heads for
float bodies(vec3 ro, vec3 rd, out float id, out vec4 hitBody) {
  float best = FAR;
  id = -1.0;
  hitBody = vec4(0.0);
  vec2 ahead = ro.xz + rd.xz / max(length(rd.xz), 1e-4) * SPACING * 0.75;
  for (int k = 0; k < 2 * uOne; k++) {
    vec2 at = k == 0 ? ro.xz : ahead;
    vec2 c = at - wrap(at);
    if (k == 1 && c == ro.xz - wrap(ro.xz)) break;
    vec3 o = ro - vec3(c.x, 0.0, c.y);
    for (int i = 0; i < BODIES * uOne; i++) {
      if (i < PLANETS ? float(i) >= uBodies : float(i - PLANETS) >= uMoons) continue;
      vec4 b = body(i);
      float t = ball(o, rd, b);
      if (t > 0.0 && t < best) { best = t; id = float(i); hitBody = vec4(b.xyz + vec3(c.x, 0.0, c.y), b.w); }
    }
  }
  return best;
}
// PAINTED
// thick banded color in two of the world's tones, lit from one side
vec3 painted(vec3 n, float id, vec3 rd) {
  float k = mod(id + floor(uSeed), 3.0);
  vec3 warm = k < 0.5 ? uAccent : k < 1.5 ? uBead : uLine;
  vec3 cool = k < 0.5 ? uBead : k < 1.5 ? uLine : uAccent;
  vec3 o = vec3(id * 9.0 + uSeed, id * 3.0, uSeed * 0.7);
  float lat = n.y * 3.0 + 1.6 * fbm3(n * 1.5 + o);
  float band = fbm(vec2(lat * 2.2, id * 5.0 + uSeed));
  float stroke = fbm3(vec3(n.x * 5.0, lat * 3.0, n.z * 5.0) + o);
  vec3 c = mix(warm, cool, smoothstep(0.35, 0.65, band));
  c = mix(c, vec3(0.97, 0.9, 0.78), smoothstep(0.62, 0.8, stroke) * 0.3);
  c *= 0.8 + 0.4 * stroke;
  float lit = smoothstep(-0.3, 0.7, dot(n, normalize(vec3(-0.6, 0.5, 0.6))));
  return c * (0.12 + 0.88 * lit) + uBead * 0.1 * pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
}
// PRINTED
// one ink per body, tone carried by halftone dots
vec3 printed(vec3 n, float id) {
  float k = mod(id + floor(uSeed), 3.0);
  vec3 ink = k < 0.5 ? uAccent : k < 1.5 ? uBead : uLine;
  float lit = clamp(dot(n, normalize(vec3(-0.6, 0.5, 0.6))) * 0.6 + 0.45, 0.0, 1.0);
  lit *= 0.75 + 0.5 * fbm3(n * vec3(2.0, 5.0, 2.0) + id * 3.0 + uSeed);
  vec2 g = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / (uRes.y * 0.0075);
  float cover = smoothstep(0.02, -0.02, length(fract(g) - 0.5) - 0.62 * sqrt(1.0 - lit));
  return mix(uBg, ink, cover);
}

// FLAT
// cel shading in three steps, flat bands round a tilted axis, a hard rim of the ground
vec3 flatted(vec3 n, float id) {
  float k = mod(id + floor(uSeed), 3.0);
  vec3 ink = k < 0.5 ? uAccent : k < 1.5 ? uBead : uLine;
  float h = hash21(vec2(id, uSeed));
  vec3 ax = normalize(vec3(0.3 * (h - 0.5), 1.0, 0.4 * (hash21(vec2(uSeed, id)) - 0.5)));
  float lat = dot(n, ax) + 0.08 * sin(dot(n, vec3(5.0, 0.0, 4.0)) + id);
  float band = step(0.5, fract(lat * (2.0 + 2.0 * h) + h));
  vec3 c = mix(ink, mix(ink, uLine, 0.35), band * step(0.3, h));
  float d = dot(n, normalize(vec3(-0.6, 0.5, 0.6)));
  c *= d > 0.45 ? 1.0 : d > -0.05 ? 0.78 : 0.5;
  return c;
}
vec3 dressed(vec3 n, float id, vec3 rd) {
  return uBodyLook < 0.5 ? painted(n, id, rd) : uBodyLook < 1.5 ? printed(n, id) : flatted(n, id);
}

// SKY
// stars and a wash on painted worlds, ink dots and a halftone tint on printed ones
vec3 sky(vec3 rd) {
  vec3 a = abs(rd);
  vec2 uv = a.y > a.x && a.y > a.z ? rd.xz / rd.y : a.x > a.z ? rd.yz / rd.x : rd.xy / rd.z;
  float h = hash21(floor(uv * 46.0) + step(a.x, a.y) * 17.0 + uSeed);
  float spot = length(fract(uv * 46.0) - 0.5);
  vec2 wv = uv * 1.1 + step(a.x, a.y) * 3.0 + uSeed;
  float cloud = fbm(wv + vec2(fbm(wv * 2.0) * 0.8, 0.0));
  vec3 c;
  if (uPrint < 0.5) {
    float brush = 0.75 + 0.5 * fbm(vec2(wv.x * 14.0, wv.y * 1.5));
    c = uBg + uBead * smoothstep(0.5, 0.85, cloud) * brush * 0.16;
    c += uAccent * smoothstep(0.52, 0.2, cloud) * smoothstep(0.1, 0.45, cloud) * brush * 0.12;
    float size = 0.06 + 0.2 * fract(h * 91.0) * fract(h * 91.0);
    vec3 tint = h > 0.975 ? uBead : h > 0.955 ? uAccent : uLine;
    c += step(1.0 - uStars, h) * smoothstep(size, size * 0.3, spot) * tint;
  } else {
    c = uBg * (0.96 + 0.07 * fbm(gl_FragCoord.xy / uRes.y * 5.0));
    vec2 hg = mat2(0.707, -0.707, 0.707, 0.707) * gl_FragCoord.xy / (uRes.y * 0.006);
    float tone = smoothstep(0.5, 0.9, cloud) * 0.5;
    c = mix(c, uBead, smoothstep(0.03, -0.03, length(fract(hg) - 0.5) - 0.6 * sqrt(tone)) * 0.6);
    float size = 0.05 + 0.12 * fract(h * 91.0);
    c = mix(c, h > 0.975 ? uAccent : uLine, step(1.0 - uStars * 0.8, h) * smoothstep(size, size * 0.4, spot));
  }
  return c;
}

float rule(float v, float w) {
  float d = abs(fract(v - 0.5) - 0.5) / max(w, 1e-4);
  return (1.0 - smoothstep(0.7 * uWeight, 1.5 * uWeight, d)) * smoothstep(0.42, 0.12, w);
}

// GRID
// the mesh drawn on the sheet: square, diamond, triangle or a web around each hole
float mesh(vec2 q, vec2 wq, float r) {
  if (uGrid < 0.5) {
    vec2 g = q / uCell;
    vec2 w = fwidth(g);
    return max(rule(g.x, w.x), rule(g.y, w.y));
  }
  if (uGrid < 1.5) {
    vec2 g = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q / uCell;
    vec2 w = fwidth(g);
    return max(rule(g.x, w.x), rule(g.y, w.y));
  }
  if (uGrid < 2.5) {
    vec3 g = vec3(q.x, 0.5 * q.x + 0.866 * q.y, 0.5 * q.x - 0.866 * q.y) / (uCell * 1.3);
    vec3 w = fwidth(g);
    return max(rule(g.x, w.x), max(rule(g.y, w.y), rule(g.z, w.z)));
  }
  float spokes = atan(wq.y, wq.x) / 6.2832 * 36.0;
  float hoops = sqrt(r) / (uCell * 0.55);
  float edge = smoothstep(SPACING * 0.5, SPACING * 0.42, max(abs(wq.x), abs(wq.y)));
  float sw = 36.0 / 6.2832 * length(fwidth(wq)) / max(r, 0.05);
  return max(rule(spokes, sw), rule(hoops, fwidth(hoops))) * edge;
}

vec3 tilt(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}

// BELT
// stones are geometry drawn after this pass; here only their dust
const float BELT_Y = 0.15;
${LANE}
float beltDust(vec3 ro, vec3 rd, float tmax) {
  vec3 lo = tilt(ro - vec3(0.0, BELT_Y, 0.0), uBeltTilt);
  vec3 ld = tilt(rd, uBeltTilt);
  float tm = -lo.y / (abs(ld.y) < 1e-4 ? 1e-4 : ld.y);
  if (tm <= 0.0 || tm >= tmax) return 0.0;
  vec2 m = lo.xz + ld.xz * tm;
  float rr = (length(m) - uBeltR - lane(atan(m.y, m.x) - uTime * BELT_SPEED).x) / (0.5 * uBeltW);
  return exp(-rr * rr * 2.5) * (0.4 + 0.6 * fbm(m * 2.5 + uSeed)) * smoothstep(0.0, 0.25, abs(ld.y));
}

// TONE
// one color shaded the way this world draws: paint, halftone or a hard two-tone
const vec3 SUN = vec3(-0.5145, 0.4287, 0.7432);
vec3 tone(vec3 c, vec3 n, float grit) {
  float d = dot(n, SUN);
  if (uBodyLook > 1.5) return mix(mix(c, VOID, 0.55), c, step(0.05, d));
  float lit = smoothstep(-0.3, 0.8, d);
  if (uBodyLook > 0.5) {
    lit = clamp(lit * (0.75 + 0.5 * grit), 0.0, 1.0);
    vec2 g = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / (uRes.y * 0.0075);
    return mix(uBg, c, smoothstep(0.02, -0.02, length(fract(g) - 0.5) - 0.62 * sqrt(1.0 - lit)));
  }
  return c * (0.1 + 0.9 * lit) * (0.8 + 0.4 * grit);
}

// SAUCER
// one tiny visitor per well, drifting on a slow loop
const float UFO_R = 0.014; // change saucer size here
const float UFO_SPEED = 0.12; // change how fast the saucer wanders here
// WANDER
// two detuned loops so the path never quite repeats
vec3 ufoAt() {
  float t = uTime * UFO_SPEED + uSeed;
  float a = t + 0.6 * sin(t * 1.7);
  float r = 2.6 + 0.7 * sin(t * 1.3 + 1.0);
  return vec3(r * cos(a), 1.7 + 0.25 * sin(t * 2.3) + 0.004 * sin(uTime * 3.1), r * sin(a));
}
float shell(vec3 o, vec3 rd, vec3 rad) {
  vec3 a = o / rad, b = rd / rad;
  float bb = dot(b, b), ab = dot(a, b), h = ab * ab - bb * (dot(a, a) - 1.0);
  return h < 0.0 ? -1.0 : (-ab - sqrt(h)) / bb;
}
float saucer(vec3 ro, vec3 rd, float tmax, out vec3 nrm, out float part, out vec3 lp) {
  vec3 c = ufoAt();
  float rock = 0.1 * sin(uTime * 0.9);
  vec3 o = tilt(ro - c, rock);
  vec3 d = tilt(rd, rock);
  float best = tmax;
  part = -1.0;
  nrm = vec3(0.0, 1.0, 0.0);
  lp = vec3(0.0);
  vec3 hull = vec3(UFO_R, UFO_R * 0.3, UFO_R);
  float t = shell(o, d, hull);
  if (t > 0.0 && t < best) { best = t; part = 0.0; lp = o + d * t; nrm = lp / (hull * hull); }
  vec3 dc = vec3(0.0, UFO_R * 0.18, 0.0);
  t = ball(o, d, vec4(dc, UFO_R * 0.5));
  if (t > 0.0 && t < best) { best = t; part = 1.0; lp = o + d * t; nrm = lp - dc; }
  vec3 bc = vec3(0.0, -UFO_R * 0.2, 0.0);
  vec3 low = vec3(UFO_R * 0.5, UFO_R * 0.18, UFO_R * 0.5);
  t = shell(o - bc, d, low);
  if (t > 0.0 && t < best) { best = t; part = 2.0; lp = o + d * t; nrm = (lp - bc) / (low * low); }
  nrm = tilt(normalize(nrm), -rock);
  return best;
}
vec3 ufoShade(vec3 n, float part, vec3 lp, vec3 rd) {
  float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
  vec3 dome = tone(mix(uBead, uLine, 0.3), n, 0.5) + uLine * rim * 0.5;
  float band = smoothstep(UFO_R * 0.14, 0.0, abs(lp.y) - UFO_R * 0.025);
  float groove = smoothstep(UFO_R * 0.03, 0.0, abs(length(lp.xz) - UFO_R * 0.72));
  vec3 base = mix(uLine, uBg, part > 1.5 ? 0.55 : 0.2 + 0.4 * groove);
  vec3 c = tone(base, n, 0.5);
  if (uBodyLook < 0.5) {
    // CHROME
    // the hull mirrors a sky over a hard dark horizon
    vec3 rf = reflect(rd, n);
    vec3 env = rf.y > 0.0 ? mix(uLine, uBg + uBead * 0.25, smoothstep(0.0, 0.7, rf.y)) : mix(uBg * 0.4, uAccent * 0.5, smoothstep(0.0, -0.5, rf.y));
    c = mix(env, base, 0.25) * (1.0 - 0.6 * groove);
  }
  // LIGHTS
  // a chase of lamps round the rim
  float ang = atan(lp.z, lp.x) / 6.2832 * 14.0;
  float lamp = smoothstep(0.32, 0.18, length(vec2(fract(ang) - 0.5, lp.y / (UFO_R * 0.06)) * vec2(1.0, 0.5)));
  float on = 0.35 + 0.65 * step(0.5, fract(floor(ang) / 3.0 - uTime * 0.9));
  c = mix(c, mix(uBg, uAccent, 0.5), band * 0.6);
  vec3 hull = mix(c, uAccent * 1.3, lamp * on * step(UFO_R * 0.8, length(lp.xz))) + uLine * rim * 0.25;
  return part > 0.5 && part < 1.5 ? dome : hull;
}
// LIGHT
// parallel rays at rising distance, the closest bent the most, as gravity bends light
const int RAYS = 5; // change how many light rays here
const float BEND = 0.7; // change how hard the hole bends light here
const float GLOW_W = 0.3; // change how wide rays glow here
const float SPREAD = 0.14; // change the rainbow fringe width here
vec4 bent(vec2 wq) {
  float line = 0.0, glow = 0.0, pulse = 0.0, near = 1e9;
  float px = length(fwidth(wq));
  float r = length(wq);
  float th = mod(atan(wq.y, wq.x) - uSeed * 0.9, 6.2832);
  float far = smoothstep(9.0, 6.0, r);
  for (int i = 0; i < RAYS * uOne; i++) {
    float b = 0.9 + 0.85 * float(i);
    float k = 1.0 / (1.0 + BEND / b);
    float a = k * th;
    if (a < 0.01 || a > 3.13) continue;
    float f = r * sin(a) - b;
    float w = max(px * (abs(sin(a)) + k * abs(cos(a))), 1e-4);
    float keep = far * smoothstep(0.3, 0.05, w);
    float lift = 0.4 + 0.8 * BEND / b;
    line = max(line, (1.0 - smoothstep(0.6 * uWeight, 1.4 * uWeight, abs(f) / w)) * keep);
    glow += exp(-abs(f) / (GLOW_W * lift)) * keep * lift * 0.6;
    if (abs(f) < abs(near)) near = f / lift;
    // PHOTONS
    // comets with a fading tail, brighter on the rays bent hardest
    float ph = fract(-b * cos(a) / sin(a) / 3.5 - uTime * 0.45 + float(i) * 0.37);
    float tail = smoothstep(0.5, 0.97, ph) * smoothstep(1.0, 0.97, ph);
    pulse = max(pulse, tail * tail * exp(-abs(f) / (GLOW_W * 0.35)) * keep * lift);
  }
  return vec4(line, min(glow, 1.0), min(pulse, 1.0), near);
}

// PORTAL
// the inside of every hole: dark with a faint breathing glow, no pattern
vec3 portal(vec2 c) {
  float r = length(c);
  vec3 sheen = mix(uFromAccent, uToAccent, uMix);
  float heart = exp(-r * r * 6.0) * (0.75 + 0.25 * sin(uTime * 0.6));
  return VOID + sheen * HEART * heart * (1.0 - uDeep);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float lens = LENS * mix(0.72, 1.0, smoothstep(0.6, 1.3, uRes.x / uRes.y));
  vec3 ro = uRo;
  // LENS
  // going through, every ray bends round a point mass
  float r2 = dot(uv, uv);
  vec2 sv = uBend > 0.0 ? uv - uBend * uBend * uv / max(r2, 1e-6) : uv;
  // RIPPLE
  // as the lens lets go, one gravitational wave runs out and shakes space once
  if (uRipple > 0.0 && uRipple < 1.0) {
    float d = sqrt(r2) - uRipple * 1.4;
    sv += uv / max(sqrt(r2), 1e-3) * RIPPLE * sin(d * 14.0) * exp(-d * d * 22.0) * (1.0 - uRipple);
  }
  vec3 rd = normalize(uFw * lens + uRt * sv.x + uUp * sv.y);

  // MARCH
  // anything past the throat is the hole
  float t = 0.0;
  bool hit = false;
  bool hole = false;
  for (int i = 0; i < 170 * uOne; i++) {
    vec3 at = ro + rd * t;
    if (at.y < -DEPTH) { hole = true; break; }
    float f = field(at);
    if (f < 0.0012 * (1.0 + t * 0.15)) { hit = true; break; }
    t += max(f * 0.85, 0.002);
    if (t > FAR) break;
  }
  // GRAZE
  // a ray that runs out of steps is skimming the sheet, so it counts as on it
  if (!hole && t < FAR) hit = true;
  vec3 p = ro + rd * t;

  // OCCLUSION
  // bodies hide whatever lies behind them, the hole included
  float reach = hole ? (-DEPTH - ro.y) / min(rd.y, -1e-4) : hit ? t : FAR;
  float id;
  vec4 b;
  float tb = bodies(ro, rd, id, b);
  vec3 un = vec3(0.0, 1.0, 0.0), lp = vec3(0.0);
  float part = -1.0;
  float ts = FAR;
  float dust = uBelt > 0.5 && tb >= reach ? beltDust(ro, rd, reach) : 0.0;
  float tu = uSaucer > 0.5 ? saucer(ro, rd, min(min(reach, tb), ts), un, part, lp) : FAR;

  vec3 col;
  if (uSaucer > 0.5 && part > -0.5) {
    col = ufoShade(un, part, lp, rd);
  } else if (tb < reach) {
    col = dressed(normalize(ro + rd * tb - b.xyz), id, rd);
  } else if (hole) {
    col = portal(wrap((ro + rd * reach).xz) / THROAT);
  } else {
    if (hit) {
      // MESH
      // the grid, plus rings of equal depth that run down the well
      vec2 wq = wrap(p.xz);
      float r = length(wq);
      float sink = dip(r) / DEPTH;
      float ringV = dip(r) * uRings - uTime * FLOW;
      float grid = mesh(p.xz, wq, r);
      float ring = uRings > 0.0 ? rule(ringV, fwidth(dip(r) * uRings)) * smoothstep(0.12, 0.7, slopeAt(r)) : 0.0;
      // DARK
      // the sheet and everything on it goes black on the way down
      float dark = smoothstep(0.3, 0.92, sink);
      float lost = smoothstep(0.55, 0.97, sink);
      vec3 here = uPrint < 0.5 ? uBg : uBg * (0.96 + 0.07 * fbm(gl_FragCoord.xy / uRes.y * 5.0));
      // SURFACE
      // what lies between the lines: nothing, a checker, bands of depth or a halftone of depth
      if (uFill > 0.5 && uFill < 1.5) {
        vec2 ck = floor((uGrid > 0.5 && uGrid < 1.5 ? mat2(0.7071, -0.7071, 0.7071, 0.7071) * p.xz : p.xz) / uCell);
        here = mix(here, uLine, 0.07 * mod(ck.x + ck.y, 2.0) * exp(-t * 0.05));
      } else if (uFill > 1.5 && uFill < 2.5) {
        here = mix(here, uAccent, 0.5 * floor(pow(sink, 0.7) * 7.0) / 7.0);
      } else if (uFill > 2.5) {
        vec2 hg = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / (uRes.y * 0.012);
        here = mix(here, uBead, (uPrint < 0.5 ? 0.3 : 0.7) * smoothstep(0.04, -0.04, length(fract(hg) - 0.5) - 0.7 * sqrt(sink)));
      }
      float halo = pow(sink, 1.3) * (1.0 - dark);
      vec3 fill = mix(here + uAccent * halo * (uPrint < 0.5 ? 0.3 : -0.06), VOID, dark);
      float fade = exp(-t * HAZE);
      col = mix(fill, uLine, grid * (0.3 + 0.7 * fade) * (1.0 - lost));
      col = mix(col, uAccent, ring * (0.35 + 0.65 * fade) * (1.0 - lost));
      if (uLight > 0.5) {
        vec4 lb = bent(wq);
        float shown = (1.0 - lost) * (0.4 + 0.6 * fade);
        lb.xyz *= shown;
        vec3 hot = uPrint < 0.5 ? vec3(1.0, 0.97, 0.9) : uAccent;
        if (uBodyLook < 0.5) {
          // PAINT
          // soft glow with a rainbow edge that widens where light bends hardest
          float c = clamp(lb.w / SPREAD, -1.0, 1.0);
          vec3 fringe = 0.55 + 0.45 * cos(6.2832 * (c * 0.4 + vec3(0.0, 0.33, 0.67)));
          float edge = smoothstep(1.0, 0.2, abs(lb.w / SPREAD)) * (1.0 - lb.x) * shown;
          col = mix(col, uBead, lb.y * 0.3);
          col = mix(col, fringe * mix(uBead, vec3(1.0), 0.5), edge * 0.45);
          col = mix(col, uBead, lb.x * 0.85);
          col = mix(col, hot, lb.z);
        } else if (uBodyLook < 1.5) {
          // DOTS
          // the glow printed as a halftone that swells toward each ray
          vec2 hg = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / (uRes.y * 0.007);
          float dots = smoothstep(0.06, -0.06, length(fract(hg) - 0.5) - max(0.6 * sqrt(lb.y), 0.75 * lb.z));
          col = mix(col, uBead, lb.x * 0.85);
          col = mix(col, mix(uBead, uAccent, smoothstep(0.1, 0.4, lb.z)), dots * 0.8);
        } else {
          // INKS
          // a bold band with a second ink knocked off register
          float aa = min(fwidth(lb.w), 0.008) + 1e-4;
          float band = (1.0 - smoothstep(0.026 - aa, 0.026 + aa, abs(lb.w))) * shown;
          float off = (1.0 - smoothstep(0.018 - aa, 0.018 + aa, abs(lb.w - 0.045))) * shown;
          col = mix(col, uAccent, off * 0.8);
          col = mix(col, uBead, max(band, lb.x));
          col = mix(col, uBg, step(0.45, lb.z) * band);
        }
      }
    } else {
      col = sky(rd);
    }
  }

  // DUST
  if (ts >= FAR && part < -0.5) col = mix(col, uLine, dust * 0.12);

  // INSIDE
  // the mirrored world inside the ring sinks to dark, so only the bend shows
  if (uBend > 0.0) col = mix(col, VOID, 0.7 * smoothstep(uBend * 1.05, uBend * 0.4, sqrt(r2)));

  // PASSAGE
  // between worlds the hole's liquid fills the view; the next world opens straight out of it
  float open = smoothstep(uIris, uIris - 0.12, length(uv));
  if (open < 1.0) col = mix(portal(uv * NEAR), col, open);

  // PRINT
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col *= 1.0 - 0.22 * dot(uv, uv) * (1.0 - lum * 0.6);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);

  // DEPTH
  // so the stones drawn next hide behind planets and the sheet
  float tz = min(reach, min(tb, tu));
  vec4 clip = uViewProj * vec4(ro + rd * min(tz, FAR), 1.0);
  gl_FragDepth = tz < FAR ? clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0) : 1.0;
}
`;

// POST
// smooths every edge the march leaves hard, then lays the grain over the result
export const POST_FS = /* glsl */ `${HEAD}
uniform sampler2D uMap;
uniform vec2  uRes;
uniform float uTime;
out vec4 outColor;

const float GRAIN = 0.035; // change grain here
const float SPAN = 8.0;
const vec3 LUMA = vec3(0.299, 0.587, 0.114);

float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec2 px = 1.0 / uRes;
  vec2 uv = gl_FragCoord.xy * px;
  vec3 m = texture(uMap, uv).rgb;
  float nw = dot(texture(uMap, uv + vec2(-1.0, 1.0) * px).rgb, LUMA);
  float ne = dot(texture(uMap, uv + vec2(1.0, 1.0) * px).rgb, LUMA);
  float sw = dot(texture(uMap, uv + vec2(-1.0, -1.0) * px).rgb, LUMA);
  float se = dot(texture(uMap, uv + vec2(1.0, -1.0) * px).rgb, LUMA);
  float mid = dot(m, LUMA);
  float lo = min(mid, min(min(nw, ne), min(sw, se)));
  float hi = max(mid, max(max(nw, ne), max(sw, se)));
  vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float trim = max((nw + ne + sw + se) * 0.03125, 0.0078);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + trim), -SPAN, SPAN) * px;
  vec3 a = 0.5 * (texture(uMap, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(uMap, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture(uMap, uv - dir * 0.5).rgb + texture(uMap, uv + dir * 0.5).rgb);
  float lb = dot(b, LUMA);
  vec3 col = lb < lo || lb > hi ? a : b;
  float lum = dot(col, LUMA);
  col += (hash21(gl_FragCoord.xy + fract(uTime) * 53.0) - 0.5) * GRAIN * (1.0 - 0.5 * lum);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
