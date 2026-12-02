export const PREC = `precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`;

export const QUAD_VS = `
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

// PAPER
// cold press: rounded tooth, a faint fibre grain along x, fine grit; css px in, 0..1 out
const PAPER = `
float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 32768);
  uint h = q.x * 1597334677u ^ q.y * 3812015801u;
  h = (h ^ (h >> 16)) * 2246822519u;
  return float(h ^ (h >> 13)) / 4294967295.0;
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
float tooth(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  float d = 9.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y);
      vec2 r = o + vec2(hash(i + o), hash(i + o + 17.3)) - f;
      d = min(d, dot(r, r));
    }
  return 1.0 - sqrt(d);
}
float paper(vec2 p) {
  float t = 0.45 * tooth(p / 11.0) + 0.2 * tooth(p / 4.6 + 11.0);
  float n = 0.3 * vnoise(p / 34.0) + 0.14 * vnoise(p / 9.0) + 0.06 * vnoise(p / 1.7);
  float fib = 0.06 * vnoise(vec2(p.x / 46.0, p.y / 1.4));
  return clamp(t + n + fib - 0.3, 0.0, 1.0);
}
`;

export const PAPER_FS = `
${PAPER}
uniform float uPerCss;
out vec4 o;
void main() {
  o = vec4(paper(gl_FragCoord.xy / uPerCss), 0.0, 0.0, 1.0);
}
`;

// SCENE
// sdf ice with a frozen lemon slice on a table; world units, floor at y = 0
export const GBUF_FS = `
uniform vec2 uRes;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform vec2 uTan;
uniform vec4 uBox;
uniform vec4 uMelt;
uniform vec4 uShape;
uniform vec4 uLemon;
uniform vec4 uLemonN;
uniform vec3 uSun;
uniform float uYaw;
uniform int uOne;
uniform vec4 uRect;
uniform vec4 uDrop;
uniform vec4 uPuddle;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
layout(location = 2) out vec4 oC;

float hash3(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.103, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}
// NOISE
// a 3d noise texture keeps the shader small; inline noise took 14 s to compile on d3d
uniform sampler3D uNoise;
float noise(vec3 p) {
  return texture(uNoise, p * 0.03125).r;
}
float fbm(vec3 p) {
  return 0.55 * noise(p) + 0.3 * noise(p * 2.1 + 3.1) + 0.15 * noise(p * 4.3 + 7.7);
}

// FRAME
// cube frame: dropped in with a squash, then sunk into the puddle and leaning a little
vec3 local(vec3 p) {
  vec3 q = p - vec3(0.0, uBox.y * uDrop.y - uShape.z + uDrop.x, 0.0);
  q /= uDrop.zyz;
  float c = cos(uYaw);
  float s = sin(uYaw);
  q = vec3(c * q.x + s * q.z, q.y, -s * q.x + c * q.z);
  float cl = cos(uShape.x);
  float sl = sin(uShape.x);
  return vec3(cl * q.x + sl * q.y, -sl * q.x + cl * q.y, q.z);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

// LEMON
// fixed in the world, never scaled
float lemon(vec3 p) {
  vec3 q = p - uLemon.xyz;
  vec3 n = uLemonN.xyz;
  float h = dot(q, n);
  vec3 a = normalize(cross(n, vec3(0.0, 0.0, 1.0)));
  vec3 pr = q - h * n;
  vec2 d = vec2(length(pr) - uLemon.w, abs(h) - uLemonN.w);
  float slab = min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - 0.12;
  return max(slab, dot(pr, a) - 0.05);
}

// DRIPS
// beads gather at the top rim, then run down a groove and leave a thin trail
float drips(vec3 q) {
  float m = uMelt.x;
  float d = 1e3;
  for (int i = 0; i < 4; i += uOne) {
    float fi = float(i);
    float per = 2.3 + 0.6 * fi;
    float ph = uMelt.y / per + fi * 0.37;
    float cyc = floor(ph);
    float f = ph - cyc;
    float side = mod(fi, 2.0);
    float u = (hash3(vec3(cyc, fi, 3.0)) - 0.5) * 1.5 * uBox.x;
    float face = (side < 0.5 ? uBox.x : uBox.z) - 0.35 * m;
    vec3 a = side < 0.5 ? vec3(face, 0.0, u) : vec3(u, 0.0, face);
    float top = uBox.y - 1.6 - uShape.y * a.x;
    float grow = smoothstep(0.0, 0.35, f);
    float run = pow(max(f - 0.35, 0.0) / 0.65, 1.7);
    float y = mix(top, -uBox.y - 0.2, run);
    float r = (0.08 + 0.18 * grow) * (1.0 - 0.3 * run);
    vec3 c = vec3(a.x, y, a.z);
    float bead = length((q - c) * vec3(1.0, 0.75, 1.0)) - r;
    vec3 rel = q - vec3(a.x, clamp(q.y, y, top), a.z);
    float trail = length(rel) - 0.11 * step(0.35, f);
    d = min(d, min(bead, trail));
  }
  return d - 0.02 + 1.0 - smoothstep(0.02, 0.12, m) + 3.0 * smoothstep(1.35, 1.7, m);
}

// ICE
// edges and corners go first, a sloped wet top, scalloped and grooved faces, undercut base
float shape(vec3 p, vec3 q) {
  float m = min(uMelt.x, 1.0);
  float gone = smoothstep(1.0, 1.95, uMelt.x);
  float r = uBox.w;
  vec3 k = abs(q) - uBox.xyz + r;
  float d = length(max(k, 0.0)) + min(max(k.x, max(k.y, k.z)), 0.0) - r;
  float topY = uBox.y - uShape.y * q.x - 0.4 * uShape.y * q.z - m * 0.05 * dot(q.xz, q.xz);
  d = smax(d, q.y - topY, 0.6 + 1.2 * m);
  float sc = noise(q * 0.42 + 1.7) - 0.5;
  float pit = noise(q * 1.05 + 9.0) - 0.5;
  float mm = m * m;
  d += mm * (1.1 * sc + 0.5 * pit) + m * 0.12 * pit;
  float ridge = abs(noise(q * 0.65 + 4.0) - 0.5);
  d += mm * 0.9 * (0.2 - ridge);
  float groove = smoothstep(0.62, 0.92, noise(vec3((q.x + q.z) * 0.85, q.y * 0.09, 2.0)));
  d += mm * 0.75 * groove * smoothstep(-0.5, 0.5, q.y + uBox.y * 0.6);
  d += m * 1.1 * smoothstep(1.6, 0.0, p.y);
  float thick = 0.6 * smoothstep(1.05, 1.4, uMelt.x) * (1.0 - smoothstep(1.9, 1.99, uMelt.x));
  float shell = lemon(p) - thick - 0.25 * (noise(p * 1.3) - 0.5) * thick;
  return min(d + gone * 4.5, thick > 0.01 ? shell : 1e3);
}

float ice(vec3 p) {
  vec3 q = local(p);
  return max(smin(shape(p, q), drips(q), 0.35), -p.y);
}

// BODY
// rounded box only, for shadow, lemon and reflection rays; keeps the compile short
float body(vec3 p) {
  vec3 q = local(p);
  vec3 k = abs(q) - uBox.xyz + uBox.w;
  float d = length(max(k, 0.0)) + min(max(k.x, max(k.y, k.z)), 0.0) - uBox.w;
  return max(d + smoothstep(1.0, 1.95, uMelt.x) * 4.5, -p.y);
}

// NORMAL
// tetrahedral taps in a loop so the sdf is inlined once
vec3 iceN(vec3 p) {
  vec3 n = vec3(0.0);
  for (int i = 0; i < 4; i += uOne) {
    vec3 e = 0.5773 * (2.0 * vec3(float(((i + 3) >> 1) & 1), float((i >> 1) & 1), float(i & 1)) - 1.0);
    n += e * ice(p + e * 0.03);
  }
  return normalize(n);
}

// LEMON PIGMENT
// x: vesicles, rind, oil glands; y: distance to membranes, rind, pip; z: slice, 2 on the pip
vec3 lemonPig(vec3 p) {
  vec3 q = p - uLemon.xyz;
  vec3 n = uLemonN.xyz;
  float h = dot(q, n);
  vec3 a = normalize(cross(n, vec3(0.0, 0.0, 1.0)));
  vec3 b = cross(n, a);
  float R = uLemon.w;
  float th = atan(dot(q, b), dot(q, a));
  float r = length(q - h * n) / (R * (1.0 + 0.025 * sin(th * 3.0 + 1.0) + 0.015 * sin(th * 7.0)));
  float s = th / 6.2831853 * 9.0 + 0.5;
  float seg = floor(s);
  float fs = fract(s);
  float arc = min(fs, 1.0 - fs) * 6.2831853 * r / 9.0;
  float pulp = smoothstep(0.012, 0.035, arc) * smoothstep(0.08, 0.14, r) * (1.0 - smoothstep(0.78, 0.82, r));
  float ves = noise(vec3(r * 26.0, fs * 7.0, seg * 3.1));
  pulp *= 0.55 + 0.6 * smoothstep(0.35, 0.7, ves);
  float pith = smoothstep(0.82, 0.85, r) * (1.0 - smoothstep(0.9, 0.93, r));
  float fib = noise(vec3(r * 40.0, th * 30.0, 2.0));
  float rind = smoothstep(0.92, 0.95, r);
  float oil = smoothstep(0.62, 0.75, noise(vec3(th * 60.0, r * 18.0, 4.0))) * rind;
  vec2 pc = vec2(0.5, 0.5);
  vec2 pip = vec2((r - pc.x) / 0.2, (fs - pc.y) / 0.3);
  float pd = (length(pip * vec2(1.0, 1.0 + 0.5 * pip.x)) - 1.0) * 0.2 * R;
  float isPip = step(abs(seg - 4.0), 0.5) * step(pd, 0.0);
  float dl = min(r > 0.12 && r < 0.82 ? arc * R : 9.0, min(abs(r - 0.82) * R, abs(r - 0.99) * R));
  dl = min(dl, abs(seg - 4.0) < 0.5 ? abs(pd) : 9.0);
  float vary = 0.75 + 0.5 * noise(vec3(seg, r * 3.0, 5.0));
  float acc = max(pulp * 0.62 * vary, rind * (0.75 + 0.5 * oil)) + pith * 0.08 * fib;
  acc *= 1.0 - 0.85 * isPip;
  return vec3(acc, dl, (1.0 - smoothstep(0.98, 1.02, r)) * (1.0 - isPip) + 2.0 * isPip);
}

float shadowIce(vec3 p, out vec3 hitQ) {
  float t = 0.05;
  hitQ = vec3(0.0);
  for (int i = 0; i < 40; i += uOne) {
    vec3 x = p + uSun * t;
    float d = body(x);
    if (d < 0.02) {
      hitQ = local(x);
      return 1.0;
    }
    t += max(d, 0.08);
    if (t > 40.0) break;
  }
  return 0.0;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uRect.xy) / uRect.zw * 2.0 - 1.0;
  vec3 rd = normalize(uFwd + uv.x * uTan.x * uRight + uv.y * uTan.y * uUp);
  vec3 ro = uEye;
  float tf = rd.y < 0.0 ? -ro.y / rd.y : 1e5;

  // SILHOUETTE
  // closest angular approach of the ray, in pixels: a smooth field the line is drawn from
  float t = 0.0;
  bool hit = false;
  float ang = 1e3;
  bool onLemon = false;
  for (int i = 0; i < 120; i += uOne) {
    vec3 x = ro + rd * t;
    float di = ice(x);
    float dl = lemon(x);
    float d = min(di, dl);
    if (d < 0.01) {
      hit = true;
      onLemon = dl < di;
      break;
    }
    if (t > 1.0) ang = min(ang, d / t);
    t += d * 0.9;
    if (t > tf) break;
  }
  float silPx = hit ? -0.6 : ang / (2.0 * uTan.y / uRect.w);

  float iceW = 0.0;
  float lem = 0.0;
  float lemLine = 1.0;
  float lemDisc = 0.0;
  float bub = 0.0;
  vec3 lemAt = vec3(0.0);
  float lemClear = 0.0;
  float shade = 0.0;
  float caust = 0.0;
  float turb = 0.0;
  float wet = 0.0;
  float hi = 0.0;
  float table = 0.0;
  float depth = 1.0;
  vec3 nOut = vec3(0.0, 1.0, 0.0);
  float id = 0.0;
  float m = min(uMelt.x, 1.0);

  if (hit && onLemon) {
    // LEMON
    // out of the ice: painted direct
    vec3 p = ro + rd * t;
    lemAt = p;
    lemClear = 1.0;
    turb = fbm(p * 0.5 + 3.0);
    hi = 0.0;
    table = 1.0;
  } else if (hit) {
    // ICE
    // cloudy white at first; clears as it thins; darker turned away and at grazing rims
    vec3 p = ro + rd * t;
    vec3 n = iceN(p);
    vec3 q = local(p);
    depth = t / 80.0;
    nOut = n;
    id = 1.0;
    float diff = dot(n, uSun);
    float fres = pow(1.0 - max(dot(-rd, n), 0.0), 3.0);
    float cloud = (1.0 - m) * (0.5 + 0.5 * fbm(q * 0.35));
    iceW = 0.2 + 0.4 * smoothstep(0.4, -0.5, diff) + 0.3 * fres - 0.12 * cloud;
    vec3 h = normalize(uSun - rd);
    float wetTop = smoothstep(0.6, 0.9, n.y) * smoothstep(0.05, 0.3, m);
    hi = smoothstep(0.93, 0.97, dot(n, h)) + smoothstep(0.75, 0.92, n.y) * smoothstep(0.4, 0.8, diff) * (0.6 - 0.3 * wetTop);
    hi = max(hi, wetTop * smoothstep(0.68, 0.85, noise(q * vec3(0.5, 0.5, 1.8) + uMelt.y * 0.15)));
    hi = max(hi, cloud * 0.3 * smoothstep(0.5, 0.75, fbm(q * 0.6 + 4.0)));
    turb = fbm(q * 0.28 + 11.0);

    // LEMON
    // readable through the ice from the start; bubbles and frost soften it, the melt clears it
    vec3 rr = normalize(mix(rd, refract(rd, n, 0.76), 0.35));
    float s = 0.05;
    float near = 9.0;
    float clear = 0.0;
    for (int i = 0; i < 48; i += uOne) {
      vec3 x = p + rr * s;
      float dl = lemon(x);
      near = min(near, dl);
      if (dl < 0.02) {
        clear = mix(0.62, 1.0, m) * (1.0 - 0.25 * cloud) * exp(-s * 0.04);
        lemAt = x;
        lemClear = clear;
        break;
      }
      if (body(x) > 0.05 && uMelt.x < 1.0) break;
      s += max(dl, 0.06);
    }
    hi = max(hi, (1.0 - m) * 0.45 * (1.0 - smoothstep(0.0, 1.4, near)) * smoothstep(0.45, 0.7, fbm(q * 0.9 + 2.0)));

    // BUBBLES
    // trapped air: dots in a few layers behind the face, thicker near the slice
    for (int j = 0; j < 3; j += uOne) {
      vec3 x = q + (rr * (0.4 + 0.9 * float(j)));
      vec3 cell = floor(x * 1.6);
      vec3 cp = (cell + 0.25 + 0.5 * vec3(hash3(cell), hash3(cell + 7.1), hash3(cell + 3.7))) / 1.6;
      float dens = 0.18 + 0.4 * (1.0 - smoothstep(0.0, 1.5, near));
      float rb = (0.05 + 0.08 * hash3(cell + 9.3)) * (1.0 - 0.5 * m);
      if (hash3(cell + 1.9) < dens) bub = max(bub, 1.0 - smoothstep(rb * 0.8, rb * 1.2, length(x - cp)));
    }
    float through = 0.0;
    for (int i = 0; i < 24; i += uOne) {
      through += 0.6;
      if (body(p + rr * through) > 0.0) break;
    }
    iceW += 0.01 * through;
    hi *= 1.0 - 0.9 * smoothstep(0.1, 0.4, lemDisc);
  } else if (tf < 1e4) {
    // TABLE
    // painted vignette, cast shadow lit through the ice, puddle
    vec3 p = ro + rd * tf;
    depth = tf / 80.0;
    table = 1.0 - smoothstep(15.0, 21.0, length(p.xz * vec2(0.75, 1.25) - vec2(4.0, 1.0)) + 9.0 * (fbm(vec3(p.xz * 0.06, 1.0)) - 0.5));
    turb = fbm(vec3(p.xz * 0.12, 3.0));
    vec3 hq;
    float sh = shadowIce(p + vec3(0.0, 0.02, 0.0), hq);
    shade = sh * 0.55;
    if (sh > 0.5 && uDrop.x < 0.05) {
      caust = smoothstep(0.55, 0.85, fbm(hq * 0.35 + 2.0)) * 0.9;
      float sL = 0.0;
      for (int i = 0; i < 30; i += uOne) {
        if (lemon(p + uSun * sL) < 0.05) {
          lem = 0.12 + 0.12 * m;
          break;
        }
        sL += 0.5;
      }
    }
    float base = body(p + vec3(0.0, 0.3, 0.0));
    shade = max(shade, 0.5 * (1.0 - smoothstep(0.0, 2.6, base)));
    float lc = lemon(p + vec3(0.0, 0.15, 0.0));
    shade = max(shade, 0.55 * (1.0 - smoothstep(0.0, 1.1, lc)));

    // PUDDLE
    // grows unevenly; its rim wanders as the water finds its way
    float pr = uMelt.w;
    vec2 xz = p.xz - uPuddle.xy;
    float edge = length(xz * vec2(1.0, 0.85)) + 3.2 * (fbm(vec3(p.xz * 0.16, 5.0 + m * 0.8)) - 0.5);
    wet = pr > 0.0 ? 1.0 - smoothstep(pr - 0.5, pr + 0.15, edge) : 0.0;

    // DROPLETS
    // drips that reach the table: spots and splashes the puddle later swallows
    vec2 gc = floor(p.xz / 1.3);
    for (int y = -1; y <= 1; y += uOne)
      for (int x = -1; x <= 1; x += uOne) {
        vec2 g = gc + vec2(x, y);
        float hh = hash3(vec3(g, 7.0));
        vec2 c = (g + 0.2 + 0.6 * vec2(hash3(vec3(g, 8.0)), hash3(vec3(g, 9.0)))) * 1.3;
        float rr = length(c);
        float ring = smoothstep(uBox.x * 0.95, uBox.x * 1.15, rr) * (1.0 - smoothstep(uBox.x + 5.5, uBox.x + 7.5, rr));
        float born = 0.04 + 0.9 * hash3(vec3(g, 10.0));
        if (hh > 0.5 || ring < 0.5 || uMelt.x < born) continue;
        float rad = (0.12 + 0.35 * hash3(vec3(g, 11.0))) * smoothstep(born, born + 0.1, uMelt.x);
        float dd = length(p.xz - c) - rad;
        float spot = 1.0 - smoothstep(-0.05, 0.05, dd);
        if (hh < 0.12) {
          float an = atan(p.z - c.y, p.x - c.x);
          float crown = smoothstep(0.75, 0.95, sin(an * 7.0 + hh * 40.0)) * (1.0 - smoothstep(0.0, 0.08, abs(length(p.xz - c) - rad * 2.2)));
          spot = max(spot, crown);
        }
        wet = max(wet, spot);
      }
    wet = max(wet, (1.0 - smoothstep(0.15, 0.55, lc)) * step(uLemon.y, 1.2));
    if (wet > 0.0) {
      vec2 rip = (vec2(noise(vec3(p.xz * 0.7, uMelt.y * 0.4)), noise(vec3(p.xz * 0.7 + 9.0, uMelt.y * 0.4))) - 0.5) * 0.35;
      vec3 rf = reflect(rd, normalize(vec3(rip.x, 1.0, rip.y)));
      float tr = 0.1;
      for (int i = 0; i < 40; i += uOne) {
        float d = body(p + rf * tr);
        if (d < 0.05) {
          float brk = smoothstep(0.35, 0.65, noise(vec3(p.xz * vec2(0.4, 1.6), 3.0)));
          iceW = 0.22 * wet * brk;
          break;
        }
        tr += d;
        if (tr > 30.0) break;
      }
      id = 3.0 * step(0.5, wet);
    }
    shade *= table;
  }
  if (lemClear > 0.0) {
    vec3 lp = lemonPig(lemAt);
    lem = lp.x * lemClear;
    lemLine = mix(1.0, lp.y / 0.6, smoothstep(0.3, 0.55, lemClear));
    lemDisc = lp.z > 1.5 ? 2.0 * step(0.3, lemClear) : lp.z * lemClear;
  }
  oA = vec4(iceW, lem, shade, caust);
  oB = vec4(turb, wet, hi, table);
  oC = vec4(clamp(silPx, -0.6, 8.0) / 8.0, clamp(lemLine, 0.0, 1.0), lemDisc, bub);
}
`;

// ABSTRACTION
// soft disk blur of the wash fields, so shapes read as brush areas, not pixels
export const BLUR_FS = `
uniform sampler2D uSrc;
uniform sampler2D uSrc2;
uniform vec2 uDir;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
void main() {
  vec2 res = vec2(textureSize(uSrc, 0));
  vec2 uv = gl_FragCoord.xy / res;
  vec4 a = vec4(0.0);
  vec4 b = vec4(0.0);
  float ws = 0.0;
  for (int i = -4; i <= 4; i++) {
    float w = exp(-float(i * i) / 8.0);
    vec2 o = uDir * float(i) / res;
    a += w * texture(uSrc, uv + o);
    b += w * texture(uSrc2, uv + o);
    ws += w;
  }
  oA = a / ws;
  oB = b / ws;
}
`;

// WATERCOLOUR
// washes wobbled by paper noise, darker at their edges, kubelka-munk over paper
export const SHOW_FS = `
${PAPER}
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uPaperHi;
uniform sampler2D uC;
uniform sampler2D uRawA;
uniform sampler2D uRawB;
uniform vec2 uRes;
uniform float uDpr;
uniform float uSeed;
uniform float uLine;
uniform float uGran;
uniform float uEdge;
uniform float uGScale;
uniform float uMargin;
#define PANELS 6
uniform vec4 uPanel[PANELS];
uniform float uPaint[PANELS];
uniform vec4 uMark[PANELS];
uniform float uClear;
uniform int uOne;
out vec4 o;

void km(vec3 K, vec3 S, out vec3 R, out vec3 T) {
  S = max(S, vec3(1e-4));
  K = max(K, vec3(1e-4));
  vec3 a = 1.0 + K / S;
  vec3 b = sqrt(a * a - 1.0);
  vec3 bs = min(b * S, vec3(20.0));
  vec3 sh = sinh(bs);
  vec3 c = a * sh + b * cosh(bs);
  R = sh / c;
  T = b / c;
}

// PIGMENTS
// k and s per rgb, approximations of curtis et al. table 1
const vec3 K_CER = vec3(1.52, 0.32, 0.25);
const vec3 S_CER = vec3(0.06, 0.26, 0.4);
const vec3 K_ULT = vec3(0.86, 0.86, 0.06);
const vec3 S_ULT = vec3(0.005, 0.005, 0.09);
const vec3 K_LEM = vec3(0.06, 0.21, 1.78);
const vec3 S_LEM = vec3(0.5, 0.88, 0.009);
const vec3 K_GOLD = vec3(0.08, 0.32, 1.25);
const vec3 S_GOLD = vec3(0.25, 0.2, 0.05);
const vec3 K_VIO = vec3(0.6, 0.62, 0.42);
const vec3 S_VIO = vec3(0.04, 0.03, 0.06);
const vec3 K_OCH = vec3(0.1, 0.2, 0.5);
const vec3 S_OCH = vec3(0.2, 0.2, 0.1);

// STROKE
// distance to a segment and where along it, for hand-drawn marks
vec2 seg(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  return vec2(length(p - a - ab * h), h);
}

float stroke(vec2 p, vec2 a, vec2 b, float w) {
  vec2 d = seg(p, a, b);
  float taper = 0.35 + 0.65 * sin(3.14159 * clamp(d.y, 0.0, 1.0));
  return 1.0 - smoothstep(0.5 * w * taper, 0.5 * w * taper + 0.9, d.x);
}

float h1(float n) {
  return fract(sin(n * 12.9898) * 43758.5453);
}

// PENCIL
// one bowed stroke: pressed at the start, lifting off at the end
float pencil(vec2 p, vec2 a, vec2 b, float bend, float w) {
  vec2 ab = b - a;
  vec2 mid = (a + b) * 0.5 + normalize(vec2(-ab.y, ab.x)) * bend;
  vec2 d1 = seg(p, a, mid);
  vec2 d2 = seg(p, mid, b);
  float t = d1.x < d2.x ? d1.y * 0.5 : 0.5 + d2.y * 0.5;
  float d = min(d1.x, d2.x);
  float taper = smoothstep(0.0, 0.18, t) * (1.0 - 0.7 * smoothstep(0.55, 1.0, t));
  return (1.0 - smoothstep(0.5 * w * taper, 0.5 * w * taper + 0.8, d)) * (0.45 + 0.55 * taper);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 css = frag / uDpr;
  vec2 uv = frag / uRes;
  vec2 cssRes = uRes / uDpr;

  // PANEL
  int k = 0;
  vec4 R4 = uPanel[0];
  float best = 1e9;
  for (int i = 0; i < PANELS; i++) {
    vec4 r = uPanel[i];
    vec2 qd = abs(css - r.xy - r.zw * 0.5) - r.zw * 0.5;
    float sd = length(max(qd, 0.0)) + min(max(qd.x, qd.y), 0.0);
    if (sd < best) {
      best = sd;
      k = i;
      R4 = r;
    }
  }
  float fk = float(k);
  float p = uPaint[k];
  float pl = clamp(p / 0.45, 0.0, 1.0);
  float pw = clamp((p - 0.3) / 0.45, 0.0, 1.0);
  float pg = clamp((p - 0.62) / 0.38, 0.0, 1.0);
  float wipe = uClear * (cssRes.x + 240.0) - 120.0 + 70.0 * (vnoise(vec2(css.y / 60.0, 3.0)) - 0.5);
  float keep = smoothstep(wipe - 20.0, wipe + 20.0, css.x);
  float bleed = (vnoise(css / 26.0 + fk * 7.0) - 0.42) * 12.0;
  float inside = 1.0 - smoothstep(-1.5, 1.5, best - bleed);

  // BRUSH
  // broad wet strokes swept across the panel in turn, the wet front darker as it goes
  vec2 dir = normalize(vec2(1.0, -0.3 + 0.25 * mod(fk, 2.0)));
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 lp = css - R4.xy;
  float su = dot(lp, dir);
  float sv = dot(lp, nrm);
  float bandW = max(R4.z, R4.w) * 0.2;
  float band = floor(sv / bandW + 0.6 * vnoise(vec2(su / 90.0, fk)));
  float st = h1(band + fk * 17.0) * 0.4;
  float span = abs(dot(R4.zw, dir)) + abs(dot(R4.zw, nrm)) * 0.4 + 60.0;
  float front = (pw - st) / 0.6 * span - su - 24.0 * (vnoise(vec2(sv / 14.0, band)) - 0.5) + 40.0;
  float cover = max(smoothstep(-5.0, 5.0, front), step(0.999, pw));
  float rim = (1.0 - smoothstep(0.0, 30.0, front)) * smoothstep(-5.0, 2.0, front) * (1.0 - step(0.999, pw));
  float streak = 0.8 + 0.4 * vnoise(vec2(su / 70.0, sv / 2.2 + band * 7.0));
  float dab = vnoise(css / 22.0 + fk * 9.0);
  float glaze = smoothstep(dab - 0.1, dab + 0.1, pg * 1.25 - 0.15);
  float washOn = inside * cover * keep * (1.0 - 0.85 * smoothstep(0.3, 0.7, texture(uC, uv).a));

  // WOBBLE
  // the lookup bends with low-frequency paper noise, fixed to the sheet
  vec2 wob = vec2(vnoise(css / 38.0), vnoise(css / 38.0 + 19.0)) - 0.5;
  wob += 0.4 * (vec2(vnoise(css / 11.0 + 5.0), vnoise(css / 11.0 + 41.0)) - 0.5);
  vec2 wuv = uv + wob * 6.0 / cssRes;
  vec4 A = texture(uA, wuv);
  vec4 B = texture(uB, wuv);
  vec4 Cw = texture(uC, wuv);
  vec2 px = 2.5 / cssRes;
  vec4 Ax = texture(uA, wuv + vec2(px.x, 0.0)) - texture(uA, wuv - vec2(px.x, 0.0));
  vec4 Ay = texture(uA, wuv + vec2(0.0, px.y)) - texture(uA, wuv - vec2(0.0, px.y));
  vec4 edge = sqrt(Ax * Ax + Ay * Ay);

  float ph = texture(uPaperHi, uv).r;
  float gran = 1.0 + uGran * (0.5 - ph);
  float turb = (0.65 + 0.7 * B.r) * streak;

  // WASHES
  // a pale first wash, darker accents dabbed over part of it
  float table = smoothstep(0.35, 0.6, B.a);
  float pip = smoothstep(1.3, 1.7, Cw.b);
  float disc = smoothstep(0.15, 0.4, min(Cw.b, 1.0)) * (1.0 - pip);
  float cLem = (0.55 * smoothstep(0.12, 0.2, A.g) + 0.45 * smoothstep(0.42, 0.5, A.g) * glaze) + 0.25 * smoothstep(0.03, 0.15, A.g);
  float iceL = 0.55 * smoothstep(0.2, 0.28, A.r);
  float iceD = 0.45 * smoothstep(0.52, 0.6, A.r) * glaze;
  float cIce = (iceL + iceD) * (1.0 - 0.95 * smoothstep(0.35, 0.6, B.b)) * (1.0 - 0.9 * max(max(min(cLem, 1.0), disc * 0.8), smoothstep(0.04, 0.14, A.g)));
  float cSh = (0.6 * smoothstep(0.06, 0.3, A.b) + 0.4 * smoothstep(0.3, 0.5, A.b) * glaze) * (1.0 - 0.8 * smoothstep(0.2, 0.5, A.a));
  float cCau = smoothstep(0.2, 0.45, A.a) * smoothstep(0.1, 0.3, A.b);
  float cWet = smoothstep(0.25, 0.5, B.g);
  vec4 e = 1.0 + uEdge * smoothstep(0.02, 0.12, edge) + 0.6 * rim;

  vec3 K = vec3(0.0);
  vec3 S = vec3(0.0);
  float a;
  a = 0.1 * table * turb * gran * (1.0 + 0.6 * rim);
  K += a * K_OCH;
  S += a * S_OCH;
  a = (0.32 * cSh + 0.06 * cWet) * turb * gran * e.b;
  K += a * K_VIO;
  S += a * S_VIO;
  a = (0.24 * cIce * e.r + 0.08 * cWet) * turb * gran;
  K += a * K_CER;
  S += a * S_CER;
  a = 0.14 * cIce * e.r * turb * gran * smoothstep(0.45, 0.7, A.r);
  K += a * K_ULT;
  S += a * S_ULT;
  a = 0.16 * disc * turb * gran;
  K += a * K_LEM;
  S += a * S_LEM;
  a = 0.42 * cLem * e.g * turb;
  K += a * (0.75 * K_LEM + 0.4 * K_GOLD);
  S += a * (0.75 * S_LEM + 0.4 * S_GOLD);
  a = 0.12 * pip * turb;
  K += a * (0.7 * K_LEM + 0.25 * K_CER);
  S += a * (0.7 * S_LEM + 0.25 * S_CER);
  a = 0.35 * cCau * turb;
  K += a * K_LEM;
  S += a * S_LEM;
  K *= washOn;
  S *= washOn;

  // SPLASH
  // a few flicks and one run past the frame once the wash is on
  float out_ = smoothstep(1.0, 3.0, best);
  vec2 cell = floor(css / 9.0);
  float hh = h1(cell.x * 31.7 + cell.y * 7.3 + fk * 101.0);
  float side = step(0.55, h1(fk * 3.3 + floor(atan(css.y - R4.y - R4.w * 0.5, css.x - R4.x - R4.z * 0.5) * 1.3)));
  vec2 cc = (cell + 0.5 + (vec2(h1(hh * 91.0), h1(hh * 37.0)) - 0.5) * 0.6) * 9.0;
  float dot_ = (1.0 - smoothstep(0.6, 1.6, length(css - cc) - 1.5 * h1(hh * 13.0))) * step(hh, 0.035) * step(best, 28.0) * side;
  float dx = R4.x + R4.z * (0.25 + 0.5 * h1(fk * 5.7));
  float runL = 46.0 * smoothstep(0.55, 1.0, pw);
  float run = stroke(css, vec2(dx, R4.y + 2.0), vec2(dx + 1.5, R4.y - runL), 3.2);
  run = max(run, (1.0 - smoothstep(2.0, 3.4, length(css - vec2(dx + 1.5, R4.y - runL)))) * step(1.0, runL));
  float spl = max(dot_ * smoothstep(0.45, 0.6, pw), run * step(mod(fk, 3.0), 1.5)) * out_ * keep;
  K += spl * 0.3 * K_CER;
  S += spl * 0.3 * S_CER;

  // PAPER
  float px2 = texture(uPaperHi, uv + vec2(1.0 / uRes.x, 0.0)).r - texture(uPaperHi, uv - vec2(1.0 / uRes.x, 0.0)).r;
  float py2 = texture(uPaperHi, uv + vec2(0.0, 1.0 / uRes.y)).r - texture(uPaperHi, uv - vec2(0.0, 1.0 / uRes.y)).r;
  vec3 pn = normalize(vec3(-vec2(px2, py2) * 0.9 * uDpr, 1.0));
  float lit = 0.84 + 0.2 * dot(pn, normalize(vec3(-0.45, 0.6, 0.66)));
  vec3 Rp = vec3(0.94, 0.92, 0.87) * lit;
  vec3 R;
  vec3 T;
  km(K, S, R, T);
  vec3 col = R + T * T * Rp / (1.0 - R * Rp);
  col = mix(col, col * vec3(1.0, 0.86, 0.86), 0.5 * (1.0 - smoothstep(0.3, 1.2, abs(css.x - uMargin))));

  // LINE
  // graphite redrawn each boil frame, a little off register from the paint
  if (uLine > 0.5) {
    vec2 boil = (vec2(vnoise(css / 90.0 + uSeed * 7.31), vnoise(css / 90.0 + uSeed * 3.17 + 50.0)) - 0.5) * 1.6;
    vec2 luv = uv + (boil + vec2(1.4, -1.0)) / cssRes;
    vec4 C = texture(uC, luv);
    float pressure = 0.55 + 0.45 * vnoise(css / 18.0 + uSeed * 11.3);

    // DRAW ON
    // contours trace around the subject, construction first, hatching last
    vec2 rel = css - uMark[k].xy;
    float ang = fract(atan(rel.y, rel.x) / 6.2832 + 0.3 + 0.17 * fk);
    float lineT = 0.12 + ang * 0.6 + 0.12 * vnoise(css / 40.0);
    float drawn = smoothstep(lineT - 0.015, lineT + 0.015, pl);
    float tip = 1.0 - smoothstep(0.0, 0.1, pl - lineT);
    float ls = clamp(min(R4.z, R4.w) / 240.0, 0.55, 1.0);
    float w = (0.8 + 0.9 * pressure) * mix(1.0, 0.45, tip) * ls;

    // SKETCH
    // one loose outer contour, wobbling and breaking; the faces are left to the washes
    vec2 wob1 = (vec2(vnoise(css / 23.0 + uSeed * 0.71), vnoise(css / 23.0 + 31.0 + uSeed * 0.53)) - 0.5) * 2.2;
    C = texture(uC, luv + wob1 / cssRes);
    float brk1 = smoothstep(0.22, 0.36, vnoise(css / 34.0 + uSeed * 0.21));
    float sil = (1.0 - smoothstep(0.5 * w, 0.5 * w + 0.8, abs(C.r * 8.0 / uGScale - 0.9))) * brk1;
    float ld = C.g * 0.6;
    float lem = (1.0 - smoothstep(0.4 * w, 0.4 * w + 0.9, ld / max(fwidth(ld), 1e-5))) * step(C.g, 0.98) * 0.75;
    vec4 rb = texture(uRawB, luv);
    float pwet = rb.g - 0.5;
    float pud = 1.0 - smoothstep(0.0, 1.0, abs(pwet) / max(fwidth(pwet) * 1.6, 1e-4));
    pud *= smoothstep(0.42, 0.55, vnoise(css / 16.0 + uSeed * 1.9)) * 0.45;
    float body = max(sil, max(lem, pud)) * drawn;

    // HATCHING
    // patches of four to seven bowed strokes in the shadow; the boil nudges whole strokes
    float hatch = 0.0;
    vec2 g0 = floor(css / 30.0);
    for (int gy = -1; gy <= 1; gy += uOne)
      for (int gx = -1; gx <= 1; gx += uOne) {
        vec2 g = g0 + vec2(gx, gy);
        float hh = h1(g.x * 17.1 + g.y * 91.7 + fk * 13.0);
        vec2 cc = (g + 0.5) * 30.0;
        float shc = texture(uA, cc / cssRes).b;
        if (shc < 0.3 || hh > 0.5) continue;
        float hst = 0.7 + 0.22 * hh;
        float an = -0.62 + (hh - 0.35) * 0.45;
        vec2 hd = vec2(cos(an), sin(an));
        vec2 hn = vec2(-hd.y, hd.x);
        float ns = 3.0 + floor(hh * 6.0);
        for (int k2 = 0; k2 < 7; k2 += uOne) {
          float fs = float(k2);
          if (fs >= ns || pl < hst + fs * 0.018) break;
          float off = (fs - ns * 0.5) * (3.6 + 1.4 * h1(hh * 7.0 + fs));
          float L = 11.0 + 13.0 * h1(hh * 3.0 + fs);
          vec2 jit = (vec2(h1(hh + fs + uSeed * 0.131), h1(hh * 2.0 + fs + uSeed * 0.293)) - 0.5) * 1.4;
          vec2 c = cc + hn * off + hd * (h1(hh * 5.0 + fs) - 0.5) * 8.0 + jit;
          hatch = max(hatch, pencil(css, c - hd * L * 0.5, c + hd * L * 0.5, (h1(hh * 9.0 + fs) - 0.5) * 3.0, ls));
        }
      }
    hatch *= 0.38;

    float cy = R4.y + R4.w * (0.36 + 0.06 * h1(fk));
    float cl = clamp(pl / 0.14, 0.0, 1.0);
    float cons = stroke(css, vec2(R4.x + 6.0, cy), vec2(R4.x + 6.0 + (R4.z - 12.0) * cl, cy + 3.0 * cl), 0.9);
    vec2 ax0 = uMark[k].xy + vec2(-R4.w * 0.05, -R4.w * 0.3);
    vec2 ax1 = uMark[k].xy + vec2(R4.w * 0.04, R4.w * 0.35);
    cons = max(cons, stroke(css, ax0, mix(ax0, ax1, clamp((pl - 0.06) / 0.1, 0.0, 1.0)), 0.8));
    cons *= 0.28 * step(0.001, pl) * (1.0 - smoothstep(0.3, 0.8, pw));

    float lineA = max(max(body, hatch), cons) * inside * keep;

    // BORDER
    // hand-ruled frame, always on the page, overshooting at the corners
    float j = uSeed * 1.37 + fk * 5.1;
    vec2 c0 = R4.xy;
    vec2 c1 = R4.xy + vec2(R4.z, 0.0);
    vec2 c2 = R4.xy + R4.zw;
    vec2 c3 = R4.xy + vec2(0.0, R4.w);
    vec2 jt = (vec2(vnoise(vec2(j, 1.0)), vnoise(vec2(j, 2.0))) - 0.5) * 2.0;
    float ov = 6.0 + 4.0 * vnoise(vec2(j, 3.0));
    float bw = (1.0 + 0.6 * vnoise(css / 30.0 + j)) * ls;
    float bord = 0.0;
    bord = max(bord, stroke(css, c0 + vec2(-ov, jt.x), c1 + vec2(ov, -jt.y), bw));
    bord = max(bord, stroke(css, c1 + vec2(jt.y, -ov), c2 + vec2(-jt.x, ov), bw));
    bord = max(bord, stroke(css, c2 + vec2(ov, jt.x), c3 + vec2(-ov, jt.y), bw));
    bord = max(bord, stroke(css, c3 + vec2(-jt.y, ov), c0 + vec2(jt.x, -ov), bw));
    lineA = max(lineA * pressure, bord * 0.75);

    lineA *= (0.55 + 0.75 * ph) * (0.75 + 0.5 * hash(css * 1.7 + uSeed));
    col = mix(col, col * vec3(0.3, 0.3, 0.33), clamp(lineA, 0.0, 0.85));
  }
  o = vec4(pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;
