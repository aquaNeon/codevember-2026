const HEAD = /* glsl */ `precision highp float;
`;

const MAP = /* glsl */ `
const float HALF_PI = 1.5707963;
const float V_POW = 0.6;
`;

export const ORB_VS = /* glsl */ `${HEAD}
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

// LENS
// one glass sphere on still water, traced per pixel; the far world only sharpens inside it
export const ORB_FS = /* glsl */ `${HEAD}
${MAP}
uniform sampler2D uPano;
uniform vec2 uRes;
uniform float uTime;
uniform float uYaw;
uniform float uBias;
uniform float uPulses[8];
in vec2 vUv;
out vec4 outColor;

const vec3 C = vec3(0.0, 0.88, 0.0);
const float R = 1.0;
const vec3 DEEP = vec3(0.004, 0.006, 0.012);
const float GAIN = 4.0;
const float EXPO = 1.5; // change exposure here
const float BG_R = 0.05; // change background blur here
const float BLOOM = 0.18;
const float SHORE = 7.0; // change how fast the city's reflection fades down the ball here
const float TALL_AIM = 0.7; // change how low the ball sits on tall screens here, with TALL_AIM in orb.ts
const float TALL_BACK = 0.2; // change how much smaller the ball is on tall screens here, with TALL_BACK in orb.ts
const float TALL_FADE = 0.5; // change how much the ball's mirror image fades on tall screens here
const float DISC_N = 150.0;
const float DISC_R = 0.019; // change bokeh disc size here
const float DISC_GAIN = 0.24; // change bokeh disc brightness here
const float LOW_GAIN = 0.5; // change city light on the water seen in the ball here
const float GLINT = 0.55; // change edge highlight here
const float BG_GAIN = 0.1; // change background brightness here
const float WAVE = 2.5; // change ripple strength seen inside the ball here
vec3 gRt;

vec2 panoUv(vec3 rd) {
  float el = asin(clamp(rd.y, 0.0, 1.0));
  return vec2(atan(rd.x, -rd.z) / 6.2831853 + 0.5, pow(el / HALF_PI, V_POW));
}
vec3 sky(vec3 rd, float lod) {
  float el = asin(clamp(rd.y, 0.0, 1.0));
  float az = atan(rd.x, -rd.z);
  vec2 uv = vec2(az / 6.2831853 + 0.5, pow(el / HALF_PI, V_POW));
  lod = max(lod + uBias, 0.0);
  vec4 tex = textureLod(uPano, uv, lod);
  vec3 c = tex.rgb * tex.rgb * GAIN;
  vec3 halo = textureLod(uPano, uv, lod + 4.0).rgb;
  c += halo * halo * GAIN * BLOOM;
  return c;
}
vec2 ripple(vec2 p) {
  float d = length(p);
  float amp = 0.02 / (1.0 + d * 0.22);
  vec2 g = vec2(0.0);
  g += vec2(0.8, 0.6) * cos(dot(p, vec2(0.8, 0.6)) * 2.1 + uTime * 0.9) * 0.6;
  g += vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.5, 0.86)) * 3.7 - uTime * 1.3) * 0.4;
  g += vec2(0.3, -0.95) * cos(dot(p, vec2(0.3, -0.95)) * 7.3 + uTime * 1.9) * 0.25;
  g += vec2(-0.9, -0.4) * cos(dot(p, vec2(-0.9, -0.4)) * 13.0 - uTime * 2.6) * 0.12;
  g *= amp;
  float rc = sqrt(R * R - C.y * C.y);
  float e = max(d - rc, 0.0);
  float ring = cos(e * 16.0 - uTime * 2.4) * exp(-e * 0.9) * 0.03;
  for (int i = 0; i < 8; i++) {
    float a = uPulses[i];
    if (a > 7.0) continue;
    float x = e - a * 1.6;
    ring += cos(e * 9.0 - a * 7.0) * exp(-x * x * 3.0) * 0.22 * exp(-a * 0.8);
  }
  return g + (p / max(d, 1e-3)) * ring;
}
vec3 lakeNormal(vec3 ro, vec3 rd) {
  if (rd.y >= 0.0) return vec3(0.0, 1.0, 0.0);
  vec3 p = ro - rd * (max(ro.y, 0.001) / rd.y);
  vec2 g = ripple(p.xz) * WAVE;
  return normalize(vec3(-g.x, 1.0, -g.y));
}
vec3 skyOrLake(vec3 rd, float lod, vec3 n) {
  vec3 c = sky(vec3(rd.x, abs(rd.y), rd.z), lod);
  if (rd.y < 0.0) {
    vec3 r = reflect(rd, n);
    r.y = abs(r.y);
    float f = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
    vec3 low = normalize(vec3(r.x, r.y * 0.3 + 0.02, r.z));
    float near = exp(rd.y * SHORE);
    c = mix(DEEP, sky(r, lod + 1.0) * mix(0.06, 1.0, near) + sky(low, 3.5) * LOW_GAIN * mix(0.25, 1.0, near), max(f, 0.3));
  }
  return c;
}
float hitSphere(vec3 ro, vec3 rd) {
  vec3 oc = ro - C;
  float b = dot(oc, rd), c = dot(oc, oc) - R * R, h = b * b - c;
  if (h < 0.0) return -1.0;
  return -b - sqrt(h);
}
vec3 through(vec3 p, vec3 rd, vec3 n, float ior, out vec3 p2) {
  vec3 r1 = refract(rd, n, 1.0 / ior);
  p2 = p + r1 * (-2.0 * dot(r1, n) * R);
  vec3 n2 = (p2 - C) / R;
  vec3 r2 = refract(r1, -n2, ior);
  if (dot(r2, r2) < 0.5) r2 = reflect(r1, -n2);
  r2.y = -r2.y;
  r2 -= 2.0 * dot(r2, gRt) * gRt;
  p2 -= 2.0 * dot(p2 - C, gRt) * gRt;
  return r2;
}
vec3 sheen(vec3 r) {
  return sky(normalize(vec3(r.x, abs(r.y) * 0.5 + 0.35, r.z)), 5.5) * mix(0.25, 1.0, smoothstep(-0.3, 0.25, r.y));
}
vec3 glass(vec3 ro, vec3 rd, float t) {
  vec3 p = ro + rd * t;
  vec3 n = (p - C) / R;
  float cosi = max(dot(-rd, n), 0.0);
  float f = 0.04 + 0.96 * pow(1.0 - cosi, 5.0);
  vec3 r = reflect(rd, n);
  vec3 refl = sheen(r);
  vec3 q;
  vec3 dr = through(p, rd, n, 1.497, q);
  vec3 dg = through(p, rd, n, 1.5, q);
  vec3 db = through(p, rd, n, 1.504, q);
  vec3 wn = lakeNormal(q, dg);
  vec3 refr = vec3(skyOrLake(dr, 0.0, wn).r, skyOrLake(dg, 0.0, wn).g, skyOrLake(db, 0.0, wn).b);
  refr *= vec3(0.96, 0.985, 1.0) * (0.55 + 0.45 * smoothstep(0.0, 0.35, cosi));
  vec3 col = mix(refr, refl, f) + refl * pow(1.0 - cosi, 10.0) * 0.5;
  return col;
}
// DISCS
// sparse far lights open into separate soft circles, one per cell around the horizon
vec3 discs(vec3 rd) {
  float cell = 6.2831853 / DISC_N;
  vec2 at = vec2(atan(rd.x, -rd.z), asin(clamp(rd.y, 0.0, 1.0)));
  vec2 id = floor(at / cell);
  vec3 sum = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = id + vec2(float(i), float(j));
      if (c.y < 0.0) continue;
      vec2 w = vec2(mod(c.x + DISC_N * 0.5, DISC_N), c.y);
      float h = fract(sin(dot(w, vec2(127.1, 311.7))) * 43758.5453);
      float h2 = fract(h * 91.7);
      if (h2 < 0.3) continue;
      vec2 ctr = (c + 0.5 + (vec2(h, h2) - 0.5) * 0.7) * cell;
      float rad = DISC_R * (0.55 + 0.7 * fract(h * 17.3));
      ctr.y = max(ctr.y, rad + 0.006);
      float d = length(at - ctr) / rad;
      if (d > 1.0) continue;
      vec2 uv = vec2(ctr.x / 6.2831853 + 0.5, pow(ctr.y / HALF_PI, V_POW));
      vec3 col = textureLod(uPano, uv, 2.0 + uBias).rgb;
      col = col * col * GAIN;
      float lum = dot(col, vec3(0.3, 0.5, 0.2));
      col = max(mix(vec3(lum), col, 1.7), 0.0) * smoothstep(0.125, 0.03, ctr.y);
      float shape = smoothstep(1.0, 0.9, d) * (0.65 + 0.35 * smoothstep(0.45, 1.0, d));
      sum += col * shape * smoothstep(0.02, 0.2, lum);
    }
  }
  return sum * DISC_GAIN;
}
// BOKEH
// a disc of taps weighted toward highlights, so far lights open into circles
vec3 bokeh(vec3 rd) {
  vec2 uv = panoUv(rd);
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  float spin = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
  for (int i = 0; i < 24; i++) {
    float a = float(i) * 2.39996 + spin;
    float r = sqrt((float(i) + 0.5) / 24.0) * BG_R;
    vec2 o = vec2(cos(a) / 6.2831853, sin(a) / HALF_PI * 0.75) * r;
    vec3 c = textureLod(uPano, vec2(uv.x + o.x, abs(uv.y + o.y)), 3.9 + uBias).rgb;
    c = c * c * GAIN;
    float w = 1.0 + dot(c, vec3(4.0));
    sum += c * w;
    wsum += w;
  }
  return sum / wsum * BG_GAIN;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float fit = min(1.0, uRes.x / uRes.y * 1.25);
  float cy = cos(uYaw), sy = sin(uYaw);
  float tall = smoothstep(1.0, 0.6, uRes.x / uRes.y);
  vec3 eye = vec3(0.0, 1.0, 8.6 / fit * (1.0 + TALL_BACK * tall));
  vec3 ro = vec3(eye.x * cy + eye.z * sy, eye.y, -eye.x * sy + eye.z * cy);
  vec3 fw = normalize(vec3(0.0, 0.62 + TALL_AIM * tall, 0.0) - ro);
  vec3 rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, fw);
  vec3 rd = normalize(fw * 2.9 + rt * uv.x + up * uv.y);
  gRt = rt;

  float focus = length(ro - C);
  float ts = hitSphere(ro, rd);
  float tw = rd.y < 0.0 ? -ro.y / rd.y : -1.0;

  // EDGE
  // coverage from how far the ray passes the ball, in pixels
  vec3 oc = C - ro;
  float tca = dot(oc, rd);
  float dc = sqrt(max(dot(oc, oc) - tca * tca, 0.0));
  float cov = clamp(0.5 - (dc - R) / (tca / (uRes.y * 2.9)), 0.0, 1.0);
  if (tw > 0.0 && tw < (ts > 0.0 ? ts : tca)) cov = 0.0;

  vec3 col = vec3(0.0);
  if (cov < 1.0) {
    if (tw > 0.0) {
      vec3 p = ro + rd * tw;
      vec2 g = ripple(p.xz);
      vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
      vec3 r = reflect(rd, n);
      r.y = abs(r.y);
      float f = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
      float blur = mix(1.4, 5.0, smoothstep(0.5, 14.0, abs(tw - focus)));
      float th = hitSphere(p, r);
      vec3 mir = sky(r, blur) * 0.55;
      if (th > 0.0) mir = mix(mir, glass(p, r, th), 1.0 - TALL_FADE * tall);
      col = mix(DEEP, mir, max(f, 0.5));
      float rc = sqrt(R * R - C.y * C.y);
      float e = length(p.xz) - rc;
      col *= 0.55 + 0.45 * smoothstep(0.0, 0.07, e);
      float hz = smoothstep(0.05, 0.0, -rd.y);
      if (hz > 0.0) col = mix(col, bokeh(vec3(rd.x, -rd.y, rd.z)), hz);
    } else {
      col = bokeh(rd) + discs(rd);
    }
  }
  if (cov > 0.0) {
    vec3 g = ts > 0.0 ? glass(ro, rd, ts) : sheen(reflect(rd, normalize(ro + rd * tca - C)));
    // GLINT
    // one short arc near the upper right rim, fixed to the view
    vec3 gn = normalize(ro + rd * (ts > 0.0 ? ts : tca) - C);
    vec2 gp = vec2(dot(gn, rt), dot(gn, up));
    float ga = atan(gp.y, gp.x) - 0.82;
    float gr = (length(gp) - 0.84) / 0.022;
    g += vec3(0.85, 0.9, 1.0) * GLINT * exp(-gr * gr) * exp(-ga * ga / 0.02);
    col = mix(col, g, cov);
  }

  col *= EXPO * (1.0 - 0.3 * dot(uv, uv));
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  float n = fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453);
  outColor = vec4(col + (n - 0.5) / 255.0, 1.0);
}
`;
const PANO_HEAD = /* glsl */ `${HEAD}
${MAP}
in vec2 vUv;
out vec4 outColor;
const mat2 M2 = mat2(0.8, -0.6, 0.6, 0.8);
float hash(vec2 p) {
  p = 50.0 * fract(p * 0.3183099 + vec2(0.71, 0.113));
  return fract(p.x * p.y * (p.x + p.y));
}
float noise(vec2 x) {
  vec2 p = floor(x), w = fract(x);
  vec2 u = w * w * (3.0 - 2.0 * w);
  return mix(mix(hash(p), hash(p + vec2(1.0, 0.0)), u.x),
             mix(hash(p + vec2(0.0, 1.0)), hash(p + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = M2 * p * 2.02; a *= 0.5; }
  return s;
}
vec3 dirOf(vec2 uv, out float az, out float el) {
  az = (uv.x - 0.5) * 6.2831853;
  el = pow(uv.y, 1.0 / V_POW) * HALF_PI;
  return vec3(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
}
`;

// CITY
// towers are real boxes on a street grid, walked cell by cell from the ball's spot
export const CITY_FS = /* glsl */ `${PANO_HEAD}
const float CS = 0.5;
const vec3 HAZE = vec3(0.04, 0.018, 0.036);
vec3 neon(float h) {
  if (h < 0.25) return vec3(1.0, 0.08, 0.55);
  if (h < 0.5) return vec3(0.1, 0.85, 1.0);
  if (h < 0.75) return vec3(1.0, 0.45, 0.08);
  return vec3(0.55, 0.3, 1.0);
}
vec3 night(vec3 rd) {
  float y = max(rd.y, 0.0);
  vec3 c = mix(vec3(0.05, 0.022, 0.045), vec3(0.004, 0.006, 0.018), pow(y, 0.4));
  vec2 cp = rd.xz / (y + 0.12);
  float cl = smoothstep(0.35, 0.8, fbm(cp * 0.7 + 2.0));
  return c + vec3(0.04, 0.018, 0.03) * cl * exp(-y * 3.0);
}
const vec2 P_PEARL = vec2(-1.5, -8.0);
const vec2 P_TOWER = vec2(0.6, -9.7);
const vec2 P_SWFC = vec2(1.75, -9.1);
const vec2 P_JIN = vec2(0.1, -8.7);
float core(vec2 c, vec2 at, float w) {
  vec2 d = c - at;
  return exp(-dot(d, d) / w);
}
float tall(vec2 id) {
  vec2 c = (id + 0.5) * CS;
  float k = core(c, vec2(0.0, -9.0), 14.0) + 0.7 * core(c, vec2(8.0, -5.0), 8.0);
  k += 0.6 * core(c, vec2(-9.0, 3.0), 10.0) + 0.5 * core(c, vec2(2.0, 10.0), 12.0);
  float h = 0.25 + 0.5 * hash(id) + k * (0.6 + 4.2 * pow(hash(id + 7.3), 3.0));
  float near = min(min(length(c - P_PEARL), length(c - P_TOWER)), min(length(c - P_SWFC), length(c - P_JIN)));
  return hash(id + 3.1) < 0.14 || near < 0.75 ? 0.0 : h;
}
bool box(vec3 ro, vec3 rd, vec3 lo, vec3 hi, out float t, out vec3 n) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (lo - ro) * inv, t1 = (hi - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z), tf = min(min(tmax.x, tmax.y), tmax.z);
  t = tn;
  n = -sign(rd) * step(tmin.yzx, tmin.xyz) * step(tmin.zxy, tmin.xyz);
  return tn < tf && tn > 0.0;
}
// LANDMARKS
// four hero towers as distance fields
const mat2 R45 = mat2(0.7071, -0.7071, 0.7071, 0.7071);
float sdBox2(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float sdCap(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}
vec2 land(vec3 p) {
  vec3 q = p - vec3(P_PEARL.x, 0.0, P_PEARL.y);
  float d = sdCap(q, vec3(0.0), vec3(0.0, 3.2, 0.0), 0.07);
  d = min(d, length(q - vec3(0.0, 1.0, 0.0)) - 0.42);
  d = min(d, length(q - vec3(0.0, 2.55, 0.0)) - 0.34);
  d = min(d, length(q - vec3(0.0, 3.25, 0.0)) - 0.14);
  d = min(d, sdCap(q, vec3(0.0, 3.25, 0.0), vec3(0.0, 4.4, 0.0), 0.018));
  for (int i = 0; i < 3; i++) {
    float a = float(i) * 2.0944 + 0.5;
    vec3 leg = vec3(cos(a), 0.0, sin(a));
    d = min(d, sdCap(q, leg * 0.75, vec3(0.0, 0.95, 0.0), 0.05));
    d = min(d, sdCap(q, leg * 0.17, leg * 0.17 + vec3(0.0, 2.5, 0.0), 0.045));
  }
  vec2 res = vec2(d, 1.0);

  q = p - vec3(P_TOWER.x, 0.0, P_TOWER.y);
  float k = clamp(q.y / 6.0, 0.0, 1.0);
  float a = k * 2.2;
  vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * q.xz;
  float w = mix(0.4, 0.2, k);
  d = max(sdBox2(r, vec2(w * 0.75)) - w * 0.25, abs(q.y - 3.0) - 3.0) * 0.7;
  if (d < res.x) res = vec2(d, 2.0);

  q = p - vec3(P_SWFC.x, 0.0, P_SWFC.y);
  k = clamp(q.y / 4.7, 0.0, 1.0);
  vec2 s = R45 * q.xz;
  d = max(sdBox2(s, vec2(0.32, mix(0.32, 0.045, smoothstep(0.25, 1.0, k)))), abs(q.y - 2.35) - 2.35);
  d = max(d, -sdBox2(vec2(s.x, q.y - 4.25), vec2(0.13, 0.16))) * 0.8;
  if (d < res.x) res = vec2(d, 3.0);

  q = p - vec3(P_JIN.x, 0.0, P_JIN.y);
  k = clamp(q.y / 4.0, 0.0, 1.0);
  w = 0.3 * (1.0 - 0.62 * pow(floor(k * 9.0) / 9.0, 1.6));
  d = max(sdBox2(q.xz, vec2(w)), abs(q.y - 2.0) - 2.0);
  d = min(d, sdCap(q, vec3(0.0, 4.0, 0.0), vec3(0.0, 4.6, 0.0), 0.02)) * 0.6;
  if (d < res.x) res = vec2(d, 4.0);
  return res;
}
vec2 landHit(vec3 ro, vec3 rd) {
  vec2 o = ro.xz - vec2(0.3, -9.0);
  float A = dot(rd.xz, rd.xz), B = dot(o, rd.xz), h = B * B - A * (dot(o, o) - 9.0);
  if (h < 0.0) return vec2(-1.0);
  float t = max((-B - sqrt(h)) / A, 0.0), end = (-B + sqrt(h)) / A;
  for (int i = 0; i < 110; i++) {
    vec2 m = land(ro + rd * t);
    if (m.x < 0.0015) return vec2(t, m.y);
    t += m.x;
    if (t > end) break;
  }
  return vec2(-1.0);
}
vec3 landCol(vec3 p, float id) {
  vec3 o = vec3(0.0);
  if (id < 1.5) {
    vec3 q = p - vec3(P_PEARL.x, 0.0, P_PEARL.y);
    float ball = step(length(q - vec3(0.0, 1.0, 0.0)), 0.44) + step(length(q - vec3(0.0, 2.55, 0.0)), 0.36);
    ball += step(length(q - vec3(0.0, 3.25, 0.0)), 0.16);
    float dots = smoothstep(0.38, 0.2, length(fract(vec2(atan(q.x, q.z) * 8.0, q.y * 26.0)) - 0.5));
    vec3 c = mix(vec3(0.7, 0.12, 1.0), vec3(1.0, 0.12, 0.5), 0.5 + 0.5 * sin(q.y * 3.0));
    o = c * (ball > 0.5 ? 0.9 + 1.8 * dots : 0.45 + 0.6 * dots);
  } else if (id < 2.5) {
    vec3 q = p - vec3(P_TOWER.x, 0.0, P_TOWER.y);
    float a = atan(q.x, q.z) + q.y / 6.0 * 2.2;
    float ring = smoothstep(0.42, 0.5, abs(fract(q.y * 2.2) - 0.5));
    float rib = smoothstep(0.45, 0.5, abs(fract(a * 0.955) - 0.5));
    float win = step(0.55, hash(floor(vec2(a * 40.0, q.y * 30.0))));
    o = vec3(0.55, 0.78, 1.0) * (ring * 0.8 + rib * 1.8 + win * 0.35) + 2.2 * smoothstep(5.75, 5.9, q.y);
  } else if (id < 3.5) {
    vec3 q = p - vec3(P_SWFC.x, 0.0, P_SWFC.y);
    vec2 s = R45 * q.xz;
    float edge = smoothstep(0.035, 0.0, abs(abs(s.x) - 0.32));
    float win = step(0.5, hash(floor(vec2((s.x + s.y) * 60.0, q.y * 30.0))));
    o = vec3(0.2, 0.5, 1.0) * (edge * 2.2 + win * 0.5 + 0.7 * smoothstep(3.9, 4.1, q.y));
  } else {
    vec3 q = p - vec3(P_JIN.x, 0.0, P_JIN.y);
    float win = step(0.35, hash(floor(vec2((q.x + q.z) * 70.0, q.y * 36.0))));
    float tier = smoothstep(0.4, 0.5, abs(fract(q.y * 2.25) - 0.5));
    o = vec3(1.0, 0.72, 0.3) * (win * 0.9 + tier * 1.3 + 2.0 * smoothstep(3.95, 4.1, q.y));
  }
  return o;
}
void main() {
  float az, el;
  vec3 rd = dirOf(vUv, az, el) + 1e-5;
  vec3 ro = vec3(0.0, 0.05, 0.0);
  vec3 col = night(rd);

  vec2 cell = floor(ro.xz / CS);
  vec2 stp = sign(rd.xz);
  vec2 dt = CS / abs(rd.xz);
  vec2 tm = ((cell + max(stp, 0.0)) * CS - ro.xz) / rd.xz;
  float best = -1.0, bh = 0.0, inset = 0.0;
  vec3 bn = vec3(0.0);
  vec2 bid = vec2(0.0);
  for (int i = 0; i < 150; i++) {
    float rr = length((cell + 0.5) * CS);
    if (rr > 4.6 && rr < 36.0) {
      float h = tall(cell);
      if (h > 0.0) {
        float ins = 0.05 + 0.1 * hash(cell + 1.3);
        float low = h > 1.5 ? h * (0.55 + 0.25 * hash(cell + 9.9)) : h;
        vec3 lo = vec3(cell.x * CS + ins, -0.3, cell.y * CS + ins);
        vec3 hi = vec3((cell.x + 1.0) * CS - ins, low, (cell.y + 1.0) * CS - ins);
        float t, t2;
        vec3 n, n2;
        bool a = box(ro, rd, lo, hi, t, n);
        bool b = h > 1.5 && box(ro, rd, lo + vec3(0.05, 0.0, 0.05), vec3(hi.x - 0.05, h, hi.z - 0.05), t2, n2);
        if (b && (!a || t2 < t)) { a = true; t = t2; n = n2; ins += 0.05; }
        if (a) { best = t; bn = n; bid = cell; bh = h; inset = ins; break; }
      }
    }
    float tnext = min(tm.x, tm.y);
    if (tnext > 40.0 || ro.y + rd.y * tnext > 6.6) break;
    if (tm.x < tm.y) { tm.x += dt.x; cell.x += stp.x; } else { tm.y += dt.y; cell.y += stp.y; }
  }

  vec2 lm = landHit(ro, rd);
  if (lm.x > 0.0 && (best < 0.0 || lm.x < best)) {
    vec3 p = ro + rd * lm.x;
    vec3 c = night(vec3(-rd.x, abs(rd.y) + 0.2, -rd.z)) * 0.5 + 0.008 + landCol(p, lm.y);
    col = mix(c, HAZE, 1.0 - exp(-lm.x * 0.03));
  } else if (best > 0.0) {
    vec3 p = ro + rd * best;
    bool xface = abs(bn.x) > 0.5;
    float u = xface ? p.z : p.x;
    float u0 = (xface ? bid.y : bid.x) * CS + inset;
    float wide = CS - 2.0 * inset;
    float ul = u - u0, v = p.y;
    float style = hash(bid + 5.7);
    vec2 wuv = vec2(u / 0.028, v / 0.036);
    vec2 wid = floor(wuv), wf = fract(wuv);
    float rnd = hash(wid + bid * 7.1 + (xface ? 13.0 : 29.0));
    float whole = step(0.84, hash(vec2(wid.y, bid.x + bid.y * 3.1)));
    float lit;
    vec3 wc;
    if (style < 0.4) {
      lit = step(0.45, rnd);
      wc = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.6), hash(bid + 2.0));
    } else if (style < 0.75) {
      lit = step(0.72, rnd);
      wc = mix(vec3(1.0, 0.7, 0.38), vec3(1.0, 0.5, 0.25), rnd);
    } else {
      lit = step(0.3, rnd) * step(0.5, fract(wid.y * 0.25 + hash(bid)));
      wc = vec3(0.55, 0.8, 1.0);
    }
    lit = max(lit, whole * 0.9);
    float pane = smoothstep(0.1, 0.18, wf.x) * smoothstep(0.9, 0.82, wf.x);
    pane *= smoothstep(0.18, 0.28, wf.y) * smoothstep(0.85, 0.75, wf.y);
    float vary = 0.35 + 1.3 * pow(hash(wid * 1.7 + bid), 2.0);
    vec3 c = night(reflect(rd, bn)) * 0.5 + 0.006 + wc * lit * pane * vary * 1.6;

    if (hash(bid + 8.8) > 0.6 && bh > 1.2) c = mix(c, neon(hash(bid + 2.2)) * 3.0, smoothstep(bh - 0.07, bh - 0.05, v));
    if (style > 0.75) c += neon(hash(bid + 6.6)) * 2.5 * smoothstep(0.014, 0.004, min(ul, wide - ul));
    if (hash(bid + 4.4) > 0.8 && bh > 0.8) {
      vec2 b = vec2(ul / wide, (v - bh * (0.3 + 0.3 * hash(bid + 6.0))) / 0.3);
      if (b.x > 0.08 && b.x < 0.92 && b.y > 0.0 && b.y < 1.0) {
        vec2 px = floor(b * vec2(26.0, 18.0));
        float pat = fbm(b * vec2(2.0, 3.0) + hash(bid) * 20.0);
        vec3 led = mix(neon(hash(bid + 1.0)), neon(hash(bid + 9.0)), smoothstep(0.35, 0.65, pat));
        c = led * (1.6 + 1.6 * hash(px + bid)) * smoothstep(0.5, 0.3, abs(fract(b.x * 26.0) - 0.5));
      }
    }
    c += vec3(1.0, 0.55, 0.25) * 0.3 * exp(-v * 8.0);
    col = mix(c, HAZE, 1.0 - exp(-best * 0.03));
  }

  float lx = fract((az / 6.2831853 + 0.5) * 300.0) - 0.5;
  col += vec3(1.0, 0.7, 0.35) * 3.0 * smoothstep(0.0026, 0.0008, length(vec2(lx * 0.018, el - 0.012)));
  outColor = vec4(sqrt(clamp(col * 0.25, 0.0, 1.0)), 1.0);
}
`;
