import type { WebGLRenderTarget, WebGLRenderer } from "three";
import { COLS, ROWS } from "./shaders";

type Inside = {
  renderer: WebGLRenderer;
  bake: WebGLRenderTarget;
  nrm: WebGLRenderTarget;
  fold: { sectors: number };
};

// DUMP
// baked surface for the self-intersection test, dev only
export function dump(c: unknown) {
  const { renderer: r, bake: t, nrm, fold } = c as Inside;
  const size = t.width * t.height * 4;
  const read = (rt: WebGLRenderTarget, i: number) => {
    const a = new Float32Array(size);
    r.readRenderTargetPixels(rt, 0, 0, t.width, t.height, a, undefined, i);
    return a;
  };
  return {
    pos: read(t, 0),
    mat: read(t, 1),
    ao: read(t, 2),
    nrm: read(nrm, 0),
    w: t.width,
    sectors: fold.sectors,
    cols: COLS,
    rows: ROWS,
  };
}
