/// <reference lib="webworker" />
import { Hive } from "./hive";
import type { FromWorker, ToWorker } from "./host";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let hive: Hive | null = null;

const fail = () => {
  hive?.dispose();
  hive = null;
  send({ t: "fail" });
};

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      hive = new Hive(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    hive.onHud = (h) => send({ t: "hud", h });
    hive.onShown = () => send({ t: "shown" });
    hive.onFail = fail;
    d.canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      fail();
    });
    return;
  }
  if (!hive) return;
  try {
    (hive[d.t] as (...a: unknown[]) => unknown).apply(hive, d.a);
  } catch {
    fail();
  }
};
