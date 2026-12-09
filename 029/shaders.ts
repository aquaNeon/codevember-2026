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
uniform float uIris;
uniform float uWarp;
out vec4 outColor;

const float THROAT = 0.55; // change throat radius here
const float DEPTH = 3.2; // change how deep the well is here, with END_Y in well.ts
const float WIDTH = 1.5; // change how wide the well spreads here
const float LENS = 2.4; // change field of view here
const float FLOW = 0.5; // change how fast rings run down the well here
const float BEADS = 28.0; // change how many streams run into each well here
const float HAZE = 0.012; // change how far the field of wells stays visible here
const float SWIRL = 0.16; // change the faint swirl inside the hole here
const float FAR = 70.0;
const float SPACING = 14.0; // change distance between wells here
const int BODIES = 5;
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

// LATTICE
// wells repeat forever; each point belongs to its nearest one
vec2 wrap(vec2 v) {
  return mod(v + 0.5 * SPACING, SPACING) - 0.5 * SPACING;
}

// SHEET
// how far the mesh sags at radius r; vertical at the throat, flat far out
float dip(float r) {
  return DEPTH * exp(-sqrt(max(r - THROAT, 0.0) / WIDTH));
}
float slopeAt(float r) {
  float s = sqrt(max(r - THROAT, 1e-4) / WIDTH);
  return DEPTH * exp(-s) / (2.0 * WIDTH * s);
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
    float m = 2.0 * WIDTH * L / v;
    d = max(d, (THROAT + WIDTH * L * L - r) / sqrt(1.0 + m * m));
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
vec4 body(int i) {
  float fi = float(i);
  float k = hash21(vec2(fi, uSeed));
  float r = 2.6 + 0.75 * fi + 0.5 * k;
  float turn = (mod(fi, 2.0) < 0.5 ? 1.0 : -1.0) * (0.11 - 0.015 * fi);
  float a = fi * 2.4 + uSeed * 1.7 + uTime * turn;
  float size = 0.1 + 0.24 * hash21(vec2(uSeed, fi + 3.0));
  return vec4(r * cos(a), size + 0.2 + 0.3 * k - dip(r), r * sin(a), size);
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
  for (int k = 0; k < 2; k++) {
    vec2 at = k == 0 ? ro.xz : ahead;
    vec2 c = at - wrap(at);
    if (k == 1 && c == ro.xz - wrap(ro.xz)) break;
    vec3 o = ro - vec3(c.x, 0.0, c.y);
    for (int i = 0; i < BODIES; i++) {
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
  float around = n.x * 1.7 + n.z * 1.3;
  float lat = n.y * 3.0 + 1.6 * fbm(vec2(around * 1.5 + id * 9.0 + uSeed, n.y * 4.0));
  float band = fbm(vec2(lat * 2.2, id * 5.0 + uSeed));
  float stroke = fbm(vec2(around * 6.0, lat * 14.0));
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
  lit *= 0.75 + 0.5 * fbm(vec2(n.y * 5.0 + id * 3.0 + uSeed, (n.x + n.z) * 2.0));
  vec2 g = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / (uRes.y * 0.0075);
  float cover = smoothstep(0.02, -0.02, length(fract(g) - 0.5) - 0.62 * sqrt(1.0 - lit));
  return mix(uBg, ink, cover);
}

// SKY
// stars and a wash on painted worlds, ink dots and a halftone tint on printed ones
vec3 sky(vec3 ro, vec3 rd) {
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
    c += step(0.9, h) * smoothstep(size, size * 0.3, spot) * tint;
  } else {
    c = uBg * (0.96 + 0.07 * fbm(gl_FragCoord.xy / uRes.y * 5.0));
    vec2 hg = mat2(0.707, -0.707, 0.707, 0.707) * gl_FragCoord.xy / (uRes.y * 0.006);
    float tone = smoothstep(0.5, 0.9, cloud) * 0.5;
    c = mix(c, uBead, smoothstep(0.03, -0.03, length(fract(hg) - 0.5) - 0.6 * sqrt(tone)) * 0.6);
    float size = 0.05 + 0.12 * fract(h * 91.0);
    c = mix(c, h > 0.975 ? uAccent : uLine, step(0.92, h) * smoothstep(size, size * 0.4, spot));
  }
  float id;
  vec4 b;
  float t = bodies(ro, rd, id, b);
  if (id >= 0.0) {
    vec3 n = normalize(ro + rd * t - b.xyz);
    c = uPrint < 0.5 ? painted(n, id, rd) : printed(n, id);
  }
  return c;
}

float rule(float v, float w) {
  float d = abs(fract(v - 0.5) - 0.5) / max(w, 1e-4);
  return 1.0 - smoothstep(0.7, 1.5, d);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float lens = LENS * mix(0.72, 1.0, smoothstep(0.6, 1.3, uRes.x / uRes.y));
  vec3 ro = uRo;
  vec3 rd = normalize(uFw * lens + uRt * uv.x + uUp * uv.y);

  // MARCH
  // anything past the throat is the hole
  float t = 0.0;
  bool hit = false;
  bool hole = false;
  for (int i = 0; i < 170; i++) {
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

  vec3 col;
  if (hole) {
    // SWIRL
    // a faint turning in the dark, strongest at the edge of the hole
    vec2 c = wrap(p.xz) / THROAT;
    float rr = length(c);
    float arm = sin(atan(c.y, c.x) * 3.0 + rr * 9.0 - uTime * 1.6);
    col = VOID + uAccent * SWIRL * pow(rr, 5.0) * smoothstep(0.2, 1.0, arm);
  } else {
    // OCCLUSION
    float id;
    vec4 b;
    float tb = bodies(ro, rd, id, b);
    if (tb < t) hit = false;
    if (hit) {
      // MESH
      // lines of constant x and z, plus rings of equal depth that run down the well
      vec2 wq = wrap(p.xz);
      float r = length(wq);
      float sink = dip(r) / DEPTH;
      vec2 g = p.xz / uCell;
      vec2 gw = fwidth(g);
      float ringV = dip(r) / 0.26 - uTime * FLOW;
      float rw = fwidth(dip(r) / 0.26);
      float grid = max(rule(g.x, gw.x) * smoothstep(0.42, 0.12, gw.x), rule(g.y, gw.y) * smoothstep(0.42, 0.12, gw.y));
      float ring = rule(ringV, rw) * smoothstep(0.12, 0.7, slopeAt(r)) * smoothstep(0.5, 0.15, rw);
      // BEADS
      // matter streaming down the mesh into each well, one bead per spoke
      float spoke = atan(wq.y, wq.x) / 6.2832 * BEADS;
      float sid = floor(spoke);
      float run = dip(r) * 1.4 - uTime * (0.25 + 0.3 * hash21(vec2(sid, 3.0))) + hash21(vec2(sid, 7.0));
      vec2 bd = vec2((fract(spoke) - 0.5) * 6.2832 * r / BEADS, (fract(run) - 0.5) / (1.4 * max(slopeAt(r), 0.02)));
      bd.y *= sqrt(1.0 + slopeAt(r) * slopeAt(r));
      float bead = smoothstep(0.036, 0.024, length(bd)) * step(0.45, hash21(vec2(sid, 1.0))) * smoothstep(0.03, 0.12, sink);
      // DARK
      // the sheet and everything on it goes black on the way down
      float dark = smoothstep(0.3, 0.92, sink);
      float lost = smoothstep(0.55, 0.97, sink);
      vec3 here = uPrint < 0.5 ? uBg : uBg * (0.96 + 0.07 * fbm(gl_FragCoord.xy / uRes.y * 5.0));
      float halo = pow(sink, 1.3) * (1.0 - dark);
      vec3 fill = mix(here + uAccent * halo * (uPrint < 0.5 ? 0.3 : -0.06), VOID, dark);
      float fade = exp(-t * HAZE);
      col = mix(fill, uLine, grid * (0.3 + 0.7 * fade) * (1.0 - lost));
      col = mix(col, uAccent, ring * (0.35 + 0.65 * fade) * (1.0 - lost));
      col = mix(col, uBead, bead * fade * (1.0 - lost));
    } else {
      col = sky(ro, rd);
    }
  }

  // PASSAGE
  // the new world opens from the middle of the dark; streaks rush past during the crossing
  float ang = atan(uv.y, uv.x);
  float lane = hash21(vec2(floor(ang * 60.0), uSeed));
  float streak = step(0.82, lane) * smoothstep(0.0, 0.3, fract(length(uv) * (0.6 + lane) - uTime * (1.5 + lane)) ) ;
  streak *= smoothstep(1.0, 0.3, fract(length(uv) * (0.6 + lane) - uTime * (1.5 + lane))) * smoothstep(0.05, 0.5, length(uv));
  float open = smoothstep(uIris, uIris - 0.25, length(uv));
  col = mix(VOID, col, open);
  col += mix(uLine, uAccent, lane) * streak * uWarp * 0.5 * (1.0 - open * (1.0 - uWarp));

  // PRINT
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col *= 1.0 - 0.22 * dot(uv, uv) * (1.0 - lum * 0.6);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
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
