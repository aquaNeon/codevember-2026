import { CELL_VS, COMMON, NOISE } from "./shaders";

const WET = `
vec3 wet(vec3 n, vec3 rd, vec3 p) {
  vec3 r = reflect(rd, n);
  vec2 d = uLight.xy - p.xy;
  vec3 a = normalize(vec3(d * 0.3 + vec2(-0.35, 0.75), 1.7));
  float s = max(dot(r, a), 0.0);
  float near = 0.22 + 0.78 * exp(-dot(d, d) / (LS * LS * 6.0));
  return vec3(1.0, 0.76, 0.44) * (0.26 * pow(s, 60.0) + 0.06 * pow(s, 28.0) + 0.025 * pow(s, 6.0)) * near * GAIN;
}
`;

// HONEY
export const HONEY_VS = `
${COMMON}
${CELL_VS}
out vec3  vP;
out vec3  vN;
out vec2  vLp;
out float vF;
out float vFade;
void main() {
  vec2 shift = modelMatrix[3].xy;
  vec2 rp = rimPoint();
  vec2 u = normalize(rp);
  float eC = edgeAt(aA.xy + shift);
  vState = state(eC + (aA.w - 0.5) * 0.4);
  float zf = floorZ(eC);
  float up = clamp((vState.x - zf) / (-0.02 - zf), 0.0, 1.0);
  vec2 g;
  float r = inset(u, halfWall(up, 0.0), roundness(up), g) + 0.014;
  float f = position.y;
  float full = smoothstep(0.55, 0.8, up);
  float sink = smoothstep(0.0, 0.18, vState.y);
  float over = full * overfull() * (1.0 - sink);
  full *= 1.0 - sink;
  float edge = (1.0 - f) * r;
  float men = 0.11 * exp(-edge / 0.06) * (1.0 - over) * (1.0 - 0.8 * sink);
  float dome = (0.05 + 0.1 * full + 0.2 * over) * (1.0 - f * f);
  float z = vState.x + men + dome + over * 0.1 - 0.05 * sink;
  float curve = 2.0 * (0.05 + 0.1 * full + 0.2 * over) / (r * r);
  vec4 clip = place(vec3(aA.xy + u * r * f, z), vP);
  vP.z = z;
  vN = normalize(vec3(-g * men / 0.06 + u * r * f * curve, 1.0));
  vLp = u * r * f;
  vF = edge;
  vFade = smoothstep(zf - PIT + 0.02, zf + 0.3, vState.x);
  vK = aK;
  gl_Position = vState.x < -50.0 || vState.x < zf - PIT ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}`;

export const HONEY_FS = `
${COMMON}
${NOISE}
${WET}
uniform float uSec;
in vec3  vP;
in vec3  vN;
in vec2  vLp;
in float vF;
in float vFade;
flat in vec4 vK;
flat in vec4 vState;
out vec4 outColor;
void main() {
  vec3 rd = normalize(vP - cameraPosition);
  vec2 w = vLp * 2.6 + vK.xy * 9.0 + uSec * 0.02;
  vec3 n = normalize(vN + vec3(vnoise(w) - 0.5, vnoise(w + 7.0) - 0.5, 0.0) * 0.16);
  vec3 tr = refract(rd, n, 1.0 / 1.49);

  // REFRACTION
  // the ray bends to the cell floor, the lamp shines up through it
  float path = (vP.z + D + PIT * 0.6) / max(-tr.z, 0.4);
  vec2 hit = vLp + tr.xy * path + vec2(0.0, TILT * -tr.z * path);
  float rim = length(hit) * (1.0 + 0.06 * sin(atan(hit.y, hit.x) * 6.0 + 1.57));
  vec3 L = lamp(vec3(vP.xy + tr.xy * path, -D));
  float mott = vnoise(hit * 4.0 + vK.zw * 11.0);
  vec3 under = L * exp(-A_WAX * (0.3 + 0.35 * mott + 3.0 * smoothstep(0.27, 0.52, rim)));
  // HOT SPOT
  under *= 0.42 + 1.15 * exp(-dot(hit + vec2(0.0, 0.1), hit + vec2(0.0, 0.1)) * 8.0);
  // RIPEN
  float aged = smoothstep(0.0, 0.3, vState.y);
  float dens = 0.55 + 0.75 * vState.z + 0.45 * aged;
  vec3 col = under * exp(-A_HONEY * dens * (path * 0.62 + 0.14)) * 1.25;
  // SOFT
  vec3 soft = lamp(vP) * exp(-A_HONEY * (0.3 + 0.4 * dens));
  col += soft * 0.2 * (1.0 - exp(-path * 1.8));
  col += soft * 0.26 * exp(-pow((vF - 0.07) / 0.07, 2.0));

  // WALLS
  vec2 away = uLight.xy - vP.xy;
  float far = 1.0 - exp(-dot(away, away) / (LS * LS * 3.0));
  col *= mix(vec3(1.0), exp(-A_HONEY * 0.75 * smoothstep(0.26, 0.0, vF)), far);

  // BUBBLES
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    vec2 h = fract(vec2(vK.x * 37.0 + k * 0.618, vK.y * 53.0 + k * 0.414));
    if (fract(vK.z * 19.0 + k * 0.37) < 0.45) continue;
    vec2 c = (h - 0.5) * 0.52 + vec2(0.012 * sin(uSec * 0.23 + k), 0.03 * sin(uSec * 0.07 + k * 2.0 + vK.w * 6.0));
    float r = 0.016 + 0.034 * fract(h.x * 7.0 + h.y * 3.0);
    vec2 q = (vLp - c) / r;
    float d = length(q);
    float in1 = 1.0 - smoothstep(0.82, 1.08, d);
    col *= 1.0 - 0.42 * in1 * smoothstep(0.35, 0.95, d);
    col += soft * in1 * (0.35 * exp(-dot(q + vec2(0.0, 0.45), q + vec2(0.0, 0.45)) * 5.0));
    col += KEY * in1 * 0.2 * exp(-dot(q - vec2(-0.35, 0.4), q - vec2(-0.35, 0.4)) * 14.0);
  }

  float F = 0.035 + 0.35 * pow(1.0 - max(0.0, dot(-rd, n)), 5.0);
  col += wet(normalize(n + vec3(vLp * 0.9, 0.0)), rd, vP) * (1.0 - 0.55 * aged) * smoothstep(0.02, 0.16, vF) + env(reflect(rd, n)) * F * 0.5 * smoothstep(0.0, 0.12, vF);
  outColor = vec4(max(col, 0.0), 1.0) * vFade;
}`;

// CAP
export const CAP_VS = `
${COMMON}
${CELL_VS}
out vec3  vP;
out vec2  vLp;
out float vR;
void main() {
  vec2 shift = modelMatrix[3].xy;
  vec2 rp = rimPoint();
  vec2 u = normalize(rp);
  float eC = edgeAt(aA.xy + shift);
  vState = state(eC + (aA.w - 0.5) * 0.4);
  vec2 g;
  float r = inset(u, halfWall(0.96, 0.0), roundness(1.0), g) + 0.012;
  float dome = 0.1 * smoothstep(0.35, 1.0, vState.y) * (1.0 - position.y * position.y) + 0.03 * sin(u.x * 3.0 + aK.y * 9.0) * position.y * (1.0 - position.y);
  vec4 clip = place(vec3(aA.xy + u * r * position.y, -0.1 + dome), vP);
  vLp = u * r * position.y;
  vR = position.y;
  vK = aK;
  gl_Position = vState.y < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}`;

export const CAP_FS = `
${COMMON}
${NOISE}
in vec3  vP;
in vec2  vLp;
in float vR;
flat in vec4 vK;
flat in vec4 vState;
out vec4 outColor;
void main() {
  // LAID
  // wax grows in from every wall at its own pace, thin and amber first
  float y = vState.y;
  float th = atan(vLp.y, vLp.x);
  vec2 dir = vec2(cos(th), sin(th));
  float late = vnoise(dir * 1.1 + vK.xy * 23.0) * 0.36 + vnoise(dir * 2.6 + vK.zw * 17.0) * 0.06;
  late = mix(0.21, late, smoothstep(0.1, 0.6, vR));
  float in1 = 1.0 - vR + dot(vLp, normalize(vK.zw - 0.5 + 1e-3)) * 0.34;
  in1 += (vnoise(vLp * 8.0 + vK.yz * 9.0) - 0.5) * 0.24 + (vnoise(vLp * 19.0 + vK.xy * 9.0) - 0.5) * 0.1 + (vnoise(vLp * 43.0) - 0.5) * 0.04;
  float t = smoothstep(0.0, 0.62, mix(clamp((y - 0.06) / 0.78, 0.0, 1.0), smoothstep(0.06, 0.84, y), 0.5) * 2.3 - 0.08 - in1 - late);
  float dry = smoothstep(0.62, 1.0, y) * smoothstep(0.5, 1.0, t);
  float gr = vnoise(vLp * 40.0 + vK.yz * 50.0) * 0.55 + vnoise(vLp * 86.0) * 0.45;
  float lum = vnoise(vLp * 6.0 + vK.xy * 13.0) * 0.6 + vnoise(vLp * 14.0 + vK.zw * 5.0) * 0.4;
  vec2 e1 = vec2(0.025, 0.0);
  vec2 sl = vec2(vnoise((vLp + e1) * 6.0 + vK.xy * 13.0) - vnoise((vLp - e1) * 6.0 + vK.xy * 13.0),
                 vnoise((vLp + e1.yx) * 6.0 + vK.xy * 13.0) - vnoise((vLp - e1.yx) * 6.0 + vK.xy * 13.0));
  vec3 cn = normalize(vec3(vLp * (0.6 + 0.9 * dry) - sl * 1.6 + (gr - 0.5) * 0.3 * dry, 1.0));
  vec3 cl = lamp(vP) * vec3(1.0, 0.9, 0.74);
  vec3 amb = cl * exp(-A_HONEY * (0.42 + 0.3 * lum) - A_WAX * (0.2 + 0.3 * t)) * 0.7;
  vec3 pale = cl * vec3(0.98, 0.62, 0.27) * (0.36 + 0.14 * gr + 0.16 * lum);
  float df = pow(max(0.0, dot(cn, FRONT) * 0.5 + 0.5), 1.6);
  vec3 c1 = mix(amb, pale, dry * (0.72 + 0.2 * lum));
  c1 += vec3(0.9, 0.62, 0.34) * KEY * df * mix(0.03, 0.26, dry) * (0.75 + 0.5 * gr);
  c1 *= mix(1.0, (0.66 + 0.62 * df) * (0.84 + 0.2 * smoothstep(1.0, 0.5, vR)), dry);
  float ca = t * mix(0.62, 1.0, t);
  if (ca < 0.005) discard;
  outColor = vec4(max(c1, 0.0) * ca, ca);
}`;
