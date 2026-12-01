const PLANES = 15;

// FACETS
// fixed lcg keeps the stone identical on every load
function facets() {
  let s = 77; // change stone seed here
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: string[] = [];
  for (let i = 0; i < PLANES; i++) {
    const y = 1 - (2 * (i + 0.5)) / PLANES;
    const a = i * 2.39996 + rnd() * 1.1;
    const r = Math.sqrt(1 - y * y);
    const n = [r * Math.cos(a), y, r * Math.sin(a)].map((v) => v.toFixed(4));
    out.push(`vec4(${n.join(",")},${(0.885 + rnd() * 0.1).toFixed(4)})`);
  }
  return `const vec4 PLANES[${PLANES}] = vec4[${PLANES}](${out.join(",")});`;
}

const HASH = `
uvec3 pcg(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(vec3 c) { return vec3(pcg(uvec3(ivec3(c) + 4096)) >> 8u) / 16777216.0; }
`;

const TURN = `
const mat3 TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
`;

// GRIT NOISE
export const FAST_NOISE = `
${HASH}
${TURN}
float vn(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec4 lo = vec4(hash3(i).x, hash3(i + vec3(1, 0, 0)).x, hash3(i + vec3(0, 1, 0)).x, hash3(i + vec3(1, 1, 0)).x);
  vec4 hi = vec4(hash3(i + vec3(0, 0, 1)).x, hash3(i + vec3(1, 0, 1)).x, hash3(i + vec3(0, 1, 1)).x, hash3(i + vec3(1, 1, 1)).x);
  vec4 m = mix(lo, hi, f.z);
  vec2 n = mix(m.xz, m.yw, f.x);
  return mix(n.x, n.y, f.y) * 2.0 - 1.0;
}
`;

// BAKE NOISE
// uniform loop bounds keep fxc from unrolling, compile time drops several fold
export const NOISE = `
uniform int uCells;
uniform int uCorners;
${HASH}
${TURN}
float vn(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float s = 0.0;
  for (int k = 0; k < uCorners; k++) {
    vec3 g = vec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 w = mix(1.0 - f, f, g);
    s += hash3(i + g).x * w.x * w.y * w.z;
  }
  return s * 2.0 - 1.0;
}
vec3 vn3(vec3 p) {
  vec3 s = vec3(0.0);
  for (int k = 0; k < uCells / 9; k++) s[k] = vn(p + vec3(float(k) * 17.3 - float(k / 2) * 66.3));
  return s;
}
float fbm(vec3 p, int n) {
  float a = 0.5;
  float s = 0.0;
  p = TURN * p;
  for (int i = 0; i < uCorners; i++) {
    if (i >= n) break;
    s += a * vn(p);
    p = TURN * p * 2.03 + 7.1;
    a *= 0.5;
  }
  return s;
}
// WORLEY
// f1, f2 - f1, and the offset and hash of the nearest cell
vec2 cells(vec3 p, out vec3 off, out vec3 id) {
  vec3 i = floor(p);
  vec3 f = p - i;
  float a = 9.0;
  float b = 9.0;
  off = vec3(0.0);
  id = vec3(0.0);
  for (int k = 0; k < uCells; k++) {
    vec3 g = vec3(k % 3, (k / 3) % 3, k / 9) - 1.0;
    vec3 h = hash3(i + g);
    vec3 d = g + h * 0.86 + 0.07 - f;
    float l = dot(d, d);
    if (l < a) { b = a; a = l; off = d; id = hash3(i + g + 71.0); }
    else if (l < b) b = l;
  }
  return vec2(sqrt(a), sqrt(b) - sqrt(a));
}
`;

export const CUBE_FS = `
in vec2 vUv;
uniform int uFace;
vec3 cubeDir() {
  vec2 c = vUv * 2.0 - 1.0;
  vec3 d = uFace == 0 ? vec3(1.0, -c.y, -c.x) : uFace == 1 ? vec3(-1.0, -c.y, c.x)
    : uFace == 2 ? vec3(c.x, 1.0, c.y) : uFace == 3 ? vec3(c.x, -1.0, -c.y)
    : uFace == 4 ? vec3(c.x, -c.y, 1.0) : vec3(-c.x, -c.y, -1.0);
  return normalize(d);
}
void basis(vec3 n, out vec3 t, out vec3 b) {
  t = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0, 1, 0)) : cross(n, vec3(1, 0, 0)));
  b = cross(n, t);
}
`;

// ROCK
// radius minus one, plus crack depth, ledge phase and pit mask
const ROCK = `
${facets()}
const vec3 BED = normalize(vec3(0.22, 1.0, -0.16));
struct Rock { float h; float crack; float bed; float pit; };
float sminP(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
Rock rock(vec3 p) {
  Rock o;
  vec3 off;
  vec3 id;
  vec3 w = vn3(p * 2.3);
  vec3 q = p + 0.07 * w;
  float r = 1.0 + 0.035 * vn(p * 1.4 + 3.0);
  for (int i = 0; i < ${PLANES}; i++) {
    float d = dot(q, PLANES[i].xyz);
    if (d > 0.35) r = sminP(r, PLANES[i].w / d, 0.035);
  }

  // LEDGES
  float s = dot(q, BED) * 5.4 + 0.35 * vn(p * 1.7 + 9.0) + 0.06 * w.x;
  float bid = floor(s);
  float f = s - bid;
  float stepMask = smoothstep(-0.25, 0.25, vn(vec3(p.xz * 1.6, bid * 3.7)));
  float lift = hash3(vec3(bid, 5.0, 2.0)).x;
  r += stepMask * (0.018 + 0.03 * lift) * (f - smoothstep(0.84, 1.0, f));
  r -= 0.007 * smoothstep(0.1, 0.0, abs(f - 0.93)) * (0.3 + 0.7 * stepMask);
  o.bed = s;

  // BREAKS
  // planar chips: every cell leans its own way
  vec2 c = cells(q * 3.1 + 0.25 * w, off, id);
  r += dot(off, id - 0.5) * 0.045 * smoothstep(0.0, 0.12, c.y);
  c = cells(q * 8.0 + 0.4 * w.yzx, off, id);
  r += dot(off, id - 0.5) * 0.014 * smoothstep(0.0, 0.16, c.y);

  // CRACKS
  vec3 jag = 0.06 * vn3(TURN * p * 5.0) + 0.035 * vn3(TURN * p * 17.0) + 0.018 * vn3(p * 44.0);
  c = cells(q * 1.45 + jag + 4.0, off, id);
  float open = 0.35 + 0.65 * smoothstep(-0.3, 0.5, vn(p * 2.2 + 41.0));
  float e = c.y / open;
  float crack = 1.0 - smoothstep(0.0, 0.032 + 0.03 * vn(p * 5.0 - 3.0), e);
  r -= 0.06 * crack * open + 0.016 * exp(-e * 9.0);
  c = cells(q * 3.6 + jag * 1.8 - 8.0, off, id);
  float hair = smoothstep(0.1, 0.5, vn(p * 2.9 - 12.0));
  float c2 = (1.0 - smoothstep(0.0, 0.05, c.y)) * hair;
  r -= 0.016 * c2;
  o.crack = max(crack * open, c2 * 0.6);

  // PITS
  c = cells(p * 7.0 + 2.0, off, id);
  float pr = 0.12 + 0.26 * id.y;
  float pit = id.x > 0.8 ? smoothstep(pr, pr * 0.35, c.x + 0.05 * vn(p * 30.0)) : 0.0;
  r -= 0.02 * pit;
  c = cells(p * 19.0, off, id);
  float pm = smoothstep(-0.1, 0.4, vn(p * 2.6 + 77.0));
  float p2 = id.x > 0.45 ? smoothstep(0.34, 0.08, c.x) * pm : 0.0;
  r -= 0.0075 * p2;
  o.pit = max(pit, p2 * 0.7);

  // GRAIN
  r += 0.009 * fbm(p * 14.0 + 0.6 * w, 4) * (1.0 - 0.5 * pm);
  c = cells(p * 27.0 + 0.5 * vn3(p * 13.0), off, id);
  r += dot(off, id - 0.5) * 0.0042 * smoothstep(0.0, 0.2, c.y);
  r += 0.0014 * vn(TURN * p * 95.0) + 0.0008 * vn(TURN * p.zxy * 170.0);
  o.h = r - 1.0;
  return o;
}
`;

export const HEIGHT_FS = `
${NOISE}
${CUBE_FS}
${ROCK}
out vec4 outColor;
void main() {
  Rock o = rock(cubeDir());
  outColor = vec4(o.h, o.crack, o.bed, o.pit);
}
`;

// BASE
// coarse height, moss limit, crack, up-facing
export const BASE_FS = `
${NOISE}
${CUBE_FS}
uniform samplerCube uHeight;
out vec4 outColor;
vec4 soft(vec3 p, vec3 t, vec3 b) {
  vec4 s = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    vec2 o = (vec2(i % 4, i / 4) - 1.5) * 0.005;
    s += textureLod(uHeight, p + t * o.x + b * o.y, 0.0);
  }
  return s / 16.0;
}
void main() {
  vec3 p = cubeDir();
  vec3 t;
  vec3 b;
  basis(p, t, b);
  vec4 o = soft(p, t, b);
  float e = 0.03;
  float hx = soft(p + t * e, t, b).x;
  float hy = soft(p + b * e, t, b).x;
  vec3 n = normalize(p - ((hx - o.x) * t + (hy - o.x) * b) / e);
  float shelf = n.y - p.y;
  float top = p.y + 0.5 * shelf + 0.55 * fbm(p * 1.9 + 5.0, 3) + 0.3 * o.y + 0.12 * o.w;
  float gap = vn(TURN * p * 2.6 + 21.0) + 0.55 * vn(p * 6.0 + 3.0);
  float m = smoothstep(-0.16, 0.2, top) * mix(1.0, smoothstep(-0.7, -0.36, gap), 0.9 * (1.0 - o.y));
  outColor = vec4(o.x, clamp(m, 0.0, 1.0), o.y, n.y);
}
`;

// CUSHIONS
// dome height, cell random, species, tall
export const CUSHION_FS = `
${NOISE}
${CUBE_FS}
out vec4 outColor;
float dome(vec3 p, float fr, out vec3 id) {
  vec3 off;
  vec2 c = cells(p * fr + 0.28 * vn3(p * fr * 1.3), off, id);
  float r = 0.55 + 0.3 * id.x;
  return sqrt(max(0.0, 1.0 - c.x * c.x / (r * r)));
}
void main() {
  vec3 p = cubeDir();
  vec3 i0;
  vec3 i1;
  float a = dome(p, 3.1, i0);
  float b = dome(p + 4.0, 6.6, i1);
  float h = max(a * (0.55 + 0.45 * i0.y), 0.5 * b * (0.4 + 0.6 * i1.y));
  h = mix(h, a, 0.3) + 0.05 * vn(p * 12.0);
  outColor = vec4(clamp(h, 0.0, 1.0), i0.z, i0.x, i1.x);
}
`;

export const NORMAL_FS = `
${CUBE_FS}
uniform samplerCube uHeight;
uniform samplerCube uBase;
uniform float uTexel;
out vec4 outColor;
void main() {
  vec3 p = cubeDir();
  vec3 t;
  vec3 b;
  basis(p, t, b);
  float h0 = textureLod(uHeight, p, 0.0).x;
  float hx = textureLod(uHeight, p + t * uTexel, 0.0).x - textureLod(uHeight, p - t * uTexel, 0.0).x;
  float hy = textureLod(uHeight, p + b * uTexel, 0.0).x - textureLod(uHeight, p - b * uTexel, 0.0).x;
  vec3 n = normalize(p - (hx * t + hy * b) / (2.0 * uTexel));

  // CAVITY
  float occ = 0.0;
  for (int i = 0; i < 24; i++) {
    float a = float(i) * 2.39996;
    float r = 0.016 * exp2(float(i % 4));
    float hs = textureLod(uBase, p + (cos(a) * t + sin(a) * b) * r, 0.0).r;
    occ += clamp((hs - h0) / r, -0.3, 1.2);
  }
  float ao = clamp(1.0 - occ / 24.0 * 1.9, 0.0, 1.0);
  outColor = vec4(n * 0.5 + 0.5, ao);
}
`;

// ALBEDO
// rgb, wetness
export const ALBEDO_FS = `
${NOISE}
${CUBE_FS}
uniform samplerCube uHeight;
out vec4 outColor;
void main() {
  vec3 p = cubeDir();
  vec4 o = textureLod(uHeight, p, 0.0);
  vec3 off;
  vec3 id;
  vec3 w = vn3(p * 2.3);

  // BEDS
  float band = vn(vec3(o.z * 1.7, 3.0, 1.0)) * 0.6 + 0.4 * vn(vec3(o.z * 5.3, p.xz * 0.8));
  float body = fbm(p * 2.1 + 12.0, 4);
  vec3 col = mix(vec3(0.082, 0.083, 0.084), vec3(0.150, 0.142, 0.128), smoothstep(-0.5, 0.6, band + body * 0.7));
  col = mix(col, vec3(0.046, 0.048, 0.052), 0.75 * smoothstep(0.15, 0.55, fbm(p * 3.3 - 8.0, 4) - 0.25 * band));

  // CRYSTALS
  vec2 c = cells(p * 78.0, off, id);
  float grain = id.x;
  col *= 0.82 + 0.36 * id.y;
  col = mix(col, vec3(0.045, 0.043, 0.042), step(0.86, grain) * smoothstep(0.02, 0.16, c.y) * 0.6);
  col = mix(col, vec3(0.27, 0.262, 0.25), step(grain, 0.12) * smoothstep(0.02, 0.16, c.y) * 0.5);
  c = cells(p * 110.0, off, id);
  col *= 0.86 + 0.28 * id.z;

  // VEIN
  float v = abs(dot(p, normalize(vec3(0.7, 0.45, -0.5))) + 0.16 * w.y + 0.05 * vn(p * 7.0) - 0.18);
  float vein = smoothstep(0.018, 0.006, v - 0.008 * vn(p * 13.0)) * smoothstep(-0.3, 0.1, vn(p * 4.0 + 5.0) + 0.2);
  col = mix(col, vec3(0.40, 0.385, 0.36) * (0.8 + 0.3 * id.x), vein * 0.85);

  // STAIN
  vec3 wq = p * 1.45 + 0.07 * 1.45 * w;
  float iron = smoothstep(0.1, 0.6, vn(p * 2.7 + 33.0) + 0.5 * o.y + 0.3 * vn(p * 11.0));
  col = mix(col, col * vec3(1.45, 0.92, 0.52), 0.6 * iron);
  col *= 1.0 - 0.45 * o.w;
  col *= 1.0 - 0.6 * o.y;

  // DAMP
  // streaks stretched along gravity, pooled in cavities
  float run = vn(vec3(p.x * 6.0, p.y * 1.3, p.z * 6.0) + 0.5 * w) * 0.6 + vn(p * 2.0 - 21.0) * 0.8;
  float wet = smoothstep(0.12, 0.3, run + 0.35 * o.y + 0.25 * o.w - 0.15 * p.y + 0.1 * vn(p * 19.0));
  col *= mix(1.0, 0.45, wet);
  outColor = vec4(sqrt(col), wet);
}
`;
