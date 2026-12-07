import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  GLSL3,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import { FULL_VS } from "./shaders";

export type Opts = {
  reducedMotion: boolean;
  forceGl: boolean;
  at: number;
};

// TRIANGLE
// one oversized triangle covers the screen
export function tri() {
  const g = new BufferGeometry();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  return g;
}

// PASS
// premultiplied blend for layers drawn over the frame
export function flat(fs: string, uniforms: RawShaderMaterial["uniforms"], blend = false) {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: FULL_VS,
    fragmentShader: fs,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: blend ? CustomBlending : NoBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });
}

export function software(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

// RAF
// workers without rAF fall back to a timer
export const raf = (fn: (now: number) => void) =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number);
export const unraf = (id: number) =>
  typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id);
