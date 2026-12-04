import "../shared/style.css";
import { mountNav } from "../shared/nav";

const DAY = 4;
const IDLE_MS = 1200; // change max idle wait here
const PALS = ["sage", "blue", "ice", "blush", "clay", "lilac", "night", "mint"];

const root = document.querySelector<HTMLElement>("[data-cv]");

if (root && !root.hasAttribute("data-cv-mounted")) {
  root.setAttribute("data-cv-mounted", "");
  mountNav(DAY);

  const canvas = root.querySelector<HTMLCanvasElement>("[data-cv-canvas]");
  const params = new URLSearchParams(location.search);
  const lite = matchMedia("(pointer: coarse), (max-width: 700px)").matches;
  const at = params.has("t") ? Number(params.get("t")) : -1;
  const seed = Number(params.get("seed")) || 0;
  const shape = Number(params.get("shape")) || 0;
  const look = params.get("v") === "ink" ? "ink" : "wire";
  const pal = Math.max(0, PALS.indexOf(params.get("pal") ?? "blush"));
  root.setAttribute("data-cv-look", look);
  root.setAttribute("data-cv-pal", String(pal));
  const still = () => root.setAttribute("data-cv-still", "");

  if (!canvas || !("WebGL2RenderingContext" in window) || params.has("still")) still();
  else {
    // BOOT
    // after load and idle; curve drawing and the gpu start off this thread
    afterLoad(() => import("./stage"))
      .then(({ Stage }) =>
        Stage.create(canvas, {
          lite,
          at,
          seed,
          shape,
          look,
          pal,
        }),
      )
      .then((stage) => {
        if (import.meta.env.DEV && params.has("debug")) Object.assign(window, { stage });
        if (params.has("rec")) addEventListener("cv-replay", () => stage.replay());
        root.setAttribute("data-cv-live", "");
        stage.onShown = () => canvas.setAttribute("data-cv-shown", "");
        stage.onLost = () => {
          stage.dispose();
          still();
        };
      })
      .catch(still);
  }
}

function afterLoad<T>(fn: () => Promise<T>) {
  return new Promise<void>((done) => {
    const idle = () =>
      "requestIdleCallback" in window
        ? requestIdleCallback(() => done(), { timeout: IDLE_MS })
        : setTimeout(done, 200);
    if (document.readyState === "complete") idle();
    else addEventListener("load", idle, { once: true });
  }).then(fn);
}
