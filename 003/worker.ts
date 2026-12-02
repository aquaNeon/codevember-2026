/// <reference lib="webworker" />
import { Ice } from "./ice";
import type { FromWorker, ToWorker } from "./host";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let f: Ice | null = null;

const fail = () => {
  f?.dispose();
  f = null;
  send({ t: "fail" });
};

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      f = new Ice(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    f.onHud = (melted, state) => send({ t: "hud", melted, state });
    f.onShown = () => send({ t: "shown" });
    f.onFail = fail;
    d.canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      fail();
    });
    return;
  }
  if (!f) return;
  try {
    (f[d.t] as (...a: unknown[]) => unknown).apply(f, d.a);
  } catch {
    fail();
  }
};
