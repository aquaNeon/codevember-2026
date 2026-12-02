export const COUNT = 6;

// LAYOUT
// css px rects, origin bottom-left; room kept for the title, bottom-left or on phones on top
export function layout(w: number, h: number, out: Float32Array) {
  const x0 = w * 0.05;
  const x1 = w * 0.95;
  const gap = Math.max(12, Math.min(w, h) * 0.018);
  const put = (i: number, x: number, y: number, ww: number, hh: number) => {
    out[i * 4] = x;
    out[i * 4 + 1] = y;
    out[i * 4 + 2] = ww;
    out[i * 4 + 3] = hh;
  };
  const row = (y: number, hh: number, ids: number[], ws: number[]) => {
    const free = x1 - x0 - gap * (ws.length - 1);
    let x = x0;
    ws.forEach((f, n) => {
      if (ids[n] >= 0) put(ids[n], x, y, free * f, hh);
      x += free * f + gap;
    });
  };
  if (w >= h) {
    const y0 = h * 0.07;
    const y1 = h * 0.86;
    const hh = (y1 - y0 - 2 * gap) / 3;
    row(y0 + 2 * (hh + gap), hh, [0, 1], [0.6, 0.4]);
    row(y0 + hh + gap, hh, [2, 3, 4], [0.31, 0.36, 0.33]);
    row(y0, hh, [-1, 5], [0.38, 0.62]);
    return w * 0.025;
  }
  const y0 = h * 0.04;
  const y1 = h - 196; // change for the phone title, which sits on top
  const hs = [0.24, 0.23, 0.23, 0.3];
  const free = y1 - y0 - 3 * gap;
  let y = y1;
  [[0], [1, 2], [3, 4], [5]].forEach((ids, n) => {
    const hh = free * hs[n];
    y -= hh;
    row(y, hh, ids, ids.length > 1 ? [0.5, 0.5] : [1]);
    y -= gap;
  });
  return -100;
}
