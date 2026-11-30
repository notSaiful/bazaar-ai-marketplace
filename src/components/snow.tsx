"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Gentle falling snow for the Christmas look: one small canvas behind all page content (z-index -1, no
 * pointer events, so it never covers text, blocks clicks or scrolling). Mounted only after the page has
 * painted (see DeferredShopUI); at most ~60 flakes, at most 1.5x pixel density, paused while the tab is
 * hidden, and not drawn at all for people who prefer reduced motion or who switched the look off.
 */
const RM = "(prefers-reduced-motion: reduce)";
export const XMAS_EVENT = "bz-xmas";
const subscribe = (cb: () => void) => {
  const m = matchMedia(RM);
  m.addEventListener("change", cb);
  window.addEventListener(XMAS_EVENT, cb);
  return () => { m.removeEventListener("change", cb); window.removeEventListener(XMAS_EVENT, cb); };
};
const enabled = () => document.documentElement.classList.contains("xmas") && !matchMedia(RM).matches;

interface Flake { x: number; y: number; r: number; v: number; drift: number; phase: number }

export function Snow() {
  const on = useSyncExternalStore(subscribe, enabled, () => false);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!on || !c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    let w = 0, h = 0, flakes: Flake[] = [], raf = 0, last = 0;
    const seed = (i: number) => ((i * 9301 + 49297) % 233280) / 233280; // deterministic spread, no Math.random
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      const n = Math.min(60, Math.round(w / 12));
      flakes = Array.from({ length: n }, (_, i) => ({ x: seed(i) * w, y: seed(i + 97) * h, r: 1.2 + seed(i + 7) * 2.6, v: 18 + seed(i + 31) * 30, drift: 8 + seed(i + 3) * 14, phase: seed(i + 11) * 6.28 }));
    };
    const frame = (t: number) => {
      const dt = Math.min(0.05, (t - (last || t)) / 1000);
      last = t;
      const dark = document.documentElement.classList.contains("dark");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // Light pages get soft blue-grey flakes (white would vanish); dark pages get white ones.
      ctx.fillStyle = dark ? "rgba(255,255,255,0.85)" : "rgba(148,170,200,0.55)";
      ctx.beginPath();
      for (const f of flakes) {
        f.y += f.v * dt;
        f.x += Math.sin(t / 1600 + f.phase) * f.drift * dt;
        if (f.y > h + 4) { f.y = -4; f.x = (f.x + w * 0.37) % w; }
        ctx.moveTo(f.x + f.r, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();
      raf = requestAnimationFrame(frame);
    };
    const start = () => { if (!raf && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const vis = () => (document.hidden ? stop() : start());
    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", vis);
    return () => { stop(); window.removeEventListener("resize", resize); document.removeEventListener("visibilitychange", vis); };
  }, [on]);
  if (!on) return null;
  return <canvas ref={ref} aria-hidden data-snow className="pointer-events-none fixed inset-0 -z-10 h-screen w-screen" />;
}
