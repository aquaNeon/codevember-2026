/// <reference lib="webworker" />
import { Well } from "./well";
import type { FromWorker, ToWorker } from "./host";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let ink: Well | null = null;

const fail = () => {
  ink?.dispose();
  ink = null;
  send({ t: "fail" });
};

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      ink = new Well(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    ink.onHud = (h) => send({ t: "hud", h });
    ink.onBeat = (b) => send({ t: "beat", b });
    ink.onShown = () => send({ t: "shown" });
    ink.onFail = fail;
    d.canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      fail();
    });
    return;
  }
  if (!ink) return;
  try {
    (ink[d.t] as (...a: unknown[]) => unknown).apply(ink, d.a);
  } catch {
    fail();
  }
};
