import "../shared/style.css";
import { mountNav } from "../shared/nav";
import { mount } from "./host";

const DAY = 9;
const OWN_MS = 600;
const IDLE_MS = 1200; // change max idle wait here

const root = document.querySelector<HTMLElement>("[data-cv]");

if (root && !root.hasAttribute("data-cv-mounted")) {
  root.setAttribute("data-cv-mounted", "");
  mountNav(DAY);

  const canvas = root.querySelector<HTMLCanvasElement>("[data-cv-canvas]");
  const q = (s: string) => root.querySelector<HTMLElement>(`[data-cv-${s}]`);
  const out = { nm: q("nm"), state: q("state"), stretch: q("stretch") };
  const poke = root.querySelector<HTMLButtonElement>("[data-cv-poke]");
  const scrub = root.querySelector<HTMLInputElement>("[data-cv-scrub]");
  const params = new URLSearchParams(location.search);
  const still = () => {
    root.removeAttribute("data-cv-live");
    root.setAttribute("data-cv-still", "");
  };
  const text = (el: HTMLElement | null, s: string) => {
    if (el && el.textContent !== s) el.textContent = s;
  };

  // STRETCH
  // follows the pulled cube until the slider is touched
  let scrubbedMs = -OWN_MS;
  const show = (pct: number, own: boolean) => {
    const v = `${Math.round(pct)} %`;
    text(out.stretch, v);
    if (!scrub) return;
    if (!own) scrub.value = String(pct);
    if (scrub.getAttribute("aria-valuetext") !== v) scrub.setAttribute("aria-valuetext", v);
  };
  const hud = (nm: number, state: string, stretch: number) => {
    text(out.nm, `${nm} nm`);
    text(out.state, state);
    if (performance.now() - scrubbedMs > OWN_MS) show(stretch * 100, false);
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
          at: Number(params.get("stretch")) || 0,
        },
      );
      if (import.meta.env.DEV && params.has("debug")) Object.assign(window, { membrane: m });
      poke?.addEventListener("click", () => m.poke());
      scrub?.addEventListener("input", () => {
        scrubbedMs = performance.now();
        const pct = Number(scrub.value);
        show(pct, true);
        m.stretch(pct / 100);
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
