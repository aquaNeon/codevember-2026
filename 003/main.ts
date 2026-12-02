import "../shared/style.css";
import { mountNav } from "../shared/nav";
import { mount } from "./host";
import { COUNT, layout } from "./layout";

const DAY = 3;
const IDLE_MS = 1500; // change max idle wait here
const BOIL_MS = 1000 / 12;
const FADE_MS = 1300;

const root = document.querySelector<HTMLElement>("[data-cv]");

if (root && !root.hasAttribute("data-cv-mounted")) {
  root.setAttribute("data-cv-mounted", "");
  mountNav(DAY);

  const canvas = root.querySelector<HTMLCanvasElement>("[data-cv-canvas]");
  const params = new URLSearchParams(location.search);
  const still = () => {
    root.removeAttribute("data-cv-live");
    root.setAttribute("data-cv-still", "");
  };
  const dev = import.meta.env.DEV;

  if (!canvas || !("WebGL2RenderingContext" in window) || params.has("still")) still();
  else {
    const frames = sketch(canvas);
    afterLoad().then(() => {
      const m = mount(
        canvas,
        {
          hud: () => {},
          shown: () => {
            canvas.setAttribute("data-cv-shown", "");
            root.setAttribute("data-cv-live", "");
            frames.done();
          },
          fail: () => {
            frames.done();
            still();
          },
        },
        {
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
          forceGl: dev && params.has("gl"),
          coarse: matchMedia("(pointer: coarse)").matches,
          perf: dev && params.has("perf"),
          tune: dev ? (params.get("tune") ?? "") : "",
          line: !dev || params.get("line") !== "0",
          boil: !dev || params.get("boil") !== "0",
        },
      );
      if (import.meta.env.DEV && params.has("debug")) Object.assign(window, { ice: m });
    });
  }
}

// FRAMES
// empty ruled panels as svg at once (no gpu needed), until the painted page takes over
function sketch(gl: HTMLCanvasElement) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;transition:opacity 1.3s";
  const path = document.createElementNS(NS, "path");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "rgba(70, 70, 78, 0.65)");
  path.setAttribute("stroke-width", "1.2");
  path.setAttribute("stroke-linecap", "round");
  svg.append(path);
  gl.parentElement?.append(svg);
  const box = new Float32Array(COUNT * 4);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seed = 0;
  let timer = 0;
  const rnd = (n: number) => {
    const x = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const seg = (x0: number, y0: number, x1: number, y1: number, n: number) => {
    const ov = 6 + 4 * rnd(n);
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const ux = (x1 - x0) / len;
    const uy = (y1 - y0) / len;
    const a = (k: number) => ((rnd(n + k) - 0.5) * 2).toFixed(1);
    return `M${(x0 - ux * ov).toFixed(1)} ${(y0 - uy * ov).toFixed(1)}m${a(1)} ${a(2)}L${(x1 + ux * ov).toFixed(1)} ${(y1 + uy * ov).toFixed(1)}`;
  };
  const draw = () => {
    const w = svg.clientWidth;
    const h = svg.clientHeight;
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    layout(w, h, box);
    let d = "";
    for (let i = 0; i < COUNT; i++) {
      const x = box[i * 4];
      const bw = box[i * 4 + 2];
      const bh = box[i * 4 + 3];
      const y = h - box[i * 4 + 1] - bh;
      d += seg(x, y, x + bw, y, i * 40);
      d += seg(x + bw, y, x + bw, y + bh, i * 40 + 10);
      d += seg(x + bw, y + bh, x, y + bh, i * 40 + 20);
      d += seg(x, y + bh, x, y, i * 40 + 30);
    }
    path.setAttribute("d", d);
  };
  const ro = new ResizeObserver(draw);
  ro.observe(svg);
  if (!still)
    timer = window.setInterval(() => {
      if (document.hidden) return;
      seed++;
      draw();
    }, BOIL_MS);
  return {
    done() {
      clearInterval(timer);
      ro.disconnect();
      svg.style.opacity = "0";
      setTimeout(() => svg.remove(), FADE_MS);
    },
  };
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
