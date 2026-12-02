/// <reference lib="webworker" />
import { Cloth } from "./cloth";
import type { FromWorker, ToWorker } from "./host";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let m: Cloth | null = null;

const fail = () => {
  m?.dispose();
  m = null;
  send({ t: "fail" });
};

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      m = new Cloth(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    m.onHud = (fold, state) => send({ t: "hud", fold, state });
    m.onCursor = (c) => send({ t: "cursor", c });
    m.onShown = () => send({ t: "shown" });
    m.onFail = fail;
    d.canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      fail();
    });
    return;
  }
  if (!m) return;
  try {
    (m[d.t] as (...a: unknown[]) => unknown).apply(m, d.a);
  } catch {
    fail();
  }
};
