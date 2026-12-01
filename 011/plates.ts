import { BOLT_AT } from "./glsl";

export const COARSE_N = 9; // change big plate count here
export const FINE_N = 16;
export const PLATES = COARSE_N * COARSE_N + FINE_N * FINE_N;
export const NEVER_Y = 100;
const CLEAR_R = 0.25;
const KNOCK_R = 0.23; // change knock reach here
const KNOCK_S = 2.6;
const SCAR_IN_S = 0.3;
const SCAR_HOLD_S = 7;
const SCAR_OUT_S = 16;
const MIN_RUST_Y = 5;

// RANDOM
// mulberry32, fixed seed so every load rusts the same
export function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Plates {
  // PER PLATE
  // seeds: s, t, whole; table: lift year, random, knock, scar
  seeds = new Float32Array(PLATES * 6 * 4);
  table = new Float32Array(PLATES * 6 * 4);
  onset = new Float32Array(PLATES * 6).fill(NEVER_Y);
  private luck = new Float32Array(PLATES * 6);
  private struck = new Float32Array(PLATES * 6);
  private hit = new Uint8Array(PLATES * 6);
  private live = 0;

  constructor() {
    const r = rng(11);
    for (let f = 0; f < 6; f++) {
      const broken: boolean[] = [];
      for (let i = 0; i < PLATES; i++) {
        const big = i < COARSE_N * COARSE_N;
        const n = big ? COARSE_N : FINE_N;
        const k = big ? i : i - COARSE_N * COARSE_N;
        const o = (f * PLATES + i) * 4;
        const s = (((k % n) + 0.12 + 0.76 * r()) / n) * 2 - 1;
        const t = ((Math.floor(k / n) + 0.12 + 0.76 * r()) / n) * 2 - 1;
        const whole = big && r() < 0.5;
        if (big) broken.push(!whole);
        this.seeds[o] = s;
        this.seeds[o + 1] = t;
        this.seeds[o + 2] = whole ? 1 : 0;
        const bolt = Math.hypot(Math.abs(s) - BOLT_AT, Math.abs(t) - BOLT_AT) < CLEAR_R;
        const used = !bolt && (big ? whole : broken[this.coarseAt(f, s, t)]);
        this.luck[f * PLATES + i] = used ? r() : -1;
        this.table[o] = NEVER_Y;
        this.table[o + 1] = r();
      }
    }
  }

  private coarseAt(f: number, s: number, t: number) {
    let best = 0;
    let bd = 9;
    for (let i = 0; i < COARSE_N * COARSE_N; i++) {
      const o = (f * PLATES + i) * 4;
      const d = Math.hypot(s - this.seeds[o], t - this.seeds[o + 1]);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  can(i: number) {
    return this.luck[i] >= 0;
  }

  // SCHEDULE
  // lift years from the local rust onset and the flake knob
  schedule(flake: number) {
    const k = 1.7 - 1.3 * flake;
    const some = 0.1 + flake * 0.7;
    for (let i = 0; i < this.luck.length; i++) {
      const u = this.luck[i];
      const t = this.onset[i] + (7 + 40 * u) * k + 160 * Math.max(0, u - some);
      this.table[i * 4] = u < 0 || t > 80 ? NEVER_Y : t;
    }
  }

  knock(face: number, s: number, t: number, age: number) {
    let n = 0;
    for (let i = face * PLATES; i < (face + 1) * PLATES; i++) {
      if (this.luck[i] < 0 || this.hit[i]) continue;
      const d = Math.hypot(this.seeds[i * 4] - s, this.seeds[i * 4 + 1] - t);
      if (d > KNOCK_R || age - this.onset[i] < MIN_RUST_Y) continue;
      if (age - this.table[i * 4] > 6) continue;
      this.struck[i] = -d * 1.2;
      this.hit[i] = 1;
      this.live++;
      n++;
    }
    return n;
  }

  step(dt: number) {
    if (!this.live) return false;
    for (let i = 0; i < this.struck.length; i++) {
      if (!this.hit[i]) continue;
      const s = (this.struck[i] += dt);
      if (s < 0) continue;
      const out = Math.max(0, Math.min(1, 1 - (s - SCAR_HOLD_S) / SCAR_OUT_S));
      const o = i * 4;
      this.table[o + 2] = Math.min(1, s / KNOCK_S);
      this.table[o + 3] = ease(Math.min(s / SCAR_IN_S, out, 1));
      if (out > 0) continue;
      this.hit[i] = 0;
      this.table[o + 2] = this.table[o + 3] = 0;
      this.live--;
    }
    return true;
  }
}

const ease = (x: number) => x * x * (3 - 2 * x);
