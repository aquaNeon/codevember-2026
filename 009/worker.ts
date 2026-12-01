/// <reference lib="webworker" />
import { Membrane } from "./membrane";
import type { FromWorker, ToWorker } from "./host";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let m: Membrane | null = null;

const fail = () => {
  m?.dispose();
  m = null;
  send({ t: "fail" });
};

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      m = new Membrane(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    m.onHud = (nm, state, stretch) => send({ t: "hud", nm, state, stretch });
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
