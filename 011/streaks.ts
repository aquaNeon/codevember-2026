import { BufferAttribute, BufferGeometry } from "three";
import { BOLT_AT } from "./glsl";
import { rng } from "./plates";

const STEP = 0.014;
const LEVELS = Math.ceil(2 / STEP) + 1;
const BOLT_RUNS = 15; // change runs per bolt here
const WELD_RUNS = 34;
const EDGE_RUNS = 26;
const PATCH_RUNS = 64;
const WELD_T = 0.362;
const REACH = 2;
const MERGE = 0.022;

type Onset = (s: number, t: number) => number;

// STREAKS
// runs of rust water from bolts, weld and patches; s, t, arrival year, side
export function streaks(face: number, onset: Onset) {
  const r = rng(300 + face);
  const pos: number[] = [];
  const idx: number[] = [];
  const paths: number[][] = Array.from({ length: LEVELS }, () => []);

  const run = (s0: number, t0: number, start: number, len: number, wide: number) => {
    if (start > 45 || t0 > 0.97) return;
    const years = 3 + 11 * r();
    const bend = (r() - 0.5) * 0.02;
    const phase = r() * 6;
    const n = Math.max(3, Math.round(len / STEP));
    let s = s0;
    for (let i = 0; i <= n; i++) {
      const t = t0 + i * STEP;
      if (t > 1.02) return;
      const u = i / n;
      const level = paths[Math.max(0, Math.round((t + 1) / STEP))];
      let near = 9;
      for (const p of level ?? []) if (Math.abs(p - s) < Math.abs(near)) near = p - s;
      if (Math.abs(near) < MERGE) s += near * 0.12;
      s += bend * STEP + Math.sin(t * 17 + phase) * 0.0007 + (r() - 0.5) * 0.0012;
      level?.push(s);
      const taper = Math.min(1, i / 3 + 0.5) * (1 - u) ** 0.7;
      const w = (0.0016 + wide * taper * (0.75 + 0.5 * r())) * REACH;
      const at = start + years * u ** 1.5;
      const k = pos.length / 4;
      pos.push(s - w, t, at, -REACH, s + w, t, at, REACH);
      if (i < n) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  };
  const width = () => 0.002 + 0.011 * r() ** 2.2;

  for (let b = 0; b < 4; b++) {
    const bs = b & 1 ? BOLT_AT : -BOLT_AT;
    const bt = b & 2 ? BOLT_AT : -BOLT_AT;
    for (let i = 0; i < BOLT_RUNS; i++) {
      const a = (r() + r() - 1) * 1.25;
      const s = bs + Math.sin(a) * 0.203;
      const t = bt + Math.cos(a) * 0.203;
      run(s, t, onset(s, t) + 0.3 + 2.5 * r(), 0.12 + 0.85 * r() * r(), width());
    }
  }
  const drip = (n: number, t: number, groups: number) => {
    const at = Array.from({ length: groups }, () => r() * 1.9 - 0.95);
    for (let i = 0; i < n; i++) {
      const s = at[Math.floor(r() * groups)] + (r() + r() - 1) * 0.14;
      if (Math.abs(s) < 0.97)
        run(s, t, onset(s, t) + 0.5 + 3 * r(), 0.06 + 0.5 * r() * r(), width());
    }
  };
  drip(WELD_RUNS, WELD_T, 6);
  drip(EDGE_RUNS, -0.985, 4);
  for (let i = 0; i < PATCH_RUNS; i++) {
    const s = r() * 1.9 - 0.95;
    const t = r() * 1.7 - 0.95;
    const at = onset(s, t);
    if (at < 24) run(s, t, at + 1 + 3 * r(), 0.12 + 0.5 * r() * r(), width());
  }

  const g = new BufferGeometry();
  g.setAttribute("aRun", new BufferAttribute(new Float32Array(pos), 4));
  g.setIndex(idx);
  return g;
}

export const RUN_VS = `
in vec4 aRun;
out vec2 vRun;
void main() {
  vRun = aRun.zw;
  gl_Position = vec4(aRun.xy, 0.0, 1.0);
}`;

export const RUN_FS = `
in vec2 vRun;
out vec4 outColor;
void main() {
  outColor = vec4(vRun.x + 7.0 * vRun.y * vRun.y);
}`;

export const DRY_FS = `
out vec4 outColor;
void main() {
  outColor = vec4(200.0);
}`;
