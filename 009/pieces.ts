import { BufferAttribute, BufferGeometry } from "three";
import { geodesic } from "./mesh";
import type { Sim } from "./sim";

const HULL_FREQ = 22;
const HULL = 1.74;
const TRACE = 40;

// PIECES
// one merged hull traced onto the distance field, local position plus piece id
export function pieces(sim: Sim) {
  const ball = geodesic(HULL_FREQ);
  const n = ball.count;
  const many = sim.cubes.length;
  const pos = new Float32Array(n * many * 4);
  const idx = new Uint32Array(ball.tris.length * many);
  for (let c = 0; c < many; c++) {
    const piece = sim.cubes[c];
    const r = piece.half * HULL;
    for (let i = 0; i < n; i++) {
      const d = [0, 1, 2].map((k) => ball.pos[i * 3 + k]);
      let t = r;
      for (let k = 0; k < TRACE; k++) t -= field(sim, c, d, t) * 0.9;
      pos.set([d[0] * t, d[1] * t, d[2] * t, c], (c * n + i) * 4);
    }
    for (let i = 0; i < ball.tris.length; i++) idx[c * ball.tris.length + i] = ball.tris[i] + c * n;
  }
  const g = new BufferGeometry();
  g.setAttribute("aPiece", new BufferAttribute(pos, 4));
  g.setAttribute("position", new BufferAttribute(new Float32Array(n * many * 3), 3));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

function field(sim: Sim, c: number, d: number[], t: number) {
  const p = sim.cubes[c];
  const x = d[0] * t;
  const y = d[1] * t;
  const z = d[2] * t;
  const R = p.rot;
  return sim.sdf(
    p,
    p.at[0] + R[0] * x + R[1] * y + R[2] * z,
    p.at[1] + R[3] * x + R[4] * y + R[5] * z,
    p.at[2] + R[6] * x + R[7] * y + R[8] * z,
  );
}
