import { apply } from "./apply";
import { Lines } from "./lines";
import type { FromWorker, ToWorker } from "./stage";

// WORKER
// curve drawing and the gpu stay off the page thread

let s: Lines | null = null;
const send = (m: FromWorker) => postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.t === "init") {
    try {
      s = new Lines(m.canvas, m.opts);
    } catch {
      send({ t: "lost" });
      return;
    }
    s.onShown = () => send({ t: "shown" });
    s.onLost = () => send({ t: "lost" });
    return;
  }
  if (!s) return;
  apply(s, m);
  if (m.t === "dispose") {
    s = null;
    close();
  }
};
