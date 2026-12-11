import "../shared/style.css";
import { mountNav } from "../shared/nav";
import type { Hud } from "./well";
import { mount } from "./host";
import { Sound } from "./sound";

const DAY = 29;
const IDLE_MS = 1200; // change start delay cap here

const root = document.querySelector<HTMLElement>("[data-cv]");

if (root && !root.hasAttribute("data-cv-mounted")) {
  root.setAttribute("data-cv-mounted", "");
  mountNav(DAY);

  const canvas = root.querySelector<HTMLCanvasElement>("[data-cv-canvas]");
  const q = (s: string) => root.querySelector<HTMLElement>(`[data-cv-${s}]`);
  const out = { world: q("world"), beyond: q("beyond"), hint: q("hint") };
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
  text(out.hint, coarse ? "Tap to cross" : "Click to cross");

  // SOUND
  // off until asked, since browsers only allow it after a gesture
  const sound = new Sound();
  const soundBtn = root.querySelector<HTMLButtonElement>("[data-cv-sound]");
  soundBtn?.addEventListener("click", () => {
    soundBtn.setAttribute("aria-pressed", String(sound.toggle()));
  });
  document.addEventListener("visibilitychange", () => sound.visible(!document.hidden));

  const hud = (h: Hud) => {
    text(out.world, h.world);
    text(out.beyond, h.beyond);
    document.documentElement.toggleAttribute("data-cv-paper", h.light);
  };

  if (!canvas || !("WebGL2RenderingContext" in window) || params.has("still")) still();
  else {
    afterLoad().then(() => {
      const box = mount(
        canvas,
        {
          hud,
          beat: (b) => {
            sound.beat(b);
            if (import.meta.env.DEV) dispatchEvent(new CustomEvent("cv-beat", { detail: b }));
          },
          shown: () => {
            canvas.setAttribute("data-cv-shown", "");
            root.setAttribute("data-cv-live", "");
          },
          fail: still,
        },
        {
          reducedMotion: reduced,
          forceGl: params.has("gl"),
          hold: params.has("hold"),
          at: Number(params.get("at")) || 0,
          small: coarse,
          show: import.meta.env.DEV ? Number(params.get("show")) || 0 : 0,
        },
      );
      if (import.meta.env.DEV && params.has("debug")) Object.assign(window, { box, sound });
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
