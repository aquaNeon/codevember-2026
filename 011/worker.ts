/// <reference lib="webworker" />
import type { FromWorker, ToWorker } from "./host";
import { Rust } from "./rust";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (msg: FromWorker) => scope.postMessage(msg);
let scene: Rust | null = null;

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const d = e.data;
  if (d.t === "init") {
    try {
      scene = new Rust(d.canvas, d.opts);
    } catch {
      send({ t: "fail" });
      return;
    }
    scene.onAge = (age, playing) => send({ t: "age", age, playing });
    scene.onShown = () => send({ t: "shown" });
    scene.onFail = () => send({ t: "fail" });
    d.canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      scene?.dispose();
      scene = null;
      send({ t: "fail" });
    });
    return;
  }
  if (!scene) return;
  (scene[d.t] as (...a: unknown[]) => unknown).apply(scene, d.a);
};
