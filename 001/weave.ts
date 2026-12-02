export const YARNS = 32;

export const WEAVE_FS = `
uniform float uN;
uniform float uRes;
uniform sampler2D uHeight;
uniform sampler2D uRand;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
float h2(int x, int y) {
  return texelFetch(uRand, ivec2(x & 255, (y + (x >> 8) * 37) & 255), 0).r;
}
int wrap(int a, int n) {
  return ((a % n) + n) % n;
}
float vn(vec2 p, int per, int salt) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  int x0 = wrap(i.x, per);
  int x1 = wrap(i.x + 1, per);
  int y = i.y + salt;
  return mix(mix(h2(x0, y), h2(x1, y), f.x), mix(h2(x0, y + 1), h2(x1, y + 1), f.x), f.y);
}
// YARN
// x height, y mask weight, z tint
vec3 yarn(float across, float along, int id, float up, int salt) {
  int n = int(uN);
  float slub = vn(vec2(along * 0.5, float(id) * 3.0), n / 2, salt);
  float bend = vn(vec2(along * 0.25, float(id) * 5.0), n / 4, salt + 500) - 0.5;
  float r = 0.53 + 0.11 * (slub - 0.5);
  float d = (across + bend * 0.14) / r;
  float prof = sqrt(max(0.0, 1.0 - d * d));
  float tw = along * 1.5 - d * 0.42 + h2(id, salt + 9);
  float ply = abs(fract(tw) - 0.5) * 2.0;
  float fib = vn(vec2(along * 4.0 + d * 1.5, d * 6.0 + float(id) * 17.0), n * 4, salt + 900);
  float edge = vn(vec2(along * 16.0, float(id) * 7.0 + floor(d * 4.0)), n * 16, salt + 1300);
  float h = up * 0.27 + prof * 0.4 - 0.05 * ply * prof + 0.085 * (fib - 0.5) * prof + 0.05 * (edge - 0.5);
  if (abs(d) > 1.0) h = -0.5 - abs(d);
  float tint = 0.55 * (h2(id, salt + 77) - 0.5) + 0.5 * (slub - 0.5) + 0.5 * (fib - 0.5) + 0.35 * (edge - 0.5) - 0.18 * ply;
  return vec3(h, prof, tint);
}
vec4 cloth(vec2 p) {
  int n = int(uN);
  vec4 best = vec4(-0.42, 0.0, -0.6, 0.0);
  for (int k = 0; k < 2; k++) {
    int i = int(floor(p.x - 0.5)) + k;
    int wi = wrap(i, n);
        vec3 y = yarn(p.x - float(i) - 0.5, p.y, wi, clamp(1.45 * cos(1.5707963 * (p.y + float(i) - 1.0)), -1.0, 1.0), 100);
    if (y.x > best.x) best = vec4(y.x, 1.0, y.z, y.y);
    int j = int(floor(p.y - 0.5)) + k;
    int wj = wrap(j, n);
        vec3 w = yarn(p.y - float(j) - 0.5, p.x, wj, clamp(-1.45 * cos(1.5707963 * (p.x + float(j) - 1.0)), -1.0, 1.0), 2100);
    if (w.x > best.x) best = vec4(w.x, 0.0, w.z, w.y);
  }
  // FIBRES
  // loose hairs lying across the yarns
  ivec2 c = ivec2(floor(p));
  for (int k = 0; k < 27; k++) {
    ivec2 o = ivec2(k % 3, (k / 3) % 3) - 1;
    int slot = k / 9;
    ivec2 g = c + o;
    int gx = wrap(g.x, n) + slot * 40;
    int gy = wrap(g.y, n) + 3000;
    vec2 m = vec2(g) + vec2(h2(gx, gy), h2(gx, gy + 64));
    float a = h2(gx, gy + 128) * 6.2831853;
    float len = 0.35 + 0.6 * h2(gx, gy + 192);
    vec2 d = p - m;
    vec2 q = vec2(d.x * cos(a) + d.y * sin(a), d.y * cos(a) - d.x * sin(a));
    q.y += (h2(gx + 11, gy) - 0.5) * 1.6 * q.x * q.x;
    float cover = smoothstep(0.045, 0.012, abs(q.y)) * smoothstep(len, len * 0.75, abs(q.x));
    best.x = mix(best.x, max(best.x + 0.05, 0.28), cover * 0.75);
    best.z = mix(best.z, 0.35 + 0.5 * h2(gx + 5, gy), cover * 0.55);
  }
  return best;
}
void main() {
  vec2 p = gl_FragCoord.xy / vec2(textureSize(uHeight, 0)) * uN;
  ivec2 c = ivec2(gl_FragCoord.xy);
  int sz = textureSize(uHeight, 0).x;
  vec4 h = texelFetch(uHeight, c, 0);
  float e = uN / float(sz);
  float l = texelFetch(uHeight, ivec2(wrap(c.x - 1, sz), c.y), 0).x;
  float r = texelFetch(uHeight, ivec2(wrap(c.x + 1, sz), c.y), 0).x;
  float d = texelFetch(uHeight, ivec2(c.x, wrap(c.y - 1, sz)), 0).x;
  float u = texelFetch(uHeight, ivec2(c.x, wrap(c.y + 1, sz)), 0).x;
  vec2 s = clamp(vec2(r - l, u - d) / (2.0 * e), -1.8, 1.8);
  float occ = 0.0;
  for (int k = 0; k < 16; k++) {
    float a = float(k) * 2.399963;
    float rad = (0.12 + 0.5 * float(k) / 16.0) / e;
    ivec2 q = c + ivec2(vec2(cos(a), sin(a)) * rad);
    float hh = texelFetch(uHeight, ivec2(wrap(q.x, sz), wrap(q.y, sz)), 0).x;
    occ += clamp((hh - h.x) / (rad * e) * 0.6, 0.0, 1.0);
  }
  float ao = 1.0 - clamp(occ / 16.0 * 1.5, 0.0, 0.92);
  o0 = vec4(s, ao, h.y);
  o1 = vec4(s.x * s.x, s.y * s.y, s.x * s.y, h.z);
}
`;

export const WEAVE_H_FS = WEAVE_FS.replace(/void main[\s\S]*$/, "").replace(
  "layout(location = 1) out vec4 o1;",
  "",
).concat(`
void main() {
  o0 = cloth(gl_FragCoord.xy / uRes * uN);
}
`);
