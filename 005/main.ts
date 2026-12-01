import "../shared/style.css";
import { mountNav } from "../shared/nav";
import type { Hud } from "./moss";
import { mount } from "./host";

const DAY = 5;
const OWN_MS = 400;
const IDLE_MS = 1200; // change max idle wait here

const root = document.querySelector<HTMLElement>("[data-cv]");

if (root && !root.hasAttribute("data-cv-mounted")) {
  root.setAttribute("data-cv-mounted", "");
  mountNav(DAY);

  const canvas = root.querySelector<HTMLCanvasElement>("[data-cv-canvas]");
  const q = (s: string) => root.querySelector<HTMLElement>(`[data-cv-${s}]`);
  const out = { cover: q("cover"), count: q("count"), status: q("status") };
  const wipe = root.querySelector<HTMLButtonElement>("[data-cv-wipe]");
  const params = new URLSearchParams(location.search);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarse = matchMedia("(pointer: coarse)").matches;
  const still = () => {
    root.removeAttribute("data-cv-live");
    root.setAttribute("data-cv-still", "");
  };
  const text = (el: HTMLElement | null, s: string) => {
    if (el && el.textContent !== s) el.textContent = s;
  };

  // COVERAGE
  // follows the growth until the slider is touched
  const scrub = root.querySelector<HTMLInputElement>("[data-cv-scrub]");
  let scrubbedMs = -OWN_MS;
  const show = (pct: number) => {
    const v = `${Math.round(pct)} %`;
    text(out.cover, v);
    if (!scrub) return;
    scrub.value = String(pct);
    scrub.setAttribute("aria-valuetext", v);
  };

  const hud = (h: Hud) => {
    if (!h.held && performance.now() - scrubbedMs > OWN_MS) show(h.cover);
    text(out.count, String(h.patches));
    text(
      out.status,
      h.growing ? "Growing" : !h.patches || !h.cover ? "Bare" : h.held ? "Paused" : "Settled",
    );
  };

  if (!canvas || !("WebGL2RenderingContext" in window) || params.has("still")) still();
  else {
    afterLoad().then(() => {
      const moss = mount(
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
          reducedMotion: reduced,
          forceGl: params.has("gl"),
          coarse,
          perf: params.has("perf"),
          at: Number(params.get("at")) || 0,
        },
      );
      if (import.meta.env.DEV && params.has("debug")) Object.assign(window, { moss });
      wipe?.addEventListener("click", () => moss.wipe());
      scrub?.addEventListener("input", () => {
        scrubbedMs = performance.now();
        const pct = Number(scrub.value);
        show(pct);
        moss.cover(pct / 100);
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
