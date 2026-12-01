import { HEAD, ROOM, WIDE_M, f } from "./shaders";
import { GLASS as g } from "./glass";

// SOLID
// convex plane list in crystal space
const SOLID = (count: number) => `
#define FACES ${count}
uniform vec4 uPlanes[FACES];
int leave(vec3 p, vec3 d, out float t) {
  t = 1e3;
  int k = 0;
  for (int j = 0; j < FACES; j++) {
    float dn = dot(d, uPlanes[j].xyz);
    if (dn < 1e-4) continue;
    float s = (uPlanes[j].w - dot(p, uPlanes[j].xyz)) / dn;
    if (s < t) {
      t = s;
      k = j;
    }
  }
  t = max(t, 0.0);
  return k;
}
float fresnel(float c, float ior) {
  float g = ior * ior - 1.0 + c * c;
  if (g < 0.0) return 1.0;
  g = sqrt(g);
  float a = (g - c) / (g + c);
  float b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}
`;

// MATTER
// what is inside the glass, shared by the body and its wall light
const MATTER = `
vec3 ripple(vec3 p) {
  vec3 g = vec3(23.0, 9.0, 14.0) * cos(dot(p, vec3(23.0, 9.0, 14.0)) + 0.6)
    + 0.7 * vec3(-15.0, 31.0, 8.0) * cos(dot(p, vec3(-15.0, 31.0, 8.0)) + 2.2)
    + 0.5 * vec3(12.0, -20.0, 37.0) * cos(dot(p, vec3(12.0, -20.0, 37.0)) + 4.1);
  // CORDS
  float u = (p.x * 0.8 + p.z * 0.6 - 0.04 - 0.018 * sin(p.y * 11.0)) / 0.011;
  float w = (p.x * -0.5 + p.z * 0.85 + 0.05 - 0.014 * sin(p.y * 8.0 + 1.0)) / 0.009;
  return g * 0.04 + vec3(0.8, 0.0, 0.6) * u * exp(-u * u) * 1.6 + vec3(-0.5, 0.0, 0.85) * w * exp(-w * w) * 1.3;
}

// CLOUD
// smooth warped wisps round a denser core
float cloud(vec3 p) {
  vec3 q = p + vec3(0.0, 0.1, 0.0);
  vec3 w = p + 0.06 * sin(p.yzx * vec3(15.0, 12.0, 17.0) + vec3(0.3, 2.1, 4.0));
  w += 0.02 * sin(w.zxy * vec3(37.0, 33.0, 29.0) + 1.7);
  float a = 0.5 + 0.5 * sin(dot(w, vec3(31.0, 11.0, -24.0)) + 0.6);
  float b = 0.5 + 0.5 * sin(dot(w, vec3(-20.0, 25.0, 29.0)) + 2.3);
  float c = 0.5 + 0.5 * sin(dot(w, vec3(43.0, -22.0, 17.0)) + 4.4);
  float wisp = pow(a, 8.0) * (0.15 + 0.85 * b) + 0.9 * pow(b, 9.0) * c;
  vec3 k = q * vec3(6.2, 3.4, 6.2);
  float core = exp(-dot(k, k));
  return core * (0.1 + 2.5 * wisp) + 0.06 * wisp;
}

// CUT
// each face leans a little off true
vec3 lean(int j) {
  float k = float(j);
  return fract(sin(vec3(k * 12.99, k * 78.23, k * 37.72) + 1.3) * vec3(437.5, 317.1, 271.9)) - 0.5;
}

// FLECKS
vec4 fleck(int i) {
  if (i == 0) return vec4(0.02, -0.02, 0.05, 0.0034);
  if (i == 1) return vec4(-0.06, -0.14, 0.02, 0.0026);
  if (i == 2) return vec4(0.05, -0.22, -0.03, 0.003);
  return vec4(-0.015, 0.06, -0.015, 0.0022);
}

// SEEDS
vec4 seed(int i) {
  if (i == 0) return vec4(-0.05, 0.03, 0.06, 0.0075);
  if (i == 1) return vec4(0.04, -0.12, 0.07, 0.0105);
  if (i == 2) return vec4(0.07, -0.2, -0.02, 0.006);
  if (i == 3) return vec4(-0.08, -0.16, -0.03, 0.0085);
  if (i == 4) return vec4(0.0, -0.05, -0.08, 0.007);
  if (i == 5) return vec4(-0.02, -0.25, 0.04, 0.005);
  return vec4(0.03, 0.08, -0.02, 0.0055);
}
`;

const TESS_WAVY = 7;
const TESS_LITE = 4;

// SPLIT
// unit triangle cut small for wavy glass, one copy per wavelength
export function split(lite: boolean) {
  const n = lite ? TESS_LITE : TESS_WAVY;
  const bands = lite ? Math.ceil(g.bands / 2) : g.bands;
  const out: number[] = [];
  for (let b = 0; b < bands; b++) {
    const t = (b + 0.5) / bands;
    const at = (i: number, j: number) => out.push(i / n, j / n, t);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n - i; j++) {
        at(i, j);
        at(i + 1, j);
        at(i, j + 1);
        if (i + j + 2 > n) continue;
        at(i + 1, j);
        at(i + 1, j + 1);
        at(i, j + 1);
      }
  }
  return { data: new Float32Array(out), bands };
}

// SPECTRUM
// smooth bumps, normalised so the bands add back to white
const SPECTRUM = (bands: number) => `
vec3 hue(float x) {
  vec3 d = (x - vec3(0.18, 0.5, 0.82)) / vec3(0.2, 0.17, 0.19);
  return exp(-d * d);
}
vec3 band(float x) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${bands}; i++) sum += hue((float(i) + 0.5) / ${f(bands)});
  return hue(x) / sum;
}
`;

// PATCH
// traced triangles thrown onto the wall
export const patchVs = (bands: number) => `${HEAD}
${MATTER}
${SPECTRUM(bands)}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat3 uRot;
uniform vec3 uBall;
in vec3 position;
in vec3 aA;
in vec3 aB;
in vec3 aC;
in vec3 aRed;
in vec3 aViolet;
in vec3 aIn;
in vec3 aLight;
in vec3 aBand;
out vec2 vFlat;
out vec2 vLand;
out vec3 vAt;
flat out vec3 vIn;
flat out vec3 vLight;
void main() {
  vec3 p = aA + (aB - aA) * position.x + (aC - aA) * position.y;
  float t = aBand.x + aBand.y * position.z;
  vec3 d = mix(aRed, aViolet, t);
  vec3 at = uRot * p + uBall;
  vec3 e = uRot * d;
  vFlat = at.xy + e.xy * (at.z / -e.z);
  e = uRot * (d + ripple(p) * ${f(g.wave * 0.55)});
  vLand = at.xy + e.xy * (at.z / max(-e.z, 0.03));
  vAt = p;
  vIn = aIn;
  vLight = aLight * band(t);
  gl_Position = projectionMatrix * viewMatrix * vec4(vLand, 0.0, 1.0);
}`;

export const PATCH_FS = `${HEAD}
${MATTER}
in vec2 vFlat;
in vec2 vLand;
in vec3 vAt;
flat in vec3 vIn;
flat in vec3 vLight;
out vec4 o;
void main() {
  vec3 c = vLight;
    // FOLD
  vec2 a = dFdx(vFlat);
  vec2 b = dFdy(vFlat);
  vec2 s = dFdx(vLand);
  vec2 t = dFdy(vLand);
  c *= min(abs(a.x * b.y - a.y * b.x) / max(abs(s.x * t.y - s.y * t.x), 1e-12), 5.0);
  for (int i = 0; i < 7; i++) {
    vec4 b = seed(i) * vec4(1.0, 1.0, 1.0, ${f(g.bubbles)});
    vec3 q = b.xyz - vAt;
    float d = length(q - vIn * dot(q, vIn)) / b.w;
    c *= mix(0.3, 1.0, smoothstep(0.6, 1.4, d));
  }
  
  o = vec4(c, 0.0);
}`;

// WALL
// screen-space patches and masks over the baked plaster
export const PATCH_WALL_FS = `${HEAD}
const vec3 HOT = vec3(1.0, 0.99, 0.95);
const float GAIN = ${f(g.gain)};
const float GLOW = ${f(g.glow)};
const float CHROMA = 1.90000; // change colour strength here
uniform vec2 uMaskPx;
uniform sampler2D uPatch;
uniform sampler2D uMask;
uniform sampler2D uBake;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uBake, 0));
  vec4 base = texelFetch(uBake, ivec2(gl_FragCoord.xy), 0);
  vec2 m = vec2(0.0);
  vec3 ca = vec3(0.0);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      float k = (x == 0 ? 0.5 : 0.25) * (y == 0 ? 0.5 : 0.25);
      vec2 s = vec2(x, y) * uMaskPx;
      m += texture(uMask, uv + s).rg * k;
      ca += textureLod(uPatch, uv + s * 0.80000, 0.00000).rgb * k;
    }
  vec3 glow = textureLod(uPatch, uv, 3.5).rgb * 0.5 + textureLod(uPatch, uv, 5.0).rgb * 0.5;
  vec3 sh = max(vec3(m.g) * vec3(${f(g.shade)}, ${f(g.shade - 0.035)}, ${f(g.shade - 0.02)}), m.r * 1.5); // change shadow depth here
  vec3 x = base.a * (1.0 - sh) + (ca * GAIN + glow * GLOW);
  float grey = dot(x, vec3(0.3, 0.5, 0.2));
  x = grey + (x - grey) * CHROMA;
  vec3 over = 1.0 - exp(-max(x - 1.0, 0.0) * 1.1);
  vec3 tone = mix(SHADE, SUNNY, clamp(x, 0.0, 1.0)) + (HOT - SUNNY) * over;
  tone *= 1.0 + 0.24 * min(x, 0.0);
  o = vec4(base.rgb * tone / mix(SHADE, SUNNY, base.a), 1.0);
}`;

export const BODY_CAST_FS = `precision mediump float;
out vec4 o;
void main() {
  o = vec4(0.0, 1.0, 0.0, 1.0);
}`;

// FACETS
// view ray through the solid with total reflection, two samples per pixel
export const FACET_VS = `${HEAD}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat4 modelMatrix;
in vec3 position;
in vec3 normal;
out vec3 vP;
flat out vec3 vN;
void main() {
  vP = position;
  vN = normal;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

export const facetFs = (count: number, lite: boolean) => {
  const n = lite ? 4 : 8;
  return `${HEAD}
${SOLID(count)}
${ROOM}
${MATTER}
${SPECTRUM(n)}
const float IOR = ${f(g.ior)};
const float REACH = 2.60000; // change how much wall the facets show here
const float ROUND = ${f(g.bevel)};
const vec3 FAR = vec3(0.53, 0.52, 0.505);
uniform mat3 uRot;
uniform vec3 uBall;
uniform vec3 uEye;
uniform float uLit;
uniform sampler2D uWide;
in vec3 vP;
flat in vec3 vN;
out vec4 o;
float gRun = 0.0;

// STAGE
// dim room with one window and the sun, so turning faces go dark or flash
vec3 stage(vec3 d) {
  vec3 c = mix(vec3(0.56000) * vec3(1.0, 0.98, 0.95), vec3(0.78, 0.77, 0.75), smoothstep(-0.5, 0.7, d.y));
  c *= 1.0 - 0.3 * box(d.x, -0.8, -0.35, 0.08);
  c += vec3(1.1, 1.07, 1.0) * pane(d, 0.04) * (0.55 + 0.45 * uLit);
  float s = max(dot(d, -SUN), 0.0);
  return c + vec3(1.0, 0.96, 0.88) * uLit * (pow(s, 90.0) * 3.20000 + pow(s, 12.0) * 0.12);
}

vec3 env(vec3 p, vec3 d, float lod) {
  vec3 r = stage(d);
  if (d.z > -0.04) return r;
  vec3 a = uRot * p;
  vec2 w = uBall.xy + (a.xy + d.xy * ((a.z + uBall.z) / -d.z)) * REACH;
  vec3 c = textureLod(uWide, w / ${f(WIDE_M * 2)} + 0.5, lod).rgb;
  c = mix(c, FAR, smoothstep(1.4, 4.2, distance(w, uBall.xy)));
  return mix(r, c, smoothstep(-0.04, -0.16, d.z));
}

vec3 bent(vec3 n, vec3 p) {
  vec3 k = ripple(p) * ${f(g.wave)};
  return normalize(n + k - n * dot(k, n));
}



vec3 inside(vec3 p, vec3 v, vec3 n, float ior) {
  vec3 d = refract(v, bent(n, p), 1.0 / ior);
  vec3 q = p;
  float w = 1.0;
  float run = 0.0;
  vec3 col = vec3(0.0);
  for (int b = 0; b < 7; b++) {
    float t;
    int j = leave(q, d, t);
    if (b == 0)
      for (int i = 0; i < 7; i++) {
        vec4 s = seed(i) * vec4(1.0, 1.0, 1.0, ${f(g.bubbles)});
        vec3 k = s.xyz - q;
        float a = dot(k, d);
        if (a < 0.0 || a > t) continue;
        vec3 off = k - d * a;
        float e = length(off) / s.w;
        if (e > 1.15) continue;
        // LENS
        // a bubble flips what lies behind it
        float in1 = 1.0 - smoothstep(0.85 - a, 1.05, e);
        d = normalize(d + (off / s.w) * in1 * 0.75);
        w *= 1.0 - 0.22 * smoothstep(0.55, 1.0, e) * (1.0 - smoothstep(0.95, 1.15, e));
        vec3 lamp = off + d * s.w * 0.3 - transpose(uRot) * WIN_V * s.w * 0.4;
        col += vec3(0.22) * exp(-dot(lamp, lamp) / (s.w * s.w * 0.05));
        j = leave(q, d, t);
      }
    
    
    if (b == 0)
      for (int i = 0; i < 4; i++) {
        vec4 s = fleck(i);
        vec3 k = s.xyz - q;
        vec3 c = k - d * clamp(dot(k, d), 0.0, t);
        w *= 1.0 - 0.6 * exp(-dot(c, c) / (s.w * s.w));
      }
    q += d * t;
    run += t;
    vec3 m = uPlanes[j].xyz;
    if (j == 0) {
      col += w * mix(vec3(0.5, 0.49, 0.475), stage(uRot * reflect(d, m)), 0.35);
      return col;
    }
    vec3 k = bent(m, q);
    vec3 e = refract(d, -k, ior);
    if (dot(e, e) > 0.5) {
      float fi = fresnel(max(dot(e, k), 0.02), ior);
      fi = b < 2 ? max(fi, ${f(g.inner)}) : fi;
      gRun += w * (1.0 - fi) * run;
      e = normalize(e + lean(j) * ${f(g.prism)});
      col += w * (1.0 - fi) * env(q, uRot * e, 1.6);
      w *= fi;
      if (w < 0.06) break;
    }
    d = reflect(d, k);
    float back = dot(d, m);
    if (back > -0.01) d = normalize(d - m * (back + 0.01));
  }
  return col + w * stage(uRot * d) * 0.6;
}

// DRIFT
// light scattered by the cloud along one straight run
vec3 drift(vec3 p, vec3 d, float t, inout float pass) {
  vec3 sun = transpose(uRot) * SUN;
  float back = 0.65 + 0.35 * dot(uRot * d, SUN);
  vec3 sum = vec3(0.0);
  float h = t / 6.0;
  for (int i = 0; i < 6; i++) {
    vec3 q = p + d * h * (float(i) + 0.5);
    float s;
    leave(q, -sun, s);
    float a = exp(-cloud(q) * h * ${f(g.cloud * 2.0)});
    vec3 lit = vec3(0.62, 0.64, 0.64) + uLit * vec3(0.72, 0.69, 0.6) * exp(-s * 8.0) * back;
    sum += pass * (1.0 - a) * lit;
    pass *= a;
  }
  return sum;
}
void main() {
  vec3 eye = transpose(uRot) * (uEye - uBall);
  vec3 v = normalize(vP - eye);

  // EDGE
  // neighbouring normals blend near the edge
  vec3 n = vN;
  vec3 h = vN;
  float width = max(ROUND, length(dFdx(vP)) * 1.1);
  float edge = 0.0;
  for (int j = 0; j < FACES; j++) {
    vec3 m = uPlanes[j].xyz;
    float nm = dot(vN, m);
    if (nm > 0.9995) continue;
    float e = (uPlanes[j].w - dot(vP, m)) / sqrt(1.0 - nm * nm);
    if (e > width) continue;
    float k = 1.0 - smoothstep(0.0, width, e);
    h += m * k;
    edge = max(edge, k);
  }
  h = normalize(h);
  if (dot(v, n) > -0.02) n = vN;

  // SAMPLES
  // sub-pixel and wavelength together
  vec3 dx = dFdx(vP);
  vec3 dy = dFdy(vP);
  vec3 col = vec3(0.0);
  for (int i = 0; i < ${n}; i++) {
    float t = (float(i) + 0.5) / ${f(n)};
    vec2 j = vec2(t - 0.5, fract(t * ${f(n / 2)} + 0.25) - 0.5) * 0.7;
    vec3 p = vP + dx * j.x + dy * j.y;
    float g = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    float x = clamp(t + g / ${f(n)}, 0.0, 1.0);
    col += max(inside(p, normalize(p - eye), n, IOR + (x - 0.5) * ${f(g.spread)}), 0.0) * band(t);
  }
  col = mix(vec3(0.74, 0.735, 0.72), col, ${f(g.contrast)});

    // CLEAN
  // colour only where it is bright, never brown
  float lum = dot(col, vec3(0.3, 0.5, 0.2));
  col = mix(vec3(lum), col, mix(0.08, 1.0, smoothstep(0.76, 0.97, max(col.r, max(col.g, col.b)))));
  col *= mix(1.0, 1.12, smoothstep(0.1, 0.35, max(col.r, max(col.g, col.b)) - lum));

    // BODY
  // tint by path, then the cloud in front and one bounce on
  col *= exp(-gRun / ${f(n)} * vec3(${g.absorb.map(f).join(", ")}));
  vec3 d0 = refract(v, n, 1.0 / IOR);
  float t0;
  float pass = 1.0;
  int j0 = leave(vP, d0, t0);
  vec3 sc = drift(vP, d0, t0, pass);
  vec3 q0 = vP + d0 * t0;
  vec3 m0 = uPlanes[j0].xyz;
  vec3 e0 = refract(d0, -m0, IOR);
  if (dot(e0, e0) < 0.5) {
    vec3 d1 = reflect(d0, m0);
    leave(q0, d1, t0);
    sc += pass * drift(q0, d1, t0, pass) * 0.8;
  }
  col = max(col, 0.0) * pass + sc;

  // SURFACE
  vec3 r = reflect(v, bent(n, vP));
  float fr = fresnel(max(-dot(v, n), 0.02), IOR);
  col = mix(max(col, 0.0), env(vP, uRot * r, 2.0), fr);
  vec3 br = uRot * reflect(v, h);
  col = mix(col, col * 0.82 + stage(br) * 0.2, edge * 0.45000);
  float s = max(dot(uRot * r, -SUN), 0.0);
  col += vec3(1.0, 0.97, 0.9) * uLit * (1.0 - 0.8 * edge) * (pow(s, 160.0) * 0.9 + pow(s, 24.0) * 0.1);
  vec3 over = max(col - 0.85, 0.0);
  col = min(col, 0.85) + 0.15 * (1.0 - exp(-over / 0.16));
  o = vec4(col, 1.0);
}`;
};
