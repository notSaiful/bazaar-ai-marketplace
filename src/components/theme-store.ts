/** Theme preference as an external store (localStorage + the `dark` class), so components read it without setState-in-effect. */
export type Theme = "system" | "light" | "dark";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function subscribeTheme(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => { listeners.delete(cb); window.removeEventListener("storage", cb); mo.disconnect(); };
}

/** Stored preference: "system" when nothing (or anything unexpected) is stored. */
export function readThemePref(): Theme {
  try {
    const t = localStorage.getItem("theme");
    return t === "dark" || t === "light" ? t : "system";
  } catch { return "system"; }
}
/** What is on screen right now. */
export const readIsDark = () => document.documentElement.classList.contains("dark");

export function writeThemePref(t: Theme) {
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  try { if (t === "system") localStorage.removeItem("theme"); else localStorage.setItem("theme", t); } catch {}
  emit();
}
