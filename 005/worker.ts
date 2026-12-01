/// <reference lib="webworker" />
import { Moss } from "./moss";
import type { FromWorker, ToWorker } from "./host";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let moss: Moss | null = null;

const fail = () => {
  moss?.dispose();
  moss = null;
  send({ t: "fail" });
};

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      moss = new Moss(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    moss.onHud = (h) => send({ t: "hud", h });
    moss.onShown = () => send({ t: "shown" });
    moss.onFail = fail;
    d.canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      fail();
    });
    return;
  }
  if (!moss) return;
  try {
    (moss[d.t] as (...a: unknown[]) => unknown).apply(moss, d.a);
  } catch {
    fail();
  }
};
