import type { Opts } from "./lines";

// STAGE
// page side: size, visibility, pointer; scene in a worker when possible, else here

export type ToWorker =
  | { t: "init"; canvas: OffscreenCanvas; opts: Opts }
  | { t: "size"; w: number; h: number; dpr: number }
  | { t: "show"; v: boolean }
  | { t: "motion"; v: boolean }
  | { t: "point"; x: number; y: number }
  | { t: "replay" }
  | { t: "dispose" };

export type FromWorker = { t: "shown" } | { t: "lost" };

export class Stage {
  onShown: () => void = () => {};
  onLost: () => void = () => {};

  private cleanups: (() => void)[] = [];
  private visible = false;
  private dead = false;

  private constructor(
    private canvas: HTMLCanvasElement,
    private post: (m: ToWorker) => void,
  ) {}

  static async create(canvas: HTMLCanvasElement, opts: Omit<Opts, "reduced">) {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const full: Opts = { ...opts, reduced: mq.matches };
    let stage: Stage;
    if ("transferControlToOffscreen" in canvas && "OffscreenCanvas" in window) {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      const off = canvas.transferControlToOffscreen();
      stage = new Stage(canvas, (m) => worker.postMessage(m));
      worker.onmessage = (e: MessageEvent<FromWorker>) => stage.hear(e.data);
      worker.onerror = () => stage.hear({ t: "lost" });
      worker.postMessage({ t: "init", canvas: off, opts: full } satisfies ToWorker, [off]);
      stage.cleanups.push(() => setTimeout(() => worker.terminate(), 1000));
    } else {
      const [{ Lines }, { apply }] = await Promise.all([import("./lines"), import("./apply")]);
      const s = new Lines(canvas, full);
      stage = new Stage(canvas, (m) => apply(s, m));
      s.onShown = () => stage.onShown();
      s.onLost = () => stage.onLost();
    }
    stage.watch(mq);
    return stage;
  }

  replay() {
    this.post({ t: "replay" });
  }

  private hear(m: FromWorker) {
    if (this.dead) return;
    if (m.t === "shown") this.onShown();
    else this.onLost();
  }

  // OBSERVERS
  private watch(mq: MediaQueryList) {
    const c = this.canvas;
    const ro = new ResizeObserver(([e]) => {
      const box = e.contentRect;
      this.post({ t: "size", w: box.width, h: box.height, dpr: window.devicePixelRatio || 1 });
    });
    ro.observe(c);
    const show = () => this.post({ t: "show", v: this.visible && !document.hidden });
    const io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      show();
    });
    io.observe(c);
    const onMotion = () => this.post({ t: "motion", v: mq.matches });
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      this.post({
        t: "point",
        x: (e.clientX / innerWidth) * 2 - 1,
        y: (e.clientY / innerHeight) * 2 - 1,
      });
    };
    const leave = () => this.post({ t: "point", x: 0, y: 0 });
    const opts = { passive: true };
    document.addEventListener("visibilitychange", show);
    mq.addEventListener("change", onMotion);
    addEventListener("pointermove", move, opts);
    document.documentElement.addEventListener("pointerleave", leave, opts);
    this.cleanups.push(
      () => ro.disconnect(),
      () => io.disconnect(),
      () => document.removeEventListener("visibilitychange", show),
      () => mq.removeEventListener("change", onMotion),
      () => removeEventListener("pointermove", move),
      () => document.documentElement.removeEventListener("pointerleave", leave),
    );
  }

  dispose() {
    if (this.dead) return;
    this.post({ t: "dispose" });
    this.dead = true;
    this.cleanups.forEach((fn) => fn());
    this.cleanups.length = 0;
  }
}
