import type { Lines } from "./lines";
import type { ToWorker } from "./stage";

export function apply(s: Lines, m: ToWorker) {
  if (m.t === "size") s.size(m.w, m.h, m.dpr);
  else if (m.t === "show") s.show(m.v);
  else if (m.t === "motion") s.motion(m.v);
  else if (m.t === "point") s.point(m.x, m.y);
  else if (m.t === "replay") s.replay();
  else if (m.t === "dispose") s.dispose();
}
