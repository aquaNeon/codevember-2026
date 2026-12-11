import {
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  RawShaderMaterial,
  GLSL3,
  type IUniform,
} from "three";
import { LANE } from "./shaders";

const MAX_STONES = 900;
const COUNT = [700, 900, 140]; // change stones per belt kind here: rubble, ice, boulders
const ROUGH = 0.32; // change how lumpy a stone is here

const HEAD = /* glsl */ `precision highp float;
uniform float uTime;
uniform float uSeed;
uniform float uBeltR;
uniform float uBeltW;
uniform float uBeltTilt;
uniform float uBeltKind;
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
vec3 tilt(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}
`;

// ROCK
// every stone orbits on the GPU, so the CPU does nothing per frame
const ROCK_VS = /* glsl */ `${HEAD}
${LANE}
in vec3 position;
in vec4 aSeed;
in vec4 aSpin;
uniform mat4 uViewProj;
uniform vec2 uRes;
uniform float uBend;
out vec3 vP;
out float vK;
const float BELT_Y = 0.15;

vec3 turn(vec3 v, vec3 ax, float a) {
  return v * cos(a) + cross(ax, v) * sin(a) + ax * dot(ax, v) * (1.0 - cos(a));
}

void main() {
  float k = aSeed.z;
  float r0 = uBeltR + (aSeed.x - 0.5) * uBeltW;
  float a = aSeed.y + uTime * BELT_SPEED * pow(uBeltR / r0, 1.5);
  vec2 l = lane(a - uTime * BELT_SPEED);
  float keep = uBeltKind > 1.5 ? 1.0 : step(aSeed.w, 0.25 + 0.85 * l.y);
  float size = uBeltKind < 0.5 ? 0.02 + 0.05 * k * k * k : uBeltKind < 1.5 ? 0.012 + 0.02 * k : 0.05 + 0.06 * k;
  vec3 v = position * vec3(1.0, 0.65 + 0.35 * fract(k * 7.3), 0.8 + 0.2 * fract(k * 3.1));
  v = turn(v, aSpin.xyz, aSpin.w * uTime + k * 40.0) * size * keep;
  float r = r0 + l.x;
  float y = (fract(k * 13.7) - 0.5) * 0.12 + 0.025 * sin(uTime * (0.5 + 0.6 * k) + k * 40.0);
  vec3 w = tilt(vec3(r * cos(a), y, r * sin(a)) + v, -uBeltTilt) + vec3(0.0, BELT_Y, 0.0);
  vP = w;
  vK = k;
  vec4 c = uViewProj * vec4(w, 1.0);
  // LENS
  // the sheet bend, solved for where each stone shows
  if (uBend > 0.0) {
    vec2 s = vec2(uRes.x / uRes.y, 1.0) * 0.5;
    vec2 b = c.xy / c.w * s;
    c.xy = b * (0.5 + 0.5 * sqrt(1.0 + 4.0 * uBend * uBend / max(dot(b, b), 1e-8))) / s * c.w;
  }
  gl_Position = c;
}
`;

const ROCK_FS = /* glsl */ `precision highp float;
in vec3 vP;
in float vK;
uniform vec3 uRo;
uniform vec2 uRes;
uniform vec3 uBg;
uniform vec3 uLine;
uniform vec3 uAccent;
uniform vec3 uBead;
uniform float uPrint;
uniform float uBodyLook;
uniform float uBeltKind;
uniform float uIris;
out vec4 outColor;
const vec3 SUN = vec3(-0.5145, 0.4287, 0.7432);
const vec3 VOID = vec3(0.004, 0.004, 0.007);

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  if (length(uv) > uIris - 0.06) discard;
  // FACETS
  // flat faces from the screen derivatives, turned toward the eye
  vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
  vec3 view = normalize(vP - uRo);
  if (dot(n, view) > 0.0) n = -n;
  float k = vK;
  vec3 c = mix(uLine, uBg, 0.3 + 0.35 * k);
  c = mix(c, k > 0.8 ? uAccent : uBead, 0.18 * step(0.6, k));
  if (uBeltKind > 0.5 && uBeltKind < 1.5) c = mix(uLine, uBead, 0.4 + 0.4 * k);
  float d = dot(n, SUN);
  vec3 col;
  if (uBodyLook > 1.5) {
    col = mix(mix(c, VOID, 0.55), c, step(0.05, d));
  } else if (uBodyLook > 0.5) {
    float lit = smoothstep(-0.3, 0.8, d);
    vec2 g = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / (uRes.y * 0.0075);
    col = mix(uBg, c, smoothstep(0.02, -0.02, length(fract(g) - 0.5) - 0.62 * sqrt(1.0 - lit)));
  } else {
    col = c * (0.1 + 0.9 * smoothstep(-0.3, 0.8, d));
    col += uLine * 0.18 * pow(1.0 - max(dot(n, -view), 0.0), 4.0);
  }
  // PRINT
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col *= 1.0 - 0.22 * dot(uv, uv) * (1.0 - lum * 0.6);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// GEOMETRY
// one lumpy icosahedron for all stones; shared corners move together so faces stay closed
function lump() {
  const ico = new IcosahedronGeometry(1, 1);
  const pos = ico.attributes.position;
  const bumps = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let b = bumps.get(key);
    if (b === undefined) {
      b = 1 + ROUGH * (Math.random() - 0.5);
      bumps.set(key, b);
    }
    pos.setXYZ(i, pos.getX(i) * b, pos.getY(i) * b, pos.getZ(i) * b);
  }
  const geo = new InstancedBufferGeometry();
  geo.setAttribute("position", pos);
  const seed = new Float32Array(MAX_STONES * 4);
  const spin = new Float32Array(MAX_STONES * 4);
  for (let i = 0; i < MAX_STONES; i++) {
    seed[i * 4] = (Math.random() + Math.random()) / 2;
    seed[i * 4 + 1] = Math.random() * Math.PI * 2;
    seed[i * 4 + 2] = Math.random();
    seed[i * 4 + 3] = Math.random();
    let x = Math.random() - 0.5;
    let y = Math.random() - 0.5;
    let z = Math.random() - 0.5;
    const l = Math.hypot(x, y, z) || 1;
    x /= l;
    y /= l;
    z /= l;
    spin[i * 4] = x;
    spin[i * 4 + 1] = y;
    spin[i * 4 + 2] = z;
    spin[i * 4 + 3] = 0.25 + 0.8 * Math.random();
  }
  geo.setAttribute("aSeed", new InstancedBufferAttribute(seed, 4));
  geo.setAttribute("aSpin", new InstancedBufferAttribute(spin, 4));
  geo.instanceCount = COUNT[0];
  ico.dispose();
  return geo;
}

export function rocks(uniforms: Record<string, IUniform>) {
  const mat = new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: ROCK_VS,
    fragmentShader: ROCK_FS,
    uniforms,
    depthTest: true,
    depthWrite: true,
  });
  const mesh = new Mesh(lump(), mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function stones(kind: number) {
  return COUNT[kind] ?? COUNT[0];
}
