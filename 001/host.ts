import type { Cloth, Opts } from "./cloth";

type Sink = {
  hud: (fold: number, state: string) => void;
  shown: () => void;
  fail: () => void;
};

// CALLS
const CALLS = [
  "size",
  "visibility",
  "motion",
  "press",
  "move",
  "lift",
  "leave",
  "keydown",
  "scrub",
  "goal",
  "ripple",
  "replay",
] as const;
type Call = (typeof CALLS)[number];
type Driver = Pick<Cloth, Call | "dispose">;

export type ToWorker =
  { t: "init"; canvas: OffscreenCanvas; opts: Opts } | { t: Call; a: unknown[] };
export type FromWorker =
  | { t: "hud"; fold: number; state: string }
  | { t: "cursor"; c: string }
  | { t: "shown" }
  | { t: "fail" };

const KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", " "]);

// HOST
// three runs in a worker when the canvas can be handed over
export function mount(canvas: HTMLCanvasElement, sink: Sink, opts: Opts) {
  const cleanups: (() => void)[] = [];
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  let driver: Driver | null = null;
  let dead = false;

  const cursor = (c: string) => (canvas.style.cursor = c);
  const fail = () => {
    if (dead) return;
    dispose();
    sink.fail();
  };

  const params = new URLSearchParams(location.search);
  const offscreen =
    "transferControlToOffscreen" in canvas &&
    typeof Worker === "function" &&
    !(import.meta.env.DEV && params.has("page"));
  const ready = offscreen ? inWorker() : inPage();

  function inWorker(): Promise<Driver> {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const off = canvas.transferControlToOffscreen();
    worker.postMessage({ t: "init", canvas: off, opts } satisfies ToWorker, [off]);
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const d = e.data;
      if (d.t === "hud") sink.hud(d.fold, d.state);
      else if (d.t === "cursor") cursor(d.c);
      else if (d.t === "shown") sink.shown();
      else fail();
    };
    worker.onerror = fail;
    const call =
      (t: Call) =>
      (...a: unknown[]) =>
        worker.postMessage({ t, a } satisfies ToWorker);
    const d = Object.fromEntries(CALLS.map((c) => [c, call(c)])) as unknown as Driver;
    d.dispose = () => worker.terminate();
    return Promise.resolve(d);
  }

  async function inPage(): Promise<Driver> {
    const { Cloth } = await import("./cloth");
    const m = new Cloth(canvas, opts);
    m.onHud = sink.hud;
    m.onCursor = cursor;
    m.onShown = sink.shown;
    m.onFail = fail;
    const lost = (e: Event) => {
      e.preventDefault();
      fail();
    };
    canvas.addEventListener("webglcontextlost", lost);
    cleanups.push(() => canvas.removeEventListener("webglcontextlost", lost));
    return m;
  }

  ready
    .then((d) => {
      if (dead) return d.dispose();
      driver = d;
      wire(d);
    })
    .catch(fail);

  function wire(d: Driver) {
    let onScreen = false;
    let rect = canvas.getBoundingClientRect();
    let pointer = -1;
    const show = () => d.visibility(onScreen && !document.hidden);
    const ro = new ResizeObserver(() => {
      rect = canvas.getBoundingClientRect();
      d.size(canvas.clientWidth, canvas.clientHeight, devicePixelRatio || 1);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      show();
    });
    io.observe(canvas);
    const onMotion = () => d.motion(mq.matches);

    const down = (e: PointerEvent) => {
      if (pointer !== -1 || !e.isPrimary) return;
      pointer = e.pointerId;
      rect = canvas.getBoundingClientRect();
      canvas.setPointerCapture?.(e.pointerId);
      d.press(e.clientX - rect.left, e.clientY - rect.top, e.pointerType === "touch");
    };
    const move = (e: PointerEvent) => {
      if (pointer !== -1 && e.pointerId !== pointer) return;
      if (pointer === -1 && e.pointerType !== "mouse") return;
      d.move(e.clientX - rect.left, e.clientY - rect.top);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      pointer = -1;
      d.lift();
      if (e.pointerType !== "mouse") d.leave();
    };
    const leave = (e: PointerEvent) => {
      if (pointer === -1 && e.pointerType === "mouse") d.leave();
    };
    const key = (e: KeyboardEvent) => {
      if (!KEYS.has(e.key)) return;
      e.preventDefault();
      if (!e.repeat || e.key.startsWith("Arrow")) d.keydown(e.key);
    };
    const opts = { passive: true };
    canvas.addEventListener("pointerdown", down, opts);
    canvas.addEventListener("pointermove", move, opts);
    canvas.addEventListener("pointerup", up, opts);
    canvas.addEventListener("pointercancel", up, opts);
    canvas.addEventListener("pointerleave", leave, opts);
    canvas.addEventListener("keydown", key);
    document.addEventListener("visibilitychange", show);
    mq.addEventListener("change", onMotion);
    cleanups.push(
      () => ro.disconnect(),
      () => io.disconnect(),
      () => canvas.removeEventListener("pointerdown", down),
      () => canvas.removeEventListener("pointermove", move),
      () => canvas.removeEventListener("pointerup", up),
      () => canvas.removeEventListener("pointercancel", up),
      () => canvas.removeEventListener("pointerleave", leave),
      () => canvas.removeEventListener("keydown", key),
      () => document.removeEventListener("visibilitychange", show),
      () => mq.removeEventListener("change", onMotion),
    );
  }

  function dispose() {
    dead = true;
    cleanups.forEach((fn) => fn());
    cleanups.length = 0;
    driver?.dispose();
    driver = null;
  }

  return {
    scrub: (p: number) => driver?.scrub(p),
    goal: (p: number) => driver?.goal(p),
    ripple: () => driver?.ripple(),
    replay: () => driver?.replay(),
    ...(import.meta.env.DEV ? { raw: () => driver } : {}),
    dispose,
  };
}
