"use client";
import { useSyncExternalStore } from "react";
import { useT } from "./lang";
import { XMAS_EVENT } from "./snow";

/**
 * Footer switch for the Christmas & New Year look. It is on by default; turning it off is remembered in this
 * browser ("xmas" = "0") and applied before first paint by the inline script in the layout, so no flicker.
 */
const subscribe = (cb: () => void) => { window.addEventListener(XMAS_EVENT, cb); return () => window.removeEventListener(XMAS_EVENT, cb); };
const read = () => document.documentElement.classList.contains("xmas");

export function XmasToggle() {
  const t = useT();
  const on = useSyncExternalStore(subscribe, read, () => true);
  const toggle = () => {
    const next = !on;
    document.documentElement.classList.toggle("xmas", next);
    try { localStorage.setItem("xmas", next ? "1" : "0"); } catch {}
    window.dispatchEvent(new Event(XMAS_EVENT));
  };
  return (
    <button type="button" aria-pressed={on} onClick={toggle} className="flex items-center gap-1.5 text-left hover:text-muted">
      <span aria-hidden>❄</span>{t("browse.xmas.toggle")}: <span className="font-semibold">{on ? t("browse.xmas.on") : t("browse.xmas.off")}</span>
    </button>
  );
}
