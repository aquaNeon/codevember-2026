import "../shared/style.css";
import { mountNav } from "../shared/nav";
import { mount } from "./host";

const DAY = 1;
const OWN_MS = 600;
const IDLE_MS = 1200; // change max idle wait here

const root = document.querySelector<HTMLElement>("[data-cv]");

if (root && !root.hasAttribute("data-cv-mounted")) {
  root.setAttribute("data-cv-mounted", "");
  mountNav(DAY);

  const canvas = root.querySelector<HTMLCanvasElement>("[data-cv-canvas]");
  const q = (s: string) => root.querySelector<HTMLElement>(`[data-cv-${s}]`);
  const out = { state: q("state"), fold: q("fold") };
  const scrub = root.querySelector<HTMLInputElement>("[data-cv-scrub]");
  const params = new URLSearchParams(location.search);
  const num = (k: string, or: number) => {
    const v = params.get(k);
    return v === null ? or : Number(v);
  };
  const still = () => {
    root.removeAttribute("data-cv-live");
    root.setAttribute("data-cv-still", "");
  };
  const text = (el: HTMLElement | null, s: string) => {
    if (el && el.textContent !== s) el.textContent = s;
  };

  // FOLD
  // follows the cloth until the slider is touched
  let scrubbedMs = -OWN_MS;
  const show = (pct: number, own: boolean) => {
    const v = `${Math.round(pct)} %`;
    text(out.fold, v);
    if (!scrub) return;
    if (!own) scrub.value = String(pct);
    if (scrub.getAttribute("aria-valuetext") !== v) scrub.setAttribute("aria-valuetext", v);
  };
  const hud = (fold: number, state: string) => {
    text(out.state, state);
    if (performance.now() - scrubbedMs > OWN_MS) show(fold * 100, false);
  };

  if (!canvas || !("WebGL2RenderingContext" in window) || params.has("still")) still();
  else {
    afterLoad().then(() => {
      const m = mount(
        canvas,
        {
          hud,
          shown: () => {
            canvas.setAttribute("data-cv-shown", "");
            root.setAttribute("data-cv-live", "");
          },
          fail: still,
        },
        {
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
          forceGl: params.has("gl"),
          coarse: matchMedia("(pointer: coarse)").matches,
          perf: params.has("perf"),
          at: num("fold", -1),
          yaw: num("yaw", NaN),
          intro: !params.has("fold"),
          pitch: num("pitch", NaN),
          zoom: num("zoom", 1),
          mode: num("mode", 0),
        },
      );
      if (import.meta.env.DEV && params.has("debug"))
        Object.assign(window, {
          fold: m,
          dump: () => import("./dump").then((d) => d.dump(m.raw?.())),
        });
      if (params.has("rec")) addEventListener("cv-replay", () => m.replay());
      root.querySelector("[data-cv-ripple]")?.addEventListener("click", () => m.ripple());
      scrub?.addEventListener("input", () => {
        scrubbedMs = performance.now();
        const pct = Number(scrub.value);
        show(pct, true);
        m.scrub(pct / 100);
      });
    });
  }
}

function afterLoad() {
  return new Promise<void>((done) => {
    const idle = () =>
      "requestIdleCallback" in window
        ? requestIdleCallback(() => done(), { timeout: IDLE_MS })
        : setTimeout(done, 200);
    if (document.readyState === "complete") idle();
    else addEventListener("load", idle, { once: true });
  });
}
